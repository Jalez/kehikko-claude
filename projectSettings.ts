import { hostVouches, settingsDoor } from 'kehikot-module-protocol/serve'
import { agentSettingIssue } from 'kehikot-agent-kit/serve/settings'

import { hostCheck } from './doorProtocol.ts'
import { foldersIssue } from './folders.ts'
import { TICKET, theRuns } from './live.ts'
import { ID } from './manifest.ts'
import { projectRoot, readSettings, settingsWritten, writeSettings, type Settings } from './record.ts'
import { SETTINGS, SETTINGS_FILE } from './settings.ts'
import { isSetupKey, readSetup, writeSetup } from './setup.ts'

/**
 * This project's settings at the module's door, for the host (protocol 2.15.0): `settings.get` and
 * `settings.set` at `/api/kehikot/settings`, over the same `.kehikot/claude/settings.json` the
 * page's toggle writes. A program's door like `/api/kehikot/place`, for a project the host holds.
 * "Resume conversations cut off by a restart" is the person's: a change is taken only with the
 * page's ticket or a pass the host vouches for, asked of the origins the host started this module
 * with (`KEHIKOT_ORIGINS`), never of an address a request names.
 */
export const settings = settingsDoor({
  module: ID,
  fields: SETTINGS,
  ticket: TICKET,
  vouch: (pass, about) => hostVouches(pass, about, { env: process.env }),
  read: async (project) => {
    /* The agent setup is this computer's (`setup.ts`): read with or without a project. */
    const machine = await readSetup()
    /* A choice not yet carried over is said where the host reads the choice: with no project. */
    if (project === null) return { values: machine.values, ...(machine.problem ? { problem: machine.problem } : {}) }
    const root = projectRoot(project)
    if (!root.ok) return { values: machine.values, problem: root.error }
    if (!(await hostCheck.has(root.value))) return { values: machine.values, problem: `${root.value} is not a project open in Kehikot.` }
    return { values: { ...readSettings(root.value), ...machine.values }, file: SETTINGS_FILE }
  },
  write: async (project, key, value) => {
    if (isSetupKey(key)) return writeSetup(key, value)
    const root = projectRoot(project)
    if (!root.ok) return root.error
    if (!(await hostCheck.has(root.value))) return `${root.value} is not a project open in Kehikot.`
    /* The kit's one check (`agentSettingIssue`): an unknown key, the protocol's type, a model's spelling, the folders. */
    const issue = agentSettingIssue(SETTINGS, key, value, foldersIssue)
    if (issue) return issue
    const held = writeSettings(root.value, { [key]: value } as Partial<Settings>)
    const written = held.ok ? await settingsWritten(root.value) : held
    if (held.ok && key === 'folders') theRuns().settingsSaved(root.value)
    return written.ok ? null : written.error
  },
})
