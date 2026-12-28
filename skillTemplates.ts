import { createHash } from 'node:crypto'
import { hereSkill, launchKeyFile as keyFor } from 'kehikot-agent-kit/serve/skill-templates'
import { join } from 'node:path'
import { PREFERRED_PORT } from './manifest.ts'
import { shipped } from './skillFiles.ts'

/**
 * The Claude Code skills this module offers (protocol 2.5.0, `declares.skills`), in one list.
 *
 * Each is ONE file, a SKILL.md, kept in `plugin/skills/<name>/SKILL.md`. That file is a template:
 * it names no port. Where it says `{{origin}}` this module writes the origin it is really serving
 * on (`serveFrom`, from the port Vite ended up bound to), and where it says `{{version}}` the
 * skill's version. So a module that had to take another port than 8010 still gives out a skill
 * that reaches it, and a person can paste the skill's own version back to us.
 *
 *  - **A session this module starts** is given it, with every other module's, for that one process:
 *    `--plugin-dir` on its command line, beside `--mcp-config` (see `start` in live.ts). The folder
 *    passed is assembled for the session (`sessionPlugin`), in this user's temporary folder and removed
 *    when it ends — never the template, and nothing is written into `~/.claude`. Measured on 2.1.304 with a scratch
 *    config: the plugin's skill is listed as `kehikot:kehikot-here`, and the bare
 *    `/kehikot-here` runs it.
 *  - **A host** asks for the text at `skillPath(name)` and shows it; a person presses Install
 *    there to put it in their own `~/.claude/skills/<name>/` for conversations started outside
 *    Kehikot. This module never installs anything.
 *
 * A skill's `version` is the first twelve hex digits of the sha256 of its text as served, with
 * the origin filled in and `{{version}}` still unfilled (the version cannot hash itself). Any
 * change to the template or to the origin changes it, and so does the text a host hashes: an
 * installed copy nobody edited is then "outdated", and the host's sync updates it.
 */

/** The plugin folder as kept here: the templates. A session is given `sessionPlugin()` instead. */
export const PLUGIN_DIR = join(import.meta.dirname, 'plugin')

/** What a template says where the origin goes, and where its version goes. */
export const launchKeyFile = (env: Record<string, string | undefined> = process.env) => keyFor(env)
export { ORIGIN_SLOT, VERSION_SLOT, LAUNCH_KEY_SLOT } from 'kehikot-agent-kit/serve/skill-templates'

export const { serveFrom, servedOrigin, skillTemplate, fill, skillText, skillDeclarations, skillAt, isSkillPath } = hereSkill(PREFERRED_PORT, 'Type /kehikot-here in any Claude Code conversation to assign that conversation to the kehikko on screen in Kehikot.', {
  read: name => shipped(join(PLUGIN_DIR, 'skills', name, 'SKILL.md')),
  sha256: text => createHash('sha256').update(text).digest('hex'),
  onOrigin: origin => { served = origin },
  launchKey: launchKeyFile,
})
export let served = servedOrigin()

export const MARKER = '.kehikot-skill.json'
