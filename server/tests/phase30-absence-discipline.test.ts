import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDatabase } from '../src/config/db.js';
import type { AppEnv } from '../src/config/env.js';
import { loadEnv } from '../src/config/env.js';
import type { ApprovalMode, Faculty, UserRole, VolunteerCategory } from '../src/constants/enums.js';
import { FACULTIES } from '../src/constants/enums.js';
import { Application } from '../src/models/Application.js';
import type { ApplicationLean } from '../src/models/Application.js';
import { Notification } from '../src/models/Notification.js';
import { Opportunity } from '../src/models/Opportunity.js';
import type { OpportunityLean } from '../src/models/Opportunity.js';
import { Settings } from '../src/models/Settings.js';
import { User } from '../src/models/User.js';
import type { UserLean } from '../src/models/User.js';
import { Volunteer } from '../src/models/Volunteer.js';
import type { TestServer } from './helpers.js';
import { apiJson, buildTestDbUri, startTestServer } from './helpers.js';

const TEST_DB_NAME = 'volunteer_hours_test_phase30';
const FACULTY_A = FACULTIES[0];
const SUSPENSION_APPLY_MESSAGE =
  'حسابك موقوف من التقديم على الأنشطة بسبب تكرار الغياب — برجاء مراجعة إدارة الأنشطة';
const SUSPENSION_NOTIFICATION_BODY =
  'تم إيقاف إمكانية تقديمك على الأنشطة التطوعية بسبب تكرار الغياب (3 مرات). برجاء مراجعة إدارة الأنشطة لإعادة التفعيل';

interface AccountResult {
  id: string;
  token: string;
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
  };
}

interface StudentAccount extends AccountResult {
  volunteerId: mongoose.Types.ObjectId;
}

async function createStudent(options: {
  email: string;
  volunteerId: string;
  faculty: Faculty;
}): Promise<StudentAccount> {
  const volunteer = await Volunteer.create({
    volunteerId: options.volunteerId,
    fullName: `متطوع ${options.volunteerId}`,
    category: 'student' as VolunteerCategory,
    faculty: options.faculty,
  });
  const account = await createAccount({
    email: options.email,
    role: 'student',
    faculty: options.faculty,
    volunteer: volunteer._id,
  });
  return { ...account, volunteerId: volunteer._id };
}

function hoursFromNow(hours: number): Date {
  return new Date(Date.now() + hours * 60 * 60 * 1000);
}

async function seedOpportunity(overrides: {
  createdBy: string;
  title: string;
  startAt: Date;
  endAt: Date;
  registrationDeadline?: Date;
  approvalMode?: ApprovalMode;
  studentSlots?: number;
  acceptedStudents?: number;
}): Promise<OpportunityLean> {
  const created = await Opportunity.create({
    title: overrides.title,
    description: 'وصف تفصيلي لفرصة مخصصة لاختبارات انضباط الغياب',
    requirements: '',
    fields: ['medical'],
    activityType: 'قافلة',
    location: { name: 'مركز خدمة المجتمع', address: 'جامعة المنصورة الأهلية' },
    startAt: overrides.startAt,
    endAt: overrides.endAt,
    registrationDeadline: overrides.registrationDeadline ?? hoursFromNow(24),
    hours: 5,
    contactName: 'د. مسؤول الفرصة',
    contactPhone: '01000000000',
    contactEmail: 'opportunity@mnu.edu.eg',
    faculty: FACULTY_A,
    slots: { student: overrides.studentSlots ?? 5, academic: 0, admin: 0 },
    acceptedCounts: { student: overrides.acceptedStudents ?? 0, academic: 0, admin: 0 },
    approvalMode: overrides.approvalMode ?? 'auto',
    status: 'published',
    createdBy: new mongoose.Types.ObjectId(overrides.createdBy),
  });
  return created.toObject<OpportunityLean>();
}

/** An opportunity that already ended, awaiting completion. */
async function seedEndedOpportunity(createdBy: string, title: string): Promise<OpportunityLean> {
  return seedOpportunity({
    createdBy,
    title,
    startAt: hoursFromNow(-5),
    endAt: hoursFromNow(-1),
    registrationDeadline: hoursFromNow(-6),
  });
}

async function seedApplication(options: {
  opportunity: OpportunityLean;
  student: StudentAccount;
  status: 'pending' | 'accepted' | 'waitlisted';
  attended?: boolean;
}): Promise<ApplicationLean> {
  const created = await Application.create({
    opportunity: options.opportunity._id,
    volunteer: options.student.volunteerId,
    user: new mongoose.Types.ObjectId(options.student.id),
    faculty: FACULTY_A,
    category: 'student',
    status: options.status,
    attended: options.attended ?? false,
  });
  return created.toObject<ApplicationLean>();
}

async function loadUser(id: string): Promise<UserLean | null> {
  return User.findById(id).lean<UserLean>();
}

describe('Phase 30 — automatic absence discipline + staff bell data', () => {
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
    admin = await createAccount({ email: 'admin@mnu.edu.eg', role: 'admin', faculty: null });
  });

  async function complete(token: string, opportunityId: string) {
    return apiJson<{ creditedCount: number; noShowCount: number }>(
      apiServer.baseUrl,
      `/api/opportunities/${opportunityId}/complete`,
      token,
      { method: 'POST', body: JSON.stringify({}) }
    );
  }

  /** Drives a student to three recorded absences on three ended opportunities. */
  async function driveToSuspension(student: StudentAccount): Promise<void> {
    for (const index of [1, 2, 3]) {
      const opportunity = await seedEndedOpportunity(admin.id, `فرصة غياب ${index}`);
      await seedApplication({ opportunity, student, status: 'accepted' });
      const result = await complete(admin.token, opportunity._id.toString());
      assert.equal(result.status, 200);
      assert.equal(result.body.noShowCount, 1);
    }
  }

  it('first_and_second_absence_warn_only_with_running_total', async () => {
    const student = await createStudent({
      email: 'one@mnu.edu.eg',
      volunteerId: 'A-101',
      faculty: FACULTY_A,
    });

    const first = await seedEndedOpportunity(admin.id, 'فرصة الغياب الأول');
    await seedApplication({ opportunity: first, student, status: 'accepted' });
    const firstComplete = await complete(admin.token, first._id.toString());
    assert.equal(firstComplete.status, 200);

    let stored = await loadUser(student.id);
    assert.equal(stored?.absenceCount, 1);
    assert.equal(stored?.activitiesSuspended, false);
    assert.equal(stored?.suspensionsCount, 0);

    let warnings = await Notification.find({ user: student.id, type: 'absence_recorded' }).lean();
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]?.body ?? '', /عدد مرات غيابك 1 من 3/);
    assert.match(warnings[0]?.body ?? '', /فرصة الغياب الأول/);
    assert.equal(
      await Notification.countDocuments({ user: student.id, type: 'activities_suspended' }),
      0
    );

    // Completing the same opportunity again must NOT record a second absence.
    const recomplete = await complete(admin.token, first._id.toString());
    assert.equal(recomplete.status, 200);
    stored = await loadUser(student.id);
    assert.equal(stored?.absenceCount, 1);

    const second = await seedEndedOpportunity(admin.id, 'فرصة الغياب الثاني');
    await seedApplication({ opportunity: second, student, status: 'accepted' });
    await complete(admin.token, second._id.toString());

    stored = await loadUser(student.id);
    assert.equal(stored?.absenceCount, 2);
    assert.equal(stored?.activitiesSuspended, false);
    warnings = await Notification.find({ user: student.id, type: 'absence_recorded' }).lean();
    assert.equal(warnings.length, 2);
    assert.ok(warnings.some((warning) => /عدد مرات غيابك 2 من 3/.test(warning.body)));
  });

  it('third_absence_suspends_sweeps_active_applications_and_promotes_waitlist', async () => {
    const student = await createStudent({
      email: 'three@mnu.edu.eg',
      volunteerId: 'A-201',
      faculty: FACULTY_A,
    });
    const nextInLine = await createStudent({
      email: 'next@mnu.edu.eg',
      volunteerId: 'A-202',
      faculty: FACULTY_A,
    });

    // Two absences banked.
    for (const index of [1, 2]) {
      const past = await seedEndedOpportunity(admin.id, `فرصة سابقة ${index}`);
      await seedApplication({ opportunity: past, student, status: 'accepted' });
      await complete(admin.token, past._id.toString());
    }
    assert.equal((await loadUser(student.id))?.absenceCount, 2);

    // Active applications on future opportunities: pending (manual),
    // waitlisted (full auto), accepted (auto, one seat, next student waiting).
    const manualOpp = await seedOpportunity({
      createdBy: admin.id,
      title: 'فرصة يدوية قادمة',
      startAt: hoursFromNow(48),
      endAt: hoursFromNow(50),
      approvalMode: 'manual',
    });
    const pendingApp = await seedApplication({
      opportunity: manualOpp,
      student,
      status: 'pending',
    });

    const fullOpp = await seedOpportunity({
      createdBy: admin.id,
      title: 'فرصة ممتلئة قادمة',
      startAt: hoursFromNow(48),
      endAt: hoursFromNow(50),
      studentSlots: 1,
      acceptedStudents: 1,
    });
    const waitlistedApp = await seedApplication({
      opportunity: fullOpp,
      student,
      status: 'waitlisted',
    });

    const seatOpp = await seedOpportunity({
      createdBy: admin.id,
      title: 'فرصة بمقعد واحد',
      startAt: hoursFromNow(48),
      endAt: hoursFromNow(50),
      studentSlots: 1,
      acceptedStudents: 1,
    });
    const acceptedApp = await seedApplication({
      opportunity: seatOpp,
      student,
      status: 'accepted',
    });
    const nextApp = await seedApplication({
      opportunity: seatOpp,
      student: nextInLine,
      status: 'waitlisted',
    });

    // The third absence lands.
    const third = await seedEndedOpportunity(admin.id, 'فرصة الغياب الثالث');
    const thirdApp = await seedApplication({ opportunity: third, student, status: 'accepted' });
    await complete(admin.token, third._id.toString());

    const stored = await loadUser(student.id);
    assert.equal(stored?.absenceCount, 3);
    assert.equal(stored?.activitiesSuspended, true);
    assert.equal(stored?.suspensionsCount, 1);
    assert.ok(stored?.activitiesSuspendedAt instanceof Date);

    // Both notifications arrived: the absence record and the suspension.
    const suspensionNotices = await Notification.find({
      user: student.id,
      type: 'activities_suspended',
    }).lean();
    assert.equal(suspensionNotices.length, 1);
    assert.equal(suspensionNotices[0]?.body, SUSPENSION_NOTIFICATION_BODY);
    assert.equal(
      await Notification.countDocuments({ user: student.id, type: 'absence_recorded' }),
      3
    );

    // The sweep cancelled every active application on open opportunities…
    for (const app of [pendingApp, waitlistedApp, acceptedApp]) {
      const after = await Application.findById(app._id).lean<ApplicationLean>();
      assert.equal(after?.status, 'cancelled');
    }
    // …but the completed opportunity's own application stays accepted history.
    const thirdAfter = await Application.findById(thirdApp._id).lean<ApplicationLean>();
    assert.equal(thirdAfter?.status, 'accepted');

    // The freed seat promoted the next waitlisted student, with notification.
    const nextAfter = await Application.findById(nextApp._id).lean<ApplicationLean>();
    assert.equal(nextAfter?.status, 'accepted');
    const seatOppAfter = await Opportunity.findById(seatOpp._id).lean<OpportunityLean>();
    assert.equal(seatOppAfter?.acceptedCounts.student, 1);
    assert.equal(
      await Notification.countDocuments({ user: nextInLine.id, type: 'waitlist_promoted' }),
      1
    );
  });

  it('suspended_student_apply_is_blocked_with_the_dedicated_reason', async () => {
    const student = await createStudent({
      email: 'blocked@mnu.edu.eg',
      volunteerId: 'A-301',
      faculty: FACULTY_A,
    });
    await driveToSuspension(student);
    assert.equal((await loadUser(student.id))?.activitiesSuspended, true);

    const fresh = await seedOpportunity({
      createdBy: admin.id,
      title: 'فرصة مفتوحة للتقديم',
      startAt: hoursFromNow(72),
      endAt: hoursFromNow(74),
    });
    const attempt = await apiJson<{ message: string }>(
      apiServer.baseUrl,
      `/api/opportunities/${fresh._id.toString()}/apply`,
      student.token,
      { method: 'POST', body: JSON.stringify({ note: '' }) }
    );
    assert.equal(attempt.status, 403);
    assert.equal(attempt.body.message, SUSPENSION_APPLY_MESSAGE);
    assert.equal(await Application.countDocuments({ opportunity: fresh._id, user: student.id }), 0);
  });

  it('admin_lift_clears_only_the_flag_and_restores_applying', async () => {
    const student = await createStudent({
      email: 'lifted@mnu.edu.eg',
      volunteerId: 'A-401',
      faculty: FACULTY_A,
    });
    await driveToSuspension(student);

    const lift = await apiJson<{ user: UserLean }>(
      apiServer.baseUrl,
      `/api/users/${student.id}/lift-activities-suspension`,
      admin.token,
      { method: 'POST', body: JSON.stringify({}) }
    );
    assert.equal(lift.status, 200);
    assert.equal(lift.body.user.activitiesSuspended, false);
    // Counters are NEVER reset by a lift.
    assert.equal(lift.body.user.absenceCount, 3);
    assert.equal(lift.body.user.suspensionsCount, 1);

    assert.equal(
      await Notification.countDocuments({ user: student.id, type: 'activities_reactivated' }),
      1
    );

    // Applying works again immediately.
    const fresh = await seedOpportunity({
      createdBy: admin.id,
      title: 'فرصة بعد فك الإيقاف',
      startAt: hoursFromNow(72),
      endAt: hoursFromNow(74),
    });
    const attempt = await apiJson<{ application: ApplicationLean }>(
      apiServer.baseUrl,
      `/api/opportunities/${fresh._id.toString()}/apply`,
      student.token,
      { method: 'POST', body: JSON.stringify({ note: '' }) }
    );
    assert.equal(attempt.status, 201);
    assert.equal(attempt.body.application.status, 'accepted');

    // A second lift on a non-suspended account conflicts honestly.
    const relift = await apiJson<{ message: string }>(
      apiServer.baseUrl,
      `/api/users/${student.id}/lift-activities-suspension`,
      admin.token,
      { method: 'POST', body: JSON.stringify({}) }
    );
    assert.equal(relift.status, 409);
  });

  it('non_admin_lift_attempts_are_denied', async () => {
    const student = await createStudent({
      email: 'denied@mnu.edu.eg',
      volunteerId: 'A-501',
      faculty: FACULTY_A,
    });
    await driveToSuspension(student);

    const dean = await createAccount({
      email: 'dean@mnu.edu.eg',
      role: 'dean',
      faculty: FACULTY_A,
    });

    for (const token of [dean.token, student.token]) {
      const attempt = await apiJson<{ message: string }>(
        apiServer.baseUrl,
        `/api/users/${student.id}/lift-activities-suspension`,
        token,
        { method: 'POST', body: JSON.stringify({}) }
      );
      assert.equal(attempt.status, 403);
    }
    assert.equal((await loadUser(student.id))?.activitiesSuspended, true);
  });

  it('lifted_user_resuspends_on_the_very_next_absence', async () => {
    const student = await createStudent({
      email: 'again@mnu.edu.eg',
      volunteerId: 'A-601',
      faculty: FACULTY_A,
    });
    await driveToSuspension(student);

    const lift = await apiJson(
      apiServer.baseUrl,
      `/api/users/${student.id}/lift-activities-suspension`,
      admin.token,
      { method: 'POST', body: JSON.stringify({}) }
    );
    assert.equal(lift.status, 200);

    // He applies again, is accepted, and is a no-show once more.
    const fresh = await seedOpportunity({
      createdBy: admin.id,
      title: 'فرصة الغياب الرابع',
      startAt: hoursFromNow(72),
      endAt: hoursFromNow(74),
    });
    const attempt = await apiJson<{ application: ApplicationLean }>(
      apiServer.baseUrl,
      `/api/opportunities/${fresh._id.toString()}/apply`,
      student.token,
      { method: 'POST', body: JSON.stringify({ note: '' }) }
    );
    assert.equal(attempt.status, 201);
    assert.equal(attempt.body.application.status, 'accepted');

    await Opportunity.updateOne(
      { _id: fresh._id },
      { $set: { startAt: hoursFromNow(-5), endAt: hoursFromNow(-1) } }
    );
    const completion = await complete(admin.token, fresh._id.toString());
    assert.equal(completion.status, 200);
    assert.equal(completion.body.noShowCount, 1);

    const stored = await loadUser(student.id);
    assert.equal(stored?.absenceCount, 4);
    assert.equal(stored?.activitiesSuspended, true);
    assert.equal(stored?.suspensionsCount, 2);
    assert.equal(
      await Notification.countDocuments({ user: student.id, type: 'activities_suspended' }),
      2
    );
  });

  it('absence_recorded_while_already_suspended_only_grows_the_counter', async () => {
    const student = await createStudent({
      email: 'late@mnu.edu.eg',
      volunteerId: 'A-701',
      faculty: FACULTY_A,
    });

    // An opportunity that ended BEFORE the suspension but is completed
    // after it: the student's accepted no-show there is a real absence,
    // yet he is already suspended — no second suspension may be counted.
    const lateOpp = await seedEndedOpportunity(admin.id, 'فرصة متأخرة الإتمام');
    await seedApplication({ opportunity: lateOpp, student, status: 'accepted' });

    await driveToSuspension(student);
    const before = await loadUser(student.id);
    assert.equal(before?.absenceCount, 3);
    assert.equal(before?.suspensionsCount, 1);

    const completion = await complete(admin.token, lateOpp._id.toString());
    assert.equal(completion.status, 200);
    assert.equal(completion.body.noShowCount, 1);

    const after = await loadUser(student.id);
    assert.equal(after?.absenceCount, 4);
    assert.equal(after?.suspensionsCount, 1);
    assert.equal(after?.activitiesSuspended, true);
    assert.equal(
      await Notification.countDocuments({ user: student.id, type: 'activities_suspended' }),
      1
    );
    // No fresh warning either: 3 warnings belong to the 3 counted absences.
    assert.equal(
      await Notification.countDocuments({ user: student.id, type: 'absence_recorded' }),
      3
    );
  });
});
