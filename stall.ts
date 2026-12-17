/**
 * The stall log: a line whenever this process's one thread was held for longer than a person waits without
 * noticing (`HELD_MS`), naming what was under way. The host gives a module a few seconds to answer and then shows
 * it as not answering; on a work computer that was this module, and nothing said why. With this line, its log does.
 *
 * How: a clock that should tick every `EVERY_MS` (unref'd: it never keeps the process up) while there is something to
 * time: work begun with `during` (its first `WAIT_MOST_MS`), a terminal that prints (`stir`), and `TAIL_MS` after either.
 * It sleeps otherwise: ticking always, it woke an idle computer 600 times a minute. When a tick comes late,
 * the thread was busy with something synchronous for that long — the lateness is how long, give or take one tick.
 * What was under way is what was begun with `during` and not yet finished, and the last thing begun: a request's
 * method and path (ids taken out), or a phase such as a launch. Never a file's contents, a title, a project's path
 * or a session's name: the line says what kind of work, not whose.
 */

/** Held longer than this is said. */
export const HELD_MS = 200
/** How often the clock ticks: a hold longer than `HELD_MS + EVERY_MS` is always caught. */
export const EVERY_MS = 100
/** How long the clock goes on after the last thing begun, finished or printed: what those set off is still timed. */
export const TAIL_MS = 1000
/** How long one thing under way keeps the clock going: an install or a held answer waits far longer than it works. */
export const WAIT_MOST_MS = 5000

interface Under {
  label: string
  since: number
  /** When it finished; null while it is under way. */
  ended: number | null
}

const under = new Map<number, Under>()
/** The last few that finished: a hold is caught by the next tick, after the work that held it is over. */
const ended: Under[] = []
const ENDED_KEPT = 16
let next = 0
let last: Under | null = null

/** Wakes the clock; null while no stall log runs. */
let wake: (() => void) | null = null
/** Something happens on this thread that `during` does not name: a terminal printed. The clock runs for `TAIL_MS`. */
export function stir(): void {
  wake?.()
}

function finish(id: number): void {
  const entry = under.get(id)
  if (!entry) return
  under.delete(id)
  entry.ended = performance.now()
  stir()
  ended.push(entry)
  if (ended.length > ENDED_KEPT) ended.shift()
}

/** What `label` names is under way while `run` runs (to its end, when it is async). Its answer, as it answered. */
export function during<T>(label: string, run: () => T): T {
  const id = (next += 1)
  const entry: Under = { label: plain(label), since: performance.now(), ended: null }
  under.set(id, entry)
  last = entry
  stir()
  let answer: T
  try {
    answer = run()
  } catch (error) {
    finish(id)
    throw error
  }
  if (answer instanceof Promise) {
    return answer.finally(() => finish(id)) as T
  }
  finish(id)
  return answer
}

/** A label with nothing of anybody's in it: ids, tokens and long numbers out, short. */
export function plain(label: string): string {
  return label
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/[A-Za-z0-9_-]{22,}/g, ':token')
    .replace(/\d{4,}/g, ':n')
    .slice(0, 80)
}

/** The line for a hold of `heldMs` that ended `now`: what was under way during it — still, or finished since it began. */
export function stallLine(heldMs: number, now = performance.now()): string {
  const from = now - heldMs
  const overlapping = [...ended.filter((one) => one.ended! >= from), ...under.values()].slice(-4)
  const said = overlapping.map((one) => `${one.label} (${Math.round((one.ended ?? now) - one.since)} ms${one.ended === null ? ', still' : ''})`)
  const begun = last ? `${last.label}, ${Math.round(now - last.since)} ms ago` : 'nothing'
  return `claude: the event loop was held for about ${Math.round(heldMs)} ms; under way: ${said.length ? said.join(', ') : 'nothing'}; last begun: ${begun}`
}

export interface StallLog {
  stop(): void
  /** Whether the clock ticks now. */
  ticking(): boolean
}

/** Start the log. Its clock ticks only while there is something to time. `stop` ends it. One per process: a second start is the first's. */
let running: StallLog | null = null
export function startStallLog(log: (line: string) => void, options: { heldMs?: number; everyMs?: number; tailMs?: number; waitMostMs?: number } = {}): StallLog {
  if (running) return running
  const heldMs = options.heldMs ?? HELD_MS
  const everyMs = options.everyMs ?? EVERY_MS
  const tailMs = options.tailMs ?? TAIL_MS
  const waitMostMs = options.waitMostMs ?? WAIT_MOST_MS
  let expected = 0
  let stirred = 0
  let timer: ReturnType<typeof setInterval> | null = null
  const rest = () => {
    if (timer) clearInterval(timer)
    timer = null
  }
  const tick = () => {
    const now = performance.now()
    const late = now - expected
    expected = now + everyMs
    if (late > heldMs) log(stallLine(late, now))
    if (now - stirred <= tailMs) return
    for (const one of under.values()) if (now - one.since <= waitMostMs) return
    rest()
  }
  wake = () => {
    stirred = performance.now()
    if (timer) return
    expected = stirred + everyMs
    timer = setInterval(tick, everyMs)
    timer.unref?.()
  }
  /* A start is work too: what it sets off is timed. */
  wake()
  running = {
    stop: () => {
      rest()
      wake = null
      running = null
    },
    ticking: () => timer !== null,
  }
  return running
}
