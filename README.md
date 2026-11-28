# powerback

Live and historical power outages for New York City, Westchester and Long Island, rebuilt from
Con Edison's and PSEG Long Island's public outage maps. Independent; not affiliated with either utility.

## What it does
- **Check an address**: is there an outage, does the utility know, crew progress, the utility's estimate and
  the odds it holds, fridge/freezer timers, and a printable outage record.
- **Live map** of every outage, by area, with the last 48 hours against the usual level.
- **Hotspots**: blocks (~250 m) ranked by days with an outage; report cards for community boards, council,
  Assembly, Senate and congressional districts, and towns, with CSV export.
- **Alerts** for watched places by browser push (free), SMS (Twilio) or email (Resend).

## How it works
- `src/ingest/` polls both feeds every minute (`POLLER=0` turns it off) and stores each new update once:
  `pb_snapshots`, `pb_area_reports`, `pb_clusters`.
- Outages are rebuilt into **episodes** (`pb_episodes`) keyed by *place*, because ConEd's outage ids are
  reused slots. Gone for more than 45 minutes means a new episode. Restoration time is the midpoint between
  the last update that showed it and the first that didn't.
- `scripts/backfill.mts` rebuilt ConEd episodes from the old tracker's `snapshots`/`outages` tables
  (run once, with the poller stopped).
- District boundaries: `data/districts.json`, built by `npm run layers` from ConEd's district layers and NYS civil boundaries.

## Run
```
npm ci
npx tsx --env-file=.env src/index.ts        # or: npm run dev
```
Env: `DATABASE_URL` (required), `PORT` (3001), `SITE_URL`, `POLLER`, `ALERTS`,
`VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` (push; generate with `npx web-push generate-vapid-keys`),
`TWILIO_ACCOUNT_SID`/`TWILIO_AUTH_TOKEN`/`TWILIO_FROM` (SMS), `RESEND_API_KEY`/`EMAIL_FROM` (email).
Only one instance may run the poller against a database.

Deployed by orb-deploy on StudioMac: pushing `main` rebuilds the `coned-tracker` container.
