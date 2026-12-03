const axios = require('axios')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { MODEL, engineName, ensureEngine, ensureModel, modelIsPresent } = require('./llamaAssets.cjs')

const BATCH_SIZE = 12
const DIMENSIONS = 256
const MAX_CACHED_VECTORS = 3000
const IDLE_TIMEOUT = 90_000
const ENGINE_TIMEOUT = 75_000

function createLocalEmbeddings({ directory, bundledEngine, progress = () => {} }) {
  const modelPath = path.join(directory, MODEL.filename)
  const abort = new AbortController()
  const vectors = new Map()
  let child
  let endpoint
  let starting
  let idleTimer
  let queue = Promise.resolve()

  function stopEngine() {
    clearTimeout(idleTimer)
    endpoint = null
    if (child) child.kill()
    child = null
  }

  async function startEngine() {
    const signal = abort.signal
    try {
      if (!modelIsPresent(modelPath)) progress({ phase: 'model', loaded: 0, total: MODEL.size })
      await ensureModel(directory, signal, loaded => progress({ phase: 'model', loaded, total: MODEL.size }))
    } catch (error) {
      console.error('[OBSERVA] Не удалось подготовить GGUF:', error.code || error.response?.status || error.message)
      throw new Error(error.code === 'ENOSPC'
        ? 'Недостаточно места для модели. Освободите около 640 МБ и повторите.'
        : 'Не удалось подготовить модель. Проверьте подключение и повторите попытку.')
    }
    progress({ phase: 'loading' })
    let binary
    try {
      const runtime = bundledEngine || await ensureEngine(path.join(directory, 'engine'), process.platform, process.arch, signal)
      binary = path.join(runtime, engineName(process.platform))
      fs.accessSync(binary, fs.constants.X_OK)
    } catch (error) {
      console.error('[OBSERVA] Не удалось подготовить llama.cpp:', error.code || error.response?.status || error.message)
      throw new Error('Не удалось подготовить встроенный движок ИИ. Проверьте сборку Observa и повторите попытку.')
    }

    signal.throwIfAborted()
    const key = randomUUID()
    const server = spawn(binary, [
      '-m', modelPath, '--embedding', '--pooling', 'last', '-c', '8192', '-b', '4096', '-ub', '4096', '-np', '1',
      '--host', '127.0.0.1', '--port', '0', '--api-key', key, '--no-ui'
    ], { cwd: path.dirname(binary), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child = server

    const port = await new Promise((resolve, reject) => {
      let log = ''
      const timeout = setTimeout(() => {
        server.kill()
        reject(new Error('Модель не успела запуститься. Повторите попытку.'))
      }, ENGINE_TIMEOUT)
      function finish(error, value) {
        clearTimeout(timeout)
        if (error) reject(error)
        else resolve(value)
      }
      const readLog = chunk => {
        log = (log + chunk).slice(-2000)
        const match = /listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(log)
        if (match) {
          finish(null, Number(match[1]))
          server.stderr.removeListener('data', readLog)
          server.stdout.removeListener('data', readLog)
          server.stderr.resume()
          server.stdout.resume()
        }
      }
      const fail = error => {
        if (child === server) {
          child = null
          endpoint = null
        }
        finish(error)
      }
      server.stderr.on('data', readLog)
      server.stdout.on('data', readLog)
      server.once('error', error => {
        console.error('[OBSERVA] Не удалось запустить llama.cpp:', error.code || error.message)
        fail(new Error('Не удалось запустить встроенный движок ИИ.'))
      })
      server.once('exit', code => {
        if (child === server && !endpoint) console.error('[OBSERVA] llama.cpp завершился:', code, log.slice(-500))
        fail(new Error(code !== null && (code >>> 0) === 3221225781
          ? 'Требуется пакет Microsoft Visual C++ Redistributable для Windows.'
          : 'Встроенный движок ИИ остановился. Повторите анализ.'))
      })
    })
    endpoint = axios.create({
      baseURL: `http://127.0.0.1:${port}`,
      headers: { Authorization: `Bearer ${key}` },
      proxy: false, maxRedirects: 0, maxContentLength: 2 * 1024 * 1024, timeout: 60_000, signal
    })
    return endpoint
  }

  async function getEngine() {
    if (endpoint) return endpoint
    if (!starting) starting = startEngine().finally(() => { starting = null })
    return starting
  }

  async function embed(texts) {
    const result = new Map()
    const missing = []
    for (const text of new Set(texts)) {
      const cached = vectors.get(text)
      if (!cached) missing.push(text)
      else {
        vectors.delete(text)
        vectors.set(text, cached)
        result.set(text, cached)
      }
    }
    if (!missing.length) return result

    clearTimeout(idleTimer)
    try {
      const local = await getEngine()
      progress({ phase: 'analysis' })
      for (let i = 0; i < missing.length; i += BATCH_SIZE) {
        const input = missing.slice(i, i + BATCH_SIZE)
        let data
        try {
          const response = await local.post('/v1/embeddings', { input, encoding_format: 'float' })
          data = response.data?.data
        } catch {
          stopEngine()
          throw new Error('Локальная модель не завершила сравнение. Повторите анализ.')
        }
        const byIndex = new Map(Array.isArray(data) ? data.map(item => [item.index, item.embedding]) : [])
        for (const [index, text] of input.entries()) {
          const embedding = byIndex.get(index)
          const raw = Array.isArray(embedding) ? embedding.slice(0, DIMENSIONS) : []
          if (raw.length !== DIMENSIONS || raw.some(value => !Number.isFinite(value))) {
            throw new Error('Локальная модель вернула неполные данные для анализа.')
          }
          const norm = Math.hypot(...raw)
          if (!norm) throw new Error('Локальная модель вернула пустой результат сравнения.')
          const vector = Float32Array.from(raw, value => value / norm)
          vectors.set(text, vector)
          result.set(text, vector)
          if (vectors.size > MAX_CACHED_VECTORS) vectors.delete(vectors.keys().next().value)
        }
      }
      return result
    } finally {
      if (child) {
        idleTimer = setTimeout(stopEngine, IDLE_TIMEOUT)
        idleTimer.unref()
      }
    }
  }

  return {
    embed: texts => {
      const request = queue.then(() => {
        abort.signal.throwIfAborted()
        return embed(texts)
      })
      queue = request.catch(() => {})
      return request
    },
    status: () => ({ installed: Boolean(modelIsPresent(modelPath)), size: MODEL.size }),
    dispose: () => { abort.abort(); stopEngine() }
  }
}

module.exports = { createLocalEmbeddings }
