import type { Server } from 'node:http';
import mongoose from 'mongoose';
import { loadEnv } from './config/env.js';
import { connectDatabase } from './config/db.js';
import { createApp } from './app.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

/**
 * Graceful shutdown (audit m8): on SIGTERM/SIGINT — Railway redeploys,
 * VPS service stops, Ctrl+C — stop accepting new connections, let
 * in-flight requests drain via server.close, then close the MongoDB
 * pool and exit 0. A hard 10 s deadline (unref'd so it never keeps a
 * clean process alive) forces exit if a connection hangs.
 */
export function registerGracefulShutdown(server: Server): void {
  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`Received ${signal}; shutting down gracefully`);

    const forceExit = setTimeout(() => {
      console.error('Graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExit.unref();

    server.close(() => {
      void mongoose
        .disconnect()
        .catch(() => undefined)
        .finally(() => {
          clearTimeout(forceExit);
          process.exit(0);
        });
    });
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

async function startServer(): Promise<void> {
  const env = loadEnv();
  await connectDatabase(env.mongoUri);

  const app = createApp({
    clientUrl: env.clientUrl,
    jwtSecret: env.jwtSecret,
    allowedEmailDomains: env.allowedEmailDomains,
    photoTokenSecret: env.photoTokenSecret,
  });
  const server = app.listen(env.port, () => {
    console.log(`Server listening on port ${env.port}`);
  });
  registerGracefulShutdown(server);
}

startServer().catch((err: unknown) => {
  console.error('Failed to start server:', err instanceof Error ? err.message : err);
  process.exit(1);
});
