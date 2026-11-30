const { test } = require('node:test')
const assert = require('node:assert/strict')
const { explainSuggestion } = require('../electron/services/matchExplanation.cjs')
const target = { key: 'авито', variant: '||' }
const row = { offers: [{ storeId: 'a', productId: '1', storeKey: 'appsget.ru', productName: 'Авито(Anero)' }] }
function offer(patch={}) { return { storeId: 'b', productId: '2', storeKey: 'other', matchName: target, ...patch } }
test('explains stale, same seller, confirmed group and incompatible variants', () => {
  assert.match(explainSuggestion(offer({ stale: true }), target, row, [row]), /устарела/)
  assert.match(explainSuggestion(offer({ storeKey: 'appsget.ru' }), target, row, [row]), /Авито\(Anero\)/)
  assert.match(explainSuggestion(offer(), target, row, [row, { manual:true, offers:[{ storeId:'b', productId:'2' }] }]), /другой подтверждённой/)
  assert.match(explainSuggestion(offer({matchName:{key:'авито',variant:'|2|'}}), target, row, [row]), /параметры/)
})
