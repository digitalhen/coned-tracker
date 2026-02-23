import type { Summary, Outage, Alert, HistoryPoint, OutageTracking, AggregateStats } from '../types/outage';

const BASE = '/api';

async function fetchJSON<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) {
    throw new Error(`API error: ${res.status} ${res.statusText}`);
  }
  return res.json();
}

export async function fetchCurrent(): Promise<{
  summary: Summary | null;
  outages: Outage[];
  alerts: Alert[];
}> {
  return fetchJSON('/current');
}

export async function fetchHistory(hours = 24): Promise<HistoryPoint[]> {
  return fetchJSON(`/history?hours=${hours}`);
}

export async function fetchOutage(id: string): Promise<OutageTracking> {
  return fetchJSON(`/outage/${encodeURIComponent(id)}`);
}

export async function fetchStats(): Promise<AggregateStats> {
  return fetchJSON('/stats');
}

export async function fetchHealth(): Promise<{
  status: string;
  lastUpdate: string | null;
  directory: string | null;
}> {
  return fetchJSON('/health');
}
