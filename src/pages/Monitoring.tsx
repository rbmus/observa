import { useEffect, useMemo, useState } from 'react'
import type { Store, MonitorStatus } from '../types'
import { formatDate, timeAgo } from '../utils/format'
import { Icon } from '../components/icons'
import Loader from '../components/Loader'
import CheckChanges, { hasCheckChanges, MissingProducts } from '../components/CheckChanges'
import StoreIcon from '../components/StoreIcon'

export default function Monitoring({ onOpenStore }: { onOpenStore: (id: string) => void }) {
  const [stores, setStores] = useState<Store[]>([])
  const [status, setStatus] = useState<MonitorStatus | null>(null)
  const [checking, setChecking] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [showDisabledStores, setShowDisabledStores] = useState(false)
  const refresh = () => {
    Promise.all([window.observa.storesList(), window.observa.monitorStatus()]).then(([s, st]) => {
      setStores(s)
      setStatus(st)
      setLoading(false)
    })
  }

  useEffect(() => {
    refresh()
    let timer: number | undefined
    const unsubscribeData = window.observa.onDataChanged(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(refresh, 150)
    })
    const clock = window.setInterval(refresh, 60_000)
    return () => { window.clearInterval(clock); window.clearTimeout(timer); unsubscribeData() }
  }, [])

  const monitoredStores = stores.filter(store => showDisabledStores || store.enabled)
  const storeUpdates = useMemo(() => stores.flatMap(store => {
    const latest = store.checkHistory?.find(entry => entry.status === 'ok' && hasCheckChanges(entry.changes))
    const error = store.lastError
    const hasMissing = store.products.some(product => product.missingSince)
    return error || latest || hasMissing ? [{ store, latest, error }] : []
  }), [stores])

  const toggleMonitor = async () => {
    if (status?.running) await window.observa.monitorStop()
    else await window.observa.monitorStart()
    refresh()
  }

  const checkStore = async (id: string) => {
    setChecking(id)
    await window.observa.monitorCheckNow(id)
    setChecking(null)
    refresh()
  }

  const checkAll = async () => {
    setChecking('all')
    await window.observa.monitorCheckAll()
    setChecking(null)
    refresh()
  }

  if (loading) {
    return <div className="page-loader"><Loader size={36} />Загрузка мониторинга…</div>
  }

  const enabledCount = stores.filter(store => store.enabled).length
  const checkingCount = status?.checkingStores?.length ?? 0

  return (
    <div className="monitoring-page">
      <div className="page-header">
        <div>
          <div className="page-title">Мониторинг</div>
          <div className="page-subtitle">Проверки источников, ошибки и изменения в магазинах</div>
        </div>
        <div className="monitor-header-actions">
          {checkingCount > 0 && (
            <button className="btn" onClick={async () => { await window.observa.monitorCancelChecks(); refresh() }}>
              <Icon name="stop" size={14} /> Отменить очередь
            </button>
          )}
          <button className="btn" onClick={checkAll} disabled={checking === 'all'}>
            {checking === 'all' ? 'Проверка…' : <><Icon name="scan" size={14} /> Проверить все сейчас</>}
          </button>
          <button className={`btn ${status?.running ? 'danger' : 'primary'}`} onClick={toggleMonitor}>
            {status?.running ? <><Icon name="stop" size={14} /> Остановить</> : <><Icon name="play" size={14} /> Запустить мониторинг</>}
          </button>
        </div>
      </div>

      <div className="monitor-status-strip dashboard-panel">
        <span className={`badge ${status?.running ? 'ok' : 'error'}`}>
          <span className={`monitor-dot ${status?.running ? 'on' : 'off'}`} />
          {status?.running ? 'Мониторинг работает' : 'Мониторинг остановлен'}
        </span>
        <span className="monitor-status-item">Тик: {status?.lastTickAt ? timeAgo(status.lastTickAt) : '—'}</span>
        <span className="monitor-status-item">Проверок: <b>{status?.totalChecks ?? 0}</b></span>
        <span className="monitor-status-item">Ошибок: <b style={{ color: status?.totalErrors ? 'var(--red)' : undefined }}>{status?.totalErrors ?? 0}</b></span>
        <span className="monitor-status-item">В проверке: <b>{checkingCount}</b> из {enabledCount}</span>

      </div>

      <div className="monitoring-sources-heading spaced">
        <div className="section-title">Источники <span className="monitoring-source-count">{monitoredStores.length}</span></div>
        <button className="text-button" onClick={() => setShowDisabledStores(value => !value)}>{showDisabledStores ? 'Скрыть выключенные' : `Показать выключенные (${stores.filter(store => !store.enabled).length})`}</button>
      </div>
      <div className="table-wrap monitor-table-wrap">
        <table>
          <thead>
            <tr>
              <th>Магазин</th>
              <th>Интервал</th>
              <th>Товаров</th>
              <th>Статус</th>
              <th>Последнее успешное обновление</th>
              <th>Ошибка</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {monitoredStores.map(s => (
              <tr key={s.id}>
                <td>
                  <button type="button" className="text-button monitor-store-name" onClick={() => onOpenStore(s.id)}>{s.name}</button>
                  <div className="monitor-store-url">{s.url}</div>
                </td>
                <td>{s.checkIntervalMin} мин</td>
                <td>{s.products.length}</td>
                <td>
                  <span className={`badge ${s.status}`}>
                    {s.status === 'checking' && <Loader size={12} />}
                    {s.status === 'ok' ? 'OK' : s.status === 'error' ? 'Ошибка' : s.status === 'checking' ? 'Проверка…' : 'Ожидание'}
                  </span>
                </td>
                <td className="monitor-cell-muted">{formatDate(s.lastSuccessCheck || (s.status === 'ok' ? s.lastCheck : null))}</td>
                <td className="monitor-error-cell" data-tooltip={s.lastError || undefined}>
                  {s.lastError || '—'}
                </td>
                <td>
                  <button
                    className="btn small"
                    onClick={() => checkStore(s.id)}
                    disabled={checking === s.id || s.status === 'checking'}
                  >
                    {checking === s.id ? '…' : 'Проверить'}
                  </button>
                </td>
              </tr>
            ))}
            {monitoredStores.length === 0 && (
              <tr><td colSpan={7} className="table-empty-cell">
                {stores.length ? 'Включите мониторинг у источника во вкладке «Источники» или покажите выключенные.' : 'Добавьте магазины во вкладке «Источники»'}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      <section className="dashboard-panel monitor-store-updates" aria-labelledby="store-updates-title">
        <h2 className="section-title" id="store-updates-title">Изменения в магазинах</h2>
        {storeUpdates.length === 0 && <p className="muted-small">Здесь появятся изменения и ошибки после проверок источников.</p>}
        {storeUpdates.map(({ store, latest, error }) => (
          <article className="monitor-store-update" key={store.id}>
            <div className="monitor-store-update-header">
              <button type="button" className="monitor-store-update-link" onClick={() => onOpenStore(store.id)}>
                <StoreIcon url={store.url} name={store.name} customIcon={store.customIcon} />
                <strong>{store.name}</strong>
                <span className="monitor-store-update-arrow"><Icon name="forward" size={14} /></span>
              </button>
              {latest && <span className="monitor-store-update-date"><Icon name="clock" size={13} /> Изменения · {formatDate(latest.checkedAt)}</span>}
            </div>
            {error && <p className="monitor-store-update-error"><Icon name="alert" size={15} /> <span><strong>Ошибка проверки</strong> · {error}</span></p>}
            <MissingProducts products={store.products} />
            {latest?.status === 'ok' && <CheckChanges changes={latest.changes} />}
          </article>
        ))}
      </section>

    </div>
  )
}
