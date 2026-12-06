/**
 * ============================================================================
 * Config.gs — Central Configuration & Registry
 * Role-Based Manufacturing Reporting Website
 * ============================================================================
 *
 * Centralizes all system constants, role hierarchies, division definitions,
 * sheet prefix rules, and helpers for reading Script Properties.
 *
 * SCRIPT PROPERTIES REQUIRED IN APPS SCRIPT:
 *   - WORKBOOK_ID: ID of the converted Google Sheets workbook in Google Drive.
 *   - USER_ROLE_MAP: JSON string mapping emails to roles, e.g.:
 *       {"sudarsandiwaghar11@gmail.com":"CEO"}
 *   - USER_DIVISION_MAP: JSON string mapping Dept Head emails to divisions, e.g.:
 *       {"production.head@company.com":"PRODUCTION"}
 *   - COO_RESTRICTED_DIVISIONS: (Optional) Comma-separated division keys restricted for COO.
 *   - ADMIN_EMAILS: (Optional) Comma-separated admin email addresses.
 */

// ─── 1. Division Registry ──────────────────────────────────────────────────

var DIVISIONS = {
  PRODUCTION:   { prefix: 'PM_',   label: '1. Production / Manufacturing',                     code: 'PM',   icon: '' },
  QAQC:         { prefix: 'QAQC_', label: '2. Quality Assurance and Quality Control (QA/QC)',   code: 'QAQC', icon: '' },
  MAINTENANCE:  { prefix: 'ME_',   label: '3. Maintenance and Engineering',                    code: 'ME',   icon: '' },
  SUPPLY_CHAIN: { prefix: 'SCPS_', label: '4. Supply Chain, Procurement and Stores',           code: 'SCPS', icon: '' },
  RND:          { prefix: 'RDPD_', label: '5. Research and Development (R&D) / Product Design', code: 'RDPD', icon: '' },
  HSE:          { prefix: 'HSE_',  label: '6. Health, Safety and Environment (HSE)',           code: 'HSE',  icon: '' },
  FINANCE:      { prefix: 'FA_',   label: '7. Finance and Accounts',                           code: 'FA',   icon: '' },
  HR:           { prefix: 'HRA_',  label: '8. Human Resources (HR) and Administration',         code: 'HRA',  icon: '' },
  LOGISTICS:    { prefix: 'LDD_',  label: '9. Logistics, Dispatch and Distribution',           code: 'LDD',  icon: '' },
  SALES:        { prefix: 'SMCR_', label: '10. Sales, Marketing and Customer Relations',         code: 'SMCR', icon: '' },
  IT:           { prefix: 'ITA_',  label: '11. Information Technology (IT) and Automation',     code: 'ITA',  icon: '' }
};

// ─── 2. Role Hierarchy & Labels ─────────────────────────────────────────────

var ROLES = {
  BOARD:           { tier: 4, label: 'Board of Directors / Owner' },
  CEO:             { tier: 3, label: 'CEO / Managing Director' },
  COO:             { tier: 2, label: 'COO / Plant Head / General Manager' },
  DEPARTMENT_HEAD: { tier: 1, label: 'Department Director / Head' }
};

// ─── 3. Access Policy Configuration ─────────────────────────────────────────

var ACCESS_POLICY = {
  ALL_DIVISIONS_ROLES: ['BOARD', 'CEO', 'COO'], // COO subject to restrictions
  SINGLE_DIVISION_ROLES: ['DEPARTMENT_HEAD']
};

// ─── 4. Query & Pagination Bounds ───────────────────────────────────────────

var PAGINATION = {
  DEFAULT_PAGE_SIZE: 50,
  MAX_PAGE_SIZE: 500,
  MIN_PAGE_SIZE: 1
};

// ─── 5. Cache TTL (Seconds) ─────────────────────────────────────────────────

var CACHE_TTL = {
  SHEET_METADATA: 300,  // 5 minutes (sheet names, column headers)
  USER_PROFILE: 60      // 1 minute (identity & role cache)
};

// ─── 6. Script Property Key Constants ───────────────────────────────────────

var PROP_KEYS = {
  WORKBOOK_ID:              'WORKBOOK_ID',
  MOULD_WORKBOOK_ID:        'MOULD_WORKBOOK_ID',
  USER_ROLE_MAP:            'USER_ROLE_MAP',
  USER_DIVISION_MAP:        'USER_DIVISION_MAP',
  USER_STATUS_MAP:          'USER_STATUS_MAP',
  USER_PASSWORD_MAP:        'USER_PASSWORD_MAP',
  COO_RESTRICTED_DIVISIONS: 'COO_RESTRICTED_DIVISIONS',
  ADMIN_EMAILS:             'ADMIN_EMAILS',
  PURCHASE_DESK_EMAILS:     'PURCHASE_DESK_EMAILS',
  STRICT_SALES_EMAILS:      'STRICT_SALES_EMAILS',
  KTPL_ACCOUNTS_SEED_VERSION: 'KTPL_ACCOUNTS_SEED_VERSION',
  OAUTH_CLIENT_ID:          'OAUTH_CLIENT_ID',
  // SMS Alert & Utilization Configuration Keys
  SMS_PROVIDER:             'SMS_PROVIDER',             // 'SIMULATED' (In-website dry run)
  DEPARTMENT_SMS_RECIPIENTS:'DEPARTMENT_SMS_RECIPIENTS',// JSON mapping of non-Finance dept contacts
  SENT_UTILIZATION_ALERTS:  'SENT_UTILIZATION_ALERTS',  // Bounded persistent sent-alert history
  IN_APP_ALERT_EVENTS:      'IN_APP_ALERT_EVENTS',      // Bounded persistent in-app alert events
  // Mould Cost Tracking & Operational Budget Alert Keys
  MOULD_PO_ENTRIES:         'MOULD_PO_ENTRIES',         // Portal-submitted PO / ECN / Actual entries
  MOULD_ALERT_HISTORY:      'MOULD_ALERT_HISTORY',      // Deduplicated mould threshold email alert map
  MOULD_IN_APP_ALERTS:      'MOULD_IN_APP_ALERTS',      // Persistent mould threshold alert feed
  MOULD_EMAIL_RECIPIENTS:   'MOULD_EMAIL_RECIPIENTS',   // Finance/Admin & operational email recipients
  // Real Project Costing Stores (Two-way synced with Projects_Master & Project_Cost_Entries sheets)
  PROJECTS_MASTER_STORE:    'PROJECTS_MASTER_STORE',    // Real projects entered via Dashboard / Sheet
  PROJECT_COST_ENTRIES_STORE:'PROJECT_COST_ENTRIES_STORE', // Project PO / Actual / ECN entries
  PROJECT_ALERT_HISTORY:    'PROJECT_ALERT_HISTORY',    // Deduplicated per-project threshold alerts
  PROJECT_IN_APP_ALERTS:    'PROJECT_IN_APP_ALERTS',    // Persistent project alert feed
  PROJECT_DELETED_IDS:      'PROJECT_DELETED_IDS',      // Deleted project IDs (prevents re-sync from untouched Customer_POs)
  // Purchase Bills, Purchase Requests, Payments, Policy & Audit Stores
  PURCHASE_BILLS_STORE:     'PURCHASE_BILLS_STORE',     // Finance Purchase Bills ledger
  PURCHASE_REQUESTS_STORE:  'PURCHASE_REQUESTS_STORE',  // Department & Finance Purchase Requests
  PURCHASE_PAYMENTS_STORE:  'PURCHASE_PAYMENTS_STORE',  // Bill settlement / credit-transfer payment records
  PURCHASE_AUDIT_LOG_STORE: 'PURCHASE_AUDIT_LOG_STORE', // Immutable lifecycle audit trail
  PURCHASE_POLICY_CONFIG:   'PURCHASE_POLICY_CONFIG',   // Porter 15-day payment cycle & due-window policy
  PURCHASE_DEMO_OVERRIDES:  'PURCHASE_DEMO_OVERRIDES',  // Non-production OCR review notes on Demo sample bundles
  SALES_PROJECT_TRACKER_STORE: 'SALES_PROJECT_TRACKER_STORE' // Sales Division 15-attribute Project Tracker store
};

// ─── 6b. Finance Order Utilization & Alert Thresholds ────────────────────────

var UTILIZATION_ALERT_THRESHOLDS = [20, 40, 60, 80, 90, 95];
var FINANCIAL_STOP_THRESHOLD = 95;

// ─── 6c. Mould Costing Operational Budget & Alert Thresholds ─────────────────

var MOULD_OPERATIONAL_BUDGET_RATIO = 0.40; // Operational budget = 40% of Finance/Admin full amount
var MOULD_ALERT_THRESHOLDS = [20, 40, 60, 80, 90, 92, 94];
var MOULD_HARD_STOP_THRESHOLD = 95;

/**
 * The 10 manufacturing departments receiving utilization alerts (excluding Finance).
 */
var MANUFACTURING_SMS_DEPARTMENTS = [
  'PRODUCTION',
  'QAQC',
  'MAINTENANCE',
  'SUPPLY_CHAIN',
  'RND',
  'HSE',
  'HR',
  'LOGISTICS',
  'SALES',
  'IT'
];

var DEFAULT_ADMIN_EMAILS = [
  'sudarsandiwaghar11@gmail.com',
  'finance.ktpl@karthigeya.com',
  'arasu.t@karthigeya.com',
  'parthasarathy.g@karthigeya.com',
  'sivashankarg@karthigeya.com'
];

var DEFAULT_PURCHASE_DESK_EMAILS = [
  'purchase@karthigeya.com'
];

var DEFAULT_STRICT_SALES_EMAILS = [
  'sales@karthigeya.com'
];

/**
 * Verified default seed assignments for automotive mould plant divisions.
 * Preserved in Script Properties for server-side RBAC enforcement.
 */
var DEFAULT_INITIAL_ASSIGNMENTS = {
  'production.div@gmail.com': { role: 'DEPARTMENT_HEAD', division: 'PRODUCTION', status: 'ACTIVE' },
  'qa.qc.div@gmail.com': { role: 'DEPARTMENT_HEAD', division: 'QAQC', status: 'ACTIVE' },
  'maintenance.engineering.div@gmail.com': { role: 'DEPARTMENT_HEAD', division: 'MAINTENANCE', status: 'ACTIVE' },
  'supplychain.stores.div@gmail.com': { role: 'DEPARTMENT_HEAD', division: 'SUPPLY_CHAIN', status: 'ACTIVE' },
  'rnd.div@gmail.com': { role: 'DEPARTMENT_HEAD', division: 'RND', status: 'ACTIVE' },
  'hse.div@gmail.com': { role: 'DEPARTMENT_HEAD', division: 'HSE', status: 'ACTIVE' },
  'finance.accounts.div@gmail.com': { role: 'DEPARTMENT_HEAD', division: 'FINANCE', status: 'ACTIVE' },
  'hr.admin.div@gmail.com': { role: 'DEPARTMENT_HEAD', division: 'HR', status: 'ACTIVE' },
  'logistics.dispatch.div@gmail.com': { role: 'DEPARTMENT_HEAD', division: 'LOGISTICS', status: 'ACTIVE' },
  'sales.marketing.div@gmail.com': { role: 'DEPARTMENT_HEAD', division: 'SALES', status: 'ACTIVE' },
  'it.automation.div@gmail.com': { role: 'DEPARTMENT_HEAD', division: 'IT', status: 'ACTIVE' },
  'sudarsandiwaghar11@gmail.com': { role: 'CEO', division: null, status: 'ACTIVE' },
  'finance.ktpl@karthigeya.com': { role: 'CEO', division: null, status: 'ACTIVE' },
  'arasu.t@karthigeya.com': { role: 'CEO', division: null, status: 'ACTIVE' },
  'parthasarathy.g@karthigeya.com': { role: 'CEO', division: null, status: 'ACTIVE' },
  'sivashankarg@karthigeya.com': { role: 'CEO', division: null, status: 'ACTIVE' },
  'sales@karthigeya.com': { role: 'DEPARTMENT_HEAD', division: 'SALES', status: 'ACTIVE' },
  'purchase@karthigeya.com': { role: 'DEPARTMENT_HEAD', division: 'SUPPLY_CHAIN', status: 'ACTIVE' }
};

/**
 * Password Hashing & Verification (RFC 8018 PBKDF2-HMAC-SHA256)
 *
 * SECURITY POLICY & STAGING VALIDATION REQUIRED:
 * - No plaintext default passwords or runtime password auto-seeding exist in source code.
 * - Passwords are salted (16 random bytes) and stretched with PBKDF2-HMAC-SHA256 using
 *   Apps Script's built-in Utilities.computeHmacSha256Signature primitive.
 * - IMPORTANT: PASSWORD_HASH_ITERATIONS = 2000 is an unbenchmarked interim baseline,
 *   well below OWASP's PBKDF2-HMAC-SHA256 guidance (600,000 iterations for native runtimes).
 *   Because Apps Script executes Utilities.computeHmacSha256Signature across the V8-to-Java
 *   bridge rather than native C, 2000 iterations is NOT validated as production-ready.
 *   Before enabling password-based login in production, benchmark iteration latency and
 *   execution quotas in an Apps Script staging environment, raise iterations to a justified
 *   target, or disable password login entirely in favor of Google OAuth (verifyGoogleIdToken).
 * - Authentication credentials live strictly in Script Properties (USER_PASSWORD_MAP)
 *   or are verified via Google OAuth ID tokens (verifyGoogleIdToken).
 */

var PASSWORD_HASH_ITERATIONS = 2000;

function utf8ToSignedBytes_(str) {
  var utf8 = unescape(encodeURIComponent(String(str || '')));
  var bytes = new Array(utf8.length);
  for (var i = 0; i < utf8.length; i++) {
    var code = utf8.charCodeAt(i) & 0xff;
    bytes[i] = code > 127 ? code - 256 : code;
  }
  return bytes;
}

function bytesToHex_(bytes) {
  var hex = '';
  for (var i = 0; i < bytes.length; i++) {
    var b = bytes[i];
    if (b < 0) b += 256;
    var byteHex = b.toString(16);
    if (byteHex.length === 1) byteHex = '0' + byteHex;
    hex += byteHex;
  }
  return hex;
}

function hexToSignedBytes_(hex) {
  var clean = String(hex || '').trim();
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) return null;
  var out = new Array(clean.length / 2);
  for (var i = 0; i < out.length; i++) {
    var b = parseInt(clean.substr(i * 2, 2), 16);
    out[i] = b > 127 ? b - 256 : b;
  }
  return out;
}

function generateRandomSaltHex_() {
  var entropy = Utilities.getUuid() + ':' + new Date().getTime() + ':' + Math.random();
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, entropy, Utilities.Charset.UTF_8);
  return bytesToHex_(digest).substring(0, 32); // 16 random bytes (128-bit salt)
}

function derivePbkdf2Sha256_(password, saltBytes, iterations) {
  var pwdBytes = utf8ToSignedBytes_(password);
  var blockInput = saltBytes.slice();
  blockInput.push(0, 0, 0, 1); // INT_32_BE(1)
  var u = Utilities.computeHmacSha256Signature(blockInput, pwdBytes);
  var t = u.slice();
  for (var iter = 2; iter <= iterations; iter++) {
    u = Utilities.computeHmacSha256Signature(u, pwdBytes);
    for (var j = 0; j < t.length; j++) {
      var tb = t[j] < 0 ? t[j] + 256 : t[j];
      var ub = u[j] < 0 ? u[j] + 256 : u[j];
      var x = tb ^ ub;
      t[j] = x > 127 ? x - 256 : x;
    }
  }
  return bytesToHex_(t);
}

function constantTimeEqual_(a, b) {
  var sa = String(a || '');
  var sb = String(b || '');
  var diff = sa.length ^ sb.length;
  var maxLen = Math.max(sa.length, sb.length);
  for (var i = 0; i < maxLen; i++) {
    var ca = i < sa.length ? sa.charCodeAt(i) : 0;
    var cb = i < sb.length ? sb.charCodeAt(i) : 0;
    diff |= (ca ^ cb);
  }
  return diff === 0;
}

/**
 * Computes a salted PBKDF2-HMAC-SHA256 credential string:
 *   pbkdf2_sha256$<iterations>$<saltHex>$<derivedHex>
 */
function hashPassword(password, optionalSaltHex, optionalIterations) {
  if (!password || typeof password !== 'string') return '';
  var saltHex = (optionalSaltHex && /^[0-9a-fA-F]{16,64}$/.test(String(optionalSaltHex)))
    ? String(optionalSaltHex).toLowerCase()
    : generateRandomSaltHex_();
  var saltBytes = hexToSignedBytes_(saltHex);
  var iterations = (optionalIterations && Number(optionalIterations) >= 1000)
    ? Math.floor(Number(optionalIterations))
    : PASSWORD_HASH_ITERATIONS;
  var derivedHex = derivePbkdf2Sha256_(password, saltBytes, iterations);
  return 'pbkdf2_sha256$' + iterations + '$' + saltHex + '$' + derivedHex;
}

/**
 * Verifies a plaintext password against a stored salted PBKDF2-HMAC-SHA256 hash.
 * Legacy unsalted hashes are rejected so rotated/re-provisioned credentials are required.
 * Upper bound (100000) is an interim verifier guard; adjust after Apps Script staging benchmarks.
 */
function verifyPasswordHash_(password, storedHash) {
  if (!password || typeof password !== 'string') return false;
  if (!storedHash || typeof storedHash !== 'string') return false;
  var parts = storedHash.trim().split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  var iterations = parseInt(parts[1], 10);
  var saltHex = parts[2];
  var expectedHex = parts[3];
  if (!isFinite(iterations) || iterations < 1000 || iterations > 100000) return false;
  var saltBytes = hexToSignedBytes_(saltHex);
  if (!saltBytes || !/^[0-9a-fA-F]{64}$/.test(expectedHex)) return false;
  var actualHex = derivePbkdf2Sha256_(password, saltBytes, iterations);
  return constantTimeEqual_(actualHex, expectedHex.toLowerCase());
}

/**
 * Reads stored password hashes ONLY from Script Properties (no hardcoded defaults or runtime seeding).
 */
function getUserPasswordMap() {
  return normalizeEmailKeyMap_(getJsonProp(PROP_KEYS.USER_PASSWORD_MAP, null));
}

/**
 * Neutralizes spreadsheet formula injection (DDE / Excel / Sheets formulas) on text values
 * beginning with =, +, -, @, tab, or CR (including after leading whitespace) while preserving
 * numeric and boolean primitives.
 */
function sanitizeSpreadsheetCell_(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number' || typeof val === 'boolean' || val instanceof Date) return val;
  var s = String(val);
  if (/^[\s]*[=+\-@\t\r]/.test(s)) {
    return "'" + s;
  }
  return s;
}

/**
 * Escapes and formula-neutralizes a single CSV cell value per RFC 4180 + OWASP CSV injection rules.
 */
function escapeCsvCell_(val) {
  var safe = sanitizeSpreadsheetCell_(val);
  if (safe instanceof Date) safe = safe.toISOString();
  var s = String(safe);
  if (s.indexOf(',') !== -1 || s.indexOf('"') !== -1 || s.indexOf('\n') !== -1 || s.indexOf('\r') !== -1) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

// ─── 8. Script Property Accessors ───────────────────────────────────────────

function getScriptProp(key) {
  try {
    return PropertiesService.getScriptProperties().getProperty(key);
  } catch (e) {
    Logger.log('Config: Error reading script property "' + key + '": ' + e.message);
    return null;
  }
}

function getJsonProp(key, fallback) {
  var raw = getScriptProp(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch (e) {
    Logger.log('Config: Failed to parse JSON for property "' + key + '": ' + e.message);
    return fallback;
  }
}

function getWorkbookId() {
  var prop = getScriptProp(PROP_KEYS.WORKBOOK_ID);
  return (prop && prop.trim().length > 0) ? prop.trim() : '1pPHWnZLLndcGqFsA3bkf-scJ1CACS5OIp9B_Qx2bvvI';
}

function normalizeEmailKeyMap_(rawMap) {
  var out = {};
  if (!rawMap || typeof rawMap !== 'object') return out;
  for (var em in rawMap) {
    if (!rawMap.hasOwnProperty(em)) continue;
    var norm = String(em || '').toLowerCase().trim();
    if (!norm) continue;
    // Prefer exact lowercase value if both existed; otherwise take the stored value
    if (!out.hasOwnProperty(norm) || em === norm) {
      out[norm] = rawMap[em];
    }
  }
  return out;
}

function normalizeEmailListDedup_(rawList, defaultsList) {
  var out = [];
  var seen = {};
  var pushEmail = function(val) {
    var s = String(val || '').toLowerCase().trim();
    if (s && !seen[s]) {
      seen[s] = true;
      out.push(s);
    }
  };
  if (Array.isArray(rawList)) {
    for (var i = 0; i < rawList.length; i++) pushEmail(rawList[i]);
  }
  if (Array.isArray(defaultsList)) {
    for (var j = 0; j < defaultsList.length; j++) pushEmail(defaultsList[j]);
  }
  return out;
}

function getUserRoleMap() {
  var map = normalizeEmailKeyMap_(getJsonProp(PROP_KEYS.USER_ROLE_MAP, null));
  for (var em in DEFAULT_INITIAL_ASSIGNMENTS) {
    if (!map.hasOwnProperty(em)) {
      map[em] = DEFAULT_INITIAL_ASSIGNMENTS[em].role;
    }
  }
  for (var i = 0; i < DEFAULT_ADMIN_EMAILS.length; i++) {
    var adm = DEFAULT_ADMIN_EMAILS[i];
    if (!map[adm]) {
      map[adm] = 'CEO';
    }
  }
  return map;
}

function getUserDivisionMap() {
  var map = normalizeEmailKeyMap_(getJsonProp(PROP_KEYS.USER_DIVISION_MAP, null));
  for (var em in DEFAULT_INITIAL_ASSIGNMENTS) {
    if (!map.hasOwnProperty(em) && DEFAULT_INITIAL_ASSIGNMENTS[em].division) {
      map[em] = DEFAULT_INITIAL_ASSIGNMENTS[em].division;
    }
  }
  return map;
}

function getUserStatusMap() {
  var map = normalizeEmailKeyMap_(getJsonProp(PROP_KEYS.USER_STATUS_MAP, null));
  for (var em in DEFAULT_INITIAL_ASSIGNMENTS) {
    if (!map.hasOwnProperty(em)) {
      map[em] = DEFAULT_INITIAL_ASSIGNMENTS[em].status;
    }
  }
  return map;
}

function getOAuthClientId() {
  var prop = getScriptProp(PROP_KEYS.OAUTH_CLIENT_ID);
  return (prop && prop.trim().length > 0) ? prop.trim() : '';
}

function getCooRestrictedDivisions() {
  var raw = getScriptProp(PROP_KEYS.COO_RESTRICTED_DIVISIONS);
  if (!raw) return [];
  return raw.split(',')
    .map(function(s) { return s.trim().toUpperCase(); })
    .filter(function(s) { return s.length > 0 && DIVISIONS.hasOwnProperty(s); });
}

function getAdminEmails() {
  var raw = getScriptProp(PROP_KEYS.ADMIN_EMAILS);
  var stored = raw ? raw.split(',') : [];
  return normalizeEmailListDedup_(stored, DEFAULT_ADMIN_EMAILS);
}

function getPurchaseDeskEmails() {
  var raw = getScriptProp(PROP_KEYS.PURCHASE_DESK_EMAILS);
  var stored = raw ? raw.split(',') : [];
  return normalizeEmailListDedup_(stored, DEFAULT_PURCHASE_DESK_EMAILS);
}

function getStrictSalesEmails() {
  var raw = getScriptProp(PROP_KEYS.STRICT_SALES_EMAILS);
  var stored = raw ? raw.split(',') : [];
  return normalizeEmailListDedup_(stored, DEFAULT_STRICT_SALES_EMAILS);
}

/**
 * Returns true ONLY for Finance Department Head and Admin users.
 * All other users must see only the 40% operational budget as their 100% total.
 */
function canViewFullMouldAmount(userProfile) {
  if (!userProfile || !userProfile.authenticated) return false;
  if (userProfile.isAdmin === true) return true;
  if (userProfile.division === 'FINANCE') return true;
  return false;
}

function getMouldWorkbookId() {
  var prop = getScriptProp(PROP_KEYS.MOULD_WORKBOOK_ID);
  if (prop && prop.trim().length > 0) return prop.trim();
  return getWorkbookId();
}

function getMouldEmailRecipientsConfig() {
  var cfg = getJsonProp(PROP_KEYS.MOULD_EMAIL_RECIPIENTS, null);
  var adminEmails = getAdminEmails();
  var roleMap = getUserRoleMap();
  var divMap = getUserDivisionMap();
  var statusMap = getUserStatusMap();

  var defaultFinanceAdmin = adminEmails.slice();
  var defaultOperational = [];
  for (var em in roleMap) {
    if (statusMap[em] === 'INACTIVE') continue;
    var isFinOrAdmin = (adminEmails.indexOf(em) !== -1 || divMap[em] === 'FINANCE');
    if (isFinOrAdmin) {
      if (defaultFinanceAdmin.indexOf(em) === -1) defaultFinanceAdmin.push(em);
    } else if (divMap[em] === 'PRODUCTION' || divMap[em] === 'SUPPLY_CHAIN' || divMap[em] === 'RND') {
      defaultOperational.push(em);
    }
  }

  return {
    financeAdminEmails: (cfg && Array.isArray(cfg.financeAdminEmails)) ? cfg.financeAdminEmails : defaultFinanceAdmin,
    operationalEmails: (cfg && Array.isArray(cfg.operationalEmails)) ? cfg.operationalEmails : defaultOperational
  };
}

function saveMouldEmailRecipientsConfig(cfg) {
  var cleanList = function(arr) {
    if (!Array.isArray(arr)) return [];
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var s = String(arr[i] || '').toLowerCase().trim();
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && out.indexOf(s) === -1) {
        out.push(s);
      }
    }
    return out;
  };
  var payload = {
    financeAdminEmails: cleanList(cfg && cfg.financeAdminEmails),
    operationalEmails: cleanList(cfg && cfg.operationalEmails)
  };
  PropertiesService.getScriptProperties().setProperty(PROP_KEYS.MOULD_EMAIL_RECIPIENTS, JSON.stringify(payload));
  return payload;
}

function getMouldPoEntriesStore() {
  var list = getJsonProp(PROP_KEYS.MOULD_PO_ENTRIES, []);
  return Array.isArray(list) ? list : [];
}

function saveMouldPoEntriesStore(entries) {
  if (!Array.isArray(entries)) entries = [];
  if (entries.length > 80) {
    entries = entries.slice(entries.length - 80);
  }
  var json = JSON.stringify(entries);
  while (json.length > 8500 && entries.length > 0) {
    entries = entries.slice(1);
    json = JSON.stringify(entries);
  }
  try {
    PropertiesService.getScriptProperties().setProperty(PROP_KEYS.MOULD_PO_ENTRIES, json);
    return true;
  } catch (e) {
    Logger.log('Config: Failed to persist MOULD_PO_ENTRIES: ' + e.message);
    return false;
  }
}

function getMouldAlertHistory() {
  var rec = getJsonProp(PROP_KEYS.MOULD_ALERT_HISTORY, {});
  return (rec && typeof rec === 'object' && !Array.isArray(rec)) ? rec : {};
}

function saveMouldAlertHistory(history) {
  if (!history || typeof history !== 'object') history = {};
  var keys = Object.keys(history);
  if (keys.length > 220) {
    keys.sort(function(a, b) {
      return new Date(history[a] && history[a].sentAt || 0).getTime() - new Date(history[b] && history[b].sentAt || 0).getTime();
    });
    for (var i = 0; i < keys.length - 220; i++) {
      delete history[keys[i]];
    }
  }
  var json = JSON.stringify(history);
  if (json.length > 8500) {
    keys = Object.keys(history).sort(function(a, b) {
      return new Date(history[a] && history[a].sentAt || 0).getTime() - new Date(history[b] && history[b].sentAt || 0).getTime();
    });
    while (json.length > 8500 && keys.length > 0) {
      delete history[keys.shift()];
      json = JSON.stringify(history);
    }
  }
  try {
    PropertiesService.getScriptProperties().setProperty(PROP_KEYS.MOULD_ALERT_HISTORY, json);
    return true;
  } catch (e) {
    Logger.log('Config: Failed to persist MOULD_ALERT_HISTORY: ' + e.message);
    return false;
  }
}

function getMouldInAppAlerts() {
  var list = getJsonProp(PROP_KEYS.MOULD_IN_APP_ALERTS, []);
  return Array.isArray(list) ? list : [];
}

function saveMouldInAppAlerts(alerts) {
  if (!Array.isArray(alerts)) alerts = [];
  if (alerts.length > 50) {
    alerts = alerts.slice(alerts.length - 50);
  }
  var json = JSON.stringify(alerts);
  while (json.length > 8500 && alerts.length > 0) {
    alerts = alerts.slice(1);
    json = JSON.stringify(alerts);
  }
  try {
    PropertiesService.getScriptProperties().setProperty(PROP_KEYS.MOULD_IN_APP_ALERTS, json);
    return true;
  } catch (e) {
    Logger.log('Config: Failed to persist MOULD_IN_APP_ALERTS: ' + e.message);
    return false;
  }
}

function saveBoundedArrayProp(propKey, items, maxCount) {
  if (!Array.isArray(items)) items = [];
  if (maxCount && items.length > maxCount) {
    items = items.slice(items.length - maxCount);
  }
  var json = JSON.stringify(items);
  while (json.length > 8500 && items.length > 0) {
    items = items.slice(1);
    json = JSON.stringify(items);
  }
  try {
    PropertiesService.getScriptProperties().setProperty(propKey, json);
    return true;
  } catch (e) {
    Logger.log('Config: Failed to persist ' + propKey + ': ' + e.message);
    return false;
  }
}

function saveBoundedMapProp(propKey, mapObj, maxKeys) {
  if (!mapObj || typeof mapObj !== 'object' || Array.isArray(mapObj)) mapObj = {};
  var keys = Object.keys(mapObj);
  var byTime = function(a, b) {
    return new Date((mapObj[a] && mapObj[a].sentAt) || 0).getTime() - new Date((mapObj[b] && mapObj[b].sentAt) || 0).getTime();
  };
  if (maxKeys && keys.length > maxKeys) {
    keys.sort(byTime);
    for (var i = 0; i < keys.length - maxKeys; i++) {
      delete mapObj[keys[i]];
    }
  }
  var json = JSON.stringify(mapObj);
  if (json.length > 8500) {
    keys = Object.keys(mapObj).sort(byTime);
    while (json.length > 8500 && keys.length > 0) {
      delete mapObj[keys.shift()];
      json = JSON.stringify(mapObj);
    }
  }
  try {
    PropertiesService.getScriptProperties().setProperty(propKey, json);
    return true;
  } catch (e) {
    Logger.log('Config: Failed to persist ' + propKey + ': ' + e.message);
    return false;
  }
}

function getProjectsMasterStore() {
  var list = getJsonProp(PROP_KEYS.PROJECTS_MASTER_STORE, []);
  return Array.isArray(list) ? list : [];
}

function saveProjectsMasterStore(list) {
  return saveBoundedArrayProp(PROP_KEYS.PROJECTS_MASTER_STORE, list, 100);
}

function getProjectCostEntriesStore() {
  var list = getJsonProp(PROP_KEYS.PROJECT_COST_ENTRIES_STORE, []);
  return Array.isArray(list) ? list : [];
}

function saveProjectCostEntriesStore(list) {
  return saveBoundedArrayProp(PROP_KEYS.PROJECT_COST_ENTRIES_STORE, list, 100);
}

function getProjectAlertHistory() {
  var rec = getJsonProp(PROP_KEYS.PROJECT_ALERT_HISTORY, {});
  return (rec && typeof rec === 'object' && !Array.isArray(rec)) ? rec : {};
}

function saveProjectAlertHistory(history) {
  return saveBoundedMapProp(PROP_KEYS.PROJECT_ALERT_HISTORY, history, 220);
}

function getProjectInAppAlerts() {
  var list = getJsonProp(PROP_KEYS.PROJECT_IN_APP_ALERTS, []);
  return Array.isArray(list) ? list : [];
}

function saveProjectInAppAlerts(alerts) {
  return saveBoundedArrayProp(PROP_KEYS.PROJECT_IN_APP_ALERTS, alerts, 50);
}

function getDeletedProjectIdsStore() {
  var list = getJsonProp(PROP_KEYS.PROJECT_DELETED_IDS, []);
  return Array.isArray(list) ? list : [];
}

function saveDeletedProjectIdsStore(ids) {
  return saveBoundedArrayProp(PROP_KEYS.PROJECT_DELETED_IDS, ids, 200);
}

// ─── 8b. In-Website Dry-Run SMS Simulation Engine ──────────────────────────

/**
 * Standard simulated SMS contacts for the 10 manufacturing departments.
 */
var DEFAULT_DEPARTMENT_SMS_CONTACTS = {
  'PRODUCTION':   '+91 90420 84001',
  'QAQC':         '+91 90420 84002',
  'MAINTENANCE':  '+91 90420 84003',
  'SUPPLY_CHAIN': '+91 90420 84004',
  'RND':          '+91 90420 84005',
  'HSE':          '+91 90420 84006',
  'HR':           '+91 90420 84007',
  'LOGISTICS':    '+91 90420 84008',
  'SALES':        '+91 90420 84009',
  'IT':           '+91 90420 84010'
};

/**
 * In-website SMS Simulation engine configuration.
 * Fully self-contained dry-run SMS system with no external carrier dependencies.
 */
function getSmsProviderConfig() {
  return {
    provider: 'SIMULATED',
    isConfigured: true,
    mode: 'DRY_RUN',
    engineLabel: 'In-Website Dry-Run SMS Engine'
  };
}

/**
 * Returns phone number contacts for the 10 manufacturing departments.
 */
function getDepartmentSmsRecipients() {
  var map = getJsonProp(PROP_KEYS.DEPARTMENT_SMS_RECIPIENTS, {});
  var recipients = {};
  for (var i = 0; i < MANUFACTURING_SMS_DEPARTMENTS.length; i++) {
    var dept = MANUFACTURING_SMS_DEPARTMENTS[i];
    recipients[dept] = (map && map[dept]) ? String(map[dept]).trim() : (DEFAULT_DEPARTMENT_SMS_CONTACTS[dept] || '+91 90420 84004');
  }
  return recipients;
}

/**
 * Retrieves the persistent, bounded history of sent utilization alerts.
 * Format: { "ORDER_REF:BUDGET_PERIOD:THRESHOLD": "ISO_TIMESTAMP", ... }
 */
function getSentUtilizationAlertsRecord() {
  return getJsonProp(PROP_KEYS.SENT_UTILIZATION_ALERTS, {});
}

/**
 * Saves the persistent sent-alert record with bounding to prevent exceeding
 * Google Apps Script's 9KB script property value limit.
 */
function saveSentUtilizationAlertsRecord(record) {
  if (!record || typeof record !== 'object') record = {};

  // Prune bounded storage: Keep maximum 120 most recent alert records
  // (guarantees JSON payload remains comfortably below Apps Script 9KB property limit)
  var keys = Object.keys(record);
  var MAX_STORED_ALERTS = 120;
  if (keys.length > MAX_STORED_ALERTS) {
    keys.sort(function(a, b) {
      var ta = new Date(record[a] || 0).getTime();
      var tb = new Date(record[b] || 0).getTime();
      return ta - tb;
    });
    var excess = keys.length - MAX_STORED_ALERTS;
    for (var k = 0; k < excess; k++) {
      delete record[keys[k]];
    }
  }

  var json = JSON.stringify(record);
  try {
    PropertiesService.getScriptProperties().setProperty(PROP_KEYS.SENT_UTILIZATION_ALERTS, json);
    return true;
  } catch (e) {
    Logger.log('Config: Failed to persist sent alert history: ' + e.message);
    return false;
  }
}

/**
 * Retrieves the persistent list of in-app budget alert events.
 * Format: [ { orderRef, department, budgetPeriod, utilizationPct, threshold, message, timestamp, financialStop }, ... ]
 */
function getInAppAlertEvents() {
  return getJsonProp(PROP_KEYS.IN_APP_ALERT_EVENTS, []);
}

/**
 * Saves in-app alert events with bounding to prevent exceeding Google Apps Script 9KB property limit.
 */
function saveInAppAlertEvents(events) {
  if (!Array.isArray(events)) events = [];

  // Bounded storage: keep maximum 60 most recent alert events
  var MAX_STORED_EVENTS = 60;
  if (events.length > MAX_STORED_EVENTS) {
    events = events.slice(events.length - MAX_STORED_EVENTS);
  }

  var json = JSON.stringify(events);
  try {
    PropertiesService.getScriptProperties().setProperty(PROP_KEYS.IN_APP_ALERT_EVENTS, json);
    return true;
  } catch (e) {
    Logger.log('Config: Failed to persist in-app alert events: ' + e.message);
    return false;
  }
}

// ─── 8. Admin User Assignment Persistence Helpers ───────────────────────────

/**
 * Returns structured user assignments across all 11 plant divisions.
 * Divisions without a real person mapped are represented as inactive placeholders.
 */
function getAllUserAssignments() {
  var roleMap = getUserRoleMap();
  var divisionMap = getUserDivisionMap();
  var statusMap = getUserStatusMap();
  var adminEmails = getAdminEmails();
  var purchaseDeskEmails = getPurchaseDeskEmails();

  var divisionKeys = Object.keys(DIVISIONS);
  var assignments = [];
  var mappedEmails = {};

  // 1. Gather all assigned emails across all 11 divisions (supporting multiple users per division)
  for (var i = 0; i < divisionKeys.length; i++) {
    var dKey = divisionKeys[i];
    var divObj = DIVISIONS[dKey];
    var divEmails = [];
    for (var em in divisionMap) {
      if (divisionMap[em] === dKey) {
        divEmails.push(em);
      }
    }

    if (divEmails.length > 0) {
      for (var ei = 0; ei < divEmails.length; ei++) {
        var matchedEmail = divEmails[ei];
        mappedEmails[matchedEmail] = true;
        var roleKey = roleMap[matchedEmail] || 'DEPARTMENT_HEAD';
        var status = statusMap[matchedEmail] || 'ACTIVE';
        assignments.push({
          email: matchedEmail,
          divisionKey: dKey,
          divisionLabel: divObj.label,
          divisionCode: divObj.code,
          divisionIcon: divObj.icon,
          role: roleKey,
          roleLabel: ROLES[roleKey] ? ROLES[roleKey].label : roleKey,
          status: status,
          isAdmin: adminEmails.indexOf(matchedEmail) !== -1,
          isPurchaseDesk: purchaseDeskEmails.indexOf(matchedEmail) !== -1,
          isPlaceholder: false
        });
      }
    } else {
      // Unassigned placeholder for this division
      assignments.push({
        email: '[Unassigned - Inactive Placeholder]',
        divisionKey: dKey,
        divisionLabel: divObj.label,
        divisionCode: divObj.code,
        divisionIcon: divObj.icon,
        role: 'DEPARTMENT_HEAD',
        roleLabel: ROLES.DEPARTMENT_HEAD.label,
        status: 'INACTIVE',
        isAdmin: false,
        isPurchaseDesk: false,
        isPlaceholder: true
      });
    }
  }

  // 2. Add executive users (CEO, Board, COO) not tied to a single division
  for (var em in roleMap) {
    if (!mappedEmails[em] && divisionMap[em] === undefined) {
      var rKey = roleMap[em];
      assignments.push({
        email: em,
        divisionKey: null,
        divisionLabel: 'All Authorized Divisions (Executive Scope)',
        divisionCode: 'EXEC',
        divisionIcon: '',
        role: rKey,
        roleLabel: ROLES[rKey] ? ROLES[rKey].label : rKey,
        status: statusMap[em] || 'ACTIVE',
        isAdmin: adminEmails.indexOf(em) !== -1,
        isPurchaseDesk: purchaseDeskEmails.indexOf(em) !== -1,
        isPlaceholder: false
      });
    }
  }

  return assignments;
}

/**
 * Validates and saves a real person's user-to-division assignment in Script Properties.
 */
function saveUserAssignmentConfig(email, divisionKey, roleKey, status, password) {
  if (!email || typeof email !== 'string') {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Valid email address is required.' } };
  }
  email = email.toLowerCase().trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Invalid email address format.' } };
  }

  if (!roleKey || !ROLES[roleKey]) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Invalid role specified.' } };
  }

  if (roleKey === 'DEPARTMENT_HEAD') {
    if (!divisionKey || !DIVISIONS[divisionKey]) {
      return { ok: false, error: { code: 'INVALID_INPUT', message: 'Department Head must be assigned to one of the 11 valid divisions.' } };
    }
  } else {
    // Executive roles do not have a single division
    divisionKey = null;
  }

  status = (status === 'INACTIVE') ? 'INACTIVE' : 'ACTIVE';

  var roleMap = getUserRoleMap();
  var divisionMap = getUserDivisionMap();
  var statusMap = getUserStatusMap();
  var pwdMap = getUserPasswordMap();

  // Update maps
  roleMap[email] = roleKey;
  if (divisionKey) {
    divisionMap[email] = divisionKey;
  } else {
    delete divisionMap[email];
  }
  statusMap[email] = status;

  var props = PropertiesService.getScriptProperties();

  // If a password was provided, validate minimum strength and store salted PBKDF2 hash
  if (password && typeof password === 'string' && password.trim().length > 0) {
    var trimmedPwd = password.trim();
    if (trimmedPwd.length < 8) {
      return { ok: false, error: { code: 'WEAK_PASSWORD', message: 'Password must be at least 8 characters long.' } };
    }
    pwdMap[email] = hashPassword(trimmedPwd);
    props.setProperty(PROP_KEYS.USER_PASSWORD_MAP, JSON.stringify(pwdMap));
  }

  // Persist to Script Properties
  props.setProperty(PROP_KEYS.USER_ROLE_MAP, JSON.stringify(roleMap));
  props.setProperty(PROP_KEYS.USER_DIVISION_MAP, JSON.stringify(divisionMap));
  props.setProperty(PROP_KEYS.USER_STATUS_MAP, JSON.stringify(statusMap));

  Logger.log('Config: Successfully saved user assignment for ' + email + ' (' + roleKey + ' / ' + divisionKey + ' / ' + status + ')');
  return {
    ok: true,
    data: {
      email: email,
      divisionKey: divisionKey,
      role: roleKey,
      status: status
    },
    message: 'User assignment saved successfully.'
  };
}

/**
 * Removes a user's role and division assignment from Script Properties.
 */
function deleteUserAssignmentConfig(email) {
  if (!email || typeof email !== 'string') {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Email address is required.' } };
  }
  email = email.toLowerCase().trim();

  // Super admin protection
  if (DEFAULT_ADMIN_EMAILS.indexOf(email) !== -1) {
    return { ok: false, error: { code: 'FORBIDDEN', message: 'Core super-admin accounts cannot be removed.' } };
  }

  var roleMap = getUserRoleMap();
  var divisionMap = getUserDivisionMap();
  var statusMap = getUserStatusMap();
  var pwdMap = getUserPasswordMap();

  delete roleMap[email];
  delete divisionMap[email];
  delete statusMap[email];
  delete pwdMap[email];

  var props = PropertiesService.getScriptProperties();
  props.setProperty(PROP_KEYS.USER_ROLE_MAP, JSON.stringify(roleMap));
  props.setProperty(PROP_KEYS.USER_DIVISION_MAP, JSON.stringify(divisionMap));
  props.setProperty(PROP_KEYS.USER_STATUS_MAP, JSON.stringify(statusMap));
  props.setProperty(PROP_KEYS.USER_PASSWORD_MAP, JSON.stringify(pwdMap));

  Logger.log('Config: Removed user assignment for ' + email);
  return {
    ok: true,
    message: 'User assignment removed successfully.'
  };
}

/**
 * Convenience setup function to initialize Script Properties with role/division maps
 * and the workbook ID. Never seeds hardcoded passwords.
 */
function setupInitialScriptProperties() {
  var roleMap = {};
  var divisionMap = {};
  var statusMap = {};

  for (var em in DEFAULT_INITIAL_ASSIGNMENTS) {
    roleMap[em] = DEFAULT_INITIAL_ASSIGNMENTS[em].role;
    if (DEFAULT_INITIAL_ASSIGNMENTS[em].division) {
      divisionMap[em] = DEFAULT_INITIAL_ASSIGNMENTS[em].division;
    }
    statusMap[em] = DEFAULT_INITIAL_ASSIGNMENTS[em].status;
  }

  var existingPwdMap = getUserPasswordMap();
  var props = PropertiesService.getScriptProperties();
  props.setProperties({
    'WORKBOOK_ID': '1pPHWnZLLndcGqFsA3bkf-scJ1CACS5OIp9B_Qx2bvvI',
    'USER_ROLE_MAP': JSON.stringify(roleMap),
    'USER_DIVISION_MAP': JSON.stringify(divisionMap),
    'USER_STATUS_MAP': JSON.stringify(statusMap),
    'USER_PASSWORD_MAP': JSON.stringify(existingPwdMap),
    'ADMIN_EMAILS': DEFAULT_ADMIN_EMAILS.join(','),
    'PURCHASE_DESK_EMAILS': DEFAULT_PURCHASE_DESK_EMAILS.join(','),
    'STRICT_SALES_EMAILS': DEFAULT_STRICT_SALES_EMAILS.join(','),
    'SMS_PROVIDER': 'SIMULATED'
  });
  Logger.log('Script Properties configured with role/division maps (no default passwords seeded; configure OAUTH_CLIENT_ID and USER_PASSWORD_MAP separately).');
}

/**
 * Idempotent migration helper for existing production Script Properties.
 * Normalizes email keys to lowercase, preserves customized assignments and password
 * hashes unchanged, and adds missing default role/division/status entries without seeding passwords.
 */
function migrateDefaultUserAssignments() {
  var existingRolesRaw = getJsonProp(PROP_KEYS.USER_ROLE_MAP, {});
  var existingMap = normalizeEmailKeyMap_(existingRolesRaw);
  var existingCount = Object.keys(existingMap).length;

  var roleMap = getUserRoleMap();
  var divisionMap = getUserDivisionMap();
  var statusMap = getUserStatusMap();

  var addedAccounts = [];
  for (var em in DEFAULT_INITIAL_ASSIGNMENTS) {
    var norm = String(em || '').toLowerCase().trim();
    if (norm && !existingMap.hasOwnProperty(norm)) {
      addedAccounts.push(norm);
    }
  }

  var mergedAdmins = getAdminEmails();
  var mergedPurchaseDesk = getPurchaseDeskEmails();
  var mergedStrictSales = getStrictSalesEmails();

  var props = PropertiesService.getScriptProperties();
  props.setProperties({
    'USER_ROLE_MAP': JSON.stringify(roleMap),
    'USER_DIVISION_MAP': JSON.stringify(divisionMap),
    'USER_STATUS_MAP': JSON.stringify(statusMap),
    'ADMIN_EMAILS': mergedAdmins.join(','),
    'PURCHASE_DESK_EMAILS': mergedPurchaseDesk.join(','),
    'STRICT_SALES_EMAILS': mergedStrictSales.join(',')
  });

  Logger.log('Config: migrateDefaultUserAssignments completed. Preserved=' + existingCount + ', Added=' + addedAccounts.join(','));
  return {
    ok: true,
    preservedExistingCount: existingCount,
    addedAccounts: addedAccounts,
    adminEmails: mergedAdmins,
    purchaseDeskEmails: mergedPurchaseDesk,
    strictSalesEmails: mergedStrictSales
  };
}

