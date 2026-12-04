import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDatabase } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import type { TestServer } from './helpers.js';
import { buildTestDbUri, readJson, startTestServer } from './helpers.js';

const TEST_DB_NAME = 'volunteer_hours_test_phase26';

interface HealthBody {
  status: string;
  db: string;
}

// M6: /api/health must reflect the real database state. This file walks
// the endpoint through both states in one process: first with no Mongoose
// connection at all (503 degraded), then after connecting (200 ok).
describe('Phase 26 — M6 health endpoint probes MongoDB', () => {
  let apiServer: TestServer;

  after(async () => {
    if (apiServer) {
      await apiServer.close();
    }
    if (mongoose.connection.readyState === 1) {
      await mongoose.disconnect();
    }
  });

  it('answers_503_degraded_before_any_database_connection', async () => {
    assert.equal(mongoose.connection.readyState, 0);
    const env = loadEnv();
    const app = createApp({ clientUrl: env.clientUrl, jwtSecret: env.jwtSecret });
    apiServer = await startTestServer(app);

    const response = await fetch(`${apiServer.baseUrl}/api/health`);
    const body = await readJson<HealthBody>(response);
    assert.equal(response.status, 503);
    assert.deepEqual(body, { status: 'degraded', db: 'down' });
  });

  it('answers_200_ok_once_mongodb_is_connected_and_pinging', async () => {
    const env = loadEnv();
    await connectDatabase(buildTestDbUri(env.mongoUri, TEST_DB_NAME));
    assert.equal(mongoose.connection.readyState, 1);

    const response = await fetch(`${apiServer.baseUrl}/api/health`);
    const body = await readJson<HealthBody>(response);
    assert.equal(response.status, 200);
    assert.deepEqual(body, { status: 'ok', db: 'ok' });
  });
});
