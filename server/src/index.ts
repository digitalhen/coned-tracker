import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from './config.js';
import { initDatabase, startAutoSave, saveDatabase, stopAutoSave } from './db/database.js';
import { router } from './api/routes.js';
import { setupWebSocket } from './api/websocket.js';
import { startPolling, stopPolling } from './scraper/poller.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  // Initialize database
  console.log('[Server] Initializing database...');
  await initDatabase();
  startAutoSave();

  // Create Express app
  const app = express();
  const httpServer = createServer(app);

  // CORS
  app.use(cors({
    origin: ['http://localhost:3000', 'http://localhost:5173'],
    credentials: true,
  }));

  app.use(express.json());

  // API routes
  app.use(router);

  // Serve static React build in production
  const clientDist = path.join(__dirname, '../../client/dist');
  app.use(express.static(clientDist));
  app.get('*', (_req, res, next) => {
    // Only serve index.html for non-API routes
    if (_req.path.startsWith('/api/')) return next();
    res.sendFile('index.html', { root: clientDist }, (err) => {
      if (err) next(); // File doesn't exist yet during dev
    });
  });

  // WebSocket
  const io = new Server(httpServer, {
    cors: {
      origin: ['http://localhost:3000', 'http://localhost:5173'],
      methods: ['GET', 'POST'],
    },
  });

  setupWebSocket(io);

  // Start polling ConEd
  startPolling();

  // Start server
  httpServer.listen(config.port, () => {
    console.log(`[Server] Running on http://localhost:${config.port}`);
  });

  // Graceful shutdown
  const shutdown = () => {
    console.log('[Server] Shutting down...');
    stopPolling();
    stopAutoSave();
    saveDatabase();
    httpServer.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[Server] Fatal error:', err);
  process.exit(1);
});
