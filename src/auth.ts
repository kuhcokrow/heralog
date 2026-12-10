import { createHash, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { TLSSocket } from 'node:tls'
import { promisify } from 'node:util'
import type { User } from './types'

const pbkdf2Async = promisify(pbkdf2)

const COOKIE_NAME = 'heralog_session'
const SESSION_TTL = 7 * 24 * 60 * 60 * 1000
const ITERATIONS = 600_000
const SALT_SIZE = 16
const KEY_SIZE = 32
export const MIN_PASSWORD = 8
export const MAX_USERNAME = 64

export type AuthState = 'setup' | 'login' | 'ok'

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export interface Users {
  user(): Promise<User | undefined>
  createUser(u: User): Promise<boolean>
}

/** Keeps sessions in memory, so users log in again after a restart. */
export class Auth {
  private readonly sessions = new Map<string, number>()

  constructor(
    private readonly users: Users,
    private readonly path: string,
  ) {}

  async state(req: IncomingMessage): Promise<{ state: AuthState; username?: string }> {
    const u = await this.users.user()
    if (!u) return { state: 'setup' }
    if (!this.authenticated(req)) return { state: 'login' }
    return { state: 'ok', username: u.username }
  }

  authenticated(req: IncomingMessage): boolean {
    const token = readCookie(req, COOKIE_NAME)
    if (!token) return false
    const exp = this.sessions.get(token)
    if (exp === undefined) return false
    if (Date.now() > exp) {
      this.sessions.delete(token)
      return false
    }
    return true
  }

  async register(req: IncomingMessage, res: ServerResponse, username: string, password: string): Promise<void> {
    const passwordHash = await hashPassword(password)
    if (!(await this.users.createUser({ username, passwordHash }))) {
      throw new HttpError(409, 'a user is already registered')
    }
    this.startSession(req, res)
  }

  /**
   * Always verifies the password, even for a wrong username, so the response
   * time does not reveal which one was wrong.
   */
  async login(req: IncomingMessage, res: ServerResponse, username: string, password: string): Promise<void> {
    const u = await this.users.user()
    if (!u) throw new HttpError(409, 'no user is registered yet')
    const passOK = await verifyPassword(u.passwordHash, password)
    const userOK = safeEqual(username, u.username)
    if (!passOK || !userOK) throw new HttpError(401, 'invalid username or password')
    this.startSession(req, res)
  }

  logout(req: IncomingMessage, res: ServerResponse): void {
    const token = readCookie(req, COOKIE_NAME)
    if (token) this.sessions.delete(token)
    res.setHeader('Set-Cookie', this.cookie(req, '', 0))
  }

  private startSession(req: IncomingMessage, res: ServerResponse): void {
    const token = randomBytes(32).toString('hex')
    const now = Date.now()
    for (const [t, exp] of this.sessions) if (now > exp) this.sessions.delete(t)
    this.sessions.set(token, now + SESSION_TTL)
    res.setHeader('Set-Cookie', this.cookie(req, token, SESSION_TTL / 1000))
  }

  private cookie(req: IncomingMessage, value: string, maxAge: number): string {
    const secure = (req.socket as TLSSocket).encrypted || req.headers['x-forwarded-proto'] === 'https'
    return `${COOKIE_NAME}=${value}; Path=${this.path}/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`
  }
}

function readCookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim()
  }
  return undefined
}

function safeEqual(a: string, b: string): boolean {
  const digest = (s: string) => createHash('sha256').update(s).digest()
  return timingSafeEqual(digest(a), digest(b))
}

const base64 = (b: Buffer) => b.toString('base64').replace(/=+$/, '')

/** Encodes the result as pbkdf2-sha256$iterations$salt$key. */
async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_SIZE)
  const key = await pbkdf2Async(password, salt, ITERATIONS, KEY_SIZE, 'sha256')
  return `pbkdf2-sha256$${ITERATIONS}$${base64(salt)}$${base64(key)}`
}

async function verifyPassword(encoded: string, password: string): Promise<boolean> {
  const parts = encoded.split('$')
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256') return false
  const iterations = Number(parts[1])
  if (!Number.isInteger(iterations) || iterations <= 0) return false
  const salt = Buffer.from(parts[2], 'base64')
  const want = Buffer.from(parts[3], 'base64')
  if (want.length === 0) return false
  const got = await pbkdf2Async(password, salt, iterations, want.length, 'sha256')
  return timingSafeEqual(got, want)
}
