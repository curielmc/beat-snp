export const config = { runtime: 'edge' }

// The only thing a signed-out visitor gets: display name and score. Holdings,
// cash, trades and ids stay server side. `username` is included only for
// people who opted in to a public profile, so the name can link to it.
import { sbFetch, jsonResponse } from './_lib/supabase.js'
import { fmpBatchQuotes } from './_lib/leaderboard.js'

const TTL_MS = 60 * 1000
let cache = null

export function scoreRows(portfolios, holdings, profiles, groups, prices) {
  const person = new Map(profiles.map(p => [p.id, p]))
  const groupName = new Map(groups.map(g => [g.id, g.name]))
  const invested = new Map()
  for (const h of holdings) {
    const price = prices[h.ticker] ?? Number(h.avg_cost || 0)
    invested.set(h.portfolio_id, (invested.get(h.portfolio_id) || 0) + Number(h.shares || 0) * price)
  }
  return portfolios.map(p => {
    const prof = p.owner_type === 'group' ? null : person.get(p.owner_id)
    const start = Number(p.starting_cash)
    const total = (invested.get(p.id) || 0) + Number(p.cash_balance || 0)
    const name = p.owner_type === 'group' ? groupName.get(p.owner_id) : prof?.full_name
    return {
      // Sign-up falls back to the email address as the name; never publish it.
      name: name && !name.includes('@') ? name : 'Investor',
      score: start > 0 ? Math.round((total - start) / start * 10000) / 100 : 0,
      username: prof?.is_public ? prof.username || null : null
    }
  }).sort((a, b) => b.score - a.score)
}

const inList = ids => ids.map(encodeURIComponent).join(',')

export default async function handler(req) {
  if (req.method !== 'GET') return jsonResponse({ error: 'Method not allowed' }, 405)
  if (cache && Date.now() - cache.at < TTL_MS) return jsonResponse({ entries: cache.entries })

  try {
    const portfolios = await sbFetch('/portfolios?is_public=eq.true&select=id,owner_type,owner_id,cash_balance,starting_cash') || []
    const ids = type => [...new Set(portfolios.filter(p => (p.owner_type === 'group') === type).map(p => p.owner_id))]
    const [holdings, profiles, groups] = await Promise.all([
      portfolios.length ? sbFetch(`/holdings?portfolio_id=in.(${inList(portfolios.map(p => p.id))})&select=portfolio_id,ticker,shares,avg_cost`) : [],
      ids(false).length ? sbFetch(`/profiles?id=in.(${inList(ids(false))})&select=id,full_name,username,is_public`) : [],
      ids(true).length ? sbFetch(`/groups?id=in.(${inList(ids(true))})&select=id,name`) : []
    ])
    const prices = await fmpBatchQuotes([...new Set((holdings || []).map(h => h.ticker))])
    cache = { at: Date.now(), entries: scoreRows(portfolios, holdings || [], profiles || [], groups || [], prices) }
    return jsonResponse({ entries: cache.entries })
  } catch (error) {
    console.error('public-leaderboard failed:', error)
    return jsonResponse({ error: 'Leaderboard unavailable' }, 500)
  }
}
