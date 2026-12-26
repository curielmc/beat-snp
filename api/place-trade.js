export const config = { runtime: 'edge' }

import { getImmediateExecutionPrice } from '../src/lib/tradePricing.js'
import { SUPABASE_URL, SUPABASE_SERVICE_KEY, FMP_KEY, sbFetch, jsonResponse, fetchUserFromToken, loadProfile } from './_lib/supabase.js'
import { OWNER_EMAIL } from './_lib/constants.js'
import { assertTickerAllowed, UniverseError } from '../src/lib/competitionUniverse.js'
import { loadSpyConstituentsAsOf } from '../src/lib/spyConstituents.js'
import { fundRestrictions, needsProfiles, checkBuy, checkSell, UNIVERSE_LABELS } from './_lib/tradeRules.js'

async function loadCompetitionForPortfolio(portfolioId) {
  const rows = await sbFetch(
    `/competition_entries?portfolio_id=eq.${portfolioId}&select=competition_id,competitions(id,universe,status)`
  )
  return rows?.[0]?.competitions || null
}

async function fetchLivePrice(ticker) {
  if (!FMP_KEY) return null
  try {
    const res = await fetch(
      `https://financialmodelingprep.com/api/v3/quote/${encodeURIComponent(ticker)}?apikey=${FMP_KEY}`
    )
    const data = await res.json()
    if (Array.isArray(data) && data.length > 0) {
      return getImmediateExecutionPrice(data[0])
    }
  } catch (e) {
    // Fall through
  }
  return null
}

async function loadPortfolio(portfolioId) {
  const data = await sbFetch(`/portfolios?id=eq.${portfolioId}&select=id,owner_type,owner_id,fund_number,cash_balance,benchmark_ticker&limit=1`)
  return data?.[0] || null
}

async function fmpList(path) {
  if (!FMP_KEY) return []
  try {
    const data = await fetch(`https://financialmodelingprep.com/api/v3${path}?apikey=${FMP_KEY}`).then(r => r.json())
    return Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

async function inUniverse(universe, ticker) {
  if (universe === 'sp500') {
    const local = await sbFetch(`/sp500_constituents?symbol=eq.${ticker}&select=symbol&limit=1`)
    if (local?.length) return true
  }
  const path = { sp500: '/sp500_constituent', dow30: '/dowjones_constituent', nasdaq100: '/nasdaq_constituent' }[universe]
  return !!path && (await fmpList(path)).some(s => s.symbol?.toUpperCase() === ticker)
}

// The class's limits for a group fund. Returns the refusal message or null.
async function classRuleViolation(portfolio, ticker, side, dollars, price) {
  if (portfolio.owner_type !== 'group') return null
  const groups = await sbFetch(`/groups?id=eq.${portfolio.owner_id}&select=classes(restrictions)&limit=1`)
  const restrictions = fundRestrictions(groups?.[0]?.classes?.restrictions, portfolio.fund_number)

  if (side === 'buy') {
    const universe = restrictions.universe || 'sp500'
    if (universe !== 'any' && !(await inUniverse(universe, ticker))) {
      const label = UNIVERSE_LABELS[universe] || universe
      return `${ticker} is not in the ${label}. Your class is restricted to ${label} stocks only.`
    }
  }

  const holdings = await sbFetch(`/holdings?portfolio_id=eq.${portfolio.id}&select=ticker,shares,avg_cost`)
  const symbols = [...new Set([...holdings.map(h => h.ticker), ticker])]
  const list = symbols.map(encodeURIComponent).join(',')
  const wantProfiles = needsProfiles(restrictions, side) || (side === 'buy' && restrictions.requireDividends)
  const profiles = wantProfiles
    ? Object.fromEntries((await fmpList(`/profile/${list}`)).map(p => [p.symbol, p]))
    : {}

  if (side === 'sell') return checkSell({ ticker, dollars, price, restrictions, holdings, profiles })

  const quotes = holdings.length || restrictions.requireDividends ? await fmpList(`/quote/${list}`) : []
  return checkBuy({
    ticker, dollars, restrictions, holdings, profiles,
    cash: portfolio.cash_balance,
    prices: Object.fromEntries(quotes.map(q => [q.symbol, q.price])),
    quote: quotes.find(q => q.symbol === ticker)
  })
}

async function actorCanTradeForPortfolio(actorProfile, effectiveUserId, portfolioId) {
  if (!actorProfile?.id || !actorProfile?.role) return false
  if (actorProfile.role === 'admin' || actorProfile.email?.toLowerCase() === OWNER_EMAIL) return true
  if (actorProfile.role !== 'teacher') return actorProfile.id === effectiveUserId

  const portfolio = await loadPortfolio(portfolioId)
  if (!portfolio) return false

  if (portfolio.owner_type === 'group') {
    const data = await sbFetch(`/groups?id=eq.${portfolio.owner_id}&select=id,class_id,classes!inner(teacher_id)&classes.teacher_id=eq.${actorProfile.id}&limit=1`)
    return Array.isArray(data) && data.length > 0
  }

  if (portfolio.owner_type === 'user') {
    if (portfolio.owner_id !== effectiveUserId) return false
    const data = await sbFetch(`/class_memberships?user_id=eq.${effectiveUserId}&select=id,classes!inner(teacher_id)&classes.teacher_id=eq.${actorProfile.id}&limit=1`)
    return Array.isArray(data) && data.length > 0
  }

  return false
}

async function annotateTradeActor(result, actorProfile) {
  if (!actorProfile?.id || !actorProfile?.role) return

  if (result?.trade_id) {
    await sbFetch(`/trades?id=eq.${result.trade_id}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        placed_by_user_id: actorProfile.id,
        placed_by_role: actorProfile.role
      })
    })
  } else if (result?.order_id) {
    await sbFetch(`/pending_trade_orders?id=eq.${result.order_id}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        placed_by_user_id: actorProfile.id,
        placed_by_role: actorProfile.role
      })
    })
  }
}

const TICKER_RE = /^[A-Z]{1,5}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function handler(req) {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405)
  }

  // Extract user JWT from Authorization header
  const authHeader = req.headers.get('authorization')
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return jsonResponse({ error: 'Not authenticated' }, 401)
  }
  const userJwt = authHeader.replace('Bearer ', '')
  const actorHeader = req.headers.get('x-actor-authorization')
  const actorJwt = actorHeader?.startsWith('Bearer ') ? actorHeader.replace('Bearer ', '') : null

  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    return jsonResponse({ error: 'Server auth is not configured' }, 500)
  }

  let body
  try {
    body = await req.json()
  } catch {
    return jsonResponse({ error: 'Invalid request body' }, 400)
  }

  const { portfolio_id, ticker, side, dollars, rationale, approval_code } = body

  if (!portfolio_id || !ticker || !side || !dollars) {
    return jsonResponse({ error: 'Missing required fields: portfolio_id, ticker, side, dollars' }, 400)
  }

  // Validate field formats
  if (!UUID_RE.test(portfolio_id)) {
    return jsonResponse({ error: 'Invalid portfolio_id format' }, 400)
  }
  if (!TICKER_RE.test(ticker.toUpperCase())) {
    return jsonResponse({ error: 'Invalid ticker format (1-5 uppercase letters)' }, 400)
  }
  if (side !== 'buy' && side !== 'sell') {
    return jsonResponse({ error: 'Side must be "buy" or "sell"' }, 400)
  }
  const dollarsNum = Number(dollars)
  if (!Number.isFinite(dollarsNum) || dollarsNum <= 0) {
    return jsonResponse({ error: 'Dollars must be a positive number' }, 400)
  }

  const effectiveUser = await fetchUserFromToken(userJwt)
  if (!effectiveUser?.id) {
    return jsonResponse({ error: 'Not authenticated' }, 401)
  }

  const effectiveProfile = await loadProfile(effectiveUser.id)
  if (!effectiveProfile?.role) {
    return jsonResponse({ error: 'Profile not found' }, 403)
  }

  let actorProfile = effectiveProfile
  if (actorJwt) {
    const actorUser = await fetchUserFromToken(actorJwt)
    if (!actorUser?.id) {
      return jsonResponse({ error: 'Original educator session is invalid. Please stop masquerading and sign in again.' }, 401)
    }

    const loadedActorProfile = await loadProfile(actorUser.id)
    if (!loadedActorProfile?.role) {
      return jsonResponse({ error: 'Original educator profile not found.' }, 403)
    }

    const authorized = await actorCanTradeForPortfolio(loadedActorProfile, effectiveUser.id, portfolio_id)
    if (!authorized) {
      return jsonResponse({ error: 'You are not allowed to trade on behalf of this student.' }, 403)
    }

    actorProfile = loadedActorProfile
  }

  // Universe enforcement — if the portfolio belongs to an active competition with a
  // restricted universe, reject trades against tickers outside that universe.
  try {
    const comp = await loadCompetitionForPortfolio(portfolio_id)
    if (comp && comp.status === 'active' && comp.universe?.mode && comp.universe.mode !== 'app_all') {
      let sp500Set = new Set()
      if (comp.universe.mode === 'sp500_via_spy') {
        const date = comp.universe.snapshot_date
        if (!date) return jsonResponse({ error: 'universe_not_snapshotted' }, 503)
        sp500Set = await loadSpyConstituentsAsOf(date)
      }
      assertTickerAllowed(comp.universe, ticker, sp500Set)
    }
  } catch (e) {
    if (e instanceof UniverseError) return jsonResponse({ error: e.message }, 422)
    throw e
  }

  // Fetch live price server-side (the key security fix)
  const livePrice = await fetchLivePrice(ticker.toUpperCase())
  if (!livePrice || livePrice <= 0) {
    return jsonResponse({ error: `Could not fetch live price for ${ticker}` }, 400)
  }

  const portfolio = await loadPortfolio(portfolio_id)
  if (!portfolio) return jsonResponse({ error: 'Portfolio not found' }, 404)
  const violation = await classRuleViolation(portfolio, ticker.toUpperCase(), side, dollarsNum, livePrice)
  if (violation) return jsonResponse({ error: violation }, 422)

  // Fetch benchmark price server-side too, for the portfolio's own benchmark
  const bmTicker = portfolio.benchmark_ticker || 'SPY'
  const bmPrice = await fetchLivePrice(bmTicker)

  // Call the service-only RPC after validating the actor/effective user server-side.
  const rpcRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/place_trade_order_as_user`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      p_user_id: effectiveUser.id,
      p_portfolio_id: portfolio_id,
      p_ticker: ticker,
      p_side: side,
      p_dollars: dollarsNum,
      p_price: livePrice,
      p_rationale: rationale || null,
      p_approval_code: approval_code || null,
      p_benchmark_price: bmPrice || null
    })
  })

  if (!rpcRes.ok) {
    const errText = await rpcRes.text()
    // Extract the human-readable error message from Supabase error JSON
    try {
      const errJson = JSON.parse(errText)
      return jsonResponse({ error: errJson.message || errText }, rpcRes.status)
    } catch {
      return jsonResponse({ error: errText }, rpcRes.status)
    }
  }

  const result = await rpcRes.json()
  await annotateTradeActor(result, actorProfile).catch(e => console.error('annotateTradeActor failed:', e.message))
  if (result?.status === 'queued') {
    return jsonResponse({ ...result, submitted_price: livePrice })
  }
  return jsonResponse({ ...result, price: livePrice })
}
