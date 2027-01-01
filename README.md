# jacob bingo

Jacob's 2027 new year's bingo board. A 4×4 grid of resolutions with no centre block, a private owner view (PIN protected) and a public read-only view.

- **Public board**: `/` shows the 4×4 grid, crossed-off squares, and the bingo line counter (4 rows, 4 columns and 2 diagonals). Each square can be hidden from the public; hidden squares still show as crossed off when completed. Existing 5×5 boards migrate automatically, keeping custom resolutions and hidden flags.
- **Owner login**: `/login` takes a 6-digit PIN (default `201205`, changeable from the owner page).
- **Owner page**: `/admin` lets you mark squares done, hide squares, toggle the entire public board, change the PIN, and manage resolution editing windows.

## Resolution editing lock

A fresh board starts in **setup** so you can write all your resolutions first. Press **lock in resolutions** when you are done and the 16 resolution tiles are shuffled randomly into their final positions. After that, editing the wording goes through a cooling-off cycle, persisted in Postgres and enforced server-side:

1. Locked: press **wait 1 hour to edit**.
2. Wait 1 hour.
3. Editing opens automatically for 3 hours.
4. Locks again for a 2-hour cooldown.
5. Back to step 1.

Crossing squares off, changing public visibility, and changing the PIN are always available once signed in. Times are stored in UTC, computed on the server, and shown in `Europe/London` time.

## Slack tracking

In `/admin`, press **slack** and paste a Slack incoming webhook URL (`https://hooks.slack.com/services/...`). The server posts events to it for site opens (real browsers only, deduped per visitor for a minute), owner sign in/out, failed logins, resolution changes, squares crossed off, first bingo lines, public visibility changes, setup lock-in, edit wait starts and PIN changes. Leave the field empty to turn tracking off. The webhook URL is stored in Postgres and only returned on the authenticated admin endpoint.

## Stack

- Node 22 + Express 5 + PostgreSQL (`pg`)
- Vanilla ES modules on the frontend, no build step
- Gruvbox dark theme with Newsreader (self-hosted)
- Deployed on Orchard from GitHub (Dockerfile, port 3000)

## Environment

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres connection string (required in production) |
| `PORT` | Listen port (default `3000`) |
| `NODE_ENV` | `production` enables cookie `Secure`, HTTPS redirect handling |
| `TZ` | Optional; server logic uses UTC and formats UK time explicitly |

## Local development

```sh
createdb jacob_bingo
npm install
DATABASE_URL=postgresql://$USER@localhost:5432/jacob_bingo npm run dev
```

Open http://localhost:3000. Tables and the default board + PIN are seeded automatically on boot.

## Tests

```sh
createdb jacob_bingo_test
TEST_DATABASE_URL=postgresql://$USER@localhost:5432/jacob_bingo_test npm test
```

Tests use a real Postgres database and reset its tables before running.

## Security

- PIN stored as a salted `scrypt` hash; login is rate limited per IP.
- Opaque session tokens (stored hashed in Postgres), `HttpOnly`, `SameSite=Lax`, `Secure` in production, 30-day expiry.
- Rotating the PIN invalidates every other session.
- Public API never receives hidden resolutions; the server strips them before responding.
- CSP, HSTS, frame denial, no-store API responses, same-origin checks on writes, HTTPS redirect behind the proxy.
