const assert = require('node:assert/strict')
const { test } = require('node:test')
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { createMarketDiscovery } = require('../electron/services/marketDiscovery.cjs')

test('autonomous discovery remembers sites, reports and notification history across restarts', async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'observa-market-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const file = path.join(temp, 'market.json')
  let time = Date.UTC(2026, 11, 3)
  const stores = [{ id: 'my', role: 'own', enabled: true, url: 'https://owner.example.com/' }]
  const events = []
  const queries = []
  const candidate = { title: 'Market site', url: 'https://market.example.ru/catalog', description: 'test', score: 90, examples: ['Xbox Game Pass'] }
  const foreign = { ...candidate, url: 'https://market.example.ru.example.com/', score: 100 }
  const russianIdn = { ...candidate, url: 'https://магазин.рф/catalog', score: 80 }
  await writeFile(file, JSON.stringify({
    enabled: true, stores: { my: { cursor: 0, items: [foreign] } }, seen: []
  }))
  const options = {
    file, now: () => time, ready: () => true, getStores: () => stores,
    getSummary: () => ({ allOffers: [
      { storeId: 'my', productName: 'Xbox Game Pass', price: 500 },
      { storeId: 'my', productName: 'Telegram Premium', price: 900 },
      { storeId: 'my', productName: 'Removed subscription', price: 900, missingSince: 'yesterday' }
    ] }),
    ai: {
      analyze: async () => ({ storeId: 'my', ownSample: 2 }),
      discover: async (_, __, storeId, query, flags) => {
        assert.equal(storeId, 'my')
        assert.equal(flags.automatic, true)
        queries.push(query)
        return [foreign, russianIdn, candidate, { ...candidate, url: 'https://www.market.example.ru/another-offer' }]
      }
    },
    onFind: event => events.push(event)
  }
  const service = createMarketDiscovery(options)
  assert.deepEqual(service.read('my').items, [])
  await Promise.all([service.run('my'), service.run('my')])
  assert.deepEqual(service.read('my').items, [candidate, russianIdn])
  assert.equal(events[0].count, 2)
  assert.doesNotMatch(await readFile(file, 'utf8'), /example\.ru\.example\.com/)
  assert.equal(queries.length, 2)
  assert.ok(queries.every(query => !/500|900|Removed/.test(query)))
  assert.equal(service.read('my').report.ownSample, 2)
  assert.equal(events.length, 1)
  assert.equal(Date.parse(service.read('my').nextCheck), time + 24 * 60 * 60_000)

  const restarted = createMarketDiscovery(options)
  time += 24 * 60 * 60_000
  await restarted.run('my')
  assert.equal(events.length, 1)
  stores.push({ id: 'new', role: 'competitor', url: candidate.url })
  assert.deepEqual(restarted.read('my').items, [russianIdn])
  await restarted.setEnabled(false)
  const before = queries.length
  await restarted.run('my')
  assert.equal(queries.length, before)
})
