import { describe, expect, test } from 'bun:test'

import { mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { mintLaunchSecret } from 'kehikot-module-protocol/serve'

import { hostPlace, launchKey, mcpConfig, writeConfig, writeKeptConfig, type SessionDoor } from '../doorConfig.ts'
import { fill, launchKeyFile, LAUNCH_KEY_SLOT, skillTemplate } from '../skills.ts'

describe('/kehikot-here reads the launch key from the host’s file (protocol 2.153.0)', () => {
  test('both of its curls send it from the file the module filled in, never the key itself', () => {
    const template = skillTemplate('kehikot-here')!
    const file = '/Users/a/Library/Application Support/Kehikot/launch/4170'
    const { text } = fill(template, 'http://127.0.0.1:8010', file)
    expect(text).not.toContain(LAUNCH_KEY_SLOT)
    const curls = text.split('\n').filter((line) => /^\s*!?`?curl /.test(line))
    expect(curls).toHaveLength(2)
    for (const curl of curls) {
      expect(curl).toContain(`--variable 'kehikotKey@${file}'`)
      expect(curl).toContain(`--expand-header 'Authorization: Bearer {{kehikotKey:trim}}'`)
    }
  })

  test('the file is the host’s that started the module, by port; KEHIKOT_LAUNCH_DIR moves it', () => {
    expect(launchKeyFile({ KEHIKOT_HOST: 'http://127.0.0.1:4180', KEHIKOT_LAUNCH_DIR: '/scratch/launch' })).toBe('/scratch/launch/4180')
    expect(launchKeyFile({ KEHIKOT_HOST: 'http://127.0.0.1:4180', KEHIKOT_LAUNCH_DIR: "/it's" })).toBe('')
  })
})

/* Protocol 2.148.0: a host that keeps a launch secret answers a program's door only with it. The doors a
   session is written carry it as their Authorization header, as it is: Claude Code documents variable
   expansion for `.mcp.json` only, not for a `--mcp-config` file. So the file is this user's alone (0600
   in a 0700 folder). This module's own write to the host carries it too. Without one, nothing changes. */

const DOORS: SessionDoor[] = [{ module: 'kehikot.notes', name: 'notes', url: 'http://127.0.0.1:4170/m/kehikot.notes/mcp?kehikot-place=t', transport: 'http' }]
const SECRET = mintLaunchSecret()

describe('the doors a session is written', () => {
  test('carry the launch key as the Authorization header, written as it is (no ${VAR} for --mcp-config)', () => {
    const server = (JSON.parse(mcpConfig(DOORS, SECRET)) as { mcpServers: Record<string, { headers?: Record<string, string> }> }).mcpServers.notes!
    expect(server.headers).toEqual({ Authorization: `Bearer ${SECRET}` })
    expect(mcpConfig(DOORS, SECRET)).not.toContain('${')
  })

  test('the files holding it are this user’s alone: 0600 in a 0700 folder', async () => {
    const base = mkdtempSync(join(tmpdir(), 'launch-doors-'))
    const file = await writeConfig(DOORS, base)
    const kept = await writeKeptConfig(DOORS, join(base, 'kept'))
    for (const one of [file, kept]) {
      expect(statSync(one).mode & 0o777).toBe(0o600)
      expect(statSync(join(one, '..')).mode & 0o777).toBe(0o700)
    }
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

/* docs/launch-secret.md in the host: before the host requires the key it hands modules none, so the key the
   sessions carry is read from the host's file (protocol 2.178.0, `launchKeyOf`) — and is in their doors the
   day the host starts asking. */
describe('the key before the host asks for it', () => {
  test('the one this module was started with, else the host’s file for its port, else none', () => {
    const dir = mkdtempSync(join(tmpdir(), 'claude-launch-key-'))
    const launch = join(dir, 'launch')
    mkdirSync(launch, { mode: 0o700 })
    const kept = mintLaunchSecret()
    writeFileSync(join(launch, '4180'), `${kept}\n`, { mode: 0o600 })
    const env = { KEHIKOT_HOST: 'http://127.0.0.1:4180', KEHIKOT_LAUNCH_DIR: launch }
    expect(launchKey(env)).toBe(kept)
    expect(launchKey({ ...env, KEHIKOT_LAUNCH_SECRET: SECRET })).toBe(SECRET)
    expect(launchKey({ KEHIKOT_HOST: 'http://127.0.0.1:4181', KEHIKOT_LAUNCH_DIR: launch })).toBeNull()
    expect(JSON.parse(mcpConfig(DOORS, launchKey(env))).mcpServers.notes.headers).toEqual({ Authorization: `Bearer ${kept}` })
  })
})
