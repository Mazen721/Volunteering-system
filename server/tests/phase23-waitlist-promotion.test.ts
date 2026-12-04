import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDatabase } from '../src/config/db.js';
import type { AppEnv } from '../src/config/env.js';
import { loadEnv } from '../src/config/env.js';
import type {
  ApprovalMode,
  Faculty,
  UserRole,
  VolunteerCategory,
} from '../src/constants/enums.js';
import { FACULTIES } from '../src/constants/enums.js';
import { Application } from '../src/models/Application.js';
import type { ApplicationLean } from '../src/models/Application.js';
import { Notification } from '../src/models/Notification.js';
import { Opportunity } from '../src/models/Opportunity.js';
import type { OpportunityLean } from '../src/models/Opportunity.js';
import { Settings } from '../src/models/Settings.js';
import { User } from '../src/models/User.js';
import { Volunteer } from '../src/models/Volunteer.js';
import type { TestServer } from './helpers.js';
import { apiJson, buildTestDbUri, startTestServer } from './helpers.js';

const TEST_DB_NAME = 'volunteer_hours_test_phase23';
const FACULTY_A = FACULTIES[0];

interface ApplicationResponse {
  application: ApplicationLean;
}

interface AccountResult {
  id: string;
  token: string;
  user: mongoose.HydratedDocument<{
    email: string;
    passwordHash: string;
    fullName: string;
    role: UserRole;
    faculty: Faculty | null;
    status: string;
    volunteer: mongoose.Types.ObjectId | null;
  }>;
}

async function createAccount(options: {
  email: string;
  role: UserRole;
  faculty: Faculty | null;
  volunteer?: mongoose.Types.ObjectId | null;
}): Promise<AccountResult> {
  const passwordHash = await bcrypt.hash('Password123!', 10);
  const doc = await User.create({
    email: options.email,
    passwordHash,
    fullName: `حساب ${options.role}`,
    role: options.role,
    status: 'active',
    faculty: options.faculty,
    volunteer: options.volunteer ?? null,
  });
  return {
    id: doc._id.toString(),
    token: jwt.sign({ sub: doc._id.toString(), role: options.role }, loadEnv().jwtSecret, {
      expiresIn: '1h',
    }),
    user: doc,
  };
}

interface StudentAccount extends AccountResult {
  volunteer: mongoose.HydratedDocument<{
    volunteerId: string;
    fullName: string;
    category: VolunteerCategory;
    faculty: Faculty;
  }>;
}

async function createStudent(options: {
  email: string;
  volunteerId: string;
  faculty: Faculty;
}): Promise<StudentAccount> {
  const volunteer = await Volunteer.create({
    volunteerId: options.volunteerId,
    fullName: `متطوع ${options.volunteerId}`,
    category: 'student',
    faculty: options.faculty,
  });
  const account = await createAccount({
    email: options.email,
    role: 'student',
    faculty: options.faculty,
    volunteer: volunteer._id,
  });
  return { ...account, volunteer };
}

function hoursFromNow(hours: number): Date {
  return new Date(Date.now() + hours * 60 * 60 * 1000);
}

async function seedOpportunity(overrides: {
  createdBy: mongoose.Types.ObjectId;
  approvalMode?: ApprovalMode;
}): Promise<OpportunityLean> {
  const created = await Opportunity.create({
    title: 'فرصة اختبار الترقية من الانتظار',
    description: 'وصف تفصيلي لفرصة مخصصة لاختبارات ترقية قائمة الانتظار',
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
    approvalMode: overrides.approvalMode ?? 'auto',
    status: 'published',
    createdBy: overrides.createdBy,
  });
  return created.toObject<OpportunityLean>();
}

describe('Phase 23 — M2 waitlist promotion on staff rejection', () => {
  let env: AppEnv;
  let apiServer: TestServer;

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
      Notification.init(),
      Settings.init(),
    ]);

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
    await Promise.all([
      User.deleteMany({}),
      Volunteer.deleteMany({}),
      Opportunity.deleteMany({}),
      Application.deleteMany({}),
      Notification.deleteMany({}),
      Settings.deleteMany({}),
    ]);
  });

  async function applyFor(token: string, opportunityId: string) {
    return apiJson<ApplicationResponse>(
      apiServer.baseUrl,
      `/api/opportunities/${opportunityId}/apply`,
      token,
      { method: 'POST', body: JSON.stringify({ note: '' }) }
    );
  }

  async function decide(token: string, applicationId: string, status: string) {
    return apiJson<ApplicationResponse>(
      apiServer.baseUrl,
      `/api/applications/${applicationId}`,
      token,
      { method: 'PATCH', body: JSON.stringify({ status }) }
    );
  }

  it('rejecting_an_accepted_applicant_promotes_next_waitlisted_and_notifies', async () => {
    const admin = await createAccount({ email: 'admin@mnu.edu.eg', role: 'admin', faculty: null });
    const opportunity = await seedOpportunity({ createdBy: admin.user._id });

    const first = await createStudent({
      email: 'first@mnu.edu.eg',
      volunteerId: 'P-101',
      faculty: FACULTY_A,
    });
    const second = await createStudent({
      email: 'second@mnu.edu.eg',
      volunteerId: 'P-102',
      faculty: FACULTY_A,
    });
    const third = await createStudent({
      email: 'third@mnu.edu.eg',
      volunteerId: 'P-103',
      faculty: FACULTY_A,
    });

    const firstApply = await applyFor(first.token, opportunity._id.toString());
    const secondApply = await applyFor(second.token, opportunity._id.toString());
    const thirdApply = await applyFor(third.token, opportunity._id.toString());
    assert.equal(firstApply.body.application.status, 'accepted');
    assert.equal(secondApply.body.application.status, 'waitlisted');
    assert.equal(thirdApply.body.application.status, 'waitlisted');

    const rejection = await decide(admin.token, firstApply.body.application._id.toString(), 'rejected');
    assert.equal(rejection.status, 200);
    assert.equal(rejection.body.application.status, 'rejected');

    const secondAfter = await Application.findById(secondApply.body.application._id).lean<ApplicationLean>();
    const thirdAfter = await Application.findById(thirdApply.body.application._id).lean<ApplicationLean>();
    assert.equal(secondAfter?.status, 'accepted');
    assert.equal(thirdAfter?.status, 'waitlisted');

    const stored = await Opportunity.findById(opportunity._id).lean<OpportunityLean>();
    assert.equal(stored?.acceptedCounts.student, 1);
    const acceptedCount = await Application.countDocuments({
      opportunity: opportunity._id,
      status: 'accepted',
    });
    assert.equal(acceptedCount, stored?.acceptedCounts.student);

    const notifications = await Notification.find({ user: second.user._id }).lean();
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0]?.type, 'waitlist_promoted');
    assert.equal(notifications[0]?.opportunity?.toString(), opportunity._id.toString());
  });

  it('rejecting_a_pending_applicant_promotes_nobody', async () => {
    const admin = await createAccount({ email: 'admin@mnu.edu.eg', role: 'admin', faculty: null });
    const opportunity = await seedOpportunity({ createdBy: admin.user._id, approvalMode: 'manual' });

    const first = await createStudent({
      email: 'first@mnu.edu.eg',
      volunteerId: 'P-201',
      faculty: FACULTY_A,
    });
    const second = await createStudent({
      email: 'second@mnu.edu.eg',
      volunteerId: 'P-202',
      faculty: FACULTY_A,
    });

    const firstApply = await applyFor(first.token, opportunity._id.toString());
    const secondApply = await applyFor(second.token, opportunity._id.toString());
    assert.equal(firstApply.body.application.status, 'pending');
    assert.equal(secondApply.body.application.status, 'pending');

    // Staff waitlist the second applicant, then reject the pending first one:
    // no accepted seat was ever held, so nothing may be promoted.
    const waitlist = await decide(admin.token, secondApply.body.application._id.toString(), 'waitlisted');
    assert.equal(waitlist.status, 200);
    const rejection = await decide(admin.token, firstApply.body.application._id.toString(), 'rejected');
    assert.equal(rejection.status, 200);

    const secondAfter = await Application.findById(secondApply.body.application._id).lean<ApplicationLean>();
    assert.equal(secondAfter?.status, 'waitlisted');
    const stored = await Opportunity.findById(opportunity._id).lean<OpportunityLean>();
    assert.equal(stored?.acceptedCounts.student, 0);
    assert.equal(await Notification.countDocuments({ type: 'waitlist_promoted' }), 0);
  });

  it('rejecting_an_accepted_applicant_with_empty_waitlist_just_frees_the_seat', async () => {
    const admin = await createAccount({ email: 'admin@mnu.edu.eg', role: 'admin', faculty: null });
    const opportunity = await seedOpportunity({ createdBy: admin.user._id });

    const only = await createStudent({
      email: 'only@mnu.edu.eg',
      volunteerId: 'P-301',
      faculty: FACULTY_A,
    });
    const applied = await applyFor(only.token, opportunity._id.toString());
    assert.equal(applied.body.application.status, 'accepted');

    const rejection = await decide(admin.token, applied.body.application._id.toString(), 'rejected');
    assert.equal(rejection.status, 200);

    const stored = await Opportunity.findById(opportunity._id).lean<OpportunityLean>();
    assert.equal(stored?.acceptedCounts.student, 0);
    assert.equal(
      await Application.countDocuments({ opportunity: opportunity._id, status: 'accepted' }),
      0
    );
    assert.equal(await Notification.countDocuments({ type: 'waitlist_promoted' }), 0);
  });

  it('manual_mode_rejection_does_not_auto_promote', async () => {
    const admin = await createAccount({ email: 'admin@mnu.edu.eg', role: 'admin', faculty: null });
    const opportunity = await seedOpportunity({ createdBy: admin.user._id, approvalMode: 'manual' });

    const first = await createStudent({
      email: 'first@mnu.edu.eg',
      volunteerId: 'P-401',
      faculty: FACULTY_A,
    });
    const second = await createStudent({
      email: 'second@mnu.edu.eg',
      volunteerId: 'P-402',
      faculty: FACULTY_A,
    });

    const firstApply = await applyFor(first.token, opportunity._id.toString());
    const secondApply = await applyFor(second.token, opportunity._id.toString());
    const acceptFirst = await decide(admin.token, firstApply.body.application._id.toString(), 'accepted');
    assert.equal(acceptFirst.status, 200);
    const waitlistSecond = await decide(
      admin.token,
      secondApply.body.application._id.toString(),
      'waitlisted'
    );
    assert.equal(waitlistSecond.status, 200);

    const rejection = await decide(admin.token, firstApply.body.application._id.toString(), 'rejected');
    assert.equal(rejection.status, 200);

    // Manual mode leaves queue management to staff: the seat frees but the
    // waitlisted applicant is NOT promoted automatically.
    const secondAfter = await Application.findById(secondApply.body.application._id).lean<ApplicationLean>();
    assert.equal(secondAfter?.status, 'waitlisted');
    const stored = await Opportunity.findById(opportunity._id).lean<OpportunityLean>();
    assert.equal(stored?.acceptedCounts.student, 0);
    assert.equal(await Notification.countDocuments({ type: 'waitlist_promoted' }), 0);
  });
});
