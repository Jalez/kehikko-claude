import { describe, expect, test } from 'bun:test'
import { DOOR_NAME, EVENT_SOUNDS, holdsLiveSessions, known, loadsSkills, manifestSchema, MODULE_ID, moduleFolder, PACKAGE_VERSION, partsDeclaration } from 'kehikot-module-protocol'

import { ID, MANIFEST, NOTICES, PREFERRED_PORT } from '../manifest.ts'

describe('the manifest', () => {
  test('is one a host accepts', () => {
    expect(manifestSchema.safeParse(MANIFEST).success).toBe(true)
  })

  test('names this module by an id the protocol accepts, keeping its data under its own folder', () => {
    expect(MODULE_ID.test(ID)).toBe(true)
    expect(MANIFEST.id).toBe(ID)
    expect(moduleFolder(ID)).toBe('claude')
  })

  test('says a restart ends the sessions it holds, so a host never restarts it on its own account (protocol 2.33.0)', () => {
    expect(MANIFEST.holds).toEqual(['live-sessions'])
    expect(holdsLiveSessions(MANIFEST)).toBe(true)
  })

  test('names the built-in sound "Research complete" plays until the person chooses one (protocol 2.33.0)', () => {
    expect(MANIFEST.events?.find((one) => one.id === 'research-complete')?.sound).toBe('answer')
    expect(EVENT_SOUNDS).toHaveProperty('answer')
  })

  test('declares storage, because this module takes writes on its own origin', () => {
    expect(MANIFEST.declares.storage).toBe(true)
  })

  test('points at doors this module answers', () => {
    expect(MANIFEST.entry).toBe('/app')
    expect(MANIFEST.health).toBe('/healthz')
    expect(MANIFEST.mcp?.url).toBe('/mcp')
  })

  test('prefers a port on the ten-apart grid, clear of the modules that came before it', () => {
    expect(Number.isInteger(PREFERRED_PORT)).toBe(true)
    expect(PREFERRED_PORT % 10).toBe(0)
    /* 7820 to 8000 are taken on this machine. */
    expect(PREFERRED_PORT).toBeGreaterThan(8000)
  })

  test('says how it relates to the parts of an epic: a place is its space, so picks make no other place', () => {
    expect(MANIFEST.reacts ?? []).not.toContain('parts')
    expect(MANIFEST.partless).toBeTruthy()
    expect(partsDeclaration(MANIFEST)).toEqual([])
  })

  test('asks the host to carry a notice, to mark what its sessions are doing, to keep their messages and a step’s record, and takes no prompt', () => {
    expect(MANIFEST.declares.uses).toEqual(['events:emit', 'activity:report', 'agents:message', 'view:expand', 'state:keep', 'services:read', 'steps:record', 'spaces:read', 'content:report'])
    expect(MANIFEST.declares.prompt).toBe(false)
    /* In the protocol's own format, by its name: no module is named, and whatever shows these hears. */
    expect(MANIFEST.extensions.emits).toEqual([NOTICES])
    expect(known(NOTICES)).toBe(true)
    expect(MANIFEST.extensions.consumes).toEqual([])
  })

  test('says it runs agent sessions and loads the kehikko-bound skills into them (protocol 2.21.0)', () => {
    /* Built with 2.21.0 or later, a manifest that does not say so is not routed the skills. */
    expect(MANIFEST.declares.agentSessions).toEqual({ loadsSkills: true, skillPrefix: '/' })
    expect(loadsSkills(manifestSchema.parse(MANIFEST))).toBe(true)
    const [major, minor] = PACKAGE_VERSION.split('.').map(Number)
    expect(major! > 2 || (major === 2 && minor! >= 21)).toBe(true)
  })

  test('says what its MCP door is to be registered as, in a shape the protocol takes', () => {
    expect(MANIFEST.mcp?.as).toBe('kehikko-claude')
    expect(DOOR_NAME.test(MANIFEST.mcp?.as ?? '')).toBe(true)
  })

  test('says how a conversation started outside Kehikot is placed, and what to do where that cannot work', () => {
    expect(MANIFEST.services).toMatchObject({ 'agent.delivery': { adopt: 'Type /kehikot-here in it, when it runs in the folder of a project in Kehikot; from any other folder call set_my_place on the kehikko door.' } })
  })
})
