// ── ConEd API Response Types ──

export interface MetadataResponse {
  directory: string; // e.g. "2026_02_23_01_21_00"
}

export interface SummaryFileData {
  total_cust_a: { val: number };
  total_cust_s: number;
  total_outages: number;
  date_generated: string;
  page_mode: { mode: 'BLUESKY' | 'STORM' };
  premise_enable: boolean;
  crew_enable: boolean;
}

export interface DataResponse {
  fileTitle: string;
  summaryFileData: SummaryFileData;
}

export interface OutageGeometry {
  a?: string[];  // area polygon (encoded polyline)
  p?: string[];  // point (encoded polyline, single lat/lng)
}

export interface OutageDesc {
  cluster: boolean;
  cust_a: { val: number };
  outages: number | null;
  cause?: string;
  reported_problem?: string | null;
  crew_status?: string;
  etr?: string;
  n_out?: number;  // number of outages in cluster
}

export interface RawOutageRecord {
  id: string;
  title: string;
  desc: OutageDesc;
  geom: OutageGeometry;
}

export interface TileResponse {
  file_data: RawOutageRecord[];
}

export interface AlertMetadataResponse {
  directory: string;
}

export interface Alert {
  title: string;
  text: string;
  type: string;
}

export interface AlertsResponse {
  alerts: Alert[];
}

// ── Normalized Types (used internally) ──

export interface Outage {
  outageId: string;
  tileId: string;
  isCluster: boolean;
  customersAffected: number;
  numOutagesInCluster: number | null;
  cause: string | null;
  reportedProblem: string | null;
  crewStatus: string | null;
  etr: string | null;
  latitude: number | null;
  longitude: number | null;
  polygonEncoded: string | null;
}

export interface Summary {
  directory: string;
  timestamp: string;
  totalCustomersAffected: number;
  totalCustomersServed: number;
  totalOutages: number;
  pageMode: 'BLUESKY' | 'STORM';
}

export interface Snapshot {
  summary: Summary;
  outages: Outage[];
  alerts: Alert[];
}

// ── Outage Tracking ──

export interface OutageTracking {
  outageId: string;
  firstSeen: string;
  lastSeen: string;
  resolvedAt: string | null;
  peakCustomers: number;
  initialEtr: string | null;
  finalEtr: string | null;
  cause: string | null;
  latitude: number | null;
  longitude: number | null;
}
