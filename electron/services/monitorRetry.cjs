const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const NETWORK_ERRORS = new Set([
  'ECONNABORTED', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN',
  'ENOTFOUND', 'ENETUNREACH', 'EHOSTUNREACH', 'EPIPE', 'ERR_NETWORK'
])

function isTemporaryCheckError(error) {
  const status = error.response?.status
  return status == null
    ? NETWORK_ERRORS.has(error.code)
    : status === 408 || status === 429 || (status >= 500 && status < 600)
}

function checkIntervalMs(store) {
  const minutes = Number(store.checkIntervalMin)
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : 60) * MINUTE
}

function nextCheckAt(store) {
  const last = Date.parse(store.lastCheck)
  const scheduled = Number.isFinite(last) ? last + checkIntervalMs(store) : 0
  return Math.max(scheduled, Date.parse(store.retryAt) || 0)
}

function getRetryAt(store, error, now, failures) {
  const interval = checkIntervalMs(store)
  const delay = Math.min(interval * 2 ** failures, Math.max(DAY, interval))
  const header = String(error.response?.headers?.['retry-after'] ?? '').trim()
  const serverTime = /^\d+$/.test(header)
    ? now + Number(header) * 1000
    : Date.parse(header)
  const usableServerTime = Number.isFinite(serverTime) && serverTime <= 8.64e15 ? serverTime : 0
  return new Date(Math.max(now + delay, usableServerTime)).toISOString()
}

module.exports = { isTemporaryCheckError, nextCheckAt, getRetryAt }
