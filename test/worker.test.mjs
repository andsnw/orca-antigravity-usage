import { test } from 'node:test'
import assert from 'node:assert/strict'

// Activates the worker against a stub host with an agy path that does not exist.
// This exercises settings, command registration and statusBar.update without running agy.

function createStubOrca() {
  const calls = []
  const handlers = new Map()
  const panelHandlers = new Map()
  return {
    calls,
    handlers,
    panelHandlers,
    api: { major: 1, minor: 10 },
    settings: {
      get: async () => ({ agyPath: 'definitely-not-agy-xyz', refreshMinutes: 5 }),
      onDidChange: () => ({ dispose() {} })
    },
    commands: {
      register: (id, handler) => {
        handlers.set(id, handler)
        return { dispose() {} }
      }
    },
    panels: {
      handle: (name, handler) => {
        panelHandlers.set(name, handler)
        return { dispose() {} }
      }
    },
    host: {
      call: async (method, params) => {
        calls.push({ method, params })
        return { ok: true }
      }
    },
    log: () => {}
  }
}

test('activation reports an unstartable agy through the status bar', async (t) => {
  const orca = createStubOrca()
  const worker = await import('../src/main.mjs')
  t.after(() => worker.deactivate())

  let opened = 0
  await worker.default(orca, { openPanel: () => { opened += 1 } })

  const deadline = Date.now() + 5_000
  while (orca.calls.length === 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25))
  }

  assert.equal(orca.handlers.size, 2)
  assert.ok(orca.panelHandlers.has('usage.snapshot'))
  const update = orca.calls.find((call) => call.method === 'statusBar.update')
  assert.ok(update, 'statusBar.update was not called')
  assert.equal(update.params.id, 'quota')
  assert.equal(update.params.text, 'AG —')
  assert.equal(update.params.tone, 'warning')
  assert.match(update.params.tooltip, /could not start agy|ENOENT/i)

  const details = await orca.handlers.get('antigravityUsage.details')()
  assert.match(details, /unavailable/i)
  assert.equal(opened, 1)

  const refresh = await orca.handlers.get('antigravityUsage.refresh')()
  assert.match(refresh, /failed/i)

  const snapshot = await orca.panelHandlers.get('usage.snapshot')({})
  assert.equal(snapshot.reading, null)
  assert.equal(snapshot.refreshMinutes, 5)
  assert.match(snapshot.error, /could not start agy|ENOENT/i)
})
