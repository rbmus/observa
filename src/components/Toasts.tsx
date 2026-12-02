import { useEffect } from 'react'
import { Icon } from './icons'

export interface Toast {
  id: number
  key: string
  kind: 'info' | 'success' | 'error'
  title: string
  body?: string
  onClick?: () => void
}

interface Props {
  toasts: Toast[]
  onDismiss: (id: number) => void
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: Props['onDismiss'] }) {
  const { id } = toast
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(id), 8000)
    return () => window.clearTimeout(timer)
  }, [id, onDismiss])

  return (
    <button
      type="button"
      className={`toast toast-${toast.kind}`}
      onClick={() => { toast.onClick?.(); onDismiss(id) }}
    >
      <span className="toast-icon"><Icon name={toast.kind === 'error' ? 'alert' : toast.kind === 'success' ? 'check' : 'activity'} size={15} /></span>
      <span className="toast-copy">
        <b>{toast.title}</b>
        {toast.body && <small>{toast.body}</small>}
      </span>
      <span className="toast-close" data-tooltip="Закрыть" onClick={event => { event.stopPropagation(); onDismiss(toast.id) }}><Icon name="close" size={11} /></span>
    </button>
  )
}

export default function Toasts({ toasts, onDismiss }: Props) {
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map(toast => <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />)}
    </div>
  )
}
