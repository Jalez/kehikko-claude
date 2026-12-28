import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { KeptFiles } from '../keptFiles.ts'

test('a blocked record path cannot be restored as an empty space', async () => {
  const files = new KeptFiles({
    empty: () => ({}), parse: JSON.parse, text: JSON.stringify,
    unreadable: file => file, async prepare() {}, prepareSync() {}, failed() {},
  }, { watch: false })
  // A file in place of the parent directory raises ENOTDIR even as root.
  const path = join(import.meta.path, 'places.json')
  expect(files.readSync(path).ok).toBe(false)
  files.forget(path)
  expect((await files.read(path)).ok).toBe(false)
  expect(files.readSync(join(import.meta.dir, 'absent-places.json')).ok).toBe(true)
})
