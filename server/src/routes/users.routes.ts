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
  moderateRemovePhoto,
  recordPhotoRead,
  writeProfilePhotoAuditRecord,
} from '../services/profilePhoto.service.js';
import type { UserListQuery } from '../services/user.service.js';
import { createDeanAccount, listUsers, updateUserAccount } from '../services/user.service.js';
import { AppError } from '../utils/errors.js';
import type { ModerationRemoveInput } from '../validators/profilePhoto.schema.js';
import { moderationRemoveSchema } from '../validators/profilePhoto.schema.js';
import type { CreateDeanInput, UpdateUserInput } from '../validators/user.schema.js';
import { createDeanSchema, updateUserSchema } from '../validators/user.schema.js';

export interface UsersRouterOptions {
  photoReadLimiter?: RequestHandler;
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

export function createUsersRouter(options: UsersRouterOptions = {}): express.Router {
  const router = express.Router();
  const photoReadLimiter = options.photoReadLimiter ?? passThroughMiddleware;

  router.get('/', requireRole('admin'), async (req, res) => {
    const payload = await listUsers(req.query as unknown as UserListQuery);
    res.json(payload);
  });

  router.post('/', requireRole('admin'), validateBody(createDeanSchema), async (req, res) => {
    const payload = await createDeanAccount(req.body as CreateDeanInput);
    res.status(201).json(payload);
  });

  // Photo bytes (003, contracts §4): any active member, any user id (Q3-B).
  // Registered before PATCH /:id; the ?v= query is a client cache key only.
  router.get('/:id/photo', requireActiveAccount, photoReadLimiter, async (req, res) => {
    const id = getRouteId(req);
    const image = await getUserPhotoImage(id);
    if (!image) {
      res.status(404).json({ message: 'الصورة غير موجودة' });
      return;
    }
    recordPhotoRead(req.user as PublicUser, id);
    res.setHeader('Content-Type', image.contentType);
    res.setHeader('ETag', image.etag);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Vary', 'Authorization');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    if (req.headers['if-none-match'] === image.etag) {
      res.status(304).end();
      return;
    }
    res.send(image.body);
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
