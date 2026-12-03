import { useEffect, useState } from 'react'
import type { AnalyticsFocus, AnalyticsSummary, MarketAiProgress, MatchSuggestion, PriceMatrixRow } from '../types'
import type { MarketOffer, PriceOffer } from '../types'
import { formatDate, formatPrice, formatPercent } from '../utils/format'
import { Icon } from '../components/icons'
import Loader from '../components/Loader'
import Checkbox from '../components/Checkbox'
import PriceComparisonChart from '../components/PriceComparisonChart'
import MarketHistoryChart, { type MarketHistorySeries } from '../components/MarketHistoryChart'
import ProductImage from '../components/ProductImage'
import MarketAi from '../components/MarketAi'

interface Props { onAddSource: (draft: { name: string; url: string }) => void; onOpenCompetitors: () => void; onOpenStore: (id: string) => void; focus?: AnalyticsFocus | null }
type View = 'comparisons' | 'offers' | 'review' | 'market-ai'

type KindFilter = 'all' | 'apps' | 'subscriptions' | 'telegram' | 'giftcards' | 'other'
type SortKey = 'name' | 'price' | 'delta' | 'updated'

const KIND_LABELS: Record<KindFilter, string> = {
  all: 'Все виды',
  apps: 'Приложения',
  subscriptions: 'Подписки и игры',
  telegram: 'Telegram',
  giftcards: 'Подарочные карты',
  other: 'Прочее'
}

function offerKind(name: string): Exclude<KindFilter, 'all'> {
  const n = name.toLocaleLowerCase('ru')
  if (/telegram|тг\b|тг |звёзд|звезд|премиум/.test(n)) return 'telegram'
  if (/xbox|playstation|psn|ps plus|nintendo|steam|ea play|game pass|ubisoft|подписк|тариф/.test(n)) return 'subscriptions'
  if (/gift|гифт|apple|itunes|google play|пополн|баланс|карта/.test(n)) return 'giftcards'
  if (/установ|приложен|app\b|apps\b/.test(n)) return 'apps'
  return 'other'
}

const FILTERS_KEY = 'observa.analytics.filters'

function loadFilters() {
  try {
    const saved = JSON.parse(localStorage.getItem(FILTERS_KEY) || '{}')
    return {
      search: typeof saved.search === 'string' ? saved.search : '',
      storeType: ['all', 'own', 'competitor', 'telegram'].includes(saved.storeType) ? saved.storeType : 'all',
      currency: typeof saved.currency === 'string' ? saved.currency : 'all',
      comparisonOnly: Boolean(saved.comparisonOnly),
      kind: (Object.prototype.hasOwnProperty.call(KIND_LABELS, saved.kind ?? '') ? saved.kind : 'all') as KindFilter,
      onlyChanged: Boolean(saved.onlyChanged),
      view: (saved.view === 'offers' || saved.view === 'review' || saved.view === 'market-ai' ? saved.view : 'comparisons') as View
    }
  } catch { return null }
}

function sourceHost(url: string) {
  try { return new URL(url).hostname } catch { return url }
}

function offerIsStale(offer: MarketOffer, now: number) {
  return Boolean(offer.stale) || !offer.lastChecked || now - new Date(offer.lastChecked).getTime() > (offer.staleAfterMs || 60 * 60 * 1000)
}

export default function Analytics({ onAddSource, onOpenCompetitors, onOpenStore, focus }: Props) {
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null)
  const [exporting, setExporting] = useState(false)
  const [message, setMessage] = useState('')
  const initialFilters = loadFilters()
  const [search, setSearch] = useState(initialFilters?.search ?? '')
  const [storeType, setStoreType] = useState<'all' | 'own' | 'competitor' | 'telegram'>(initialFilters?.storeType ?? 'all')
  const [currency, setCurrency] = useState(initialFilters?.currency ?? 'all')
  const [comparisonOnly, setComparisonOnly] = useState(initialFilters?.comparisonOnly ?? false)
  const [kindFilter, setKindFilter] = useState<KindFilter>(initialFilters?.kind ?? 'all')
  const [onlyChanged, setOnlyChanged] = useState(initialFilters?.onlyChanged ?? false)
  const [offerSort, setOfferSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'name', dir: 1 })
  const [view, setView] = useState<View>(initialFilters?.view ?? 'comparisons')
  const [selectedReviewKeys, setSelectedReviewKeys] = useState<string[]>([])
  const [selectedMatch, setSelectedMatch] = useState('')
  const [marketHistory, setMarketHistory] = useState<MarketHistorySeries[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [matchingWithAi, setMatchingWithAi] = useState(false)
  const [matchProgress, setMatchProgress] = useState<MarketAiProgress | null>(null)
  const [matchModelSize, setMatchModelSize] = useState(0)
  const [savingMatch, setSavingMatch] = useState(false)
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    if (view !== 'review') return
    let active = true
    window.observa.analyticsMarketModelStatus().then(status => {
      if (active) setMatchModelSize(status.installed ? 0 : status.size)
    }).catch(() => {})
    const unsubscribe = window.observa.onMarketAiProgress(setMatchProgress)
    return () => { active = false; unsubscribe() }
  }, [view])

  const refresh = () => window.observa.analyticsSummary().then(setSummary)

  useEffect(() => {
    try { localStorage.setItem(FILTERS_KEY, JSON.stringify({ search, storeType, currency, comparisonOnly, kind: kindFilter, onlyChanged, view })) } catch { /* ignore */ }
  }, [search, storeType, currency, comparisonOnly, kindFilter, onlyChanged, view])

  useEffect(() => {
    if (!focus) return
    if (focus.marketAi) setView('market-ai')
    if (focus.key) { setSelectedMatch(focus.key); setView('comparisons') }
    if (focus.search) { setSearch(focus.search); setView('offers') }
  }, [focus])

  useEffect(() => {
    refresh()
    const clock = window.setInterval(() => { setNow(Date.now()); void refresh() }, 60_000)
    let timer: number | undefined
    const unsubscribe = window.observa.onDataChanged(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(refresh, 250)
    })
    return () => { window.clearInterval(clock); window.clearTimeout(timer); unsubscribe() }
  }, [])

  const exportFile = async (kind: 'csv' | 'xlsx' | 'pdf', rows: PriceMatrixRow[]) => {
    if (!summary) return
    setExporting(true)
    setMessage('')
    try {
      const saved = kind === 'csv'
        ? await window.observa.analyticsExportCsv(rows)
        : kind === 'xlsx'
          ? await window.observa.analyticsExportExcel(rows)
          : await window.observa.analyticsExportPdf(rows)
      if (saved) setMessage(kind === 'csv' ? 'CSV-таблица сохранена.' : kind === 'xlsx' ? 'Книга Excel сохранена.' : 'PDF-сводка сохранена.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Не удалось экспортировать сводку')
    } finally { setExporting(false) }
  }

  const priceMatrix = summary?.priceMatrix ?? []
  const allOffers = summary?.allOffers ?? []
  const imageByRef = new Map(allOffers.map(offer => [`${offer.storeId}|${offer.productId}`, offer.imageUrl]))
  const currencies = [...new Set([...priceMatrix.map(row => row.currency), ...allOffers.map(offer => offer.currency)])].sort()
  const comparableOfferIds = new Set(priceMatrix.filter(row => row.offers.length > 1).flatMap(row => row.offers.map(offer => `${offer.storeId}|${offer.productId}`)))
  const visibleOffers = (row: PriceMatrixRow) => row.offers.filter(offer => storeType === 'all' || (storeType === 'telegram' ? offer.sourceType === 'telegram' : offer.role === storeType))
  const changeByOffer = new Map<string, number>()
  for (const change of summary?.recentPriceChanges || []) {
    const key = `${change.storeId}|${change.productId}`
    if (!changeByOffer.has(key)) changeByOffer.set(key, change.changePercent)
  }
  const offerDelta = (offer: MarketOffer) => changeByOffer.get(`${offer.storeId}|${offer.productId}`)
  const offerSortValue = (offer: MarketOffer) => {
    switch (offerSort.key) {
      case 'name': return offer.productName
      case 'price': return offer.price
      case 'delta': return offerDelta(offer)
      case 'updated': return offer.lastChecked ? Date.parse(offer.lastChecked) : null
    }
  }
  const filteredOffers = allOffers.filter(offer => {
    const text = `${offer.productName} ${offer.storeName} ${offer.category}`.toLocaleLowerCase()
    return (!search.trim() || text.includes(search.trim().toLocaleLowerCase())) &&
      (currency === 'all' || offer.currency === currency) &&
      (storeType === 'all' || (storeType === 'telegram' ? offer.sourceType === 'telegram' : offer.role === storeType)) &&
      (!comparisonOnly || comparableOfferIds.has(`${offer.storeId}|${offer.productId}`)) &&
      (kindFilter === 'all' || offerKind(offer.productName) === kindFilter) &&
      (!onlyChanged || offerDelta(offer) != null)
  }).sort((a, b) => {
    const left = offerSortValue(a)
    const right = offerSortValue(b)
    if (left == null || right == null) return left == null ? Number(right != null) : -1
    return (typeof left === 'string' ? left.localeCompare(String(right), 'ru') : Number(left) - Number(right)) * offerSort.dir
  })
  const offerHeader = (key: SortKey, label: string) => {
    const active = offerSort.key === key
    return <th aria-sort={active ? offerSort.dir === 1 ? 'ascending' : 'descending' : 'none'}>
      <button className="text-button market-sort-button" type="button" onClick={() => setOfferSort(current =>
        current.key === key ? { key, dir: current.dir === 1 ? -1 : 1 } : { key, dir: key === 'name' || key === 'price' ? 1 : -1 })}>
        {label} {active && <Icon name={offerSort.dir === 1 ? 'trendingUp' : 'trendingDown'} size={12} />}
      </button>
    </th>
  }
  const filteredMatrix = priceMatrix.filter(row => {
    const text = `${row.productName} ${row.matchedNames.join(' ')} ${row.offers.map(offer => offer.storeName).join(' ')}`.toLocaleLowerCase()
    const offers = visibleOffers(row)
    return (!search.trim() || text.includes(search.trim().toLocaleLowerCase())) &&
      (currency === 'all' || row.currency === currency) && offers.length > 0 &&
      (!comparisonOnly || (row.ownOffers.length > 0 && !!row.bestCompetitor))
  }).map(row => {
    const offers = visibleOffers(row)
    const ownOffers = offers.filter(offer => offer.role === 'own').sort((a, b) => a.price - b.price)
    const bestCompetitor = offers.filter(offer => offer.role === 'competitor').sort((a, b) => a.price - b.price)[0] || null
    const difference = ownOffers.length && bestCompetitor ? ownOffers[0].price - bestCompetitor.price : null
    return { ...row, offers, ownOffers, bestCompetitor, matchedNames: [...new Set(offers.map(offer => offer.productName))], difference, differencePercent: difference != null && bestCompetitor && bestCompetitor.price > 0 ? difference / bestCompetitor.price * 100 : null }
  })
  const comparableCount = filteredMatrix.filter(row => row.ownOffers.length > 0 && row.bestCompetitor).length
  const offerCount = view === 'offers' ? filteredOffers.length : filteredMatrix.reduce((sum, row) => sum + visibleOffers(row).length, 0)
  const filteredTrends = (items: AnalyticsSummary['topGainers']) => items.filter(item => !search.trim() || `${item.productName} ${item.storeName}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  const topGainers = filteredTrends(summary?.topGainers ?? [])
  const topLosers = filteredTrends(summary?.topLosers ?? [])
  const selectedRow = filteredMatrix.find(row => `${row.productName}|${row.currency}` === selectedMatch) || filteredMatrix[0]
  const selectedKey = selectedRow ? `${selectedRow.productName}|${selectedRow.currency}` : ''
  const exportRows: PriceMatrixRow[] = view === 'offers'
    ? filteredOffers.filter(offer => offer.price != null).map(offer => ({
      productName: offer.productName, currency: offer.currency, matchedNames: [offer.productName], matchConfidence: 1,
      offers: [{ ...offer, price: offer.price as number }],
      ownOffers: offer.role === 'own' ? [{ ...offer, price: offer.price as number }] : [],
      bestCompetitor: offer.role === 'competitor' ? { ...offer, price: offer.price as number } : null,
      difference: null, differencePercent: null
    }))
    : filteredMatrix

  const matchedReviewRefs = new Set(filteredMatrix.flatMap(row => row.offers.map(offer => `${offer.storeId}|${offer.productId}`)))
  const reviewEntries = [
    ...filteredMatrix.map(row => ({
      key: `group:${row.offers.map(offer => `${offer.storeId}|${offer.productId}`).sort().join(',')}`,
      productName: row.productName,
      offers: row.offers as (PriceOffer | MarketOffer)[],
      confidence: row.matchConfidence,
      manual: Boolean(row.manual),
      matchMethod: row.matchMethod
    })),
    ...filteredOffers.filter(offer => offer.price != null && !matchedReviewRefs.has(`${offer.storeId}|${offer.productId}`)).map(offer => ({
      key: `offer:${offer.storeId}|${offer.productId}`,
      productName: offer.productName,
      offers: [offer] as (PriceOffer | MarketOffer)[],
      confidence: 0,
      manual: false,
      matchMethod: undefined
    }))
  ]
  const chosenReviewEntries = reviewEntries.filter(entry => selectedReviewKeys.includes(entry.key))
  const chosenReviewOffers = chosenReviewEntries.flatMap(entry => entry.offers)
  const mergeIsValid = chosenReviewOffers.length > 1 && new Set(chosenReviewOffers.map(offer => offer.storeId)).size === chosenReviewOffers.length && new Set(chosenReviewOffers.map(offer => offer.currency.toUpperCase())).size === 1

  const matchWithAi = async () => {
    setMatchingWithAi(true)
    setMatchProgress(null)
    setMessage('')
    try {
      const count = await window.observa.analyticsMatchWithAi()
      const status = await window.observa.analyticsMarketModelStatus()
      setMatchModelSize(status.installed ? 0 : status.size)
      await refresh()
      setMessage(count ? `Групп, объединённых ИИ: ${count}.` : 'ИИ не нашёл достаточно уверенных совпадений.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : 'Не удалось сопоставить услуги')
    } finally { setMatchingWithAi(false) }
  }

  const saveSelectedMatch = async () => {
    if (!mergeIsValid) return
    setSavingMatch(true)
    try {
      const refs = chosenReviewOffers.map(offer => ({ storeId: offer.storeId, productId: offer.productId }))
      await window.observa.analyticsSaveMatch(refs, chosenReviewEntries[0].productName)
      setSelectedReviewKeys([])
      await refresh()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Не удалось сохранить совпадение')
    } finally { setSavingMatch(false) }
  }

  const splitMatch = async (offers: (PriceOffer | MarketOffer)[]) => {
    setSavingMatch(true)
    try {
      await window.observa.analyticsSeparateMatch(offers.map(offer => ({ storeId: offer.storeId, productId: offer.productId })))
      setSelectedReviewKeys([])
      await refresh()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Не удалось разделить совпадение')
    } finally { setSavingMatch(false) }
  }

  const mergeSuggestion = async (suggestion: MatchSuggestion) => {
    setSavingMatch(true)
    try {
      const refs = suggestion.offers.map(offer => ({ storeId: offer.storeId, productId: offer.productId }))
      await window.observa.analyticsSaveMatch(refs, suggestion.productName)
      setSelectedReviewKeys([])
      await refresh()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Не удалось сохранить совпадение')
    } finally { setSavingMatch(false) }
  }

  useEffect(() => {
    let active = true
    if (!summary || view !== 'comparisons') return () => { active = false }
    if (!selectedRow) { setMarketHistory([]); return () => { active = false } }
    setHistoryLoading(true)
    Promise.all(selectedRow.offers.map(async offer => ({
      storeName: offer.storeName,
      role: offer.role,
      points: await window.observa.analyticsPriceDynamics(offer.storeId, offer.productId)
    }))).then(series => { if (active) setMarketHistory(series) })
      .catch(error => console.error('Не удалось загрузить историю цен:', error))
      .finally(() => { if (active) setHistoryLoading(false) })
    return () => { active = false }
  }, [selectedKey, summary, view])

  if (!summary) return <div className="page-loader"><Loader size={36} />Загрузка аналитики…</div>

  return (
    <div className="analytics-page">
      <div className="page-header analytics-header">
        <div>
          <div className="page-title">Сравнение цен</div>
          <div className="page-subtitle">{view === 'market-ai' ? 'Позиция твоего магазина и похожие конкуренты' : view === 'offers' ? `Предложения рынка · ${filteredOffers.length} из ${allOffers.length}` : `Сопоставленные услуги, тарифы и предложения магазинов · ${filteredMatrix.length} из ${summary.priceMatrix.length}`}</div>
        </div>
        <div className="analytics-actions">
          {summary.ownStoresCount === 0 && <button className="btn primary" onClick={onOpenCompetitors}><Icon name="plus" size={14} /> Добавить свой магазин</button>}
          {(view === 'comparisons' || view === 'offers') && <button className="btn" onClick={() => exportFile('xlsx', exportRows)} disabled={exporting || !exportRows.length}><Icon name="external" size={14} /> Excel (.xlsx)</button>}
          {(view === 'comparisons' || view === 'offers') && <button className="btn" onClick={() => exportFile('csv', exportRows)} disabled={exporting || !exportRows.length}><Icon name="external" size={14} /> CSV</button>}
          {(view === 'comparisons' || view === 'offers') && <button className="btn" onClick={() => exportFile('pdf', exportRows)} disabled={exporting || !exportRows.length}><Icon name="external" size={14} /> PDF</button>}
          {view !== 'market-ai' && <button className="btn" onClick={refresh}><Icon name="refresh" size={14} /> Обновить</button>}
        </div>
      </div>
      {message && <div className="export-message">{message}</div>}

      <div className="stats-grid analytics-stats">
        <div className="stat-card"><div className="stat-label">Источники цен</div><div className="stat-value">{summary.competitorStoresCount + summary.ownStoresCount}</div></div>
        <div className="stat-card"><div className="stat-label">Мои магазины</div><div className="stat-value">{summary.ownStoresCount}</div></div>
        <div className="stat-card"><div className="stat-label">Ценовых предложений</div><div className="stat-value">{offerCount}</div></div>
        <div className="stat-card"><div className="stat-label">Есть сравнение</div><div className="stat-value">{comparableCount}</div></div>
      </div>

      <div className="analytics-view-tabs filter-pills" role="tablist" aria-label="Представление цен">
        <button role="tab" aria-selected={view === 'comparisons'} className={view === 'comparisons' ? 'selected' : ''} onClick={() => setView('comparisons')}>Сравнения <span>{filteredMatrix.length}</span></button>
        <button role="tab" aria-selected={view === 'offers'} className={view === 'offers' ? 'selected' : ''} onClick={() => setView('offers')}>Все предложения <span>{filteredOffers.length}</span></button>
        <button role="tab" aria-selected={view === 'review'} className={view === 'review' ? 'selected' : ''} onClick={() => setView('review')}>Проверка совпадений <span>{reviewEntries.length}</span></button>
        <button role="tab" aria-selected={view === 'market-ai'} className={view === 'market-ai' ? 'selected' : ''} onClick={() => setView('market-ai')}><Icon name="activity" size={14} /> ИИ-анализ рынка</button>
      </div>
      {view === 'market-ai' ? <MarketAi onAddSource={onAddSource} onOpenStore={onOpenStore} preferredStoreId={focus?.marketStoreId} /> : <>
      <div className="competitor-toolbar analytics-toolbar">
        <label className="search-box"><Icon name="search" size={16} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Услуга или магазин…" /></label>
        <div className="filter-pills" role="group" aria-label="Фильтр источника">
          <button className={storeType === 'all' ? 'selected' : ''} onClick={() => setStoreType('all')}>Все</button>
          <button className={storeType === 'own' ? 'selected' : ''} onClick={() => setStoreType('own')}>Мои магазины</button>
          <button className={storeType === 'competitor' ? 'selected' : ''} onClick={() => setStoreType('competitor')}>Конкуренты</button>
          <button className={storeType === 'telegram' ? 'selected' : ''} onClick={() => setStoreType('telegram')}>Telegram</button>
        </div>
        <div className="form-group analytics-currency"><label htmlFor="analytics-currency">Валюта</label><select id="analytics-currency" value={currency} onChange={e => setCurrency(e.target.value)}><option value="all">Все</option>{currencies.map(value => <option key={value} value={value}>{value}</option>)}</select></div>
        <Checkbox checked={comparisonOnly} onChange={setComparisonOnly} label="Только сравнимые" />
        {(search || storeType !== 'all' || currency !== 'all' || comparisonOnly || (view === 'offers' && (kindFilter !== 'all' || onlyChanged))) && <button className="btn small" onClick={() => {
          setSearch(''); setStoreType('all'); setCurrency('all'); setComparisonOnly(false)
          if (view === 'offers') { setKindFilter('all'); setOnlyChanged(false) }
        }}>Сбросить</button>}
      </div>
      {view === 'offers' && <div className="competitor-toolbar analytics-toolbar">
        <div className="filter-pills" role="group" aria-label="Вид предложения">
          {(Object.keys(KIND_LABELS) as KindFilter[]).map(kind => (
            <button key={kind} type="button" className={kindFilter === kind ? 'selected' : ''} onClick={() => setKindFilter(kind)}>{KIND_LABELS[kind]}</button>
          ))}
        </div>
        <Checkbox checked={onlyChanged} onChange={setOnlyChanged} label="Только изменения цен" />
      </div>}
      {view === 'comparisons' && selectedRow && <>
        <div className="grid-2 market-charts">
          <section className="dashboard-panel">
            <div className="panel-heading"><div><h2>Цены по магазинам</h2><p>Самое дешёвое и самое дорогое предложение</p></div><select className="market-chart-select" aria-label="Выберите услугу для графика" value={selectedKey} onChange={event => setSelectedMatch(event.target.value)}>{filteredMatrix.map((row, index) => <option key={`${row.productName}-${row.currency}-${index}`} value={`${row.productName}|${row.currency}`}>{row.productName} · {row.currency}</option>)}</select></div>
            <PriceComparisonChart offers={selectedRow.offers} currency={selectedRow.currency} />
          </section>
          <section className="dashboard-panel">
            <div className="panel-heading"><div><h2>История цен</h2><p>{selectedRow.productName} · {selectedRow.currency}</p></div></div>
            {historyLoading ? <div className="chart-empty">Загружаю историю предложений…</div> : <MarketHistoryChart series={marketHistory} currency={selectedRow.currency} />}
          </section>
        </div>
      </>}
      {view === 'review' ? <>
        <section className="dashboard-panel match-review-toolbar">
          <div><b>Проверьте, какие позиции действительно сравнимы</b><p>Объединяйте предложения в одной валюте и из разных источников. Разделённые пары больше не будут автоматически сопоставляться.</p></div>
          <button className="btn" onClick={() => void matchWithAi()} disabled={matchingWithAi}>
            <Icon name="activity" size={14} /> {matchingWithAi ? (matchProgress?.phase === 'model'
              ? `Модель · ${Math.floor(matchProgress.loaded * 100 / matchProgress.total)}%` : 'ИИ сопоставляет…')
              : matchModelSize ? `Загрузить модель и объединить (${Math.round(matchModelSize / 1e6)} МБ)` : 'Объединить по сходству с ИИ'}
          </button>
          <button className="btn primary" onClick={saveSelectedMatch} disabled={!mergeIsValid || savingMatch}>{savingMatch ? 'Сохраняю…' : `Объединить выбранные (${chosenReviewOffers.length})`}</button>
        </section>
        {(summary.matchSuggestions?.length ?? 0) > 0 && <section className="dashboard-panel">
          <div className="panel-heading"><div><h2>Возможные совпадения</h2><p>ИИ проверяет спорные пары в интернете по названиям услуг. Можно также подтвердить их вручную.</p></div></div>
          <div className="table-wrap"><table><thead><tr><th>Предложения</th><th>Сходство</th><th>Решение</th></tr></thead><tbody>
            {summary.matchSuggestions.map((suggestion, index) => <tr key={`${suggestion.offers.map(offer => `${offer.storeId}|${offer.productId}`).join(',')}-${index}`}>
              <td><div className="offer-list">{suggestion.offers.map(offer => <span key={`${offer.storeId}-${offer.productId}`}><ProductImage imageUrl={imageByRef.get(`${offer.storeId}|${offer.productId}`)} sourceUrl={offer.url} className="offer-thumb" placeholderClassName="offer-thumb offer-thumb-placeholder" placeholderIcon="tag" /><b data-tooltip={offer.storeName}>{offer.storeName}</b> {formatPrice(offer.price, offer.currency)}<small data-tooltip={offer.productName}>{offer.productName}{offer.sourceType === 'telegram' ? ' · Telegram' : ''}</small></span>)}</div></td>
              <td>{Math.round(suggestion.score * 100)}%</td>
              <td><button className="btn small" onClick={() => mergeSuggestion(suggestion)} disabled={savingMatch}>Объединить</button></td>
            </tr>)}
          </tbody></table></div>
        </section>}
        <div className="table-wrap price-matrix-wrap"><table className="match-review-table"><thead><tr><th></th><th>Услуга / тариф</th><th>Предложения</th><th>Как сопоставлено</th><th>Решение</th></tr></thead><tbody>
          {reviewEntries.map(entry => <tr key={entry.key}>
            <td><Checkbox checked={selectedReviewKeys.includes(entry.key)} onChange={checked => setSelectedReviewKeys(current => checked ? [...current, entry.key] : current.filter(key => key !== entry.key))} label="Выбрать для объединения" /></td>
            <td><div className="market-product-cell matrix-product-cell">{(() => { const imageOffer = entry.offers.find(offer => imageByRef.get(`${offer.storeId}|${offer.productId}`)) || entry.offers[0]; return imageOffer ? <ProductImage imageUrl={imageByRef.get(`${imageOffer.storeId}|${imageOffer.productId}`)} sourceUrl={imageOffer.url} className="market-product-image" placeholderClassName="market-product-placeholder" placeholderIcon="tag" /> : null })()}<span><b data-tooltip={entry.productName}>{entry.productName}</b>{entry.manual && <small className="matrix-source">Закреплено вручную</small>}</span></div></td>
            <td><div className="offer-list">{entry.offers.map(offer => <span key={`${offer.storeId}-${offer.productId}`}><ProductImage imageUrl={imageByRef.get(`${offer.storeId}|${offer.productId}`)} sourceUrl={offer.url} className="offer-thumb" placeholderClassName="offer-thumb offer-thumb-placeholder" placeholderIcon="tag" /><b data-tooltip={offer.storeName}>{offer.storeName}</b> {offer.price == null ? 'Нет цены' : formatPrice(offer.price, offer.currency)}<small data-tooltip={offer.productName}>{offer.productName}</small>{offer.sameNameOffers?.length ? <small data-tooltip={offer.sameNameOffers.join(' · ')}>ещё {offer.sameNameOffers.length} с тем же названием</small> : null}</span>)}</div></td>
            <td>{entry.manual ? 'Подтверждено вручную' : entry.offers.length < 2 ? 'Не сопоставлено' : entry.matchMethod === 'ai-web' ? 'Объединено ИИ после веб-проверки' : entry.matchMethod === 'ai' ? 'Объединено локальным ИИ' : entry.matchMethod === 'alias' ? 'Названия и параметры совпадают' : 'Одинаковое название'}</td>
            <td>{entry.offers.length > 1 && <button className="btn small" onClick={() => splitMatch(entry.offers)} disabled={savingMatch}>Разделить</button>}</td>
          </tr>)}
          {!reviewEntries.length && <tr><td colSpan={5} className="table-empty">Нет предложений с ценой для проверки.</td></tr>}
        </tbody></table></div>
      </> : <>
      <div className="section-title"><Icon name={view === 'offers' ? 'store' : 'compare'} size={16} /> {view === 'offers' ? 'Все предложения рынка' : 'Сопоставленные цены'}</div>
      {view === 'comparisons' ? <div className="table-wrap price-matrix-wrap">
        <table className="price-matrix">
          <thead><tr><th>Услуга / тариф</th><th>Мой магазин</th><th>Цена</th><th>Лучший конкурент</th><th>Цена</th><th>Разница</th><th>Все предложения и источники</th></tr></thead>
          <tbody>
            {filteredMatrix.map((row: PriceMatrixRow, index) => {
              const own = row.ownOffers[0]
              const best = row.bestCompetitor
              const lowerAtOwn = row.difference != null && row.difference <= 0
              const imageOffer = [...row.ownOffers, ...row.offers].find(offer => imageByRef.get(`${offer.storeId}|${offer.productId}`)) || row.ownOffers[0] || row.offers[0]
              return (
                <tr key={`${row.productName}-${row.currency}-${index}`}>
                  <td><div className="market-product-cell matrix-product-cell">{imageOffer && <ProductImage imageUrl={imageByRef.get(`${imageOffer.storeId}|${imageOffer.productId}`)} sourceUrl={imageOffer.url} className="market-product-image" placeholderClassName="market-product-placeholder" placeholderIcon="tag" />}<span><b data-tooltip={row.productName}>{row.productName}</b>{(row.matchMethod === 'ai' || row.matchMethod === 'ai-web') && <small className="matrix-source">{row.matchMethod === 'ai-web' ? 'ИИ · проверено по вебу' : 'Объединено ИИ'}</small>}<small className="matrix-currency">{row.currency}</small>{row.matchedNames.length > 1 && <small className="matrix-matched-names">{row.matchConfidence < 0.8 ? 'Похожее совпадение: ' : 'Варианты названия: '}{row.matchedNames.join(' · ')}</small>}</span></div></td>
                  <td>{own?.storeName || '—'}</td>
                  <td className="matrix-price">{own ? formatPrice(own.price, own.currency) : '—'}</td>
                  <td>{best?.storeName || '—'}{best?.sourceType === 'telegram' && <small className="matrix-source">Telegram</small>}</td>
                  <td className="matrix-price">{best ? formatPrice(best.price, best.currency) : '—'}</td>
                  <td className={row.difference == null ? '' : lowerAtOwn ? 'price-down' : 'price-up'}>
                    {row.difference == null ? '—' : <>{formatPrice(row.difference, row.currency)}<small className="matrix-delta">{formatPercent(row.differencePercent)}</small></>}
                  </td>
                  <td><div className="offer-list">{visibleOffers(row).map(offer => <span key={`${offer.storeId}-${offer.productId}`}><ProductImage imageUrl={imageByRef.get(`${offer.storeId}|${offer.productId}`)} sourceUrl={offer.url} className="offer-thumb" placeholderClassName="offer-thumb offer-thumb-placeholder" placeholderIcon="tag" /><b data-tooltip={offer.storeName}>{offer.storeName}</b> {formatPrice(offer.price, offer.currency)}<small data-tooltip={offer.productName}>{offer.productName}{offer.sourceType === 'telegram' ? ' · Telegram' : ''}</small>{offer.sameNameOffers?.length ? <small data-tooltip={offer.sameNameOffers.join(' · ')}>ещё {offer.sameNameOffers.length} с тем же названием</small> : null}</span>)}</div></td>
                </tr>
              )
            })}
            {filteredMatrix.length === 0 && <tr><td colSpan={7} className="table-empty">{summary.priceMatrix.length ? 'Нет услуг по выбранным фильтрам.' : 'Пока нет цен. Добавьте сайт конкурента, Telegram-канал или свой магазин.'}</td></tr>}
          </tbody>
        </table>
      </div> : <div className="table-wrap market-table-wrap"><table className="market-offers-table market-watch-table"><thead><tr>
        {offerHeader('name', 'Товар или услуга')}<th>Источник</th><th>Роль</th>
        {offerHeader('price', 'Цена')}{offerHeader('delta', 'Изменение')}{offerHeader('updated', 'Обновлено')}
      </tr></thead><tbody>
        {filteredOffers.map(offer => {
          const delta = offerDelta(offer)
          return <tr key={`${offer.storeId}-${offer.productId}`}>
            <td><div className="market-product-cell"><ProductImage imageUrl={offer.imageUrl} sourceUrl={offer.url} className="market-product-image" placeholderClassName="market-product-placeholder" placeholderIcon="tag" /><span>
              <button type="button" className="text-button market-offer-link" onClick={() => void window.observa.openExternal(offer.url)} data-tooltip="Открыть предложение на сайте">{offer.productName}</button>
              <small className={`offer-kind offer-kind-${offerKind(offer.productName)}`}>{KIND_LABELS[offerKind(offer.productName)]}</small>
            </span></div></td>
            <td><b data-tooltip={offer.storeName}>{offer.storeName}</b><small className="matrix-source">{offer.sourceType === 'telegram' ? 'Telegram' : sourceHost(offer.url)}</small></td>
            <td>{offer.role === 'own' ? 'Мой магазин' : 'Конкурент'}</td>
            <td className="matrix-price">{offer.price == null ? 'Нет цены' : formatPrice(offer.price, offer.currency)}</td>
            <td className={delta == null || delta === 0 ? 'monitor-cell-muted' : delta > 0 ? 'price-up' : 'price-down'}>{formatPercent(delta)}</td>
            <td>{offerIsStale(offer, now) && <small className="stale-price-badge">{offer.missingSince ? 'Не найдено при проверке' : 'Устарела'}</small>}{offer.lastChecked ? formatDate(offer.lastChecked) : 'Нет успешных данных'}</td>
          </tr>
        })}
        {!filteredOffers.length && <tr><td colSpan={6} className="table-empty">Предложений по этим фильтрам нет.</td></tr>}
      </tbody></table></div>}
      </>}

      {(view === 'comparisons' || view === 'offers') && <div className="grid-2 analytics-trends">
        <div>
          <div className="section-title"><Icon name="trendingUp" size={16} /> Топ подорожания</div>
          <div className="table-wrap"><table><thead><tr><th>Товар</th><th>Источник</th><th>Было → стало</th><th>Δ</th></tr></thead><tbody>
            {topGainers.map((item, index) => <tr key={`${item.productId}-${index}`}><td>{item.productName}</td><td>{item.storeName}</td><td>{formatPrice(item.firstPrice, item.currency)} → {formatPrice(item.lastPrice, item.currency)}</td><td className="price-up">{formatPercent(item.changePercent)}</td></tr>)}
            {!topGainers.length && <tr><td colSpan={4} className="table-empty">Нет истории изменения цен</td></tr>}
          </tbody></table></div>
        </div>
        <div>
          <div className="section-title"><Icon name="trendingDown" size={16} /> Топ снижения</div>
          <div className="table-wrap"><table><thead><tr><th>Товар</th><th>Источник</th><th>Было → стало</th><th>Δ</th></tr></thead><tbody>
            {topLosers.map((item, index) => <tr key={`${item.productId}-${index}`}><td>{item.productName}</td><td>{item.storeName}</td><td>{formatPrice(item.firstPrice, item.currency)} → {formatPrice(item.lastPrice, item.currency)}</td><td className="price-down">{formatPercent(item.changePercent)}</td></tr>)}
            {!topLosers.length && <tr><td colSpan={4} className="table-empty">Нет истории изменения цен</td></tr>}
          </tbody></table></div>
        </div>
      </div>}
      </>}
    </div>
  )
}
