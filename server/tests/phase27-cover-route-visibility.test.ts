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
import type { OpportunityStatus } from '../src/constants/enums.js';
import { Opportunity } from '../src/models/Opportunity.js';
import type { OpportunityLean } from '../src/models/Opportunity.js';
import { Settings } from '../src/models/Settings.js';
import { User } from '../src/models/User.js';
import type { OpportunityListResult } from '../src/services/opportunity.service.js';
import type { TestServer } from './helpers.js';
import { apiJson, buildTestDbUri, startTestServer } from './helpers.js';

const TEST_DB_NAME = 'volunteer_hours_test_phase27';
const FACULTY_A = FACULTIES[0];

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const COVER_DATA_URL = `data:image/png;base64,${PNG_BYTES.toString('base64')}`;

function hoursFromNow(hours: number): Date {
  return new Date(Date.now() + hours * 60 * 60 * 1000);
}

async function seedOpportunityWithCover(
  createdBy: mongoose.Types.ObjectId,
  status: OpportunityStatus
): Promise<OpportunityLean> {
  const created = await Opportunity.create({
    title: `فرصة بغلاف — ${status}`,
    description: 'وصف تفصيلي لفرصة مخصصة لاختبارات ظهور الغلاف العام',
    requirements: '',
    fields: ['medical'],
    activityType: 'قافلة',
    location: { name: 'مركز خدمة المجتمع', address: 'جامعة المنصورة الأهلية' },
    startAt: hoursFromNow(48),
    endAt: hoursFromNow(50),
    registrationDeadline: hoursFromNow(24),
    hours: 5,
    contactName: 'د. مسؤول الفرصة',
    contactPhone: '01000000000',
    contactEmail: 'opportunity@mnu.edu.eg',
    faculty: FACULTY_A,
    slots: { student: 1, academic: 0, admin: 0 },
    acceptedCounts: { student: 0, academic: 0, admin: 0 },
    approvalMode: 'auto',
    status,
    customCover: COVER_DATA_URL,
    createdBy,
  });
  return created.toObject<OpportunityLean>();
}

// m2: the unauthenticated cover route must not serve uploaded photos of
// opportunities that were never made public (draft) or were cancelled.
describe('Phase 27 — m2 public cover route visibility', () => {
  let env: AppEnv;
  let apiServer: TestServer;
  let adminId: mongoose.Types.ObjectId;
  let adminToken: string;

  before(async () => {
    env = loadEnv();
    await connectDatabase(buildTestDbUri(env.mongoUri, TEST_DB_NAME));
    assert.equal(mongoose.connection.name, TEST_DB_NAME);
    await mongoose.connection.dropDatabase();
    await Promise.all([User.init(), Opportunity.init(), Settings.init()]);

    const app = createApp({ clientUrl: env.clientUrl, jwtSecret: env.jwtSecret });
    apiServer = await startTestServer(app);
  });

  after(async () => {
    if (apiServer) {
      await apiServer.close();
    }
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === TEST_DB_NAME) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  beforeEach(async () => {
    await Promise.all([User.deleteMany({}), Opportunity.deleteMany({}), Settings.deleteMany({})]);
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
    adminId = admin._id;
    adminToken = jwt.sign({ sub: admin._id.toString(), role: 'admin' }, env.jwtSecret, {
      expiresIn: '1h',
    });
  });

  it('serves_published_and_completed_covers_but_404s_draft_and_cancelled', async () => {
    const published = await seedOpportunityWithCover(adminId, 'published');
    const completed = await seedOpportunityWithCover(adminId, 'completed');
    const draft = await seedOpportunityWithCover(adminId, 'draft');
    const cancelled = await seedOpportunityWithCover(adminId, 'cancelled');

    for (const visible of [published, completed]) {
      const response = await fetch(
        `${apiServer.baseUrl}/api/opportunities/${visible._id.toString()}/cover`
      );
      assert.equal(response.status, 200, `expected 200 for ${visible.status}`);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG_BYTES);
    }
    for (const hidden of [draft, cancelled]) {
      const response = await fetch(
        `${apiServer.baseUrl}/api/opportunities/${hidden._id.toString()}/cover`
      );
      assert.equal(response.status, 404, `expected 404 for ${hidden.status}`);
    }
  });

  it('staff_list_dto_points_only_publicly_visible_covers_at_the_route', async () => {
    const published = await seedOpportunityWithCover(adminId, 'published');
    const draft = await seedOpportunityWithCover(adminId, 'draft');

    const list = await apiJson<OpportunityListResult>(
      apiServer.baseUrl,
      '/api/opportunities',
      adminToken
    );
    assert.equal(list.status, 200);
    const byId = new Map(
      list.body.opportunities.map((opportunity) => [opportunity._id.toString(), opportunity])
    );
    assert.equal(
      byId.get(published._id.toString())?.customCover,
      `/opportunities/${published._id.toString()}/cover`
    );
    // Draft rows carry no route path, so the client falls back to the
    // preset cover instead of a broken <img>; the detail view still has
    // the real photo for staff.
    assert.equal(byId.get(draft._id.toString())?.customCover, '');
    const details = await apiJson<{ opportunity: { customCover?: string } }>(
      apiServer.baseUrl,
      `/api/opportunities/${draft._id.toString()}`,
      adminToken
    );
    assert.equal(details.status, 200);
    assert.equal(details.body.opportunity.customCover, COVER_DATA_URL);
  });
});
