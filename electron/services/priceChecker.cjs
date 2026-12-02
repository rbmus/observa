const { fetchAndParse } = require('./fetcher.cjs')
const { fetchTelegramChannel } = require('./telegramFetcher.cjs')
const { isTemporaryCheckError, nextCheckAt, getRetryAt } = require('./monitorRetry.cjs')

const MAX_CHECK_HISTORY = 30

/**
 * Движок мониторинга: 24/7 проверка цен с настраиваемым интервалом.
 */
class PriceChecker {
  constructor(storeService, analyzer, emit) {
    this.storeService = storeService
    this.analyzer = analyzer
    this.emit = emit || (() => {})
    this.running = false
    this.timer = null
    this.checkingStores = new Set()
    this.checkQueue = []
    this.inFlightChecks = new Map()
    this.activeChecks = 0
    this.maxConcurrentChecks = 3
    this.status = {
      running: false,
      startedAt: null,
      lastTickAt: null,
      totalChecks: 0,
      totalErrors: 0
    }
  }

  start() {
    if (this.running) return
    this.running = true
    this.status.running = true
    this.status.startedAt = new Date().toISOString()
    this._schedule(5000) // первый тик через 5 сек после старта
    console.log('[OBSERVA] Мониторинг запущен (24/7)')
  }

  stop() {
    this.running = false
    this.status.running = false
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    console.log('[OBSERVA] Мониторинг остановлен')
  }

  _schedule(delayMs) {
    if (!this.running) return
    this.timer = setTimeout(() => this._tick(), delayMs)
  }

  async _tick() {
    if (!this.running) return
    this.status.lastTickAt = new Date().toISOString()

    const stores = this.storeService.getAll().filter(s => s.enabled)
    for (const store of stores) {
      if (Date.now() >= nextCheckAt(store)) {
        this.checkStore(store.id).catch(e => console.error(`[OBSERVA] checkStore ${store.id}:`, e.message))
      }
    }

    // следующий тик через 1 минуту
    this._schedule(60 * 1000)
  }

  async checkStore(storeId) {
    if (this.inFlightChecks.has(storeId)) return this.inFlightChecks.get(storeId)
    const store = this.storeService.getById(storeId)
    if (!store) return { ok: false, error: 'store not found' }

    const promise = new Promise((resolve, reject) => {
      this.checkQueue.push({ storeId, resolve, reject })
    })
    this.inFlightChecks.set(storeId, promise)
    this._pumpQueue()
    return promise
  }

  _pumpQueue() {
    while (this.activeChecks < this.maxConcurrentChecks && this.checkQueue.length) {
      const job = this.checkQueue.shift()
      this.activeChecks++
      this.checkingStores.add(job.storeId)
      this._performCheck(job.storeId)
        .then(job.resolve, job.reject)
        .finally(() => {
          this.activeChecks--
          this.checkingStores.delete(job.storeId)
          this.inFlightChecks.delete(job.storeId)
          this._pumpQueue()
        })
    }
  }

  async _performCheck(storeId) {
    const store = this.storeService.getById(storeId)
    if (!store) return { ok: false, error: 'store not found' }
    const lastSuccessCheck = store.lastSuccessCheck || (store.status === 'ok' ? store.lastCheck : null)
    this.storeService.update(storeId, { status: 'checking', lastSuccessCheck })
    this.emit('store:checking', { storeId })

    try {
      const reportProgress = payload => this.emit('monitor:progress', { storeId, ...payload })
      const result = store.sourceType === 'telegram'
        ? await fetchTelegramChannel(store.url)
        : await fetchAndParse(store.url, reportProgress)
      if (!result.products.length) throw new Error('Товары с ценами не найдены. Проверьте источник и настройки парсинга.')
      reportProgress({ phase: 'saving', pages: null, products: result.products.length })
      const now = new Date().toISOString()

      // обновляем/добавляем товары
      const existingByName = new Map(
        store.products.map(p => [p.sourceKey ? `source:${p.sourceKey}` : `name:${p.name.toLowerCase()}`, p])
      )
      const existingByUrl = new Map()
      const existingUrlCounts = new Map()
      const productUrlKey = value => {
        try { const parsedUrl = new URL(value); return `${parsedUrl.origin}${parsedUrl.pathname}` }
        catch { return null }
      }
      for (const product of store.products) {
        const key = (product.sourceUrl || product.url) && productUrlKey(product.sourceUrl || product.url)
        if (key) {
          existingUrlCounts.set(key, (existingUrlCounts.get(key) || 0) + 1)
          existingByUrl.set(key, product)
        }
      }
      for (const [key, count] of existingUrlCounts) if (count !== 1) existingByUrl.delete(key)
      const parsedUrlCounts = new Map()
      for (const parsed of result.products) {
        const key = parsed.url && productUrlKey(parsed.url)
        if (key) parsedUrlCounts.set(key, (parsedUrlCounts.get(key) || 0) + 1)
      }

      let added = 0, updated = 0
      const matchedProductIds = new Set()
      const addedProducts = []
      const returnedProducts = []
      const priceChanges = new Map()
      for (const parsed of result.products) {
        const key = parsed.sourceKey ? `source:${parsed.sourceKey}` : `name:${parsed.name.toLowerCase()}`
        // Match a product-specific URL too, so a better title from structured
        // data can repair a previously noisy heuristic name without losing history.
        const urlKey = parsed.url && productUrlKey(parsed.url)
        const existing = existingByName.get(key) || (urlKey && parsedUrlCounts.get(urlKey) === 1 && existingByUrl.get(urlKey))
        if (existing) {
          matchedProductIds.add(existing.id)
          const name = existing.manualFields?.name ? existing.name : parsed.name || existing.name
          const wasMissing = Boolean(existing.missingSince)
          const oldPrice = existing.price
          if (oldPrice !== parsed.price && !existing.manualFields?.price) {
            this.storeService.recordPrice(storeId, existing.id, parsed.price, parsed.currency, { save: false })
            const firstChange = priceChanges.get(existing.id)
            priceChanges.set(existing.id, {
              id: existing.id, name, oldPrice: firstChange ? firstChange.oldPrice : oldPrice,
              newPrice: parsed.price, currency: parsed.currency
            })
            this.emit('price:changed', {
              storeId,
              productId: existing.id,
              productName: existing.name,
              oldPrice,
              newPrice: parsed.price,
              currency: parsed.currency,
              changePercent: oldPrice ? ((parsed.price - oldPrice) / oldPrice * 100) : null
            })
          }
          if (!existing.manualFields?.price) {
            existing.price = parsed.price
            existing.currency = parsed.currency
          }
          if (parsed.name && !existing.manualFields?.name) existing.name = parsed.name
          existing.lastChecked = now
          existing.missingSince = null
          if (wasMissing) returnedProducts.push({ id: existing.id, name, price: existing.price, currency: existing.currency })
          if (parsed.url) existing.sourceUrl = parsed.url
          if (parsed.imageUrl) existing.imageUrl = parsed.imageUrl
          if (parsed.description) existing.description = parsed.description
          if (parsed.url && !existing.manualFields?.url) existing.url = parsed.url
          existingByName.set(parsed.sourceKey ? `source:${parsed.sourceKey}` : `name:${parsed.name.toLowerCase()}`, existing)
          updated++
        } else {
          const product = this.storeService.addProduct(storeId, {
            name: parsed.name,
            url: parsed.url,
            sourceUrl: parsed.url,
            price: parsed.price,
            currency: parsed.currency,
            imageUrl: parsed.imageUrl,
            description: parsed.description || null,
            sourceKey: parsed.sourceKey || null
          }, { save: false })
          matchedProductIds.add(product.id)
          product.lastChecked = now
          this.storeService.recordPrice(storeId, product.id, parsed.price, parsed.currency, { save: false })
          addedProducts.push({ id: product.id, name: product.name, price: product.price, currency: product.currency })
          added++
        }
      }

      // Missing items can reflect a partial crawl; keep their history and matches.
      const isLocked = product => Boolean(product.manualFields?.name || product.manualFields?.url || product.manualFields?.price)
      const prunable = store.products.filter(product => !isLocked(product) && (product.sourceKey || product.sourceUrl || product.url) && !matchedProductIds.has(product.id))
      const missingProducts = []
      for (const product of prunable) {
        if (product.missingSince) continue
        product.missingSince = now
        missingProducts.push({ id: product.id, name: product.name, price: product.price, currency: product.currency })
      }
      const changes = {
        added: addedProducts,
        missing: missingProducts,
        returned: returnedProducts,
        prices: [...priceChanges.values()].filter(change => change.oldPrice !== change.newPrice)
      }
      const removed = 0

      this.storeService.update(storeId, {
        status: 'ok',
        lastCheck: now,
        lastSuccessCheck: now,
        lastError: null,
        retryAt: null,
        temporaryFailures: 0,
        checkHistory: [{ checkedAt: now, status: 'ok', productsFound: result.products.length, changes },
          ...(store.checkHistory || [])].slice(0, MAX_CHECK_HISTORY),
        pageTitle: result.title,
        missingProductsCount: prunable.length
      })

      this.status.totalChecks++
      this.emit('store:checked', {
        storeId,
        title: result.title,
        productsFound: result.products.length,
        added,
        updated,
        removed,
        checkedAt: now
      })

      return { ok: true, title: result.title, productsFound: result.products.length, added, updated, removed }
    } catch (err) {
      this.status.totalErrors++
      const message = err.response?.status ? `HTTP ${err.response.status}` : err.message || String(err)
      const now = Date.now()
      const checkedAt = new Date(now).toISOString()
      const temporaryFailures = isTemporaryCheckError(err) ? (store.temporaryFailures || 0) + 1 : 0
      const retryAt = temporaryFailures ? getRetryAt(store, err, now, temporaryFailures) : null
      this.storeService.update(storeId, {
        status: 'error',
        lastCheck: checkedAt,
        lastError: message,
        retryAt,
        temporaryFailures,
        checkHistory: [{ checkedAt, status: 'error', error: message }, ...(store.checkHistory || [])]
          .slice(0, MAX_CHECK_HISTORY)
      })
      this.emit('store:error', { storeId, error: message })
      return { ok: false, error: message }
    }
  }

  /** Отменяет проверки, которые ещё ждут в очереди. Уже выполняющиеся
   *  запросы к сайтам завершатся сами — прервать HTTP-запрос нельзя. */
  cancelPending() {
    const jobs = this.checkQueue.splice(0)
    for (const job of jobs) {
      this.inFlightChecks.delete(job.storeId)
      job.resolve({ ok: false, cancelled: true })
    }
    return jobs.length
  }

  async checkAll({ includeDisabled = false } = {}) {
    const stores = this.storeService.getAll().filter(s => includeDisabled || s.enabled)
    return Promise.all(stores.map(async store => ({ storeId: store.id, ...(await this.checkStore(store.id)) })))
  }

  getStatus() {
    return {
      ...this.status,
      checkingStores: [...this.checkingStores]
    }
  }
}

module.exports = { PriceChecker }
