import { create } from 'zustand';
import type { Outage, Summary, Alert, DashboardStats } from '../types/outage';

interface Filters {
  causes: string[];
  statuses: string[];
  problems: string[];
  minCustomers: number;
}

interface OutageStore {
  // Current data
  summary: Summary | null;
  outages: Outage[];
  previousOutages: Outage[];
  alerts: Alert[];
  lastUpdated: Date | null;
  directory: string | null;

  // Filters
  filters: Filters;

  // Connection
  connected: boolean;

  // Selected outage (for map highlight)
  selectedOutageId: string | null;

  // Actions
  setSummary: (s: Summary) => void;
  setOutages: (o: Outage[]) => void;
  setAlerts: (a: Alert[]) => void;
  setConnected: (c: boolean) => void;
  setFilters: (f: Partial<Filters>) => void;
  setSelectedOutageId: (id: string | null) => void;
  applyUpdate: (data: {
    summary: Summary;
    outages: Outage[];
    alerts: Alert[];
  }) => void;
}

export const useOutageStore = create<OutageStore>((set) => ({
  summary: null,
  outages: [],
  previousOutages: [],
  alerts: [],
  lastUpdated: null,
  directory: null,
  filters: {
    causes: [],
    statuses: [],
    problems: [],
    minCustomers: 0,
  },
  connected: false,
  selectedOutageId: null,

  setSummary: (summary) => set({ summary }),
  setOutages: (outages) => set((state) => ({
    previousOutages: state.outages,
    outages,
  })),
  setAlerts: (alerts) => set({ alerts }),
  setConnected: (connected) => set({ connected }),
  setFilters: (f) => set((state) => ({
    filters: { ...state.filters, ...f },
  })),
  setSelectedOutageId: (selectedOutageId) => set({ selectedOutageId }),
  applyUpdate: (data) => set((state) => ({
    previousOutages: state.outages,
    summary: data.summary,
    outages: data.outages,
    alerts: data.alerts,
    lastUpdated: new Date(),
    directory: data.summary.directory,
  })),
}));

// Derived selectors
export function useFilteredOutages(): Outage[] {
  const { outages, filters } = useOutageStore();

  return outages.filter((o) => {
    if (filters.causes.length > 0 && !filters.causes.includes(o.cause ?? '')) {
      return false;
    }
    if (filters.statuses.length > 0 && !filters.statuses.includes(o.crewStatus ?? '')) {
      return false;
    }
    if (filters.problems.length > 0 && !filters.problems.includes(o.reportedProblem ?? '')) {
      return false;
    }
    if (o.customersAffected < filters.minCustomers) {
      return false;
    }
    return true;
  });
}

export function useDashboardStats(): DashboardStats {
  const outages = useOutageStore((s) => s.outages);

  const crewsDispatched = outages.filter((o) => o.crewStatus === 'DSP').length;

  const causeCounts: Record<string, number> = {};
  const statusCounts: Record<string, number> = {};
  const problemCounts: Record<string, number> = {};

  for (const o of outages) {
    const cause = o.cause ?? 'Unknown';
    causeCounts[cause] = (causeCounts[cause] || 0) + 1;

    const status = o.crewStatus ?? 'Unknown';
    statusCounts[status] = (statusCounts[status] || 0) + 1;

    const problem = o.reportedProblem ?? 'Unknown';
    problemCounts[problem] = (problemCounts[problem] || 0) + 1;
  }

  return { crewsDispatched, causeCounts, statusCounts, problemCounts };
}

export function useOutageDelta(): { outagesDelta: number; customersDelta: number } {
  const { summary, previousOutages, outages } = useOutageStore();

  if (!summary || previousOutages.length === 0) {
    return { outagesDelta: 0, customersDelta: 0 };
  }

  const prevTotal = previousOutages.reduce((sum, o) => sum + o.customersAffected, 0);
  const currTotal = outages.reduce((sum, o) => sum + o.customersAffected, 0);

  return {
    outagesDelta: outages.length - previousOutages.length,
    customersDelta: currTotal - prevTotal,
  };
}
