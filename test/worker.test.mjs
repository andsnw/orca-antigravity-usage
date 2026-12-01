import { test } from 'node:test'
import assert from 'node:assert/strict'

// Activates the worker against a stub host with an agy path that does not exist.
// Manual mode: activation runs no agy, so the test only asserts the unread chip, then
// exercises explicit refresh, panel snapshots and the chip click.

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
      get: async () => ({ agyPath: 'definitely-not-agy-xyz' }),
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
      },
      post: async (name, payload) => {
        calls.push({ method: 'panels.post', params: { name, payload } })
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

test('manual mode: no agy run until the person refreshes', async () => {
  const orca = createStubOrca()
  const worker = await import('../src/main.mjs')

  let opened = 0
  await worker.default(orca, { openPanel: () => { opened += 1 }, autoRefresh: false })

  const update = orca.calls.find((call) => call.method === 'statusBar.update')
  assert.ok(update, 'statusBar.update was not called')
  assert.equal(update.params.id, 'quota')
  assert.equal(update.params.text, 'AG —')
  assert.equal(update.params.tone, 'neutral')
  assert.match(update.params.tooltip, /not read yet/)

  const initial = await orca.panelHandlers.get('usage.snapshot')({})
  assert.deepEqual(initial, { reading: null, updatedAt: 0, error: null })

  const refresh = await orca.handlers.get('antigravityUsage.refresh')()
  assert.match(refresh, /failed/i)
  assert.ok(
    orca.calls.some((call) => call.method === 'panels.post' && call.params.name === 'usage.changed')
  )

  const failed = await orca.panelHandlers.get('usage.snapshot')({})
  assert.equal(failed.reading, null)
  assert.match(failed.error, /could not start agy|ENOENT/i)

  const details = await orca.handlers.get('antigravityUsage.details')()
  assert.match(details, /unavailable|failed/i)
  assert.equal(opened, 1)
})

test('auto mode: reads once on activate and keeps a refresh timer', async () => {
  const orca = createStubOrca()
  const worker = await import('../src/main.mjs?auto')
  await worker.default(orca, { openPanel: () => {} })
  try {
    const deadline = Date.now() + 5000
    while (
      !orca.calls.some((call) => call.method === 'panels.post' && call.params.name === 'usage.changed') &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    const snapshot = await orca.panelHandlers.get('usage.snapshot')({})
    assert.ok(snapshot.updatedAt > 0, 'startup read did not run')
    assert.match(snapshot.error, /could not start agy|ENOENT/i)
  } finally {
    worker.deactivate()
  }
})
