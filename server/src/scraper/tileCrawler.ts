import fetch from 'node-fetch';
import pLimit from 'p-limit';
import { config, CONED_HEADERS, TILE_ROOT_PREFIXES, MAX_TILE_DEPTH } from '../config.js';
import { decodePoint, decodeArea } from './polylineDecode.js';
import type { Outage, RawOutageRecord, TileResponse } from './types.js';

const limit = pLimit(config.maxConcurrentTileRequests);

function parseOutage(record: RawOutageRecord, tileId: string): Outage {
  const point = record.geom?.p?.[0] ? decodePoint(record.geom.p[0]) : null;
  const area = record.geom?.a?.[0] || null;

  return {
    outageId: record.id,
    tileId,
    isCluster: record.desc.cluster,
    customersAffected: record.desc.cust_a?.val ?? 0,
    numOutagesInCluster: record.desc.n_out ?? null,
    cause: record.desc.cause ?? null,
    reportedProblem: record.desc.reported_problem ?? null,
    crewStatus: record.desc.crew_status ?? null,
    etr: record.desc.etr ?? null,
    latitude: point ? point[0] : null,
    longitude: point ? point[1] : null,
    polygonEncoded: area,
  };
}

async function fetchTile(directory: string, tileId: string): Promise<RawOutageRecord[] | null> {
  const url = `${config.conedBaseUrl}/resources/data/external/interval_generation_data/${directory}/outages/${tileId}.json`;

  try {
    const res = await fetch(url, { headers: CONED_HEADERS as Record<string, string> });

    if (res.status === 403) {
      // No outages in this tile — this is normal
      return null;
    }

    if (!res.ok) {
      console.error(`Tile ${tileId}: HTTP ${res.status}`);
      return null;
    }

    const data = (await res.json()) as TileResponse;
    return data.file_data || [];
  } catch (err) {
    console.error(`Tile ${tileId}: fetch error`, err);
    return null;
  }
}

async function crawlTile(
  directory: string,
  tileId: string,
  depth: number
): Promise<Outage[]> {
  if (depth > MAX_TILE_DEPTH) return [];

  const records = await limit(() => fetchTile(directory, tileId));

  if (records === null) return []; // 403 or error

  const outages = records.map(r => parseOutage(r, tileId));

  // If we have clusters and haven't hit max depth, try children for finer data
  const hasClusters = outages.some(o => o.isCluster);
  if (hasClusters && depth < MAX_TILE_DEPTH) {
    const children = await Promise.all([
      crawlTile(directory, tileId + '0', depth + 1),
      crawlTile(directory, tileId + '1', depth + 1),
      crawlTile(directory, tileId + '2', depth + 1),
      crawlTile(directory, tileId + '3', depth + 1),
    ]);

    const childOutages = children.flat();
    if (childOutages.length > 0) {
      // Prefer finer-grained data — return children + non-cluster outages from this level
      const nonCluster = outages.filter(o => !o.isCluster);
      return [...childOutages, ...nonCluster];
    }
  }

  return outages;
}

/**
 * Crawl all tiles for a given directory and return deduplicated outages.
 */
export async function crawlAllTiles(directory: string): Promise<Outage[]> {
  console.log(`[TileCrawler] Starting crawl for directory: ${directory}`);
  const startTime = Date.now();

  const allResults = await Promise.all(
    TILE_ROOT_PREFIXES.map(prefix => crawlTile(directory, prefix, 0))
  );

  const allOutages = allResults.flat();

  // Deduplicate by outageId — prefer the version from the deepest tile (longest tileId)
  const deduped = new Map<string, Outage>();
  for (const outage of allOutages) {
    const existing = deduped.get(outage.outageId);
    if (!existing || outage.tileId.length > existing.tileId.length) {
      deduped.set(outage.outageId, outage);
    }
  }

  const result = Array.from(deduped.values());
  const elapsed = Date.now() - startTime;
  console.log(`[TileCrawler] Found ${result.length} unique outages in ${elapsed}ms`);

  return result;
}
