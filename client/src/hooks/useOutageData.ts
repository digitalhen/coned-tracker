import { useEffect } from 'react';
import { useOutageStore } from '../store/outageStore';
import { fetchCurrent } from '../lib/api';
import { getSocket } from '../lib/socket';

export function useOutageData() {
  const applyUpdate = useOutageStore((s) => s.applyUpdate);
  const setConnected = useOutageStore((s) => s.setConnected);

  useEffect(() => {
    // 1. Fetch initial state via REST
    fetchCurrent()
      .then((data) => {
        if (data.summary) {
          applyUpdate({
            summary: data.summary,
            outages: data.outages,
            alerts: data.alerts,
          });
        }
      })
      .catch((err) => console.error('Failed to fetch initial data:', err));

    // 2. Connect WebSocket for live updates
    const socket = getSocket();

    socket.on('connect', () => {
      setConnected(true);
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('outage:update', (data) => {
      applyUpdate({
        summary: data.summary,
        outages: data.outages,
        alerts: data.alerts,
      });
    });

    return () => {
      socket.off('connect');
      socket.off('disconnect');
      socket.off('outage:update');
    };
  }, [applyUpdate, setConnected]);
}
