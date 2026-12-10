import type { Entry, Filter, Store, User } from './types'

/**
 * Keeps the latest entries up to its capacity. Entries older than its
 * retention are hidden and eventually overwritten.
 */
export class MemoryStore implements Store {
  private entries: (Entry | undefined)[]
  private next = 0
  private full = false
  private retentionMs = 0
  private account?: User

  constructor(private readonly max = 1000) {
    this.entries = new Array(max)
  }

  save(e: Entry): void {
    this.entries[this.next] = e
    this.next = (this.next + 1) % this.max
    if (this.next === 0) this.full = true
  }

  private *each(): Generator<Entry> {
    const n = this.full ? this.max : this.next
    const cutoff = this.retentionMs > 0 ? Date.now() - this.retentionMs : 0
    for (let i = 1; i <= n; i++) {
      const e = this.entries[(this.next - i + this.max) % this.max]!
      if (cutoff && e.createdAt.getTime() < cutoff) continue
      yield e
    }
  }

  async list(f: Filter): Promise<Entry[]> {
    const result: Entry[] = []
    let skipped = 0
    for (const e of this.each()) {
      if (!matches(f, e)) continue
      if (skipped < (f.offset ?? 0)) {
        skipped++
        continue
      }
      result.push(e)
      if (f.limit && f.limit > 0 && result.length >= f.limit) break
    }
    return result
  }

  async get(id: string): Promise<Entry | undefined> {
    for (const e of this.each()) if (e.id === id) return e
    return undefined
  }

  async clear(): Promise<void> {
    this.entries = new Array(this.max)
    this.next = 0
    this.full = false
  }

  async retention(): Promise<number> {
    return this.retentionMs
  }

  async setRetention(ms: number): Promise<void> {
    if (ms < 0) throw new Error('retention must not be negative')
    this.retentionMs = ms
  }

  async user(): Promise<User | undefined> {
    return this.account
  }

  async createUser(u: User): Promise<boolean> {
    if (this.account) return false
    this.account = u
    return true
  }
}

function matches(f: Filter, e: Entry): boolean {
  if (f.type && e.type !== f.type) return false
  if (f.requestId && e.requestId !== f.requestId) return false
  if (f.from && e.createdAt < f.from) return false
  if (f.to && e.createdAt > f.to) return false
  if (f.search) return (JSON.stringify(e.content) ?? '').toLowerCase().includes(f.search.toLowerCase())
  return true
}
