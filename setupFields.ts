import { AGENT_SETUP_KEYS, agentSetupSettings, type SettingField } from 'kehikot-module-protocol'

/*
 * The agent-setup settings, apart from `setup.ts` on purpose: `settings.ts` is imported by `manifest.ts`,
 * which the PAGE imports, so this file may reach only browser-safe code. `setup.ts` holds the file and
 * the host call and imports node built-ins and the protocol's `/serve`.
 */
// The protocol's wording of the left-out list gives a real module's id as its example; this module names
// no other module, so the example is a pattern.
export const SETUP_FIELDS: SettingField[] = agentSetupSettings('Claude Code').map((field) =>
  field.key === AGENT_SETUP_KEYS.toolsExcept
    ? { ...field, description: 'One module id a line (kehikot.<name>). Kehikot leaves these out of the tools it keeps connected.' }
    : field,
)
export const SETUP_KEYS = Object.values(AGENT_SETUP_KEYS) as string[]
