const { test } = require('node:test')
const assert = require('node:assert/strict')
const { Analyzer } = require('../electron/services/analyzer.cjs')

function store(id, name, price, options = {}) {
  return { id, name: id, url: options.url || `https://${id}.example`, role: options.own ? 'own' : 'competitor', enabled: options.enabled !== false, checkIntervalMin: 60, products: [{ id: `${id}-product`, name, price, currency: 'RUB', description: options.description || '', lastChecked: options.date || new Date().toISOString(), missingSince: options.missingSince || null }] }
}
function compared(stores) { return new Analyzer().buildSummary(stores).priceMatrix.filter(row => row.ownOffers.length && row.bestCompetitor) }
test('nominal, plan and duration are not merged even with identical descriptions', () => {
  const cases = [
    ['App Store 700 ₽ Россия', 'App Store 3 000 ₽ Россия'],
    ['PS Plus Essential 1 месяц', 'PS Plus Deluxe 1 месяц'],
    ['Netflix 1 месяц', 'Netflix 12 месяцев'],
    ['Установка Сбербанк', 'Установка Т-Банк']
  ]
  for (const [a, b] of cases) assert.equal(compared([store('a', a, 500, { own: true, description: 'красный белый чёрный синий зелёный' }), store('b', b, 900, { description: 'красный белый чёрный синий зелёный' })]).length, 0, `${a} / ${b}`)
})
test('identical offers are compared, disabled, stale or missing ones are not', () => {
  const own = store('a', 'Telegram Premium 3 месяца', 500, { own: true })
  const other = store('b', 'Telegram Premium 3 месяца', 400)
  assert.equal(compared([own, other]).length, 1)
  assert.equal(compared([own, store('b', other.products[0].name, 400, { enabled: false })]).length, 0)
  assert.equal(compared([own, store('b', other.products[0].name, 400, { date: '2020-01-01T00:00:00Z' })]).length, 0)
  assert.equal(compared([own, store('b', other.products[0].name, 400, { missingSince: new Date().toISOString() })]).length, 0)
})
test('different Magap storefronts are different sellers', () => {
  assert.equal(compared([store('a', 'Установка приложения', 500, { own: true, url: 'https://magap.ru/b/a' }), store('b', 'Установка приложения', 400, { url: 'https://magap.ru/b/b' })]).length, 1)
})
test('recognized aliases and install wording match, but different products stay apart', () => {
  const positive = [
    ['Сбербанк', 'Установка СберБанк Онлайн на iPhone'],
    ['Т-Банк', 'Тинькофф Банк'],
    ['ВК Видео', 'VK Video'],
    ['2Гис', '2GIS'],
    ['PS Plus Essential 1 месяц', 'PlayStation Plus Essential 1 месяц']
  ]
  for (const [a, b] of positive) assert.equal(compared([store('a', a, 500, { own: true }), store('b', b, 400)]).length, 1, `${a} / ${b}`)
  const negative = [
    ['Вконтакте', 'VK Video'], ['Озон', 'Озон Банк'], ['Сбербанк', 'Альфа-Банк'],
    ['PS Plus Essential 1 месяц', 'PlayStation Plus Deluxe 1 месяц'],
    ['ChatGPT', 'Подписка ChatGPT Plus 1 месяц']
  ]
  for (const [a, b] of negative) assert.equal(compared([store('a', a, 500, { own: true }), store('b', b, 400)]).length, 0, `${a} / ${b}`)
})
test('separated pairs stay separated after alias normalization', () => {
  const a = store('a', 'Сбербанк', 500, { own: true })
  const b = store('b', 'Сбербанк Онлайн', 400)
  const fakeService = { getHistory: () => [], getComparisonRules: () => ({ manualMatches: [], separatedPairs: [['a|a-product', 'b|b-product']] }) }
  const rows = new Analyzer(fakeService).buildSummary([a, b]).priceMatrix
  assert.equal(rows.filter(row => row.ownOffers.length && row.bestCompetitor).length, 0)
})

test('different purchase types, amounts and subscription terms remain distinct', () => {
  for (const [a, b] of [['ChatGPT', 'Подписка ChatGPT'], ['App Store $20 США', 'App Store $50 США'], ['PS Plus Essential 1 месяц', 'PS Plus Essential 12 месяцев']]) {
    assert.equal(compared([store('a', a, 500, { own: true }), store('b', b, 400)]).length, 0, `${a} / ${b}`)
  }
})
test('confirmed group accepts same product from an additional store without overriding exclusions', () => {
  const a = store('a', '2Гис', 500, { own: true })
  const b = store('b', '2GIS', 400)
  const c = store('c', '2ГИС', 450)
  const rules = { manualMatches: [{ label: '2ГИС', refs: [{storeId:'b',productId:'b-product'}, {storeId:'c',productId:'c-product'}] }], separatedPairs: [] }
  const service = { getHistory: () => [], getComparisonRules: () => rules }
  const match = new Analyzer(service).buildSummary([a,b,c]).priceMatrix.find(row => row.ownOffers.length && row.bestCompetitor)
  assert.ok(match)
  assert.equal(match.offers.length, 3)
  rules.separatedPairs = [['a|a-product', 'b|b-product']]
  assert.equal(new Analyzer(service).buildSummary([a,b,c]).priceMatrix.some(row => row.ownOffers.length && row.bestCompetitor), false)
})

test('local AI applies strong unambiguous matches and honors qualifiers and explicit splits', () => {
  const { embeddingText } = require('../electron/services/semanticMatching.cjs')
  const a = store('a', 'Figma профессиональный', 500, { own: true })
  const b = store('b', 'Figma для дизайнеров', 400)
  const d = store('d', 'Figma дизайн', 420, { url: b.url })
  const row = stores => new Analyzer().buildSummary(stores, new Map(stores.flatMap(s =>
    s.products.map(product => [embeddingText(product.name), [1, 0]]))))
  assert.equal(row([a, b]).priceMatrix.find(item => item.bestCompetitor)?.matchMethod, 'ai')
  assert.equal(row([a, b, d]).priceMatrix.some(item => item.bestCompetitor), false)
  for (const [left, right] of [
    ['Spotify Premium США 3 месяца', 'Spotify Premium Турция 3 месяца'],
    ['PS Plus Essential 1 месяц', 'PS Plus Deluxe 1 месяц'],
    ['Netflix 1 месяц', 'Netflix 12 месяцев'],
    ['App Store 700 ₽ Россия', 'App Store 3 000 ₽ Россия'],
    ['МТС Инвестиции', 'МТС Банк'],
    ['Geometry Dash', 'Geometry Dash Lite']
  ]) {
    assert.equal(row([store('a', left, 500, { own: true }), store('b', right, 400)])
      .priceMatrix.some(item => item.bestCompetitor), false)
  }
  const split = new Analyzer({ getHistory: () => [], getComparisonRules: () => ({
    manualMatches: [], separatedPairs: [['a|a-product', 'b|b-product']]
  }) })
  assert.equal(split.buildSummary([a, b], new Map([
    [embeddingText(a.products[0].name), [1, 0]], [embeddingText(b.products[0].name), [1, 0]]
  ])).priceMatrix.some(item => item.bestCompetitor), false)
})

test('AI can group transliterated service names without shared text tokens', () => {
  const { embeddingText } = require('../electron/services/semanticMatching.cjs')
  const a = store('a', 'Дискорд Нитро 1 месяц', 500, { own: true })
  const b = store('b', 'Discord Nitro 1 месяц', 400)
  const vectors = new Map([a, b].map(s => [embeddingText(s.products[0].name), [1, 0]]))
  const analyzer = new Analyzer()
  assert.equal(analyzer.buildSummary([a, b]).priceMatrix.some(row => row.bestCompetitor), false)
  assert.equal(analyzer.buildSummary([a, b], vectors).priceMatrix.find(row => row.bestCompetitor)?.matchMethod, 'ai')
})
