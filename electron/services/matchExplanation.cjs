function exclusionForKnownMatch(offer, matches, row) {
  if (!matches) return null
  if (offer.missingSince) return 'Не найдено при последней проверке'
  if (offer.stale) return 'Цена устарела — обновите источник'
  const sameSeller = row?.offers.find(item => item.storeKey && item.storeKey === offer.storeKey)
  return sameSeller ? `Тот же продавец: ${sameSeller.storeName || sameSeller.productName}` : null
}

function explainSuggestion(offer, target, row, groups) {
  if (offer.missingSince) return 'Не найдено при последней проверке'
  if (offer.stale) return 'Цена устарела — обновите источник'
  const sameSeller = row?.offers.find(item => item.storeKey && item.storeKey === offer.storeKey)
  if (sameSeller) return `Источник уже представлен: ${sameSeller.productName}`
  const assigned = groups.find(group => group !== row && group.manual && group.offers.some(item => item.storeId === offer.storeId && item.productId === offer.productId))
  if (assigned) return 'Уже находится в другой подтверждённой группе'
  if (offer.matchName.variant !== target.variant) return 'Отличаются параметры предложения'
  if (offer.matchName.key !== target.key) return 'Название или вариант отличается — проверьте вручную'
  return 'Требует проверки сопоставления'
}

module.exports = { explainSuggestion, exclusionForKnownMatch }
