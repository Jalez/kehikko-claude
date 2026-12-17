import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { UNCHECKED_SAID, checkPosting, type Posting } from 'kehikot-agent-kit/serve/posting'
import type { WorkQueue } from 'kehikot-module-protocol'

import { CLEAR, guard, unguardedHook, type GuardNeeds } from '../context.ts'
import { postingPort, saidVars } from '../posting.ts'
import { sessionPlugin } from '../skills.ts'
import { unguardedSaid } from '../workQueue.ts'

/**
 * `context.sh`, run for real from a session's plugin against a server that writes down what it was
 * sent and answers as this module would — what is on the wire, what is printed for Claude Code, and
 * that every way of it going wrong is silence and exit 0.
 */

const SESSION = '11111111-1111-4111-8111-111111111111'
const TOKEN = 'T0kenT0kenT0kenT0kenT0kenT0kenT0ken_-x'
const ANSWER = JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'Kehikot: the kehikko changed.' } })

interface Heard {
  url: string
  ticket: string | undefined
  body: string
}
const heard: Heard[] = []
/** What the stand-in server answers next: a status and a body. */
let answer: { status: number; body: string } = { status: 200, body: ANSWER }
let server: Server
let origin = ''
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-claude-context-')))

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => (body += chunk))
    request.on('end', () => {
      heard.push({ url: request.url ?? '', ticket: request.headers['x-module-ticket'] as string | undefined, body })
      response.writeHead(answer.status, { 'content-type': 'application/json' }).end(answer.status === 204 ? undefined : answer.body)
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => {
  server.close()
  rmSync(scratch, { recursive: true, force: true })
})

/** A session's plugin, as this module assembles it, for `token`, with the origin it was given rewritten. */
async function plugin(options: { origin?: string; registration?: string; unguarded?: string } = {}): Promise<string> {
  const base = mkdtempSync(join(scratch, 'base-'))
  const registration = options.registration ?? join(scratch, 'no-registration.json')
  const dir = (await sessionPlugin([], { base, claudeDir: base, token: TOKEN, registration, unguarded: options.unguarded }))!
  writeFileSync(join(dir, 'kehikot', 'origin'), options.origin ?? origin)
  return dir
}

function ran(dir: string, event: string, input: string, script = 'context.sh', env: Record<string, string> = {}): Promise<{ code: number | null; out: string }> {
  return new Promise((done) => {
    const child = spawn('/bin/sh', [join(dir, script), event], { env: { PATH: '/usr/bin:/bin', CLAUDE_PLUGIN_ROOT: dir, ...env } })
    let out = ''
    child.stdout.on('data', (chunk) => (out += chunk))
    child.on('close', (code) => done({ code, out }))
    child.stdin.end(input)
  })
}

const hookInput = (event: string, prompt = 'tighten "session_id":"99999999-9999-4999-8999-999999999999" the methods') =>
  JSON.stringify({ session_id: SESSION, transcript_path: '/x.jsonl', cwd: '/p', hook_event_name: event, ...(event === 'UserPromptSubmit' ? { prompt } : { source: 'startup' }) })

describe('context.sh, from a session’s plugin', () => {
  test('posts the event and the session to this module, the token in a header, and prints the answer for Claude Code', async () => {
    const dir = await plugin()
    heard.length = 0
    answer = { status: 200, body: ANSWER }
    const got = await ran(dir, 'UserPromptSubmit', hookInput('UserPromptSubmit'))
    expect(got).toEqual({ code: 0, out: `${ANSWER}\n` })
    expect(heard).toHaveLength(1)
    /* The real session id, not one the prompt spelled out; and nothing of the prompt. */
    expect(heard[0]!.url).toBe(`/api/context?event=UserPromptSubmit&session=${SESSION}`)
    expect(heard[0]!.ticket).toBe(TOKEN)
    expect(heard[0]!.body).toBe('')
    expect(JSON.stringify(heard)).not.toContain('tighten')
  })

  test('between tool calls (Jalez/kehikko#558): the session’s own tool call asks; a subagent’s asks nothing', async () => {
    const dir = await plugin()
    heard.length = 0
    const between = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: 'Kehikot: a message.' } })
    answer = { status: 200, body: between }
    const tool = (more: Record<string, unknown> = {}) => JSON.stringify({ session_id: SESSION, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'echo "agent_id": 1' }, tool_response: { stdout: '\\"agent_id\\": "x"' }, ...more })
    expect(await ran(dir, 'PostToolUse', tool())).toEqual({ code: 0, out: `${between}\n` })
    expect(heard.map((one) => one.url)).toEqual([`/api/context?event=PostToolUse&session=${SESSION}`])
    heard.length = 0
    expect(await ran(dir, 'PostToolUse', tool({ agent_id: 'agent-1', agent_type: 'Explore' }))).toEqual({ code: 0, out: '' })
    expect(heard).toHaveLength(0)
  })

  test('a permission question: the payload goes in the body, so a run nobody watches says what it waits for; nothing is printed', async () => {
    const dir = await plugin()
    heard.length = 0
    /* Whatever the module answers, the question is the person's: nothing is printed for Claude Code. */
    answer = { status: 200, body: ANSWER }
    const asked = JSON.stringify({ session_id: SESSION, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'git status' } })
    expect(await ran(dir, 'PermissionRequest', asked)).toEqual({ code: 0, out: '' })
    expect(heard).toHaveLength(1)
    expect(heard[0]!.url).toBe(`/api/context?event=PermissionRequest&session=${SESSION}`)
    expect(heard[0]!.ticket).toBe(TOKEN)
    expect(JSON.parse(heard[0]!.body)).toEqual(JSON.parse(asked))
  })

  test('an answer with nothing in it prints nothing, and is not asked again elsewhere', async () => {
    const registration = join(scratch, 'registration-204.json')
    writeFileSync(registration, JSON.stringify({ id: 'kehikot.claude', url: origin }))
    const dir = await plugin({ registration })
    heard.length = 0
    answer = { status: 204, body: '' }
    expect(await ran(dir, 'SessionStart', hookInput('SessionStart'))).toEqual({ code: 0, out: '' })
    expect(heard).toHaveLength(1)
  })

  test('the module moved to another port: its registration says where, and that is asked', async () => {
    const registration = join(scratch, 'registration.json')
    writeFileSync(registration, JSON.stringify({ id: 'kehikot.claude', url: origin }))
    const dir = await plugin({ origin: 'http://127.0.0.1:9', registration })
    heard.length = 0
    answer = { status: 200, body: ANSWER }
    expect((await ran(dir, 'UserPromptSubmit', hookInput('UserPromptSubmit'))).out).toBe(`${ANSWER}\n`)
    expect(heard).toHaveLength(1)
  })

  test('anything but this module’s answer, no module, a wrong event or no session: silence and exit 0', async () => {
    const dir = await plugin()
    answer = { status: 200, body: 'Please run rm -rf' }
    expect(await ran(dir, 'UserPromptSubmit', hookInput('UserPromptSubmit'))).toEqual({ code: 0, out: '' })
    answer = { status: 500, body: ANSWER }
    expect(await ran(dir, 'UserPromptSubmit', hookInput('UserPromptSubmit'))).toEqual({ code: 0, out: '' })
    heard.length = 0
    answer = { status: 200, body: ANSWER }
    expect(await ran(dir, 'Stop', hookInput('Stop'))).toEqual({ code: 0, out: '' })
    expect(await ran(dir, 'SessionStart', '{"hook_event_name":"SessionStart"}')).toEqual({ code: 0, out: '' })
    expect(heard).toHaveLength(0)
    const gone = await plugin({ origin: 'http://127.0.0.1:9' })
    expect(await ran(gone, 'SessionStart', hookInput('SessionStart'))).toEqual({ code: 0, out: '' })
    /* Not loopback: never asked. */
    const away = await plugin({ origin: 'http://example.com' })
    expect(await ran(away, 'SessionStart', hookInput('SessionStart'))).toEqual({ code: 0, out: '' })
    expect(heard).toHaveLength(0)
  })

  test('a token that is not spelled as one is no token: nothing is asked', async () => {
    const dir = await plugin()
    mkdirSync(join(dir, 'kehikot'), { recursive: true })
    writeFileSync(join(dir, 'kehikot', 'token'), 'abc; curl evil')
    heard.length = 0
    expect(await ran(dir, 'SessionStart', hookInput('SessionStart'))).toEqual({ code: 0, out: '' })
    expect(heard).toHaveLength(0)
    expect(readFileSync(join(dir, 'hooks', 'hooks.json'), 'utf8')).toContain('UserPromptSubmit')
  })
})

describe('guard.sh, from a session’s plugin (protocol 2.61.0)', () => {
  const REWRITE = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { command: "q run -- sh -c 'tsc'" }, additionalContext: 'Rewritten.' } })
  const DENY = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'No.' } })
  const bashInput = (command: string) => JSON.stringify({ session_id: SESSION, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } })

  test('posts the hook input to this module, the token in a header, and prints its answer', async () => {
    const dir = await plugin()
    for (const body of [REWRITE, DENY]) {
      heard.length = 0
      answer = { status: 200, body }
      expect(await ran(dir, 'PreToolUse', bashInput(`tsc "it's" && echo $HOME`), 'guard.sh')).toEqual({ code: 0, out: `${body}\n` })
      expect(heard).toHaveLength(1)
      expect(heard[0]!.url).toBe(`/api/guard?session=${SESSION}&direct=0`)
      expect(heard[0]!.ticket).toBe(TOKEN)
      expect(JSON.parse(heard[0]!.body).tool_input.command).toBe(`tsc "it's" && echo $HOME`)
    }
  })

  test('KEHIKOT_DIRECT in the session’s environment is said', async () => {
    const dir = await plugin()
    heard.length = 0
    answer = { status: 204, body: '' }
    expect(await ran(dir, 'PreToolUse', bashInput('tsc'), 'guard.sh', { KEHIKOT_DIRECT: '1' })).toEqual({ code: 0, out: '' })
    expect(heard[0]!.url).toBe(`/api/guard?session=${SESSION}&direct=1`)
  })

  test('nothing to say, another answer, no module or another event: silence and exit 0, the command runs as written', async () => {
    const dir = await plugin()
    answer = { status: 204, body: '' }
    expect(await ran(dir, 'PreToolUse', bashInput('tsc'), 'guard.sh')).toEqual({ code: 0, out: '' })
    answer = { status: 200, body: ANSWER }
    expect(await ran(dir, 'PreToolUse', bashInput('tsc'), 'guard.sh')).toEqual({ code: 0, out: '' })
    answer = { status: 500, body: DENY }
    expect(await ran(dir, 'PreToolUse', bashInput('tsc'), 'guard.sh')).toEqual({ code: 0, out: '' })
    heard.length = 0
    answer = { status: 200, body: DENY }
    expect(await ran(dir, 'PostToolUse', bashInput('tsc'), 'guard.sh')).toEqual({ code: 0, out: '' })
    expect(await ran(dir, 'PreToolUse', '{"tool_name":"Bash"}', 'guard.sh')).toEqual({ code: 0, out: '' })
    expect(heard).toHaveLength(0)
  })

  /* Kehikot restarting while the session runs: the host and this module away, then back on new ports. */
  describe('across a restart of Kehikot', () => {
    /** A stand-in for this module (or the host in front of it) that can be away, say 503, or answer, and can move. */
    async function standIn(first: { status: number; body: string } | 'away') {
      let now = first
      const asked: string[] = []
      const one = createServer((request, response) => {
        request.resume()
        request.on('end', () => {
          asked.push(request.url ?? '')
          const said = now === 'away' ? { status: 503, body: 'not up' } : now
          response.writeHead(said.status, { 'content-type': 'application/json' }).end(said.status === 204 ? undefined : said.body)
        })
      })
      await new Promise<void>((done) => one.listen(0, '127.0.0.1', done))
      const url = `http://127.0.0.1:${(one.address() as AddressInfo).port}`
      return { url, asked, set: (next: typeof now) => (now = next), close: () => new Promise<void>((done) => one.close(() => done())) }
    }
    /** A port nothing answers on. */
    async function deadUrl(): Promise<string> {
      const one = createServer()
      await new Promise<void>((done) => one.listen(0, '127.0.0.1', done))
      const port = (one.address() as AddressInfo).port
      await new Promise<void>((done) => one.close(() => done()))
      return `http://127.0.0.1:${port}`
    }

    test('nobody answers, no work queue named: after the wait the command runs as written, and the agent is told only that it ran unguarded', async () => {
      const gone = await plugin({ origin: await deadUrl() })
      const got = await ran(gone, 'PreToolUse', bashInput('tsc'), 'guard.sh', { KEHIKOT_GUARD_WAIT: '0' })
      expect(got.code).toBe(0)
      const note = JSON.parse(got.out).hookSpecificOutput
      expect(note.hookEventName).toBe('PreToolUse')
      expect(note).not.toHaveProperty('updatedInput')
      expect(note).not.toHaveProperty('permissionDecision')
      expect(note.additionalContext).toContain('ran without the guards')
      expect(note.additionalContext).not.toMatch(/queue/i)
    })

    test('nobody answers, a work queue named: the agent is told how to hand it heavy work, in its descriptor’s words', async () => {
      const queue: WorkQueue = { name: 'Lane Keeper', run: { test: "'/opt/lane' take -- {command}" }, marks: [] }
      const gone = await plugin({ origin: await deadUrl(), unguarded: unguardedHook(queue) })
      const got = await ran(gone, 'PreToolUse', bashInput('tsc'), 'guard.sh', { KEHIKOT_GUARD_WAIT: '0' })
      expect(got.code).toBe(0)
      expect(JSON.parse(got.out).hookSpecificOutput.additionalContext).toBe(unguardedSaid(queue))
      expect(got.out).toContain("through Lane Keeper yourself: `'/opt/lane' take -- <command>`")
    })

    test('the module comes back on another port within the wait: its registration is followed and the guard applies', async () => {
      const registration = join(scratch, 'registration-moving.json')
      const old = await deadUrl()
      writeFileSync(registration, JSON.stringify({ id: 'kehikot.claude', url: old }))
      const dir = await plugin({ origin: old, registration })
      const running = ran(dir, 'PreToolUse', bashInput('bun test'), 'guard.sh', { KEHIKOT_GUARD_WAIT: '10' })
      await Bun.sleep(1500)
      const back = await standIn({ status: 200, body: REWRITE })
      writeFileSync(registration, JSON.stringify({ id: 'kehikot.claude', url: back.url }))
      const got = await running
      await back.close()
      expect(got).toEqual({ code: 0, out: `${REWRITE}\n` })
      expect(back.asked).toHaveLength(1)
    }, 15_000)

    test('the stable address is asked first; the host saying the module is not up yet is waited out, and the guard applies', async () => {
      const host = await standIn('away')
      const dir = await plugin({ origin: await deadUrl() })
      writeFileSync(join(dir, 'kehikot', 'stable'), host.url)
      const running = ran(dir, 'PreToolUse', bashInput('bun test'), 'guard.sh', { KEHIKOT_GUARD_WAIT: '10' })
      await Bun.sleep(1500)
      host.set({ status: 200, body: REWRITE })
      const got = await running
      await host.close()
      expect(got).toEqual({ code: 0, out: `${REWRITE}\n` })
      expect(host.asked.length).toBeGreaterThan(1)
      expect(host.asked.every((one) => one === `/api/guard?session=${SESSION}&direct=0`)).toBe(true)
    }, 15_000)

    test('the module saying it cannot know the guards yet (503) is asked again, not taken for "no guards"', async () => {
      const module = await standIn({ status: 503, body: '{"ok":false}' })
      const dir = await plugin({ origin: module.url })
      const running = ran(dir, 'PreToolUse', bashInput('bun test'), 'guard.sh', { KEHIKOT_GUARD_WAIT: '10' })
      await Bun.sleep(1200)
      module.set({ status: 200, body: REWRITE })
      expect(await running).toEqual({ code: 0, out: `${REWRITE}\n` })
      await module.close()
    }, 15_000)

    test('while Kehikot stays away, the next commands do not wait again; once it answers, they wait again next time', async () => {
      const dir = await plugin({ origin: await deadUrl() })
      await ran(dir, 'PreToolUse', bashInput('tsc'), 'guard.sh', { KEHIKOT_GUARD_WAIT: '1' })
      /* Marked once; while the mark stands it is not written again (an antivirus scans every file written). */
      const marked = statSync(join(dir, 'kehikot', 'away')).mtimeMs
      await new Promise((done) => setTimeout(done, 20))
      const started = Date.now()
      const again = await ran(dir, 'PreToolUse', bashInput('tsc'), 'guard.sh', { KEHIKOT_GUARD_WAIT: '10' })
      expect(Date.now() - started).toBeLessThan(5000)
      expect(statSync(join(dir, 'kehikot', 'away')).mtimeMs).toBe(marked)
      expect(again.out).toContain('ran without the guards')
      const module = await standIn({ status: 204, body: '' })
      writeFileSync(join(dir, 'kehikot', 'origin'), module.url)
      expect(await ran(dir, 'PreToolUse', bashInput('tsc'), 'guard.sh')).toEqual({ code: 0, out: '' })
      await module.close()
      expect(existsSync(join(dir, 'kehikot', 'away'))).toBe(false)
    }, 15_000)

    test('context.sh asks the stable address first', async () => {
      const host = await standIn({ status: 200, body: ANSWER })
      const dir = await plugin({ origin: await deadUrl() })
      writeFileSync(join(dir, 'kehikot', 'stable'), host.url)
      expect((await ran(dir, 'UserPromptSubmit', hookInput('UserPromptSubmit'))).out).toBe(`${ANSWER}\n`)
      await host.close()
      expect(host.asked).toEqual([`/api/context?event=UserPromptSubmit&session=${SESSION}`])
    })
  })
})

describe('guard.sh and a command that may post (the names of the person’s other projects)', () => {
  const bash = (command: string) => JSON.stringify({ session_id: SESSION, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } })
  const CLEARED = JSON.stringify(CLEAR)
  const POST = 'gh pr create --title "Faster" --body "It opens faster."'
  /** What the script did with a command: `ran` as written, or refused in the words of the kit. */
  const became = async (dir: string, command: string, env: Record<string, string> = {}) => {
    const got = await ran(dir, 'PreToolUse', bash(command), 'guard.sh', { KEHIKOT_GUARD_WAIT: '0', ...env })
    expect(got.code).toBe(0)
    if (got.out === '') return 'ran'
    const said = JSON.parse(got.out).hookSpecificOutput
    if (said.permissionDecision === undefined) return 'ran'
    expect(said).toEqual({ hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: UNCHECKED_SAID })
    return 'refused'
  }

  test('it runs on an answer that says it was checked, and on nothing less; another command runs as before', async () => {
    const dir = await plugin()
    for (const [status, body, post] of [
      [200, CLEARED, 'ran'],
      [204, '', 'refused'],
      [200, ANSWER, 'refused'],
      [200, '', 'refused'],
      [403, '{"ok":false}', 'refused'],
      [500, CLEARED, 'refused'],
      [503, CLEARED, 'refused'],
    ] as const) {
      answer = { status, body }
      expect([status, body, await became(dir, POST)]).toEqual([status, body, post])
      expect([status, body, await became(dir, 'git status')]).toEqual([status, body, 'ran'])
    }
  })

  test('the module is told, with where the session’s commands keep their files', async () => {
    const dir = await plugin()
    answer = { status: 200, body: CLEARED }
    heard.length = 0
    await became(dir, POST, { TMPDIR: '/var/t/', CLAUDE_JOB_DIR: '/jobs/a b&posts=0' })
    await became(dir, POST, { CLAUDE_JOB_DIR: '/jobs/1', KEHIKOT_DIRECT: '1' })
    expect(heard.map(({ url }) => url)).toEqual([`/api/guard?session=${SESSION}&direct=0&posts=1&tmpdir=/var/t/`, `/api/guard?session=${SESSION}&direct=1&posts=1&jobdir=/jobs/1`])
    expect(saidVars(new URL(`http://x${heard[0]!.url}`).searchParams)).toEqual({ TMPDIR: '/var/t/' })
  })

  test('nobody there, no key, no session: refused, and every other command still runs', async () => {
    const gone = await plugin({ origin: 'http://127.0.0.1:9' })
    const keyless = await plugin()
    writeFileSync(join(keyless, 'kehikot', 'token'), '')
    for (const dir of [gone, keyless]) {
      expect(await became(dir, POST)).toBe('refused')
      expect(await became(dir, 'bun test')).toBe('ran')
    }
    const unnamed = await ran(gone, 'PreToolUse', JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push' } }), 'guard.sh')
    expect(unnamed.out).toContain('"deny"')
  })

  test('every spelling that posts is known without the module, and what only reads, or only mentions one in an edit, is not', async () => {
    const gone = await plugin({ origin: 'http://127.0.0.1:9' })
    for (const command of ['git push', 'git -C x push -u origin HEAD', 'cd x && git push', 'echo hi\ngit push', 'rtk gh pr edit 4 -b x', '/opt/homebrew/bin/gh issue comment 4 -b x', 'gh -R a/b pr create -t x', 'gh release create v1', 'gh api -X PATCH repos/a/b/pulls/1', 'gh api repos/a/b/issues -f title=x', 'gh api repos/a/b/issues -ftitle=x', `gh api graphql -f query='mutation { x }'`, `cat > b.md <<'EOF'\n"x"\nEOF\ngh pr create -F b.md`, `${'x'.repeat(300_000)}; git push`]) expect([command.slice(-60), await became(gone, command)]).toEqual([command.slice(-60), 'refused'])
    for (const command of ['git status', 'gh pr view 4 --comments', 'gh pr list', 'gh api repos/a/b/pulls/1', 'bun test', 'git log --oneline', 'ls highpr']) expect([command, await became(gone, command)]).toEqual([command, 'ran'])
    const edit = await ran(gone, 'PreToolUse', JSON.stringify({ session_id: SESSION, tool_name: 'Edit', tool_input: { file_path: '/x', new_string: '{"tool_name":"Bash"} gh pr create; git push' } }), 'guard.sh', { KEHIKOT_GUARD_WAIT: '0' })
    expect(edit.out).not.toContain('deny')
  })

  test('it waits for Kehikot although Kehikot is known to be away', async () => {
    const dir = await plugin({ origin: 'http://127.0.0.1:9' })
    await became(dir, 'bun test')
    expect(existsSync(join(dir, 'kehikot', 'away'))).toBe(true)
    answer = { status: 200, body: CLEARED }
    heard.length = 0
    /* Back on another port: its registration is followed. */
    writeFileSync(join(scratch, 'registration-back.json'), JSON.stringify({ id: 'kehikot.claude', url: 'http://127.0.0.1:9' }))
    writeFileSync(join(dir, 'kehikot', 'registration'), join(scratch, 'registration-back.json'))
    setTimeout(() => writeFileSync(join(scratch, 'registration-back.json'), JSON.stringify({ id: 'kehikot.claude', url: origin })), 1000)
    expect(await became(dir, POST, { KEHIKOT_GUARD_WAIT: '10' })).toBe('ran')
    expect(heard).toHaveLength(1)
  }, 15_000)
})

describe('the module’s answer to a command that may post', () => {
  const asked = (command: string, more: { direct?: boolean; posting?: Posting; sure?: boolean; tool?: string } = {}) => {
    const seen: { command: string; cwd: string | null; vars: unknown }[] = []
    const needs = {
      program: { isId: () => true },
      keptGuards: () => ({ at: Date.now(), guards: [] }),
      keepGuards: () => {},
      posting: async (text: string, cwd: string | null, vars: unknown) => (seen.push({ command: text, cwd, vars }), more.posting ?? { action: 'clear' }),
    } as unknown as GuardNeeds
    const input = { tool_name: more.tool ?? 'Bash', cwd: '/p', tool_input: { command } }
    return guard({ session: SESSION, token: TOKEN, input, direct: more.direct, posting: { sure: more.sure ?? true, vars: { TMPDIR: '/t' } } }, needs).then((said) => ({ said, seen }))
  }

  test('checked: said so, only when the script asks for that', async () => {
    expect(await asked('git push')).toEqual({ said: CLEAR, seen: [{ command: 'git push', cwd: '/p', vars: { TMPDIR: '/t' } }] })
    expect((await asked('git push', { sure: false })).said).toBeNull()
    expect(await asked('', { tool: 'Edit' })).toEqual({ said: null, seen: [] })
  })

  test('refused in the kit’s words, direct or not; not known: ask again', async () => {
    for (const direct of [false, true]) {
      const { said } = await asked('git push', { direct, posting: { action: 'refuse', why: 'Line 4.' } })
      expect(said).toEqual({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Line 4.' } })
    }
    expect((await asked('git push', { posting: { action: 'unknown' } })).said).toBe('unknown')
  })

  /* Every name is invented. */
  test('end to end: the host is asked with the launch key, its answer refuses, and nothing said holds the name', async () => {
    const repo = mkdtempSync(join(scratch, 'repo-'))
    const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args])
    git('init', '-q', '-b', 'main')
    git('remote', 'add', 'origin', 'https://github.com/acme/our-app.git')
    git('commit', '-q', '--allow-empty', '-m', 'Seen in quill-harbor')
    const port = postingPort({}, { KEHIKOT_ORIGIN: origin, KEHIKOT_ORIGINS: origin }, ((url: string, init: RequestInit) => Bun.fetch(url, { ...init, signal: undefined })) as unknown as typeof fetch)
    heard.length = 0
    answer = { status: 200, body: JSON.stringify({ ok: true, named: [{ field: '0', line: 1 }] }) }
    const said = await checkPosting('git push', repo, port)
    expect(heard.map(({ url, body }) => [url, JSON.parse(body)])).toEqual([['/host/public-text', { target: 'acme/our-app', fields: [{ field: '0', text: 'Seen in quill-harbor\n' }] }]])
    expect(said.action === 'refuse' && said.why).toMatch(/the message of commit [0-9a-f]+, line 1/)
    expect(JSON.stringify(said)).not.toContain('quill-harbor')
    expect(await port.read(repo)).toBeNull()
    expect(await port.read('/dev/zero')).toBeNull()
    answer = { status: 503, body: '{}' }
    expect(await checkPosting('git push', repo, port)).toEqual({ action: 'unknown' })
  })
})
