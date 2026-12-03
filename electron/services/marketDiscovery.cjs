const fs = require('node:fs/promises')
const { readFileSync } = require('node:fs')
const { randomUUID } = require('node:crypto')
const { discoveryKey, sourceKey } = require('./marketAi.cjs')

const DAY = 24 * 60 * 60_000
const RETRY_DELAY = 60 * 60_000
const TICK = 15 * 60_000
const MAX_RESULTS = 20

function queriesFor(offers, offset) {
  const categories = new Map()
  for (const offer of offers) {
    if (offer.missingSince || !(offer.price > 0) || /https?:|@|заявк|выберите|оплат[аи] услуг|товар без названия/i.test(offer.productName)) continue
    const name = offer.productName.split('·')[0]
      .replace(/(?:[$€£₽₺]\s*\d[\d ,.]*|\d[\d ,.]*\s*(?:[$€£₽₺]|usd|eur|gbp|rub|try|руб(?:лей|ля)?)(?=$|\s))/giu, '')
      .replace(/\b\d+\s*(?:мес\p{L}*|месяц\p{L}*|дне[йя]|дня|month\w*|year\w*)/giu, '')
      .replace(/\s+/g, ' ').trim()
    if (name.length >= 5 && name.length <= 110 && /\p{L}/u.test(name)) categories.set(name, (categories.get(name) || 0) + 1)
  }
  const names = [...categories.keys()].sort((a, b) => categories.get(b) - categories.get(a) || a.localeCompare(b, 'ru'))

  if (!names.length) return []
  const step = 1
  return [...new Set([offset % names.length, (offset + step) % names.length])]
    .map(index => `${names[index]} купить онлайн`)
}

function createMarketDiscovery({ file, ai, ready, getStores, getSummary, onChange = () => {}, onFind = () => {}, now = Date.now }) {
  let state = { enabled: true, stores: {}, seen: [] }
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    if (saved && saved.stores && Array.isArray(saved.seen)) state = saved
  } catch { /* start with an empty feed */ }

  let timer
  let pending
  let syncing = Promise.resolve()
  let stopped = false

  const activeStores = () => getStores().filter(store => store.role === 'own' && store.enabled !== false)
  const knownDomains = () => new Set(getStores().map(store => sourceKey(store.url)))
  const read = storeId => {
    const entry = Object.hasOwn(state.stores, storeId) ? state.stores[storeId] : null
    const known = knownDomains()
    return {
      enabled: state.enabled,
      running: pending?.storeId === storeId,
      lastChecked: entry?.lastChecked || null,
      nextCheck: entry?.nextCheck || null,
      error: entry?.error || null,
      report: entry?.report || null,
      items: (entry?.items || []).filter(item => discoveryKey(item) && !known.has(discoveryKey(item)))
    }
  }

  function publish() {
    onChange()
    if (!file) return Promise.resolve()
    const contents = JSON.stringify(state)
    const temp = `${file}.${randomUUID()}.tmp`
    syncing = syncing.catch(() => {}).then(async () => {
      try {
        await fs.writeFile(temp, contents, 'utf8')
        await fs.rename(temp, file)
      } finally { await fs.rm(temp, { force: true }).catch(() => {}) }
    })
    return syncing
  }

  async function scan(storeId) {
    const entry = state.stores[storeId] || { cursor: 0, items: [] }
    let fresh = []
    try {
      const summary = getSummary()
      const queries = queriesFor(summary.allOffers.filter(offer => offer.storeId === storeId), entry.cursor)
      if (!queries.length) throw new Error('В магазине пока нет подходящих позиций для поиска.')
      entry.report = await ai.analyze(summary, getStores(), storeId)
      const candidates = []
      let failed = 0
      let searchError
      for (const query of queries) {
        if (stopped || !state.enabled) return read(storeId)
        try {
          candidates.push(...await ai.discover(summary, getStores(), storeId, query, { automatic: true }))
        } catch (error) {
          failed++
          searchError = error
        }
      }
      if (stopped || !state.enabled) return read(storeId)
      if (failed === queries.length) throw searchError
      const known = knownDomains()
      const seen = new Set(state.seen)
      const merged = new Map()
      for (const candidate of [...candidates, ...entry.items]) {
        const domain = discoveryKey(candidate)
        if (!domain || known.has(domain)) continue
        const current = merged.get(domain)
        if (!current || candidate.score > current.score) merged.set(domain, candidate)
      }
      const items = [...merged.values()].sort((a, b) => b.score - a.score).slice(0, MAX_RESULTS)
      fresh = items.filter(item => !seen.has(discoveryKey(item)))
      state.seen = [...new Set([...state.seen, ...fresh.map(item => discoveryKey(item))])].slice(-1500)
      state.stores[storeId] = {
        cursor: entry.cursor + queries.length,
        lastChecked: new Date(now()).toISOString(),
        nextCheck: new Date(now() + DAY).toISOString(),
        error: null, items, report: entry.report
      }
    } catch (error) {
      if (stopped || !state.enabled) return read(storeId)
      state.stores[storeId] = { ...entry, error: error.message, nextCheck: new Date(now() + RETRY_DELAY).toISOString() }
    }
    await publish()
    if (fresh.length && state.enabled && !stopped) onFind({ storeId, count: fresh.length, at: state.stores[storeId].lastChecked })
    return read(storeId)
  }

  function run(storeId) {
    if (pending) return pending.storeId === storeId ? pending.request : Promise.resolve(read(storeId))
    if (stopped || !state.enabled || !ready() || !activeStores().some(store => store.id === storeId)) return Promise.resolve(read(storeId))
    const request = scan(storeId).finally(() => {
      pending = null
      onChange()
    })
    pending = { storeId, request }
    onChange()
    return request
  }

  function tick() {
    if (stopped) return
    const due = activeStores().find(store => {
      const next = state.stores[store.id]?.nextCheck
      return !next || Date.parse(next) <= now()
    })
    if (due) void run(due.id).catch(error => console.error('[OBSERVA] Поиск рынка:', error.message))
    timer = setTimeout(tick, TICK)
    timer.unref()
  }

  return {
    read,
    run,
    async setEnabled(enabled) {
      state.enabled = enabled
      await publish()
      if (enabled && !pending) {
        clearTimeout(timer)
        tick()
      }
    },
    start() { timer = setTimeout(tick, 10_000); timer.unref() },
    stop() { stopped = true; clearTimeout(timer) }
  }
}

module.exports = { createMarketDiscovery }
