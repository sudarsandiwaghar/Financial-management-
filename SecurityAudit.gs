/**
 * ============================================================================
 * SecurityAudit.gs — Phase 2F Application-Level Security Audit & Alerting
 * Role-Based Manufacturing Reporting Website
 * ============================================================================
 *
 * SECURITY MODEL & STORAGE NOTICE:
 * - Sheet (`SECURITY_AUDIT_SPREADSHEET_ID` -> `Security_Audit_Log`) and Script
 *   Properties feeds (`SECURITY_AUDIT_FEED` / `SECURITY_ALERT_FEED`) provide
 *   application-level append-only audit tracking, NOT tamper-proof/WORM storage.
 * - True tamper-resistant immutability requires linking a GCP Cloud Logging
 *   sink (`KTPL_SEC_AUDIT` structured logs) and locking down the dedicated
 *   audit spreadsheet ACLs outside the operational workbooks.
 * - When `SECURITY_AUDIT_SPREADSHEET_ID` is NOT provisioned/configured, Sheet
 *   writes remain disabled cleanly (never auto-creating workbooks or mutating
 *   Script Properties).
 * - Zero secrets, passwords, hashes, salts, tokens, bank/UTR details, raw
 *   financial payloads, or attachment contents are ever logged.
 * - Audit/alert failures are isolated cleanly and never crash or block core
 *   authentication, authorization, or financial operations.
 */

var SECURITY_AUDIT_SHEET_NAME = 'Security_Audit_Log';
var SECURITY_AUDIT_HEADERS = [
  'Event_ID',
  'Timestamp',
  'Category',
  'Event_Type',
  'Severity',
  'Outcome',
  'Actor',
  'Actor_Role',
  'Division',
  'Target_Entity',
  'Resource_ID',
  'Summary',
  'Environment',
  'Safe_Meta_JSON'
];

var SECURITY_AUDIT_FEED_MAX_EVENTS = 30;
var SECURITY_ALERT_FEED_MAX_EVENTS = 20;
var SECURITY_FEED_MAX_BYTES = 7500;
var SECURITY_PROBE_ALERT_WINDOW_SEC = 300;
var SECURITY_PROBE_ALERT_THRESHOLD = 5;
var SECURITY_ALERT_DEDUP_SEC = 300;

var KTPL_SEC_SENSITIVE_KEY_RE = /(password|passwd|pwd|secret|token|session|hash|salt|pbkdf2|codeverifier|verifier|authcode|idtoken|jwt|cookie|apikey|api_key|credential|authorization|privatekey|base64|bank|utr|attachmentbytes|csvcontent|rawpayload)/i;

var _ktplSecAuditDepth = 0;

function scrubSecurityString_(val, maxLen) {
  if (val === null || val === undefined) return '';
  var s = String(val).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ');
  s = s.replace(/pbkdf2_sha256\$[^\s"',}]+/gi, '[REDACTED_HASH]');
  s = s.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*\b/g, '[REDACTED_JWT]');
  s = s.replace(/\bsess_[A-Za-z0-9_-]{8,}\b/gi, '[REDACTED_SESSION]');
  s = s.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[0-9a-f]{8}\b/gi, '[REDACTED_SESSION]');
  s = s.replace(/\bGOCSPX-[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_OAUTH_SECRET]');
  s = s.replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*\b/gi, 'Bearer [REDACTED]');
  s = s.replace(/https?:\/\/(?:drive|docs)\.google\.com\/[^\s"',}]+/gi, '[REDACTED_DRIVE_URL]');
  s = s.replace(/(password|secret|token|client_secret|code_verifier|id_token)\s*[:=]\s*[^\s,;}"']+/gi, '$1=[REDACTED]');
  var cap = maxLen || 240;
  return s.length > cap ? (s.slice(0, cap - 3) + '...') : s;
}

function sanitizeSecurityMeta_(obj, depth) {
  var d = depth || 0;
  if (d > 3 || obj === null || obj === undefined) return undefined;
  if (typeof obj === 'boolean' || typeof obj === 'number') {
    return (typeof obj === 'number' && !isFinite(obj)) ? null : obj;
  }
  if (typeof obj === 'string') {
    return scrubSecurityString_(obj, 160);
  }
  if (Array.isArray(obj)) {
    var arrOut = [];
    var arrLim = Math.min(obj.length, 10);
    for (var ai = 0; ai < arrLim; ai++) {
      var item = sanitizeSecurityMeta_(obj[ai], d + 1);
      if (item !== undefined) arrOut.push(item);
    }
    return arrOut;
  }
  if (typeof obj === 'object') {
    var out = {};
    var keys = Object.keys(obj);
    var keyLim = Math.min(keys.length, 16);
    for (var ki = 0; ki < keyLim; ki++) {
      var k = keys[ki];
      if (!k) continue;
      if (KTPL_SEC_SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
        continue;
      }
      var cleanVal = sanitizeSecurityMeta_(obj[k], d + 1);
      if (cleanVal !== undefined) out[k] = cleanVal;
    }
    return out;
  }
  return undefined;
}

/**
 * Masks unauthenticated/unknown email identifiers (preserving domain when formatted as email)
 * so login typos or credential stuffing inputs are not logged verbatim.
 */
function maskSecurityActorIdentifier_(rawIdentifier, isKnownOrAuthenticated) {
  var s = scrubSecurityString_(rawIdentifier, 160).toLowerCase().trim();
  if (!s) return 'anonymous';
  var atIdx = s.indexOf('@');
  if (atIdx === -1) {
    return 'unauthenticated_input';
  }
  var local = s.slice(0, atIdx);
  var domain = s.slice(atIdx + 1);
  if (isKnownOrAuthenticated === true) {
    return local + '@' + domain;
  }
  var prefix = local.length > 0 ? local.charAt(0) : '*';
  return prefix + '***@' + domain;
}

var _secAuditLockDepth = 0;

function hasActiveOuterScriptLockForAudit_() {
  return (
    _secAuditLockDepth > 0 ||
    (typeof _configScriptLockDepth === 'number' && _configScriptLockDepth > 0) ||
    (typeof _mouldScriptLockDepth === 'number' && _mouldScriptLockDepth > 0) ||
    (typeof projectCostingLockDepth_ === 'number' && projectCostingLockDepth_ > 0) ||
    (typeof _pbScriptLockDepth === 'number' && _pbScriptLockDepth > 0) ||
    (typeof _poScriptLockDepth === 'number' && _poScriptLockDepth > 0) ||
    (typeof _oauthTxLockDepth === 'number' && _oauthTxLockDepth > 0)
  );
}

function withSecurityAuditScriptLock_(fn) {
  if (hasActiveOuterScriptLockForAudit_() || typeof LockService === 'undefined' || !LockService || typeof LockService.getScriptLock !== 'function') {
    _secAuditLockDepth++;
    try {
      return { locked: true, value: fn() };
    } finally {
      _secAuditLockDepth--;
    }
  }
  var lock = null;
  var locked = false;
  try {
    lock = LockService.getScriptLock();
    if (!lock || typeof lock.tryLock !== 'function') {
      return { locked: false, error: 'Audit lock service unavailable' };
    }
    locked = Boolean(lock.tryLock(3000));
    if (!locked) {
      return { locked: false, error: 'Audit sheet lock busy' };
    }
    _secAuditLockDepth++;
    try {
      return { locked: true, value: fn() };
    } finally {
      _secAuditLockDepth--;
    }
  } catch (eLock) {
    return { locked: false, error: scrubSecurityString_(eLock && eLock.message, 120) };
  } finally {
    if (locked && lock) {
      try { lock.releaseLock(); } catch (eRelAud) {}
    }
  }
}

function getSecurityAuditSpreadsheetId_() {
  if (typeof getScriptProp_ !== 'function' || typeof PROP_KEYS === 'undefined') return '';
  var id = String(getScriptProp_(PROP_KEYS.SECURITY_AUDIT_SPREADSHEET_ID) || '').trim();
  if (!id) return '';
  if (typeof isValidDriveOrSheetId_ === 'function' && !isValidDriveOrSheetId_(id)) {
    return '';
  }
  var opIds = [
    getScriptProp_(PROP_KEYS.WORKBOOK_ID),
    getScriptProp_(PROP_KEYS.MOULD_WORKBOOK_ID),
    getScriptProp_(PROP_KEYS.BOM_COSTING_WORKBOOK_ID)
  ];
  for (var i = 0; i < opIds.length; i++) {
    if (opIds[i] && String(opIds[i]).trim() === id) {
      Logger.log('SecurityAudit: Refusing audit sheet write due to operational workbook ID collision.');
      return '';
    }
  }
  return id;
}

function readSecurityBoundedFeed_(propKey) {
  try {
    if (typeof getJsonProp_ === 'function') {
      var list = getJsonProp_(propKey, []);
      return Array.isArray(list) ? list : [];
    }
  } catch (e) {}
  return [];
}

function writeSecurityBoundedFeed_(propKey, list, maxItems) {
  if (!Array.isArray(list)) list = [];
  var trimmed = list.slice(0, maxItems || 30);
  var json = JSON.stringify(trimmed);
  while (json.length > SECURITY_FEED_MAX_BYTES && trimmed.length > 0) {
    trimmed.pop();
    json = JSON.stringify(trimmed);
  }
  try {
    PropertiesService.getScriptProperties().setProperty(propKey, json);
    return true;
  } catch (e) {
    return false;
  }
}

function appendSecurityEventToDedicatedSheet_(evt) {
  var sheetId = getSecurityAuditSpreadsheetId_();
  if (!sheetId) {
    return { configured: false, appended: false };
  }
  if (typeof SpreadsheetApp === 'undefined' || typeof SpreadsheetApp.openById !== 'function') {
    return { configured: true, appended: false, error: 'SpreadsheetApp unavailable' };
  }
  var lockRes = withSecurityAuditScriptLock_(function() {
    var ss = SpreadsheetApp.openById(sheetId);
    if (!ss) return { configured: true, appended: false, error: 'Audit workbook not returned' };
    var sh = ss.getSheetByName(SECURITY_AUDIT_SHEET_NAME);
    if (!sh) {
      sh = ss.insertSheet(SECURITY_AUDIT_SHEET_NAME);
      sh.appendRow(SECURITY_AUDIT_HEADERS.slice());
    } else if (sh.getLastRow() === 0) {
      sh.appendRow(SECURITY_AUDIT_HEADERS.slice());
    }
    var safeCell = (typeof sanitizeSpreadsheetCell_ === 'function')
      ? sanitizeSpreadsheetCell_
      : function(v) {
          if (v === null || v === undefined) return '';
          if (typeof v === 'number' || typeof v === 'boolean') return v;
          var st = String(v);
          return /^[\s]*[=+\-@\t\r]/.test(st) ? ("'" + st) : st;
        };
    var row = [
      evt.eventId,
      evt.timestamp,
      evt.category,
      evt.eventType,
      evt.severity,
      evt.outcome,
      evt.actor,
      evt.actorRole,
      evt.division,
      evt.targetEntity,
      evt.resourceId,
      evt.summary,
      evt.environment,
      JSON.stringify(evt.meta || {})
    ].map(safeCell);
    sh.appendRow(row);
    return { configured: true, appended: true };
  });
  if (!lockRes.locked) {
    return { configured: true, appended: false, error: lockRes.error || 'Audit sheet lock busy' };
  }
  return lockRes.value || { configured: true, appended: false };
}

function sendSecurityAlertEmailSafely_(alertRec) {
  var recipients = (typeof getAdminEmails_ === 'function') ? getAdminEmails_() : [];
  if (!recipients || recipients.length === 0) {
    return { status: 'NO_ADMIN_RECIPIENTS', sentCount: 0 };
  }
  if (typeof isExternalEmailsDisabled_ === 'function' && isExternalEmailsDisabled_()) {
    return { status: 'DISABLED_BY_ENVIRONMENT', sentCount: 0 };
  }
  var isStaging = (typeof isStagingSafeMode_ === 'function' && isStagingSafeMode_());
  var filtered = (typeof filterNotificationRecipients_ === 'function')
    ? filterNotificationRecipients_(recipients)
    : recipients;

  if (filtered.length === 0) {
    return {
      status: isStaging ? 'BLOCKED_BY_STAGING_SAFE_MODE' : 'NO_PERMITTED_RECIPIENTS',
      sentCount: 0
    };
  }
  if (typeof MailApp === 'undefined' || typeof MailApp.sendEmail !== 'function') {
    return { status: 'MAILAPP_UNAVAILABLE', sentCount: 0 };
  }

  var envPrefix = isStaging ? '[STAGING] ' : '';
  var subject = envPrefix + '[KTPL Security Alert][' + alertRec.severity + '] ' + alertRec.alertType;
  var body = [
    'KTPL Security Monitoring Alert (' + alertRec.environment + ')',
    'Alert ID: ' + alertRec.alertId,
    'Timestamp: ' + alertRec.timestamp,
    'Type: ' + alertRec.alertType,
    'Severity: ' + alertRec.severity,
    'Summary: ' + scrubSecurityString_(alertRec.summary, 300),
    'Actor: ' + scrubSecurityString_(alertRec.actor || 'system', 120),
    '',
    'This automated alert intentionally excludes secrets, tokens, hashes, and financial payloads.'
  ].join('\n');

  var sentCount = 0;
  for (var i = 0; i < filtered.length; i++) {
    try {
      MailApp.sendEmail({
        to: filtered[i],
        subject: subject,
        body: body
      });
      sentCount++;
    } catch (eMail) {}
  }
  return {
    status: sentCount > 0 ? 'SENT' : 'SEND_FAILED',
    sentCount: sentCount
  };
}

function recordSecurityAlert_(alertSpec) {
  try {
    alertSpec = alertSpec || {};
    var nowIso = new Date().toISOString();
    var envLabel = (typeof getEnvironmentLabel_ === 'function') ? getEnvironmentLabel_() : 'UNKNOWN';
    var dedupKey = scrubSecurityString_(alertSpec.dedupKey || '', 80);

    if (dedupKey && typeof CacheService !== 'undefined') {
      try {
        var cache = CacheService.getScriptCache();
        if (cache) {
          var ck = 'sec_alert_dedup_' + dedupKey.replace(/[^A-Za-z0-9_:-]/g, '_');
          if (cache.get(ck)) {
            return { ok: true, deduplicated: true };
          }
          cache.put(ck, nowIso, SECURITY_ALERT_DEDUP_SEC);
        }
      } catch (eCache) {}
    }

    var alertRec = {
      alertId: 'SECA-' + new Date().getTime() + '-' + Math.floor(Math.random() * 10000),
      timestamp: nowIso,
      alertType: scrubSecurityString_(alertSpec.alertType || 'SECURITY_ALERT', 60).toUpperCase(),
      severity: scrubSecurityString_(alertSpec.severity || 'HIGH', 20).toUpperCase(),
      actor: maskSecurityActorIdentifier_(alertSpec.actor || '', alertSpec.actorKnown === true),
      summary: scrubSecurityString_(alertSpec.summary || '', 260),
      environment: scrubSecurityString_(envLabel, 40),
      meta: sanitizeSecurityMeta_(alertSpec.meta || {}) || {}
    };

    var emailRes = (alertRec.severity === 'HIGH' || alertRec.severity === 'CRITICAL')
      ? sendSecurityAlertEmailSafely_(alertRec)
      : { status: 'IN_APP_ONLY', sentCount: 0 };
    alertRec.emailStatus = emailRes.status;
    alertRec.emailsSentCount = emailRes.sentCount;

    if (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.SECURITY_ALERT_FEED) {
      withSecurityAuditScriptLock_(function() {
        var alerts = readSecurityBoundedFeed_(PROP_KEYS.SECURITY_ALERT_FEED);
        alerts.unshift(alertRec);
        writeSecurityBoundedFeed_(PROP_KEYS.SECURITY_ALERT_FEED, alerts, SECURITY_ALERT_FEED_MAX_EVENTS);
      });
    }

    Logger.log('KTPL_SEC_ALERT ' + JSON.stringify(alertRec));
    return { ok: true, deduplicated: false, alert: alertRec };
  } catch (e) {
    return { ok: false };
  }
}

function evaluateSecurityAlertTriggers_(evt) {
  try {
    if (!evt || evt.category === 'SECURITY_ALERT') return;
    var et = evt.eventType;

    if (et === 'ACCOUNT_LOCKED') {
      recordSecurityAlert_({
        alertType: 'ACCOUNT_LOCKED',
        severity: 'HIGH',
        actor: evt.actor,
        actorKnown: evt.meta && evt.meta.knownAccount === true,
        summary: 'Account temporarily locked after repeated failed login attempts (' + evt.actor + ').',
        dedupKey: 'LOCK_' + evt.actor,
        meta: { eventId: evt.eventId }
      });
      return;
    }

    if (et === 'PASSWORD_SPRAY_BURST') {
      recordSecurityAlert_({
        alertType: 'LOGIN_SPRAY_BURST',
        severity: 'CRITICAL',
        actor: 'system',
        actorKnown: true,
        summary: evt.summary || 'Elevated failed-login burst detected across accounts.',
        dedupKey: 'SPRAY_BURST',
        meta: { eventId: evt.eventId }
      });
      return;
    }

    if (evt.outcome === 'DENIED' && (evt.category === 'RBAC' || et === 'TAMPERING_REJECTED' || et === 'ATTACHMENT_ACCESS_DENIED')) {
      var hitCount = 1;
      try {
        withSecurityAuditScriptLock_(function() {
          if (typeof CacheService !== 'undefined') {
            var cache = CacheService.getScriptCache();
            if (cache) {
              var ck = 'sec_probe_cnt';
              var raw = cache.get(ck);
              var st = raw ? JSON.parse(raw) : null;
              var nowMs = new Date().getTime();
              if (!st || !st.windowStart || (nowMs - st.windowStart) > (SECURITY_PROBE_ALERT_WINDOW_SEC * 1000)) {
                st = { windowStart: nowMs, count: 0 };
              }
              st.count += 1;
              hitCount = st.count;
              cache.put(ck, JSON.stringify(st), SECURITY_PROBE_ALERT_WINDOW_SEC);
            }
          }
        });
      } catch (eProbe) {}

      if (hitCount >= SECURITY_PROBE_ALERT_THRESHOLD || et === 'TAMPERING_REJECTED') {
        recordSecurityAlert_({
          alertType: et === 'TAMPERING_REJECTED' ? 'TAMPERING_ATTEMPT' : 'REPEATED_UNAUTHORIZED_ACCESS',
          severity: 'HIGH',
          actor: evt.actor,
          actorKnown: evt.actor !== 'anonymous' && evt.actor.indexOf('***@') === -1,
          summary: et === 'TAMPERING_REJECTED'
            ? ('Blocked tampering probe on ' + evt.targetEntity + ' by ' + evt.actor + '.')
            : ('Detected ' + hitCount + ' authorization denials within ' + SECURITY_PROBE_ALERT_WINDOW_SEC + 's (latest: ' + evt.actor + ' -> ' + evt.targetEntity + ').'),
          dedupKey: et === 'TAMPERING_REJECTED' ? ('TAMP_' + evt.actor) : 'PROBE_BURST',
          meta: { eventId: evt.eventId, count: hitCount, eventType: et }
        });
      }
      return;
    }

    if (evt.category === 'ADMIN' && (
      et === 'USER_ASSIGNMENT_SAVED' ||
      et === 'USER_ASSIGNMENT_DELETED' ||
      et === 'PASSWORD_RESET_BY_ADMIN' ||
      et === 'PURCHASE_POLICY_UPDATED' ||
      et === 'PROJECT_DELETED' ||
      et === 'PURCHASE_REQUEST_DELETED' ||
      et === 'MOULD_EMAIL_RECIPIENTS_UPDATED' ||
      et === 'BOM_WORKBOOK_MIGRATED_3283' ||
      et === 'ALERT_HISTORY_CLEARED'
    )) {
      recordSecurityAlert_({
        alertType: et,
        severity: 'HIGH',
        actor: evt.actor,
        actorKnown: true,
        summary: evt.summary,
        dedupKey: et + '_' + (evt.resourceId || evt.eventId),
        meta: { eventId: evt.eventId, targetEntity: evt.targetEntity, resourceId: evt.resourceId }
      });
    }
  } catch (eEval) {}
}

/**
 * Records a sanitized application-level security audit event across structured logs,
 * bounded Script Properties feed, and (when explicitly configured) dedicated Audit Sheet.
 * Never throws; never writes to operational workbooks or creates new Sheets/Properties.
 */
function recordSecurityEvent_(spec) {
  if (_ktplSecAuditDepth > 0) return { ok: false, skippedReentrant: true };
  _ktplSecAuditDepth++;
  try {
    spec = spec || {};
    var nowIso = new Date().toISOString();
    var envLabel = (typeof getEnvironmentLabel_ === 'function') ? getEnvironmentLabel_() : 'UNKNOWN';
    var actorKnown = (spec.actorKnown !== undefined) ? Boolean(spec.actorKnown) : true;
    var evt = {
      eventId: 'SECE-' + new Date().getTime() + '-' + Math.floor(Math.random() * 10000),
      timestamp: nowIso,
      category: scrubSecurityString_(spec.category || 'GENERAL', 32).toUpperCase(),
      eventType: scrubSecurityString_(spec.eventType || 'SECURITY_EVENT', 64).toUpperCase(),
      severity: scrubSecurityString_(spec.severity || 'INFO', 16).toUpperCase(),
      outcome: scrubSecurityString_(spec.outcome || 'SUCCESS', 24).toUpperCase(),
      actor: maskSecurityActorIdentifier_(spec.actor || '', actorKnown),
      actorRole: scrubSecurityString_(spec.actorRole || '', 32),
      division: scrubSecurityString_(spec.division || '', 32),
      targetEntity: scrubSecurityString_(spec.targetEntity || '', 64),
      resourceId: scrubSecurityString_(spec.resourceId || '', 80),
      summary: scrubSecurityString_(spec.summary || '', 240),
      environment: scrubSecurityString_(envLabel, 40),
      meta: sanitizeSecurityMeta_(spec.meta || {}) || {}
    };

    var propSaved = false;
    if (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.SECURITY_AUDIT_FEED) {
      var propLockRes = withSecurityAuditScriptLock_(function() {
        var feed = readSecurityBoundedFeed_(PROP_KEYS.SECURITY_AUDIT_FEED);
        feed.unshift(evt);
        return writeSecurityBoundedFeed_(PROP_KEYS.SECURITY_AUDIT_FEED, feed, SECURITY_AUDIT_FEED_MAX_EVENTS);
      });
      propSaved = Boolean(propLockRes && propLockRes.locked && propLockRes.value);
    }

    var sheetRes = appendSecurityEventToDedicatedSheet_(evt);
    if (sheetRes && sheetRes.configured && !sheetRes.appended && sheetRes.error) {
      try {
        if (typeof console !== 'undefined' && typeof console.warn === 'function') {
          console.warn('SecurityAudit: Audit Sheet append skipped (' + scrubSecurityString_(sheetRes.error, 100) + ')');
        }
      } catch (eWarnSh) {}
    }

    try {
      var logLine = 'KTPL_SEC_AUDIT ' + JSON.stringify(evt);
      if (typeof console !== 'undefined' && typeof console.warn === 'function' &&
          (evt.severity === 'HIGH' || evt.severity === 'CRITICAL' || evt.outcome === 'DENIED')) {
        console.warn(logLine);
      } else {
        Logger.log(logLine);
      }
    } catch (eLog) {}

    evaluateSecurityAlertTriggers_(evt);

    return {
      ok: true,
      eventId: evt.eventId,
      propSaved: propSaved,
      sheetSinkConfigured: Boolean(sheetRes.configured),
      sheetAppended: Boolean(sheetRes.appended)
    };
  } catch (e) {
    return { ok: false };
  } finally {
    _ktplSecAuditDepth--;
  }
}

function getSecurityAuditLogForUser_(userProfile, filters) {
  var adminErr = enforceSuperAdmin_(userProfile);
  if (adminErr) return adminErr;
  filters = filters || {};
  var limit = Math.min(Math.max(parseInt(filters.limit, 10) || 30, 1), 100);
  var catFilter = filters.category ? String(filters.category).trim().toUpperCase() : '';
  var feed = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.SECURITY_AUDIT_FEED)
    ? readSecurityBoundedFeed_(PROP_KEYS.SECURITY_AUDIT_FEED)
    : [];
  if (catFilter) {
    feed = feed.filter(function(ev) { return ev && ev.category === catFilter; });
  }
  return {
    ok: true,
    data: {
      events: feed.slice(0, limit),
      totalBuffered: feed.length,
      sheetSinkConfigured: Boolean(getSecurityAuditSpreadsheetId_()),
      storageNote: 'Application-level append-only feed; connect dedicated SECURITY_AUDIT_SPREADSHEET_ID and GCP Cloud Logging sink for immutable archival.'
    }
  };
}

function getSecurityAlertsForUser_(userProfile, filters) {
  var adminErr = enforceSuperAdmin_(userProfile);
  if (adminErr) return adminErr;
  filters = filters || {};
  var limit = Math.min(Math.max(parseInt(filters.limit, 10) || 20, 1), 50);
  var alerts = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.SECURITY_ALERT_FEED)
    ? readSecurityBoundedFeed_(PROP_KEYS.SECURITY_ALERT_FEED)
    : [];
  return {
    ok: true,
    data: {
      alerts: alerts.slice(0, limit),
      totalBuffered: alerts.length
    }
  };
}
