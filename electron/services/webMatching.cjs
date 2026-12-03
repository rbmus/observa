const fs = require('node:fs')
const { getDomain } = require('tldts')
const { cleanComparableName, normalizeMatchName } = require('./analyzer.cjs')
const { searchPublicResults } = require('./marketAi.cjs')
const { embeddingText, matchingQualifiers, webPairKey } = require('./semanticMatching.cjs')

const CACHE_TTL = 24 * 60 * 60_000
const MAX_CACHED_NAMES = 400
const NON_PRODUCT_PATH = /^(?:\/(?:[a-z]{2}(?:-[a-z]{2})?)?)?\/(?:search|catalog|store|shop|products|category|support|help|hub)(?:\.[a-z]+)?$/i

function resultKey(value) {
  try {
    const url = new URL(value)
    const pathname = url.pathname.replace(/\/+$/, '')
    if (NON_PRODUCT_PATH.test(pathname) || /(?:^|\/)(?:search|results|tag|category)(?:\/|$)/i.test(pathname)) return null
    if (url.protocol !== 'https:' || url.username || url.password) return null
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_.+|ref|referrer|hl|fbclid|gclid)$/i.test(key)) url.searchParams.delete(key)
    }
    url.searchParams.sort()
    return { key: `${url.hostname.replace(/^www\./, '')}${pathname}${url.search}`,
      homepage: !pathname, brand: pathname ? null : getDomain(url.hostname)?.split('.')[0] }
  } catch { return null }
}

function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0
  let score = 0
  for (let i = 0; i < a.length; i++) score += a[i] * b[i]
  return score
}

function acceptsBrandPage(brand, left, right) {
  const clean = name => embeddingText(name).replace(/\b(?:ai|search|online)\b/g, '').replace(/[^a-z0-9]/g, '')
  return brand?.length >= 5 && clean(left) === brand && clean(right) === brand
}

function createWebMatching({ embed, search = searchPublicResults, file }) {
  const cache = new Map()
  const attempted = new Map()
  const confirmed = new Set()
  if (file) {
    try {
      const pairs = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (Array.isArray(pairs)) for (const pair of pairs.slice(-2000)) {
        if (typeof pair === 'string') confirmed.add(pair)
      }
    } catch { /* missing or unreadable cache */ }
  }

  function remember(pair) {
    confirmed.add(pair)
    if (confirmed.size > 2000) confirmed.delete(confirmed.values().next().value)
    if (!file) return
    try {
      fs.writeFileSync(`${file}.tmp`, JSON.stringify([...confirmed]), 'utf8')
      fs.renameSync(`${file}.tmp`, file)
    } catch (error) {
      console.error('[OBSERVA] Кэш веб-проверки:', error.code || error.message)
    }
  }

  async function lookup(name) {
    const key = embeddingText(name)
    const cached = cache.get(key)
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.results
    const results = (await search(name.slice(0, 180))).slice(0, 4)
      .map(result => ({ ...resultKey(result.url), text: embeddingText(result.title.split(' | ')[0]) }))
      .filter(result => result.key && result.text)
    if (cache.size >= MAX_CACHED_NAMES) cache.delete(cache.keys().next().value)
    cache.set(key, { results, at: Date.now() })
    return results
  }

  async function verify(suggestions, isQuitting = () => false) {
    let checked = 0
    for (const { offers: [a, b] } of suggestions) {
      if (isQuitting()) break
      const left = cleanComparableName(a.productName)
      const right = cleanComparableName(b.productName)
      const pair = webPairKey(left, right)
      if (confirmed.has(pair) || Date.now() - (attempted.get(pair) || 0) < CACHE_TTL) continue
      if (a.currency.toUpperCase() !== b.currency.toUpperCase() ||
          normalizeMatchName(left).variant !== normalizeMatchName(right).variant || !matchingQualifiers(left, right)) continue
      const webLeft = await lookup(left)
      if (isQuitting()) break
      const webRight = await lookup(right)
      const titles = webLeft.filter(item => (!item.homepage || acceptsBrandPage(item.brand, left, right)) &&
        webRight.some(other => other.key === item.key)).map(item => item.text)
      if (titles.length) {
        const names = [embeddingText(left), embeddingText(right)]
        const vectors = await embed([...names, ...titles])
        if (titles.some(title => names.every(name => cosine(vectors.get(name), vectors.get(title)) >= 0.77))) {
          remember(pair)
        }
      }
      if (attempted.size >= 1000) attempted.delete(attempted.keys().next().value)
      attempted.set(pair, Date.now())
      if (++checked === 3) break
    }
    return { checked, confirmed }
  }

  return { verify, confirmed }
}

module.exports = { createWebMatching }
