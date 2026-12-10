import type { Entry, EntryType, Filter, Store, User } from './types'

const QUEUE_SIZE = 1000
const BATCH_SIZE = 100
const FLUSH_INTERVAL = 500
const PRUNE_INTERVAL = 60_000

const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/

/** A pg Pool or Client. */
export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>
}

export interface PostgresOptions {
  /** Defaults to "heralog_entries". It is created if it does not exist. */
  table?: string
  /**
   * How long entries are kept, in milliseconds. Defaults to 24 hours. Once
   * retention is changed from the dashboard, the saved value is used instead.
   */
  retention?: number
}

interface Row {
  id: string
  type: EntryType
  request_id: string | null
  created_at: Date
  content: unknown
}

/**
 * Writes entries asynchronously in batches, so saving never blocks a request.
 * Entries become visible to list shortly after they are saved, and are
 * dropped if the write queue is full.
 */
export class PostgresStore implements Store {
  private queue: Entry[] = []
  private pending: Promise<void> = Promise.resolve()
  private readonly flushTimer: NodeJS.Timeout
  private readonly pruneTimer: NodeJS.Timeout

  private constructor(
    private readonly db: Queryable,
    private readonly table: string,
    private retentionMs: number,
  ) {
    this.flushTimer = setInterval(() => this.flush(), FLUSH_INTERVAL).unref()
    this.pruneTimer = setInterval(() => void this.prune(), PRUNE_INTERVAL).unref()
  }

  /**
   * Creates the tables if needed and starts the background writer. Pass a
   * pool that is not wrapped with wrapPg, otherwise heralog records its own
   * queries. Call close before the program exits to flush pending entries.
   */
  static async create(db: Queryable, opts: PostgresOptions = {}): Promise<PostgresStore> {
    const table = opts.table ?? 'heralog_entries'
    if (!identifier.test(table)) throw new Error(`postgres: invalid table name "${table}"`)
    await migrate(db, table)

    let retention = opts.retention && opts.retention > 0 ? opts.retention : 24 * 60 * 60 * 1000
    const { rows } = await db.query(`SELECT value FROM ${table}_settings WHERE key = 'retention'`)
    if (rows.length > 0) {
      retention = Number(rows[0].value)
      if (!Number.isFinite(retention)) throw new Error(`postgres: invalid saved retention "${rows[0].value}"`)
    }

    const store = new PostgresStore(db, table, retention)
    await store.prune()
    return store
  }

  save(e: Entry): void {
    if (this.queue.length >= QUEUE_SIZE) return
    this.queue.push(e)
    if (this.queue.length >= BATCH_SIZE) this.flush()
  }

  /** Flushes pending entries and stops the background writer. It does not close db. */
  async close(): Promise<void> {
    clearInterval(this.flushTimer)
    clearInterval(this.pruneTimer)
    this.flush()
    await this.pending
  }

  private flush(): void {
    while (this.queue.length > 0) {
      const batch = this.queue.splice(0, BATCH_SIZE)
      this.pending = this.pending.then(() => this.insert(batch))
    }
  }

  // Write errors are dropped on purpose, like everywhere else in heralog.
  private async insert(batch: Entry[]): Promise<void> {
    const values: string[] = []
    const args: unknown[] = []
    for (const e of batch) {
      const n = args.length
      values.push(`($${n + 1}, $${n + 2}, $${n + 3}, $${n + 4}, $${n + 5})`)
      args.push(e.id, e.type, e.requestId ?? null, e.createdAt, JSON.stringify(e.content ?? null))
    }
    await this.db
      .query(
        `INSERT INTO ${this.table} (id, type, request_id, created_at, content) VALUES ${values.join(', ')} ON CONFLICT (id) DO NOTHING`,
        args,
      )
      .catch(() => {})
  }

  private async prune(): Promise<void> {
    if (this.retentionMs <= 0) return
    await this.db
      .query(`DELETE FROM ${this.table} WHERE created_at < $1`, [new Date(Date.now() - this.retentionMs)])
      .catch(() => {})
  }

  async retention(): Promise<number> {
    return this.retentionMs
  }

  /** Saves ms, so it survives restarts, and deletes older entries right away. 0 disables pruning. */
  async setRetention(ms: number): Promise<void> {
    if (ms < 0) throw new Error('postgres: retention must not be negative')
    await this.db.query(
      `INSERT INTO ${this.table}_settings (key, value) VALUES ('retention', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [String(ms)],
    )
    this.retentionMs = ms
    await this.prune()
  }

  async user(): Promise<User | undefined> {
    const { rows } = await this.db.query(`SELECT value FROM ${this.table}_settings WHERE key = 'user'`)
    return rows.length > 0 ? (JSON.parse(rows[0].value) as User) : undefined
  }

  // Relies on the settings primary key, so concurrent registrations cannot both succeed.
  async createUser(u: User): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `INSERT INTO ${this.table}_settings (key, value) VALUES ('user', $1) ON CONFLICT (key) DO NOTHING`,
      [JSON.stringify(u)],
    )
    return rowCount === 1
  }

  async list(f: Filter): Promise<Entry[]> {
    const where: string[] = []
    const args: unknown[] = []
    const add = (cond: string, v: unknown) => {
      args.push(v)
      where.push(cond.replace('?', `$${args.length}`))
    }
    if (f.type) add('type = ?', f.type)
    if (f.requestId) add('request_id = ?', f.requestId)
    if (f.from) add('created_at >= ?', f.from)
    if (f.to) add('created_at <= ?', f.to)
    if (f.search) add('content::text ILIKE ?', `%${escapeLike(f.search)}%`)

    let sql = `SELECT id, type, request_id, created_at, content FROM ${this.table}`
    if (where.length > 0) sql += ` WHERE ${where.join(' AND ')}`
    sql += ' ORDER BY created_at DESC, id DESC'
    if (f.limit && f.limit > 0) {
      args.push(f.limit)
      sql += ` LIMIT $${args.length}`
    }
    if (f.offset && f.offset > 0) {
      args.push(f.offset)
      sql += ` OFFSET $${args.length}`
    }
    const { rows } = await this.db.query(sql, args)
    return rows.map(toEntry)
  }

  async get(id: string): Promise<Entry | undefined> {
    const { rows } = await this.db.query(
      `SELECT id, type, request_id, created_at, content FROM ${this.table} WHERE id = $1`,
      [id],
    )
    return rows.length > 0 ? toEntry(rows[0]) : undefined
  }

  async clear(): Promise<void> {
    await this.db.query(`DELETE FROM ${this.table}`)
  }
}

async function migrate(db: Queryable, table: string): Promise<void> {
  const stmts = [
    `CREATE TABLE IF NOT EXISTS ${table} (
      id         TEXT PRIMARY KEY,
      type       TEXT NOT NULL,
      request_id TEXT,
      created_at TIMESTAMPTZ NOT NULL,
      content    JSONB NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS ${table}_created_at_idx ON ${table} (created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS ${table}_type_created_at_idx ON ${table} (type, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS ${table}_request_id_idx ON ${table} (request_id)`,
    `CREATE TABLE IF NOT EXISTS ${table}_settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`,
  ]
  for (const stmt of stmts) {
    try {
      await db.query(stmt)
    } catch (err) {
      throw new Error(`postgres: migrate: ${err instanceof Error ? err.message : err}`)
    }
  }
}

function toEntry(row: Row): Entry {
  return {
    id: row.id,
    type: row.type,
    requestId: row.request_id ?? undefined,
    createdAt: new Date(row.created_at),
    content: row.content,
  }
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`)
}
