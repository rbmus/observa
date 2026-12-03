import { useEffect, useState } from 'react'
import type { MarketOffer, PricePoint, Product, SimilarProductsResult } from '../types'
import { formatPrice, formatPercent, timeAgo } from '../utils/format'
import PriceChart from './PriceChart'
import PriceCompareChart from './PriceCompareChart'
import { Icon } from './icons'
import Loader from './Loader'
import ProductImage from './ProductImage'
import { useEscapeKey } from '../utils/useEscapeKey'

interface Props {
  storeId: string
  productId: string
  onClose: () => void
}

function OfferNotes({ title, offers, storeUrl }: { title: string; offers?: MarketOffer[]; storeUrl: string }) {
  if (!offers?.length) return null
  return <>
    <div className="similar-section-title">{title}</div>
    <div className="similar-grid">{offers.map(offer => <div className="product-card similar-card" key={`${offer.storeId}:${offer.productId}`}>
      <div className="product-img"><ProductImage imageUrl={offer.imageUrl} sourceUrl={offer.url || storeUrl} className="product-image" /></div>
      <div className="product-body">
        <div className="product-name">{offer.productName}</div>
        <div className="similar-store">{offer.storeName}</div>
        <div className="product-price">{formatPrice(offer.price, offer.currency)}</div>
        <div className="similar-match-reason">{offer.matchReason}</div>
        {offer.lastChecked && <div className="similar-store">Проверено {timeAgo(offer.lastChecked)}</div>}
      </div>
    </div>)}</div>
  </>
}

export default function SimilarProductsModal({ storeId, productId, onClose }: Props) {
  const [product, setProduct] = useState<Product | null>(null)
  const [storeUrl, setStoreUrl] = useState('')
  const [result, setResult] = useState<SimilarProductsResult | null>(null)
  const [history, setHistory] = useState<PricePoint[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    setLoading(true)
    setProduct(null)
    setResult(null)
    setHistory([])
    let timer: number | undefined
    let request = 0
    const refresh = () => {
      const current = ++request
      return Promise.all([
        window.observa.storesGet(storeId),
        window.observa.analyticsSimilarProducts(storeId, productId),
        window.observa.monitorHistory(storeId, productId)
      ]).then(([store, similar, points]) => {
        if (!active || current !== request) return
        setProduct(store?.products.find(item => item.id === productId) || null)
        setStoreUrl(store?.url || '')
        setResult(similar)
        setHistory(points)
      }).catch(() => {
        if (active && current === request) setResult(previous => previous ?? { productName: '', currency: 'RUB', offers: [] })
      }).finally(() => {
        if (active && current === request) setLoading(false)
      })
    }
    void refresh()
    const unsubscribe = window.observa.onDataChanged(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(refresh, 200)
    })
    return () => { active = false; window.clearTimeout(timer); unsubscribe() }
  }, [storeId, productId])

  useEscapeKey(true, onClose)

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal similar-modal" onClick={e => e.stopPropagation()}>
        <div className="similar-modal-head">
          <div>
            <h3>{product?.name || result?.productName || 'Предложение'}</h3>
            {product && <div className="product-price" style={{ marginTop: 6 }}>{formatPrice(product.price, product.currency)}</div>}
          </div>
          <button className="btn small" onClick={onClose}><Icon name="close" size={12} /> Закрыть</button>
        </div>

        <div className="similar-modal-status">
          {loading
            ? 'Ищем похожие предложения…'
            : result
              ? `Сопоставлено: ${result.offers.length} · Требуют проверки: ${result.suggestions?.length || 0} · Вне расчёта: ${result.excluded?.length || 0}`
              : ''}
        </div>

        {loading ? (
          <div className="page-loader"><Loader size={28} /></div>
        ) : result && result.offers.length > 0 ? (
          <>
          <div className="similar-compare">
            <div className="similar-section-title">Сравнение цен по магазинам</div>
            <PriceCompareChart offers={result.offers} />
          </div>
          <div className="similar-section-title">Уже сопоставлены</div>
          <div className="similar-grid">
            {result.offers.map(offer => (
              <div className={`product-card similar-card ${offer.storeId === storeId ? 'similar-card-own' : ''}`} key={`${offer.storeId}:${offer.productId}`}>
                <div className="product-img">
                  <ProductImage imageUrl={offer.imageUrl} sourceUrl={offer.url || storeUrl} className="product-image" />
                </div>
                <div className="product-body">
                  <div className="product-name" data-tooltip={offer.productName}>{offer.productName}</div>
                  <div className="similar-store">{offer.role === 'own' ? '★ ' : ''}{offer.storeName}</div>
                  <div className="product-price">{formatPrice(offer.price, offer.currency)}</div>
                  <div className="product-meta">
                    <span>{timeAgo(offer.lastChecked)}</span>
                    {offer.url && (
                      <a
                        href="#"
                        className="similar-link"
                        onClick={e => { e.preventDefault(); e.stopPropagation(); window.observa.openExternal(offer.url!) }}
                      >
                        Открыть <Icon name="external" size={11} />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
          </>
        ) : !loading && (
          <div className="empty-state compact">Сопоставленных предложений пока нет</div>
        )}

        <OfferNotes title="Совпадают, но вне расчёта цены" offers={result?.excluded} storeUrl={storeUrl} />
        <OfferNotes title="Похожие предложения — требуют проверки" offers={result?.suggestions} storeUrl={storeUrl} />

        {history.length > 0 && (
          <div className="similar-history">
            <div className="similar-section-title">История цены этого товара</div>
            <PriceChart data={history} />
            <div className="similar-history-note">
              Точек истории: {history.length}
              {history.length >= 2 && (
                <> · изменение:{' '}
                  <span className={history[history.length - 1].price > history[0].price ? 'price-up' : 'price-down'}>
                    {formatPercent(((history[history.length - 1].price - history[0].price) / history[0].price) * 100)}
                  </span>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
