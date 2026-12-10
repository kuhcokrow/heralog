import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { Heralog, type QueryContent } from '../src'
import { wrapPg } from '../src/pg'
import { entriesOf } from './helpers'

type Callback = (err: Error | null, res?: unknown) => void

function fakeClient() {
  return {
    query(text: unknown, ...rest: unknown[]): unknown {
      const sql = typeof text === 'string' ? text : (text as { text: string }).text
      const err = sql.startsWith('SELEC ') ? new Error('syntax error at or near "SELEC"') : null
      const res = { rows: [{ name: 'Budi' }], rowCount: 1 }
      const cb = rest.find((a) => typeof a === 'function') as Callback | undefined
      if (cb) {
        setTimeout(() => cb(err, err ? undefined : res), 1)
        return undefined
      }
      return new Promise((resolve, reject) => setTimeout(() => (err ? reject(err) : resolve(res)), 1))
    },
  }
}

describe('wrapPg', () => {
  it('records promise queries linked to the request', async () => {
    const h = new Heralog()
    const db = wrapPg(h, fakeClient())
    const res = await h.withRequest('r1', () => db.query('SELECT name FROM users WHERE id = $1', [7]))
    expect(res).toEqual({ rows: [{ name: 'Budi' }], rowCount: 1 })

    const [q] = await entriesOf<QueryContent>(h, 'query')
    expect(q.requestId).toBe('r1')
    expect(q.content).toMatchObject({ sql: 'SELECT name FROM users WHERE id = $1', bindings: [7] })
    expect(q.content.error).toBeUndefined()
  })

  it('records errors and still rejects', async () => {
    const h = new Heralog()
    const db = wrapPg(h, fakeClient())
    await expect(db.query('SELEC * FROM users')).rejects.toThrow('syntax error')
    const [q] = await entriesOf<QueryContent>(h, 'query')
    expect(q.content.error).toBe('syntax error at or near "SELEC"')
  })

  it('records callback queries and keeps the request in the callback', async () => {
    const h = new Heralog()
    const db = wrapPg(h, fakeClient())
    const inCallback = await h.withRequest(
      'r2',
      () => new Promise((resolve) => db.query({ text: 'SELECT $1', values: [1] }, () => resolve(h.requestId()))),
    )
    expect(inCallback).toBe('r2')
    const [q] = await entriesOf<QueryContent>(h, 'query')
    expect(q.requestId).toBe('r2')
    expect(q.content.bindings).toEqual([1])
  })

  it('wraps clients connected through a pool', async () => {
    const h = new Heralog()
    const pool = Object.assign(new EventEmitter(), { idleCount: 0, connect: () => Promise.resolve(), query: () => {} })
    wrapPg(h, pool)
    const client = fakeClient()
    pool.emit('connect', client)
    await client.query('SELECT 1')
    expect(await entriesOf(h, 'query')).toHaveLength(1)
  })
})
