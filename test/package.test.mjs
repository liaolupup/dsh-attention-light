import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = name => fs.readFileSync(path.join(ROOT, name), 'utf8')
const pkg = JSON.parse(read('package.json'))

test('package is a self-contained DSH bundle with no dependency on other plugins', () => {
  assert.equal(pkg.name, 'dsh-attention-light')
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
  assert.notEqual(pkg.private, true)
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.license, 'MIT')
  assert.equal(pkg.repository && pkg.repository.type, 'git')
  assert.match(pkg.repository.url, /^git\+https:\/\/github\.com\//)
  assert.match(pkg.homepage, /^https:\/\/github\.com\//)
  assert.ok(fs.existsSync(path.join(ROOT, 'LICENSE')))
  assert.equal(pkg.dependencies, undefined)
  assert.equal(pkg.exports['.'], './index.js')
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  for (const entry of ['index.js', 'client.js', 'lib', 'cordis.patch.yml', 'locale', 'README.md', 'icon.svg', 'LICENSE', 'docs', 'index.json']) {
    if (entry === 'lib') assert.equal(pkg.files.includes(entry), false)
    else assert.ok(pkg.files.includes(entry), `files must include ${entry}`)
  }
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-locale'))
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-session-status'))
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-workspace'))
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-plugin-manager'))
  assert.equal(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings'), false)
  assert.equal(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings-general'), false)
  assert.ok(pkg.engines.dsh.includes('0.4.0-rc.1'))
  assert.ok(pkg.engines.node.includes('22'))
  const source = read('client.js')
  assert.equal(/meow/i.test(source), false, 'standalone client must not reference MeoW')
  assert.equal(pkg.name.includes('meow'), false)
  const patch = read('cordis.patch.yml')
  assert.ok(patch.includes('- insert:'))
  assert.ok(patch.includes('id: dsh-attention-light'))
  assert.ok(patch.includes('name: dsh-attention-light'))
})

test('host entry is an empty bundle mount and locale metadata has detail documents', async () => {
  const host = await import(path.join(ROOT, 'index.js'))
  assert.equal(host.name, 'dsh-attention-light')
  assert.equal(typeof host.apply, 'function')
  for (const name of ['zh', 'en']) {
    const meta = JSON.parse(read(`locale/${name}.json`)).meta
    assert.equal(typeof meta.title, 'string')
    assert.ok(meta.title.length > 0)
    assert.equal(typeof meta.description, 'string')
    assert.ok(meta.description.length > 0)
    assert.equal(typeof meta.detail, 'string')
    assert.ok(fs.existsSync(path.join(ROOT, meta.detail)), `${name} detail document must exist`)
  }
  const zh = JSON.parse(read('locale/zh.json')).meta
  const en = JSON.parse(read('locale/en.json')).meta
  assert.ok(zh.title.includes('呼吸灯'))
  assert.ok(en.title.length > 0)
  const icon = read('icon.svg')
  assert.ok(icon.trimStart().startsWith('<svg'))
  assert.ok(icon.includes('viewBox="0 0 64 64"'))
  assert.ok(!/<script|<foreignObject|\son[a-z]+\s*=/i.test(icon))
  assert.ok(Buffer.byteLength(icon, 'utf8') < 256 * 1024)
  const readme = read('README.md')
  const releasing = read('docs/RELEASING.md')
  assert.ok(readme.includes('Discover'))
  assert.ok(readme.includes('dsh-attention-light'))
  assert.ok(readme.includes('dsh plugin --profile desktop add dsh-attention-light'))
  assert.ok(releasing.includes('npm publish'))
  const screenshots = [...new Set([...readme.matchAll(/docs\/screenshots\/[A-Za-z0-9._/-]+\.png/g)].map(match => match[0]))]
  assert.ok(screenshots.length >= 4, 'README must reference the four preview screenshots')
  for (const screenshot of screenshots) {
    const image = fs.readFileSync(path.join(ROOT, screenshot))
    assert.equal(image.subarray(1, 4).toString(), 'PNG', `${screenshot} must be a PNG`)
  }
})

test('market index is format 1, points at the published npm version, and inlines the icon', () => {
  const index = JSON.parse(read('index.json'))
  assert.equal(index.format, 1)
  assert.equal(typeof index.title.en, 'string')
  assert.equal(typeof index.title.zh, 'string')
  assert.equal(index.plugins.length, 1)
  const plugin = index.plugins[0]
  assert.equal(plugin.name, pkg.name)
  assert.equal(plugin.author, pkg.author)
  assert.deepEqual(plugin.metadata && plugin.metadata.keywords, pkg.keywords)
  assert.ok(pkg.keywords.some(keyword => /[\u4e00-\u9fff]/.test(keyword)), 'Chinese search keywords are present')
  assert.equal(plugin.title.zh, JSON.parse(read('locale/zh.json')).meta.title)
  assert.equal(plugin.title.en, JSON.parse(read('locale/en.json')).meta.title)
  assert.equal(plugin.description.zh, JSON.parse(read('locale/zh.json')).meta.description)
  assert.equal(plugin.description.en, JSON.parse(read('locale/en.json')).meta.description)
  if (pkg.homepage) assert.equal(plugin.homepage, pkg.homepage)
  if (pkg.repository && typeof pkg.repository === 'object' && pkg.repository.url) {
    assert.equal(
      plugin.repository && plugin.repository.url,
      String(pkg.repository.url).replace(/^git\+/, '').replace(/\.git$/, ''),
    )
  }
  assert.ok(plugin.icon.startsWith('data:image/svg+xml;base64,'))
  const decoded = Buffer.from(plugin.icon.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8')
  assert.equal(decoded, read('icon.svg'))
  assert.equal(plugin.versions.length, 1)
  const version = plugin.versions[0]
  assert.equal(version.version, pkg.version)
  assert.ok(Number.isInteger(version.publishTimestamp) && version.publishTimestamp > 0)
  assert.deepEqual(version.source, { type: 'npm' })
  assert.equal(version.engines.dsh, pkg.engines.dsh)
  assert.equal(JSON.stringify(index).includes('/Users/'), false)
  assert.equal(JSON.stringify(index).includes('dsh-meow'), false)
})
