const QUALIFIERS = [
  /\b(?:essential|deluxe|extra|ultimate|standard|basic|premium|plus|pro|lite|demo|business|enterprise|student|family|individual|shared|trial)\b|(?:эссеншиал|делюкс|экстра|ультимейт|стандарт|базовый|премиум|плюс|лайт|демо|бизнес|студенческ\p{L}*|семейн\p{L}*|индивидуальн\p{L}*|пробн\p{L}*)/giu,
  /\b(?:usa|us|uk|eu|ru|india|turkey|türkiye|global|europe|russia|argentina|brazil|china|japan|poland|germany|uae|cis|kz|tr)\b|(?:сша|росси\p{L}*|турци\p{L}*|инди\p{L}*|европ\p{L}*|глобал\p{L}*|казахстан\p{L}*|аргентин\p{L}*|бразили\p{L}*|китай\p{L}*|япони\p{L}*|польш\p{L}*|германи\p{L}*|оаэ|снг)/giu,
  /\b(?:account|activation|gift|card|code|top[ -]?up|key|renewal|bank|banking|investments?|brokerage|wallet|music|video|ios|android|pc|xbox|ps[45])\b|(?:аккаунт\p{L}*|активаци\p{L}*|подарочн\p{L}*|пополнени\p{L}*|продлени\p{L}*|продлени\p{L}*|карт\p{L}*|ключ\p{L}*|банк(?:инг)?|инвестици\p{L}*|брокер\p{L}*|кошелек|музык\p{L}*|видео|андроид\p{L}*|айфон\p{L}*)/giu
]
const GENERIC = /^(?:duration|app$|install|установ|онлайн$|online$|нов|верси|сервис|официальн|official$)/iu
const STRONG_MATCH = 0.91
const CROSS_SCRIPT_MATCH = 0.96
const MIN_MARGIN = 0.025

function embeddingText(name) {
  return String(name).normalize('NFKC').toLocaleLowerCase('ru').replace(/\s+/g, ' ').trim()
}

function qualifiers(name) {
  const clean = embeddingText(name).replace(/ё/g, 'е')
  return QUALIFIERS.map(pattern => [...new Set(clean.match(pattern) || [])].sort().join(',')).join('|')
}

function webPairKey(a, b) {
  return JSON.stringify([embeddingText(a), embeddingText(b)].sort())
}

function matchingQualifiers(a, b) {
  return qualifiers(a) === qualifiers(b)
}

function phoneticKey(tokens) {
  const latin = 'a b v g d e e zh z i i k l m n o p r s t u f h ts ch sh sh _ y _ e yu ya'.split(' ')
  return tokens.join('').replace(/[а-яё]/g, letter => {
    const index = letter === 'ё' ? 6 : letter.charCodeAt(0) - 1072 + Number(letter > 'е')
    return latin[index] || ''
  }).replace(/[ck]/g, 'k').replace(/_/g, '')
}

function semanticPairs(candidates, lexicalPairs, vectors, refKey, isSeparated, verified) {
  const best = new Map()
  const scored = []
  function record(offer, other, score) {
    const key = JSON.stringify([refKey(offer), other.storeKey])
    const current = best.get(key)
    if (!current || score > current.score) best.set(key, { ref: refKey(other), score, next: current?.score || 0 })
    else current.next = Math.max(current.next, score)
  }

  const buckets = new Map()
  for (const offer of candidates.values()) {
    const vector = vectors.get(embeddingText(offer.productName))
    if (!vector) continue
    const key = JSON.stringify([offer.currency.toUpperCase(), offer.matchName.variant, qualifiers(offer.productName)])
    const tokens = offer.matchName.tokens.filter(token => !GENERIC.test(token) && /\p{L}/u.test(token))
    if (!tokens.length) continue
    const script = tokens.some(token => /[а-яё]/iu.test(token))
    const phonetic = phoneticKey(tokens)
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push({ offer, tokens, script, phonetic, vector })
  }
  for (const bucket of buckets.values()) {
    for (let i = 0; i < bucket.length; i++) {
      const a = bucket[i]
      for (let j = i + 1; j < bucket.length; j++) {
        const b = bucket[j]
        if (a.offer.storeKey === b.offer.storeKey || a.offer.matchName.key === b.offer.matchName.key ||
            a.vector.length !== b.vector.length || isSeparated(a.offer, b.offer)) continue
        const left = refKey(a.offer)
        const right = refKey(b.offer)
        const pair = JSON.stringify([left, right].sort())
        const shared = a.tokens.some(token => b.tokens.includes(token))
        // Cross-script names can have no lexical edge at all. Use the higher
        // threshold for those pairs, both for matching and ambiguity checks.
        const web = verified.has(webPairKey(a.offer.productName, b.offer.productName))
        if (!web && !shared && a.script === b.script) continue
        if (!web && shared && !lexicalPairs.has(pair) && a.script === b.script) continue
        let score = 0
        for (let k = 0; k < a.vector.length; k++) score += a.vector[k] * b.vector[k]
        score = web ? 1 : Math.min(1, score)
        if (!web && score >= 0.77) lexicalPairs.set(pair, Math.max(lexicalPairs.get(pair) || 0, score))
        record(a.offer, b.offer, score)
        record(b.offer, a.offer, score)
        const transliterated = a.script !== b.script && a.phonetic.length >= 5 && a.phonetic === b.phonetic
        if (score >= (transliterated ? 0.85 : shared ? STRONG_MATCH : CROSS_SCRIPT_MATCH)) scored.push({ left, right, score, pair, web })
      }
    }
  }
  return scored.filter(({ left, right }) => {
    const a = best.get(JSON.stringify([left, candidates.get(right).storeKey]))
    const b = best.get(JSON.stringify([right, candidates.get(left).storeKey]))
    return a.ref === right && b.ref === left && a.score - a.next >= MIN_MARGIN && b.score - b.next >= MIN_MARGIN
  }).sort((a, b) => b.score - a.score)
}

module.exports = { embeddingText, matchingQualifiers, webPairKey, semanticPairs }
