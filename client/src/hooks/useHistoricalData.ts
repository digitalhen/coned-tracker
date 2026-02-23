import { useState, useEffect, useCallback } from 'react';
import { fetchHistory } from '../lib/api';
import type { HistoryPoint } from '../types/outage';

export function useHistoricalData(hours = 24) {
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(() => {
    setLoading(true);
    fetchHistory(hours)
      .then(setHistory)
      .catch((err) => console.error('Failed to fetch history:', err))
      .finally(() => setLoading(false));
  }, [hours]);

  useEffect(() => {
    refresh();

    // Refresh every 5 minutes
    const interval = setInterval(refresh, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [refresh]);

  return { history, loading, refresh };
}
