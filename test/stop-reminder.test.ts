import { expect, test } from 'bun:test'
import { TURN_REMINDER } from 'kehikot-module-protocol'

test('Stop sends the shared short reminder once even if the server asks twice', async () => {
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('send-back') })
  async function stop(active: boolean) {
    const child = Bun.spawn(['sh', new URL('../tell.sh', import.meta.url).pathname, 'Stop'], {
      env: { KEHIKOT_TELL_PORT: String(server.port), KEHIKOT_TELL_SECRET: 'ab'.repeat(32), KEHIKOT_TELL_SESSION: 'abc' },
      stdin: new Blob([JSON.stringify({ stop_hook_active: active })]),
      stdout: 'pipe',
    })
    const text = await new Response(child.stdout).text()
    expect(await child.exited).toBe(0)
    return text.trim()
  }
  try {
    expect(JSON.parse(await stop(false))).toEqual({ decision: 'block', reason: TURN_REMINDER })
    expect(await stop(true)).toBe('')
  } finally {
    server.stop(true)
  }
})
