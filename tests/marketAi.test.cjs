const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createMarketAi } = require('../electron/services/marketAi.cjs')

const stores = [
  { id: 'own', name: 'My store', role: 'own', enabled: true, url: 'https://mine.example.com/' },
  { id: 'close', name: 'Similar store', role: 'competitor', enabled: true, url: 'https://other.example.net/' },
  { id: 'different', name: 'Different store', role: 'competitor', enabled: true, url: 'https://different.example.org/' },
  { id: 'disabled', name: 'Disabled', role: 'competitor', enabled: false, url: 'https://disabled.example.com/' }
]
const offer = (storeId, productName, extra = {}) => ({ storeId, productName, ...extra })
const summary = {
  allOffers: [
    offer('own', 'Game Pass Ultimate'),
    offer('own', 'Unlisted', { missingSince: '2026-01-01' }),
    offer('close', 'Гейм Пасс Ультимейт'),
    offer('different', 'Office'),
    offer('disabled', 'Game Pass Ultimate')
  ],
  priceMatrix: [{
    productName: 'Game Pass Ultimate',
    currency: 'RUB',
    ownOffers: [{ storeId: 'own', price: 110, role: 'own' }],
    offers: [
      { storeId: 'close', storeName: 'Similar store', price: 100, role: 'competitor' },
      { storeId: 'different', storeName: 'Different store', price: 80, role: 'competitor', stale: true }
    ]
  }]
}

async function embed(texts) {
  return new Map(texts.map(text => [text, /game pass|гейм пасс/i.test(text) ? [1, 0] : [0, 1]]))
}

test('ranks similar active catalogs and derives price comparisons from current matched rows', async () => {
  const assistant = createMarketAi({ embed })
  const report = await assistant.analyze(summary, stores, 'own')
  assert.equal(report.ownSample, 1)
  assert.equal(report.analyzedStores, 2)
  assert.deepEqual(report.similarities.map(item => item.storeId), ['close'])
  assert.deepEqual(report.similarities[0].examples, [{ ownName: 'Game Pass Ultimate', otherName: 'Гейм Пасс Ультимейт' }])
  assert.equal(report.pricePosition.higher, 1)
  assert.equal(report.pricePosition.higherExamples[0].competitorPrice, 100)
})

test('filters known domains and only returns descriptions relevant to the selected store', async () => {
  const assistant = createMarketAi({ embed, search: async query => {
    assert.equal(query, 'подписка Xbox')
    return [
      { title: 'Game Pass', description: 'Sale', url: 'https://new.example.edu/offer' },
      { title: 'Гейм Пасс', description: 'Sale', url: 'https://www.other.example.net/offer' },
      { title: 'Office', description: 'Sale', url: 'https://unrelated.example.info/offer' }
    ]
  } })
  const matches = await assistant.discover(summary, stores, 'own', 'подписка Xbox')
  assert.deepEqual(matches.map(item => item.url), ['https://new.example.edu/offer'])
  assert.deepEqual(matches[0].examples, ['Game Pass Ultimate'])
})

test('reads public text search results and excludes redirect ads', async t => {
  const axios = require('axios')
  t.mock.method(axios, 'get', async (url, options) => {
    assert.equal(url, 'https://lite.duckduckgo.com/lite/')
    assert.equal(options.params.q, 'Game Pass shop')
    return { status: 200, data: `<table>
      <tr><td><a class="result-link" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnew.example.edu%2Fcatalog">Game Pass</a></td></tr>
      <tr><td class="result-snippet">Xbox subscription</td></tr>
      <tr><td><a class="result-link" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fduckduckgo.com%2Fy.js">Game Pass ad</a></td></tr>
      <tr><td class="result-snippet">Xbox subscription ad</td></tr>
    </table>` }
  })
  const results = await createMarketAi({ embed }).discover(summary, stores, 'own', 'Game Pass shop')
  assert.deepEqual(results.map(item => item.url), ['https://new.example.edu/catalog'])
})
