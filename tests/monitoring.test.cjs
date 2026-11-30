const { test } = require('node:test')
const assert = require('node:assert/strict')
const fetchPath = require.resolve('../electron/services/fetcher.cjs')
let fetched = []
require.cache[fetchPath] = { id: fetchPath, filename: fetchPath, loaded: true, exports: { fetchAndParse: async () => ({ title: 'Shop', products: fetched }) } }
const { PriceChecker } = require('../electron/services/priceChecker.cjs')
function harness() {
  const store = { id: 's', url: 'https://example.org', sourceType: 'website', products: [
    { id: '1', name: 'one', sourceUrl: 'https://example.org/one', price: 100, currency: 'RUB', lastChecked: '2026-01-01T00:00:00Z' },
    { id: '2', name: 'two', sourceUrl: 'https://example.org/two', price: 200, currency: 'RUB', lastChecked: '2026-01-01T00:00:00Z' }
  ] }
  const history = { '1': [100], '2': [200] }
  const service = { getById: () => store, update: (_, patch) => Object.assign(store, patch), recordPrice: (_, id, price) => history[id].push(price), addProduct: () => { throw new Error('unexpected add') }, removeProducts: () => { throw new Error('history must not be deleted') } }
  return { store, history, checker: new PriceChecker(service) }
}
test('partial result retains missing product and history; finding it again clears the marker', async () => {
  const { store, history, checker } = harness()
  fetched = [{ name: 'one', sourceUrl: 'https://example.org/one', price: 100, currency: 'RUB' }]
  assert.equal((await checker._performCheck('s')).ok, true)
  assert.equal(store.products.length, 2)
  assert.ok(store.products[1].missingSince)
  assert.deepEqual(history['2'], [200])
  fetched = [{ name: 'two', sourceUrl: 'https://example.org/two', price: 200, currency: 'RUB' }]
  assert.equal((await checker._performCheck('s')).ok, true)
  assert.equal(store.products[1].missingSince, null)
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
})

