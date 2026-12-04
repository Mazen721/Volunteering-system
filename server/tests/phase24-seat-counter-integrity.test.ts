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
import { CATEGORIES, FACULTIES } from '../src/constants/enums.js';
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

const TEST_DB_NAME = 'volunteer_hours_test_phase24';
const FACULTY_A = FACULTIES[0];

// Failure injection (audit M1): the model's create/findOneAndUpdate are
// temporarily replaced with throwing versions so the apply flow fails AFTER
// it has claimed a seat, with a NON-duplicate error — the exact leak the
// audit found (only duplicate-key failures used to release the claim).
// (Schema hooks can't be used for this: Mongoose only honours hooks
// registered before the model is compiled.)
let failNextApplicationSave = false;
let failNextApplicationReactivation = false;

const originalApplicationCreate = Application.create.bind(Application);
const originalFindOneAndUpdate = Application.findOneAndUpdate.bind(Application);

Application.create = (async (...args: unknown[]) => {
  if (failNextApplicationSave) {
    failNextApplicationSave = false;
    throw new Error('injected save failure after slot claim');
  }
  return (originalApplicationCreate as (...a: unknown[]) => unknown)(...args);
}) as typeof Application.create;

Application.findOneAndUpdate = ((...args: unknown[]) => {
  const update = args[1] as { $set?: Record<string, unknown> } | undefined;
  // The reactivation update is the only findOneAndUpdate whose $set carries
  // a fresh appliedAt (buildApplicationState); other updates never match.
  if (failNextApplicationReactivation && update?.$set && 'appliedAt' in update.$set) {
    failNextApplicationReactivation = false;
    throw new Error('injected reactivation failure after slot claim');
  }
  return (originalFindOneAndUpdate as (...a: unknown[]) => unknown)(...args);
}) as typeof Application.findOneAndUpdate;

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
  studentSlots?: number;
}): Promise<OpportunityLean> {
  const created = await Opportunity.create({
    title: 'فرصة اختبار سلامة عدّادات المقاعد',
    description: 'وصف تفصيلي لفرصة مخصصة لاختبارات سلامة عدّادات المقاعد',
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
    slots: { student: overrides.studentSlots ?? 1, academic: 0, admin: 0 },
    acceptedCounts: { student: 0, academic: 0, admin: 0 },
    approvalMode: overrides.approvalMode ?? 'auto',
    status: 'published',
    createdBy: overrides.createdBy,
  });
  return created.toObject<OpportunityLean>();
}

/** The M1 invariant: stored counters always equal the real accepted counts. */
async function assertCountersConsistent(opportunityId: mongoose.Types.ObjectId): Promise<void> {
  const stored = await Opportunity.findById(opportunityId).lean<OpportunityLean>();
  assert.ok(stored);
  for (const category of CATEGORIES) {
    const actual = await Application.countDocuments({
      opportunity: opportunityId,
      category,
      status: 'accepted',
    });
    assert.equal(
      stored.acceptedCounts[category],
      actual,
      `acceptedCounts.${category} drifted from the real accepted count`
    );
    assert.ok(stored.acceptedCounts[category] >= 0, 'counter went negative');
    assert.ok(
      stored.acceptedCounts[category] <= stored.slots[category],
      'counter exceeded the slot capacity'
    );
  }
}

describe('Phase 24 — M1 seat-counter integrity', () => {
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
    failNextApplicationSave = false;
    failNextApplicationReactivation = false;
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

  it('failed_create_after_claim_restores_the_counter', async () => {
    const admin = await createAccount({ email: 'admin@mnu.edu.eg', role: 'admin', faculty: null });
    const opportunity = await seedOpportunity({ createdBy: admin.user._id });
    const student = await createStudent({
      email: 'student@mnu.edu.eg',
      volunteerId: 'C-101',
      faculty: FACULTY_A,
    });

    failNextApplicationSave = true;
    const failed = await applyFor(student.token, opportunity._id.toString());
    assert.equal(failed.status, 500);

    // The claim was rolled back: no phantom seat, no application document.
    const stored = await Opportunity.findById(opportunity._id).lean<OpportunityLean>();
    assert.equal(stored?.acceptedCounts.student, 0);
    assert.equal(await Application.countDocuments({ opportunity: opportunity._id }), 0);

    // And the seat is genuinely usable again.
    const retry = await applyFor(student.token, opportunity._id.toString());
    assert.equal(retry.status, 201);
    assert.equal(retry.body.application.status, 'accepted');
    await assertCountersConsistent(opportunity._id);
  });

  it('failed_reactivation_after_claim_restores_the_counter', async () => {
    const admin = await createAccount({ email: 'admin@mnu.edu.eg', role: 'admin', faculty: null });
    const opportunity = await seedOpportunity({ createdBy: admin.user._id });
    const student = await createStudent({
      email: 'student@mnu.edu.eg',
      volunteerId: 'C-201',
      faculty: FACULTY_A,
    });

    const applied = await applyFor(student.token, opportunity._id.toString());
    assert.equal(applied.body.application.status, 'accepted');
    const withdrawn = await apiJson<ApplicationResponse>(
      apiServer.baseUrl,
      `/api/opportunities/${opportunity._id.toString()}/apply`,
      student.token,
      { method: 'DELETE' }
    );
    assert.equal(withdrawn.body.application.status, 'cancelled');
    await assertCountersConsistent(opportunity._id);

    failNextApplicationReactivation = true;
    const failed = await applyFor(student.token, opportunity._id.toString());
    assert.equal(failed.status, 500);

    const stored = await Opportunity.findById(opportunity._id).lean<OpportunityLean>();
    assert.equal(stored?.acceptedCounts.student, 0);
    const application = await Application.findById(applied.body.application._id).lean<ApplicationLean>();
    assert.equal(application?.status, 'cancelled');
    await assertCountersConsistent(opportunity._id);
  });

  it('mixed_staff_and_student_flows_keep_counters_consistent', async () => {
    const admin = await createAccount({ email: 'admin@mnu.edu.eg', role: 'admin', faculty: null });
    const auto = await seedOpportunity({ createdBy: admin.user._id, studentSlots: 2 });
    const manual = await seedOpportunity({
      createdBy: admin.user._id,
      approvalMode: 'manual',
      studentSlots: 2,
    });

    const students = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        createStudent({
          email: `mixed${index}@mnu.edu.eg`,
          volunteerId: `C-30${index}`,
          faculty: FACULTY_A,
        })
      )
    );

    // Auto opportunity: 2 accepted + 3 waitlisted, reject one accepted
    // (promotes), withdraw one accepted (promotes again).
    const autoApplies = [];
    for (const student of students) {
      autoApplies.push(await applyFor(student.token, auto._id.toString()));
    }
    assert.equal(autoApplies[0]?.body.application.status, 'accepted');
    assert.equal(autoApplies[1]?.body.application.status, 'accepted');
    await decide(admin.token, autoApplies[0]!.body.application._id.toString(), 'rejected');
    await assertCountersConsistent(auto._id);
    const withdrawn = await apiJson<ApplicationResponse>(
      apiServer.baseUrl,
      `/api/opportunities/${auto._id.toString()}/apply`,
      students[1]!.token,
      { method: 'DELETE' }
    );
    assert.equal(withdrawn.body.application.status, 'cancelled');
    await assertCountersConsistent(auto._id);

    // Manual opportunity: accept two, reject one accepted, accept a third.
    const manualApplies = [];
    for (const student of students.slice(0, 4)) {
      manualApplies.push(await applyFor(student.token, manual._id.toString()));
    }
    await decide(admin.token, manualApplies[0]!.body.application._id.toString(), 'accepted');
    await decide(admin.token, manualApplies[1]!.body.application._id.toString(), 'accepted');
    await decide(admin.token, manualApplies[0]!.body.application._id.toString(), 'rejected');
    await decide(admin.token, manualApplies[2]!.body.application._id.toString(), 'accepted');
    await assertCountersConsistent(manual._id);
  });
});
