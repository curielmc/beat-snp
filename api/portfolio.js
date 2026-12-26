export const config = { runtime: 'edge' }

// Reset or close a portfolio. Server-side so the history snapshot is priced
// with live quotes rather than numbers the browser sends.
import { SUPABASE_URL, SUPABASE_SERVICE_KEY, FMP_KEY, sbFetch, jsonResponse, fetchUserFromToken } from './_lib/supabase.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function livePrices(portfolioId) {
  const held = await sbFetch(`/holdings?portfolio_id=eq.${portfolioId}&select=ticker`)
  if (!FMP_KEY || !held?.length) return {}
  try {
    const symbols = held.map(h => encodeURIComponent(h.ticker)).join(',')
    const quotes = await fetch(`https://financialmodelingprep.com/api/v3/quote/${symbols}?apikey=${FMP_KEY}`).then(r => r.json())
    return Object.fromEntries((quotes || []).filter(q => q.price > 0).map(q => [q.symbol, q.price]))
  } catch {
    return {} // the snapshot falls back to average cost
  }
}

export default async function handler(req) {
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405)

  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  const user = token ? await fetchUserFromToken(token) : null
  if (!user?.id) return jsonResponse({ error: 'Not authenticated' }, 401)

  const { action, portfolio_id } = await req.json().catch(() => ({}))
  if (action !== 'reset' && action !== 'close') return jsonResponse({ error: 'Invalid action' }, 400)
  if (!UUID_RE.test(String(portfolio_id))) return jsonResponse({ error: 'Invalid portfolio_id' }, 400)

  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/restart_portfolio_as_user`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      p_user_id: user.id,
      p_portfolio_id: portfolio_id,
      p_close: action === 'close',
      p_prices: await livePrices(portfolio_id)
    })
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) return jsonResponse({ error: data.message || 'Request failed' }, res.status)
  return jsonResponse(data)
}
