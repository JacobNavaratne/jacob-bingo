import { createApp } from './app.js'
import { createPool, migrate } from './db.js'

const port = Number(process.env.PORT || 3000)
const production = process.env.NODE_ENV === 'production'
let databaseUrl = process.env.DATABASE_URL

if (!databaseUrl) {
  if (production) {
    console.error('[bingo] DATABASE_URL is required in production')
    process.exit(1)
  }
  const user = process.env.USER || 'postgres'
  databaseUrl = `postgresql://${encodeURIComponent(user)}@localhost:5432/jacob_bingo`
  console.warn('[bingo] DATABASE_URL not set, using local default:', databaseUrl)
}

const pool = createPool(databaseUrl)

async function migrateWithRetry() {
  const attempts = 15
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await pool.query('SELECT 1')
      await migrate(pool)
      return
    } catch (error) {
      if (attempt === attempts) throw error
      console.warn(
        `[bingo] database not ready (attempt ${attempt}/${attempts}): ${error.message}`,
      )
      await new Promise((resolve) => setTimeout(resolve, 2000))
    }
  }
}

try {
  await migrateWithRetry()
} catch (error) {
  console.error('[bingo] failed to prepare database:', error)
  process.exit(1)
}

const app = createApp({ pool })

const server = app.listen(port, '0.0.0.0', () => {
  console.log(`[bingo] listening on http://0.0.0.0:${port}`)
})

function shutdown(signal) {
  console.log(`[bingo] ${signal} received, shutting down`)
  server.close(() => {
    pool.end().finally(() => process.exit(0))
  })
  setTimeout(() => process.exit(1), 8000).unref()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
