import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { pathToFileURL } from 'node:url'
import { DEMO_API_BASE_URL } from '../extension/demo-data.mjs'
import { SETTINGS } from '../extension/settings.mjs'
import { build, packageConfiguration } from '../scripts/build.mjs'

describe('extension build configuration', () => {
  it('gives the default development build a single specific API host permission', () => {
    const { settings, apiHostPermission, webMatch } = packageConfiguration(SETTINGS)
    assert.equal(settings.apiBaseUrl, 'http://localhost:8080/api/v1/')
    assert.equal(apiHostPermission, 'http://localhost/*')
    assert.equal(webMatch, 'http://localhost/*')
  })

  it('preserves a deployed Client base path and matches the API host', () => {
    const { settings, apiHostPermission, webMatch } = packageConfiguration(SETTINGS, {
      apiBaseUrl: 'https://api.example.org/api/v1',
      webBaseUrl: 'https://web.example.org/bidpatch',
    })
    assert.equal(settings.apiBaseUrl, 'https://api.example.org/api/v1/')
    assert.equal(settings.webBaseUrl, 'https://web.example.org/bidpatch/')
    assert.equal(apiHostPermission, 'https://api.example.org/*')
    assert.equal(webMatch, 'https://web.example.org/bidpatch/*')
  })

  it('rejects unsafe URLs and API bases outside the versioned contract', () => {
    for (const apiBaseUrl of ['http://api.example.org/api/v1/', 'https://u:p@api.example.org/api/v1/',
      'https://api.example.org/api/v1/#x', 'https://api.example.org/something-else/']) {
      assert.throws(() => packageConfiguration(SETTINGS, { apiBaseUrl }))
    }
  })

  it('pins the demo API to its local service and restricts the React URL to loopback', () => {
    const { settings, apiHostPermission } = packageConfiguration(SETTINGS, {
      demo: true,
      webBaseUrl: 'http://127.0.0.1:5174/bidpatch',
    })
    assert.equal(settings.demo, true)
    assert.equal(settings.apiBaseUrl, DEMO_API_BASE_URL)
    assert.equal(settings.webBaseUrl, 'http://127.0.0.1:5174/bidpatch/')
    assert.equal(apiHostPermission, 'http://127.0.0.1/*')
    assert.throws(() => packageConfiguration(SETTINGS, {
      demo: true, apiBaseUrl: 'http://localhost:8080/api/v1/',
    }), /demo build must use/)
    assert.throws(() => packageConfiguration(SETTINGS, {
      demo: true, webBaseUrl: 'https://bidpatch.example/demo/',
    }), /demo build requires localhost/)
  })

  it('packages the fixture separately from the extension that reads G2B', async (t) => {
    const outputRoot = await mkdtemp(join(tmpdir(), 'bidpatch-build-'))
    t.after(() => rm(outputRoot, { recursive: true, force: true }))
    const [liveFolder, demoFolder] = await Promise.all([
      build({ outputRoot, env: {} }),
      build({ outputRoot, env: {}, demo: true }),
    ])
    assert.equal(liveFolder, 'dist')
    assert.equal(demoFolder, 'dist-demo')
    const live = join(outputRoot, liveFolder)
    const demo = join(outputRoot, demoFolder)
    const [liveFiles, demoFiles, liveManifest, demoManifest, demoSettings] = await Promise.all([
      readdir(live),
      readdir(demo),
      readFile(join(live, 'manifest.json'), 'utf8').then(JSON.parse),
      readFile(join(demo, 'manifest.json'), 'utf8').then(JSON.parse),
      import(pathToFileURL(join(demo, 'settings.mjs')).href),
    ])
    assert.ok(liveFiles.includes('read-bids.js'))
    assert.ok(!liveFiles.includes('demo-data.mjs'))
    assert.deepEqual(liveManifest.permissions, ['activeTab', 'scripting', 'storage'])
    assert.ok(demoFiles.includes('demo-data.mjs'))
    assert.ok(!demoFiles.includes('read-bids.js'))
    assert.match(demoManifest.name, /\(시연\)$/u)
    assert.match(demoManifest.action.default_title, /\(시연\)$/u)
    assert.deepEqual(demoManifest.permissions, ['storage'])
    assert.deepEqual(demoManifest.host_permissions, ['http://127.0.0.1/*'])
    assert.ok(demoFiles.includes('web-bridge.js'))
    assert.ok(liveFiles.includes('web-bridge.js'))
    assert.deepEqual(demoManifest.content_scripts, [{
      matches: ['http://localhost/*'], js: ['web-bridge.js'], run_at: 'document_start',
    }])
    assert.deepEqual(liveManifest.content_scripts, demoManifest.content_scripts)
    assert.equal(demoSettings.SETTINGS.demo, true)
    assert.equal(demoSettings.SETTINGS.apiBaseUrl, DEMO_API_BASE_URL)
  })
})
