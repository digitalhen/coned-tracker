-- powerback schema. New tables are prefixed pb_ so they sit beside the old tracker's tables,
-- which are kept read-only as the source for the backfill.

CREATE TABLE IF NOT EXISTS pb_snapshots (
  id            BIGSERIAL PRIMARY KEY,
  utility       TEXT NOT NULL,              -- 'coned' | 'pseg'
  directory     TEXT NOT NULL,              -- the feed's own update id
  generated_at  TIMESTAMPTZ NOT NULL,       -- when the utility generated the update
  fetched_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  cust_out      INTEGER NOT NULL,
  cust_served   INTEGER,
  n_outages     INTEGER,
  mode          TEXT,                       -- BLUESKY or a storm mode
  n_points      INTEGER,
  source        TEXT NOT NULL DEFAULT 'live', -- 'live' | 'backfill'
  UNIQUE (utility, directory)
);
CREATE INDEX IF NOT EXISTS pb_snapshots_time ON pb_snapshots (utility, generated_at);

-- One row per outage episode: a place that went dark and came back.
-- The utilities' own outage ids are reused slots (ConEd) so episodes are keyed by place.
CREATE TABLE IF NOT EXISTS pb_episodes (
  id             BIGSERIAL PRIMARY KEY,
  utility        TEXT NOT NULL,
  key            TEXT NOT NULL,             -- place key: rounded point, or the utility's incident id
  incident_id    TEXT,
  lat            DOUBLE PRECISION NOT NULL,
  lng            DOUBLE PRECISION NOT NULL,
  area           TEXT,                      -- encoded outline, if the utility drew one
  first_seen     TIMESTAMPTZ NOT NULL,
  last_seen      TIMESTAMPTZ NOT NULL,
  missing_since  TIMESTAMPTZ,               -- first update it was absent from
  ended_at       TIMESTAMPTZ,               -- set once it has been gone long enough to call
  utility_start  TIMESTAMPTZ,               -- start time, when the utility publishes one
  cust_now       INTEGER NOT NULL,
  cust_peak      INTEGER NOT NULL,
  cause          TEXT,
  problem        TEXT,
  crew           TEXT,
  etr_first      TIMESTAMPTZ,
  etr_now        TIMESTAMPTZ,
  etr_changes    INTEGER NOT NULL DEFAULT 0,
  t_assigned     TIMESTAMPTZ,
  t_dispatched   TIMESTAMPTZ,
  t_arrived      TIMESTAMPTZ,
  seen_count     INTEGER NOT NULL DEFAULT 1,
  first_dir      TEXT,
  last_dir       TEXT,
  history        JSONB NOT NULL DEFAULT '[]', -- [{t, dir, cust, crew, etr}] on each change
  censored       BOOLEAN NOT NULL DEFAULT false, -- already open when tracking began
  region         TEXT,
  borough        TEXT,
  cb             TEXT,
  council        TEXT,
  assembly       TEXT,
  senate         TEXT,
  congress       TEXT,
  wclegis        TEXT,
  town           TEXT,
  cell           TEXT
);
CREATE INDEX IF NOT EXISTS pb_episodes_open ON pb_episodes (utility, key) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS pb_episodes_first ON pb_episodes (first_seen);
CREATE INDEX IF NOT EXISTS pb_episodes_cell ON pb_episodes (cell);
CREATE INDEX IF NOT EXISTS pb_episodes_cb ON pb_episodes (cb);
CREATE INDEX IF NOT EXISTS pb_episodes_council ON pb_episodes (council);
CREATE INDEX IF NOT EXISTS pb_episodes_town ON pb_episodes (town);
CREATE INDEX IF NOT EXISTS pb_episodes_ended ON pb_episodes (ended_at);

-- Clustered points the utility would not split (several outages drawn as one marker).
CREATE TABLE IF NOT EXISTS pb_clusters (
  snapshot_id BIGINT NOT NULL REFERENCES pb_snapshots(id) ON DELETE CASCADE,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  cust INTEGER NOT NULL,
  n_out INTEGER,
  etr TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS pb_clusters_snap ON pb_clusters (snapshot_id);

-- Neighborhood / town totals the utilities publish with each update (only areas with customers out).
CREATE TABLE IF NOT EXISTS pb_area_reports (
  snapshot_id BIGINT NOT NULL REFERENCES pb_snapshots(id) ON DELETE CASCADE,
  area_key    TEXT NOT NULL,
  cust_out    INTEGER NOT NULL,
  n_outages   INTEGER,
  etr         TIMESTAMPTZ,
  PRIMARY KEY (snapshot_id, area_key)
);

-- Latest known size of every reporting area.
CREATE TABLE IF NOT EXISTS pb_areas (
  area_key    TEXT PRIMARY KEY,             -- e.g. coned:BROOKLYN/BENSONHURST
  utility     TEXT NOT NULL,
  name        TEXT NOT NULL,
  parent      TEXT,
  depth       INTEGER NOT NULL,
  cust_served INTEGER,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Alerts: people watch places. No accounts: a device holds a secret token.
CREATE TABLE IF NOT EXISTS pb_watchers (
  id          BIGSERIAL PRIMARY KEY,
  token       TEXT NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  push        JSONB,                        -- Web Push subscription
  phone       TEXT,
  phone_ok    BOOLEAN NOT NULL DEFAULT false,
  phone_code  TEXT,
  email       TEXT,
  email_ok    BOOLEAN NOT NULL DEFAULT false,
  email_code  TEXT,
  prefs       JSONB NOT NULL DEFAULT '{}',
  quiet       BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS pb_places (
  id          BIGSERIAL PRIMARY KEY,
  watcher_id  BIGINT NOT NULL REFERENCES pb_watchers(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  address     TEXT NOT NULL,
  lat         DOUBLE PRECISION NOT NULL,
  lng         DOUBLE PRECISION NOT NULL,
  state       JSONB NOT NULL DEFAULT '{}',  -- last evaluated status, to detect changes
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pb_places_watcher ON pb_places (watcher_id);

CREATE TABLE IF NOT EXISTS pb_notifications (
  id          BIGSERIAL PRIMARY KEY,
  place_id    BIGINT REFERENCES pb_places(id) ON DELETE CASCADE,
  watcher_id  BIGINT REFERENCES pb_watchers(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  channel     TEXT NOT NULL,
  body        TEXT NOT NULL,
  sent_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  ok          BOOLEAN NOT NULL,
  error       TEXT
);

CREATE TABLE IF NOT EXISTS pb_kv (
  k TEXT PRIMARY KEY,
  v JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Added for the demographic analysis: the census tract each outage falls in.
ALTER TABLE pb_episodes ADD COLUMN IF NOT EXISTS tract TEXT;
CREATE INDEX IF NOT EXISTS pb_episodes_tract ON pb_episodes (tract);

-- Daily weather in Central Park (Open-Meteo), for the heat and storm model.
CREATE TABLE IF NOT EXISTS pb_weather (
  day        DATE PRIMARY KEY,
  tmax_f     REAL,
  tmin_f     REAL,
  precip_in  REAL,
  gust_mph   REAL,
  forecast   BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Chart layers.
CREATE TABLE IF NOT EXISTS pb_weather_hourly (
  ts TIMESTAMPTZ PRIMARY KEY, temp_f REAL, feels_f REAL, precip_in REAL, snow_in REAL, gust_mph REAL, forecast BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS pb_load (
  ts TIMESTAMPTZ NOT NULL, zone TEXT NOT NULL, mw REAL NOT NULL, PRIMARY KEY (ts, zone)
);
CREATE TABLE IF NOT EXISTS pb_alerts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, phenomena TEXT NOT NULL, significance TEXT NOT NULL, kind TEXT NOT NULL,
  starts TIMESTAMPTZ NOT NULL, ends TIMESTAMPTZ NOT NULL, ugcs TEXT[] NOT NULL
);
CREATE INDEX IF NOT EXISTS pb_alerts_time ON pb_alerts (starts, ends);
-- NYISO day-ahead load forecast (isolf): the newest issue for each hour.
CREATE TABLE IF NOT EXISTS pb_load_forecast (
  ts TIMESTAMPTZ NOT NULL, zone TEXT NOT NULL, mw REAL NOT NULL, issued DATE NOT NULL, PRIMARY KEY (ts, zone)
);
-- Every published daily outage forecast, so the site can show how a forecast moved and score itself later.
CREATE TABLE IF NOT EXISTS pb_forecast_log (
  issued_at TIMESTAMPTZ NOT NULL, day DATE NOT NULL, expected REAL NOT NULL, lo REAL NOT NULL, hi REAL NOT NULL, normal REAL NOT NULL,
  PRIMARY KEY (issued_at, day)
);
CREATE INDEX IF NOT EXISTS pb_forecast_log_day ON pb_forecast_log (day, issued_at);
