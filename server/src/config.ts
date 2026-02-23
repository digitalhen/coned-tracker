import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const config = {
  conedBaseUrl: process.env.CONED_BASE_URL || 'https://outagemap.coned.com',
  pollIntervalMs: parseInt(process.env.POLL_INTERVAL_MS || '60000', 10),
  maxConcurrentTileRequests: parseInt(process.env.MAX_CONCURRENT_TILE_REQUESTS || '10', 10),
  tileRequestDelayMs: parseInt(process.env.TILE_REQUEST_DELAY_MS || '100', 10),
  dbPath: path.resolve(__dirname, '..', process.env.DB_PATH || '../server/data/outages.sqlite'),
  port: parseInt(process.env.PORT || '3001', 10),
} as const;

export const CONED_HEADERS = {
  'Referer': 'https://outagemap.coned.com/external/default.html',
  'User-Agent': 'Mozilla/5.0 (compatible; ConEdDashboard/1.0)',
} as const;

export const TILE_ROOT_PREFIXES = [
  '0320101100', '0320101101', '0320101102', '0320101103',
  '0320101110', '0320101111', '0320101112', '0320101113',
  '0320101120', '0320101121', '0320101122', '0320101123',
  '0320101130', '0320101131', '0320101132', '0320101133',
];

export const MAX_TILE_DEPTH = 6; // root prefix (10 chars) + 6 = 16 max chars
