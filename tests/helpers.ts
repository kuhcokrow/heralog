import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Entry, EntryType, Heralog } from '../src'

export async function listen(handler: RequestListener): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

export async function waitFor<T>(fn: () => Promise<T | undefined>, timeout = 3000): Promise<T> {
  const deadline = Date.now() + timeout
  for (;;) {
    const v = await fn()
    if (v !== undefined) return v
    if (Date.now() > deadline) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 10))
  }
}

export async function entriesOf<T>(h: Heralog, type: EntryType): Promise<Entry<T>[]> {
  return (await h.store.list({ type })) as Entry<T>[]
}
