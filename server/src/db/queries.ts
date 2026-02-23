import { getDatabase, saveDatabase } from './database.js';
import type { Outage, Summary, OutageTracking } from '../scraper/types.js';

// ── Snapshot Queries ──

export function insertSnapshot(summary: Summary, rawJson: string): number {
  const db = getDatabase();
  db.run(
    `INSERT OR IGNORE INTO snapshots (directory, timestamp, total_customers_affected, total_customers_served, total_outages, page_mode, raw_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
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

  const result = db.exec('SELECT last_insert_rowid() as id');
  const id = result[0]?.values[0]?.[0] as number;

  // If IGNORE triggered (duplicate directory), find existing
  if (id === 0) {
    const existing = db.exec(
      `SELECT id FROM snapshots WHERE directory = ?`,
      [summary.directory]
    );
    return existing[0]?.values[0]?.[0] as number;
  }

  return id;
}

export function insertOutages(snapshotId: number, outages: Outage[]): void {
  const db = getDatabase();
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO outages (snapshot_id, outage_id, tile_id, is_cluster, customers_affected, num_outages_in_cluster, cause, reported_problem, crew_status, etr, latitude, longitude, polygon_encoded)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const o of outages) {
    stmt.run([
      snapshotId,
      o.outageId,
      o.tileId,
      o.isCluster ? 1 : 0,
      o.customersAffected,
      o.numOutagesInCluster,
      o.cause,
      o.reportedProblem,
      o.crewStatus,
      o.etr,
      o.latitude,
      o.longitude,
      o.polygonEncoded,
    ]);
  }

  stmt.free();
  saveDatabase();
}

// ── Outage Tracking ──

export function updateOutageTracking(outages: Outage[], timestamp: string): {
  newOutages: Outage[];
  resolvedIds: string[];
  changedOutages: Array<{ outage: Outage; changes: string[] }>;
} {
  const db = getDatabase();
  const newOutages: Outage[] = [];
  const changedOutages: Array<{ outage: Outage; changes: string[] }> = [];
  const currentIds = new Set(outages.map(o => o.outageId));

  // Update or insert each outage
  for (const outage of outages) {
    const existing = db.exec(
      `SELECT outage_id, peak_customers, initial_etr, cause FROM outage_tracking WHERE outage_id = ?`,
      [outage.outageId]
    );

    if (existing.length === 0 || existing[0].values.length === 0) {
      // New outage
      db.run(
        `INSERT INTO outage_tracking (outage_id, first_seen, last_seen, peak_customers, initial_etr, final_etr, cause, latitude, longitude)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      const row = existing[0].values[0];
      const peakCustomers = row[1] as number;
      const changes: string[] = [];

      // Check for changes (compare with tracking data)
      if (outage.customersAffected > peakCustomers) {
        changes.push('customers_increased');
      }

      if (changes.length > 0) {
        changedOutages.push({ outage, changes });
      }

      // Update tracking
      db.run(
        `UPDATE outage_tracking SET
           last_seen = ?,
           peak_customers = MAX(peak_customers, ?),
           final_etr = ?,
           cause = COALESCE(?, cause),
           resolved_at = NULL
         WHERE outage_id = ?`,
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

  // Find resolved outages (were active, no longer in current set)
  const activeResult = db.exec(
    `SELECT outage_id FROM outage_tracking WHERE resolved_at IS NULL`
  );
  const resolvedIds: string[] = [];
  if (activeResult.length > 0) {
    for (const row of activeResult[0].values) {
      const id = row[0] as string;
      if (!currentIds.has(id)) {
        db.run(
          `UPDATE outage_tracking SET resolved_at = ? WHERE outage_id = ?`,
          [timestamp, id]
        );
        resolvedIds.push(id);
      }
    }
  }

  saveDatabase();
  return { newOutages, resolvedIds, changedOutages };
}

// ── Query Functions ──

export function getLatestSnapshot(): { summary: Summary; outages: Outage[] } | null {
  const db = getDatabase();

  const snapResult = db.exec(
    `SELECT id, directory, timestamp, total_customers_affected, total_customers_served, total_outages, page_mode
     FROM snapshots ORDER BY id DESC LIMIT 1`
  );

  if (snapResult.length === 0 || snapResult[0].values.length === 0) return null;

  const row = snapResult[0].values[0];
  const snapshotId = row[0] as number;

  const summary: Summary = {
    directory: row[1] as string,
    timestamp: row[2] as string,
    totalCustomersAffected: row[3] as number,
    totalCustomersServed: row[4] as number,
    totalOutages: row[5] as number,
    pageMode: row[6] as 'BLUESKY' | 'STORM',
  };

  const outageResult = db.exec(
    `SELECT outage_id, tile_id, is_cluster, customers_affected, num_outages_in_cluster, cause, reported_problem, crew_status, etr, latitude, longitude, polygon_encoded
     FROM outages WHERE snapshot_id = ?`,
    [snapshotId]
  );

  const outages: Outage[] = [];
  if (outageResult.length > 0) {
    for (const row of outageResult[0].values) {
      outages.push({
        outageId: row[0] as string,
        tileId: row[1] as string,
        isCluster: Boolean(row[2]),
        customersAffected: row[3] as number,
        numOutagesInCluster: row[4] as number | null,
        cause: row[5] as string | null,
        reportedProblem: row[6] as string | null,
        crewStatus: row[7] as string | null,
        etr: row[8] as string | null,
        latitude: row[9] as number | null,
        longitude: row[10] as number | null,
        polygonEncoded: row[11] as string | null,
      });
    }
  }

  return { summary, outages };
}

export function getHistory(hours: number): Array<{
  timestamp: string;
  totalOutages: number;
  totalCustomersAffected: number;
  pageMode: string;
}> {
  const db = getDatabase();
  const cutoff = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

  const result = db.exec(
    `SELECT timestamp, total_outages, total_customers_affected, page_mode
     FROM snapshots WHERE timestamp >= ? ORDER BY timestamp ASC`,
    [cutoff]
  );

  if (result.length === 0) return [];

  return result[0].values.map((row: any[]) => ({
    timestamp: row[0] as string,
    totalOutages: row[1] as number,
    totalCustomersAffected: row[2] as number,
    pageMode: row[3] as string,
  }));
}

export function getOutageById(outageId: string): OutageTracking | null {
  const db = getDatabase();

  const result = db.exec(
    `SELECT outage_id, first_seen, last_seen, resolved_at, peak_customers, initial_etr, final_etr, cause, latitude, longitude
     FROM outage_tracking WHERE outage_id = ?`,
    [outageId]
  );

  if (result.length === 0 || result[0].values.length === 0) return null;

  const row = result[0].values[0];
  return {
    outageId: row[0] as string,
    firstSeen: row[1] as string,
    lastSeen: row[2] as string,
    resolvedAt: row[3] as string | null,
    peakCustomers: row[4] as number,
    initialEtr: row[5] as string | null,
    finalEtr: row[6] as string | null,
    cause: row[7] as string | null,
    latitude: row[8] as number | null,
    longitude: row[9] as number | null,
  };
}

export function getAggregateStats(): {
  totalSnapshotsRecorded: number;
  avgResolutionMinutes: number | null;
  mostCommonCause: string | null;
  peakOutages: number;
  peakCustomersAffected: number;
} {
  const db = getDatabase();

  const countResult = db.exec('SELECT COUNT(*) FROM snapshots');
  const totalSnapshotsRecorded = (countResult[0]?.values[0]?.[0] as number) || 0;

  // Average resolution time for resolved outages
  const avgResult = db.exec(
    `SELECT AVG((julianday(resolved_at) - julianday(first_seen)) * 24 * 60) as avg_minutes
     FROM outage_tracking WHERE resolved_at IS NOT NULL`
  );
  const avgResolutionMinutes = avgResult[0]?.values[0]?.[0] as number | null;

  // Most common cause
  const causeResult = db.exec(
    `SELECT cause, COUNT(*) as cnt FROM outage_tracking WHERE cause IS NOT NULL
     GROUP BY cause ORDER BY cnt DESC LIMIT 1`
  );
  const mostCommonCause = (causeResult[0]?.values[0]?.[0] as string) || null;

  // Peak values
  const peakResult = db.exec(
    `SELECT MAX(total_outages), MAX(total_customers_affected) FROM snapshots`
  );
  const peakOutages = (peakResult[0]?.values[0]?.[0] as number) || 0;
  const peakCustomersAffected = (peakResult[0]?.values[0]?.[1] as number) || 0;

  return {
    totalSnapshotsRecorded,
    avgResolutionMinutes,
    mostCommonCause,
    peakOutages,
    peakCustomersAffected,
  };
}
