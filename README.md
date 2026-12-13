# WorkQuiz / Bored@Work

Office tournament voting app with three public surfaces:

- `/` landing page
- `/voting` public voting page
- `/admin` admin portal

## Development

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

## Persistence

Production must use Postgres persistence. Set `DATABASE_URL` on Railway before deploying. The app refuses to use file storage in production unless `WORKQUIZ_ALLOW_FILE_STORE=true` is explicitly set, because file storage can be wiped by redeploys.

Local development and tests can still use `data/workquiz.json` when `DATABASE_URL` is not set.

## Backups

- **By hand:** a signed-in admin can download everything from the Backup card on `/admin` (`GET /api/admin/backup`).
- **Nightly pull:** `GET /api/backup/export` returns the same file to a request signed with an Ed25519 key. Set `BACKUP_PUBLIC_KEY` to the base64 SPKI body of the public key (`openssl pkey -in KEY -pubout -outform DER | base64 -w0`). Without it the address answers 404. The caller sends `x-backup-timestamp` (Unix seconds) and `x-backup-signature` (base64 signature over `boredatwork-backup-export:TIMESTAMP`), valid for five minutes. The private key never goes near this app.

The file is `{ kind, version, exportedAt, store }`. `store` is exactly what the `workquiz_store` row holds.

## Round Start Pings

Set `WORKQUIZ_ROUND_START_PING_URL` to send a GET ping when a public tournament round starts. The app records round ping state in the bracket store so status checks and redeploys do not spam repeated messages.

## Migrating Existing JSON Data

After provisioning Railway Postgres and setting `DATABASE_URL`, migrate any existing JSON store before deploying:

```bash
npm run migrate:postgres
```

You can pass a custom JSON path if needed:

```bash
npm run migrate:postgres -- path/to/workquiz.json
```

## Railway Cutover Checklist

Do not deploy while a tournament is live.

1. Confirm no tournament is live.
2. Provision Railway Postgres.
3. Set `DATABASE_URL` on the app service.
4. Run `npm run migrate:postgres` against the Railway database if there is JSON data to preserve.
5. Deploy.
6. Verify `/api/status`, `/voting`, `/admin`, vote submission, and round advancement.

## Runtime and upgrades

Use one application replica. WebSocket rooms and the round clock share a process.
Railway reads the sleep setting from railway.json. The app checks the next indexed
deadline on startup and after schedule changes. While a public game is scheduled,
it checks at least every two minutes and at the deadline. Between games there is
no clock traffic. Open tabs and external status monitors may still prevent sleep.
Keep PostgreSQL online. The compact homepage endpoint is `/api/status?live=1`.

At first startup the app copies the legacy PostgreSQL row to workquiz_games and
workquiz_meta in a transaction, then compares the reconstructed JSON with the
original before committing. It leaves the original workquiz_store row intact
and rejects obsolete writers. Do not run the JSON import for this upgrade.
The migration requires schema creation and trigger privileges.

For recovery, use the Admin backup download or a volume snapshot. Restore the
version 1 backup into an empty database with the import command above. Verify
the current tournament, votes, winners and names before switching over. After
cutover, the legacy row is frozen. Do not run old code against the migrated
database or assume that row contains new votes. Roll forward with the current
storage module, or restore a snapshot to a separate database before reverting.

Batch photo lookup uses Wikimedia. A single explicit retry can use Serper if a
key exists. WORKQUIZ_DAILY_PHOTO_LIMIT limits these attempts per Toronto day
(default 20, zero disables paid search). The counter persists across restarts.
A missing database or exhausted budget leaves Wikimedia available.

Run tests only on disposable storage. The test suite resets its store.

## Office tools

The host desk at /admin links to /admin/tools. Set the office name, player groups,
away defaults, voting hours and closure dates under Office. Settings apply to new
games. Each daily round keeps Toronto wall time across daylight saving changes.
Weekend skipping is optional. Enter holidays and other closures for your office.
Queue future launches to switch /voting automatically. A conflicting active game
or missed first window moves launch to the next allowed day. The existing clock
keeps scheduled games awake until their deadlines, so avoid queuing months ahead
when idle savings matter. The host can still publish immediately.

Manual tie decisions remain the default. The random option uses a stable coin
flip per match. Sudden death keeps the original tie and opens a fresh ballot
for five minutes. The first valid vote decides each tied matchup. Unanswered
ties wait for the host. Player predictions lock on submission before the player's
first vote in round one. Ideas are private to the submitting player and hosts.

PostgreSQL keeps the last five recovery points per public game at lifecycle
changes and before individual admin edits. These live in the same database.
A restore builds an isolated private test with new links and no browser bindings.
Download full backups separately for off-site recovery. The Office cost display
reads daily paid search reservations and game storage on demand. Enter monthly
Railway usage manually. The deployment limit caps the in-app photo budget.

Open /screen for a QR code, turnout and public matchups. It refreshes every 15
seconds during visible live voting and every 30 seconds during a tie decision.
Between games, the display and homepage check every 15 minutes while visible
and on returning to the tab. Open /archive for completed results. The
appearance button offers the optional light theme and installation help.
Templates, setup drafts and appearance stay on the current browser. Use a
trusted device for setup. Ballots require a connection and are never cached
for offline submission. Copying a reminder or saving a PNG sends nothing.
