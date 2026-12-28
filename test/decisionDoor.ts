import { answer } from '../doors.ts'

/** Loopback fixture for the actual context hook. Each scenario gets an ephemeral port. */
export function decisionDoor() {
  const bodies: string[] = []
  const replies: string[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      const body = await request.text()
      bodies.push(body)
      const reply = await answer(request.method, url.pathname, url.searchParams, body ? JSON.parse(body) : null, request.headers.get('x-module-ticket'))
      const text = reply?.raw ? String(reply.raw.bytes) : null
      if (text) replies.push(text)
      return new Response(text, { status: reply?.status ?? 404 })
    },
  })
  return { server, bodies, replies }
}
