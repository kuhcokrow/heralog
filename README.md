<p align="center">
  <img src="https://raw.githubusercontent.com/kuhcokrow/heralog/main/ui/public/logo.webp" alt="Heralog logo" width="240" />
</p>

# Heralog

A debugging dashboard for Express apps: requests, queries, logs, exceptions, and cache in one place.

```bash
npm install heralog
```

```ts
import { Heralog } from 'heralog'
import { dashboard, errorHandler, middleware } from 'heralog/express'

const h = new Heralog({ auth: true }) // login page, off by default

app.use(express.json())
app.use(middleware(h))
app.use(h.path, dashboard(h))
// your routes
app.use(errorHandler(h))
```

Open `/heralog/` in your app and create the account. The first visitor creates the only one.

> [!WARNING]
> Bodies are recorded as they are, including passwords and tokens. Keep `auth` on outside local development.

## Record more

```ts
import { wrapPg } from 'heralog/pg'
import { heralogPrisma } from 'heralog/prisma'

const pool = wrapPg(h, new pg.Pool())
const prisma = new PrismaClient().$extends(heralogPrisma(h))
h.captureConsole()
h.recordCache('hit', 'user:7', user)
```

## Keep data after a restart

Entries and the account live in memory by default. To store them in PostgreSQL:

```ts
import { PostgresStore } from 'heralog/postgres'

const store = await PostgresStore.create(new pg.Pool())
const h = new Heralog({ store, auth: true })
```

## License

[MIT](LICENSE)
