import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkOwnerAccess,
  evaluateCronSecret,
  getOwnerStartupWarning,
  InMemoryRateLimiter,
  isOwnerUser,
  normalizeClientIp,
  parseOwnerAllowlistConfig,
} from './serverSecurity.ts';

test('parseOwnerAllowlistConfig supports case-insensitive email, UID, and CSV values', () => {
  const cfg = parseOwnerAllowlistConfig({
    VINNIEVIEW_OWNER_EMAIL: ' Vinc3nt101@Gmail.com , backup@Example.org ',
    VINNIEVIEW_OWNER_UID: ' uid_primary_123 , uid_secondary_456 ',
  });

  assert.equal(cfg.configured, true);
  assert.equal(isOwnerUser({ uid: 'other', email: 'vinc3nt101@gmail.com' }, cfg), true);
  assert.equal(isOwnerUser({ uid: 'other', email: 'VINC3NT101@GMAIL.COM' }, cfg), true);
  assert.equal(isOwnerUser({ uid: 'uid_primary_123', email: 'different@example.com' }, cfg), true);
  assert.equal(isOwnerUser({ uid: 'intruder', email: 'intruder@gmail.com' }, cfg), false);
  assert.equal(getOwnerStartupWarning(cfg), null);
});

test('checkOwnerAccess fails closed with 403 on strict owner routes when owner env vars are unset', () => {
  const emptyCfg = parseOwnerAllowlistConfig({});
  assert.equal(emptyCfg.configured, false);
  assert.ok(getOwnerStartupWarning(emptyCfg)?.includes('VINNIEVIEW_OWNER_EMAIL'));

  // Unauthenticated -> 401
  const unauth = checkOwnerAccess(null, emptyCfg, { requireConfigured: true });
  assert.equal(unauth.allowed, false);
  if (!unauth.allowed) {
    assert.equal(unauth.status, 401);
  }

  // Signed-in user on strict single-tenant route when env var missing -> 403 fail closed
  const locked = checkOwnerAccess(
    { uid: 'user_1', email: 'vinc3nt101@gmail.com' },
    emptyCfg,
    { requireConfigured: true }
  );
  assert.equal(locked.allowed, false);
  if (!locked.allowed) {
    assert.equal(locked.status, 403);
    assert.equal(locked.code, 'owner_not_configured');
  }

  // Signed-in user on paid/fanout route when env var is NOT set -> allowed (auth token required)
  const paidWhenUnset = checkOwnerAccess(
    { uid: 'user_1', email: 'vinc3nt101@gmail.com' },
    emptyCfg,
    { requireConfigured: false }
  );
  assert.equal(paidWhenUnset.allowed, true);
});

test('checkOwnerAccess enforces owner-only on both strict and paid routes once owner env var is set', () => {
  const cfg = parseOwnerAllowlistConfig({
    VINNIEVIEW_OWNER_EMAIL: 'vinc3nt101@gmail.com',
  });

  const ownerStrict = checkOwnerAccess(
    { uid: 'u1', email: 'Vinc3nt101@gmail.com' },
    cfg,
    { requireConfigured: true }
  );
  assert.equal(ownerStrict.allowed, true);

  const nonOwnerStrict = checkOwnerAccess(
    { uid: 'u2', email: 'other@gmail.com' },
    cfg,
    { requireConfigured: true }
  );
  assert.equal(nonOwnerStrict.allowed, false);
  if (!nonOwnerStrict.allowed) {
    assert.equal(nonOwnerStrict.status, 403);
    assert.equal(nonOwnerStrict.code, 'owner_required');
  }

  const nonOwnerPaid = checkOwnerAccess(
    { uid: 'u2', email: 'other@gmail.com' },
    cfg,
    { requireConfigured: false }
  );
  assert.equal(nonOwnerPaid.allowed, false);
  if (!nonOwnerPaid.allowed) {
    assert.equal(nonOwnerPaid.status, 403);
    assert.equal(nonOwnerPaid.code, 'owner_required');
  }
});

test('evaluateCronSecret prioritizes x-cron-secret and Authorization Bearer over deprecated ?secret=', () => {
  const secret = 'super-secret-cron-token-1234567890abcdef';

  const headerMatch = evaluateCronSecret(
    { headerSecret: secret, querySecret: secret },
    secret
  );
  assert.deepEqual(headerMatch, {
    authorized: true,
    source: 'header',
    deprecatedQueryUsed: false,
  });

  const bearerMatch = evaluateCronSecret(
    { authorizationHeader: `Bearer ${secret}` },
    secret
  );
  assert.deepEqual(bearerMatch, {
    authorized: true,
    source: 'bearer',
    deprecatedQueryUsed: false,
  });

  const queryFallback = evaluateCronSecret({ querySecret: secret }, secret);
  assert.deepEqual(queryFallback, {
    authorized: true,
    source: 'query',
    deprecatedQueryUsed: true,
  });

  const wrong = evaluateCronSecret(
    { headerSecret: 'wrong', authorizationHeader: 'Bearer wrong', querySecret: 'wrong' },
    secret
  );
  assert.deepEqual(wrong, {
    authorized: false,
    source: null,
    deprecatedQueryUsed: false,
  });

  const unconfigured = evaluateCronSecret({ headerSecret: secret }, '');
  assert.equal(unconfigured.authorized, false);
});

test('InMemoryRateLimiter enforces limits per key, returns Retry-After, and resets after window', () => {
  const limiter = new InMemoryRateLimiter({ windowMs: 10_000, maxRequests: 2 });
  const t0 = 1_000_000;

  const r1 = limiter.consume('uid:alice', t0);
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);

  const r2 = limiter.consume('uid:alice', t0 + 500);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);

  const r3 = limiter.consume('uid:alice', t0 + 1000);
  assert.equal(r3.allowed, false);
  assert.equal(r3.remaining, 0);
  assert.equal(r3.retryAfterSeconds, 9);

  // Separate user/IP key is isolated
  const bob = limiter.consume('uid:bob', t0 + 1000);
  assert.equal(bob.allowed, true);
  assert.equal(bob.remaining, 1);

  // After window expires, counter resets
  const afterWindow = limiter.consume('uid:alice', t0 + 10_001);
  assert.equal(afterWindow.allowed, true);
  assert.equal(afterWindow.remaining, 1);
});

test('normalizeClientIp extracts clean IPv4/IPv6 client address', () => {
  assert.equal(normalizeClientIp('::ffff:203.0.113.42'), '203.0.113.42');
  assert.equal(normalizeClientIp('198.51.100.7, 10.0.0.1'), '198.51.100.7');
  assert.equal(normalizeClientIp(''), 'unknown');
  assert.equal(normalizeClientIp(undefined), 'unknown');
});
