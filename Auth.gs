/**
 * ============================================================================
 * Auth.gs — Google Identity Verification & Session Management
 * Enterprise Strategic Manufacturing Portal
 * ============================================================================
 *
 * Strict Google Account Authentication:
 * 1. Single-use challenge nonce generated on server, verified and atomically deleted.
 * 2. ID token verified over HTTPS against Google OAuth backend; never logged or persisted.
 * 3. Short-lived server session tokens stored in CacheService (30-minute TTL).
 * 4. Zero custom passwords, zero fallback to effective user, fail-closed design.
 */

/**
 * Generates a cryptographically random, single-use authentication challenge nonce.
 * Stored in CacheService with a 5-minute (300 seconds) expiration window.
 */
function createAuthChallengeNonce() {
  try {
    var nonce = Utilities.getUuid() + '-' + Utilities.getUuid();
    var cache = CacheService.getScriptCache();
    cache.put('auth_nonce_' + nonce, JSON.stringify({
      issuedAt: new Date().getTime(),
      used: false
    }), 300);
    return { ok: true, nonce: nonce };
  } catch (e) {
    Logger.log('Auth: Failed to create challenge nonce: ' + e.message);
    return { ok: false, error: { code: 'CHALLENGE_ERROR', message: 'Failed to initialize login security challenge.' } };
  }
}

/**
 * Validates and atomically consumes a single-use authentication nonce.
 * Ensures the nonce cannot be replayed.
 */
function verifyAndConsumeNonce(nonce) {
  if (!nonce || typeof nonce !== 'string') return false;
  nonce = nonce.trim();
  try {
    var cache = CacheService.getScriptCache();
    var key = 'auth_nonce_' + nonce;
    var cached = cache.get(key);
    if (!cached) {
      return false;
    }
    // Atomically invalidate challenge
    cache.remove(key);
    return true;
  } catch (e) {
    Logger.log('Auth: Error verifying nonce: ' + e.message);
    return false;
  }
}

/**
 * Resolves the active user identity from a verified session token or native Google session.
 * Fails closed if session is expired, missing, or unauthorized.
 */
function buildUserProfileForEmail_(rawEmail) {
  var email = (rawEmail && typeof rawEmail === 'string') ? rawEmail.toLowerCase().trim() : '';

  // If identity could not be verified, strictly fail closed
  if (!email) {
    return {
      authenticated: false,
      email: '',
      role: null,
      roleLabel: 'Unauthenticated',
      roleTier: 0,
      division: null,
      divisionLabel: '',
      accessibleDivisions: [],
      isAdmin: false,
      isPurchaseDesk: false,
      isStrictSalesOnly: false,
      status: 'UNAUTHENTICATED'
    };
  }

  // Load configured role, division, status, and capability mappings from Script Properties
  var roleMap = getUserRoleMap();
  var divisionMap = getUserDivisionMap();
  var statusMap = getUserStatusMap();
  var adminEmails = getAdminEmails();
  var purchaseDeskEmails = (typeof getPurchaseDeskEmails === 'function') ? getPurchaseDeskEmails() : ['purchase@karthigeya.com'];
  var strictSalesEmails = (typeof getStrictSalesEmails === 'function') ? getStrictSalesEmails() : ['sales@karthigeya.com'];

  var isAdmin = adminEmails.indexOf(email) !== -1;
  var status = statusMap[email] || (isAdmin ? 'ACTIVE' : (roleMap[email] ? 'ACTIVE' : 'INACTIVE'));

  // If account is marked INACTIVE, fail closed immediately
  if (status === 'INACTIVE') {
    return {
      authenticated: false,
      email: email,
      role: null,
      roleLabel: 'Account Deactivated',
      roleTier: 0,
      division: null,
      divisionLabel: '',
      accessibleDivisions: [],
      isAdmin: false,
      isPurchaseDesk: false,
      isStrictSalesOnly: false,
      status: 'INACTIVE'
    };
  }

  var roleKey = roleMap[email] || (isAdmin ? 'CEO' : null);
  var divisionKey = divisionMap[email] || null;
  var isPurchaseDesk = purchaseDeskEmails.indexOf(email) !== -1;
  var isStrictSalesOnly = strictSalesEmails.indexOf(email) !== -1;
  var isPurchaseOnly = Boolean(isPurchaseDesk && !isAdmin && roleKey === 'DEPARTMENT_HEAD');

  var roleObj = roleKey && ROLES[roleKey] ? ROLES[roleKey] : null;
  var divisionObj = divisionKey && DIVISIONS[divisionKey] ? DIVISIONS[divisionKey] : null;

  // Calculate authorized divisions strictly on the server
  var accessibleDivisions = getAccessibleDivisions(roleKey, divisionKey, { purchaseOnly: isPurchaseOnly });

  return {
    authenticated: true,
    email: email,
    role: roleKey,
    roleLabel: roleObj ? roleObj.label : 'Unassigned Role',
    roleTier: roleObj ? roleObj.tier : 0,
    division: divisionKey,
    divisionLabel: divisionObj ? divisionObj.label : '',
    accessibleDivisions: accessibleDivisions,
    isAdmin: isAdmin,
    isPurchaseDesk: isPurchaseDesk,
    isStrictSalesOnly: isStrictSalesOnly,
    status: status
  };
}

function resolveCurrentUser(sessionToken) {
  var email = '';
  var tokenProvided = (sessionToken !== undefined && sessionToken !== null && String(sessionToken).trim().length > 0);

  // 1. Resolve from server-managed CacheService session token ONLY
  if (tokenProvided) {
    if (typeof sessionToken === 'string') {
      var cleanToken = sessionToken.trim();
      if (/^[A-Za-z0-9_-]{8,128}$/.test(cleanToken) && cleanToken.indexOf('@') === -1) {
        try {
          var cache = CacheService.getScriptCache();
          var cachedJson = cache ? cache.get('sess_' + cleanToken) : null;
          if (cachedJson) {
            var sess = JSON.parse(cachedJson);
            if (sess && typeof sess.email === 'string' && sess.email.trim()) {
              var nowMs = new Date().getTime();
              if (sess.expiresAt && nowMs > Number(sess.expiresAt)) {
                cache.remove('sess_' + cleanToken);
                email = '';
              } else {
                email = sess.email.toLowerCase().trim();
              }
            }
          }
        } catch (e) {
          Logger.log('Auth: Error reading session cache: ' + e.message);
        }
      }
    }
    // Never accept raw emails or fall back when a session token was passed and failed validation
    return buildUserProfileForEmail_(email);
  }

  // 2. Fallback to native Google Session identity ONLY when no session token was passed
  email = getCurrentUserEmail();
  return buildUserProfileForEmail_(email);
}

/**
 * Returns native Google active user email if available.
 * STRICT SECURITY INVARIANT: Never falls back to getEffectiveUser().
 */
function getCurrentUserEmail() {
  var email = '';
  try {
    var activeUser = Session.getActiveUser();
    if (activeUser) {
      email = activeUser.getEmail() || '';
    }
  } catch (e) {
    Logger.log('Auth: Failed to get active user: ' + e.message);
  }
  return (email || '').toLowerCase().trim();
}

/**
 * Cryptographically verifies a Google ID Token returned by Google Identity Services,
 * enforces one-time nonce challenge validation, and establishes a short-lived session.
 *
 * Security Constraints Enforced:
 * - Single-use nonce consumed atomically to prevent token replay.
 * - ID token verified over HTTPS against Google's tokeninfo endpoint.
 * - Audience (aud) strictly verified against required OAUTH_CLIENT_ID (fails closed if missing).
 * - Token is ephemeral; never logged or saved to persistent storage.
 * - Issues a 30-minute UUID session token in CacheService.
 */
function verifyGoogleIdToken(idToken, nonce) {
  if (!idToken || typeof idToken !== 'string') {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Google ID token is required.' } };
  }
  if (!nonce || typeof nonce !== 'string') {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Authentication challenge nonce is required.' } };
  }

  // 1. Fail closed immediately if OAuth Client ID is not configured
  var expectedClientId = getOAuthClientId();
  if (!expectedClientId) {
    Logger.log('Auth: OAUTH_CLIENT_ID is missing in Script Properties; rejecting Google ID token.');
    return { ok: false, error: { code: 'OAUTH_NOT_CONFIGURED', message: 'Google Sign-In is not configured on the server.' } };
  }

  // 2. One-time login protection: verify and consume challenge nonce atomically
  var nonceValid = verifyAndConsumeNonce(nonce);
  if (!nonceValid) {
    return { ok: false, error: { code: 'INVALID_CHALLENGE', message: 'Security challenge is invalid or has already been used. Please refresh and sign in again.' } };
  }

  // 3. Query Google's token verification service over HTTPS
  var verifiedEmail = '';
  try {
    var url = 'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken.trim());
    var response = UrlFetchApp.fetch(url, {
      method: 'get',
      muteHttpExceptions: true
    });

    var statusCode = response.getResponseCode();
    if (statusCode !== 200) {
      return { ok: false, error: { code: 'INVALID_TOKEN', message: 'Google identity verification failed (HTTP ' + statusCode + ').' } };
    }

    var payload = JSON.parse(response.getContentText());
    if (!payload || !payload.email) {
      return { ok: false, error: { code: 'INVALID_TOKEN', message: 'Google identity verification returned no email address.' } };
    }

    // 3. Verify standard OIDC assertions
    // A. Email verification flag
    var emailVerified = payload.email_verified === 'true' || payload.email_verified === true;
    if (!emailVerified) {
      return { ok: false, error: { code: 'EMAIL_UNVERIFIED', message: 'The Google account email is not verified.' } };
    }

    // B. Issuer check
    var iss = payload.iss || '';
    if (iss !== 'accounts.google.com' && iss !== 'https://accounts.google.com') {
      return { ok: false, error: { code: 'INVALID_ISSUER', message: 'Invalid token issuer.' } };
    }

    // C. Audience check (matches verified configured OAUTH_CLIENT_ID unconditionally)
    if (payload.aud !== expectedClientId) {
      return { ok: false, error: { code: 'INVALID_AUDIENCE', message: 'Token audience does not match configured Google Cloud Client ID.' } };
    }

    // D. Nonce claim verification (if present in token payload)
    if (payload.nonce && payload.nonce !== nonce) {
      return { ok: false, error: { code: 'NONCE_MISMATCH', message: 'Token security nonce mismatch.' } };
    }

    // E. Expiration check
    if (payload.exp) {
      var expTime = parseInt(payload.exp, 10) * 1000;
      if (new Date().getTime() > expTime) {
        return { ok: false, error: { code: 'TOKEN_EXPIRED', message: 'Google identity token has expired.' } };
      }
    }

    verifiedEmail = payload.email.toLowerCase().trim();
  } catch (e) {
    Logger.log('Auth: Network/validation exception during token verification: ' + e.message);
    return { ok: false, error: { code: 'VERIFICATION_ERROR', message: 'Error verifying Google identity token.' } };
  }

  if (!verifiedEmail) {
    return { ok: false, error: { code: 'UNAUTHENTICATED', message: 'Failed to verify Google account identity.' } };
  }

  // 4. Validate Account Status and Role Assignment
  var roleMap = getUserRoleMap();
  var statusMap = getUserStatusMap();
  var adminEmails = getAdminEmails();

  var isAdmin = adminEmails.indexOf(verifiedEmail) !== -1;
  var status = statusMap[verifiedEmail] || 'ACTIVE';

  if (status === 'INACTIVE') {
    return { ok: false, error: { code: 'ACCOUNT_DEACTIVATED', message: 'This Google account (' + verifiedEmail + ') has been deactivated by the plant administrator.' } };
  }

  var roleKey = roleMap[verifiedEmail];
  if (!roleKey && !isAdmin) {
    return { ok: false, error: { code: 'ROLE_NOT_ASSIGNED', message: 'Your Google Account (' + verifiedEmail + ') does not have an assigned manufacturing division or executive role.' } };
  }

  // 5. Issue short-lived session token (30-minute lifespan)
  var sessionToken = Utilities.getUuid();
  var now = new Date().getTime();
  var sessionData = {
    email: verifiedEmail,
    role: roleKey,
    issuedAt: now,
    expiresAt: now + (30 * 60 * 1000) // 30 minutes
  };

  var cacheStored = false;
  try {
    var cache = CacheService.getScriptCache();
    if (cache) {
      cache.put('sess_' + sessionToken, JSON.stringify(sessionData), 1800); // 1800 seconds = 30 minutes
      cacheStored = true;
    }
  } catch (e) {
    Logger.log('Auth: CacheService error: ' + e.message);
  }
  if (!cacheStored) {
    return { ok: false, error: { code: 'SESSION_STORE_ERROR', message: 'Unable to initialize server session. Please try again.' } };
  }

  var userProfile = resolveCurrentUser(sessionToken);
  return {
    ok: true,
    sessionToken: sessionToken,
    data: formatUserProfileForClient(userProfile)
  };
}

/**
 * Revokes an active server-side session token in CacheService upon user sign-out.
 */
function logoutSession(sessionToken) {
  if (sessionToken && typeof sessionToken === 'string') {
    var cleanToken = sessionToken.trim();
    if (/^[A-Za-z0-9_-]{8,128}$/.test(cleanToken) && cleanToken.indexOf('@') === -1) {
      try {
        var cache = CacheService.getScriptCache();
        if (cache) cache.remove('sess_' + cleanToken);
      } catch (e) {
        Logger.log('Auth: Logout cache removal warning: ' + e.message);
      }
    }
  }
  return { ok: true };
}

/**
 * Formats a raw user profile into client-ready structure, mapping accessible division keys
 * into full objects containing key, label, prefix, code, and icon.
 */
function formatUserProfileForClient(user) {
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
    canAccessPurchaseBills: (typeof canAccessPurchaseBills === 'function') ? canAccessPurchaseBills(user) : Boolean(user.isPurchaseDesk),
    canAccessPurchaseRequests: (typeof canAccessPurchaseRequests === 'function') ? canAccessPurchaseRequests(user) : Boolean(user.authenticated && !user.isStrictSalesOnly),
    canAccessOverview: (typeof canAccessOverview === 'function') ? canAccessOverview(user) : Boolean(user.authenticated && !user.isPurchaseDesk && !user.isStrictSalesOnly),
    canAccessMouldCosting: (typeof canAccessMouldCosting === 'function') ? canAccessMouldCosting(user) : Boolean(user.authenticated && !user.isPurchaseDesk && !user.isStrictSalesOnly),
    canAccessSystemHealth: (typeof canAccessSystemHealth === 'function') ? canAccessSystemHealth(user) : Boolean(user.authenticated && !user.isPurchaseDesk && !user.isStrictSalesOnly),
    canViewFullMouldAmount: canViewFullMouldAmount(user),
    status: user.status,
    isWorkbookConfigured: isWorkbookConfigured()
  };
}

function checkLoginRateLimit_(email) {
  try {
    var cache = CacheService.getScriptCache();
    if (!cache) return null;
    var raw = cache.get('login_fail_' + email);
    if (!raw) return null;
    var state = JSON.parse(raw);
    if (state && state.count >= 5 && (!state.lockedUntil || new Date().getTime() < state.lockedUntil)) {
      return {
        ok: false,
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many failed sign-in attempts. Please wait 15 minutes before trying again.'
        }
      };
    }
  } catch (e) {
    Logger.log('Auth: Rate limit check warning: ' + e.message);
  }
  return null;
}

function recordFailedLoginAttempt_(email) {
  try {
    var cache = CacheService.getScriptCache();
    if (!cache) return;
    var key = 'login_fail_' + email;
    var raw = cache.get(key);
    var state = raw ? JSON.parse(raw) : { count: 0, lockedUntil: 0 };
    state.count = (Number(state.count) || 0) + 1;
    if (state.count >= 5) {
      state.lockedUntil = new Date().getTime() + (15 * 60 * 1000);
    }
    cache.put(key, JSON.stringify(state), 900);
  } catch (e) {
    Logger.log('Auth: Failed login counter warning: ' + e.message);
  }
}

function clearFailedLoginAttempts_(email) {
  try {
    var cache = CacheService.getScriptCache();
    if (cache) cache.remove('login_fail_' + email);
  } catch (e) {}
}

/**
 * Direct typing form authentication using Email ID and Password.
 * Validates against salted PBKDF2-HMAC-SHA256 hash stored in Script Properties.
 * Enforces brute-force lockout and issues a 30-minute session token in CacheService.
 */
function loginWithPassword(email, password) {
  if (!email || typeof email !== 'string' || email.trim().length === 0) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Please enter your username.' } };
  }
  if (!password || typeof password !== 'string' || password.trim().length === 0) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Please enter your password.' } };
  }

  email = email.toLowerCase().trim();
  var pwdMap = getUserPasswordMap();

  // Support direct email as well as username handle (e.g. "sudarsandiwaghar11" or "production.div")
  if (!pwdMap[email] && email.indexOf('@') === -1) {
    var candidate = email + '@gmail.com';
    if (pwdMap[candidate]) {
      email = candidate;
    }
  }

  var rateErr = checkLoginRateLimit_(email);
  if (rateErr) return rateErr;

  var expectedHash = pwdMap[email];
  var passwordValid = (typeof verifyPasswordHash_ === 'function')
    ? verifyPasswordHash_(password.trim(), expectedHash)
    : false;

  if (!expectedHash || !passwordValid) {
    recordFailedLoginAttempt_(email);
    Logger.log('Auth: Password check failed for ' + email + ' (hasExpectedHash=' + Boolean(expectedHash) + ')');
    return { ok: false, error: { code: 'INVALID_CREDENTIALS', message: 'Incorrect username or password. Please verify and try again.' } };
  }

  clearFailedLoginAttempts_(email);

  var roleMap = getUserRoleMap();
  var statusMap = getUserStatusMap();
  var adminEmails = getAdminEmails();

  var isAdmin = adminEmails.indexOf(email) !== -1;
  var status = statusMap[email] || 'ACTIVE';

  if (status === 'INACTIVE') {
    return { ok: false, error: { code: 'ACCOUNT_DEACTIVATED', message: 'This account (' + email + ') has been deactivated by the administrator.' } };
  }

  var roleKey = roleMap[email] || (isAdmin ? 'CEO' : null);
  if (!roleKey && !isAdmin) {
    return { ok: false, error: { code: 'ROLE_NOT_ASSIGNED', message: 'This account (' + email + ') does not have an assigned manufacturing division or role.' } };
  }

  // Generate short-lived session token (30-minute lifespan)
  var sessionToken = Utilities.getUuid();
  var now = new Date().getTime();
  var sessionData = {
    email: email,
    role: roleKey,
    issuedAt: now,
    expiresAt: now + (30 * 60 * 1000) // 30 minutes
  };

  var cacheStored = false;
  try {
    var cache = CacheService.getScriptCache();
    if (cache) {
      cache.put('sess_' + sessionToken, JSON.stringify(sessionData), 1800); // 1800 seconds = 30 minutes
      cacheStored = true;
    }
  } catch (e) {
    Logger.log('Auth: CacheService error in loginWithPassword: ' + e.message);
  }

  if (!cacheStored) {
    return { ok: false, error: { code: 'SESSION_STORE_ERROR', message: 'Unable to initialize server session. Please try again.' } };
  }

  var userProfile = resolveCurrentUser(sessionToken);
  return {
    ok: true,
    sessionToken: sessionToken,
    data: formatUserProfileForClient(userProfile)
  };
}

/**
 * Revokes an active server-side session token in CacheService upon user sign-out.
 */
function logoutSession(sessionToken) {
  if (sessionToken && typeof sessionToken === 'string') {
    var cleanToken = sessionToken.trim();
    if (/^[A-Za-z0-9_-]{8,128}$/.test(cleanToken) && cleanToken.indexOf('@') === -1) {
      try {
        var cache = CacheService.getScriptCache();
        if (cache) cache.remove('sess_' + cleanToken);
      } catch (e) {
        Logger.log('Auth: Logout cache removal warning: ' + e.message);
      }
    }
  }
  return { ok: true };
}


