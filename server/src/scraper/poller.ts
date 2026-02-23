import fetch from 'node-fetch';
import { config, CONED_HEADERS } from '../config.js';
import { crawlAllTiles } from './tileCrawler.js';
import { insertSnapshot, insertOutages, updateOutageTracking } from '../db/queries.js';
import type {
  MetadataResponse,
  DataResponse,
  AlertMetadataResponse,
  AlertsResponse,
  Snapshot,
  Summary,
  Alert,
  Outage,
} from './types.js';

type SnapshotListener = (snapshot: Snapshot, tracking: {
  newOutages: Outage[];
  resolvedIds: string[];
  changedOutages: Array<{ outage: Outage; changes: string[] }>;
}) => void;

let lastDirectory: string | null = null;
let lastSnapshot: Snapshot | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
const listeners: SnapshotListener[] = [];

const headers = CONED_HEADERS as Record<string, string>;

async function fetchJson<T>(path: string): Promise<T | null> {
  try {
    const url = `${config.conedBaseUrl}${path}`;
    const res = await fetch(url, { headers });
    if (!res.ok) {
      console.error(`[Poller] ${path}: HTTP ${res.status}`);
      return null;
    }
    return (await res.json()) as T;
  } catch (err) {
    console.error(`[Poller] ${path}: fetch error`, err);
    return null;
  }
}

async function fetchMetadata(): Promise<string | null> {
  const data = await fetchJson<MetadataResponse>(
    '/resources/data/external/interval_generation_data/metadata.json'
  );
  return data?.directory ?? null;
}

async function fetchSummary(directory: string): Promise<Summary | null> {
  const data = await fetchJson<DataResponse>(
    `/resources/data/external/interval_generation_data/${directory}/data.json`
  );
  if (!data?.summaryFileData) return null;

  const s = data.summaryFileData;
  return {
    directory,
    timestamp: s.date_generated,
    totalCustomersAffected: s.total_cust_a?.val ?? 0,
    totalCustomersServed: s.total_cust_s ?? 0,
    totalOutages: s.total_outages ?? 0,
    pageMode: s.page_mode?.mode ?? 'BLUESKY',
  };
}

async function fetchAlerts(): Promise<Alert[]> {
  const meta = await fetchJson<AlertMetadataResponse>(
    '/resources/data/external/alerts/metadata.json'
  );
  if (!meta?.directory) return [];

  const data = await fetchJson<AlertsResponse>(
    `/resources/data/external/alerts/${meta.directory}/alerts.json`
  );
  return data?.alerts ?? [];
}

async function poll(): Promise<void> {
  console.log('[Poller] Polling for updates...');

  const directory = await fetchMetadata();
  if (!directory) {
    console.log('[Poller] Failed to fetch metadata');
    return;
  }

  if (directory === lastDirectory) {
    console.log('[Poller] No new data (same directory)');
    return;
  }

  console.log(`[Poller] New directory: ${directory}`);

  // Fetch summary, outage tiles, and alerts in parallel
  const [summary, outages, alerts] = await Promise.all([
    fetchSummary(directory),
    crawlAllTiles(directory),
    fetchAlerts(),
  ]);

  if (!summary) {
    console.error('[Poller] Failed to fetch summary data');
    return;
  }

  // Store in database
  const snapshotId = await insertSnapshot(summary, JSON.stringify(summary));
  await insertOutages(snapshotId, outages);

  // Track outage lifecycle
  const tracking = await updateOutageTracking(outages, summary.timestamp);

  // Update state
  lastDirectory = directory;
  const snapshot: Snapshot = { summary, outages, alerts };
  lastSnapshot = snapshot;

  console.log(
    `[Poller] Snapshot stored: ${summary.totalOutages} outages, ` +
    `${summary.totalCustomersAffected} customers affected, ` +
    `${tracking.newOutages.length} new, ${tracking.resolvedIds.length} resolved`
  );

  // Notify listeners
  for (const listener of listeners) {
    try {
      listener(snapshot, tracking);
    } catch (err) {
      console.error('[Poller] Listener error', err);
    }
  }
}

export function onSnapshot(listener: SnapshotListener): () => void {
  listeners.push(listener);
  return () => {
    const idx = listeners.indexOf(listener);
    if (idx >= 0) listeners.splice(idx, 1);
  };
}

export function getLastSnapshot(): Snapshot | null {
  return lastSnapshot;
}

export function startPolling(): void {
  if (pollTimer) return;

  // Initial poll immediately
  poll().catch(err => console.error('[Poller] Initial poll error', err));

  // Then poll at interval
  pollTimer = setInterval(() => {
    poll().catch(err => console.error('[Poller] Poll error', err));
  }, config.pollIntervalMs);

  console.log(`[Poller] Started polling every ${config.pollIntervalMs}ms`);
}

export function stopPolling(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
    console.log('[Poller] Stopped polling');
  }
}
