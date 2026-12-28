import { TranscriptGauges } from 'kehikot-agent-kit/record/gauges'
import { emptyGauge, readLines, type Gauge } from './meter.ts'

export { TAIL } from 'kehikot-agent-kit/record/gauges'

export class Gauges extends TranscriptGauges<Gauge> {
  constructor() {
    super(emptyGauge, readLines)
  }
}
