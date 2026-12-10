import { describe, expect, it, vi } from 'vitest'
import { Heralog, type LogContent } from '../src'
import { entriesOf } from './helpers'

describe('captureConsole', () => {
  it('records console calls, still prints them, and can be restored', async () => {
    const h = new Heralog()
    const original = console.warn
    const printed = vi.fn()
    console.warn = printed
    try {
      const restore = h.captureConsole()
      h.withRequest('r1', () => console.warn('disk %s full', 'almost', { pct: 91 }))
      restore()
      console.warn('not recorded')

      const logs = await entriesOf<LogContent>(h, 'log')
      expect(logs).toHaveLength(1)
      expect(logs[0].requestId).toBe('r1')
      expect(logs[0].content).toEqual({ level: 'WARN', message: 'disk almost full { pct: 91 }' })
      expect(printed).toHaveBeenCalledTimes(2)
      expect(console.warn).toBe(printed)
    } finally {
      console.warn = original
    }
  })
})
