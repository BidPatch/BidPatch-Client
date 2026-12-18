import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEMO_API_BASE_URL } from '../extension/demo-data.mjs'
import { SETTINGS } from '../extension/settings.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const commonAssets = [
  'background.mjs', 'candidate-utils.mjs', 'notice-reader.mjs',
  'import-service.mjs', 'import-api.mjs', 'import-session.mjs', 'import-storage.mjs', 'import-retry.mjs', 'import-errors.mjs',
  'popup.html', 'popup.css', 'popup.mjs',
]
const localHosts = ['localhost', '127.0.0.1']

function parseBase(value, name) {
  const url = new URL(value)
  const localDevelopment = url.protocol === 'http:' && localHosts.includes(url.hostname)
  if ((!localDevelopment && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash) {
    throw new Error(`${name} must be an HTTPS URL or a local HTTP URL, without credentials, query or fragment.`)
  }
  if (!url.pathname.endsWith('/')) {
    url.pathname += '/'
  }
  return url
}

export function packageConfiguration(settings, { apiBaseUrl, webBaseUrl, demo = false } = {}) {
  const api = parseBase(apiBaseUrl ?? (demo ? DEMO_API_BASE_URL : settings.apiBaseUrl), 'BIDPATCH_EXTENSION_API_BASE')
  const web = parseBase(webBaseUrl ?? settings.webBaseUrl, 'BIDPATCH_EXTENSION_WEB_BASE')
  if (demo && api.href !== DEMO_API_BASE_URL) {
    throw new Error(`The demo build must use ${DEMO_API_BASE_URL} for BIDPATCH_EXTENSION_API_BASE.`)
  }
  if (demo && !localHosts.includes(web.hostname)) {
    throw new Error('The demo build requires localhost or 127.0.0.1 for BIDPATCH_EXTENSION_WEB_BASE.')
  }
  if (!api.pathname.endsWith('/api/v1/')) {
    throw new Error('BIDPATCH_EXTENSION_API_BASE must point to the Spring /api/v1/ API.')
  }
  return {
    settings: { ...settings, apiBaseUrl: api.href, webBaseUrl: web.href, ...(demo ? { demo: true } : {}) },
    apiHostPermission: `${api.protocol}//${api.hostname}/*`,
    webMatch: `${web.protocol}//${web.hostname}${web.pathname}*`,
  }
}

export async function build({ demo = false, outputRoot = root, env = process.env } = {}) {
  const source = join(root, 'extension')
  const folder = demo ? 'dist-demo' : 'dist'
  const output = join(outputRoot, folder)
  const configuration = packageConfiguration(SETTINGS, {
    apiBaseUrl: env.BIDPATCH_EXTENSION_API_BASE,
    webBaseUrl: env.BIDPATCH_EXTENSION_WEB_BASE,
    demo,
  })
  const manifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'))
  manifest.host_permissions = [configuration.apiHostPermission]
  manifest.content_scripts = [{ matches: [configuration.webMatch], js: ['web-bridge.js'], run_at: 'document_start' }]
  if (demo) {
    manifest.name += ' (시연)'
    manifest.description = '예제 공고로 BidPatch 가져오기 흐름을 시연합니다.'
    manifest.permissions = ['storage']
    manifest.action.default_title += ' (시연)'
  }
  await mkdir(output, { recursive: true })
  for (const file of [...commonAssets, demo ? 'demo-data.mjs' : 'read-bids.js']) {
    await copyFile(join(source, file), join(output, file))
  }
  const bridge = await readFile(join(source, 'web-bridge.js'), 'utf8')
  const configuredBridge = bridge
    .replace("'__BIDPATCH_BRIDGE_BASE__'", JSON.stringify(configuration.settings.webBaseUrl))
    .replace('__BIDPATCH_BRIDGE_MODE__', demo ? 'demo' : 'live')
  await writeFile(join(output, 'web-bridge.js'), configuredBridge)
  await writeFile(join(output, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  await writeFile(join(output, 'settings.mjs'), `export const SETTINGS = Object.freeze(${JSON.stringify(configuration.settings, null, 2)})\n`)
  return folder
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const folder = await build({ demo: process.argv.includes('--demo') })
  console.log(`Installable extension ready in ${folder}/`)
}
