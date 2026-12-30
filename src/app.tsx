import { isChatCommand } from 'kehikot-agent-kit/page/footer'
import { footerPress, headerPress } from 'kehikot-agent-kit/page/sessions-press'
import { DoorsRow, FoldersRow, InstallFailedRow, MovedRow } from 'kehikot-agent-kit/page/sessions-rows'
import { useRecovery } from 'kehikot-agent-kit/page/recovery'
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { NOT_COVERED, type Covered, type FindCount } from 'kehikot-module-protocol/client'
import { showIsNews, tileItemOf, type ActivityItem, type BoxSize, type FooterItemInput, type HeaderItemInput, type SharedShow } from 'kehikot-module-protocol'

import { held, probeServer, type HostEvents, type PressAnswer } from 'kehikot-module-protocol/client'
import { AgentTile, Cover, coverFor, useFocus, useHost, useServerStanding, useTileSize, type CoverState } from 'kehikot-module-protocol/client/react'

import type { Listing } from '../doors.ts'
import type { Command, Elsewhere, Notice } from '../live.ts'
import type { Context } from '../meter.ts'
import type { Limits } from '../usage.ts'
import { ID, NOTICES } from '../ids.ts'
import type { State } from '../program.ts'
import { api as realApi, type Api } from './api.ts'
import { ResumeAttachment, resumeChoice, unavailableAttachment } from './view/attachment-recovery.tsx'
import { NoConversationBar } from './view/bar.tsx'
import { AttachmentChoices, DetachRows, deletionFor, detachmentFor, OthersHere, useConversationActions, useConversationMenu, type OtherHere } from 'kehikot-agent-kit/page/others-here'
import { ToldPanel } from './view/told.tsx'
import type { Told } from './api.ts'
import { DISCONNECT, MAKE_OWN, NOT_CONNECTED, NOT_OPENED, RESUME, TOLD, VIEW, asksLive, connected, disconnectedLine, optionDetail, itemSession, landingStep, resumeToggle, showStep, STATUS_LINE, statusLineToggle, viewHeader, NEW, UNTITLED } from './view/conversations.ts'
import type { Landed } from 'kehikot-agent-kit/page/land-on'
import { ElsewhereQuestion } from 'kehikot-agent-kit/page/elsewhere'
import { answers as keptAnswers } from 'kehikot-agent-kit/page/answers'
import { useSessionsCore, type SessionsTypes } from 'kehikot-agent-kit/page/sessions-core'
import { WORKING_ELSEWHERE, workingItem, workingPress } from 'kehikot-agent-kit/page/working-elsewhere'
import { FOOT, SAID_MS, USAGE_TICK_MS, conversationSurfaces, type FooterState } from './view/footer.ts'
import { ContextLine } from './view/meter.tsx'
import {
  COPY,
  COPY_HERE,
  LEAVE,
  elsewhereSaid,
  MOST_VIEWS,
  NEW_HERE,
  answerFor,
  leftSaid,
  stillAnswered,
  SETTLE_MS,
  brief,
  decide, keepConversation,
  noticeLine,
  placeId,
  projectOf,
  relinked,
  standing,
  LEFT_OUT,
  standingWords,
  surplus,
  type Standing as Place,
} from './view/places.ts'
import { TerminalView, keyGate, type Said } from './view/terminal-view.tsx'
import { findSlot, type FindSlot } from 'kehikot-module-protocol/client/find'
import { Button } from '@/components/ui/button'

/** What the shared sentences call this module. */
const NAME = 'Claude'
/** The mark its tile is drawn with: its manifest's icon. */
const ICON = 'brand:claude'

/** The server's reasons for closing a socket that the page acts on (`CLOSED` in live.ts). */
const INSTALLED = 4010
const MISSING = 4404
/** Put away while it was quiet and nobody was looking. Not news: the view is let go and nothing is drawn. */
const RESTED = 4001
/** The session is open in another process that cannot be attached to. Nothing was started: the person is asked. */
const ELSEWHERE = 4409
/** Ended on the person's press to be resumed in the project's new folder: the view opens it again at once. */
const MOVED = 4002

/** Try again: ask whether this module's own server is there now. The standing it reports is what redraws. */
const knock = () => void probeServer()

/** What a refused list says while Try again asks again. */
export const TRYING = 'Trying…'

/**
 * Which session this page was showing for a place, kept for as long as the
 * tab lives and no longer.
 *
 * Not a default — the owner asked to be asked, and a page opened afresh asks.
 * It is here for the reload nobody chose: the plumbing reloads a page that is
 * older than its server, Vite's client reloads one when its server returns,
 * and a person who answered "which one?" a minute ago should come back to
 * what was on screen. Scoped by project — its id when the host sends one, so
 * a renamed folder is the same project — and keyed by place, so a choice made
 * in one place cannot land in another.
 */
const remembered = held<string>('kehikot.claude.showing', (stored) => (typeof stored === 'string' && stored ? stored : null))

/** A press on one of this module's header items — or, with `place: 'footer'`, its footer's — as the page takes it. */
type Press = NonNullable<HostEvents['onPress']>

/**
 * What the page asks of a host beyond being told where it stands: carry a
 * notice, and draw this kehikko's conversations in the container's own menus.
 * Handed to `Sessions` whole, so that a test can stand one in and a page
 * nothing is framing has none.
 */
export interface Hosted {
  /** Send one extension payload through the host (`events.emit`). */
  emit(extension: string, payload: Record<string, unknown>): Promise<unknown>
  /**
   * Say what the sessions are doing, whole (`activity.set`, protocol 1.5.0). The client sends it
   * to a host that answers the method, drops a list identical to the last, and sends nothing to
   * one that does not. Absent from a host stand-in that predates it.
   */
  activity?: (items: ActivityItem[]) => void
  /**
   * The methods the host said it answers for this module (`hello.answers`), or null from a host
   * that did not say. A host that answers `activity.set` holds the activity list, and derives
   * the one-time notice from its transitions itself: this module then sends no `events.emit`.
   */
  answers?: readonly string[] | null
  /** Declare the header items, whole. */
  header(items: HeaderItemInput[]): void
  /**
   * Whether the host draws this module's declared footer (`hello.footer`, protocol 2.38.0): `true`,
   * or `false`/`null` from a host that does not (an older app, or before the greeting). Only when it
   * is `true` is the footer declared and the page's own bottom rows left undrawn.
   */
  drawsFooter?: boolean | null
  /** The acts the host carries out inside the person's click (`hello.carries`, protocol 2.40.0): `copy` makes Copy a footer run. */
  carries?: readonly string[] | null
  /** Declare the footer items, whole. */
  footer?: (items: FooterItemInput[]) => void
  /** Where the page puts what takes a press. */
  presses: MutableRefObject<Press | null>
  /**
   * Show this container large over the canvas (`view.expand`, protocol 2.58.0), on the person's press
   * on the tile. Absent from a host that does not say it answers it: the tile then shows the
   * conversation in place.
   */
  expand?: () => Promise<unknown>
}

/** Go to it (protocol 2.120.0): what the page that hears `kehikot.opened` reads of the view that lands. */
export interface GoTo {
  lander: MutableRefObject<((question: string | null, live: boolean) => Landed | null) | null>
  view: MutableRefObject<string | null>
  doings: MutableRefObject<readonly ActivityItem[]>
}

/** Whether the host's greeting says it takes `activity.set`, and so makes notices from it: the agent kit's. */
export { holdsActivity } from 'kehikot-agent-kit/page/sessions-core'

/**
 * What a person answered about a conversation another process has open ("Open a copy anyway", "Leave
 * it"), by project and conversation, kept across reloads: the agent kit's (`page/answers`), under this
 * module's own name.
 */
const answers = keptAnswers(`${ID}.elsewhere`)

/** This module's types, as the Sessions page's state core carries them (`page/sessions-core`). */
interface Types extends SessionsTypes {
  place: Place
  listing: Listing
  state: State
  context: Context
  elsewhere: Elsewhere
  said: Said
  command: Command
}

/** This module's rules for a place, its close codes and its words for a notice, as the state core uses them. */
const PARTS = {
  id: ID,
  notices: NOTICES,
  codes: { moved: MOVED, rested: RESTED, elsewhere: ELSEWHERE, missing: MISSING },
  mostViews: MOST_VIEWS,
  placeId,
  projectOf,
  relinked,
  surplus,
  decide,
  connected,
  showStep: (show: SharedShow | null, acted: SharedShow | null, listing: Listing | null) => showStep(show, acted, listing, showIsNews),
  noticeLine,
  remembered,
  answers,
  answerFor,
  stillAnswered,
}

export function App() {
  const presses = useRef<Press | null>(null)
  /** The search of the session on screen, for the host's find bar (`TerminalView`). */
  const finder = useMemo(findSlot, [])
  /* What to show: the newest of the host's `context.show` and an item the person opened. */
  const openedSeq = useRef(0)
  const [shown, setShown] = useState<SharedShow | null>(null)
  /* Go to it (protocol 2.120.0): what lands on the question in the view on screen (`TerminalView`), and
     what the page and the Inbox's item last said, read when the conversation has come on screen. */
  const goTo = useMemo<GoTo>(() => ({ lander: { current: null }, view: { current: null }, doings: { current: [] } }), [])
  const { lander, view: viewNow, doings: doingsNow } = goTo
  const landingTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  const host = useHost(ID, {
    /* Answered at once and always no: a terminal holds a session, not a
       document with anchors, and silence would make every reference pointing
       here sit out the host's timeout first. */
    onGoto: (_goto, answer) => {
      answer(false, 'A terminal holds a session, not a document: there is nothing here to walk to.')
    },
    onPress: (press) => (presses.current ? presses.current(press) : 'There is no conversation here yet.'),
    /* The host's find bar (protocol 2.69.0): the session on screen searches its screen and scrollback
       (`xtermFind`, protocol 2.74.0, set in the slot by `TerminalView`). No session on screen is nothing to search. */
    onFind: finder.onFind,
    /* The person opened one of this module's Inbox items and the host has come to its place (protocol
       2.35.0): that conversation is put on screen, as an ask to show it is — which is them looking at
       it, and its "needs you" goes (`saw` in live.ts). One of another place is left alone. */
    onOpened: ({ item, go, land }) => {
      const session = itemSession(item)
      if (session) setShown({ subject: 'agent-session', id: session, at: `opened-${Date.now()}-${++openedSeq.current}` })
      /* Go to it (protocol 2.120.0): once that conversation is on screen, the question is landed on where
         its screen allows, and where it landed is said, once. Nothing is typed. */
      if (!go) return
      keyGate.arm()
      if (landingTimer.current) clearInterval(landingTimer.current)
      if (!session) {
        land('none', NOT_OPENED)
        return
      }
      const started = Date.now()
      landingTimer.current = setInterval(() => {
        const question = doingsNow.current.find((one) => one.id === item)?.question?.text ?? null
        const landed = viewNow.current === session && lander.current ? lander.current(question, asksLive(item)) : null
        const said = landingStep(landed, Date.now() - started)
        if (!said) return
        if (landingTimer.current) clearInterval(landingTimer.current)
        landingTimer.current = null
        if (said.landed === 'question') land('question')
        else land(said.landed, said.why)
      }, 250)
    },
  }, {
    /* The kept view (protocol 2.70.0): every switch and toggle here is either which conversation is on
       screen (which this module keeps per place itself) or a project setting a press writes, so none is
       pressed back by the client. The scroll is the document's, which does not move: the session's
       scrollback is the emulator's own, drawn again from the session on every attach, and is not marked
       `data-kehikot-scroll`. */
    keepView: { except: [VIEW, RESUME, STATUS_LINE] },
  })
  const contextShow = host.context?.show ?? null
  useEffect(() => setShown(contextShow), [contextShow])
  /* The parts as one steady value: the same array until the list changes by
     value, so the place below moves when a part is picked and not every time
     the host speaks. */
  const { parts } = useFocus(host)
  const { where, projectPath, projectId, epic, kehikko } = host
  /* The kehikko by its `key` when the host sends one, and by its `id` when it
     does not (see `standing`). All three are dependencies: the key is what the
     place is, and the id and the name are written beside it. */
  const space = host.context?.space ?? null
  /* The instance the host says this is (protocol 2.133.0): its space is what the place is filed under. */
  const instance = (host.context as { instance?: { space?: readonly string[] } | null } | null)?.instance ?? null
  const spaceSaid = space ? JSON.stringify(space.path) : ''
  const instanceSaid = instance?.space ? instance.space.join('/') : null
  const scope = host.context?.scope ?? null
  const at = useMemo(
    () => standing({ where, projectPath, projectId, epic, parts, kehikko, space, instance, scope }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [where, projectPath, projectId, epic, parts, kehikko?.key, kehikko?.id, kehikko?.name, spaceSaid, instanceSaid, scope],
  )
  const server = useServerStanding()
  const cover = coverFor({ where, projectPath, server })
  const { request, header, footer, drawsFooter, activity, answers, hostCarries } = host
  const hosted = useMemo<Hosted | null>(
    () =>
      where === 'hosted'
        ? {
            emit: (extension, payload) => request('events.emit', { extension, payload }),
            activity,
            answers,
            header,
            footer,
            drawsFooter,
            carries: hostCarries,
            presses,
            ...(answers?.includes('view.expand') ? { expand: () => request('view.expand', { expand: true }) } : {}),
          }
        : null,
    [where, request, header, footer, drawsFooter, activity, answers, hostCarries],
  )
  /* The modules on this kehikko, as one steady string: a change is what offers "Restart to load …". */
  const containers = host.containers.map((one) => one.module).sort().join(',')
  return <Sessions theme={host.theme} at={at} cover={cover} hosted={hosted} canvasEpic={epic} containers={containers} show={shown} covered={host.covered} visible={host.visible} finder={finder} onFound={host.findResult} onDrawn={host.ready} goTo={goTo} />
}

/**
 * The session for the place the canvas is about, on screen.
 *
 * Separate from `App` so that it can be rendered in a test with the canvas's
 * answer handed in as a prop. What it decides is in `view/places.ts`; this
 * holds the state and draws it.
 *
 * ## Every view stays mounted, and it matters less than it does in Terminal
 *
 * Views not on screen are `hidden`, so coming back to a place is instant and
 * its scrollback is exactly as it was. But a view here is only a viewer: the
 * session is the server's. Letting one go — to keep the page to `MOST_VIEWS`
 * emulators, or because the page reloaded — ends nothing, and the next view
 * of that session is sent its screen.
 *
 * ## A place opens its session, and nothing stands in the way
 *
 * There is no number of running sessions at which a place is refused, and
 * so no list a person is made to end something from. A session left waiting
 * behind another view for a long time has its process put away by the server
 * (`QUIET_REST` in live.ts); its view here is told so, is let go without a
 * word, and coming back to the place resumes the same session.
 *
 * ## Claude Code's own UI, always
 *
 * There is no list of the project's conversations to pick from: the place
 * opens one of its connected conversations, or a new one when it has none
 * (`decide` in view/places.ts). Choosing among the connected ones is the
 * header's View menu; starting another is Claude Code's own `/clear`, and
 * going to an older one its own `/resume`, both in the terminal.
 *
 * One question is still put before anything is started, in the terminal's
 * own space: a session another Claude Code process has open, and that cannot
 * be attached to, is not resumed. The server says who has it and closes the
 * socket (`ELSEWHERE`), and the person chooses between leaving it and opening
 * a copy, with what a copy means beside the word. While that stands for a
 * place, nothing is opened there by itself (`blocked`). A session Claude
 * Code runs in the background needs no question: the server attaches to it.
 *
 * ## What is drawn besides the terminal
 *
 * One slim bar above it while no conversation is connected to this kehikko
 * (`view/bar.tsx`), saying so and what to type where. Nothing else costs a
 * row while a session is running. A strip appears along the bottom only when
 * there is nothing running to take the space from: the session has ended,
 * the install did not finish, or this module's server has gone.
 *
 * ## What a session is doing, and what is done about it
 *
 * Its program says — working, needs you, finished (`State` in program.ts) —
 * and the page is told as it changes, on the view's own socket and, for the
 * sessions it has no view of, on one feed (`api.feed`). It is drawn as one
 * glyph before its title in the header's View menu, and adds no row, line or
 * pixel of height to the page.
 *
 * When a session nobody has on screen comes to need its person, or finishes,
 * the server raises a notice and ONE framed page passes it to the host, in
 * the protocol's own format, for whatever on the canvas shows such lines.
 * The line names the session and its place in words. Pressing it goes
 * nowhere: the format carries an epic and no place, and a line on somebody
 * else's panel is not this module's to make pressable.
 *
 * The connected conversations are declared for the container's header as a
 * View switch, with "Make this the kehikko's own" and "Disconnect from this
 * kehikko" beside it (`viewHeader` in view/conversations.ts).
 *
 * ## When a conversation is connected from inside it
 *
 * `/kehikot-here`, typed in a conversation, writes the record and tells every
 * page following the project which place it went to (the feed's `sessions`
 * event). The page on that place reads its list again — so the bar goes —
 * and puts that conversation on screen (`switchTo`).
 */
export function Sessions({
  theme,
  at,
  cover = null,
  api = realApi,
  settleMs = SETTLE_MS,
  hosted = null,
  canvasEpic = null,
  containers = '',
  show = null,
  covered = NOT_COVERED,
  visible = true,
  tileSize = null,
  finder,
  onFound,
  onDrawn,
  goTo,
}: {
  /**
   * Go to it from the Inbox (protocol 2.120.0): where the view on screen puts what lands on a question,
   * and where this tells the page which conversation is on screen and what the sessions are doing.
   */
  goTo?: GoTo
  /**
   * The page is drawn (protocol 2.70.0, the host's `ready()`): the first of a session's bytes on
   * screen, or a page that has no terminal to wait for. Never gated on being visible: the host keeps
   * the page hidden while its cover is up.
   */
  onDrawn?: () => void
  /** Where the session on screen puts its search, for the host's find bar (protocol 2.69.0). */
  finder?: FindSlot
  /** A count that changed by itself under an open search, to the host. */
  onFound?: (count: FindCount) => void
  theme: 'light' | 'dark'
  /** The place the canvas is about, or null when there is nothing to open. */
  at: Place | null
  /** The shared not-ready state — waiting, unhosted, no project, server down, page stale — or none. */
  cover?: CoverState | null
  api?: Api
  /** How long a place is stood on before a new session is started for it. */
  settleMs?: number
  /** The host, for the two things asked of it; null when nothing is framing the page. */
  hosted?: Hosted | null
  /** The epic the canvas is on, which is not always the epic of the session a notice is about. */
  canvasEpic?: string | null
  /** The modules on this kehikko, sorted and joined: when it changes, a running session may lack a door. */
  containers?: string
  /** One thing another module asked to have shown here (`context.show`, protocol 2.28.0): an agent session. */
  show?: SharedShow | null
  /** What the host's revealed header and footer cover of the page (protocol 2.42.0), for the view on screen. See `kehikot-agent-kit/page/keep-last`. */
  covered?: Covered
  /**
   * Whether the host has this page on screen (protocol 2.45.0, `kehikot.visible`). A page the host
   * keeps hidden on a kehikko the person left is not being looked at: no view of it is `watched`, so
   * a question that arrives then is not taken as seen, and coming back is looking again (`saw`).
   */
  visible?: boolean
  /** The page's size, given instead of measured (a test). Null: measured (`useTileSize`). */
  tileSize?: BoxSize | null
}) {
  /** The subscription allowance as the server last said it (usage.ts): the account's, the same under every session. */
  const [limits, setLimits] = useState<Limits | null>(null)
  /** This project's settings ("Resume conversations cut off by a restart", "Status line in sessions"), by project; absent until read. */
  const [settings, setSettings] = useState<{ project: string; resumeCutOff: boolean; statusLine: boolean } | null>(null)
  /** The page's own size, and whether it is small enough for the tile. */
  const size = useTileSize(tileSize)
  /** "Show here", on a host that cannot show the container large: the conversation in the small box, until it grows. */
  const [inPlace, setInPlace] = useState(false)
  useEffect(() => {
    if (!size.tile) setInPlace(false)
  }, [size.tile])
  // A conflict can be detached before there is any view for Kit to drop.
  // Wait for an explicit Open even then, without choosing the survivor.
  const [awaitingOpen, setAwaitingOpen] = useState<string | null>(null)
  const paused = Boolean(at && awaitingOpen === placeId(at))
  /* The page's state, and what keeps it: the agent kit's (`page/sessions-core`), the same in every agent module. */
  const {
    views, standings, labels, states, setListing, recovery, refusal, blocked, setBlocked, hows, moves, dismissed, setDismissed, notMoved,
    setNotMoved, log, setLog, installing, setInstalling, setAgain, contexts, readies, commanded, commands, typer, doings,
    refolded, setRefolded, trying, count, id, here, view, drop, tryAgain, open, copyHere, stood, said,
  } = useSessionsCore<Types, ActivityItem, Notice>(
    { at, api, settleMs, hosted, canvasEpic, containers, show, goTo },
    { ...PARTS, decide(listing, showing) {
      const step = decide(listing, showing)
      return paused && step.do === 'open' && step.session
        ? { do: 'unavailable', why: 'Choose a conversation to open.' } : step
    }, onSaid: (heard) => heard.meter?.limits !== undefined && setLimits(heard.meter.limits) },
  )

  const tileItem = tileItemOf(doings.filter(one => view?.session && itemSession(one.id) === view.session && !(one.state === 'done' && one.id.includes(':decision:'))))
  const step = here && !view ? decide(here, null) : null
  const standingNow = view ? standings[view.n] : undefined
  const ended = standingNow?.at === 'closed' ? standingNow : null

  /* The question about a session that is open elsewhere, for this place, until it is answered. */
  const stuck = blocked && blocked.place === id && !view ? blocked : null
  const questioning = Boolean(at && here && !installing && stuck && !stuck.left && !stuck.copy)
  /* Answered "Leave it": nothing is on screen, and one sentence says so. */
  const leftAlone = Boolean(at && here && !installing && stuck?.left)
  const stuckLabel = stuck ? labels[stuck.session] || [...(here?.sessions ?? []), ...(here?.others ?? [])].find((one) => one.id === stuck.session)?.label || '' : ''
  const wanting = Boolean(at && here && !installing && !view && step?.do === 'install')
  // A conflict has no default opener. Only the recorded owner is protected from Delete.
  const askDelete = deletionFor(at, api.deleteOther?.bind(api), () => {
    if (!view && id) setAwaitingOpen(id)
    setAgain(n => n + 1)
  })
  const others: OtherHere[] = here
    ? connected(here)
        .filter((one) => one.id !== here.own)
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((one) => ({
          id: one.id,
          title: one.label,
          detail: [one.id, one.origin, optionDetail(one, Date.now())].filter(Boolean).join(" · "),
          busy: null,
        }))
    : []

  /* Drawn without a terminal (protocol 2.70.0): what is on screen is words, not a session to wait for. */
  useEffect(() => {
    if (!paused || (view && !ended)) setAwaitingOpen(null)
  }, [view, ended, paused])
  const conflict = (here?.attached?.length ?? 0) > 1
  const missingAttachment = here && unavailableAttachment(here)
  const changedOwner = ended && here?.attached?.length === 1 && here.attached[0] !== view?.session
  const recoverAttachments = Boolean(!cover && !installing && !wanting && !stuck && here && (here.attached?.length ?? 0) > 0 &&
    ((!view && (conflict || missingAttachment || paused)) || (ended && (conflict || missingAttachment || changedOwner))))
  const attachmentReason = recoverAttachments
    ? ended?.why || refusal || (
        conflict ? 'More than one conversation is attached.'
          : missingAttachment ? 'The attached conversation is unavailable here.'
          : 'Choose a conversation to open.'
      )
    : null
  const wordsOnly = Boolean((!view && step?.do === 'unavailable') || (cover && cover !== 'waiting' && !(view || installing)) || (!cover && at && refusal && !view) || wanting || questioning || leftAlone || recoverAttachments)
  useEffect(() => {
    if (wordsOnly) onDrawn?.()
  }, [wordsOnly, onDrawn])

  const terminal = Boolean(at && view && !installing)
  const viewedRow = here?.sessions.find(one => one.id === view?.session)
  const label = view?.session ? brief(viewedRow?.customName || labels[view.session] || viewedRow?.label || '') : ''
  /* What the session on screen is besides this module's own: a view of a background one, a copy, or unchecked. */
  const [keyError, setKeyError] = useState<string | null>(null)
  useEffect(() => setKeyError(null), [view?.n])
  const how = view ? standingWords(hows[view.n], here?.program.name ?? 'Claude Code', Date.now()) : null
  const doing = (view?.session && Object.hasOwn(states, view.session) ? states[view.session] : undefined) ?? null
  /* The session on screen runs in a folder its project has left: the line saying so, until dismissed. */
  const movedTo = view && at && moves[view.n] && dismissed[view.n] !== moves[view.n] ? at.projectPath : null
  const working = doing?.state === 'working'
  /* Drawn as the tile: too small, a session view on screen, and not shown in place by the person's press. */
  const tiled = Boolean(size.tile && terminal && view && !inPlace)
  /* The kehikko gained or lost a module since the session on screen was started: its doors are not
     the kehikko's any more. Asked when the containers change, and said in one line with a restart. */
  const [doorsNow, setDoorsNow] = useState<{ session: string; added: string[]; removed: string[]; moved: string[] } | null>(null)
  const viewed = view?.session ?? null
  const seenContainers = useRef('')
  useEffect(() => {
    /* Asked as well when a session comes on screen: its doors may be at an old address (protocol 2.95.0). */
    const key = `${containers}|${viewed ?? ''}`
    if (seenContainers.current === key) return
    seenContainers.current = key
    if (!viewed || !api.doors) return
    let live = true
    void api
      .doors(viewed)
      .then((changed) => {
        if (live) setDoorsNow(changed && (changed.added.length || changed.removed.length || changed.moved?.length) ? { session: viewed, added: changed.added, removed: changed.removed, moved: changed.moved ?? [] } : null)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [containers, viewed, api])
  const doorsLine = doorsNow && doorsNow.session === viewed ? doorsNow : null
  const restartForDoors = () => {
    if (!viewed || !api.restart || working) return
    setDoorsNow(null)
    void api.restart(viewed, 'doors').catch(() => {})
  }
  /* The project's other folders changed since the session on screen started (folders.ts): they apply when it restarts. */
  const foldersLine = Boolean(view && refolded[view.n])
  const restartForFolders = () => {
    if (!viewed || !view || !api.restart || working) return
    setRefolded((all) => ({ ...all, [view.n]: false }))
    void api.restart(viewed, 'folders').catch(() => {})
  }
  const restartHere = () => {
    const session = view?.session
    if (!session || !api.restart || working) return
    setNotMoved(null)
    void api.restart(session).catch((error: unknown) => setNotMoved(error instanceof Error ? error.message : String(error)))
  }

  /*
   * This kehikko's conversations, as the program can open them here: what the bar and the View menu
   * are about. Nothing while the program is missing or being installed.
   */
  const usable = Boolean(at && here && here.program.found && !here.program.lacks && !installing)
  const rows = usable ? connected(here) : []
  /* What each row says, with what has been said since the list was read. */
  const worded = rows.map(one => ({
    ...one,
    label: one.customName || labels[one.id] || one.label,
  }))
  /* Said after a disconnect, in full, until dismissed or another conversation is connected. */
  const [farewell, setFarewell] = useState<{ place: string; title: string } | null>(null)
  /* The project's setting, read when the project changes. */
  const settingsOf = at?.projectPath ?? null
  useEffect(() => {
    if (!settingsOf || !api.settings) return
    let live = true
    void api
      .settings(settingsOf)
      .then((said) => live && setSettings({ project: settingsOf, resumeCutOff: said.resumeCutOff, statusLine: said.statusLine }))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [settingsOf])
  const held = settings && settings.project === settingsOf ? settings : null
  const resumeOn = held ? held.resumeCutOff : null
  const statusLineOn = held && typeof held.statusLine === 'boolean' ? held.statusLine : null
  /* Whether the host draws the footer (protocol 2.38.0). Then what is said about the conversation on
     screen — what it is besides this module's own — is the footer's, and the header only chooses. */
  const drawsFooter = hosted?.drawsFooter === true
  const selected = useRef({ id, view, ended, drop })
  selected.current = { id, view, ended, drop }
  const detach = at && id !== null ? detachmentFor(at, api.detach.bind(api), session => {
    const saved = remembered.at(projectOf(at))
    if (saved.read(at.key) === session) saved.keep(at.key, null)
    const now = selected.current
    if (now.id !== id) return
    if (!now.view || now.view.session === session) {
      setAwaitingOpen(id)
      if (now.view) now.drop(now.view.n)
      setListing(current => current?.id === id ? null : current)
    }
    setBlocked(current => current?.place === id && current.session === session ? null : current)
    if (!view || view.session === session) setFarewell({ place: id, title: worded.find(one => one.id === session)?.label || session })
    setAgain(n => n + 1)
  }) : null
  const actions = useConversationActions({
    at: usable && !cover ? at : null, rows: worded, api,
    detach: async (session, proof) => {
      if (!detach) throw new Error('Refresh the conversation list.')
      await detach(session, proof)
    },
    refresh: () => setAgain(n => n + 1),
  })
  const items: HeaderItemInput[] = usable ? [
    ...viewHeader({
      ...(!view && { choosing: true }),
      rows: worded, optionAction: actions.option, own: here?.own,
      viewing: view?.session ?? null, viewingLabel: label,
      viewingElsewhere: Boolean(how) && how?.word !== 'unchecked' && how?.word !== LEFT_OUT,
      now: Date.now(),
    }),
    ...workingItem(worded, view?.session ?? null, states, UNTITLED),
    ...resumeToggle(resumeOn), ...statusLineToggle(statusLineOn),
  ] : []
  const lineShown = Boolean(terminal && view && view.session && !ended && !cover && standingNow?.at === 'live')
  /* What the last Compact or Clear came to, for the view it was pressed in, for a while. */
  const [footSaid, setFootSaid] = useState<{ n: number; text: string } | null>(null)
  useEffect(() => {
    if (!footSaid) return
    const off = setTimeout(() => setFootSaid(null), SAID_MS)
    return () => clearTimeout(off)
  }, [footSaid])
  const answered = view ? commanded[view.n] : undefined
  useEffect(() => {
    if (view && answered && !answered.ok && answered.why) setFootSaid({ n: view.n, text: answered.why })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answered?.at])
  /* The usage meter's clock: a figure turns stale, and a window that reset goes. */
  const [footNow, setFootNow] = useState(() => Date.now())
  useEffect(() => {
    if (!drawsFooter || !limits) return
    const on = setInterval(() => setFootNow(Date.now()), USAGE_TICK_MS)
    return () => clearInterval(on)
  }, [drawsFooter, limits])
  const footReady = view && Object.hasOwn(readies, view.n) ? (readies[view.n] ?? null) : 'It is not known yet whether Claude is waiting at its prompt.'
  /* How the last Copy of the command went, for a while. The host wrote the clipboard (protocol 2.40.0). */
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null)
  useEffect(() => {
    if (!copied) return
    const off = setTimeout(() => setCopied(null), SAID_MS)
    return () => clearTimeout(off)
  }, [copied])
  /* Copy is a footer run only where the host writes the clipboard itself: a relayed press has no click to write it with. */
  const hostCopies = Boolean(hosted?.carries?.includes('copy'))
  const farewellHere = Boolean(!cover && usable && farewell && farewell.place === id)
  const unconnected = Boolean(!cover && usable && rows.length === 0 && !farewellHere)
  /* What is on screen is the new conversation this module started for this place: it is filed under
     the place by itself, as its own, once its person speaks to it (`autoFile` in context.ts), so the
     bar says that rather than that nothing is connected. */
  const startedHere = Boolean(unconnected && terminal && view?.started)
  const footState: FooterState = {
    session: terminal && view && !cover ? { state: doing?.state ?? null, label, how: how ? { word: how.word, means: how.means } : null } : null,
    unconnected: unconnected ? { copy: hostCopies, copied, ...(startedHere ? { started: true } : {}) } : null,
    disconnected: farewellHere && farewell ? disconnectedLine(farewell.title) : null,
    line:
      lineShown && view?.session
        ? {
            context: Object.hasOwn(contexts, view.session) ? (contexts[view.session] ?? null) : (here?.sessions.find((one) => one.id === view.session)?.context ?? null),
            ready: footReady,
            limits,
            now: footNow,
            said: footSaid && footSaid.n === view.n ? footSaid.text : null,
          }
        : null,
    moved: terminal && view && movedTo && !ended && !cover ? { to: movedTo, notMoved, working, canRestart: Boolean(view.session && api.restart) } : null,
    doors: terminal && view && doorsLine && !ended && !cover ? { added: doorsLine.added, removed: doorsLine.removed, moved: doorsLine.moved, working } : null,
    folders: terminal && view && foldersLine && !ended && !cover ? { working } : null,
    ended: terminal && ended && !recoverAttachments && !cover && view ? { why: ended.why } : null,
    installFailed: installing?.failed && !cover && here ? { failed: installing.failed, log } : null,
  }
  const { controls, footer } = conversationSurfaces(footState, drawsFooter)
  const footerSaid = footer ? JSON.stringify(footer) : null
  useEffect(() => {
    if (footer) hosted?.footer?.(footer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hosted, footerSaid])
  const dismissMoved = () => {
    const was = view ? moves[view.n] : null
    if (!view || !was) return false
    setDismissed((all) => ({ ...all, [view.n]: was }))
    return true
  }
  const retryInstall = () => {
    setInstalling(null)
    setLog(false)
    setAgain((n) => n + 1)
  }
  const pressFooter = (item: string, value?: string | boolean, carried?: string): PressAnswer =>
    footerPress(item, value, carried, {
      state: footState, view: Boolean(view), ready: footReady, working,
      canRestart: Boolean(view?.session && api.restart),
      copied: setCopied, dismissDisconnected: () => setFarewell(null),
      command: (which) => commands.current?.(which) ?? false,
      said: (text) => { if (view) setFootSaid({ n: view.n, text }) },
      compactSent: 'Compact sent: Claude Code is compacting the conversation.',
      restartMoved: restartHere, dismissMoved, restartFolders: restartForFolders, restartDoors: restartForDoors,
      resume: () => { if (view) open(view.session) },
      startNew: () => open(null, false, true), tryAgain: retryInstall, showLog: setLog,
    })
  /* "What this conversation was told": the panel over the terminal, for the session it was asked about. */
  const [toldOpen, setToldOpen] = useState<{ session: string; told: Told | null | undefined; error: string | null } | null>(null)
  const showTold = (session: string) => {
    if (!at || !api.told) return
    setToldOpen({ session, told: undefined, error: null })
    void api
      .told(at.projectPath, session)
      .then((told) => setToldOpen((was) => (was?.session === session ? { session, told, error: null } : was)))
      .catch((error: unknown) => setToldOpen((was) => (was?.session === session ? { session, told: null, error: error instanceof Error ? error.message : String(error) } : was)))
  }
  // A refresh may reorder the same members while confirmation is pending.
  const scope = JSON.stringify([at?.projectPath, at?.key, id, cover, view?.n, view?.session, here?.attached?.slice().sort(), here?.own, here?.current,
    here?.sessions.map(one => [one.id, one.missing, one.task]).sort()])
  const manageable = Boolean(at && here && !cover && !installing)
  const menu = useConversationMenu(scope, manageable)
  const management = useRef<HTMLElement>(null)
  useEffect(() => {
    const panel = management.current
    if (!menu.open || !panel) return
    // Kit inserts Delete review below the clicked row and refusals above the list.
    const observer = new MutationObserver(() => {
      const feedback = panel.querySelector('[data-delete-confirm], [data-others-said]')
      feedback?.scrollIntoView({ block: 'nearest' })
    })
    observer.observe(panel, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [menu.open])
  const resumeTarget = manageable && recoverAttachments && here ? resumeChoice(here) : null
  const header: HeaderItemInput[] = [...items, ...(manageable ? [menu.item] : []), ...controls]
  if (resumeTarget) header.push({ kind: 'run', id: FOOT.RESUME, label: 'Resume', icon: 'play', disabled: resumeTarget.why })
  const headerSaid = JSON.stringify(header)
  useEffect(() => {
    hosted?.header(header)
  }, [hosted, headerSaid])
  const { ask, prompt } = useRecovery(JSON.stringify([scope, menu.open]), here?.attached ?? (here?.own ? [here.own] : []), async (action, session) => {
    if (!at || !here || !detach) throw new Error('Refresh the conversation list.')
    if (action === 'Detach') {
      try { return await detach(session) }
      catch (error) {
        setAgain(n => n + 1)
        throw error
      }
    }
    try {
      // A sessions event can deliver the new listing before the POST returns.
      if (!view || ended) setAwaitingOpen(id)
      await keepConversation(api, at, here.attached, session)
    } finally {
      setAgain(n => n + 1)
    }
  })
  const makeOwn = (session: string) => ask('Keep', session)
  const requestDetach = (session: string) => ask('Detach', session)
  if (hosted) {
    hosted.presses.current = press => {
      if (actions.handles(press)) return actions.press(press)
      const { item, value, place, carried } = press
      if (item === FOOT.RESUME && resumeTarget) {
        if (!resumeTarget.id) return resumeTarget.why ?? 'Review attachments in Manage conversations.'
        menu.close()
        open(resumeTarget.id)
        return true
      }
      if ((conflict || missingAttachment) && ((item === VIEW && value === NEW) || item === FOOT.START_NEW || item === FOOT.RESUME)) {
        setAgain(n => n + 1)
        return 'Open Manage conversations to review attachments.'
      }
      if (place !== 'footer' && item === menu.item.id) {
        if (!manageable) return 'Refresh the conversation list.'
        menu.toggle()
        return true
      }
      if (place === 'footer' || isChatCommand(item)) return pressFooter(item, value, carried)
      const session = view?.session ?? null
      const on = session !== null && rows.some((one) => one.id === session)
      /* Disconnect, from the chooser: off the record, then off the screen. Unconfirmed: it is kept. */
      const disconnect = (): PressAnswer => {
        if (!session || !on || !detach) return 'There is no connected conversation on screen.'
        requestDetach(session)
        return true
      }
      if (item === WORKING_ELSEWHERE) {
        /* Another conversation of this place is working (the kit's `page/working-elsewhere`): put on screen the one
           working now, at the press. What was on screen stays until this press. */
        const to = workingPress(worded, session, states)
        if ('why' in to) return to.why
        open(to.open)
        return true
      }
      return headerPress(item, value, {
        ids: { view: VIEW, fresh: NEW, disconnect: DISCONNECT, notConnected: NOT_CONNECTED, told: TOLD, makeOwn: MAKE_OWN },
        session, rows, placed: Boolean(at && view && id !== null), at: Boolean(at),
        toggles: [
          { id: RESUME, ask: 'Say whether conversations cut off by a restart are resumed.' },
          { id: STATUS_LINE, ask: 'Say whether sessions started here show the status line.' },
        ],
        canSet: Boolean(api.setSetting), canTell: Boolean(api.told), canAssign: Boolean(api.assign),
        open: (session) => open(session), openNew: () => open(null, false, true),
        disconnect, tell: showTold,
        set: (key, value) => {
          if (!at || !api.setSetting) return
          const project = at.projectPath
          void api.setSetting(project, key === RESUME ? { resumeCutOff: value } : { statusLine: value })
            .then((said) => setSettings({ project, resumeCutOff: said.resumeCutOff, statusLine: said.statusLine }))
            .catch(() => {})
        },
        makeOwn,
      })
    }
  }

  return (
    <div data-kehikot-page className="text-foreground relative flex h-dvh min-h-0 flex-col">
      {/* The shared cover, whole, only while there is no session to look at.
          Once one has been on screen its last screen stays there when this
          module's server stops, and the words go in the strip below. */}
      {cover && cover !== 'waiting' && !(view || installing) && <Cover state={cover} name={NAME} onRetry={knock} />}

      {toldOpen && toldOpen.session === (view?.session ?? null) && <ToldPanel told={toldOpen.told} error={toldOpen.error} onClose={() => setToldOpen(null)} />}

      {prompt}
      {!cover && at && refusal && !view && !recoverAttachments && (trying ? (
        <Cover state="loading" name={NAME} detail={refusal}>
          {TRYING}
        </Cover>
      ) : (
        <Cover state="refused" name={NAME} detail={refusal} onRetry={tryAgain} />
      ))}

      {!drawsFooter && farewellHere && farewell && (
        <div className="flex items-center gap-2 border-b px-2 py-1 text-[11px]" role="status" data-disconnected>
          <span className="text-muted-foreground min-w-0 flex-1">{disconnectedLine(farewell.title)}</span>
          <Button size="sm" variant="outline" className="h-6 shrink-0 px-2 text-xs" data-dismiss-disconnected onClick={() => setFarewell(null)}>
            Dismiss
          </Button>
        </div>
      )}
      {!hosted && manageable && !menu.open && <button type="button" onClick={menu.toggle}>{menu.item.label}</button>}
      {attachmentReason && (
        <p role="status" data-attachment-recovery className="text-muted-foreground shrink-0 border-b px-2 py-1 text-xs">
          {attachmentReason}{' '}
          {!menu.open && manageable && <span>Open Manage conversations in the header.</span>}
        </p>
      )}
      {!view && !menu.open && manageable && !recoverAttachments && (questioning || leftAlone || step?.do === 'unavailable') && (
        <p role="status" className="text-muted-foreground p-3 text-xs">Open Manage conversations in the header.</p>
      )}
      {menu.open && (
        <section aria-label="Manage conversations" ref={management} className="max-h-[50%] shrink-0 overflow-auto">
          <button type="button" autoFocus onClick={menu.close}>Close conversation controls</button>
          {recoverAttachments && here && <ResumeAttachment listing={here} resume={session => { menu.close(); open(session) }} />}
          {/* A session another process has open: nothing was started, and the two answers are put in
              words where the terminal would be. */}
          {questioning && here && stuck && (
            <div className="min-h-0 flex-1">
              <ElsewhereQuestion
                said={elsewhereSaid(here.program.name, stuckLabel, stuck.there, Date.now())}
                kind={stuck.there?.kind}
                leave={LEAVE}
                copy={COPY}
                onLeave={() => {
                  if (at) answers.keep(projectOf(at), stuck.session, answerFor('leave', stuck.there))
                  setBlocked((was) => (was ? { ...was, left: true } : was))
                  setAgain((n) => n + 1)
                }}
                onCopy={() => copyHere(stuck)}
              />
            </div>
          )}

          {/* "Leave it": nothing was started and nothing is on screen. One quiet line says where the
              conversation is, with two plain actions; the place opens nothing by itself while the same
              process has it. */}
          {leftAlone && here && stuck && (
            <div className="text-muted-foreground flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 text-xs" data-left-alone>
              <span className="min-w-0">{leftSaid(here.program.name, stuckLabel ? brief(stuckLabel, 60) : '', stuck.there)}</span>
              <button type="button" className="hover:text-foreground underline-offset-2 hover:underline" data-left-action="copy" title={COPY.means} onClick={() => copyHere(stuck)}>
                {COPY_HERE}
              </button>
              <button type="button" className="hover:text-foreground underline-offset-2 hover:underline" data-left-action="new" onClick={() => open(null, false, true)}>
                {NEW_HERE}
              </button>
            </div>
          )}

          {!cover && here && detach && <DetachRows key={id} recovery={recovery} listing={here} Button={Button} detach={detach} requestDetach={requestDetach} />}
          {unconnected && <NoConversationBar started={startedHere} />}
          {/* The place's other conversations, besides the one it opens: each with a Delete that asks once (the agent kit's). */}
          {at && here && api.assign && <AttachmentChoices listing={here} keep={makeOwn} requestKeep={makeOwn} />}
          {at && here && others.length > 0 && (
            <OthersHere
              others={others}
              Button={Button}
              onOpen={conflict || missingAttachment ? undefined : session => { menu.close(); open(session) }}
              key={scope}
              ask={askDelete}
            />
          )}

          {lineShown && view?.session && (
            <ContextLine
              key={`${view.n}:${view.session}`}
              context={Object.hasOwn(contexts, view.session) ? (contexts[view.session] ?? null) : (here?.sessions.find((one) => one.id === view.session)?.context ?? null)}
              ready={Object.hasOwn(readies, view.n) ? (readies[view.n] ?? null) : 'It is not known yet whether Claude is waiting at its prompt.'}
              answer={commanded[view.n] ?? null}
              limits={limits}
              onCommand={(which) => commands.current?.(which) ?? false}
            />
          )}
        </section>
      )}

      {wanting && here && (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-4" data-install={here.program.lacks ? 'update' : 'install'}>
          <div title={here.program.lacks ? (here.program.found ?? '') : here.program.looked.join('\n')}>
            <Cover state="empty" name={NAME}>
              {here.program.lacks
                ? `${here.program.name} at ${here.program.foundAt} is too old for this: it has no ${here.program.lacks}.`
                : `${here.program.name} is not installed — looked in ${here.program.where}.`}
            </Cover>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-3 text-xs"
            title={`Runs, in a terminal here: ${here.program.install.line}`}
            onClick={() => {
              count.current += 1
              setInstalling({ n: count.current, failed: null })
            }}
          >
            {here.program.lacks ? 'Update' : 'Install'}
          </Button>
        </div>
      )}

      {/* The installer, in a terminal of its own: the command on its first
          line, then everything it prints. Reached only by the press above. */}
      {installing && (
        <div className="min-h-0 flex-1" data-installing hidden={Boolean(installing.failed) && !log}>
          <TerminalView
            onDrawn={onDrawn}
            key={installing.n}
            theme={theme}
            target={{ what: 'install' }}
            shown
            covered={covered}
            onStanding={(next) => {
              if (next.at !== 'closed') return
              if (next.code === INSTALLED) {
                /* Found. Carry on to the session for this place, without another press. */
                setInstalling(null)
                setAgain((n) => n + 1)
              } else {
                setInstalling((was) => (was ? { ...was, failed: next.why } : was))
              }
            }}
          />
        </div>
      )}

      {terminal && !tiled && !cover && !ended && view?.session && at && hows[view.n]?.background && (
        <div className="flex items-center gap-2 px-2 py-1 text-xs">
          <span role="status">{keyError ?? 'No verified conversation key. Restarting stops the idle background job and resumes this conversation with Kehikot tools.'}</span>
          <button type="button" className="shrink-0 underline disabled:opacity-50" disabled={working || !api.recoverKey}
            onClick={() => {
              setKeyError(null)
              void api.recoverKey?.(view.session!, at.projectPath, at.key).catch((error: unknown) => setKeyError(error instanceof Error ? error.message : String(error)))
            }}>Restart with key</button>
        </div>
      )}

      {/* Too small for a terminal (protocol 2.58.0): the tile, over everything. The terminal stays
          mounted under it, `hidden`, so it measures nothing and no size is sent while it is a tile. */}
      {tiled && view && (
        <div className={attachmentReason ? "relative min-h-0 flex-1" : "absolute inset-0 z-10"} data-tile={view.session ?? 'new'}>
          <AgentTile
            name={NAME}
            icon={ICON}
            title={label}
            item={tileItem}
            key={tileItem?.id}
            size={size}
            onExpand={hosted?.expand ? () => hosted.expand?.().catch(() => undefined) : () => setInPlace(true)}
            expandWord={hosted?.expand ? undefined : 'Show here'}
            onAnswer={(text) => {
              const command = tileItem?.detail?.match(/^In chat, type (reply [\w.-]+) /)?.[1]
              return typer.current?.(command ? `${command} ${text}` : text) ?? false
            }}
            {...(footState.line ? { onCompact: () => void pressFooter(FOOT.COMPACT), onClear: () => void pressFooter(FOOT.CLEAR) } : {})}
          />
        </div>
      )}

      <div className="flex min-h-0 flex-1" hidden={!terminal || tiled}>
        <div className="relative h-full min-w-0 flex-1">
        {views.map((one) => {
          const shown = terminal && one.n === view?.n
          return (
            /* `hidden` rather than unmounted: the wrapper carries the attribute
               so the view's own holder keeps its size the moment it is shown. */
            <div key={one.n} hidden={!shown} className="h-full w-full" data-view={one.session ?? 'new'} data-place={one.at.key}>
              <TerminalView
                theme={theme}
                target={{
                  what: 'session',
                  projectPath: one.at.projectPath,
                  ...(one.at.projectId ? { projectId: one.at.projectId } : {}),
                  place: {
                    epic: one.at.epic,
                    parts: one.at.parts,
                    kehikko: one.at.kehikko,
                    kehikkoName: one.at.kehikkoName,
                    ...(one.at.kehikkoId === null ? {} : { kehikkoId: one.at.kehikkoId }),
                    ...(Object.keys(one.at.partNames).length ? { partNames: one.at.partNames } : {}),
                    ...(one.at.space ? { space: one.at.space } : {}),
                  },
                  session: one.session,
                  ...(one.copy ? { copy: true } : {}),
                }}
                shown={shown}
                covered={shown ? covered : undefined}
                watched={visible && one.n === view?.n}
                onStanding={next => stood(one, next)}
                onSaid={(heard) => said(one, heard)}
                {...(shown ? { commands, typer, finder, onFound, ...(goTo ? { lander: goTo.lander } : {}) } : {})}
                onDrawn={onDrawn}
                background={shown && tiled}
              />
            </div>
          )
        })}
        </div>
      </div>

      {cover && (view || installing) && <Cover strip state={cover} name={NAME} onRetry={knock} />}

      {!drawsFooter && terminal && view && !ended && !cover && <>
        {movedTo && <MovedRow Button={Button} runs="Claude" to={movedTo} notMoved={notMoved} working={working} canRestart={Boolean(view.session && api.restart)} onRestart={restartHere} onDismiss={dismissMoved} />}
        {doorsLine && <DoorsRow Button={Button} {...doorsLine} working={working} onRestart={restartForDoors} />}
        {foldersLine && <FoldersRow Button={Button} working={working} onRestart={restartForFolders} />}
      </>}

      {!drawsFooter && terminal && ended && !recoverAttachments && !cover && view && (
        <div className="flex items-center justify-between gap-2 border-t px-2 py-1" data-ended>
          <span className="text-muted-foreground truncate text-[11px]">{ended.why}</span>
          <span className="flex shrink-0 gap-1">
            <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => open(view.session)}>
              Resume
            </Button>
          </span>
        </div>
      )}

      {!drawsFooter && installing?.failed && !cover && here && (
        <InstallFailedRow Button={Button} failed={installing.failed} log={log} onLog={() => setLog((on) => !on)} onTryAgain={retryInstall} />
      )}
    </div>
  )
}
