import type { Server } from 'socket.io';
import { onSnapshot, getLastSnapshot } from '../scraper/poller.js';
import type { Snapshot, Outage } from '../scraper/types.js';

export function setupWebSocket(io: Server): void {
  io.on('connection', (socket) => {
    console.log(`[WS] Client connected: ${socket.id}`);

    // Send current state immediately on connect
    const current = getLastSnapshot();
    if (current) {
      socket.emit('outage:update', {
        summary: current.summary,
        outages: current.outages,
        alerts: current.alerts,
        timestamp: current.summary.timestamp,
        directory: current.summary.directory,
      });
    }

    socket.emit('connection:status', {
      connected: true,
      lastUpdate: current?.summary?.timestamp ?? null,
    });

    socket.on('disconnect', () => {
      console.log(`[WS] Client disconnected: ${socket.id}`);
    });
  });

  // Listen for new snapshots from the poller
  onSnapshot((snapshot: Snapshot, tracking) => {
    // Broadcast full update to all clients
    io.emit('outage:update', {
      summary: snapshot.summary,
      outages: snapshot.outages,
      alerts: snapshot.alerts,
      timestamp: snapshot.summary.timestamp,
      directory: snapshot.summary.directory,
    });

    // Send individual notifications for new outages
    for (const outage of tracking.newOutages) {
      io.emit('outage:new', { outage });
    }

    // Send notifications for resolved outages
    for (const outageId of tracking.resolvedIds) {
      io.emit('outage:resolved', { outageId });
    }

    // Send notifications for changed outages
    for (const { outage, changes } of tracking.changedOutages) {
      io.emit('outage:changed', { outage, changes });
    }

    // Connection status update
    io.emit('connection:status', {
      connected: true,
      lastUpdate: snapshot.summary.timestamp,
    });
  });
}
