import express from 'express'
import { afterEach, describe, expect, it } from 'vitest'
import { type CacheContent, type ExceptionContent, Heralog, type RequestContent } from '../src'
import { dashboard, errorHandler, middleware } from '../src/express'
import { entriesOf, listen, waitFor } from './helpers'

let close: (() => Promise<void>) | undefined

afterEach(async () => {
  await close?.()
  close = undefined
})

async function start() {
  const h = new Heralog()
  const app = express()
  app.use(express.json())
  app.use(middleware(h))
  app.use(h.path, dashboard(h))
  app.post('/users', async (req, res) => {
    await new Promise((r) => setTimeout(r, 5))
    h.recordCache('set', 'user:1', req.body)
    res.status(201).json({ ok: true })
  })
  app.get('/boom', async () => {
    await Promise.resolve()
    throw new Error('boom')
  })
  app.use(errorHandler(h))
  const srv = await listen(app)
  close = srv.close
  return { h, url: srv.url }
}

const firstRequest = (h: Heralog) =>
  waitFor(async () => (await entriesOf<RequestContent>(h, 'request'))[0])

describe('express', () => {
  it('records the request and links entries made while handling it', async () => {
    const { h, url } = await start()
    const res = await fetch(`${url}/users?x=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret' },
      body: JSON.stringify({ name: 'Budi' }),
    })
    expect(res.status).toBe(201)

    const req = await firstRequest(h)
    expect(req.requestId).toBe(req.id)
    expect(req.content).toMatchObject({
      method: 'POST',
      path: '/users',
      query: 'x=1',
      status: 201,
      body: '{"name":"Budi"}',
      responseBody: '{"ok":true}',
    })
    expect(req.content.headers.authorization).toEqual(['********'])
    expect(req.content.responseHeaders['content-type']?.[0]).toContain('application/json')
    expect(req.content.durationMs).toBeGreaterThan(0)

    const [cache] = await entriesOf<CacheContent>(h, 'cache')
    expect(cache.requestId).toBe(req.id)
    expect(cache.content).toEqual({ action: 'set', key: 'user:1', value: { name: 'Budi' } })
  })

  it('records errors as exceptions linked to the request', async () => {
    const { h, url } = await start()
    expect((await fetch(`${url}/boom`)).status).toBe(500)

    const req = await firstRequest(h)
    expect(req.content.status).toBe(500)
    const [exc] = await entriesOf<ExceptionContent>(h, 'exception')
    expect(exc.requestId).toBe(req.id)
    expect(exc.content.message).toBe('boom')
    expect(exc.content.stack).toContain('Error: boom')
  })

  it('serves the dashboard without recording its requests', async () => {
    const { h, url } = await start()
    expect((await fetch(`${url}/heralog/api/entries`)).status).toBe(200)
    await fetch(`${url}/missing`)
    const req = await firstRequest(h)
    expect(req.content.path).toBe('/missing')
    expect(await entriesOf(h, 'request')).toHaveLength(1)
  })
})
