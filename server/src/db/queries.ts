import { getPool } from './database.js';
import type { Outage, Summary, OutageTracking } from '../scraper/types.js';

// ── Snapshot Queries ──

export async function insertSnapshot(summary: Summary, rawJson: string): Promise<number> {
  const pool = getPool();

  const result = await pool.query(
    `INSERT INTO snapshots (directory, timestamp, total_customers_affected, total_customers_served, total_outages, page_mode, raw_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (directory) DO NOTHING
     RETURNING id`,
    [
      summary.directory,
      summary.timestamp,
      summary.totalCustomersAffected,
      summary.totalCustomersServed,
      summary.totalOutages,
      summary.pageMode,
      rawJson,
    ]
  );

  if (result.rows.length > 0) {
    return result.rows[0].id;
  }

  // Conflict — find existing
  const existing = await pool.query(
    'SELECT id FROM snapshots WHERE directory = $1',
    [summary.directory]
  );
  return existing.rows[0].id;
}

export async function insertOutages(snapshotId: number, outages: Outage[]): Promise<void> {
  const pool = getPool();

  for (const o of outages) {
    await pool.query(
      `INSERT INTO outages (snapshot_id, outage_id, tile_id, is_cluster, customers_affected, num_outages_in_cluster, cause, reported_problem, crew_status, etr, latitude, longitude, polygon_encoded)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (snapshot_id, outage_id) DO NOTHING`,
      [
        snapshotId,
        o.outageId,
        o.tileId,
        o.isCluster,
        o.customersAffected,
        o.numOutagesInCluster,
        o.cause,
        o.reportedProblem,
        o.crewStatus,
        o.etr,
        o.latitude,
        o.longitude,
        o.polygonEncoded,
      ]
    );
  }
}

// ── Outage Tracking ──

export async function updateOutageTracking(outages: Outage[], timestamp: string): Promise<{
  newOutages: Outage[];
  resolvedIds: string[];
  changedOutages: Array<{ outage: Outage; changes: string[] }>;
}> {
  const pool = getPool();
  const newOutages: Outage[] = [];
  const changedOutages: Array<{ outage: Outage; changes: string[] }> = [];
  const currentIds = new Set(outages.map(o => o.outageId));

  for (const outage of outages) {
    const existing = await pool.query(
      'SELECT outage_id, peak_customers, initial_etr, cause FROM outage_tracking WHERE outage_id = $1',
      [outage.outageId]
    );

    if (existing.rows.length === 0) {
      // New outage
      await pool.query(
        `INSERT INTO outage_tracking (outage_id, first_seen, last_seen, peak_customers, initial_etr, final_etr, cause, latitude, longitude)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          outage.outageId,
          timestamp,
          timestamp,
          outage.customersAffected,
          outage.etr,
          outage.etr,
          outage.cause,
          outage.latitude,
          outage.longitude,
        ]
      );
      newOutages.push(outage);
    } else {
      const row = existing.rows[0];
      const changes: string[] = [];

      if (outage.customersAffected > row.peak_customers) {
        changes.push('customers_increased');
      }

      if (changes.length > 0) {
        changedOutages.push({ outage, changes });
      }

      await pool.query(
        `UPDATE outage_tracking SET
           last_seen = $1,
           peak_customers = GREATEST(peak_customers, $2),
           final_etr = $3,
           cause = COALESCE($4, cause),
           resolved_at = NULL
         WHERE outage_id = $5`,
        [
          timestamp,
          outage.customersAffected,
          outage.etr,
          outage.cause,
          outage.outageId,
        ]
      );
    }
  }

  // Find resolved outages
  const activeResult = await pool.query(
    'SELECT outage_id FROM outage_tracking WHERE resolved_at IS NULL'
  );
  const resolvedIds: string[] = [];
  for (const row of activeResult.rows) {
    if (!currentIds.has(row.outage_id)) {
      await pool.query(
        'UPDATE outage_tracking SET resolved_at = $1 WHERE outage_id = $2',
        [timestamp, row.outage_id]
      );
      resolvedIds.push(row.outage_id);
    }
  }

  return { newOutages, resolvedIds, changedOutages };
}

// ── Query Functions ──

export async function getLatestSnapshot(): Promise<{ summary: Summary; outages: Outage[] } | null> {
  const pool = getPool();

  const snapResult = await pool.query(
    `SELECT id, directory, timestamp, total_customers_affected, total_customers_served, total_outages, page_mode
     FROM snapshots ORDER BY id DESC LIMIT 1`
  );

  if (snapResult.rows.length === 0) return null;

  const row = snapResult.rows[0];

  const summary: Summary = {
    directory: row.directory,
    timestamp: row.timestamp,
    totalCustomersAffected: row.total_customers_affected,
    totalCustomersServed: row.total_customers_served,
    totalOutages: row.total_outages,
    pageMode: row.page_mode as 'BLUESKY' | 'STORM',
  };

  const outageResult = await pool.query(
    `SELECT outage_id, tile_id, is_cluster, customers_affected, num_outages_in_cluster, cause, reported_problem, crew_status, etr, latitude, longitude, polygon_encoded
     FROM outages WHERE snapshot_id = $1`,
    [row.id]
  );

  const outages: Outage[] = outageResult.rows.map((r: any) => ({
    outageId: r.outage_id,
    tileId: r.tile_id,
    isCluster: r.is_cluster,
    customersAffected: r.customers_affected,
    numOutagesInCluster: r.num_outages_in_cluster,
    cause: r.cause,
    reportedProblem: r.reported_problem,
    crewStatus: r.crew_status,
    etr: r.etr,
    latitude: r.latitude,
    longitude: r.longitude,
    polygonEncoded: r.polygon_encoded,
  }));

  return { summary, outages };
}

export async function getHistory(hours: number): Promise<Array<{
  timestamp: string;
  totalOutages: number;
  totalCustomersAffected: number;
  pageMode: string;
}>> {
  const pool = getPool();
  const cutoff = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

  const result = await pool.query(
    `SELECT timestamp, total_outages, total_customers_affected, page_mode
     FROM snapshots WHERE timestamp >= $1 ORDER BY timestamp ASC`,
    [cutoff]
  );

  return result.rows.map((row: any) => ({
    timestamp: row.timestamp,
    totalOutages: row.total_outages,
    totalCustomersAffected: row.total_customers_affected,
    pageMode: row.page_mode,
  }));
}

export async function getOutageById(outageId: string): Promise<OutageTracking | null> {
  const pool = getPool();

  const result = await pool.query(
    `SELECT outage_id, first_seen, last_seen, resolved_at, peak_customers, initial_etr, final_etr, cause, latitude, longitude
     FROM outage_tracking WHERE outage_id = $1`,
    [outageId]
  );

  if (result.rows.length === 0) return null;

  const row = result.rows[0];
  return {
    outageId: row.outage_id,
    firstSeen: row.first_seen,
    lastSeen: row.last_seen,
    resolvedAt: row.resolved_at,
    peakCustomers: row.peak_customers,
    initialEtr: row.initial_etr,
    finalEtr: row.final_etr,
    cause: row.cause,
    latitude: row.latitude,
    longitude: row.longitude,
  };
}

export async function getAggregateStats(): Promise<{
  totalSnapshotsRecorded: number;
  avgResolutionMinutes: number | null;
  mostCommonCause: string | null;
  peakOutages: number;
  peakCustomersAffected: number;
}> {
  const pool = getPool();

  const countResult = await pool.query('SELECT COUNT(*) FROM snapshots');
  const totalSnapshotsRecorded = parseInt(countResult.rows[0].count, 10) || 0;

  const avgResult = await pool.query(
    `SELECT AVG(EXTRACT(EPOCH FROM (resolved_at - first_seen)) / 60) as avg_minutes
     FROM outage_tracking WHERE resolved_at IS NOT NULL`
  );
  const avgResolutionMinutes = avgResult.rows[0].avg_minutes
    ? parseFloat(avgResult.rows[0].avg_minutes)
    : null;

  const causeResult = await pool.query(
    `SELECT cause, COUNT(*) as cnt FROM outage_tracking WHERE cause IS NOT NULL
     GROUP BY cause ORDER BY cnt DESC LIMIT 1`
  );
  const mostCommonCause = causeResult.rows[0]?.cause || null;

  const peakResult = await pool.query(
    'SELECT MAX(total_outages) as peak_outages, MAX(total_customers_affected) as peak_customers FROM snapshots'
  );
  const peakOutages = peakResult.rows[0]?.peak_outages || 0;
  const peakCustomersAffected = peakResult.rows[0]?.peak_customers || 0;

  return {
    totalSnapshotsRecorded,
    avgResolutionMinutes,
    mostCommonCause,
    peakOutages,
    peakCustomersAffected,
  };
}
