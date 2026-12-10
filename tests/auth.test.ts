import { afterEach, describe, expect, it } from 'vitest'
import { Heralog } from '../src'
import { listen } from './helpers'

let close: (() => Promise<void>) | undefined

afterEach(async () => {
  await close?.()
  close = undefined
})

describe('auth', { timeout: 30_000 }, () => {
  it('registers, logs out, and logs in', async () => {
    const h = new Heralog({ auth: true })
    const handle = h.handler()
    const srv = await listen((req, res) => void handle(req, res))
    close = srv.close
    const base = `${srv.url}/heralog`
    const post = (path: string, body?: unknown, cookie = '') =>
      fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
      })

    expect((await fetch(`${base}/api/entries`)).status).toBe(401)
    expect(await (await fetch(`${base}/api/auth`)).json()).toEqual({ enabled: true, state: 'setup' })

    const mismatch = await post('/api/auth/register', { username: 'admin', password: 'password1', confirmPassword: 'password2' })
    expect(mismatch.status).toBe(400)
    expect((await mismatch.text()).trim()).toBe('passwords do not match')
    expect((await post('/api/auth/register', { username: 'admin', password: 'short', confirmPassword: 'short' })).status).toBe(400)

    const reg = await post('/api/auth/register', { username: ' admin ', password: 'password1', confirmPassword: 'password1' })
    expect(reg.status).toBe(200)
    expect(await reg.json()).toEqual({ enabled: true, state: 'ok', username: 'admin' })
    const setCookie = reg.headers.get('set-cookie')!
    expect(setCookie).toContain('Path=/heralog/')
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('SameSite=Strict')
    const cookie = setCookie.split(';')[0]

    expect((await fetch(`${base}/api/entries`, { headers: { cookie } })).status).toBe(200)
    expect((await post('/api/auth/register', { username: 'x', password: 'password1', confirmPassword: 'password1' })).status).toBe(409)

    expect((await post('/api/auth/logout', undefined, cookie)).status).toBe(204)
    expect((await fetch(`${base}/api/entries`, { headers: { cookie } })).status).toBe(401)
    expect(await (await fetch(`${base}/api/auth`)).json()).toEqual({ enabled: true, state: 'login' })

    expect((await post('/api/auth/login', { username: 'admin', password: 'wrong-pass' })).status).toBe(401)
    expect((await post('/api/auth/login', { username: 'other', password: 'password1' })).status).toBe(401)
    const login = await post('/api/auth/login', { username: 'admin', password: 'password1' })
    expect(login.status).toBe(200)
    const cookie2 = login.headers.get('set-cookie')!.split(';')[0]
    expect((await fetch(`${base}/api/entries`, { headers: { cookie: cookie2 } })).status).toBe(200)
  })

  it('rejects the login endpoints when auth is disabled', async () => {
    const h = new Heralog()
    const handle = h.handler()
    const srv = await listen((req, res) => void handle(req, res))
    close = srv.close
    const res = await fetch(`${srv.url}/heralog/api/auth/login`, { method: 'POST', body: '{}' })
    expect(res.status).toBe(404)
    expect(await (await fetch(`${srv.url}/heralog/api/auth`)).json()).toEqual({ enabled: false, state: 'ok' })
  })
})
