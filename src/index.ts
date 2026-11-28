import { config } from './config.ts';
import { migrate } from './db.ts';
import { createApp, onUpdate } from './web/app.ts';

async function main() {
  await migrate();
  const app = createApp();
  app.listen(config.port, () => console.log(`[web] listening on :${config.port}`));
  if (config.poller) {
    const { startPoller, bus } = await import('./ingest/poller.ts');
    bus.on('update', onUpdate);
    if (config.alerts) {
      const { startAlerts } = await import('./alerts/alerts.ts');
      startAlerts(bus);
    }
    startPoller();
    const { startWeather } = await import('./ingest/weather.ts');
    startWeather();
    const { startLayers } = await import('./ingest/layers.ts');
    startLayers();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
