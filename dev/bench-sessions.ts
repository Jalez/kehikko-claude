/**
 * How long the program's `sessions` listing holds this process's one thread, cold, for a project's real records
 * (read only): one caller, and `N` callers at once — what a burst of `/api/kehikot/place` asks at a start does
 * (`headsOf`, once per request until the first answers). Meanwhile a clock that should tick every 10 ms says the
 * longest the thread went without a turn: what a `/healthz` waiting in that time waited.
 *
 *   bun dev/bench-sessions.ts <project folder> [N]
 */
import { PROGRAM } from '../program.ts'

const project = process.argv[2]
const callers = Number(process.argv[3] ?? 20)
if (!project) throw new Error('usage: bun dev/bench-sessions.ts <project folder> [N]')

function clock(): () => number {
  let last = performance.now()
  let worst = 0
  let ticks = 0
  const timer = setInterval(() => {
    ticks += 1
    const now = performance.now()
    worst = Math.max(worst, now - last - 10)
    last = now
  }, 10)
  return () => {
    worst = Math.max(worst, performance.now() - last - 10)
    clearInterval(timer)
    return Math.round(worst)
  }
}

async function measure(label: string, n: number): Promise<void> {
  const stop = clock()
  const began = performance.now()
  const lists = await Promise.all(Array.from({ length: n }, () => PROGRAM.sessions(project)))
  const took = Math.round(performance.now() - began)
  console.log(`${label}: ${n} caller(s), ${lists[0]!.length} sessions, ${took} ms in all, longest held ${stop()} ms`)
}

/* Each `measure` cold: a fresh process per run is the honest cold start, so one kind per process. */
const kind = process.argv[4] ?? 'burst'
if (kind === 'one') await measure('cold, one', 1)
else await measure('cold, burst', callers)
await measure('warm, burst', callers)
