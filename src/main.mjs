import { spawn } from 'node:child_process'
import {
  clampTooltip,
  describeSummary,
  parseErrorStdout,
  parseUsageStdout,
  statusText,
  statusTone
} from './parse.mjs'

// Reads once at startup, then every AUTO_REFRESH_MS; a chip click, panel refresh or command
// reads immediately. Same command as Orca's removed fetcher: print-mode /usage, JSON envelope,
// no auto-update.
const USAGE_ARGS = ['-p', '/usage', '--output-format', 'json', '--print-timeout', '20s']
const RUN_TIMEOUT_MS = 30_000
const AUTO_REFRESH_MS = 10 * 60_000
const MAX_OUTPUT_BYTES = 512 * 1024
const ITEM_ID = 'quota'
const PANEL_ID = 'quota'

let orcaRef = null
let inflight = null
let lastReading = null
let lastError = null
let lastUpdatedAt = 0
let autoTimer = null

export default async function activate(orca, options = {}) {
  orcaRef = orca
  const openPanel = options.openPanel ?? openUsagePanel

  orca.commands.register('antigravityUsage.refresh', async () => {
    await refresh()
    return lastError
      ? `Antigravity usage failed: ${lastError}`
      : `Antigravity usage refreshed at ${new Date(lastUpdatedAt).toLocaleTimeString()}`
  })

  orca.commands.register('antigravityUsage.details', async () => {
    await refresh()
    openPanel()
    const summary = describeSummary(lastReading, lastUpdatedAt)
    return lastReading && lastError
      ? `${summary} · last refresh failed: ${lastError}`
      : lastReading
        ? summary
        : `Antigravity usage unavailable: ${lastError ?? 'no reading yet'}`
  })

  // Open the "Antigravity Usage" panel for the four bars; the toast has one line only.
  orca.panels.handle('usage.snapshot', async (input) => {
    if (input && input.refresh === true) await refresh()
    return {
      reading: lastReading,
      updatedAt: lastUpdatedAt,
      error: lastError
    }
  })

  await updateStatusBar()

  if (options.autoRefresh ?? true) {
    void refresh()
    autoTimer = setInterval(() => void refresh(), AUTO_REFRESH_MS)
  }
}

export function deactivate() {
  clearInterval(autoTimer)
  autoTimer = null
}

async function readSettings() {
  const values = await orcaRef.settings.get()
  const path = typeof values.agyPath === 'string' ? values.agyPath.trim() : ''
  return path || 'agy'
}

async function refresh() {
  if (inflight) return inflight
  const run = (async () => {
    const agyPath = await readSettings()
    const result = await runAgy(agyPath)
    if (result.ok) {
      lastReading = result.reading
      lastError = null
    } else {
      lastError = result.error
    }
    lastUpdatedAt = Date.now()
    await updateStatusBar()
    try {
      await orcaRef.panels.post('usage.changed', {
        reading: lastReading,
        updatedAt: lastUpdatedAt,
        error: lastError
      })
    } catch (error) {
      orcaRef.log(`panels.post failed: ${messageOf(error)}`)
    }
  })()
  inflight = run
  try {
    await run
  } finally {
    inflight = null
  }
}

function runAgy(agyPath) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(agyPath, USAGE_ARGS, {
        env: { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      })
    } catch (error) {
      resolve({ ok: false, error: `could not start agy: ${messageOf(error)}` })
      return
    }

    let settled = false
    let timer = null
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }

    let stdout = ''
    let stderr = ''
    let bytes = 0
    timer = setTimeout(() => {
      child.kill()
      finish({ ok: false, error: `agy did not answer within ${RUN_TIMEOUT_MS / 1000}s` })
    }, RUN_TIMEOUT_MS)

    child.on('error', (error) => finish({ ok: false, error: `could not start agy: ${error.message}` }))
    child.stdout.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes <= MAX_OUTPUT_BYTES) stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk) => {
      bytes += chunk.length
      if (stderr.length < 8192) stderr += chunk.toString('utf8')
    })
    child.on('close', (code) => {
      const reading = parseUsageStdout(stdout)
      if (reading) {
        finish({ ok: true, reading })
        return
      }
      const envelopeError = parseErrorStdout(stdout)
      const detail = (envelopeError ?? stderr ?? '').trim() || stdout.trim()
      const lastLines = detail.split('\n').slice(-3).join(' ').slice(0, 500)
      finish({ ok: false, error: lastLines || `agy exited with code ${code}` })
    })
  })
}

async function updateStatusBar() {
  const text = lastReading ? statusText(lastReading) : 'AG —'
  const tone = lastReading ? statusTone(lastReading) : lastError ? 'warning' : 'neutral'
  const updated = lastUpdatedAt ? new Date(lastUpdatedAt).toLocaleTimeString() : ''
  const tooltip = clampTooltip(
    lastReading
      ? `Remaining · ${describeSummary(lastReading, lastUpdatedAt)}${lastError ? ` · last refresh failed: ${lastError}` : ''} · click to refresh, or open the Antigravity Usage panel`
      : lastError
        ? `Antigravity usage: ${lastError} · click to retry`
        : 'Antigravity usage: not read yet · click to refresh'
  )
  try {
    await orcaRef.host.call('statusBar.update', { id: ITEM_ID, text, tone, tooltip })
  } catch (error) {
    orcaRef.log(`statusBar.update failed: ${messageOf(error)}${updated ? ` (${updated})` : ''}`)
  }
}

/** Installed path ends in plugins/<publisher>.<id>/<contentHash>/src/main.mjs. */
function installedPluginKey() {
  for (const segment of import.meta.url.split('/')) {
    if (/^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9-]*$/.test(segment)) return segment
  }
  return 'local.antigravity-usage'
}

/**
 * Orca has no host method that opens a panel, so ask the CLI; it shows the panel in the
 * right sidebar without taking focus. Synchronous so the click's summary stays the toast.
 */
function openUsagePanel() {
  const cli = process.env.ORCA_CLI_COMMAND || 'orca'
  try {
    const child = spawn(cli, ['plugin', 'open', installedPluginKey(), '--panel', PANEL_ID], {
      windowsHide: true,
      stdio: 'ignore',
      detached: true
    })
    child.on('error', (error) => orcaRef.log(`plugin open failed: ${messageOf(error)}`))
    child.unref()
  } catch (error) {
    orcaRef.log(`plugin open failed: ${messageOf(error)}`)
  }
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
