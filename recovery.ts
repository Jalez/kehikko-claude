import { taskFolder, tokenOnDoor } from 'kehikot-module-protocol/serve'
import { projectRoot, homeOf, type Places } from './record.ts'
import type { Active } from './program.ts'
import type { SessionDoor } from './doorConfig.ts'

/** Only a linked checkout registered by one known repository can stand for it. */
export function worktreeProject(folder: string, projects: string[]): string | null {
  const matches = new Set<string>()
  for (const project of projects) {
    const root = projectRoot(project)
    if (root.ok && taskFolder(root.value, folder).ok) matches.add(root.value)
  }
  return matches.size === 1 ? [...matches][0]! : null
}

/** A daemon replacing the process changes neither the conversation nor its saved MCP config. */
export function retainedKey(token: string | undefined, doors: SessionDoor[]): boolean {
  return Boolean(token && doors.length && doors.every(door => tokenOnDoor(door.url) === token))
}

export function recoveryTarget(places: Places, project: string, key: string, id: string, handle: string, active: Active[]) {
  const entry = places.sessions[id]
  if (!entry || entry.detached || entry.decision || homeOf(places, id) !== key) return null
  const matches = active.filter(one => one.session === id || one.handle === handle)
  const job = matches[0]
  if (matches.length !== 1 || !job || job.kind !== 'background' || job.session !== id || job.handle !== handle) return null
  if (job.state === 'needs-you' || job.state === 'working') return null
  if (job.status ? job.status !== 'idle' : job.state !== 'finished') return null
  const root = projectRoot(job.cwd)
  if (!root.ok) return null
  if (root.value === project) return entry.folder ? null : { folder: null }
  const tree = taskFolder(project, job.cwd)
  return tree.ok && (!entry.folder || entry.folder === tree.folder) ? { folder: tree.folder } : null
}
