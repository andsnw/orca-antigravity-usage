// Components panel: one bar per quota window, refreshed only when the person asks.
import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  EmptyState,
  Heading,
  IconButton,
  Progress,
  RelativeTime,
  read,
  Row,
  set,
  Spinner,
  Stack,
  Text,
  plugin,
  type PanelContext
} from 'orca'

type Bucket = {
  id: string
  group: string
  name: string
  windowName?: string
  usedPercent: number
  resetsAt: number | null
}

type Snapshot = {
  reading: { buckets: Bucket[]; description?: string | null } | null
  updatedAt: number
  error: string | null
}

const EMPTY: Snapshot = { reading: null, updatedAt: 0, error: null }
const snapshot = atom<Snapshot>(EMPTY)
const busy = atom(false)
const showUpdated = atom(false)
let updatedTimer: number | undefined

async function load(refresh = false): Promise<void> {
  set(busy, true)
  try {
    const next = (await plugin.request('usage.snapshot', { refresh })) as Snapshot
    set(snapshot, next)
    if (refresh && !next.error) {
      set(showUpdated, true)
      clearTimeout(updatedTimer)
      updatedTimer = setTimeout(() => set(showUpdated, false), 3000)
    }
  } catch (error) {
    set(snapshot, {
      ...read(snapshot),
      error: error instanceof Error ? error.message : String(error)
    })
  } finally {
    set(busy, false)
  }
}

/** Load the cached snapshot once and follow refreshes the worker announces. */
export function setup(ctx: PanelContext): void {
  void load()
  ctx.subscriptions.push(
    plugin.on('usage.changed', (payload) => {
      set(snapshot, payload as Snapshot)
      set(showUpdated, true)
      clearTimeout(updatedTimer)
      updatedTimer = setTimeout(() => set(showUpdated, false), 3000)
    })
  )
}

function toneFor(usedPercent: number): 'neutral' | 'success' | 'warning' | 'danger' {
  if (usedPercent >= 95) return 'danger'
  if (usedPercent >= 80) return 'warning'
  if (usedPercent === 0) return 'success'
  return 'neutral'
}

function groupsOf(buckets: readonly Bucket[]): { name: string; buckets: Bucket[] }[] {
  const groups: { name: string; buckets: Bucket[] }[] = []
  for (const bucket of buckets) {
    const existing = groups.find((group) => group.name === bucket.group)
    if (existing) existing.buckets.push(bucket)
    else groups.push({ name: bucket.group, buckets: [bucket] })
  }
  return groups
}

function BucketRow({ bucket }: { bucket: Bucket }) {
  const available = bucket.usedPercent === 0
  const title = bucket.windowName ?? bucket.name
  return (
    <Stack gap="xs">
      <Row justify="between" align="center" gap="sm">
        <Text weight="medium">{title}</Text>
        <Badge tone={toneFor(bucket.usedPercent)}>
          {available ? 'Quota available' : `${bucket.usedPercent}% used`}
        </Badge>
      </Row>
      <Progress label={`${bucket.group} ${title}`} labelHidden value={bucket.usedPercent} />
      <Text muted size="xs">
        {bucket.resetsAt && bucket.resetsAt > Date.now() ? (
          <>
            Resets <RelativeTime at={bucket.resetsAt} />
          </>
        ) : (
          'No reset scheduled'
        )}
      </Text>
    </Stack>
  )
}

export default function Panel() {
  const data = read(snapshot)
  const loading = read(busy)
  const updated = read(showUpdated)
  const groups = groupsOf(data.reading?.buckets ?? [])
  const hasReading = data.updatedAt > 0 && groups.length > 0

  return (
    <Stack gap="md">
      <Row justify="between" align="center" gap="sm">
        <Stack gap="xs">
          <Row gap="xs" align="center">
            <Heading level={2}>Antigravity quota</Heading>
            {updated ? <Badge tone="success">Updated</Badge> : null}
          </Row>
          <Text muted size="xs">
            Manual refresh · agy -p /usage
          </Text>
        </Stack>
        <IconButton
          icon="refresh"
          label="Refresh usage"
          tooltip="Run agy -p /usage now"
          disabled={loading}
          onPress={() => void load(true)}
        />
      </Row>

      {loading ? (
        <Callout tone="accent" icon="refresh" title="Refreshing quota">
          <Row gap="sm" align="center">
            <Spinner label="Running agy -p /usage" />
            <Text size="xs" muted>
              Running agy -p /usage…
            </Text>
          </Row>
        </Callout>
      ) : null}

      {data.error ? (
        <Callout
          tone={hasReading ? 'warning' : 'danger'}
          title={hasReading ? 'Last refresh failed' : 'Usage unavailable'}
        >
          {data.error}
        </Callout>
      ) : null}

      {!hasReading && !loading && !data.error ? (
        <Stack gap="sm">
          <EmptyState
            title="No reading yet"
            description="Manual mode: nothing runs in the background. Refresh once to read agy -p /usage."
            icon="gauge"
          />
          <Button icon="refresh" onPress={() => void load(true)}>
            Refresh now
          </Button>
        </Stack>
      ) : null}

      {hasReading
        ? groups.map((group) => (
            <Card key={group.name} title={group.name}>
              <Stack gap="md">
                {group.buckets.map((bucket) => (
                  <BucketRow key={bucket.id} bucket={bucket} />
                ))}
              </Stack>
            </Card>
          ))
        : null}

      {data.updatedAt > 0 ? (
        <Row justify="between" align="center" gap="sm">
          <Text muted size="xs">
            Updated <RelativeTime at={data.updatedAt} />
          </Text>
          <Text muted size="xs">
            Manual refresh only
          </Text>
        </Row>
      ) : null}
    </Stack>
  )
}
