import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import type { Page } from '../App'
import type { AnalyticsFocus, Store } from '../types'
import { formatPercent } from '../utils/format'
import { imageFileToDataUrl } from '../utils/favicon'
import StoreIcon from './StoreIcon'
import { Icon, type IconName } from './icons'
import Logo from './Logo'

interface Props { page: Page; onNavigate: (p: Page, focus?: AnalyticsFocus | null) => void; onOpenStore: (id: string) => void }

const GROUPS: { label: string; items: { id: Page; label: string; icon: IconName }[] }[] = [
  { label: 'АНАЛИЗ', items: [
    { id: 'dashboard', label: 'Обзор', icon: 'overview' },
    { id: 'analytics', label: 'Сравнения цен', icon: 'chart' },
  ] },
  { label: 'УПРАВЛЕНИЕ', items: [
    { id: 'monitoring', label: 'Мониторинг', icon: 'monitor' },
    { id: 'stores', label: 'Источники', icon: 'store' },
  ] },
]

export default function Sidebar({ page, onNavigate, onOpenStore }: Props) {
  const [ownStore, setOwnStore] = useState<Store | null>(null)
  const [marketDiff, setMarketDiff] = useState<number | null>(null)
  const [customFavicon, setCustomFavicon] = useState<string | null>(null)
  const faviconInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let timer: number | undefined
    const refresh = () => {
      Promise.all([window.observa.storesList(), window.observa.analyticsSummary(), window.observa.settingsGet()]).then(([stores, summary, settings]) => {
        setOwnStore(stores.find(store => store.role === 'own') || null)
        setCustomFavicon(settings.ownStoreFavicon || null)
        const rows = (summary?.priceMatrix || []).filter(row => row.ownOffers.length > 0 && row.differencePercent != null)
        setMarketDiff(rows.length ? rows.reduce((sum, row) => sum + (row.differencePercent || 0), 0) / rows.length : null)
      }).catch(() => {})
    }
    const scheduleRefresh = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(refresh, 250)
    }
    refresh()
    const unsubscribeData = window.observa.onDataChanged(scheduleRefresh)
    const clock = window.setInterval(scheduleRefresh, 60_000)
    return () => {
      window.clearInterval(clock)
      window.clearTimeout(timer)
      unsubscribeData()
    }
  }, [])

  const pickFavicon = () => faviconInputRef.current?.click()

  const onFaviconFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    imageFileToDataUrl(file)
      .then(dataUrl => window.observa.settingsUpdate({ ownStoreFavicon: dataUrl }))
      .then(settings => setCustomFavicon(settings.ownStoreFavicon))
      .catch(() => {})
  }

  const clearFavicon = () => {
    window.observa.settingsUpdate({ ownStoreFavicon: null }).then(settings => setCustomFavicon(settings.ownStoreFavicon))
  }

  const isMac = window.observa?.platform === 'darwin'
  const diffClass = marketDiff == null ? '' : marketDiff > 0.05 ? 'price-up' : marketDiff < -0.05 ? 'price-down' : ''
  const hasOwnPrices = Boolean(ownStore?.products?.some(p => p.price != null))
  const diffText = !ownStore
    ? 'Не добавлен'
    : marketDiff == null
      ? hasOwnPrices ? 'Нет совпадений с конкурентами' : 'Нет цен у товаров'
      : Math.abs(marketDiff) <= 0.05
        ? 'На уровне рынка'
        : `${formatPercent(marketDiff)} vs рынок`

  return (
    <aside className="sidebar">
      {isMac && (
        <div className="sidebar-brand">
          <Logo size={22} />
          <span>OBSERVA</span>
        </div>
      )}
      <nav className="nav">
        {GROUPS.map(group => <div className="nav-section" key={group.label}>
          <div className="nav-group-label">{group.label}</div>
          {group.items.map(item => {
            const active = page === item.id || (item.id === 'stores' && page === 'store-detail')
            return <button key={item.id} className={`nav-item ${active ? 'active' : ''}`} onClick={() => onNavigate(item.id)} aria-current={active ? 'page' : undefined} data-tooltip={item.label}>
              <span className="nav-icon"><Icon name={item.icon} size={18} /></span>{item.label}
            </button>
          })}
        </div>)}
      </nav>

      <button className={`nav-item sidebar-settings-button ${page === 'settings' ? 'active' : ''}`} onClick={() => onNavigate('settings')} aria-current={page === 'settings' ? 'page' : undefined} data-tooltip="Настройки">
        <span className="nav-icon"><Icon name="settings" size={18} /></span><span>Настройки</span>
      </button>

      <button
        className="sidebar-own-store"
        onClick={() => ownStore ? onOpenStore(ownStore.id) : onNavigate('stores')}
        data-tooltip={ownStore ? 'Открыть мой магазин' : 'Открыть источники'}
      >
        <span className="sidebar-own-favicon-wrap">
          <StoreFavicon store={ownStore} custom={customFavicon} />
          <span className="favicon-action" onClick={event => { event.stopPropagation(); pickFavicon() }} data-tooltip={customFavicon ? 'Заменить значок' : 'Загрузить свой значок'}>
            <Icon name="pencil" size={9} />
          </span>
          {customFavicon && (
            <span className="favicon-action reset" onClick={event => { event.stopPropagation(); clearFavicon() }} data-tooltip="Убрать свой значок">
              <Icon name="close" size={9} />
            </span>
          )}
        </span>
        <span className="sidebar-own-copy">
          <b>{ownStore?.name || 'Мой магазин'}</b>
          <small className={diffClass}>{diffText}</small>
        </span>
        <input ref={faviconInputRef} type="file" accept="image/*" hidden onChange={onFaviconFile} />
      </button>
    </aside>
  )
}

function StoreFavicon({ store, custom }: { store: Store | null; custom: string | null }) {
  return <StoreIcon url={store?.url} name={store?.name || 'М'} customIcon={store?.customIcon || custom} className="sidebar-own-favicon" />
}
