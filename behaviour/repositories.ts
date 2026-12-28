import { realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { repositoryFixtures } from 'kehikot-agent-kit/behaviour/conformance'

export const { conformanceRepository, guardRepository } = repositoryFixtures({
  realpathSync, rmSync, join, env: process.env, run: (command, options) => Bun.spawnSync(command, options),
})
