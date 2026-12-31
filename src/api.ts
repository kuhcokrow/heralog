import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Auth, HttpError, MAX_USERNAME, MIN_PASSWORD } from './auth'
import { errorMessage, originalUrl } from './capture'
import type { EntryType, Filter, Store } from './types'

const MAX_PASSWORD = 1024
const MAX_JSON_BODY = 4 * 1024

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

export interface HandlerOptions {
  path: string
  store: Store
  /** Undefined when the login page is disabled. */
  auth?: Auth
  authorize?: (req: IncomingMessage) => boolean
}

export type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void>

/** Serves the dashboard and its JSON API under opts.path. */
export function createHandler({ path, store, auth, authorize }: HandlerOptions): Handler {
  const uiDir = findUiDir()

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(originalUrl(req), 'http://localhost')
    if (url.pathname === path) {
      res.writeHead(301, { Location: `${path}/${url.search}` }).end()
      return
    }
    if (!url.pathname.startsWith(path + '/')) throw new HttpError(404, 'not found')
    if (authorize && !authorize(req)) throw new HttpError(403, 'forbidden')

    // The UI's static files stay public so it can show the login page;
    // only the data API needs a session.
    const rel = url.pathname.slice(path.length)
    const isAuthAPI = rel === '/api/auth' || rel.startsWith('/api/auth/')
    if (auth && rel.startsWith('/api/') && !isAuthAPI && !auth.authenticated(req)) {
      throw new HttpError(401, 'unauthorized')
    }

    const method = req.method ?? 'GET'
    switch (`${method} ${rel}`) {
      case 'GET /api/auth':
        return authStatus(req, res)
      case 'POST /api/auth/register':
        return register(req, res)
      case 'POST /api/auth/login':
        return login(req, res)
      case 'POST /api/auth/logout':
        auth?.logout(req, res)
        res.writeHead(204).end()
        return
      case 'GET /api/entries':
        return sendJSON(res, await store.list(parseFilter(url.searchParams)))
      case 'DELETE /api/entries':
        await store.clear()
        res.writeHead(204).end()
        return
      case 'GET /api/settings':
        return sendJSON(res, await getSettings())
      case 'PUT /api/settings':
        return updateSettings(req, res)
    }

    const entryId = /^\/api\/entries\/([^/]+)$/.exec(rel)
    if (method === 'GET' && entryId) {
      const e = await store.get(decodeURIComponent(entryId[1]))
      if (!e) throw new HttpError(404, 'not found')
      return sendJSON(res, e)
    }
    if (method === 'GET' && !rel.startsWith('/api/')) return serveStatic(rel, res)
    throw new HttpError(404, 'not found')
  }

  async function authStatus(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!auth) return sendJSON(res, { enabled: false, state: 'ok' })
    sendJSON(res, { enabled: true, ...(await auth.state(req)) })
  }

  async function readCredentials(req: IncomingMessage) {
    if (!auth) throw new HttpError(404, 'login is disabled')
    const body = await readJSON(req)
    if (!body || typeof body !== 'object') throw new HttpError(400, 'invalid body')
    const b = body as Record<string, unknown>
    const str = (v: unknown) => (typeof v === 'string' ? v : '')
    const c = { auth, username: str(b.username), password: str(b.password), confirmPassword: str(b.confirmPassword) }
    if (c.password.length > MAX_PASSWORD) throw new HttpError(400, 'password is too long')
    return c
  }

  async function register(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const c = await readCredentials(req)
    const username = c.username.trim()
    if (!username) throw new HttpError(400, 'username is required')
    if ([...username].length > MAX_USERNAME) throw new HttpError(400, 'username is too long')
    if ([...c.password].length < MIN_PASSWORD) throw new HttpError(400, 'password must be at least 8 characters')
    if (c.password !== c.confirmPassword) throw new HttpError(400, 'passwords do not match')
    await c.auth.register(req, res, username, c.password)
    sendJSON(res, { enabled: true, state: 'ok', username })
  }

  async function login(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const c = await readCredentials(req)
    await c.auth.login(req, res, c.username, c.password)
    sendJSON(res, { enabled: true, state: 'ok', username: c.username })
  }

  // retention is in seconds; null means the store does not support it.
  async function getSettings(): Promise<{ retention: number | null }> {
    if (!store.retention || !store.setRetention) return { retention: null }
    return { retention: Math.floor((await store.retention()) / 1000) }
  }

  async function updateSettings(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!store.retention || !store.setRetention) throw new HttpError(400, 'store does not support retention')
    const secs = ((await readJSON(req)) as { retention?: unknown } | undefined)?.retention
    if (typeof secs !== 'number' || !Number.isInteger(secs)) throw new HttpError(400, 'invalid body')
    if (secs !== 0 && secs < 60) throw new HttpError(400, 'retention must be 0 or at least 60 seconds')
    await store.setRetention(secs * 1000)
    sendJSON(res, await getSettings())
  }

  async function serveStatic(rel: string, res: ServerResponse): Promise<void> {
    let name: string
    try {
      name = decodeURIComponent(rel === '/' ? '/index.html' : rel)
    } catch {
      throw new HttpError(404, 'not found')
    }
    const file = join(uiDir, name)
    if (!file.startsWith(uiDir + sep)) throw new HttpError(404, 'not found')
    let data: Buffer
    try {
      data = await readFile(file)
    } catch {
      throw new HttpError(404, 'not found')
    }
    res.writeHead(200, { 'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream' }).end(data)
  }

  return async (req, res) => {
    try {
      await route(req, res)
    } catch (err) {
      if (res.headersSent) res.end()
      else sendText(res, err instanceof HttpError ? err.status : 500, errorMessage(err))
    }
  }
}

function findUiDir(): string {
  // When running from src (tests, the example app) the built UI lives in dist/ui.
  for (const rel of ['./ui', '../dist/ui']) {
    const dir = fileURLToPath(new URL(rel, import.meta.url))
    if (existsSync(dir)) return dir
  }
  return fileURLToPath(new URL('./ui', import.meta.url))
}

function parseFilter(q: URLSearchParams): Filter {
  let limit = Number.parseInt(q.get('limit') ?? '', 10)
  if (!(limit > 0 && limit <= 200)) limit = 50
  const offset = Number.parseInt(q.get('offset') ?? '', 10)
  return {
    type: (q.get('type') || undefined) as EntryType | undefined,
    requestId: q.get('requestId') || undefined,
    search: q.get('search') || undefined,
    from: parseTime(q.get('from'), 'from'),
    to: parseTime(q.get('to'), 'to'),
    limit,
    offset: offset > 0 ? offset : 0,
  }
}

function parseTime(v: string | null, name: string): Date | undefined {
  if (!v) return undefined
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) throw new HttpError(400, `invalid ${name}`)
  return d
}

/** Uses req.body when a body parser such as express.json() already read the stream. */
async function readJSON(req: IncomingMessage): Promise<unknown> {
  let raw: unknown
  if (req.readableEnded) {
    raw = (req as { body?: unknown }).body
  } else {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > MAX_JSON_BODY) throw new HttpError(400, 'invalid body')
      chunks.push(chunk)
    }
    raw = Buffer.concat(chunks).toString('utf8')
  }
  if (typeof raw !== 'string' && !Buffer.isBuffer(raw)) return raw
  try {
    return JSON.parse(String(raw))
  } catch {
    throw new HttpError(400, 'invalid body')
  }
}

function sendJSON(res: ServerResponse, v: unknown): void {
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(v))
}

function sendText(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(message + '\n')
}
