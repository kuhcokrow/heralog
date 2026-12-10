import { randomBytes } from 'node:crypto'
import type { IncomingHttpHeaders, IncomingMessage, OutgoingHttpHeaders } from 'node:http'
import type { Headers } from './types'

export const MAX_BODY = 64 * 1024

const SENSITIVE_HEADERS = ['authorization', 'cookie', 'set-cookie', 'proxy-authorization']

export function newId(): string {
  return randomBytes(16).toString('hex')
}

export function elapsed(start: number): number {
  return Math.round((performance.now() - start) * 1000) / 1000
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function toHeaders(h: IncomingHttpHeaders | OutgoingHttpHeaders): Headers {
  const out: Headers = {}
  for (const [k, v] of Object.entries(h)) {
    if (v === undefined) continue
    if (SENSITIVE_HEADERS.includes(k.toLowerCase())) out[k] = ['********']
    else out[k] = Array.isArray(v) ? v.map(String) : [String(v)]
  }
  return out
}

export function truncate(s: string): string {
  return s.length > MAX_BODY ? s.slice(0, MAX_BODY) : s
}

export function bodyToString(body: unknown): string {
  if (body === undefined || body === null) return ''
  if (typeof body === 'string') return body
  if (Buffer.isBuffer(body)) return body.toString('utf8')
  if (typeof body === 'object' && Object.keys(body).length === 0) return ''
  return JSON.stringify(body)
}

export function clientIP(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for']
  const first = Array.isArray(xff) ? xff[0] : xff
  if (first) return first.split(',')[0].trim()
  return req.socket.remoteAddress ?? ''
}

/** Express strips the mount path from req.url and keeps the full URL in originalUrl. */
export function originalUrl(req: IncomingMessage): string {
  return (req as { originalUrl?: string }).originalUrl ?? req.url ?? '/'
}
