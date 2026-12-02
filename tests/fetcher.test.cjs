const { test } = require('node:test')
const assert = require('node:assert/strict')
const axios = require('axios')
const { fetchAndParse } = require('../electron/services/fetcher.cjs')

const homepage = 'https://shop.example/'
const catalog = new URL('/catalog', homepage).href

test('keeps the original HTTP error when the homepage and its render fail', async t => {
  const forbidden = Object.assign(new Error('Forbidden'), { response: { status: 403 } })
  t.mock.method(console, 'error', () => {})
  t.mock.method(axios, 'get', async url => {
    if (url === homepage) throw forbidden
    return { data: '' }
  })

  await assert.rejects(() => fetchAndParse(homepage), error => error === forbidden)
})

test('loads catalog prices from a sitemap when the homepage body is empty', async t => {
  t.mock.method(console, 'error', () => {})
  t.mock.method(axios, 'get', async url => {
    if (url === new URL('/sitemap.xml', homepage).href) {
      return { data: `<urlset><url><loc>${catalog}</loc></url></urlset>` }
    }
    if (url === catalog) {
      return { data: '<meta property="og:title" content="Example offering"><meta property="product:price:amount" content="299">' }
    }
    return { data: '' }
  })

  const result = await fetchAndParse(homepage)
  assert.ok(result.products.some(product => product.name === 'Example offering' && product.price === 299))
})
