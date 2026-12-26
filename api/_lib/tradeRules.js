// Class restrictions for group funds. These ran only in the browser
// (src/stores/portfolio.js); the rules are unchanged, now enforced on the
// trade endpoint. Frequency, approval code and rationale live in the database.

export function fundRestrictions(classRestrictions, fundNumber) {
  const all = classRestrictions || {}
  return all.byFund?.[String(fundNumber || '1')] || all
}

export const UNIVERSE_LABELS = { sp500: 'S&P 500', dow30: 'Dow Jones 30', nasdaq100: 'NASDAQ 100' }

export function needsProfiles(restrictions, side) {
  if (side === 'sell') return !!restrictions.minSectors
  return !!(restrictions.maxStocksPerSector || restrictions.maxSectorPct ||
    restrictions.maxStocksPerPortfolio || restrictions.minSectors)
}

const sectorsOf = (tickers, profiles) =>
  Object.fromEntries(tickers.map(t => [t, profiles[t]?.sector || 'Unknown']))

// Returns the refusal message, or null when the buy is allowed.
export function checkBuy({ ticker, dollars, restrictions, holdings, cash, prices, profiles, quote }) {
  const value = h => h.shares * (prices[h.ticker] || h.avg_cost)
  const held = holdings.map(h => h.ticker)
  const isNew = !held.includes(ticker)
  const total = holdings.reduce((s, h) => s + value(h), 0) + Number(cash)
  const current = holdings.find(h => h.ticker === ticker)

  if (restrictions.maxPositionPct) {
    const next = (current ? value(current) : 0) + dollars
    const pct = total > 0 ? (next / total) * 100 : 0
    if (pct > restrictions.maxPositionPct) {
      return `This trade would put ${pct.toFixed(1)}% of your portfolio in ${ticker}. Max ${restrictions.maxPositionPct}% per position allowed.`
    }
  }

  if (needsProfiles(restrictions, 'buy')) {
    if (restrictions.maxStocksPerPortfolio && isNew && held.length >= restrictions.maxStocksPerPortfolio) {
      return `Your portfolio already has ${held.length} stocks. Your class is restricted to a maximum of ${restrictions.maxStocksPerPortfolio} unique stocks per fund.`
    }

    const sector = profiles[ticker]?.sector || 'Unknown'
    const sectorMap = sectorsOf(held, profiles)
    const sectors = new Set(Object.values(sectorMap))

    if (restrictions.minSectors && restrictions.maxStocksPerPortfolio && !(isNew && !sectors.has(sector))) {
      const slots = restrictions.maxStocksPerPortfolio - held.length
      const needed = restrictions.minSectors - sectors.size
      if (sectors.has(sector) && slots <= needed && needed > 0) {
        return `You need ${needed} more sector(s) but only have ${slots} stock slot(s) left. You must buy a stock in a new sector.`
      }
    }

    if (restrictions.maxStocksPerSector) {
      const count = held.filter(t => sectorMap[t] === sector).length
      if (count >= restrictions.maxStocksPerSector) {
        return `You already have ${count} stock${count > 1 ? 's' : ''} in ${sector}. Max ${restrictions.maxStocksPerSector} per sector allowed.`
      }
    }

    if (restrictions.maxSectorPct) {
      const inSector = holdings.filter(h => sectorMap[h.ticker] === sector).reduce((s, h) => s + value(h), 0)
      const pct = total > 0 ? ((inSector + dollars) / total) * 100 : 0
      if (pct > restrictions.maxSectorPct) {
        return `This trade would put ${pct.toFixed(1)}% of your portfolio in ${sector}. Max ${restrictions.maxSectorPct}% per sector allowed.`
      }
    }
  }

  if (restrictions.requireDividends && !(quote?.dividendYield > 0 || profiles[ticker]?.lastDiv > 0)) {
    return `${ticker} does not pay a dividend. Your class is restricted to dividend-paying stocks only.`
  }
  return null
}

export function checkSell({ ticker, dollars, price, restrictions, holdings, profiles }) {
  if (!restrictions.minSectors) return null
  const held = holdings.map(h => h.ticker)
  const sectorMap = sectorsOf(held, profiles)
  const sectors = new Set(Object.values(sectorMap))
  const sector = profiles[ticker]?.sector || 'Unknown'
  const holding = holdings.find(h => h.ticker === ticker)

  // Selling more than 90% of the only stock in a sector counts as leaving it.
  if (holding && held.filter(t => sectorMap[t] === sector).length === 1 &&
      sectors.size <= restrictions.minSectors && dollars / price >= holding.shares * 0.9) {
    return `You must maintain holdings in at least ${restrictions.minSectors} sectors. Selling ${ticker} would leave you with only ${sectors.size - 1} sectors.`
  }
  return null
}
