import { describe, expect, it } from 'vitest'
import { type Entry, MemoryStore } from '../src'

function entry(id: string, over: Partial<Entry> = {}): Entry {
  return { id, type: 'log', createdAt: new Date(), content: { level: 'INFO', message: `message ${id}` }, ...over }
}

describe('MemoryStore', () => {
  it('lists newest first and overwrites the oldest entries when full', async () => {
    const s = new MemoryStore(3)
    for (const id of ['a', 'b', 'c', 'd']) s.save(entry(id))
    expect((await s.list({})).map((e) => e.id)).toEqual(['d', 'c', 'b'])
    expect(await s.get('a')).toBeUndefined()
    expect((await s.get('c'))?.id).toBe('c')
  })

  it('filters by type, request, search, and time', async () => {
    const s = new MemoryStore()
    const old = new Date(Date.now() - 60_000)
    s.save(entry('a', { createdAt: old }))
    s.save(entry('b', { type: 'query', requestId: 'r1', content: { sql: 'SELECT 1' } }))
    s.save(entry('c', { requestId: 'r1', content: { level: 'WARN', message: 'Disk Almost Full' } }))

    expect((await s.list({ type: 'query' })).map((e) => e.id)).toEqual(['b'])
    expect((await s.list({ requestId: 'r1' })).map((e) => e.id)).toEqual(['c', 'b'])
    expect((await s.list({ search: 'disk almost' })).map((e) => e.id)).toEqual(['c'])
    expect((await s.list({ from: new Date(Date.now() - 1000) })).map((e) => e.id)).toEqual(['c', 'b'])
    expect((await s.list({ to: new Date(old.getTime() + 1) })).map((e) => e.id)).toEqual(['a'])
  })

  it('applies limit and offset', async () => {
    const s = new MemoryStore()
    for (const id of ['a', 'b', 'c', 'd']) s.save(entry(id))
    expect((await s.list({ limit: 2, offset: 1 })).map((e) => e.id)).toEqual(['c', 'b'])
  })

  it('hides entries older than the retention', async () => {
    const s = new MemoryStore()
    s.save(entry('old', { createdAt: new Date(Date.now() - 120_000) }))
    s.save(entry('new'))
    await s.setRetention(60_000)
    expect((await s.list({})).map((e) => e.id)).toEqual(['new'])
    expect(await s.get('old')).toBeUndefined()
    await expect(s.setRetention(-1)).rejects.toThrow()
  })

  it('clears entries', async () => {
    const s = new MemoryStore()
    s.save(entry('a'))
    await s.clear()
    expect(await s.list({})).toEqual([])
  })

  it('keeps only one user', async () => {
    const s = new MemoryStore()
    expect(await s.createUser({ username: 'a', passwordHash: 'x' })).toBe(true)
    expect(await s.createUser({ username: 'b', passwordHash: 'y' })).toBe(false)
    expect((await s.user())?.username).toBe('a')
  })
})
