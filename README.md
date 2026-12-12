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
