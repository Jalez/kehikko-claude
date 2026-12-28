#!/usr/bin/env bun
import { serveModule } from 'kehikot-agent-kit/serve/module-start'
import { run } from 'kehikot-module-protocol/run'
import * as doors from './doors.ts'
import { HOST_DOOR } from './hostServices.ts'
import * as live from './live.ts'
import * as manifest from './manifest.ts'
import { startStallLog } from './stall.ts'

await serveModule(run, import.meta.dirname, manifest, doors, live,
  () => HOST_DOOR, startStallLog,
)
