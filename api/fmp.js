export const config = { runtime: 'edge' }

// Server-side proxy for Financial Modeling Prep, so the key never reaches the
// browser. GET /api/fmp?path=<FMP v3 path with query>. Only the calls the app
// makes are allowed through.
import { FMP_KEY, jsonResponse, fetchUserFromToken } from './_lib/supabase.js'

const BASE = 'https://financialmodelingprep.com/api/v3'
// A symbol starts with a letter, digit or ^, so it can never be "." or "..".
const SYM = '[A-Za-z0-9^][A-Za-z0-9.^-]{0,11}'
const LIST = `${SYM}(?:,${SYM}){0,499}`

const ROUTES = [
  [new RegExp(`^/quote/${LIST}$`), []],
  [new RegExp(`^/profile/${LIST}$`), []],
  [new RegExp(`^/historical-price-full/${LIST}$`), ['from', 'to', 'serietype']],
  [new RegExp(`^/historical-chart/5min/${SYM}$`), []],
  [new RegExp(`^/etf-holder/${SYM}$`), []],
  [/^\/(sp500|dowjones|nasdaq)_constituent$/, []],
  [/^\/stock\/(gainers|losers)$/, []],
  [/^\/search$/, ['query', 'limit']],
  [/^\/stock-screener$/, [
    'sector', 'industry', 'marketCapMoreThan', 'marketCapLowerThan', 'priceMoreThan', 'priceLowerThan',
    'volumeMoreThan', 'volumeLowerThan', 'exchange', 'country', 'dividendMoreThan', 'dividendLowerThan',
    'betaLowerThan', 'betaMoreThan', 'isEtf', 'isActivelyTrading', 'limit'
  ]]
]

// The FMP path to fetch, or null when the request is not on the list.
export function allowedPath(path) {
  const [route, query = ''] = String(path || '').split(/\?(.*)/s)
  const match = ROUTES.find(([re]) => re.test(route))
  if (!match) return null
  const params = new URLSearchParams(query)
  const kept = new URLSearchParams()
  for (const key of match[1]) {
    if (params.has(key)) kept.set(key, params.get(key))
  }
  const qs = kept.toString()
  return qs ? `${route}?${qs}` : route
}

const cache = new Map()
const TTL_MS = 30_000

export default async function handler(req) {
  if (req.method !== 'GET') return jsonResponse({ error: 'Method not allowed' }, 405)

  const path = allowedPath(new URL(req.url).searchParams.get('path'))
  if (!path) return jsonResponse({ error: 'Unsupported request' }, 400)

  // Signed-out public profiles price their holdings; everything else needs a user.
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  const publicCall = /^\/quote\/[^,]+(,[^,]+){0,49}$/.test(path)
  if (!publicCall && !(token && (await fetchUserFromToken(token))?.id)) {
    return jsonResponse({ error: 'Not authenticated' }, 401)
  }
  if (!FMP_KEY) return jsonResponse({ error: 'Market data is not configured' }, 503)

  const hit = cache.get(path)
  if (hit && Date.now() - hit.at < TTL_MS) return jsonResponse(hit.data)

  try {
    const res = await fetch(`${BASE}${path}${path.includes('?') ? '&' : '?'}apikey=${FMP_KEY}`)
    if (!res.ok) return jsonResponse({ error: `FMP API error: ${res.status}` }, 502)
    const data = await res.json()
    if (cache.size >= 500) cache.delete(cache.keys().next().value)
    cache.set(path, { at: Date.now(), data })
    return jsonResponse(data)
  } catch {
    // Never echo the upstream error: its URL carries the key.
    return jsonResponse({ error: 'Market data is unavailable' }, 502)
  }
}
