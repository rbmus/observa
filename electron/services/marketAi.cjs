const axios = require('axios')
const cheerio = require('cheerio')
const { getDomain } = require('tldts')
const { cleanComparableName } = require('./analyzer.cjs')

const MAX_STORES = 24
const MAX_OFFERS_PER_STORE = 64
const MIN_SIMILARITY = 0.72

function catalog(offers) {
  const unique = new Map()
  for (const offer of offers) {
    if (offer.missingSince) continue
    const name = cleanComparableName(offer.productName)
    if (!name) continue
    const text = name.toLocaleLowerCase('ru').slice(0, 200)
    if (!unique.has(text)) unique.set(text, { name, text })
  }
  const items = [...unique.values()].sort((a, b) => a.text.localeCompare(b.text, 'ru'))
  if (items.length <= MAX_OFFERS_PER_STORE) return items
  return Array.from({ length: MAX_OFFERS_PER_STORE }, (_, index) =>
    items[Math.round(index * (items.length - 1) / (MAX_OFFERS_PER_STORE - 1))])
}

function cosine(a, b) {
  let score = 0
  for (let i = 0; i < a.length; i++) score += a[i] * b[i]
  return Math.min(1, Math.max(-1, score))
}

function compareCatalogs(own, other, embeddings) {
  const ownMatches = []
  const coveredOther = new Set()
  let otherScore = 0
  const bestByOther = new Map()
  for (const product of own) {
    let best
    for (const candidate of other) {
      const score = cosine(embeddings.get(product.text), embeddings.get(candidate.text))
      if (score < MIN_SIMILARITY) continue
      bestByOther.set(candidate.text, Math.max(score, bestByOther.get(candidate.text) || 0))
      if (!best || score > best.score) best = { ownName: product.name, otherName: candidate.name, key: candidate.text, score }
    }
    if (best) ownMatches.push(best)
  }
  if (!ownMatches.length) return null
  for (const score of bestByOther.values()) otherScore += score
  ownMatches.sort((a, b) => b.score - a.score)
  const ownScore = ownMatches.reduce((sum, match) => sum + match.score, 0)
  const examples = []
  for (const match of ownMatches) {
    if (coveredOther.has(match.key)) continue
    coveredOther.add(match.key)
    examples.push({ ownName: match.ownName, otherName: match.otherName })
    if (examples.length === 3) break
  }
  return {
    score: Math.round(100 * (0.7 * ownScore / own.length + 0.3 * otherScore / other.length)),
    similarCount: ownMatches.length,
    examples
  }
}

function pricePosition(priceMatrix, ownId) {
  const comparisons = []
  for (const row of priceMatrix) {
    const own = row.ownOffers.filter(offer => offer.storeId === ownId && !offer.stale && offer.price > 0)
      .reduce((best, offer) => !best || offer.price < best.price ? offer : best, null)
    const other = row.offers.filter(offer => offer.role !== 'own' && !offer.stale && offer.price > 0)
      .reduce((best, offer) => !best || offer.price < best.price ? offer : best, null)
    if (!own || !other) continue
    const percent = 100 * (own.price - other.price) / other.price
    comparisons.push({ name: row.productName, currency: row.currency, ownPrice: own.price, competitorPrice: other.price,
      competitorName: other.storeName, percent })
  }
  comparisons.sort((a, b) => a.percent - b.percent)
  const higher = comparisons.filter(item => item.percent > 0)
  const lower = comparisons.filter(item => item.percent < 0)
  return {
    total: comparisons.length,
    higher: higher.length,
    lower: lower.length,
    equal: comparisons.length - higher.length - lower.length,
    higherExamples: higher.slice(-3).reverse(),
    lowerExamples: lower.slice(0, 3)
  }
}

function hostKey(url) {
  try {
    const { hostname } = new URL(url)
    return getDomain(hostname, { allowPrivateDomains: true }) || hostname
  } catch {
    return null
  }
}

function searchUrl(href) {
  try {
    const address = new URL(href, 'https://duckduckgo.com')
    const url = address.hostname === 'duckduckgo.com' && address.pathname === '/l/'
      ? new URL(address.searchParams.get('uddg')) : address
    if (url.protocol === 'https:' && !url.username && !url.password && hostKey(url.href) !== 'duckduckgo.com') return url.href
  } catch { /* skip malformed links */ }
  return null
}

async function searchShops(query) {
  let response
  try {
    response = await axios.get('https://lite.duckduckgo.com/lite/', {
      params: { q: query }, headers: { 'User-Agent': 'Mozilla/5.0' },
      maxRedirects: 2, maxContentLength: 1024 * 1024, timeout: 12_000
    })
  } catch {
    throw new Error('Веб-поиск недоступен. Попробуйте позже.')
  }
  const $ = cheerio.load(response.data)
  if (response.status === 202 || $('#anomaly-modal').length) throw new Error('Веб-поиск временно ограничил запросы.')
  const results = []
  $('a.result-link').each((_, element) => {
    const link = $(element)
    const title = link.text().trim().slice(0, 200)
    const description = link.closest('tr').next('tr').find('.result-snippet').text().trim().slice(0, 320)
    const url = searchUrl(link.attr('href'))
    if (title && description && url) results.push({ title, description, url })
  })
  return results.slice(0, 30)
}

function createMarketAi({ embed, search = searchShops }) {
  let active = false

  const run = async (summary, stores, storeId, query) => {
    const ownStore = stores.find(store => store.id === storeId && store.role === 'own' && store.enabled !== false)
    if (!ownStore) throw new Error('Выберите включённый источник с ролью «Мой магазин».')
    const byStore = Map.groupBy(summary.allOffers, offer => offer.storeId)
    const own = catalog(byStore.get(storeId) || [])
    if (!own.length) throw new Error('В выбранном магазине пока нет позиций для сравнения.')
    if (active) throw new Error('Анализ уже выполняется. Дождитесь результата.')
    active = true
    try {
      if (query) {
        const knownDomains = new Set(stores.map(store => hostKey(store.url)))
        const seen = new Set()
        const pages = (await search(query)).filter(page => {
          const key = hostKey(page.url)
          if (!key || knownDomains.has(key) || seen.has(key)) return false
          seen.add(key)
          return true
        }).map(page => ({ ...page, text: `${page.title}. ${page.description}` }))
        if (!pages.length) return []
        const embeddings = await embed([...own, ...pages].map(item => item.text))
        return pages.map(({ text, ...page }) => {
          const examples = own.map(item => ({ name: item.name, score: cosine(embeddings.get(item.text), embeddings.get(text)) }))
            .filter(item => item.score >= MIN_SIMILARITY)
            .sort((a, b) => b.score - a.score).slice(0, 3)
          return { ...page, score: Math.round(100 * (examples[0]?.score || 0)), examples: examples.map(item => item.name) }
        }).filter(page => page.score).sort((a, b) => b.score - a.score).slice(0, 6)
      }
      const competitors = stores.filter(store => store.role !== 'own' && store.enabled !== false)
        .map(store => ({ store, items: catalog(byStore.get(store.id) || []) }))
        .filter(group => group.items.length)
      const sample = competitors.slice(0, MAX_STORES)
      const similarities = []
      if (sample.length) {
        const embeddings = await embed([...own, ...sample.flatMap(group => group.items)].map(item => item.text))
        for (const { store, items } of sample) {
          const comparison = compareCatalogs(own, items, embeddings)
          if (comparison) similarities.push({
            storeId: store.id, name: store.name, url: store.url, ...comparison
          })
        }
        similarities.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'ru'))
      }
      return {
        storeId, ownSample: own.length, analyzedStores: sample.length, availableStores: competitors.length,
        similarities: similarities.slice(0, 8), pricePosition: pricePosition(summary.priceMatrix, storeId)
      }
    } finally {
      active = false
    }
  }

  return {
    analyze: (summary, stores, storeId) => run(summary, stores, storeId),
    discover: (summary, stores, storeId, query) => {
      if (typeof query !== 'string' || query.trim().length < 3 || query.length > 200) {
        throw new Error('Введите поисковый запрос длиной от 3 до 200 символов.')
      }
      return run(summary, stores, storeId, query.trim())
    }
  }
}

module.exports = { createMarketAi }
