import { pendingDecisions } from 'kehikot-agent-kit/run/decisions'
import { deleteExtra } from 'kehikot-agent-kit/serve/delete-extra'
import { type DeletePort } from 'kehikot-agent-kit/serve/delete-extra'
import { theRuns } from './live.ts'
import { PROGRAM, recordFile } from './program.ts'
import { disconnect, ownOf, readPlaces, sessionsAt } from './record.ts'

/**
 * What Delete needs of this module: the record, what is running, and Claude Code's own record of the conversation.
 * Claude Code's command line deletes no single conversation (`claude purge` takes a whole project's), so its
 * transcript is left where it is, and said.
 */
export function deletePort(reviewed?: string): DeletePort {
  const entryOf = (projectPath: string, id: string) => {
    const read = readPlaces(projectPath)
    return read.ok && Object.hasOwn(read.value.sessions, id) ? read.value.sessions[id]! : undefined
  }
  const left = async (projectPath: string, id: string) => {
    const file = await recordFile(projectPath, id)
    return { removed: [], left: file ? [file] : [] }
  }
  return {
    program: 'Claude Code',
    place(projectPath, key) {
      const read = readPlaces(projectPath)
      if (!read.ok) return null
      return { sessions: sessionsAt(read.value, key), own: ownOf(read.value, key) }
    },
    async title(projectPath, id) {
      const one = entryOf(projectPath, id)
      const kept = theRuns().find(id)?.label || one?.title || one?.label
      if (kept) return kept
      /* Connected from elsewhere: what Claude Code calls it. */
      return (await PROGRAM.sessions(projectPath, [id])).find((said) => said.id === id)?.label ?? ''
    },
    doing(projectPath, id) {
      const state = theRuns().activeState(id)
      return state === 'working' || state === 'needs-you' ? state : null
    },
    decisionWaiting: (projectPath, id) => {
      const questions = pendingDecisions(entryOf(projectPath, id) ?? {})
      if ((questions.length || reviewed) && reviewed !== JSON.stringify(questions)) return true
      const run = theRuns().find(id)
      const live = run?.decision
      return !!live && !run.ended && !run.rested && !questions.some(one => one.id === live.id)
    },
    wouldForget: left,
    disconnect: (projectPath, id) => {
      const written = disconnect(projectPath, id, Date.now(), undefined, reviewed ?? '[]')
      // The kit checks decisionWaiting immediately before this synchronous write.
      const run = theRuns().find(id)
      if (written.ok && reviewed && run?.decision) run.decision = null
      return written.ok ? { ok: true } : written
    },
    forget: left,
  }
}

// Bind confirmation to the exact question shown. A newer question needs a fresh review.
export async function deleteConversation(projectPath: string, key: string, session: string, confirm: boolean, reviewed?: string) {
  const read = readPlaces(projectPath)
  const questions = pendingDecisions(read.ok ? read.value.sessions[session] ?? {} : {})
  const decision = questions[0]
  const snapshot = JSON.stringify(questions)
  const result = await deleteExtra(deletePort(confirm ? reviewed : snapshot), { projectPath, key, session, confirm })
  if (result.outcome === 'ask' && decision) {
    return { ...result, reviewed: snapshot, lost: result.lost + questions.map(one => ' This also drops the question from ' + new Date(one.at).toLocaleString() + ': ' + one.text).join('') }
  }
  if (result.outcome === 'refused' && result.why.includes('waiting for you')) {
    const run = theRuns().find(session)
    const waiting = theRuns().waitingDetail(session)
    const detail = decision?.text || run?.decision?.label || waiting.detail
    const since = decision?.at ?? waiting.since
    return { ...result, why: detail + (since ? ' Since ' + new Date(since).toLocaleString() + '.' : '') + ' Open the conversation by its title or check the Inbox. Review Delete again if the question changed.' }
  }
  return result
}
