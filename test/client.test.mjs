import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
const POSITION_KEY = 'dsh-attention-light.position.v1'

function sameDeps(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => Object.is(value, b[i]))
}

// A small multi-component hooks runtime: hooks are tracked per component type,
// useCallback memoizes, useEffect tracks deps, and effects run only when asked.
function createHookRuntime() {
  const hosts = new Map()
  let currentHost = null
  let pending = []

  function hostFor(type) {
    let host = hosts.get(type)
    if (!host) {
      host = { state: [], effectSlots: [], refSlots: [], callbackSlots: [], rendered: false }
      hosts.set(type, host)
    }
    return host
  }

  const React = {
    Fragment: 'Fragment',
    createElement(type, props, ...children) {
      return { type, props: props || {}, children: children.length <= 1 ? children[0] : children }
    },
    useState(value) {
      const host = currentHost
      const index = host.stateIndex++
      if (!(index in host.state)) host.state[index] = typeof value === 'function' ? value() : value
      return [host.state[index], (next) => {
        host.state[index] = typeof next === 'function' ? next(host.state[index]) : next
      }]
    },
    useEffect(fn, deps) {
      const host = currentHost
      const index = host.effectIndex++
      const previous = host.effectSlots[index]
      const changed = !previous || !sameDeps(previous.deps, deps)
      if (!previous) host.effectSlots[index] = { deps: undefined, cleanup: undefined }
      if (changed) {
        host.effectSlots[index].deps = deps
        pending.push({ host, index, fn })
      }
    },
    useCallback(fn, deps) {
      const host = currentHost
      const index = host.callbackIndex++
      const previous = host.callbackSlots[index]
      if (!previous || !sameDeps(previous.deps, deps)) host.callbackSlots[index] = { fn, deps }
      return host.callbackSlots[index].fn
    },
    useRef(value) {
      const host = currentHost
      const index = host.refIndex++
      if (!(index in host.refSlots)) host.refSlots[index] = { current: value }
      return host.refSlots[index]
    },
  }

  function renderNode(node) {
    if (Array.isArray(node)) return node.map(renderNode)
    if (!node || typeof node !== 'object') return node
    if (typeof node.type === 'function') {
      const host = hostFor(node.type)
      host.rendered = true
      host.stateIndex = 0
      host.effectIndex = 0
      host.callbackIndex = 0
      host.refIndex = 0
      const previous = currentHost
      currentHost = host
      let output
      try {
        output = node.type(node.props)
      } finally {
        currentHost = previous
      }
      return renderNode(output)
    }
    return { type: node.type, props: node.props, children: renderNode(node.children) }
  }

  function render(component, props) {
    for (const host of hosts.values()) host.rendered = false
    pending = []
    const tree = renderNode({ type: component, props: props || {} })
    for (const [type, host] of Array.from(hosts)) {
      if (host.rendered) continue
      for (const slot of host.effectSlots) {
        if (typeof slot.cleanup === 'function') {
          try { slot.cleanup() } catch { /* ignore */ }
          slot.cleanup = undefined
        }
      }
      hosts.delete(type)
    }
    return tree
  }

  function runEffects() {
    const list = pending
    pending = []
    for (const entry of list) {
      const slot = entry.host.effectSlots[entry.index]
      if (typeof slot.cleanup === 'function') {
        try { slot.cleanup() } catch { /* ignore */ }
        slot.cleanup = undefined
      }
      const cleanup = entry.fn()
      if (typeof cleanup === 'function') slot.cleanup = cleanup
    }
  }

  function cleanupAll() {
    for (const host of hosts.values()) {
      for (const slot of host.effectSlots) {
        if (typeof slot.cleanup === 'function') {
          try { slot.cleanup() } catch { /* ignore */ }
          slot.cleanup = undefined
        }
      }
    }
    hosts.clear()
    pending = []
  }

  return { React, render, runEffects, cleanupAll, get pending() { return pending } }
}

function createFakeTimers() {
  let nextId = 1
  const timers = new Map()
  return {
    setTimeout(fn, delay) {
      const id = nextId++
      timers.set(id, { fn, delay })
      return id
    },
    clearTimeout(id) { timers.delete(id) },
    fireAll() {
      const current = Array.from(timers.values())
      timers.clear()
      for (const item of current) item.fn()
    },
    fireDelay(delay) {
      const matched = []
      for (const [id, item] of timers) {
        if (item.delay !== delay) continue
        matched.push(item)
        timers.delete(id)
      }
      for (const item of matched) item.fn()
    },
    count(delay) {
      if (delay === undefined) return timers.size
      return Array.from(timers.values()).filter(item => item.delay === delay).length
    },
  }
}

function createEventTarget(initial = {}) {
  const listeners = new Map()
  return Object.assign({}, initial, {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, [])
      listeners.get(type).push(fn)
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type)
      if (!list) return
      listeners.set(type, list.filter(listener => listener !== fn))
    },
    dispatch(type, event = {}) {
      for (const listener of Array.from(listeners.get(type) || [])) listener(event)
    },
    listenerCount(type) { return (listeners.get(type) || []).length },
  })
}

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem(key) { return map.has(key) ? map.get(key) : null },
    setItem(key, value) { map.set(key, String(value)) },
    removeItem(key) { map.delete(key) },
  }
}

function createAttentionEnvironment(options = {}) {
  const timer = createFakeTimers()
  const storage = options.storage || memoryStorage()
  const windowEvents = createEventTarget()
  const visualViewportTarget = createEventTarget()
  const documentTarget = createEventTarget({ visibilityState: 'visible' })
  let loaded
  const window = {
    __ModuleLoader__: { load(definition) { loaded = definition } },
    innerWidth: options.width ?? 1000,
    innerHeight: options.height ?? 800,
    localStorage: storage,
    visualViewport: visualViewportTarget,
  }
  const context = {
    window,
    navigator: { language: 'zh-CN' },
    console,
    URLSearchParams,
    setTimeout: timer.setTimeout,
    clearTimeout: timer.clearTimeout,
  }
  vm.createContext(context)
  vm.runInContext(SOURCE, context)
  const hooks = createHookRuntime()
  const plugin = loaded.factory(() => hooks.React)
  const registrations = []
  const openCalls = []
  let dicts
  plugin.apply({
    effect(fn) { return fn() },
    locale: {
      register(namespace, value) { dicts = value },
      bind(namespace) { return key => `${namespace}.${key}` },
    },
    slots: {
      inject(name, callback) { callback() },
      register(options, component) { registrations.push({ options, component }) },
    },
    uiWorkspace: { openSession(id) { openCalls.push(id) } },
  })
  // Presence reporting is intentionally skipped during apply; install the
  // window/document event methods only after apply so overlay effects can use them.
  Object.assign(window, {
    addEventListener: windowEvents.addEventListener,
    removeEventListener: windowEvents.removeEventListener,
  })
  context.document = documentTarget
  if (options.fetch) context.fetch = (...args) => options.fetch(...args)

  const slot = registrations.find(entry => entry.options.id === 'dsh-attention-light')
  assert.ok(slot)
  const dict = options.locale === 'en' ? dicts.en : dicts.zh
  const t = key => (dict[key] !== undefined ? dict[key] : key)
  const state = {
    statuses: options.statuses || new Map(),
    sessions: options.sessions || { phase: 'ready', byId: {} },
    workspaces: options.workspaces || { items: [] },
    activePanelId: options.activePanelId ?? null,
  }
  let statusCalls = 0
  const selectorLog = { status: [], sessions: [] }
  const props = {
    t,
    useSessionStatus: (selector) => {
      if (typeof selector !== 'function') throw new TypeError('selector is not a function')
      selectorLog.status.push(selector)
      statusCalls++
      return selector(state.statuses)
    },
    useSessions: (selector) => {
      if (typeof selector !== 'function') throw new TypeError('selector is not a function')
      selectorLog.sessions.push(selector)
      return selector(state.sessions)
    },
    useWorkspaces: (selector) => {
      if (typeof selector !== 'function') throw new TypeError('selector is not a function')
      return selector(state.workspaces)
    },
    usePanelInfo: (selector) => {
      if (typeof selector !== 'function') throw new TypeError('selector is not a function')
      return selector({ activePanelId: state.activePanelId })
    },
  }
  function render() {
    return hooks.render(slot.component, props)
  }
  return {
    hooks,
    plugin,
    api: plugin.__test,
    slot,
    registrations,
    dicts,
    t,
    window,
    documentTarget,
    windowEvents,
    visualViewportTarget,
    storage,
    timer,
    state,
    openCalls,
    context,
    render,
    get statusCalls() { return statusCalls },
    selectorLog,
    advanceBaseline() { timer.fireDelay(1000) },
  }
}

function renderWithEffects(env) {
  let tree = env.render()
  env.hooks.runEffects()
  tree = env.render()
  if (env.hooks.pending.length > 0) {
    env.hooks.runEffects()
    tree = env.render()
  }
  return tree
}

async function flushAsync() {
  await new Promise(resolve => setTimeout(resolve, 0))
}

function findAllTreeNodes(node, predicate, found = []) {
  if (Array.isArray(node)) {
    for (const child of node) findAllTreeNodes(child, predicate, found)
    return found
  }
  if (!node || typeof node !== 'object') return found
  if (predicate(node)) found.push(node)
  findAllTreeNodes(node.children, predicate, found)
  return found
}

function findTreeNode(node, predicate) {
  return findAllTreeNodes(node, predicate)[0] || null
}

function hasClass(node, className) {
  return Boolean(node && node.props && typeof node.props.className === 'string'
    && node.props.className.split(/\s+/).includes(className))
}

function findClass(tree, className) {
  return findTreeNode(tree, node => hasClass(node, className))
}

function findOrb(tree) {
  return findClass(tree, 'dsh-attention-light-orb')
}

function findIsland(tree) {
  return findClass(tree, 'dsh-attention-light-island')
}

function findItems(tree) {
  return findAllTreeNodes(tree, node => hasClass(node, 'dsh-attention-light-item'))
}

function plain(value) {
  return JSON.parse(JSON.stringify(value))
}

function makeStatus(kind, extra = {}) {
  return { pendingInteraction: { kind, ...extra } }
}

function makeApproval(toolName = 'bash', key = 'approval-1') {
  return { kind: 'approval', toolName, key }
}

function makeSessions() {
  return {
    byId: {
      s1: { displayTitle: '审批会话', cwd: '/Users/me/project' },
      s2: { displayTitle: '问答会话', cwd: '/Users/me/qa' },
      s3: { title: '计划会话', cwd: '/Users/me/plan' },
    },
  }
}

test('collectAttentionItems maps kinds, titles, session fallbacks, sorting, and dedupe while skipping read-only/empty states', () => {
  const api = createAttentionEnvironment().api
  const statuses = new Map([
    ['s1', makeStatus('approval', { key: 'k-approval', toolName: 'bash' })],
    ['s2', makeStatus('plan-review')],
    ['s3', makeStatus('question', { questions: [{ header: '选择方案', question: '详细问题' }] })],
    ['s4', makeStatus('question', { questions: [{ question: '问题正文' }] })],
    ['s5', makeStatus('mystery')],
    ['s6', makeStatus('approval', { key: 'k-readonly', toolName: 'bash', review: { readonly: true } })],
    ['s7', { pendingInteraction: null }],
    ['s8', makeStatus('approval', { key: 'k-missing-tool' })],
  ])
  const items = api.collectAttentionItems(statuses, {
    byId: {
      s1: { displayTitle: '审批会话', cwd: '/Users/me/project' },
      s2: { cwd: '/Users/me/plan-app' },
      s3: { displayTitle: '问答会话', cwd: '/Users/me/qa' },
    },
  })
  assert.equal(items.length, 6)
  assert.equal(items.some(item => item.key === 'k-readonly'), false)
  const byKey = Object.fromEntries(items.map(item => [item.key, item]))
  assert.deepEqual(plain(byKey['k-approval']), {
    key: 'k-approval', sessionId: 's1', kind: 'approval', title: 'bash',
    kindLabelKey: 'attention.approval', sessionTitle: '审批会话', workspaceName: 'project',
  })
  assert.equal(byKey['s2:planReview'].kind, 'planReview')
  assert.equal(byKey['s2:planReview'].title, '')
  assert.equal(byKey['s2:planReview'].sessionTitle, 'plan-app')
  assert.equal(byKey['s2:planReview'].workspaceName, 'plan-app')
  assert.equal(byKey['s3:question'].title, '选择方案')
  assert.equal(byKey['s3:question'].sessionTitle, '问答会话')
  assert.equal(byKey['s3:question'].workspaceName, 'qa')
  assert.equal(byKey['s4:question'].title, '问题正文')
  assert.equal(byKey['s4:question'].sessionTitle, 's4')
  assert.equal(byKey['s5:other'].kind, 'other')
  assert.equal(byKey['k-missing-tool'].title, '')
  assert.equal(byKey['k-missing-tool'].sessionId, 's8')
  const order = ['approval', 'planReview', 'question', 'other']
  const indexes = items.map(item => order.indexOf(item.kind))
  assert.deepEqual(plain(indexes), plain(indexes).sort((a, b) => a - b))
  assert.deepEqual(plain(api.collectAttentionItems(new Map(), null)), [])
  assert.deepEqual(plain(api.collectAttentionItems(null, null)), [])

  const longHeader = '长'.repeat(120)
  const longItems = api.collectAttentionItems(new Map([
    ['long', makeStatus('question', { questions: [{ header: longHeader }] })],
  ]), { byId: {} })
  assert.equal(longItems.length, 1)
  assert.equal(longItems[0].title.length, 72)
})

test('collectAttentionItems includes running sessions after human-action items, keeps one item per session, and labels running fallbacks', () => {
  const api = createAttentionEnvironment().api
  const statuses = new Map([
    ['s1', { running: true, pendingInteraction: { kind: 'approval', toolName: 'bash', key: 'pending-s1' } }],
    ['s2', { running: true, pendingInteraction: null }],
    ['s3', { running: false, pendingInteraction: null }],
    ['s4', { running: true, pendingInteraction: { kind: 'question', review: true } }],
    ['s5', { running: true }],
  ])
  const sessions = {
    byId: {
      s1: { displayTitle: '审批会话' },
      s2: { displayTitle: '运行会话', cwd: '/Users/me/two' },
      s4: { displayTitle: '运行四' },
      s5: { title: '运行五' },
    },
  }
  const items = api.collectAttentionItems(statuses, sessions)
  assert.equal(items[0].sessionId, 's1')
  assert.equal(items[0].kind, 'approval')
  assert.equal(items.length, 4)
  assert.ok(items.slice(1).every(item => item.kind === 'running'))
  assert.deepEqual(plain(items.slice(1).map(item => item.sessionId).sort()), ['s2', 's4', 's5'])
  assert.equal(items.some(item => item.key === 's3:running'), false)
  assert.equal(items.some(item => item.key === 'pending-s1' && item.kind === 'running'), false)
  const running = items.find(item => item.sessionId === 's2')
  assert.deepEqual(plain(running), {
    key: 's2:running', sessionId: 's2', kind: 'running', title: '',
    kindLabelKey: 'attention.running', sessionTitle: '运行会话', workspaceName: 'two',
  })
  const missing = api.collectAttentionItems(new Map([['s9', { running: true }]]), { byId: {} })
  assert.equal(missing.length, 1)
  assert.equal(missing[0].sessionTitle, 's9')
  assert.equal(missing[0].workspaceName, '')
})

test('collectAttentionItems maps completionUnread to a completed row, after human actions and before running', () => {
  const api = createAttentionEnvironment().api
  const sessions = { byId: {
    c1: { displayTitle: '完成一', cwd: '/Users/me/done-one' },
    c2: { displayTitle: '又运行了' },
    c4: { displayTitle: '审批完成' },
    c5: { displayTitle: '失败完成', cwd: '/Users/me/done-fail' },
  } }
  const statuses = new Map([
    ['c1', { running: false, pendingInteraction: null, completionUnread: true }],
    ['c2', { running: true, pendingInteraction: null, completionUnread: true }],
    ['c3', { running: false, pendingInteraction: null, completionUnread: false }],
    ['c4', { running: true, pendingInteraction: { kind: 'approval', toolName: 'bash', key: 'approval-c4' }, completionUnread: true }],
    ['c5', { running: false, pendingInteraction: null, completionUnread: true, completionFailed: true }],
  ])
  const items = api.collectAttentionItems(statuses, sessions)
  assert.deepEqual(plain(items.map(item => item.kind)), ['approval', 'completed', 'completed', 'running'])
  assert.deepEqual(plain(items.map(item => item.key)), ['approval-c4', 'c5:completed', 'c1:completed', 'c2:running'])
  const completed = items.find(item => item.sessionId === 'c1')
  assert.deepEqual(plain(completed), {
    key: 'c1:completed', sessionId: 'c1', kind: 'completed', title: '',
    kindLabelKey: 'attention.completed', sessionTitle: '完成一', workspaceName: 'done-one',
  })
  assert.equal(items.some(item => item.sessionId === 'c3'), false)
})

test('completionUnread shows an orb numeric badge and list rows, but never a notice pill or announcement', () => {
  const env = createAttentionEnvironment({ sessions: makeSessions() })
  let tree = renderWithEffects(env)
  assert.equal(findOrb(tree).props['data-unread-badge'], 'false')
  env.advanceBaseline()

  env.state.statuses = new Map([['s1', { running: false, pendingInteraction: null, completionUnread: true }]])
  tree = renderWithEffects(env)
  let orb = findOrb(tree)
  assert.equal(orb.props['data-kind'], 'completed', 'completed-unread is an active completed state, never idle')
  assert.equal(orb.props['data-unread-badge'], 'true')
  assert.equal(orb.props['data-notice'], 'false', 'completed-unread must not trigger the human-input attention pill')
  assert.equal(findClass(tree, 'dsh-attention-light-unread-badge').children, '1')
  assert.equal(findIsland(tree), null)
  assert.equal(findClass(tree, 'dsh-attention-light-sr').children, '', 'completed-unread is not announced like a human action')

  // The numeric badge counts completed-unread main-Agent sessions and caps
  // large counts at 99+.
  env.state.statuses = new Map([
    ['s1', { running: false, pendingInteraction: null, completionUnread: true }],
    ['s2', { running: false, pendingInteraction: null, completionUnread: true }],
  ])
  tree = renderWithEffects(env)
  assert.equal(findClass(tree, 'dsh-attention-light-unread-badge').children, '2')
  const many = new Map()
  const manySessions = makeSessions()
  manySessions.byId = { ...manySessions.byId }
  for (let index = 0; index < 100; index += 1) {
    many.set('many-' + index, { running: false, pendingInteraction: null, completionUnread: true })
    manySessions.byId['many-' + index] = { displayTitle: '批量会话 ' + index }
  }
  env.state.sessions = manySessions
  env.state.statuses = many
  tree = renderWithEffects(env)
  assert.equal(findClass(tree, 'dsh-attention-light-unread-badge').children, '99+')

  // A completed item coexists with a human request, but the capsule counts
  // only the human request that actually needs input.
  env.state.statuses = new Map([
    ['s1', { running: false, pendingInteraction: null, completionUnread: true }],
    ['s2', { running: false, pendingInteraction: makeApproval('bash', 'approval-with-done') }],
  ])
  tree = renderWithEffects(env)
  orb = findOrb(tree)
  assert.equal(orb.props['data-notice'], 'true')
  assert.equal(orb.props['data-kind'], 'approval')
  assert.equal(orb.props['data-unread-badge'], 'true')
  assert.equal(findClass(tree, 'dsh-attention-light-unread-badge').children, '1')
  assert.equal(findClass(tree, 'dsh-attention-light-notice-text').children, '有 1 个会话需要你处理')

  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree))
  assert.equal(findOrb(tree).props['data-unread-badge'], 'false', 'the open list hides the unread badge')
  assert.equal(findClass(tree, 'dsh-attention-light-unread-badge').children, '')
  const items = findItems(tree)
  assert.deepEqual(plain(items.map(item => item.props['data-kind'])), ['approval', 'completed'])
  assert.equal(findClass(items[1], 'dsh-attention-light-kind').children, '已完成')
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-unread-badge=true\] \.dsh-attention-light-unread-badge\{[^}]*opacity:1/)
  const badgeRule = SOURCE.match(/\.dsh-attention-light-unread-badge\{([^}]*)\}/)[1]
  assert.equal(badgeRule.includes('background:'), false, 'the badge is bare colored text, not a boxed pill')
  assert.equal(badgeRule.includes('border-radius:'), false)
  assert.equal(badgeRule.includes('border:'), false)
  assert.equal(badgeRule.includes('box-shadow:'), false)
  assert.match(badgeRule, /top:-3px;right:0px;color:#A7E8F8;font-size:11px/)
  assert.match(badgeRule, /text-shadow:0 1px 3px rgba\(4,25,35,0\.9\),0 0 6px rgba\(91,193,232,0\.45\)/)
  assert.match(badgeRule, /animation:dsh-attention-light-breathe 2\.8s ease-in-out infinite/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-kind=idle\] \.dsh-attention-light-unread-badge\{animation:none;transform:scale\(0\.85\)\}/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-expanded=false\]\{overflow:visible\}/)
  assert.match(SOURCE, /\.dsh-attention-light-item\[data-kind=completed\] \.dsh-attention-light-dot\{background:#6ECDE8\}/)
  assert.match(SOURCE, /\.dsh-attention-light-item\[data-kind=completed\] \.dsh-attention-light-kind\{color:#9ADCF1\}/)

  env.windowEvents.dispatch('blur', {})
  tree = renderWithEffects(env)
  env.state.statuses = new Map()
  tree = renderWithEffects(env)
  assert.equal(findOrb(tree).props['data-unread-badge'], 'false')
  assert.equal(findOrb(tree).props['data-kind'], 'idle')
  env.hooks.cleanupAll()
})

test('completionUnread is counted only after the session catalog identifies a main Agent', () => {
  const env = createAttentionEnvironment({
    sessions: { phase: 'pending', byId: {} },
    statuses: new Map([
      ['main', { running: false, pendingInteraction: null, completionUnread: true }],
      ['sub', { running: false, pendingInteraction: null, completionUnread: true }],
      ['ghost', { running: false, pendingInteraction: null, completionUnread: true }],
    ]),
  })
  // Reading records can arrive before the session catalog. Without origin
  // metadata these may be subagent completions, so they must not flash a badge.
  let tree = renderWithEffects(env)
  assert.equal(findOrb(tree).props['data-unread-badge'], 'false')
  assert.equal(findClass(tree, 'dsh-attention-light-unread-badge').children, '')
  assert.equal(findOrb(tree).props['data-kind'], 'idle')

  // The catalog resolves the subagent row; only the main Agent remains counted.
  env.state.sessions = { phase: 'ready', byId: {
    main: { displayTitle: '主会话', cwd: '/Users/me/project' },
    sub: { displayTitle: '子任务', parentId: 'main', origin: 'subagent', cwd: '/Users/me/project' },
  } }
  tree = renderWithEffects(env)
  assert.equal(findOrb(tree).props['data-kind'], 'completed')
  assert.equal(findOrb(tree).props['data-unread-badge'], 'true')
  assert.equal(findClass(tree, 'dsh-attention-light-unread-badge').children, '1')

  // DSH acknowledges the visible main session; nothing remains to show.
  env.state.statuses = new Map([
    ['main', { running: false, pendingInteraction: null, completionUnread: false }],
    ['sub', { running: false, pendingInteraction: null, completionUnread: true }],
  ])
  tree = renderWithEffects(env)
  assert.equal(findOrb(tree).props['data-unread-badge'], 'false')
  assert.equal(findClass(tree, 'dsh-attention-light-unread-badge').children, '')
  assert.equal(findOrb(tree).props['data-kind'], 'idle')
  env.hooks.cleanupAll()
})

test('collectAttentionItems ignores completed records it cannot attribute to a main Agent', () => {
  const api = createAttentionEnvironment().api
  const statuses = new Map([
    ['main', { completionUnread: true }],
    ['sub', { completionUnread: true }],
    ['ghost', { completionUnread: true }],
  ])
  const pending = api.collectAttentionItems(statuses, { phase: 'pending', byId: {} })
  assert.deepEqual(plain(pending.map(item => item.sessionId)), [])
  const ready = api.collectAttentionItems(statuses, { phase: 'ready', byId: {
    main: { displayTitle: '主会话' },
    sub: { displayTitle: '子任务', origin: 'subagent' },
  } })
  assert.deepEqual(plain(ready.map(item => item.sessionId)), ['main'])
  assert.equal(ready[0].kind, 'completed')
})

test('clicking the light expands it to exactly the rows shown: up to three, with internal scroll for more and an empty message for none', () => {
  const zero = createAttentionEnvironment({ sessions: makeSessions() })
  zero.api.setAttentionPositionMode('free')
  let tree = renderWithEffects(zero)
  findOrb(tree).props.onClick()
  tree = renderWithEffects(zero)
  let island = findIsland(tree)
  assert.equal(island.props.style.width, '320px')
  assert.equal(island.props.style.height, '76px')
  assert.equal(island.props['data-count'], '0')
  assert.equal(findClass(tree, 'dsh-attention-light-empty').children, '暂无正在执行的任务')
  assert.equal(findItems(tree).length, 0)
  assert.equal(zero.timer.count(6000), 0)
  zero.hooks.cleanupAll()

  for (const count of [1, 2, 3, 4]) {
    const statuses = new Map()
    for (let index = 1; index <= count; index++) {
      statuses.set('s' + index, { running: true, pendingInteraction: null })
    }
    const env = createAttentionEnvironment({ sessions: makeSessions(), statuses })
    env.api.setAttentionPositionMode('free')
    let panelTree = renderWithEffects(env)
    assert.equal(findIsland(panelTree), null, 'running tasks wait for baseline or a click')
    findOrb(panelTree).props.onClick()
    panelTree = renderWithEffects(env)
    island = findIsland(panelTree)
    const expectedHeight = 16 + Math.min(3, count) * 60
    assert.equal(island.props.style.height, expectedHeight + 'px', 'rows=' + count)
    assert.equal(island.props['data-count'], String(count))
    assert.equal(findItems(panelTree).length, count)
    assert.equal(findOrb(panelTree).props['aria-expanded'], 'true')
    assert.equal(findOrb(panelTree).props['aria-controls'], island.props.id)
    assert.strictEqual(findOrb(panelTree), island, 'the same element morphs from circle to panel')
    assert.equal(island.props.style.left, '664px')
    assert.equal(island.props.style.top, (760 + 24 - expectedHeight) + 'px')
    if (count > 3) {
      assert.equal(findClass(panelTree, 'dsh-attention-light-island').props.style.height, '196px')
      assert.match(SOURCE, /\.dsh-attention-light-content\{[^}]*overflow-y:auto/)
    }
    env.hooks.cleanupAll()
  }
})

test('pending items are shown before running sessions, aria text counts both, and running-only lights use their own color without a badge', () => {
  const statuses = new Map([
    ['s1', { running: true, pendingInteraction: { kind: 'approval', toolName: 'bash', key: 'approve-me' } }],
    ['s2', { running: true, pendingInteraction: null }],
    ['s3', { running: true, pendingInteraction: null }],
  ])
  const env = createAttentionEnvironment({ sessions: makeSessions(), statuses })
  let tree = renderWithEffects(env)
  assert.equal(findOrb(tree).props['data-kind'], 'approval')
  assert.equal(findClass(tree, 'dsh-attention-light-badge'), null)
  assert.match(findOrb(tree).props['aria-label'], /有 3 项提醒：1 项需要授权、2 项正在执行/)
  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  const items = findItems(tree)
  assert.deepEqual(plain(items.map(item => item.props['data-kind'])), ['approval', 'running', 'running'])
  assert.ok(JSON.stringify(items[0]).includes('bash'))
  assert.ok(JSON.stringify(items[1]).includes('正在执行'))
  const running = items[1]
  assert.ok(running.children.some(child => hasClass(child, 'dsh-attention-light-kind')), 'status label is a direct row child, centered vertically')
  assert.equal(findClass(findClass(running, 'dsh-attention-light-item-top'), 'dsh-attention-light-kind'), null, 'status label is no longer pinned to the top line')
  assert.match(SOURCE, /\.dsh-attention-light-kind\{[^}]*display:inline-flex;align-items:center;justify-content:center;align-self:center;height:18px[^}]*line-height:1[^}]*text-align:center\}/)
  env.hooks.cleanupAll()

  const runningOnly = createAttentionEnvironment({
    sessions: makeSessions(),
    statuses: new Map([['s2', { running: true, pendingInteraction: null }]]),
  })
  tree = renderWithEffects(runningOnly)
  assert.equal(findOrb(tree).props['data-kind'], 'running')
  assert.equal(findClass(tree, 'dsh-attention-light-badge'), null)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-kind=running\]\{--dsh-attention-light-face:linear-gradient\(150deg,#8FD9C7,#57B3A0\)\}/)
  assert.match(SOURCE, /\.dsh-attention-light-item\[data-kind=running\] \.dsh-attention-light-dot\{[^}]*background:#10B981/)
  runningOnly.hooks.cleanupAll()
})

test('a newly running session only changes the light color and breathing; it never auto-expands or announces, while manual open still blurs back to the round light', () => {
  const env = createAttentionEnvironment({ sessions: makeSessions() })
  let idleTree = renderWithEffects(env)
  assert.equal(findOrb(idleTree).props['data-kind'], 'idle')
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-kind=idle\] \.dsh-attention-light-orb-face\{[^}]*animation:none;transform:scale\(0\.85\)/)
  env.advanceBaseline()
  env.state.statuses = new Map([['s2', { running: true, pendingInteraction: null }]])
  let tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null, 'running-only changes must not auto-expand the light')
  assert.equal(findOrb(tree).props['data-kind'], 'running')
  assert.equal(findOrb(tree).props['aria-expanded'], 'false')
  assert.equal(env.timer.count(6000), 0)
  assert.equal(env.timer.count(1000), 0)
  assert.equal(findClass(tree, 'dsh-attention-light-sr').children, '', 'running-only changes are not announced')
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-kind=running\]\{--dsh-attention-light-face:linear-gradient\(150deg,#8FD9C7,#57B3A0\)\}/)
  assert.match(SOURCE, /animation:dsh-attention-light-breathe 2\.8s ease-in-out infinite/)

  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree), 'clicking still opens the list manually')
  assert.equal(findIsland(tree).props['data-kind'], 'running')
  assert.equal(findIsland(tree).props.style.height, '76px')
  assert.equal(env.timer.count(6000), 0, 'manual open has no auto-collapse timer')
  env.windowEvents.dispatch('blur', {})
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(findOrb(tree).props['data-kind'], 'running')
  assert.equal(findOrb(tree).props['aria-expanded'], 'false')

  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree))
  findClass(tree, 'dsh-attention-light-root').props.onBlur({ relatedTarget: {} })
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(findOrb(tree).props['data-kind'], 'running')
  env.hooks.cleanupAll()
})

test('attention position helpers normalize, convert proportionally, clamp, and handle tiny viewports', () => {
  const api = createAttentionEnvironment().api
  assert.deepEqual(plain(api.normalizeAttentionPosition(null)), { fx: 1, fy: 1 })
  assert.deepEqual(plain(api.normalizeAttentionPosition({ fx: 0.25, fy: 0.75 })), { fx: 0.25, fy: 0.75 })
  assert.deepEqual(plain(api.normalizeAttentionPosition({ fx: Infinity, fy: -0.2 })), { fx: 1, fy: 1 })
  assert.deepEqual(plain(api.normalizeAttentionPosition({ fx: '0.5', fy: 1.2 })), { fx: 1, fy: 1 })
  assert.deepEqual(plain(api.normalizeAttentionPosition({ fx: 0, fy: 0 })), { fx: 0, fy: 0 })

  const wide = { width: 1000, height: 800 }
  assert.deepEqual(plain(api.attentionPositionToPixels({ fx: 1, fy: 1 }, wide)), { left: 966, top: 766 })
  assert.deepEqual(plain(api.attentionPositionToPixels({ fx: 0, fy: 0 }, wide)), { left: 16, top: 16 })
  assert.deepEqual(plain(api.attentionPositionToPixels({ fx: 0.5, fy: 0.5 }, wide)), { left: 491, top: 391 })
  assert.deepEqual(plain(api.attentionPositionToPixels({ fx: 0.5, fy: 0.5 }, { width: 600, height: 1000 })), { left: 291, top: 491 })
  assert.deepEqual(plain(api.attentionPositionToPixels({ fx: 1, fy: 1 }, { width: 20, height: 20 })), { left: 16, top: 16 })
  assert.deepEqual(plain(api.attentionPositionToPixels({ fx: 1, fy: 1 }, { width: 0, height: 0 })), { left: 16, top: 16 })

  assert.deepEqual(plain(api.attentionPixelsToPosition({ left: 966, top: 766 }, wide)), { fx: 1, fy: 1 })
  assert.deepEqual(plain(api.attentionPixelsToPosition({ left: 16, top: 16 }, wide)), { fx: 0, fy: 0 })
  const half = api.attentionPixelsToPosition({ left: 491, top: 391 }, wide)
  assert.ok(Math.abs(half.fx - 0.5) < 1e-12)
  assert.ok(Math.abs(half.fy - 0.5) < 1e-12)
  const tiny = api.attentionPixelsToPosition({ left: 16, top: 16 }, { width: 20, height: 20 })
  assert.ok(Number.isFinite(tiny.fx) && tiny.fx >= 0 && tiny.fx <= 1)
  assert.ok(Number.isFinite(tiny.fy) && tiny.fy >= 0 && tiny.fy <= 1)
  assert.deepEqual(plain(api.clampAttentionPixels({ left: -100, top: 10000 }, wide)), { left: 16, top: 766 })
})

test('attention position storage reads valid values, falls back on bad JSON, and tolerates unavailable storage', () => {
  const validStorage = memoryStorage({ [POSITION_KEY]: JSON.stringify({ fx: 0.25, fy: 0.75 }) })
  const valid = createAttentionEnvironment({ storage: validStorage }).api
  assert.deepEqual(plain(valid.readAttentionPosition()), { fx: 0.25, fy: 0.75 })

  const badStorage = { getItem() { return '{broken'; }, setItem() { throw new Error('blocked') } }
  const bad = createAttentionEnvironment({ storage: badStorage }).api
  assert.deepEqual(plain(bad.readAttentionPosition()), { fx: 1, fy: 1 })
  assert.equal(bad.writeAttentionPosition({ fx: 0.5, fy: 0.5 }), false)

  const throwingStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked') } }
  const throwing = createAttentionEnvironment({ storage: throwingStorage }).api
  assert.deepEqual(plain(throwing.readAttentionPosition()), { fx: 1, fy: 1 })
  assert.equal(throwing.writeAttentionPosition({ fx: 0.2, fy: 0.3 }), false)

  const writable = memoryStorage()
  const env = createAttentionEnvironment({ storage: writable })
  assert.equal(env.api.writeAttentionPosition({ fx: 0.5, fy: 0.4 }), true)
  assert.deepEqual(JSON.parse(writable.map.get(POSITION_KEY)), { fx: 0.5, fy: 0.4 })

  const noStorageWindow = { __ModuleLoader__: { load() {} } }
  const noStorageContext = {
    window: noStorageWindow,
    navigator: { language: 'zh-CN' },
    console,
    URLSearchParams,
    setTimeout,
    clearTimeout,
  }
  vm.createContext(noStorageContext)
  vm.runInContext(SOURCE, noStorageContext)
  const noStoragePlugin = noStoragePluginForContext(noStorageContext)
  assert.deepEqual(plain(noStoragePlugin.__test.readAttentionPosition()), { fx: 1, fy: 1 })
  assert.equal(noStoragePlugin.__test.writeAttentionPosition({ fx: 0.5, fy: 0.5 }), false)
})

// Helper for the no-localStorage context above: load the module definition from
// the already-created context via the window loader object.
function noStoragePluginForContext(context) {
  let loaded
  const window = context.window
  // The loader's load callback was a no-op above; re-load with a real capture.
  window.__ModuleLoader__ = { load(definition) { loaded = definition } }
  vm.runInContext(SOURCE, context)
  return loaded.factory(() => ({
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    useState(value) { return [value, () => {}] },
    useEffect() {},
    useRef(value) { return { current: value } },
    Fragment: 'Fragment',
  }))
}

test('resolveAttentionPlacement grows right and down when space allows, flips left or up when needed, and fits narrow screens', () => {
  const api = createAttentionEnvironment().api
  const viewport = { width: 1000, height: 800 }
  const panel = { width: 320, height: 136 }

  const topLeft = api.resolveAttentionPlacement({ left: 16, top: 16 }, viewport, panel)
  assert.equal(topLeft.align, 'right')
  assert.equal(topLeft.placement, 'down')
  assert.equal(topLeft.left, 16)
  assert.equal(topLeft.top, 16)
  assert.equal(topLeft.width, 320)
  assert.equal(topLeft.height, 136)

  // Right edge insufficient: grow left from the orb's right edge.
  const rightBottom = api.resolveAttentionPlacement({ left: 966, top: 766 }, viewport, panel)
  assert.equal(rightBottom.align, 'left')
  assert.equal(rightBottom.placement, 'up')
  assert.equal(rightBottom.left, 664)
  assert.equal(rightBottom.top, 648)
  assert.equal(rightBottom.width, 320)
  assert.equal(rightBottom.height, 136)

  // Right fits but bottom does not: grow right and up.
  const bottomCenter = api.resolveAttentionPlacement({ left: 400, top: 766 }, viewport, panel)
  assert.equal(bottomCenter.align, 'right')
  assert.equal(bottomCenter.placement, 'up')
  assert.equal(bottomCenter.left, 400)
  assert.equal(bottomCenter.top, 648)

  // Top right corner: grow left and down.
  const topRight = api.resolveAttentionPlacement({ left: 966, top: 16 }, viewport, panel)
  assert.equal(topRight.align, 'left')
  assert.equal(topRight.placement, 'down')
  assert.equal(topRight.left, 664)
  assert.equal(topRight.top, 16)

  const narrowViewport = { width: 320, height: 480 }
  const narrowOrb = api.attentionPositionToPixels({ fx: 1, fy: 1 }, narrowViewport)
  const narrow = api.resolveAttentionPlacement(narrowOrb, narrowViewport, panel)
  assert.equal(narrow.width, 288)
  assert.equal(narrow.left, 16)
  assert.ok(narrow.left + narrow.width <= 320 - 16)
  assert.ok(narrow.top >= 16 && narrow.top + narrow.height <= 480 - 16)

  const tinyViewport = { width: 20, height: 20 }
  const tinyPlacement = api.resolveAttentionPlacement({ left: 16, top: 16 }, tinyViewport, panel)
  assert.equal(tinyPlacement.width, 0)
  assert.equal(tinyPlacement.height, 0)
  assert.equal(tinyPlacement.left, 16)
  assert.equal(tinyPlacement.top, 16)
  assert.ok(Number.isFinite(tinyPlacement.left) && Number.isFinite(tinyPlacement.top))
})

test('the overlay always renders a quiet idle orb and opens an empty list on click', () => {
  const env = createAttentionEnvironment()
  let tree = renderWithEffects(env)
  const orb = findOrb(tree)
  assert.ok(orb, 'the idle orb should be always visible when the plugin is loaded')
  assert.equal(orb.props['data-kind'], 'idle')
  assert.match(orb.props['aria-label'], /暂无正在执行的任务/)
  assert.equal(findIsland(tree), null)
  assert.equal(findClass(tree, 'dsh-attention-light-badge'), null)
  orb.props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree), 'clicking the idle orb shows a quiet empty panel')
  assert.ok(JSON.stringify(findIsland(tree)).includes('暂无正在执行的任务'))
  assert.equal(env.timer.count(6000), 0, 'the idle panel has no auto-collapse timer')
  env.hooks.cleanupAll()
})

test('the attention overlay injects its own stylesheet so it is styled even when settings and history were never opened', () => {
  const env = createAttentionEnvironment()
  const tree = renderWithEffects(env)
  const style = findTreeNode(tree, node => node && node.type === 'style')
  assert.ok(style, 'overlay must render its <style> block itself')
  assert.equal(typeof style.children, 'string')
  assert.ok(style.children.includes('.dsh-attention-light-root{'))
  assert.ok(style.children.includes('.dsh-attention-light-orb{'))
  assert.match(style.children, /\.dsh-attention-light-orb\{[^}]*width:18px;height:18px/)
  assert.ok(findClass(tree, 'dsh-attention-light-sheen'), 'the sheen ring element is rendered but CSS-hidden while breathing')
  assert.match(style.children, /\.dsh-attention-light-orb\{[^}]*position:absolute/)
  env.hooks.cleanupAll()
})

test('pending tasks turn the orb into the centered notice form with no badge and mixed kind; clicking expands the list and an item opens its session', () => {
  const env = createAttentionEnvironment({
    statuses: new Map([
      ['s1', makeStatus('approval', makeApproval('bash', 'approval-1'))],
      ['s2', makeStatus('question', { key: 'question-1', questions: [{ header: '选择方案' }] })],
    ]),
    sessions: makeSessions(),
  })
  env.api.setAttentionPositionMode('free')
  let tree = renderWithEffects(env)
  env.advanceBaseline()
  assert.equal(findIsland(tree), null)
  assert.equal(env.timer.count(), 0)
  let orb = findOrb(tree)
  assert.ok(orb)
  assert.equal(orb.props.role, 'button')
  assert.equal(orb.props['aria-expanded'], 'false')
  assert.equal(Object.hasOwn(orb.props, 'aria-controls'), false)
  assert.equal(orb.props['data-kind'], 'mixed')
  assert.equal(orb.props['data-notice'], 'true')
  assert.equal(findClass(tree, 'dsh-attention-light-badge'), null)
  assert.match(orb.props['aria-label'], /有 2 项提醒：1 项需要授权、1 项需要回答/)
  assert.ok(orb.props['aria-label'].includes('拖动可移动位置，双击复位'))
  assert.equal(orb.props.title, '拖动可移动位置，双击复位')
  const noticeText = '有 2 个会话需要你处理'
  const noticeWidth = env.api.attentionNoticeWidth(noticeText)
  const noticeLeft = Math.min(
    1000 - env.api.ATTENTION_MARGIN - noticeWidth,
    Math.max(env.api.ATTENTION_MARGIN, 966 + env.api.ATTENTION_ORB_SIZE / 2 - noticeWidth / 2),
  )
  const noticeTop = Math.min(
    800 - env.api.ATTENTION_MARGIN - env.api.ATTENTION_NOTICE_HEIGHT,
    Math.max(env.api.ATTENTION_MARGIN, 766 + env.api.ATTENTION_ORB_SIZE / 2 - env.api.ATTENTION_NOTICE_HEIGHT / 2),
  )
  assert.equal(orb.props.style.left, noticeLeft + 'px')
  assert.equal(orb.props.style.top, noticeTop + 'px')
  assert.equal(orb.props.style.width, noticeWidth + 'px')
  assert.equal(orb.props.style.height, '36px')
  assert.equal(findClass(tree, 'dsh-attention-light-notice-text').children, noticeText)
  assert.ok(JSON.stringify(tree).includes(noticeText))

  orb.props.onClick()
  tree = renderWithEffects(env)
  const island = findIsland(tree)
  assert.ok(island)
  assert.equal(island.props.id, env.api.ATTENTION_ISLAND_ID)
  assert.equal(findOrb(tree).props['aria-expanded'], 'true')
  assert.equal(findOrb(tree).props['aria-controls'], island.props.id)
  const root = findClass(tree, 'dsh-attention-light-root')
  const lightIndex = root.children.findIndex(node => hasClass(node, 'dsh-attention-light-orb'))
  const srIndex = root.children.findIndex(node => hasClass(node, 'dsh-attention-light-sr'))
  assert.ok(lightIndex >= 0 && srIndex > lightIndex, 'the light precedes the live region in DOM order')
  assert.strictEqual(findOrb(tree), island, 'the orb and the expanded panel are the same morphing element')
  assert.ok(hasClass(island, 'dsh-attention-light-island'))
  const buttons = findAllTreeNodes(tree, node => node.type === 'button')
  assert.ok(buttons.length === 2 && buttons.every(button => hasClass(button, 'dsh-attention-light-item')))
  assert.equal(island.props.role, 'region')
  assert.equal(island.props['data-placement'], 'up')
  assert.equal(island.props['data-align'], 'left')
  assert.equal(island.props['aria-label'], '会话任务')
  assert.equal(island.props['data-count'], '2')
  assert.equal(island.props.style.width, '320px')
  assert.equal(island.props.style.height, '136px')
  const items = findItems(tree)
  assert.deepEqual(plain(items.map(item => item.props['data-kind'])), ['approval', 'question'])
  assert.ok(JSON.stringify(tree).includes('bash'))
  assert.ok(JSON.stringify(tree).includes('选择方案'))
  assert.ok(JSON.stringify(tree).includes('审批会话'))
  assert.ok(JSON.stringify(tree).includes('project'))
  assert.ok(JSON.stringify(tree).includes('问答会话'))
  assert.equal(findClass(tree, 'dsh-attention-light-workspace').children.length, 2)

  items[0].props.onClick()
  assert.deepEqual(env.openCalls, ['s1'])
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.ok(findOrb(tree))
  assert.equal(findOrb(tree).props['aria-expanded'], 'false')
  assert.equal(findOrb(tree).props['data-notice'], 'true', 'pending items still exist, so collapsing returns to the notice form')
  env.hooks.cleanupAll()
})

test('the notice form appears for human-pending sessions, is centered on the orb, and returns to the breathing circle when they clear', () => {
  const runningOnly = new Map([['s1', { running: true, pendingInteraction: null }]])
  const env = createAttentionEnvironment({
    sessions: makeSessions(),
    statuses: runningOnly,
    storage: memoryStorage({ [POSITION_KEY]: JSON.stringify({ fx: 0.5, fy: 0.5 }) }),
  })
  env.api.setAttentionPositionMode('free')
  let tree = renderWithEffects(env)
  let orb = findOrb(tree)
  assert.equal(orb.props['data-notice'], 'false')
  assert.equal(orb.props.style.width, '18px')
  assert.equal(orb.props.style.height, '18px')
  assert.equal(orb.props.style.left, '491px')
  assert.equal(orb.props.style.top, '391px')

  env.state.statuses = new Map([['s1', makeStatus('approval', makeApproval('bash', 'notice-one'))]])
  tree = renderWithEffects(env)
  orb = findOrb(tree)
  assert.equal(orb.props['data-notice'], 'true')
  assert.equal(orb.props['data-kind'], 'approval')
  assert.equal(orb.props['role'], 'button')
  assert.equal(orb.props['aria-expanded'], 'false')
  const noticeText = '有 1 个会话需要你处理'
  const noticeWidth = env.api.attentionNoticeWidth(noticeText)
  assert.equal(noticeWidth, 157)
  assert.equal(findClass(tree, 'dsh-attention-light-notice-text').children, noticeText)
  assert.equal(orb.props.style.width, noticeWidth + 'px')
  assert.equal(orb.props.style.height, env.api.ATTENTION_NOTICE_HEIGHT + 'px')
  assert.equal(parseFloat(orb.props.style.left) + noticeWidth / 2, 491 + 18 / 2, 'notice stays centred on the orb')
  assert.equal(parseFloat(orb.props.style.top) + env.api.ATTENTION_NOTICE_HEIGHT / 2, 391 + 18 / 2)

  // The notice has the same click logic as the breathing circle: open the
  // list, then collapse back to the notice while pending items remain.
  orb.props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree))
  assert.equal(findOrb(tree).props['data-notice'], 'false')
  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(findOrb(tree).props['data-notice'], 'true')

  // When nothing needs intervention anymore, the wide notice returns to the
  // breathing circle (running sessions alone do not keep the notice shape).
  env.state.statuses = runningOnly
  tree = renderWithEffects(env)
  orb = findOrb(tree)
  assert.equal(orb.props['data-notice'], 'false')
  assert.equal(orb.props.style.width, '18px')
  assert.equal(orb.props.style.height, '18px')
  assert.equal(orb.props.style.left, '491px')
  assert.equal(orb.props.style.top, '391px')
  env.hooks.cleanupAll()
})

test('notice copy pluralizes and uses the current locale', () => {
  const zh = createAttentionEnvironment()
  assert.equal(zh.api.attentionNoticeWidth('有 2 个会话需要你处理'), 157)
  const en = createAttentionEnvironment({ locale: 'en' })
  assert.equal(en.api.attentionNoticeWidth('2 sessions need your input'), 205)
  assert.ok(en.api.attentionNoticeWidth('1 session needs your input') >= 88)
})

test('new human-pending sessions show only the notice pill, announce once, and never open the list by themselves', () => {
  const env = createAttentionEnvironment({ sessions: makeSessions() })
  let tree = renderWithEffects(env)
  assert.equal(findOrb(tree).props['data-kind'], 'idle')
  env.advanceBaseline()
  env.state.statuses = new Map([['s1', makeStatus('approval', makeApproval('bash', 'new-1'))]])
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null, 'a new human request must not auto-expand the list')
  assert.equal(findOrb(tree).props['data-notice'], 'true')
  assert.equal(findOrb(tree).props['data-kind'], 'approval')
  assert.equal(env.timer.count(), 0)
  let sr = findClass(tree, 'dsh-attention-light-sr')
  assert.equal(sr.props['aria-live'], 'polite')
  assert.equal(sr.props.role, 'status')
  assert.equal(sr.children, '有 1 项提醒：1 项需要授权')

  // A click on the notice has the same open-list behavior as the orb; once
  // open, the list stays open until the user dismisses it (no auto timer).
  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree))
  assert.equal(env.timer.count(), 0)
  const orb = findOrb(tree)
  orb.props.onPointerEnter()
  orb.props.onPointerLeave()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree))
  assert.equal(env.timer.count(), 0)

  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(findOrb(tree).props['data-notice'], 'true')
  assert.ok(findClass(tree, 'dsh-attention-light-sr').children.includes('1 项需要授权'))

  env.state.statuses = new Map()
  tree = renderWithEffects(env)
  assert.ok(findOrb(tree), 'clearing pending returns to the always-on idle orb')
  assert.equal(findOrb(tree).props['data-kind'], 'idle')
  assert.equal(findOrb(tree).props['data-notice'], 'false')
  assert.equal(findIsland(tree), null)
  assert.equal(env.timer.count(), 0)
  env.hooks.cleanupAll()
})

test('initial pending on first mount shows the notice without announcing; later new keys announce but never auto-open the list', () => {
  const env = createAttentionEnvironment({
    statuses: new Map([['s1', makeStatus('approval', makeApproval('bash', 'first-1'))]]),
    sessions: makeSessions(),
  })
  let tree = renderWithEffects(env)
  assert.ok(findOrb(tree))
  assert.equal(findOrb(tree).props['data-notice'], 'true')
  assert.equal(findIsland(tree), null)
  assert.equal(findClass(tree, 'dsh-attention-light-sr').children, '')
  env.advanceBaseline()
  assert.equal(env.timer.count(), 0)
  env.state.statuses = new Map([
    ['s1', makeStatus('approval', makeApproval('bash', 'first-1'))],
    ['s2', makeStatus('question', { key: 'second-1', questions: [{ header: '新问题' }] })],
  ])
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null, 'a new key only refreshes the notice and announcement')
  assert.equal(findOrb(tree).props['data-notice'], 'true')
  assert.equal(findClass(tree, 'dsh-attention-light-notice-text').children, '有 2 个会话需要你处理')
  assert.ok(findClass(tree, 'dsh-attention-light-sr').children.includes('有 2 项提醒'))
  assert.equal(env.timer.count(6000), 0)
  env.hooks.cleanupAll()
})

test('focus does not auto-collapse a manually opened list, and clearing pending/unmount cleans listeners and timers', () => {
  const env = createAttentionEnvironment({ sessions: makeSessions() })
  let idleTree = renderWithEffects(env)
  assert.ok(findOrb(idleTree))
  assert.equal(findOrb(idleTree).props['data-kind'], 'idle')
  env.advanceBaseline()
  env.state.statuses = new Map([['s1', makeStatus('approval', makeApproval('bash', 'focus-1'))]])
  let tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(findOrb(tree).props['data-notice'], 'true')
  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree))
  assert.equal(env.timer.count(), 0)
  let orb = findOrb(tree)
  orb.props.onFocus()
  orb.props.onBlur()
  orb.props.onPointerEnter()
  orb.props.onPointerLeave()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree), 'focus/blur and hover never schedule an automatic collapse')
  assert.equal(env.timer.count(), 0)

  env.state.statuses = new Map([
    ['s1', makeStatus('approval', makeApproval('bash', 'focus-1'))],
    ['s2', makeStatus('question', { key: 'focus-2', questions: [{ header: '再来' }] })],
  ])
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree), 'new pending items do not close a manually opened list')
  assert.equal(env.timer.count(), 0)
  env.state.statuses = new Map()
  tree = renderWithEffects(env)
  assert.ok(findOrb(tree))
  assert.equal(findOrb(tree).props['data-kind'], 'idle')
  assert.equal(findIsland(tree), null)
  assert.equal(env.timer.count(), 0)
  assert.equal(env.documentTarget.listenerCount('keydown'), 0)
  assert.equal(env.documentTarget.listenerCount('pointerdown'), 0)
  assert.equal(env.documentTarget.listenerCount('mousedown'), 0)

  env.state.statuses = new Map([['s1', makeStatus('approval', makeApproval('bash', 'focus-3'))]])
  tree = renderWithEffects(env)
  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree))
  assert.ok(env.documentTarget.listenerCount('keydown') > 0)
  env.hooks.cleanupAll()
  assert.equal(env.timer.count(), 0)
  assert.equal(env.documentTarget.listenerCount('keydown'), 0)
  assert.equal(env.documentTarget.listenerCount('pointerdown'), 0)
  assert.equal(env.documentTarget.listenerCount('mousedown'), 0)
  assert.equal(env.windowEvents.listenerCount('resize'), 0)
  assert.equal(env.windowEvents.listenerCount('focus'), 0)
  assert.equal(env.windowEvents.listenerCount('visibilitychange'), 0)
  assert.equal(env.documentTarget.listenerCount('visibilitychange'), 0)
})

test('clicking the orb toggles the island; Escape and an outside pointerdown close it; manual open has no auto timer', () => {
  const env = createAttentionEnvironment({
    statuses: new Map([['s1', makeStatus('approval', makeApproval('bash', 'click-1'))]]),
    sessions: makeSessions(),
  })
  let tree = renderWithEffects(env)
  env.advanceBaseline()
  let orb = findOrb(tree)
  orb.props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree))
  assert.equal(env.timer.count(), 0)
  orb = findOrb(tree)
  orb.props.onPointerEnter()
  orb.props.onPointerLeave()
  orb.props.onFocus()
  orb.props.onBlur()
  assert.equal(env.timer.count(), 0)
  assert.equal(env.documentTarget.listenerCount('keydown'), 1)
  assert.equal(env.documentTarget.listenerCount('pointerdown'), 1)
  assert.equal(env.documentTarget.listenerCount('mousedown'), 1)

  orb = findOrb(tree)
  orb.props.onClick()
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(env.documentTarget.listenerCount('keydown'), 0)
  assert.equal(env.documentTarget.listenerCount('pointerdown'), 0)

  orb = findOrb(tree)
  orb.props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree))
  env.documentTarget.dispatch('keydown', { key: 'Escape' })
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(env.documentTarget.listenerCount('keydown'), 0)

  orb = findOrb(tree)
  orb.props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree))
  env.documentTarget.dispatch('pointerdown', { target: {} })
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(env.documentTarget.listenerCount('pointerdown'), 0)
  env.hooks.cleanupAll()
})

test('an expanded light renders a full-window no-drag click catcher; clicking it or blurring focus (even without a related target) collapses to the orb', () => {
  const env = createAttentionEnvironment({
    statuses: new Map([['s1', makeStatus('approval', makeApproval('bash', 'backdrop-1'))]]),
    sessions: makeSessions(),
  })
  let tree = renderWithEffects(env)
  assert.equal(findClass(tree, 'dsh-attention-light-backdrop'), null)
  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree))
  let backdrop = findClass(tree, 'dsh-attention-light-backdrop')
  assert.ok(backdrop, 'an expanded panel must cover outside clicks, including DSH title/header drag regions')
  assert.equal(backdrop.props['aria-hidden'], 'true')
  assert.equal(typeof backdrop.props.onPointerDown, 'function')
  assert.equal(SOURCE.includes('.dsh-attention-light-backdrop{position:absolute;inset:0;z-index:1;pointer-events:auto;background:transparent;-webkit-app-region:no-drag;app-region:no-drag}'), true)
  backdrop.props.onPointerDown({ stopPropagation() {} })
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(findClass(tree, 'dsh-attention-light-backdrop'), null)
  assert.ok(findOrb(tree))

  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree))
  findClass(tree, 'dsh-attention-light-root').props.onBlur({ relatedTarget: null })
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(findClass(tree, 'dsh-attention-light-backdrop'), null)
  env.hooks.cleanupAll()
})

test('dragging past four pixels moves and persists the orb, collapses the island, suppresses the click, and double-click resets', () => {
  const env = createAttentionEnvironment({
    statuses: new Map([['s1', { running: true, pendingInteraction: null }]]),
    sessions: makeSessions(),
  })
  env.api.setAttentionPositionMode('free')
  let tree = renderWithEffects(env)
  let orb = findOrb(tree)
  const captured = []
  const target = {
    setPointerCapture(id) { captured.push(['set', id]) },
    releasePointerCapture(id) { captured.push(['release', id]) },
  }
  orb.props.onPointerDown({ button: 0, pointerId: 7, clientX: 966, clientY: 766, currentTarget: target })
  orb.props.onPointerMove({ pointerId: 7, clientX: 900, clientY: 700 })
  assert.equal(env.storage.map.has(POSITION_KEY), false)
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(findOrb(tree).props['data-dragging'], 'true')
  orb = findOrb(tree)
  orb.props.onPointerUp({ pointerId: 7, clientX: 900, clientY: 700, currentTarget: target })
  tree = renderWithEffects(env)
  const expected = env.api.attentionPixelsToPosition({ left: 900, top: 700 }, { width: 1000, height: 800 })
  const saved = JSON.parse(env.storage.map.get(POSITION_KEY))
  assert.ok(Math.abs(saved.fx - expected.fx) < 1e-12)
  assert.ok(Math.abs(saved.fy - expected.fy) < 1e-12)
  assert.ok(Math.abs(parseFloat(findOrb(tree).props.style.left) - 900) < 1e-9)
  assert.ok(Math.abs(parseFloat(findOrb(tree).props.style.top) - 700) < 1e-9)
  assert.equal(findIsland(tree), null)
  assert.equal(findOrb(tree).props['data-dragging'], 'false')
  assert.deepEqual(captured, [['set', 7], ['release', 7]])

  orb.props.onClick()
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null, 'the click after a drag must be suppressed')
  orb = findOrb(tree)
  orb.props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree), 'a later real click toggles normally')

  orb = findOrb(tree)
  orb.props.onClick()
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null, 'clicking the expanded light collapses it')
  orb = findOrb(tree)
  orb.props.onDoubleClick()
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.deepEqual(JSON.parse(env.storage.map.get(POSITION_KEY)), { fx: 1, fy: 1 })
  assert.equal(findOrb(tree).props.style.left, '966px')
  assert.equal(findOrb(tree).props.style.top, '766px')
  env.hooks.cleanupAll()
})

test('a drag of four pixels or less stays a click, and an out-of-bounds drag is clamped to the viewport', () => {
  const env = createAttentionEnvironment({
    statuses: new Map([['s1', { running: true, pendingInteraction: null }]]),
    sessions: makeSessions(),
  })
  env.api.setAttentionPositionMode('free')
  let tree = renderWithEffects(env)
  let orb = findOrb(tree)
  orb.props.onPointerDown({ button: 0, pointerId: 3, clientX: 966, clientY: 766, currentTarget: {} })
  orb.props.onPointerMove({ pointerId: 3, clientX: 964, clientY: 764 })
  orb.props.onPointerUp({ pointerId: 3, clientX: 964, clientY: 764, currentTarget: {} })
  tree = renderWithEffects(env)
  assert.equal(env.storage.map.has(POSITION_KEY), false)
  assert.equal(findOrb(tree).props.style.left, '966px')
  orb = findOrb(tree)
  orb.props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree))
  env.hooks.cleanupAll()

  const clamped = createAttentionEnvironment({
    statuses: new Map([['s1', { running: true, pendingInteraction: null }]]),
    sessions: makeSessions(),
  })
  clamped.api.setAttentionPositionMode('free')
  tree = renderWithEffects(clamped)
  orb = findOrb(tree)
  orb.props.onPointerDown({ button: 0, pointerId: 4, clientX: 966, clientY: 766, currentTarget: {} })
  orb.props.onPointerMove({ pointerId: 4, clientX: 5000, clientY: -200 })
  orb.props.onPointerUp({ pointerId: 4, clientX: 5000, clientY: -200, currentTarget: {} })
  tree = renderWithEffects(clamped)
  assert.deepEqual(JSON.parse(clamped.storage.map.get(POSITION_KEY)), { fx: 1, fy: 0 })
  assert.equal(findOrb(tree).props.style.left, '966px')
  assert.equal(findOrb(tree).props.style.top, '16px')
  clamped.hooks.cleanupAll()
})

test('resizing recalculates rendered pixels from the saved normalized position without overwriting the saved fx/fy', () => {
  const storage = memoryStorage({ [POSITION_KEY]: JSON.stringify({ fx: 0.5, fy: 0.5 }) })
  const env = createAttentionEnvironment({
    storage,
    width: 1000,
    height: 800,
    statuses: new Map([['s1', { running: true, pendingInteraction: null }]]),
    sessions: makeSessions(),
  })
  env.api.setAttentionPositionMode('free')
  let tree = renderWithEffects(env)
  assert.equal(findOrb(tree).props.style.left, '491px')
  assert.equal(findOrb(tree).props.style.top, '391px')

  env.window.innerWidth = 600
  env.window.innerHeight = 400
  env.windowEvents.dispatch('resize', {})
  tree = renderWithEffects(env)
  assert.equal(findOrb(tree).props.style.left, '291px')
  assert.equal(findOrb(tree).props.style.top, '191px')
  assert.deepEqual(JSON.parse(storage.map.get(POSITION_KEY)), { fx: 0.5, fy: 0.5 })

  env.window.innerWidth = 60
  env.window.innerHeight = 60
  env.windowEvents.dispatch('resize', {})
  tree = renderWithEffects(env)
  assert.equal(findOrb(tree).props.style.left, '21px')
  assert.equal(findOrb(tree).props.style.top, '21px')
  assert.deepEqual(JSON.parse(storage.map.get(POSITION_KEY)), { fx: 0.5, fy: 0.5 })

  env.window.innerWidth = 1000
  env.window.innerHeight = 800
  env.windowEvents.dispatch('resize', {})
  tree = renderWithEffects(env)
  assert.equal(findOrb(tree).props.style.left, '491px')
  assert.equal(findOrb(tree).props.style.top, '391px')
  assert.deepEqual(JSON.parse(storage.map.get(POSITION_KEY)), { fx: 0.5, fy: 0.5 })

  env.visualViewportTarget.width = 800
  env.visualViewportTarget.height = 600
  env.visualViewportTarget.dispatch('resize', {})
  tree = renderWithEffects(env)
  assert.equal(findOrb(tree).props.style.left, '391px')
  assert.equal(findOrb(tree).props.style.top, '291px')
  assert.deepEqual(JSON.parse(storage.map.get(POSITION_KEY)), { fx: 0.5, fy: 0.5 })
  env.hooks.cleanupAll()
})

test('bad or unavailable localStorage falls back to the configured orb position without throwing', () => {
  const bad = createAttentionEnvironment({
    storage: memoryStorage({ [POSITION_KEY]: '{broken' }),
    statuses: new Map([['s1', { running: true, pendingInteraction: null }]]),
    sessions: makeSessions(),
  })
  bad.api.setAttentionPositionMode('free')
  let tree = renderWithEffects(bad)
  assert.equal(findOrb(tree).props.style.left, '966px')
  assert.equal(findOrb(tree).props.style.top, '766px')
  bad.hooks.cleanupAll()

  const throwing = createAttentionEnvironment({
    storage: { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked') } },
    statuses: new Map([['s1', { running: true, pendingInteraction: null }]]),
    sessions: makeSessions(),
  })
  throwing.api.setAttentionPositionMode('free')
  tree = renderWithEffects(throwing)
  assert.ok(findOrb(tree))
  throwing.hooks.cleanupAll()
})

test('overlay hooks receive stable selector functions that select the whole status and session snapshots', () => {
  const env = createAttentionEnvironment({
    statuses: new Map([['s1', makeStatus('approval', makeApproval('bash', 'selector-1'))]]),
    sessions: makeSessions(),
  })
  let tree = renderWithEffects(env)
  assert.ok(findOrb(tree))
  tree = renderWithEffects(env)
  assert.ok(findOrb(tree))
  assert.ok(env.selectorLog.status.length >= 2)
  assert.ok(env.selectorLog.sessions.length >= 2)
  const statusSelector = env.selectorLog.status[0]
  const sessionsSelector = env.selectorLog.sessions[0]
  assert.equal(typeof statusSelector, 'function')
  assert.equal(typeof sessionsSelector, 'function')
  assert.ok(env.selectorLog.status.every(selector => selector === statusSelector))
  assert.ok(env.selectorLog.sessions.every(selector => selector === sessionsSelector))
  assert.equal(statusSelector(env.state.statuses), env.state.statuses)
  assert.equal(sessionsSelector(env.state.sessions), env.state.sessions)
  env.hooks.cleanupAll()
})

test('pending arriving during the settle window shows the notice without announcing; later keys announce without opening the list', () => {
  const env = createAttentionEnvironment({ sessions: makeSessions() })
  let tree = renderWithEffects(env)
  assert.ok(findOrb(tree))
  assert.equal(findOrb(tree).props['data-kind'], 'idle')
  assert.equal(findIsland(tree), null)
  assert.equal(env.timer.count(1000), 1)
  env.state.statuses = new Map([['s1', makeStatus('approval', makeApproval('bash', 'existing-1'))]])
  tree = renderWithEffects(env)
  assert.ok(findOrb(tree))
  assert.equal(findIsland(tree), null)
  assert.equal(findOrb(tree).props['data-notice'], 'true')
  assert.equal(env.timer.count(6000), 0)
  assert.equal(findClass(tree, 'dsh-attention-light-sr').children, '')

  env.advanceBaseline()
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(findClass(tree, 'dsh-attention-light-sr').children, '')
  env.state.statuses = new Map([
    ['s1', makeStatus('approval', makeApproval('bash', 'existing-1'))],
    ['s2', makeStatus('question', { key: 'later-1', questions: [{ header: '后来问题' }] })],
  ])
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(findOrb(tree).props['data-notice'], 'true')
  assert.ok(findClass(tree, 'dsh-attention-light-notice-text').children.includes('2 个会话'))
  assert.ok(findClass(tree, 'dsh-attention-light-sr').children.includes('有 2 项提醒'))
  assert.equal(env.timer.count(6000), 0)
  env.hooks.cleanupAll()
})

test('sessions phase pending holds the baseline announcement; a post-settle key announces without opening the list', () => {
  const env = createAttentionEnvironment({ sessions: { ...makeSessions(), phase: 'pending' } })
  let initialTree = renderWithEffects(env)
  assert.ok(findOrb(initialTree))
  assert.equal(findOrb(initialTree).props['data-kind'], 'idle')
  assert.equal(findIsland(initialTree), null)
  assert.equal(env.timer.count(1000), 0)
  env.state.statuses = new Map([['s1', makeStatus('approval', makeApproval('bash', 'load-existing-1'))]])
  let tree = renderWithEffects(env)
  assert.ok(findOrb(tree))
  assert.equal(findIsland(tree), null)
  assert.equal(findOrb(tree).props['data-notice'], 'true')
  assert.equal(env.timer.count(6000), 0)
  assert.equal(findClass(tree, 'dsh-attention-light-sr').children, '')

  env.state.sessions = { ...makeSessions(), phase: 'ready' }
  tree = renderWithEffects(env)
  assert.equal(env.timer.count(1000), 1)
  env.state.statuses = new Map([
    ['s1', makeStatus('approval', makeApproval('bash', 'load-existing-1'))],
    ['s2', makeStatus('question', { key: 'load-during-2', questions: [{ header: '加载中问题' }] })],
  ])
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(findClass(tree, 'dsh-attention-light-sr').children, '')
  assert.equal(env.timer.count(6000), 0)

  env.advanceBaseline()
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  env.state.statuses = new Map([
    ['s1', makeStatus('approval', makeApproval('bash', 'load-existing-1'))],
    ['s2', makeStatus('question', { key: 'load-during-2', questions: [{ header: '加载中问题' }] })],
    ['s3', makeStatus('plan-review', { key: 'load-later-3' })],
  ])
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(findOrb(tree).props['data-notice'], 'true')
  assert.ok(findClass(tree, 'dsh-attention-light-sr').children.includes('有 3 项提醒'))
  assert.equal(env.timer.count(6000), 0)
  env.hooks.cleanupAll()
})

test('clearing pending closes a manually opened list and a later pending key shows the notice without auto-opening it', () => {
  const env = createAttentionEnvironment({ sessions: makeSessions() })
  env.state.statuses = new Map([['s1', makeStatus('approval', makeApproval('bash', 'prebase-1'))]])
  let tree = renderWithEffects(env)
  assert.ok(findOrb(tree))
  assert.equal(findOrb(tree).props['data-notice'], 'true')
  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree))
  assert.ok(env.documentTarget.listenerCount('keydown') > 0)

  // Pending clears before the baseline timer fires: the island and its
  // document listeners must reset even though the baseline is not ready yet.
  env.state.statuses = new Map()
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(findOrb(tree).props['data-notice'], 'false')
  assert.equal(env.documentTarget.listenerCount('keydown'), 0)
  assert.equal(env.documentTarget.listenerCount('pointerdown'), 0)
  assert.equal(env.documentTarget.listenerCount('mousedown'), 0)

  env.advanceBaseline()
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  env.state.statuses = new Map([['s2', makeStatus('question', { key: 'postbase-2', questions: [{ header: '新问题' }] })]])
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(findOrb(tree).props['data-notice'], 'true')
  assert.equal(findOrb(tree).props['aria-expanded'], 'false')
  assert.equal(env.timer.count(6000), 0)
  assert.ok(findClass(tree, 'dsh-attention-light-sr').children.includes('1 项需要回答'))
  env.hooks.cleanupAll()
})

test('planReview items show the localized kind label once when title is empty', () => {
  const env = createAttentionEnvironment({
    statuses: new Map([['s3', makeStatus('plan-review', { key: 'plan-1' })]]),
    sessions: makeSessions(),
  })
  let tree = renderWithEffects(env)
  env.advanceBaseline()
  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  const items = findItems(tree)
  assert.equal(items.length, 1)
  assert.equal(items[0].props['data-kind'], 'planReview')
  assert.equal(findClass(items[0], 'dsh-attention-light-title'), null)
  const itemText = JSON.stringify(items[0])
  assert.equal((itemText.match(/计划待审阅/g) || []).length, 1)
  env.hooks.cleanupAll()
})

test('drag click suppression is bounded so a later keyboard click toggles the island', () => {
  const env = createAttentionEnvironment({
    statuses: new Map([['s1', makeStatus('approval', makeApproval('bash', 'bounded-1'))]]),
    sessions: makeSessions(),
  })
  env.api.setAttentionPositionMode('free')
  let tree = renderWithEffects(env)
  env.advanceBaseline()
  let orb = findOrb(tree)
  orb.props.onPointerDown({ button: 0, pointerId: 9, clientX: 966, clientY: 766, currentTarget: {} })
  orb.props.onPointerMove({ pointerId: 9, clientX: 900, clientY: 700 })
  orb.props.onPointerUp({ pointerId: 9, clientX: 900, clientY: 700, currentTarget: {} })
  tree = renderWithEffects(env)
  const suppressMs = env.api.ATTENTION_CLICK_SUPPRESS_MS
  assert.ok(suppressMs >= 400 && suppressMs <= 700)
  assert.equal(env.timer.count(suppressMs), 1)
  env.timer.fireDelay(suppressMs)
  orb = findOrb(tree)
  orb.props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree))
  env.hooks.cleanupAll()
})

test('list rows include only main Agents and keep workspace ordering; subagent reminders are excluded', () => {
  const statuses = new Map([
    ['s1', makeStatus('approval', makeApproval('bash', 'layout-main-1'))],
    ['s2', { running: true, pendingInteraction: null }],
    ['s3', { running: true, pendingInteraction: null }],
    ['s4', { running: true, pendingInteraction: null }],
    ['s5', { running: false, pendingInteraction: null, completionUnread: true }],
  ])
  const sessions = {
    byId: {
      s1: { displayTitle: '主审批', cwd: '/work/alpha' },
      s2: { displayTitle: '子任务', parentId: 's1', origin: 'subagent' },
      s3: { displayTitle: '子二', cwd: '/work/beta', origin: 'subagent' },
      s4: { displayTitle: '主运行', cwd: '/work/gamma' },
      s5: { displayTitle: '子完成', parentId: 's4', origin: 'subagent', completionUnread: true },
    },
  }
  const env = createAttentionEnvironment({ statuses, sessions })
  let tree = renderWithEffects(env)
  env.advanceBaseline()
  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  const items = findItems(tree)
  assert.deepEqual(plain(items.map(item => item.props['data-kind'])), ['approval', 'running'])
  const html = JSON.stringify(tree)
  assert.equal(html.includes('子任务'), false)
  assert.equal(html.includes('子二'), false)
  assert.equal(html.includes('子完成'), false)

  const approval = items[0]
  assert.equal(findClass(approval, 'dsh-attention-light-workspace-name').children, 'alpha')
  assert.equal(findClass(approval, 'dsh-attention-light-session').children, '主审批')
  assert.equal(findClass(approval, 'dsh-attention-light-title'), null, 'action detail stays in the tooltip; rows remain two lines')
  assert.ok(approval.props.title.includes('bash'))
  assert.ok(JSON.stringify(approval).indexOf('alpha') < JSON.stringify(approval).indexOf('主审批'), 'workspace is laid out before the session title')
  assert.ok(approval.props.title.includes('alpha'))
  const arrow = findClass(approval, 'dsh-attention-light-open')
  assert.equal(arrow.children.type, 'svg', 'the chevron is a geometric SVG, not a baseline-shifted glyph')
  const chevron = findClass(approval, 'dsh-attention-light-chevron')
  assert.equal(chevron.props.width, 10)
  assert.equal(chevron.props.height, 10)
  assert.equal(chevron.props.viewBox, '0 0 10 10')
  const arrowPath = findTreeNode(chevron, node => node.type === 'path')
  assert.ok(arrowPath)
  assert.equal(arrowPath.props.d, 'M3.25 2.25L6.75 5L3.25 7.75')
  assert.equal(arrowPath.props.stroke, 'currentColor')
  assert.match(SOURCE, /\.dsh-attention-light-open\{[^}]*display:inline-flex;align-items:center;justify-content:center;align-self:center;width:18px;height:18px;padding:0;line-height:0/)
  assert.match(SOURCE, /\.dsh-attention-light-chevron\{display:block;width:10px;height:10px\}/)
  assert.match(SOURCE, /\.dsh-attention-light-dot\{[^}]*align-self:center/)
  assert.match(SOURCE, /\.dsh-attention-light-item-text\{[^}]*align-self:center/)
  assert.equal(findClass(items[1], 'dsh-attention-light-workspace-name').children, 'gamma')
  assert.equal(findClass(items[1], 'dsh-attention-light-session').children, '主运行')

  assert.match(SOURCE, /\.dsh-attention-light-workspace\{[^}]*background:rgba\(255,255,255,0\.10\)[^}]*color:#F3F5FA/)
  assert.match(SOURCE, /\.dsh-attention-light-item-top\{[^}]*display:flex/)
  assert.equal(SOURCE.includes('dsh-attention-light-title'), false, 'third-line detail style is removed')
  env.hooks.cleanupAll()
})

test('client plugin injects services only (not package module names), while package inject lists its client UI peers', () => {
  const env = createAttentionEnvironment()
  assert.deepEqual(plain(env.plugin.inject), ['slots', 'locale', 'uiSession:sessionStatus', 'uiWorkspace'])
  assert.ok(env.plugin.inject.every(name => !name.startsWith('@deepseek-ai/')))
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-plugin-manager'))
  assert.equal(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings'), false)
  assert.equal(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings-general'), false)
  env.hooks.cleanupAll()
})

test('position mode defaults to fixed, persists free, and normalizes invalid values', () => {
  const env = createAttentionEnvironment()
  const api = env.api
  assert.equal(api.getAttentionPositionMode(), 'fixed')
  assert.equal(api.readAttentionPositionMode(), 'fixed')
  assert.equal(api.normalizeAttentionPositionMode('fixed'), 'fixed')
  assert.equal(api.normalizeAttentionPositionMode('free'), 'free')
  assert.equal(api.normalizeAttentionPositionMode('something-else'), 'fixed')
  const seen = []
  const unsubscribe = api.subscribeAttentionPositionMode(mode => seen.push(mode))
  api.setAttentionPositionMode('free')
  assert.equal(api.readAttentionPositionMode(), 'free')
  assert.equal(api.getAttentionPositionMode(), 'free')
  assert.equal(env.storage.getItem('dsh-attention-light.position-mode.v1'), 'free')
  assert.deepEqual(plain(seen), ['free'])
  api.setAttentionPositionMode('free')
  assert.deepEqual(plain(seen), ['free'])
  api.writeAttentionPositionMode('fixed')
  assert.equal(api.readAttentionPositionMode(), 'fixed')
  unsubscribe()
  env.hooks.cleanupAll()

  const storedFree = createAttentionEnvironment({ storage: memoryStorage({ 'dsh-attention-light.position-mode.v1': 'free' }) })
  assert.equal(storedFree.api.getAttentionPositionMode(), 'free')
  assert.equal(storedFree.api.readAttentionPositionMode(), 'free')
  storedFree.hooks.cleanupAll()

  const broken = createAttentionEnvironment({ storage: memoryStorage({ 'dsh-attention-light.position-mode.v1': 'bogus' }) })
  assert.equal(broken.api.getAttentionPositionMode(), 'fixed')
  broken.hooks.cleanupAll()
})

function createConversationStub(initialRect) {
  const state = { rect: initialRect, node: null }
  state.node = { getBoundingClientRect() { return state.rect } }
  return state
}

test('fixed mode anchors inside the top-right of the conversation window and ignores sidebar-only movement', () => {
  const env = createAttentionEnvironment()
  const state = createConversationStub({ left: 280, top: 76, right: 920, bottom: 776, width: 640, height: 700 })
  env.documentTarget.querySelector = selector => selector === '[data-conversation-content]' ? state.node : null
  let tree = renderWithEffects(env)
  let orb = findOrb(tree)
  assert.equal(orb.props['data-position-mode'], 'fixed')
  assert.equal(orb.props.style.right, '90px', 'viewport 1000 - (conversation right 920 - 10 inset)')
  assert.equal(orb.props.style.top, '86px', 'conversation top 76 + 6 inset')
  assert.equal(orb.props.style.left, undefined, 'fixed mode uses the top-right edge, not a moving left coordinate')
  assert.equal(orb.props.style.width, '18px')
  assert.equal(orb.props.style.height, '18px')

  // Opening/closing the left sidebar moves the conversation's left edge and
  // width, not its right edge. The light must stay exactly where it is.
  state.rect = { left: 0, top: 76, right: 920, bottom: 776, width: 920, height: 700 }
  env.windowEvents.dispatch('resize')
  tree = renderWithEffects(env)
  orb = findOrb(tree)
  assert.equal(orb.props.style.right, '90px')
  assert.equal(orb.props.style.top, '86px')
  assert.equal(env.timer.count(env.api.ATTENTION_FIXED_MOVE_DELAY_MS), 0, 'sidebar-only geometry changes are not a positional move')

  // A rightbar transition changes the conversation's right edge, so the
  // anchored light follows the new conversation top-right after 20ms.
  state.rect = { left: 0, top: 76, right: 760, bottom: 776, width: 760, height: 700 }
  env.windowEvents.dispatch('resize')
  tree = renderWithEffects(env)
  orb = findOrb(tree)
  assert.equal(orb.props.style.right, '90px', 'the positional move waits 20ms before starting')
  assert.equal(env.timer.count(env.api.ATTENTION_FIXED_MOVE_DELAY_MS), 1)
  env.timer.fireDelay(env.api.ATTENTION_FIXED_MOVE_DELAY_MS)
  tree = renderWithEffects(env)
  orb = findOrb(tree)
  assert.equal(orb.props.style.right, '250px', 'viewport 1000 - (conversation right 760 - 10 inset)')
  assert.equal(orb.props.style.top, '86px')
  assert.equal(orb.props.style.left, undefined)
  env.hooks.cleanupAll()
})

test('fixed mode keeps the last good top-right anchor when the conversation remounts, then follows its new bounds', () => {
  const env = createAttentionEnvironment()
  const state = createConversationStub({ left: 260, top: 80, right: 900, bottom: 760, width: 640, height: 680 })
  let available = true
  env.documentTarget.querySelector = selector => selector === '[data-conversation-content]' && available ? state.node : null
  env.api.setAttentionPositionMode('fixed')
  let tree = renderWithEffects(env)
  assert.equal(findOrb(tree).props.style.right, '110px')
  assert.equal(findOrb(tree).props.style.top, '90px')

  available = false
  env.windowEvents.dispatch('resize')
  tree = renderWithEffects(env)
  assert.equal(findOrb(tree).props.style.right, '110px', 'a brief conversation unmount must not flash to the viewport corner')
  assert.equal(findOrb(tree).props.style.top, '90px')

  available = true
  state.rect = { left: 100, top: 60, right: 800, bottom: 740, width: 700, height: 680 }
  env.windowEvents.dispatch('resize')
  tree = renderWithEffects(env)
  assert.equal(findOrb(tree).props.style.right, '110px')
  assert.equal(env.timer.count(env.api.ATTENTION_FIXED_MOVE_DELAY_MS), 1)
  env.timer.fireDelay(env.api.ATTENTION_FIXED_MOVE_DELAY_MS)
  tree = renderWithEffects(env)
  assert.equal(findOrb(tree).props.style.right, '210px')
  assert.equal(findOrb(tree).props.style.top, '70px')
  env.hooks.cleanupAll()
})

test('fixed mode falls back to the viewport top-right before a conversation window exists', () => {
  const env = createAttentionEnvironment()
  env.api.setAttentionPositionMode('fixed')
  const tree = renderWithEffects(env)
  const orb = findOrb(tree)
  assert.equal(orb.props.style.right, '10px')
  assert.equal(orb.props.style.top, '10px')
  assert.equal(orb.props.style.left, undefined)
  env.hooks.cleanupAll()
})

test('fixed notice is anchored to the conversation top-right and grows leftwards from that boundary', () => {
  const env = createAttentionEnvironment({
    statuses: new Map([['s1', makeStatus('approval', makeApproval('bash', 'fixed-notice-top'))]]),
    sessions: makeSessions(),
  })
  const state = createConversationStub({ left: 280, top: 76, right: 920, bottom: 776, width: 640, height: 700 })
  env.documentTarget.querySelector = selector => selector === '[data-conversation-content]' ? state.node : null
  env.api.setAttentionPositionMode('fixed')
  const tree = renderWithEffects(env)
  const orb = findOrb(tree)
  assert.equal(orb.props['data-notice'], 'true')
  assert.equal(orb.props.style.right, '90px')
  assert.equal(orb.props.style.top, '86px')
  assert.equal(orb.props.style.width, '157px')
  assert.equal(orb.props.style.height, '36px')
  assert.equal(orb.props.style.left, undefined, 'the capsule right edge stays anchored to the conversation top-right')
  assert.ok(parseFloat(orb.props.style.right) + parseFloat(orb.props.style.width) <= 1000 - 280 + 320)
  env.hooks.cleanupAll()
})

test('fixed expansion keeps the conversation top-right as its boundary and only changes size with the spring', () => {
  const env = createAttentionEnvironment({
    statuses: new Map([
      ['s1', makeStatus('approval', makeApproval('bash', 'fixed-panel-1'))],
      ['s2', makeStatus('question', { questions: [{ header: '选择方案' }], key: 'fixed-panel-2' })],
    ]),
    sessions: makeSessions(),
  })
  const state = createConversationStub({ left: 280, top: 76, right: 920, bottom: 776, width: 640, height: 700 })
  env.documentTarget.querySelector = selector => selector === '[data-conversation-content]' ? state.node : null
  env.api.setAttentionPositionMode('fixed')
  let tree = renderWithEffects(env)
  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  let island = findIsland(tree)
  assert.ok(island)
  assert.equal(island.props.style.right, '90px')
  assert.equal(island.props.style.top, '86px')
  assert.equal(island.props.style.width, '320px')
  assert.equal(island.props.style.height, '136px')
  assert.equal(island.props.style.left, undefined)
  assert.equal(island.props['data-placement'], 'down')
  assert.equal(island.props['data-align'], 'left')

  // On a narrower conversation the panel is capped by the same top-right
  // boundary and grows left, never past the left margin of the window.
  state.rect = { left: 320, top: 76, right: 600, bottom: 776, width: 280, height: 700 }
  env.windowEvents.dispatch('resize')
  tree = renderWithEffects(env)
  island = findIsland(tree)
  assert.equal(island.props.style.right, '90px', 'the genuine anchor move waits 20ms')
  assert.equal(env.timer.count(env.api.ATTENTION_FIXED_MOVE_DELAY_MS), 1)
  env.timer.fireDelay(env.api.ATTENTION_FIXED_MOVE_DELAY_MS)
  tree = renderWithEffects(env)
  island = findIsland(tree)
  assert.equal(island.props.style.right, '410px', 'viewport 1000 - (conversation right 600 - 10 inset)')
  assert.equal(island.props.style.width, '260px', 'conversation 280 wide minus 10px inset on both sides')
  assert.equal(island.props.style.top, '86px')

  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-position-mode=fixed\]\{transition:right 340ms cubic-bezier\(0\.34,1\.42,0\.64,1\),top 340ms cubic-bezier\(0\.34,1\.42,0\.64,1\),width 340ms cubic-bezier\(0\.34,1\.42,0\.64,1\),height 340ms cubic-bezier\(0\.34,1\.42,0\.64,1\),border-radius 340ms cubic-bezier\(0\.34,1\.42,0\.64,1\)[^}]*\}/)
  assert.equal(/\.dsh-attention-light-orb\[data-position-mode=fixed\]\{[^}]*transition:[^}]*\bleft 340ms/.test(SOURCE), false, 'fixed mode uses a right/top anchor; left is not a sliding coordinate')
  assert.match(SOURCE, /@media \(prefers-reduced-motion:reduce\)\{\.dsh-attention-light-orb,\.dsh-attention-light-orb\[data-position-mode=fixed\]\{transition:none\}/)
  env.hooks.cleanupAll()
})

test('free position mode keeps the existing drag and reset behavior', () => {
  const env = createAttentionEnvironment()
  env.api.setAttentionPositionMode('free')
  let tree = renderWithEffects(env)
  let orb = findOrb(tree)
  assert.equal(orb.props['data-position-mode'], 'free')
  assert.equal(orb.props.style.left, '966px')
  assert.equal(orb.props.title, env.t('attention.dragHint'))
  orb.props.onPointerDown({ button: 0, pointerId: 4, clientX: 966, clientY: 766, currentTarget: {} })
  orb.props.onPointerMove({ pointerId: 4, clientX: 900, clientY: 700 })
  orb.props.onPointerUp({ pointerId: 4, clientX: 900, clientY: 700, currentTarget: {} })
  tree = renderWithEffects(env)
  orb = findOrb(tree)
  assert.equal(orb.props.style.left, '900px')
  assert.equal(orb.props.style.top, '700px')
  orb.props.onDoubleClick()
  tree = renderWithEffects(env)
  orb = findOrb(tree)
  assert.equal(orb.props.style.left, '966px')
  assert.equal(orb.props.style.top, '766px')
  env.hooks.cleanupAll()
})

test('the plugin page settings offer both position modes and switch the overlay immediately', () => {
  const env = createAttentionEnvironment()
  const settings = env.registrations.find(entry => entry.options.name === 'plugins.bundle.config')
  assert.ok(settings)
  assert.equal(settings.options.key, 'dsh-attention-light')
  assert.equal(env.registrations.some(entry => entry.options.name === 'settings.section'), false)
  let tree = env.hooks.render(settings.component, { t: env.t })
  env.hooks.runEffects()
  tree = env.hooks.render(settings.component, { t: env.t })
  let radios = findAllTreeNodes(tree, node => node.props && node.props.role === 'radio')
  assert.equal(radios.length, 2)
  assert.deepEqual(plain(radios.map(radio => radio.props['data-mode'])), ['free', 'fixed'])
  assert.equal(env.t('settings.description'), '选择呼吸灯的位置。')
  assert.equal(findAllTreeNodes(tree, n => n.props && (hasClass(n, 'dsh-attention-light-mode-desc') || hasClass(n, 'dsh-attention-light-settings-note'))).length, 0)
  assert.equal(SOURCE.includes('dsh-attention-light-mode-desc'), false)
  assert.equal(SOURCE.includes('dsh-attention-light-settings-note'), false)
  assert.deepEqual(plain(radios.map(radio => radio.props['aria-checked'])), ['false', 'true'])
  assert.equal(env.api.getAttentionPositionMode(), 'fixed')
  radios[0].props.onClick()
  tree = env.hooks.render(settings.component, { t: env.t })
  radios = findAllTreeNodes(tree, node => node.props && node.props.role === 'radio')
  assert.deepEqual(plain(radios.map(radio => radio.props['aria-checked'])), ['true', 'false'])
  assert.equal(env.storage.getItem('dsh-attention-light.position-mode.v1'), 'free')
  assert.equal(env.api.getAttentionPositionMode(), 'free')
  radios[1].props.onClick()
  tree = env.hooks.render(settings.component, { t: env.t })
  radios = findAllTreeNodes(tree, node => node.props && node.props.role === 'radio')
  assert.deepEqual(plain(radios.map(radio => radio.props['aria-checked'])), ['false', 'true'])
  assert.equal(env.storage.getItem('dsh-attention-light.position-mode.v1'), 'fixed')
  assert.equal(env.api.getAttentionPositionMode(), 'fixed')
  assert.match(SOURCE, /\.dsh-attention-light-mode-option\.is-selected\{[^}]*border-color:var\(--dsw-alias-state-business-primary,#4d6bfe\)/)
  env.hooks.cleanupAll()
})

test('excluded workspace preferences normalize, persist, notify listeners, and tolerate bad storage', () => {
  const key = 'dsh-attention-light.excluded-workspaces.v1'
  const stored = memoryStorage({ [key]: JSON.stringify([' ws1 ', 'ws1', '', 42, 'ws2']) })
  const env = createAttentionEnvironment({ storage: stored })
  assert.equal(env.api.ATTENTION_EXCLUDED_WORKSPACES_KEY, key)
  assert.deepEqual(plain(env.api.readAttentionExcludedWorkspaces()), ['ws1', 'ws2'])
  assert.deepEqual(plain(env.api.normalizeAttentionExcludedWorkspaces(null)), [])
  assert.deepEqual(plain(env.api.normalizeAttentionExcludedWorkspaces([' a ', 'a', 'b'])), ['a', 'b'])
  assert.deepEqual(plain(env.api.getAttentionExcludedWorkspaces()), ['ws1', 'ws2'])
  const calls = []
  const unsubscribe = env.api.subscribeAttentionExcludedWorkspaces((ids) => calls.push(ids))
  env.api.setAttentionExcludedWorkspaces(['ws2', 'ws3', 'ws2'])
  assert.deepEqual(plain(calls), [['ws2', 'ws3']])
  assert.deepEqual(JSON.parse(stored.map.get(key)), ['ws2', 'ws3'])
  env.api.setAttentionExcludedWorkspaces(['ws2', 'ws3'])
  assert.equal(calls.length, 1, 'an unchanged selection does not notify')
  unsubscribe()
  env.api.setAttentionExcludedWorkspaces([])
  assert.equal(calls.length, 1)
  assert.deepEqual(JSON.parse(stored.map.get(key)), [])
  env.hooks.cleanupAll()

  const broken = createAttentionEnvironment({ storage: memoryStorage({ [key]: '{broken' }) })
  assert.deepEqual(plain(broken.api.getAttentionExcludedWorkspaces()), [])
  broken.hooks.cleanupAll()
  const throwingStorage = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } }
  const blocked = createAttentionEnvironment({ storage: throwingStorage })
  assert.deepEqual(plain(blocked.api.readAttentionExcludedWorkspaces()), [])
  assert.equal(blocked.api.writeAttentionExcludedWorkspaces(['ws1']), false)
  blocked.hooks.cleanupAll()
})

test('collectAttentionItems removes excluded workspace sessions by membership and canonical path for every kind', () => {
  const api = createAttentionEnvironment().api
  const statuses = new Map([
    ['s1', makeStatus('approval', { key: 'a1', toolName: 'bash' })],
    ['s2', { running: true }],
    ['s3', { completionUnread: true }],
    ['s4', makeStatus('approval', { key: 'a4', toolName: 'bash' })],
  ])
  const sessions = {
    byId: {
      s1: { displayTitle: '项目审批', cwd: '/Users/me/project' },
      s2: { displayTitle: '问答运行', cwd: '/Users/me/qa/' },
      s3: { displayTitle: '计划未读', cwd: '/Users/me/plan/deep' },
      s4: { displayTitle: '计划审批', cwd: '/Users/me/plan' },
    },
  }
  const workspaces = [
    { workspaceId: 'ws1', title: '项目', path: '/Users/me/project/', sessionIds: ['s1'] },
    { workspaceId: 'ws2', title: '问答', path: '/Users/me/qa', sessionIds: [] },
    { workspaceId: 'ws3', title: '计划', path: '/Users/me/plan', sessionIds: ['s3'] },
  ]
  const ids = (list) => plain(list.map((item) => item.sessionId)).sort()
  assert.deepEqual(ids(api.collectAttentionItems(statuses, sessions, [], workspaces)), ['s1', 's2', 's3', 's4'])
  assert.deepEqual(ids(api.collectAttentionItems(statuses, sessions, ['ws1'], workspaces)), ['s2', 's3', 's4'])
  assert.deepEqual(ids(api.collectAttentionItems(statuses, sessions, ['ws2'], workspaces)), ['s1', 's3', 's4'], 'path fallback excludes a session not listed in workspace.sessionIds')
  assert.deepEqual(ids(api.collectAttentionItems(statuses, sessions, ['ws3'], workspaces)), ['s1', 's2'], 'membership excludes descendant cwd and path excludes the workspace root')
  assert.deepEqual(ids(api.collectAttentionItems(statuses, sessions, ['ws1', 'ws2', 'ws3'], workspaces)), [])
  assert.deepEqual(ids(api.collectAttentionItems(statuses, sessions, ['ws-unknown'], workspaces)), ['s1', 's2', 's3', 's4'])
})

test('workspace outline mirrors DSH nearest-ancestor nesting from canonical paths in host order', () => {
  const api = createAttentionEnvironment().api
  const workspaces = [
    { workspaceId: 'ws-root', title: '项目', path: '/Users/me/project/', sessionIds: [] },
    { workspaceId: 'ws-web', title: 'Web', path: '/Users/me/project/web', sessionIds: [] },
    { workspaceId: 'ws-other', title: '其他', path: '/Users/me/project-two', sessionIds: [] },
    { workspaceId: 'ws-api', title: 'API', path: '/Users/me/project/api', sessionIds: [] },
    { workspaceId: 'ws-client', title: 'Client', path: '/Users/me/project/web/client/', sessionIds: [] },
    { workspaceId: 'ws-outside', title: '外部', path: '/Users/me/outside', sessionIds: [] },
  ]
  const outline = api.attentionWorkspaceOutline(workspaces)
  assert.deepEqual(plain(outline.entries.map(entry => [entry.workspaceId, entry.depth, entry.parentId ?? null])), [
    ['ws-root', 0, null],
    ['ws-web', 1, 'ws-root'],
    ['ws-client', 2, 'ws-web'],
    ['ws-api', 1, 'ws-root'],
    ['ws-other', 0, null],
    ['ws-outside', 0, null],
  ])
  assert.deepEqual(plain(Array.from(outline.parentById.entries())), [
    ['ws-root', undefined],
    ['ws-web', 'ws-root'],
    ['ws-other', undefined],
    ['ws-api', 'ws-root'],
    ['ws-client', 'ws-web'],
    ['ws-outside', undefined],
  ].map(entry => [entry[0], entry[1] ?? null]))

  const windows = api.attentionWorkspaceOutline([
    { workspaceId: 'c-root', title: 'C', path: 'C:\\work', sessionIds: [] },
    { workspaceId: 'c-sub', title: 'Sub', path: 'C:\\work\\sub', sessionIds: [] },
    { workspaceId: 'c-other', title: 'Workshop', path: 'C:\\workshop', sessionIds: [] },
  ])
  assert.deepEqual(plain(windows.entries.map(entry => [entry.workspaceId, entry.depth, entry.parentId ?? null])), [
    ['c-root', 0, null],
    ['c-sub', 1, 'c-root'],
    ['c-other', 0, null],
  ])
  assert.deepEqual(plain(api.attentionWorkspaceOutline([])), { entries: [], parentById: {}, childrenById: {} })
})

test('excluding a parent workspace covers every descendant workspace, even one registered later', () => {
  const api = createAttentionEnvironment().api
  const workspaces = [
    { workspaceId: 'root', title: '项目', path: '/Users/me/project', sessionIds: ['s-root'] },
    { workspaceId: 'web', title: 'Web', path: '/Users/me/project/web', sessionIds: [] },
    { workspaceId: 'client', title: 'Client', path: '/Users/me/project/web/client', sessionIds: ['s-client'] },
    { workspaceId: 'other', title: '其他', path: '/Users/me/other', sessionIds: ['s-other'] },
  ]
  const statuses = new Map([
    ['s-root', { running: true }],
    ['s-web', { running: true }],
    ['s-client', { running: true }],
    ['s-other', { running: true }],
  ])
  const sessions = {
    byId: {
      's-root': { displayTitle: '根任务', cwd: '/Users/me/project' },
      's-web': { displayTitle: '子任务', cwd: '/Users/me/project/web' },
      's-client': { displayTitle: '孙任务', cwd: '/Users/me/project/web/client' },
      's-other': { displayTitle: '外部任务', cwd: '/Users/me/other' },
    },
  }
  const ids = (list) => plain(list.map(item => item.sessionId)).sort()
  assert.deepEqual(
    plain(Array.from(api.attentionExcludedWorkspaceSet(['root'], workspaces)).sort()),
    ['client', 'root', 'web'],
  )
  assert.deepEqual(ids(api.collectAttentionItems(statuses, sessions, ['root'], workspaces)), ['s-other'])
  assert.deepEqual(ids(api.collectAttentionItems(statuses, sessions, ['web'], workspaces)), ['s-other', 's-root'])
  assert.deepEqual(ids(api.collectAttentionItems(statuses, sessions, ['client'], workspaces)), ['s-other', 's-root', 's-web'])
  assert.deepEqual(ids(api.collectAttentionItems(statuses, sessions, ['other'], workspaces)), ['s-client', 's-root', 's-web'])

  const extended = workspaces.concat([
    { workspaceId: 'later', title: 'Later', path: '/Users/me/project/mobile', sessionIds: ['s-later'] },
  ])
  const extendedStatuses = new Map(statuses)
  extendedStatuses.set('s-later', { running: true })
  const extendedSessions = {
    byId: Object.assign({}, sessions.byId, {
      's-later': { displayTitle: '后注册任务', cwd: '/Users/me/project/mobile' },
    }),
  }
  assert.deepEqual(
    ids(api.collectAttentionItems(extendedStatuses, extendedSessions, ['root'], extended)),
    ['s-other'],
  )
})

test('workspace tree toggling selects a parent subtree, preserves unrelated picks, and ignores inherited children', () => {
  const api = createAttentionEnvironment().api
  const workspaces = [
    { workspaceId: 'root', title: '项目', path: '/Users/me/project', sessionIds: [] },
    { workspaceId: 'web', title: 'Web', path: '/Users/me/project/web', sessionIds: [] },
    { workspaceId: 'client', title: 'Client', path: '/Users/me/project/web/client', sessionIds: [] },
    { workspaceId: 'other', title: '其他', path: '/Users/me/other', sessionIds: [] },
  ]
  const toggle = (selected, id) => plain(api.attentionToggleExcludedWorkspace(selected, id, workspaces))
  assert.deepEqual(toggle([], 'web'), ['web'])
  assert.deepEqual(toggle(['web'], 'root'), ['root'], 'checking a parent replaces its descendant picks')
  assert.deepEqual(toggle(['web', 'other'], 'root'), ['other', 'root'])
  assert.deepEqual(toggle(['root'], 'web'), ['root'], 'an inherited child cannot be toggled separately')
  assert.deepEqual(toggle(['root'], 'root'), [], 'unchecking a parent clears the whole subtree')
  assert.deepEqual(toggle(['root', 'web'], 'root'), [], 'legacy parent+child selections clear together')
  assert.deepEqual(toggle(['root'], 'other'), ['root', 'other'])
  assert.deepEqual(toggle(['root'], 'missing'), ['root'])
})

test('settings renders exclusions as an indented workspace tree and shows inherited child checks', () => {
  const env = createAttentionEnvironment()
  const settings = env.registrations.find(entry => entry.options.name === 'plugins.bundle.config')
  const workspaces = {
    items: [
      { workspaceId: 'root', title: '项目', path: '/Users/me/project', sessionIds: [] },
      { workspaceId: 'web', title: 'Web', path: '/Users/me/project/web', sessionIds: [] },
      { workspaceId: 'client', title: 'Client', path: '/Users/me/project/web/client', sessionIds: [] },
      { workspaceId: 'other', title: '其他', path: '/Users/me/other', sessionIds: [] },
    ],
  }
  const useWorkspaces = (selector) => selector(workspaces)
  let tree = env.hooks.render(settings.component, { t: env.t, useWorkspaces })
  env.hooks.runEffects()
  tree = env.hooks.render(settings.component, { t: env.t, useWorkspaces })
  findClass(tree, 'dsh-attention-light-settings-exclude-trigger').props.onClick()
  tree = env.hooks.render(settings.component, { t: env.t, useWorkspaces })

  const checkboxesOf = (current) => findAllTreeNodes(current, node => node.props && node.props.role === 'checkbox')
  let checkboxes = checkboxesOf(tree)
  assert.deepEqual(plain(checkboxes.map(node => node.props['data-workspace-id'])), ['root', 'web', 'client', 'other'])
  assert.deepEqual(plain(checkboxes.map(node => node.props['data-depth'])), ['0', '1', '2', '0'])
  assert.deepEqual(plain(checkboxes.map(node => node.props.style.paddingLeft)), ['8px', '20px', '32px', '8px'])
  assert.deepEqual(plain(checkboxes.map(node => node.props['aria-checked'])), ['false', 'false', 'false', 'false'])
  assert.deepEqual(plain(checkboxes.map(node => node.props['data-inherited'])), ['false', 'false', 'false', 'false'])

  const key = 'dsh-attention-light.excluded-workspaces.v1'
  checkboxes[1].props.onClick()
  tree = env.hooks.render(settings.component, { t: env.t, useWorkspaces })
  assert.deepEqual(JSON.parse(env.storage.map.get(key)), ['web'])
  assert.ok(JSON.stringify(tree).includes('已排除 2 个工作区'))
  checkboxes = checkboxesOf(tree)
  assert.deepEqual(plain(checkboxes.map(node => node.props['aria-checked'])), ['false', 'true', 'true', 'false'])
  assert.deepEqual(plain(checkboxes.map(node => node.props['data-inherited'])), ['false', 'false', 'true', 'false'])
  assert.equal(Boolean(checkboxes[1].props.disabled), false)
  assert.equal(checkboxes[2].props.disabled, true)
  assert.equal(checkboxes[2].props['aria-disabled'], 'true')
  checkboxes[2].props.onClick()
  tree = env.hooks.render(settings.component, { t: env.t, useWorkspaces })
  assert.deepEqual(JSON.parse(env.storage.map.get(key)), ['web'], 'inherited children ignore direct activation')

  checkboxes[0].props.onClick()
  tree = env.hooks.render(settings.component, { t: env.t, useWorkspaces })
  assert.deepEqual(JSON.parse(env.storage.map.get(key)), ['root'])
  assert.ok(JSON.stringify(tree).includes('已排除 3 个工作区'))
  checkboxes = checkboxesOf(tree)
  assert.deepEqual(plain(checkboxes.map(node => node.props['aria-checked'])), ['true', 'true', 'true', 'false'])
  assert.deepEqual(plain(checkboxes.map(node => node.props['data-inherited'])), ['false', 'true', 'true', 'false'])
  assert.equal(Boolean(checkboxes[0].props.disabled), false)
  assert.equal(checkboxes[1].props.disabled, true)
  assert.equal(checkboxes[2].props.disabled, true)

  checkboxes[0].props.onClick()
  tree = env.hooks.render(settings.component, { t: env.t, useWorkspaces })
  assert.deepEqual(JSON.parse(env.storage.map.get(key)), [])
  checkboxes = checkboxesOf(tree)
  assert.deepEqual(plain(checkboxes.map(node => node.props['aria-checked'])), ['false', 'false', 'false', 'false'])
  assert.deepEqual(plain(checkboxes.map(node => node.props['data-inherited'])), ['false', 'false', 'false', 'false'])
  assert.equal(checkboxes.filter(node => node.props.disabled).length, 0)
  assert.match(SOURCE, /\.dsh-attention-light-settings-exclude-option:disabled\{cursor:default;opacity:0\.58\}/)
  env.hooks.cleanupAll()
})

test('settings provides a multi-select workspace dropdown that persists exclusions and notifies immediately', () => {
  const env = createAttentionEnvironment()
  const settings = env.registrations.find(entry => entry.options.name === 'plugins.bundle.config')
  const workspaces = {
    items: [
      { workspaceId: 'ws1', title: '项目 A', path: '/Users/me/project-a', sessionIds: ['s1'] },
      { workspaceId: 'ws2', title: '项目 B', path: '/Users/me/project-b', sessionIds: ['s2'] },
    ],
  }
  const useWorkspaces = (selector) => selector(workspaces)
  let tree = env.hooks.render(settings.component, { t: env.t, useWorkspaces })
  env.hooks.runEffects()
  tree = env.hooks.render(settings.component, { t: env.t, useWorkspaces })
  const trigger = findClass(tree, 'dsh-attention-light-settings-exclude-trigger')
  assert.ok(trigger)
  assert.equal(trigger.props['aria-expanded'], 'false')
  assert.ok(JSON.stringify(tree).includes('选择要排除的工作区'))
  assert.equal(findClass(tree, 'dsh-attention-light-settings-exclude-menu'), null)

  trigger.props.onClick()
  tree = env.hooks.render(settings.component, { t: env.t, useWorkspaces })
  const menu = findClass(tree, 'dsh-attention-light-settings-exclude-menu')
  assert.ok(menu)
  let checkboxes = findAllTreeNodes(tree, node => node.props && node.props.role === 'checkbox')
  assert.equal(checkboxes.length, 2)
  assert.deepEqual(plain(checkboxes.map(node => node.props['data-workspace-id'])), ['ws1', 'ws2'])
  assert.deepEqual(plain(checkboxes.map(node => node.props['aria-checked'])), ['false', 'false'])
  assert.ok(JSON.stringify(menu).includes('/Users/me/project-a'))

  const key = 'dsh-attention-light.excluded-workspaces.v1'
  const calls = []
  env.api.subscribeAttentionExcludedWorkspaces(ids => calls.push(ids))
  checkboxes[0].props.onClick()
  tree = env.hooks.render(settings.component, { t: env.t, useWorkspaces })
  assert.deepEqual(JSON.parse(env.storage.map.get(key)), ['ws1'])
  assert.deepEqual(plain(calls), [['ws1']])
  assert.ok(JSON.stringify(tree).includes('已排除 1 个工作区'))
  checkboxes = findAllTreeNodes(tree, node => node.props && node.props.role === 'checkbox')
  assert.deepEqual(plain(checkboxes.map(node => node.props['aria-checked'])), ['true', 'false'])

  checkboxes[1].props.onClick()
  tree = env.hooks.render(settings.component, { t: env.t, useWorkspaces })
  assert.deepEqual(JSON.parse(env.storage.map.get(key)), ['ws1', 'ws2'])
  assert.deepEqual(plain(calls[calls.length - 1]), ['ws1', 'ws2'])
  assert.ok(JSON.stringify(tree).includes('已排除 2 个工作区'))
  checkboxes = findAllTreeNodes(tree, node => node.props && node.props.role === 'checkbox')
  checkboxes[0].props.onClick()
  tree = env.hooks.render(settings.component, { t: env.t, useWorkspaces })
  assert.deepEqual(JSON.parse(env.storage.map.get(key)), ['ws2'])

  const clear = findClass(tree, 'dsh-attention-light-settings-exclude-clear')
  assert.ok(clear)
  clear.props.onClick()
  tree = env.hooks.render(settings.component, { t: env.t, useWorkspaces })
  assert.deepEqual(JSON.parse(env.storage.map.get(key)), [])
  assert.ok(JSON.stringify(tree).includes('选择要排除的工作区'))
  assert.equal(findClass(tree, 'dsh-attention-light-settings-exclude-clear'), null)

  // Empty workspace list still opens a clear empty-state row.
  const emptyEnv = createAttentionEnvironment({ locale: 'en' })
  const empty = emptyEnv.registrations.find(entry => entry.options.name === 'plugins.bundle.config')
  let emptyTree = emptyEnv.hooks.render(empty.component, { t: emptyEnv.t, useWorkspaces: selector => selector({ items: [] }) })
  emptyEnv.hooks.runEffects()
  emptyTree = emptyEnv.hooks.render(empty.component, { t: emptyEnv.t, useWorkspaces: selector => selector({ items: [] }) })
  findClass(emptyTree, 'dsh-attention-light-settings-exclude-trigger').props.onClick()
  emptyTree = emptyEnv.hooks.render(empty.component, { t: emptyEnv.t, useWorkspaces: selector => selector({ items: [] }) })
  const emptyRow = findClass(emptyTree, 'dsh-attention-light-settings-exclude-empty')
  assert.ok(emptyRow)
  assert.equal(emptyRow.children, emptyEnv.t('settings.exclude.empty'))
  assert.equal(emptyRow.children, 'No workspaces available')
  env.hooks.cleanupAll()
  emptyEnv.hooks.cleanupAll()
})

test('overlay excludes selected workspaces from rows, notices, badge counts, and orb state as a whole', () => {
  const env = createAttentionEnvironment({
    statuses: new Map([
      ['s1', makeStatus('approval', { key: 'a1', toolName: 'bash' })],
      ['s2', makeStatus('approval', { key: 'a2', toolName: 'bash' })],
      ['s3', { completionUnread: true }],
      ['s4', { running: true }],
    ]),
    sessions: {
      phase: 'ready',
      byId: {
        s1: { displayTitle: '项目审批', cwd: '/Users/me/project' },
        s2: { displayTitle: '问答审批', cwd: '/Users/me/qa' },
        s3: { displayTitle: '计划未读', cwd: '/Users/me/plan/deep' },
        s4: { displayTitle: '计划运行', cwd: '/Users/me/plan' },
      },
    },
    workspaces: {
      items: [
        { workspaceId: 'ws1', title: '项目', path: '/Users/me/project', sessionIds: ['s1'] },
        { workspaceId: 'ws2', title: '问答', path: '/Users/me/qa', sessionIds: ['s2'] },
        { workspaceId: 'ws3', title: '计划', path: '/Users/me/plan', sessionIds: ['s3'] },
      ],
    },
  })
  let tree = renderWithEffects(env)
  let orb = findOrb(tree)
  assert.equal(findItems(tree).length, 4)
  assert.equal(orb.props['data-kind'], 'approval')
  assert.equal(orb.props['data-unread-badge'], 'true')
  assert.equal(findClass(tree, 'dsh-attention-light-unread-badge').children, '1')
  assert.equal(orb.props['data-notice'], 'true')
  assert.ok(JSON.stringify(tree).includes('有 2 个会话需要你处理'))
  env.advanceBaseline()

  env.api.setAttentionExcludedWorkspaces(['ws1'])
  tree = renderWithEffects(env)
  orb = findOrb(tree)
  assert.equal(findItems(tree).length, 3)
  assert.equal(JSON.stringify(findItems(tree)).includes('项目审批'), false)
  assert.equal(findItems(tree).some(item => item.props['data-session-id'] === 's1'), false)
  assert.equal(orb.props['data-notice'], 'true')
  assert.ok(JSON.stringify(tree).includes('有 1 个会话需要你处理'))

  env.api.setAttentionExcludedWorkspaces(['ws1', 'ws2'])
  tree = renderWithEffects(env)
  orb = findOrb(tree)
  assert.equal(findItems(tree).length, 2)
  assert.equal(orb.props['data-notice'], 'false', 'no human-pending item remains so there is no notice pill')
  assert.equal(orb.props['data-kind'], 'running')
  assert.equal(orb.props['data-unread-badge'], 'true', 'remaining completed-unread still counts')
  assert.equal(findClass(tree, 'dsh-attention-light-unread-badge').children, '1')
  assert.equal(env.timer.count(env.api.ATTENTION_AUTO_COLLAPSE_MS), 0)

  env.api.setAttentionExcludedWorkspaces(['ws1', 'ws2', 'ws3'])
  tree = renderWithEffects(env)
  orb = findOrb(tree)
  assert.equal(findItems(tree).length, 0)
  assert.equal(orb.props['data-kind'], 'idle')
  assert.equal(orb.props['data-unread-badge'], 'false')
  assert.equal(orb.props['data-notice'], 'false')
  assert.equal(findClass(tree, 'dsh-attention-light-unread-badge').children, '')
  assert.equal(findIsland(tree), null)

  env.api.setAttentionExcludedWorkspaces([])
  tree = renderWithEffects(env)
  orb = findOrb(tree)
  assert.equal(findItems(tree).length, 4)
  assert.equal(orb.props['data-kind'], 'approval')
  assert.equal(orb.props['data-notice'], 'true')
  assert.equal(orb.props['data-unread-badge'], 'true')
  env.hooks.cleanupAll()
})

test('breathing-light visibility defaults on, persists false/true, notifies listeners, and tolerates blocked storage', () => {
  const key = 'dsh-attention-light.visible.v1'
  const env = createAttentionEnvironment()
  assert.equal(env.api.ATTENTION_VISIBLE_KEY, key)
  assert.equal(env.api.normalizeAttentionVisible(false), false)
  assert.equal(env.api.normalizeAttentionVisible(true), true)
  assert.equal(env.api.normalizeAttentionVisible('nope'), true)
  assert.equal(env.api.getAttentionVisible(), true)
  const calls = []
  const unsubscribe = env.api.subscribeAttentionVisible((value) => calls.push(value))
  env.api.setAttentionVisible(false)
  assert.equal(env.api.getAttentionVisible(), false)
  assert.equal(env.storage.getItem(key), 'false')
  assert.deepEqual(calls, [false])
  env.api.setAttentionVisible(false)
  assert.equal(calls.length, 1, 'an unchanged visibility does not notify')
  env.api.setAttentionVisible(true)
  assert.equal(env.storage.getItem(key), 'true')
  assert.deepEqual(calls, [false, true])
  unsubscribe()
  env.api.setAttentionVisible(false)
  assert.equal(calls.length, 2)

  const storedOff = createAttentionEnvironment({ storage: memoryStorage({ [key]: 'false' }) })
  assert.equal(storedOff.api.getAttentionVisible(), false)
  const broken = createAttentionEnvironment({ storage: memoryStorage({ [key]: '{broken' }) })
  assert.equal(broken.api.readAttentionVisible(), true)
  const throwingStore = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } }
  const blocked = createAttentionEnvironment({ storage: throwingStore })
  assert.equal(blocked.api.readAttentionVisible(), true)
  assert.equal(blocked.api.writeAttentionVisible(false), false)
  env.hooks.cleanupAll()
  storedOff.hooks.cleanupAll()
  broken.hooks.cleanupAll()
  blocked.hooks.cleanupAll()
})

test('the display switch hides the overlay immediately, closes an open list, and restores it without losing settings', () => {
  const env = createAttentionEnvironment({
    statuses: new Map([['s1', makeStatus('approval', makeApproval('bash', 'toggle-1'))]]),
    sessions: makeSessions(),
  })
  let tree = renderWithEffects(env)
  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree), 'precondition: the list is open')
  env.api.setAttentionVisible(false)
  tree = renderWithEffects(env)
  assert.equal(tree, null, 'the whole overlay, including notice and list, is hidden')
  assert.equal(env.storage.getItem('dsh-attention-light.visible.v1'), 'false')

  env.api.setAttentionVisible(true)
  tree = renderWithEffects(env)
  const orb = findOrb(tree)
  assert.ok(orb, 'the orb returns when visibility is re-enabled')
  assert.equal(findIsland(tree), null, 'hiding closed the list instead of restoring it open')
  assert.equal(orb.props['data-notice'], 'true', 'pending notice state is rebuilt from current statuses')
  env.hooks.cleanupAll()
})

test('the overlay renders only on the conversation panel and restores collapsed state after returning', () => {
  const env = createAttentionEnvironment({
    statuses: new Map([['s1', makeStatus('approval', makeApproval('bash', 'panel-1'))]]),
    sessions: makeSessions(),
  })
  let tree = renderWithEffects(env)
  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  assert.ok(findIsland(tree), 'precondition: the list is open')

  env.state.activePanelId = 'plugins'
  tree = renderWithEffects(env)
  assert.equal(tree, null, 'the overlay is hidden on the Plugins main panel')
  assert.equal(env.storage.getItem('dsh-attention-light.visible.v1'), null, 'page visibility does not alter the display preference')

  env.state.activePanelId = 'schedules'
  tree = renderWithEffects(env)
  assert.equal(tree, null, 'the overlay is hidden on the Automations/Schedules panel')

  env.state.activePanelId = null
  tree = renderWithEffects(env)
  const orb = findOrb(tree)
  assert.ok(orb, 'the light returns on the conversation panel')
  assert.equal(findIsland(tree), null, 'returning closes the list instead of restoring it open')
  assert.equal(orb.props['data-notice'], 'true', 'pending state is rebuilt from current session status')
  env.hooks.cleanupAll()
})

test('fixed mode stops measuring conversation geometry while a non-conversation panel is active', () => {
  const env = createAttentionEnvironment()
  const state = createConversationStub({ left: 280, top: 76, right: 920, bottom: 776, width: 640, height: 700 })
  let queries = 0
  env.documentTarget.querySelector = selector => {
    if (selector === '[data-conversation-content]') {
      queries++
      return state.node
    }
    return null
  }
  env.api.setAttentionPositionMode('fixed')
  let tree = renderWithEffects(env)
  assert.ok(findOrb(tree))
  assert.ok(queries > 0, 'precondition: fixed mode measured the conversation geometry')

  env.state.activePanelId = 'plugins'
  tree = renderWithEffects(env)
  assert.equal(tree, null)
  const hiddenQueries = queries
  env.windowEvents.dispatch('resize')
  renderWithEffects(env)
  assert.equal(queries, hiddenQueries, 'hidden panels do not run resize-driven geometry measurements')

  state.rect = { left: 0, top: 76, right: 760, bottom: 776, width: 760, height: 700 }
  env.state.activePanelId = null
  tree = renderWithEffects(env)
  assert.ok(findOrb(tree))
  assert.equal(findOrb(tree).props.style.right, '250px', 'returning to the conversation immediately uses its current geometry')
  assert.equal(findOrb(tree).props.style.top, '86px')
  env.hooks.cleanupAll()
})

test('settings exposes the display switch and toggles the overlay immediately', () => {
  const env = createAttentionEnvironment()
  const settings = env.registrations.find(entry => entry.options.name === 'plugins.bundle.config')
  let tree = env.hooks.render(settings.component, { t: env.t })
  env.hooks.runEffects()
  tree = env.hooks.render(settings.component, { t: env.t })
  let switches = findAllTreeNodes(tree, node => node.props && node.props.role === 'switch')
  assert.equal(switches.length, 1)
  assert.equal(switches[0].props['aria-checked'], 'true')
  assert.equal(switches[0].props['data-on'], 'true')
  assert.ok(JSON.stringify(tree).includes('关闭后隐藏页面上的呼吸灯、通知胶囊和任务列表'))

  switches[0].props.onClick()
  tree = env.hooks.render(settings.component, { t: env.t })
  switches = findAllTreeNodes(tree, node => node.props && node.props.role === 'switch')
  assert.equal(switches[0].props['aria-checked'], 'false')
  assert.equal(env.api.getAttentionVisible(), false)
  assert.equal(env.storage.getItem('dsh-attention-light.visible.v1'), 'false')
  assert.equal(renderWithEffects(env), null)

  switches[0].props.onClick()
  tree = env.hooks.render(settings.component, { t: env.t })
  switches = findAllTreeNodes(tree, node => node.props && node.props.role === 'switch')
  assert.equal(switches[0].props['aria-checked'], 'true')
  assert.equal(env.api.getAttentionVisible(), true)
  assert.ok(findOrb(renderWithEffects(env)))
  assert.match(SOURCE, /\.dsh-attention-light-settings-switch\[data-on=true\]\{background:var\(--dsw-alias-button-primary-fill/)
  assert.match(SOURCE, /\.dsh-attention-light-settings-switch\{[^}]*background:var\(--dsw-alias-bg-layer-2/)
  env.hooks.cleanupAll()
})

test('settings keeps its own stylesheet when the display switch hides the overlay', () => {
  const env = createAttentionEnvironment()
  const settings = env.registrations.find(entry => entry.options.name === 'plugins.bundle.config')
  let tree = env.hooks.render(settings.component, { t: env.t })
  env.hooks.runEffects()
  tree = env.hooks.render(settings.component, { t: env.t })
  const switches = findAllTreeNodes(tree, node => node.props && node.props.role === 'switch')
  switches[0].props.onClick()
  tree = env.hooks.render(settings.component, { t: env.t })
  assert.equal(renderWithEffects(env), null, 'precondition: the overlay is hidden')

  const style = findTreeNode(tree, node => node && node.type === 'style')
  assert.ok(style, 'settings must render its own <style> even when the overlay is hidden')
  assert.equal(typeof style.children, 'string')
  assert.ok(style.children.includes('.dsh-attention-light-settings{'))
  assert.ok(style.children.includes('.dsh-attention-light-settings-switch{'))
  assert.ok(style.children.includes('.dsh-attention-light-mode-option{'))
  assert.ok(style.children.includes('.dsh-attention-light-settings-exclude-menu{'))
  assert.equal(style.children.includes('.dsh-attention-light-orb{'), false, 'settings only injects its own styles')
  env.hooks.cleanupAll()
})

test('clicking a task item collapses before navigating and status churn cannot reopen it as a solid color block', () => {
  const env = createAttentionEnvironment({
    statuses: new Map([['s1', makeStatus('approval', makeApproval('bash', 'navigate-1'))]]),
    sessions: makeSessions(),
  })
  let tree = renderWithEffects(env)
  env.advanceBaseline()
  findOrb(tree).props.onClick()
  tree = renderWithEffects(env)
  const raf = []
  env.window.requestAnimationFrame = fn => { raf.push(fn); return raf.length }
  const item = findItems(tree)[0]
  item.props.onClick({ stopPropagation() {} })
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null, 'the panel collapses immediately, before navigation is scheduled')
  assert.deepEqual(plain(env.openCalls), [], 'navigation waits for the collapse commit')
  assert.equal(raf.length, 1)
  raf.shift()()
  assert.deepEqual(plain(env.openCalls), ['s1'])

  // Session/status churn right after the jump must not auto-expand the light
  // again while its content is hidden (which would leave a solid colored block).
  env.state.statuses = new Map([['s2', makeStatus('approval', makeApproval('bash', 'arrived-during-nav'))]])
  tree = renderWithEffects(env)
  assert.equal(findIsland(tree), null)
  assert.equal(findOrb(tree).props['aria-expanded'], 'false')
  assert.equal(env.timer.count(6000), 0)
  env.hooks.cleanupAll()
})

test('attention dictionaries are symmetric with the new keys and the CSS has breathing, reduced-motion, and high-contrast island styles', () => {
  const env = createAttentionEnvironment()
  const zh = env.dicts.zh
  const en = env.dicts.en
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  assert.equal(zh['attention.approval'], '需要授权')
  assert.equal(zh['attention.question'], '需要回答')
  assert.equal(zh['attention.planReview'], '计划待审阅')
  assert.equal(zh['attention.dragHint'], '拖动可移动位置，双击复位')
  assert.equal(zh['attention.running'], '正在执行')
  assert.equal(zh['attention.emptyRunning'], '暂无正在执行的任务')
  assert.equal(zh['attention.idleAria'], '页面呼吸灯：暂无正在执行的任务')
  assert.equal(zh['attention.aria'], '有 {count} 项提醒：{parts}')
  assert.equal(en['attention.openHint'], 'Open session →')
  assert.ok(en['attention.emptyRunning'].includes('No tasks are running'))
  assert.ok(en['attention.idleAria'].includes('no tasks are running'))
  assert.ok(Object.keys(zh).filter(key => key.startsWith('attention.')).length >= 13)
  assert.equal(zh['settings.exclude.label'], '排除工作区')
  assert.equal(en['settings.exclude.label'], 'Excluded workspaces')
  assert.equal(zh['settings.exclude.selected'], '已排除 {count} 个工作区')
  assert.equal(zh['settings.visible'], '显示呼吸灯')
  assert.equal(en['settings.visible'], 'Show breathing light')
  assert.equal(en['settings.exclude.selected'], 'Excluded: {count}')
  assert.match(SOURCE, /\.dsh-attention-light-settings-exclude-trigger\{[^}]*var\(--dsw-alias-bg-layer-1/)
  assert.match(SOURCE, /\.dsh-attention-light-settings-exclude-menu\{[^}]*var\(--dsw-alias-bg-overlay/)
  assert.match(SOURCE, /\.dsh-attention-light-settings-exclude-option\.is-selected\{background:color-mix\(in srgb,var\(--dsw-alias-state-business-primary/)
  assert.match(SOURCE, /\.dsh-attention-light-settings-exclude-option\.is-selected \.dsh-attention-light-settings-exclude-check\{[^}]*background:var\(--dsw-alias-state-business-primary/)

  assert.ok(SOURCE.includes('@keyframes dsh-attention-light-breathe'))
  assert.ok(SOURCE.includes('@keyframes dsh-attention-light-breathe{0%,100%{transform:scale(0.85)}50%{transform:scale(1)}}'))
  assert.ok(SOURCE.includes('@keyframes dsh-attention-light-border-sheen{0%,14%{background-position:130% 0}72%,100%{background-position:-30% 0}}'))
  const sheenRule = SOURCE.match(/\.dsh-attention-light-sheen\{([^}]*)\}/)[1]
  assert.match(sheenRule, /padding:1px/)
  assert.match(sheenRule, /background-size:260% 100%/)
  assert.match(sheenRule, /animation:dsh-attention-light-border-sheen 4s ease-in-out infinite/)
  assert.match(sheenRule, /opacity:0/)
  assert.match(sheenRule, /mask-composite:exclude/)
  assert.match(sheenRule, /-webkit-mask-composite:xor/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-expanded=true\] \.dsh-attention-light-sheen,\.dsh-attention-light-orb\[data-notice=true\] \.dsh-attention-light-sheen\{opacity:1\}/)
  assert.equal(SOURCE.includes('.dsh-attention-light-orb[data-expanded=false] .dsh-attention-light-sheen'), false, 'the plain breathing orb has no border sheen')
  assert.match(SOURCE, /body:not\(\[data-ds-dark-theme\]\) \.dsh-attention-light-sheen\{background-image:linear-gradient\(115deg,transparent 0%,transparent 32%,rgba\(48,96,132,0\.04\) 42%,rgba\(48,96,132,0\.26\) 50%/)
  assert.ok(SOURCE.includes('.dsh-attention-light-sheen{animation:none;transition:none}'))
  assert.ok(SOURCE.includes('@media (prefers-reduced-motion:reduce)'))
  assert.ok(SOURCE.includes('rgba(18,22,30,0.58)'))
  assert.ok(SOURCE.includes('color:#F5F7FA'))
  assert.ok(SOURCE.includes('#F59E0B') && SOURCE.includes('#3B82F6') && SOURCE.includes('#A855F7'))
  assert.ok(SOURCE.includes('conic-gradient'))
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-kind=idle\]\{--dsh-attention-light-face:linear-gradient\(150deg,#8C929B,#616873\)\}/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-kind=completed\]\{--dsh-attention-light-face:linear-gradient\(150deg,#9BD5E8,#619FB8\)\}/)
  // Light theme override set keeps text, panel, and state accents coordinated.
  assert.ok(SOURCE.includes('body:not([data-ds-dark-theme]) .dsh-attention-light-orb{'))
  assert.match(SOURCE, /body:not\(\[data-ds-dark-theme\]\) \.dsh-attention-light-orb\[data-kind=idle\]\{--dsh-attention-light-face:linear-gradient\(150deg,#7E8792,#565F6B\)\}/)
  assert.match(SOURCE, /body:not\(\[data-ds-dark-theme\]\) \.dsh-attention-light-orb\[data-kind=completed\]\{--dsh-attention-light-face:linear-gradient\(150deg,#7FB8CC,#4A8AA3\)\}/)
  assert.match(SOURCE, /body:not\(\[data-ds-dark-theme\]\) \.dsh-attention-light-orb\[data-notice=true\],body:not\(\[data-ds-dark-theme\]\) \.dsh-attention-light-orb\.dsh-attention-light-island\{background-color:rgba\(252,253,255,0\.88\)/)
  assert.match(SOURCE, /body:not\(\[data-ds-dark-theme\]\) \.dsh-attention-light-item\{color:#1D2633\}/)
  assert.match(SOURCE, /body:not\(\[data-ds-dark-theme\]\) \.dsh-attention-light-item\[data-kind=completed\] \.dsh-attention-light-kind\{color:#1A6680\}/)
  // Minimal frosted status dot: translucent matte fill, thin rim, no gloss
  // layers and no colored outer glow.
  assert.match(SOURCE, /\.dsh-attention-light-orb\{[^}]*backdrop-filter:blur\(10px\) saturate\(1\.08\)/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\{[^}]*--dsh-attention-light-face:linear-gradient\(150deg,#E8C685,#C99A4E\)/)
  assert.equal(SOURCE.includes('--dsh-attention-light-glow'), false, 'no colored outer glow remains')
  assert.equal(SOURCE.includes('dsh-attention-light-orb::before'), false, 'no glass specular pseudo-element remains')
  assert.match(SOURCE, /\.dsh-attention-light-orb-face\{[^}]*opacity:0\.92;box-shadow:inset 0 1px 0 rgba\(255,255,255,0\.20\),inset 0 -1px 0 rgba\(0,0,0,0\.10\)/)
  assert.match(SOURCE, /\.dsh-attention-light-orb-face\{[^}]*transform:scale\(1\);transition:opacity 180ms ease,filter 220ms ease,transform 220ms ease;animation:dsh-attention-light-breathe/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-kind=running\]\{--dsh-attention-light-face:linear-gradient\(150deg,#8FD9C7,#57B3A0\)\}/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-kind=question\]\{--dsh-attention-light-face:linear-gradient\(150deg,#9DC4EF,#6E99D0\)\}/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-kind=planReview\]\{--dsh-attention-light-face:linear-gradient\(150deg,#C7B2EA,#9A7FC9\)\}/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-kind=mixed\]\{--dsh-attention-light-face:conic-gradient\(from 220deg,#E2C284 0deg 120deg,#97BCE8 120deg 240deg,#BBA3E4 240deg 360deg\)\}/)

  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-kind=idle\] \.dsh-attention-light-orb-face\{opacity:0\.86;animation:none;transform:scale\(0\.85\)\}/)
  assert.match(SOURCE, /\.dsh-attention-light-orb-face\{[^}]*box-shadow:inset 0 1px 0/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\{[^}]*width:18px;height:18px/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\{[^}]*border-radius:50%/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\{[^}]*box-shadow:inset 0 0 0 0\.5px rgba\(255,255,255,0\.14\),0 1px 4px rgba\(0,0,0,0\.22\)/)
  assert.equal(SOURCE.includes('.dsh-attention-light-badge'), false)
  assert.equal(SOURCE.includes('--dsh-attention-light-ring'), false)
  // One container morphs between the circle and the list: size/position
  // transitions live on the orb itself, while the face fades out and the
  // content fades in gradually during growth.
  assert.match(SOURCE, /\.dsh-attention-light-orb\{[^}]*transition:left 340ms cubic-bezier\(0\.34,1\.42,0\.64,1\)[^}]*width 340ms[^}]*height 340ms/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-dragging=true\]\{transition:none/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\{[^}]*border-radius 340ms cubic-bezier\(0\.34,1\.42,0\.64,1\)/)
  // A mild spring overshoot makes the circle/task panel settle with a small
  // bounce; the duration only grows from 300ms to 340ms (a subtle slowing).
  assert.match(SOURCE, /\.dsh-attention-light-orb\{[^}]*cubic-bezier\(0\.34,1\.42,0\.64,1\)/)
  assert.match(SOURCE, /\.dsh-attention-light-orb-face\{[^}]*background:var\(--dsh-attention-light-face/)
  assert.match(SOURCE, /\.dsh-attention-light-orb-face\{[^}]*animation:dsh-attention-light-breathe 2\.8s/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-expanded=true\] \.dsh-attention-light-orb-face,\.dsh-attention-light-orb\[data-notice=true\] \.dsh-attention-light-orb-face,\.dsh-attention-light-orb\.dsh-attention-light-island \.dsh-attention-light-orb-face\{opacity:0;transition:opacity 180ms ease\}/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-notice=true\]\{border-radius:18px;cursor:pointer;background-color:rgba\(22,24,32,0\.68\)/)
  assert.match(SOURCE, /\.dsh-attention-light-notice-text\{[^}]*opacity:0;transform:translateY\(2px\);transition:opacity 180ms ease,transform 200ms ease/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-notice=true\] \.dsh-attention-light-notice-text\{opacity:1;transform:none;transition:opacity 180ms ease,transform 220ms ease/)
  // The color face and the list cross-fade slowly during the whole 340ms
  // morph: hiding content leads, then the solid color appears (and the
  // reverse when opening), instead of snapping to a solid color first.
  assert.match(SOURCE, /\.dsh-attention-light-orb-face\{[^}]*transition:opacity 180ms ease,filter 220ms ease/)
  assert.match(SOURCE, /\.dsh-attention-light-orb-face\{[^}]*animation:dsh-attention-light-breathe/)

  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-expanded=false\]\[data-notice=false\]\[data-kind=idle\]:hover \.dsh-attention-light-orb-face\{opacity:1;filter:brightness\(1\.08\)\}/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-expanded=false\]\[data-notice=false\]:hover \.dsh-attention-light-orb-face\{filter:brightness\(1\.08\);opacity:1\}/)
  assert.equal(SOURCE.includes('.dsh-attention-light-orb[data-kind=idle]:hover .dsh-attention-light-orb-face'), false)
  assert.match(SOURCE, /\.dsh-attention-light-island\{[^}]*background-color:rgba\(22,24,32,0\.62\)/)
  assert.match(SOURCE, /\.dsh-attention-light-island\{[^}]*backdrop-filter:blur\(22px\) saturate\(1\.35\)/)
  assert.match(SOURCE, /\.dsh-attention-light-island\{[^}]*-webkit-backdrop-filter:blur\(22px\) saturate\(1\.35\)/)
  assert.match(SOURCE, /\.dsh-attention-light-island\{[^}]*inset 0 1px 0 rgba\(255,255,255,0\.16\)/)
  assert.match(SOURCE, /\.dsh-attention-light-content\{[^}]*opacity:0[^}]*transition:opacity 180ms ease,transform 200ms ease/)
  assert.match(SOURCE, /\.dsh-attention-light-content\{[^}]*overflow-y:auto/)
  assert.match(SOURCE, /\.dsh-attention-light-content\{[^}]*overscroll-behavior:contain/)
  assert.match(SOURCE, /\.dsh-attention-light-content\{[^}]*scrollbar-width:none/)
  assert.match(SOURCE, /\.dsh-attention-light-content\{[^}]*-ms-overflow-style:none/)
  assert.match(SOURCE, /\.dsh-attention-light-content::-webkit-scrollbar\{display:none;width:0;height:0\}/)
  assert.match(SOURCE, /\.dsh-attention-light-backdrop\{[^}]*pointer-events:auto/)
  assert.match(SOURCE, /\.dsh-attention-light-backdrop\{[^}]*-webkit-app-region:no-drag/)
  assert.match(SOURCE, /\.dsh-attention-light-backdrop\{[^}]*z-index:1/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\{[^}]*z-index:2/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-expanded=true\] \.dsh-attention-light-content\{[^}]*opacity:1[^}]*transition:opacity 180ms ease,transform 220ms ease/)
  assert.equal(SOURCE.includes('dsh-meow-island-in'), false)
  // Electron app-region: the floating orb/island sit above the titlebar drag
  // geometry, so they must opt out themselves or clicks there drag the window.
  assert.match(SOURCE, /\.dsh-attention-light-orb\{[^}]*-webkit-app-region:no-drag/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\{[^}]*app-region:no-drag/)
  assert.match(SOURCE, /\.dsh-attention-light-island\{[^}]*app-region:no-drag/)
  assert.match(SOURCE, /\.dsh-attention-light-item\{[^}]*app-region:no-drag/)
  assert.doesNotMatch(SOURCE, /\.dsh-attention-light-root\{[^}]*app-region:no-drag/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\{[^}]*touch-action:none/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\{[^}]*user-select:none/)
  assert.match(SOURCE, /\.dsh-attention-light-root\{[^}]*pointer-events:none/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\{[^}]*pointer-events:auto/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-expanded=true\] \.dsh-attention-light-content\{[^}]*pointer-events:auto/)
  // Rows stay non-interactive while the list is collapsed (breathing or notice form), so clicks anywhere on the shape bubble to the orb/button and expand it instead of opening a hidden session.
  assert.match(SOURCE, /\.dsh-attention-light-item\{[^}]*pointer-events:none[^}]*\}/)
  assert.match(SOURCE, /\.dsh-attention-light-orb\[data-expanded=true\] \.dsh-attention-light-item\{pointer-events:auto\}/)
  env.hooks.cleanupAll()
})
