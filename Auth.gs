/**
 * ============================================================================
 * Auth.gs — Google Identity Verification & Session Management
 * Enterprise Strategic Manufacturing Portal
 * ============================================================================
 *
 * Fail-Closed Authentication & Session Security:
 * 1. Zero email-as-session-token fallback; opaque CSPRNG/UUID tokens only.
 * 2. Strict single-use challenge nonce generated and atomically consumed on server.
 * 3. Fail-closed OIDC ID token verification (mandatory OAUTH_CLIENT_ID, aud, exp, nonce, iss).
 * 4. CacheService-backed login rate limiting & progressive cooldown/lockout.
 * 5. Live account status & role/division revalidation on every request + server-side logout.
 */

var SESSION_TTL_SECONDS = 1800; // 30 minutes
var SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;

var AUTH_RATE_LIMIT_MAX_ATTEMPTS = 5;
var AUTH_RATE_LIMIT_WINDOW_SEC = 900; // 15 minutes
var AUTH_RATE_LIMIT_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes
var AUTH_SPRAY_WARN_THRESHOLD = 30;
var AUTH_SPRAY_WARN_WINDOW_SEC = 300; // Monitoring threshold only; never locks unrelated employees

var GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
var GOOGLE_JWKS_CACHE_KEY = 'oauth_google_jwks_v1';
var GOOGLE_JWKS_REFRESH_COOLDOWN_KEY = 'oauth_jwks_refresh_cd_v1';
var OAUTH_CLOCK_SKEW_SEC = 60;
var OAUTH_MAX_TOKEN_AGE_SEC = 86400; // Reject tokens with iat > 24h in the past
var OAUTH_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
var OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
var OAUTH_TX_TTL_SECONDS = 300;
var OAUTH_CONFIRM_TTL_SECONDS = 120;
var OAUTH_TX_RATE_WINDOW_SEC = 60;
var OAUTH_TX_MAX_PER_ORIGIN = 12;
var OAUTH_TX_MAX_ANON = 5;
var OAUTH_CONFIRM_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
var OAUTH_TX_PREFIX = 'oauth_tx_';
var SHA256_DER_PREFIX_BYTES = [
  0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86,
  0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05,
  0x00, 0x04, 0x20
];

function unauthenticatedProfile_(status, email) {
  var st = status || 'UNAUTHENTICATED';
  return {
    authenticated: false,
    email: email || '',
    role: null,
    roleLabel: st === 'INACTIVE' ? 'Account Deactivated' : 'Unauthenticated',
    roleTier: 0,
    division: null,
    divisionLabel: '',
    accessibleDivisions: [],
    isAdmin: false,
    isPurchaseDesk: false,
    isStrictSalesOnly: false,
    isProjectTeam: false,
    isEmployee: false,
    isSalesMilestoneOnly: false,
    salesMilestoneView: false,
    salesMilestoneEdit: false,
    status: st
  };
}

function isValidSessionTokenFormat_(token) {
  if (!token || typeof token !== 'string') return false;
  var t = token.trim();
  if (t.length < 20 || t.length > 128) return false;
  if (t.indexOf('@') !== -1) return false;
  return /^[A-Za-z0-9_-]{20,128}$/.test(t);
}

function getValidatedOAuthClientId_() {
  var cid = (typeof getOAuthClientId_ === 'function') ? getOAuthClientId_() : '';
  if (!cid || typeof cid !== 'string') return '';
  cid = cid.trim();
  if (!/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/i.test(cid)) {
    return '';
  }
  return cid;
}

function getValidatedOAuthClientSecret_() {
  var sec = (typeof getOAuthClientSecret_ === 'function') ? getOAuthClientSecret_() : '';
  if (!sec || typeof sec !== 'string') return '';
  sec = sec.trim();
  if (sec.length < 12 || sec.length > 512 || /\s/.test(sec)) {
    return '';
  }
  return sec;
}

function getGoogleOAuthRedirectUri_() {
  return 'https://script.google.com/macros/d/' + ScriptApp.getScriptId() + '/usercallback';
}

function validateClientParentOrigin_(origin) {
  if (!origin || typeof origin !== 'string') return '';
  var trimmed = origin.trim();
  if (/^https:\/\/[A-Za-z0-9-]{4,128}-script\.googleusercontent\.com$/i.test(trimmed)) {
    return trimmed;
  }
  return '';
}

function generatePkceVerifier_() {
  var partA = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    Utilities.getUuid() + '|' + Utilities.getUuid() + '|' + String(new Date().getTime()),
    Utilities.Charset.UTF_8
  );
  var partB = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    Utilities.getUuid() + '|' + Utilities.getUuid() + '|pkce',
    Utilities.Charset.UTF_8
  );
  var combined = partA.concat(partB);
  return Utilities.base64EncodeWebSafe(combined).replace(/=+$/g, '');
}

function computePkceCodeChallengeS256_(codeVerifier) {
  if (!codeVerifier || typeof codeVerifier !== 'string') return '';
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    codeVerifier,
    Utilities.Charset.US_ASCII
  );
  return Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, '');
}

function generateOAuthCallbackCode_() {
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    Utilities.getUuid() + '|' + Utilities.getUuid() + '|' + String(new Date().getTime()) + '|confirm',
    Utilities.Charset.UTF_8
  );
  var code = '';
  for (var i = 0; i < 8; i++) {
    var idx = (bytes[i] & 0xff) % OAUTH_CONFIRM_ALPHABET.length;
    code += OAUTH_CONFIRM_ALPHABET.charAt(idx);
  }
  return code;
}

function normalizeOAuthCallbackCode_(rawCode) {
  if (!rawCode || typeof rawCode !== 'string') return '';
  var cleaned = rawCode.toUpperCase().replace(/[\s-]+/g, '');
  if (!/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function formatOAuthCallbackCodeDisplay_(code) {
  if (!code || code.length !== 8) return '';
  return code.slice(0, 4) + '-' + code.slice(4, 8);
}

function getRateLimitAccountKey_(email) {
  var norm = String(email || '').toLowerCase().trim();
  if (typeof computeSha256Hex_ === 'function') {
    return 'rl_acct_' + computeSha256Hex_(norm).slice(0, 32);
  }
  return 'rl_acct_' + norm.replace(/[^a-z0-9]/g, '_').slice(0, 32);
}

/**
 * Evaluates per-account password login rate limits using volatile CacheService
 * under short ScriptLock synchronization. Does NOT impose cross-account global lockouts
 * so attackers cannot lock out unrelated employees. Fails closed on storage failure.
 */
function checkLoginRateLimit_(email, nowMs) {
  var now = nowMs || new Date().getTime();
  var lock = null;
  var locked = false;
  try {
    lock = (typeof LockService !== 'undefined' && LockService && typeof LockService.getScriptLock === 'function')
      ? LockService.getScriptLock()
      : null;
    if (!lock || typeof lock.tryLock !== 'function') {
      return { allowed: false, code: 'AUTH_STORAGE_ERROR', message: 'Authentication lock service is unavailable.' };
    }
    locked = lock.tryLock(3000);
    if (!locked) {
      return {
        allowed: false,
        code: 'RATE_LIMITED',
        retryAfterSeconds: 2,
        message: 'Authentication service is busy. Please retry in a moment.'
      };
    }

    var cache = CacheService.getScriptCache();
    if (!cache) {
      return { allowed: false, code: 'AUTH_STORAGE_ERROR', message: 'Authentication storage is unavailable. Please try again.' };
    }

    var acctKey = getRateLimitAccountKey_(email);
    var acctRaw = cache.get(acctKey);
    if (acctRaw) {
      var aState = JSON.parse(acctRaw);
      if (aState && aState.lockedUntil && aState.lockedUntil > now) {
        var lockWait = Math.max(1, Math.ceil((aState.lockedUntil - now) / 1000));
        return {
          allowed: false,
          code: 'RATE_LIMITED',
          retryAfterSeconds: lockWait,
          message: 'Account temporarily locked due to repeated failed attempts. Try again in ' + Math.ceil(lockWait / 60) + ' minute(s).'
        };
      }
      if (aState && aState.nextAllowedAt && aState.nextAllowedAt > now) {
        var delayWait = Math.max(1, Math.ceil((aState.nextAllowedAt - now) / 1000));
        return {
          allowed: false,
          code: 'RATE_LIMITED',
          retryAfterSeconds: delayWait,
          message: 'Too many failed attempts. Please wait ' + delayWait + ' second(s) before trying again.'
        };
      }
    }

    return { allowed: true };
  } catch (e) {
    Logger.log('Auth: Rate limit check storage failure: ' + e.message);
    return { allowed: false, code: 'AUTH_STORAGE_ERROR', message: 'Authentication storage is unavailable. Please try again.' };
  } finally {
    if (locked && lock) {
      try { lock.releaseLock(); } catch (eRel) {}
    }
  }
}

function recordLoginSprayMonitorUnlocked_(cache, now) {
  try {
    var rawSpray = cache.get('rl_spray_monitor');
    var spState = rawSpray ? JSON.parse(rawSpray) : null;
    if (!spState || !spState.windowStart || (now - spState.windowStart) > (AUTH_SPRAY_WARN_WINDOW_SEC * 1000)) {
      spState = { count: 0, windowStart: now };
    }
    spState.count = (spState.count || 0) + 1;
    cache.put('rl_spray_monitor', JSON.stringify(spState), AUTH_SPRAY_WARN_WINDOW_SEC);
    if (spState.count === AUTH_SPRAY_WARN_THRESHOLD) {
      Logger.log('AuthWarning: Detected elevated failed login burst (' + spState.count + ' failures in window).');
      if (typeof recordSecurityEvent_ === 'function') {
        recordSecurityEvent_({
          category: 'AUTH',
          eventType: 'PASSWORD_SPRAY_BURST',
          severity: 'CRITICAL',
          outcome: 'DETECTED',
          actor: 'system',
          actorKnown: true,
          targetEntity: 'AUTH_RATE_LIMIT',
          summary: 'Elevated failed login burst (' + spState.count + ' failures in ' + AUTH_SPRAY_WARN_WINDOW_SEC + 's).',
          meta: { failureBurstCount: spState.count, windowSec: AUTH_SPRAY_WARN_WINDOW_SEC }
        });
      }
    }
  } catch (eMon) {}
}

/**
 * Atomically checks and reserves one login attempt slot under ScriptLock BEFORE
 * computing expensive PBKDF2 verification, eliminating TOCTOU parallel brute-force races.
 */
function reserveLoginAttempt_(email, nowMs) {
  var now = nowMs || new Date().getTime();
  var lock = null;
  var locked = false;
  try {
    lock = (typeof LockService !== 'undefined' && LockService && typeof LockService.getScriptLock === 'function')
      ? LockService.getScriptLock()
      : null;
    if (!lock || typeof lock.tryLock !== 'function') {
      return { allowed: false, code: 'AUTH_STORAGE_ERROR', message: 'Authentication lock service is unavailable.' };
    }
    locked = lock.tryLock(3000);
    if (!locked) {
      return {
        allowed: false,
        code: 'RATE_LIMITED',
        retryAfterSeconds: 2,
        message: 'Authentication service is busy. Please retry in a moment.'
      };
    }

    var cache = CacheService.getScriptCache();
    if (!cache) {
      return { allowed: false, code: 'AUTH_STORAGE_ERROR', message: 'Authentication storage is unavailable. Please try again.' };
    }

    var acctKey = getRateLimitAccountKey_(email);
    var aState = null;
    try {
      var acctRaw = cache.get(acctKey);
      if (acctRaw) aState = JSON.parse(acctRaw);
    } catch (eRead) { aState = null; }

    if (aState && aState.lockedUntil && aState.lockedUntil > now) {
      var lockWait = Math.max(1, Math.ceil((aState.lockedUntil - now) / 1000));
      return {
        allowed: false,
        code: 'RATE_LIMITED',
        retryAfterSeconds: lockWait,
        message: 'Account temporarily locked due to repeated failed attempts. Try again in ' + Math.ceil(lockWait / 60) + ' minute(s).'
      };
    }
    if (aState && aState.nextAllowedAt && aState.nextAllowedAt > now) {
      var delayWait = Math.max(1, Math.ceil((aState.nextAllowedAt - now) / 1000));
      return {
        allowed: false,
        code: 'RATE_LIMITED',
        retryAfterSeconds: delayWait,
        message: 'Too many failed attempts. Please wait ' + delayWait + ' second(s) before trying again.'
      };
    }

    if (!aState || !aState.windowStart || (now - aState.windowStart) > (AUTH_RATE_LIMIT_WINDOW_SEC * 1000)) {
      aState = { count: 0, windowStart: now, nextAllowedAt: 0, lockedUntil: 0 };
    }
    aState.count = (aState.count || 0) + 1;
    if (aState.count >= AUTH_RATE_LIMIT_MAX_ATTEMPTS) {
      aState.lockedUntil = now + AUTH_RATE_LIMIT_LOCKOUT_MS;
    } else if (aState.count === 4) {
      aState.nextAllowedAt = now + 10000;
    } else if (aState.count === 3) {
      aState.nextAllowedAt = now + 3000;
    }
    cache.put(acctKey, JSON.stringify(aState), AUTH_RATE_LIMIT_WINDOW_SEC);

    return {
      allowed: true,
      count: aState.count,
      lockedAfterAttempt: Boolean(aState.lockedUntil > now),
      retryAfterSeconds: aState.lockedUntil > now ? Math.ceil((aState.lockedUntil - now) / 1000) : 0
    };
  } catch (eRes) {
    Logger.log('Auth: Rate limit reservation storage failure: ' + eRes.message);
    return { allowed: false, code: 'AUTH_STORAGE_ERROR', message: 'Authentication storage is unavailable. Please try again.' };
  } finally {
    if (locked && lock) {
      try { lock.releaseLock(); } catch (eRelRes) {}
    }
  }
}

function recordLoginFailure_(email, nowMs) {
  var now = nowMs || new Date().getTime();
  var lock = null;
  var locked = false;
  try {
    lock = (typeof LockService !== 'undefined' && LockService && typeof LockService.getScriptLock === 'function')
      ? LockService.getScriptLock()
      : null;
    if (!lock || typeof lock.tryLock !== 'function') {
      return { ok: false, code: 'AUTH_STORAGE_ERROR' };
    }
    locked = lock.tryLock(3000);
    if (!locked) {
      return { ok: false, locked: true, code: 'RATE_LIMITED', retryAfterSeconds: 2 };
    }

    var cache = CacheService.getScriptCache();
    if (!cache) return { ok: false, code: 'AUTH_STORAGE_ERROR' };

    // Per-account progressive delay -> lockout (strictly isolated to target email)
    var acctKey = getRateLimitAccountKey_(email);
    var acctState = null;
    try {
      var rawAcct = cache.get(acctKey);
      if (rawAcct) acctState = JSON.parse(rawAcct);
    } catch (e1) { acctState = null; }

    if (!acctState || !acctState.windowStart || (now - acctState.windowStart) > (AUTH_RATE_LIMIT_WINDOW_SEC * 1000)) {
      acctState = { count: 0, windowStart: now, nextAllowedAt: 0, lockedUntil: 0 };
    }
    acctState.count = (acctState.count || 0) + 1;

    if (acctState.count >= AUTH_RATE_LIMIT_MAX_ATTEMPTS) {
      acctState.lockedUntil = now + AUTH_RATE_LIMIT_LOCKOUT_MS;
    } else if (acctState.count === 4) {
      acctState.nextAllowedAt = now + 10000;
    } else if (acctState.count === 3) {
      acctState.nextAllowedAt = now + 3000;
    }
    cache.put(acctKey, JSON.stringify(acctState), AUTH_RATE_LIMIT_WINDOW_SEC);
    recordLoginSprayMonitorUnlocked_(cache, now);

    return {
      ok: true,
      locked: Boolean(acctState.lockedUntil > now),
      count: acctState.count,
      retryAfterSeconds: acctState.lockedUntil > now ? Math.ceil((acctState.lockedUntil - now) / 1000) : 0
    };
  } catch (e) {
    Logger.log('Auth: Rate limit record storage failure: ' + e.message);
    return { ok: false, code: 'AUTH_STORAGE_ERROR' };
  } finally {
    if (locked && lock) {
      try { lock.releaseLock(); } catch (eRel2) {}
    }
  }
}

function clearAccountLoginFailures_(email) {
  try {
    var cache = CacheService.getScriptCache();
    if (cache) cache.remove(getRateLimitAccountKey_(email));
  } catch (e) {}
}

/**
 * Generates a cryptographically random, single-use authentication challenge nonce.
 * Stored in CacheService with a 5-minute (300 seconds) expiration window.
 */
function createAuthChallengeNonce_() {
  try {
    var nonce = Utilities.getUuid() + '-' + Utilities.getUuid();
    var cache = CacheService.getScriptCache();
    if (!cache) {
      return { ok: false, error: { code: 'CHALLENGE_ERROR', message: 'Authentication storage unavailable.' } };
    }
    var key = 'auth_nonce_' + nonce;
    cache.put(key, JSON.stringify({
      issuedAt: new Date().getTime(),
      used: false
    }), 300);
    if (!cache.get(key)) {
      return { ok: false, error: { code: 'CHALLENGE_ERROR', message: 'Failed to persist login security challenge.' } };
    }
    return { ok: true, nonce: nonce };
  } catch (e) {
    Logger.log('Auth: Failed to create challenge nonce: ' + e.message);
    return { ok: false, error: { code: 'CHALLENGE_ERROR', message: 'Failed to initialize login security challenge.' } };
  }
}

/**
 * Validates and atomically consumes a single-use authentication nonce under ScriptLock.
 * Ensures simultaneous requests cannot consume the same nonce twice. Fails closed on errors/timeouts.
 */
function verifyAndConsumeNonce_(nonce) {
  if (!nonce || typeof nonce !== 'string') return false;
  nonce = nonce.trim();
  if (nonce.length < 20 || nonce.length > 160 || !/^[A-Za-z0-9-]+$/.test(nonce)) {
    return false;
  }
  var lock = null;
  var locked = false;
  try {
    lock = LockService.getScriptLock();
    if (lock && typeof lock.tryLock === 'function') {
      locked = lock.tryLock(3000);
      if (!locked) {
        Logger.log('Auth: Nonce consumption failed closed due to ScriptLock contention.');
        return false;
      }
    }
    var cache = CacheService.getScriptCache();
    if (!cache) return false;
    var key = 'auth_nonce_' + nonce;
    var cached = cache.get(key);
    if (!cached) {
      return false;
    }
    cache.remove(key);
    var parsed = JSON.parse(cached);
    if (!parsed || typeof parsed.issuedAt !== 'number') {
      return false;
    }
    if ((new Date().getTime() - parsed.issuedAt) > 300000) {
      return false;
    }
    return true;
  } catch (e) {
    Logger.log('Auth: Error verifying nonce: ' + e.message);
    return false;
  } finally {
    if (locked && lock) {
      try { lock.releaseLock(); } catch (eRelNonce) {}
    }
  }
}

/**
 * Resolves the active user identity strictly from a server-issued opaque session token.
 * Revalidates active account status and current role/division assignments on every request.
 * Fails closed on missing, invalid, malformed, expired, revoked, or storage-errored sessions.
 */
function resolveCurrentUser_(sessionToken) {
  if (!isValidSessionTokenFormat_(sessionToken)) {
    return unauthenticatedProfile_('UNAUTHENTICATED');
  }
  var cleanToken = sessionToken.trim();

  var cache = null;
  var cachedJson = null;
  try {
    cache = CacheService.getScriptCache();
    if (!cache) {
      return unauthenticatedProfile_('AUTH_STORAGE_ERROR');
    }
    cachedJson = cache.get('sess_' + cleanToken);
  } catch (e) {
    Logger.log('Auth: CacheService failure resolving session: ' + e.message);
    return unauthenticatedProfile_('AUTH_STORAGE_ERROR');
  }

  if (!cachedJson) {
    return unauthenticatedProfile_('UNAUTHENTICATED');
  }

  var sess = null;
  try {
    sess = JSON.parse(cachedJson);
  } catch (eParse) {
    try { cache.remove('sess_' + cleanToken); } catch (eRem) {}
    return unauthenticatedProfile_('UNAUTHENTICATED');
  }

  if (!sess || typeof sess.email !== 'string' || !sess.email.trim()) {
    try { cache.remove('sess_' + cleanToken); } catch (eRem2) {}
    return unauthenticatedProfile_('UNAUTHENTICATED');
  }

  var expMs = Number(sess.expiresAt);
  if (!isFinite(expMs) || expMs <= 0 || new Date().getTime() > expMs) {
    try { cache.remove('sess_' + cleanToken); } catch (eRem3) {}
    return unauthenticatedProfile_('SESSION_EXPIRED');
  }

  var email = sess.email.toLowerCase().trim();
  if (typeof getUserSessionEpoch_ === 'function') {
    var expectedEpoch = getUserSessionEpoch_(email);
    var tokenEpoch = parseInt(sess.sessionEpoch, 10);
    if (!isFinite(tokenEpoch) || tokenEpoch < 0) tokenEpoch = 0;
    if (tokenEpoch !== expectedEpoch) {
      try { cache.remove('sess_' + cleanToken); } catch (eRemEp) {}
      return unauthenticatedProfile_('SESSION_EXPIRED', email);
    }
  }

  // Revalidate current account status, admin flags, roles, and divisions from Script Properties
  var roleMap = getUserRoleMap_();
  var divisionMap = getUserDivisionMap_();
  var statusMap = getUserStatusMap_();
  var adminEmails = getAdminEmails_();
  var purchaseDeskEmails = (typeof getPurchaseDeskEmails_ === 'function') ? getPurchaseDeskEmails_() : [];
  var strictSalesEmails = (typeof getStrictSalesEmails_ === 'function') ? getStrictSalesEmails_() : [];
  var projectTeamEmails = (typeof getProjectTeamEmails_ === 'function') ? getProjectTeamEmails_() : [];

  var isAdmin = adminEmails.indexOf(email) !== -1;
  var roleKey = roleMap[email] || (isAdmin ? 'CEO' : null);
  var status = statusMap[email] || ((isAdmin || roleKey) ? 'ACTIVE' : 'INACTIVE');

  if (status === 'INACTIVE') {
    try { cache.remove('sess_' + cleanToken); } catch (eRem4) {}
    return unauthenticatedProfile_('INACTIVE', email);
  }

  if (!roleKey || !ROLES[roleKey]) {
    try { cache.remove('sess_' + cleanToken); } catch (eRem5) {}
    return unauthenticatedProfile_('ROLE_REVOKED', email);
  }

  var isEmployee = Boolean(roleKey === 'EMPLOYEE' && !isAdmin);
  var canEditEmpMilestone = Boolean(isEmployee && typeof isAuthorizedSalesMilestoneEditEmployee_ === 'function' && isAuthorizedSalesMilestoneEditEmployee_(email));
  var divisionKey = isEmployee ? 'SALES' : (divisionMap[email] || null);
  if (roleKey === 'DEPARTMENT_HEAD' && (!divisionKey || !DIVISIONS[divisionKey])) {
    try { cache.remove('sess_' + cleanToken); } catch (eRem6) {}
    return unauthenticatedProfile_('ROLE_REVOKED', email);
  }

  var isPurchaseDesk = isEmployee ? false : (purchaseDeskEmails.indexOf(email) !== -1);
  var isStrictSalesOnly = isEmployee ? false : (strictSalesEmails.indexOf(email) !== -1);
  var isProjectTeam = isEmployee ? false : (projectTeamEmails.indexOf(email) !== -1);
  var isPurchaseOnly = Boolean(isPurchaseDesk && !isAdmin && roleKey === 'DEPARTMENT_HEAD');

  var roleObj = ROLES[roleKey];
  var divisionObj = divisionKey && DIVISIONS[divisionKey] ? DIVISIONS[divisionKey] : null;
  var accessibleDivisions = getAccessibleDivisions_(roleKey, divisionKey, { purchaseOnly: isPurchaseOnly, email: email });

  return {
    authenticated: true,
    email: email,
    displayName: isEmployee ? 'Employee' : '',
    role: roleKey,
    roleLabel: roleObj ? roleObj.label : 'Unassigned Role',
    roleTier: roleObj ? roleObj.tier : 0,
    division: divisionKey,
    divisionLabel: isEmployee ? (canEditEmpMilestone ? 'Sales — Milestone (View & Edit)' : 'Sales — Milestone (Read-Only)') : (divisionObj ? divisionObj.label : ''),
    accessibleDivisions: accessibleDivisions,
    isAdmin: isAdmin,
    isPurchaseDesk: isPurchaseDesk,
    isStrictSalesOnly: isStrictSalesOnly,
    isProjectTeam: isProjectTeam,
    isEmployee: isEmployee,
    isSalesMilestoneOnly: isEmployee,
    salesMilestoneView: isEmployee,
    salesMilestoneEdit: canEditEmpMilestone,
    status: status
  };
}

/**
 * Issues a server-managed 30-minute UUID session token in CacheService and verifies persistence.
 * Fails closed if CacheService storage is unavailable.
 */
function issueServerSession_(email, roleKey, extraMeta) {
  var sessionToken = Utilities.getUuid() + '-' + Utilities.getUuid().slice(0, 8);
  var now = new Date().getTime();
  var sessionEpoch = (typeof getUserSessionEpoch_ === 'function') ? getUserSessionEpoch_(email) : 0;
  var sessionData = {
    email: email,
    role: roleKey,
    sessionEpoch: sessionEpoch,
    issuedAt: now,
    expiresAt: now + SESSION_TTL_MS
  };

  try {
    var cache = CacheService.getScriptCache();
    if (!cache) {
      return { ok: false, error: { code: 'AUTH_STORAGE_ERROR', message: 'Session storage unavailable. Please try again.' } };
    }
    cache.put('sess_' + sessionToken, JSON.stringify(sessionData), SESSION_TTL_SECONDS);
    var persisted = cache.get('sess_' + sessionToken);
    if (!persisted) {
      return { ok: false, error: { code: 'AUTH_STORAGE_ERROR', message: 'Failed to store authentication session. Please try again.' } };
    }
  } catch (e) {
    Logger.log('Auth: CacheService error issuing session: ' + e.message);
    return { ok: false, error: { code: 'AUTH_STORAGE_ERROR', message: 'Session storage unavailable. Please try again.' } };
  }

  var userProfile = resolveCurrentUser_(sessionToken);
  if (!userProfile || !userProfile.authenticated) {
    try { CacheService.getScriptCache().remove('sess_' + sessionToken); } catch (eClean) {}
    return {
      ok: false,
      error: {
        code: (userProfile && userProfile.status === 'INACTIVE') ? 'ACCOUNT_DEACTIVATED' : 'UNAUTHORIZED',
        message: 'Account could not be authorized for session creation.'
      }
    };
  }
  if (typeof recordSecurityEvent_ === 'function') {
    recordSecurityEvent_({
      category: 'AUTH',
      eventType: 'LOGIN_SUCCESS',
      severity: 'INFO',
      outcome: 'SUCCESS',
      actor: userProfile.email,
      actorKnown: true,
      actorRole: userProfile.role,
      division: userProfile.division || '',
      targetEntity: 'SESSION',
      summary: 'Authenticated session issued via ' + ((extraMeta && extraMeta.authMethod) || 'PORTAL_AUTH') + '.',
      meta: {
        authMethod: (extraMeta && extraMeta.authMethod) || 'PORTAL_AUTH',
        isAdmin: Boolean(userProfile.isAdmin),
        passwordRotationRequired: Boolean(extraMeta && extraMeta.passwordRotationRequired)
      }
    });
  }

  var resp = {
    ok: true,
    sessionToken: sessionToken,
    data: formatUserProfileForClient_(userProfile)
  };
  if (extraMeta && extraMeta.passwordRotationRequired) {
    resp.passwordRotationRequired = true;
  }
  if (extraMeta && extraMeta.hashUpgradedOnLogin) {
    resp.hashUpgradedOnLogin = true;
  }
  return resp;
}

/**
 * Revokes a server-side session token immediately (Sign-Out).
 * Fails closed if CacheService throws during revocation.
 */
function revokeSessionToken_(sessionToken) {
  if (!isValidSessionTokenFormat_(sessionToken)) {
    return { ok: true, revoked: false, message: 'No active session token supplied.' };
  }
  var cleanToken = sessionToken.trim();
  try {
    var cache = CacheService.getScriptCache();
    if (!cache) {
      return { ok: false, error: { code: 'AUTH_STORAGE_ERROR', message: 'Session storage unavailable during sign out.' } };
    }
    var key = 'sess_' + cleanToken;
    var existingRaw = cache.get(key);
    var existed = Boolean(existingRaw);
    var logoutEmail = '';
    var logoutRole = '';
    if (existingRaw) {
      try {
        var parsedSess = JSON.parse(existingRaw);
        logoutEmail = parsedSess && parsedSess.email ? String(parsedSess.email).toLowerCase().trim() : '';
        logoutRole = parsedSess && parsedSess.role ? String(parsedSess.role) : '';
      } catch (eParseOut) {}
    }
    cache.remove(key);
    var remaining = cache.get(key);
    if (remaining) {
      return { ok: false, error: { code: 'AUTH_STORAGE_ERROR', message: 'Failed to revoke session token.' } };
    }
    if (existed && typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'AUTH',
        eventType: 'LOGOUT',
        severity: 'INFO',
        outcome: 'SUCCESS',
        actor: logoutEmail || 'authenticated_session',
        actorKnown: Boolean(logoutEmail),
        actorRole: logoutRole,
        targetEntity: 'SESSION',
        summary: 'User signed out and server session was revoked.'
      });
    }
    return { ok: true, revoked: existed, message: 'Signed out cleanly.' };
  } catch (e) {
    Logger.log('Auth: Error revoking session token: ' + e.message);
    return { ok: false, error: { code: 'AUTH_STORAGE_ERROR', message: 'Session storage unavailable during sign out.' } };
  }
}

function decodeBase64UrlToUnsignedBytes_(b64u) {
  if (!b64u || typeof b64u !== 'string' || !/^[A-Za-z0-9_-]+$/.test(b64u)) {
    throw new Error('Malformed Base64URL segment.');
  }
  var signed = Utilities.base64DecodeWebSafe(b64u);
  if (!signed || signed.length === 0) {
    throw new Error('Empty Base64URL decoded bytes.');
  }
  var out = new Array(signed.length);
  for (var i = 0; i < signed.length; i++) {
    out[i] = signed[i] & 0xff;
  }
  return out;
}

function decodeBase64UrlJson_(b64u) {
  if (!b64u || typeof b64u !== 'string' || !/^[A-Za-z0-9_-]+$/.test(b64u)) {
    throw new Error('Malformed Base64URL JSON segment.');
  }
  var signed = Utilities.base64DecodeWebSafe(b64u);
  var jsonStr = Utilities.newBlob(signed).getDataAsString('UTF-8');
  var obj = JSON.parse(jsonStr);
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('JWT segment did not decode to a JSON object.');
  }
  return obj;
}

function bytesToBigInt_(bytes) {
  var acc = BigInt(0);
  var shift = BigInt(8);
  for (var i = 0; i < bytes.length; i++) {
    acc = (acc << shift) + BigInt(bytes[i] & 0xff);
  }
  return acc;
}

function bigIntToFixedBytes_(val, len) {
  var out = new Array(len);
  var mask = BigInt(0xff);
  var shift = BigInt(8);
  var v = val;
  for (var i = len - 1; i >= 0; i--) {
    out[i] = Number(v & mask);
    v = v >> shift;
  }
  if (v !== BigInt(0)) {
    throw new Error('RSA integer overflow.');
  }
  return out;
}

function modPowBigInt_(base, exp, mod) {
  var one = BigInt(1);
  var zero = BigInt(0);
  if (mod <= one) return zero;
  var result = one;
  var b = base % mod;
  var e = exp;
  while (e > zero) {
    if ((e & one) === one) {
      result = (result * b) % mod;
    }
    b = (b * b) % mod;
    e = e >> one;
  }
  return result;
}

/**
 * Cryptographically verifies an RS256 (RSA PKCS#1 v1.5 + SHA-256) JWT signature
 * against a trusted RSA JWK using strict RFC 3447 / RFC 8017 padded DigestInfo comparison.
 */
function verifyRs256SignatureWithJwk_(signingInput, sigB64Url, jwk) {
  if (!jwk || jwk.kty !== 'RSA') return false;
  if (jwk.use && jwk.use !== 'sig') return false;
  if (jwk.alg && jwk.alg !== 'RS256') return false;
  if (typeof jwk.n !== 'string' || typeof jwk.e !== 'string') return false;

  var nBytes = decodeBase64UrlToUnsignedBytes_(jwk.n);
  var eBytes = decodeBase64UrlToUnsignedBytes_(jwk.e);
  var sigBytes = decodeBase64UrlToUnsignedBytes_(sigB64Url);

  var k = nBytes.length;
  // Require at least 2048-bit RSA modulus (256 bytes) and cap at 8192-bit (1024 bytes)
  if (k < 256 || k > 1024 || nBytes[0] === 0) return false;
  if (sigBytes.length !== k) return false;

  var n = bytesToBigInt_(nBytes);
  var e = bytesToBigInt_(eBytes);
  var s = bytesToBigInt_(sigBytes);
  if (e < BigInt(3) || (e & BigInt(1)) === BigInt(0) || e > BigInt(0x1000001)) return false;
  if (s <= BigInt(0) || s >= n) return false;

  var m = modPowBigInt_(s, e, n);
  var em = bigIntToFixedBytes_(m, k);

  var digestSigned = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, signingInput, Utilities.Charset.US_ASCII);
  var tBytes = SHA256_DER_PREFIX_BYTES.slice();
  for (var d = 0; d < digestSigned.length; d++) {
    tBytes.push(digestSigned[d] & 0xff);
  }

  var psLen = k - 3 - tBytes.length;
  if (psLen < 8) return false;

  var expectedEm = [0x00, 0x01];
  for (var p = 0; p < psLen; p++) expectedEm.push(0xff);
  expectedEm.push(0x00);
  for (var t = 0; t < tBytes.length; t++) expectedEm.push(tBytes[t]);

  var diff = 0;
  for (var idx = 0; idx < k; idx++) {
    diff |= ((em[idx] & 0xff) ^ (expectedEm[idx] & 0xff));
  }
  return diff === 0;
}

function parseCacheControlPolicy_(headers) {
  var cc = '';
  if (headers && typeof headers === 'object') {
    for (var hk in headers) {
      if (headers.hasOwnProperty(hk) && String(hk).toLowerCase() === 'cache-control') {
        cc = String(headers[hk] || '');
        break;
      }
    }
  }
  if (!cc || !cc.trim()) {
    return { allowCache: false, ttlSeconds: 0, reason: 'MISSING_CACHE_CONTROL' };
  }
  var tokens = cc.split(',');
  var hasNoStore = false;
  var hasNoCache = false;
  var parsedMaxAge = null;
  var malformedMaxAge = false;
  for (var i = 0; i < tokens.length; i++) {
    var rawPart = tokens[i].trim().toLowerCase();
    if (!rawPart) continue;
    if (rawPart === 'no-store' || rawPart.indexOf('no-store=') === 0) hasNoStore = true;
    if (rawPart === 'no-cache' || rawPart.indexOf('no-cache=') === 0) hasNoCache = true;
    if (rawPart.indexOf('max-age=') === 0) {
      var valPart = rawPart.slice('max-age='.length).trim();
      if (valPart.length >= 2 && valPart.charAt(0) === '"' && valPart.charAt(valPart.length - 1) === '"') {
        valPart = valPart.slice(1, -1).trim();
      }
      if (!/^\d+$/.test(valPart)) {
        malformedMaxAge = true;
      } else {
        parsedMaxAge = parseInt(valPart, 10);
      }
    }
  }
  if (hasNoStore || hasNoCache || malformedMaxAge) {
    return {
      allowCache: false,
      ttlSeconds: 0,
      reason: hasNoStore ? 'NO_STORE' : (hasNoCache ? 'NO_CACHE' : 'MALFORMED_MAX_AGE')
    };
  }
  if (parsedMaxAge === null || !isFinite(parsedMaxAge) || parsedMaxAge <= 0) {
    return {
      allowCache: false,
      ttlSeconds: 0,
      reason: parsedMaxAge === null ? 'MISSING_MAX_AGE' : 'NON_POSITIVE_MAX_AGE'
    };
  }
  // Respect exact max-age up to Apps Script CacheService 21,600s cap (never force longer)
  return { allowCache: true, ttlSeconds: Math.min(21600, Math.max(1, parsedMaxAge)), reason: 'MAX_AGE' };
}

/**
 * Fetches Google OAuth2 public JWKS keys, caching strictly per HTTP Cache-Control policy
 * and supporting throttled cache-bypass refresh for key rotation.
 */
function fetchGoogleJwksKeys_(forceRefresh) {
  var cache = null;
  try {
    cache = CacheService.getScriptCache();
  } catch (eCache) {
    cache = null;
  }

  if (!forceRefresh && cache) {
    try {
      var cachedRaw = cache.get(GOOGLE_JWKS_CACHE_KEY);
      if (cachedRaw) {
        var parsedCached = JSON.parse(cachedRaw);
        if (parsedCached && Array.isArray(parsedCached.keys) && parsedCached.keys.length > 0 &&
            parsedCached.expiresAt && new Date().getTime() < parsedCached.expiresAt) {
          return { ok: true, keys: parsedCached.keys, fromCache: true };
        }
      }
    } catch (eRead) {}
  }

  if (forceRefresh && cache) {
    try {
      if (cache.get(GOOGLE_JWKS_REFRESH_COOLDOWN_KEY)) {
        return { ok: false, error: { code: 'SIGNING_KEY_REFRESH_COOLDOWN', message: 'Signing key refresh rate limited.' } };
      }
      cache.put(GOOGLE_JWKS_REFRESH_COOLDOWN_KEY, '1', 30);
    } catch (eCd) {}
  }

  try {
    var resp = UrlFetchApp.fetch(GOOGLE_JWKS_URL, {
      method: 'get',
      muteHttpExceptions: true
    });
    if (resp.getResponseCode() !== 200) {
      return { ok: false, error: { code: 'JWKS_FETCH_FAILED', message: 'Unable to retrieve Google signing certificates.' } };
    }
    var jwks = JSON.parse(resp.getContentText());
    if (!jwks || !Array.isArray(jwks.keys) || jwks.keys.length === 0) {
      return { ok: false, error: { code: 'JWKS_INVALID', message: 'Google signing certificates payload is invalid.' } };
    }
    var headers = (typeof resp.getAllHeaders === 'function') ? resp.getAllHeaders() : (typeof resp.getHeaders === 'function' ? resp.getHeaders() : {});
    var policy = parseCacheControlPolicy_(headers);
    if (cache) {
      try {
        if (policy.allowCache) {
          cache.put(GOOGLE_JWKS_CACHE_KEY, JSON.stringify({
            keys: jwks.keys,
            expiresAt: new Date().getTime() + (policy.ttlSeconds * 1000)
          }), policy.ttlSeconds);
        } else {
          // Never force caching and purge any previously cached JWKS entry
          cache.remove(GOOGLE_JWKS_CACHE_KEY);
        }
      } catch (ePut) {}
    }
    return { ok: true, keys: jwks.keys, fromCache: false, cachePolicy: policy };
  } catch (eFetch) {
    Logger.log('Auth: JWKS fetch error: ' + eFetch.message);
    return { ok: false, error: { code: 'JWKS_FETCH_ERROR', message: 'Unable to fetch Google signing keys.' } };
  }
}

function findMatchingJwk_(keys, kid) {
  if (!Array.isArray(keys) || !kid) return null;
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (k && typeof k.kid === 'string' && constantTimeEquals_(k.kid, kid)) {
      return k;
    }
  }
  return null;
}

/**
 * Core cryptographic OIDC ID Token and KTPL account/RBAC validation.
 * Reused identically by direct GIS verification and server-side Authorization Code exchange.
 * Never creates a KTPL session on failure or on its own.
 */
function verifyGoogleIdTokenCore_(idToken, nonce) {
  if (!idToken || typeof idToken !== 'string') {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Google ID token is required.' } };
  }
  var trimmedToken = idToken.trim();
  var jwtParts = trimmedToken.split('.');
  if (jwtParts.length !== 3 || !/^[A-Za-z0-9_-]+$/.test(jwtParts[0]) ||
      !/^[A-Za-z0-9_-]+$/.test(jwtParts[1]) || !/^[A-Za-z0-9_-]+$/.test(jwtParts[2])) {
    return { ok: false, error: { code: 'INVALID_TOKEN', message: 'Malformed Google ID token format.' } };
  }
  if (!nonce || typeof nonce !== 'string' || !nonce.trim()) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Authentication challenge nonce is required.' } };
  }
  var expectedNonce = nonce.trim();

  // 0. Fail closed immediately if OAUTH_CLIENT_ID is missing or malformed
  var expectedClientId = getValidatedOAuthClientId_();
  if (!expectedClientId) {
    Logger.log('Auth: OAuth login blocked — OAUTH_CLIENT_ID is not configured or invalid.');
    return { ok: false, error: { code: 'OAUTH_NOT_CONFIGURED', message: 'Google Sign-In is not configured securely on the server.' } };
  }

  // 1. One-time login protection: verify and consume challenge nonce atomically
  var nonceValid = verifyAndConsumeNonce_(expectedNonce);
  if (!nonceValid) {
    return { ok: false, error: { code: 'INVALID_CHALLENGE', message: 'Security challenge is invalid or has already been used. Please refresh and sign in again.' } };
  }

  // 2. Decode and validate JWT Header strictly BEFORE trusting claims
  var header = null;
  var payload = null;
  try {
    header = decodeBase64UrlJson_(jwtParts[0]);
    if (header.alg !== 'RS256') {
      return { ok: false, error: { code: 'UNSUPPORTED_ALGORITHM', message: 'Unsupported JWT signature algorithm.' } };
    }
    if (typeof header.kid !== 'string' || !header.kid.trim() || header.kid.length > 128) {
      return { ok: false, error: { code: 'INVALID_SIGNING_KEY', message: 'Missing or invalid JWT key identifier (kid).' } };
    }
    if (Array.isArray(header.crit) && header.crit.length > 0) {
      return { ok: false, error: { code: 'INVALID_TOKEN', message: 'Unsupported critical JWT header extension.' } };
    }
  } catch (eHdr) {
    return { ok: false, error: { code: 'INVALID_TOKEN', message: 'Malformed JWT header.' } };
  }

  // 3. Cryptographic RS256 signature verification using cached/rotated Google JWKS
  try {
    var kid = header.kid.trim();
    var jwksRes = fetchGoogleJwksKeys_(false);
    if (!jwksRes.ok) {
      return { ok: false, error: jwksRes.error };
    }
    var jwk = findMatchingJwk_(jwksRes.keys, kid);
    if (!jwk && jwksRes.fromCache) {
      // Key rotation support: bypass cache once if unknown kid appears
      var refreshedRes = fetchGoogleJwksKeys_(true);
      if (refreshedRes.ok) {
        jwk = findMatchingJwk_(refreshedRes.keys, kid);
      }
    }
    if (!jwk) {
      return { ok: false, error: { code: 'INVALID_SIGNING_KEY', message: 'Signing key (kid) is not trusted by Google JWKS.' } };
    }

    var signingInput = jwtParts[0] + '.' + jwtParts[1];
    var sigOk = verifyRs256SignatureWithJwk_(signingInput, jwtParts[2], jwk);
    if (!sigOk) {
      return { ok: false, error: { code: 'INVALID_SIGNATURE', message: 'Google ID token cryptographic signature verification failed.' } };
    }

    payload = decodeBase64UrlJson_(jwtParts[1]);
  } catch (eSig) {
    Logger.log('Auth: Signature verification exception: ' + eSig.message);
    return { ok: false, error: { code: 'INVALID_SIGNATURE', message: 'Unable to cryptographically verify Google ID token.' } };
  }

  // 4. Strict OIDC Claims Assertions (signature has been verified)
  if (typeof payload.sub !== 'string' || !payload.sub.trim()) {
    return { ok: false, error: { code: 'INVALID_TOKEN', message: 'Google identity token missing subject claim (sub).' } };
  }
  if (typeof payload.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email.trim())) {
    return { ok: false, error: { code: 'INVALID_TOKEN', message: 'Google identity verification returned no valid email address.' } };
  }

  // A. Email verification flag
  var emailVerified = (payload.email_verified === true || payload.email_verified === 'true');
  if (!emailVerified) {
    return { ok: false, error: { code: 'EMAIL_UNVERIFIED', message: 'The Google account email is not verified.' } };
  }

  // B. Issuer check
  var iss = String(payload.iss || '').trim();
  if (iss !== 'accounts.google.com' && iss !== 'https://accounts.google.com') {
    return { ok: false, error: { code: 'INVALID_ISSUER', message: 'Invalid token issuer.' } };
  }

  // C. Mandatory Audience & Authorized Party check
  var audValid = false;
  if (typeof payload.aud === 'string') {
    audValid = constantTimeEquals_(payload.aud.trim(), expectedClientId);
  } else if (Array.isArray(payload.aud)) {
    for (var ai = 0; ai < payload.aud.length; ai++) {
      if (typeof payload.aud[ai] === 'string' && constantTimeEquals_(payload.aud[ai].trim(), expectedClientId)) {
        audValid = true;
      }
    }
    // RFC / OIDC Core: when multiple audiences exist, azp is strictly required
    if (audValid && (typeof payload.azp !== 'string' || !constantTimeEquals_(payload.azp.trim(), expectedClientId))) {
      audValid = false;
    }
  }
  if (!audValid) {
    return { ok: false, error: { code: 'INVALID_AUDIENCE', message: 'Token audience does not match configured Google Cloud Client ID.' } };
  }
  if (payload.azp !== undefined && payload.azp !== null && String(payload.azp).trim() !== '') {
    if (!constantTimeEquals_(String(payload.azp).trim(), expectedClientId)) {
      return { ok: false, error: { code: 'INVALID_AUDIENCE', message: 'Token authorized party does not match configured Google Cloud Client ID.' } };
    }
  }

  // D. Mandatory Nonce claim verification
  var tokenNonce = (typeof payload.nonce === 'string') ? payload.nonce.trim() : '';
  if (!tokenNonce || !constantTimeEquals_(tokenNonce, expectedNonce)) {
    return { ok: false, error: { code: 'NONCE_MISMATCH', message: 'Token security nonce is missing or invalid.' } };
  }

  // E. Mandatory Expiration, Not-Before, and Issued-At checks with bounded clock skew
  var nowSec = Math.floor(new Date().getTime() / 1000);
  if (typeof payload.exp !== 'number' && !/^\d+$/.test(String(payload.exp || '').trim())) {
    return { ok: false, error: { code: 'INVALID_EXPIRATION', message: 'Google identity token expiration claim is missing or malformed.' } };
  }
  var expSec = Number(payload.exp);
  if (!isFinite(expSec) || expSec <= 0 || nowSec >= (expSec + OAUTH_CLOCK_SKEW_SEC)) {
    return { ok: false, error: { code: 'TOKEN_EXPIRED', message: 'Google identity token has expired.' } };
  }

  if (typeof payload.iat !== 'number' && !/^\d+$/.test(String(payload.iat || '').trim())) {
    return { ok: false, error: { code: 'INVALID_TOKEN', message: 'Google identity token issued-at claim is missing or malformed.' } };
  }
  var iatSec = Number(payload.iat);
  if (!isFinite(iatSec) || iatSec <= 0 || iatSec > (nowSec + OAUTH_CLOCK_SKEW_SEC) || (nowSec - iatSec) > OAUTH_MAX_TOKEN_AGE_SEC) {
    return { ok: false, error: { code: 'INVALID_TOKEN', message: 'Google identity token issued-at claim is invalid or stale.' } };
  }

  if (payload.nbf !== undefined && payload.nbf !== null && String(payload.nbf).trim() !== '') {
    var nbfSec = Number(payload.nbf);
    if (!isFinite(nbfSec) || (nowSec + OAUTH_CLOCK_SKEW_SEC) < nbfSec) {
      return { ok: false, error: { code: 'INVALID_TOKEN', message: 'Google identity token is not yet valid.' } };
    }
  }

  var verifiedEmail = payload.email.toLowerCase().trim();

  // 4b. Optional Workspace Hosted-Domain (hd) + Explicit Personal Google Email Allowlist
  // Never enforce Workspace-only login unless ALLOWED_GOOGLE_HD is configured; when set,
  // explicitly allowlisted emails in ALLOWED_GOOGLE_EMAILS (e.g. authorized Gmail accounts)
  // are still permitted alongside matching Workspace domains.
  var allowedHds = (typeof getAllowedGoogleHostedDomains_ === 'function') ? getAllowedGoogleHostedDomains_() : [];
  var allowedEmails = (typeof getAllowedGoogleEmails_ === 'function') ? getAllowedGoogleEmails_() : [];
  var emailAllowlisted = false;
  for (var ei = 0; ei < allowedEmails.length; ei++) {
    if (constantTimeEquals_(verifiedEmail, allowedEmails[ei])) {
      emailAllowlisted = true;
    }
  }
  if (!emailAllowlisted && allowedHds.length > 0) {
    var tokenHd = (typeof payload.hd === 'string') ? payload.hd.toLowerCase().trim() : '';
    if (!tokenHd) {
      return { ok: false, actorEmail: verifiedEmail, error: { code: 'HOSTED_DOMAIN_MISSING', message: 'Corporate Google Workspace hosted-domain claim (hd) is required.' } };
    }
    var hdMatched = false;
    for (var hi = 0; hi < allowedHds.length; hi++) {
      if (constantTimeEquals_(tokenHd, allowedHds[hi])) {
        hdMatched = true;
      }
    }
    if (!hdMatched) {
      return { ok: false, actorEmail: verifiedEmail, error: { code: 'HOSTED_DOMAIN_MISMATCH', message: 'Google Workspace hosted domain is not permitted for this portal.' } };
    }
    var emailParts = verifiedEmail.split('@');
    if (emailParts.length !== 2 || !constantTimeEquals_(emailParts[1], tokenHd)) {
      return { ok: false, actorEmail: verifiedEmail, error: { code: 'HOSTED_DOMAIN_MISMATCH', message: 'Verified email domain does not match hosted domain.' } };
    }
  } else if (!emailAllowlisted && allowedHds.length === 0 && allowedEmails.length > 0) {
    return { ok: false, actorEmail: verifiedEmail, error: { code: 'EMAIL_NOT_ALLOWLISTED', message: 'This Google account is not on the authorized Google Sign-In allowlist.' } };
  }

  // 5. Validate Account Status and Role Assignment
  var roleMap = getUserRoleMap_();
  var statusMap = getUserStatusMap_();
  var adminEmails = getAdminEmails_();

  var isAdmin = adminEmails.indexOf(verifiedEmail) !== -1;
  var roleKey = roleMap[verifiedEmail] || (isAdmin ? 'CEO' : null);
  var status = statusMap[verifiedEmail] || 'ACTIVE';

  if (status === 'INACTIVE') {
    return { ok: false, actorEmail: verifiedEmail, error: { code: 'ACCOUNT_DEACTIVATED', message: 'This Google account has been deactivated by the plant administrator.' } };
  }

  if (!roleKey || !ROLES[roleKey]) {
    return { ok: false, actorEmail: verifiedEmail, error: { code: 'ROLE_NOT_ASSIGNED', message: 'Your Google Account does not have an assigned manufacturing division or executive role.' } };
  }

  clearAccountLoginFailures_(verifiedEmail);
  return { ok: true, email: verifiedEmail, roleKey: roleKey };
}

/**
 * Cryptographically verifies a Google ID Token using Google's RS256 JWKS certificates,
 * enforces single-use nonce consumption, and establishes a short-lived KTPL session.
 */
function verifyGoogleIdToken_(idToken, nonce) {
  var core = verifyGoogleIdTokenCore_(idToken, nonce);
  if (!core || !core.ok) {
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'AUTH',
        eventType: 'OAUTH_TOKEN_REJECTED',
        severity: 'WARN',
        outcome: 'DENIED',
        actor: 'anonymous',
        actorKnown: false,
        targetEntity: 'GOOGLE_ID_TOKEN',
        resourceId: (core && core.error && core.error.code) || 'INVALID_TOKEN',
        summary: 'Google ID token verification rejected (' + ((core && core.error && core.error.code) || 'INVALID_TOKEN') + ').'
      });
    }
    return core;
  }
  return issueServerSession_(core.email, core.roleKey, { authMethod: 'GOOGLE_ID_TOKEN' });
}

function escapeOAuthHtml_(str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function maskEmailForCallbackUi_(email) {
  var parts = String(email || '').trim().split('@');
  if (parts.length !== 2 || !parts[0]) return 'your Google account';
  var local = parts[0];
  var shown = local.length <= 2 ? local.charAt(0) : local.slice(0, 2);
  return shown + '***@' + parts[1];
}

function isValidOAuthTxId_(txId) {
  return typeof txId === 'string' && /^tx_[a-f0-9]{32}$/.test(txId.trim());
}

/**
 * Executes a short atomic transaction read/update under ScriptLock.
 * Fails closed on invalid ID, lock contention, or storage outage.
 */
var _oauthTxLockDepth = 0;

function withOAuthTxLock_(txId, handler) {
  if (!isValidOAuthTxId_(txId)) {
    return { ok: false, error: { code: 'INVALID_OAUTH_TX', message: 'Invalid authentication transaction.' } };
  }
  var cleanTxId = txId.trim();
  var lock = null;
  var locked = false;
  try {
    lock = (typeof LockService !== 'undefined' && LockService && typeof LockService.getScriptLock === 'function')
      ? LockService.getScriptLock()
      : null;
    if (!lock || typeof lock.tryLock !== 'function') {
      return { ok: false, error: { code: 'AUTH_STORAGE_ERROR', message: 'Authentication lock service is unavailable.' } };
    }
    locked = lock.tryLock(3000);
    if (!locked) {
      return { ok: false, error: { code: 'AUTH_LOCK_TIMEOUT', message: 'Authentication service is busy. Please retry.' } };
    }
    var cache = CacheService.getScriptCache();
    if (!cache) {
      return { ok: false, error: { code: 'AUTH_STORAGE_ERROR', message: 'Authentication storage is unavailable.' } };
    }
    var cacheKey = OAUTH_TX_PREFIX + cleanTxId;
    _oauthTxLockDepth++;
    try {
      return handler(cache, cacheKey, cleanTxId);
    } finally {
      _oauthTxLockDepth--;
    }
  } catch (eLock) {
    Logger.log('Auth: OAuth transaction lock error: ' + eLock.message);
    return { ok: false, error: { code: 'AUTH_STORAGE_ERROR', message: 'Authentication storage error. Please try again.' } };
  } finally {
    if (locked && lock) {
      try { lock.releaseLock(); } catch (eRelTx) {}
    }
  }
}

function persistOAuthTxFailed_(txId, code, message) {
  return withOAuthTxLock_(txId, function(cache, cacheKey) {
    var raw = cache.get(cacheKey);
    if (!raw) return { ok: true };
    var tx = null;
    try { tx = JSON.parse(raw); } catch (e) { tx = null; }
    if (!tx) {
      cache.remove(cacheKey);
      return { ok: true };
    }
    if (tx.nonce) {
      try { cache.remove('auth_nonce_' + tx.nonce); } catch (eN) {}
    }
    tx.codeVerifier = null;
    tx.nonce = null;
    tx.callbackCodeHash = null;
    tx.verifiedEmail = null;
    tx.roleKey = null;
    tx.status = 'FAILED';
    tx.errorCode = code || 'OAUTH_FAILED';
    tx.errorMessage = message || 'Google sign-in failed.';
    cache.put(cacheKey, JSON.stringify(tx), OAUTH_CONFIRM_TTL_SECONDS);
    return { ok: true };
  });
}

function renderOAuthCallbackHtml_(opts) {
  var ok = Boolean(opts && opts.ok);
  var title = ok ? 'Google Sign-In Verified' : 'Google Sign-In Incomplete';
  var heading = ok ? 'Identity Verified' : 'Sign-In Not Completed';
  var bodyText = ok
    ? ('Verified ' + maskEmailForCallbackUi_(opts.email) + '. Returning to KTPL Financial Portal...')
    : String((opts && opts.message) || 'Google sign-in could not be completed. You may close this window and retry.');

  var callbackData = {
    ok: ok,
    type: (ok && opts.txId && opts.callbackCode) ? 'KTPL_OAUTH_PROOF' : 'KTPL_OAUTH_ERROR',
    txId: String((opts && opts.txId) || ''),
    callbackCode: (ok && opts.callbackCode) ? String(opts.callbackCode) : '',
    targetOrigin: (opts && opts.parentOrigin) ? String(opts.parentOrigin) : ''
  };
  var safeCallbackJson = JSON.stringify(callbackData)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');

  var scriptBlock =
    '<script id="ktpl-oauth-data" type="application/json">' + safeCallbackJson + '</script>' +
    '<script>' +
    '(function(){' +
    'var closeBtn=document.getElementById("btn-oauth-close");' +
    'if(closeBtn){closeBtn.addEventListener("click",function(){window.close();});}' +
    'var dataEl=document.getElementById("ktpl-oauth-data");' +
    'if(!dataEl)return;' +
    'var cfg={};' +
    'try{cfg=JSON.parse(dataEl.textContent||"{}");}catch(e){return;}' +
    'var targetOrigin=cfg.targetOrigin||"";' +
    'var sent=false;' +
    'if(cfg.type==="KTPL_OAUTH_PROOF"&&cfg.txId&&cfg.callbackCode){' +
    'try{' +
    'if(targetOrigin&&window.opener&&!window.opener.closed){' +
    'window.opener.postMessage({type:"KTPL_OAUTH_PROOF",txId:cfg.txId,callbackCode:cfg.callbackCode},targetOrigin);' +
    'sent=true;' +
    'setTimeout(function(){try{window.close();}catch(e){}},350);' +
    'setTimeout(function(){var b=document.getElementById("fallback-code-box");var m=document.getElementById("callback-msg");if(b)b.style.display="block";if(m)m.textContent="If sign-in did not complete automatically, enter this one-time confirmation code in the KTPL portal tab:";},1200);' +
    '}' +
    '}catch(e){sent=false;}' +
    'var box=document.getElementById("fallback-code-box");' +
    'var msg=document.getElementById("callback-msg");' +
    'if(!sent&&box){box.style.display="block";if(msg){msg.textContent="Copy this one-time confirmation code into your waiting KTPL Finance sign-in tab:";}}' +
    '}else{' +
    'try{' +
    'if(targetOrigin&&window.opener&&!window.opener.closed){' +
    'window.opener.postMessage({type:"KTPL_OAUTH_ERROR",txId:cfg.txId||""},targetOrigin);' +
    '}' +
    '}catch(e){}' +
    '}' +
    '})();' +
    '</script>';

  var fallbackBoxHtml = (ok && opts.formattedCode)
    ? ('<div id="fallback-code-box" style="display:none;margin-top:16px;padding:14px;background:#f3f7f4;border:1px solid #b7d4be;border-radius:8px;">' +
        '<div style="font-size:11px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:0.06em;">One-Time Confirmation Code</div>' +
        '<div style="font-size:24px;font-weight:800;letter-spacing:0.14em;color:#0c6122;margin-top:6px;user-select:all;">' + escapeOAuthHtml_(opts.formattedCode) + '</div>' +
       '</div>')
    : '';

  // Note: Apps Script HtmlService serves callback HTML inside userCodeAppPanel where
  // its sandbox bootstrap requires 'unsafe-inline' in script-src/style-src; inline HTML
  // attributes are removed cleanly and callback data lives in inert JSON.
  var callbackCsp = "default-src 'none'; script-src 'self' 'unsafe-inline' https://script.google.com https://*.googleusercontent.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; font-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none';";

  var html =
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="' + callbackCsp + '">' +
    '<title>' + escapeOAuthHtml_(title) + '</title>' +
    '</head><body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f6f8f7;color:#0f172a;margin:0;padding:24px;display:grid;place-items:center;min-height:100vh;box-sizing:border-box;">' +
    '<div style="max-width:400px;width:100%;background:#ffffff;border:1px solid #cbd5e1;border-radius:12px;padding:24px;text-align:center;box-shadow:0 4px 18px rgba(15,23,42,0.08);">' +
    '<h2 style="margin:0 0 10px;font-size:19px;color:' + (ok ? '#0c6122' : '#b91c1c') + ';">' + escapeOAuthHtml_(heading) + '</h2>' +
    '<p id="callback-msg" style="margin:0;font-size:14px;line-height:1.5;color:#334155;">' + escapeOAuthHtml_(bodyText) + '</p>' +
    fallbackBoxHtml +
    '<div style="margin-top:18px;"><button type="button" id="btn-oauth-close" style="padding:9px 18px;border:1px solid #cbd5e1;border-radius:8px;background:#ffffff;color:#0f172a;font-weight:600;cursor:pointer;">Close Window</button></div>' +
    '</div>' +
    scriptBlock +
    '</body></html>';

  return HtmlService.createHtmlOutput(html)
    .setTitle(title)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/**
 * Bounded sliding-window rate limiter for OAuth transaction creation.
 * Scopes strictly by validated caller origin (and active Workspace/Apps Script user
 * if present) rather than a global lock, preventing cross-user lockouts while stopping
 * unauthenticated CacheService flooding. Fails closed on storage or ScriptLock failure.
 */
function checkAndRecordOAuthTxRateLimit_(safeParentOrigin, nowMs) {
  var now = nowMs || new Date().getTime();
  var activeEmail = '';
  try {
    if (typeof Session !== 'undefined' && Session && typeof Session.getActiveUser === 'function') {
      var u = Session.getActiveUser();
      if (u && typeof u.getEmail === 'function') {
        activeEmail = String(u.getEmail() || '').toLowerCase().trim();
      }
    }
  } catch (eSess) {
    activeEmail = '';
  }

  var maxAllowed = safeParentOrigin ? OAUTH_TX_MAX_PER_ORIGIN : OAUTH_TX_MAX_ANON;
  var bucketKey = safeParentOrigin
    ? ('oauth_tx_rl_' + computeSha256Hex_((activeEmail ? (activeEmail + '|') : '') + safeParentOrigin).slice(0, 32))
    : ('oauth_tx_rl_anon' + (activeEmail ? ('_' + computeSha256Hex_(activeEmail).slice(0, 16)) : ''));

  var lock = null;
  var locked = false;
  try {
    lock = (typeof LockService !== 'undefined' && LockService && typeof LockService.getScriptLock === 'function')
      ? LockService.getScriptLock()
      : null;
    if (!lock || typeof lock.tryLock !== 'function') {
      return { allowed: false, code: 'AUTH_STORAGE_ERROR', message: 'Authentication lock service is unavailable.' };
    }
    locked = lock.tryLock(3000);
    if (!locked) {
      return {
        allowed: false,
        code: 'RATE_LIMITED',
        retryAfterSeconds: 2,
        message: 'Authentication service is busy. Please retry in a moment.'
      };
    }

    var cache = CacheService.getScriptCache();
    if (!cache) {
      return {
        allowed: false,
        code: 'AUTH_STORAGE_ERROR',
        message: 'Authentication storage is unavailable. Please try again.'
      };
    }

    // Enforce global ceiling alongside per-origin isolation so synthetic origin rotation cannot flood CacheService.
    var OAUTH_TX_MAX_GLOBAL = 60;
    var globalKey = 'oauth_tx_rl_global';
    var globalState = null;
    try {
      var rawGlobal = cache.get(globalKey);
      if (rawGlobal) globalState = JSON.parse(rawGlobal);
    } catch (eGlob) { globalState = null; }
    var windowMs = OAUTH_TX_RATE_WINDOW_SEC * 1000;
    if (!globalState || typeof globalState.windowStart !== 'number' || (now - globalState.windowStart) >= windowMs) {
      globalState = { count: 0, windowStart: now };
    }
    if (Number(globalState.count || 0) >= OAUTH_TX_MAX_GLOBAL) {
      var globalRetryAfter = Math.max(1, Math.ceil((globalState.windowStart + windowMs - now) / 1000));
      return {
        allowed: false,
        code: 'RATE_LIMITED',
        retryAfterSeconds: globalRetryAfter,
        message: 'Too many Google Sign-In requests across sessions. Please wait ' + globalRetryAfter + ' second(s) and try again.'
      };
    }

    var state = null;
    try {
      var raw = cache.get(bucketKey);
      if (raw) state = JSON.parse(raw);
    } catch (eRead) {
      state = null;
    }

    if (!state || typeof state.windowStart !== 'number' || (now - state.windowStart) >= windowMs) {
      state = { count: 0, windowStart: now };
    }

    if (Number(state.count || 0) >= maxAllowed) {
      var retryAfter = Math.max(1, Math.ceil((state.windowStart + windowMs - now) / 1000));
      return {
        allowed: false,
        code: 'RATE_LIMITED',
        retryAfterSeconds: retryAfter,
        message: 'Too many Google Sign-In requests. Please wait ' + retryAfter + ' second(s) and try again.'
      };
    }

    globalState.count = Number(globalState.count || 0) + 1;
    cache.put(globalKey, JSON.stringify(globalState), OAUTH_TX_RATE_WINDOW_SEC);
    state.count = Number(state.count || 0) + 1;
    cache.put(bucketKey, JSON.stringify(state), OAUTH_TX_RATE_WINDOW_SEC);
    if (!cache.get(bucketKey)) {
      return {
        allowed: false,
        code: 'AUTH_STORAGE_ERROR',
        message: 'Failed to record authentication request budget. Please try again.'
      };
    }

    return { allowed: true, bucketKey: bucketKey };
  } catch (eRl) {
    Logger.log('Auth: OAuth transaction rate-limit failure: ' + eRl.message);
    return {
      allowed: false,
      code: 'AUTH_STORAGE_ERROR',
      message: 'Authentication storage is unavailable. Please try again.'
    };
  } finally {
    if (locked && lock) {
      try { lock.releaseLock(); } catch (eRelRl) {}
    }
  }
}

/**
 * Initiates a server-managed OAuth 2.0 Authorization Code + PKCE S256 transaction.
 * Keeps code_verifier and client_secret strictly server-side and returns claimSecret
 * only to the initiating browser tab's memory.
 */
function beginGoogleOAuthTransaction_(clientOrigin) {
  if (typeof isStagingSafeMode_ === 'function' && isStagingSafeMode_()) {
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'AUTH',
        eventType: 'OAUTH_DISABLED_IN_STAGING_BLOCKED',
        severity: 'INFO',
        outcome: 'DENIED',
        actor: 'anonymous',
        actorKnown: false,
        targetEntity: 'GOOGLE_OAUTH_START',
        resourceId: 'STAGING',
        summary: 'Blocked Google OAuth initiation in Staging (username/password sign-in only).'
      });
    }
    return {
      ok: false,
      error: {
        code: 'OAUTH_DISABLED_IN_STAGING',
        message: 'Google Sign-In is disabled in Staging. Please sign in with your username and password.'
      }
    };
  }
  var clientId = getValidatedOAuthClientId_();
  var clientSecret = getValidatedOAuthClientSecret_();
  if (!clientId || !clientSecret) {
    return {
      ok: false,
      error: { code: 'OAUTH_NOT_CONFIGURED', message: 'Google Sign-In is not configured securely on the server.' }
    };
  }
  if (typeof ScriptApp === 'undefined' || typeof ScriptApp.newStateToken !== 'function') {
    return {
      ok: false,
      error: { code: 'OAUTH_NOT_SUPPORTED', message: 'Apps Script OAuth state service is unavailable.' }
    };
  }

  var safeParentOrigin = validateClientParentOrigin_(clientOrigin);
  var rlCheck = checkAndRecordOAuthTxRateLimit_(safeParentOrigin, new Date().getTime());
  if (!rlCheck || !rlCheck.allowed) {
    return {
      ok: false,
      error: {
        code: (rlCheck && rlCheck.code) || 'RATE_LIMITED',
        message: (rlCheck && rlCheck.message) || 'Too many Google Sign-In requests.',
        retryAfterSeconds: (rlCheck && rlCheck.retryAfterSeconds) || 60
      }
    };
  }

  var challenge = createAuthChallengeNonce_();
  if (!challenge || !challenge.ok || !challenge.nonce) {
    return challenge || { ok: false, error: { code: 'CHALLENGE_ERROR', message: 'Failed to create security challenge.' } };
  }

  var txId = 'tx_' + computeSha256Hex_(Utilities.getUuid() + '|' + Utilities.getUuid() + '|' + String(new Date().getTime())).slice(0, 32);
  var claimSecret = Utilities.getUuid() + '-' + Utilities.getUuid();
  var codeVerifier = generatePkceVerifier_();
  var codeChallenge = computePkceCodeChallengeS256_(codeVerifier);
  if (!codeVerifier || !codeChallenge) {
    try { CacheService.getScriptCache().remove('auth_nonce_' + challenge.nonce); } catch (eRemN) {}
    return { ok: false, error: { code: 'CHALLENGE_ERROR', message: 'Failed to generate PKCE challenge.' } };
  }

  var nowMs = new Date().getTime();
  var txRecord = {
    txId: txId,
    claimSecretHash: computeSha256Hex_(claimSecret),
    nonce: challenge.nonce,
    codeVerifier: codeVerifier,
    parentOrigin: safeParentOrigin,
    status: 'PENDING',
    issuedAt: nowMs,
    expiresAt: nowMs + (OAUTH_TX_TTL_SECONDS * 1000),
    callbackCodeHash: null,
    verifiedEmail: null,
    roleKey: null,
    errorCode: null,
    errorMessage: null,
    badClaimAttempts: 0,
    badConfirmAttempts: 0
  };

  var persisted = withOAuthTxLock_(txId, function(cache, cacheKey) {
    cache.put(cacheKey, JSON.stringify(txRecord), OAUTH_TX_TTL_SECONDS);
    if (!cache.get(cacheKey)) {
      return { ok: false, error: { code: 'AUTH_STORAGE_ERROR', message: 'Failed to persist OAuth transaction state.' } };
    }
    return { ok: true };
  });
  if (!persisted || !persisted.ok) {
    try { CacheService.getScriptCache().remove('auth_nonce_' + challenge.nonce); } catch (eCleanN) {}
    return persisted;
  }

  try {
    var stateToken = ScriptApp.newStateToken()
      .withMethod('authOAuthCallback')
      .withTimeout(OAUTH_TX_TTL_SECONDS)
      .withArgument('txId', txId)
      .createToken();

    var redirectUri = getGoogleOAuthRedirectUri_();
    var allowedHds = (typeof getAllowedGoogleHostedDomains_ === 'function') ? getAllowedGoogleHostedDomains_() : [];
    var allowedEmails = (typeof getAllowedGoogleEmails_ === 'function') ? getAllowedGoogleEmails_() : [];
    var authParams = [
      'client_id=' + encodeURIComponent(clientId),
      'redirect_uri=' + encodeURIComponent(redirectUri),
      'response_type=code',
      'scope=' + encodeURIComponent('openid email profile'),
      'state=' + encodeURIComponent(stateToken),
      'nonce=' + encodeURIComponent(challenge.nonce),
      'code_challenge=' + encodeURIComponent(codeChallenge),
      'code_challenge_method=S256',
      'prompt=select_account'
    ];
    if (allowedHds.length === 1 && allowedEmails.length === 0) {
      authParams.push('hd=' + encodeURIComponent(allowedHds[0]));
    }

    return {
      ok: true,
      txId: txId,
      claimSecret: claimSecret,
      authUrl: OAUTH_AUTH_URL + '?' + authParams.join('&'),
      expiresInSeconds: OAUTH_TX_TTL_SECONDS
    };
  } catch (eState) {
    Logger.log('Auth: Failed to build OAuth state token: ' + eState.message);
    try { CacheService.getScriptCache().remove(OAUTH_TX_PREFIX + txId); } catch (eCleanTx) {}
    try { CacheService.getScriptCache().remove('auth_nonce_' + challenge.nonce); } catch (eCleanN2) {}
    return { ok: false, error: { code: 'CHALLENGE_ERROR', message: 'Failed to initialize Google Sign-In state token.' } };
  }
}

/**
 * Official Apps Script StateTokenBuilder callback invoked via /macros/d/{SCRIPT_ID}/usercallback.
 * Exchanges authorization code + PKCE code_verifier + server client_secret for id_token,
 * executes full OIDC RS256/JWKS/nonce/HD/RBAC verification, and stores an unclaimed proof
 * without ever exposing KTPL session tokens in URLs or popup output.
 */
function authOAuthCallback(request) {
  if (typeof isStagingSafeMode_ === 'function' && isStagingSafeMode_()) {
    return renderOAuthCallbackHtml_({
      ok: false,
      message: 'Google Sign-In is disabled in Staging. Please sign in using your username and password.'
    });
  }
  var params = (request && request.parameter) ? request.parameter : {};
  var txId = String(params.txId || '').trim();
  var authError = String(params.error || '').trim();
  var authCode = String(params.code || '').trim();

  if (!isValidOAuthTxId_(txId)) {
    return renderOAuthCallbackHtml_({
      ok: false,
      message: 'Authentication state is invalid or missing. Please close this window and retry from the KTPL portal.'
    });
  }

  var lockStep = withOAuthTxLock_(txId, function(cache, cacheKey) {
    var raw = cache.get(cacheKey);
    if (!raw) {
      return { ok: false, error: { code: 'OAUTH_TX_EXPIRED', message: 'This Google sign-in attempt expired or has already completed.' } };
    }
    var tx = null;
    try { tx = JSON.parse(raw); } catch (eP) { tx = null; }
    var nowMs = new Date().getTime();
    if (!tx || typeof tx.expiresAt !== 'number' || nowMs > tx.expiresAt) {
      cache.remove(cacheKey);
      return { ok: false, error: { code: 'OAUTH_TX_EXPIRED', message: 'This Google sign-in attempt has expired. Please retry.' } };
    }
    if (tx.status !== 'PENDING') {
      return { ok: false, error: { code: 'OAUTH_REPLAY', message: 'This Google sign-in callback has already been processed.' } };
    }
    var remainingSec = Math.max(30, Math.ceil((tx.expiresAt - nowMs) / 1000));
    tx.status = 'CALLBACK_IN_PROGRESS';
    cache.put(cacheKey, JSON.stringify(tx), remainingSec);
    return {
      ok: true,
      nonce: tx.nonce,
      codeVerifier: tx.codeVerifier,
      parentOrigin: tx.parentOrigin
    };
  });

  if (!lockStep || !lockStep.ok) {
    return renderOAuthCallbackHtml_({
      ok: false,
      txId: txId,
      message: (lockStep && lockStep.error && lockStep.error.message) || 'Authentication transaction is invalid.'
    });
  }

  if (authError) {
    var mappedErrCode = (authError === 'access_denied') ? 'OAUTH_CANCELLED' : 'OAUTH_AUTHORIZATION_FAILED';
    var mappedErrMsg = (authError === 'access_denied')
      ? 'Google sign-in was cancelled before completion.'
      : 'Google sign-in did not complete successfully.';
    persistOAuthTxFailed_(txId, mappedErrCode, mappedErrMsg);
    return renderOAuthCallbackHtml_({
      ok: false,
      txId: txId,
      parentOrigin: lockStep.parentOrigin,
      message: mappedErrMsg
    });
  }

  if (!authCode || authCode.length > 2048) {
    persistOAuthTxFailed_(txId, 'OAUTH_MISSING_CODE', 'Authorization code was missing from Google response.');
    return renderOAuthCallbackHtml_({
      ok: false,
      txId: txId,
      parentOrigin: lockStep.parentOrigin,
      message: 'Authorization response did not contain a valid code.'
    });
  }

  var clientId = getValidatedOAuthClientId_();
  var clientSecret = getValidatedOAuthClientSecret_();
  if (!clientId || !clientSecret) {
    persistOAuthTxFailed_(txId, 'OAUTH_NOT_CONFIGURED', 'Google Sign-In is not configured securely on the server.');
    return renderOAuthCallbackHtml_({
      ok: false,
      txId: txId,
      parentOrigin: lockStep.parentOrigin,
      message: 'Google Sign-In server configuration is incomplete.'
    });
  }

  var idToken = '';
  try {
    var tokenResp = UrlFetchApp.fetch(OAUTH_TOKEN_URL, {
      method: 'post',
      payload: {
        code: authCode,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: getGoogleOAuthRedirectUri_(),
        grant_type: 'authorization_code',
        code_verifier: lockStep.codeVerifier
      },
      muteHttpExceptions: true
    });
    if (tokenResp.getResponseCode() !== 200) {
      Logger.log('Auth: OAuth token exchange failed with HTTP ' + tokenResp.getResponseCode());
      persistOAuthTxFailed_(txId, 'TOKEN_EXCHANGE_FAILED', 'Unable to complete Google sign-in token exchange.');
      return renderOAuthCallbackHtml_({
        ok: false,
        txId: txId,
        parentOrigin: lockStep.parentOrigin,
        message: 'Google token verification could not be completed. Please try again.'
      });
    }
    var tokenBody = JSON.parse(tokenResp.getContentText());
    idToken = (tokenBody && typeof tokenBody.id_token === 'string') ? tokenBody.id_token.trim() : '';
  } catch (eEx) {
    Logger.log('Auth: OAuth token exchange error: ' + eEx.message);
    persistOAuthTxFailed_(txId, 'TOKEN_EXCHANGE_FAILED', 'Unable to reach Google authentication token service.');
    return renderOAuthCallbackHtml_({
      ok: false,
      txId: txId,
      parentOrigin: lockStep.parentOrigin,
      message: 'Google token service could not be reached. Please try again.'
    });
  }

  if (!idToken) {
    persistOAuthTxFailed_(txId, 'INVALID_TOKEN', 'Google did not return an OpenID Connect ID token.');
    return renderOAuthCallbackHtml_({
      ok: false,
      txId: txId,
      parentOrigin: lockStep.parentOrigin,
      message: 'Google identity token was missing from the authentication response.'
    });
  }

  var verified = verifyGoogleIdTokenCore_(idToken, lockStep.nonce);
  if (!verified || !verified.ok) {
    var failCode = (verified && verified.error && verified.error.code) || 'UNAUTHORIZED';
    var failMsg = (verified && verified.error && verified.error.message) || 'Google authentication rejected.';
    persistOAuthTxFailed_(txId, failCode, failMsg);
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'AUTH',
        eventType: 'OAUTH_CALLBACK_REJECTED',
        severity: 'WARN',
        outcome: 'DENIED',
        actor: (verified && verified.actorEmail) ? verified.actorEmail : 'anonymous',
        actorKnown: false,
        targetEntity: 'OAUTH_CALLBACK',
        resourceId: failCode,
        summary: 'OAuth PKCE verification rejected (' + failCode + ').'
      });
    }
    return renderOAuthCallbackHtml_({
      ok: false,
      txId: txId,
      parentOrigin: lockStep.parentOrigin,
      message: failMsg
    });
  }

  var callbackCode = generateOAuthCallbackCode_();
  var formattedCode = formatOAuthCallbackCodeDisplay_(callbackCode);
  var callbackCodeHash = computeSha256Hex_(callbackCode);

  var finalizeStep = withOAuthTxLock_(txId, function(cache, cacheKey) {
    var raw = cache.get(cacheKey);
    if (!raw) {
      return { ok: false, error: { code: 'OAUTH_TX_EXPIRED', message: 'Authentication transaction expired before completion.' } };
    }
    var tx = null;
    try { tx = JSON.parse(raw); } catch (eP2) { tx = null; }
    var nowMs = new Date().getTime();
    if (!tx || tx.status !== 'CALLBACK_IN_PROGRESS' || typeof tx.expiresAt !== 'number' || nowMs > tx.expiresAt) {
      cache.remove(cacheKey);
      return { ok: false, error: { code: 'OAUTH_TX_EXPIRED', message: 'Authentication transaction state was invalid.' } };
    }
    tx.codeVerifier = null;
    tx.nonce = null;
    tx.status = 'VERIFIED_AWAITING_CONFIRM';
    tx.verifiedEmail = verified.email;
    tx.roleKey = verified.roleKey;
    tx.callbackCodeHash = callbackCodeHash;
    tx.expiresAt = nowMs + (OAUTH_CONFIRM_TTL_SECONDS * 1000);
    cache.put(cacheKey, JSON.stringify(tx), OAUTH_CONFIRM_TTL_SECONDS);
    if (!cache.get(cacheKey)) {
      return { ok: false, error: { code: 'AUTH_STORAGE_ERROR', message: 'Failed to store authentication completion.' } };
    }
    return { ok: true };
  });

  if (!finalizeStep || !finalizeStep.ok) {
    return renderOAuthCallbackHtml_({
      ok: false,
      txId: txId,
      parentOrigin: lockStep.parentOrigin,
      message: (finalizeStep && finalizeStep.error && finalizeStep.error.message) || 'Authentication completion failed.'
    });
  }

  return renderOAuthCallbackHtml_({
    ok: true,
    txId: txId,
    parentOrigin: lockStep.parentOrigin,
    email: verified.email,
    callbackCode: callbackCode,
    formattedCode: formattedCode
  });
}

/**
 * Claims a single KTPL session for a completed OAuth transaction.
 * Enforces both originating browser claimSecret and popup callbackCode,
 * and atomically deletes the transaction before issuing a session.
 */
function claimGoogleOAuthSession_(txId, claimSecret, callbackCode) {
  if (typeof isStagingSafeMode_ === 'function' && isStagingSafeMode_()) {
    return {
      ok: false,
      error: {
        code: 'OAUTH_DISABLED_IN_STAGING',
        message: 'Google Sign-In is disabled in Staging. Please sign in with your username and password.'
      }
    };
  }
  if (!isValidOAuthTxId_(txId)) {
    return { ok: false, error: { code: 'INVALID_OAUTH_TX', message: 'Invalid Google sign-in transaction.' } };
  }
  if (!claimSecret || typeof claimSecret !== 'string' || claimSecret.trim().length < 20 || claimSecret.trim().length > 160) {
    return { ok: false, error: { code: 'OAUTH_CLAIM_DENIED', message: 'Invalid browser authentication proof.' } };
  }
  var presentedSecretHash = computeSha256Hex_(claimSecret.trim());
  var rawSubmittedCode = (callbackCode === undefined || callbackCode === null) ? '' : String(callbackCode).trim();
  var hasSubmittedCode = rawSubmittedCode.length > 0;
  var normalizedCode = hasSubmittedCode ? normalizeOAuthCallbackCode_(rawSubmittedCode) : '';

  var txOutcome = withOAuthTxLock_(txId, function(cache, cacheKey) {
    var raw = cache.get(cacheKey);
    if (!raw) {
      return { ok: false, error: { code: 'OAUTH_TX_EXPIRED', message: 'Google sign-in session expired or has already been claimed. Please try again.' } };
    }
    var tx = null;
    try { tx = JSON.parse(raw); } catch (eP) { tx = null; }
    var nowMs = new Date().getTime();
    if (!tx || typeof tx.expiresAt !== 'number' || nowMs > tx.expiresAt) {
      cache.remove(cacheKey);
      return { ok: false, error: { code: 'OAUTH_TX_EXPIRED', message: 'Google sign-in attempt timed out. Please try again.' } };
    }

    if (!tx.claimSecretHash || !constantTimeEquals_(presentedSecretHash, tx.claimSecretHash)) {
      tx.badClaimAttempts = Number(tx.badClaimAttempts || 0) + 1;
      if (tx.badClaimAttempts >= 3) {
        cache.remove(cacheKey);
      } else {
        var remSec = Math.max(15, Math.ceil((tx.expiresAt - nowMs) / 1000));
        cache.put(cacheKey, JSON.stringify(tx), remSec);
      }
      return { ok: false, error: { code: 'OAUTH_CLAIM_DENIED', message: 'Google sign-in browser verification failed.' } };
    }

    if (tx.status === 'PENDING' || tx.status === 'CALLBACK_IN_PROGRESS') {
      return { ok: true, pending: true, stage: tx.status };
    }

    if (tx.status === 'FAILED') {
      cache.remove(cacheKey);
      return {
        ok: false,
        error: {
          code: tx.errorCode || 'OAUTH_FAILED',
          message: tx.errorMessage || 'Google sign-in failed.'
        }
      };
    }

    if (tx.status !== 'VERIFIED_AWAITING_CONFIRM' || !tx.verifiedEmail || !tx.roleKey || !tx.callbackCodeHash) {
      cache.remove(cacheKey);
      return { ok: false, error: { code: 'OAUTH_TX_INVALID', message: 'Authentication transaction state is invalid.' } };
    }

    if (!hasSubmittedCode) {
      return { ok: true, awaitingConfirm: true };
    }

    var codeValid = Boolean(
      normalizedCode &&
      constantTimeEquals_(computeSha256Hex_(normalizedCode), tx.callbackCodeHash)
    );
    if (!codeValid) {
      tx.badConfirmAttempts = Number(tx.badConfirmAttempts || 0) + 1;
      if (tx.badConfirmAttempts >= 3) {
        cache.remove(cacheKey);
        if (typeof recordSecurityEvent_ === 'function') {
          recordSecurityEvent_({
            category: 'AUTH',
            eventType: 'OAUTH_CONFIRM_LOCKED',
            severity: 'HIGH',
            outcome: 'LOCKED',
            actor: tx.verifiedEmail || '',
            actorKnown: Boolean(tx.verifiedEmail),
            targetEntity: 'OAUTH_TX',
            summary: 'OAuth transaction locked after 3 invalid confirmation codes.'
          });
        }
        return { ok: false, error: { code: 'OAUTH_CONFIRM_LOCKED', message: 'Too many invalid confirmation codes. Please start Google sign-in again.' } };
      }
      var remConfirmSec = Math.max(15, Math.ceil((tx.expiresAt - nowMs) / 1000));
      cache.put(cacheKey, JSON.stringify(tx), remConfirmSec);
      return { ok: false, error: { code: 'OAUTH_INVALID_CONFIRM_CODE', message: 'Confirmation code did not match. Please verify and try again.' } };
    }

    // Consume transaction atomically BEFORE issuing a single KTPL session
    var verifiedEmail = tx.verifiedEmail;
    var roleKey = tx.roleKey;
    cache.remove(cacheKey);
    if (cache.get(cacheKey)) {
      return { ok: false, error: { code: 'AUTH_STORAGE_ERROR', message: 'Failed to finalize OAuth transaction.' } };
    }
    return { ok: true, readyForSession: true, email: verifiedEmail, roleKey: roleKey };
  });

  if (!txOutcome || !txOutcome.ok || !txOutcome.readyForSession) {
    if (txOutcome && !txOutcome.ok && typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'AUTH',
        eventType: 'OAUTH_CLAIM_FAILED',
        severity: 'WARN',
        outcome: 'DENIED',
        actor: 'anonymous',
        actorKnown: false,
        targetEntity: 'OAUTH_TX',
        resourceId: (txOutcome.error && txOutcome.error.code) || 'OAUTH_FAILED',
        summary: 'OAuth session completion rejected (' + ((txOutcome.error && txOutcome.error.code) || 'OAUTH_FAILED') + ').'
      });
    }
    return txOutcome;
  }

  return issueServerSession_(txOutcome.email, txOutcome.roleKey, { authMethod: 'OAUTH_PKCE' });
}

/**
 * Formats a raw user profile into client-ready structure, mapping accessible division keys
 * into full objects containing key, label, prefix, code, and icon.
 */
function formatUserProfileForClient_(user) {
  if (!user) return null;
  var rawDivs = user.accessibleDivisions || [];
  var mappedDivs = [];
  for (var i = 0; i < rawDivs.length; i++) {
    var dk = (typeof rawDivs[i] === 'object' && rawDivs[i] !== null && rawDivs[i].key) ? rawDivs[i].key : String(rawDivs[i]);
    var divObj = DIVISIONS[dk] || {};
    mappedDivs.push({
      key: dk,
      label: divObj.label || dk,
      prefix: divObj.prefix || '',
      code: divObj.code || dk,
      icon: divObj.icon || '📁'
    });
  }

  return {
    authenticated: user.authenticated,
    email: user.email,
    displayName: user.displayName || '',
    role: user.role,
    roleLabel: user.roleLabel,
    roleTier: user.roleTier,
    division: user.division,
    divisionLabel: user.divisionLabel,
    accessibleDivisions: mappedDivs,
    isAdmin: user.isAdmin,
    isPurchaseDesk: Boolean(user.isPurchaseDesk),
    isStrictSalesOnly: Boolean(user.isStrictSalesOnly),
    isProjectTeam: Boolean(user.isProjectTeam),
    isEmployee: Boolean(user.isEmployee),
    isSalesMilestoneOnly: Boolean(user.isSalesMilestoneOnly),
    salesMilestoneView: Boolean(user.salesMilestoneView),
    salesMilestoneEdit: Boolean(user.salesMilestoneEdit),
    canAccessSalesMilestones: (typeof canAccessSalesTracker_ === 'function') ? canAccessSalesTracker_(user) : Boolean(user.isSalesMilestoneOnly),
    canAccessSalesTracker: (typeof canAccessSalesTracker_ === 'function') ? canAccessSalesTracker_(user) : Boolean(user.authenticated && (user.isAdmin || user.division === 'SALES' || user.division === 'FINANCE' || user.role === 'COO' || user.role === 'CEO' || user.role === 'BOARD' || user.isProjectTeam || user.isSalesMilestoneOnly)),
    salesProjectCapabilities: (typeof getSalesAndProjectRoleCapabilities_ === 'function') ? getSalesAndProjectRoleCapabilities_(user) : null,
    canAccessPurchaseBills: (typeof canAccessPurchaseBills_ === 'function') ? canAccessPurchaseBills_(user) : Boolean(user.isPurchaseDesk),
    canAccessPurchaseApprovalQueues: (typeof canAccessPurchaseApprovalQueues_ === 'function') ? canAccessPurchaseApprovalQueues_(user) : Boolean(user.isAdmin || user.role === 'COO' || user.role === 'BOARD' || user.role === 'CEO' || user.division === 'FINANCE'),
    canAccessSalesProforma: (typeof canAccessSalesProformaWorkspace_ === 'function') ? canAccessSalesProformaWorkspace_(user) : Boolean(!user.isPurchaseDesk && !user.isStrictSalesOnly && !user.isSalesMilestoneOnly && (user.isAdmin || user.role === 'CEO' || user.role === 'BOARD' || user.role === 'COO' || user.division === 'FINANCE')),
    canManageSalesProforma: (typeof canManageSalesProformaFinance_ === 'function') ? canManageSalesProformaFinance_(user) : Boolean(!user.isPurchaseDesk && !user.isStrictSalesOnly && !user.isSalesMilestoneOnly && (user.isAdmin || user.role === 'CEO' || (user.division === 'FINANCE' && user.role !== 'BOARD'))),
    canAccessPurchaseRequests: (typeof canAccessPurchaseRequests_ === 'function') ? canAccessPurchaseRequests_(user) : Boolean(user.authenticated && !user.isStrictSalesOnly && !user.isSalesMilestoneOnly),
    canAccessPurchaseOrders: (typeof canAccessPurchaseOrders_ === 'function') ? canAccessPurchaseOrders_(user) : Boolean(user.isAdmin || user.isPurchaseDesk || user.role === 'BOARD' || user.role === 'CEO' || user.role === 'COO' || user.division === 'FINANCE'),
    canAccessBomWorkspace: (typeof canAccessBomWorkspace_ === 'function') ? canAccessBomWorkspace_(user) : Boolean(user.isAdmin || user.role === 'BOARD' || user.role === 'CEO' || user.division === 'FINANCE' || user.division === 'RND'),
    bomCapabilities: (typeof getBomWorkflowCapabilities_ === 'function') ? getBomWorkflowCapabilities_(user) : null,
    canAccessOverview: (typeof canAccessOverview_ === 'function') ? canAccessOverview_(user) : Boolean(user.authenticated && !user.isPurchaseDesk && !user.isStrictSalesOnly),
    canAccessMouldCosting: (typeof canAccessMouldCosting_ === 'function') ? canAccessMouldCosting_(user) : Boolean(user.authenticated && !user.isPurchaseDesk && !user.isStrictSalesOnly && !user.isSalesMilestoneOnly),
    canAccessSystemHealth: (typeof canAccessSystemHealth_ === 'function') ? canAccessSystemHealth_(user) : Boolean(user.authenticated && !user.isPurchaseDesk && !user.isStrictSalesOnly && !user.isSalesMilestoneOnly),
    canViewFullMouldAmount: canViewFullMouldAmount_(user),
    status: user.status,
    isWorkbookConfigured: isWorkbookConfigured_()
  };
}

/**
 * Direct typing form authentication using Email ID and Password.
 * Enforces rate limiting, constant-time PBKDF2 hash verification (rejecting legacy SHA-256),
 * uniform error responses, and fail-closed CacheService session storage.
 */
function loginWithPassword_(email, password) {
  if (!email || typeof email !== 'string' || email.trim().length === 0) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Please enter your username.' } };
  }
  if (!password || typeof password !== 'string' || password.trim().length === 0) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Please enter your password.' } };
  }

  email = email.toLowerCase().trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    if (typeof recordSecurityEvent_ === 'function') {
      var shouldAuditMalformed = true;
      try {
        var malCache = CacheService.getScriptCache();
        if (malCache && malCache.get('rl_malformed_login_audit')) {
          shouldAuditMalformed = false;
        } else if (malCache) {
          malCache.put('rl_malformed_login_audit', '1', 30);
        }
      } catch (eMalCache) {}
      if (shouldAuditMalformed) {
        recordSecurityEvent_({
          category: 'AUTH',
          eventType: 'LOGIN_FAILED',
          severity: 'WARN',
          outcome: 'FAILED',
          actor: 'invalid_identifier',
          actorKnown: false,
          targetEntity: 'PASSWORD_LOGIN',
          resourceId: 'MALFORMED_EMAIL',
          summary: 'Rejected password login with malformed email syntax.'
        });
      }
    }
    return { ok: false, error: { code: 'INVALID_CREDENTIALS', message: 'Incorrect username or password. Please verify and try again.' } };
  }

  var nowMs = new Date().getTime();
  var rlCheck = reserveLoginAttempt_(email, nowMs);
  if (!rlCheck.allowed) {
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'AUTH',
        eventType: 'LOGIN_RATE_LIMITED_BLOCK',
        severity: 'WARN',
        outcome: 'LOCKED',
        actor: email,
        actorKnown: Boolean(getUserRoleMap_()[email] || getAdminEmails_().indexOf(email) !== -1),
        targetEntity: 'PASSWORD_LOGIN',
        resourceId: rlCheck.code,
        summary: 'Blocked password login attempt during rate-limit/lockout window (' + rlCheck.code + ').'
      });
    }
    return { ok: false, error: { code: rlCheck.code, message: rlCheck.message, retryAfterSeconds: rlCheck.retryAfterSeconds } };
  }

  var maxPwdLen = (typeof PASSWORD_MAX_LENGTH === 'number' && PASSWORD_MAX_LENGTH >= 64) ? PASSWORD_MAX_LENGTH : 128;
  var pwdTooLong = password.length > maxPwdLen;
  var pwdMap = getUserPasswordMap_();
  var expectedHash = pwdMap[email];
  var verifyRes = pwdTooLong
    ? { valid: false, format: 'OVERSIZED', isLegacy: false, legacyDisabled: false, needsUpgrade: false }
    : verifyPasswordHash_(password, expectedHash);
  // Constant-work dummy PBKDF2 timing equalization for unknown or legacy-format accounts
  if (!pwdTooLong && (!expectedHash || !verifyRes || verifyRes.format !== 'PBKDF2_SHA256') &&
      typeof derivePbkdf2Sha256Hex_ === 'function') {
    var dummyIter = (typeof DEFAULT_PBKDF2_ITERATIONS === 'number' && DEFAULT_PBKDF2_ITERATIONS > 0) ? DEFAULT_PBKDF2_ITERATIONS : 100000;
    try { derivePbkdf2Sha256Hex_(password, '0123456789abcdef0123456789abcdef', dummyIter); } catch (eDummyKdf) {}
  }

  var roleMap = getUserRoleMap_();
  var statusMap = getUserStatusMap_();
  var adminEmails = getAdminEmails_();

  var isAdmin = adminEmails.indexOf(email) !== -1;
  var roleKey = roleMap[email] || (isAdmin ? 'CEO' : null);
  var status = statusMap[email] || ((isAdmin || roleKey) ? 'ACTIVE' : 'INACTIVE');
  var isKnownAccount = Boolean(roleKey || expectedHash || isAdmin);

  if (!expectedHash || !verifyRes.valid || status === 'INACTIVE' || !roleKey || !ROLES[roleKey]) {
    try {
      var sprayCache = CacheService.getScriptCache();
      if (sprayCache) recordLoginSprayMonitorUnlocked_(sprayCache, nowMs);
    } catch (eSp) {}
    var rec = {
      ok: true,
      locked: Boolean(rlCheck.lockedAfterAttempt),
      count: rlCheck.count || 1,
      retryAfterSeconds: rlCheck.retryAfterSeconds || 0
    };
    var safeLogActor = isKnownAccount
      ? email
      : ((typeof maskSecurityActorIdentifier_ === 'function') ? maskSecurityActorIdentifier_(email, false) : 'unknown_account');
    Logger.log('Auth: Password login rejected for ' + safeLogActor + ' (hasHash=' + Boolean(expectedHash) + ', valid=' + verifyRes.valid + ', legacyDisabled=' + Boolean(verifyRes.legacyDisabled) + ', status=' + status + ', hasRole=' + Boolean(roleKey) + ')');
    if (typeof recordSecurityEvent_ === 'function') {
      var isLockedOut = Boolean(rec && rec.locked);
      recordSecurityEvent_({
        category: 'AUTH',
        eventType: isLockedOut ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
        severity: isLockedOut ? 'HIGH' : 'WARN',
        outcome: isLockedOut ? 'LOCKED' : 'FAILED',
        actor: email,
        actorKnown: isKnownAccount,
        targetEntity: 'PASSWORD_LOGIN',
        resourceId: isLockedOut ? 'LOCKED' : ((verifyRes && verifyRes.legacyDisabled) ? 'LEGACY_DISABLED' : 'INVALID_CREDENTIALS'),
        summary: isLockedOut
          ? 'Account locked out after repeated failed password login attempts.'
          : 'Password login rejected.',
        meta: {
          knownAccount: isKnownAccount,
          legacyDisabled: Boolean(verifyRes && verifyRes.legacyDisabled),
          status: status,
          attemptCount: (rec && rec.count) || 1
        }
      });
    }
    if (rec && rec.code === 'AUTH_STORAGE_ERROR') {
      return { ok: false, error: { code: 'AUTH_STORAGE_ERROR', message: 'Authentication storage is unavailable. Please try again.' } };
    }
    if (rec && rec.locked) {
      return {
        ok: false,
        error: {
          code: 'RATE_LIMITED',
          retryAfterSeconds: rec.retryAfterSeconds,
          message: 'Account temporarily locked due to repeated failed attempts. Try again in ' + Math.ceil(rec.retryAfterSeconds / 60) + ' minute(s).'
        }
      };
    }
    var legacyPasswordMatches = Boolean(
      verifyRes &&
      verifyRes.legacyDisabled &&
      expectedHash &&
      typeof computeSha256Hex_ === 'function' &&
      constantTimeEquals_(computeSha256Hex_(password), String(expectedHash).trim().toLowerCase())
    );
    if (legacyPasswordMatches && status !== 'INACTIVE' && roleKey && ROLES[roleKey]) {
      return {
        ok: false,
        error: {
          code: 'PASSWORD_RESET_REQUIRED',
          message: 'Your account uses a retired password format and requires a reset. Please sign in with Google or contact an administrator to set a new password.'
        }
      };
    }
    return { ok: false, error: { code: 'INVALID_CREDENTIALS', message: 'Incorrect username or password. Please verify and try again.' } };
  }

  clearAccountLoginFailures_(email);

  // Transparent, non-breaking PBKDF2 work-factor upgrade on successful login
  // when a valid PBKDF2 hash uses fewer iterations than DEFAULT_PBKDF2_ITERATIONS.
  var upgradedOnLogin = false;
  var rotationNeeded = Boolean(verifyRes.isLegacy || verifyRes.needsUpgrade);
  if (verifyRes.format === 'PBKDF2_SHA256' && verifyRes.needsUpgrade &&
      typeof hashPassword_ === 'function' && typeof withConfigScriptLock_ === 'function') {
    try {
      var upgradedHash = hashPassword_(password, { iterations: DEFAULT_PBKDF2_ITERATIONS });
      if (upgradedHash) {
        var upRes = withConfigScriptLock_(function() {
          var liveMap = getUserPasswordMap_();
          if (liveMap[email] !== expectedHash) {
            return { ok: false, skipped: 'CONCURRENT_CHANGE' };
          }
          liveMap[email] = upgradedHash;
          PropertiesService.getScriptProperties().setProperty(PROP_KEYS.USER_PASSWORD_MAP, JSON.stringify(liveMap));
          return { ok: true };
        }, 'Password upgrade lock busy.');
        if (upRes && upRes.ok) {
          upgradedOnLogin = true;
          rotationNeeded = false;
          if (typeof recordSecurityEvent_ === 'function') {
            recordSecurityEvent_({
              category: 'AUTH',
              eventType: 'PASSWORD_PBKDF2_UPGRADED',
              severity: 'INFO',
              outcome: 'SUCCESS',
              actor: email,
              actorKnown: true,
              actorRole: roleKey,
              targetEntity: 'USER_PASSWORD_MAP',
              resourceId: email,
              summary: 'Transparently upgraded account PBKDF2 work factor on valid login.'
            });
          }
        }
      }
    } catch (eUpgrade) {
      Logger.log('Auth: Non-blocking PBKDF2 transparent upgrade skipped.');
    }
  }

  return issueServerSession_(email, roleKey, {
    authMethod: 'PASSWORD_PBKDF2',
    passwordRotationRequired: rotationNeeded,
    hashUpgradedOnLogin: upgradedOnLogin
  });
}


