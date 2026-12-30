import { afterEach, describe, expect, it } from 'vitest'
import { type Entry, Heralog, type HeralogOptions, MemoryStore, type Store } from '../src'
import { listen } from './helpers'

let close: (() => Promise<void>) | undefined

afterEach(async () => {
  await close?.()
  close = undefined
})

async function start(opts: HeralogOptions = {}) {
  const h = new Heralog(opts)
  const handle = h.handler()
  const srv = await listen((req, res) => void handle(req, res))
  close = srv.close
  return { h, base: `${srv.url}/heralog` }
}

describe('dashboard API', () => {
  it('lists, filters, gets, and clears entries', async () => {
    const { h, base } = await start()
    h.record('log', { level: 'INFO', message: 'hello' }, 'r1')
    h.record('query', { sql: 'SELECT 1', bindings: [], durationMs: 1 }, 'r1')

    const all = (await (await fetch(`${base}/api/entries`)).json()) as Entry[]
    expect(all.map((e) => e.type)).toEqual(['query', 'log'])
    expect(typeof all[0].createdAt).toBe('string')

    const logs = (await (await fetch(`${base}/api/entries?type=log&requestId=r1`)).json()) as Entry[]
    expect(logs).toHaveLength(1)

    const one = (await (await fetch(`${base}/api/entries/${logs[0].id}`)).json()) as Entry
    expect(one.content).toEqual({ level: 'INFO', message: 'hello' })

    expect((await fetch(`${base}/api/entries/missing`)).status).toBe(404)
    expect((await fetch(`${base}/api/entries?from=nope`)).status).toBe(400)

    expect((await fetch(`${base}/api/entries`, { method: 'DELETE' })).status).toBe(204)
    expect(await (await fetch(`${base}/api/entries`)).json()).toEqual([])
  })

  it('reads and updates the retention', async () => {
    const { base } = await start()
    expect(await (await fetch(`${base}/api/settings`)).json()).toEqual({ retention: 0 })

    const put = (body: unknown) =>
      fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    expect(await (await put({ retention: 3600 })).json()).toEqual({ retention: 3600 })

    const res = await put({ retention: 30 })
    expect(res.status).toBe(400)
    expect((await res.text()).trim()).toBe('retention must be 0 or at least 60 seconds')
    expect((await put({})).status).toBe(400)
  })

  it('reports a null retention for stores without it', async () => {
    const m = new MemoryStore()
    const store: Store = { save: (e) => m.save(e), list: (f) => m.list(f), get: (id) => m.get(id), clear: () => m.clear() }
    const { base } = await start({ store })
    expect(await (await fetch(`${base}/api/settings`)).json()).toEqual({ retention: null })
  })

  it('redirects the bare path and rejects requests outside it', async () => {
    const { base } = await start()
    const res = await fetch(base + '?x=1', { redirect: 'manual' })
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe('/heralog/?x=1')
    expect((await fetch(base.replace('/heralog', '/other'))).status).toBe(404)
  })

  it('uses authorize for every route', async () => {
    const { base } = await start({ authorize: (req) => req.headers['x-token'] === 'secret' })
    expect((await fetch(`${base}/api/entries`)).status).toBe(403)
    expect((await fetch(`${base}/api/auth`)).status).toBe(403)
    expect((await fetch(`${base}/api/entries`, { headers: { 'x-token': 'secret' } })).status).toBe(200)
  })

  it('uses a custom path', async () => {
    const h = new Heralog({ path: '/debug/' })
    expect(h.path).toBe('/debug')
  })
})
