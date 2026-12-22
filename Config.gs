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
 *       {"ceo@company.com":"CEO"}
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
  DEPARTMENT_HEAD: { tier: 1, label: 'Department Director / Head' },
  EMPLOYEE:        { tier: 0, label: 'Employee' }
};

// ─── 3. Access Policy Configuration ─────────────────────────────────────────

var ACCESS_POLICY = {
  ALL_DIVISIONS_ROLES: ['BOARD', 'CEO', 'COO'], // COO subject to restrictions
  SINGLE_DIVISION_ROLES: ['DEPARTMENT_HEAD'],
  SCOPED_MILESTONE_ROLES: ['EMPLOYEE']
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
  USER_SESSION_EPOCH_MAP:   'USER_SESSION_EPOCH_MAP',
  COO_RESTRICTED_DIVISIONS: 'COO_RESTRICTED_DIVISIONS',
  ADMIN_EMAILS:             'ADMIN_EMAILS',
  PURCHASE_DESK_EMAILS:     'PURCHASE_DESK_EMAILS',
  PURCHASE_TEAM_EMAIL:      'PURCHASE_TEAM_EMAIL',      // Configured Purchase team CC email for issued PO dispatch
  STRICT_SALES_EMAILS:      'STRICT_SALES_EMAILS',
  AUTHORIZED_RATE_EDITORS:  'AUTHORIZED_RATE_EDITORS',
  AUTHORIZED_COSTING_EDITORS:'AUTHORIZED_COSTING_EDITORS',
  PROJECT_TEAM_EMAILS:      'PROJECT_TEAM_EMAILS',
  KTPL_ACCOUNTS_SEED_VERSION: 'KTPL_ACCOUNTS_SEED_VERSION',
  DISABLE_LEGACY_SHA256_LOGIN: 'DISABLE_LEGACY_SHA256_LOGIN',
  ALLOWED_GOOGLE_HD:           'ALLOWED_GOOGLE_HD',
  ALLOWED_GOOGLE_EMAILS:       'ALLOWED_GOOGLE_EMAILS',
  OAUTH_CLIENT_ID:             'OAUTH_CLIENT_ID',
  OAUTH_CLIENT_SECRET:         'OAUTH_CLIENT_SECRET',
  DISABLE_EXTERNAL_EMAILS:     'DISABLE_EXTERNAL_EMAILS',
  STAGING_SAFE_MODE:           'STAGING_SAFE_MODE',
  ALLOWED_NOTIFICATION_EMAILS: 'ALLOWED_NOTIFICATION_EMAILS',
  ENVIRONMENT_NAME:            'ENVIRONMENT_NAME',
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
  // Purchase Bills, Purchase Requests, Purchase Orders, Supplier Profiles, Payments, Policy & Audit Stores
  PURCHASE_BILLS_STORE:     'PURCHASE_BILLS_STORE',     // Finance Purchase Bills ledger
  PURCHASE_REQUESTS_STORE:  'PURCHASE_REQUESTS_STORE',  // Department & Finance Purchase Requests
  PURCHASE_ORDERS_STORE:    'PURCHASE_ORDERS_STORE',    // Bounded cache backed by Purchase_Orders sheet
  PURCHASE_ORDER_LINES_STORE:'PURCHASE_ORDER_LINES_STORE', // Bounded cache backed by Purchase_Order_Lines sheet
  PURCHASE_GRNS_STORE:      'PURCHASE_GRNS_STORE',      // Bounded cache backed by Goods_Receipt_Notes sheet
  PURCHASE_GRN_COUNTER:     'PURCHASE_GRN_COUNTER',     // Atomic KTPL/GRN/<SEQ>/<FY> sequence map
  PURCHASE_ORDER_COUNTER:   'PURCHASE_ORDER_COUNTER',   // Atomic KTPL/PUR/<SEQ>/<FY> sequence map
  PO_GSN_COUNTER:           'PO_GSN_COUNTER',           // Monotonic unique PO GSN sequence counter
  PO_VERIFICATION_HMAC_SECRET: 'PO_VERIFICATION_HMAC_SECRET', // Server-only secret for tamper-resistant public PO QR tokens
  WEB_APP_PUBLIC_URL:       'WEB_APP_PUBLIC_URL',       // Canonical deployed /exec Web App URL for public QR links
  KTPL_FAVICON_URL:         'KTPL_FAVICON_URL',         // Optional HTTPS .png/.ico URL override for GAS HtmlOutput.setFaviconUrl()
  PURCHASE_SYNC_RECOVERY_QUEUE: 'PURCHASE_SYNC_RECOVERY_QUEUE', // Cross-workbook sync recovery queue
  AUTHORIZED_DIRECTOR_EMAILS:'AUTHORIZED_DIRECTOR_EMAILS', // Optional explicit email allowlist for final Directors PO approval
  SUPPLIER_PROFILES_STORE:  'SUPPLIER_PROFILES_STORE',  // Bounded cache backed by Supplier_Profiles sheet
  PO_CUSTOM_UOMS_STORE:     'PO_CUSTOM_UOMS_STORE',     // Custom PO Units of Measurement added via PO screen
  PO_CUSTOM_MOULDS_STORE:   'PO_CUSTOM_MOULDS_STORE',   // Quick-created PO Mould Numbers
  PO_CUSTOM_DESCRIPTIONS_STORE: 'PO_CUSTOM_DESCRIPTIONS_STORE', // Quick-created PO Line Descriptions
  BOM_REVISIONS_STORE:      'BOM_REVISIONS_STORE',      // BOM Revision Approval (Plant Head -> Director) & History store
  BOM_COSTING_IMPORT_HISTORY: 'BOM_COSTING_IMPORT_HISTORY', // Bounded bulk BOM Costing Upload batch history & diffs
  PO_QUOTATIONS_STORE:      'PO_QUOTATIONS_STORE',      // Quotations Received & Finalized Quotation metadata store
  BUDGET_THRESHOLD_POLICY:  'BUDGET_THRESHOLD_POLICY',  // Optional Script Property override for configurable budget alert/stop limits
  PO_BUDGET_ALERTS_LOG:     'PO_BUDGET_ALERTS_LOG',     // Deduplicated PO/BOM budget alert event history
  PURCHASE_PAYMENTS_STORE:  'PURCHASE_PAYMENTS_STORE',  // Bill settlement / credit-transfer payment records
  PURCHASE_AUDIT_LOG_STORE: 'PURCHASE_AUDIT_LOG_STORE', // Immutable lifecycle audit trail
  PURCHASE_ATTACHMENT_META_STORE: 'PURCHASE_ATTACHMENT_META_STORE', // Private attachment provenance & folder scope
  PURCHASE_POLICY_CONFIG:   'PURCHASE_POLICY_CONFIG',   // Porter 15-day payment cycle & due-window policy
  PURCHASE_DEMO_OVERRIDES:  'PURCHASE_DEMO_OVERRIDES',  // Non-production OCR review notes on Demo sample bundles
  SALES_PROJECT_TRACKER_STORE: 'SALES_PROJECT_TRACKER_STORE', // Sales Division 15-attribute Project Tracker store
  SALES_TRACKER_META_STORE:    'SALES_TRACKER_META_STORE',    // Compact map of trial/milestone/handover/lock metadata keyed by toolNumber
  SALES_TRACKER_SHEET_PRIMARY: 'SALES_TRACKER_SHEET_PRIMARY', // Set 'true' when row count > 8500B prop and backed by worksheet
  // Finance Sales Proforma Invoices, Customer Receipts, Credit Adjustments & Issued PO Emails
  SALES_PROFORMA_INVOICES_STORE: 'SALES_PROFORMA_INVOICES_STORE',
  SALES_PROFORMA_COUNTER:        'SALES_PROFORMA_COUNTER',
  CUSTOMER_PAYMENT_RECEIPTS_STORE: 'CUSTOMER_PAYMENT_RECEIPTS_STORE',
  CUSTOMER_RECEIPT_COUNTER:      'CUSTOMER_RECEIPT_COUNTER',
  CUSTOMER_CREDIT_ADJUSTMENTS_STORE: 'CUSTOMER_CREDIT_ADJUSTMENTS_STORE',
  SALES_FINANCE_PROFILES_STORE:  'SALES_FINANCE_PROFILES_STORE',
  CUSTOMER_MASTER_STORE:         'CUSTOMER_MASTER_STORE',
  PO_EMAIL_DISPATCH_STORE:       'PO_EMAIL_DISPATCH_STORE',
  // Phase 2F: Application-Level Security Audit & Monitoring (non-WORM fallback + optional external audit sheet)
  SECURITY_AUDIT_SPREADSHEET_ID: 'SECURITY_AUDIT_SPREADSHEET_ID', // Dedicated restricted audit spreadsheet (must be provisioned separately)
  SECURITY_AUDIT_FEED:           'SECURITY_AUDIT_FEED',           // Bounded application-level FIFO buffer of sanitized recent security events
  SECURITY_ALERT_FEED:           'SECURITY_ALERT_FEED'            // Bounded application-level FIFO buffer of recent security alerts
};

var KTPL_COMPANY_PROFILE = {
  legalName: 'KARTHIGEYA TOOLROOM PVT.LTD.',
  shortName: 'KTPL',
  address: 'Plot No - 45 A & 46 Sidco Industrial Estate, Thirumudivakkam, Chennai - 600 044',
  email: 'purchase@karthigeya.com',
  phone: '8939990805',
  gstin: '33AAKCK3187F1ZH',
  shipTo: 'Karthigeya Tool Room',
  webAppUrl: 'https://script.google.com/macros/s/AKfycbx-Ce4gxb9OQ8Cp65esVXv335OyJjQyJUTWC9iOKVRKnqgNZtyDl_95pi-IVAgAlImcvA/exec'
};
var KTPL_SALES_PROFORMA_PROFILE = {
  legalName: 'KARTHIGEYA TOOLROOM PVT.LTD.',
  bankLegalName: 'KARTHIGEYA TOOLROOM PRIVATE LIMITED',
  shortName: 'KTPL',
  address: 'Plot No - 45 A & 46 Sidco Industrial Estate,Thirumudivakkam, Chennai - 600 044',
  email: 'finance.ktpl@karthigeya.com',
  phone: '7708991133',
  gstin: '33AAKCK3187F1ZH',
  bankName: 'IDBI BANK',
  bankAccountType: 'OD',
  bankAccountNo: '0045653800000417',
  bankIfsc: 'IBKL0000045',
  bankBranch: 'NM ROAD',
  signatoryTitle: 'Authorized Signatory',
  signatoryNote: '( E& O.E.)'
};
var STAGING_WEB_APP_PUBLIC_URL = 'https://script.google.com/macros/s/AKfycbygkWuFr0fPjStOsItjk1DuH5bzLz3w-VoGgHX2i1nDuc_nnaz896gd4zQ_y9_8RQodbg/exec';

// ─── 6b. Finance Order Utilization & Alert Thresholds ────────────────────────

var UTILIZATION_ALERT_THRESHOLDS = [20, 40, 60, 80, 90, 95];
var FINANCIAL_STOP_THRESHOLD = 95;

// ─── 6c. Mould Costing Operational Budget & Alert Thresholds ─────────────────

var MOULD_OPERATIONAL_BUDGET_RATIO = 0.40; // Operational budget = 40% of Finance/Admin full amount
var MOULD_ALERT_THRESHOLDS = [20, 40, 60, 80, 90, 92, 94];
var MOULD_HARD_STOP_THRESHOLD = 95;

// ─── 6d. Configurable ERP Budget Validation & PO Issuance Thresholds ────────
// Company can override these via Script Property `BUDGET_THRESHOLD_POLICY` (JSON)
// without code edits. Preserves the 95% Finance Stop indicator & existing blocking
// behavior while enforcing a strict 100% hard block above Approved BOM/Group Budget.
var BUDGET_THRESHOLD_CONFIG = {
  alertThresholds: [20, 40, 50, 60, 80, 90, 95, 100],
  financeStopThresholdPct: 95,
  approvedBudgetBlockPct: 100,
  forceFinanceStopAction: true
};

function getBudgetThresholdPolicy_() {
  var cfg = {
    alertThresholds: BUDGET_THRESHOLD_CONFIG.alertThresholds.slice(),
    alertThresholdsPct: BUDGET_THRESHOLD_CONFIG.alertThresholds.slice(),
    financeStopThresholdPct: BUDGET_THRESHOLD_CONFIG.financeStopThresholdPct,
    approvedBudgetBlockPct: BUDGET_THRESHOLD_CONFIG.approvedBudgetBlockPct,
    forceFinanceStopAction: BUDGET_THRESHOLD_CONFIG.forceFinanceStopAction
  };
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.BUDGET_THRESHOLD_POLICY);
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        var rawAlerts = Array.isArray(parsed.alertThresholds) ? parsed.alertThresholds : (Array.isArray(parsed.alertThresholdsPct) ? parsed.alertThresholdsPct : null);
        if (rawAlerts && rawAlerts.length > 0) {
          var cleanT = rawAlerts
            .map(function(n) { return Number(n); })
            .filter(function(n) { return isFinite(n) && n > 0 && n <= 200; })
            .sort(function(a, b) { return a - b; });
          if (cleanT.length > 0) {
            cfg.alertThresholds = cleanT;
            cfg.alertThresholdsPct = cleanT.slice();
          }
        }
        if (parsed.financeStopThresholdPct !== undefined && isFinite(Number(parsed.financeStopThresholdPct)) && Number(parsed.financeStopThresholdPct) > 0) {
          cfg.financeStopThresholdPct = Number(parsed.financeStopThresholdPct);
        }
        if (parsed.approvedBudgetBlockPct !== undefined && isFinite(Number(parsed.approvedBudgetBlockPct)) && Number(parsed.approvedBudgetBlockPct) > 0) {
          cfg.approvedBudgetBlockPct = Number(parsed.approvedBudgetBlockPct);
        }
        if (parsed.forceFinanceStopAction !== undefined) {
          cfg.forceFinanceStopAction = Boolean(parsed.forceFinanceStopAction);
        }
      }
    }
  } catch (e) {}
  return cfg;
}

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

// ─── 7. Password Cryptographic Hashing (Salted PBKDF2-HMAC-SHA256) ──────────

var PBKDF2_HASH_PREFIX = 'pbkdf2_sha256';
// TRANSITIONAL CONFIGURATION — IMPROVED WORK FACTOR (STILL BELOW OWASP 600K):
// 100,000 pure-V8 PBKDF2-HMAC-SHA256 iterations (~539 ms hash / ~546-598 ms verify on live
// Apps Script V8 staging) keeps interactive logins fast while 10x stronger than 10,000.
// 600,000 iterations (~2.9-4.0 s per op) remain impractical on synchronous GAS V8 logins,
// so Google OAuth 2.0 PKCE remains the primary target authentication path.
var DEFAULT_PBKDF2_ITERATIONS = 100000;
var PBKDF2_SECURITY_STATUS = 'TRANSITIONAL_BELOW_OWASP_600K';
var MIN_PBKDF2_ITERATIONS = 2000;
var MAX_PBKDF2_ITERATIONS = 100000;
var PASSWORD_MAX_LENGTH = 128;

/**
 * Constant-time string comparison preventing timing side-channels.
 */
function constantTimeEquals_(a, b) {
  var sa = String(a === null || a === undefined ? '' : a);
  var sb = String(b === null || b === undefined ? '' : b);
  var lenA = sa.length;
  var lenB = sb.length;
  var maxLen = Math.max(lenA, lenB);
  var diff = lenA ^ lenB;
  for (var i = 0; i < maxLen; i++) {
    var ca = i < lenA ? sa.charCodeAt(i) : 0;
    var cb = i < lenB ? sb.charCodeAt(i) : 0;
    diff |= (ca ^ cb);
  }
  return diff === 0;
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

function hexToSignedBytes_(hexStr) {
  var clean = String(hexStr || '').toLowerCase().replace(/[^0-9a-f]/g, '');
  if (clean.length === 0 || clean.length % 2 !== 0) return [];
  var out = [];
  for (var i = 0; i < clean.length; i += 2) {
    var v = parseInt(clean.slice(i, i + 2), 16);
    out.push(v > 127 ? v - 256 : v);
  }
  return out;
}

/**
 * Standards-compliant UTF-8 encoder (handles full Unicode including surrogate pairs)
 * returning Apps Script signed byte array (-128..127). Avoids deprecated unescape().
 */
function utf8StringToSignedBytes_(str) {
  var s = String(str === null || str === undefined ? '' : str);
  var out = [];
  var pushSigned = function(byteVal) {
    out.push(byteVal > 127 ? byteVal - 256 : byteVal);
  };
  for (var i = 0; i < s.length; i++) {
    var code = s.charCodeAt(i);
    if (code < 0x80) {
      pushSigned(code);
    } else if (code < 0x800) {
      pushSigned(0xc0 | (code >> 6));
      pushSigned(0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && (i + 1) < s.length) {
      var low = s.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        var cp = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
        pushSigned(0xf0 | (cp >> 18));
        pushSigned(0x80 | ((cp >> 12) & 0x3f));
        pushSigned(0x80 | ((cp >> 6) & 0x3f));
        pushSigned(0x80 | (cp & 0x3f));
        i++;
      } else {
        pushSigned(0xef); pushSigned(0xbf); pushSigned(0xbd);
      }
    } else if (code >= 0xd800 && code <= 0xdfff) {
      pushSigned(0xef); pushSigned(0xbf); pushSigned(0xbd);
    } else {
      pushSigned(0xe0 | (code >> 12));
      pushSigned(0x80 | ((code >> 6) & 0x3f));
      pushSigned(0x80 | (code & 0x3f));
    }
  }
  return out;
}

/**
 * Computes raw SHA-256 hex digest (used ONLY for non-password cache keys & legacy verification).
 */
function computeSha256Hex_(value) {
  if (value === null || value === undefined) return '';
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(value), Utilities.Charset.UTF_8);
  return bytesToHex_(digest);
}

/**
 * Generates a cryptographic 128-bit (16-byte) random salt as 32-char lowercase hex.
 */
function generatePasswordSaltHex_() {
  var rawEntropy = Utilities.getUuid() + '|' + Utilities.getUuid() + '|' + String(new Date().getTime());
  return computeSha256Hex_(rawEntropy).slice(0, 32);
}

/**
 * RFC 2898 PBKDF2-HMAC-SHA256 over arbitrary UTF-8 password bytes, byte salt, iteration count, and dkLen.
 * Uses [0] when password bytes are empty (equivalent to 64 zero bytes in RFC 2104, avoiding Java empty-key throws).
 */
var KTPL_SHA256_K_ = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];
var KTPL_SHA256_IV_ = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
];

function sha256CompressBlockPureJs_(state, block, offset, w) {
  for (var i = 0; i < 16; i++) {
    var bi = offset + i * 4;
    w[i] = ((block[bi] & 0xff) << 24) | ((block[bi + 1] & 0xff) << 16) | ((block[bi + 2] & 0xff) << 8) | (block[bi + 3] & 0xff);
  }
  for (var i2 = 16; i2 < 64; i2++) {
    var s0v = w[i2 - 15];
    var s1v = w[i2 - 2];
    var s0 = ((s0v >>> 7) | (s0v << 25)) ^ ((s0v >>> 18) | (s0v << 14)) ^ (s0v >>> 3);
    var s1 = ((s1v >>> 17) | (s1v << 15)) ^ ((s1v >>> 19) | (s1v << 13)) ^ (s1v >>> 10);
    w[i2] = (w[i2 - 16] + s0 + w[i2 - 7] + s1) | 0;
  }
  var a = state[0], b = state[1], c = state[2], d = state[3];
  var e = state[4], f = state[5], g = state[6], h = state[7];
  var K = KTPL_SHA256_K_;
  for (var r = 0; r < 64; r++) {
    var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    var ch = (e & f) ^ ((~e) & g);
    var temp1 = (h + S1 + ch + K[r] + w[r]) | 0;
    var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    var maj = (a & b) ^ (a & c) ^ (b & c);
    var temp2 = (S0 + maj) | 0;
    h = g; g = f; f = e; e = (d + temp1) | 0;
    d = c; c = b; b = a; a = (temp1 + temp2) | 0;
  }
  state[0] = (state[0] + a) | 0;
  state[1] = (state[1] + b) | 0;
  state[2] = (state[2] + c) | 0;
  state[3] = (state[3] + d) | 0;
  state[4] = (state[4] + e) | 0;
  state[5] = (state[5] + f) | 0;
  state[6] = (state[6] + g) | 0;
  state[7] = (state[7] + h) | 0;
}

function sha256FinalizeFromMidstatePureJs_(baseState, msgUnsigned, totalBytesLen, wBuf) {
  var st = baseState.slice();
  var remLen = msgUnsigned.length;
  var pos = 0;
  while (remLen - pos >= 64) {
    sha256CompressBlockPureJs_(st, msgUnsigned, pos, wBuf);
    pos += 64;
  }
  var tailLen = remLen - pos;
  var padBlock = new Array(128);
  for (var z = 0; z < 128; z++) padBlock[z] = 0;
  for (var ti = 0; ti < tailLen; ti++) padBlock[ti] = msgUnsigned[pos + ti] & 0xff;
  padBlock[tailLen] = 0x80;
  var padTotal = tailLen < 56 ? 64 : 128;
  var bitLo = (totalBytesLen * 8) >>> 0;
  var bitHi = Math.floor((totalBytesLen * 8) / 4294967296) >>> 0;
  padBlock[padTotal - 8] = (bitHi >>> 24) & 0xff;
  padBlock[padTotal - 7] = (bitHi >>> 16) & 0xff;
  padBlock[padTotal - 6] = (bitHi >>> 8) & 0xff;
  padBlock[padTotal - 5] = bitHi & 0xff;
  padBlock[padTotal - 4] = (bitLo >>> 24) & 0xff;
  padBlock[padTotal - 3] = (bitLo >>> 16) & 0xff;
  padBlock[padTotal - 2] = (bitLo >>> 8) & 0xff;
  padBlock[padTotal - 1] = bitLo & 0xff;
  sha256CompressBlockPureJs_(st, padBlock, 0, wBuf);
  if (padTotal === 128) sha256CompressBlockPureJs_(st, padBlock, 64, wBuf);
  return st;
}

/**
 * RFC 2898 PBKDF2-HMAC-SHA256 over arbitrary UTF-8 password bytes, byte salt, iteration count, and dkLen.
 * Uses pure-V8 SHA-256 with precomputed inner/outer HMAC midstates (~1000x faster than Java-bridge calls)
 * while producing bit-identical digests to Utilities.computeHmacSha256Signature.
 */
function derivePbkdf2Sha256BytesRaw_(passwordBytes, saltBytes, iterations, dkLenBytes, opts) {
  var iter = parseInt(iterations, 10);
  var dkLen = parseInt(dkLenBytes || 32, 10);
  var maxAllowedIter = (opts && opts.allowStagingBenchmarkCeiling === 600000 &&
    String(getScriptProp_(PROP_KEYS.STAGING_SAFE_MODE) || '').toLowerCase() === 'true' &&
    String(getScriptProp_(PROP_KEYS.DISABLE_EXTERNAL_EMAILS) || '').toLowerCase() === 'true')
    ? 600000
    : MAX_PBKDF2_ITERATIONS;
  if (!isFinite(iter) || iter < 1 || iter > maxAllowedIter) {
    throw new Error('Invalid PBKDF2 iteration count.');
  }
  if (!isFinite(dkLen) || dkLen < 1 || dkLen > 1024) {
    throw new Error('Invalid PBKDF2 derived key length.');
  }

  var wBuf = new Array(64);
  var rawKey = [];
  if (passwordBytes && passwordBytes.length > 0) {
    for (var ki = 0; ki < passwordBytes.length; ki++) rawKey.push(passwordBytes[ki] & 0xff);
    if (rawKey.length > 64) {
      var hashedKeyWords = sha256FinalizeFromMidstatePureJs_(KTPL_SHA256_IV_, rawKey, rawKey.length, wBuf);
      rawKey = [];
      for (var wi = 0; wi < 8; wi++) {
        var hv = hashedKeyWords[wi];
        rawKey.push((hv >>> 24) & 0xff, (hv >>> 16) & 0xff, (hv >>> 8) & 0xff, hv & 0xff);
      }
    }
  }

  var ipad = new Array(64);
  var opad = new Array(64);
  for (var pi = 0; pi < 64; pi++) {
    var kb = pi < rawKey.length ? rawKey[pi] : 0;
    ipad[pi] = kb ^ 0x36;
    opad[pi] = kb ^ 0x5c;
  }
  var ipadState = KTPL_SHA256_IV_.slice();
  sha256CompressBlockPureJs_(ipadState, ipad, 0, wBuf);
  var opadState = KTPL_SHA256_IV_.slice();
  sha256CompressBlockPureJs_(opadState, opad, 0, wBuf);

  // Reusable 64-byte final block for 32-byte digests (total hashed len = 64 + 32 = 96 bytes = 768 bits)
  var msgBlock64 = new Array(64);
  for (var z = 0; z < 64; z++) msgBlock64[z] = 0;
  msgBlock64[32] = 0x80;
  msgBlock64[62] = 0x03; // 768 = 0x0300

  var saltUnsigned = [];
  for (var si = 0; si < (saltBytes ? saltBytes.length : 0); si++) {
    saltUnsigned.push(saltBytes[si] & 0xff);
  }

  var hLen = 32;
  var blocks = Math.ceil(dkLen / hLen);
  var dkOut = [];
  var stWork = new Array(8);

  var wordsToMsgBlock_ = function(st) {
    for (var i = 0; i < 8; i++) {
      var v = st[i];
      var o = i * 4;
      msgBlock64[o] = (v >>> 24) & 0xff;
      msgBlock64[o + 1] = (v >>> 16) & 0xff;
      msgBlock64[o + 2] = (v >>> 8) & 0xff;
      msgBlock64[o + 3] = v & 0xff;
    }
  };

  for (var blockIdx = 1; blockIdx <= blocks; blockIdx++) {
    var seed = saltUnsigned.slice();
    seed.push(
      (blockIdx >>> 24) & 0xff,
      (blockIdx >>> 16) & 0xff,
      (blockIdx >>> 8) & 0xff,
      blockIdx & 0xff
    );
    var inSt = sha256FinalizeFromMidstatePureJs_(ipadState, seed, 64 + seed.length, wBuf);
    wordsToMsgBlock_(inSt);
    for (var s = 0; s < 8; s++) stWork[s] = opadState[s];
    sha256CompressBlockPureJs_(stWork, msgBlock64, 0, wBuf);

    var tWords = stWork.slice();
    for (var c = 2; c <= iter; c++) {
      wordsToMsgBlock_(stWork);
      for (var s1 = 0; s1 < 8; s1++) stWork[s1] = ipadState[s1];
      sha256CompressBlockPureJs_(stWork, msgBlock64, 0, wBuf);

      wordsToMsgBlock_(stWork);
      for (var s2 = 0; s2 < 8; s2++) stWork[s2] = opadState[s2];
      sha256CompressBlockPureJs_(stWork, msgBlock64, 0, wBuf);

      for (var xw = 0; xw < 8; xw++) {
        tWords[xw] = tWords[xw] ^ stWork[xw];
      }
    }

    for (var ti = 0; ti < 8 && dkOut.length < dkLen; ti++) {
      var tv = tWords[ti];
      var bs = [
        (tv >>> 24) & 0xff,
        (tv >>> 16) & 0xff,
        (tv >>> 8) & 0xff,
        tv & 0xff
      ];
      for (var bi = 0; bi < 4 && dkOut.length < dkLen; bi++) {
        dkOut.push(bs[bi] > 127 ? bs[bi] - 256 : bs[bi]);
      }
    }
  }
  return dkOut;
}

/**
 * Derives a 32-byte RFC 2898 PBKDF2-HMAC-SHA256 digest using Apps Script's
 * native Utilities.computeHmacSha256Signature(byte[], byte[]).
 */
function derivePbkdf2Sha256Hex_(password, saltHex, iterations, opts) {
  var keyBytes = utf8StringToSignedBytes_(password);
  var saltBytes = hexToSignedBytes_(saltHex);
  if (saltBytes.length < 8) {
    throw new Error('Invalid password salt.');
  }
  return bytesToHex_(derivePbkdf2Sha256BytesRaw_(keyBytes, saltBytes, iterations, 32, opts));
}

/**
 * Hashes a password with a fresh per-user cryptographic salt and PBKDF2-HMAC-SHA256.
 * Format: pbkdf2_sha256$<iterations>$<32-char-salt-hex>$<64-char-derived-hex>
 */
function hashPassword_(password, options) {
  if (!password || typeof password !== 'string' || password.length > PASSWORD_MAX_LENGTH) return '';
  var opts = options || {};
  var iterations = parseInt(opts.iterations, 10);
  if (!isFinite(iterations) || iterations < MIN_PBKDF2_ITERATIONS || iterations > MAX_PBKDF2_ITERATIONS) {
    iterations = DEFAULT_PBKDF2_ITERATIONS;
  }
  var saltHex = (opts.saltHex && /^[0-9a-f]{16,64}$/i.test(String(opts.saltHex)))
    ? String(opts.saltHex).toLowerCase()
    : generatePasswordSaltHex_();
  var derivedHex = derivePbkdf2Sha256Hex_(password, saltHex, iterations);
  return PBKDF2_HASH_PREFIX + '$' + iterations + '$' + saltHex + '$' + derivedHex;
}

function inspectPasswordHashFormat_(storedHash) {
  if (!storedHash || typeof storedHash !== 'string') {
    return { format: 'MISSING', validStructure: false, isLegacy: false };
  }
  var s = storedHash.trim();
  if (s.indexOf(PBKDF2_HASH_PREFIX + '$') === 0) {
    var parts = s.split('$');
    var iter = parts.length === 4 ? parseInt(parts[1], 10) : NaN;
    var okStruct = parts.length === 4 &&
      /^\d+$/.test(parts[1]) &&
      isFinite(iter) && iter >= MIN_PBKDF2_ITERATIONS && iter <= MAX_PBKDF2_ITERATIONS &&
      /^[0-9a-f]{16,64}$/i.test(parts[2]) &&
      /^[0-9a-f]{64}$/i.test(parts[3]);
    return {
      format: 'PBKDF2_SHA256',
      validStructure: okStruct,
      iterations: okStruct ? iter : null,
      isLegacy: false,
      needsUpgrade: okStruct ? (iter < DEFAULT_PBKDF2_ITERATIONS) : true
    };
  }
  if (/^[0-9a-f]{64}$/i.test(s)) {
    return {
      format: 'LEGACY_UNSALTED_SHA256',
      validStructure: true,
      iterations: 1,
      isLegacy: true,
      needsUpgrade: true
    };
  }
  return { format: 'UNKNOWN', validStructure: false, isLegacy: false, needsUpgrade: true };
}

/**
 * Legacy unsalted SHA-256 password authentication is permanently disabled.
 * Accounts retaining legacy hashes must sign in via Google OAuth or receive a
 * salted PBKDF2 password reset via saveUserAssignmentConfig().
 */
function isLegacySha256LoginAllowed_() {
  return false;
}

/**
 * Verifies a plaintext password against a stored salted PBKDF2-HMAC-SHA256 hash
 * using constant-time comparison. Unsalted legacy SHA-256 hashes are strictly rejected.
 */
function verifyPasswordHash_(password, storedHash) {
  if (!password || typeof password !== 'string' || !storedHash || typeof storedHash !== 'string') {
    return { valid: false, format: 'INVALID', isLegacy: false, needsUpgrade: false };
  }
  var info = inspectPasswordHashFormat_(storedHash);
  if (!info.validStructure) {
    return { valid: false, format: info.format, isLegacy: info.isLegacy, needsUpgrade: true };
  }

  if (info.format === 'PBKDF2_SHA256') {
    var parts = storedHash.trim().split('$');
    var computedHex = derivePbkdf2Sha256Hex_(password, parts[2].toLowerCase(), parseInt(parts[1], 10));
    var matched = constantTimeEquals_(computedHex, parts[3].toLowerCase());
    return {
      valid: matched,
      format: 'PBKDF2_SHA256',
      iterations: info.iterations,
      isLegacy: false,
      needsUpgrade: info.needsUpgrade
    };
  }

  if (info.format === 'LEGACY_UNSALTED_SHA256') {
    return {
      valid: false,
      legacyDisabled: true,
      format: 'LEGACY_UNSALTED_SHA256',
      isLegacy: true,
      needsUpgrade: true
    };
  }

  return { valid: false, format: 'UNKNOWN', isLegacy: false, needsUpgrade: true };
}

/**
 * Inspects stored USER_PASSWORD_MAP formats in Script Properties without exposing hashes
 * or modifying live configuration (for migration planning & security audit).
 * Logs ONLY aggregate counts and configuration metadata (never emails, hashes, or salts).
 */
function inspectStoredPasswordFormats_() {
  var map = normalizeEmailKeyMap_(getJsonProp_(PROP_KEYS.USER_PASSWORD_MAP, null));
  var summary = {
    total: 0,
    pbkdf2: 0,
    legacySha256: 0,
    unknownOrMalformed: 0,
    securityClassification: PBKDF2_SECURITY_STATUS,
    configuredDefaultIterations: DEFAULT_PBKDF2_ITERATIONS,
    owaspBaselineIterations: 600000,
    accountFormats: {}
  };
  for (var em in map) {
    if (!map.hasOwnProperty(em)) continue;
    summary.total++;
    var info = inspectPasswordHashFormat_(map[em]);
    if (info.format === 'PBKDF2_SHA256' && info.validStructure) summary.pbkdf2++;
    else if (info.format === 'LEGACY_UNSALTED_SHA256') summary.legacySha256++;
    else summary.unknownOrMalformed++;
    summary.accountFormats[em] = info.format;
  }
  var aggregateOnly = {
    total: summary.total,
    pbkdf2: summary.pbkdf2,
    legacySha256: summary.legacySha256,
    unknownOrMalformed: summary.unknownOrMalformed,
    securityClassification: summary.securityClassification,
    configuredDefaultIterations: summary.configuredDefaultIterations,
    owaspBaselineIterations: summary.owaspBaselineIterations
  };
  Logger.log('Password format audit (aggregate only): ' + JSON.stringify(aggregateOnly));
  return summary;
}

/**
 * Read-only staging diagnostic helper that logs and returns ONLY aggregate stored
 * password-format counts and live V8 PBKDF2 timing. Never exposes emails, hashes,
 * salts, passwords, or secrets, and fails closed outside staging isolation.
 */
function isIdeOwnerOrLocalTest_() {
  try {
    if (typeof Session !== 'undefined' && Session &&
        typeof Session.getActiveUser === 'function' && typeof Session.getEffectiveUser === 'function') {
      var act = String(Session.getActiveUser().getEmail() || '').toLowerCase().trim();
      var eff = String(Session.getEffectiveUser().getEmail() || '').toLowerCase().trim();
      if (eff === 'local-preview@example.com') return true;
      return Boolean(act && eff && act === eff);
    }
  } catch (eSess) {}
  return false;
}

function reportStagingPasswordFormatAndPbkdf2Summary() {
  if (!isIdeOwnerOrLocalTest_()) {
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Diagnostic runner cannot be invoked from an unauthenticated web context.'
      }
    };
  }
  var stagingSafe = String(getScriptProp_(PROP_KEYS.STAGING_SAFE_MODE) || '').toLowerCase() === 'true';
  var emailsDisabled = String(getScriptProp_(PROP_KEYS.DISABLE_EXTERNAL_EMAILS) || '').toLowerCase() === 'true';
  if (!stagingSafe || !emailsDisabled) {
    return {
      ok: false,
      error: {
        code: 'STAGING_GUARD_REQUIRED',
        message: 'reportStagingPasswordFormatAndPbkdf2Summary requires STAGING_SAFE_MODE=true and DISABLE_EXTERNAL_EMAILS=true.'
      }
    };
  }

  var fmt = inspectStoredPasswordFormats_();
  var benchProbe = 'StagingTimingProbe#' + DEFAULT_PBKDF2_ITERATIONS;
  var hashStart = new Date().getTime();
  var benchHash = hashPassword_(benchProbe, { iterations: DEFAULT_PBKDF2_ITERATIONS });
  var hashMs = new Date().getTime() - hashStart;

  var validStart = new Date().getTime();
  var validRes = verifyPasswordHash_(benchProbe, benchHash);
  var verifyValidMs = new Date().getTime() - validStart;

  var invalidStart = new Date().getTime();
  var invalidRes = verifyPasswordHash_('WrongTimingProbe#2026', benchHash);
  var verifyInvalidMs = new Date().getTime() - invalidStart;

  var verifyMs = verifyValidMs + verifyInvalidMs;
  var report = {
    ok: Boolean(benchHash && validRes && validRes.valid && invalidRes && !invalidRes.valid),
    counts: {
      total: fmt.total,
      pbkdf2: fmt.pbkdf2,
      legacySha256: fmt.legacySha256,
      unknownOrMalformed: fmt.unknownOrMalformed
    },
    pbkdf2Timing: {
      iterations: DEFAULT_PBKDF2_ITERATIONS,
      securityStatus: PBKDF2_SECURITY_STATUS,
      owaspBaselineIterations: 600000,
      hashMs: hashMs,
      verifyValidMs: verifyValidMs,
      verifyInvalidMs: verifyInvalidMs,
      verifyMs: verifyMs,
      totalMs: hashMs + verifyMs
    },
    authPolicyNote: 'Google OAuth 2.0 PKCE is the intended production login; PBKDF2 fallback remains enabled until production accounts are inventoried.'
  };
  Logger.log('=== STAGING PASSWORD & PBKDF2 REPORT === ' + JSON.stringify(report));
  return report;
}

function summarizeTimingSamples_(samples) {
  var sorted = (samples || []).slice().sort(function(a, b) { return a - b; });
  var n = sorted.length;
  if (!n) {
    return { count: 0, minMs: 0, medianMs: 0, worstMs: 0, meanMs: 0 };
  }
  var sum = 0;
  for (var i = 0; i < n; i++) sum += sorted[i];
  var mid = Math.floor(n / 2);
  var median = (n % 2 === 1) ? sorted[mid] : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 100) / 100;
  return {
    count: n,
    minMs: sorted[0],
    medianMs: median,
    worstMs: sorted[n - 1],
    meanMs: Math.round((sum / n) * 100) / 100
  };
}

/**
 * Staging-only PBKDF2-HMAC-SHA256 latency benchmark across candidate iteration counts
 * between 10,000 and 600,000 using synthetic in-memory credentials only.
 * Never logs or returns passwords, salts, or derived hashes, and never mutates accounts.
 */
function runStagingPbkdf2IterationBenchmark(options) {
  options = options || {};
  if (!isIdeOwnerOrLocalTest_()) {
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Benchmark runner cannot be invoked from an unauthenticated web context.'
      }
    };
  }
  var stagingSafe = String(getScriptProp_(PROP_KEYS.STAGING_SAFE_MODE) || '').toLowerCase() === 'true';
  var emailsDisabled = String(getScriptProp_(PROP_KEYS.DISABLE_EXTERNAL_EMAILS) || '').toLowerCase() === 'true';
  if (!stagingSafe || !emailsDisabled) {
    return {
      ok: false,
      error: {
        code: 'STAGING_GUARD_REQUIRED',
        message: 'runStagingPbkdf2IterationBenchmark requires STAGING_SAFE_MODE=true and DISABLE_EXTERNAL_EMAILS=true.'
      }
    };
  }

  var rawList = Array.isArray(options.iterationsList) && options.iterationsList.length
    ? options.iterationsList
    : [10000, 50000, 100000, 200000, 300000, 600000];
  var candidates = [];
  rawList.forEach(function(val) {
    var n = parseInt(val, 10);
    if (isFinite(n) && n >= MIN_PBKDF2_ITERATIONS && n <= 600000 && candidates.indexOf(n) === -1) {
      candidates.push(n);
    }
  });
  if (!candidates.length) candidates = [DEFAULT_PBKDF2_ITERATIONS];

  var samples = parseInt(options.samples, 10);
  if (!isFinite(samples) || samples < 3) samples = 5;
  if (samples > 15) samples = 15;

  var interactiveBudgetMs = parseInt(options.interactiveBudgetMs, 10);
  if (!isFinite(interactiveBudgetMs) || interactiveBudgetMs < 200) interactiveBudgetMs = 1500;
  var upgradeBudgetMs = parseInt(options.upgradeBudgetMs, 10);
  if (!isFinite(upgradeBudgetMs) || upgradeBudgetMs < 500) upgradeBudgetMs = 2500;

  // One warmup run so JIT compilation does not distort the lowest iteration sample
  derivePbkdf2Sha256Hex_('SynthWarmup!0', generatePasswordSaltHex_(), MIN_PBKDF2_ITERATIONS);

  var benchOpts = { allowStagingBenchmarkCeiling: 600000 };
  var startedAt = Date.now();
  var benchmarks = [];

  for (var ci = 0; ci < candidates.length; ci++) {
    var iter = candidates[ci];
    var hashTimes = [];
    var verifyValidTimes = [];
    var verifyInvalidTimes = [];
    var validOk = 0;
    var invalidRejected = 0;

    for (var s = 0; s < samples; s++) {
      var synthSalt = generatePasswordSaltHex_();
      var synthPass = 'SynthBench#' + iter + '#' + s + '#' + synthSalt.slice(0, 8);
      var synthWrong = 'WrongSynth#' + iter + '#' + s + '#' + generatePasswordSaltHex_().slice(0, 8);

      var tHash0 = Date.now();
      var expectedHex = derivePbkdf2Sha256Hex_(synthPass, synthSalt, iter, benchOpts);
      var hashMs = Date.now() - tHash0;
      hashTimes.push(hashMs);

      var tVal0 = Date.now();
      var checkHex = derivePbkdf2Sha256Hex_(synthPass, synthSalt, iter, benchOpts);
      var validMatch = constantTimeEquals_(checkHex, expectedHex);
      var verifyValidMs = Date.now() - tVal0;
      verifyValidTimes.push(verifyValidMs);
      if (validMatch && expectedHex && expectedHex.length === 64) validOk++;

      var tInv0 = Date.now();
      var badHex = derivePbkdf2Sha256Hex_(synthWrong, synthSalt, iter, benchOpts);
      var badMatch = constantTimeEquals_(badHex, expectedHex);
      var verifyInvalidMs = Date.now() - tInv0;
      verifyInvalidTimes.push(verifyInvalidMs);
      if (!badMatch && badHex && badHex.length === 64) invalidRejected++;
    }

    var hashStats = summarizeTimingSamples_(hashTimes);
    var verifyValidStats = summarizeTimingSamples_(verifyValidTimes);
    var verifyInvalidStats = summarizeTimingSamples_(verifyInvalidTimes);
    var worstVerifyMs = Math.max(verifyValidStats.worstMs, verifyInvalidStats.worstMs);
    var practicalInteractive = worstVerifyMs <= interactiveBudgetMs;
    var practicalUpgrade = (verifyValidStats.medianMs + hashStats.medianMs) <= upgradeBudgetMs;

    benchmarks.push({
      iterations: iter,
      withinConfiguredMaxBounds: (iter >= MIN_PBKDF2_ITERATIONS && iter <= MAX_PBKDF2_ITERATIONS),
      sampleCount: samples,
      allValidVerified: (validOk === samples),
      allInvalidRejected: (invalidRejected === samples),
      hash: hashStats,
      verifyValid: verifyValidStats,
      verifyInvalid: verifyInvalidStats,
      practicalForInteractiveLogin: practicalInteractive,
      practicalWithTransparentUpgrade: practicalUpgrade
    });
  }

  var practicalCandidates = benchmarks
    .filter(function(b) { return b.practicalForInteractiveLogin; })
    .map(function(b) { return b.iterations; });
  var maxPracticalIterations = practicalCandidates.length
    ? practicalCandidates[practicalCandidates.length - 1]
    : null;

  var summary = {
    ok: true,
    configuredDefaultIterations: DEFAULT_PBKDF2_ITERATIONS,
    configuredMaxVerifyIterations: MAX_PBKDF2_ITERATIONS,
    owaspBaselineIterations: 600000,
    interactiveBudgetMs: interactiveBudgetMs,
    upgradeBudgetMs: upgradeBudgetMs,
    maxPracticalIterationsInThisRuntime: maxPracticalIterations,
    sampleCountPerIteration: samples,
    syntheticCredentialsOnly: true,
    accountsMigratedOrModified: 0,
    totalBenchmarkMs: Date.now() - startedAt,
    benchmarks: benchmarks
  };

  Logger.log('=== STAGING PBKDF2 ITERATION BENCHMARK (NO SECRETS) === ' + JSON.stringify(summary));
  return summary;
}

function getAllowedGoogleHostedDomains_() {
  var raw = getScriptProp_(PROP_KEYS.ALLOWED_GOOGLE_HD);
  if (!raw || typeof raw !== 'string') return [];
  return raw.split(',')
    .map(function(s) { return s.toLowerCase().trim(); })
    .filter(function(s) { return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s); });
}

/**
 * Returns explicitly allowlisted Google / Gmail email addresses allowed alongside
 * (or without) corporate Workspace hosted domains, configured strictly in Script Properties.
 */
function getAllowedGoogleEmails_() {
  var raw = getScriptProp_(PROP_KEYS.ALLOWED_GOOGLE_EMAILS);
  var stored = raw ? raw.split(',') : [];
  return normalizeEmailListDedup_(stored, []);
}

/**
 * Returns configured password hashes strictly from Script Properties.
 * Zero hardcoded defaults or runtime auto-seeding.
 */
function getUserPasswordMap_() {
  return normalizeEmailKeyMap_(getJsonProp_(PROP_KEYS.USER_PASSWORD_MAP, null));
}

function getUserSessionEpochMap_() {
  return normalizeEmailKeyMap_(getJsonProp_(PROP_KEYS.USER_SESSION_EPOCH_MAP, null));
}

function getUserSessionEpoch_(email) {
  if (!email || typeof email !== 'string') return 0;
  var norm = email.toLowerCase().trim();
  if (!norm) return 0;
  var map = getUserSessionEpochMap_();
  var val = parseInt(map[norm], 10);
  return (isFinite(val) && val > 0) ? val : 0;
}

function bumpUserSessionEpochUnlocked_(email, props) {
  if (!email || typeof email !== 'string') return 0;
  var norm = email.toLowerCase().trim();
  if (!norm) return 0;
  var map = getUserSessionEpochMap_();
  var prev = parseInt(map[norm], 10);
  var next = (isFinite(prev) && prev > 0 ? prev : 0) + 1;
  map[norm] = next;
  var sp = props || PropertiesService.getScriptProperties();
  sp.setProperty(PROP_KEYS.USER_SESSION_EPOCH_MAP, JSON.stringify(map));
  return next;
}

/**
 * Shared upload safety validator enforcing pre-decode size limits, extension/MIME pairing,
 * and binary magic-byte inspection across CSV, XLSX, PDF, PNG, and JPEG uploads.
 */
function validateUploadedFileContent_(opts) {
  opts = opts || {};
  var fileName = String(opts.fileName || '').trim();
  var mimeType = String(opts.mimeType || '').trim().toLowerCase();
  var allowedKinds = Array.isArray(opts.allowedKinds) ? opts.allowedKinds : ['PDF', 'PNG', 'JPEG', 'CSV', 'XLSX'];
  var maxB64Chars = opts.maxBase64Chars || 7000000;
  var maxBytes = opts.maxBytes || (5 * 1024 * 1024);

  var specs = {
    PDF: { mimes: ['application/pdf'], exts: [/\.pdf$/i], label: 'PDF (.pdf)' },
    PNG: { mimes: ['image/png'], exts: [/\.png$/i], label: 'PNG (.png)' },
    JPEG: { mimes: ['image/jpeg', 'image/jpg'], exts: [/\.jpe?g$/i], label: 'JPEG (.jpg/.jpeg)' },
    CSV: { mimes: ['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel'], exts: [/\.csv$/i], label: 'CSV (.csv)' },
    XLS: { mimes: ['application/vnd.ms-excel', 'application/msexcel', 'application/x-msexcel', 'application/x-ms-excel', 'application/xls', 'application/x-xls'], exts: [/\.xls$/i], label: 'Excel (.xls)' },
    XLSX: { mimes: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/zip', 'application/x-zip-compressed'], exts: [/\.xlsx$/i], label: 'Excel (.xlsx)' }
  };

  var extKind = '';
  var mimeKind = '';
  var specKeys = Object.keys(specs);
  for (var si = 0; si < specKeys.length; si++) {
    var sk = specKeys[si];
    if (fileName && specs[sk].exts.some(function(re) { return re.test(fileName); })) extKind = sk;
  }
  if (extKind && mimeType && specs[extKind].mimes.indexOf(mimeType) !== -1) {
    mimeKind = extKind;
  } else if (mimeType) {
    for (var smi = 0; smi < specKeys.length; smi++) {
      var skm = specKeys[smi];
      if (specs[skm].mimes.indexOf(mimeType) !== -1) {
        mimeKind = skm;
        break;
      }
    }
  }

  var reqKind = String(opts.fileKind || '').trim().toUpperCase();
  if (!reqKind) {
    if (extKind && mimeKind && extKind !== mimeKind) {
      return { ok: false, error: errorResponse_('INVALID_UPLOAD_TYPE', 'File extension does not match declared MIME type.') };
    }
    reqKind = extKind || mimeKind;
  } else {
    if (extKind && extKind !== reqKind) {
      return { ok: false, error: errorResponse_('INVALID_UPLOAD_TYPE', 'File extension does not match selected upload format.') };
    }
    if (mimeKind && mimeKind !== reqKind) {
      return { ok: false, error: errorResponse_('INVALID_UPLOAD_TYPE', 'Declared MIME type does not match selected upload format.') };
    }
  }

  if (!reqKind || allowedKinds.indexOf(reqKind) === -1) {
    return { ok: false, error: errorResponse_('INVALID_UPLOAD_TYPE', 'Unsupported file format for this upload.') };
  }
  if (opts.requireExtension && !extKind) {
    return { ok: false, error: errorResponse_('INVALID_UPLOAD_TYPE', 'Uploaded file must include a valid file extension.') };
  }

  var b64 = String(opts.base64Data || '').trim();
  if (opts.requireBase64 && !b64) {
    return { ok: false, error: errorResponse_('INVALID_INPUT', 'Uploaded file content is empty.') };
  }
  if (!b64) {
    return { ok: true, fileKind: reqKind, bytes: null };
  }
  if (b64.length > maxB64Chars) {
    return { ok: false, error: errorResponse_('FILE_TOO_LARGE', 'Uploaded file exceeds 5 MB limit.') };
  }

  var bytes = null;
  try {
    bytes = Utilities.base64Decode(b64);
  } catch (eDec) {
    return { ok: false, error: errorResponse_('MALFORMED_IMPORT_FILE', 'Uploaded file data is not valid base64.') };
  }
  if (!bytes || bytes.length === 0) {
    return { ok: false, error: errorResponse_('EMPTY_IMPORT', 'Uploaded file contains zero bytes.') };
  }
  if (bytes.length > maxBytes) {
    return { ok: false, error: errorResponse_('FILE_TOO_LARGE', 'Uploaded file exceeds 5 MB limit.') };
  }

  var b0 = bytes[0] & 0xff, b1 = bytes[1] & 0xff, b2 = bytes[2] & 0xff, b3 = bytes[3] & 0xff;
  if (reqKind === 'PDF') {
    if (bytes.length < 5 || b0 !== 0x25 || b1 !== 0x50 || b2 !== 0x44 || b3 !== 0x46 || (bytes[4] & 0xff) !== 0x2D) {
      return { ok: false, error: errorResponse_('INVALID_FILE_SIGNATURE', 'Uploaded PDF failed %PDF- signature validation.') };
    }
  } else if (reqKind === 'PNG') {
    if (bytes.length < 8 || b0 !== 0x89 || b1 !== 0x50 || b2 !== 0x4E || b3 !== 0x47 ||
        (bytes[4] & 0xff) !== 0x0D || (bytes[5] & 0xff) !== 0x0A || (bytes[6] & 0xff) !== 0x1A || (bytes[7] & 0xff) !== 0x0A) {
      return { ok: false, error: errorResponse_('INVALID_FILE_SIGNATURE', 'Uploaded PNG failed file signature validation.') };
    }
  } else if (reqKind === 'JPEG') {
    if (bytes.length < 3 || b0 !== 0xFF || b1 !== 0xD8 || b2 !== 0xFF) {
      return { ok: false, error: errorResponse_('INVALID_FILE_SIGNATURE', 'Uploaded JPEG failed file signature validation.') };
    }
  } else if (reqKind === 'XLS') {
    if (bytes.length < 8 || b0 !== 0xD0 || b1 !== 0xCF || b2 !== 0x11 || b3 !== 0xE0 ||
        (bytes[4] & 0xff) !== 0xA1 || (bytes[5] & 0xff) !== 0xB1 || (bytes[6] & 0xff) !== 0x1A || (bytes[7] & 0xff) !== 0xE1) {
      return { ok: false, error: errorResponse_('INVALID_FILE_SIGNATURE', 'Uploaded legacy Excel (.xls) file failed OLE2 signature validation.') };
    }
  } else if (reqKind === 'XLSX') {
    if (bytes.length < 4 || b0 !== 0x50 || b1 !== 0x4B || b2 !== 0x03 || b3 !== 0x04) {
      return { ok: false, error: errorResponse_('INVALID_FILE_SIGNATURE', 'Uploaded Excel workbook failed ZIP/XLSX signature validation.') };
    }
  } else if (reqKind === 'CSV') {
    var hasPdfOrZipSig = (b0 === 0x25 && b1 === 0x50 && b2 === 0x44 && b3 === 0x46) ||
      (b0 === 0x50 && b1 === 0x4B && b2 === 0x03 && b3 === 0x04) ||
      (b0 === 0x89 && b1 === 0x50 && b2 === 0x4E && b3 === 0x47);
    if (hasPdfOrZipSig) {
      return { ok: false, error: errorResponse_('INVALID_FILE_SIGNATURE', 'Binary file signature rejected for CSV upload.') };
    }
    var scanLen = Math.min(bytes.length, 4096);
    for (var bi = 0; bi < scanLen; bi++) {
      if ((bytes[bi] & 0xff) === 0x00) {
        return { ok: false, error: errorResponse_('INVALID_FILE_SIGNATURE', 'Binary NUL byte detected in CSV upload.') };
      }
    }
  }

  return { ok: true, fileKind: reqKind, bytes: bytes };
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

var KTPL_CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

/**
 * Validates length and disallowed control/newline characters on free-text inputs.
 * Returns null if valid, or a standard errorResponse object on violation.
 */
function validateFreeTextField_(val, fieldLabel, maxLen, opts) {
  opts = opts || {};
  if (val === null || val === undefined) return null;
  var s = String(val).trim();
  if (!s) return null;
  if (KTPL_CONTROL_CHARS_RE.test(s)) {
    return errorResponse_('INVALID_INPUT', fieldLabel + ' contains unsupported control characters.');
  }
  if (opts.allowNewlines === false && /[\r\n]/.test(s)) {
    return errorResponse_('INVALID_INPUT', fieldLabel + ' cannot span multiple lines.');
  }
  if (maxLen && s.length > maxLen) {
    return errorResponse_('INVALID_INPUT', fieldLabel + ' exceeds maximum length (' + maxLen + ' characters).');
  }
  return null;
}

/**
 * Validates multiple text fields against [val, label, maxLen, allowNewlines] specs.
 */
function validateFreeTextFields_(specs) {
  if (!Array.isArray(specs)) return null;
  for (var i = 0; i < specs.length; i++) {
    var spec = specs[i];
    if (!spec) continue;
    var err = validateFreeTextField_(spec[0], spec[1], spec[2], spec[3] === false ? { allowNewlines: false } : {});
    if (err) return err;
  }
  return null;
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

function getScriptProp_(key) {
  try {
    return PropertiesService.getScriptProperties().getProperty(key);
  } catch (e) {
    Logger.log('Config: Error reading script property "' + key + '": ' + e.message);
    return null;
  }
}

function getJsonProp_(key, fallback) {
  var raw = getScriptProp_(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch (e) {
    Logger.log('Config: Failed to parse JSON for property "' + key + '": ' + e.message);
    return fallback;
  }
}

function isValidDriveOrSheetId_(val) {
  if (!val || typeof val !== 'string') return false;
  var cleaned = val.trim();
  return /^[A-Za-z0-9_-]{10,128}$/.test(cleaned);
}

function isStagingSafeMode_() {
  return String(getScriptProp_(PROP_KEYS.STAGING_SAFE_MODE) || '').toLowerCase().trim() === 'true';
}

function isExternalEmailsDisabled_() {
  return String(getScriptProp_(PROP_KEYS.DISABLE_EXTERNAL_EMAILS) || '').toLowerCase().trim() === 'true';
}

function getAllowedNotificationEmails_() {
  var raw = getScriptProp_(PROP_KEYS.ALLOWED_NOTIFICATION_EMAILS);
  var stored = raw ? raw.split(',') : [];
  return normalizeEmailListDedup_(stored, []);
}

function filterNotificationRecipients_(emails) {
  if (isExternalEmailsDisabled_()) return [];
  var list = Array.isArray(emails) ? emails : [];
  var cleaned = normalizeEmailListDedup_(list, []);
  var allowlist = getAllowedNotificationEmails_();
  if (allowlist.length > 0) {
    return cleaned.filter(function(em) {
      return allowlist.indexOf(em) !== -1;
    });
  }
  if (isStagingSafeMode_()) {
    return [];
  }
  return cleaned;
}

function getEnvironmentLabel_() {
  var env = String(getScriptProp_(PROP_KEYS.ENVIRONMENT_NAME) || '').trim();
  if (env) return env;
  return isStagingSafeMode_() ? 'STAGING' : (isWorkbookConfigured_() ? 'Configured' : 'Unconfigured');
}

function getWorkbookId_() {
  var prop = getScriptProp_(PROP_KEYS.WORKBOOK_ID);
  if (!prop || typeof prop !== 'string') return '';
  var cleaned = prop.trim();
  if (!isValidDriveOrSheetId_(cleaned)) {
    if (cleaned.length > 0) {
      Logger.log('Config: Ignoring invalid WORKBOOK_ID format (fail-closed).');
    }
    return '';
  }
  return cleaned;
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

function getUserRoleMap_() {
  return normalizeEmailKeyMap_(getJsonProp_(PROP_KEYS.USER_ROLE_MAP, null));
}

function getUserDivisionMap_() {
  return normalizeEmailKeyMap_(getJsonProp_(PROP_KEYS.USER_DIVISION_MAP, null));
}

function getUserStatusMap_() {
  return normalizeEmailKeyMap_(getJsonProp_(PROP_KEYS.USER_STATUS_MAP, null));
}

function getOAuthClientId_() {
  var prop = getScriptProp_(PROP_KEYS.OAUTH_CLIENT_ID);
  return (prop && prop.trim().length > 0) ? prop.trim() : '';
}

function getOAuthClientSecret_() {
  var prop = getScriptProp_(PROP_KEYS.OAUTH_CLIENT_SECRET);
  return (prop && prop.trim().length > 0) ? prop.trim() : '';
}

function getCooRestrictedDivisions_() {
  var raw = getScriptProp_(PROP_KEYS.COO_RESTRICTED_DIVISIONS);
  if (!raw) return [];
  return raw.split(',')
    .map(function(s) { return s.trim().toUpperCase(); })
    .filter(function(s) { return s.length > 0 && DIVISIONS.hasOwnProperty(s); });
}

function getAdminEmails_() {
  var raw = getScriptProp_(PROP_KEYS.ADMIN_EMAILS);
  var stored = raw ? raw.split(',') : [];
  return normalizeEmailListDedup_(stored, []);
}

function getAuthorizedDirectorEmailsConfig_() {
  var raw = getScriptProp_(PROP_KEYS.AUTHORIZED_DIRECTOR_EMAILS);
  var stored = raw ? raw.split(',') : [];
  return normalizeEmailListDedup_(stored, []);
}

function getPurchaseDeskEmails_() {
  var raw = getScriptProp_(PROP_KEYS.PURCHASE_DESK_EMAILS);
  var stored = raw ? raw.split(',') : [];
  return normalizeEmailListDedup_(stored, []);
}

/**
 * Validates a single email address strictly (no commas, whitespace, header-injection
 * newlines, or malformed local/domain parts).
 */
function isValidStrictEmailAddress_(email) {
  if (typeof email !== 'string') return false;
  var clean = email.trim();
  if (!clean || clean.length > 254) return false;
  if (/[\r\n\t\s,;<>\\"'()]/.test(clean)) return false;
  var atIdx = clean.indexOf('@');
  if (atIdx <= 0 || atIdx !== clean.lastIndexOf('@')) return false;
  var localPart = clean.slice(0, atIdx);
  var domainPart = clean.slice(atIdx + 1);
  if (localPart.length > 64 || domainPart.length < 3 || domainPart.length > 253) return false;
  if (localPart.charAt(0) === '.' || localPart.charAt(localPart.length - 1) === '.' || localPart.indexOf('..') !== -1) return false;
  if (domainPart.indexOf('..') !== -1) return false;
  return /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/.test(clean);
}

/**
 * Resolves the configured Purchase team CC email address(es) for issued PO emails.
 * Checks Script Property PURCHASE_TEAM_EMAIL first, falling back to KTPL_COMPANY_PROFILE.email.
 */
function getConfiguredPurchaseTeamEmail_() {
  var raw = getScriptProp_(PROP_KEYS.PURCHASE_TEAM_EMAIL);
  if (raw && typeof raw === 'string') {
    var parts = raw.split(',');
    var valid = [];
    for (var i = 0; i < parts.length; i++) {
      var candidate = String(parts[i] || '').trim().toLowerCase();
      if (candidate && isValidStrictEmailAddress_(candidate) && valid.indexOf(candidate) === -1) {
        valid.push(candidate);
      }
    }
    if (valid.length > 0) {
      return valid.join(', ');
    }
  }
  var fallback = (typeof KTPL_COMPANY_PROFILE !== 'undefined' && KTPL_COMPANY_PROFILE && KTPL_COMPANY_PROFILE.email)
    ? String(KTPL_COMPANY_PROFILE.email).trim().toLowerCase()
    : '';
  return isValidStrictEmailAddress_(fallback) ? fallback : '';
}

function getStrictSalesEmails_() {
  var raw = getScriptProp_(PROP_KEYS.STRICT_SALES_EMAILS);
  var stored = raw ? raw.split(',') : [];
  return normalizeEmailListDedup_(stored, []);
}

function getAuthorizedRateEditors_() {
  var key = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.AUTHORIZED_RATE_EDITORS) ? PROP_KEYS.AUTHORIZED_RATE_EDITORS : 'AUTHORIZED_RATE_EDITORS';
  var raw = getScriptProp_(key);
  var stored = raw ? raw.split(',') : [];
  return normalizeEmailListDedup_(stored, []);
}

function getAuthorizedCostingEditors_() {
  var key = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.AUTHORIZED_COSTING_EDITORS) ? PROP_KEYS.AUTHORIZED_COSTING_EDITORS : 'AUTHORIZED_COSTING_EDITORS';
  var raw = getScriptProp_(key);
  var stored = raw ? raw.split(',') : [];
  return normalizeEmailListDedup_(stored, []);
}

function getProjectTeamEmails_() {
  var raw = getScriptProp_(PROP_KEYS.PROJECT_TEAM_EMAILS);
  var stored = raw ? raw.split(',') : [];
  return normalizeEmailListDedup_(stored, []);
}

/**
 * Returns true ONLY for Finance Department Head and Admin users.
 * All other users must see only the 40% operational budget as their 100% total.
 */
function canViewFullMouldAmount_(userProfile) {
  if (!userProfile || !userProfile.authenticated) return false;
  if (typeof isStrictPurchaseOnlyScope_ === 'function' && isStrictPurchaseOnlyScope_(userProfile) && userProfile.isAdmin !== true) {
    return false;
  }
  if (userProfile.isAdmin === true) return true;
  if (userProfile.division === 'FINANCE') return true;
  return false;
}

function getMouldWorkbookId_() {
  var prop = getScriptProp_(PROP_KEYS.MOULD_WORKBOOK_ID);
  if (prop && prop.trim().length > 0) {
    var cleaned = prop.trim();
    if (isValidDriveOrSheetId_(cleaned)) return cleaned;
    Logger.log('Config: Ignoring invalid MOULD_WORKBOOK_ID format (fail-closed).');
    return '';
  }
  return getWorkbookId_();
}

function getMouldEmailRecipientsConfig_() {
  var cfg = getJsonProp_(PROP_KEYS.MOULD_EMAIL_RECIPIENTS, null);
  var adminEmails = getAdminEmails_();
  var roleMap = getUserRoleMap_();
  var divMap = getUserDivisionMap_();
  var statusMap = getUserStatusMap_();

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

  var rawFin = (cfg && Array.isArray(cfg.financeAdminEmails)) ? cfg.financeAdminEmails : defaultFinanceAdmin;
  var rawOp = (cfg && Array.isArray(cfg.operationalEmails)) ? cfg.operationalEmails : defaultOperational;
  return {
    financeAdminEmails: filterNotificationRecipients_(rawFin),
    operationalEmails: filterNotificationRecipients_(rawOp)
  };
}

var _configScriptLockDepth = 0;

function withConfigScriptLock_(fn, busyMessage) {
  if (_configScriptLockDepth > 0 || typeof LockService === 'undefined' || typeof LockService.getScriptLock !== 'function') {
    _configScriptLockDepth++;
    try {
      return fn();
    } finally {
      _configScriptLockDepth--;
    }
  }
  var lock = LockService.getScriptLock();
  var locked = false;
  try {
    locked = Boolean(lock && lock.tryLock(10000));
  } catch (eLock) {
    locked = false;
  }
  if (!locked) {
    return errorResponse_('CONCURRENT_LOCKED', busyMessage || 'Another configuration update is currently processing. Please retry.');
  }
  _configScriptLockDepth++;
  try {
    return fn();
  } finally {
    _configScriptLockDepth--;
    try { lock.releaseLock(); } catch (eRel) {}
  }
}

function saveMouldEmailRecipientsConfig_(cfg, options) {
  options = options || {};
  var lockRes = withConfigScriptLock_(function() {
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
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'MOULD_EMAIL_RECIPIENTS_UPDATED',
        severity: 'HIGH',
        outcome: 'SUCCESS',
        actor: options.actorEmail || 'admin',
        actorKnown: Boolean(options.actorEmail),
        targetEntity: 'MOULD_EMAIL_RECIPIENTS',
        summary: 'Updated mould threshold alert email recipient configuration.',
        meta: {
          financeAdminCount: payload.financeAdminEmails.length,
          operationalCount: payload.operationalEmails.length
        }
      });
    }
    return { ok: true, data: payload };
  }, 'Another email recipient configuration update is in progress. Please retry.');
  if (!lockRes || !lockRes.ok) {
    throw new Error(((lockRes && lockRes.error && lockRes.error.code) || 'CONCURRENT_LOCKED') + ': ' +
      ((lockRes && lockRes.error && lockRes.error.message) || 'Configuration is locked.'));
  }
  return lockRes.data;
}

function getMouldPoEntriesStore_() {
  var list = getJsonProp_(PROP_KEYS.MOULD_PO_ENTRIES, []);
  return Array.isArray(list) ? list : [];
}

function saveCriticalArrayProp_(propKey, items) {
  if (!Array.isArray(items)) items = [];
  var json = JSON.stringify(items);
  if (json.length > 8500) {
    Logger.log('Config: Critical property "' + propKey + '" overflowed safe 8500-byte limit (' + json.length + ' bytes, ' + items.length + ' records). Refusing silent truncation.');
    return false;
  }
  try {
    PropertiesService.getScriptProperties().setProperty(propKey, json);
    return true;
  } catch (e) {
    Logger.log('Config: Failed to persist critical property "' + propKey + '": ' + e.message);
    return false;
  }
}

function saveMouldPoEntriesStore_(entries) {
  return saveCriticalArrayProp_(PROP_KEYS.MOULD_PO_ENTRIES, entries);
}

function getMouldAlertHistory_() {
  var rec = getJsonProp_(PROP_KEYS.MOULD_ALERT_HISTORY, {});
  return (rec && typeof rec === 'object' && !Array.isArray(rec)) ? rec : {};
}

function saveMouldAlertHistory_(history) {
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

function getMouldInAppAlerts_() {
  var list = getJsonProp_(PROP_KEYS.MOULD_IN_APP_ALERTS, []);
  return Array.isArray(list) ? list : [];
}

function saveMouldInAppAlerts_(alerts) {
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

function saveBoundedArrayProp_(propKey, items, maxCount) {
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

function saveBoundedMapProp_(propKey, mapObj, maxKeys) {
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

function getProjectsMasterStore_() {
  var list = getJsonProp_(PROP_KEYS.PROJECTS_MASTER_STORE, []);
  return Array.isArray(list) ? list : [];
}

function saveProjectsMasterStore_(list) {
  return saveCriticalArrayProp_(PROP_KEYS.PROJECTS_MASTER_STORE, list);
}

function getProjectCostEntriesStore_() {
  var list = getJsonProp_(PROP_KEYS.PROJECT_COST_ENTRIES_STORE, []);
  return Array.isArray(list) ? list : [];
}

function saveProjectCostEntriesStore_(list) {
  return saveCriticalArrayProp_(PROP_KEYS.PROJECT_COST_ENTRIES_STORE, list);
}

function getProjectAlertHistory_() {
  var rec = getJsonProp_(PROP_KEYS.PROJECT_ALERT_HISTORY, {});
  return (rec && typeof rec === 'object' && !Array.isArray(rec)) ? rec : {};
}

function saveProjectAlertHistory_(history) {
  return saveBoundedMapProp_(PROP_KEYS.PROJECT_ALERT_HISTORY, history, 220);
}

function getProjectInAppAlerts_() {
  var list = getJsonProp_(PROP_KEYS.PROJECT_IN_APP_ALERTS, []);
  return Array.isArray(list) ? list : [];
}

function saveProjectInAppAlerts_(alerts) {
  return saveBoundedArrayProp_(PROP_KEYS.PROJECT_IN_APP_ALERTS, alerts, 50);
}

function getDeletedProjectIdsStore_() {
  var list = getJsonProp_(PROP_KEYS.PROJECT_DELETED_IDS, []);
  return Array.isArray(list) ? list : [];
}

function saveDeletedProjectIdsStore_(ids) {
  return saveBoundedArrayProp_(PROP_KEYS.PROJECT_DELETED_IDS, ids, 200);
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
function getSmsProviderConfig_() {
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
function getDepartmentSmsRecipients_() {
  var map = getJsonProp_(PROP_KEYS.DEPARTMENT_SMS_RECIPIENTS, {});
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
function getSentUtilizationAlertsRecord_() {
  return getJsonProp_(PROP_KEYS.SENT_UTILIZATION_ALERTS, {});
}

/**
 * Saves the persistent sent-alert record with bounding to prevent exceeding
 * Google Apps Script's 9KB script property value limit.
 */
function saveSentUtilizationAlertsRecord_(record) {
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
function getInAppAlertEvents_() {
  return getJsonProp_(PROP_KEYS.IN_APP_ALERT_EVENTS, []);
}

/**
 * Saves in-app alert events with bounding to prevent exceeding Google Apps Script 9KB property limit.
 */
function saveInAppAlertEvents_(events) {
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
function getAllUserAssignments_() {
  var roleMap = getUserRoleMap_();
  var divisionMap = getUserDivisionMap_();
  var statusMap = getUserStatusMap_();
  var adminEmails = getAdminEmails_();
  var purchaseDeskEmails = getPurchaseDeskEmails_();
  var authorizedDirectorEmails = getAuthorizedDirectorEmailsConfig_();
  var directorAllowlistConfigured = authorizedDirectorEmails.length > 0;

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
        var isEmpRole = (roleKey === 'EMPLOYEE' && adminEmails.indexOf(matchedEmail) === -1);
        assignments.push({
          email: matchedEmail,
          divisionKey: isEmpRole ? 'SALES' : dKey,
          divisionLabel: isEmpRole ? 'Sales — Milestone (Read-Only)' : divObj.label,
          divisionCode: divObj.code,
          divisionIcon: divObj.icon,
          role: roleKey,
          roleLabel: ROLES[roleKey] ? ROLES[roleKey].label : roleKey,
          status: status,
          isAdmin: adminEmails.indexOf(matchedEmail) !== -1,
          isAuthorizedDirector: (roleKey === 'BOARD' || roleKey === 'CEO') && (!directorAllowlistConfigured || authorizedDirectorEmails.indexOf(matchedEmail) !== -1),
          directorAllowlistConfigured: directorAllowlistConfigured,
          isPurchaseDesk: isEmpRole ? false : (purchaseDeskEmails.indexOf(matchedEmail) !== -1),
          isEmployee: isEmpRole,
          isSalesMilestoneOnly: isEmpRole,
          salesMilestoneView: isEmpRole,
          salesMilestoneEdit: false,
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

  // 2. Add executive users (CEO, Board, COO) or unmapped Employee accounts not tied to a division
  for (var em in roleMap) {
    if (!mappedEmails[em] && divisionMap[em] === undefined) {
      var rKey = roleMap[em];
      var isEmpUnmapped = (rKey === 'EMPLOYEE' && adminEmails.indexOf(em) === -1);
      assignments.push({
        email: em,
        divisionKey: isEmpUnmapped ? 'SALES' : null,
        divisionLabel: isEmpUnmapped ? 'Sales — Milestone (Read-Only)' : 'All Authorized Divisions (Executive Scope)',
        divisionCode: isEmpUnmapped ? 'SMCR' : 'EXEC',
        divisionIcon: '',
        role: rKey,
        roleLabel: ROLES[rKey] ? ROLES[rKey].label : rKey,
        status: statusMap[em] || 'ACTIVE',
        isAdmin: adminEmails.indexOf(em) !== -1,
        isAuthorizedDirector: (rKey === 'BOARD' || rKey === 'CEO') && (!directorAllowlistConfigured || authorizedDirectorEmails.indexOf(em) !== -1),
        directorAllowlistConfigured: directorAllowlistConfigured,
        isPurchaseDesk: isEmpUnmapped ? false : (purchaseDeskEmails.indexOf(em) !== -1),
        isEmployee: isEmpUnmapped,
        isSalesMilestoneOnly: isEmpUnmapped,
        salesMilestoneView: isEmpUnmapped,
        salesMilestoneEdit: false,
        isPlaceholder: false
      });
    }
  }

  return assignments;
}

/**
 * Validates and saves a real person's user-to-division assignment in Script Properties.
 */
function saveUserAssignmentConfig_(email, divisionKey, roleKey, status, password, options) {
  options = options || {};
  if (!email || typeof email !== 'string') {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Valid email address is required.' } };
  }
  var emailErr = validateFreeTextField_(email, 'Email address', 254, { allowNewlines: false });
  if (emailErr) return emailErr;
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
  } else if (roleKey === 'EMPLOYEE') {
    // Employee accounts are strictly locked to read-only Sales -> Milestone access
    divisionKey = 'SALES';
  } else {
    // Executive roles do not have a single division
    divisionKey = null;
  }

  status = (status === 'INACTIVE') ? 'INACTIVE' : 'ACTIVE';

  return withConfigScriptLock_(function() {
    var roleMap = getUserRoleMap_();
    var divisionMap = getUserDivisionMap_();
    var statusMap = getUserStatusMap_();
    var pwdMap = getUserPasswordMap_();

    var prevRole = roleMap[email] || '';
    var prevDiv = divisionMap[email] || '';
    var prevStatus = statusMap[email] || '';

    // Update maps
    roleMap[email] = roleKey;
    if (divisionKey) {
      divisionMap[email] = divisionKey;
    } else {
      delete divisionMap[email];
    }
    statusMap[email] = status;

    var props = PropertiesService.getScriptProperties();
    var passwordUpdated = false;

    // Handle explicit PO Director allowlist updates without weakening non-empty allowlists
    var authorizedDirectors = getAuthorizedDirectorEmailsConfig_();
    var directorAllowlistUpdated = false;
    var isExecDirectorRole = (roleKey === 'BOARD' || roleKey === 'CEO');
    if (options.authorizedDirector !== undefined) {
      if (isExecDirectorRole && options.authorizedDirector === true) {
        if (authorizedDirectors.length > 0 && authorizedDirectors.indexOf(email) === -1) {
          authorizedDirectors.push(email);
          directorAllowlistUpdated = true;
        }
      } else if (options.authorizedDirector === false && authorizedDirectors.indexOf(email) !== -1) {
        var filteredDirs = authorizedDirectors.filter(function(item) { return item !== email; });
        if (isExecDirectorRole && filteredDirs.length === 0) {
          return {
            ok: false,
            error: {
              code: 'INVALID_INPUT',
              message: 'Cannot remove the last Authorized Director while this user holds a Director/CEO role. Change role or add another Authorized Director first.'
            }
          };
        }
        authorizedDirectors = filteredDirs;
        directorAllowlistUpdated = true;
      }
    } else if (!isExecDirectorRole && authorizedDirectors.indexOf(email) !== -1) {
      authorizedDirectors = authorizedDirectors.filter(function(item) { return item !== email; });
      directorAllowlistUpdated = true;
    }

    // If a password was provided, validate exact length bounds (8..128) without mutating spaces
    if (password && typeof password === 'string' && password.trim().length > 0) {
      if (password.length < 8) {
        return { ok: false, error: { code: 'WEAK_PASSWORD', message: 'Password must be at least 8 characters long.' } };
      }
      if (password.length > PASSWORD_MAX_LENGTH) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'Password must not exceed ' + PASSWORD_MAX_LENGTH + ' characters.' } };
      }
      pwdMap[email] = hashPassword_(password);
      props.setProperty(PROP_KEYS.USER_PASSWORD_MAP, JSON.stringify(pwdMap));
      passwordUpdated = true;
    }

    if (passwordUpdated || status === 'INACTIVE' || prevRole !== roleKey || prevDiv !== (divisionKey || '') || directorAllowlistUpdated) {
      bumpUserSessionEpochUnlocked_(email, props);
    }

    // Persist to Script Properties
    props.setProperty(PROP_KEYS.USER_ROLE_MAP, JSON.stringify(roleMap));
    props.setProperty(PROP_KEYS.USER_DIVISION_MAP, JSON.stringify(divisionMap));
    props.setProperty(PROP_KEYS.USER_STATUS_MAP, JSON.stringify(statusMap));
    if (directorAllowlistUpdated) {
      props.setProperty(PROP_KEYS.AUTHORIZED_DIRECTOR_EMAILS, authorizedDirectors.join(','));
    }

    var finalDirectorAllowlist = getAuthorizedDirectorEmailsConfig_();
    var finalIsAuthorizedDirector = isExecDirectorRole && (finalDirectorAllowlist.length === 0 || finalDirectorAllowlist.indexOf(email) !== -1);

    Logger.log('Config: Successfully saved user assignment for ' + email + ' (' + roleKey + ' / ' + divisionKey + ' / ' + status + ')');
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'USER_ASSIGNMENT_SAVED',
        severity: 'HIGH',
        outcome: 'SUCCESS',
        actor: options.actorEmail || 'admin',
        actorKnown: Boolean(options.actorEmail),
        targetEntity: 'USER_ASSIGNMENT',
        resourceId: email,
        summary: 'Saved user assignment for ' + email + ' (' + roleKey + (divisionKey ? ('/' + divisionKey) : '') + ', ' + status + ').',
        meta: {
          beforeRole: prevRole,
          afterRole: roleKey,
          beforeDivision: prevDiv,
          afterDivision: divisionKey || '',
          beforeStatus: prevStatus,
          afterStatus: status,
          credentialsRotated: passwordUpdated,
          directorAllowlistUpdated: directorAllowlistUpdated
        }
      });
    }
    if (typeof bumpPortalSyncToken_ === 'function') {
      bumpPortalSyncToken_(['ADMIN', 'OVERVIEW', 'SPT', 'PO', 'PB']);
    }
    return {
      ok: true,
      data: {
        email: email,
        divisionKey: divisionKey,
        role: roleKey,
        status: status,
        isAuthorizedDirector: finalIsAuthorizedDirector
      },
      message: 'User assignment saved successfully.'
    };
  }, 'Another user assignment update is in progress. Please retry.');
}

/**
 * Mirrors Director-level role, executive scope, active status, Purchase Order Director
 * allowlist, and peer privilege allowlists from an existing configured Director account
 * onto another Director email without disturbing any existing password hash.
 */
function configureDirectorAccessFromPeer_(sourceEmail, targetEmail, options) {
  options = options || {};
  if (!sourceEmail || typeof sourceEmail !== 'string' || !targetEmail || typeof targetEmail !== 'string') {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Both source and target email addresses are required.' } };
  }
  var cleanSource = sourceEmail.toLowerCase().trim();
  var cleanTarget = targetEmail.toLowerCase().trim();
  if (!isValidStrictEmailAddress_(cleanSource) || !isValidStrictEmailAddress_(cleanTarget)) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Valid email addresses are required for both source and target accounts.' } };
  }
  if (cleanSource === cleanTarget) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Source and target Director emails must be different.' } };
  }

  return withConfigScriptLock_(function() {
    var props = PropertiesService.getScriptProperties();
    var roleMap = getUserRoleMap_();
    var divisionMap = getUserDivisionMap_();
    var statusMap = getUserStatusMap_();
    var pwdMap = getUserPasswordMap_();
    var adminEmails = getAdminEmails_();

    var sourceRole = roleMap[cleanSource] || (adminEmails.indexOf(cleanSource) !== -1 ? 'CEO' : '');
    if (!sourceRole || (sourceRole !== 'BOARD' && sourceRole !== 'CEO')) {
      return {
        ok: false,
        error: {
          code: 'INVALID_PEER_DIRECTOR',
          message: 'Source account "' + cleanSource + '" must be an existing BOARD or CEO Director account (found: ' + (sourceRole || 'UNASSIGNED') + ').'
        }
      };
    }

    var sourceDiv = divisionMap[cleanSource] || '';
    var prevTargetRole = roleMap[cleanTarget] || '';
    var prevTargetDiv = divisionMap[cleanTarget] || '';
    var prevTargetStatus = statusMap[cleanTarget] || '';

    roleMap[cleanTarget] = sourceRole;
    if (sourceDiv && DIVISIONS[sourceDiv]) {
      divisionMap[cleanTarget] = sourceDiv;
    } else {
      delete divisionMap[cleanTarget];
    }
    statusMap[cleanTarget] = 'ACTIVE';

    props.setProperty(PROP_KEYS.USER_ROLE_MAP, JSON.stringify(roleMap));
    props.setProperty(PROP_KEYS.USER_DIVISION_MAP, JSON.stringify(divisionMap));
    props.setProperty(PROP_KEYS.USER_STATUS_MAP, JSON.stringify(statusMap));

    var syncedProps = [PROP_KEYS.USER_ROLE_MAP, PROP_KEYS.USER_STATUS_MAP];
    if (prevTargetDiv !== (divisionMap[cleanTarget] || '')) {
      syncedProps.push(PROP_KEYS.USER_DIVISION_MAP);
    }

    var mirrorCsvProp = function(propKey) {
      if (!propKey) return false;
      var raw = getScriptProp_(propKey);
      var list = normalizeEmailListDedup_(raw ? raw.split(',') : [], []);
      if (list.length > 0 && list.indexOf(cleanSource) !== -1 && list.indexOf(cleanTarget) === -1) {
        list.push(cleanTarget);
        props.setProperty(propKey, list.join(','));
        syncedProps.push(propKey);
        return true;
      }
      return false;
    };

    var allowlistPropKeys = [
      PROP_KEYS.AUTHORIZED_DIRECTOR_EMAILS,
      PROP_KEYS.ADMIN_EMAILS,
      PROP_KEYS.AUTHORIZED_RATE_EDITORS,
      PROP_KEYS.AUTHORIZED_COSTING_EDITORS,
      PROP_KEYS.PROJECT_TEAM_EMAILS,
      PROP_KEYS.PURCHASE_DESK_EMAILS,
      PROP_KEYS.STRICT_SALES_EMAILS,
      PROP_KEYS.ALLOWED_GOOGLE_EMAILS,
      PROP_KEYS.ALLOWED_NOTIFICATION_EMAILS
    ];
    for (var i = 0; i < allowlistPropKeys.length; i++) {
      mirrorCsvProp(allowlistPropKeys[i]);
    }

    bumpUserSessionEpochUnlocked_(cleanTarget, props);

    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'DIRECTOR_PEER_SYNCED',
        severity: 'HIGH',
        outcome: 'SUCCESS',
        actor: options.actorEmail || 'admin',
        actorKnown: Boolean(options.actorEmail),
        targetEntity: 'USER_ASSIGNMENT',
        resourceId: cleanTarget,
        summary: 'Mirrored Director role & allowlist configuration from ' + cleanSource + ' to ' + cleanTarget + '.',
        meta: {
          sourceEmail: cleanSource,
          beforeRole: prevTargetRole,
          afterRole: sourceRole,
          beforeDivision: prevTargetDiv,
          afterDivision: divisionMap[cleanTarget] || '',
          beforeStatus: prevTargetStatus,
          afterStatus: 'ACTIVE',
          syncedPropsCount: syncedProps.length
        }
      });
    }
    if (typeof bumpPortalSyncToken_ === 'function') {
      bumpPortalSyncToken_(['ADMIN', 'OVERVIEW', 'PO', 'PB', 'SPT', 'PROJ']);
    }

    var finalDirs = getAuthorizedDirectorEmailsConfig_();
    var targetHasPassword = Boolean(pwdMap[cleanTarget] && String(pwdMap[cleanTarget]).trim().length > 0);
    return {
      ok: true,
      data: {
        sourceEmail: cleanSource,
        targetEmail: cleanTarget,
        role: sourceRole,
        divisionKey: divisionMap[cleanTarget] || null,
        status: 'ACTIVE',
        isAuthorizedDirector: finalDirs.length === 0 || finalDirs.indexOf(cleanTarget) !== -1,
        directorAllowlistConfigured: finalDirs.length > 0,
        targetHasPassword: targetHasPassword,
        syncedProperties: syncedProps
      },
      message: 'Synced Director access from ' + cleanSource + ' to ' + cleanTarget + '.'
    };
  }, 'Another user assignment update is in progress. Please retry.');
}

/**
 * Removes a user's role and division assignment from Script Properties.
 * Account deletion is permanent; deleted accounts are never auto-recreated.
 */
function deleteUserAssignmentConfig_(email, options) {
  options = options || {};
  if (!email || typeof email !== 'string') {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Email address is required.' } };
  }
  email = email.toLowerCase().trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Valid username/email address is required.' } };
  }
  if (typeof validateFreeTextField_ === 'function') {
    var emailErr = validateFreeTextField_(email, 'Email', 160, { allowNewlines: false });
    if (emailErr) return emailErr;
  }

  // Super admin protection against configured ADMIN_EMAILS
  var configuredAdmins = getAdminEmails_();
  if (configuredAdmins.indexOf(email) !== -1) {
    return { ok: false, error: { code: 'FORBIDDEN', message: 'Active super-admin accounts listed in ADMIN_EMAILS cannot be removed.' } };
  }

  return withConfigScriptLock_(function() {
    var roleMap = getUserRoleMap_();
    var divisionMap = getUserDivisionMap_();
    var statusMap = getUserStatusMap_();
    var pwdMap = getUserPasswordMap_();

    var prevRole = roleMap[email] || '';
    var prevDiv = divisionMap[email] || '';
    var prevStatus = statusMap[email] || '';
    var hadPwd = Object.prototype.hasOwnProperty.call(pwdMap, email);
    if (!prevRole && !prevDiv && !prevStatus && !hadPwd) {
      return { ok: false, error: { code: 'NOT_FOUND', message: 'Account "' + email + '" does not exist in user assignments.' } };
    }

    delete roleMap[email];
    delete divisionMap[email];
    delete statusMap[email];
    delete pwdMap[email];

    var props = PropertiesService.getScriptProperties();
    props.setProperty(PROP_KEYS.USER_ROLE_MAP, JSON.stringify(roleMap));
    props.setProperty(PROP_KEYS.USER_DIVISION_MAP, JSON.stringify(divisionMap));
    props.setProperty(PROP_KEYS.USER_STATUS_MAP, JSON.stringify(statusMap));
    props.setProperty(PROP_KEYS.USER_PASSWORD_MAP, JSON.stringify(pwdMap));
    bumpUserSessionEpochUnlocked_(email, props);

    Logger.log('Config: Removed user assignment for ' + email);
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'USER_ASSIGNMENT_DELETED',
        severity: 'HIGH',
        outcome: 'SUCCESS',
        actor: options.actorEmail || 'admin',
        actorKnown: Boolean(options.actorEmail),
        targetEntity: 'USER_ASSIGNMENT',
        resourceId: email,
        summary: 'Removed user assignment for ' + email + '.',
        meta: {
          beforeRole: prevRole,
          beforeDivision: prevDiv,
          beforeStatus: prevStatus
        }
      });
    }
    if (typeof bumpPortalSyncToken_ === 'function') {
      bumpPortalSyncToken_(['ADMIN', 'OVERVIEW', 'SPT']);
    }
    return {
      ok: true,
      message: 'User assignment removed successfully.'
    };
  }, 'Another user assignment update is in progress. Please retry.');
}

/**
 * Resets an existing user's password via PBKDF2-HMAC-SHA256 under ScriptLock.
 */
function resetUserPasswordConfig_(email, newPassword, options) {
  options = options || {};
  if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.toLowerCase().trim())) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Valid username/email address is required.' } };
  }
  email = email.toLowerCase().trim();
  if (typeof validateFreeTextField_ === 'function') {
    var resetEmailErr = validateFreeTextField_(email, 'Email', 160, { allowNewlines: false });
    if (resetEmailErr) return resetEmailErr;
  }

  if (!newPassword || typeof newPassword !== 'string' || newPassword.trim().length === 0 || newPassword.length < 8) {
    return { ok: false, error: { code: 'WEAK_PASSWORD', message: 'Password must be at least 8 characters long.' } };
  }
  if (newPassword.length > PASSWORD_MAX_LENGTH) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Password must not exceed ' + PASSWORD_MAX_LENGTH + ' characters.' } };
  }

  return withConfigScriptLock_(function() {
    var roleMap = getUserRoleMap_();
    var adminEmails = getAdminEmails_();
    var roleKey = roleMap[email] || (adminEmails.indexOf(email) !== -1 ? 'CEO' : null);
    if (!roleKey || !ROLES[roleKey]) {
      return { ok: false, error: { code: 'NOT_FOUND', message: 'Account "' + email + '" is not registered.' } };
    }

    var props = PropertiesService.getScriptProperties();
    var pwdMap = getUserPasswordMap_();
    pwdMap[email] = hashPassword_(newPassword);
    props.setProperty(PROP_KEYS.USER_PASSWORD_MAP, JSON.stringify(pwdMap));
    bumpUserSessionEpochUnlocked_(email, props);

    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'PASSWORD_RESET_BY_ADMIN',
        severity: 'HIGH',
        outcome: 'SUCCESS',
        actor: options.actorEmail || 'admin',
        actorKnown: Boolean(options.actorEmail),
        targetEntity: 'USER_PASSWORD_MAP',
        resourceId: email,
        summary: 'Administrator reset password for ' + email + ' (' + roleKey + ').'
      });
    }
    return {
      ok: true,
      data: { email: email, role: roleKey },
      message: 'Password updated successfully for ' + email + '.'
    };
  }, 'Another password update is in progress. Please retry.');
}

/**
 * Explicit Apps Script helper to provision or update Employee accounts
 * (read-only Sales -> Milestone scope) with caller-supplied passwords.
 * Usage in Apps Script Editor:
 *   setupSalesMilestoneEmployees_([
 *     { email: 'employee1@karthigeya.com', password: '<strong-unique-password-1>' },
 *     { email: 'employee2@karthigeya.com', password: '<strong-unique-password-2>' }
 *   ]);
 */
function setupSalesMilestoneEmployees_(employeeAccounts) {
  if (!Array.isArray(employeeAccounts) || employeeAccounts.length === 0) {
    throw new Error('Provide an array of { email, password } objects for Employee accounts.');
  }
  var results = [];
  for (var i = 0; i < employeeAccounts.length; i++) {
    var item = employeeAccounts[i] || {};
    var pwd = typeof item.password === 'string' ? item.password : '';
    if (pwd.trim().length === 0 || pwd.length < 8) {
      throw new Error('Each employee account requires an explicit password of at least 8 characters.');
    }
    var res = saveUserAssignmentConfig_(
      item.email,
      'SALES',
      'EMPLOYEE',
      item.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
      pwd,
      { actorEmail: 'apps-script-setup' }
    );
    if (!res || !res.ok) {
      throw new Error('Failed to save employee account ' + (item.email || '') + ': ' + ((res && res.error && res.error.message) || 'Unknown error'));
    }
    results.push({ email: res.data.email, role: 'Employee', status: res.data.status });
  }
  Logger.log('Configured ' + results.length + ' read-only Sales -> Milestone Employee account(s).');
  return { ok: true, accounts: results };
}

/**
 * Explicit bootstrap helper requiring caller-supplied configuration.
 * Contains zero hardcoded passwords or default account seeds.
 */
function setupInitialScriptProperties_(bootstrapConfig) {
  if (!bootstrapConfig || typeof bootstrapConfig !== 'object') {
    throw new Error('Explicit bootstrapConfig object is required. Default password seeding has been removed.');
  }
  var adminList = normalizeEmailListDedup_(bootstrapConfig.adminEmails, []);
  if (adminList.length === 0) {
    throw new Error('At least one administrator email is required in bootstrapConfig.adminEmails.');
  }
  var workbookId = String(bootstrapConfig.workbookId || '').trim();
  if (!workbookId) {
    throw new Error('workbookId is required in bootstrapConfig.');
  }
  var oauthClientId = String(bootstrapConfig.oauthClientId || '').trim();
  var roleMap = normalizeEmailKeyMap_(bootstrapConfig.roleMap || {});
  var divisionMap = normalizeEmailKeyMap_(bootstrapConfig.divisionMap || {});
  var statusMap = normalizeEmailKeyMap_(bootstrapConfig.statusMap || {});
  var pwdMap = {};
  if (bootstrapConfig.passwords && typeof bootstrapConfig.passwords === 'object') {
    for (var em in bootstrapConfig.passwords) {
      if (!bootstrapConfig.passwords.hasOwnProperty(em)) continue;
      var norm = String(em || '').toLowerCase().trim();
      var pw = String(bootstrapConfig.passwords[em] || '').trim();
      if (norm && pw) {
        pwdMap[norm] = hashPassword_(pw);
      }
    }
  }

  var props = PropertiesService.getScriptProperties();
  var nextProps = {
    'WORKBOOK_ID': workbookId,
    'USER_ROLE_MAP': JSON.stringify(roleMap),
    'USER_DIVISION_MAP': JSON.stringify(divisionMap),
    'USER_STATUS_MAP': JSON.stringify(statusMap),
    'USER_PASSWORD_MAP': JSON.stringify(pwdMap),
    'ADMIN_EMAILS': adminList.join(','),
    'SMS_PROVIDER': 'SIMULATED'
  };
  if (oauthClientId) nextProps[PROP_KEYS.OAUTH_CLIENT_ID] = oauthClientId;
  props.setProperties(nextProps);
  Logger.log('Script Properties initialized explicitly for ' + adminList.length + ' admin(s).');
  return { ok: true, adminCount: adminList.length, hashedPasswordCount: Object.keys(pwdMap).length };
}

/**
 * Normalizes existing stored Script Property keys without inserting default accounts or passwords,
 * and reports legacy unsalted password hashes requiring admin reset or Google Sign-In cutover.
 */
function migrateDefaultUserAssignments_() {
  var existingRoles = getUserRoleMap_();
  var existingDivs = getUserDivisionMap_();
  var existingStatus = getUserStatusMap_();
  var formatAudit = inspectStoredPasswordFormats_();

  var props = PropertiesService.getScriptProperties();
  props.setProperties({
    'USER_ROLE_MAP': JSON.stringify(existingRoles),
    'USER_DIVISION_MAP': JSON.stringify(existingDivs),
    'USER_STATUS_MAP': JSON.stringify(existingStatus)
  });

  return {
    ok: true,
    normalizedAccountsCount: Object.keys(existingRoles).length,
    passwordFormatAudit: {
      total: formatAudit.total,
      pbkdf2: formatAudit.pbkdf2,
      legacySha256: formatAudit.legacySha256,
      unknownOrMalformed: formatAudit.unknownOrMalformed
    }
  };
}

/**
 * Read-only Super-Admin infrastructure & configuration security check (Phase 2G).
 * Returns sanitized booleans, counts, collision warnings, and governance notes only;
 * never exposes secret values, hashes, OAuth secrets, or full Drive/Sheet IDs.
 */
function getInfrastructureSecurityStatusForUser_(userProfile, options) {
  if (typeof enforceSuperAdmin_ === 'function') {
    var adminErr = enforceSuperAdmin_(userProfile);
    if (adminErr) return adminErr;
  } else if (!userProfile || !userProfile.authenticated || userProfile.isAdmin !== true) {
    return errorResponse_('FORBIDDEN', 'Super-admin authorization is strictly required.');
  }
  options = options || {};

  var envLabel = getEnvironmentLabel_();
  var envUpper = String(envLabel || '').toUpperCase().trim();
  var stagingSafe = isStagingSafeMode_();
  var emailsDisabled = isExternalEmailsDisabled_();
  var allowNotif = getAllowedNotificationEmails_();

  var rawWb = String(getScriptProp_(PROP_KEYS.WORKBOOK_ID) || '').trim();
  var wbId = getWorkbookId_();
  var rawMouldWb = String(getScriptProp_(PROP_KEYS.MOULD_WORKBOOK_ID) || '').trim();
  var mouldWbId = getMouldWorkbookId_();
  var rawBomWb = String(getScriptProp_('BOM_COSTING_WORKBOOK_ID') || '').trim();
  var bomWbId = isValidDriveOrSheetId_(rawBomWb) ? rawBomWb : '';
  var rawAuditWb = String(getScriptProp_(PROP_KEYS.SECURITY_AUDIT_SPREADSHEET_ID) || '').trim();
  var auditWbId = isValidDriveOrSheetId_(rawAuditWb) ? rawAuditWb : '';

  var policyCfg = getJsonProp_(PROP_KEYS.PURCHASE_POLICY_CONFIG, null);
  var rawAttFolder = (policyCfg && policyCfg.attachmentsFolderId) ? String(policyCfg.attachmentsFolderId).trim() : '';
  var attFolderValid = Boolean(rawAttFolder && isValidDriveOrSheetId_(rawAttFolder));

  var cid = getOAuthClientId_();
  var csec = getOAuthClientSecret_();
  var oauthClientIdConfigured = Boolean(cid && /^[\w.-]+\.apps\.googleusercontent\.com$/i.test(cid));
  var oauthClientSecretConfigured = Boolean(csec && csec.length >= 16);

  var legacyShaDisabled = String(getScriptProp_(PROP_KEYS.DISABLE_LEGACY_SHA256_LOGIN) || '').toLowerCase().trim() === 'true';
  var allowedHds = getAllowedGoogleHostedDomains_();
  var allowedEmails = getAllowedGoogleEmails_();
  var adminEmails = getAdminEmails_();
  var fmt = inspectStoredPasswordFormats_();

  var auditWorkbookCollision = Boolean(
    auditWbId && (
      (wbId && auditWbId === wbId) ||
      (mouldWbId && auditWbId === mouldWbId) ||
      (bomWbId && auditWbId === bomWbId)
    )
  );

  var warnings = [];
  if (envUpper === 'STAGING' && (!stagingSafe || !emailsDisabled)) {
    warnings.push({
      code: 'STAGING_ISOLATION_INCOMPLETE',
      severity: 'HIGH',
      message: 'ENVIRONMENT_NAME is STAGING but STAGING_SAFE_MODE or DISABLE_EXTERNAL_EMAILS is not enabled.'
    });
  }
  if (envUpper === 'PRODUCTION' && (stagingSafe || emailsDisabled)) {
    warnings.push({
      code: 'PRODUCTION_STAGING_FLAG_CONFLICT',
      severity: 'HIGH',
      message: 'ENVIRONMENT_NAME is PRODUCTION while staging safety flags remain enabled.'
    });
  }
  if (auditWorkbookCollision) {
    warnings.push({
      code: 'AUDIT_WORKBOOK_COLLISION',
      severity: 'CRITICAL',
      message: 'SECURITY_AUDIT_SPREADSHEET_ID must be separate from operational WORKBOOK_ID, MOULD_WORKBOOK_ID, and BOM_COSTING_WORKBOOK_ID.'
    });
  }
  if (!oauthClientIdConfigured || !oauthClientSecretConfigured) {
    warnings.push({
      code: 'OAUTH_CONFIG_INCOMPLETE',
      severity: 'HIGH',
      message: 'Server-side Google OAuth client ID or client secret is missing or invalid in Script Properties.'
    });
  }
  if (allowedHds.length === 0 && allowedEmails.length === 0) {
    warnings.push({
      code: 'GOOGLE_DOMAIN_ALLOWLIST_EMPTY',
      severity: 'MEDIUM',
      message: 'Neither ALLOWED_GOOGLE_HD nor ALLOWED_GOOGLE_EMAILS is set.'
    });
  }
  if (!legacyShaDisabled) {
    warnings.push({
      code: 'LEGACY_SHA256_NOT_DISABLED',
      severity: 'HIGH',
      message: 'DISABLE_LEGACY_SHA256_LOGIN is not set to true.'
    });
  }
  if (fmt.legacySha256 > 0 || fmt.unknownOrMalformed > 0) {
    warnings.push({
      code: 'LEGACY_OR_MALFORMED_PASSWORDS_PRESENT',
      severity: 'HIGH',
      message: 'Stored USER_PASSWORD_MAP contains legacy SHA-256 or malformed entries requiring reset/cutover.'
    });
  }
  if (!attFolderValid) {
    warnings.push({
      code: 'ATTACHMENTS_FOLDER_UNCONFIGURED',
      severity: 'MEDIUM',
      message: 'PURCHASE_POLICY_CONFIG.attachmentsFolderId is unset (uploads fail closed safely).'
    });
  }
  if (!auditWbId) {
    warnings.push({
      code: 'SECURITY_AUDIT_SHEET_UNCONFIGURED',
      severity: 'MEDIUM',
      message: 'Dedicated SECURITY_AUDIT_SPREADSHEET_ID is not provisioned yet.'
    });
  }

  var runtimeScriptIdConfigured = false;
  var redirectUriFormatValid = false;
  try {
    if (typeof ScriptApp !== 'undefined' && typeof ScriptApp.getScriptId === 'function') {
      var sid = String(ScriptApp.getScriptId() || '').trim();
      runtimeScriptIdConfigured = Boolean(sid);
      redirectUriFormatValid = /^[A-Za-z0-9_-]{20,120}$/.test(sid);
    }
  } catch (eSid) {}

  if (typeof recordSecurityEvent_ === 'function') {
    recordSecurityEvent_({
      category: 'ADMIN',
      eventType: 'INFRASTRUCTURE_STATUS_INSPECTED',
      severity: 'INFO',
      outcome: 'SUCCESS',
      actor: userProfile.email,
      actorKnown: true,
      actorRole: userProfile.role || '',
      targetEntity: 'INFRASTRUCTURE_CONFIG',
      summary: 'Super Admin inspected sanitized infrastructure security status (' + envLabel + ').',
      meta: { warningCount: warnings.length, environmentLabel: envLabel }
    });
  }

  return {
    ok: true,
    data: {
      environment: {
        environmentLabel: envLabel,
        stagingSafeMode: stagingSafe,
        externalEmailsDisabled: emailsDisabled,
        allowedNotificationEmailsCount: allowNotif.length
      },
      workbooksAndStorage: {
        workbookConfigured: Boolean(wbId),
        workbookIdValid: wbId ? true : !rawWb,
        mouldWorkbookConfigured: Boolean(rawMouldWb ? isValidDriveOrSheetId_(rawMouldWb) : wbId),
        mouldWorkbookDistinct: Boolean(wbId && rawMouldWb && isValidDriveOrSheetId_(rawMouldWb) && rawMouldWb !== wbId),
        bomWorkbookConfigured: Boolean(bomWbId),
        bomWorkbookIdValid: bomWbId ? true : !rawBomWb,
        attachmentsFolderConfigured: attFolderValid,
        securityAuditSinkConfigured: Boolean(auditWbId),
        auditWorkbookCollision: auditWorkbookCollision
      },
      authAndOAuth: {
        oauthClientIdConfigured: oauthClientIdConfigured,
        oauthClientSecretConfigured: oauthClientSecretConfigured,
        redirectUriFormatValid: redirectUriFormatValid,
        runtimeScriptIdConfigured: runtimeScriptIdConfigured,
        legacySha256Disabled: legacyShaDisabled,
        allowedHostedDomainsCount: allowedHds.length,
        allowedGoogleEmailsCount: allowedEmails.length,
        adminEmailsCount: adminEmails.length,
        pbkdf2Classification: PBKDF2_SECURITY_STATUS,
        passwordFormatCounts: {
          total: fmt.total,
          pbkdf2: fmt.pbkdf2,
          legacySha256: fmt.legacySha256,
          unknownOrMalformed: fmt.unknownOrMalformed
        }
      },
      deploymentGovernance: {
        webappAccessSetting: 'ANYONE_ANONYMOUS',
        webappAccessReviewNote: 'Kept ANYONE_ANONYMOUS so custom KTPL sign-in page stays reachable before auth; review restricting to ANYONE or DOMAIN before production cutover.',
        consentReviewRequiredOnDeploy: true,
        consentReviewNote: 'Adding https://www.googleapis.com/auth/script.send_mail in appsscript.json requires reviewing and authorizing the updated Google OAuth consent prompt upon deployment.'
      },
      warnings: warnings
    }
  };
}

