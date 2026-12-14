/* The shared test preload (protocol 2.104.0): the running app's environment never reaches a test. */
import 'kehikot-module-protocol/testing/setup'

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { GlobalRegistrator } from '@happy-dom/global-registrator'

/**
 * A document, for the tests that render one — and a machine of their own.
 *
 * Everything this module reads outside a project is pointed at a scratch
 * folder HERE, before any test file is imported, so that no test can read
 * somebody's real Claude Code sessions, find their real binary, or write a
 * registration into their real host: the home folder, Claude Code's config
 * folder, the module registry and PATH are all the test's own. A test that
 * wants a `claude` puts the stand-in (`test/stand-in/claude`) on its PATH.
 */
export const SCRATCH = mkdtempSync(join(tmpdir(), 'kehikko-claude-test-'))
export const HOME = join(SCRATCH, 'home')
export const CONFIG = join(SCRATCH, 'claude-config')
mkdirSync(HOME, { recursive: true })
mkdirSync(CONFIG, { recursive: true })
process.env.HOME = HOME
process.env.CLAUDE_CONFIG_DIR = CONFIG
process.env.KEHIKOT_MODULES_DIR = join(SCRATCH, 'modules')
process.env.PATH = '/usr/bin:/bin'
/* The places outside the home folder (Homebrew's prefixes) are looked for under an empty folder of the test's own: a Mac with this agent installed there finds nothing. */
export const MACHINE = join(SCRATCH, 'machine')
mkdirSync(MACHINE, { recursive: true })
process.env.KEHIKOT_CLAUDE_ROOT = MACHINE
/* No host: a test that wants one stands one in. Port 9 refuses at once. */
process.env.KEHIKOT_ORIGINS = 'http://127.0.0.1:9'
delete process.env.KEHIKOT_CLAUDE_INSTALL_LINE
delete process.env.KEHIKOT_CLAUDE_QUIET_MS

/*
 * The temporary folder too. This module keeps each session's kept folder and plugin under the temporary folder
 * (`configDirOf` in doorConfig.ts: `<tmpdir>/kehikot-claude-<uid>`), and the person's running module keeps its
 * sessions there. Tests wrote theirs beside them, so the real folder filled with sessions that named random test
 * ports. Every test's temporary files go under the scratch folder, which is removed when the run ends; a run that
 * still adds anything to the real folder fails (`REAL_SESSIONS`).
 */
export const REAL_TMP = tmpdir()
export const REAL_SESSIONS = join(REAL_TMP, `kehikot-claude-${process.getuid?.() ?? 'user'}`)
export const TMP = join(SCRATCH, 'tmp')
mkdirSync(TMP, { recursive: true })
process.env.TMPDIR = TMP
const listed = (dir: string): Set<string> => new Set(existsSync(dir) ? readdirSync(dir) : [])
/** What the real folder held before any test ran: only what is added after is a test's. */
export const REAL_BEFORE = listed(REAL_SESSIONS)
/**
 * Entries a TEST added to the real folder since the run began: new ones whose kept place names a test's project (one
 * under a temporary folder, as every test project is). The person's running module may add its own sessions there
 * meanwhile; theirs name real projects, and are left out.
 */
export function addedToReal(): string[] {
  return [...listed(REAL_SESSIONS)].filter((name) => {
    if (REAL_BEFORE.has(name)) return false
    let kept = ''
    try {
      kept = readFileSync(join(REAL_SESSIONS, name, 'place.json'), 'utf8')
    } catch {
      return false
    }
    return kept.includes(SCRATCH) || kept.includes(REAL_TMP.replace(/\/+$/, ''))
  })
}
process.on('exit', () => {
  /* The check the whole run answers to: a test that still wrote a session into the real folder fails the run, by name. */
  const added = addedToReal()
  if (added.length) {
    console.error(`kehikot.claude tests wrote ${added.length} session folder(s) into the real ${REAL_SESSIONS}: ${added.slice(0, 5).join(', ')}. Keep them under the scratch TMPDIR (test/setup.ts).`)
    process.exitCode = 1
  }
  try {
    rmSync(SCRATCH, { recursive: true, force: true })
  } catch {
    /* A scratch folder left behind is the OS's to clear. */
  }
})

GlobalRegistrator.register()
