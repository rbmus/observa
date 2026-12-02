const { test } = require('node:test')
const assert = require('node:assert/strict')
const fetchPath = require.resolve('../electron/services/fetcher.cjs')
let fetched = []
let fetchError = null
require.cache[fetchPath] = { id: fetchPath, filename: fetchPath, loaded: true, exports: { fetchAndParse: async () => {
  if (fetchError) throw fetchError
  return { title: 'Shop', products: fetched }
} } }
const { PriceChecker } = require('../electron/services/priceChecker.cjs')
const { nextCheckAt } = require('../electron/services/monitorRetry.cjs')
function harness() {
  const store = { id: 's', url: 'https://example.org', sourceType: 'website', products: [
    { id: '1', name: 'one', sourceUrl: 'https://example.org/one', price: 100, currency: 'RUB', lastChecked: '2026-01-01T00:00:00Z' },
    { id: '2', name: 'two', sourceUrl: 'https://example.org/two', price: 200, currency: 'RUB', lastChecked: '2026-01-01T00:00:00Z' }
  ] }
  const history = { '1': [100], '2': [200] }
  const service = { getAll: () => [store], getById: () => store, update: (_, patch) => Object.assign(store, patch), recordPrice: (_, id, price) => history[id].push(price), addProduct: () => { throw new Error('unexpected add') }, removeProducts: () => { throw new Error('history must not be deleted') } }
  return { store, history, checker: new PriceChecker(service) }
}
test('partial result retains missing product and history; finding it again clears the marker', async () => {
  const { store, history, checker } = harness()
  fetched = [{ name: 'one', sourceUrl: 'https://example.org/one', price: 100, currency: 'RUB' }]
  assert.equal((await checker._performCheck('s')).ok, true)
  assert.equal(store.products.length, 2)
  const missingSince = store.products[1].missingSince
  assert.ok(missingSince)
  assert.deepEqual(store.checkHistory[0].changes.missing, [{ id: '2', name: 'two', price: 200, currency: 'RUB' }])
  await checker._performCheck('s')
  assert.equal(store.products[1].missingSince, missingSince)
  assert.deepEqual(store.checkHistory[0].changes.missing, [])
  assert.deepEqual(history['2'], [200])
  fetched = [{ name: 'two', sourceUrl: 'https://example.org/two', price: 200, currency: 'RUB' }]
  assert.equal((await checker._performCheck('s')).ok, true)
  assert.equal(store.products[1].missingSince, null)
  assert.deepEqual(store.checkHistory[0].changes.returned, [{ id: '2', name: 'two', price: 200, currency: 'RUB' }])
})
test('empty response is an error and keeps previous successful date', async () => {
  const { store, checker } = harness()
  store.lastSuccessCheck = '2026-01-01T00:00:00Z'
  fetched = []
  const result = await checker._performCheck('s')
  assert.equal(result.ok, false)
  assert.equal(store.status, 'error')
  assert.equal(store.lastSuccessCheck, '2026-01-01T00:00:00Z')
  assert.equal(store.products.length, 2)
  assert.ok(store.products.every(product => !product.missingSince))
})


test('automatic checks respect Retry-After and increasing delays; manual success clears the pause', async () => {
  const { store, checker, history } = harness()
  store.enabled = true
  store.checkIntervalMin = 15
  const retryResponse = { status: 429, headers: { 'retry-after': '2400' } }
  const minute = 60_000
  try {
    fetchError = Object.assign(new Error('Rate limited'), { response: retryResponse })
    await checker.checkStore('s')
    assert.equal(store.lastError, 'HTTP 429')
    assert.equal(nextCheckAt(store) - Date.parse(store.lastCheck), 40 * minute)

    checker.running = true
    checker._schedule = () => {}
    await checker._tick()
    assert.equal(checker.inFlightChecks.size, 0)
    assert.equal(store.checkHistory.length, 1)

    fetchError = Object.assign(new Error('Connection reset'), { code: 'ECONNRESET' })
    await checker.checkStore('s')
    assert.equal(nextCheckAt(store) - Date.parse(store.lastCheck), 60 * minute)

    fetchError = null
    fetched = [{ name: 'one', price: 99, currency: 'RUB' }]
    assert.equal((await checker.checkStore('s')).ok, true)
    assert.equal(store.retryAt, null)
    assert.equal(store.temporaryFailures, 0)
    assert.equal(nextCheckAt(store) - Date.parse(store.lastCheck), 15 * minute)
    assert.deepEqual(store.checkHistory.map(entry => entry.status), ['ok', 'error', 'error'])
    assert.deepEqual(history['1'], [100, 99])
    assert.deepEqual(store.checkHistory[0].changes.prices, [
      { id: '1', name: 'one', oldPrice: 100, newPrice: 99, currency: 'RUB' }
    ])
  } finally {
    fetchError = null
  }
})

test('retains the most recent 30 results and uses the normal cadence after a parser error', async () => {
  const { store, checker } = harness()
  store.checkHistory = Array.from({ length: 30 }, (_, index) => ({ index }))
  store.temporaryFailures = 2
  store.retryAt = '2099-01-01T00:00:00.000Z'
  fetched = []
  await checker.checkStore('s')
  assert.equal(store.temporaryFailures, 0)
  assert.equal(store.retryAt, null)
  assert.equal(store.checkHistory.length, 30)
  assert.equal(store.checkHistory[0].status, 'error')
  assert.equal(store.checkHistory.at(-1).index, 28)
})

test('check history names new products and preserves their initial prices', async () => {
  const { store, checker, history } = harness()
  checker.storeService.addProduct = (_, fields) => {
    const product = { ...fields, id: '3' }
    store.products.push(product)
    history['3'] = []
    return product
  }
  fetched = [{ name: 'new product', url: 'https://example.org/new', price: 250, currency: 'RUB' }]
  assert.equal((await checker.checkStore('s')).ok, true)
  assert.deepEqual(store.checkHistory[0].changes.added, [{ id: '3', name: 'new product', price: 250, currency: 'RUB' }])
  assert.deepEqual(history['3'], [250])
})
