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

export interface Alert {
  title: string;
  text: string;
  type: string;
}

export interface HistoryPoint {
  timestamp: string;
  totalOutages: number;
  totalCustomersAffected: number;
  pageMode: string;
}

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

export interface AggregateStats {
  totalSnapshotsRecorded: number;
  avgResolutionMinutes: number | null;
  mostCommonCause: string | null;
  peakOutages: number;
  peakCustomersAffected: number;
}

export interface DashboardStats {
  crewsDispatched: number;
  causeCounts: Record<string, number>;
  statusCounts: Record<string, number>;
  problemCounts: Record<string, number>;
}

export type PageMode = 'BLUESKY' | 'STORM';
