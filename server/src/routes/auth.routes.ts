import express from 'express';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import { validateBody } from '../middleware/validate.js';
import type { ProfilePhotoAuditAction } from '../models/ProfilePhotoAuditRecord.js';
import {
  buildAdminCompat,
  isDemoLoginEnabled,
  loginWithCredentials,
  loginWithDemoAccount,
  updateOwnProfile,
} from '../services/auth.service.js';
import type { PublicUser } from '../services/auth.service.js';
import {
  dismissPhotoRemovalNotice,
  removeOwnPhoto,
  setPhoto,
  writeProfilePhotoAuditRecord,
} from '../services/profilePhoto.service.js';
import { registerStudent } from '../services/registration.service.js';
import { AppError } from '../utils/errors.js';
import type {
  DemoLoginInput,
  LoginInput,
  RegisterInput,
  UpdateProfileInput,
} from '../validators/auth.schema.js';
import {
  demoLoginSchema,
  loginSchema,
  registerSchema,
  updateProfileSchema,
} from '../validators/auth.schema.js';
import type { PhotoUploadInput } from '../validators/profilePhoto.schema.js';
import { photoUploadSchema } from '../validators/profilePhoto.schema.js';

export interface PublicAuthRouterOptions {
  loginRateLimiter?: RequestHandler;
  registerRateLimiter?: RequestHandler;
  allowedEmailDomains?: readonly string[];
}

const passThroughMiddleware: RequestHandler = (_req, _res, next) => next();

export function createPublicAuthRouter(
  jwtSecret: string,
  options: PublicAuthRouterOptions = {}
): express.Router {
  const router = express.Router();
  const loginLimiter = options.loginRateLimiter ?? passThroughMiddleware;
  const registerLimiter = options.registerRateLimiter ?? passThroughMiddleware;
  const allowedEmailDomains = options.allowedEmailDomains ?? [];

  router.post('/login', loginLimiter, validateBody(loginSchema), async (req, res) => {
    const payload = await loginWithCredentials(req.body as LoginInput, jwtSecret);
    res.json(payload);
  });

  // One-click demo login for showcases. The probe lets the login page show the
  // demo buttons only when the deployment opted in (ENABLE_DEMO_LOGIN=true).
  router.get('/demo-login', (_req, res) => {
    res.json({ enabled: isDemoLoginEnabled() });
  });

  router.post('/demo-login', loginLimiter, validateBody(demoLoginSchema), async (req, res) => {
    if (!isDemoLoginEnabled()) {
      throw new AppError(404, 'الدخول التجريبي غير مفعّل');
    }
    const payload = await loginWithDemoAccount((req.body as DemoLoginInput).account, jwtSecret);
    res.json(payload);
  });

  router.post('/register', registerLimiter, validateBody(registerSchema), async (req, res) => {
    const payload = await registerStudent(
      req.body as RegisterInput,
      jwtSecret,
      allowedEmailDomains
    );
    res.status(201).json(payload);
  });

  return router;
}

export interface ProtectedAuthRouterOptions {
  photoUploadLimiter?: RequestHandler;
}

type OwnPhotoAuditAction = Extract<ProfilePhotoAuditAction, 'set_photo' | 'remove_photo'>;

/**
 * Own-photo failure audit (003, FR-019): failed attempts that reach routing
 * are recorded with targetUserId = the caller — own-photo routes have no
 * target parameter by design.
 */
async function writeOwnPhotoFailureAudit(
  req: express.Request,
  action: OwnPhotoAuditAction,
  result: 'validation_error'
): Promise<void> {
  if (!req.user) {
    return;
  }
  await writeProfilePhotoAuditRecord({
    actor: req.user,
    action,
    targetUserId: req.user.id,
    result,
  });
}

/** validateBody wrapper that audits Zod failures for an own-photo action. */
function validateBodyWithPhotoAudit(
  schema: Parameters<typeof validateBody>[0],
  action: OwnPhotoAuditAction
): RequestHandler {
  const validator = validateBody(schema);
  return async (req, res, next) => {
    try {
      await new Promise<void>((resolve, reject) => {
        validator(req, res, (err?: unknown) => (err ? reject(err) : resolve()));
      });
      next();
    } catch (error) {
      if (error instanceof z.ZodError) {
        await writeOwnPhotoFailureAudit(req, action, 'validation_error');
      }
      next(error);
    }
  };
}

/** Audits AppError 400s thrown by an own-photo mutation handler. */
function withPhotoMutationErrorAudit(
  action: OwnPhotoAuditAction,
  handler: (req: express.Request, res: express.Response) => Promise<void>
): RequestHandler {
  return async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error instanceof AppError && error.statusCode === 400) {
        await writeOwnPhotoFailureAudit(req, action, 'validation_error');
      }
      next(error);
    }
  };
}

export function createProtectedAuthRouter(
  options: ProtectedAuthRouterOptions = {}
): express.Router {
  const router = express.Router();
  const photoUploadLimiter = options.photoUploadLimiter ?? passThroughMiddleware;

  router.get('/me', (req, res) => {
    const admin = req.user ? buildAdminCompat(req.user) : req.admin;
    res.json(admin ? { user: req.user, admin } : { user: req.user });
  });

  router.patch('/me', validateBody(updateProfileSchema), async (req, res) => {
    const user = await updateOwnProfile(req.user!.id, req.body as UpdateProfileInput);
    res.json({ user });
  });

  // Profile photo (003): set/replace, remove, and notice dismissal — all act
  // on req.user.id only; no target parameter exists.
  router.put(
    '/me/photo',
    photoUploadLimiter,
    validateBodyWithPhotoAudit(photoUploadSchema, 'set_photo'),
    withPhotoMutationErrorAudit('set_photo', async (req, res) => {
      const user = await setPhoto(req.user as PublicUser, (req.body as PhotoUploadInput).photo);
      res.json({ user });
    })
  );

  router.delete(
    '/me/photo',
    withPhotoMutationErrorAudit('remove_photo', async (req, res) => {
      const user = await removeOwnPhoto(req.user as PublicUser);
      res.json({ user });
    })
  );

  router.post('/me/photo-removal-notice/dismiss', async (req, res) => {
    const user = await dismissPhotoRemovalNotice(req.user as PublicUser);
    res.json({ user });
  });

  return router;
}
