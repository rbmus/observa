const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createMarketAi } = require('../electron/services/marketAi.cjs')

const stores = [
  { id: 'own', name: 'My store', role: 'own', enabled: true, url: 'https://mine.example.com/' },
  { id: 'close', name: 'Similar store', role: 'competitor', enabled: true, url: 'https://other-shop.ru/' },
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
    if (query === 'подписка Xbox site:t.me') return [
      { title: 'Game Pass', description: 'Купить подписку', url: 'https://t.me/s/xboxshop/42' },
      { title: 'Game Pass', description: 'Купить подписку', url: 'https://t.me/xboxshop/43' },
      { title: 'Game Pass', description: 'Купить подписку', url: 'https://t.me/subs_bot/catalog?startapp=xbox' },
      { title: 'Game Pass', description: 'Sell subscriptions', url: 'https://t.me/englishshop' }
    ]
    assert.equal(query, 'подписка Xbox')
    return [
      { title: 'Game Pass', description: 'Sale', url: 'https://new-shop.ru/offer' },
      { title: 'Game Pass', description: 'Sale', url: 'https://new.example.com/offer' },
      { title: 'Гейм Пасс', description: 'Sale', url: 'https://www.other-shop.ru/offer' },
      { title: 'Office', description: 'Sale', url: 'https://unrelated-shop.ru/offer' }
    ]
  } })
  const matches = await assistant.discover(summary, stores, 'own', 'подписка Xbox')
  assert.deepEqual(matches.map(item => item.url), ['https://new-shop.ru/offer', 'https://t.me/s/xboxshop/42', 'https://t.me/subs_bot/catalog?startapp=xbox'])
  assert.deepEqual(matches.slice(1).map(item => item.kind), ['telegram-channel', 'telegram-mini-app'])
  assert.deepEqual(matches[0].examples, ['Game Pass Ultimate'])
})

test('reads public text search results and excludes redirect ads', async t => {
  const axios = require('axios')
  t.mock.method(axios, 'get', async (url, options) => {
    assert.equal(url, 'https://lite.duckduckgo.com/lite/')
    if (options.params.q === 'Game Pass shop site:t.me') return { status: 200, data: '' }
    assert.equal(options.params.q, 'Game Pass shop')
    assert.equal(options.params.kl, 'ru-ru')
    return { status: 200, data: `<table>
      <tr><td><a class="result-link" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnew-shop.ru%2Fcatalog">Game Pass</a></td></tr>
      <tr><td class="result-snippet">Xbox subscription</td></tr>
      <tr><td><a class="result-link" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fduckduckgo.com%2Fy.js">Game Pass ad</a></td></tr>
      <tr><td class="result-snippet">Xbox subscription ad</td></tr>
    </table>` }
  })
  const results = await createMarketAi({ embed }).discover(summary, stores, 'own', 'Game Pass shop')
  assert.deepEqual(results.map(item => item.url), ['https://new-shop.ru/catalog'])
})
