import { elapsed, errorMessage } from './capture'
import type { Heralog } from './heralog'
import type { QueryContent } from './types'

interface OperationParams {
  model?: string
  operation: string
  args: unknown
  query: (args: unknown) => Promise<unknown>
}

/**
 * A Prisma Client extension that records every operation:
 * prisma.$extends(heralogPrisma(h)). Model operations are recorded as
 * "Model.operation" with their arguments, raw queries with their SQL.
 */
export function heralogPrisma(h: Heralog) {
  return {
    name: 'heralog',
    query: {
      async $allOperations({ model, operation, args, query }: OperationParams): Promise<unknown> {
        const requestId = h.requestId()
        const start = performance.now()
        const record = (error?: string) =>
          h.record('query', { ...describe(model, operation, args), durationMs: elapsed(start), error } satisfies QueryContent, requestId)
        try {
          const result = await query(args)
          record()
          return result
        } catch (err) {
          record(errorMessage(err))
          throw err
        }
      },
    },
  }
}

function describe(model: string | undefined, operation: string, args: unknown): { sql: string; bindings: unknown[] } {
  if (Array.isArray(args) && typeof args[0] === 'string') return { sql: args[0], bindings: args.slice(1) }
  const raw = args as { text?: unknown; sql?: unknown; values?: unknown } | undefined
  const text = raw?.text ?? raw?.sql
  const values = raw?.values
  if (typeof text === 'string') return { sql: text, bindings: Array.isArray(values) ? values : [] }
  return { sql: model ? `${model}.${operation}` : operation, bindings: args === undefined ? [] : [args] }
}
