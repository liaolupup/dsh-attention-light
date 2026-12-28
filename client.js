/**
 * dsh-attention-light — Client half.
 *
 * A standalone DeepSeek Harness overlay: a breathing attention light and a
 * morphing task list for pending human actions and running sessions.
 * It uses DSH's built-in client services only; it has no Host routes,
 * credentials, network requests, or dependency on other third-party plugins.
 */
window.__ModuleLoader__.load({
  id: 'dsh-attention-light',
  factory(require) {
    'use strict'
    const React = require('react')
    const h = React.createElement

    const NS = 'dsh-attention-light'
    const ATTENTION_POSITION_KEY = 'dsh-attention-light.position.v1'
    const ATTENTION_POSITION_MODE_KEY = 'dsh-attention-light.position-mode.v1'
    const ATTENTION_EXCLUDED_WORKSPACES_KEY = 'dsh-attention-light.excluded-workspaces.v1'
    const ATTENTION_VISIBLE_KEY = 'dsh-attention-light.visible.v1'
    const ATTENTION_ORB_SIZE = 18
    const ATTENTION_NOTICE_HEIGHT = 36
    const ATTENTION_NOTICE_MIN_WIDTH = 88
    const ATTENTION_NOTICE_MAX_WIDTH = 320
    const ATTENTION_MARGIN = 16
    const ATTENTION_FIXED_INSET = 10
    const ATTENTION_FIXED_MOVE_DELAY_MS = 20
    const ATTENTION_AUTO_COLLAPSE_MS = 6000
    const ATTENTION_DRAG_THRESHOLD = 4
    const ATTENTION_CLICK_SUPPRESS_MS = 600
    const ATTENTION_PANEL_MAX_WIDTH = 320
    const ATTENTION_ROW_HEIGHT = 60
    const ATTENTION_PANEL_PADDING = 8
    const ATTENTION_VISIBLE_ROWS = 3
    const ATTENTION_PANEL_MAX_HEIGHT = ATTENTION_ROW_HEIGHT * ATTENTION_VISIBLE_ROWS + ATTENTION_PANEL_PADDING * 2
    const ATTENTION_PANEL_GAP = 0
    const ATTENTION_BASELINE_SETTLE_MS = 1000
    const ATTENTION_ISLAND_ID = 'dsh-attention-light-island'
    const ATTENTION_KIND_ORDER = ['approval', 'planReview', 'question', 'other', 'completed', 'running']
    const ATTENTION_DEFAULT_POSITION = Object.freeze({ fx: 1, fy: 1 })
    const attentionStatusSelector = function (snapshot) { return snapshot }
    const attentionSessionsSelector = function (state) { return state }
    const EMPTY_ATTENTION_STATUS_MAP = new Map()
    const EMPTY_ATTENTION_WORKSPACES = Object.freeze([])
    const attentionWorkspacesSelector = function (state) { return state }
    // shell.overlay's usePanelInfo reports a null activePanelId on Conversation
    // and a non-null id while another root main panel (Plugins, Schedules, ...) is showing.
    const attentionConversationPanelSelector = function (info) {
      return !info || info.activePanelId === null || info.activePanelId === undefined
    }
    let attentionPositionCache = null
    let attentionFixedPositionCache = null
    const attentionPositionModeStore = { mode: null, listeners: new Set() }
    const attentionExcludedWorkspacesStore = { ids: null, listeners: new Set() }
    const attentionVisibleStore = { visible: null, listeners: new Set() }

    function attentionNumber(value, fallback = 0) {
      return typeof value === 'number' && Number.isFinite(value) ? value : fallback
    }

    function attentionClamp(value, min, max) {
      const number = attentionNumber(value, min)
      if (!(max >= min)) return min
      return Math.min(max, Math.max(min, number))
    }

    function normalizeAttentionPosition(value) {
      const input = value && typeof value === 'object' ? value : {}
      const fx = typeof input.fx === 'number' && Number.isFinite(input.fx) && input.fx >= 0 && input.fx <= 1
        ? input.fx
        : ATTENTION_DEFAULT_POSITION.fx
      const fy = typeof input.fy === 'number' && Number.isFinite(input.fy) && input.fy >= 0 && input.fy <= 1
        ? input.fy
        : ATTENTION_DEFAULT_POSITION.fy
      return { fx, fy }
    }

    function attentionStorage() {
      try {
        if (typeof localStorage !== 'undefined') return localStorage
      } catch {
        // Storage can be blocked in privacy modes.
      }
      try {
        if (typeof window !== 'undefined' && window.localStorage) return window.localStorage
      } catch {
        // ignore
      }
      return null
    }

    function readAttentionPosition() {
      const storage = attentionStorage()
      if (storage && typeof storage.getItem === 'function') {
        try {
          const raw = storage.getItem(ATTENTION_POSITION_KEY)
          if (typeof raw === 'string' && raw.trim().length > 0) return normalizeAttentionPosition(JSON.parse(raw))
        } catch {
          // Bad JSON / blocked storage falls back to the default position.
        }
      }
      return normalizeAttentionPosition(ATTENTION_DEFAULT_POSITION)
    }

    function writeAttentionPosition(position) {
      const normalized = normalizeAttentionPosition(position)
      const storage = attentionStorage()
      if (!storage || typeof storage.setItem !== 'function') return false
      try {
        storage.setItem(ATTENTION_POSITION_KEY, JSON.stringify(normalized))
        return true
      } catch {
        return false
      }
    }

    function normalizeAttentionPositionMode(value) {
      return value === 'free' ? 'free' : 'fixed'
    }

    function readAttentionPositionMode() {
      const storage = attentionStorage()
      if (storage && typeof storage.getItem === 'function') {
        try {
          const raw = storage.getItem(ATTENTION_POSITION_MODE_KEY)
          if (raw === 'fixed' || raw === 'free') return raw
        } catch {
          // Blocked storage falls back to the default fixed mode.
        }
      }
      return 'fixed'
    }

    function writeAttentionPositionMode(value) {
      const next = normalizeAttentionPositionMode(value)
      const storage = attentionStorage()
      if (!storage || typeof storage.setItem !== 'function') return false
      try {
        storage.setItem(ATTENTION_POSITION_MODE_KEY, next)
        return true
      } catch {
        return false
      }
    }

    function getAttentionPositionMode() {
      if (attentionPositionModeStore.mode === 'fixed' || attentionPositionModeStore.mode === 'free') {
        return attentionPositionModeStore.mode
      }
      const mode = readAttentionPositionMode()
      attentionPositionModeStore.mode = mode
      return mode
    }

    function subscribeAttentionPositionMode(listener) {
      if (typeof listener !== 'function') return function () {}
      attentionPositionModeStore.listeners.add(listener)
      return function () { attentionPositionModeStore.listeners.delete(listener) }
    }

    function setAttentionPositionMode(value) {
      const next = normalizeAttentionPositionMode(value)
      const previous = getAttentionPositionMode()
      attentionPositionModeStore.mode = next
      writeAttentionPositionMode(next)
      if (previous === next) return
      for (const listener of Array.from(attentionPositionModeStore.listeners)) {
        try { listener(next) } catch { /* settings listener failures must not break the overlay */ }
      }
    }

    function normalizeAttentionExcludedWorkspaces(value) {
      const list = Array.isArray(value) ? value : []
      const seen = new Set()
      const normalized = []
      for (const entry of list) {
        if (typeof entry !== 'string') continue
        const id = entry.trim()
        if (!id || seen.has(id)) continue
        seen.add(id)
        normalized.push(id)
      }
      return normalized
    }

    function readAttentionExcludedWorkspaces() {
      const storage = attentionStorage()
      if (storage && typeof storage.getItem === 'function') {
        try {
          const raw = storage.getItem(ATTENTION_EXCLUDED_WORKSPACES_KEY)
          if (typeof raw === 'string' && raw.trim().length > 0) {
            return normalizeAttentionExcludedWorkspaces(JSON.parse(raw))
          }
        } catch {
          // Bad JSON / blocked storage falls back to excluding nothing.
        }
      }
      return []
    }

    function writeAttentionExcludedWorkspaces(value) {
      const normalized = normalizeAttentionExcludedWorkspaces(value)
      const storage = attentionStorage()
      if (!storage || typeof storage.setItem !== 'function') return false
      try {
        storage.setItem(ATTENTION_EXCLUDED_WORKSPACES_KEY, JSON.stringify(normalized))
        return true
      } catch {
        return false
      }
    }

    function getAttentionExcludedWorkspaces() {
      if (!Array.isArray(attentionExcludedWorkspacesStore.ids)) {
        attentionExcludedWorkspacesStore.ids = readAttentionExcludedWorkspaces()
      }
      return attentionExcludedWorkspacesStore.ids.slice()
    }

    function subscribeAttentionExcludedWorkspaces(listener) {
      if (typeof listener !== 'function') return function () {}
      attentionExcludedWorkspacesStore.listeners.add(listener)
      return function () { attentionExcludedWorkspacesStore.listeners.delete(listener) }
    }

    function setAttentionExcludedWorkspaces(value) {
      const next = normalizeAttentionExcludedWorkspaces(value)
      const previous = getAttentionExcludedWorkspaces()
      const changed = previous.length !== next.length || previous.some(function (id, index) { return id !== next[index] })
      attentionExcludedWorkspacesStore.ids = next
      writeAttentionExcludedWorkspaces(next)
      if (!changed) return next.slice()
      for (const listener of Array.from(attentionExcludedWorkspacesStore.listeners)) {
        try { listener(next.slice()) } catch { /* settings listener failures must not break the overlay */ }
      }
      return next.slice()
    }

    function attentionNormalizeWorkspacePath(value) {
      const raw = attentionText(value).replace(/\\/g, '/')
      if (!raw) return ''
      return raw.replace(/\/+$/, '') || raw
    }

    function attentionFolderPath(value) {
      const raw = attentionText(value)
      if (!raw) return ''
      const windows = /^[A-Za-z]:[/\\]/.test(raw) || raw.startsWith('\\\\')
      return (windows ? raw.replace(/\\/g, '/') : raw).replace(/\/+$/, '')
    }

    /**
     * Mirror DSH's workspace tree: nest each workspace under its nearest
     * registered ancestor directory. WorkspaceView has no parent field; the
     * hierarchy is derived from canonical paths. Returns the depth-first rows
     * used by the settings dropdown plus id-based parent/children maps.
     */
    function attentionWorkspaceOutline(workspaces) {
      const list = []
      const seenIds = new Set()
      for (const workspace of Array.isArray(workspaces) ? workspaces : []) {
        if (!workspace || typeof workspace !== 'object') continue
        const workspaceId = attentionText(workspace.workspaceId)
        if (!workspaceId || seenIds.has(workspaceId)) continue
        seenIds.add(workspaceId)
        list.push({
          workspace,
          workspaceId,
          path: attentionFolderPath(workspace.path),
          hasPath: Boolean(attentionText(workspace.path)),
        })
      }
      const pathOwners = new Map()
      for (const node of list) {
        if (node.hasPath) pathOwners.set(node.path, node.workspaceId)
      }
      const parentById = new Map()
      const childrenById = new Map()
      const workspaceById = new Map()
      for (const node of list) {
        workspaceById.set(node.workspaceId, node.workspace)
        let parentId
        if (node.hasPath) {
          let ownerPath
          let ownerLength = -1
          for (const candidate of list) {
            if (!candidate.hasPath) continue
            if (candidate.path === node.path) continue
            if (candidate.path.length <= ownerLength) continue
            if (!node.path.startsWith(candidate.path + '/')) continue
            ownerPath = candidate.path
            ownerLength = candidate.path.length
          }
          if (ownerPath !== undefined) parentId = pathOwners.get(ownerPath)
        }
        parentById.set(node.workspaceId, parentId)
        if (parentId !== undefined) {
          const siblings = childrenById.get(parentId)
          if (siblings) siblings.push(node.workspaceId)
          else childrenById.set(parentId, [node.workspaceId])
        }
      }
      const entries = []
      const visit = function (workspaceId, depth) {
        entries.push({
          workspace: workspaceById.get(workspaceId),
          workspaceId,
          depth,
          parentId: parentById.get(workspaceId),
        })
        for (const childId of childrenById.get(workspaceId) || []) visit(childId, depth + 1)
      }
      for (const node of list) {
        if (parentById.get(node.workspaceId) === undefined) visit(node.workspaceId, 0)
      }
      return { entries, parentById, childrenById }
    }

    /**
     * Expand explicit excluded ids to every descendant workspace in the current
     * tree, so excluding a parent covers its whole subtree (including children
     * registered later).
     */
    function attentionExcludedWorkspaceSet(excludedWorkspaces, workspaces) {
      const excluded = new Set(normalizeAttentionExcludedWorkspaces(excludedWorkspaces))
      if (excluded.size === 0) return excluded
      const outline = attentionWorkspaceOutline(workspaces)
      for (const entry of outline.entries) {
        if (excluded.has(entry.workspaceId)) continue
        let parentId = entry.parentId
        while (parentId !== undefined) {
          if (excluded.has(parentId)) {
            excluded.add(entry.workspaceId)
            break
          }
          parentId = outline.parentById.get(parentId)
        }
      }
      return excluded
    }

    function attentionIsSessionExcludedBySet(sessionId, session, excluded, workspaces) {
      if (!excluded || excluded.size === 0) return false
      const sessionCwd = session ? attentionNormalizeWorkspacePath(session.cwd || session.workspacePath) : ''
      for (const workspace of Array.isArray(workspaces) ? workspaces : []) {
        if (!workspace || typeof workspace !== 'object') continue
        const workspaceId = attentionText(workspace.workspaceId)
        if (!workspaceId || !excluded.has(workspaceId)) continue
        if (sessionId && Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(sessionId)) return true
        if (sessionCwd && attentionNormalizeWorkspacePath(workspace.path) === sessionCwd) return true
      }
      return false
    }

    function isAttentionSessionInExcludedWorkspace(sessionId, session, excludedWorkspaces, workspaces) {
      if (!Array.isArray(excludedWorkspaces) || excludedWorkspaces.length === 0) return false
      return attentionIsSessionExcludedBySet(
        sessionId,
        session,
        attentionExcludedWorkspaceSet(excludedWorkspaces, workspaces),
        workspaces,
      )
    }

    /**
     * Toggle one workspace for the tree dropdown. Checking a parent replaces
     * any child selections with the parent (whole subtree); unchecking it
     * clears the whole subtree. A child already excluded by an ancestor is
     * inherited and cannot be toggled separately.
     */
    function attentionToggleExcludedWorkspace(excludedWorkspaces, workspaceId, workspaces) {
      const current = normalizeAttentionExcludedWorkspaces(excludedWorkspaces)
      const id = attentionText(workspaceId)
      if (!id) return current
      const outline = attentionWorkspaceOutline(workspaces)
      if (!outline.parentById.has(id)) return current
      let parentId = outline.parentById.get(id)
      while (parentId !== undefined) {
        if (current.indexOf(parentId) >= 0) return current
        parentId = outline.parentById.get(parentId)
      }
      const subtree = new Set()
      const collect = function (currentId) {
        subtree.add(currentId)
        for (const childId of outline.childrenById.get(currentId) || []) collect(childId)
      }
      collect(id)
      const next = current.filter(function (entry) { return !subtree.has(entry) })
      if (current.indexOf(id) < 0) next.push(id)
      return normalizeAttentionExcludedWorkspaces(next)
    }

    function normalizeAttentionVisible(value) {
      return value !== false
    }

    function readAttentionVisible() {
      const storage = attentionStorage()
      if (storage && typeof storage.getItem === 'function') {
        try {
          const raw = storage.getItem(ATTENTION_VISIBLE_KEY)
          if (raw === 'false') return false
          if (raw === 'true') return true
        } catch {
          // Blocked storage falls back to showing the light.
        }
      }
      return true
    }

    function writeAttentionVisible(value) {
      const normalized = normalizeAttentionVisible(value)
      const storage = attentionStorage()
      if (!storage || typeof storage.setItem !== 'function') return false
      try {
        storage.setItem(ATTENTION_VISIBLE_KEY, normalized ? 'true' : 'false')
        return true
      } catch {
        return false
      }
    }

    function getAttentionVisible() {
      if (typeof attentionVisibleStore.visible !== 'boolean') {
        attentionVisibleStore.visible = readAttentionVisible()
      }
      return attentionVisibleStore.visible
    }

    function subscribeAttentionVisible(listener) {
      if (typeof listener !== 'function') return function () {}
      attentionVisibleStore.listeners.add(listener)
      return function () { attentionVisibleStore.listeners.delete(listener) }
    }

    function setAttentionVisible(value) {
      const next = normalizeAttentionVisible(value)
      const previous = getAttentionVisible()
      attentionVisibleStore.visible = next
      writeAttentionVisible(next)
      if (previous === next) return
      for (const listener of Array.from(attentionVisibleStore.listeners)) {
        try { listener(next) } catch { /* settings listener failures must not break the overlay */ }
      }
    }

    // Position mode "fixed": inside the top-right corner of the conversation
    // window, 10px from its top and right edges. The same anchor is used for
    // the notice pill and the expanded list: both grow leftwards/downwards
    // from that top-right boundary instead of moving the breathing light.
    function measureFixedConversationPosition(viewport) {
      const width = Math.max(0, attentionNumber(viewport && viewport.width, 0))
      const height = Math.max(0, attentionNumber(viewport && viewport.height, 0))
      let rect = null
      try {
        if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
          const node = document.querySelector('[data-conversation-content]')
          if (node && typeof node.getBoundingClientRect === 'function') {
            const box = node.getBoundingClientRect()
            if (box && box.width > 0 && box.height > 0) rect = box
          }
        }
      } catch { rect = null }
      const bounds = rect ? {
        left: attentionNumber(rect.left, 0),
        top: attentionNumber(rect.top, 0),
        width: attentionNumber(rect.width, 0),
        height: attentionNumber(rect.height, 0),
      } : { left: 0, top: 0, width, height }
      const rightLimit = Math.max(ATTENTION_FIXED_INSET + ATTENTION_ORB_SIZE, width - ATTENTION_FIXED_INSET)
      const anchorRight = attentionClamp(
        rect ? bounds.left + bounds.width - ATTENTION_FIXED_INSET : width - ATTENTION_FIXED_INSET,
        ATTENTION_FIXED_INSET + ATTENTION_ORB_SIZE,
        rightLimit,
      )
      const anchorTop = attentionClamp(
        rect ? bounds.top + ATTENTION_FIXED_INSET : ATTENTION_FIXED_INSET,
        ATTENTION_FIXED_INSET,
        Math.max(ATTENTION_FIXED_INSET, height - ATTENTION_FIXED_INSET - ATTENTION_ORB_SIZE),
      )
      return {
        available: true,
        conversation: Boolean(rect),
        left: anchorRight - ATTENTION_ORB_SIZE,
        top: anchorTop,
        right: Math.max(0, width - anchorRight),
        bounds,
      }
    }

    function attentionNoticeWidth(text) {
      const value = typeof text === 'string' ? text : ''
      let width = 0
      for (const character of value) {
        width += character.codePointAt(0) > 0xff ? 12 : 6.8
      }
      return Math.min(
        ATTENTION_NOTICE_MAX_WIDTH,
        Math.max(ATTENTION_NOTICE_MIN_WIDTH, Math.ceil(width) + 28),
      )
    }

    function attentionViewportSize() {
      let width = 0
      let height = 0
      try {
        if (typeof window !== 'undefined') {
          const visualViewport = window.visualViewport
          const visualWidth = visualViewport ? Number(visualViewport.width) : NaN
          const visualHeight = visualViewport ? Number(visualViewport.height) : NaN
          width = Number.isFinite(visualWidth) && visualWidth > 0 ? visualWidth : Number(window.innerWidth)
          height = Number.isFinite(visualHeight) && visualHeight > 0 ? visualHeight : Number(window.innerHeight)
        }
      } catch {
        width = 0
        height = 0
      }
      return {
        width: Number.isFinite(width) && width > 0 ? width : 0,
        height: Number.isFinite(height) && height > 0 ? height : 0,
      }
    }

    function attentionPositionToPixels(position, viewport) {
      const normalized = normalizeAttentionPosition(position)
      const width = Math.max(0, attentionNumber(viewport && viewport.width, 0))
      const height = Math.max(0, attentionNumber(viewport && viewport.height, 0))
      const maxX = Math.max(0, width - ATTENTION_ORB_SIZE - 2 * ATTENTION_MARGIN)
      const maxY = Math.max(0, height - ATTENTION_ORB_SIZE - 2 * ATTENTION_MARGIN)
      return {
        left: ATTENTION_MARGIN + normalized.fx * maxX,
        top: ATTENTION_MARGIN + normalized.fy * maxY,
      }
    }

    function attentionPixelsToPosition(pixels, viewport) {
      const width = Math.max(0, attentionNumber(viewport && viewport.width, 0))
      const height = Math.max(0, attentionNumber(viewport && viewport.height, 0))
      const maxX = Math.max(0, width - ATTENTION_ORB_SIZE - 2 * ATTENTION_MARGIN)
      const maxY = Math.max(0, height - ATTENTION_ORB_SIZE - 2 * ATTENTION_MARGIN)
      const left = attentionNumber(pixels && pixels.left, ATTENTION_MARGIN)
      const top = attentionNumber(pixels && pixels.top, ATTENTION_MARGIN)
      return {
        fx: maxX > 0 ? attentionClamp((left - ATTENTION_MARGIN) / maxX, 0, 1) : 0,
        fy: maxY > 0 ? attentionClamp((top - ATTENTION_MARGIN) / maxY, 0, 1) : 0,
      }
    }

    function clampAttentionPixels(pixels, viewport) {
      const width = Math.max(0, attentionNumber(viewport && viewport.width, 0))
      const height = Math.max(0, attentionNumber(viewport && viewport.height, 0))
      const maxLeft = Math.max(ATTENTION_MARGIN, width - ATTENTION_ORB_SIZE - ATTENTION_MARGIN)
      const maxTop = Math.max(ATTENTION_MARGIN, height - ATTENTION_ORB_SIZE - ATTENTION_MARGIN)
      return {
        left: attentionClamp(pixels && pixels.left, ATTENTION_MARGIN, maxLeft),
        top: attentionClamp(pixels && pixels.top, ATTENTION_MARGIN, maxTop),
      }
    }

    function resolveAttentionPlacement(coords, viewport, panelSize) {
      const width = Math.max(0, attentionNumber(viewport && viewport.width, 0))
      const height = Math.max(0, attentionNumber(viewport && viewport.height, 0))
      const orbLeft = attentionNumber(coords && coords.left, ATTENTION_MARGIN)
      const orbTop = attentionNumber(coords && coords.top, ATTENTION_MARGIN)
      const maxPanelWidth = Math.max(0, width - 2 * ATTENTION_MARGIN)
      const maxPanelHeight = Math.max(0, height - 2 * ATTENTION_MARGIN)
      const panelWidth = Math.min(
        attentionNumber(panelSize && panelSize.width, ATTENTION_PANEL_MAX_WIDTH),
        ATTENTION_PANEL_MAX_WIDTH,
        maxPanelWidth,
      )
      const panelHeight = Math.min(
        Math.max(0, attentionNumber(panelSize && panelSize.height, ATTENTION_ROW_HEIGHT + ATTENTION_PANEL_PADDING * 2)),
        ATTENTION_PANEL_MAX_HEIGHT,
        maxPanelHeight,
      )
      const maxLeft = Math.max(ATTENTION_MARGIN, width - ATTENTION_MARGIN - panelWidth)
      const maxTop = Math.max(ATTENTION_MARGIN, height - ATTENTION_MARGIN - panelHeight)
      let left
      let align
      if (orbLeft + panelWidth <= width - ATTENTION_MARGIN) {
        left = orbLeft
        align = 'right'
      } else if (orbLeft + ATTENTION_ORB_SIZE - panelWidth >= ATTENTION_MARGIN) {
        left = orbLeft + ATTENTION_ORB_SIZE - panelWidth
        align = 'left'
      } else {
        left = attentionClamp(orbLeft, ATTENTION_MARGIN, maxLeft)
        align = orbLeft + ATTENTION_ORB_SIZE / 2 <= width / 2 ? 'right' : 'left'
      }
      let top
      let placement
      if (orbTop + panelHeight <= height - ATTENTION_MARGIN) {
        top = orbTop
        placement = 'down'
      } else if (orbTop + ATTENTION_ORB_SIZE - panelHeight >= ATTENTION_MARGIN) {
        top = orbTop + ATTENTION_ORB_SIZE - panelHeight
        placement = 'up'
      } else {
        top = attentionClamp(orbTop, ATTENTION_MARGIN, maxTop)
        placement = orbTop + ATTENTION_ORB_SIZE / 2 <= height / 2 ? 'down' : 'up'
      }
      return {
        left: attentionClamp(left, ATTENTION_MARGIN, maxLeft),
        top: attentionClamp(top, ATTENTION_MARGIN, maxTop),
        width: panelWidth,
        height: panelHeight,
        maxHeight: maxPanelHeight,
        placement,
        align,
      }
    }

    function attentionText(value) {
      return typeof value === 'string' ? value.trim() : ''
    }

    function attentionTruncate(value, maxUnits) {
      const text = typeof value === 'string' ? value : ''
      if (text.length <= maxUnits) return text
      let out = text.slice(0, Math.max(0, maxUnits))
      if (out.length > 0) {
        const last = out.charCodeAt(out.length - 1)
        if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1)
      }
      return out
    }

    function attentionBasename(value) {
      const text = attentionText(value)
      if (text.length === 0) return ''
      const parts = text.split(/[\\/]+/).filter(Boolean)
      return parts.length > 0 ? parts[parts.length - 1] : ''
    }

    function attentionSessionById(sessions, sessionId) {
      const byId = sessions && sessions.byId
      if (!byId || typeof byId !== 'object') return null
      if (typeof byId.get === 'function') return byId.get(sessionId) || null
      try {
        return byId[sessionId] || null
      } catch {
        return null
      }
    }

    /**
     * Turn DSH's per-session pendingInteraction snapshot into the small list
     * shown by the overlay. Pure: callers may pass plain Maps/objects in tests.
     */
    function collectAttentionItems(statuses, sessions, excludedWorkspaces, workspaces) {
      const collected = []
      if (!statuses || typeof statuses.forEach !== 'function') return collected
      const excludedWorkspaceSet = attentionExcludedWorkspaceSet(excludedWorkspaces, workspaces)
      statuses.forEach(function (status, mapSessionId) {
        if (!status || typeof status !== 'object') return
        const interaction = status.pendingInteraction
        let kind = ''
        let title = ''
        let key = ''
        if (interaction && typeof interaction === 'object' && !interaction.review
          && interaction.readOnly !== true && interaction.readonly !== true) {
          const rawKind = typeof interaction.kind === 'string' ? interaction.kind : ''
          kind = 'other'
          if (rawKind === 'approval') kind = 'approval'
          else if (rawKind === 'plan-review' || rawKind === 'planReview') kind = 'planReview'
          else if (rawKind === 'question') kind = 'question'
          if (kind === 'approval') {
            title = attentionText(interaction.toolName)
          } else if (kind === 'question') {
            const questions = Array.isArray(interaction.questions) ? interaction.questions : []
            const first = questions[0] || null
            title = attentionText(first && first.header)
              || attentionText(first && first.question)
              || attentionText(interaction.header)
              || attentionText(interaction.question)
          }
          key = attentionText(interaction.key)
        } else if (status.running === true) {
          kind = 'running'
        } else if (status.completionUnread === true) {
          // DSH's host-confirmed completion reminder: finished but not read.
          // It is softer than a human-action request (no notice pill), but it
          // still needs a small unread dot and a row in the task list once the
          // session catalog can attribute it to a main Agent.
          kind = 'completed'
        }
        if (!kind) return
        const sessionId = attentionText(interaction && interaction.sessionId)
          || (mapSessionId === undefined ? '' : String(mapSessionId))
        if (!sessionId) return
        const session = attentionSessionById(sessions, sessionId)
          || attentionSessionById(sessions, mapSessionId)
        // Reminders are only for main Agents. Subagent activity stays inside
        // its parent session and never becomes a separate row on this light.
        if (session && session.origin === 'subagent') return
        // Reading records can arrive before the session catalog and carry no
        // origin of their own. Until a catalog row proves the completion is a
        // main Agent's, counting it would flash subagent completions as unread.
        if (kind === 'completed' && !session) return
        if (attentionIsSessionExcludedBySet(sessionId, session, excludedWorkspaceSet, workspaces)) return
        const cwd = session && (attentionText(session.cwd) || attentionText(session.workspacePath))
        const sessionTitle = (session && (attentionText(session.displayTitle) || attentionText(session.title)))
          || attentionBasename(cwd)
          || sessionId.slice(0, 8)
        const workspaceName = attentionBasename(cwd)
          || (session && attentionText(session.workspaceName))
          || ''
        collected.push({
          key: key || sessionId + ':' + kind,
          sessionId,
          kind,
          title: title ? attentionTruncate(title, 72) : '',
          kindLabelKey: 'attention.' + kind,
          sessionTitle,
          workspaceName,
        })
      })
      const seen = new Set()
      const unique = collected.filter(function (item) {
        if (seen.has(item.key)) return false
        seen.add(item.key)
        return true
      })
      unique.sort(function (a, b) {
        const ai = ATTENTION_KIND_ORDER.indexOf(a.kind)
        const bi = ATTENTION_KIND_ORDER.indexOf(b.kind)
        if (ai !== bi) return ai - bi
        if (a.sessionTitle !== b.sessionTitle) return a.sessionTitle < b.sessionTitle ? -1 : 1
        return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
      })
      return unique
    }

    function attentionFormat(t, key, values) {
      const template = typeof t === 'function' ? t(key) : key
      const text = typeof template === 'string' ? template : String(template)
      return text.replace(/\{(\w+)\}/g, function (match, name) {
        return values && Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
      })
    }

    function fallbackText(key) {
      const language = typeof navigator !== 'undefined' && /^zh/i.test(navigator.language || '') ? 'zh' : 'en'
      const dict = DICTS[language] || DICTS.en
      return dict[key] !== undefined ? dict[key] : (DICTS.en[key] !== undefined ? DICTS.en[key] : key)
    }


    const OVERLAY_CSS = [
      ".dsh-attention-light-root{position:fixed;inset:0;pointer-events:none;z-index:30;font:inherit}",
      ".dsh-attention-light-backdrop{position:absolute;inset:0;z-index:1;pointer-events:auto;background:transparent;-webkit-app-region:no-drag;app-region:no-drag}",
      ".dsh-attention-light-orb{position:absolute;z-index:2;box-sizing:border-box;width:18px;height:18px;padding:7px;border:0;border-radius:50%;display:block;overflow:hidden;pointer-events:auto;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;background:rgba(18,22,30,0.58);color:#F5F7FA;font:inherit;box-shadow:inset 0 0 0 0.5px rgba(255,255,255,0.14),0 1px 4px rgba(0,0,0,0.22);backdrop-filter:blur(10px) saturate(1.08);-webkit-backdrop-filter:blur(10px) saturate(1.08);transform-origin:center center;transition:left 340ms cubic-bezier(0.34,1.42,0.64,1),top 340ms cubic-bezier(0.34,1.42,0.64,1),width 340ms cubic-bezier(0.34,1.42,0.64,1),height 340ms cubic-bezier(0.34,1.42,0.64,1),border-radius 340ms cubic-bezier(0.34,1.42,0.64,1),box-shadow 300ms ease,background-color 300ms ease;will-change:left,top,width,height;--dsh-attention-light-face:linear-gradient(150deg,#E8C685,#C99A4E);-webkit-app-region:no-drag;app-region:no-drag}",
      ".dsh-attention-light-unread-badge{position:absolute;top:-3px;right:0px;color:#A7E8F8;font-size:11px;line-height:1;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:0;text-shadow:0 1px 3px rgba(4,25,35,0.9),0 0 6px rgba(91,193,232,0.45);pointer-events:none;opacity:0;z-index:4;animation:dsh-attention-light-breathe 2.8s ease-in-out infinite;transform:scale(1);transition:opacity 180ms ease,transform 220ms ease}",
      ".dsh-attention-light-orb[data-kind=idle] .dsh-attention-light-unread-badge{animation:none;transform:scale(0.85)}",
      ".dsh-attention-light-orb[data-unread-badge=true] .dsh-attention-light-unread-badge{opacity:1}",
      ".dsh-attention-light-orb[data-expanded=true] .dsh-attention-light-unread-badge{opacity:0}",
      ".dsh-attention-light-orb[data-position-mode=fixed]{transition:right 340ms cubic-bezier(0.34,1.42,0.64,1),top 340ms cubic-bezier(0.34,1.42,0.64,1),width 340ms cubic-bezier(0.34,1.42,0.64,1),height 340ms cubic-bezier(0.34,1.42,0.64,1),border-radius 340ms cubic-bezier(0.34,1.42,0.64,1),box-shadow 300ms ease,background-color 300ms ease}",
      ".dsh-attention-light-orb[data-expanded=false]{overflow:visible}",
      ".dsh-attention-light-orb:active{cursor:grabbing}",
      ".dsh-attention-light-orb[data-dragging=true]{transition:none;cursor:grabbing}",
      ".dsh-attention-light-orb.dsh-attention-light-island:active{cursor:default}",
      ".dsh-attention-light-orb[data-kind=question]{--dsh-attention-light-face:linear-gradient(150deg,#9DC4EF,#6E99D0)}",
      ".dsh-attention-light-orb[data-kind=planReview]{--dsh-attention-light-face:linear-gradient(150deg,#C7B2EA,#9A7FC9)}",
      ".dsh-attention-light-orb[data-kind=other]{--dsh-attention-light-face:linear-gradient(150deg,#B1BAC7,#8793A3)}",
      ".dsh-attention-light-orb[data-kind=running]{--dsh-attention-light-face:linear-gradient(150deg,#8FD9C7,#57B3A0)}",
      ".dsh-attention-light-orb[data-kind=mixed]{--dsh-attention-light-face:conic-gradient(from 220deg,#E2C284 0deg 120deg,#97BCE8 120deg 240deg,#BBA3E4 240deg 360deg)}",
      ".dsh-attention-light-orb[data-kind=completed]{--dsh-attention-light-face:linear-gradient(150deg,#9BD5E8,#619FB8)}",
      ".dsh-attention-light-orb[data-kind=idle]{--dsh-attention-light-face:linear-gradient(150deg,#8C929B,#616873)}",
      ".dsh-attention-light-orb-face{position:absolute;inset:0;border-radius:inherit;background:var(--dsh-attention-light-face,#E8C685);pointer-events:none;opacity:0.92;box-shadow:inset 0 1px 0 rgba(255,255,255,0.20),inset 0 -1px 0 rgba(0,0,0,0.10);transform:scale(1);transition:opacity 180ms ease,filter 220ms ease,transform 220ms ease;animation:dsh-attention-light-breathe 2.8s ease-in-out infinite}",
      ".dsh-attention-light-orb[data-kind=idle] .dsh-attention-light-orb-face{opacity:0.86;animation:none;transform:scale(0.85)}",
      ".dsh-attention-light-orb[data-expanded=false][data-notice=false][data-kind=idle]:hover .dsh-attention-light-orb-face{opacity:1;filter:brightness(1.08)}",
      ".dsh-attention-light-orb[data-expanded=false][data-notice=false]:hover .dsh-attention-light-orb-face{filter:brightness(1.08);opacity:1}",
      ".dsh-attention-light-orb:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4d6bfe);outline-offset:3px}",
      ".dsh-attention-light-island{border-radius:18px;cursor:default;background-color:rgba(22,24,32,0.62);background-image:linear-gradient(135deg,rgba(255,255,255,0.08),rgba(255,255,255,0) 45%);backdrop-filter:blur(22px) saturate(1.35);-webkit-backdrop-filter:blur(22px) saturate(1.35);box-shadow:inset 0 1px 0 rgba(255,255,255,0.16),inset 0 0 0 1px rgba(255,255,255,0.12),0 16px 40px rgba(0,0,0,0.35);-webkit-app-region:no-drag;app-region:no-drag}",
      ".dsh-attention-light-island:focus,.dsh-attention-light-island:focus-visible{outline:none}",
      ".dsh-attention-light-orb[data-expanded=true] .dsh-attention-light-orb-face,.dsh-attention-light-orb[data-notice=true] .dsh-attention-light-orb-face,.dsh-attention-light-orb.dsh-attention-light-island .dsh-attention-light-orb-face{opacity:0;transition:opacity 180ms ease}",
      ".dsh-attention-light-sheen{position:absolute;inset:0;border-radius:inherit;padding:1px;background-image:linear-gradient(115deg,transparent 0%,transparent 32%,rgba(190,225,255,0.08) 42%,rgba(190,225,255,0.34) 50%,rgba(190,225,255,0.08) 58%,transparent 68%,transparent 100%);background-size:260% 100%;background-position:130% 0;background-repeat:no-repeat;pointer-events:none;z-index:3;opacity:0;transition:opacity 220ms ease;animation:dsh-attention-light-border-sheen 4s ease-in-out infinite;-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);mask-composite:exclude}",
      ".dsh-attention-light-orb[data-expanded=true] .dsh-attention-light-sheen,.dsh-attention-light-orb[data-notice=true] .dsh-attention-light-sheen{opacity:1}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-sheen{background-image:linear-gradient(115deg,transparent 0%,transparent 32%,rgba(48,96,132,0.04) 42%,rgba(48,96,132,0.26) 50%,rgba(48,96,132,0.04) 58%,transparent 68%,transparent 100%)}",
      ".dsh-attention-light-orb[data-notice=true]{border-radius:18px;cursor:pointer;background-color:rgba(22,24,32,0.68);background-image:linear-gradient(135deg,rgba(255,255,255,0.08),rgba(255,255,255,0) 45%);backdrop-filter:blur(18px) saturate(1.3);-webkit-backdrop-filter:blur(18px) saturate(1.3);box-shadow:inset 0 1px 0 rgba(255,255,255,0.16),inset 0 0 0 1px rgba(255,255,255,0.12),0 10px 28px rgba(0,0,0,0.32)}",
      ".dsh-attention-light-notice-text{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:0 12px;pointer-events:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#F4F6FA;font-size:12px;line-height:1.25;font-weight:600;letter-spacing:0.01em;opacity:0;transform:translateY(2px);transition:opacity 180ms ease,transform 200ms ease}",
      ".dsh-attention-light-orb[data-notice=true] .dsh-attention-light-notice-text{opacity:1;transform:none;transition:opacity 180ms ease,transform 220ms ease}",
      ".dsh-attention-light-content{position:relative;box-sizing:border-box;display:flex;flex-direction:column;width:100%;height:100%;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;scrollbar-width:none;-ms-overflow-style:none;opacity:0;transform:translateY(2px);pointer-events:none;transition:opacity 180ms ease,transform 200ms ease}",
      ".dsh-attention-light-orb[data-expanded=true] .dsh-attention-light-content{opacity:1;transform:none;pointer-events:auto;transition:opacity 180ms ease,transform 220ms ease}",
      ".dsh-attention-light-orb[data-expanded=true] .dsh-attention-light-item{pointer-events:auto}",
      ".dsh-attention-light-content::-webkit-scrollbar{display:none;width:0;height:0}",
      ".dsh-attention-light-item{box-sizing:border-box;display:flex;align-items:center;gap:8px;width:100%;height:60px;min-height:60px;padding:4px 8px;border:0;border-radius:12px;background:transparent;color:#F5F7FA;font:inherit;text-align:left;cursor:pointer;pointer-events:none;flex:none;-webkit-app-region:no-drag;app-region:no-drag}",
      ".dsh-attention-light-empty{box-sizing:border-box;display:flex;align-items:center;justify-content:center;width:100%;height:60px;padding:0 12px;color:#B9C0D0;font-size:12.5px;line-height:1.5;text-align:center}",
      ".dsh-attention-light-item:hover,.dsh-attention-light-item:focus-visible{background:rgba(255,255,255,0.1)}",
      ".dsh-attention-light-item:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4d6bfe);outline-offset:-2px}",
      ".dsh-attention-light-dot{flex:none;align-self:center;width:8px;height:8px;border-radius:50%;background:#F59E0B}",
      ".dsh-attention-light-item[data-kind=question] .dsh-attention-light-dot{background:#3B82F6}",
      ".dsh-attention-light-item[data-kind=planReview] .dsh-attention-light-dot{background:#A855F7}",
      ".dsh-attention-light-item[data-kind=other] .dsh-attention-light-dot{background:#9CA3AF}",
      ".dsh-attention-light-item[data-kind=completed] .dsh-attention-light-dot{background:#6ECDE8}",
      ".dsh-attention-light-item[data-kind=running] .dsh-attention-light-dot{background:#10B981}",
      ".dsh-attention-light-item-text{display:flex;flex-direction:column;justify-content:center;align-self:center;gap:2px;min-width:0;flex:1;overflow:hidden}",
      ".dsh-attention-light-item-top{display:flex;align-items:center;gap:6px;min-width:0;width:100%}",
      ".dsh-attention-light-workspace{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:100%;padding:1px 6px;border-radius:6px;background:rgba(255,255,255,0.10);border:0.5px solid rgba(255,255,255,0.14);color:#F3F5FA;font-size:10.5px;line-height:1.35;font-weight:600;flex:0 1 auto;overflow:hidden}",
      ".dsh-attention-light-workspace-icon{position:relative;flex:none;width:10px;height:8px;border-radius:2px;background:currentColor;opacity:0.6;margin-top:1px}",
      ".dsh-attention-light-workspace-icon::before{content:'';position:absolute;left:1px;top:-2px;width:5px;height:3px;border-radius:2px 2px 0 0;background:currentColor}",
      ".dsh-attention-light-workspace-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".dsh-attention-light-kind{flex:none;display:inline-flex;align-items:center;justify-content:center;align-self:center;height:18px;padding:0 2px;border-radius:6px;font-size:10px;line-height:1;color:#C4CAD8;white-space:nowrap;text-align:center}",
      ".dsh-attention-light-item[data-kind=approval] .dsh-attention-light-kind{color:#F2C879}",
      ".dsh-attention-light-item[data-kind=question] .dsh-attention-light-kind{color:#A9C8FF}",
      ".dsh-attention-light-item[data-kind=planReview] .dsh-attention-light-kind{color:#D0B8FF}",
      ".dsh-attention-light-item[data-kind=completed] .dsh-attention-light-kind{color:#9ADCF1}",
      ".dsh-attention-light-item[data-kind=running] .dsh-attention-light-kind{color:#8EE0C7}",
      ".dsh-attention-light-session{display:block;font-size:12.5px;line-height:1.3;font-weight:600;color:#F4F6FA;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".dsh-attention-light-open{flex:none;display:inline-flex;align-items:center;justify-content:center;align-self:center;width:18px;height:18px;padding:0;line-height:0;color:#8F98AA;white-space:nowrap}",
      ".dsh-attention-light-chevron{display:block;width:10px;height:10px}",
      ".dsh-attention-light-item:hover .dsh-attention-light-open,.dsh-attention-light-item:focus-visible .dsh-attention-light-open{color:#F5F7FA}",
      ".dsh-attention-light-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}",
      "@media (max-width:480px),(pointer:coarse){.dsh-attention-light-orb[data-expanded=false]::after{content:'';position:absolute;inset:-12px;border-radius:50%}}",
      "@keyframes dsh-attention-light-breathe{0%,100%{transform:scale(0.85)}50%{transform:scale(1)}}",
      "@keyframes dsh-attention-light-border-sheen{0%,14%{background-position:130% 0}72%,100%{background-position:-30% 0}}",
    ].join('')
    const SETTINGS_CSS = [
      ".dsh-attention-light-settings{box-sizing:border-box;display:flex;flex-direction:column;gap:12px;width:100%;max-width:640px;min-width:0;color:var(--dsw-alias-label-primary,inherit);font-size:13px;line-height:1.55}",
      ".dsh-attention-light-settings-title{margin:0;font-size:16px;line-height:1.4;font-weight:600;color:var(--dsw-alias-label-primary,inherit)}",
      ".dsh-attention-light-settings-desc{margin:0;color:var(--dsw-alias-label-secondary,inherit)}",
      ".dsh-attention-light-settings-visibility{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 14px;border:0.5px solid var(--dsw-alias-border-l2,rgba(128,128,128,0.28));border-radius:12px;background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,0.06))}",
      ".dsh-attention-light-settings-visibility-text{display:flex;flex-direction:column;gap:2px;min-width:0}",
      ".dsh-attention-light-settings-visibility-title{font-size:13px;line-height:1.45;font-weight:600;color:var(--dsw-alias-label-primary,inherit)}",
      ".dsh-attention-light-settings-visibility-desc{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary,inherit)}",
      ".dsh-attention-light-settings-switch{position:relative;flex:none;width:36px;height:20px;padding:0;border:0.5px solid var(--dsw-alias-border-l2,rgba(128,128,128,0.3));border-radius:999px;background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,0.2));cursor:pointer;transition:background 0.15s ease}",
      ".dsh-attention-light-settings-switch[data-on=true]{background:var(--dsw-alias-button-primary-fill,#4d6bfe);border-color:transparent}",
      ".dsh-attention-light-settings-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4d6bfe);outline-offset:2px}",
      ".dsh-attention-light-settings-switch-knob{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-label-secondary,inherit);transition:transform 0.15s ease}",
      ".dsh-attention-light-settings-switch[data-on=true] .dsh-attention-light-settings-switch-knob{transform:translateX(16px);background:var(--dsw-alias-label-primary-foreground,#fff)}",
      ".dsh-attention-light-mode-group{display:flex;flex-direction:column;gap:8px}",
      ".dsh-attention-light-mode-option{box-sizing:border-box;display:flex;align-items:flex-start;gap:10px;width:100%;padding:12px 14px;border:0.5px solid var(--dsw-alias-border-l2,rgba(128,128,128,0.28));border-radius:12px;background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,0.06));color:var(--dsw-alias-label-primary,inherit);font:inherit;text-align:left;cursor:pointer}",
      ".dsh-attention-light-mode-option:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,0.12))}",
      ".dsh-attention-light-mode-option.is-selected{border-color:var(--dsw-alias-state-business-primary,#4d6bfe);box-shadow:0 0 0 1px var(--dsw-alias-state-business-primary,#4d6bfe)}",
      ".dsh-attention-light-mode-option:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4d6bfe);outline-offset:2px}",
      ".dsh-attention-light-mode-radio{box-sizing:border-box;flex:none;width:16px;height:16px;margin-top:2px;border:1.5px solid var(--dsw-alias-border-l2,rgba(128,128,128,0.5));border-radius:50%;background:transparent}",
      ".dsh-attention-light-mode-option.is-selected .dsh-attention-light-mode-radio{border-color:var(--dsw-alias-state-business-primary,#4d6bfe);background:radial-gradient(circle,var(--dsw-alias-state-business-primary,#4d6bfe) 0 42%,transparent 46%)}",
      ".dsh-attention-light-mode-text{display:flex;flex-direction:column;gap:2px;min-width:0}",
      ".dsh-attention-light-mode-title{font-size:13px;line-height:1.45;font-weight:600;color:var(--dsw-alias-label-primary,inherit)}",
      ".dsh-attention-light-settings-exclude{position:relative;display:flex;flex-direction:column;gap:6px}",
      ".dsh-attention-light-settings-exclude-head{display:flex;align-items:center;justify-content:space-between;gap:8px}",
      ".dsh-attention-light-settings-exclude-label{font-size:13px;font-weight:600;line-height:1.45;color:var(--dsw-alias-label-primary,inherit)}",
      ".dsh-attention-light-settings-exclude-clear{padding:2px 5px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-state-business-primary,#4d6bfe);font:inherit;font-size:12px;line-height:1.4;cursor:pointer}",
      ".dsh-attention-light-settings-exclude-clear:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,0.12))}",
      ".dsh-attention-light-settings-exclude-clear:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4d6bfe);outline-offset:2px}",
      ".dsh-attention-light-settings-exclude-desc{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary,inherit)}",
      ".dsh-attention-light-settings-exclude-control{position:relative}",
      ".dsh-attention-light-settings-exclude-trigger{box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;min-height:38px;padding:8px 12px;border:0.5px solid var(--dsw-alias-border-l2,rgba(128,128,128,0.28));border-radius:10px;background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,0.06));color:var(--dsw-alias-label-primary,inherit);font:inherit;text-align:left;cursor:pointer}",
      ".dsh-attention-light-settings-exclude-trigger:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,0.12))}",
      ".dsh-attention-light-settings-exclude-trigger:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4d6bfe);outline-offset:2px}",
      ".dsh-attention-light-settings-exclude-control.is-open .dsh-attention-light-settings-exclude-trigger{border-color:var(--dsw-alias-state-business-primary,#4d6bfe)}",
      ".dsh-attention-light-settings-exclude-value{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".dsh-attention-light-settings-exclude-chevron{flex:none;color:var(--dsw-alias-label-secondary,inherit);font-size:11px;line-height:1}",
      ".dsh-attention-light-settings-exclude-menu{position:absolute;z-index:20;top:calc(100% + 4px);left:0;right:0;display:flex;flex-direction:column;gap:2px;max-height:240px;overflow:auto;padding:6px;border:0.5px solid var(--dsw-alias-border-l2,rgba(128,128,128,0.28));border-radius:12px;background:var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-2,#22252c));box-shadow:0 8px 24px rgba(0,0,0,0.18)}",
      ".dsh-attention-light-settings-exclude-option{box-sizing:border-box;display:flex;align-items:flex-start;gap:8px;width:100%;padding:7px 8px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;text-align:left;cursor:pointer}",
      ".dsh-attention-light-settings-exclude-option:hover,.dsh-attention-light-settings-exclude-option:focus-visible{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,0.12));outline:none}",
      ".dsh-attention-light-settings-exclude-option:focus-visible{box-shadow:inset 0 0 0 1.5px var(--dsw-alias-state-business-primary,#4d6bfe)}",
      ".dsh-attention-light-settings-exclude-option.is-selected{background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4d6bfe) 10%,transparent)}",
      ".dsh-attention-light-settings-exclude-option:disabled{cursor:default;opacity:0.58}",
      ".dsh-attention-light-settings-exclude-option:disabled:not(.is-selected):hover{background:transparent}",
      ".dsh-attention-light-settings-exclude-option:disabled:focus-visible{box-shadow:none}",
      ".dsh-attention-light-settings-exclude-check{box-sizing:border-box;flex:none;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;margin-top:1px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,0.5));border-radius:4px;background:transparent;color:#fff;font-size:11px;font-weight:700;line-height:1}",
      ".dsh-attention-light-settings-exclude-option.is-selected .dsh-attention-light-settings-exclude-check{border-color:var(--dsw-alias-state-business-primary,#4d6bfe);background:var(--dsw-alias-state-business-primary,#4d6bfe)}",
      ".dsh-attention-light-settings-exclude-option-text{display:flex;flex-direction:column;gap:2px;min-width:0}",
      ".dsh-attention-light-settings-exclude-option-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:1.4}",
      ".dsh-attention-light-settings-exclude-option-path{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;line-height:1.35;color:var(--dsw-alias-label-secondary,inherit)}",
      ".dsh-attention-light-settings-exclude-empty{padding:10px;color:var(--dsw-alias-label-secondary,inherit);font-size:12px;text-align:center}",
    ].join('')
    const OVERLAY_THEME_CSS = [
      "body:not([data-ds-dark-theme]) .dsh-attention-light-orb{background:rgba(255,255,255,0.72);box-shadow:inset 0 0 0 0.5px rgba(20,28,40,0.10),0 1px 4px rgba(16,24,40,0.14)}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-orb-face{box-shadow:inset 0 1px 0 rgba(255,255,255,0.50),inset 0 -1px 0 rgba(0,0,0,0.08)}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-orb[data-kind=idle]{--dsh-attention-light-face:linear-gradient(150deg,#7E8792,#565F6B)}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-orb[data-kind=completed]{--dsh-attention-light-face:linear-gradient(150deg,#7FB8CC,#4A8AA3)}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-orb[data-kind=running]{--dsh-attention-light-face:linear-gradient(150deg,#7DC6B3,#439381)}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-orb[data-kind=approval]{--dsh-attention-light-face:linear-gradient(150deg,#DDB56B,#B78536)}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-orb[data-kind=question]{--dsh-attention-light-face:linear-gradient(150deg,#86B5E4,#5585BD)}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-orb[data-kind=planReview]{--dsh-attention-light-face:linear-gradient(150deg,#B39BDD,#8265B4)}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-orb[data-kind=other]{--dsh-attention-light-face:linear-gradient(150deg,#A4AEB9,#737F8C)}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-orb[data-kind=mixed]{--dsh-attention-light-face:conic-gradient(from 220deg,#D7B16B 0deg 120deg,#7DA6D8 120deg 240deg,#A88AD0 240deg 360deg)}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-unread-badge{color:#15617D;text-shadow:0 1px 2px rgba(255,255,255,0.90),0 0 5px rgba(23,111,145,0.25)}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-orb[data-notice=true],body:not([data-ds-dark-theme]) .dsh-attention-light-orb.dsh-attention-light-island{background-color:rgba(252,253,255,0.88);background-image:linear-gradient(135deg,rgba(255,255,255,0.75),rgba(255,255,255,0.18) 45%);color:#1D2633;box-shadow:inset 0 1px 0 rgba(255,255,255,0.92),inset 0 0 0 1px rgba(16,24,40,0.07),0 10px 26px rgba(16,24,40,0.14)}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-notice-text{color:#1D2633}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-item{color:#1D2633}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-item:hover,body:not([data-ds-dark-theme]) .dsh-attention-light-item:focus-visible{background:rgba(16,24,40,0.06)}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-empty{color:#667080}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-workspace{background:rgba(16,24,40,0.06);border-color:rgba(16,24,40,0.08);color:#273241}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-workspace-icon{opacity:0.5}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-item[data-kind=approval] .dsh-attention-light-kind{color:#855707}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-item[data-kind=question] .dsh-attention-light-kind{color:#2C5F9D}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-item[data-kind=planReview] .dsh-attention-light-kind{color:#63458F}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-item[data-kind=completed] .dsh-attention-light-kind{color:#1A6680}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-item[data-kind=running] .dsh-attention-light-kind{color:#146B59}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-item[data-kind=completed] .dsh-attention-light-dot{background:#4AA5C1}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-item[data-kind=running] .dsh-attention-light-dot{background:#16A382}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-item[data-kind=approval] .dsh-attention-light-dot{background:#D9901A}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-item[data-kind=question] .dsh-attention-light-dot{background:#3E7EDB}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-item[data-kind=planReview] .dsh-attention-light-dot{background:#8E5FD6}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-item[data-kind=other] .dsh-attention-light-dot{background:#8793A2}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-session{color:#1D2633}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-open{color:#727E8D}",
      "body:not([data-ds-dark-theme]) .dsh-attention-light-item:hover .dsh-attention-light-open,body:not([data-ds-dark-theme]) .dsh-attention-light-item:focus-visible .dsh-attention-light-open{color:#1D2633}",
      "@media (prefers-reduced-motion:reduce){.dsh-attention-light-orb,.dsh-attention-light-orb[data-position-mode=fixed]{transition:none}.dsh-attention-light-orb-face{animation:none;transition:none}.dsh-attention-light-sheen{animation:none;transition:none}.dsh-attention-light-content{transition:none}.dsh-attention-light-notice-text{transition:none}.dsh-attention-light-item{transition:none}.dsh-attention-light-unread-badge{animation:none;transition:none}}",
    ].join('')

    const DICTS = {
      zh:     {
      "attention.approval": "需要授权",
      "attention.question": "需要回答",
      "attention.planReview": "计划待审阅",
      "attention.other": "待处理",
      "attention.aria": "有 {count} 项提醒：{parts}",
      "attention.countPart": "{count} 项{kind}",
      "attention.kindSeparator": "、",
      "attention.openHint": "打开会话 →",
      "attention.dragHint": "拖动可移动位置，双击复位",
      "attention.islandLabel": "会话任务",
      "attention.completed": "已完成",
      "attention.running": "正在执行",
      "attention.idleAria": "页面呼吸灯：暂无正在执行的任务",
      "attention.emptyRunning": "暂无正在执行的任务",
      "attention.unknownWorkspace": "未知工作区",
      "attention.fixedHint": "固定在对话窗口右上角，可在设置中切换位置模式",
      "attention.noticeOne": "有 1 个会话需要你处理",
      "attention.noticeMany": "有 {count} 个会话需要你处理",
      "settings.nav": "页面呼吸灯",
      "settings.title": "页面呼吸灯",
      "settings.description": "选择呼吸灯的位置。",
      "settings.visible": "显示呼吸灯",
      "settings.visible.desc": "关闭后隐藏页面上的呼吸灯、通知胶囊和任务列表；位置与排除工作区设置会保留。",
      "settings.mode.label": "位置模式",
      "settings.mode.free": "不固定位置（可随意拖动）",
      "settings.mode.fixed": "固定位置（对话窗口右上角）",
      "settings.exclude.label": "排除工作区",
      "settings.exclude.description": "排除某个工作区会同时排除它的子工作区；这些会话不会出现在提醒列表、通知和数字角标里。",
      "settings.exclude.placeholder": "选择要排除的工作区",
      "settings.exclude.selected": "已排除 {count} 个工作区",
      "settings.exclude.clear": "清除",
      "settings.exclude.empty": "暂无可排除的工作区"
    },
      en:     {
      "attention.approval": "Needs approval",
      "attention.question": "Needs answer",
      "attention.planReview": "Plan review",
      "attention.other": "Needs attention",
      "attention.aria": "{count} item(s): {parts}",
      "attention.countPart": "{count} {kind}",
      "attention.kindSeparator": ", ",
      "attention.openHint": "Open session →",
      "attention.dragHint": "Drag to move, double-click to reset",
      "attention.islandLabel": "Session tasks",
      "attention.completed": "Completed",
      "attention.running": "Running",
      "attention.idleAria": "Attention light: no tasks are running right now",
      "attention.emptyRunning": "No tasks are running right now",
      "attention.unknownWorkspace": "Unknown workspace",
      "attention.fixedHint": "Fixed to the conversation top-right; change in Settings",
      "attention.noticeOne": "1 session needs your input",
      "attention.noticeMany": "{count} sessions need your input",
      "settings.nav": "Attention Light",
      "settings.title": "Attention Light",
      "settings.description": "Choose where the light sits.",
      "settings.visible": "Show breathing light",
      "settings.visible.desc": "Hide the light, notice pill, and task list while keeping position and excluded-workspace settings.",
      "settings.mode.label": "Position mode",
      "settings.mode.free": "Floating (drag anywhere)",
      "settings.mode.fixed": "Fixed (conversation top-right)",
      "settings.exclude.label": "Excluded workspaces",
      "settings.exclude.description": "Excluding a workspace also excludes its child workspaces; those sessions are hidden from the task list, notices, and unread badge.",
      "settings.exclude.placeholder": "Select workspaces to exclude",
      "settings.exclude.selected": "Excluded: {count}",
      "settings.exclude.clear": "Clear",
      "settings.exclude.empty": "No workspaces available"
    }
    }

    function AttentionLight(props) {
      const t = props && typeof props.t === 'function' ? props.t : fallbackText
      const uiWorkspace = props && props.uiWorkspace
      const useSessionStatus = props && props.useSessionStatus
      const useSessions = props && props.useSessions
      const useWorkspaces = props && props.useWorkspaces
      const usePanelInfo = props && props.usePanelInfo
      const onConversation = typeof usePanelInfo === 'function'
        ? usePanelInfo(attentionConversationPanelSelector) !== false
        : true
      const statusMap = typeof useSessionStatus === 'function'
        ? useSessionStatus(attentionStatusSelector)
        : EMPTY_ATTENTION_STATUS_MAP
      const sessions = typeof useSessions === 'function'
        ? useSessions(attentionSessionsSelector)
        : null
      const workspaceSnapshot = typeof useWorkspaces === 'function'
        ? useWorkspaces(attentionWorkspacesSelector)
        : null
      const workspaceItems = workspaceSnapshot && Array.isArray(workspaceSnapshot.items)
        ? workspaceSnapshot.items
        : EMPTY_ATTENTION_WORKSPACES
      const [excludedWorkspaces, setExcludedWorkspacesState] = React.useState(function () {
        return getAttentionExcludedWorkspaces()
      })
      React.useEffect(function () {
        return subscribeAttentionExcludedWorkspaces(setExcludedWorkspacesState)
      }, [])
      const [visible, setAttentionVisibleState] = React.useState(function () {
        return getAttentionVisible()
      })
      React.useEffect(function () {
        return subscribeAttentionVisible(setAttentionVisibleState)
      }, [])
      const overlayVisible = visible && onConversation
      const items = collectAttentionItems(statusMap, sessions, excludedWorkspaces, workspaceItems)
      const itemsSignature = items.map(function (item) { return item.key }).join('\u0001')

      const [expanded, setExpanded] = React.useState(false)
      const [position, setPosition] = React.useState(function () {
        const initial = attentionPositionCache || readAttentionPosition()
        attentionPositionCache = initial
        return initial
      })
      const [viewport, setViewport] = React.useState(function () { return attentionViewportSize() })
      const [positionMode, setPositionModeState] = React.useState(function () { return getAttentionPositionMode() })
      const [fixedPosition, setFixedPosition] = React.useState(function () {
        if (getAttentionPositionMode() !== 'fixed') return null
        if (attentionFixedPositionCache) return Object.assign({}, attentionFixedPositionCache)
        try {
          const preview = measureFixedConversationPosition(attentionViewportSize())
          return preview && preview.available ? Object.assign({}, preview) : null
        } catch { return null }
      })
      const [announcement, setAnnouncement] = React.useState('')
      const [dragging, setDragging] = React.useState(false)
      const timerRef = React.useRef(null)
      const hoveredRef = React.useRef(false)
      const focusWithinRef = React.useRef(false)
      const expandedRef = React.useRef(false)
      const previousKeysRef = React.useRef(null)
      const rootRef = React.useRef(null)
      const panelRef = React.useRef(null)
      const shouldFocusPanelRef = React.useRef(false)
      const dragRef = React.useRef(null)
      const suppressClickRef = React.useRef(false)
      const suppressClickTimerRef = React.useRef(null)
      const baselineReadyRef = React.useRef(false)
      const autoExpandedRef = React.useRef(false)
      const suppressAutoExpandUntilRef = React.useRef(0)
      const lastNoticeTextRef = React.useRef('')
      expandedRef.current = expanded

      const clearCollapseTimer = function () {
        if (timerRef.current !== null && timerRef.current !== undefined) {
          try { clearTimeout(timerRef.current) } catch { /* ignore */ }
          timerRef.current = null
        }
      }
      const clearSuppressClick = function () {
        if (suppressClickTimerRef.current !== null && suppressClickTimerRef.current !== undefined) {
          try { clearTimeout(suppressClickTimerRef.current) } catch { /* ignore */ }
          suppressClickTimerRef.current = null
        }
        suppressClickRef.current = false
      }
      const armCollapseTimer = function () {
        clearCollapseTimer()
        if (hoveredRef.current || focusWithinRef.current) return
        timerRef.current = setTimeout(function () {
          timerRef.current = null
          if (!hoveredRef.current && !focusWithinRef.current) {
            autoExpandedRef.current = false
            setExpanded(false)
          }
        }, ATTENTION_AUTO_COLLAPSE_MS)
      }
      const onHoverStart = function () {
        hoveredRef.current = true
        clearCollapseTimer()
      }
      const onHoverEnd = function () {
        hoveredRef.current = false
        if (expandedRef.current && autoExpandedRef.current && !focusWithinRef.current) armCollapseTimer()
      }
      const onFocusIn = function () {
        focusWithinRef.current = true
        clearCollapseTimer()
      }
      const onFocusOut = function () {
        focusWithinRef.current = false
        if (expandedRef.current && autoExpandedRef.current && !hoveredRef.current) armCollapseTimer()
      }

      const kindCounts = { approval: 0, question: 0, planReview: 0, other: 0, completed: 0, running: 0 }
      for (const item of items) {
        if (kindCounts[item.kind] === undefined) kindCounts.other++
        else kindCounts[item.kind]++
      }
      const summaryParts = ATTENTION_KIND_ORDER
        .filter(function (kind) { return kindCounts[kind] > 0 })
        .map(function (kind) {
          return attentionFormat(t, 'attention.countPart', {
            count: kindCounts[kind],
            kind: t('attention.' + kind),
          })
        })
      const summaryText = items.length === 0
        ? t('attention.idleAria')
        : attentionFormat(t, 'attention.aria', {
          count: items.length,
          parts: summaryParts.join(t('attention.kindSeparator')),
        })
      const presentKinds = ATTENTION_KIND_ORDER.filter(function (kind) { return kindCounts[kind] > 0 })
      const pendingKinds = presentKinds.filter(function (kind) { return kind !== 'running' && kind !== 'completed' })
      const orbKind = items.length === 0
        ? 'idle'
        : pendingKinds.length > 1
          ? 'mixed'
          : pendingKinds.length === 1
            ? pendingKinds[0]
            : kindCounts.running > 0
              ? 'running'
              : kindCounts.completed > 0 ? 'completed' : 'idle'
      const pendingCount = pendingKinds.reduce(function (total, kind) { return total + kindCounts[kind] }, 0)
      const unreadBadgeCount = kindCounts.completed
      const showUnreadBadge = !expanded && orbKind !== 'idle' && unreadBadgeCount > 0
      const unreadBadgeText = unreadBadgeCount > 99 ? '99+' : String(unreadBadgeCount)
      const notice = !expanded && pendingCount > 0
      const noticeText = pendingCount > 0
        ? attentionFormat(
          t,
          pendingCount === 1 ? 'attention.noticeOne' : 'attention.noticeMany',
          { count: pendingCount },
        )
        : ''
      if (pendingCount > 0) lastNoticeTextRef.current = noticeText
      const visibleNoticeText = noticeText || lastNoticeTextRef.current

      React.useEffect(function () {
        return subscribeAttentionPositionMode(setPositionModeState)
      }, [])

      React.useEffect(function () {
        if (positionMode !== 'fixed') {
          setFixedPosition(null)
          return undefined
        }
        if (!overlayVisible) return undefined
        let stopped = false
        let frame = null
        let resizeObserver = null
        let observedConversation = null
        let fixedMoveTimer = null
        let pendingNext = null
        let applied = attentionFixedPositionCache ? Object.assign({}, attentionFixedPositionCache) : null
        const samePosition = function (a, b) {
          return Boolean(a && b
            && Math.abs(a.right - b.right) < 0.5
            && Math.abs(a.top - b.top) < 0.5)
        }
        const sameBounds = function (a, b) {
          return Boolean(a && b && a.bounds && b.bounds
            && Math.abs(a.bounds.left - b.bounds.left) < 0.5
            && Math.abs(a.bounds.top - b.bounds.top) < 0.5
            && Math.abs(a.bounds.width - b.bounds.width) < 0.5
            && Math.abs(a.bounds.height - b.bounds.height) < 0.5)
        }
        const applyNow = function (next) {
          applied = next
          attentionFixedPositionCache = next
          setFixedPosition(function (previous) {
            if (previous && samePosition(previous, next) && sameBounds(previous, next)) return previous
            return next
          })
        }
        const commitMove = function () {
          fixedMoveTimer = null
          if (stopped || !pendingNext) return
          const next = pendingNext
          pendingNext = null
          if (applied && samePosition(applied, next)) {
            applied = next
            attentionFixedPositionCache = next
            return
          }
          applyNow(next)
        }
        const applyMeasured = function (measured, immediate) {
          if (stopped || !measured || measured.available === false) return
          const next = {
            left: measured.left,
            top: measured.top,
            right: measured.right,
            bounds: measured.bounds,
          }
          const positionChanged = !applied || !samePosition(applied, next)
          if (positionChanged && !immediate && applied) {
            // A genuine anchor move (right/top) waits 20ms before starting
            // its Q-spring transition. Size-only expansion never changes
            // right/top, so it does not come through this path.
            pendingNext = next
            if (fixedMoveTimer === null) fixedMoveTimer = setTimeout(commitMove, ATTENTION_FIXED_MOVE_DELAY_MS)
            return
          }
          if (!positionChanged && fixedMoveTimer !== null) {
            try { clearTimeout(fixedMoveTimer) } catch { /* ignore */ }
            fixedMoveTimer = null
            pendingNext = null
          }
          pendingNext = null
          applyNow(next)
        }
        const measure = function (immediate) {
          if (stopped) return
          const measured = measureFixedConversationPosition(attentionViewportSize())
          if (!measured.conversation && attentionFixedPositionCache) {
            // A session switch or a global panel can unmount the conversation
            // window for a frame; retain the last good top-right anchor rather
            // than flashing to the viewport corner and back.
            return
          }
          applyMeasured(measured, immediate === true)
          if (resizeObserver && typeof document !== 'undefined' && typeof document.querySelector === 'function') {
            try {
              const node = document.querySelector('[data-conversation-content]')
              if (node !== observedConversation) {
                if (observedConversation) resizeObserver.unobserve(observedConversation)
                observedConversation = node
                if (node) resizeObserver.observe(node)
              }
            } catch { /* ignore */ }
          }
        }
        const schedule = function () {
          if (stopped || frame !== null) return
          try {
            if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
              frame = window.requestAnimationFrame(function () { frame = null; measure(false) })
              return
            }
          } catch { /* ignore */ }
          measure()
        }
        measure(true)
        try {
          window.addEventListener('resize', schedule)
          window.addEventListener('orientationchange', schedule)
        } catch { /* ignore */ }
        try {
          if (typeof ResizeObserver === 'function' && typeof document !== 'undefined' && document.body) {
            resizeObserver = new ResizeObserver(schedule)
            resizeObserver.observe(document.body)
          }
        } catch { resizeObserver = null }
        let interval = null
        try { if (typeof setInterval === 'function') interval = setInterval(function () { measure(false) }, 400) } catch { interval = null }
        return function () {
          stopped = true
          if (frame !== null) { try { window.cancelAnimationFrame(frame) } catch { /* ignore */ } }
          try { window.removeEventListener('resize', schedule) } catch { /* ignore */ }
          try { window.removeEventListener('orientationchange', schedule) } catch { /* ignore */ }
          if (resizeObserver) { try { resizeObserver.disconnect() } catch { /* ignore */ } }
          if (fixedMoveTimer !== null) { try { clearTimeout(fixedMoveTimer) } catch { /* ignore */ } }
          if (interval !== null) { try { clearInterval(interval) } catch { /* ignore */ } }
        }
      }, [positionMode, overlayVisible])

      React.useEffect(function () {
        const update = function () { setViewport(attentionViewportSize()) }
        update()
        const onResize = function () { update() }
        let visualViewport = null
        try { visualViewport = window.visualViewport || null } catch { visualViewport = null }
        try { window.addEventListener('resize', onResize) } catch { /* ignore */ }
        try { window.addEventListener('orientationchange', onResize) } catch { /* ignore */ }
        try {
          if (visualViewport && typeof visualViewport.addEventListener === 'function') {
            visualViewport.addEventListener('resize', onResize)
          }
        } catch { /* ignore */ }
        return function () {
          try { window.removeEventListener('resize', onResize) } catch { /* ignore */ }
          try { window.removeEventListener('orientationchange', onResize) } catch { /* ignore */ }
          try {
            if (visualViewport && typeof visualViewport.removeEventListener === 'function') {
              visualViewport.removeEventListener('resize', onResize)
            }
          } catch { /* ignore */ }
        }
      }, [])

      React.useEffect(function () {
        const cancelDrag = function () {
          if (!dragRef.current) return
          dragRef.current = null
          setDragging(false)
        }
        try { window.addEventListener('blur', cancelDrag) } catch { /* ignore */ }
        return function () {
          try { window.removeEventListener('blur', cancelDrag) } catch { /* ignore */ }
        }
      }, [])

      React.useEffect(function () {
        const currentKeys = items.map(function (item) { return item.key })
        const previous = previousKeysRef.current
        previousKeysRef.current = currentKeys
        if (currentKeys.length === 0) {
          autoExpandedRef.current = false
          clearCollapseTimer()
          setExpanded(false)
          setAnnouncement('')
          return undefined
        }
        if (!baselineReadyRef.current || previous === null) return undefined
        const newKeys = currentKeys.filter(function (key) { return previous.indexOf(key) < 0 })
        // A new human-action request announces itself and the lightweight
        // notice pill appears automatically. The task list opens only when the
        // user clicks the breathing light or the notice; newly running sessions
        // never change the shape or announce.
        const newHumanKeys = items
          .filter(function (item) { return item.kind !== 'running' && item.kind !== 'completed' && newKeys.indexOf(item.key) >= 0 })
          .map(function (item) { return item.key })
        if (newHumanKeys.length > 0 && Date.now() >= suppressAutoExpandUntilRef.current) {
          setAnnouncement(summaryText)
        }
        return undefined
      }, [itemsSignature])

      const sessionsPhase = sessions && typeof sessions === 'object' && typeof sessions.phase === 'string'
        ? sessions.phase
        : 'ready'
      const sessionsReady = sessionsPhase === 'ready'
      React.useEffect(function () {
        if (baselineReadyRef.current || !sessionsReady) return undefined
        const timer = setTimeout(function () {
          baselineReadyRef.current = true
        }, ATTENTION_BASELINE_SETTLE_MS)
        return function () { clearTimeout(timer) }
      }, [sessionsReady])

      React.useEffect(function () {
        if (!expanded) return undefined
        if (shouldFocusPanelRef.current) {
          shouldFocusPanelRef.current = false
          try {
            const node = panelRef.current
            if (node && typeof node.focus === 'function') node.focus({ preventScroll: true })
          } catch { /* ignore */ }
        }
        const close = function () {
          autoExpandedRef.current = false
          shouldFocusPanelRef.current = false
          clearCollapseTimer()
          setExpanded(false)
        }
        const onKey = function (event) {
          if (event && event.key === 'Escape') close()
        }
        const onWindowBlur = function () { close() }
        const onPointerDown = function (event) {
          const root = rootRef.current
          const target = event && event.target
          try {
            if (root && target && typeof root.contains === 'function' && root.contains(target)) return
          } catch { /* ignore */ }
          close()
        }
        try { window.addEventListener('blur', onWindowBlur) } catch { /* ignore */ }
        try {
          if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('keydown', onKey)
            document.addEventListener('pointerdown', onPointerDown, true)
            document.addEventListener('mousedown', onPointerDown, true)
          }
        } catch { /* ignore */ }
        return function () {
          try { window.removeEventListener('blur', onWindowBlur) } catch { /* ignore */ }
          try { document.removeEventListener('keydown', onKey) } catch { /* ignore */ }
          try { document.removeEventListener('pointerdown', onPointerDown, true) } catch { /* ignore */ }
          try { document.removeEventListener('mousedown', onPointerDown, true) } catch { /* ignore */ }
        }
      }, [expanded])

      React.useEffect(function () {
        return function () {
          clearCollapseTimer()
          clearSuppressClick()
          dragRef.current = null
        }
      }, [])

      function onOrbClick() {
        if (suppressClickRef.current) {
          clearSuppressClick()
          return
        }
        autoExpandedRef.current = false
        clearCollapseTimer()
        if (expanded) {
          shouldFocusPanelRef.current = false
          setExpanded(false)
        } else {
          shouldFocusPanelRef.current = true
          setExpanded(true)
        }
      }

      function onLightKeyDown(event) {
        if (expandedRef.current) return
        const key = event && event.key
        if (key !== 'Enter' && key !== ' ' && key !== 'Spacebar') return
        if (event && typeof event.preventDefault === 'function') event.preventDefault()
        onOrbClick()
      }

      function onOrbPointerDown(event) {
        if (expandedRef.current || positionMode === 'fixed') return
        if (event && event.button !== undefined && event.button !== 0) return
        if (event && event.isPrimary === false) return
        clearSuppressClick()
        const coords = attentionPositionToPixels(position, viewport)
        dragRef.current = {
          pointerId: event ? event.pointerId : undefined,
          startX: attentionNumber(event && event.clientX, 0),
          startY: attentionNumber(event && event.clientY, 0),
          startLeft: coords.left,
          startTop: coords.top,
          lastLeft: coords.left,
          lastTop: coords.top,
          moved: false,
        }
        try {
          if (event && event.currentTarget && typeof event.currentTarget.setPointerCapture === 'function') {
            event.currentTarget.setPointerCapture(event.pointerId)
          }
        } catch { /* ignore */ }
      }

      function onOrbPointerMove(event) {
        const drag = dragRef.current
        if (!drag) return
        if (event && drag.pointerId !== undefined && event.pointerId !== undefined && event.pointerId !== drag.pointerId) return
        const dx = attentionNumber(event && event.clientX, drag.startX) - drag.startX
        const dy = attentionNumber(event && event.clientY, drag.startY) - drag.startY
        if (!drag.moved && Math.sqrt(dx * dx + dy * dy) <= ATTENTION_DRAG_THRESHOLD) return
        if (!drag.moved) {
          drag.moved = true
          setDragging(true)
          autoExpandedRef.current = false
          clearCollapseTimer()
          setExpanded(false)
        }
        const clamped = clampAttentionPixels({ left: drag.startLeft + dx, top: drag.startTop + dy }, viewport)
        drag.lastLeft = clamped.left
        drag.lastTop = clamped.top
        setPosition(attentionPixelsToPosition(clamped, viewport))
      }

      function finishOrbPointer(event, canceled) {
        const drag = dragRef.current
        if (!drag) return
        if (event && drag.pointerId !== undefined && event.pointerId !== undefined && event.pointerId !== drag.pointerId) return
        dragRef.current = null
        try {
          if (event && event.currentTarget && typeof event.currentTarget.releasePointerCapture === 'function') {
            event.currentTarget.releasePointerCapture(event.pointerId)
          }
        } catch { /* ignore */ }
        setDragging(false)
        if (!drag.moved) return
        let pixels = { left: drag.lastLeft, top: drag.lastTop }
        if (!canceled && event && typeof event.clientX === 'number' && typeof event.clientY === 'number') {
          pixels = clampAttentionPixels({
            left: drag.startLeft + event.clientX - drag.startX,
            top: drag.startTop + event.clientY - drag.startY,
          }, viewport)
        }
        const next = attentionPixelsToPosition(pixels, viewport)
        setPosition(next)
        attentionPositionCache = next
        writeAttentionPosition(next)
        suppressClickRef.current = true
        suppressClickTimerRef.current = setTimeout(function () {
          suppressClickRef.current = false
          suppressClickTimerRef.current = null
        }, ATTENTION_CLICK_SUPPRESS_MS)
        autoExpandedRef.current = false
        clearCollapseTimer()
        setExpanded(false)
      }

      function onOrbDoubleClick() {
        if (expandedRef.current || positionMode === 'fixed') return
        autoExpandedRef.current = false
        clearCollapseTimer()
        dragRef.current = null
        setDragging(false)
        const reset = normalizeAttentionPosition(ATTENTION_DEFAULT_POSITION)
        setPosition(reset)
        attentionPositionCache = reset
        writeAttentionPosition(reset)
        setExpanded(false)
      }

      function openAttentionItem(item) {
        autoExpandedRef.current = false
        shouldFocusPanelRef.current = false
        clearCollapseTimer()
        // Commit the collapse before navigation: route/session switches can
        // re-render or briefly churn status snapshots. Suppress fresh
        // announcements for a moment so churn cannot re-trigger the notice
        // immediately after the click.
        suppressAutoExpandUntilRef.current = Date.now() + 1000
        setExpanded(false)
        const navigate = function () {
          try {
            if (uiWorkspace && typeof uiWorkspace.openSession === 'function') {
              uiWorkspace.openSession(item.sessionId)
            }
          } catch { /* navigation failure must not break the overlay */ }
        }
        let deferred = false
        try {
          if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
            deferred = true
            window.requestAnimationFrame(navigate)
          }
        } catch { deferred = false }
        if (!deferred) navigate()
      }

      const fallbackOrbPixels = attentionPositionToPixels(position, viewport)
      const isFixed = Boolean(positionMode === 'fixed' && fixedPosition)
      const orbPixels = isFixed ? fixedPosition : fallbackOrbPixels
      const visibleRows = Math.min(ATTENTION_VISIBLE_ROWS, Math.max(1, items.length))
      const panelSize = {
        width: ATTENTION_PANEL_MAX_WIDTH,
        height: ATTENTION_PANEL_PADDING * 2 + visibleRows * ATTENTION_ROW_HEIGHT,
      }
      let placement = resolveAttentionPlacement(orbPixels, viewport, panelSize)
      const fixedBounds = isFixed && fixedPosition.bounds
        ? fixedPosition.bounds
        : { left: 0, top: 0, width: viewport.width, height: viewport.height }
      const fixedAvailableWidth = Math.max(0, fixedBounds.width - ATTENTION_FIXED_INSET * 2)
      const fixedAvailableHeight = isFixed
        ? Math.max(0, fixedBounds.top + fixedBounds.height - ATTENTION_FIXED_INSET - fixedPosition.top)
        : 0
      if (isFixed) {
        const fixedWidth = Math.min(panelSize.width, ATTENTION_PANEL_MAX_WIDTH, Math.max(ATTENTION_ORB_SIZE, fixedAvailableWidth))
        const fixedHeight = Math.min(panelSize.height, ATTENTION_PANEL_MAX_HEIGHT, Math.max(ATTENTION_ORB_SIZE, fixedAvailableHeight))
        placement = {
          left: fixedPosition.left + ATTENTION_ORB_SIZE - fixedWidth,
          top: fixedPosition.top,
          width: fixedWidth,
          height: fixedHeight,
          maxHeight: fixedAvailableHeight,
          placement: 'down',
          align: 'left',
        }
      }
      const maxNoticeWidth = Math.max(
        ATTENTION_ORB_SIZE,
        isFixed ? fixedAvailableWidth : viewport.width - ATTENTION_MARGIN * 2,
      )
      const noticeWidth = notice
        ? Math.min(attentionNoticeWidth(noticeText), maxNoticeWidth)
        : ATTENTION_ORB_SIZE
      const noticeCenterLeft = orbPixels.left + ATTENTION_ORB_SIZE / 2
      const noticeCenterTop = orbPixels.top + ATTENTION_ORB_SIZE / 2
      const noticePixels = !isFixed && notice ? {
        left: attentionClamp(
          noticeCenterLeft - noticeWidth / 2,
          ATTENTION_MARGIN,
          Math.max(ATTENTION_MARGIN, viewport.width - ATTENTION_MARGIN - noticeWidth),
        ),
        top: attentionClamp(
          noticeCenterTop - ATTENTION_NOTICE_HEIGHT / 2,
          ATTENTION_MARGIN,
          Math.max(ATTENTION_MARGIN, viewport.height - ATTENTION_MARGIN - ATTENTION_NOTICE_HEIGHT),
        ),
      } : null
      const hoverProps = {
        onPointerEnter: onHoverStart,
        onPointerLeave: onHoverEnd,
        onMouseEnter: onHoverStart,
        onMouseLeave: onHoverEnd,
        onFocus: onFocusIn,
        onBlur: onFocusOut,
      }

      const islandId = ATTENTION_ISLAND_ID
      const positionHint = positionMode === 'fixed' ? t('attention.fixedHint') : t('attention.dragHint')
      const fixedEdge = isFixed
        ? { right: String(fixedPosition.right) + 'px', top: String(fixedPosition.top) + 'px' }
        : null
      const lightStyle = expanded
        ? (fixedEdge || {
          left: String(placement.left) + 'px',
          top: String(placement.top) + 'px',
        })
        : notice && (fixedEdge || noticePixels)
          ? (fixedEdge || {
            left: String(noticePixels.left) + 'px',
            top: String(noticePixels.top) + 'px',
          })
          : (fixedEdge || {
            left: String(orbPixels.left) + 'px',
            top: String(orbPixels.top) + 'px',
          })
      if (expanded) {
        lightStyle.width = String(placement.width) + 'px'
        lightStyle.height = String(placement.height) + 'px'
      } else if (notice) {
        lightStyle.width = String(noticeWidth) + 'px'
        lightStyle.height = String(ATTENTION_NOTICE_HEIGHT) + 'px'
      } else {
        lightStyle.width = String(ATTENTION_ORB_SIZE) + 'px'
        lightStyle.height = String(ATTENTION_ORB_SIZE) + 'px'
      }
      const lightProps = Object.assign({
        id: expanded ? islandId : undefined,
        ref: panelRef,
        className: 'dsh-attention-light-orb' + (expanded ? ' dsh-attention-light-island' : ''),
        role: expanded ? 'region' : 'button',
        tabIndex: expanded ? -1 : 0,
        'aria-expanded': expanded ? 'true' : 'false',
        ...(expanded ? { 'aria-controls': islandId } : {}),
        'aria-label': expanded ? t('attention.islandLabel') : summaryText + ' ' + positionHint,
        title: expanded ? undefined : positionHint,
        'data-position-mode': positionMode,
        'data-kind': orbKind,
        'data-dragging': dragging ? 'true' : 'false',
        'data-expanded': expanded ? 'true' : 'false',
        'data-notice': notice ? 'true' : 'false',
        'data-unread-badge': showUnreadBadge ? 'true' : 'false',
        'data-placement': placement.placement,
        'data-align': placement.align,
        'data-count': String(items.length),
        style: lightStyle,
        onClick: onOrbClick,
        onKeyDown: onLightKeyDown,
        onPointerDown: onOrbPointerDown,
        onPointerMove: onOrbPointerMove,
        onPointerUp: function (event) { finishOrbPointer(event, false) },
        onPointerCancel: function (event) { finishOrbPointer(event, true) },
        onLostPointerCapture: function (event) { finishOrbPointer(event, true) },
        onDoubleClick: onOrbDoubleClick,
      }, hoverProps)
      const contentNode = h(
        'div',
        {
          className: 'dsh-attention-light-content',
          'aria-hidden': expanded ? undefined : 'true',
        },
        items.length === 0
          ? (expanded ? h('div', { className: 'dsh-attention-light-empty' }, t('attention.emptyRunning')) : null)
          : items.map(function (item) {
            const workspaceName = item.workspaceName || ''
            const workspaceText = workspaceName || t('attention.unknownWorkspace')
            const sessionTitle = item.sessionTitle || ''
            const showSession = Boolean(sessionTitle && sessionTitle !== workspaceName)
            const metaTitle = [workspaceText, sessionTitle, item.title].filter(Boolean).join(' · ')
            return h(
              'button',
              {
                key: item.key,
                type: 'button',
                className: 'dsh-attention-light-item',
                'data-kind': item.kind,
                title: metaTitle,
                tabIndex: expanded ? 0 : -1,
                onClick: function (event) {
                  if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
                  openAttentionItem(item)
                },
              },
              h('span', { className: 'dsh-attention-light-dot', 'aria-hidden': 'true' }),
              h(
                'span',
                { className: 'dsh-attention-light-item-text' },
                h(
                  'span',
                  { className: 'dsh-attention-light-item-top' },
                  h(
                    'span',
                    { className: 'dsh-attention-light-workspace' },
                    h('span', { className: 'dsh-attention-light-workspace-icon', 'aria-hidden': 'true' }),
                    h('span', { className: 'dsh-attention-light-workspace-name' }, workspaceText),
                  ),
                ),
                showSession
                  ? h('span', { className: 'dsh-attention-light-session' }, sessionTitle)
                  : null,
              ),
              h('span', { className: 'dsh-attention-light-kind' }, t(item.kindLabelKey)),
              h(
                'span',
                { className: 'dsh-attention-light-open', 'aria-hidden': 'true' },
                h(
                  'svg',
                  {
                    className: 'dsh-attention-light-chevron',
                    width: 10,
                    height: 10,
                    viewBox: '0 0 10 10',
                    fill: 'none',
                    focusable: 'false',
                  },
                  h('path', {
                    d: 'M3.25 2.25L6.75 5L3.25 7.75',
                    stroke: 'currentColor',
                    strokeWidth: 1.5,
                    strokeLinecap: 'round',
                    strokeLinejoin: 'round',
                  }),
                ),
              ),
            )
          }),
      )
      const noticeNode = h(
        'span',
        { className: 'dsh-attention-light-notice-text', 'aria-hidden': 'true' },
        visibleNoticeText,
      )
      const lightNode = h(
        'div',
        lightProps,
        h('span', { className: 'dsh-attention-light-orb-face', 'aria-hidden': 'true' }),
        noticeNode,
        contentNode,
        h('span', { className: 'dsh-attention-light-sheen', 'aria-hidden': 'true' }),
        h('span', { className: 'dsh-attention-light-unread-badge', 'aria-hidden': 'true' }, showUnreadBadge ? unreadBadgeText : ''),
      )
      const onRootBlur = function (event) {
        if (!expandedRef.current) return
        const next = event && event.relatedTarget
        const root = rootRef.current
        try {
          if (root && next && typeof root.contains === 'function' && root.contains(next)) return
        } catch { /* ignore */ }
        // Focus leaving the light for anywhere else (including the DSH
        // titlebar/drag area, which may report no relatedTarget) collapses it.
        autoExpandedRef.current = false
        shouldFocusPanelRef.current = false
        clearCollapseTimer()
        setExpanded(false)
      }
      const onBackdropPointerDown = function (event) {
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
        autoExpandedRef.current = false
        shouldFocusPanelRef.current = false
        clearCollapseTimer()
        setExpanded(false)
      }
      React.useEffect(function () {
        if (overlayVisible) return
        clearCollapseTimer()
        autoExpandedRef.current = false
        shouldFocusPanelRef.current = false
        setExpanded(false)
        setDragging(false)
        dragRef.current = null
      }, [overlayVisible])
      if (!overlayVisible) return null
      return h(
        'div',
        {
          className: 'dsh-attention-light-root',
          ref: rootRef,
          onBlur: onRootBlur,
          'data-expanded': expanded ? 'true' : 'false',
        },
        h('style', null, OVERLAY_CSS + OVERLAY_THEME_CSS),
        lightNode,
        expanded
          ? h('div', {
            className: 'dsh-attention-light-backdrop',
            'aria-hidden': 'true',
            onPointerDown: onBackdropPointerDown,
          })
          : null,
        h(
          'span',
          { className: 'dsh-attention-light-sr', role: 'status', 'aria-live': 'polite' },
          announcement,
        ),
      )
    }

    function AttentionLightSettings(props) {
      const t = props && typeof props.t === 'function' ? props.t : fallbackText
      const useWorkspaces = props && props.useWorkspaces
      const workspaceSnapshot = typeof useWorkspaces === 'function'
        ? useWorkspaces(attentionWorkspacesSelector)
        : null
      const workspaces = workspaceSnapshot && Array.isArray(workspaceSnapshot.items)
        ? workspaceSnapshot.items.filter(function (workspace) { return workspace && attentionText(workspace.workspaceId) })
        : []
      const [mode, setMode] = React.useState(function () { return getAttentionPositionMode() })
      const [excluded, setExcluded] = React.useState(function () { return getAttentionExcludedWorkspaces() })
      const [visible, setVisible] = React.useState(function () { return getAttentionVisible() })
      const [open, setOpen] = React.useState(false)
      const controlRef = React.useRef(null)
      React.useEffect(function () {
        return subscribeAttentionPositionMode(setMode)
      }, [])
      React.useEffect(function () {
        return subscribeAttentionExcludedWorkspaces(setExcluded)
      }, [])
      React.useEffect(function () {
        return subscribeAttentionVisible(setVisible)
      }, [])
      React.useEffect(function () {
        if (!open) return
        if (typeof document === 'undefined' || !document || typeof document.addEventListener !== 'function') return
        const handlePointerDown = function (event) {
          const root = controlRef.current
          if (root && typeof root.contains === 'function' && event && event.target && root.contains(event.target)) return
          setOpen(false)
        }
        document.addEventListener('pointerdown', handlePointerDown)
        return function () { document.removeEventListener('pointerdown', handlePointerDown) }
      }, [open])
      const options = [
        { value: 'free', titleKey: 'settings.mode.free' },
        { value: 'fixed', titleKey: 'settings.mode.fixed' },
      ]
      const outline = attentionWorkspaceOutline(workspaces)
      const excludedSet = new Set(excluded)
      const excludedWorkspaceSet = attentionExcludedWorkspaceSet(excluded, workspaces)
      function toggleExcluded(workspaceId) {
        const current = getAttentionExcludedWorkspaces()
        setAttentionExcludedWorkspaces(attentionToggleExcludedWorkspace(current, workspaceId, workspaces))
      }
      function clearExcluded() {
        setAttentionExcludedWorkspaces([])
      }
      const excludeSummary = excluded.length === 0
        ? t('settings.exclude.placeholder')
        : attentionFormat(t, 'settings.exclude.selected', { count: excludedWorkspaceSet.size })

      return h(
        'div',
        { className: 'dsh-attention-light-settings' },
        h('style', null, SETTINGS_CSS),
        h('h2', { className: 'dsh-attention-light-settings-title' }, t('settings.title')),
        h('p', { className: 'dsh-attention-light-settings-desc' }, t('settings.description')),
        h(
          'div',
          { className: 'dsh-attention-light-settings-visibility' },
          h(
            'div',
            { className: 'dsh-attention-light-settings-visibility-text' },
            h('div', {
              id: 'dsh-attention-light-visible-label',
              className: 'dsh-attention-light-settings-visibility-title',
            }, t('settings.visible')),
            h('div', { className: 'dsh-attention-light-settings-visibility-desc' }, t('settings.visible.desc')),
          ),
          h('button', {
            type: 'button',
            role: 'switch',
            className: 'dsh-attention-light-settings-switch',
            'aria-checked': visible ? 'true' : 'false',
            'aria-labelledby': 'dsh-attention-light-visible-label',
            'data-on': visible ? 'true' : 'false',
            onClick: function () { setAttentionVisible(!visible) },
          }, h('span', { className: 'dsh-attention-light-settings-switch-knob', 'aria-hidden': 'true' })),
        ),
        h(
          'div',
          {
            className: 'dsh-attention-light-mode-group',
            role: 'radiogroup',
            'aria-label': t('settings.mode.label'),
          },
          options.map(function (option) {
            const selected = mode === option.value
            return h(
              'button',
              {
                key: option.value,
                type: 'button',
                role: 'radio',
                'aria-checked': selected ? 'true' : 'false',
                className: 'dsh-attention-light-mode-option' + (selected ? ' is-selected' : ''),
                'data-mode': option.value,
                onClick: function () { setAttentionPositionMode(option.value) },
              },
              h('span', { className: 'dsh-attention-light-mode-radio', 'aria-hidden': 'true' }),
              h('span', { className: 'dsh-attention-light-mode-title' }, t(option.titleKey)),
            )
          }),
        ),
        h(
          'div',
          { className: 'dsh-attention-light-settings-exclude' },
          h(
            'div',
            { className: 'dsh-attention-light-settings-exclude-head' },
            h('span', {
              className: 'dsh-attention-light-settings-exclude-label',
              id: 'dsh-attention-light-exclude-label',
            }, t('settings.exclude.label')),
            excluded.length > 0
              ? h('button', {
                type: 'button',
                className: 'dsh-attention-light-settings-exclude-clear',
                onClick: clearExcluded,
              }, t('settings.exclude.clear'))
              : null,
          ),
          h('p', { className: 'dsh-attention-light-settings-exclude-desc' }, t('settings.exclude.description')),
          h(
            'div',
            {
              className: 'dsh-attention-light-settings-exclude-control' + (open ? ' is-open' : ''),
              ref: controlRef,
              onKeyDown: function (event) {
                if (event && event.key === 'Escape' && open) {
                  if (typeof event.stopPropagation === 'function') event.stopPropagation()
                  setOpen(false)
                }
              },
            },
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-attention-light-settings-exclude-trigger',
                'aria-expanded': open ? 'true' : 'false',
                'aria-controls': 'dsh-attention-light-exclude-menu',
                'aria-labelledby': 'dsh-attention-light-exclude-label dsh-attention-light-exclude-summary',
                onClick: function () { setOpen(!open) },
              },
              h('span', {
                className: 'dsh-attention-light-settings-exclude-value',
                id: 'dsh-attention-light-exclude-summary',
              }, excludeSummary),
              h('span', {
                className: 'dsh-attention-light-settings-exclude-chevron',
                'aria-hidden': 'true',
              }, '▾'),
            ),
            open
              ? h(
                'div',
                {
                  className: 'dsh-attention-light-settings-exclude-menu',
                  id: 'dsh-attention-light-exclude-menu',
                  role: 'group',
                  'aria-labelledby': 'dsh-attention-light-exclude-label',
                },
                outline.entries.length === 0
                  ? h('div', { className: 'dsh-attention-light-settings-exclude-empty' }, t('settings.exclude.empty'))
                  : outline.entries.map(function (entry) {
                    const workspace = entry.workspace
                    const workspaceId = entry.workspaceId
                    let inherited = false
                    let ancestorId = entry.parentId
                    while (ancestorId !== undefined) {
                      if (excludedSet.has(ancestorId)) {
                        inherited = true
                        break
                      }
                      ancestorId = outline.parentById.get(ancestorId)
                    }
                    const checked = inherited || excludedSet.has(workspaceId)
                    const workspacePath = attentionText(workspace.path)
                    const workspaceTitle = attentionText(workspace.title)
                      || attentionBasename(workspacePath)
                      || workspacePath
                      || workspaceId
                    return h(
                      'button',
                      {
                        key: workspaceId,
                        type: 'button',
                        role: 'checkbox',
                        'aria-checked': checked ? 'true' : 'false',
                        'aria-disabled': inherited ? 'true' : undefined,
                        disabled: inherited,
                        className: 'dsh-attention-light-settings-exclude-option' + (checked ? ' is-selected' : ''),
                        'data-workspace-id': workspaceId,
                        'data-depth': String(entry.depth),
                        'data-inherited': inherited ? 'true' : 'false',
                        style: { paddingLeft: (8 + entry.depth * 12) + 'px' },
                        onClick: function () { if (!inherited) toggleExcluded(workspaceId) },
                      },
                      h('span', {
                        className: 'dsh-attention-light-settings-exclude-check',
                        'aria-hidden': 'true',
                      }, checked ? '✓' : ''),
                      h(
                        'span',
                        { className: 'dsh-attention-light-settings-exclude-option-text' },
                        h('span', { className: 'dsh-attention-light-settings-exclude-option-title' }, workspaceTitle),
                        workspacePath && workspacePath !== workspaceTitle
                          ? h('span', { className: 'dsh-attention-light-settings-exclude-option-path' }, workspacePath)
                          : null,
                      ),
                    )
                  }),
              )
              : null,
          ),
        ),
      )
    }

    return {
      name: 'dsh-attention-light',
      // Cordis service names only. Package peers (settings UI modules) belong
      // in package.json dsh.client.inject, not here; listing package names here
      // makes the plugin wait for nonexistent services and never renders.
      inject: ['slots', 'locale', 'uiSession.sessionStatus', 'uiWorkspace'],
      __test: {
        attentionFormat,
        normalizeAttentionPosition,
        readAttentionPosition,
        writeAttentionPosition,
        attentionPositionToPixels,
        attentionPixelsToPosition,
        clampAttentionPixels,
        resolveAttentionPlacement,
        collectAttentionItems,
        attentionStatusSelector,
        attentionWorkspacesSelector,
        ATTENTION_EXCLUDED_WORKSPACES_KEY,
        ATTENTION_VISIBLE_KEY,
        normalizeAttentionVisible,
        readAttentionVisible,
        writeAttentionVisible,
        getAttentionVisible,
        setAttentionVisible,
        subscribeAttentionVisible,
        normalizeAttentionExcludedWorkspaces,
        readAttentionExcludedWorkspaces,
        writeAttentionExcludedWorkspaces,
        getAttentionExcludedWorkspaces,
        setAttentionExcludedWorkspaces,
        subscribeAttentionExcludedWorkspaces,
        isAttentionSessionInExcludedWorkspace,
        attentionWorkspaceOutline,
        attentionExcludedWorkspaceSet,
        attentionToggleExcludedWorkspace,
        attentionSessionsSelector,
        ATTENTION_POSITION_KEY,
        ATTENTION_POSITION_MODE_KEY,
        normalizeAttentionPositionMode,
        readAttentionPositionMode,
        writeAttentionPositionMode,
        getAttentionPositionMode,
        setAttentionPositionMode,
        subscribeAttentionPositionMode,
        attentionNoticeWidth,
        AttentionLightSettings,
        ATTENTION_ORB_SIZE,
        ATTENTION_NOTICE_HEIGHT,
        ATTENTION_NOTICE_MIN_WIDTH,
        ATTENTION_NOTICE_MAX_WIDTH,
        ATTENTION_MARGIN,
        ATTENTION_FIXED_INSET,
        ATTENTION_FIXED_MOVE_DELAY_MS,
        ATTENTION_AUTO_COLLAPSE_MS,
        ATTENTION_BASELINE_SETTLE_MS,
        ATTENTION_DRAG_THRESHOLD,
        ATTENTION_CLICK_SUPPRESS_MS,
        ATTENTION_PANEL_MAX_WIDTH,
        ATTENTION_PANEL_MAX_HEIGHT,
        ATTENTION_ROW_HEIGHT,
        ATTENTION_PANEL_PADDING,
        ATTENTION_VISIBLE_ROWS,
        ATTENTION_ISLAND_ID,
      },
      apply(ctx) {
        if (typeof ctx.effect === 'function') {
          ctx.effect(function () {
            return ctx.locale.register(NS, { zh: DICTS.zh, en: DICTS.en })
          }, 'dsh-attention-light: locale dictionaries')
        } else if (ctx.locale && typeof ctx.locale.register === 'function') {
          ctx.locale.register(NS, { zh: DICTS.zh, en: DICTS.en })
        }
        const t = ctx.locale && typeof ctx.locale.bind === 'function' ? ctx.locale.bind(NS) : fallbackText
        ctx.slots.inject('settings.section', function () {
          return ctx.slots.register({
            name: 'settings.section',
            id: 'dsh-attention-light-settings',
            order: 62,
            label: function () { return t('settings.nav') },
            locale: NS,
          }, function AttentionLightSettingsSection(props) {
            return h(AttentionLightSettings, Object.assign({}, props || {}, {
              t: props && typeof props.t === 'function' ? props.t : t,
            }))
          })
        })
        ctx.slots.inject('shell.overlay', function () {
          return ctx.slots.register({
            name: 'shell.overlay',
            id: 'dsh-attention-light',
            order: 10,
            locale: NS,
          }, function AttentionLightSection(props) {
            return h(AttentionLight, Object.assign({}, props || {}, {
              t: props && typeof props.t === 'function' ? props.t : t,
              uiWorkspace: ctx.uiWorkspace,
            }))
          })
        })
      },
    }
  },
})
