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
import { Notification } from '../src/models/Notification.js';
import { Opportunity } from '../src/models/Opportunity.js';
import { Settings } from '../src/models/Settings.js';
import { User } from '../src/models/User.js';
import { Volunteer } from '../src/models/Volunteer.js';
import type { TestServer } from './helpers.js';
import { apiJson, buildTestDbUri, readJson, startTestServer } from './helpers.js';

const TEST_DB_NAME = 'volunteer_hours_test_phase25';
const FACULTY_A = FACULTIES[0];
const PASSWORD = 'Password123!';

interface LoginPayload {
  token: string;
  user: { id: string; email: string };
}

interface ErrorPayload {
  message: string;
}

async function createUser(options: {
  email: string;
  role: 'admin' | 'student';
  faculty?: (typeof FACULTIES)[number] | null;
}): Promise<{ id: string }> {
  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const doc = await User.create({
    email: options.email,
    passwordHash,
    fullName: `مستخدم ${options.email}`,
    role: options.role,
    status: 'active',
    faculty: options.faculty ?? null,
    volunteer: null,
  });
  return { id: doc._id.toString() };
}

describe('Phase 25 — B2 session revocation via tokenVersion', () => {
  let env: AppEnv;
  let apiServer: TestServer;
  let adminToken: string;

  async function login(email: string, password: string) {
    const res = await fetch(`${apiServer.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    return { status: res.status, body: await readJson<LoginPayload>(res) };
  }

  async function meStatus(token: string): Promise<number> {
    const res = await apiJson<unknown>(apiServer.baseUrl, '/api/auth/me', token);
    return res.status;
  }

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
    delete process.env.ENABLE_DEMO_LOGIN;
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
    const admin = await createUser({ email: 'admin@mnu.edu.eg', role: 'admin' });
    // The admin's own token is hand-signed without a tv claim (legacy shape);
    // the admin's version is never bumped by these flows.
    adminToken = jwt.sign({ sub: admin.id, role: 'admin' }, env.jwtSecret, { expiresIn: '1h' });
  });

  it('admin_password_reset_revokes_existing_sessions_and_new_login_works', async () => {
    const student = await createUser({
      email: 'student@mnu.edu.eg',
      role: 'student',
      faculty: FACULTY_A,
    });

    const firstLogin = await login('student@mnu.edu.eg', PASSWORD);
    assert.equal(firstLogin.status, 200);
    const oldToken = firstLogin.body.token;
    assert.equal(await meStatus(oldToken), 200);

    const reset = await apiJson<unknown>(
      apiServer.baseUrl,
      `/api/users/${student.id}`,
      adminToken,
      {
        method: 'PATCH',
        body: JSON.stringify({ temporaryPassword: 'ResetPassword99!' }),
      }
    );
    assert.equal(reset.status, 200);

    // The pre-reset token is revoked even though it has not expired.
    assert.equal(await meStatus(oldToken), 401);
    const protectedCall = await apiJson<ErrorPayload>(
      apiServer.baseUrl,
      '/api/notifications',
      oldToken
    );
    assert.equal(protectedCall.status, 401);

    // Old password no longer logs in; the new one does and its token works.
    assert.equal((await login('student@mnu.edu.eg', PASSWORD)).status, 401);
    const newLogin = await login('student@mnu.edu.eg', 'ResetPassword99!');
    assert.equal(newLogin.status, 200);
    assert.equal(await meStatus(newLogin.body.token), 200);
  });

  it('disabling_an_account_revokes_its_sessions', async () => {
    const student = await createUser({
      email: 'student@mnu.edu.eg',
      role: 'student',
      faculty: FACULTY_A,
    });
    const session = await login('student@mnu.edu.eg', PASSWORD);
    assert.equal(session.status, 200);
    assert.equal(await meStatus(session.body.token), 200);

    const disable = await apiJson<unknown>(
      apiServer.baseUrl,
      `/api/users/${student.id}`,
      adminToken,
      { method: 'PATCH', body: JSON.stringify({ status: 'disabled' }) }
    );
    assert.equal(disable.status, 200);

    assert.equal(await meStatus(session.body.token), 401);
    // And a fresh login is refused for a disabled account.
    assert.equal((await login('student@mnu.edu.eg', PASSWORD)).status, 403);
  });

  it('own_password_change_revokes_other_sessions', async () => {
    await createUser({ email: 'student@mnu.edu.eg', role: 'student', faculty: FACULTY_A });
    const session = await login('student@mnu.edu.eg', PASSWORD);
    assert.equal(session.status, 200);

    const change = await apiJson<unknown>(apiServer.baseUrl, '/api/auth/me', session.body.token, {
      method: 'PATCH',
      body: JSON.stringify({ currentPassword: PASSWORD, newPassword: 'MyNewPassword1!' }),
    });
    assert.equal(change.status, 200);

    assert.equal(await meStatus(session.body.token), 401);
    const relogin = await login('student@mnu.edu.eg', 'MyNewPassword1!');
    assert.equal(relogin.status, 200);
    assert.equal(await meStatus(relogin.body.token), 200);
  });

  it('unrelated_users_and_unbumped_sessions_are_unaffected', async () => {
    const target = await createUser({
      email: 'target@mnu.edu.eg',
      role: 'student',
      faculty: FACULTY_A,
    });
    await createUser({ email: 'bystander@mnu.edu.eg', role: 'student', faculty: FACULTY_A });

    const targetSession = await login('target@mnu.edu.eg', PASSWORD);
    const bystanderSession = await login('bystander@mnu.edu.eg', PASSWORD);
    assert.equal(await meStatus(targetSession.body.token), 200);
    assert.equal(await meStatus(bystanderSession.body.token), 200);

    await apiJson<unknown>(apiServer.baseUrl, `/api/users/${target.id}`, adminToken, {
      method: 'PATCH',
      body: JSON.stringify({ temporaryPassword: 'ResetPassword99!' }),
    });

    assert.equal(await meStatus(targetSession.body.token), 401);
    assert.equal(await meStatus(bystanderSession.body.token), 200);
  });

  it('demo_login_still_issues_working_sessions', async () => {
    await createUser({ email: 'ahmed.student@mnu.edu.eg', role: 'student', faculty: FACULTY_A });
    process.env.ENABLE_DEMO_LOGIN = 'true';
    try {
      const res = await fetch(`${apiServer.baseUrl}/api/auth/demo-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account: 'student' }),
      });
      const body = await readJson<LoginPayload>(res);
      assert.equal(res.status, 200);
      assert.equal(await meStatus(body.token), 200);
    } finally {
      delete process.env.ENABLE_DEMO_LOGIN;
    }
  });
});
