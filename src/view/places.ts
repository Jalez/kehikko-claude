import { projectKey } from 'kehikot-module-protocol'
import type { Elsewhere } from '../../live.ts'
import { elsewhereWords, processKind } from 'kehikot-agent-kit/page/places'
export { openStep as decide, type OpenStep as Step } from 'kehikot-agent-kit/page/open-step'
import { placeRules, LEFT_OUT } from 'kehikot-agent-kit/page/places'

import { placeKey } from '../../place.ts'
import { placeSpace } from '../../spaces.ts'

export { MOST_VIEWS, type Standing, type View } from 'kehikot-agent-kit/page/places'
export { MARKS, ago, since } from 'kehikot-agent-kit/page/conversations'

export { relinked, SETTLE_MS, surplus, brief, leftSaid, COPY_HERE, NEW_HERE, LEAVE, LEFT_OUT } from 'kehikot-agent-kit/page/places'
export const { projectOf, placeId, standing, placeWords, noticeLine } = placeRules(projectKey, placeKey, placeSpace)

export const kindWords = processKind('an interactive session, in a terminal or an editor')

export const { whereWords, elsewhereSaid } = elsewhereWords(kindWords, 'It cannot be shown here — only a background session can be attached to — and nothing has been started.')

/** The two answers, and what each means. Said before the choice is made, not after. */
export const COPY = {
  word: 'Open a copy anyway',
  means: 'Opens this conversation again here, as a second copy. The other session keeps running on its own; the two do not see each other’s new messages.',
}

/**
 * What a person answered about a conversation another process has open, and which process that was (its
 * pid and start): the agent kit's, the same in every agent module. The answer stands while that same
 * process has the conversation, and no longer.
 */
export { answerFor, readAnswered, stillAnswered, type Answered } from 'kehikot-agent-kit/page/answers'



/**
 * What a session on screen is, when it is not simply this module's own: the
 * word beside its label in the corner, and the sentence behind it.
 */
export function standingWords(
  how: { background?: Elsewhere; copyOf?: Elsewhere; unchecked?: 'too-old' | 'failed'; leftOut?: string[] } | undefined,
  program: string,
  now: number,
): { word: string; means: string } | null {
  if (how?.background) {
    return { word: 'background', means: `Attached to ${whereWords(how.background, now)}: no second process was started, and Remote Control is where it was. Closing this view leaves the session running.` }
  }
  if (how?.copyOf) {
    return { word: 'copy', means: `A copy. This conversation is also open in another ${program} process (${whereWords(how.copyOf, now)}). ${COPY.means.slice(COPY.means.indexOf('The other session'))}` }
  }
  if (how?.unchecked) {
    return {
      word: 'unchecked',
      means:
        how.unchecked === 'too-old'
          ? `Resumed without checking whether it is already running somewhere else: this ${program} is too old to say. Update it to have that checked.`
          : `Resumed without checking whether it is already running somewhere else: ${program} could not be asked.`,
    }
  }
  if (how?.leftOut?.length) return { word: LEFT_OUT, means: `Not given to this session: ${how.leftOut.join(' ')}` }
  return null
}

/** Send exactly the attachment set the person saw. A changed set requires a new choice. */
export async function keepConversation(
  api: Pick<import('../api.ts').Api, 'assign'>,
  at: { projectPath: string; key: string; kehikkoName?: string },
  attached: readonly string[] | undefined,
  session: string,
  approve: (ids: readonly string[], id: string) => boolean,
): Promise<void> {
  const snapshot = attached?.slice()
  if (!api.assign || !approve(snapshot ?? [], session)) return
  await api.assign(at.projectPath, at.key, session, true, at.kehikkoName, snapshot)
}
