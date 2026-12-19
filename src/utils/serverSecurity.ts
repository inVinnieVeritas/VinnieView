import crypto from 'crypto';

export interface OwnerAllowlistConfig {
  emails: Set<string>;
  uids: Set<string>;
  configured: boolean;
}

export interface VerifiedUserIdentity {
  uid: string;
  email: string | null;
}

export type OwnerAccessCheckResult =
  | { allowed: true }
  | {
      allowed: false;
      status: 401 | 403;
      code: 'auth_required' | 'owner_not_configured' | 'owner_required';
      error: string;
    };

function parseCsvEnvValues(raw: string | undefined, lowercase: boolean): Set<string> {
  const result = new Set<string>();
  if (!raw) return result;
  for (const part of raw.split(',')) {
    const cleaned = lowercase ? part.trim().toLowerCase() : part.trim();
    if (cleaned.length > 0) {
      result.add(cleaned);
    }
  }
  return result;
}

export function parseOwnerAllowlistConfig(
  env: Record<string, string | undefined> = process.env
): OwnerAllowlistConfig {
  const emails = parseCsvEnvValues(env.VINNIEVIEW_OWNER_EMAIL, true);
  const uids = parseCsvEnvValues(env.VINNIEVIEW_OWNER_UID, false);
  return {
    emails,
    uids,
    configured: emails.size > 0 || uids.size > 0,
  };
}

export function isOwnerUser(
  user: VerifiedUserIdentity,
  config: OwnerAllowlistConfig
): boolean {
  if (!config.configured) return false;
  const uid = user.uid.trim();
  if (uid && config.uids.has(uid)) {
    return true;
  }
  const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
  if (email && config.emails.has(email)) {
    return true;
  }
  return false;
}

export function checkOwnerAccess(
  user: VerifiedUserIdentity | null,
  config: OwnerAllowlistConfig,
  options: { requireConfigured: boolean }
): OwnerAccessCheckResult {
  if (!user) {
    return {
      allowed: false,
      status: 401,
      code: 'auth_required',
      error: 'Sign in required.',
    };
  }

  if (options.requireConfigured) {
    if (!config.configured) {
      return {
        allowed: false,
        status: 403,
        code: 'owner_not_configured',
        error:
          'Owner access is locked because VINNIEVIEW_OWNER_EMAIL or VINNIEVIEW_OWNER_UID is not configured on the server.',
      };
    }
    if (!isOwnerUser(user, config)) {
      return {
        allowed: false,
        status: 403,
        code: 'owner_required',
        error: 'Forbidden: owner access required.',
      };
    }
    return { allowed: true };
  }

  if (config.configured && !isOwnerUser(user, config)) {
    return {
      allowed: false,
      status: 403,
      code: 'owner_required',
      error: 'Forbidden: owner access required.',
    };
  }

  return { allowed: true };
}

export function getOwnerStartupWarning(config: OwnerAllowlistConfig): string | null {
  if (config.configured) return null;
  return '[Security Warning] Neither VINNIEVIEW_OWNER_EMAIL nor VINNIEVIEW_OWNER_UID is set. Owner-only routes (/api/alerts/*, /api/brief/sync, forced /api/cron/market-brief) will fail closed with 403 Forbidden until configured in environment secrets.';
}

export interface CronSecretInputs {
  headerSecret?: string | null;
  authorizationHeader?: string | null;
  querySecret?: string | null;
}

export interface CronSecretEvaluation {
  authorized: boolean;
  source: 'header' | 'bearer' | 'query' | null;
  deprecatedQueryUsed: boolean;
}

function constantTimeSecretEqual(candidate: string, expected: string): boolean {
  if (!candidate || !expected) return false;
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const candidateDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, candidateDigest);
}

export function evaluateCronSecret(
  inputs: CronSecretInputs,
  expectedSecret: string | undefined
): CronSecretEvaluation {
  const expected = expectedSecret?.trim() ?? '';
  if (!expected) {
    return { authorized: false, source: null, deprecatedQueryUsed: false };
  }

  // Priority 1: x-cron-secret HTTP header
  const headerVal = typeof inputs.headerSecret === 'string' ? inputs.headerSecret.trim() : '';
  if (headerVal && constantTimeSecretEqual(headerVal, expected)) {
    return { authorized: true, source: 'header', deprecatedQueryUsed: false };
  }

  // Priority 2: Authorization: Bearer <CRON_SECRET> HTTP header
  const authHeader =
    typeof inputs.authorizationHeader === 'string' ? inputs.authorizationHeader.trim() : '';
  const bearerVal = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (bearerVal && constantTimeSecretEqual(bearerVal, expected)) {
    return { authorized: true, source: 'bearer', deprecatedQueryUsed: false };
  }

  // Priority 3 (deprecated fallback): ?secret=<CRON_SECRET> query param
  const queryVal = typeof inputs.querySecret === 'string' ? inputs.querySecret.trim() : '';
  if (queryVal && constantTimeSecretEqual(queryVal, expected)) {
    return { authorized: true, source: 'query', deprecatedQueryUsed: true };
  }

  return { authorized: false, source: null, deprecatedQueryUsed: false };
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtMs: number;
  retryAfterSeconds: number;
}

interface RateLimitBucket {
  count: number;
  resetAtMs: number;
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  maxEntries?: number;
}

export class InMemoryRateLimiter {
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxEntries: number;
  private readonly buckets = new Map<string, RateLimitBucket>();
  private lastPruneMs = 0;

  constructor(options: RateLimiterOptions) {
    this.windowMs = Math.max(1000, Math.trunc(options.windowMs));
    this.maxRequests = Math.max(1, Math.trunc(options.maxRequests));
    this.maxEntries = Math.max(100, Math.trunc(options.maxEntries ?? 10_000));
  }

  private pruneExpired(nowMs: number): void {
    if (nowMs - this.lastPruneMs < this.windowMs && this.buckets.size < this.maxEntries) {
      return;
    }
    this.lastPruneMs = nowMs;
    for (const [key, bucket] of this.buckets.entries()) {
      if (bucket.resetAtMs <= nowMs) {
        this.buckets.delete(key);
      }
    }
    while (this.buckets.size >= this.maxEntries) {
      const oldestKey = this.buckets.keys().next().value;
      if (!oldestKey) break;
      this.buckets.delete(oldestKey);
    }
  }

  consume(rawKey: string, nowMs = Date.now()): RateLimitResult {
    const key = rawKey.trim() || 'unknown';
    this.pruneExpired(nowMs);

    const existing = this.buckets.get(key);
    if (!existing || existing.resetAtMs <= nowMs) {
      const resetAtMs = nowMs + this.windowMs;
      this.buckets.set(key, { count: 1, resetAtMs });
      return {
        allowed: true,
        limit: this.maxRequests,
        remaining: Math.max(0, this.maxRequests - 1),
        resetAtMs,
        retryAfterSeconds: 0,
      };
    }

    if (existing.count >= this.maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
      return {
        allowed: false,
        limit: this.maxRequests,
        remaining: 0,
        resetAtMs: existing.resetAtMs,
        retryAfterSeconds,
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      limit: this.maxRequests,
      remaining: Math.max(0, this.maxRequests - existing.count),
      resetAtMs: existing.resetAtMs,
      retryAfterSeconds: 0,
    };
  }

  size(): number {
    return this.buckets.size;
  }

  clear(): void {
    this.buckets.clear();
  }
}

export function normalizeClientIp(rawIp: string | undefined | null): string {
  if (!rawIp) return 'unknown';
  let ip = rawIp.trim();
  if (!ip) return 'unknown';
  if (ip.includes(',')) {
    ip = ip.split(',')[0]?.trim() ?? '';
  }
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  return ip.slice(0, 64) || 'unknown';
}
