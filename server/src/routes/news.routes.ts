import express from 'express';
import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import type { UserStatus } from '../constants/enums.js';
import { requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import type { NewsAuditAction } from '../models/NewsAuditRecord.js';
import type { PublicUser } from '../services/auth.service.js';
import {
  checkSourceExists,
  computeSourceKey,
  deleteNews,
  createNews,
  getNewsById,
  getNewsPhotoImage,
  getNewsPhotoThumbImage,
  listNews,
  updateNews,
  writeNewsAuditRecord,
} from '../services/news.service.js';
import {
  createNewsFetchService,
  NewsFetchError,
  type NewsFetchService,
} from '../services/newsFetch.service.js';
import type {
  FetchPreviewInput,
  NewsCreateInput,
  NewsUpdateInput,
  SourceExistsQueryInput,
} from '../validators/news.schema.js';
import {
  fetchPreviewSchema,
  newsCreateSchema,
  newsListQuerySchema,
  newsUpdateSchema,
  sourceExistsQuerySchema,
  NEWS_NOT_FOUND_MESSAGE,
} from '../validators/news.schema.js';
import { AppError } from '../utils/errors.js';
import {
  createPhotoAccessGuard,
  photoGrantVersionError,
} from '../middleware/photoAccess.js';
import type { NewsPhotoImage } from '../services/news.service.js';

const NON_ACTIVE_STATUS_MESSAGES: Record<Exclude<UserStatus, 'active'>, string> = {
  pending: 'حسابك قيد المراجعة',
  rejected: 'تم رفض طلب التسجيل',
  disabled: 'تم تعطيل الحساب',
};

function getRouteId(req: express.Request): string {
  const value = req.params.id;
  return Array.isArray(value) ? (value[0] ?? '') : value;
}

/**
 * Shared photo-bytes response (photo-loading fix): the signed-URL grant is
 * bound to the photo's CURRENT version (its ETag hash) — a replaced photo
 * 404s old URLs; the response is HTTP-cacheable for an hour (private), so
 * refreshes and repeat views are served by the browser cache / a 304.
 * Cross-Origin-Resource-Policy is set because the client origin differs
 * from the API origin and helmet's same-origin default would block <img>.
 */
function sendNewsPhoto(
  req: express.Request,
  res: express.Response,
  image: NewsPhotoImage | null
): void {
  if (!image) {
    res.status(404).json({ message: NEWS_NOT_FOUND_MESSAGE });
    return;
  }
  const versionError = photoGrantVersionError(req, image.version, NEWS_NOT_FOUND_MESSAGE);
  if (versionError) {
    res.status(versionError.statusCode).json({ message: versionError.message });
    return;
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

/**
 * News forbids every non-active account on ALL endpoints (FR-004,
 * contracts §1.2): the global auth middleware lets pending students browse
 * GETs elsewhere, but news has no such exception, so this guard runs before
 * requireRole inside the news router (req.user is always set by then).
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

function auditItemId(req: express.Request): string | null {
  const id = req.params.id;
  const value = Array.isArray(id) ? (id[0] ?? '') : (id ?? '');
  return value && mongoose.isValidObjectId(value) ? value : null;
}

function auditSourceKey(req: express.Request): string | null {
  const body = req.body as Record<string, unknown> | undefined;
  const sourceUrl = body?.sourceUrl;
  if (typeof sourceUrl === 'string' && sourceUrl.trim()) {
    return computeSourceKey(sourceUrl) || null;
  }
  // fetch-preview attempts carry the submitted link in `url` instead.
  const fetchUrl = body?.url;
  if (typeof fetchUrl === 'string' && fetchUrl.trim()) {
    return computeSourceKey(fetchUrl) || null;
  }
  return null;
}

/**
 * The single default fetch-preview service instance used by the routes
 * (T027). Tests replace it through setNewsFetchServiceForTests so the HTTP
 * surface runs against stubbed resolver/transport seams — never live network.
 */
let sharedFetchService: NewsFetchService = createNewsFetchService();

export function setNewsFetchServiceForTests(service: NewsFetchService | null): void {
  sharedFetchService = service ?? createNewsFetchService();
}

async function writeFailureAudit(
  req: express.Request,
  action: NewsAuditAction,
  result: 'validation_error' | 'forbidden' | 'not_found'
): Promise<void> {
  if (!req.user) {
    return;
  }
  await writeNewsAuditRecord({
    actor: req.user,
    action,
    itemId: auditItemId(req),
    sourceKey: auditSourceKey(req),
    result,
  });
}

/**
 * requireRole('admin') wrapper that audits forbidden mutation attempts at
 * the route layer (T008/T009) before forwarding the 403.
 */
function requireAdminWithAudit(action: NewsAuditAction): RequestHandler {
  const guard = requireRole('admin');
  return async (req, res, next) => {
    try {
      await new Promise<void>((resolve, reject) => {
        guard(req, res, (err?: unknown) => (err ? reject(err) : resolve()));
      });
      next();
    } catch (error) {
      if (error instanceof AppError && error.statusCode === 403) {
        await writeFailureAudit(req, action, 'forbidden');
      }
      next(error);
    }
  };
}

/**
 * validateBody wrapper that audits Zod validation failures at the route
 * layer before forwarding the 400.
 */
function validateBodyWithAudit(
  schema: Parameters<typeof validateBody>[0],
  action: NewsAuditAction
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
        await writeFailureAudit(req, action, 'validation_error');
      }
      next(error);
    }
  };
}

/**
 * validateBody wrapper for fetch-preview: a schema failure is a failed fetch
 * attempt, audited as 'fetch_failed' (data-model §2.2 fetch results).
 */
function validateFetchBodyWithAudit(): RequestHandler {
  const validator = validateBody(fetchPreviewSchema);
  return async (req, res, next) => {
    try {
      await new Promise<void>((resolve, reject) => {
        validator(req, res, (err?: unknown) => (err ? reject(err) : resolve()));
      });
      next();
    } catch (error) {
      if (error instanceof z.ZodError && req.user) {
        await writeNewsAuditRecord({
          actor: req.user,
          action: 'fetch_preview',
          itemId: null,
          sourceKey: auditSourceKey(req),
          result: 'fetch_failed',
        });
      }
      next(error);
    }
  };
}

/**
 * Audits AppErrors thrown by a mutation handler (photo-pipeline 400s and
 * cross-field 400s → validation_error; unknown ids → not_found), then
 * forwards the error untouched.
 */
function withMutationErrorAudit(
  action: NewsAuditAction,
  handler: (req: express.Request, res: express.Response) => Promise<void>
): RequestHandler {
  return async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error instanceof AppError && error.statusCode === 404) {
        await writeFailureAudit(req, action, 'not_found');
      } else if (error instanceof AppError && error.statusCode === 400) {
        await writeFailureAudit(req, action, 'validation_error');
      }
      next(error);
    }
  };
}

export interface NewsRouterOptions {
  /** Generous per-IP limiter applied to signed-URL (token) photo reads. */
  photoTokenReadLimiter?: RequestHandler;
}

const passThroughMiddleware: RequestHandler = (_req, _res, next) => next();

/** Router-local paths of the two photo-bytes routes (photo-loading fix). */
const NEWS_PHOTO_PATH_PATTERN = /^\/[^/]+\/photo(?:\/thumb)?$/;

/**
 * Creates the news API («الأخبار»): reads for every active role, management
 * admin-only on the server. Literal segments (fetch-preview, source-exists)
 * are registered before /:id so they are never captured as an id.
 */
export function createNewsRouter(options: NewsRouterOptions = {}): express.Router {
  const router = express.Router();
  // The photo-bytes routes carry their own dual-mode guard (session OR
  // signed capability token — an <img> cannot send a Bearer header), so the
  // router-wide active-account guard skips exactly those two GET paths.
  router.use((req, res, next) => {
    if (req.method === 'GET' && NEWS_PHOTO_PATH_PATTERN.test(req.path)) {
      next();
      return;
    }
    requireActiveAccount(req, res, next);
  });

  const readRoles = requireRole('admin', 'dean', 'student');
  const photoAccess = createPhotoAccessGuard({
    kind: 'news',
    // The router-wide requireActiveAccount is skipped for photo paths (the
    // token branch needs no session), so the session branch composes it in.
    sessionGuard: [requireActiveAccount, readRoles],
    tokenLimiter: options.photoTokenReadLimiter ?? passThroughMiddleware,
  });

  // fetch-preview (T027): admin-only, registered before the /:id routes.
  // Authorization runs before the service is invoked, so non-admins cause
  // zero outbound network work. Every attempt that reaches the handler is
  // audited (success / fetch_failed; 429s audit as fetch_failed too), and
  // nothing is ever persisted by a preview.
  router.post(
    '/fetch-preview',
    requireAdminWithAudit('fetch_preview'),
    validateFetchBodyWithAudit(),
    async (req, res, next) => {
      const user = req.user as PublicUser;
      const submittedUrl = (req.body as FetchPreviewInput).url;
      const sourceKey = computeSourceKey(submittedUrl) || null;
      try {
        const preview = await sharedFetchService.fetchPreview(submittedUrl, user);
        await writeNewsAuditRecord({
          actor: user,
          action: 'fetch_preview',
          itemId: null,
          sourceKey,
          result: 'success',
        });
        res.json({ preview });
      } catch (error) {
        await writeNewsAuditRecord({
          actor: user,
          action: 'fetch_preview',
          itemId: null,
          sourceKey,
          result: 'fetch_failed',
        }).catch(() => undefined);
        if (error instanceof NewsFetchError) {
          res.status(error.statusCode).json({ message: error.message, code: error.code });
          return;
        }
        if (error instanceof AppError) {
          res.status(error.statusCode).json({ message: error.message });
          return;
        }
        next(error);
      }
    }
  );

  router.get('/source-exists', requireRole('admin'), async (req, res, next) => {
    const parsed = sourceExistsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      next(parsed.error);
      return;
    }
    const query = parsed.data as SourceExistsQueryInput;
    const result = await checkSourceExists(query.url, query.excludeId);
    res.json(result);
  });

  router.get('/', readRoles, async (req, res, next) => {
    const parsed = newsListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      next(parsed.error);
      return;
    }
    const result = await listNews(parsed.data);
    res.json(result);
  });

  // Photo bytes: session (any active role) OR signed capability token
  // (photo-loading fix) — the token is what native <img> rendering uses.
  router.get('/:id/photo', photoAccess, async (req, res) => {
    sendNewsPhoto(req, res, await getNewsPhotoImage(getRouteId(req)));
  });

  // Card-size thumbnail: identical access and ETag/304 contract as the full
  // photo route — only the body is smaller.
  router.get('/:id/photo/thumb', photoAccess, async (req, res) => {
    sendNewsPhoto(req, res, await getNewsPhotoThumbImage(getRouteId(req)));
  });

  router.get('/:id', readRoles, async (req, res) => {
    const news = await getNewsById(getRouteId(req));
    res.json({ news });
  });

  router.post(
    '/',
    requireAdminWithAudit('create'),
    validateBodyWithAudit(newsCreateSchema, 'create'),
    withMutationErrorAudit('create', async (req, res) => {
      const news = await createNews(req.body as NewsCreateInput, req.user as PublicUser);
      res.status(201).json({ news });
    })
  );

  router.patch(
    '/:id',
    requireAdminWithAudit('update'),
    validateBodyWithAudit(newsUpdateSchema, 'update'),
    withMutationErrorAudit('update', async (req, res) => {
      const news = await updateNews(
        getRouteId(req),
        req.body as NewsUpdateInput,
        req.user as PublicUser
      );
      res.json({ news });
    })
  );

  router.delete(
    '/:id',
    requireAdminWithAudit('delete'),
    withMutationErrorAudit('delete', async (req, res) => {
      await deleteNews(getRouteId(req), req.user as PublicUser);
      res.json({ message: 'تم حذف الخبر بنجاح' });
    })
  );

  return router;
}
