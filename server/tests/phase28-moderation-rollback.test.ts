import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { connectDatabase } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import type { UserLean } from '../src/models/User.js';
import { restorePhotoIfRemovalStands } from '../src/services/profilePhoto.service.js';
import { buildTestDbUri } from './helpers.js';

const TEST_DB_NAME = 'volunteer_hours_test_phase28';

const OLD_PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAA';
const NEW_PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAgAA';

// m5: the moderation-removal compensation used to restore the removed
// photo unconditionally when a follow-up write failed. If the owner had
// already uploaded a NEW photo, the restore clobbered it and rewound
// photoVersion. The compensation is now conditional on the document
// still being in the exact post-removal state.
describe('Phase 28 — m5 moderation-removal rollback guard', () => {
  before(async () => {
    const env = loadEnv();
    await connectDatabase(buildTestDbUri(env.mongoUri, TEST_DB_NAME));
    assert.equal(mongoose.connection.name, TEST_DB_NAME);
    await mongoose.connection.dropDatabase();
    await User.init();
  });

  after(async () => {
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === TEST_DB_NAME) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  beforeEach(async () => {
    await User.deleteMany({});
  });

  async function createPhotoUser(photoVersion: number): Promise<UserLean & { photo: string }> {
    const passwordHash = await bcrypt.hash('Password123!', 10);
    const doc = await User.create({
      email: 'owner@mnu.edu.eg',
      passwordHash,
      fullName: 'صاحب الصورة',
      role: 'student',
      status: 'active',
      faculty: null,
      volunteer: null,
      photo: OLD_PHOTO,
      hasPhoto: true,
      photoVersion,
    });
    return doc.toObject<UserLean & { photo: string }>();
  }

  it('restores_the_photo_when_the_document_is_still_in_the_post_removal_state', async () => {
    const target = await createPhotoUser(3);
    // Simulate the removal exactly as moderateRemovePhoto performs it.
    await User.findOneAndUpdate(
      { _id: target._id, photoVersion: 3 },
      {
        $set: { photo: '', hasPhoto: false, photoRemovedNoticeAt: new Date() },
        $inc: { photoVersion: 1 },
      }
    );

    await restorePhotoIfRemovalStands(target);

    const after = await User.findById(target._id)
      .select('+photo')
      .lean<UserLean & { photo: string }>();
    assert.equal(after?.photo, OLD_PHOTO);
    assert.equal(after?.hasPhoto, true);
    assert.equal(after?.photoVersion, 3);
    assert.equal(after?.photoRemovedNoticeAt, null);
  });

  it('never_clobbers_a_newer_photo_uploaded_after_the_removal', async () => {
    const target = await createPhotoUser(3);
    await User.findOneAndUpdate(
      { _id: target._id, photoVersion: 3 },
      {
        $set: { photo: '', hasPhoto: false, photoRemovedNoticeAt: new Date() },
        $inc: { photoVersion: 1 },
      }
    );
    // The owner uploads a new photo before the failed flow compensates.
    await User.findByIdAndUpdate(target._id, {
      $set: { photo: NEW_PHOTO, hasPhoto: true },
      $inc: { photoVersion: 1 },
    });

    await restorePhotoIfRemovalStands(target);

    const after = await User.findById(target._id)
      .select('+photo')
      .lean<UserLean & { photo: string }>();
    assert.equal(after?.photo, NEW_PHOTO);
    assert.equal(after?.hasPhoto, true);
    assert.equal(after?.photoVersion, 5);
  });
});
