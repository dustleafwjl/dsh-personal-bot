import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

/**
 * The Workbench drawer lives in DSH's right sidebar, whose width is a pixel
 * preference. This boots the browser module with a stub layout so the
 * responsive width (`clamp(360px, 32vw, 560px)`) is verified on the real
 * registration path instead of a copied formula.
 */
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

const React = {
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children }
  },
}

/** Install one browser stub for the whole test and restore it afterwards. */
function installWindow(t, initialWidth) {
  const previousWindow = globalThis.window
  const windowStub = {
    __ModuleLoader__: { load() {} },
    innerWidth: initialWidth,
  }
  globalThis.window = windowStub
  t.after(() => {
    if (globalThis.window !== windowStub) return
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  })
  return windowStub
}

/**
 * Execute the browser module against fresh recording services.
 * @returns the registrations plus every layout write it performed.
 */
function bootClient(viewportWidth) {
  let registered
  globalThis.window.innerWidth = viewportWidth
  globalThis.window.__ModuleLoader__ = {
    load(definition) {
      registered = definition
    },
  }

  const widths = []
  const openedTabs = []
  const rightbarPresentations = []
  const registrations = []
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
    slots: {
      inject(_slot, callback) {
        return callback()
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
    uiConversation: {
      events: {
        register() {
          return () => {}
        },
      },
    },
    inputTriggers: {
      registerSource() {
        return () => {}
      },
    },
    workspaces: {
      list: {
        getSnapshot() {
          return { items: [] }
        },
      },
    },
    sessions: {
      list: {
        getSnapshot() {
          return { byId: {} }
        },
        subscribe() {
          return () => {}
        },
      },
    },
    sidebarRightTabs: {
      register() {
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
      openTab(kind) {
        openedTabs.push(kind)
      },
      hide() {},
      focus() {},
    },
    layout: {
      panels: {
        setRightbar(px) {
          widths.push(px)
        },
      },
      openRightbar(track, fullscreen) {
        rightbarPresentations.push({ track, fullscreen })
      },
    },
  }

  const run = new Function('require', source)
  run((id) => {
    if (id === 'react') return React
    throw new Error(`unexpected client import: ${id}`)
  })
  assert.ok(registered, 'client module registered itself')
  const module = registered.factory((id) => {
    if (id === 'react') return React
    throw new Error(`unexpected client import: ${id}`)
  })
  module.apply(ctx)
  return { ctx, module, widths, openedTabs, rightbarPresentations, registrations }
}

function launcherOpenStatus(registrations) {
  const main = registrations.find((item) => item.options.name === 'main')
  assert.ok(main, 'registers the launcher main panel')
  const openStatus = main.options.inject().openStatus
  assert.equal(typeof openStatus, 'function')
  return openStatus
}

test('the Workbench drawer opens at clamp(360px, 32vw, 560px)', (t) => {
  installWindow(t, 1440)
  for (const [viewport, expected] of [
    [1440, 461],
    [1920, 560],
    [1600, 512],
    [1200, 384],
    [900, 360],
    [800, null],
  ]) {
    const { widths, registrations, openedTabs, rightbarPresentations } = bootClient(viewport)
    if (expected === null) {
      assert.deepEqual(widths, [], `${viewport}px: the fullscreen branch sets no pixel width`)
    } else {
      assert.deepEqual(widths, [expected], `${viewport}px: applies the clamped width once on load`)
    }
    assert.deepEqual(openedTabs, [], 'loading the module must not open the drawer')

    // Opening the drawer also re-applies the width for the current frame and
    // keeps the existing fullscreen request below 900 px.
    launcherOpenStatus(registrations)()
    assert.deepEqual(openedTabs, ['personal-bot-status'])
    if (viewport < 900) {
      assert.deepEqual(rightbarPresentations, [{ track: false, fullscreen: true }])
    } else {
      assert.deepEqual(rightbarPresentations, [])
    }
  }
})

test('opening after a frame resize re-clamps the drawer to the new viewport', (t) => {
  installWindow(t, 1440)
  const { widths, registrations } = bootClient(1440)
  assert.deepEqual(widths, [461])

  // Resize the frame while the app stays loaded: the next open must not reuse
  // the old 461 px preference.
  globalThis.window.innerWidth = 1920
  launcherOpenStatus(registrations)()
  assert.deepEqual(widths, [461, 560])

  // Going narrow skips the pixel width; the overlay request covers the frame.
  globalThis.window.innerWidth = 820
  launcherOpenStatus(registrations)()
  assert.deepEqual(widths, [461, 560])
})

test('the drawer toggle re-applies the clamp only after a viewport change', (t) => {
  installWindow(t, 1440)
  const { widths, registrations } = bootClient(1440)
  const header = registrations.find(
    (item) => item.options.name === 'conversation.session.header.actions',
  )
  assert.ok(header, 'registers the conversation-header toggle')
  const toggle = header.options.inject().openStatus
  assert.equal(typeof toggle, 'function')

  toggle()
  assert.deepEqual(widths, [461], 'the same viewport keeps the current drawer width (drag survives)')

  globalThis.window.innerWidth = 1600
  toggle()
  assert.deepEqual(widths, [461, 512], 'a resized frame is re-clamped on the next open')
})
