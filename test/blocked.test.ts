import { describe, expect, test } from 'bun:test'

import { tailVerdict } from '../blocked.ts'
import { waitingOf } from '../live.ts'

/*
 * What a blocked background job waits on, by the end of its transcript (#742, #746, #748). Rows in the shapes
 * Claude Code writes (see `test/transcripts.ts`, `cutoff.ts`): an assistant row per content block, a tool's result
 * as a user row, the turn's end as a system row. Nothing here is anybody's conversation.
 */

const at = (n: number) => `2026-12-10T10:00:0${n}.000Z`
const prompt = (n: number, text = 'go on') => JSON.stringify({ type: 'user', isSidechain: false, message: { role: 'user', content: text }, timestamp: at(n), promptSource: 'typed' })
const tool = (n: number, id: string, name: string, input: unknown, stop: string | null = 'tool_use') =>
  JSON.stringify({ type: 'assistant', isSidechain: false, message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }], stop_reason: stop }, timestamp: at(n) })
const result = (n: number, id: string, content = 'ok') => JSON.stringify({ type: 'user', isSidechain: false, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] }, timestamp: at(n) })
const text = (n: number, stop: string | null) => JSON.stringify({ type: 'assistant', isSidechain: false, message: { role: 'assistant', content: [{ type: 'text', text: '…' }], stop_reason: stop }, timestamp: at(n) })
const ended = (n: number) => JSON.stringify({ type: 'system', subtype: 'turn_duration', durationMs: 1200, timestamp: at(n) })
const meta = (n: number) => JSON.stringify({ type: 'user', isSidechain: false, isMeta: true, message: { role: 'user', content: '<command-name>/clear</command-name>' }, timestamp: at(n) })
const tail = (...rows: string[]) => rows.join('\n')

describe('the end of a blocked job’s transcript', () => {
  test('a tool that has not run is pending: its name and command, as the permission hook says them', () => {
    const verdict = tailVerdict(tail(prompt(1), tool(2, 'toolu_1', 'Bash', { command: 'git fetch origin && git log -1', description: 'look' })))
    expect(verdict).toEqual({ kind: 'pending', asked: { tool_name: 'Bash', tool_input: { command: 'git fetch origin && git log -1', description: 'look' } } })
    expect(waitingOf(verdict.kind === 'pending' ? verdict.asked : null)).toEqual({ permission: { tool: 'Bash', command: 'git fetch origin && git log -1' } })
  })

  test('a stop_reason Claude Code left out does not matter: the missing result does', () => {
    expect(tailVerdict(tail(prompt(1), tool(2, 'toolu_1', 'Edit', { file_path: '/p/a.ts' }, null))).kind).toBe('pending')
  })

  test('the question tool waiting is its question', () => {
    const verdict = tailVerdict(tail(prompt(1), tool(2, 'toolu_q', 'AskUserQuestion', { questions: [{ question: 'Which table?' }] })))
    expect(verdict.kind === 'pending' ? waitingOf(verdict.asked) : null).toEqual({ question: 'Which table?' })
  })

  test('a turn that ended, by its own row or the program’s, with every tool run: ended', () => {
    expect(tailVerdict(tail(prompt(1), tool(2, 'toolu_1', 'Bash', { command: 'ls' }), result(3, 'toolu_1'), text(4, 'end_turn')))).toEqual({ kind: 'ended' })
    expect(tailVerdict(tail(prompt(1), text(2, null), ended(3)))).toEqual({ kind: 'ended' })
    /* The program's meta rows after the end are no new turn. */
    expect(tailVerdict(tail(prompt(1), text(2, 'end_turn'), meta(3)))).toEqual({ kind: 'ended' })
  })

  test('a newer prompt after the end, or nothing that says either: unknown, and today’s words stand', () => {
    expect(tailVerdict(tail(prompt(1), text(2, 'end_turn'), prompt(3)))).toEqual({ kind: 'unknown' })
    expect(tailVerdict('')).toEqual({ kind: 'unknown' })
    expect(tailVerdict('not json\n{"half')).toEqual({ kind: 'unknown' })
  })

  test('a tool run since its turn ended again is not pending; an interrupted one has its result', () => {
    const interrupted = result(3, 'toolu_1', '[Request interrupted by user for tool use]')
    expect(tailVerdict(tail(prompt(1), tool(2, 'toolu_1', 'Bash', { command: 'rm -rf build' }), interrupted, text(4, 'end_turn')))).toEqual({ kind: 'ended' })
  })

  test('a subagent’s own thread is not read', () => {
    const side = JSON.stringify({ type: 'assistant', isSidechain: true, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_s', name: 'Bash', input: { command: 'ls' } }] }, timestamp: at(3) })
    expect(tailVerdict(tail(prompt(1), text(2, 'end_turn'), side))).toEqual({ kind: 'ended' })
  })

  test('a tail that begins mid-row reads what follows', () => {
    expect(tailVerdict(`ntent":"half a row"}}\n${tool(2, 'toolu_1', 'Bash', { command: 'ls' })}`).kind).toBe('pending')
  })
})
