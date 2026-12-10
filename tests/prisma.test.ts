import { describe, expect, it } from 'vitest'
import { Heralog, type QueryContent } from '../src'
import { heralogPrisma } from '../src/prisma'
import { entriesOf } from './helpers'

describe('heralogPrisma', () => {
  it('records model operations linked to the request', async () => {
    const h = new Heralog()
    const ext = heralogPrisma(h)
    const args = { where: { id: 1 } }
    const result = await h.withRequest('r1', () =>
      ext.query.$allOperations({ model: 'User', operation: 'findUnique', args, query: async () => ({ id: 1 }) }),
    )
    expect(result).toEqual({ id: 1 })

    const [q] = await entriesOf<QueryContent>(h, 'query')
    expect(q.requestId).toBe('r1')
    expect(q.content).toMatchObject({ sql: 'User.findUnique', bindings: [args] })
  })

  it('records raw queries with their SQL', async () => {
    const h = new Heralog()
    const ext = heralogPrisma(h)
    await ext.query.$allOperations({ operation: '$queryRawUnsafe', args: ['SELECT $1', 5], query: async () => [] })
    const [q] = await entriesOf<QueryContent>(h, 'query')
    expect(q.content).toMatchObject({ sql: 'SELECT $1', bindings: [5] })
  })

  it('records errors and rethrows them', async () => {
    const h = new Heralog()
    const ext = heralogPrisma(h)
    const fail = async () => {
      throw new Error('unique constraint failed')
    }
    await expect(ext.query.$allOperations({ model: 'User', operation: 'create', args: {}, query: fail })).rejects.toThrow(
      'unique constraint failed',
    )
    const [q] = await entriesOf<QueryContent>(h, 'query')
    expect(q.content.error).toBe('unique constraint failed')
  })
})
