import { AsyncResource } from 'node:async_hooks'
import { elapsed, errorMessage } from './capture'
import type { Heralog } from './heralog'
import type { QueryContent } from './types'

type Fn = (...args: unknown[]) => unknown

interface Client {
  query: Fn
}

interface Pool extends Client {
  idleCount: number
  connect: Fn
  on(event: 'connect', listener: (client: Client) => void): unknown
}

const wrapped = new WeakSet<object>()

/**
 * Records every query run through a pg Pool or Client and returns it.
 * For a Pool, only clients connected afterwards are recorded, so call it
 * right after creating the pool.
 */
export function wrapPg<T extends object>(h: Heralog, db: T): T {
  if (isPool(db)) {
    db.on('connect', (client) => wrapClient(h, client))
    // pg-pool may hand out a client from another request's release, so bind
    // the callback to keep the caller's request linked.
    const connect = db.connect
    db.connect = function (this: unknown, ...args: unknown[]) {
      if (typeof args[0] === 'function') args[0] = AsyncResource.bind(args[0] as Fn)
      return connect.apply(this, args)
    }
  } else {
    wrapClient(h, db as unknown as Client)
  }
  return db
}

function isPool(db: object): db is Pool {
  return 'idleCount' in db && typeof (db as Pool).on === 'function' && typeof (db as Pool).connect === 'function'
}

function wrapClient(h: Heralog, client: Client): void {
  if (wrapped.has(client)) return
  wrapped.add(client)

  const query = client.query
  client.query = function (this: unknown, ...args: unknown[]) {
    const first = args[0] as { submit?: unknown; text?: unknown; values?: unknown } | string | undefined
    if (typeof first === 'object' && typeof first?.submit === 'function') return query.apply(this, args)

    const sql = typeof first === 'string' ? first : String(first?.text ?? '')
    const values = typeof first === 'string' ? args[1] : first?.values
    const requestId = h.requestId()
    const start = performance.now()
    const record = (err?: unknown) => {
      const content: QueryContent = {
        sql,
        bindings: Array.isArray(values) ? values : [],
        durationMs: elapsed(start),
        error: err ? errorMessage(err) : undefined,
      }
      h.record('query', content, requestId)
    }

    const last = args.length - 1
    if (typeof args[last] === 'function') {
      const callback = AsyncResource.bind(args[last] as Fn)
      args[last] = (err: unknown, res: unknown) => {
        record(err)
        callback(err, res)
      }
      return query.apply(this, args)
    }

    const result = query.apply(this, args) as Promise<unknown>
    result.then(
      () => record(),
      (err) => record(err),
    )
    return result
  }
}
