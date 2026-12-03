import Logo from './Logo'
import { Icon } from './icons'

export default function TitleBar() {
  const platform = window.observa?.platform || ''
  if (platform === 'darwin') return <div className="window-drag-strip" aria-hidden="true" />
  return (
    <div className="titlebar">
      <div className="titlebar-brand">
        <Logo size={16} />
        <span>OBSERVA</span>
      </div>
      <div className="titlebar-controls">
        <button
          className="titlebar-btn"
          onClick={() => window.observa.winMinimize()}
          aria-label="Свернуть"
          data-tooltip="Свернуть" data-tip="bottom"
        >
          <Icon name="minimize" size={14} />
        </button>
        <button
          className="titlebar-btn"
          onClick={() => window.observa.winToggleMaximize()}
          aria-label="Развернуть"
          data-tooltip="Развернуть" data-tip="bottom"
        >
          <Icon name="maximize" size={14} />
        </button>
        <button
          className="titlebar-btn close"
          onClick={() => window.observa.winClose()}
          aria-label="Закрыть"
          data-tooltip="Закрыть" data-tip="bottom"
        >
          <Icon name="close" size={14} />
        </button>
      </div>
    </div>
  )
}
