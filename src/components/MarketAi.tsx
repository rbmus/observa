import { useEffect, useState } from 'react'
import type { MarketAiProgress, MarketAiReport, MarketDiscoveryResult, MarketDiscoveryStatus, MarketPriceExample, Store } from '../types'
import { formatDate, formatPercent, formatPrice } from '../utils/format'
import { Icon } from './icons'
import Loader from './Loader'
import StoreIcon from './StoreIcon'

function host(url: string) {
  try { return new URL(url).hostname } catch { return url }
}

function PriceExamples({ examples, label }: { examples: MarketPriceExample[]; label: string }) {
  if (!examples.length) return null
  return <div className="market-ai-price-examples">
    <h3>{label}</h3>
    <ul className="market-ai-list">{examples.map((item, index) => (
      <li key={`${item.name}|${item.currency}|${index}`}>
        <strong>{item.name}</strong>
        <span>У тебя {formatPrice(item.ownPrice, item.currency)} · у {item.competitorName} {formatPrice(item.competitorPrice, item.currency)}</span>
        <b className={item.percent > 0 ? 'price-up' : 'price-down'}>{formatPercent(item.percent)}</b>
      </li>
    ))}</ul>
  </div>
}

type AddSource = (draft: { name: string; url: string }) => void

function DiscoveryList({ results, onAddSource }: { results: MarketDiscoveryResult[]; onAddSource: AddSource }) {
  return <ul className="market-ai-list">{results.map(result => <li key={result.url}>
    <button type="button" className="text-button" onClick={() => void window.observa.openExternal(result.url)}>{result.title} <Icon name="external" size={13} /></button>
    <span>{result.kind === 'telegram-channel' ? 'Канал Telegram' : result.kind === 'telegram-mini-app' ? 'Мини-приложение Telegram' : host(result.url)} · {result.description}</span>
    <div className="market-ai-result-actions">
      <b className="market-ai-score">{result.score}%</b>
      {result.kind !== 'telegram-mini-app' && <button type="button" className="btn small" aria-label={`Добавить ${result.title} в источники`}
        onClick={() => onAddSource({ name: result.kind === 'telegram-channel' ? result.title : host(result.url).replace(/^www\./, ''), url: result.url })}>
        <Icon name="plus" size={13} /> В источники
      </button>}
    </div>
    <small>Похожие позиции · {result.examples.join(', ')}</small>
  </li>)}</ul>
}

export default function MarketAi({ onAddSource, onOpenStore, preferredStoreId }: { onAddSource: AddSource; onOpenStore: (id: string) => void; preferredStoreId?: string }) {
  const [stores, setStores] = useState<Store[] | null>(null)
  const [storeId, setStoreId] = useState('')
  const [manualReport, setReport] = useState<MarketAiReport | null>(null)
  const [discovery, setDiscovery] = useState<MarketDiscoveryStatus | null>(null)
  const [discoveryError, setDiscoveryError] = useState('')
  const [changingDiscovery, setChangingDiscovery] = useState(false)
  const report = manualReport || discovery?.report
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<MarketDiscoveryResult[] | null>(null)
  const [model, setModel] = useState<{ installed: boolean; size: number } | null>(null)
  const [progress, setProgress] = useState<MarketAiProgress | null>(null)
  const [busy, setBusy] = useState<'analysis' | 'web' | null>(null)
  const [error, setError] = useState<{ mode: 'analysis' | 'web'; message: string } | null>(null)

  useEffect(() => {
    let active = true
    window.observa.storesList().then(stores => {
      if (!active) return
      const own = stores.filter(store => store.role === 'own' && store.enabled !== false)
      setStores(own)
      setReport(null)
      setResults(null)
      setStoreId(own.find(store => store.id === preferredStoreId)?.id || own[0]?.id || '')
    }).catch(() => { if (active) setError({ mode: 'analysis', message: 'Не удалось загрузить список магазинов.' }) })
    window.observa.analyticsMarketModelStatus().then(status => { if (active) setModel(status) }).catch(() => {})
    const unsubscribe = window.observa.onMarketAiProgress(state => setProgress(state))
    return () => { active = false; unsubscribe() }
  }, [preferredStoreId])

  useEffect(() => {
    if (!storeId) return
    let active = true
    let request = 0
    setDiscovery(null)
    setDiscoveryError('')
    const refresh = () => {
      const current = ++request
      void window.observa.analyticsDiscoveryStatus(storeId).then(value => {
        if (active && current === request) setDiscovery(value)
      }).catch(() => { if (active) setDiscoveryError('Не удалось загрузить рекомендации.') })
    }
    const unsubscribe = window.observa.onDiscoveryChanged(refresh)
    refresh()
    return () => { active = false; unsubscribe() }
  }, [storeId])

  const changeDiscovery = async (action: 'toggle' | 'run') => {
    if (!storeId || !discovery) return
    setChangingDiscovery(true)
    setDiscoveryError('')
    try {
      if (action === 'toggle') await window.observa.analyticsDiscoveryEnabled(!discovery.enabled)
      else await window.observa.analyticsDiscoveryRun(storeId)
    } catch { setDiscoveryError('Не удалось обновить автопоиск.') }
    finally { setChangingDiscovery(false) }
  }

  const run = async (mode: 'analysis' | 'web') => {
    if (!storeId || busy) return
    setBusy(mode)
    setProgress(null)
    setError(null)
    if (mode === 'web') setResults(null)
    try {
      if (mode === 'analysis') setReport(await window.observa.analyticsMarketAi(storeId))
      else setResults(await window.observa.analyticsMarketDiscovery(storeId, query))
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось получить результаты анализа.'
      setError({ mode, message: message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') })
    } finally {
      setBusy(null)
      setProgress(null)
      window.observa.analyticsMarketModelStatus().then(setModel).catch(() => {})
    }
  }

  return <div className="market-ai">
    <section className="dashboard-panel market-ai-panel">
      <div className="market-ai-heading">
        <h2><Icon name="search" size={17} /> Рекомендованные источники</h2>
        <div className="market-ai-actions">
          <label><input type="checkbox" checked={Boolean(discovery?.enabled)} disabled={!discovery || changingDiscovery}
            onChange={() => void changeDiscovery('toggle')} /> Автопоиск</label>
          <button type="button" className="btn small" disabled={!discovery?.enabled || !model?.installed || discovery.running || changingDiscovery}
            onClick={() => void changeDiscovery('run')}><Icon name="refresh" size={13} /> {discovery?.running ? 'Ищу…' : 'Искать сейчас'}</button>
        </div>
      </div>
      <p>Раз в сутки Observa ищет новые источники среди сайтов .ru и .рф, русскоязычных Telegram-каналов и мини-приложений по названиям услуг твоих включённых магазинов. В поиск отправляются названия, цены остаются в Observa.</p>
      {discovery?.lastChecked && <p>Последний поиск · {formatDate(discovery.lastChecked)}</p>}
      {discovery?.enabled && discovery.nextCheck && <p>Следующая попытка · {formatDate(discovery.nextCheck)}</p>}
      {(discoveryError || discovery?.error) && <p role="status">{discoveryError || discovery?.error}</p>}
      {discovery?.items.length ? <DiscoveryList onAddSource={onAddSource} results={discovery.items} /> :
        discovery?.lastChecked && <p>Подходящих новых источников пока нет.</p>}
    </section>
    <section className="dashboard-panel market-ai-panel">
      <div className="market-ai-heading">
        <div>
          <h2><Icon name="activity" size={17} /> ИИ-анализ рынка</h2>
          <p>Встроенная модель ИИ ищет сходство по ассортименту. Цены берутся из сопоставленных предложений Observa.</p>
        </div>
        <div className="market-ai-actions">
          <select aria-label="Мой магазин" value={storeId} disabled={!stores?.length || Boolean(busy) || changingDiscovery} onChange={event => {
            setStoreId(event.target.value)
            setReport(null)
            setResults(null)
            setError(null)
          }}>
            {!stores?.length && <option value="">Мой магазин</option>}
            {stores?.map(store => <option key={store.id} value={store.id}>{store.name}</option>)}
          </select>
          <button type="button" className="btn primary" disabled={!storeId || Boolean(busy)} onClick={() => void run('analysis')}>
            {busy === 'analysis' ? <Loader size={14} /> : <Icon name="scan" size={14} />}
            {busy === 'analysis' ? 'Анализирую…' : model?.installed === false ? 'Загрузить модель и начать анализ' : 'Анализировать рынок'}
          </button>
        </div>
      </div>
      {stores?.length === 0 && <p className="muted-small">Добавь и включи источник с ролью «Мой магазин».</p>}
      {error?.mode === 'analysis' && <p className="source-card-error" role="alert">{error.message}</p>}
      {busy && progress?.phase === 'model' ? (
        <div className="market-ai-model-progress" role="status">
          <label htmlFor="market-model-progress">Загрузка модели · {Math.floor(progress.loaded / 1e6)} из {Math.round(progress.total / 1e6)} МБ</label>
          <progress id="market-model-progress" value={progress.loaded} max={progress.total} />
        </div>
      ) : busy && progress?.phase === 'loading' ? <p role="status">Запускаю встроенную модель…</p>
        : busy && progress?.phase === 'analysis' ? <p role="status">Сравниваю ассортимент…</p>
          : model && !model.installed && <p>При первом анализе Observa скачает модель размером {Math.round(model.size / 1e6)} МБ. После этого сравнение сохранённых каталогов работает офлайн.</p>}
    </section>

    {report && <>
      <section className="dashboard-panel market-ai-panel">
        <h2>Позиция по ценам</h2>
        {report.pricePosition.total ? <>
          <p>Сравнили {report.pricePosition.total} позиций с минимальной актуальной ценой конкурента.</p>
          <div className="market-ai-metrics">
            <span>Дороже <b className="price-up">{report.pricePosition.higher}</b></span>
            <span>Дешевле <b className="price-down">{report.pricePosition.lower}</b></span>
            <span>Та же цена <b>{report.pricePosition.equal}</b></span>
          </div>
          <PriceExamples examples={report.pricePosition.higherExamples} label="Где конкуренты особенно дешевле" />
          <PriceExamples examples={report.pricePosition.lowerExamples} label="Где у тебя преимущество" />
        </> : <p>Пока нет актуальных цен на сопоставленные позиции.</p>}
      </section>

      <section className="dashboard-panel market-ai-panel">
        <h2>Похожие добавленные магазины</h2>
        <p>В выборке {report.ownSample} твоих позиций и {report.analyzedStores} из {report.availableStores} доступных источников. Процент показывает сходство ассортимента.</p>
        {report.similarities.length === 0 && <p>В выборке не найдено достаточно похожих предложений.</p>}
        <ul className="market-ai-list">
          {report.similarities.map(store => (
            <li key={store.storeId}>
              <button type="button" className="text-button market-ai-store-link" onClick={() => onOpenStore(store.storeId)}><StoreIcon url={store.url} name={store.name} /> {store.name}</button>
              <span>{store.similarCount} из {report.ownSample} твоих позиций имеют похожие предложения</span>
              <b className="market-ai-score">{store.score}%</b>
              <details><summary>Примеры позиций</summary><ul className="market-ai-pairs">
                {store.examples.map((example, index) => <li key={index}>{example.ownName} <Icon name="compare" size={13} /> {example.otherName}</li>)}
              </ul></details>
            </li>
          ))}
        </ul>
      </section>
    </>}

    <section className="dashboard-panel market-ai-panel">
      <h2>Найти новые магазины</h2>
      <p>Поисковику отправляется введённый здесь запрос. Встроенная модель локально сравнит описания найденных страниц с ассортиментом твоего магазина.</p>
      <form className="market-ai-actions" onSubmit={event => { event.preventDefault(); void run('web') }}>
        <label className="search-box"><Icon name="search" size={15} />
          <input aria-label="Запрос для поиска магазинов" value={query} onChange={event => setQuery(event.target.value)} maxLength={200} disabled={Boolean(busy)} placeholder="Например, купить подписку Xbox Game Pass" />
        </label>
        <button type="submit" className="btn" disabled={!storeId || query.trim().length < 3 || Boolean(busy)}>
          {busy === 'web' ? <Loader size={14} /> : <Icon name="external" size={14} />}{busy === 'web' ? 'Ищу…' : 'Искать в интернете'}
        </button>
      </form>
      {error?.mode === 'web' && <div>
        <p className="source-card-error" role="alert">{error.message}</p>
        <button type="button" className="text-button" disabled={query.trim().length < 3}
          onClick={() => void window.observa.openExternal(`https://duckduckgo.com/?q=${encodeURIComponent(query.trim())}`)}>
          Открыть запрос в браузере <Icon name="external" size={13} />
        </button>
      </div>}
      {Boolean(results?.length) && <p>Кандидаты из веб-поиска, оценённые по заголовкам и описаниям страниц.</p>}
      {results?.length === 0 && <p>По этому запросу не найдено новых похожих сайтов.</p>}
      {results?.length ? <DiscoveryList onAddSource={onAddSource} results={results} /> : null}
    </section>
  </div>
}
