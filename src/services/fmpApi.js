import { supabase } from '../lib/supabase'

// All market data goes through /api/fmp; the FMP key stays on the server.
export async function fmpFetch(endpoint) {
  const { data: { session } } = await supabase.auth.getSession()
  const res = await fetch(`/api/fmp?path=${encodeURIComponent(endpoint)}`, {
    headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}
  })
  if (!res.ok) throw new Error(`FMP API error: ${res.status}`)
  return res.json()
}

export async function getQuote(ticker) {
  const data = await fmpFetch(`/quote/${ticker}`)
  return data?.[0] || null
}

export async function getBatchQuotes(tickers) {
  if (!tickers.length) return []
  const csv = tickers.join(',')
  return fmpFetch(`/quote/${csv}`)
}

export async function getHistoricalDaily(ticker, from, to) {
  let endpoint = `/historical-price-full/${ticker}?serietype=line`
  if (from) endpoint += `&from=${from}`
  if (to) endpoint += `&to=${to}`
  const data = await fmpFetch(endpoint)
  return data?.historical || []
}

const US_EXCHANGES = ['NYSE', 'NASDAQ', 'AMEX', 'NYSEArca', 'NYSEMkt', 'BATS', 'CBOE']

export async function searchStocks(query) {
  const data = await fmpFetch(`/search?query=${encodeURIComponent(query)}&limit=40`)
  return (data || []).filter(r => US_EXCHANGES.includes(r.exchangeShortName)).slice(0, 20)
}

export async function getBatchHistoricalClose(tickers, dateStr) {
  if (!tickers.length) return {}
  // Fetch a small window around the target date to handle weekends/holidays
  const target = new Date(dateStr)
  const from = new Date(target.getTime() - 7 * 86400000).toISOString().split('T')[0]
  const to = dateStr
  const csv = tickers.join(',')

  try {
    const data = await fmpFetch(`/historical-price-full/${csv}?from=${from}&to=${to}`)

    const result = {}
    // FMP returns { historicalStockList: [...] } for multiple tickers, or { historical: [...] } for single
    const stockList = data?.historicalStockList || [{ symbol: tickers[0], historical: data?.historical || [] }]
    for (const stock of stockList) {
      const hist = stock.historical || []
      // Pick closest trading day at or before target — hist is newest-first
      const sorted = [...hist].sort((a, b) => new Date(b.date) - new Date(a.date))
      const match = sorted.find(d => new Date(d.date) <= target)
      if (match) {
        result[stock.symbol] = match.adjClose ?? match.close
      }
    }

    // For any tickers that didn't get prices, try fetching individually
    const missingTickers = tickers.filter(t => result[t] === undefined)
    if (missingTickers.length > 0) {
      console.log(`[FMP] ${missingTickers.length} tickers missing from batch call, fetching individually:`, missingTickers)
      const individualResults = await Promise.all(
        missingTickers.map(ticker =>
          fmpFetch(`/historical-price-full/${ticker}?from=${from}&to=${to}`)
            .then(data => {
              const hist = data?.historical || []
              const sorted = [...hist].sort((a, b) => new Date(b.date) - new Date(a.date))
              const match = sorted.find(d => new Date(d.date) <= target)
              if (match) {
                return { [ticker]: match.adjClose ?? match.close }
              }
              return {}
            })
            .catch(err => {
              console.error(`[FMP] Failed to fetch ${ticker}:`, err)
              return {}
            })
        )
      )
      // Merge individual results
      for (const indResult of individualResults) {
        Object.assign(result, indResult)
      }
    }

    return result
  } catch (e) {
    console.error('Failed to fetch historical closes:', e)
    return {}
  }
}

export async function getBatchProfiles(tickers) {
  if (!tickers.length) return []
  const csv = tickers.join(',')
  return fmpFetch(`/profile/${csv}`)
}

export async function getCompanyProfile(ticker) {
  const data = await fmpFetch(`/profile/${ticker}`)
  return data?.[0] || null
}

export async function getGainers() {
  const data = await fmpFetch('/stock/gainers')
  return (data || []).filter(r => US_EXCHANGES.includes(r.exchangeShortName))
}

export async function getLosers() {
  const data = await fmpFetch('/stock/losers')
  return (data || []).filter(r => US_EXCHANGES.includes(r.exchangeShortName))
}

export async function screenStocks(params = {}) {
  const query = new URLSearchParams()
  if (params.sector) query.set('sector', params.sector)
  if (params.industry) query.set('industry', params.industry)
  if (params.marketCapMoreThan) query.set('marketCapMoreThan', params.marketCapMoreThan)
  if (params.marketCapLowerThan) query.set('marketCapLowerThan', params.marketCapLowerThan)
  if (params.priceMoreThan) query.set('priceMoreThan', params.priceMoreThan)
  if (params.priceLowerThan) query.set('priceLowerThan', params.priceLowerThan)
  if (params.volumeMoreThan) query.set('volumeMoreThan', params.volumeMoreThan)
  if (params.volumeLowerThan) query.set('volumeLowerThan', params.volumeLowerThan)
  if (params.exchange) query.set('exchange', params.exchange)
  if (params.country) query.set('country', params.country)
  if (params.dividendMoreThan != null) query.set('dividendMoreThan', params.dividendMoreThan)
  if (params.dividendLowerThan != null) query.set('dividendLowerThan', params.dividendLowerThan)
  if (params.betaLowerThan) query.set('betaLowerThan', params.betaLowerThan)
  if (params.betaMoreThan) query.set('betaMoreThan', params.betaMoreThan)
  if (params.isEtf !== undefined) query.set('isEtf', params.isEtf)
  if (params.isActivelyTrading !== undefined) query.set('isActivelyTrading', params.isActivelyTrading)
  query.set('limit', params.limit || 50)
  return fmpFetch(`/stock-screener?${query.toString()}`)
}

export async function getSPYHoldings() {
  return fmpFetch('/etf-holder/SPY')
}

export async function getSP500Constituents() {
  return fmpFetch('/sp500_constituent')
}

export async function getETFInfo(ticker) {
  return fmpFetch(`/etf-holder/${ticker}`)
}

export async function screenStocksMultiCountry(countries, params = {}) {
  const limit = Math.ceil((params.limit || 50) / countries.length)
  const calls = countries.map(c => screenStocks({ ...params, country: c, limit }))
  const results = await Promise.all(calls)
  return results.flat().sort((a, b) => (b.marketCap || 0) - (a.marketCap || 0)).slice(0, params.limit || 50)
}
