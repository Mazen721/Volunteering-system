import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import {
  NEWS_FETCH_DEADLINE_MS,
  NEWS_FETCH_DEDUP_TTL_MS,
  NEWS_FETCH_MAX_CONCURRENT,
  NEWS_FETCH_RATE_GLOBAL,
  NEWS_FETCH_RATE_PER_ADMIN,
  NEWS_PHOTO_MAX_LENGTH,
  NEWS_URL_MAX_LENGTH,
  type NewsFetchErrorCode,
  type NewsFetchWarningCode,
} from '../constants/enums.js';
import { AppError } from '../utils/errors.js';
import { getCairoDateTimeParts } from '../utils/cairoTime.js';
import { processNewsPhoto } from './news.service.js';

export interface NewsFetchWarning {
  code: NewsFetchWarningCode;
  message: string;
}

export interface NewsFetchPreviewDTO {
  title: string;
  summary: string;
  body: string;
  date: string | null;
  photo: string | null;
  sourceUrl: string;
  isExcerpt: true;
  warnings: NewsFetchWarning[];
}

export type NewsFetchResolveHost = (hostname: string) => Promise<string[]>;

export interface NewsFetchTransportRequest {
  url: URL;
  addresses: string[];
  headers: Record<string, string>;
  timeoutMs: number;
  maxBytes: number;
}

export interface NewsFetchTransportResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

export type NewsFetchTransport = (
  request: NewsFetchTransportRequest
) => Promise<NewsFetchTransportResponse>;

export interface NewsFetchLimits {
  deadlineMs: number;
  ratePerAdmin: number;
  rateGlobal: number;
  maxConcurrent: number;
  dedupTtlMs: number;
}

export interface NewsFetchDeps {
  resolveHost?: NewsFetchResolveHost;
  transport?: NewsFetchTransport;
  limits?: Partial<NewsFetchLimits>;
  now?: () => number;
}

export interface NewsFetchService {
  fetchPreview(url: string, actor: { id: string }): Promise<NewsFetchPreviewDTO>;
}

/** Coded fetch-preview failure (research §4): never surfaces as a generic 500. */
export class NewsFetchError extends AppError {
  readonly code: NewsFetchErrorCode;

  constructor(code: NewsFetchErrorCode, statusCode: number, message: string) {
    super(statusCode, message);
    this.name = 'NewsFetchError';
    this.code = code;
  }
}

const NOT_FACEBOOK_MESSAGE = 'الرابط المرسل ليس رابط منشور على فيسبوك';
const FETCH_BLOCKED_MESSAGE =
  'تعذر جلب المنشور من فيسبوك، ربما يتطلب تسجيل الدخول أو تم رفض الوصول إليه';
const NO_DATA_MESSAGE = 'لم يتم العثور على محتوى قابل للاستخدام في هذا المنشور';
const TIMEOUT_MESSAGE = 'انتهت مهلة جلب المنشور، يرجى المحاولة مرة أخرى';
const NETWORK_ERROR_MESSAGE = 'حدث خطأ في الشبكة أثناء جلب المنشور، يرجى المحاولة مرة أخرى';
const RATE_LIMIT_MESSAGE = 'تم تجاوز الحد المسموح به لطلبات الجلب، يرجى الانتظار والمحاولة لاحقاً';

const WARNING_MESSAGES: Record<NewsFetchWarningCode, string> = {
  PHOTO_MISSING: 'لم يتم العثور على صورة في المنشور، يرجى إضافة صورة يدوياً',
  DATE_MISSING: 'لم يتم العثور على تاريخ المنشور، يرجى إدخاله يدوياً',
  PHOTO_TOO_LARGE: 'صورة المنشور أكبر من الحد المسموح به، يرجى إضافة صورة أصغر يدوياً',
  PHOTO_INVALID: 'صورة المنشور غير صالحة، يرجى إضافة صورة يدوياً',
  TITLE_MISSING: 'لم يتم العثور على عنوان صالح للمنشور، يرجى إدخاله يدوياً',
  BODY_MISSING: 'لم يتم العثور على نص كافٍ للمنشور، يرجى إدخاله يدوياً',
  TITLE_TRUNCATED: 'تم اختصار عنوان المنشور إلى 200 حرف',
};

const PAGE_MAX_BYTES = 2_000_000;
const PHOTO_MAX_BYTES = 5_000_000;
const MAX_REDIRECT_HOPS = 3;
const RATE_WINDOW_MS = 3_600_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const PHOTO_CONTENT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
/** Exact message of the sharp pipeline's post-encode cap rejection (news.service.ts). */
const PHOTO_TOO_LARGE_PIPELINE_MESSAGE = 'أكبر من الحد المسموح به (1 ميجابايت)';

function notFacebookError(): NewsFetchError {
  return new NewsFetchError('NOT_FACEBOOK', 400, NOT_FACEBOOK_MESSAGE);
}

function fetchBlockedError(): NewsFetchError {
  return new NewsFetchError('FETCH_BLOCKED', 422, FETCH_BLOCKED_MESSAGE);
}

function noDataError(): NewsFetchError {
  return new NewsFetchError('NO_DATA', 422, NO_DATA_MESSAGE);
}

function timeoutError(): NewsFetchError {
  return new NewsFetchError('TIMEOUT', 422, TIMEOUT_MESSAGE);
}

function networkError(): NewsFetchError {
  return new NewsFetchError('NETWORK_ERROR', 422, NETWORK_ERROR_MESSAGE);
}

/** Internal signal: a response body exceeded its byte cap while streaming. */
class ResponseTooLargeError extends Error {
  constructor() {
    super('Response body exceeds the byte cap');
    this.name = 'ResponseTooLargeError';
  }
}

// ---------------------------------------------------------------------------
// Address validation (SSRF): private / reserved ranges per the task spec.
// ---------------------------------------------------------------------------

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) {
    return null;
  }
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const octet = Number(part);
    if (octet > 255) {
      return null;
    }
    value = value * 256 + octet;
  }
  return value;
}

const IPV4_BLOCKED_CIDRS: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function isBlockedIpv4(value: number): boolean {
  return IPV4_BLOCKED_CIDRS.some(([base, prefix]) => {
    const baseValue = ipv4ToInt(base);
    if (baseValue === null) {
      return false;
    }
    const blockSize = 2 ** (32 - prefix);
    return Math.floor(value / blockSize) === Math.floor(baseValue / blockSize);
  });
}

/** Expands an IPv6 address to its 16 bytes; an embedded IPv4 tail is supported. */
function ipv6ToBytes(ip: string): number[] | null {
  let rest = ip;
  let embeddedV4: number[] = [];
  const lastColon = rest.lastIndexOf(':');
  if (lastColon >= 0) {
    const tail = rest.slice(lastColon + 1);
    if (tail.includes('.')) {
      const v4 = ipv4ToInt(tail);
      if (v4 === null) {
        return null;
      }
      embeddedV4 = [Math.floor(v4 / 2 ** 24) % 256, Math.floor(v4 / 2 ** 16) % 256, Math.floor(v4 / 2 ** 8) % 256, v4 % 256];
      rest = rest.slice(0, lastColon);
    }
  }
  const halves = rest.split('::');
  if (halves.length > 2) {
    return null;
  }
  const parseGroups = (segment: string): number[] | null => {
    if (segment === '') {
      return [];
    }
    const groups: number[] = [];
    for (const group of segment.split(':')) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(group)) {
        return null;
      }
      groups.push(parseInt(group, 16));
    }
    return groups;
  };
  const head = parseGroups(halves[0] ?? '');
  if (head === null) {
    return null;
  }
  let groups: number[];
  if (halves.length === 2) {
    const tailGroups = parseGroups(halves[1] ?? '');
    if (tailGroups === null) {
      return null;
    }
    const embeddedGroups = embeddedV4.length > 0 ? 2 : 0;
    const missing = 8 - head.length - tailGroups.length - embeddedGroups;
    if (missing < 0) {
      return null;
    }
    groups = [...head, ...new Array<number>(missing).fill(0), ...tailGroups];
  } else {
    groups = head;
  }
  const bytes: number[] = [];
  for (const group of groups) {
    bytes.push(Math.floor(group / 256), group % 256);
  }
  bytes.push(...embeddedV4);
  return bytes.length === 16 ? bytes : null;
}

export function isPrivateOrReservedAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) {
    const value = ipv4ToInt(address);
    return value === null ? true : isBlockedIpv4(value);
  }
  if (kind === 6) {
    const bytes = ipv6ToBytes(address.toLowerCase());
    if (!bytes) {
      return true;
    }
    // IPv4-mapped ::ffff:a.b.c.d is judged by its IPv4 tail.
    if (bytes.slice(0, 10).every((byte) => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
      const tail = (bytes[12] ?? 0) * 2 ** 24 + (bytes[13] ?? 0) * 2 ** 16 + (bytes[14] ?? 0) * 2 ** 8 + (bytes[15] ?? 0);
      return isBlockedIpv4(tail);
    }
    if (bytes.every((byte) => byte === 0)) {
      return true; // ::/128 unspecified
    }
    if (bytes.slice(0, 15).every((byte) => byte === 0) && bytes[15] === 1) {
      return true; // ::1 loopback
    }
    const first = bytes[0] ?? 0;
    const second = bytes[1] ?? 0;
    if (first === 0xfe && (second & 0xc0) === 0x80) {
      return true; // fe80::/10 link-local
    }
    if ((first & 0xfe) === 0xfc) {
      return true; // fc00::/7 unique local
    }
    if (first === 0xff) {
      return true; // ff00::/8 multicast
    }
    if (first === 0x20 && second === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) {
      return true; // 2001:db8::/32 documentation
    }
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// URL gate (T021) and host allowlists.
// ---------------------------------------------------------------------------

const FACEBOOK_POST_PATH_PATTERNS: ReadonlyArray<RegExp> = [
  /^\/share\/p\/[^/]+\/?$/,
  /^\/share\/[^/]+\/?$/,
  /^\/[^/]+\/posts\/[^/]+\/?$/,
  /^\/groups\/[^/]+\/(posts|permalink)\/[^/]+\/?$/,
  /^\/permalink\.php$/,
];

function isFacebookHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'facebook.com' || host.endsWith('.facebook.com');
}

function isFbcdnHost(hostname: string): boolean {
  return hostname.toLowerCase().endsWith('.fbcdn.net');
}

function assertFacebookPostUrl(rawUrl: string): URL {
  if (rawUrl.length > NEWS_URL_MAX_LENGTH) {
    throw notFacebookError();
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw notFacebookError();
  }
  if (url.protocol !== 'https:') {
    throw notFacebookError();
  }
  if (url.username || url.password) {
    throw notFacebookError();
  }
  if (url.port !== '' && url.port !== '443') {
    throw notFacebookError();
  }
  if (!isFacebookHost(url.hostname)) {
    throw notFacebookError();
  }
  if (!FACEBOOK_POST_PATH_PATTERNS.some((pattern) => pattern.test(url.pathname))) {
    throw notFacebookError();
  }
  return url;
}

/** Per-request allowlist check applied before EVERY outbound request. */
function assertRequestAllowed(url: URL, kind: 'page' | 'photo'): void {
  if (url.protocol !== 'https:') {
    throw fetchBlockedError();
  }
  if (url.username || url.password) {
    throw fetchBlockedError();
  }
  if (url.port !== '' && url.port !== '443') {
    throw fetchBlockedError();
  }
  const allowed = kind === 'page' ? isFacebookHost(url.hostname) : isFbcdnHost(url.hostname);
  if (!allowed) {
    throw fetchBlockedError();
  }
}

// ---------------------------------------------------------------------------
// Default injectable seams: DNS resolver + pinned HTTP transport.
// ---------------------------------------------------------------------------

const defaultResolveHost: NewsFetchResolveHost = async (hostname) => {
  const records = await lookup(hostname, { all: true });
  return records.map((record) => record.address);
};

function createDefaultTransport(): NewsFetchTransport {
  return (request) =>
    new Promise<NewsFetchTransportResponse>((resolve, reject) => {
      const address = request.addresses[0];
      if (!address) {
        reject(new Error('No validated address available'));
        return;
      }
      const family = isIP(address) === 6 ? 6 : 4;
      const isHttps = request.url.protocol === 'https:';
      const lib = isHttps ? https : http;
      const chunks: Buffer[] = [];
      let received = 0;
      let settled = false;
      const fail = (error: Error): void => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      };
      const req = lib.request(
        {
          protocol: request.url.protocol,
          hostname: request.url.hostname,
          port: request.url.port ? Number(request.url.port) : isHttps ? 443 : 80,
          path: `${request.url.pathname}${request.url.search}`,
          method: 'GET',
          headers: { ...request.headers, Host: request.url.host },
          servername: isHttps ? request.url.hostname : undefined,
          // DNS pinning: the lookup returns ONLY the pre-validated address,
          // while SNI (servername) and the Host header keep the real host.
          lookup: (_hostname, _options, callback) => {
            callback(null, address, family);
          },
        },
        (res) => {
          res.on('data', (chunk: Buffer) => {
            received += chunk.length;
            if (received > request.maxBytes) {
              const error = new Error('Response body exceeds the byte cap') as Error & {
                code?: string;
              };
              error.code = 'NEWS_RESPONSE_TOO_LARGE';
              req.destroy();
              fail(error);
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            if (!settled) {
              settled = true;
              resolve({
                status: res.statusCode ?? 0,
                headers: res.headers,
                body: Buffer.concat(chunks),
              });
            }
          });
          res.on('error', fail);
        }
      );
      req.setTimeout(request.timeoutMs, () => {
        const error = new Error('Request timed out') as Error & { code?: string };
        error.code = 'NEWS_TRANSPORT_TIMEOUT';
        req.destroy(error);
      });
      req.on('error', fail);
      req.end();
    });
}

// ---------------------------------------------------------------------------
// Open Graph extraction (T023): bounded tokenizer, entity decoding, cleanup.
// ---------------------------------------------------------------------------

interface OpenGraphData {
  title?: string;
  description?: string;
  image?: string;
  siteName?: string;
  publishedTime?: string;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const codePoint = parseInt(entity.slice(2), 16);
      return Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : whole;
    }
    if (entity.startsWith('#')) {
      const codePoint = parseInt(entity.slice(1), 10);
      return Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : whole;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? whole;
  });
}

/** Strips control characters (keeping \n) and bidi-override characters (M14). */
function cleanExtractedText(value: string): string {
  let cleaned = '';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0x0a) {
      cleaned += '\n';
      continue;
    }
    if (code === 0x0d) {
      cleaned += '\n';
      continue;
    }
    if (code < 0x20 || code === 0x7f) {
      continue;
    }
    if ((code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)) {
      continue;
    }
    cleaned += char;
  }
  return cleaned;
}

function parseMetaAttributes(tag: string): Map<string, string> {
  const attributes = new Map<string, string>();
  const attributePattern = /([a-zA-Z][a-zA-Z0-9:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attributePattern.exec(tag)) !== null) {
    const name = (match[1] ?? '').toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    if (!attributes.has(name)) {
      attributes.set(name, value);
    }
  }
  return attributes;
}

function extractOpenGraph(html: string): OpenGraphData {
  const data: OpenGraphData = {};
  const lower = html.toLowerCase();
  let searchFrom = 0;
  let scanned = 0;
  while (scanned < 500) {
    const tagStart = lower.indexOf('<meta', searchFrom);
    if (tagStart === -1) {
      break;
    }
    const tagEnd = html.indexOf('>', tagStart);
    if (tagEnd === -1) {
      break;
    }
    const tag = html.slice(tagStart, Math.min(tagEnd + 1, tagStart + 4096));
    searchFrom = tagEnd + 1;
    scanned += 1;
    const attributes = parseMetaAttributes(tag);
    const key = (attributes.get('property') ?? attributes.get('name') ?? '').toLowerCase();
    const content = attributes.get('content');
    if (content === undefined || key === '') {
      continue;
    }
    const value = cleanExtractedText(decodeHtmlEntities(content));
    if (key === 'og:title' && data.title === undefined) {
      data.title = value;
    } else if (key === 'og:description' && data.description === undefined) {
      data.description = value;
    } else if (key === 'og:image' && data.image === undefined) {
      data.image = value;
    } else if (key === 'og:site_name' && data.siteName === undefined) {
      data.siteName = value;
    } else if (
      (key === 'article:published_time' || key === 'og:published_time') &&
      data.publishedTime === undefined
    ) {
      data.publishedTime = value;
    }
  }
  return data;
}

function countNonSpace(value: string): number {
  return value.replace(/\s/g, '').length;
}

function deriveSummary(body: string): string {
  if (body.length <= 300) {
    return body;
  }
  const prefix = body.slice(0, 300);
  const lastBoundary = Math.max(prefix.lastIndexOf(' '), prefix.lastIndexOf('\n'));
  if (lastBoundary > 0) {
    return prefix.slice(0, lastBoundary).trimEnd();
  }
  return prefix;
}

/** Converts a fetched instant to its Africa/Cairo calendar day at UTC noon. */
function cairoDayToUtcNoonIso(instant: Date): string | null {
  if (Number.isNaN(instant.getTime())) {
    return null;
  }
  const parts = getCairoDateTimeParts(instant);
  const year = String(parts.year).padStart(4, '0');
  const month = String(parts.month).padStart(2, '0');
  const day = String(parts.day).padStart(2, '0');
  return `${year}-${month}-${day}T12:00:00.000Z`;
}

function getHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | undefined {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name) {
      return Array.isArray(value) ? value[0] : value;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Service factory (T021–T026).
// ---------------------------------------------------------------------------

export function createNewsFetchService(deps: NewsFetchDeps = {}): NewsFetchService {
  const resolveHost = deps.resolveHost ?? defaultResolveHost;
  const transport = deps.transport ?? createDefaultTransport();
  const now = deps.now ?? (() => Date.now());
  const limits: NewsFetchLimits = {
    deadlineMs: deps.limits?.deadlineMs ?? NEWS_FETCH_DEADLINE_MS,
    ratePerAdmin: deps.limits?.ratePerAdmin ?? NEWS_FETCH_RATE_PER_ADMIN,
    rateGlobal: deps.limits?.rateGlobal ?? NEWS_FETCH_RATE_GLOBAL,
    maxConcurrent: deps.limits?.maxConcurrent ?? NEWS_FETCH_MAX_CONCURRENT,
    dedupTtlMs: deps.limits?.dedupTtlMs ?? NEWS_FETCH_DEDUP_TTL_MS,
  };

  // Abuse-control state lives in the instance (T026).
  const dedupCache = new Map<string, { preview: NewsFetchPreviewDTO; expiresAt: number }>();
  const perAdminWindows = new Map<string, { windowStart: number; count: number }>();
  let globalWindow = { windowStart: 0, count: 0 };
  let activeCount = 0;
  interface SemaphoreWaiter {
    wake: () => void;
  }
  const semaphoreQueue: SemaphoreWaiter[] = [];

  function checkRateLimits(actorId: string): void {
    const current = now();
    if (current - globalWindow.windowStart >= RATE_WINDOW_MS) {
      globalWindow = { windowStart: current, count: 0 };
    }
    let adminWindow = perAdminWindows.get(actorId);
    if (!adminWindow || current - adminWindow.windowStart >= RATE_WINDOW_MS) {
      adminWindow = { windowStart: current, count: 0 };
      perAdminWindows.set(actorId, adminWindow);
    }
    if (adminWindow.count >= limits.ratePerAdmin || globalWindow.count >= limits.rateGlobal) {
      throw new AppError(429, RATE_LIMIT_MESSAGE);
    }
    adminWindow.count += 1;
    globalWindow.count += 1;
  }

  async function acquireSemaphore(deadlineAt: number): Promise<void> {
    if (activeCount < limits.maxConcurrent) {
      activeCount += 1;
      return;
    }
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const waiter: SemaphoreWaiter = {
        wake: () => {
          clearTimeout(timer);
          activeCount += 1;
          resolvePromise();
        },
      };
      const remaining = deadlineAt - now();
      const timer = setTimeout(
        () => {
          const index = semaphoreQueue.indexOf(waiter);
          if (index >= 0) {
            semaphoreQueue.splice(index, 1);
          }
          rejectPromise(timeoutError());
        },
        Math.max(0, remaining)
      );
      semaphoreQueue.push(waiter);
    });
    if (now() >= deadlineAt) {
      releaseSemaphore();
      throw timeoutError();
    }
  }

  function releaseSemaphore(): void {
    const next = semaphoreQueue.shift();
    if (next) {
      next.wake();
    } else {
      activeCount -= 1;
    }
  }

  async function callTransport(
    request: NewsFetchTransportRequest,
    deadlineAt: number
  ): Promise<NewsFetchTransportResponse> {
    const remaining = deadlineAt - now();
    if (remaining <= 0) {
      throw timeoutError();
    }
    const boundedRequest: NewsFetchTransportRequest = { ...request, timeoutMs: remaining };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const transportPromise = Promise.resolve().then(() => transport(boundedRequest));
    transportPromise.catch(() => undefined);
    try {
      return await Promise.race([
        transportPromise,
        new Promise<never>((_resolvePromise, rejectPromise) => {
          timer = setTimeout(() => rejectPromise(timeoutError()), remaining);
        }),
      ]);
    } catch (error) {
      if (error instanceof NewsFetchError) {
        throw error;
      }
      const coded = error as { code?: unknown } | null;
      if (coded && coded.code === 'NEWS_RESPONSE_TOO_LARGE') {
        throw new ResponseTooLargeError();
      }
      if (coded && coded.code === 'NEWS_TRANSPORT_TIMEOUT') {
        throw timeoutError();
      }
      if (now() >= deadlineAt) {
        throw timeoutError();
      }
      throw networkError();
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  /**
   * Validates (allowlist + resolve + address check) and requests one URL,
   * following redirects manually (max 3 hops); a hop is validated BEFORE it
   * is requested, and a disallowed target is never requested (T022).
   */
  async function fetchFollowingRedirects(
    initialUrl: URL,
    kind: 'page' | 'photo',
    deadlineAt: number
  ): Promise<{ response: NewsFetchTransportResponse; finalUrl: URL }> {
    const maxBytes = kind === 'page' ? PAGE_MAX_BYTES : PHOTO_MAX_BYTES;
    let current = initialUrl;
    let hops = 0;
    for (;;) {
      assertRequestAllowed(current, kind);
      let addresses: string[];
      try {
        addresses = await resolveHost(current.hostname);
      } catch {
        if (now() >= deadlineAt) {
          throw timeoutError();
        }
        throw networkError();
      }
      if (!addresses || addresses.length === 0) {
        throw networkError();
      }
      if (addresses.some((address) => isPrivateOrReservedAddress(address))) {
        throw fetchBlockedError();
      }
      if (now() >= deadlineAt) {
        throw timeoutError();
      }
      const headers: Record<string, string> =
        kind === 'page'
          ? {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              'Accept-Language': 'ar,en',
              Accept: 'text/html,application/xhtml+xml',
            }
          : {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              Accept: 'image/jpeg,image/png,image/webp',
            };
      const response = await callTransport(
        { url: current, addresses, headers, timeoutMs: deadlineAt - now(), maxBytes },
        deadlineAt
      );
      if (response.body.length > maxBytes) {
        throw new ResponseTooLargeError();
      }
      const location = getHeader(response.headers, 'location');
      if (REDIRECT_STATUSES.has(response.status) && location) {
        hops += 1;
        if (hops > MAX_REDIRECT_HOPS) {
          throw fetchBlockedError();
        }
        let next: URL;
        try {
          next = new URL(location, current);
        } catch {
          throw fetchBlockedError();
        }
        current = next;
        continue;
      }
      return { response, finalUrl: current };
    }
  }

  async function fetchPhoto(
    imageUrlRaw: string,
    deadlineAt: number,
    warnings: NewsFetchWarning[]
  ): Promise<string | null> {
    const warn = (code: NewsFetchWarningCode): null => {
      warnings.push({ code, message: WARNING_MESSAGES[code] });
      return null;
    };
    let imageUrl: URL;
    try {
      imageUrl = new URL(imageUrlRaw.trim());
    } catch {
      return warn('PHOTO_INVALID');
    }
    if (
      imageUrl.protocol !== 'https:' ||
      imageUrl.username ||
      imageUrl.password ||
      (imageUrl.port !== '' && imageUrl.port !== '443') ||
      !isFbcdnHost(imageUrl.hostname)
    ) {
      return warn('PHOTO_INVALID');
    }
    let result: { response: NewsFetchTransportResponse; finalUrl: URL };
    try {
      result = await fetchFollowingRedirects(imageUrl, 'photo', deadlineAt);
    } catch (error) {
      if (error instanceof ResponseTooLargeError) {
        return warn('PHOTO_TOO_LARGE');
      }
      if (error instanceof NewsFetchError && error.code === 'TIMEOUT') {
        throw error;
      }
      return warn('PHOTO_INVALID');
    }
    if (result.response.status !== 200) {
      return warn('PHOTO_INVALID');
    }
    const contentType = (getHeader(result.response.headers, 'content-type') ?? '')
      .split(';')[0]
      ?.trim()
      .toLowerCase();
    if (!contentType || !PHOTO_CONTENT_TYPES.has(contentType)) {
      return warn('PHOTO_INVALID');
    }
    const dataUrl = `data:${contentType};base64,${result.response.body.toString('base64')}`;
    try {
      const stored = await processNewsPhoto(dataUrl);
      if (stored.length > NEWS_PHOTO_MAX_LENGTH) {
        return warn('PHOTO_TOO_LARGE');
      }
      return stored;
    } catch (error) {
      if (error instanceof AppError && error.message.includes(PHOTO_TOO_LARGE_PIPELINE_MESSAGE)) {
        return warn('PHOTO_TOO_LARGE');
      }
      return warn('PHOTO_INVALID');
    }
  }

  async function doFetch(gateUrl: URL, deadlineAt: number): Promise<NewsFetchPreviewDTO> {
    let pageResult: { response: NewsFetchTransportResponse; finalUrl: URL };
    try {
      pageResult = await fetchFollowingRedirects(gateUrl, 'page', deadlineAt);
    } catch (error) {
      if (error instanceof ResponseTooLargeError) {
        throw fetchBlockedError();
      }
      throw error;
    }
    if (pageResult.response.status !== 200) {
      throw fetchBlockedError();
    }
    const finalUrl = pageResult.finalUrl;
    const og = extractOpenGraph(pageResult.response.body.toString('utf8'));

    // Login wall on HTTP 200 (research §2 deterministic rule).
    if (finalUrl.pathname.startsWith('/login') || finalUrl.pathname.startsWith('/checkpoint')) {
      throw fetchBlockedError();
    }
    const ogTitle = (og.title ?? '').trim();
    if (ogTitle === 'Facebook' && !og.image) {
      throw fetchBlockedError();
    }

    const warnings: NewsFetchWarning[] = [];
    const warn = (code: NewsFetchWarningCode): void => {
      warnings.push({ code, message: WARNING_MESSAGES[code] });
    };

    // Body: og:description with the trailing ellipsis trimmed (research §3).
    let body = (og.description ?? '').trim();
    if (body.endsWith('…')) {
      body = body.slice(0, -1).trim();
    } else if (body.endsWith('...')) {
      body = body.slice(0, -3).trim();
    }

    // Title: generic og:title falls back to the description's first line.
    const siteName = (og.siteName ?? '').trim();
    const isGenericTitle = ogTitle === '' || ogTitle === 'Facebook' || (siteName !== '' && ogTitle === siteName);
    let title = isGenericTitle ? (body.split('\n')[0] ?? '').trim() : ogTitle;
    if (title.length > 200) {
      title = title.slice(0, 200);
      warn('TITLE_TRUNCATED');
    }

    const usableTitle = countNonSpace(title) >= 3;
    const usableBody = countNonSpace(body) >= 20;
    if (!usableTitle && !usableBody) {
      throw noDataError();
    }
    if (!usableTitle) {
      warn('TITLE_MISSING');
    }
    if (!usableBody) {
      warn('BODY_MISSING');
    }

    // Date: Africa/Cairo calendar day of the fetched instant (M7a).
    let date: string | null = null;
    if (og.publishedTime) {
      date = cairoDayToUtcNoonIso(new Date(og.publishedTime.trim()));
    }
    if (!date) {
      warn('DATE_MISSING');
    }

    // Photo (shares the same overall deadline).
    let photo: string | null = null;
    if (!og.image) {
      warn('PHOTO_MISSING');
    } else {
      photo = await fetchPhoto(og.image, deadlineAt, warnings);
    }

    return {
      title: usableTitle ? title : '',
      summary: usableBody ? deriveSummary(body) : '',
      body: usableBody ? body : '',
      date,
      photo,
      sourceUrl: finalUrl.href,
      isExcerpt: true,
      warnings,
    };
  }

  async function fetchPreview(
    rawUrl: string,
    actor: { id: string }
  ): Promise<NewsFetchPreviewDTO> {
    const gateUrl = assertFacebookPostUrl(rawUrl);
    const deadlineAt = now() + limits.deadlineMs;

    // Order (T026): dedup check → rate limits → semaphore → work. The dedup
    // cache is keyed by the exact submitted URL string.
    const cached = dedupCache.get(rawUrl);
    if (cached && cached.expiresAt > now()) {
      return cached.preview;
    }
    if (cached) {
      dedupCache.delete(rawUrl);
    }

    checkRateLimits(actor.id);
    await acquireSemaphore(deadlineAt);
    try {
      const preview = await doFetch(gateUrl, deadlineAt);
      dedupCache.set(rawUrl, { preview, expiresAt: now() + limits.dedupTtlMs });
      return preview;
    } finally {
      releaseSemaphore();
    }
  }

  return { fetchPreview };
}
