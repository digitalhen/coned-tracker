-- Snapshots of summary data over time
CREATE TABLE IF NOT EXISTS snapshots (
  id SERIAL PRIMARY KEY,
  directory TEXT NOT NULL UNIQUE,
  timestamp TIMESTAMPTZ NOT NULL,
  total_customers_affected INTEGER,
  total_customers_served INTEGER,
  total_outages INTEGER,
  page_mode TEXT,
  raw_json TEXT
);

-- Individual outage records per snapshot
CREATE TABLE IF NOT EXISTS outages (
  id SERIAL PRIMARY KEY,
  snapshot_id INTEGER REFERENCES snapshots(id),
  outage_id TEXT NOT NULL,
  tile_id TEXT NOT NULL,
  is_cluster BOOLEAN DEFAULT FALSE,
  customers_affected INTEGER,
  num_outages_in_cluster INTEGER,
  cause TEXT,
  reported_problem TEXT,
  crew_status TEXT,
  etr TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  polygon_encoded TEXT,
  UNIQUE(snapshot_id, outage_id)
);

-- Track outage lifecycle (first seen -> resolved)
CREATE TABLE IF NOT EXISTS outage_tracking (
  outage_id TEXT PRIMARY KEY,
  first_seen TIMESTAMPTZ NOT NULL,
  last_seen TIMESTAMPTZ NOT NULL,
  resolved_at TIMESTAMPTZ,
  peak_customers INTEGER,
  initial_etr TEXT,
  final_etr TEXT,
  cause TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION
);

CREATE INDEX IF NOT EXISTS idx_snapshots_timestamp ON snapshots(timestamp);
CREATE INDEX IF NOT EXISTS idx_outages_snapshot ON outages(snapshot_id);
CREATE INDEX IF NOT EXISTS idx_outage_tracking_active ON outage_tracking(resolved_at);
