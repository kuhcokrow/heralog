import express from 'express'
import { Heralog } from '../../src'
import { dashboard, errorHandler, middleware } from '../../src/express'
import { wrapPg } from '../../src/pg'

const h = new Heralog({ auth: process.env.HERALOG_AUTH === '1' })
h.captureConsole()

const db = wrapPg(h, fakeDb())
const cache = new Map<string, unknown>()

const app = express()
app.use(express.json())
app.use(middleware(h))
app.use(h.path, dashboard(h))

app.get('/users/:id', async (req, res) => {
  const key = `user:${req.params.id}`
  if (cache.has(key)) {
    h.recordCache('hit', key, cache.get(key))
    res.json(cache.get(key))
    return
  }
  h.recordCache('miss', key)

  const { rows } = await db.query('SELECT name FROM users WHERE id = $1', [req.params.id])
  const user = { id: req.params.id, name: rows[0].name }
  cache.set(key, user)
  h.recordCache('set', key, user)
  console.info('user loaded', { id: req.params.id })
  res.json(user)
})

app.post('/users', async (req, res) => {
  if (typeof req.body?.name !== 'string') {
    console.warn('invalid body', req.body)
    res.status(400).send('invalid body')
    return
  }
  await db.query('INSERT INTO users (name) VALUES ($1)', [req.body.name])
  res.status(201).json({ name: req.body.name })
})

app.get('/broken-query', async (_req, res) => {
  try {
    await db.query('SELEC * FROM users')
  } catch (err) {
    console.error('query failed', err instanceof Error ? err.message : err)
    res.status(500).send(err instanceof Error ? err.message : String(err))
  }
})

app.get('/error', async () => {
  throw new Error('something went terribly wrong')
})

app.use(errorHandler(h))

app.listen(3000, () => {
  console.log('listening on http://localhost:3000, dashboard at http://localhost:3000/heralog/')
})

// fakeDb stands in for a pg Client so the example runs without a database.
function fakeDb() {
  return {
    async query(text: string, _values?: unknown[]) {
      await new Promise((r) => setTimeout(r, 3))
      if (text.startsWith('SELEC ')) throw new Error('syntax error at or near "SELEC"')
      return { rows: [{ name: 'Budi' }], rowCount: 1 }
    },
  }
}
