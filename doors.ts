import { refuseTicket } from 'kehikot-module-protocol/serve'
import type { Reply } from 'kehikot-module-protocol/serve'
import { dispatch, hereDoor } from 'kehikot-agent-kit/serve/dispatch'
import { foldersIssue } from './folders.ts'
import { NOWHERE, TICKET, placeOf, theRuns } from './live.ts'
import { DELIVER_PATH, ID, VERSION } from './manifest.ts'
import { isKehikkoKey, readPlaceKey } from './place.ts'
import { PROGRAM } from './program.ts'
import { PLACE_TOKEN, WHERE, assign, detach, rename, homeOf, primePlaces, projectRoot, projectRootLater, readPlaces, readSettings, recordedIds, rekey, settingsWritten, writeSettings, type NamedPlace } from './record.ts'
import { enable, enabled, hookCommand, settingsFile } from './hook.ts'
import { here } from './here.ts'
import { skillAt } from './skills.ts'
import { saidVars } from './posting.ts'
import { during } from './stall.ts'
import { hostCheck, ok, bad } from './doorProtocol.ts'
import { mcp } from './sessionTools.ts'
import { listing } from './sessionListing.ts'
import { settings } from './projectSettings.ts'
import { deleteConversation } from './sessionDeletion.ts'
export { type Row, type Listing, contextSaid, runOf, ordered, listing, lookedIn } from './sessionListing.ts'
export { MANIFEST, servingAt, ours, MOST_READ, hostCheck, BUILD } from './doorProtocol.ts'
export { deletePort } from './sessionDeletion.ts'
export { TICKET }

export { stream }

const { answer: answerAt, stream } = dispatch({
  ID, VERSION, WHERE, TICKET, PLACE_TOKEN, DELIVER_PATH, settings, skillAt, mcp,
  theRuns, saidVars, listing, isKehikkoKey, rekey, readSettings, projectRoot,
  isId: id => PROGRAM.isId(id), readPlaceKey, assign, detach, rename,
  validateReplacement: true, refreshOnDetach: true,
  primePlaces, deleteConversation,

  here: hereDoor({ program: PROGRAM, here, theRuns, hostCheck }),

  state({ session, ticket, event, agent, query, body }) {
    const counted = query.get('background') ?? ''
    const crons = query.get('crons') ?? ''
    return theRuns().heard(session, ticket, event, /^\d{1,3}$/.test(counted) ? Number(counted) : null, agent, {
      crons: /^\d{1,3}$/.test(crons) ? Number(crons) : null,
      again: query.get('again') === '1',
      payload: event === 'PermissionDenied' || event === 'PermissionRequest' ? body : undefined,
    })
  },

  async context(query, body, ticket) {
    const event = query.get('event') ?? ''
    /* At PermissionRequest the hook's payload is the body: a few words of the tool and its command are kept (`waitingOf`). */
    const session = (query.get('session') ?? '').slice(0, 64)
    const prompt = body?.session_id === session && !body.agent_id && typeof body.prompt === 'string' ? body.prompt : undefined
    return theRuns().context(event, session, ticket, event === 'PermissionRequest' ? body : prompt)
  },

  deliver: async (project, knock) => {
    /* A session in a turn asks at its next tool call (#558); one at its prompt is typed to, as before. */
    const root = projectRoot(project)
    theRuns().between.knocked(root.ok ? root.value : project)
    /* Only the sessions the knock names are asked about (protocol 2.162.0); none named, every one. */
    return (await theRuns().delivery?.tick(project, knock.sessions)) ?? 0
  },

  async programDoor(method, path, query, body, ticket) {
    if (method === 'POST' && path === '/api/restart' && body?.why === 'key') {
      const refused = refuseTicket(ticket, TICKET)
      if (refused) return refused
      if (typeof body.session !== 'string' || !PROGRAM.isId(body.session) || typeof body.project !== 'string' || typeof body.key !== 'string') return bad('Choose a project and space.')
      const result = await theRuns().recoverKey(body.session, body.project, body.key)
      return result === true ? ok({ ok: true }) : bad(result, 409)
    }
    if (path === '/api/sessions/started' && method === 'POST') {
      const id = typeof body?.session_id === 'string' ? body.session_id : ''
      const cwd = typeof body?.cwd === 'string' && body.cwd.length <= 4096 ? body.cwd : ''
      if (!PROGRAM.isId(id) || !cwd) return bad('that is not a session start')
      const root = projectRoot(cwd)
      if (!root.ok || !(await hostCheck.has(root.value))) return ok({ ok: true, listed: false })
      return ok({ ok: true, listed: theRuns().sighted(root.value, id, 'hook') })
    }
    if (path === '/api/status') {
      if (method !== 'POST') return bad('this door takes POST', 405)
      const took = theRuns().heardStatus((query.get('session') ?? '').slice(0, 64), ticket, body)
      return took ? { status: 204, body: null } : bad('that is not a session’s own status line', 403)
    }
    return null
  },

  async pageDoor(method, path, query, body) {
    if (path === '/api/task' && method === 'GET') {
      const id = query.get('session') ?? ''
      if (!PROGRAM.isId(id)) return bad('that is not a session id')
      const runs = theRuns()
      /* Protocol 2.121.0: ANY conversation this module keeps, by its own id — not only a task's. A conversation no run
         holds is looked up in the record of the project the host's greeting named (`projectPath`). */
      const at = runs.taskAt(id) ?? keptAt(query.get('projectPath'), id)
      /* A handle `start` answered (protocol 2.99.0): the conversation it stands for, or null while Claude Code starts it. */
      const handled = runs.handled(id)
      return ok({
        ok: true,
        at: at ? { projectPath: at.projectPath, place: { epic: at.place.epic, parts: at.place.parts, kehikko: at.place.kehikko, kehikkoName: at.place.kehikkoName ?? '' }, ...(handled ? { session: handled.session, ...(handled.failed ? { failed: handled.failed } : {}) } : {}) } : null,
      })
    }
    if (path === '/api/settings' && method === 'POST') {
      const said: { resumeCutOff?: boolean; statusLine?: boolean; folders?: string[] } = {}
      for (const key of ['resumeCutOff', 'statusLine'] as const) {
        if (body?.[key] === undefined) continue
        if (typeof body[key] !== 'boolean') return bad(key === 'resumeCutOff' ? 'say whether conversations cut off by a restart are resumed: true or false' : 'say whether sessions started here show the status line: true or false')
        said[key] = body[key]
      }
      if (body?.folders !== undefined) {
        const issue = foldersIssue(body.folders)
        if (issue) return bad(issue)
        said.folders = body.folders as string[]
      }
      if (Object.keys(said).length === 0) return bad('say whether conversations cut off by a restart are resumed, or whether sessions show the status line: true or false')
      const project = typeof body?.projectPath === 'string' ? body.projectPath : null
      const written = writeSettings(project, said)
      if (!written.ok) return bad(written.error)
      const saved = await settingsWritten(project)
      const root = await projectRootLater(project)
      if (root.ok) theRuns().settingsSaved(root.value)
      return saved.ok ? ok({ ok: true, settings: written.value }) : bad(saved.error)
    }
    if (path === '/api/hook' && method === 'GET') {
      return ok({ ok: true, enabled: await enabled(), file: settingsFile(), command: hookCommand() })
    }
    if (path === '/api/hook' && method === 'POST') {
      const done = enable()
      return done.ok ? ok(done) : bad(done.error, 409)
    }
    return null
  },
})

export function answer(method: string, path: string, query: URLSearchParams, body: Record<string, unknown> | null, ticket: string | null): Promise<Reply | null> {
  return during(`${method} ${path}`, () => answerAt(method, path, query, body, ticket))
}

export function keptAt(projectPath: string | null | undefined, id: string): { projectPath: string; place: NamedPlace } | null {
  if (!projectPath) return null
  const read = readPlaces(projectPath)
  if (!read.ok || !recordedIds(read.value).includes(id)) return null
  const home = homeOf(read.value, id)
  const entry = home ? read.value.places[home] : undefined
  return { projectPath, place: entry ? placeOf(entry) : NOWHERE }
}
