import { SETUP_FIELDS } from './setupFields.ts'
import { agentSettingFields } from 'kehikot-agent-kit/serve/settings'
import { KEHIKOT_DIR, settingsDeclarationSchema, type SettingField } from 'kehikot-module-protocol'

/**
 * Claude's settings as a host shows them (protocol 2.15.0, `declares.settings`): the same
 * `.kehikot/claude/settings.json` the page's toggles write, in the same format. Resuming a
 * conversation a restart cut off starts Claude Code on the person's account, unasked, so it is the
 * person's (`personOnly`): an agent is refused. So is the status line a session started here is
 * given: it is the person's terminal. Pure; the door is in `doors.ts`.
 *
 * "Other folders sessions may work in" (`folders`, folders.ts) is the one that reaches past the
 * project: each folder becomes one more `--add-dir`, so a session reads there as it reads in its
 * project, without asking file by file. The person's own list, each folder checked (`folderIssue`).
 * Edits and commands there ask as the person's permission mode says.
 *
 * "Remind the agent to say how its turn ended" (`remindTurnEnd`, the protocol's `REMIND_TURN_SETTING`,
 * 2.56.0, on by default) answers a session's `Stop` hook with a block, once a prompt, when its turn
 * would end as a stall (`heard` in live.ts, tell.sh). Before 2.56.0 it was "Send a stalled turn back
 * once" (`sendBackStalls`, off by default); that key is no longer read.
 *
 * "Messages wake an idle session" and "Act on messages from other sessions" (protocol 2.43.0) are
 * the protocol's own declarations, the same in every agent module: delivery by typing (`deliverySessions`,
 * `deliver`, `resumeFor` in live.ts, protocol 2.48.0) and the words a session is told about messages (context.ts, doors.ts).
 *
 * The common ones — resume, the model, other folders, the protocol's three — are the agent kit's
 * (`agentSettingFields`), in the one order every agent module declares them; the status line is Claude
 * Code's own. The model is passed as `--model` to a session started or resumed here (`modelFlags`).
 */

export const SETTINGS_FILE = `${KEHIKOT_DIR}/claude/settings.json`

/**
 * "Permission mode for runs that spaces start" (`spaceRunMode`): the mode a conversation Kehikot starts for a space
 * (`agent.tasks`'s `start`: start_in_space, a plan's step) is run in, as `--permission-mode` (`Program.permits`). This
 * value is the person's own default: no flag, today's behaviour. A conversation the person opens never gets the flag,
 * and one that only reads stays held to reading. `bypassPermissions` is never offered.
 */
export const SPACE_RUN_YOURS = 'yours'

export const SETTINGS: SettingField[] = agentSettingFields(
  {
    resume: 'A conversation a restart stopped mid-turn is started again where it was, and told what happened. Off: it waits for you.',
    model: 'as Claude Code names it (for example opus, sonnet or a full model name). Empty: what your Claude Code settings say.',
    folders:
      'Folders outside this project that sessions here may read without asking file by file, one absolute path a line. Edits and commands there still ask as your permission mode says. Applies when a session starts or restarts.',
  },
  settingsDeclarationSchema.parse([
    {
      key: 'statusLine',
      label: 'Status line in sessions',
      description: 'Sessions started here show context and your weekly usage on Claude Code’s status line when you have no status line of your own, and the footer’s usage meter works. Off: only a status line of yours is shown.',
      type: 'boolean',
      default: true,
      personOnly: true,
    },
  ]),
  [
    /* After the kit's own, before the machine's: the mode a run Kehikot starts for a space is run in. */
    ...settingsDeclarationSchema.parse([
      {
        key: 'spaceRunMode',
        label: 'Permission mode for runs that spaces start',
        description:
          'For conversations Kehikot starts in the background for a space, never for ones you open. Nobody is watching those, so a permission question stops one until it gives up. A run that only reads stays read-only whatever this says. Applies when a run starts or wakes.',
        type: 'choice',
        choices: [
          { value: SPACE_RUN_YOURS, label: 'Your default: asks as your Claude Code settings say, so it usually stalls' },
          { value: 'auto', label: 'Auto: edits and runs commands without asking; a check refuses risky ones' },
          { value: 'acceptEdits', label: 'Accept edits: edits files freely; asks before shell commands, so it stalls' },
        ],
        default: 'auto',
        personOnly: true,
      },
    ]),
    /* "Use every module's tools and skills in Claude Code outside Kehikot too" (protocol 2.91.0): machine settings. See `setup.ts`. */
    ...SETUP_FIELDS,
  ],
)

/** The arguments the model setting gives a session started or resumed here: none for the person's own default. */
export function modelFlags(model: string): string[] {
  return model ? ['--model', model] : []
}
