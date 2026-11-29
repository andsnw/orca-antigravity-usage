// Components panel: one bar per quota window, the same four agy reports in `-p /usage`.
import {
  atom,
  Badge,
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
  refreshMinutes: number
}

const EMPTY: Snapshot = { reading: null, updatedAt: 0, error: null, refreshMinutes: 15 }
const snapshot = atom<Snapshot>(EMPTY)
const busy = atom(false)
let askedForRefresh = false

async function load(refresh = false): Promise<void> {
  set(busy, true)
  try {
    const next = (await plugin.request('usage.snapshot', { refresh })) as Snapshot
    set(snapshot, next)
    // The worker activates in parallel with the first render; ask it once more if it had nothing yet.
    if (!askedForRefresh && !refresh && next.updatedAt === 0 && next.error === null) {
      askedForRefresh = true
      void load(true)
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

/** Runs once before the first render; polling only reads the worker's cache. */
export function setup(ctx: PanelContext): void {
  void load()
  const timer = setInterval(() => {
    void load()
  }, 60_000)
  ctx.subscriptions.push({ dispose: () => clearInterval(timer) })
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
  const groups = groupsOf(data.reading?.buckets ?? [])
  const hasReading = data.updatedAt > 0 && groups.length > 0

  return (
    <Stack gap="md">
      <Row justify="between" align="center" gap="sm">
        <Heading level={2}>Antigravity quota</Heading>
        <IconButton
          icon="refresh"
          label="Refresh usage"
          tooltip="Run agy -p /usage now"
          disabled={loading}
          onPress={() => void load(true)}
        />
      </Row>

      {!data.updatedAt && !data.error && loading ? (
        <Row justify="center">
          <Spinner label="Reading quota" />
        </Row>
      ) : null}

      {data.error ? (
        <Callout
          tone={hasReading ? 'warning' : 'danger'}
          title={hasReading ? 'Last refresh failed' : 'Usage unavailable'}
        >
          {data.error}
        </Callout>
      ) : null}

      {hasReading
        ? groups.map((group) => (
            <Card key={group.name}>
              <Stack gap="md">
                <Text muted size="xs" weight="semibold">
                  {group.name.toUpperCase()}
                </Text>
                {group.buckets.map((bucket) => (
                  <BucketRow key={bucket.id} bucket={bucket} />
                ))}
              </Stack>
            </Card>
          ))
        : null}

      {data.updatedAt > 0 && !hasReading ? (
        <EmptyState
          title="No quota windows reported"
          description="agy answered without any enabled limit; sign in or update agy if that is unexpected."
          icon="gauge"
        />
      ) : null}

      {data.updatedAt > 0 ? (
        <Row justify="between" align="center" gap="sm">
          <Text muted size="xs">
            Updated <RelativeTime at={data.updatedAt} />
          </Text>
          <Text muted size="xs">
            Auto-refresh every {data.refreshMinutes} min
          </Text>
        </Row>
      ) : null}
    </Stack>
  )
}
