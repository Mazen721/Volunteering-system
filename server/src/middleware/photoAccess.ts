import type { Request, RequestHandler } from 'express';
import type { PhotoTokenKind, PhotoTokenPayload } from '../utils/photoToken.js';
import { verifyPhotoToken } from '../utils/photoToken.js';
import { AppError } from '../utils/errors.js';

declare global {
  namespace Express {
    interface Request {
      /**
       * Set when a photo-bytes request was authorized by a signed photo
       * token instead of a Bearer session (photo-loading fix). The handler
       * must still bind the grant to the photo's CURRENT version.
       */
      photoGrant?: PhotoTokenPayload;
    }
  }
}

const PHOTO_TOKEN_PATH_PATTERN = /^\/(?:api\/)?(?:news|users)\/[^/]+\/photo(?:\/thumb)?$/;

/**
 * True for GET photo-bytes requests carrying a `?t=` token. The global auth
 * middleware uses this to defer authorization to the route-level photo
 * access guard (which verifies the token cryptographically) instead of
 * demanding a Bearer session an <img> tag cannot send.
 */
export function isPhotoTokenRequest(req: Request): boolean {
  if (req.method !== 'GET') return false;
  const token = req.query?.t;
  if (typeof token !== 'string' || !token) return false;
  const originalPath = req.originalUrl.split('?')[0]?.replace(/\/+$/, '') ?? '';
  const path = req.path.replace(/\/+$/, '');
  return PHOTO_TOKEN_PATH_PATTERN.test(originalPath) || PHOTO_TOKEN_PATH_PATTERN.test(path);
}

function routeId(req: Request): string {
  const value = req.params.id;
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

export interface PhotoAccessGuardOptions {
  kind: PhotoTokenKind;
  /** Guard chain applied when a Bearer session is present (existing rules). */
  sessionGuard: RequestHandler | RequestHandler[];
  /**
   * Limiter applied ONLY to token-authorized requests (keyed generously by
   * IP in app wiring); session requests keep their own existing limiters,
   * which the sessionGuard chain is responsible for.
   */
  tokenLimiter?: RequestHandler;
}

const INVALID_TOKEN_MESSAGE = 'رابط الصورة غير صالح أو منتهٍ';

/**
 * Dual-mode guard for the photo-bytes routes (photo-loading fix):
 * - Bearer session present → the existing session guard decides, unchanged.
 * - No session → the `?t=` capability token decides: signature, expiry, and
 *   an exact kind + owner-id match against this route. The photo VERSION
 *   binding is completed in the handler, which compares the grant against
 *   the photo's current version (a changed/removed photo → 404).
 */
export function createPhotoAccessGuard(options: PhotoAccessGuardOptions): RequestHandler {
  return (req, res, next) => {
    if (req.user) {
      const guards = Array.isArray(options.sessionGuard)
        ? options.sessionGuard
        : [options.sessionGuard];
      let index = 0;
      const step = (err?: unknown) => {
        if (err) {
          next(err as Error);
          return;
        }
        if (index >= guards.length) {
          next();
          return;
        }
        const guard = guards[index] as RequestHandler;
        index += 1;
        try {
          guard(req, res, step);
        } catch (error) {
          next(error as Error);
        }
      };
      step();
      return;
    }
    const token = req.query.t;
    if (typeof token !== 'string' || !token) {
      next(new AppError(401, INVALID_TOKEN_MESSAGE));
      return;
    }
    const payload = verifyPhotoToken(token);
    if (!payload || payload.kind !== options.kind || payload.id !== routeId(req)) {
      next(new AppError(401, INVALID_TOKEN_MESSAGE));
      return;
    }
    req.photoGrant = payload;
    if (options.tokenLimiter) {
      options.tokenLimiter(req, res, next);
      return;
    }
    next();
  };
}

/**
 * Version binding for token-authorized requests: returns an AppError 404
 * when the grant's version no longer matches the photo's current version
 * (photo replaced or removed since the URL was minted), else null. Session
 * requests (no grant) always pass — they were authorized by role/status.
 */
export function photoGrantVersionError(
  req: Request,
  currentVersion: string,
  notFoundMessage: string
): AppError | null {
  if (req.photoGrant && req.photoGrant.version !== currentVersion) {
    return new AppError(404, notFoundMessage);
  }
  return null;
}
