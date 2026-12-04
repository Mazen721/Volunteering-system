import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDatabase } from '../src/config/db.js';
import type { AppEnv } from '../src/config/env.js';
import { loadEnv } from '../src/config/env.js';
import { FACULTIES } from '../src/constants/enums.js';
import { Application } from '../src/models/Application.js';
import { Opportunity } from '../src/models/Opportunity.js';
import type { OpportunityLean } from '../src/models/Opportunity.js';
import { Settings } from '../src/models/Settings.js';
import { User } from '../src/models/User.js';
import { Volunteer } from '../src/models/Volunteer.js';
import type { TestServer } from './helpers.js';
import { apiJson, buildTestDbUri, startTestServer } from './helpers.js';

const TEST_DB_NAME = 'volunteer_hours_test_phase29';
const FACULTY_A = FACULTIES[0];

interface TokenResult {
  token: string;
  expiresAt: string;
}

function minutesFromNow(minutes: number): Date {
  return new Date(Date.now() + minutes * 60 * 1000);
}

// m7: issuing a check-in token rotates the opportunity's nonce — a state
// mutation that used to ride on an unrated-limited GET. It is a POST with
// a per-user rate limiter now.
describe('Phase 29 — m7 check-in token is a rate-limited POST', () => {
  let env: AppEnv;
  let apiServer: TestServer;
  let limitedServer: TestServer;
  let adminToken: string;
  let opportunity: OpportunityLean;

  before(async () => {
    env = loadEnv();
    await connectDatabase(buildTestDbUri(env.mongoUri, TEST_DB_NAME));
    assert.equal(mongoose.connection.name, TEST_DB_NAME);
    await mongoose.connection.dropDatabase();
    await Promise.all([
      User.init(),
      Volunteer.init(),
      Opportunity.init(),
      Application.init(),
      Settings.init(),
    ]);

    const app = createApp({ clientUrl: env.clientUrl, jwtSecret: env.jwtSecret });
    apiServer = await startTestServer(app);
    const limitedApp = createApp({
      clientUrl: env.clientUrl,
      jwtSecret: env.jwtSecret,
      rateLimit: { checkInToken: { limit: 2, windowMs: 60 * 1000 } },
    });
    limitedServer = await startTestServer(limitedApp);
  });

  after(async () => {
    if (apiServer) {
      await apiServer.close();
    }
    if (limitedServer) {
      await limitedServer.close();
    }
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === TEST_DB_NAME) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Volunteer.deleteMany({}),
      Opportunity.deleteMany({}),
      Application.deleteMany({}),
      Settings.deleteMany({}),
    ]);
    const passwordHash = await bcrypt.hash('Password123!', 10);
    const admin = await User.create({
      email: 'admin@mnu.edu.eg',
      passwordHash,
      fullName: 'مسؤول النظام',
      role: 'admin',
      status: 'active',
      faculty: null,
      volunteer: null,
    });
    adminToken = jwt.sign({ sub: admin._id.toString(), role: 'admin' }, env.jwtSecret, {
      expiresIn: '1h',
    });
    const created = await Opportunity.create({
      title: 'فعالية جارية لاختبار رمز الحضور',
      description: 'وصف تفصيلي لفعالية جارية مخصصة لاختبارات طريقة طلب رمز الحضور',
      requirements: '',
      fields: ['medical'],
      activityType: 'قافلة',
      location: { name: 'المركز الطبي الجامعي', address: 'جامعة المنصورة الأهلية' },
      startAt: minutesFromNow(-30),
      endAt: minutesFromNow(120),
      registrationDeadline: minutesFromNow(-60),
      hours: 3,
      contactName: 'د. مسؤول الحضور',
      contactPhone: '01000000000',
      contactEmail: 'live@mnu.edu.eg',
      faculty: FACULTY_A,
      slots: { student: 10, academic: 0, admin: 0 },
      acceptedCounts: { student: 0, academic: 0, admin: 0 },
      approvalMode: 'auto',
      status: 'published',
      createdBy: admin._id,
    });
    opportunity = created.toObject<OpportunityLean>();
  });

  it('get_is_no_longer_routed_and_post_issues_a_token', async () => {
    const url = `/api/opportunities/${opportunity._id.toString()}/checkin-token`;

    const get = await apiJson<unknown>(apiServer.baseUrl, url, adminToken);
    assert.equal(get.status, 404);

    const post = await apiJson<TokenResult>(apiServer.baseUrl, url, adminToken, {
      method: 'POST',
    });
    assert.equal(post.status, 200);
    assert.ok(post.body.token.length > 10);
    assert.ok(post.body.expiresAt);
  });

  it('token_issuance_is_rate_limited_per_user', async () => {
    const url = `/api/opportunities/${opportunity._id.toString()}/checkin-token`;
    const first = await apiJson<TokenResult>(limitedServer.baseUrl, url, adminToken, {
      method: 'POST',
    });
    const second = await apiJson<TokenResult>(limitedServer.baseUrl, url, adminToken, {
      method: 'POST',
    });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);

    const third = await apiJson<{ message: string }>(limitedServer.baseUrl, url, adminToken, {
      method: 'POST',
    });
    assert.equal(third.status, 429);
    assert.match(third.body.message, /رمز الحضور/);
  });
});
