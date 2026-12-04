import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDatabase } from '../src/config/db.js';
import type { AppEnv } from '../src/config/env.js';
import { loadEnv } from '../src/config/env.js';
import type { Faculty, UserRole } from '../src/constants/enums.js';
import { FACULTIES } from '../src/constants/enums.js';
import { Notification } from '../src/models/Notification.js';
import { Opportunity } from '../src/models/Opportunity.js';
import type { OpportunityLean } from '../src/models/Opportunity.js';
import { PartnershipRequest } from '../src/models/PartnershipRequest.js';
import type { PartnershipRequestLean } from '../src/models/PartnershipRequest.js';
import { User } from '../src/models/User.js';
import type { UserLean } from '../src/models/User.js';
import { seedPartnershipRequests } from '../src/seed/extendedDemoSeed.js';
import type { TestServer } from './helpers.js';
import { apiJson, buildTestDbUri, readJson, startTestServer } from './helpers.js';

const TEST_DB_NAME = 'volunteer_hours_test_partnership';
const FACULTY_A = FACULTIES[0];

interface AccountResult {
  id: string;
  token: string;
  user: mongoose.Types.ObjectId;
}

async function createAccount(options: {
  email: string;
  role: UserRole;
  faculty: Faculty | null;
}): Promise<AccountResult> {
  const passwordHash = await bcrypt.hash('Password123!', 10);
  const doc = await User.create({
    email: options.email,
    passwordHash,
    fullName: `حساب ${options.role}`,
    role: options.role,
    status: 'active',
    faculty: options.faculty,
    volunteer: null,
  });
  return {
    id: doc._id.toString(),
    token: jwt.sign({ sub: doc._id.toString(), role: options.role }, loadEnv().jwtSecret, {
      expiresIn: '1h',
    }),
    user: doc._id,
  };
}

const VALID_SUBMISSION = {
  orgName: 'جمعية نور الخير الخيرية',
  orgType: 'charity',
  contactName: 'محمد السيد حسن',
  phone: '01001234567',
  email: 'info@nour-elkheir.org',
  activityTitle: 'قافلة طبية شاملة لقرى الدقهلية',
  activityDescription:
    'قافلة طبية مجانية تستهدف قرى مركز ميت غمر، تشمل كشف باطنة وأطفال وقياس ضغط وسكر وتوعية صحية.',
  location: 'قرى مركز ميت غمر — محافظة الدقهلية',
  proposedDate: '2027-01-15',
  volunteersNeeded: 40,
  supportTypes: ['volunteers', 'logistics'],
  notes: 'يفضل أن يكون المتطوعون من طلاب الكليات الطبية إن أمكن.',
};

async function postPublic(
  baseUrl: string,
  payload: Record<string, unknown>
): Promise<{ status: number; body: { message?: string } }> {
  const response = await fetch(`${baseUrl}/api/partnership-requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return { status: response.status, body: await readJson(response) };
}

describe('Partnership requests («طلبات الشراكة»)', () => {
  let env: AppEnv;
  let apiServer: TestServer;
  let admin: AccountResult;

  before(async () => {
    env = loadEnv();
    await connectDatabase(buildTestDbUri(env.mongoUri, TEST_DB_NAME));
    assert.equal(mongoose.connection.name, TEST_DB_NAME);
    await mongoose.connection.dropDatabase();
    await Promise.all([
      User.init(),
      Opportunity.init(),
      Notification.init(),
      PartnershipRequest.init(),
    ]);
    // The whole suite submits from one loopback IP, so the production
    // anti-spam cap (5/hour) is raised here; the dedicated rate-limit test
    // below builds its own app with a cap of 2.
    const app = createApp({
      clientUrl: env.clientUrl,
      jwtSecret: env.jwtSecret,
      rateLimit: { partnershipSubmit: { limit: 1000 } },
    });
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
    await Promise.all([
      User.deleteMany({}),
      Opportunity.deleteMany({}),
      Notification.deleteMany({}),
      PartnershipRequest.deleteMany({}),
    ]);
    admin = await createAccount({ email: 'admin@mnu.edu.eg', role: 'admin', faculty: null });
  });

  it('public_post_happy_path_stores_request_and_notifies_admins', async () => {
    const secondAdmin = await createAccount({
      email: 'admin2@mnu.edu.eg',
      role: 'admin',
      faculty: null,
    });
    void secondAdmin;

    const res = await postPublic(apiServer.baseUrl, VALID_SUBMISSION);
    assert.equal(res.status, 201);
    assert.equal(res.body.message, 'تم استلام طلبك بنجاح');

    const stored = await PartnershipRequest.find({}).lean<PartnershipRequestLean[]>();
    assert.equal(stored.length, 1);
    const request = stored[0];
    assert.equal(request.orgName, VALID_SUBMISSION.orgName);
    assert.equal(request.orgType, 'charity');
    assert.equal(request.status, 'new');
    assert.equal(request.volunteersNeeded, 40);
    assert.deepEqual(request.supportTypes, ['volunteers', 'logistics']);
    assert.equal(request.internalNotes, '');
    assert.equal(request.convertedOpportunityId, null);

    // Every admin (both accounts) got exactly one in-app notification.
    const notifications = await Notification.find({ type: 'partnership_request' }).lean();
    assert.equal(notifications.length, 2);
    const recipients = notifications.map((n) => n.user.toString()).sort();
    assert.deepEqual(recipients, [admin.id, secondAdmin.id].sort());
    for (const notification of notifications) {
      assert.equal(notification.title, `طلب شراكة جديد من ${VALID_SUBMISSION.orgName}`);
      assert.equal(notification.link, '/partnership-requests');
      assert.equal(notification.read, false);
    }
  });

  it('public_post_without_optional_fields_still_succeeds', async () => {
    const { email: _email, volunteersNeeded: _needed, notes: _notes, ...requiredOnly } =
      VALID_SUBMISSION;
    const res = await postPublic(apiServer.baseUrl, requiredOnly);
    assert.equal(res.status, 201);
    const stored = await PartnershipRequest.findOne({}).lean<PartnershipRequestLean>();
    assert.equal(stored?.email, '');
    assert.equal(stored?.volunteersNeeded, null);
    assert.equal(stored?.notes, '');
  });

  it('public_post_validation_failures_return_400_and_store_nothing', async () => {
    const cases: Record<string, unknown>[] = [
      { ...VALID_SUBMISSION, orgName: '' },
      { ...VALID_SUBMISSION, orgType: 'embassy' },
      { ...VALID_SUBMISSION, contactName: 'أ' },
      { ...VALID_SUBMISSION, phone: '012345' },
      { ...VALID_SUBMISSION, phone: '02001234567' },
      { ...VALID_SUBMISSION, email: 'not-an-email' },
      { ...VALID_SUBMISSION, activityTitle: 'قص' },
      { ...VALID_SUBMISSION, activityDescription: 'قصير' },
      { ...VALID_SUBMISSION, location: '' },
      { ...VALID_SUBMISSION, proposedDate: 'not-a-date' },
      { ...VALID_SUBMISSION, volunteersNeeded: 0 },
      { ...VALID_SUBMISSION, volunteersNeeded: 2.5 },
      { ...VALID_SUBMISSION, supportTypes: [] },
      { ...VALID_SUBMISSION, supportTypes: ['money'] },
    ];
    for (const payload of cases) {
      const res = await postPublic(apiServer.baseUrl, payload);
      assert.equal(res.status, 400, JSON.stringify(payload));
    }
    assert.equal(await PartnershipRequest.countDocuments({}), 0);
    assert.equal(await Notification.countDocuments({}), 0);
  });

  it('public_post_honeypot_returns_fake_success_and_stores_nothing', async () => {
    const res = await postPublic(apiServer.baseUrl, {
      ...VALID_SUBMISSION,
      website: 'http://spam.example.com',
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.message, 'تم استلام طلبك بنجاح');
    assert.equal(await PartnershipRequest.countDocuments({}), 0);
    assert.equal(await Notification.countDocuments({}), 0);
  });

  it('public_post_rate_limit_blocks_after_the_configured_cap', async () => {
    const limitedApp = createApp({
      clientUrl: env.clientUrl,
      jwtSecret: env.jwtSecret,
      rateLimit: { partnershipSubmit: { limit: 2, windowMs: 60_000 } },
    });
    const limitedServer = await startTestServer(limitedApp);
    try {
      const first = await postPublic(limitedServer.baseUrl, VALID_SUBMISSION);
      const second = await postPublic(limitedServer.baseUrl, {
        ...VALID_SUBMISSION,
        activityTitle: 'نشاط تطوعي ثانٍ مختلف',
      });
      const third = await postPublic(limitedServer.baseUrl, {
        ...VALID_SUBMISSION,
        activityTitle: 'نشاط تطوعي ثالث مختلف',
      });
      assert.equal(first.status, 201);
      assert.equal(second.status, 201);
      assert.equal(third.status, 429);
      assert.equal(await PartnershipRequest.countDocuments({}), 2);
    } finally {
      await limitedServer.close();
    }
  });

  it('admin_endpoints_deny_deans_students_and_guests', async () => {
    const created = await postPublic(apiServer.baseUrl, VALID_SUBMISSION);
    assert.equal(created.status, 201);
    const stored = await PartnershipRequest.findOne({}).lean<PartnershipRequestLean>();
    const id = stored!._id.toString();

    const dean = await createAccount({ email: 'dean@mnu.edu.eg', role: 'dean', faculty: FACULTY_A });
    const student = await createAccount({
      email: 'student@mnu.edu.eg',
      role: 'student',
      faculty: FACULTY_A,
    });

    for (const token of [dean.token, student.token]) {
      const list = await apiJson(apiServer.baseUrl, '/api/partnership-requests', token);
      assert.equal(list.status, 403);
      const detail = await apiJson(apiServer.baseUrl, `/api/partnership-requests/${id}`, token);
      assert.equal(detail.status, 403);
      const patch = await apiJson(apiServer.baseUrl, `/api/partnership-requests/${id}`, token, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'contacted' }),
      });
      assert.equal(patch.status, 403);
      const convert = await apiJson(
        apiServer.baseUrl,
        `/api/partnership-requests/${id}/convert`,
        token,
        { method: 'POST' }
      );
      assert.equal(convert.status, 403);
      const remove = await apiJson(apiServer.baseUrl, `/api/partnership-requests/${id}`, token, {
        method: 'DELETE',
      });
      assert.equal(remove.status, 403);
    }

    const guest = await fetch(`${apiServer.baseUrl}/api/partnership-requests`);
    assert.equal(guest.status, 401);
  });

  it('admin_list_filters_by_status_and_sorts_newest_first', async () => {
    await postPublic(apiServer.baseUrl, VALID_SUBMISSION);
    await postPublic(apiServer.baseUrl, {
      ...VALID_SUBMISSION,
      orgName: 'شركة الدلتا للصناعات الدوائية',
      activityTitle: 'حملة تشجير وتجميل مداخل مدينة المنصورة',
    });
    const second = await PartnershipRequest.findOne({
      orgName: 'شركة الدلتا للصناعات الدوائية',
    }).lean<PartnershipRequestLean>();
    await PartnershipRequest.updateOne(
      { _id: second!._id },
      { $set: { status: 'contacted' } }
    );

    const all = await apiJson<{ requests: PartnershipRequestLean[]; total: number }>(
      apiServer.baseUrl,
      '/api/partnership-requests',
      admin.token
    );
    assert.equal(all.status, 200);
    assert.equal(all.body.total, 2);
    assert.equal(all.body.requests[0].orgName, 'شركة الدلتا للصناعات الدوائية');

    const onlyNew = await apiJson<{ requests: PartnershipRequestLean[]; total: number }>(
      apiServer.baseUrl,
      '/api/partnership-requests?status=new',
      admin.token
    );
    assert.equal(onlyNew.body.total, 1);
    assert.equal(onlyNew.body.requests[0].status, 'new');

    const invalid = await apiJson(apiServer.baseUrl, '/api/partnership-requests?status=nope', admin.token);
    assert.equal(invalid.status, 400);
  });

  it('admin_patch_updates_status_and_internal_notes_only', async () => {
    await postPublic(apiServer.baseUrl, VALID_SUBMISSION);
    const stored = await PartnershipRequest.findOne({}).lean<PartnershipRequestLean>();
    const id = stored!._id.toString();

    const patched = await apiJson<{ request: PartnershipRequestLean }>(
      apiServer.baseUrl,
      `/api/partnership-requests/${id}`,
      admin.token,
      {
        method: 'PATCH',
        body: JSON.stringify({ status: 'contacted', internalNotes: 'تم الاتصال بالمسؤول هاتفياً.' }),
      }
    );
    assert.equal(patched.status, 200);
    assert.equal(patched.body.request.status, 'contacted');
    assert.equal(patched.body.request.internalNotes, 'تم الاتصال بالمسؤول هاتفياً.');
    assert.equal(patched.body.request.orgName, VALID_SUBMISSION.orgName);

    const badStatus = await apiJson(apiServer.baseUrl, `/api/partnership-requests/${id}`, admin.token, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'archived' }),
    });
    assert.equal(badStatus.status, 400);

    const empty = await apiJson(apiServer.baseUrl, `/api/partnership-requests/${id}`, admin.token, {
      method: 'PATCH',
      body: JSON.stringify({}),
    });
    assert.equal(empty.status, 400);

    const missing = await apiJson(
      apiServer.baseUrl,
      `/api/partnership-requests/${new mongoose.Types.ObjectId().toString()}`,
      admin.token,
      { method: 'PATCH', body: JSON.stringify({ status: 'accepted' }) }
    );
    assert.equal(missing.status, 404);
  });

  it('admin_delete_removes_the_request', async () => {
    await postPublic(apiServer.baseUrl, VALID_SUBMISSION);
    const stored = await PartnershipRequest.findOne({}).lean<PartnershipRequestLean>();
    const id = stored!._id.toString();

    const removed = await apiJson(apiServer.baseUrl, `/api/partnership-requests/${id}`, admin.token, {
      method: 'DELETE',
    });
    assert.equal(removed.status, 200);
    assert.equal(await PartnershipRequest.countDocuments({}), 0);

    const detail = await apiJson(apiServer.baseUrl, `/api/partnership-requests/${id}`, admin.token);
    assert.equal(detail.status, 404);
  });

  it('convert_creates_a_prefilled_draft_and_is_idempotent_guarded', async () => {
    await postPublic(apiServer.baseUrl, VALID_SUBMISSION);
    const stored = await PartnershipRequest.findOne({}).lean<PartnershipRequestLean>();
    const id = stored!._id.toString();

    const converted = await apiJson<{ request: PartnershipRequestLean; opportunityId: string }>(
      apiServer.baseUrl,
      `/api/partnership-requests/${id}/convert`,
      admin.token,
      { method: 'POST' }
    );
    assert.equal(converted.status, 201);
    assert.equal(converted.body.request.status, 'accepted');
    assert.equal(converted.body.request.convertedOpportunityId?.toString(), converted.body.opportunityId);

    const opportunity = await Opportunity.findById(
      converted.body.opportunityId
    ).lean<OpportunityLean>();
    assert.ok(opportunity);
    assert.equal(opportunity.status, 'draft');
    assert.equal(opportunity.title, VALID_SUBMISSION.activityTitle);
    assert.equal(opportunity.description, VALID_SUBMISSION.activityDescription);
    assert.equal(opportunity.location.name, VALID_SUBMISSION.location);
    assert.equal(opportunity.slots.student, VALID_SUBMISSION.volunteersNeeded);
    assert.equal(opportunity.slots.academic, 0);
    assert.equal(opportunity.slots.admin, 0);
    assert.equal(opportunity.contactName, VALID_SUBMISSION.contactName);
    assert.equal(opportunity.contactPhone, VALID_SUBMISSION.phone);
    assert.equal(opportunity.contactEmail, VALID_SUBMISSION.email);
    assert.equal(opportunity.createdBy.toString(), admin.id);
    // Start is 10:00 Cairo on the proposed date; duration is three hours.
    const cairoParts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Africa/Cairo',
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(opportunity.startAt);
    const read = (type: string) => cairoParts.find((part) => part.type === type)?.value;
    assert.equal(read('year'), '2027');
    assert.equal(read('month'), '01');
    assert.equal(read('day'), '15');
    assert.equal(read('hour'), '10');
    assert.equal(read('minute'), '00');
    assert.equal(opportunity.endAt.getTime() - opportunity.startAt.getTime(), 3 * 3_600_000);
    assert.equal(opportunity.hours, 3);

    const second = await apiJson(apiServer.baseUrl, `/api/partnership-requests/${id}/convert`, admin.token, {
      method: 'POST',
    });
    assert.equal(second.status, 409);
    assert.equal(await Opportunity.countDocuments({}), 1);
  });

  it('seed_partnership_requests_is_idempotent_and_pre_converts_one_sample', async () => {
    const adminUser = await User.findById(admin.user).lean<UserLean>();
    assert.ok(adminUser);

    await seedPartnershipRequests(adminUser, Date.now());
    await seedPartnershipRequests(adminUser, Date.now());

    const requests = await PartnershipRequest.find({}).lean<PartnershipRequestLean[]>();
    assert.equal(requests.length, 5);
    const statuses = new Set(requests.map((request) => request.status));
    assert.ok(statuses.has('new'));
    assert.ok(statuses.has('contacted'));
    assert.ok(statuses.has('accepted'));
    assert.ok(statuses.has('rejected'));
    const orgTypes = new Set(requests.map((request) => request.orgType));
    assert.ok(orgTypes.has('charity'));
    assert.ok(orgTypes.has('company'));
    assert.ok(orgTypes.has('initiative'));
    assert.ok(orgTypes.has('government'));

    const converted = requests.find((request) => request.convertedOpportunityId);
    assert.ok(converted);
    assert.equal(converted.status, 'accepted');
    const draft = await Opportunity.findById(converted.convertedOpportunityId).lean<OpportunityLean>();
    assert.ok(draft);
    assert.equal(draft.status, 'draft');
    assert.equal(draft.title, converted.activityTitle);
    assert.equal(draft.createdBy.toString(), admin.id);
    // Exactly one seeded draft despite the double seed run.
    assert.equal(await Opportunity.countDocuments({ title: converted.activityTitle }), 1);
  });
});
