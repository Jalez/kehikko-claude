/**
 * The rows this module declares, from the real header and footer functions, for `kehikot-check-rows`
 * (protocol 2.70.0): one state per view a person meets. `bun dev/rows.ts` writes `kehikot.rows.json`;
 * `test/rows.test.ts` says when the file is behind the functions, and runs the check over it.
 */
import { writeFileSync } from 'node:fs'

import { conversationRows, NOW } from 'kehikot-agent-kit/behaviour/rows'
import { statusLineToggle } from '../src/view/conversations.ts'
import { footerItems } from '../src/view/footer.ts'

export const rows = conversationRows(footerItems, statusLineToggle(false), {
  context: null, ready: null, limits: null, now: NOW, said: null,
})

if (import.meta.main) {
  writeFileSync(new URL('../kehikot.rows.json', import.meta.url), `${JSON.stringify(rows, null, 2)}\n`)
  console.log(`kehikot.rows.json: ${rows.length} states`)
}
