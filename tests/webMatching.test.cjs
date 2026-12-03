const assert = require('node:assert/strict')
const { test } = require('node:test')
const { Analyzer } = require('../electron/services/analyzer.cjs')
const { embeddingText } = require('../electron/services/semanticMatching.cjs')
const { createWebMatching } = require('../electron/services/webMatching.cjs')

const first = 'Perplexity'
const second = 'Perplexity AI'
const pair = (a, b) => ({ offers: [
  { productName: a, currency: 'RUB' }, { productName: b, currency: 'RUB' }
] })

function stores() {
  return [first, second].map((name, i) => ({
    id: 's' + i, url: `https://seller${i}.example`, role: i ? 'competitor' : 'own',
    products: [{ id: 'p' + i, name, price: 500, currency: 'RUB', lastChecked: new Date().toISOString() }]
  }))
}

test('matching public product evidence automatically combines catalog offers', async () => {
  const calls = []
  const verifier = createWebMatching({
    search: async name => {
      calls.push(name)
      return [{ url: 'https://apps.apple.com/us/app/perplexity/id1668000334', title: 'Perplexity AI Search' }]
    },
    embed: async names => new Map(names.map(name => [name, [1, 0]]))
  })
  const vectors = new Map([[embeddingText(first), [1, 0]], [embeddingText(second), [0.85, Math.sqrt(1 - 0.85 ** 2)]]])
  const analyzer = new Analyzer()
  assert.equal(analyzer.buildSummary(stores(), vectors).priceMatrix.some(row => row.bestCompetitor), false)
  const { confirmed } = await verifier.verify([pair(first, second)])
  const row = analyzer.buildSummary(stores(), vectors, confirmed).priceMatrix.find(row => row.bestCompetitor)
  assert.equal(row?.matchMethod, 'ai-web')
  assert.deepEqual(calls, [first, second])
  await verifier.verify([pair(first, second)])
  assert.equal(calls.length, 2)
  const manual = new Analyzer({ getHistory: () => [], getComparisonRules: () => ({
    manualMatches: [], separatedPairs: [['s0|p0', 's1|p1']]
  }) })
  assert.equal(manual.buildSummary(stores(), vectors, confirmed).priceMatrix.some(row => row.bestCompetitor), false)
})

test('ignores shared homepages, different plans and semantically irrelevant results', async () => {
  const verifier = createWebMatching({
    search: async () => [
      { url: 'https://listing.example.org/', title: first },
      { url: 'https://listing.example.org/catalog', title: first },
      { url: 'https://listing.example.org/article', title: 'Weather forecast' }
    ],
    embed: async names => new Map(names.map(name => [name, name === 'weather forecast' ? [0, 1] : [1, 0]]))
  })
  const report = await verifier.verify([pair(first, second), pair('Discord Nitro 1 месяц', 'Discord Nitro 12 месяцев')])
  assert.equal(report.checked, 1)
  assert.equal(report.confirmed.size, 0)
})

test('different app-store product IDs are different evidence', async () => {
  const verifier = createWebMatching({
    search: async name => [{ url: `https://play.google.com/store/apps/details?id=${name === first ? 'app.one' : 'app.two'}`, title: first }],
    embed: async names => new Map(names.map(name => [name, [1, 0]]))
  })
  assert.equal((await verifier.verify([pair(first, second)])).confirmed.size, 0)
})
