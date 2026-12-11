/**
 * What a background job the program calls `blocked` is waiting on, read from the end of its transcript
 * (Jalez/kehikko#742, #745, #746, #748).
 *
 * `claude agents --json` says a background job is `blocked` both when a permission prompt (or the question
 * tool) is up and when its turn simply ended and it sits at its prompt: the same word for "waiting on the
 * person" and "finished and idle". Its process `status` does not tell them apart either (measured fixtures
 * pair `blocked` with `idle` for both). The transcript does, by the shapes `cutoff.ts` documents:
 *
 *  - **pending**: the newest `tool_use` block of the main thread has no `tool_result` after it. The tool
 *    has not run, and a blocked job is not running it: its permission (or the question tool) is up. What it
 *    waits for is that tool and its input, in the program's own words (`waitingOf`).
 *  - **ended**: after the newest prompt or tool result, an assistant row ended its turn (`stop_reason`
 *    `end_turn` / `stop_sequence` / `max_tokens`) or the program wrote the turn's end (`system`
 *    `turn_duration` / `stop_hook_summary`), and no tool is pending.
 *  - **unknown**: anything else — nothing read, a tail that holds neither. Today's words stand.
 *
 * Rows of a subagent's own thread (`isSidechain`) are not read. Nothing of the transcript is kept but the
 * tool's name and its command, as the permission hook would have said them. Pure.
 */

export type Pending = { tool_name: string; tool_input: unknown }
export type Verdict = { kind: 'ended' } | { kind: 'pending'; asked: Pending } | { kind: 'unknown' }

interface Row {
  type?: unknown
  subtype?: unknown
  isSidechain?: unknown
  isMeta?: unknown
  message?: { content?: unknown; stop_reason?: unknown } | null
}

interface Block {
  type?: unknown
  id?: unknown
  name?: unknown
  input?: unknown
  tool_use_id?: unknown
}

const ENDS = new Set(['end_turn', 'stop_sequence', 'max_tokens'])
const TURN_ENDS = new Set(['turn_duration', 'stop_hook_summary'])

function* rowsOf(text: string): Generator<Row> {
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line.startsWith('{')) continue
    try {
      const row = JSON.parse(line) as unknown
      if (row && typeof row === 'object') yield row as Row
    } catch {
      /* The first line of a tail begins mid-row. */
    }
  }
}

const blocksOf = (row: Row): Block[] => {
  const content = row.message?.content
  return Array.isArray(content) ? content.filter((one): one is Block => typeof one === 'object' && one !== null) : []
}

/** What the end of a transcript says a blocked job waits on. */
export function tailVerdict(text: string): Verdict {
  const pending = new Map<string, Pending>()
  let ended = false
  for (const row of rowsOf(text)) {
    if (row.isSidechain === true) continue
    if (row.type === 'system') {
      if (typeof row.subtype === 'string' && TURN_ENDS.has(row.subtype)) ended = true
      continue
    }
    if (row.type === 'assistant') {
      for (const block of blocksOf(row)) {
        if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
          pending.set(block.id, { tool_name: block.name, tool_input: block.input ?? {} })
          ended = false
        }
      }
      const reason = row.message?.stop_reason
      if (typeof reason === 'string' && ENDS.has(reason)) ended = true
      continue
    }
    if (row.type === 'user') {
      const results = blocksOf(row).filter((one) => one.type === 'tool_result')
      for (const one of results) if (typeof one.tool_use_id === 'string') pending.delete(one.tool_use_id)
      /* A new prompt (not a tool's result, not the program's own meta row) begins a turn. */
      if (!results.length && row.isMeta !== true) ended = false
    }
  }
  const last = [...pending.values()].at(-1)
  if (last) return { kind: 'pending', asked: last }
  return ended ? { kind: 'ended' } : { kind: 'unknown' }
}
