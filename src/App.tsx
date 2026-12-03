import { useCallback, useEffect, useRef, useState } from 'react'
import TitleBar from './components/TitleBar'
import Sidebar from './components/Sidebar'
import Dashboard from './pages/Dashboard'
import Stores from './pages/Stores'
import StoreDetail from './pages/StoreDetail'
import Analytics from './pages/Analytics'
import Monitoring from './pages/Monitoring'
import Settings from './pages/Settings'
import Toasts, { type Toast } from './components/Toasts'
import SimilarProductsModal from './components/SimilarProductsModal'
import UpdateModal from './components/UpdateModal'
import GlobalTooltip from './components/GlobalTooltip'
import type { AnalyticsFocus, UpdateState } from './types'

export type Page = 'dashboard' | 'analytics' | 'monitoring' | 'stores' | 'store-detail' | 'settings'

export default function App() {
  const [page, setPage] = useState<Page>('dashboard')
  const [sourceDraft, setSourceDraft] = useState<{ name: string; url: string } | null>(null)
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null)
  const [similarTarget, setSimilarTarget] = useState<{ storeId: string; productId: string } | null>(null)
  const [analyticsFocus, setAnalyticsFocus] = useState<AnalyticsFocus | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [updateState, setUpdateState] = useState<UpdateState | null>(null)
  const [currentVersion, setCurrentVersion] = useState('')
  const [updateDismissedKey, setUpdateDismissedKey] = useState('')
  const toastId = useRef(0)

  const pushToast = useCallback((toast: Omit<Toast, 'id'>) => {
    const id = ++toastId.current
    setToasts(current => current.some(item => item.key === toast.key)
      ? current
      : [...current.slice(-3), { ...toast, id }])
  }, [])
  const dismissToast = useCallback((id: number) => {
    setToasts(current => current.filter(toast => toast.id !== id))
  }, [])

  useEffect(() => {
    let active = true
    let receivedEvent = false
    const unsubscribe = window.observa.onUpdateEvent(state => {
      receivedEvent = true
      setUpdateState(state)
      if (state.status === 'error' && state.error) {
        pushToast({ key: `update:error:${state.error}`, kind: 'error', title: 'Не удалось проверить обновления', body: state.error })
      }
    })
    window.observa.updateStatus().then(state => {
      if (active && !receivedEvent) setUpdateState(state)
    }).catch(() => {})
    window.observa.appVersion().then(version => {
      if (active) setCurrentVersion(version)
    }).catch(() => {})
    return () => { active = false; unsubscribe() }
  }, [pushToast])

  const openMarketRecommendations = useCallback((storeId?: string) => {
    setSelectedStoreId(null)
    setSimilarTarget(null)
    setAnalyticsFocus({ marketAi: true, marketStoreId: storeId })
    setPage('analytics')
  }, [])

  useEffect(() => window.observa.onDiscoveryFound(({ storeId, count, at }) => {
    pushToast({
      key: `market-discovery:${storeId}:${at}`,
      kind: 'success',
      title: 'ИИ нашёл новые источники',
      body: `Новые кандидаты: ${count}. Открой рекомендации, чтобы посмотреть.`,
      onClick: () => openMarketRecommendations(storeId)
    })
  }), [pushToast, openMarketRecommendations])

  useEffect(() => window.observa.onAppNavigate(target => {
    if (target === 'market-ai') {
      openMarketRecommendations()
      return
    }
    if (target === 'dashboard' || target === 'analytics' || target === 'monitoring' || target === 'stores' || target === 'settings') {
      setPage(target)
      setSelectedStoreId(null)
      setAnalyticsFocus(null)
    }
  }), [openMarketRecommendations])

  useEffect(() => window.observa.onMonitorEvent(event => {
    const { storeId, notification } = event
    if (!storeId || !notification) return
    const error = event.event === 'store:error'
    pushToast({
      ...notification,
      key: JSON.stringify([event.event, storeId, notification.body]),
      kind: error ? 'error' : 'info',
      onClick: error
        ? () => { setSelectedStoreId(storeId); setPage('store-detail') }
        : () => { setAnalyticsFocus(null); setSelectedStoreId(null); setPage('monitoring') }
    })
  }), [pushToast])

  const updateModalKey = updateState?.version
    ? `${updateState.version}:${updateState.status === 'downloaded' ? 'ready' : 'pending'}`
    : ''
  const showUpdateModal = Boolean(
    updateState?.version &&
    ['available', 'downloading', 'downloaded'].includes(updateState.status) &&
    updateModalKey !== updateDismissedKey
  )

  const addDiscoveredSource = (draft: { name: string; url: string }) => {
    setSourceDraft(draft)
    setSelectedStoreId(null)
    setPage('stores')
  }

  const consumeSourceDraft = useCallback(() => setSourceDraft(null), [])

  const openStore = (id: string) => {
    setSelectedStoreId(id)
    setPage('store-detail')
  }

  const openSimilar = (storeId: string, productId: string) => {
    setSimilarTarget({ storeId, productId })
  }

  const navigate = (p: Page, focus?: AnalyticsFocus | null) => {
    if (p === 'store-detail') return
    setPage(p)
    setSelectedStoreId(null)
    if (p === 'analytics') setAnalyticsFocus(focus ?? null)
    else setAnalyticsFocus(null)
  }

  return (
    <div className="app">
      <TitleBar />
      <div className="app-body">
        <Sidebar page={page} onNavigate={navigate} onOpenStore={openStore} />
        <main className="main">
          {page === 'dashboard' && <Dashboard onOpenMarket={openMarketRecommendations} onOpenStore={openStore} onOpenSimilar={openSimilar} onNavigate={navigate} />}
          {page === 'stores' && <Stores onOpenStore={openStore} sourceDraft={sourceDraft} onSourceDraftConsumed={consumeSourceDraft} />}
          {page === 'store-detail' && selectedStoreId && (
            <StoreDetail storeId={selectedStoreId} onOpenSimilar={openSimilar} onBack={() => setPage('stores')} />
          )}
          {page === 'analytics' && <Analytics onAddSource={addDiscoveredSource} onOpenCompetitors={() => navigate('stores')} onOpenStore={openStore} focus={analyticsFocus} />}
          {page === 'monitoring' && <Monitoring onOpenStore={openStore} />}
          {page === 'settings' && <Settings />}
        </main>
      </div>
      <Toasts toasts={toasts} onDismiss={dismissToast} />
      {similarTarget && <SimilarProductsModal storeId={similarTarget.storeId} productId={similarTarget.productId} onClose={() => setSimilarTarget(null)} />}
      {showUpdateModal && updateState && (
        <UpdateModal
          update={updateState}
          currentVersion={currentVersion}
          onClose={() => setUpdateDismissedKey(updateModalKey)}
          onInstall={() => window.observa.updateInstall()}
          onDownload={() => window.observa.updateDownload()}
        />
      )}
      <GlobalTooltip />
    </div>
  )
}
