import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  clampTooltip,
  describeUsage,
  parseErrorStdout,
  parseUsageStdout,
  statusText,
  statusTone,
  worstBucket
} from '../src/parse.mjs'

// Trimmed real envelope shape from agy 1.5.x `-p /usage --output-format json`.
const ENVELOPE = {
  status: 'SUCCESS',
  command: {
    name: 'usage',
    data: {
      description: 'Google AI Pro',
      groups: [
        {
          name: 'Gemini',
          buckets: [
            {
              id: 'gemini-5h',
              name: '5h limit',
              window: '5h',
              remaining_fraction: 0.62,
              reset_time: new Date(Date.now() + 90 * 60_000).toISOString()
            },
            {
              id: 'gemini-weekly',
              name: 'Weekly limit',
              window: 'weekly',
              remaining_fraction: 0.9,
              reset_time: new Date(Date.now() + 3 * 24 * 3600_000).toISOString()
            }
          ]
        },
        {
          name: 'Third party',
          buckets: [
            { id: '3p-5h', name: 'Claude 5h', window: '5h', remaining_fraction: 0.2 },
            { id: '3p-off', name: 'Disabled', window: '5h', remaining_fraction: 0, disabled: true }
          ]
        },
        {
          name: 'Unknown window',
          buckets: [{ id: 'daily', name: 'Daily', window: 'daily', remaining_fraction: 0.5 }]
        }
      ]
    }
  }
}

test('parses windows, skips disabled buckets, keeps unknown windows', () => {
  const reading = parseUsageStdout(`some log line\n${JSON.stringify(ENVELOPE)}\n`)
  assert.ok(reading)
  assert.equal(reading.description, 'Google AI Pro')
  assert.deepEqual(
    reading.buckets.map((b) => [b.id, b.usedPercent, b.windowMinutes]),
    [
      ['gemini-5h', 38, 300],
      ['gemini-weekly', 10, 10_080],
      ['3p-5h', 80, 300],
      ['daily', 50, 0]
    ]
  )
  assert.equal(worstBucket(reading).id, '3p-5h')
  assert.equal(statusText(reading), 'AG 80%')
  assert.equal(statusTone(reading), 'warning')
})

test('rounds remaining fraction to whole used percent, clamped', () => {
  const reading = parseUsageStdout(
    JSON.stringify({
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: { groups: [{ name: 'G', buckets: [{ id: 'a', window: '5h', remaining_fraction: 0.005 }] }] }
      }
    })
  )
  assert.equal(reading.buckets[0].usedPercent, 100)
  assert.equal(statusTone(reading), 'danger')
})

test('ignores prompts, errors and malformed lines', () => {
  assert.equal(parseUsageStdout('hello\n{"status":"ERROR","error":"quota"}\n'), null)
  assert.equal(parseUsageStdout('{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[]}}}').buckets.length, 0)
})

test('reads the error envelope', () => {
  assert.equal(parseErrorStdout('{"status":"ERROR","error":"Individual quota reached."}\n'), 'Individual quota reached.')
  assert.equal(parseErrorStdout('ok'), null)
})

test('describes each bucket with reset countdown', () => {
  const reading = parseUsageStdout(JSON.stringify(ENVELOPE))
  const text = describeUsage(reading, 0)
  assert.match(text, /Gemini · 5h limit: 38% used \(resets in 1h 30m\)/)
  assert.match(text, /7d: 10% used \(resets in 72h\)/)
  assert.match(text, /Third party · Claude 5h: 80% used/)
  assert.match(text, /Google AI Pro/)
  assert.doesNotMatch(text, /Disabled/)
})

test('clamps the tooltip to Orca\'s 256 character limit', () => {
  const buckets = Array.from({ length: 20 }, (_, index) => ({
    id: `b${index}`,
    group: 'Group',
    name: `Group · model-${index}`,
    windowName: `model-${index}`,
    windowMinutes: 300,
    usedPercent: 50,
    resetsAt: Date.now() + 3_600_000
  }))
  const text = describeUsage({ buckets, description: 'Google AI Pro' }, Date.now())
  assert.ok(text.length > 256)
  const clamped = clampTooltip(text)
  assert.ok(clamped.length <= 256, `tooltip was ${clamped.length} characters`)
  assert.ok(clamped.endsWith('…'))
  assert.match(clamped, /Group · model-0: 50% used/)

  const short = 'Antigravity usage'
  assert.equal(clampTooltip(short), short)
})

test('empty reading has no window chip', () => {
  const reading = { buckets: [], description: null }
  assert.equal(statusText(reading), 'AG ...')
  assert.equal(statusTone(reading), 'neutral')
})
