import type { IncomingMessage, ServerResponse } from 'node:http'
import { bodyToString, clientIP, elapsed, MAX_BODY, newId, originalUrl, toHeaders, truncate } from './capture'
import type { Heralog } from './heralog'
import type { ExceptionContent, RequestContent } from './types'

type Next = (err?: unknown) => void

const requestIds = new WeakMap<IncomingMessage, string>()

/**
 * Records every request, except those to the dashboard. The request body is
 * taken from req.body, so it is only recorded when a body parser such as
 * express.json() is used.
 */
export function middleware(h: Heralog) {
  return (req: IncomingMessage, res: ServerResponse, next: Next): void => {
    const url = originalUrl(req)
    const q = url.indexOf('?')
    const path = q < 0 ? url : url.slice(0, q)
    if (path === h.path || path.startsWith(h.path + '/')) return next()

    const id = newId()
    const createdAt = new Date()
    const start = performance.now()
    requestIds.set(req, id)

    const chunks: Buffer[] = []
    let size = 0
    const capture = (chunk: unknown, encoding: unknown) => {
      if (size >= MAX_BODY) return
      let b: Buffer
      if (typeof chunk === 'string') b = Buffer.from(chunk, typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8')
      else if (chunk instanceof Uint8Array) b = Buffer.from(chunk)
      else return
      const part = b.subarray(0, MAX_BODY - size)
      chunks.push(part)
      size += part.length
    }
    const r = res as unknown as { write: (...args: unknown[]) => boolean; end: (...args: unknown[]) => ServerResponse }
    const write = r.write
    const end = r.end
    r.write = function (this: ServerResponse, ...args: unknown[]) {
      capture(args[0], args[1])
      return write.apply(this, args)
    }
    r.end = function (this: ServerResponse, ...args: unknown[]) {
      capture(args[0], args[1])
      return end.apply(this, args)
    }

    let recorded = false
    const finish = () => {
      if (recorded) return
      recorded = true
      const content: RequestContent = {
        method: req.method ?? 'GET',
        path,
        query: q < 0 ? undefined : url.slice(q + 1) || undefined,
        ip: clientIP(req),
        status: res.statusCode,
        durationMs: elapsed(start),
        headers: toHeaders(req.headers),
        body: truncate(bodyToString((req as { body?: unknown }).body)) || undefined,
        responseHeaders: toHeaders(res.getHeaders()),
        responseBody: Buffer.concat(chunks).toString('utf8') || undefined,
      }
      h.save({ id, type: 'request', requestId: id, createdAt, content })
    }
    res.once('finish', finish)
    res.once('close', finish)

    h.withRequest(id, () => next())
  }
}

/**
 * Records errors passed to next(err), or thrown in Express 5 async handlers,
 * then passes them on, so your own error handler still decides the response.
 * Register it after your routes and before your own error handlers.
 */
export function errorHandler(h: Heralog) {
  return (err: unknown, req: IncomingMessage, _res: ServerResponse, next: Next): void => {
    const content: ExceptionContent =
      err instanceof Error ? { message: err.message, stack: err.stack ?? '' } : { message: String(err), stack: '' }
    h.record('exception', content, requestIds.get(req) ?? h.requestId())
    next(err)
  }
}

/** Serves the dashboard. Mount it at h.path: app.use(h.path, dashboard(h)). */
export function dashboard(h: Heralog) {
  const handle = h.handler()
  return (req: IncomingMessage, res: ServerResponse, next: Next): void => {
    const path = originalUrl(req).split('?')[0]
    if (path !== h.path && !path.startsWith(h.path + '/')) return next()
    void handle(req, res)
  }
}
