import { format } from 'node:util'
import type { LogContent } from './types'

const levels = { debug: 'DEBUG', log: 'INFO', info: 'INFO', warn: 'WARN', error: 'ERROR' }

type ConsoleMethod = (...args: unknown[]) => void

/** Patches console so every call is recorded and still printed. Returns a function that restores it. */
export function captureConsole(record: (c: LogContent) => void): () => void {
  const target = console as unknown as Record<string, ConsoleMethod>
  const originals = new Map<string, ConsoleMethod>()
  for (const [method, level] of Object.entries(levels)) {
    const original = target[method]
    originals.set(method, original)
    target[method] = (...args: unknown[]) => {
      record({ level, message: format(...args) })
      original.apply(console, args)
    }
  }
  return () => {
    for (const [method, original] of originals) target[method] = original
  }
}
