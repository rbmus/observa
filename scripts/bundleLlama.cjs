const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { Arch } = require('electron-builder')
const { ENGINE_FILES, ensureEngine } = require('../electron/services/llamaAssets.cjs')

module.exports = async function bundleLlama(context) {
  const platform = context.electronPlatformName
  const architecture = Arch[context.arch]
  if (!ENGINE_FILES[`${platform}-${architecture}`]) {
    if (platform === 'darwin' || platform === 'win32') {
      throw new Error(`No bundled llama.cpp build for ${platform}-${architecture}`)
    }
    return
  }
  const base = path.join(os.homedir(), '.cache', 'observa-build', 'llama')
  const engine = await ensureEngine(base, platform, architecture)
  const resources = platform === 'darwin'
    ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources')
  await fs.cp(engine, path.join(resources, 'market-ai'), { recursive: true, verbatimSymlinks: true })
}
