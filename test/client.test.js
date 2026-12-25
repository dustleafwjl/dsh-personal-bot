import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

/**
 * The client module runs in the browser against the host's module table. This
 * test boots its factory in Node with a stub React + slots + locale so a
 * registration mistake fails here instead of in a refreshed page.
 */
test('client half registers the sidebar entry, the main page and its dictionaries', async (t) => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /HOST_INFO_ROUTE/)
  assert.match(source, /hostOutdated/)
  assert.match(source, /function isWriteRouteMissing/)
  assert.match(source, /GET only/)
  let registered
  const previousWindow = globalThis.window
  const previousFetch = globalThis.fetch
  globalThis.window = {
    __ModuleLoader__: {
      load(definition) {
        registered = definition
      },
    },
  }
  globalThis.fetch = async () => ({ ok: true, status: 204 })

  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
    if (previousFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = previousFetch
  })

  const React = {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children }
    },
  }
  // The module is a plain browser script; execute it with a require stub.
  const run = new Function('require', source)
  run((id) => {
    if (id === 'react') return React
    throw new Error(`unexpected client import: ${id}`)
  })

  assert.ok(registered, 'module registered itself with the loader')
  assert.equal(registered.id, 'dsh-personal-bot')

  const localeRegistrations = []
  const slotRegistrations = []
  const conversationDefinitions = []
  const rightTabTypes = []
  const triggerSources = []
  const draftCalls = []
  let draftFocused = 0
  const ctx = {
    effect(callback) {
      return callback()
    },
    locale: {
      register(namespace, dictionaries) {
        localeRegistrations.push({ namespace, dictionaries })
        return () => {}
      },
      bind(namespace) {
        return (key) => {
          const dictionaries = localeRegistrations.find((item) => item.namespace === namespace)?.dictionaries
          return dictionaries?.zh?.[key] ?? dictionaries?.en?.[key] ?? key
        }
      },
    },
    uiConversation: {
      events: {
        register(definition) {
          conversationDefinitions.push(definition)
          return () => {}
        },
      },
    },
    inputTriggers: {
      registerSource(source) {
        triggerSources.push(source)
        return () => {}
      },
    },
    workspaces: {
      list: {
        getSnapshot() {
          return {
            items: [
              { workspaceId: 'w1', title: 'dsh-personal-bot', path: 'D:\\Workspace\\dsh-personal-bot' },
              { workspaceId: 'w2', title: 'game-project', path: 'D:\\Workspace\\game_workspace\\game-project' },
            ],
          }
        },
      },
    },
    sessions: {
      list: {
        getSnapshot() {
          return {
            byId: {
              'session-personal': { projectionValues: { agentPreset: 'personal-bot' } },
              'session-other': { projectionValues: { agentPreset: 'standard' } },
            },
          }
        },
      },
      scope(sessionId) {
        if (sessionId !== 'session-personal') return undefined
        const actx = {
          get(name) {
            if (name !== 'conversation') return undefined
            return {
              input: {
                for(received) {
                  assert.equal(received, actx, 'insertDraft resolves the input facade for the same session scope')
                  return {
                    setDraft(text) {
                      draftCalls.push(text)
                    },
                    focus() {
                      draftFocused += 1
                    },
                  }
                },
              },
            }
          },
        }
        return actx
      },
    },
    sidebarRightTabs: {
      register(definition) {
        rightTabTypes.push(definition)
        return () => {}
      },
    },
    sidebarRight: {
      active() {
        return undefined
      },
      isExpanded() {
        return false
      },
      openTab() {},
      hide() {},
      focus() {},
    },
    slots: {
      inject(slot, callback) {
        callback()
      },
      register(options, component) {
        slotRegistrations.push({ options, component })
        return () => {}
      },
    },
  }

  const module = registered.factory((id) => {
    if (id === 'react') return React
    throw new Error(`unexpected client import: ${id}`)
  })
  assert.ok(module.inject.includes('uiWorkspace'))
  assert.ok(module.inject.includes('uiConversation'))
  assert.ok(module.inject.includes('sidebarRight'))
  module.apply(ctx)

  assert.equal(localeRegistrations.length, 1)
  assert.equal(localeRegistrations[0].namespace, 'personal-bot')
  assert.equal(localeRegistrations[0].dictionaries.zh.nav, '个人助手')
  assert.equal(localeRegistrations[0].dictionaries.en.nav, 'Personal Bot')
  assert.equal(localeRegistrations[0].dictionaries.zh.statusNav, '工作台')
  assert.equal(localeRegistrations[0].dictionaries.en.statusNav, 'Workbench')
  assert.equal(localeRegistrations[0].dictionaries.zh.handling, '待处理')
  assert.equal(localeRegistrations[0].dictionaries.zh.typeDecision, '决策')
  assert.equal(localeRegistrations[0].dictionaries.zh.typeUnanswered, '未答复')
  assert.equal(localeRegistrations[0].dictionaries.zh.typeAccept, '验收')
  assert.equal(localeRegistrations[0].dictionaries.zh.pairsTitle, undefined)

  const main = slotRegistrations.find((item) => item.options.name === 'main')
  assert.ok(main, 'registers the main panel')
  assert.equal(main.options.key, 'personal-bot')
  assert.equal(typeof main.component, 'function')

  const panel = slotRegistrations.find((item) => item.options.name === 'sidebar.panellist')
  assert.ok(panel, 'registers the sidebar entry')
  assert.equal(panel.options.id, 'personal-bot')
  assert.equal(panel.options.order, -1)
  assert.equal(typeof panel.options.label, 'function')
  assert.equal(panel.options.label(), '个人助手')
  assert.equal(typeof panel.component, 'function')

  const launcherInjects = main.options.inject()
  assert.equal(typeof launcherInjects.openStatus, 'function')

  const rightBody = slotRegistrations.find(
    (item) => item.options.name === 'sidebar.right.pane.tab' && item.options.key === 'dsh-personal-bot-status',
  )
  assert.ok(rightBody, 'registers the Workbench drawer body')
  const rightInjects = rightBody.options.inject()
  assert.equal(typeof rightInjects.openSession, 'function')
  assert.equal(typeof rightInjects.closeDrawer, 'function')
  const insertedDraft = rightInjects.insertDraft('session-personal', 'fill me')
  assert.deepEqual(insertedDraft, { ok: true })
  assert.deepEqual(draftCalls, ['fill me'], 'insertDraft writes through conversation.input.for(actx).setDraft')
  assert.equal(draftFocused, 1, 'a successful draft focuses the composer')
  assert.deepEqual(
    rightInjects.insertDraft('session-other', 'nope'),
    { ok: false, reason: 'no-session' },
    'insertDraft never falls back to another session',
  )
  assert.ok(
    slotRegistrations.some(
      (item) =>
        item.options.name === 'sidebar.right.pane.tab.title' &&
        item.options.key === 'dsh-personal-bot-status',
    ),
    'registers the drawer title',
  )
  const rightType = rightTabTypes.find((definition) => definition.id === 'dsh-personal-bot-status')
  assert.ok(rightType, 'registers the right-sidebar tab type')
  assert.equal(rightType.kind, 'personal-bot-status')

  // List slots must be registered by id (a key makes the whole bundle fail to activate).
  const welcomeSlot = slotRegistrations.find((item) => item.options.name === 'conversation.hero.options')
  assert.ok(welcomeSlot, 'registers the in-conversation welcome')
  assert.equal(welcomeSlot.options.id, 'personal-bot-welcome')
  const ackSlot = slotRegistrations.find((item) => item.options.name === 'conversation.input.dock')
  assert.ok(ackSlot, 'registers the composer acknowledgement')
  assert.equal(ackSlot.options.id, 'personal-bot-pending-ack')
  assert.match(source, /useProjection\('inbox'\)/, 'queued messages come from the client inbox projection')
  assert.match(source, /pendingSubmissions/, 'client-side queued submissions are counted')

  // 33/35: only the actionable sections remain; the pair list and history are gone.
  assert.doesNotMatch(source, /pairsTitle|pb-wb-pair|showAllPairs|pb-drawer-history|pb-drawer-summary/)
  // 36: every action row shares one shell — content block above, actions block below.
  assert.match(source, /const rowShell = \(/, 'rows with actions use one shared shell')
  assert.ok((source.match(/rowShell\(/g) ?? []).length >= 5, 'decision, unanswered, review and todo rows all use it')
  assert.match(source, /\.pb-wb-body\{display:flex;flex-direction:column/, 'content and actions stack in one column')
  assert.match(source, /\.pb-wb-actions\{display:flex;flex-wrap:wrap/, 'actions sit in their own row')
  assert.match(source, /\.pb-wb-desc\{[^}]*line-clamp:2/, 'descriptions fold at two lines')
  assert.match(source, /\.pb-wb-desc\{[^}]*overflow-wrap:anywhere/, 'long text wraps instead of overflowing')
  assert.match(source, /@container \(max-width: 340px\)/, 'narrow panes stack the action buttons')
  assert.doesNotMatch(source, /\.pb-wb-[^{]*\{[^}]*position:\s*absolute/, 'no row button is floated over the text')
  assert.match(source, /draftQuestion/, 'the unanswered row can pour its quote into the composer')
  assert.match(source, /ignoreQuestion/, 'unanswered questions can be ignored')
  assert.match(source, /\/accept-task/, 'the acceptance gate posts to the host route')
  assert.match(source, /humanizeError/, 'raw error codes are mapped before display')
  assert.match(source, /confirmAccept/, 'destructive accept has a confirmation step')
  assert.match(source, /workspacePickHint/, 'project mode asks the user to pick a project')
  assert.doesNotMatch(source, /inventory\.workspaces\[0\]\?\.workspaceId/, 'project mode must not bind the first project')
  assert.match(source, /const \[drafts/, 'row drafts survive switching between rows')
  assert.match(source, /briefQuestionTexts/, 'transcript questions duplicate the brief are suppressed')
  assert.match(source, /pb-wb-decision-full/, 'expanded decisions show their full text')
  assert.match(source, /visibleDecisions/, 'decisions fold instead of rendering everything')
  assert.match(source, /contextStale/, 'stale context is labelled')
  assert.match(source, /emptyNextHint/, 'empty states point at the next step')
  assert.match(source, /stateErrorBanner/, 'state-file failures get a drawer banner')
  assert.match(source, /STATE_MISSING/, 'a missing state is distinguished from a fresh install')
  assert.match(source, /corruptCopy/, 'a corrupt state reports the preserved copy')
  assert.match(source, /contextPercentLabel/, 'context percent formatting distinguishes missing from zero')
  assert.match(source, /contextNoSample/, 'a missing context sample is explained')
  assert.match(source, /pendingInjection/, 'ledger revision changes are shown separately from stale')

  const header = slotRegistrations.find(
    (item) => item.options.name === 'conversation.session.header.actions',
  )
  assert.ok(header, 'registers the conversation-header status action')
  assert.equal(header.options.id, 'personal-bot-status')
  assert.equal(typeof header.options.inject().openStatus, 'function')
  let opened = 0
  const rendered = header.component({
    useProjection: () => 'personal-bot',
    t: (key) => key,
    openStatus: () => {
      opened += 1
    },
  })
  assert.equal(rendered.type, 'button')
  rendered.props.onClick()
  assert.equal(opened, 1)
  assert.equal(
    header.component({ useProjection: () => 'standard', t: (key) => key, openStatus() {} }),
    null,
    'other workspaces must not show the Personal Bot status action',
  )
  const fallback = header.component({
    useProjection: () => undefined,
    useSessions: (selector) =>
      selector({ byId: { 's-1': { projectionValues: { agentPreset: 'personal-bot' } } } }),
    sessionId: 's-1',
    t: (key) => key,
    openStatus() {},
  })
  assert.equal(fallback.type, 'button')

  const hidden = conversationDefinitions.find((definition) => definition.kind === 'personal-bot-notification')
  assert.ok(hidden, 'registers the hidden notification conversation definition')
  const match = hidden.match({
    type: 'user/message',
    data: { id: 'msg-1', source: { kind: 'personal-bot/notification' } },
  })
  assert.equal(match.exclusive, true)
  assert.equal(hidden.match({ type: 'user/message', data: { id: 'm-2', source: { kind: 'user' } } }), null)
  assert.equal(hidden.buildViewNode(), null)
  const statePack = conversationDefinitions.find((definition) => definition.kind === 'personal-bot-state-pack')
  assert.ok(statePack, 'registers the hidden State Pack definition')
  const packMatch = statePack.match({
    type: 'user/message',
    data: { id: 'msg-pack', source: { kind: 'personal-bot/state-pack' } },
  })
  assert.equal(packMatch.exclusive, true)
  assert.equal(statePack.buildViewNode(), null)

  assert.ok(module.inject.includes('inputTriggers'))
  const projectSource = triggerSources.find((source) => source.name === 'personal-bot-project')
  assert.ok(projectSource, 'registers the @ project source')
  const session = { sessionId: 'session-personal' }
  const request = { query: 'dsh', position: 'inline', drilled: false, signal: new AbortController().signal }
  const rows = await projectSource.candidates(session, request)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].label, 'dsh-personal-bot')
  assert.equal(rows[0].description, 'dsh-personal-bot')
  const empty = await projectSource.candidates(session, { ...request, query: 'zzzz' })
  assert.equal(empty.length, 1)
  assert.equal(empty[0].label, '没有匹配的项目')
  assert.deepEqual(
    await projectSource.candidates({ sessionId: 'session-other' }, request),
    [],
    'project @ only participates in Personal Bot sessions',
  )
  const pick = projectSource.onPick({ candidate: rows[0] })
  assert.equal(pick.insert.source, 'personal-bot-project')
  assert.equal(pick.insert.label, 'dsh-personal-bot')
  assert.equal(JSON.parse(pick.insert.ref).workspaceId, 'w1')
  assert.match(await projectSource.codec.serialize(pick.insert.ref), /dsh-personal-bot/)
})

/**
 * DSH binds no agent preset to a workspace, so the assistant space's own
 * "new session" button creates a blank session with the deployment default.
 * The client must switch those blank sessions to the Personal Bot preset, and
 * the Personal Bot launcher must keep creating its session in that workspace.
 */
test('adopts blank assistant-space sessions and keeps the launcher preset', async (t) => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const previousWindow = globalThis.window
  const previousFetch = globalThis.fetch
  const assistantPath = 'D:\\assistant-space'
  const selected = []
  const listeners = []
  const slotRegistrations = []
  const sent = []
  let connected = null
  let registered
  let snapshot = {
    byId: {
      'blank-assistant': { blank: true, cwd: assistantPath, projectionValues: {} },
      'blank-project': { blank: true, cwd: 'D:\\Workspace\\some-project', projectionValues: {} },
      'blank-personal': {
        blank: true,
        cwd: assistantPath,
        projectionValues: { agentPreset: 'personal-bot' },
      },
      'started-assistant': { blank: false, cwd: assistantPath, projectionValues: {} },
    },
  }
  globalThis.window = {
    __ModuleLoader__: {
      load(definition) {
        registered = definition
      },
    },
  }
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url)
    if (target.endsWith('/state')) {
      return { ok: true, status: 200, json: async () => ({ assistantWorkspace: { path: assistantPath } }) }
    }
    if (target.endsWith('/assistant-workspace')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, path: assistantPath }) }
    }
    return { ok: true, status: 204, json: async () => ({}) }
  }
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
    if (previousFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = previousFetch
  })

  const React = { createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }) }
  const run = new Function('require', source)
  run((id) => {
    if (id === 'react') return React
    throw new Error(`unexpected client import: ${id}`)
  })

  const ctx = {
    effect(callback) {
      return callback()
    },
    locale: {
      register() {
        return () => {}
      },
      bind() {
        return (key) => key
      },
    },
    uiConversation: { events: { register: () => () => {} } },
    inputTriggers: { registerSource: () => () => {} },
    sidebarRightTabs: { register: () => () => {} },
    sidebarRight: { active: () => undefined, isExpanded: () => false, openTab() {}, hide() {} },
    slots: {
      inject(slot, callback) {
        callback()
      },
      register(options) {
        slotRegistrations.push({ options })
        return () => {}
      },
    },
    sessions: {
      list: {
        getSnapshot() {
          return snapshot
        },
        subscribe(listener) {
          listeners.push(listener)
          return () => {}
        },
      },
      async using(sessionId, options, callback) {
        return callback()
      },
      scope() {
        return { get: (name) => (name === 'conversation' ? { send: async (text) => sent.push(text) } : undefined) }
      },
    },
    uiWorkspace: {
      connectWorkspace(workspaceId, options) {
        connected = { workspaceId, options }
        return 'new-session'
      },
      openSession() {},
    },
    workspaces: {
      list: { getSnapshot: () => ({ items: [] }) },
      create: async () => ({ workspaceId: 'w-assistant' }),
      rename: async () => {},
    },
    remote: {
      agentPresets: {
        select: async (sessionId, presetId) => {
          selected.push([sessionId, presetId])
          return { ok: true }
        },
      },
    },
  }

  const module = registered.factory((id) => {
    if (id === 'react') return React
    throw new Error(`unexpected client import: ${id}`)
  })
  ctx.get = (name) => (name === 'workspaces' || name === 'sessions' ? ctx[name] : undefined)
  assert.ok(module.inject.includes('remote:agentPresets'), 'declares the colon-associated preset remote it uses')
  assert.ok(module.inject.includes('uiSession:sessionStatus'), 'declares the colon-associated session status service')
  module.apply(ctx)
  await new Promise((resolve) => setTimeout(resolve, 20))

  assert.deepEqual(selected, [['blank-assistant', 'personal-bot']], 'only blank assistant-space sessions are adopted')

  snapshot = {
    byId: {
      ...snapshot.byId,
      'blank-assistant': { blank: true, cwd: assistantPath, projectionValues: { agentPreset: 'personal-bot' } },
      'blank-new': { blank: true, cwd: assistantPath, projectionValues: {} },
    },
  }
  for (const listener of listeners) listener()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(
    selected,
    [
      ['blank-assistant', 'personal-bot'],
      ['blank-new', 'personal-bot'],
    ],
    'later assistant-space blank sessions are adopted',
  )

  const main = slotRegistrations.find((item) => item.options.name === 'main')
  const launcher = main.options.inject()
  await launcher.startPersonalChat('hello from the launcher')
  assert.equal(connected.workspaceId, 'w-assistant')
  assert.equal(connected.options.agentPreset, 'personal-bot', 'the launcher keeps creating Personal Bot sessions')
  assert.deepEqual(sent, ['hello from the launcher'])
})
