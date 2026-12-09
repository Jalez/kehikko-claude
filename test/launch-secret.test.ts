import { describe, expect, test } from 'bun:test'

import { mintLaunchSecret } from 'kehikot-module-protocol/serve'

import { hostPlace, LAUNCH_HEADER, mcpConfig, type SessionDoor } from '../doorConfig.ts'

/* Protocol 2.148.0: a host that keeps a launch secret answers a program's door only with it. The doors a
   session is written carry it by name (Claude Code expands it from its own environment), never the key
   itself; and this module's own write to the host carries it. Without one, nothing changes. */

const DOORS: SessionDoor[] = [{ module: 'kehikot.notes', name: 'notes', url: 'http://127.0.0.1:4170/m/kehikot.notes/mcp?kehikot-place=t', transport: 'http' }]
const SECRET = mintLaunchSecret()

describe('the doors a session is written', () => {
  test('carry the launch key as a variable Claude Code expands, never the key', () => {
    const written = mcpConfig(DOORS, SECRET)
    expect(written).not.toContain(SECRET)
    const server = (JSON.parse(written) as { mcpServers: Record<string, { headers?: Record<string, string> }> }).mcpServers.notes!
    expect(server.headers).toEqual(LAUNCH_HEADER)
    expect(server.headers!.Authorization).toBe('Bearer ${KEHIKOT_LAUNCH_SECRET}')
  })

  test('without a secret (an older host) they are as they were', () => {
    expect(JSON.parse(mcpConfig(DOORS, null))).toEqual({ mcpServers: { notes: { type: 'http', url: DOORS[0]!.url } } })
  })
})

describe('the module’s own POST /host/place', () => {
  const ask = async (env: Record<string, string>) => {
    let sent: Headers | null = null
    await hostPlace(
      { projectPath: '/p', projectId: null, token: 'a'.repeat(43), kehikko: null },
      {
        env: { KEHIKOT_HOST: 'http://127.0.0.1:4170', ...env },
        fetch: (async (_url: string, init: RequestInit) => {
          sent = new Headers(init.headers)
          return Response.json({ ok: false })
        }) as unknown as typeof fetch,
      },
    )
    return sent as Headers | null
  }

  test('carries the launch key when the module was started with one', async () => {
    expect((await ask({ KEHIKOT_LAUNCH_SECRET: SECRET }))?.get('authorization')).toBe(`Bearer ${SECRET}`)
  })

  test('carries nothing new without one', async () => {
    expect((await ask({}))?.get('authorization')).toBeNull()
  })
})
