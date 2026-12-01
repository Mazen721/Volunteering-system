import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Signed photo capability tokens (photo-loading fix).
 *
 * Photo bytes used to be reachable only through an authenticated blob fetch
 * (a Bearer token cannot ride an <img> tag), which forced every photo through
 * a serial JS fetch after session verification — the initials-then-photo
 * flash and the slow news photos the owner reported. Photos are now rendered
 * with native <img> tags whose src carries one of these tokens instead: the
 * token IS the capability (the same model as Google/Facebook avatar URLs).
 *
 * A token binds exactly one photo: its kind ('news' | 'user'), its owner id,
 * and its current VERSION (news: the photo's content hash; user: the
 * photoVersion counter). Replacing or removing a photo changes the version,
 * so previously issued URLs die naturally; a token minted for photo A is
 * useless on photo B. Expiry is ~24h from minting (DTOs are re-fetched on
 * every app load, so live clients always hold fresh tokens).
 *
 * The expiry is BUCKETED to the hour: every token minted within the same
 * hour for the same photo+version is byte-identical. This is load-bearing
 * for the browser HTTP cache — a per-second expiry would change the URL on
 * every DTO response and the cache could never hit across page loads.
 *
 * Secret: PHOTO_TOKEN_SECRET when configured, else the app's JWT_SECRET
 * (createApp resolves this and calls configurePhotoTokenSecret once).
 */

export type PhotoTokenKind = 'news' | 'user';

export interface PhotoTokenPayload {
  kind: PhotoTokenKind;
  id: string;
  version: string;
  /** Expiry, unix seconds. */
  exp: number;
}

export const PHOTO_TOKEN_TTL_SECONDS = 24 * 60 * 60;

let configuredSecret: string | null = null;

export function configurePhotoTokenSecret(secret: string): void {
  configuredSecret = secret;
}

function resolveSecret(): string {
  const secret =
    configuredSecret ?? process.env.PHOTO_TOKEN_SECRET ?? process.env.JWT_SECRET ?? '';
  if (!secret) {
    throw new Error(
      'Photo token secret is not configured (set PHOTO_TOKEN_SECRET or JWT_SECRET)'
    );
  }
  return secret;
}

function signPayload(payloadB64: string): string {
  return createHmac('sha256', resolveSecret()).update(payloadB64).digest('base64url');
}

/**
 * Mints a token for one photo at one version. `ttlSeconds` exists so tests
 * can mint already-expired tokens; production callers use the 24h default.
 */
export function signPhotoToken(
  input: { kind: PhotoTokenKind; id: string; version: string },
  ttlSeconds: number = PHOTO_TOKEN_TTL_SECONDS
): string {
  const payload: PhotoTokenPayload = {
    kind: input.kind,
    id: input.id,
    version: input.version,
    // Hour-bucketed expiry (see header note): stable URLs within the hour.
    exp: Math.floor((Math.floor(Date.now() / 1000) + ttlSeconds) / 3600) * 3600,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${payloadB64}.${signPayload(payloadB64)}`;
}

/**
 * Verifies signature (timing-safe), shape, and expiry. Returns the payload
 * or null for ANY failure — callers must not distinguish failure modes.
 */
export function verifyPhotoToken(token: string): PhotoTokenPayload | null {
  if (typeof token !== 'string' || !token) return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot === token.length - 1) return null;
  const payloadB64 = token.slice(0, dot);
  const signature = token.slice(dot + 1);

  const expected = signPayload(payloadB64);
  const givenBuf = Buffer.from(signature, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (givenBuf.length !== expectedBuf.length || !timingSafeEqual(givenBuf, expectedBuf)) {
    return null;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof payload !== 'object' || payload === null) return null;
  const candidate = payload as Partial<PhotoTokenPayload>;
  if (candidate.kind !== 'news' && candidate.kind !== 'user') return null;
  if (typeof candidate.id !== 'string' || !candidate.id) return null;
  if (typeof candidate.version !== 'string' || !candidate.version) return null;
  if (typeof candidate.exp !== 'number' || !Number.isFinite(candidate.exp)) return null;
  if (candidate.exp <= Math.floor(Date.now() / 1000)) return null;
  return candidate as PhotoTokenPayload;
}

/** Signed render path for a news photo (full or card thumbnail variant). */
export function signedNewsPhotoPath(id: string, photoHash: string, thumb = false): string {
  const token = signPhotoToken({ kind: 'news', id, version: photoHash });
  return `/api/news/${id}/photo${thumb ? '/thumb' : ''}?t=${token}`;
}

/** Signed render path for a user avatar (full or 128px thumbnail variant). */
export function signedUserPhotoPath(id: string, photoVersion: number, thumb = false): string {
  const token = signPhotoToken({ kind: 'user', id, version: String(photoVersion) });
  return `/api/users/${id}/photo${thumb ? '/thumb' : ''}?t=${token}`;
}
