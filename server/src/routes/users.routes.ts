import express from 'express';
import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import type { UserStatus } from '../constants/enums.js';
import { buildScope, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import type { PublicUser } from '../services/auth.service.js';
import {
  getUserPhotoImage,
  getUserPhotoThumbImage,
  moderateRemovePhoto,
  recordPhotoRead,
  writeProfilePhotoAuditRecord,
} from '../services/profilePhoto.service.js';
import type { UserPhotoImage } from '../services/profilePhoto.service.js';
import { createPhotoAccessGuard, photoGrantVersionError } from '../middleware/photoAccess.js';
import { liftActivitiesSuspension } from '../services/absence.service.js';
import type { UserListQuery } from '../services/user.service.js';
import { createDeanAccount, listUsers, updateUserAccount } from '../services/user.service.js';
import { AppError } from '../utils/errors.js';
import type { ModerationRemoveInput } from '../validators/profilePhoto.schema.js';
import { moderationRemoveSchema } from '../validators/profilePhoto.schema.js';
import type { CreateDeanInput, UpdateUserInput } from '../validators/user.schema.js';
import { createDeanSchema, updateUserSchema } from '../validators/user.schema.js';

export interface UsersRouterOptions {
  photoReadLimiter?: RequestHandler;
  /** Generous per-IP limiter applied to signed-URL (token) photo reads. */
  photoTokenReadLimiter?: RequestHandler;
}

const passThroughMiddleware: RequestHandler = (_req, _res, next) => next();

const NON_ACTIVE_STATUS_MESSAGES: Record<Exclude<UserStatus, 'active'>, string> = {
  pending: 'حسابك قيد المراجعة',
  rejected: 'تم رفض طلب التسجيل',
  disabled: 'تم تعطيل الحساب',
};

/**
 * Photo routes require an ACTIVE account (003, contracts §4): the global
 * auth middleware lets pending students browse GETs elsewhere, but photo
 * bytes have no such exception (mirrors the news router guard).
 */
const requireActiveAccount: RequestHandler = (req, _res, next) => {
  const user = req.user;
  if (!user) {
    next(new AppError(401, 'يجب تسجيل الدخول أولاً'));
    return;
  }
  if (user.status !== 'active') {
    next(new AppError(403, NON_ACTIVE_STATUS_MESSAGES[user.status]));
    return;
  }
  next();
};

function getRouteId(req: express.Request): string {
  const value = req.params.id;
  return Array.isArray(value) ? (value[0] ?? '') : value;
}

async function writeModerationFailureAudit(
  req: express.Request,
  result: 'validation_error' | 'forbidden' | 'not_found'
): Promise<void> {
  if (!req.user) {
    return;
  }
  const targetId = getRouteId(req);
  if (!mongoose.isValidObjectId(targetId)) {
    return;
  }
  await writeProfilePhotoAuditRecord({
    actor: req.user,
    action: 'moderate_remove_photo',
    targetUserId: targetId,
    result,
  });
}

/** requireRole('admin') wrapper that audits forbidden moderation attempts. */
function requireAdminWithModerationAudit(): RequestHandler {
  const guard = requireRole('admin');
  return async (req, res, next) => {
    try {
      await new Promise<void>((resolve, reject) => {
        guard(req, res, (err?: unknown) => (err ? reject(err) : resolve()));
      });
      next();
    } catch (error) {
      if (error instanceof AppError && error.statusCode === 403) {
        await writeModerationFailureAudit(req, 'forbidden');
      }
      next(error);
    }
  };
}

/** validateBody wrapper that audits Zod failures for moderation removal. */
function validateModerationBodyWithAudit(): RequestHandler {
  const validator = validateBody(moderationRemoveSchema);
  return async (req, res, next) => {
    try {
      await new Promise<void>((resolve, reject) => {
        validator(req, res, (err?: unknown) => (err ? reject(err) : resolve()));
      });
      next();
    } catch (error) {
      if (error instanceof z.ZodError) {
        await writeModerationFailureAudit(req, 'validation_error');
      }
      next(error);
    }
  };
}

/**
 * Audits moderation handler errors: 404 → not_found, 400 → validation_error.
 * (409 version conflicts are audited inside the service; success too.)
 */
function withModerationErrorAudit(
  handler: (req: express.Request, res: express.Response) => Promise<void>
): RequestHandler {
  return async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error instanceof AppError && error.statusCode === 404) {
        await writeModerationFailureAudit(req, 'not_found');
      } else if (error instanceof AppError && error.statusCode === 400) {
        await writeModerationFailureAudit(req, 'validation_error');
      }
      next(error);
    }
  };
}

const PHOTO_NOT_FOUND_MESSAGE = 'الصورة غير موجودة';

/**
 * Shared avatar-bytes response (photo-loading fix): the signed-URL grant
 * is bound to the owner's CURRENT photoVersion — a replaced/removed photo
 * 404s old URLs; the response is HTTP-cacheable for an hour (private), so
 * refreshes and repeat views come from the browser cache / a 304.
 * Cross-Origin-Resource-Policy is set because the client origin differs
 * from the API origin and helmet's same-origin default would block <img>.
 */
function sendUserPhoto(
  req: express.Request,
  res: express.Response,
  image: UserPhotoImage | null
): void {
  if (!image) {
    res.status(404).json({ message: PHOTO_NOT_FOUND_MESSAGE });
    return;
  }
  const versionError = photoGrantVersionError(
    req,
    String(image.photoVersion),
    PHOTO_NOT_FOUND_MESSAGE
  );
  if (versionError) {
    res.status(versionError.statusCode).json({ message: versionError.message });
    return;
  }
  if (req.user) {
    recordPhotoRead(req.user, getRouteId(req));
  }
  res.setHeader('Content-Type', image.contentType);
  res.setHeader('ETag', image.etag);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  if (req.headers['if-none-match'] === image.etag) {
    res.status(304).end();
    return;
  }
  res.send(image.body);
}

/** Composes two handlers into one (session guard chain for photo routes). */
function composeHandlers(...handlers: RequestHandler[]): RequestHandler {
  return (req, res, next) => {
    let index = 0;
    const run = (err?: unknown): void => {
      if (err) {
        next(err);
        return;
      }
      const handler = handlers[index];
      index += 1;
      if (!handler) {
        next();
        return;
      }
      handler(req, res, run);
    };
    run();
  };
}

export function createUsersRouter(options: UsersRouterOptions = {}): express.Router {
  const router = express.Router();
  const photoReadLimiter = options.photoReadLimiter ?? passThroughMiddleware;
  const photoTokenReadLimiter = options.photoTokenReadLimiter ?? passThroughMiddleware;
  // Dual-mode photo access (photo-loading fix): Bearer sessions keep the
  // exact existing chain (active account + per-user read limiter); token
  // requests (native <img>) verify the signed capability + the IP limiter.
  const photoAccess = createPhotoAccessGuard({
    kind: 'user',
    sessionGuard: composeHandlers(requireActiveAccount, photoReadLimiter),
    tokenLimiter: photoTokenReadLimiter,
  });

  router.get('/', requireRole('admin'), async (req, res) => {
    const payload = await listUsers(req.query as unknown as UserListQuery);
    res.json(payload);
  });

  router.post('/', requireRole('admin'), validateBody(createDeanSchema), async (req, res) => {
    const payload = await createDeanAccount(req.body as CreateDeanInput);
    res.status(201).json(payload);
  });

  // Photo bytes (003, contracts §4): any active member, any user id (Q3-B),
  // via Bearer session — OR a signed capability token (photo-loading fix),
  // which is what native <img> rendering uses. Registered before PATCH /:id.
  router.get('/:id/photo', photoAccess, async (req, res) => {
    sendUserPhoto(req, res, await getUserPhotoImage(getRouteId(req)));
  });

  // 128px thumbnail variant: identical access and ETag/304 contract — only
  // the body is smaller (pill/list avatars render at 32–56px).
  router.get('/:id/photo/thumb', photoAccess, async (req, res) => {
    sendUserPhoto(req, res, await getUserPhotoThumbImage(getRouteId(req)));
  });

  // Moderation removal (003, contracts §5): admin only, version-targeted.
  router.delete(
    '/:id/photo',
    requireAdminWithModerationAudit(),
    validateModerationBodyWithAudit(),
    withModerationErrorAudit(async (req, res) => {
      await moderateRemovePhoto(
        req.user as PublicUser,
        getRouteId(req),
        req.body as ModerationRemoveInput
      );
      res.json({ message: 'تمت إزالة الصورة الشخصية' });
    })
  );

  // Absence-discipline lift (admin ONLY — deans may see the suspension
  // status on volunteer surfaces but can never lift it). Clears only the
  // suspension flag; the absence/suspension counters are never reset.
  router.post('/:id/lift-activities-suspension', requireRole('admin'), async (req, res) => {
    const payload = await liftActivitiesSuspension(getRouteId(req));
    res.json(payload);
  });

  router.patch(
    '/:id',
    requireRole('admin', 'dean'),
    validateBody<{ id: string }>(updateUserSchema),
    async (req, res) => {
      const payload = await updateUserAccount({
        targetUserId: req.params.id,
        input: req.body as UpdateUserInput,
        actor: req.user!,
        scope: buildScope(req.user!),
      });
      res.json(payload);
    }
  );

  return router;
}
