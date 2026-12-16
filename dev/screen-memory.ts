/**
 * What a run's screen holds once its scrollback is full, before (an emulator holding all 5000
 * lines as cells) and after (screen.ts): heap, resident memory and how long giving a returning
 * viewer the screen takes. `bun dev/screen-memory.ts [cols] [sessions]`. Each way runs in its
 * own process, so one does not count the other's garbage.
 *
 * `bun dev/screen-memory.ts <cols> <sessions> after json` measures this module's screen alone and prints its
 * readings as one JSON line (`before … json` the same of an emulator holding every line as cells), for the budgets (`dev/scoreboard/budgets.json`, held by `test/budgets.test.ts`).
 */
import { heapStats } from 'bun:jsc'

const cols = Number(process.argv[2] ?? 120)
const sessions = Number(process.argv[3] ?? 10)
const way = process.argv[4]
const asJson = process.argv[5] === 'json'

/* Output shaped like an agent's: coloured, some lines long enough to wrap, box drawing. */
const line = (n: number) =>
  n % 9 === 0
    ? `\x1b[2m╭${'─'.repeat(cols - 2)}╮\x1b[0m\r\n`
    : `\x1b[38;5;${n % 200}m⏺\x1b[0m ${n % 4 === 0 ? '\x1b[1m' : ''}step ${n}: ${'lorem ipsum dolor '.repeat(1 + ((n * 7) % 9))}\x1b[0m\r\n`
const stream = Array.from({ length: 6000 }, (_, n) => line(n)).join('')

if (!way) {
  for (const one of ['before', 'after']) {
    const child = Bun.spawnSync(['bun', import.meta.path, String(cols), String(sessions), one], { stdout: 'pipe', stderr: 'inherit' })
    process.stdout.write(child.stdout.toString())
  }
  process.exit(0)
}

const { headless } = await import('../live.ts')
const [xterm, addon] = await Promise.all([import('@xterm/headless'), import('@xterm/addon-serialize')])
type Screenish = { write(data: string, done?: () => void): void; serialize(): string }
const make = async (): Promise<Screenish> => {
  if (way === 'after') return headless(cols, 40)
  const terminal = new xterm.Terminal({ cols, rows: 40, scrollback: 5000, allowProposedApi: true })
  const serializer = new addon.SerializeAddon()
  terminal.loadAddon(serializer as never)
  return { write: (data, done) => terminal.write(data, done), serialize: () => serializer.serialize() }
}

Bun.gc(true)
const heap0 = heapStats().heapSize
const rss0 = process.memoryUsage().rss
const screens: Screenish[] = []
for (let s = 0; s < sessions; s += 1) {
  const screen = await make()
  /* As a pty says it: a few kB at a time. */
  for (let at = 0; at < stream.length; at += 4096) await new Promise<void>((done) => screen.write(stream.slice(at, at + 4096), done))
  screens.push(screen)
}
Bun.gc(true)
const heap = (heapStats().heapSize - heap0) / sessions / 1e6
const rss = (process.memoryUsage().rss - rss0) / 1e6
/* Every screen given back five times: the median of them all, so one slow moment is not the reading. */
const times: number[] = []
for (let round = 0; round < 5; round += 1) {
  for (const screen of screens) {
    const at = performance.now()
    screen.serialize()
    times.push(performance.now() - at)
  }
}
times.sort((a, b) => a - b)
const median = times[Math.floor(times.length / 2)]!
if (asJson) {
  console.log(JSON.stringify({ [`screenHeapMb${cols}`]: Math.round(heap * 100) / 100, [`scrollbackSerializeMs${cols}`]: Math.round(median * 100) / 100 }))
  process.exit(0)
}
console.log(`${way.padEnd(6)} ${cols} cols, ${sessions} sessions: heap ${heap.toFixed(2)} MB a session, RSS +${rss.toFixed(0)} MB in all, serialize median ${median.toFixed(1)} ms`)
