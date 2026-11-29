import { test } from 'node:test'
import assert from 'node:assert/strict'

// Activates the worker against a stub host with an agy path that does not exist.
// This exercises settings, command registration and statusBar.update without running agy.

function createStubOrca() {
  const calls = []
  const handlers = new Map()
  return {
    calls,
    handlers,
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

  await worker.default(orca)

  const deadline = Date.now() + 5_000
  while (orca.calls.length === 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25))
  }

  assert.equal(orca.handlers.size, 2)
  const update = orca.calls.find((call) => call.method === 'statusBar.update')
  assert.ok(update, 'statusBar.update was not called')
  assert.equal(update.params.id, 'quota')
  assert.equal(update.params.text, 'AG —')
  assert.equal(update.params.tone, 'warning')
  assert.match(update.params.tooltip, /could not start agy|ENOENT/i)

  const details = await orca.handlers.get('antigravityUsage.details')()
  assert.match(details, /unavailable/i)

  const refresh = await orca.handlers.get('antigravityUsage.refresh')()
  assert.match(refresh, /failed/i)
})
