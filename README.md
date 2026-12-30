<p align="center">
  <img src="https://raw.githubusercontent.com/kuhcokrow/heralog/main/ui/public/favicon.png" alt="Heralog logo" width="240" />
</p>

# Heralog

A debugging dashboard for Node.js web apps, inspired by [Lens](https://lensjs.vercel.app/) and Laravel Telescope.

Heralog records what happens inside your app and shows it in a dashboard served by the app itself:

- **Requests**: method, path, status, duration, headers, and request/response bodies
- **Queries**: SQL, bindings, duration, and errors (`pg` or Prisma)
- **Logs**: every `console.log`, `info`, `warn`, `error`, and `debug` call
- **Exceptions**: errors with their stack traces
- **Cache**: hits, misses, sets, and deletes

Every entry is linked to the request that produced it, automatically. Open a request to see its queries, logs, exceptions, and cache operations in one place. The dashboard has search, a time range filter, and pagination, and refreshes automatically.

The UI ships inside the package, so there is nothing extra to deploy.

## Install

```bash
npm install heralog
# or
pnpm add heralog
```

Requires Node.js 20 or newer. Works with both `import` and `require`, and includes TypeScript types.

Heralog has no runtime dependencies. The integrations are subpath imports that work with the libraries you already have:

| Integration | Import | Works with |
| --- | --- | --- |
| Express | `heralog/express` | Express 4 and 5 |
| pg | `heralog/pg` | `pg` 8 (`Pool` and `Client`) |
| Prisma | `heralog/prisma` | Prisma Client 5 or newer |
| PostgreSQL store | `heralog/postgres` | `pg` 8 |

## Quick start

```ts
import express from 'express'
import { Heralog } from 'heralog'
import { dashboard, errorHandler, middleware } from 'heralog/express'

const h = new Heralog()
const app = express()

app.use(express.json())
app.use(middleware(h))
app.use(h.path, dashboard(h))

app.get('/hello', (req, res) => {
  res.send('hello')
})

app.use(errorHandler(h))
app.listen(3000)
```

Open http://localhost:3000/heralog/ to see the dashboard.

## Watchers

### Linking entries to a request

`middleware` runs the rest of the request inside an [`AsyncLocalStorage`](https://nodejs.org/api/async_context.html) context. Queries, logs, and cache operations made while handling the request, including after `await`, are linked to it without passing anything around.

Use `h.withRequest(id, fn)` to link entries yourself, for example in a framework without an adapter, and `h.requestId()` to read the current ID.

### Requests with Express

- Register `middleware` before your routes. Requests to the dashboard are not recorded.
- The request body is read from `req.body`, so it is only recorded when you use a body parser such as `express.json()`. Heralog never reads the request stream itself.
- Register `errorHandler` after your routes and before your own error handlers. It records the error and passes it on with `next(err)`, so your error handler, or Express's default one, still decides the response.
- Express 5 passes errors thrown in async handlers to error handlers. In Express 4, call `next(err)` yourself.

### Queries with `pg`

```ts
import pg from 'pg'
import { wrapPg } from 'heralog/pg'

const pool = wrapPg(h, new pg.Pool({ connectionString }))
await pool.query('SELECT * FROM users WHERE id = $1', [7])
```

Works with a `Pool` or a `Client`, with promises or callbacks. For a `Pool`, only clients connected after `wrapPg` are recorded, so wrap it right after creating it. Query streams and cursors are not recorded.

### Queries with Prisma

```ts
import { PrismaClient } from '@prisma/client'
import { heralogPrisma } from 'heralog/prisma'

const prisma = new PrismaClient().$extends(heralogPrisma(h))
```

Model operations are recorded as `Model.operation` (for example `User.findUnique`) with their arguments as the bindings. Raw queries are recorded with their SQL.

To see the SQL Prisma generates, use [`@prisma/adapter-pg`](https://www.prisma.io/docs/orm/overview/databases/postgresql) and wrap its pool with `wrapPg` instead. Use one or the other, not both, otherwise each query is recorded twice.

### Logs with `console`

```ts
h.captureConsole()
```

Every `console.log`, `info`, `warn`, `error`, and `debug` call is recorded and then printed as usual. `log` and `info` are recorded as `INFO`. The message is formatted the same way Node prints it. `captureConsole` returns a function that restores the original methods.

### Cache

Record cache operations yourself:

```ts
h.recordCache('miss', 'user:7')
h.recordCache('set', 'user:7', user)
```

The action can be `hit`, `miss`, `set`, `delete`, or any other string.

### Custom entries

```ts
h.record('log', { level: 'INFO', message: 'job finished' })
```

## Storage

### In memory (default)

Keeps the latest 1000 entries. When it is full, the oldest entries are overwritten. Entries are lost when the app restarts. There is no time limit unless you set one from the dashboard (see [Retention](#retention)).

```ts
import { Heralog, MemoryStore } from 'heralog'

const h = new Heralog({ store: new MemoryStore(5000) })
```

### PostgreSQL

```ts
import pg from 'pg'
import { PostgresStore } from 'heralog/postgres'

const pool = new pg.Pool({ connectionString })
const store = await PostgresStore.create(pool, {
  table: 'heralog_entries',        // default
  retention: 24 * 60 * 60 * 1000,  // initial value in milliseconds, default
})

const h = new Heralog({ store })
```

- The table and its indexes are created automatically if they do not exist.
- Entries are written asynchronously in batches (every 100 entries or 500 ms), so requests never wait for the database. If the write queue is full, new entries are dropped instead of slowing your app down.
- Entries older than the retention are deleted on start and then every minute.
- Retention changed from the dashboard is saved in a `<table>_settings` table and wins over `retention`, also after a restart.
- Call `await store.close()` before your app exits to flush pending entries. It does not close your pool.
- Pass a pool that is **not** wrapped with `wrapPg`, otherwise heralog records its own queries.

### Retention

Open **Settings** in the dashboard to choose how long entries are kept: no limit, 1 hour, 6 hours, 24 hours, 3 days, 7 days, or 30 days. The change applies immediately and older entries are removed right away.

Both built-in stores support this. The PostgreSQL store keeps the value across restarts; the in-memory store does not. You can also change it from code:

```ts
await store.setRetention(7 * 24 * 60 * 60 * 1000) // 0 means no time limit
```

### Your own store

Implement `Store`:

```ts
interface Store {
  save(e: Entry): void | Promise<void>
  list(f: Filter): Promise<Entry[]> // newest first
  get(id: string): Promise<Entry | undefined>
  clear(): Promise<void>
}
```

Also implement `retention()` and `setRetention(ms)` to make retention configurable from the dashboard. Otherwise the setting is hidden. Implement `user()` and `createUser(u)` to keep the dashboard account (see [Login](#login)).

## Configuration and security

```ts
const h = new Heralog({
  path: '/debug',               // where the dashboard lives, defaults to "/heralog"
  store: new MemoryStore(1000),
})
```

> [!WARNING]
> Heralog records request bodies, response bodies, SQL bindings, and log messages, which may contain personal data. Without protection, anyone who can reach the dashboard can read them, clear them, and change the retention. Always set `auth` or `authorize`, or do not mount the dashboard, outside of local development.

### Login

```ts
const h = new Heralog({ auth: true })
```

The first time the dashboard is opened, it asks to create an account (username, password, and password confirmation). After that it shows a login page. Only one account can exist, and the sidebar has a **Log out** button.

> [!IMPORTANT]
> Until the account is created, **anyone** who opens the dashboard can create it. Create it right after enabling `auth`, or combine `auth` with `authorize` (for example an IP allow list) so strangers cannot reach the page first.

How it works:

- Passwords are hashed with PBKDF2-SHA256 (600,000 iterations, random salt). The plain password is never stored.
- The account is kept by the store. With the PostgreSQL store it lives in the `<table>_settings` table and survives restarts. With the in-memory store it is lost on restart, so you create it again. Custom stores without `user()` and `createUser()` keep it in memory.
- Sessions use an `HttpOnly`, `SameSite=Strict` cookie, marked `Secure` over HTTPS, valid for 7 days. Sessions are kept in memory, so everyone logs in again after a restart.
- The dashboard's static files stay public so the login page can load. Every `/api` route except the login endpoints needs a session.

Forgot the password? Delete the account and create a new one:

```sql
DELETE FROM heralog_entries_settings WHERE key = 'user';
```

With the in-memory store, restart the app.

### Custom authorization

For anything else (several users, SSO, IP allow lists), use `authorize`. Requests it rejects get a 403. It also guards the login page.

```ts
const h = new Heralog({
  authorize: (req) => req.headers['x-debug-token'] === process.env.DEBUG_TOKEN,
})
```

When both `auth` and `authorize` are set, a request must pass both.

### Built-in protections

- `Authorization`, `Cookie`, `Set-Cookie`, and `Proxy-Authorization` headers are masked as `********`.
- Request and response bodies are truncated to 64 KB.
- Requests to the dashboard itself are not recorded.

## Other frameworks

`h.handler()` returns a plain Node.js `(req, res)` handler for the dashboard, so it works with `node:http` and anything built on it:

```ts
import { createServer } from 'node:http'

const handleDashboard = h.handler()

createServer((req, res) => {
  if (req.url?.startsWith(h.path)) return void handleDashboard(req, res)
  // your app
}).listen(3000)
```

To link entries to a request, run its handler inside `h.withRequest(id, fn)`. To record the request itself, build a `RequestContent` and save it with the same ID: `h.save({ id, type: 'request', requestId: id, createdAt, content })`. See `src/express.ts` for an example.

## Development

```
heralog/
├── src/
│   ├── index.ts, heralog.ts   public API
│   ├── api.ts, auth.ts        dashboard API and login
│   ├── capture.ts, console.ts request helpers and console watcher
│   ├── memory.ts, postgres.ts stores
│   └── express.ts, pg.ts, prisma.ts   integrations
├── tests/                     tests (vitest)
├── examples/basic/            example app, also the backend for UI development
└── ui/                        dashboard source (React + Vite + TypeScript)
```

```bash
pnpm install
```

### Tests

```bash
pnpm test
pnpm typecheck
```

PostgreSQL tests are skipped unless this is set:

```bash
export HERALOG_TEST_POSTGRES_DSN='postgres://user:pass@localhost:5432/db'
```

### Example app

```bash
pnpm build      # once, so the dashboard UI exists
pnpm example
```

It listens on `:3000` with the dashboard at `/heralog/`, and uses a fake database client so it runs without any setup. Run it with `HERALOG_AUTH=1` to try the login page. Try `/users/7`, `POST /users`, `/broken-query`, and `/error`.

### Dashboard UI

```bash
cd ui
pnpm dev     # http://localhost:5173, proxies /api to the example app on :3000
pnpm build   # writes to dist/ui
```

### Building and publishing

```bash
pnpm build          # tsup builds the library to dist/, then Vite builds the UI to dist/ui
npm publish         # runs the build first
```

Only `dist/` is published. `dist/` is not committed.

## License

[MIT](LICENSE)
