import express from 'express';
import compression from 'compression';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { createAuthMiddleware } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import type { RateLimiterOverrides } from './middleware/rateLimiter.js';
import { createAppRateLimiters } from './middleware/rateLimiter.js';
import { createActivitiesRouter } from './routes/activities.routes.js';
import { createApplicationsRouter } from './routes/applications.routes.js';
import { createProtectedAuthRouter, createPublicAuthRouter } from './routes/auth.routes.js';
import { createExcelRouter } from './routes/excel.routes.js';
import { createNewsRouter } from './routes/news.routes.js';
import { createNotificationsRouter } from './routes/notifications.routes.js';
import { createOpportunitiesRouter } from './routes/opportunities.routes.js';
import {
  createPartnershipRequestsRouter,
  createPublicPartnershipRouter,
} from './routes/partnership.routes.js';
import { createRegistrationsRouter } from './routes/registrations.routes.js';
import { createSettingsRouter } from './routes/settings.routes.js';
import { createStatsRouter } from './routes/stats.routes.js';
import { createUsersRouter } from './routes/users.routes.js';
import { createVolunteersRouter } from './routes/volunteers.routes.js';
import { getOpportunityCoverImage } from './services/opportunity.service.js';
import { configurePhotoTokenSecret } from './utils/photoToken.js';

export interface CreateAppOptions {
  clientUrl: string;
  jwtSecret: string;
  allowedEmailDomains?: readonly string[];
  rateLimit?: RateLimiterOverrides;
  /** Photo capability-token secret; defaults to PHOTO_TOKEN_SECRET env, else jwtSecret. */
  photoTokenSecret?: string;
}

const HEALTH_PING_TIMEOUT_MS = 2000;

/** True only when Mongoose is connected AND the server answers a ping. */
async function probeDatabase(): Promise<boolean> {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    return false;
  }
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      mongoose.connection.db.admin().ping(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('health ping timed out')),
          HEALTH_PING_TIMEOUT_MS
        );
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

function parseAllowedOrigins(clientUrl: string): string | string[] {
  const origins = String(clientUrl)
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return origins.length === 1 ? origins[0] : origins;
}

/**
 * Creates the Express application with security headers, rate limiters, and JWT-protected API routes.
 */
export function createApp({
  clientUrl,
  jwtSecret,
  allowedEmailDomains = [],
  rateLimit,
  photoTokenSecret,
}: CreateAppOptions): express.Express {
  // Signed photo URLs (photo-loading fix) are minted inside services while
  // building DTOs, so the secret is configured once here at app creation.
  configurePhotoTokenSecret(photoTokenSecret ?? process.env.PHOTO_TOKEN_SECRET ?? jwtSecret);
  const app = express();
  // The app always runs behind a single reverse proxy (university VPS Nginx,
  // Railway, or Vercel). Trusting exactly one proxy hop makes req.ip the real
  // client IP, which the rate limiters and any IP logging rely on; without it
  // every user shares the proxy's IP and per-IP limits lock out everyone.
  app.set('trust proxy', 1);
  const rateLimiters = createAppRateLimiters(rateLimit);

  app.use(helmet());
  // exposedHeaders ETag: kept from the blob-cache era (Part D) — harmless
  // now that photos render via native <img> with HTTP caching, and still
  // useful to any API consumer reading photo responses cross-origin.
  app.use(cors({ origin: parseAllowedOrigins(clientUrl), exposedHeaders: ['ETag'] }));
  // gzip for API responses: list payloads are JSON-heavy and were shipped
  // uncompressed (the audit measured the board call at ~752 KB raw).
  app.use(compression());
  // 2 MB so an uploaded opportunity cover (a downscaled data URL of at most
  // ~1 MB of image data, validated per-field) fits in the JSON body.
  app.use(express.json({ limit: '2mb' }));

  // M6: the health endpoint probes MongoDB for real (readyState + ping,
  // 2 s ceiling) instead of unconditionally reporting ok — a process whose
  // database is down now answers 503/degraded so platform health checks
  // (Railway) and operators see the truth.
  app.get('/api/health', async (_req, res) => {
    if (await probeDatabase()) {
      res.json({ status: 'ok', db: 'ok' });
      return;
    }
    res.status(503).json({ status: 'degraded', db: 'down' });
  });

  // Public cover images (see getOpportunityCoverImage): mounted before the
  // JWT middleware because <img> tags cannot send Authorization headers.
  // ETag revalidation keeps repeat views at a 304.
  app.get('/api/opportunities/:id/cover', async (req, res, next) => {
    try {
      const image = await getOpportunityCoverImage(req.params.id);
      if (!image) {
        res.status(404).json({ message: 'الصورة غير موجودة' });
        return;
      }
      res.setHeader('Content-Type', image.contentType);
      res.setHeader('ETag', image.etag);
      res.setHeader('Cache-Control', 'private, no-cache');
      // The client is served from a different origin (Vercel vs the API
      // host), and helmet's default same-origin resource policy would make
      // the browser refuse to render this <img> at all. This public display
      // asset is explicitly cross-origin embeddable.
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      if (req.headers['if-none-match'] === image.etag) {
        res.status(304).end();
        return;
      }
      res.send(image.body);
    } catch (error) {
      next(error);
    }
  });

  app.use(
    '/api/auth',
    createPublicAuthRouter(jwtSecret, {
      loginRateLimiter: rateLimiters.login,
      registerRateLimiter: rateLimiters.register,
      allowedEmailDomains,
    })
  );
  // Public partnership form («طلب شراكة»): external organisations have no
  // account, so the submission endpoint is mounted before the JWT
  // middleware; it carries its own per-IP limiter + honeypot. Only POST /
  // is defined here — every other method/path falls through to the
  // authenticated admin router mounted below.
  app.use(
    '/api/partnership-requests',
    createPublicPartnershipRouter(rateLimiters.partnershipSubmit)
  );
  app.use('/api', createAuthMiddleware(jwtSecret));
  // Global flood guard + heavier-endpoint limiters (W-1). Mounted after the
  // public auth routes and the health/cover endpoints above.
  app.use('/api', rateLimiters.global);
  app.use('/api/excel/import', rateLimiters.excelImport);
  app.use('/api/stats/report', rateLimiters.report);

  app.use(
    '/api/auth',
    createProtectedAuthRouter({ photoUploadLimiter: rateLimiters.photoUpload })
  );
  app.use(
    '/api/users',
    createUsersRouter({
      photoReadLimiter: rateLimiters.photoRead,
      photoTokenReadLimiter: rateLimiters.photoTokenRead,
    })
  );
  app.use('/api/registrations', createRegistrationsRouter());
  app.use('/api/volunteers', createVolunteersRouter());
  app.use('/api/activities', createActivitiesRouter());
  app.use(
    '/api/opportunities',
    createOpportunitiesRouter(jwtSecret, rateLimiters.checkIn, rateLimiters.checkInToken)
  );
  app.use('/api/applications', createApplicationsRouter());
  app.use('/api/stats', createStatsRouter());
  app.use('/api/notifications', createNotificationsRouter());
  app.use('/api/news', createNewsRouter({ photoTokenReadLimiter: rateLimiters.photoTokenRead }));
  app.use('/api/partnership-requests', createPartnershipRequestsRouter());
  app.use('/api/settings', createSettingsRouter());
  app.use('/api/excel', createExcelRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
