/**
 * Migration script: reads the existing SQLite database (via sql.js)
 * and inserts all data into the PostgreSQL database.
 *
 * Usage: DATABASE_URL=postgres://... npx tsx src/db/migrate-sqlite-to-pg.ts
 */
import initSqlJs from 'sql.js';
import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SQLITE_PATH = process.argv[2] || path.resolve(__dirname, '../../server/data/outages.sqlite');
const DATABASE_URL = process.env.DATABASE_URL;

if (!DATABASE_URL) {
  console.error('DATABASE_URL environment variable is required');
  process.exit(1);
}

if (!fs.existsSync(SQLITE_PATH)) {
  console.error(`SQLite file not found: ${SQLITE_PATH}`);
  process.exit(1);
}

async function migrate() {
  console.log(`[Migrate] Reading SQLite from: ${SQLITE_PATH}`);
  console.log(`[Migrate] Writing to PostgreSQL: ${DATABASE_URL!.replace(/\/\/.*@/, '//<redacted>@')}`);

  // Open SQLite
  const SQL = await initSqlJs();
  const buffer = fs.readFileSync(SQLITE_PATH);
  const sqlite = new SQL.Database(buffer);

  // Connect to Postgres
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  const client = await pool.connect();

  try {
    // Create schema
    const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf-8');
    await client.query(schema);
    console.log('[Migrate] Schema created');

    // Migrate snapshots
    const snapshots = sqlite.exec('SELECT id, directory, timestamp, total_customers_affected, total_customers_served, total_outages, page_mode, raw_json FROM snapshots ORDER BY id');
    if (snapshots.length > 0) {
      const idMap = new Map<number, number>(); // old sqlite id -> new pg id

      for (const row of snapshots[0].values) {
        const [oldId, directory, timestamp, custAffected, custServed, totalOutages, pageMode, rawJson] = row;

        const result = await client.query(
          `INSERT INTO snapshots (directory, timestamp, total_customers_affected, total_customers_served, total_outages, page_mode, raw_json)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (directory) DO NOTHING
           RETURNING id`,
          [directory, timestamp, custAffected, custServed, totalOutages, pageMode, rawJson]
        );

        if (result.rows.length > 0) {
          idMap.set(oldId as number, result.rows[0].id);
        }
      }
      console.log(`[Migrate] Migrated ${idMap.size} snapshots`);

      // Migrate outages
      const outages = sqlite.exec('SELECT snapshot_id, outage_id, tile_id, is_cluster, customers_affected, num_outages_in_cluster, cause, reported_problem, crew_status, etr, latitude, longitude, polygon_encoded FROM outages ORDER BY id');
      let outageCount = 0;
      if (outages.length > 0) {
        for (const row of outages[0].values) {
          const [snapshotId, ...rest] = row;
          const newSnapshotId = idMap.get(snapshotId as number);
          if (!newSnapshotId) continue;

          await client.query(
            `INSERT INTO outages (snapshot_id, outage_id, tile_id, is_cluster, customers_affected, num_outages_in_cluster, cause, reported_problem, crew_status, etr, latitude, longitude, polygon_encoded)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
             ON CONFLICT (snapshot_id, outage_id) DO NOTHING`,
            [newSnapshotId, ...rest]
          );
          outageCount++;
        }
      }
      console.log(`[Migrate] Migrated ${outageCount} outage records`);
    } else {
      console.log('[Migrate] No snapshots found in SQLite');
    }

    // Migrate outage_tracking
    const tracking = sqlite.exec('SELECT outage_id, first_seen, last_seen, resolved_at, peak_customers, initial_etr, final_etr, cause, latitude, longitude FROM outage_tracking');
    let trackingCount = 0;
    if (tracking.length > 0) {
      for (const row of tracking[0].values) {
        await client.query(
          `INSERT INTO outage_tracking (outage_id, first_seen, last_seen, resolved_at, peak_customers, initial_etr, final_etr, cause, latitude, longitude)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT (outage_id) DO NOTHING`,
          row
        );
        trackingCount++;
      }
    }
    console.log(`[Migrate] Migrated ${trackingCount} outage tracking records`);

    console.log('[Migrate] Migration complete!');
  } finally {
    client.release();
    await pool.end();
    sqlite.close();
  }
}

migrate().catch((err) => {
  console.error('[Migrate] Fatal error:', err);
  process.exit(1);
});
