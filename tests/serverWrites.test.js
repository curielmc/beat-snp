import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

process.env.SUPABASE_URL = 'http://sb'
process.env.SUPABASE_SERVICE_KEY = 'svc'
process.env.FMP_API_KEY = 'test-fmp-key'

const { allowedPath, default: fmp } = await import('../api/fmp.js')
const { fundRestrictions, checkBuy, checkSell } = await import('../api/_lib/tradeRules.js')
const portfolioApi = (await import('../api/portfolio.js')).default

const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
const get = (path, token) => fmp(new Request(`http://x/api/fmp?path=${encodeURIComponent(path)}`, {
  headers: token ? { Authorization: `Bearer ${token}` } : {}
}))

test('proxy allows only the calls the app makes and drops unknown parameters', () => {
  assert.equal(allowedPath('/quote/AAPL,BRK.B,^GSPC'), '/quote/AAPL,BRK.B,^GSPC')
  assert.equal(allowedPath('/search?query=app&limit=40&apikey=other'), '/search?query=app&limit=40')
  for (const bad of ['/quote/..', '/quote/A/../../etc', '/income-statement/AAPL', 'https://evil.test/quote/A', '', null]) {
    assert.equal(allowedPath(bad), null, String(bad))
  }
})

test('proxy adds the key upstream, never returns it, and requires a user beyond quotes', async () => {
  const seen = []
  global.fetch = async url => {
    seen.push(String(url))
    if (String(url).endsWith('/auth/v1/user')) return json({ id: 'me' })
    if (String(url).includes('/profile/FAIL')) throw new Error(`boom ${url}`)
    return json([{ symbol: 'AAPL' }])
  }
  const anonymous = await get('/quote/AAPL')
  assert.equal(anonymous.status, 200)
  assert.ok(!(await anonymous.text()).includes('test-fmp-key'))
  assert.ok(seen[0].endsWith('apikey=test-fmp-key'))
  assert.equal((await get('/profile/AAPL')).status, 401)
  assert.equal((await get('/profile/AAPL', 'jwt')).status, 200)
  const failed = await get('/profile/FAIL', 'jwt')
  assert.equal(failed.status, 502)
  assert.ok(!(await failed.text()).includes('test-fmp-key'))
  assert.equal((await get('/nope', 'jwt')).status, 400)
})

test('nothing in the browser code holds an FMP key or calls FMP directly', () => {
  for (const file of readdirSync('src', { recursive: true })) {
    if (!/\.(js|vue)$/.test(file)) continue
    const text = readFileSync(`src/${file}`, 'utf8')
    assert.ok(!/VITE_FMP|financialmodelingprep\.com\/api/.test(text), file)
  }
})

test('class restrictions refuse what the browser refused', () => {
  const holdings = [{ ticker: 'AAPL', shares: 10, avg_cost: 100 }, { ticker: 'XOM', shares: 10, avg_cost: 100 }]
  const profiles = { AAPL: { sector: 'Tech' }, XOM: { sector: 'Energy' }, MSFT: { sector: 'Tech' } }
  const buy = restrictions => checkBuy({ ticker: 'MSFT', dollars: 1000, restrictions, holdings, cash: 8000, prices: {}, profiles, quote: {} })

  assert.equal(buy({}), null)
  assert.match(buy({ maxPositionPct: 5 }), /per position/)
  assert.match(buy({ maxStocksPerPortfolio: 2 }), /maximum of 2/)
  assert.match(buy({ maxStocksPerSector: 1 }), /per sector/)
  assert.match(buy({ maxSectorPct: 15 }), /per sector/)
  assert.match(buy({ minSectors: 3, maxStocksPerPortfolio: 3 }), /more sector/)
  assert.match(buy({ requireDividends: true }), /dividend/)

  const sell = dollars => checkSell({ ticker: 'XOM', dollars, price: 100, restrictions: { minSectors: 2 }, holdings, profiles })
  assert.match(sell(1000), /at least 2 sectors/)
  assert.equal(sell(500), null)

  assert.deepEqual(fundRestrictions({ universe: 'any', byFund: { 2: { universe: 'dow30' } } }, 2), { universe: 'dow30' })
  assert.deepEqual(fundRestrictions({ universe: 'any' }, 1), { universe: 'any' })
})

test('reset and close need a signed-in user and pass server prices', async () => {
  const call = (body, token) => portfolioApi(new Request('http://x/api/portfolio', {
    method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body)
  }))
  const id = '10000000-0000-0000-0000-000000000001'
  let sent
  global.fetch = async (url, options) => {
    const u = String(url)
    if (u.endsWith('/auth/v1/user')) return json({ id: 'me' })
    if (u.includes('/holdings?')) return json([{ ticker: 'AAPL' }])
    if (u.includes('financialmodelingprep')) return json([{ symbol: 'AAPL', price: 200 }])
    sent = JSON.parse(options.body)
    return json({ success: true })
  }
  assert.equal((await call({ action: 'reset', portfolio_id: id })).status, 401)
  assert.equal((await call({ action: 'delete', portfolio_id: id }, 'jwt')).status, 400)
  assert.equal((await call({ action: 'close', portfolio_id: id, p_prices: { AAPL: 1e9 } }, 'jwt')).status, 200)
  assert.deepEqual(sent, { p_user_id: 'me', p_portfolio_id: id, p_close: true, p_prices: { AAPL: 200 } })
})
