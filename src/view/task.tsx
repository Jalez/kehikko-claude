import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { LAND_WITHIN_MS } from 'kehikot-module-protocol'
import { useHost } from 'kehikot-module-protocol/client/react'
import type { Landed } from 'kehikot-agent-kit/page/land-on'
import { onOpenedLand, sessionOf } from 'kehikot-agent-kit/page/session-view'

import { ID } from '../../manifest.ts'
import { api as realApi, type Api } from '../api.ts'
import { NOT_OPENED, asksLive, itemSession } from './conversations.ts'
import { TerminalView, keyGate, type Target } from './terminal-view.tsx'

/**
 * `agent.tasks`'s view (protocol 2.88.0, 2.121.0): `/app?session=<id>`, one conversation and nothing else. The host
 * frames it in a dialog of its own while a task it started runs, and in its Spaces Map's side panel for ANY
 * conversation this module keeps — one the person started here, or one placed afterwards — by its own id. The
 * conversation's project and place are asked of this module's server (`/api/task`): the run holding it, a task started
 * here, or the record of the project the host's greeting names. The terminal is the same view a place shows
 * (`TerminalView`), so typing in it reaches the conversation as ever.
 *
 * Go to it (protocol 2.120.0): when the host greets this page and sends `kehikot.opened` with `go`, the page lands on
 * the question once the conversation is on screen (`onOpenedLand`, `landOn` through the terminal), or says why not.
 * Nothing is typed.
 */

/** A Claude Code session id, as `program.ts` spells one. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The conversation a page address asks to show alone, or null for the usual page. */
export function taskSession(search: string): string | null {
  return sessionOf(search, (id) => SESSION_ID.test(id))
}

/** What the page says when no run, task or record here names the conversation. */
export const NOT_KEPT = 'This conversation is not kept here: no place of this project holds it, and no task started it.'

type Lander = (question: string | null, live: boolean) => Landed | null

export function TaskPage({ session, api = realApi }: { session: string; api?: Api }) {
  const lander = useRef<Lander | null>(null) as MutableRefObject<Lander | null>
  const stopLanding = useRef<(() => void) | null>(null)
  const host = useHost(ID, {
    onOpened: (opened) => {
      stopLanding.current?.()
      stopLanding.current = null
      if (!opened.go) return
      /* The host sends this view only its own conversation's items. The question is at the foot when the item is the
         session's own (a dialog drawn now); anything else is landed in the conversation, saying where the question is. */
      const live = itemSession(opened.item) === session && asksLive(opened.item)
      stopLanding.current = onOpenedLand(opened, () => lander.current?.(null, live) ?? null, { gate: keyGate, notOpened: NOT_OPENED, within: LAND_WITHIN_MS })
    },
  })
  useEffect(() => () => stopLanding.current?.(), [])
  const projectPath = host.projectPath ?? null
  const [target, setTarget] = useState<Target | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  useEffect(() => {
    let left = false
    let again: ReturnType<typeof setTimeout> | null = null
    const look = async (): Promise<void> => {
      try {
        const at = await api.task?.(session, projectPath)
        if (left) return
        if (!at) return setSaid(projectPath ? NOT_KEPT : 'This conversation is not running here, and no task started it.')
        /* Accepted and still starting (protocol 2.99.0): said, and asked again until Claude Code names the conversation. */
        if (at.failed) return setSaid(`Claude Code could not start this conversation: ${at.failed}`)
        if (at.session === null) {
          setSaid('Claude Code is starting this conversation…')
          again = setTimeout(() => void look(), 1000)
          return
        }
        setSaid(null)
        setTarget({ what: 'session', projectPath: at.projectPath, place: at.place, session: at.session ?? session })
      } catch (error) {
        if (!left) setSaid(error instanceof Error ? error.message : String(error))
      }
    }
    void look()
    return () => {
      left = true
      if (again) clearTimeout(again)
    }
  }, [api, session, projectPath])
  const showing = target?.what === 'session' ? target.session : null
  return (
    <div data-kehikot-page data-task={session} data-task-showing={showing ?? undefined} className="text-foreground relative flex h-dvh min-h-0 flex-col">
      {target ? (
        <div className="relative h-full min-w-0 flex-1">
          <TerminalView theme={host.theme} target={target} shown lander={lander} onDrawn={host.ready} />
        </div>
      ) : (
        <p className="text-muted-foreground p-4 text-sm" data-task-said>
          {said ?? 'Opening the conversation…'}
        </p>
      )}
    </div>
  )
}
