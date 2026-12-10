export type EntryType = 'request' | 'query' | 'log' | 'exception' | 'cache'

export interface Entry<T = unknown> {
  id: string
  type: EntryType
  requestId?: string
  createdAt: Date
  content: T
}

export type Headers = Record<string, string[]>

export interface RequestContent {
  method: string
  path: string
  query?: string
  ip: string
  status: number
  durationMs: number
  headers: Headers
  body?: string
  responseHeaders: Headers
  responseBody?: string
}

export interface QueryContent {
  sql: string
  bindings: unknown[]
  durationMs: number
  error?: string
}

export interface LogContent {
  level: string
  message: string
  attrs?: Record<string, unknown>
}

export interface ExceptionContent {
  message: string
  stack: string
}

export type CacheAction = 'hit' | 'miss' | 'set' | 'delete' | (string & {})

export interface CacheContent {
  action: CacheAction
  key: string
  value?: unknown
  durationMs?: number
}

export interface Filter {
  type?: EntryType
  requestId?: string
  /** Matches entry content case-insensitively. */
  search?: string
  /** from and to bound createdAt inclusively. */
  from?: Date
  to?: Date
  limit?: number
  offset?: number
}

/** The single dashboard user. passwordHash is never the plain password. */
export interface User {
  username: string
  passwordHash: string
}

export interface Store {
  save(e: Entry): void | Promise<void>
  /** Must return entries newest first. */
  list(f: Filter): Promise<Entry[]>
  get(id: string): Promise<Entry | undefined>
  clear(): Promise<void>
  /**
   * Retention in milliseconds, 0 keeps entries without a time limit.
   * Implement both retention methods to make it configurable from the dashboard.
   */
  retention?(): Promise<number>
  setRetention?(ms: number): Promise<void>
  /**
   * Implement both to keep the dashboard user, otherwise it is kept in memory.
   * createUser must resolve false when a user already exists.
   */
  user?(): Promise<User | undefined>
  createUser?(u: User): Promise<boolean>
}
