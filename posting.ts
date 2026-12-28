import { execFile } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'

import { postingFor } from 'kehikot-agent-kit/serve/posting-port'
import { hostOrigins, launchKey } from './doorConfig.ts'

export const postingPort = postingFor({
  home: homedir, // kehikot-storage: allow read-only: the folder ~ names in a command
  env: () => process.env,
  stat, readFile, execFile, hostOrigins, launchKey,
})

/** The agent's own variables, as `guard.sh` says them: absolute paths only, under the names its commands use. */
export function saidVars(query: URLSearchParams): Record<string, string> {
  const named = [['TMPDIR', query.get('tmpdir')], ['CLAUDE_JOB_DIR', query.get('jobdir')]] as const
  return Object.fromEntries(named.flatMap(([name, value]) => (value?.startsWith('/') && value.length <= 1024 ? [[name, value]] : [])))
}
