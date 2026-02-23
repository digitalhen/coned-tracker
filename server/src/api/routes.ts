import { Router } from 'express';
import { getLatestSnapshot, getHistory, getOutageById, getAggregateStats } from '../db/queries.js';
import { getLastSnapshot } from '../scraper/poller.js';

export const router = Router();

// Latest snapshot (live data from poller, falls back to DB)
router.get('/api/current', async (_req, res) => {
  const live = getLastSnapshot();
  if (live) {
    return res.json({
      summary: live.summary,
      outages: live.outages,
      alerts: live.alerts,
    });
  }

  const stored = await getLatestSnapshot();
  if (stored) {
    return res.json({
      summary: stored.summary,
      outages: stored.outages,
      alerts: [],
    });
  }

  res.json({ summary: null, outages: [], alerts: [] });
});

// Historical summary data for charts
router.get('/api/history', async (req, res) => {
  const hours = parseInt(req.query.hours as string, 10) || 24;
  const clamped = Math.min(Math.max(hours, 1), 720); // 1h to 30d
  const history = await getHistory(clamped);
  res.json(history);
});

// Single outage lifecycle
router.get('/api/outage/:id', async (req, res) => {
  const tracking = await getOutageById(req.params.id);
  if (!tracking) {
    return res.status(404).json({ error: 'Outage not found' });
  }
  res.json(tracking);
});

// Filterable list of current outages
router.get('/api/outages', async (_req, res) => {
  const live = getLastSnapshot();
  let snapshot: { outages: any[] } | null = live;
  if (!snapshot) {
    snapshot = await getLatestSnapshot();
  }

  if (!snapshot) {
    return res.json([]);
  }

  let outages = snapshot.outages;

  const cause = _req.query.cause as string | undefined;
  const status = _req.query.status as string | undefined;
  const minCustomers = parseInt(_req.query.minCustomers as string, 10);

  if (cause) {
    outages = outages.filter((o: any) => o.cause === cause);
  }
  if (status) {
    outages = outages.filter((o: any) => o.crewStatus === status);
  }
  if (!isNaN(minCustomers)) {
    outages = outages.filter((o: any) => o.customersAffected >= minCustomers);
  }

  res.json(outages);
});

// Aggregate statistics
router.get('/api/stats', async (_req, res) => {
  const stats = await getAggregateStats();
  res.json(stats);
});

// Health check
router.get('/api/health', (_req, res) => {
  const live = getLastSnapshot();
  res.json({
    status: 'ok',
    lastUpdate: live?.summary?.timestamp ?? null,
    directory: live?.summary?.directory ?? null,
  });
});
