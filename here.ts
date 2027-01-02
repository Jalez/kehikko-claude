import { spaceHereCommand } from 'kehikot-agent-kit/page/space-here'
import { readdir } from 'node:fs/promises'

import { issuePlaceToken } from 'kehikot-module-protocol/serve'
import { answerHere } from 'kehikot-agent-kit/serve/here'

import { worktreeProject } from './recovery.ts'
import { freshToken } from './doorConfig.ts'
import { placeOf, projectIdAt, rememberPlaced, type Showing } from './live.ts'
import { ID } from './manifest.ts'
import { placeKey } from './place.ts'
import { placeSpace } from './spaces.ts'
import { recordDirs, type Program } from './program.ts'
import { assign, disconnect, homeOf, isDetached, ownOf, projectRoot, readPlaces, tokenFor, type NamedPlace, type Places } from './record.ts'

/**
 * `/kehikot-here`: a person types it in a Claude Code conversation, and that conversation is
 * assigned to the kehikko they have on screen.
 *
 * A conversation started from a Claude container does not need it: it is filed under the place it
 * was started at by itself, the same way (`autoFile` in context.ts). `/kehikot-here` is for one
 * started anywhere else, and for moving one.
 *
 * ## Why a skill can, where the MCP door cannot
 *
 * Claude Code never tells an MCP server which conversation is calling. A skill's text is
 * different: Claude Code writes the conversation's own id into it where it says
 * `${CLAUDE_SESSION_ID}`, and runs a `` !`command` `` line in it when the skill is loaded, before
 * the model sees anything (both read in 2.1.304 and measured with a scratch config). The skill
 * (`plugin/skills/kehikot-here/SKILL.md`) is one `curl` to `POST /api/here?session=<id>&say=<words>`
 * on this module's port, and the model only repeats the answer. `disable-model-invocation`
 * keeps the model from loading it by itself.
 *
 * ## What the door believes, and what it does not
 *
 * Anything on this machine can reach the door without a ticket, so the id it is given is a claim.
 * It is believed only for a conversation Claude Code itself says is RUNNING now (`claude agents
 * --json`), and only in that conversation's own folder: the folder the program reports for it is
 * the project, and it must be a project the host holds. When the program cannot be asked (a copy
 * too old to list), the conversation's record has to be in exactly one project this server knows,
 * in that project's own Claude Code folder. An id nothing has seen is refused.
 *
 * The target is never guessed: the place a framed page of this module has on screen in that
 * project, with a Claude container on the open kehikko (`Runs.showingIn`). None, or more than one,
 * is said with the kehikot to choose from (`kehikko: <key>`), and nothing is written.
 *
 * What it can do is what "Assign here" in the container does: file one conversation under one
 * place of its own project, and make it that place's own when it had none or `own` was said. It
 * starts, ends and types nothing, and what it writes is undone the same way as a press.
 *
 * `/kehikot-here off` is the container's "Disconnect this conversation" for a conversation that is
 * on screen in none (one in an outside terminal): it is taken off every place, and stays off until
 * somebody assigns it again.
 */

export interface HereNeeds {
  program: Program
  /** The places pages have on screen in a project, latest first (`Runs.showingIn`). */
  showingIn(projectPath: string): Showing[]
  /** The projects this server knows: where a record is looked for when the program cannot be asked. */
  knownProjects(): string[]
  /**
   * Whether the host holds a folder as a project; `null` when no host answered in time (busy or restarting,
   * Jalez/kehikko#629) — which says nothing about the folder, and is never said as "not a project".
   */
  hostHas(folder: string): Promise<boolean | null>
  /** The record changed under this project: the lists are said again, and the page on `assigned`'s place puts it on screen. */
  told(projectPath: string, assigned?: { key: string; session: string }): void
  env?: NodeJS.ProcessEnv
}

/** Where a conversation is running, as the program says — or, when it cannot be asked, where its record is. */
async function folderOf(id: string, needs: HereNeeds): Promise<{ folder: string; interactive?: boolean; via: 'running' | 'record' } | null> {
  const found = await needs.program.find(needs.env)
  if (found.file && (await needs.program.supports(found.file)).lists) {
    const running = await needs.program.active(found.file, needs.env)
    if (running.known) {
      const matches = running.active.filter((one) => one.session === id)
      const it = matches.length === 1 ? matches[0] : null
      if (!it?.cwd) return null
      const root = projectRoot(it.cwd)
      const linked = root.ok && await needs.hostHas(root.value) === false ? worktreeProject(it.cwd, needs.knownProjects()) : null
      return { folder: linked ?? it.cwd, via: 'running', interactive: it.kind === 'interactive' && !linked }
    }
  }
  /* The program could not be asked. A record of the conversation in the Claude Code folder of
     exactly one project this server knows is the evidence there is. */
  const holding: string[] = []
  for (const project of needs.knownProjects()) {
    for (const dir of recordDirs(project, needs.env)) {
      const names = await readdir(dir).catch(() => [] as string[])
      if (names.includes(`${id}.jsonl`)) {
        holding.push(project)
        break
      }
    }
  }
  return holding.length === 1 ? { folder: holding[0]!, via: 'record' } : null
}

/**
 * Do what `/kehikot-here <say>` asks for the conversation `id`, and say what was done in one answer for the
 * person: the agent kit's (`answerHere`), in this module's words, with where this program says the
 * conversation runs (`folderOf`) and this module's record.
 */
export function here(id: string, say: string, needs: HereNeeds): Promise<string> {
  let interactive = false
  return answerHere<NamedPlace, Places['places'][string], Places>(id, say, {
    words: {
      command: spaceHereCommand('/'),
      aConversation: 'a Claude Code conversation',
      aContainer: 'a Claude container',
      notFound: 'Claude Code does not list this conversation as running, and no Kehikot project has its record',
    },
    isId: (one) => needs.program.isId(one),
    where: async (one) => {
      const found = await folderOf(one, needs)
      interactive = found?.interactive === true
      return found
    },
    projectRoot,
    hostHas: (folder) => needs.hostHas(folder),
    readPlaces,
    showingIn: (project) => needs.showingIn(project),
    placeOf,
    placeKey,
    placeSpace,
    homeOf,
    ownOf,
    isDetached,
    assign: (project, place, one, options) => assign(project, place, one, options),
    disconnect: (project, one) => disconnect(project, one),
    told: (project, assigned) => needs.told(project, assigned),
    issueKey: async (project, one, kehikko) => {
      // Never return a daemon session's bearer key to a caller naming its id.
      if (!interactive) return null
      const token = tokenFor(project, one, freshToken)
      if (!token) return null
      const issued = await issuePlaceToken({ module: ID, token, project, projectId: await projectIdAt(project), kehikko })
      /* So its tell_finished, with this key, finds it (protocol 2.99.0). */
      if (issued) rememberPlaced(token, project)
      return issued ? token : null
    },
  })
}
