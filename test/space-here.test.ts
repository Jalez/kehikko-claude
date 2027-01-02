import { expect, test } from 'bun:test'
import { LEGACY_SPACE_HERE, SPACE_HERE } from 'kehikot-agent-kit/page/space-here'
import { skillPath, skillTextIssue } from 'kehikot-module-protocol'

import { MANIFEST } from '../doorProtocol.ts'
import { skillAt } from '../skillTemplates.ts'

test('both connection commands advertise and serve this provider’s guarded transport', () => {
  expect(MANIFEST.declares?.skills?.map((skill) => skill.name)).toEqual([SPACE_HERE, LEGACY_SPACE_HERE])
  for (const name of [SPACE_HERE, LEGACY_SPACE_HERE]) {
    const served = skillAt(skillPath(name))
    expect(served?.name).toBe(name)
    expect(skillTextIssue(served!.text, name)).toBeNull()
    expect(served!.text).toContain('Only a person runs it, by typing /' + name)
    expect(served!.text).toContain('disconnect this conversation while keeping its history')
    if (name === SPACE_HERE) expect(served!.text).not.toContain('/kehikot-here')
    expect(served!.text).toContain('CLAUDE_SESSION_ID')
    expect(served!.text).toContain('disable-model-invocation: true')
  }
})
