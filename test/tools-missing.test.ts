import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'

import { forgetMessageHosts } from 'kehikot-module-protocol/serve'

import { answer } from '../doors.ts'
import { RECONNECT_KEHIKKO, toolsMissingNote } from '../toolsMissing.ts'

/**
 * Jalez/kehikko#801: a Root session's Kehikot tools were gone for hours ("connected, but listing their tools failed")
 * while its messages still went through this module's send_message and read_messages. Claude Code never lists a
 * server again by itself; the person does with /mcp reconnect kehikko. A session using these is told so once.
 */

let host: 'up' | 'down' = 'up'
let was: { fetch: typeof fetch; origins: string | undefined }

beforeAll(() => {
  was = { fetch: globalThis.fetch, origins: process.env.KEHIKOT_ORIGINS }
  process.env.KEHIKOT_ORIGINS = 'http://127.0.0.1:4998'
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    if (host === 'down') throw new Error('ECONNREFUSED')
    const body = JSON.parse(String(init?.body ?? '{}')) as { method: string }
    const data = body.method === 'messages.send' ? { outcome: 'sent', id: 9, why: '' } : { messages: [], unread: 0, you: { module: 'kehikot.claude', session: 's', place: { epic: null, parts: [], kehikko: null } } }
    return { ok: true, status: 200, json: async () => ({ ok: true, data }) }
  }) as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = was.fetch
  if (was.origins === undefined) Reflect.deleteProperty(process.env, 'KEHIKOT_ORIGINS')
  else process.env.KEHIKOT_ORIGINS = was.origins
})
beforeEach(() => {
  forgetMessageHosts()
  host = 'up'
})

const said = async (token: string, name: string) =>
  ((await answer('POST', '/mcp', new URLSearchParams({ 'kehikot-place': token }), { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: name === 'send_message' ? { body: 'hi' } : {} } }, null))?.body as {
    result: { content: { text: string }[]; isError?: boolean }
  }).result

describe('a session using the message tools here', () => {
  test('is told once, beside the first answer Kehikot gave, how the person brings Kehikot’s own tools back', async () => {
    const token = 'c'.repeat(40)
    const first = await said(token, 'read_messages')
    expect(first.content[0]!.text).toContain('/mcp reconnect kehikko')
    expect((await said(token, 'send_message')).content[0]!.text).not.toContain('/mcp reconnect')
    expect((await said('d'.repeat(40), 'send_message')).content[0]!.text).toContain('/mcp reconnect kehikko')
  })

  test('is not told while Kehikot does not answer: reconnecting would not help then', async () => {
    host = 'down'
    const token = 'e'.repeat(40)
    const down = await said(token, 'read_messages')
    expect(down.isError).toBe(true)
    expect(down.content[0]!.text).not.toContain('/mcp reconnect')
    host = 'up'
    expect((await said(token, 'read_messages')).content[0]!.text).toContain(RECONNECT_KEHIKKO)
  })

  test('the note: once per token, never without one', () => {
    expect(toolsMissingNote(null, true)).toBeNull()
    expect(toolsMissingNote('f'.repeat(40), false)).toBeNull()
    expect(toolsMissingNote('f'.repeat(40), true)).toBe(RECONNECT_KEHIKKO)
    expect(toolsMissingNote('f'.repeat(40), true)).toBeNull()
  })
})
