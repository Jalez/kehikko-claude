import { describe, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'

import { configDirOf } from '../doorConfig.ts'
import { REAL_SESSIONS, SCRATCH, TMP } from './setup.ts'

/*
 * No test writes into the temporary folder the person's running module keeps its sessions in (`configDirOf`):
 * the preload points TMPDIR at the run's scratch folder, removed when the run ends.
 */

describe('the temporary folder in a test', () => {
  test('is the run’s scratch folder, and so is where sessions are kept', () => {
    expect(tmpdir().startsWith(SCRATCH)).toBe(true)
    expect(tmpdir()).toBe(TMP)
    expect(configDirOf().startsWith(SCRATCH)).toBe(true)
    expect(configDirOf()).not.toBe(REAL_SESSIONS)
  })
})
