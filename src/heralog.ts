import { AsyncLocalStorage } from 'node:async_hooks'
import type { IncomingMessage } from 'node:http'
import { createHandler, type Handler } from './api'
import { Auth, type Users } from './auth'
import { newId } from './capture'
import { captureConsole } from './console'
import { MemoryStore } from './memory'
import type { CacheAction, CacheContent, Entry, EntryType, Store, User } from './types'

export interface HeralogOptions {
  /** Where the dashboard is mounted. Defaults to "/heralog". */
  path?: string
  /** Defaults to an in-memory store holding the latest 1000 entries. */
  store?: Store
  /**
   * Protects the dashboard with a login page. While no user exists, the first
   * visitor registers the only user, so register right after enabling it.
   */
  auth?: boolean
  /**
   * Guards the dashboard, including the login page. When both auth and
   * authorize are set, a request must pass both.
   */
  authorize?: (req: IncomingMessage) => boolean
}

export class Heralog {
  readonly path: string
  readonly store: Store
  private readonly context = new AsyncLocalStorage<string>()
  private readonly auth?: Auth
  private readonly authorize?: (req: IncomingMessage) => boolean

  constructor(opts: HeralogOptions = {}) {
    const path = '/' + (opts.path ?? '').replace(/^\/+|\/+$/g, '')
    this.path = path === '/' ? '/heralog' : path
    this.store = opts.store ?? new MemoryStore(1000)
    this.authorize = opts.authorize
    if (opts.auth) this.auth = new Auth(usersFrom(this.store), this.path)
  }

  /** Serves the dashboard and its API. Requests outside path get a 404. */
  handler(): Handler {
    return createHandler({ path: this.path, store: this.store, auth: this.auth, authorize: this.authorize })
  }

  /** The ID of the request currently being handled, if any. */
  requestId(): string | undefined {
    return this.context.getStore()
  }

  /** Runs fn with id as the current request ID, so entries recorded inside are linked to that request. */
  withRequest<T>(id: string, fn: () => T): T {
    return this.context.run(id, fn)
  }

  /** Saves an entry linked to the current request, if any. */
  record(type: EntryType, content: unknown, requestId = this.requestId()): void {
    this.save({ id: newId(), type, requestId, createdAt: new Date(), content })
  }

  /** Records a cache operation. value may be omitted, e.g. for a miss or delete. */
  recordCache(action: CacheAction, key: string, value?: unknown): void {
    this.record('cache', { action, key, value } satisfies CacheContent)
  }

  /** Records every console.log, info, warn, error, and debug call. Returns a function that stops it. */
  captureConsole(): () => void {
    return captureConsole((c) => this.record('log', c))
  }

  /** Errors are dropped on purpose: logging them could feed back into heralog itself. */
  save(e: Entry): void {
    try {
      Promise.resolve(this.store.save(e)).catch(() => {})
    } catch {}
  }
}

function usersFrom(store: Store): Users {
  if (store.user && store.createUser) {
    return { user: store.user.bind(store), createUser: store.createUser.bind(store) }
  }
  let account: User | undefined
  return {
    user: async () => account,
    createUser: async (u) => {
      if (account) return false
      account = u
      return true
    },
  }
}
