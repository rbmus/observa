import type { ReactNode } from 'react'
import type { CheckChanges as Changes, Product } from '../types'
import { formatDate, formatPercent, formatPrice } from '../utils/format'
import { Icon, type IconName } from './icons'

type ChangeKind = 'missing' | 'returned' | 'added' | 'price'

const changeIcons: Record<ChangeKind, IconName> = {
  missing: 'search',
  returned: 'refresh',
  added: 'plus',
  price: 'tag',
}

export function hasCheckChanges(changes?: Changes) {
  return Boolean(changes && (changes.added.length || changes.missing.length || changes.returned.length || changes.prices.length))
}

function ChangeGroup({ kind, label, count, children }: {
  kind: ChangeKind
  label: string
  count: number
  children: ReactNode
}) {
  if (!count) return null

  return (
    <details className={`check-change-group check-change-${kind}`}>
      <summary>
        <span className="check-change-icon"><Icon name={changeIcons[kind]} size={14} /></span>
        <span className="check-change-label">{label}</span>
        <span className="check-change-count">{count}</span>
        <span className="check-change-chevron"><Icon name="chevronDown" size={14} /></span>
      </summary>
      {children}
    </details>
  )
}

export function MissingProducts({ products }: { products: Product[] }) {
  const missing = products.filter(product => product.missingSince)
  if (!missing.length) return null

  return (
    <ChangeGroup kind="missing" label="Не найдено при проверке" count={missing.length}>
      <p className="check-change-note"><Icon name="clock" size={13} /> История цен сохранена</p>
      <ul className="check-change-list">
        {missing.map(product => (
          <li key={product.id}>
            <span className="check-change-product">
              <strong>{product.name}</strong>
              <small>Не найдено с {formatDate(product.missingSince)}</small>
            </span>
            <span className="check-change-product check-change-value">
              <small>Последняя цена</small>
              <strong>{formatPrice(product.price, product.currency)}</strong>
            </span>
          </li>
        ))}
      </ul>
    </ChangeGroup>
  )
}

export default function CheckChanges({ changes }: { changes?: Changes }) {
  if (!changes || !hasCheckChanges(changes)) return null

  const groups = [
    { kind: 'missing', label: 'Впервые не найдено', priceLabel: 'Последняя цена', products: changes.missing },
    { kind: 'returned', label: 'Снова найдено', priceLabel: 'Цена при проверке', products: changes.returned },
    { kind: 'added', label: 'Добавлено', priceLabel: 'Первая цена', products: changes.added },
  ] as const

  return (
    <>
      {groups.map(group => (
        <ChangeGroup key={group.kind} kind={group.kind} label={group.label} count={group.products.length}>
          <ul className="check-change-list">
            {group.products.map(product => (
              <li key={product.id}>
                <span className="check-change-product"><strong>{product.name}</strong></span>
                {product.price != null && (
                  <span className="check-change-product check-change-value">
                    <small>{group.priceLabel}</small>
                    <strong>{formatPrice(product.price, product.currency)}</strong>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </ChangeGroup>
      ))}
      <ChangeGroup kind="price" label="Изменились цены" count={changes.prices.length}>
        <ul className="check-change-list">
          {changes.prices.map(product => {
            const delta = product.oldPrice ? (product.newPrice - product.oldPrice) / product.oldPrice * 100 : null
            return (
              <li key={product.id}>
                <span className="check-change-product"><strong>{product.name}</strong></span>
                <span className="check-change-prices">
                  {product.oldPrice != null && (
                    <><span className="check-change-old-price">{formatPrice(product.oldPrice, product.currency)}</span><Icon name="forward" size={13} /></>
                  )}
                  <strong>{formatPrice(product.newPrice, product.currency)}</strong>
                  {delta != null && (
                    <span className={`check-change-delta ${delta > 0 ? 'price-up' : 'price-down'}`}>
                      <Icon name={delta > 0 ? 'trendingUp' : 'trendingDown'} size={13} />{formatPercent(delta)}
                    </span>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      </ChangeGroup>
    </>
  )
}
