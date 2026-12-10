import { isModuleMessage, isPersonMessage, type AgentMessage, type DeliveryState } from 'kehikot-module-protocol'

import type { ActiveStatus, State } from './program.ts'

/**
 * A message to a conversation that waits on the person's decision (`needs-decision`, Jalez/kehikko#694).
 *
 * Its turn ended asking the person in its reply, so it is at its prompt: typing a message there is how an answer
 * reaches it, the same as the person typing one, and the person allowed agents to act on each other's requests. It is
 * never a question on screen (`asks` in the protocol's `deliveryFor`), which is a permission or a choice the program
 * put up, where a typed line would answer the program instead.
 *
 * Claude Code calls a background job that waits at its prompt for the person `blocked` (`needs-you` here) — after a
 * `needs-decision` turn too — so such a job was listed `asks` and nothing was ever typed into it. Now, when the program
 * says its process is `idle` at its prompt and the conversation's question is kept open (`entry.decision`), it is listed
 * `asleep`: `resumeFor` opens it with no viewer and types the messages at its prompt. Only when the program says so: a
 * job whose process is `waiting` (a question on screen), or a program that does not say, stays `asks`.
 *
 * At most ONE wake per question asked (`woken`, the question's `at` it was woken for): a later message waits for its
 * next turn, as for any conversation, so two conversations replying to each other never wake each other back and
 * forth. A question asked again is a new `at`, and may wake it once more. The protocol's resume limits hold on top
 * (`RESUME_EVERY_MS` per conversation, `RESUME_MOST` for the module).
 */

/** What the program says of a background job no run here holds (`Unviewed`'s state and status). */
export interface JobSaid {
  state: State | null
  status?: ActiveStatus | null
}

/**
 * Where a conversation no run here holds stands for a message (protocol `DeliveryState`): working is `busy`; waiting
 * for the person is `asks`, unless it waits at its prompt on a question it asked in its reply that it was not woken for
 * yet (`decision`, the open question's `at`; `woken`, the `at` it was last woken for); anything else `asleep`.
 */
export function asleepState(job: JobSaid | undefined, decision: number | null, woken: number | undefined): DeliveryState {
  if (job?.state === 'working') return 'busy'
  if (job?.state !== 'needs-you') return 'asleep'
  return decision !== null && job.status === 'idle' && woken !== decision ? 'asleep' : 'asks'
}

/**
 * Whether a message waiting for a conversation listed only for its question (`answersOnly`: asleep longer than a day,
 * kept for its question alone) may wake it: one to it alone, from the person — or from another conversation, a placed
 * one or one outside Kehikot, while it was not woken for this question yet (`once`). Never a module's notice.
 */
export function answersQuestion(message: Pick<AgentMessage, 'from' | 'to'>, once: boolean): boolean {
  if (!message.to.session) return false
  return isPersonMessage(message) || (once && !isModuleMessage(message))
}
