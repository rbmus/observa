const axios = require('axios')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { Transform } = require('node:stream')
const { pipeline } = require('node:stream/promises')

const exec = promisify(execFile)
const VERSION = 'b12927'
const ENGINE_FILES = {
  'darwin-arm64': ['macos-arm64.tar.gz', '6a1ddb4b73d89569138a81ac04e4646621cc12fb4484753f78f6b7069be965ab', 17052447],
  'darwin-x64': ['macos-x64.tar.gz', '9b0909fcc6bd82867dad2e351d76d5bf2a01e9c8a0161c5a5f312c8ce64931f9', 12765890],
  'win32-x64': ['win-cpu-x64.zip', 'b69818710c098cb5bc8ea523916e9ea655d7247c1bd16a37853af6f81d5e018d', 25565576],
  'win32-arm64': ['win-cpu-arm64.zip', '697f40e5176c9473041ba7fc942ab7414909fba6764c13ac2127c6b0dd86dcec', 13519011]
}
const MODEL = {
  filename: 'Qwen3-Embedding-0.6B-Q8_0.gguf',
  size: 639150592,
  sha256: '06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439',
  url: 'https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/370f27d7550e0def9b39c1f16d3fbaa13aa67728/Qwen3-Embedding-0.6B-Q8_0.gguf?download=true'
}

function engineName(platform) {
  return platform === 'win32' ? 'llama-server.exe' : 'llama-server'
}

function modelIsPresent(file) {
  const stat = fs.statSync(file, { throwIfNoEntry: false })
  return stat?.isFile() && stat.size === MODEL.size
}

async function verifiedFile(input, destination, asset, signal, progress) {
  const hash = createHash('sha256')
  let size = 0
  let previousPercent = -1
  const verify = new Transform({
    transform(chunk, _encoding, callback) {
      size += chunk.length
      if (size > asset.size) {
        callback(new Error('Файл больше ожидаемого размера.'))
        return
      }
      hash.update(chunk)
      const percent = Math.floor(size * 100 / asset.size)
      if (progress && percent !== previousPercent) {
        previousPercent = percent
        progress(size)
      }
      callback(null, chunk)
    }
  })
  const temporary = `${destination}.${randomUUID()}.part`
  try {
    await pipeline(input, verify, fs.createWriteStream(temporary, { flags: 'wx' }), { signal })
    if (size !== asset.size || hash.digest('hex') !== asset.sha256) {
      throw new Error('Проверка контрольной суммы файла не прошла.')
    }
    await fsp.rename(temporary, destination)
  } finally {
    await fsp.rm(temporary, { force: true }).catch(() => {})
  }
}

async function download(asset, destination, signal, progress) {
  const { data } = await axios.get(asset.url, {
    responseType: 'stream', timeout: 45_000, maxRedirects: 5, signal
  })
  await verifiedFile(data, destination, asset, signal, progress)
}

async function ensureModel(directory, signal, progress) {
  const destination = path.join(directory, MODEL.filename)
  if (modelIsPresent(destination)) return destination
  await fsp.mkdir(directory, { recursive: true })
  // Reuse the identical official GGUF if it was downloaded by the earlier Ollama integration.
  const previous = path.join(process.env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models'),
    'blobs', `sha256-${MODEL.sha256}`)
  if (modelIsPresent(previous)) {
    try {
      await verifiedFile(fs.createReadStream(previous), destination, MODEL, signal, progress)
      return destination
    } catch (error) {
      if (signal?.aborted || error.code === 'ENOSPC') throw error
    }
  }
  await download(MODEL, destination, signal, progress)
  return destination
}

function isRuntimeFile(name, platform) {
  if (name === engineName(platform) || name.startsWith('LICENSE')) return true
  if (platform === 'win32') {
    return /^(ggml(?:-[\w-]+)?|llama|llama-common|llama-server-impl|mtmd|libomp)\.dll$/i.test(name)
  }
  return /^lib(?:ggml(?:-[\w-]+)?|llama|llama-common|llama-server-impl|mtmd)(?:\.\d+)*\.dylib$/.test(name)
}

async function ensureEngine(base, platform, architecture, signal) {
  const target = `${platform}-${architecture}`
  const asset = ENGINE_FILES[target]
  if (!asset) throw new Error('Встроенный анализ доступен на Mac и Windows с процессором Intel, AMD или ARM64.')
  const directory = path.join(base, VERSION, target)
  const executable = path.join(directory, engineName(platform))
  if (fs.existsSync(executable)) return directory

  await fsp.mkdir(path.dirname(directory), { recursive: true })
  const temporary = await fsp.mkdtemp(path.join(path.dirname(directory), '.engine-'))
  try {
    const [suffix, sha256, size] = asset
    const name = `llama-${VERSION}-bin-${suffix}`
    const archive = path.join(temporary, name)
    const extracted = path.join(temporary, 'extracted')
    const staged = path.join(temporary, 'runtime')
    await fsp.mkdir(extracted)
    await fsp.mkdir(staged)
    await download({ url: `https://github.com/ggml-org/llama.cpp/releases/download/${VERSION}/${name}`, sha256, size }, archive, signal)
    await exec('tar', ['-xf', archive, '-C', extracted], { signal, windowsHide: true })
    const source = platform === 'darwin' ? path.join(extracted, `llama-${VERSION}`) : extracted
    for (const filename of await fsp.readdir(source)) {
      if (!isRuntimeFile(filename, platform)) continue
      await fsp.cp(path.join(source, filename), path.join(staged, filename), { verbatimSymlinks: true })
    }
    await fsp.access(path.join(staged, engineName(platform)), platform === 'win32' ? fs.constants.R_OK : fs.constants.X_OK)
    try {
      await fsp.rename(staged, directory)
    } catch (error) {
      if (!fs.existsSync(executable)) throw error
    }
  } finally {
    await fsp.rm(temporary, { recursive: true, force: true }).catch(() => {})
  }
  return directory
}

module.exports = { MODEL, VERSION, ENGINE_FILES, engineName, ensureEngine, ensureModel, modelIsPresent }
