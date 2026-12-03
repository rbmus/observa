import { useEffect, useState } from 'react'
import type { Store, Product, ParsedPage } from '../types'
import { formatPrice, formatDate, timeAgo } from '../utils/format'
import { Icon } from '../components/icons'
import Loader from '../components/Loader'
import Checkbox from '../components/Checkbox'
import CheckChanges, { MissingProducts } from '../components/CheckChanges'
import FeedbackModal from '../components/FeedbackModal'
import ProductImage from '../components/ProductImage'
import { useEscapeKey } from '../utils/useEscapeKey'

interface Props {
  storeId: string
  onBack: () => void
  onOpenSimilar: (storeId: string, productId: string) => void
}

export default function StoreDetail({ storeId, onBack, onOpenSimilar }: Props) {
  const [store, setStore] = useState<Store | null>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [checking, setChecking] = useState(false)
  const [showAddProduct, setShowAddProduct] = useState(false)
  const [editingProduct, setEditingProduct] = useState<Product | null>(null)
  const [editProductBusy, setEditProductBusy] = useState(false)
  const [editForm, setEditForm] = useState({ name: '', url: '', price: '', currency: 'RUB', lockName: false, lockUrl: false, lockPrice: false })
  const [productForm, setProductForm] = useState({ name: '', url: '', price: '' })
  const [scanResult, setScanResult] = useState<ParsedPage | null>(null)
  const [scanning, setScanning] = useState(false)
  const [view, setView] = useState<'grid' | 'table' | null>(null)
  const [progress, setProgress] = useState<{ phase: string; pages: number | null; products: number } | null>(null)
  const [search, setSearch] = useState('')
  const [savingSettings, setSavingSettings] = useState(false)
  const [notice, setNotice] = useState<{ title: string; message: string } | null>(null)
  const [pendingProductRemoval, setPendingProductRemoval] = useState<Product | null>(null)
  const [removingProduct, setRemovingProduct] = useState(false)

  const refresh = () => {
    window.observa.storesGet(storeId).then(s => {
      setStore(s)
      if (s) setProducts(s.products)
    })
  }

  useEffect(() => {
    refresh()
    let timer: number | undefined
    const unsubscribe = window.observa.onDataChanged(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        refresh()
      }, 250)
    })
    const unsubscribeMonitor = window.observa.onMonitorEvent(event => {
      if (event.storeId !== storeId) return
      if (event.event === 'monitor:progress') {
        setProgress({ phase: event.phase || 'fetch', pages: event.pages ?? null, products: event.products ?? 0 })
      } else if (event.event === 'store:checked' || event.event === 'store:error') {
        setProgress(null)
        refresh()
      }
    })
    return () => { window.clearTimeout(timer); unsubscribe(); unsubscribeMonitor() }
  }, [storeId])

  const checkNow = async () => {
    setChecking(true)
    await window.observa.monitorCheckNow(storeId)
    setChecking(false)
    refresh()
  }

  const scanStore = async () => {
    if (!store) return
    setScanning(true)
    setScanResult(null)
    try {
      const result = await window.observa.monitorFetchPage(store.url, store.sourceType, storeId)
      setScanResult(result)
    } catch (e: any) {
      setNotice({ title: 'Не удалось просканировать источник', message: e.message || String(e) })
    } finally {
      setScanning(false)
      setProgress(null)
    }
  }

  const importScanned = async () => {
    if (!scanResult) return
    const removable = products.filter(p => !p.manualFields?.name && !p.manualFields?.price && !p.manualFields?.url)
    if (removable.length) await window.observa.storesRemoveProducts(storeId, removable.map(p => p.id))
    const fresh = scanResult.products.slice(0, 500)
    for (const p of fresh) {
      await window.observa.storesAddProduct(storeId, {
        name: p.name, url: p.url, price: p.price, currency: p.currency, imageUrl: p.imageUrl, sourceKey: p.sourceKey
      })
    }
    setScanResult(null)
    refresh()
    setNotice({ title: 'Импорт завершён', message: `Список обновлён: ${fresh.length} товаров.` })
  }

  const addManualProduct = async () => {
    if (!productForm.name) return
    await window.observa.storesAddProduct(storeId, {
      name: productForm.name,
      url: productForm.url || null,
      price: productForm.price ? Number(productForm.price) : null
    })
    setProductForm({ name: '', url: '', price: '' })
    setShowAddProduct(false)
    refresh()
  }

  const openProductEditor = (product: Product) => {
    setEditingProduct(product)
    setEditForm({
      name: product.name,
      url: product.url || '',
      price: product.price == null ? '' : String(product.price),
      currency: product.currency || 'RUB',
      lockName: Boolean(product.manualFields?.name),
      lockUrl: Boolean(product.manualFields?.url),
      lockPrice: Boolean(product.manualFields?.price)
    })
  }

  const saveProductEdit = async () => {
    if (!editingProduct) return
    setEditProductBusy(true)
    try {
      const updated = await window.observa.storesUpdateProduct(storeId, editingProduct.id, {
        name: editForm.name,
        url: editForm.url || null,
        price: editForm.price === '' ? null : Number(editForm.price),
        currency: editForm.currency,
        manualFields: { name: editForm.lockName, url: editForm.lockUrl, price: editForm.lockPrice }
      })
      if (updated) {
        setEditingProduct(null)
        refresh()
      }
    } catch (e: any) {
      setNotice({ title: 'Не удалось сохранить товар', message: e.message || String(e) })
    } finally {
      setEditProductBusy(false)
    }
  }

  const removeProduct = async () => {
    if (!pendingProductRemoval) return
    setRemovingProduct(true)
    try {
      await window.observa.storesRemoveProduct(storeId, pendingProductRemoval.id)
      setPendingProductRemoval(null)
      refresh()
    } catch (e: any) {
      setPendingProductRemoval(null)
      setNotice({ title: 'Не удалось удалить товар', message: e.message || String(e) })
    } finally {
      setRemovingProduct(false)
    }
  }

  const updateSettings = async (patch: Partial<Store>) => {
    setSavingSettings(true)
    try {
      const updated = await window.observa.storesUpdate(storeId, patch)
      if (updated) refresh()
    } finally { setSavingSettings(false) }
  }

  const filtered = products
    .filter(p => !search || p.name.toLowerCase().includes(search.toLowerCase()))
    .slice()
    .sort((a, b) => {
      if (a.price == null && b.price == null) return a.name.localeCompare(b.name, 'ru')
      if (a.price == null) return 1
      if (b.price == null) return -1
      return a.price - b.price || a.name.localeCompare(b.name, 'ru')
    })

  const prices = products.map(p => p.price).filter((p): p is number => p != null)
  const minPrice = prices.length ? Math.min(...prices) : null
  const maxPrice = prices.length ? Math.max(...prices) : null
  const effectiveView = view ?? (products.length > 40 ? 'grid' : 'table')
  const progressText = progress ? ({
    fetch: 'Загружаю страницу…',
    crawl: `Обход каталога: ${progress.pages ?? '…'} стр. · найдено ${progress.products} товаров`,
    details: `Страницы товаров: ${progress.products} найдено`,
    saving: 'Сохраняю изменения…',
    done: 'Готово'
  }[progress.phase] || 'Выполняется…') : null

  useEscapeKey(showAddProduct, () => setShowAddProduct(false))
  useEscapeKey(Boolean(editingProduct) && !editProductBusy, () => setEditingProduct(null))

  if (!store) {
    return <div className="page-loader"><Loader size={36} />Загрузка магазина…</div>
  }

  return (
    <div className="store-detail-page">
      <div className="page-header">
        <div>
          <div className="store-back-row"><button className="btn small" onClick={onBack}><Icon name="back" size={14} /> К источникам</button></div>
          <div className="page-title">{store.name}</div>
          <div className="page-subtitle">
            <a
              href="#"
              className="store-header-url"
              onClick={e => { e.preventDefault(); window.observa.openExternal(store.url) }}
            >
              {store.url}
            </a>
            <span className="muted"> · {store.products.length} товаров</span>
          </div>
          <div className="store-settings">
            <Checkbox checked={store.enabled} disabled={savingSettings} label="Отслеживать" onChange={enabled => updateSettings({ enabled })} />
            <span className="settings-divider" />
            <label className="interval-setting">Проверять
              <select className="input small" value={store.checkIntervalMin} disabled={savingSettings} onChange={e => updateSettings({ checkIntervalMin: Number(e.target.value) })}>
                <option value={15}>каждые 15 мин</option>
                <option value={30}>каждые 30 мин</option>
                <option value={60}>каждый час</option>
                <option value={180}>каждые 3 часа</option>
                <option value={720}>каждые 12 часов</option>
                <option value={1440}>раз в день</option>
              </select>
            </label>
          </div>
        </div>
        <div className="store-header-actions">
          <button className="btn" onClick={scanStore} disabled={scanning}>
            {scanning ? 'Сканирование…' : <><Icon name="search" size={14} /> Сканировать сайт</>}
          </button>
          <button className="btn" onClick={checkNow} disabled={checking || store.status === 'checking'}>
            {checking ? 'Проверка…' : <><Icon name="scan" size={14} /> Проверить цены</>}
          </button>
          <button className="btn primary" onClick={() => setShowAddProduct(true)}><Icon name="plus" size={14} /> Товар</button>
        </div>
      </div>

      <div className="store-stats-line">
        <span><b>{products.length}</b> товаров</span>
        {minPrice != null && <span className="stat-sep">·</span>}
        {minPrice != null && <span>мин. <b>{formatPrice(minPrice)}</b></span>}
        {maxPrice != null && <span className="stat-sep">·</span>}
        {maxPrice != null && <span>макс. <b>{formatPrice(maxPrice)}</b></span>}
        <span className="stat-sep">·</span>
        <span>обновлено {timeAgo(store.lastSuccessCheck || (store.status === 'ok' ? store.lastCheck : null))}</span>
      </div>
      <MissingProducts products={products} />

      <details className="store-check-history dashboard-panel" key={storeId}>
        <summary>Журнал проверок</summary>
        <div className="store-check-history-body">
          <div className="store-check-history-meta">
            <span>Последняя успешная проверка <b>{formatDate(store.lastSuccessCheck || (store.status === 'ok' ? store.lastCheck : null))}</b></span>
            <span>{store.retryAt && store.automaticChecks ? 'Автоповтор после ошибки' : 'Следующая автопроверка'} <b>{
              !store.enabled ? 'Источник выключен' : !store.automaticChecks ? 'Мониторинг остановлен'
                : store.status === 'checking' ? 'Проверка идёт'
                  : store.nextCheckAt && Date.parse(store.nextCheckAt) > Date.now() ? formatDate(store.nextCheckAt) : 'При ближайшем тике'
            }</b></span>
          </div>
          {store.lastError && <p className="source-card-error">{store.lastError}</p>}
          {store.checkHistory?.length ? (
            <table>
              <thead><tr><th>Время</th><th>Результат</th><th>Подробности</th></tr></thead>
              <tbody>
                {store.checkHistory.map((check, index) => (
                  <tr key={`${check.checkedAt}-${index}`}>
                    <td>{formatDate(check.checkedAt)}</td>
                    <td>{check.status === 'ok' ? 'Успешно' : 'Ошибка'}</td>
                    <td>{check.status === 'ok' ? (
                      <>
                        Найдено позиций: {check.productsFound}
                        <CheckChanges changes={check.changes} />
                      </>
                    ) : check.error}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="muted-small">Новые результаты проверок будут появляться здесь.</p>}
        </div>
      </details>

      {/* Результаты сканирования */}
      {scanResult && (
        <div className="chart-container scan-panel">
          <div className="scan-panel-head">
            <div className="scan-panel-title">
              <b>{scanResult.title}</b>
              <span className="muted-small">
                найдено {scanResult.products.length} {store.sourceType === 'telegram' ? 'предложений в постах' : 'товаров с ценами'}
              </span>
            </div>
            <div className="scan-panel-actions">
              <button className="btn primary small" onClick={importScanned}>
                Импортировать найденное ({Math.min(scanResult.products.length, 500)})
              </button>
              <button className="btn small" onClick={() => setScanResult(null)}>Закрыть</button>
            </div>
          </div>
          <div className="products-grid scan-grid-scroll">
            {scanResult.products.slice(0, 100).map((p, i) => (
              <div className="product-card" key={i}>
                <div className="product-img">
                  <ProductImage imageUrl={p.imageUrl} sourceUrl={p.url || store?.url} className="product-image" />
                </div>
                <div className="product-body">
                  <div className="product-name">{p.name}</div>
                  <div className="product-price">{formatPrice(p.price, p.currency)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Панель товара с графиком — открывается модалкой с похожими товарами */}

      {/* Поиск и переключатель вида */}
      <div className="store-toolbar">
        <input
          className="input small"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Поиск товаров…"
        />
        <div className="view-toggle">
          <button className={`btn small ${effectiveView === 'grid' ? 'primary' : ''}`} onClick={() => setView('grid')} data-tooltip="Сетка"><Icon name="grid" size={14} /></button>
          <button className={`btn small ${effectiveView === 'table' ? 'primary' : ''}`} onClick={() => setView('table')} data-tooltip="Таблица"><Icon name="list" size={14} /></button>
        </div>
        <span className="store-toolbar-count">
          Показано {filtered.length} из {products.length}
        </span>
      </div>

      {progressText && (
        <div className="check-progress"><Loader size={14} /><span>{progressText}</span></div>
      )}

      {/* Товары */}
      {effectiveView === 'grid' ? (
        <div className="products-grid">
          {filtered.map(p => (
            <div
              className="product-card row-clickable"
              key={p.id}
              onClick={() => onOpenSimilar(storeId, p.id)}
            >
              <div className="product-img">
                <ProductImage imageUrl={p.imageUrl} sourceUrl={p.sourceUrl || p.url || store?.url} className="product-image" />
              </div>
              <div className="product-body">
                <div className="product-name" data-tooltip={p.name}>{p.name}</div>
                <div className="product-price">{formatPrice(p.price, p.currency)}</div>
                <div className="product-meta">
                  <span>{p.missingSince ? 'Не найдено при проверке' : timeAgo(p.lastChecked)}</span>
                  <button className="btn small" aria-label={`Редактировать ${p.name}`} data-tooltip="Редактировать товар" onClick={e => { e.stopPropagation(); openProductEditor(p) }}><Icon name="pencil" size={12} /></button>
                  <button
                    className="btn small danger"
                    aria-label={`Удалить ${p.name}`}
                    data-tooltip="Удалить товар"
                    onClick={e => { e.stopPropagation(); setPendingProductRemoval(p) }}
                  ><Icon name="close" size={12} /></button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Товар</th>
                <th>Цена</th>
                <th>Проверен</th>
                <th>Создан</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(p => (
                <tr key={p.id} className="row-clickable" onClick={() => onOpenSimilar(storeId, p.id)}>
                  <td>
                    <div className="product-row-name" data-tooltip={p.name}>{p.name}</div>
                    {p.url && (
                      <a
                        href="#"
                        className="product-row-link"
                        onClick={e => { e.stopPropagation(); p.url && window.observa.openExternal(p.url) }}
                      >
                        Открыть на сайте <Icon name="external" size={11} />
                      </a>
                    )}
                  </td>
                  <td className="matrix-price">{formatPrice(p.price, p.currency)}</td>
                  <td className="monitor-cell-muted">{p.missingSince ? 'Не найдено при проверке' : timeAgo(p.lastChecked)}</td>
                  <td className="monitor-cell-muted">{formatDate(p.createdAt)}</td>
                  <td>
                    <div className="product-actions">
                      <button className="btn small" aria-label={`Редактировать ${p.name}`} data-tooltip="Редактировать товар" onClick={e => { e.stopPropagation(); openProductEditor(p) }}><Icon name="pencil" size={12} /></button>
                      <button className="btn small danger" aria-label={`Удалить ${p.name}`} data-tooltip="Удалить товар" onClick={e => { e.stopPropagation(); setPendingProductRemoval(p) }}><Icon name="close" size={12} /></button>
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr><td colSpan={5} className="table-empty-cell">
                  {products.length === 0
                    ? 'Товаров пока нет. Нажмите «Сканировать сайт» или «Проверить цены».'
                    : 'Ничего не найдено по запросу'}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Модалка добавления товара */}
      {showAddProduct && (
        <div className="modal-overlay" onClick={() => setShowAddProduct(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h3>Добавить товар вручную</h3>
            <div className="form-group">
              <label>Название *</label>
              <input value={productForm.name} onChange={e => setProductForm({ ...productForm, name: e.target.value })} />
            </div>
            <div className="form-group">
              <label>URL товара</label>
              <input value={productForm.url} onChange={e => setProductForm({ ...productForm, url: e.target.value })} placeholder="https://…" />
            </div>
            <div className="form-group">
              <label>Цена</label>
              <input value={productForm.price} onChange={e => setProductForm({ ...productForm, price: e.target.value })} placeholder="0.00" />
            </div>
            <div className="modal-actions">
              <button className="btn" onClick={() => setShowAddProduct(false)}>Отмена</button>
              <button className="btn primary" onClick={addManualProduct}>Добавить</button>
            </div>
          </div>
        </div>
      )}

      {editingProduct && (
        <div className="modal-overlay" onMouseDown={e => { if (e.target === e.currentTarget && !editProductBusy) setEditingProduct(null) }}>
          <div className="modal product-edit-modal" role="dialog" aria-modal="true" aria-labelledby="product-edit-title" onMouseDown={e => e.stopPropagation()}>
            <h3 id="product-edit-title">Исправить предложение</h3>
            <div className="form-group"><label>Название</label><input value={editForm.name} onChange={e => setEditForm({ ...editForm, name: e.target.value })} /></div>
            <label className="manual-lock-option"><input type="checkbox" checked={editForm.lockName} onChange={e => setEditForm({ ...editForm, lockName: e.target.checked })} /> Закрепить название, не заменять при парсинге</label>
            <div className="form-group"><label>Ссылка на предложение</label><input value={editForm.url} onChange={e => setEditForm({ ...editForm, url: e.target.value })} placeholder="https://…" /></div>
            <label className="manual-lock-option"><input type="checkbox" checked={editForm.lockUrl} onChange={e => setEditForm({ ...editForm, lockUrl: e.target.checked })} /> Закрепить ссылку</label>
            <div className="form-row">
              <div className="form-group"><label>Цена</label><input type="number" min="0" step="any" value={editForm.price} onChange={e => setEditForm({ ...editForm, price: e.target.value })} /></div>
              <div className="form-group"><label>Валюта</label><input value={editForm.currency} maxLength={8} onChange={e => setEditForm({ ...editForm, currency: e.target.value })} /></div>
            </div>
            <label className="manual-lock-option"><input type="checkbox" checked={editForm.lockPrice} onChange={e => setEditForm({ ...editForm, lockPrice: e.target.checked })} /> Закрепить цену и не записывать автоматические изменения</label>
            <div className="modal-actions">
              <button className="btn" onClick={() => setEditingProduct(null)} disabled={editProductBusy}>Отмена</button>
              <button className="btn primary" onClick={saveProductEdit} disabled={editProductBusy}>{editProductBusy ? 'Сохраняю…' : 'Сохранить'}</button>
            </div>
          </div>
        </div>
      )}

      {notice && <FeedbackModal title={notice.title} message={notice.message} onClose={() => setNotice(null)} />}
      {pendingProductRemoval && <FeedbackModal
        title="Удалить товар?"
        message={`«${pendingProductRemoval.name}» и история его цены будут удалены.`}
        kind="confirm"
        confirmLabel="Удалить товар"
        busy={removingProduct}
        onClose={() => setPendingProductRemoval(null)}
        onConfirm={removeProduct}
      />}
    </div>
  )
}
