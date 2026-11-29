// Parses the JSON envelope agy prints for `-p /usage --output-format json`.
// Shape (agy 1.5.x):
//   { status: "SUCCESS", command: { name: "usage", data: { description?, groups: [
//       { name: "Gemini", buckets: [{ id, name, window: "5h"|"weekly"|..., remaining_fraction, reset_time, disabled }] }
//   ] } } }
// Mirrors Orca 1.4.279's antigravity-usage-response.ts parser.

const SESSION_WINDOW_MINUTES = 300
const WEEKLY_WINDOW_MINUTES = 10_080

function isRecord(value) {
  return typeof value === 'object' && value !== null
}

function readString(value) {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function windowMinutesFor(window) {
  if (window === 'weekly') return WEEKLY_WINDOW_MINUTES
  if (window === '5h') return SESSION_WINDOW_MINUTES
  return 0
}

function parseResetsAt(value) {
  const text = readString(value)
  if (!text) return null
  const parsed = new Date(text).getTime()
  return Number.isFinite(parsed) ? parsed : null
}

/** Buckets where the quota is disabled are unmetered, so they are not shown. */
export function parseUsageEnvelope(value) {
  if (!isRecord(value) || readString(value.status) !== 'SUCCESS') return null
  const command = value.command
  if (!isRecord(command) || readString(command.name) !== 'usage') return null
  const data = command.data
  if (!isRecord(data) || !Array.isArray(data.groups)) return null

  const buckets = []
  for (const group of data.groups) {
    if (!isRecord(group)) continue
    const groupName = readString(group.name)
    const rawBuckets = Array.isArray(group.buckets) ? group.buckets : []
    if (!groupName) continue
    const enabled = rawBuckets.filter((bucket) => isRecord(bucket) && bucket.disabled !== true)
    for (const raw of enabled) {
      const id = readString(raw.id)
      const fraction = raw.remaining_fraction
      if (!id || typeof fraction !== 'number' || !Number.isFinite(fraction)) continue
      const windowName = readString(raw.name)
      buckets.push({
        id,
        group: groupName,
        name: enabled.length > 1 && windowName ? `${groupName} · ${windowName}` : groupName,
        ...(windowName ? { windowName } : {}),
        windowMinutes: windowMinutesFor(readString(raw.window)),
        usedPercent: Math.min(100, Math.max(0, Math.round((1 - fraction) * 100))),
        resetsAt: parseResetsAt(raw.reset_time)
      })
    }
  }
  if (data.groups.length > 0 && buckets.length === 0) return null

  return { buckets, description: readString(data.description) }
}

/** agy may log noise around the JSON envelope; scan one line at a time. */
export function parseUsageStdout(stdout) {
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    try {
      const parsed = parseUsageEnvelope(JSON.parse(trimmed))
      if (parsed !== null) return parsed
    } catch {
      // Not the envelope line.
    }
  }
  return null
}

/** agy's own error text from `{"status":"ERROR","error":...}`. */
export function parseErrorStdout(stdout) {
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    try {
      const value = JSON.parse(trimmed)
      if (isRecord(value) && readString(value.status) === 'ERROR') return readString(value.error)
    } catch {
      // Not an envelope.
    }
  }
  return null
}

/** The bucket closest to its limit, i.e. the headroom that matters most. */
export function worstBucket(reading) {
  let worst = null
  for (const bucket of reading?.buckets ?? []) {
    if (!worst || bucket.usedPercent > worst.usedPercent) worst = bucket
  }
  return worst
}

function windowLabel(bucket) {
  if (bucket.windowMinutes === SESSION_WINDOW_MINUTES) return '5h'
  if (bucket.windowMinutes === WEEKLY_WINDOW_MINUTES) return '7d'
  return bucket.name
}

function formatReset(resetsAt) {
  if (!resetsAt) return ''
  const minutes = Math.round((resetsAt - Date.now()) / 60_000)
  if (minutes <= 0) return 'resets now'
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  const inText = hours > 0 ? `${hours}h${rest > 0 ? ` ${rest}m` : ''}` : `${rest}m`
  return `resets in ${inText}`
}

/** Status bar text: the worst window only, so the chip stays short. */
export function statusText(reading) {
  const worst = worstBucket(reading)
  return worst ? `AG ${worst.usedPercent}%` : 'AG ...'
}

export function statusTone(reading) {
  const worst = worstBucket(reading)
  if (!worst) return 'neutral'
  if (worst.usedPercent >= 95) return 'danger'
  if (worst.usedPercent >= 80) return 'warning'
  return 'neutral'
}

/** Orca's statusBar.update rejects tooltips longer than this. */
export const MAX_TOOLTIP_LENGTH = 256

/** Hover text must fit Orca's limit; cut at a line boundary and mark the cut. */
export function clampTooltip(text) {
  if (text.length <= MAX_TOOLTIP_LENGTH) return text
  const cut = text.slice(0, MAX_TOOLTIP_LENGTH - 1)
  const lastNewline = cut.lastIndexOf('\n')
  const body = lastNewline > MAX_TOOLTIP_LENGTH / 2 ? cut.slice(0, lastNewline) : cut
  return `${body.trimEnd()}…`
}

/** Hover text and the details command output. */
export function describeUsage(reading, updatedAt) {
  if (!reading) return 'Antigravity usage unavailable'
  const labels = reading.buckets.map(windowLabel)
  const counts = new Map()
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1)
  const lines = []
  reading.buckets.forEach((bucket, index) => {
    const label =
      counts.get(labels[index]) > 1
        ? `${bucket.group} · ${bucket.windowName ?? bucket.name}`
        : labels[index]
    const reset = formatReset(bucket.resetsAt)
    lines.push(`${label}: ${bucket.usedPercent}% used${reset ? ` (${reset})` : ''}`)
  })
  if (reading.description) lines.push(reading.description)
  if (updatedAt) lines.push(`Updated ${new Date(updatedAt).toLocaleTimeString()}`)
  return lines.join('\n')
}
