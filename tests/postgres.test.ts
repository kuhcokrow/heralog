import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Entry } from '../src'
import { PostgresStore } from '../src/postgres'
import { waitFor } from './helpers'

const dsn = process.env.HERALOG_TEST_POSTGRES_DSN

describe.skipIf(!dsn)('PostgresStore', () => {
  const table = `heralog_test_${Date.now()}`
  let pool: pg.Pool
  let store: PostgresStore

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: dsn })
    store = await PostgresStore.create(pool, { table })
  })

  afterAll(async () => {
    await store?.close()
    await pool?.query(`DROP TABLE IF EXISTS ${table}, ${table}_settings`)
    await pool?.end()
  })

  const entry = (id: string, over: Partial<Entry> = {}): Entry => ({
    id,
    type: 'log',
    createdAt: new Date(),
    content: { level: 'INFO', message: `message ${id}` },
    ...over,
  })

  it('saves, lists, filters, and gets entries', async () => {
    store.save(entry('a', { createdAt: new Date(Date.now() - 1000) }))
    store.save(entry('b', { type: 'query', requestId: 'r1', content: { sql: 'SELECT 100%' } }))

    const all = await waitFor(async () => {
      const list = await store.list({})
      return list.length === 2 ? list : undefined
    })
    expect(all.map((e) => e.id)).toEqual(['b', 'a'])
    expect(all[0]).toMatchObject({ type: 'query', requestId: 'r1', content: { sql: 'SELECT 100%' } })
    expect(all[1].requestId).toBeUndefined()

    expect((await store.list({ type: 'query' })).map((e) => e.id)).toEqual(['b'])
    expect((await store.list({ search: '100%' })).map((e) => e.id)).toEqual(['b'])
    expect((await store.list({ limit: 1, offset: 1 })).map((e) => e.id)).toEqual(['a'])
    expect((await store.get('a'))?.content).toEqual({ level: 'INFO', message: 'message a' })
    expect(await store.get('missing')).toBeUndefined()
  })

  it('keeps the retention across restarts and prunes old entries', async () => {
    store.save(entry('old', { createdAt: new Date(Date.now() - 120_000) }))
    await waitFor(async () => store.get('old'))

    await store.setRetention(60_000)
    expect(await store.get('old')).toBeUndefined()

    const other = await PostgresStore.create(pool, { table, retention: 1000 })
    expect(await other.retention()).toBe(60_000)
    await other.close()
  })

  it('keeps only one user', async () => {
    expect(await store.createUser({ username: 'admin', passwordHash: 'x' })).toBe(true)
    expect(await store.createUser({ username: 'other', passwordHash: 'y' })).toBe(false)
    expect(await store.user()).toEqual({ username: 'admin', passwordHash: 'x' })
  })

  it('clears entries', async () => {
    await store.clear()
    expect(await store.list({})).toEqual([])
  })
})
