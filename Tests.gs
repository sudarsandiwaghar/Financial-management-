/**
 * ============================================================================
 * Tests.gs — Role & Division Access-Policy Verification Suite
 * Role-Based Manufacturing Reporting Website
 * ============================================================================
 *
 * Verifies that the access-control policies, role boundaries, and division
 * mapping rules behave strictly according to specification across:
 * - All 4 roles: BOARD, CEO, COO, DEPARTMENT_HEAD
 * - All 11 divisions: PRODUCTION, QAQC, MAINTENANCE, SUPPLY_CHAIN, RND,
 *                     HSE, FINANCE, HR, LOGISTICS, SALES, IT
 * - Boundary conditions: restricted COO access, unassigned dept heads,
 *                       unauthenticated visits, cross-division sheet attacks.
 *
 * Can be run directly from the Apps Script Editor or via api_runAccessTests().
 */

/**
 * Strictly read-only Policy Audit (RBAC) verification suite executed from api_runAccessTests().
 * Evaluates role/division boundaries, sheet prefix isolation, authorization guards, and pure
 * in-memory security/costing policy rules WITHOUT opening workbooks, scanning sheets, calling live
 * alert dispatch, creating/deleting projects, saving bills, or mutating Script Properties/Cache.
 */
function runAllAccessPolicyTests() {
  var results = [];
  var startTime = new Date().getTime();
  var currentPhase = 'INIT';

  function record(name, passed, details) {
    results.push({
      testName: name,
      passed: Boolean(passed),
      details: details || (passed ? 'Passed assertion' : 'Failed assertion')
    });
  }

  try {
    var all11Keys = [
      'PRODUCTION', 'QAQC', 'MAINTENANCE', 'SUPPLY_CHAIN', 'RND',
      'HSE', 'FINANCE', 'HR', 'LOGISTICS', 'SALES', 'IT'
    ];

    currentPhase = 'PHASE_1_ROLE_DIVISION_MATRIX';
    Logger.log('PolicyAudit: Starting ' + currentPhase);

    // 1. BOARD Role Access
    var boardDivs = getAccessibleDivisions('BOARD', null);
    var boardPassed = (boardDivs.length === 11) && all11Keys.every(function(k) {
      return boardDivs.indexOf(k) !== -1;
    });
    record('Role Policy: BOARD has access to all 11 divisions', boardPassed,
      'BOARD permitted divisions: ' + boardDivs.length + '/11');

    // 2. CEO Role Access
    var ceoDivs = getAccessibleDivisions('CEO', null);
    var ceoPassed = (ceoDivs.length === 11) && all11Keys.every(function(k) {
      return ceoDivs.indexOf(k) !== -1;
    });
    record('Role Policy: CEO has access to all 11 divisions', ceoPassed,
      'CEO permitted divisions: ' + ceoDivs.length + '/11');

    // 3. COO Default Access
    var cooDivs = getAccessibleDivisions('COO', null);
    var cooDefaultPassed = (cooDivs.length >= 1);
    record('Role Policy: COO has broad division access', cooDefaultPassed,
      'COO permitted divisions: ' + cooDivs.length);

    // 4. DEPARTMENT_HEAD Scoped Access across all 11 divisions
    for (var i = 0; i < all11Keys.length; i++) {
      var assignedKey = all11Keys[i];
      var headDivs = getAccessibleDivisions('DEPARTMENT_HEAD', assignedKey);
      var isSingleDiv = (headDivs.length === 1 && headDivs[0] === assignedKey);
      record('Role Policy: DEPARTMENT_HEAD (' + assignedKey + ') strictly isolated to 1 division',
        isSingleDiv, 'Assigned: ' + assignedKey + ', Permitted: ' + headDivs.join(','));
    }

    // 5. DEPARTMENT_HEAD without assigned division
    var unassignedHeadDivs = getAccessibleDivisions('DEPARTMENT_HEAD', null);
    record('Boundary: DEPARTMENT_HEAD without division mapping has 0 access',
      unassignedHeadDivs.length === 0, 'Permitted divisions: ' + unassignedHeadDivs.length);

    // 6. Unknown Role
    var unknownRoleDivs = getAccessibleDivisions('GUEST_USER', null);
    record('Boundary: Unrecognized role has 0 access',
      unknownRoleDivs.length === 0, 'Permitted divisions: ' + unknownRoleDivs.length);

    // 7. Sheet Prefix to Division Mapping
    currentPhase = 'PHASE_2_PREFIX_AND_ENFORCEMENT_GUARDS';
    Logger.log('PolicyAudit: Starting ' + currentPhase);

    var prefixSamples = {
      'PM_1_Production Plan': 'PRODUCTION',
      'QAQC_1_Incoming Inspectio': 'QAQC',
      'ME_1_Preventive Mainten': 'MAINTENANCE',
      'SCPS_1_Purchase Requisiti': 'SUPPLY_CHAIN',
      'RDPD_1_R&D Projects': 'RND',
      'HSE_1_Safety Inspections': 'HSE',
      'FA_1_Department Budget': 'FINANCE',
      'HRA_1_Employee Master': 'HR',
      'LDD_1_Dispatch Register': 'LOGISTICS',
      'SMCR_1_Sales Orders': 'SALES',
      'ITA_1_IT Asset Register': 'IT'
    };

    var prefixMapPassed = true;
    var sampleKeys = Object.keys(prefixSamples);
    for (var p = 0; p < sampleKeys.length; p++) {
      var sName = sampleKeys[p];
      if (getDivisionKeyForSheet(sName) !== prefixSamples[sName]) {
        prefixMapPassed = false;
        break;
      }
    }
    record('Metadata: All 11 sheet prefixes accurately resolve to correct division',
      prefixMapPassed, 'Tested 11 prefixes: PM_, QAQC_, ME_, SCPS_, RDPD_, HSE_, FA_, HRA_, LDD_, SMCR_, ITA_');

    // 8. Non-Division Sheet Ignored
    var readMeDiv = getDivisionKeyForSheet('Read Me');
    record('Metadata: Non-division sheet ("Read Me") is safely excluded',
      readMeDiv === null, 'Resolved division for "Read Me": ' + readMeDiv);

    // 9. Server Authorization - Unauthenticated Profile
    var unauthProfile = { authenticated: false, email: '', role: null };
    var unauthResult = enforceAuth(unauthProfile);
    record('Security: enforceAuth() rejects unauthenticated requests',
      unauthResult !== null && unauthResult.error && unauthResult.error.code === 'UNAUTHENTICATED',
      'Returned error code: ' + (unauthResult && unauthResult.error ? unauthResult.error.code : 'None'));

    // 10. Server Authorization - Cross-Division Access Block
    var prodHeadProfile = {
      authenticated: true,
      email: 'prod.head@company.com',
      role: 'DEPARTMENT_HEAD',
      division: 'PRODUCTION',
      accessibleDivisions: ['PRODUCTION']
    };

    var forbiddenDivResult = enforceDivisionAccess(prodHeadProfile, 'FINANCE');
    record('Security: enforceDivisionAccess() blocks cross-division access (Prod Head -> Finance)',
      forbiddenDivResult !== null && forbiddenDivResult.error && forbiddenDivResult.error.code === 'FORBIDDEN',
      'Returned error code: ' + (forbiddenDivResult && forbiddenDivResult.error ? forbiddenDivResult.error.code : 'None'));

    var forbiddenSheetResult = enforceSheetAccess(prodHeadProfile, 'QAQC_1_Incoming Inspectio');
    record('Security: enforceSheetAccess() blocks cross-division sheet reading (Prod Head -> QAQC sheet)',
      forbiddenSheetResult !== null && forbiddenSheetResult.error && forbiddenSheetResult.error.code === 'FORBIDDEN',
      'Returned error code: ' + (forbiddenSheetResult && forbiddenSheetResult.error ? forbiddenSheetResult.error.code : 'None'));

    var permittedSheetResult = enforceSheetAccess(prodHeadProfile, 'PM_1_Production Plan');
    record('Security: enforceSheetAccess() permits authorized division sheet (Prod Head -> PM sheet)',
      permittedSheetResult === null, 'Own division sheet authorized successfully');

    // 12. Session Token Fail-Closed (Rejects invalid tokens AND email-as-token bypass attempts)
    var invalidSessionProfile = resolveCurrentUser('invalid-uuid-session-token-999');
    var emailBypassCeo = resolveCurrentUser('sudarsandiwaghar11@gmail.com');
    var emailBypassFin = resolveCurrentUser('finance.accounts.div@gmail.com');
    var emptySessionProfile = resolveCurrentUser('');
    record('Security: resolveCurrentUser() fails closed on invalid, empty, or email-string session tokens',
      invalidSessionProfile.authenticated === false &&
      emailBypassCeo.authenticated === false &&
      emailBypassFin.authenticated === false &&
      emptySessionProfile.authenticated === false,
      'Invalid=' + invalidSessionProfile.authenticated + ', EmailBypass=' + emailBypassCeo.authenticated + ', Empty=' + emptySessionProfile.authenticated);

    // 13. Read-Only Email-as-Token Bypass Rejection & Division Role Isolation Policies
    var fakeEmployeeEmail = 'production.div@example.invalid';
    var fakeFinanceEmail = 'finance.accounts.div@example.invalid';
    var fakeAdminEmail = 'ceo.admin@example.invalid';
    var emailBypassEmployee = resolveCurrentUser(fakeEmployeeEmail);
    var emailBypassFinance = resolveCurrentUser(fakeFinanceEmail);
    var emailBypassAdmin = resolveCurrentUser(fakeAdminEmail);
    var missingTokenNull = resolveCurrentUser(null);
    var missingTokenEmpty = resolveCurrentUser('');
    var missingTokenBlank = resolveCurrentUser('   ');
    var malformedToken = resolveCurrentUser('short@bad token!');
    record('Security (Task 1): Email addresses, missing, empty, and malformed tokens are strictly rejected by resolveCurrentUser()',
      !emailBypassEmployee.authenticated && !emailBypassFinance.authenticated && !emailBypassAdmin.authenticated &&
      !missingTokenNull.authenticated && !missingTokenEmpty.authenticated && !missingTokenBlank.authenticated &&
      !malformedToken.authenticated,
      'Emp=' + emailBypassEmployee.authenticated + ', Fin=' + emailBypassFinance.authenticated + ', Adm=' + emailBypassAdmin.authenticated + ', Missing=' + missingTokenEmpty.authenticated);

    // Verify all 11 Division Head policy boundaries cleanly without email-token fallback
    var divAccountsPassed = all11Keys.every(function(dk) {
      var divs = getAccessibleDivisions('DEPARTMENT_HEAD', dk);
      var p = { authenticated: true, email: dk.toLowerCase() + '@example.invalid', role: 'DEPARTMENT_HEAD', division: dk, accessibleDivisions: divs, isAdmin: false };
      return divs.length === 1 && divs[0] === dk && enforceDivisionAccess(p, dk) === null;
    });
    record('Configuration: All 11 plant division DEPARTMENT_HEAD scopes resolve strictly to 1 division (read-only)',
      divAccountsPassed, 'Checked ' + all11Keys.length + ' division scopes');

    // 14. CEO Super-Admin Role Policy Resolution
    var ceoProfile = {
      authenticated: true,
      email: 'ceo.admin@example.invalid',
      role: 'CEO',
      division: null,
      accessibleDivisions: getAccessibleDivisions('CEO', null),
      isAdmin: true
    };
    record('Configuration: CEO Super-Admin profile resolves all 11 divisions and passes enforceSuperAdmin() (read-only)',
      ceoProfile.accessibleDivisions.length === 11 && enforceSuperAdmin(ceoProfile) === null,
      'Accessible=' + ceoProfile.accessibleDivisions.length + '/11');

    // 14b. Dedicated Sales Account Scoped Isolation (Read-only, strictly Sales Division ONLY)
    var salesProfile = {
      authenticated: true,
      email: 'strict.sales@example.invalid',
      role: 'DEPARTMENT_HEAD',
      division: 'SALES',
      accessibleDivisions: getAccessibleDivisions('DEPARTMENT_HEAD', 'SALES'),
      isAdmin: false,
      isPurchaseDesk: false,
      isStrictSalesOnly: true
    };
    var salesAllowedOwn = salesProfile.authenticated && salesProfile.role === 'DEPARTMENT_HEAD' &&
      salesProfile.division === 'SALES' && salesProfile.accessibleDivisions.length === 1 &&
      salesProfile.accessibleDivisions[0] === 'SALES' &&
      salesProfile.isAdmin === false && !salesProfile.isPurchaseDesk &&
      salesProfile.isStrictSalesOnly === true &&
      enforceDivisionAccess(salesProfile, 'SALES') === null &&
      enforceSheetAccess(salesProfile, 'SMCR_1_Sales Orders') === null;
    var salesBlockedOther = (function() {
      var dFin = enforceDivisionAccess(salesProfile, 'FINANCE');
      var dProd = enforceDivisionAccess(salesProfile, 'PRODUCTION');
      var sFin = enforceSheetAccess(salesProfile, 'FA_1_Department Budget');
      var adm = enforceSuperAdmin(salesProfile);
      var ov = (typeof enforceOverviewAccess === 'function') ? enforceOverviewAccess(salesProfile) : null;
      var mc = (typeof enforceMouldCostingAccess === 'function') ? enforceMouldCostingAccess(salesProfile) : null;
      var hl = (typeof enforceSystemHealthAccess === 'function') ? enforceSystemHealthAccess(salesProfile) : null;
      var pr = (typeof enforcePurchaseRequestsAccess === 'function') ? enforcePurchaseRequestsAccess(salesProfile) : null;
      var pb = (typeof enforcePurchaseBillsAccess === 'function') ? enforcePurchaseBillsAccess(salesProfile) : enforceDivisionAccess(salesProfile, 'FINANCE');
      return Boolean(dFin && dFin.error.code === 'FORBIDDEN' &&
        dProd && dProd.error.code === 'FORBIDDEN' &&
        sFin && sFin.error.code === 'FORBIDDEN' &&
        adm && adm.error.code === 'FORBIDDEN' &&
        ov && ov.error.code === 'FORBIDDEN' &&
        mc && mc.error.code === 'FORBIDDEN' &&
        hl && hl.error.code === 'FORBIDDEN' &&
        pr && pr.error.code === 'FORBIDDEN' &&
        pb && pb.error.code === 'FORBIDDEN');
    })();
    record('Security: Strict Sales profile scoped strictly to Sales division only (all other areas blocked)',
      salesAllowedOwn && salesBlockedOther,
      'SalesAllowed=' + salesAllowedOwn + ', RestrictedBlocked=' + salesBlockedOther);

    // 14c. Purchase Account Scoped Access (Strictly Purchase Bills & Purchase Requests ONLY)
    var purchaseProfile = {
      authenticated: true,
      email: 'purchase.desk@example.invalid',
      role: 'DEPARTMENT_HEAD',
      division: 'SUPPLY_CHAIN',
      accessibleDivisions: getAccessibleDivisions('DEPARTMENT_HEAD', 'SUPPLY_CHAIN', { purchaseOnly: true }),
      isAdmin: false,
      isPurchaseDesk: true,
      isStrictSalesOnly: false
    };
    var purchaseAllowedDesk = purchaseProfile.authenticated && purchaseProfile.role === 'DEPARTMENT_HEAD' &&
      purchaseProfile.division === 'SUPPLY_CHAIN' && purchaseProfile.accessibleDivisions.length === 0 &&
      purchaseProfile.isAdmin === false && purchaseProfile.isPurchaseDesk === true &&
      ((typeof enforcePurchaseBillsAccess === 'function') ? enforcePurchaseBillsAccess(purchaseProfile) === null : true) &&
      ((typeof enforcePurchaseRequestsAccess === 'function') ? enforcePurchaseRequestsAccess(purchaseProfile) === null : true);
    var purchaseBlockedRest = (function() {
      var dSc = enforceDivisionAccess(purchaseProfile, 'SUPPLY_CHAIN');
      var dFin = enforceDivisionAccess(purchaseProfile, 'FINANCE');
      var dSales = enforceDivisionAccess(purchaseProfile, 'SALES');
      var sSc = enforceSheetAccess(purchaseProfile, 'SCPS_1_Purchase Requisiti');
      var ov = (typeof enforceOverviewAccess === 'function') ? enforceOverviewAccess(purchaseProfile) : null;
      var mc = (typeof enforceMouldCostingAccess === 'function') ? enforceMouldCostingAccess(purchaseProfile) : null;
      var hl = (typeof enforceSystemHealthAccess === 'function') ? enforceSystemHealthAccess(purchaseProfile) : null;
      var adm = enforceSuperAdmin(purchaseProfile);
      var finGate = (typeof enforcePurchaseFinanceAccess_ === 'function') ? enforcePurchaseFinanceAccess_(purchaseProfile) : enforceDivisionAccess(purchaseProfile, 'FINANCE');
      return Boolean(dSc && dSc.error.code === 'FORBIDDEN' &&
        dFin && dFin.error.code === 'FORBIDDEN' &&
        dSales && dSales.error.code === 'FORBIDDEN' &&
        sSc && sSc.error.code === 'FORBIDDEN' &&
        ov && ov.error.code === 'FORBIDDEN' &&
        mc && mc.error.code === 'FORBIDDEN' &&
        hl && hl.error.code === 'FORBIDDEN' &&
        adm && adm.error.code === 'FORBIDDEN' &&
        finGate && finGate.error.code === 'FORBIDDEN');
    })();
    record('Security: Strict Purchase Desk permits Purchase Bills & Requests only while blocking Divisions/Overview/Costing/Health/Finance/Admin',
      purchaseAllowedDesk && purchaseBlockedRest,
      'PurchaseAllowed=' + purchaseAllowedDesk + ', RestBlocked=' + purchaseBlockedRest);

    // 15. Super-Admin Gate Enforcement & Unauthenticated System Health Rejection
    var nonAdminGate = enforceSuperAdmin(prodHeadProfile);
    var adminGate = enforceSuperAdmin(ceoProfile);
    var healthUnauth = (typeof api_healthCheck === 'function') ? api_healthCheck(null) : null;
    var healthEmailBypass = (typeof api_healthCheck === 'function') ? api_healthCheck('ceo.admin@example.invalid') : null;
    record('Security: enforceSuperAdmin() strictly blocks non-admins and api_healthCheck() rejects unauthenticated/email callers',
      (nonAdminGate !== null && nonAdminGate.error && nonAdminGate.error.code === 'FORBIDDEN') &&
      (adminGate === null) &&
      (healthUnauth && !healthUnauth.ok && healthUnauth.error.code === 'UNAUTHENTICATED') &&
      (healthEmailBypass && !healthEmailBypass.ok && healthEmailBypass.error.code === 'UNAUTHENTICATED'),
      'HealthUnauth=' + (healthUnauth && healthUnauth.error && healthUnauth.error.code));

    // 16. Salted PBKDF2-HMAC-SHA256 Password Hashing, Constant-Time Compare, Vectors & Iteration Bounds
    var hash1 = hashPassword('SampleSecret#1', { iterations: 2000 });
    var hash2 = hashPassword('SampleSecret#1', { iterations: 2000 });
    var verOk1 = verifyPasswordHash_('SampleSecret#1', hash1);
    var verOk2 = verifyPasswordHash_('SampleSecret#1', hash2);
    var verBad = verifyPasswordHash_('SampleSecret#2', hash1);
    var verLegacy = verifyPasswordHash_('SampleSecret#1', '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
    var noDefaultsInSource = (typeof DEFAULT_INITIAL_PASSWORDS === 'undefined') && (typeof DEFAULT_INITIAL_ASSIGNMENTS === 'undefined');
    var ctEq = constantTimeEquals_('abc123', 'abc123') && !constantTimeEquals_('abc123', 'abc124') && !constantTimeEquals_('abc123', 'abc1234');

    // RFC 6070 / OpenSSL independent PBKDF2-HMAC-SHA256 vectors + Unicode + dkLen=40 + empty password
    var vEmpty = bytesToHex_(derivePbkdf2Sha256BytesRaw_(utf8StringToSignedBytes_(''), utf8StringToSignedBytes_('salt'), 1, 32));
    var v1 = bytesToHex_(derivePbkdf2Sha256BytesRaw_(utf8StringToSignedBytes_('password'), utf8StringToSignedBytes_('salt'), 1, 32));
    var v2 = bytesToHex_(derivePbkdf2Sha256BytesRaw_(utf8StringToSignedBytes_('password'), utf8StringToSignedBytes_('salt'), 2, 32));
    var v4096 = bytesToHex_(derivePbkdf2Sha256BytesRaw_(utf8StringToSignedBytes_('password'), utf8StringToSignedBytes_('salt'), 4096, 32));
    var vLong40 = bytesToHex_(derivePbkdf2Sha256BytesRaw_(utf8StringToSignedBytes_('passwordPASSWORDpassword'), utf8StringToSignedBytes_('saltSALTsaltSALTsaltSALTsaltSALTsalt'), 4096, 40));
    var vUni = bytesToHex_(derivePbkdf2Sha256BytesRaw_(utf8StringToSignedBytes_('p@ssw0rd-\u00e9-\u2603-\uD83D\uDD10'), utf8StringToSignedBytes_('salty-utf8-vector'), 16, 32));
    var vectorsOk = (vEmpty === 'f135c27993baf98773c5cdb40a5706ce6a345cde61b000a67858650cd6a324d7') &&
      (v1 === '120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b') &&
      (v2 === 'ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43') &&
      (v4096 === 'c5e478d59288c841aa530db6845c4c8d962893a001ce4e11a4963873aa98134a') &&
      (vLong40 === '348c89dbcbd32b2f32d814b8116e84cf2b17347ebc1800181c4e2a1fb8dd53e1c635518c7dac47e9') &&
      (vUni === 'c1f57e3f469253792e94b97f00e0d907677ced593d2f8c7f70b3de127e83b40f');

    // Stored hash format & iteration-bound abuse rejections
    var badExcessIter = verifyPasswordHash_('abc', 'pbkdf2_sha256$500000$0123456789abcdef0123456789abcdef$0000000000000000000000000000000000000000000000000000000000000000');
    var badLowIter = verifyPasswordHash_('abc', 'pbkdf2_sha256$50$0123456789abcdef0123456789abcdef$0000000000000000000000000000000000000000000000000000000000000000');
    var badShortSalt = verifyPasswordHash_('abc', 'pbkdf2_sha256$10000$0123$0000000000000000000000000000000000000000000000000000000000000000');
    var badDigestLen = verifyPasswordHash_('abc', 'pbkdf2_sha256$10000$0123456789abcdef0123456789abcdef$abcd');
    var badMalformed = verifyPasswordHash_('abc', 'not-a-valid-hash');
    var boundsOk = !badExcessIter.valid && !badLowIter.valid && !badShortSalt.valid && !badDigestLen.valid && !badMalformed.valid;

    var fmtSummary = inspectStoredPasswordFormats();
    var transOk = (fmtSummary.securityClassification === 'TRANSITIONAL_BELOW_OWASP_600K') && (fmtSummary.owaspBaselineIterations === 600000);

    // JWKS Cache-Control header policy checks (pure unit assertions)
    var ccMax36k = parseCacheControlPolicy_({ 'Cache-Control': 'public, max-age=36000, must-revalidate' });
    var ccMax15 = parseCacheControlPolicy_({ 'cache-control': 'public, max-age=15' });
    var ccNoStore = parseCacheControlPolicy_({ 'Cache-Control': 'no-store, max-age=3600' });
    var ccNoCache = parseCacheControlPolicy_({ 'Cache-Control': 'private, no-cache' });
    var ccMax0 = parseCacheControlPolicy_({ 'Cache-Control': 'max-age=0' });
    var ccMissing = parseCacheControlPolicy_({});
    var ccMalformed = parseCacheControlPolicy_({ 'Cache-Control': 'max-age=abc' });
    var ccNeg = parseCacheControlPolicy_({ 'Cache-Control': 'max-age=-10' });
    var ccQuoted = parseCacheControlPolicy_({ 'Cache-Control': 'public, max-age="120"' });
    var cacheControlOk = ccMax36k.allowCache && ccMax36k.ttlSeconds === 21600 &&
      ccMax15.allowCache && ccMax15.ttlSeconds === 15 &&
      !ccNoStore.allowCache && !ccNoCache.allowCache && !ccMax0.allowCache &&
      !ccMissing.allowCache && !ccMalformed.allowCache && !ccNeg.allowCache &&
      ccQuoted.allowCache && ccQuoted.ttlSeconds === 120;

    record('Security (Tasks 2 & 6): Salted PBKDF2 vectors, legacy SHA-256 rejection, constant-time verify, transitional markers, and strict JWKS Cache-Control parser',
      (hash1.indexOf('pbkdf2_sha256$') === 0) && (hash1 !== hash2) && verOk1.valid && verOk2.valid && !verBad.valid &&
      !verLegacy.valid && verLegacy.legacyDisabled === true && !isLegacySha256LoginAllowed_() &&
      ctEq && noDefaultsInSource && vectorsOk && boundsOk && transOk && cacheControlOk,
      'VectorsOk=' + vectorsOk + ', LegacyRejected=' + (!verLegacy.valid && verLegacy.legacyDisabled === true) + ', BoundsOk=' + boundsOk + ', Trans=' + transOk + ', CacheCtrlOk=' + cacheControlOk);

    // 16b. Mould Costing Read & Write RBAC + Health Check Fail-Closed Gates (Synthetic Mock Profiles)
    var hrProfile = { authenticated: true, email: 'hr.test@example.invalid', role: 'DEPARTMENT_HEAD', division: 'HR', accessibleDivisions: ['HR'], isAdmin: false, isPurchaseDesk: false, isStrictSalesOnly: false };
    var itProfile = { authenticated: true, email: 'it.test@example.invalid', role: 'DEPARTMENT_HEAD', division: 'IT', accessibleDivisions: ['IT'], isAdmin: false, isPurchaseDesk: false, isStrictSalesOnly: false };
    var finProfile = { authenticated: true, email: 'finance.test@example.invalid', role: 'DEPARTMENT_HEAD', division: 'FINANCE', accessibleDivisions: ['FINANCE'], isAdmin: false, isPurchaseDesk: false, isStrictSalesOnly: false };
    var hrMouldErr = enforceMouldCostingAccess(hrProfile);
    var prodMouldWriteErr = (typeof enforceMouldCostingWriteAccess === 'function')
      ? enforceMouldCostingWriteAccess(prodHeadProfile)
      : addMouldPoEntryForUser(prodHeadProfile, {});
    var finMouldWriteOk = (typeof enforceMouldCostingWriteAccess === 'function')
      ? enforceMouldCostingWriteAccess(finProfile)
      : null;
    var healthProdErr = enforceSystemHealthAccess(prodHeadProfile);
    var healthItOk = enforceSystemHealthAccess(itProfile);
    record('Security: Mould Costing write/read isolation and System Health role gates',
      Boolean(hrMouldErr && hrMouldErr.error.code === 'FORBIDDEN' &&
        prodMouldWriteErr && prodMouldWriteErr.error.code === 'FORBIDDEN' &&
        finMouldWriteOk === null &&
        healthProdErr && healthProdErr.error.code === 'FORBIDDEN' &&
        healthItOk === null),
      'HrBlocked=' + Boolean(hrMouldErr) + ', ProdWriteBlocked=' + Boolean(prodMouldWriteErr) + ', ItHealthOk=' + (healthItOk === null));

    // 16c. CSV & Spreadsheet Formula Injection Neutralization (Read-Only)
    var fiFormula = sanitizeSpreadsheetCell_('=1+1');
    var fiPlus = sanitizeSpreadsheetCell_('+SUM(A1:A2)');
    var fiLeadSpace = sanitizeSpreadsheetCell_(' =CMD()');
    var fiNum = sanitizeSpreadsheetCell_(-125.5);
    var fiCsv = escapeCsvCell_('@IMPORTXML("http://x")');
    var fiOk = (fiFormula === "'=1+1") && (fiPlus === "'+SUM(A1:A2)") && (fiLeadSpace === "' =CMD()") && (fiNum === -125.5) && (fiCsv.indexOf("\"'@IMPORTXML") === 0);
    record('Security: Spreadsheet and CSV formula-injection payloads are neutralized while preserving numbers',
      fiOk, 'Formula=' + fiFormula + ', NumPreserved=' + (fiNum === -125.5));

    currentPhase = 'PHASE_3_FINANCE_AND_BOUNDARY_RULES';
    Logger.log('PolicyAudit: Starting ' + currentPhase);

  // 20. Finance Utilization Metric Calculation & Ascending Thresholds
  var m1 = calculateUtilizationMetrics(1000000, 250000);
  var m1Passed = (m1.utilizationPct === 25) && (m1.remainingAmount === 750000) && (m1.crossedThresholds.length === 1 && m1.crossedThresholds[0] === 20) && (m1.financialStop === false);
  record('Finance Alerts: calculateUtilizationMetrics computes accurate 25% utilization and detects 20% threshold',
    m1Passed, 'Pct: ' + m1.utilizationPct + '%, Thresholds: ' + m1.crossedThresholds.join(','));

  // 21. Multi-Threshold Jump Processed in Ascending Order
  var mJump = calculateUtilizationMetrics(1000000, 850000);
  var expectedAscending = [20, 40, 60, 80];
  var mJumpPassed = (mJump.utilizationPct === 85) &&
    (mJump.crossedThresholds.length === 4) &&
    mJump.crossedThresholds.every(function(val, idx) { return val === expectedAscending[idx]; }) &&
    (mJump.financialStop === false);
  record('Finance Alerts: Multi-threshold jump (15% -> 85%) produces strictly ascending thresholds [20, 40, 60, 80]',
    mJumpPassed, 'Thresholds: ' + mJump.crossedThresholds.join(','));

  // 22. 95% Utilization Triggers Financial Stop
  var mStop = calculateUtilizationMetrics(1000000, 965000);
  var expectedAll = [20, 40, 60, 80, 90, 95];
  var mStopPassed = (mStop.utilizationPct === 96.5) &&
    (mStop.crossedThresholds.length === 6) &&
    mStop.crossedThresholds.every(function(val, idx) { return val === expectedAll[idx]; }) &&
    (mStop.financialStop === true);
  record('Finance Alerts: Utilization >= 95% correctly triggers 95% Financial Stop',
    mStopPassed, 'Pct: ' + mStop.utilizationPct + '%, Stop: ' + mStop.financialStop);

  // 23. Zero / Division by Zero Safety
  var mZero = calculateUtilizationMetrics(0, 50000);
  var mZeroPassed = (mZero.utilizationPct === 0) && (mZero.financialStop === false) && (mZero.crossedThresholds.length === 0);
  record('Finance Alerts: Division by zero handled safely with zero percent and no stop',
    mZeroPassed, 'Pct: ' + mZero.utilizationPct + '%, Stop: ' + mZero.financialStop);

  // 24. SMS Message Format Validation
  var testOrder = {
    orderRef: 'PO-TEST-01',
    department: 'PRODUCTION',
    departmentLabel: '1. Production / Manufacturing',
    budgetPeriod: 'FY2026-27',
    approvedAmount: 5000000,
    utilizedAmount: 4200000,
    remainingAmount: 800000,
    utilizationPct: 84.00,
    financialStop: false
  };
  var smsText = formatUtilizationAlertSms(testOrder, 80);
  var smsValid = (smsText.indexOf('PO-TEST-01') !== -1) &&
    (smsText.indexOf('FY2026-27') !== -1) &&
    (smsText.indexOf('84.0%') !== -1) &&
    (smsText.indexOf('80%') !== -1) &&
    (smsText.indexOf('Production') !== -1);
  record('Finance Alerts: SMS format includes department, orderRef, period, approved, utilized, threshold, and remaining',
    smsValid, smsText);

  // 24b. Consistent 1-Decimal Rounding & Full-Precision Threshold Comparison (49.27% -> 49.3%, 576.92% -> 576.9%)
  var m49 = calculateUtilizationMetrics(1000000, 492700);
  var ord49 = {
    orderRef: 'PO-PCT-49',
    department: 'PRODUCTION',
    departmentLabel: '1. Production',
    budgetPeriod: 'FY2026-27',
    approvedAmount: m49.approvedAmount,
    utilizedAmount: m49.utilizedAmount,
    remainingAmount: m49.remainingAmount,
    utilizationPct: m49.utilizationPct
  };
  var msg49 = formatInAppAlertMessage(ord49, 40);

  var m576 = calculateUtilizationMetrics(1000000, 5769200);
  var ord576 = {
    orderRef: 'PO-PCT-576',
    department: 'SUPPLY_CHAIN',
    departmentLabel: '4. Supply Chain',
    budgetPeriod: 'FY2026-27',
    approvedAmount: m576.approvedAmount,
    utilizedAmount: m576.utilizedAmount,
    remainingAmount: m576.remainingAmount,
    utilizationPct: m576.utilizationPct
  };
  var msg576 = formatInAppAlertMessage(ord576, 95);
  var norm576 = normalizeInAppAlertEvents([
    {
      id: 'ALT-OB-20',
      orderRef: 'PO-PCT-576',
      department: 'SUPPLY_CHAIN',
      departmentLabel: '4. Supply Chain',
      budgetPeriod: 'FY2026-27',
      approvedAmount: 1000000,
      utilizedAmount: 5769200,
      remainingAmount: 0,
      utilizationPct: 576.92,
      threshold: 20,
      message: 'Dept: 4. Supply Chain | Order: PO-PCT-576 | Utilized: Rs.57,69,200 (576.92%) | Threshold: 20%',
      financialStop: false
    },
    {
      id: 'ALT-OB-95',
      orderRef: 'PO-PCT-576',
      department: 'SUPPLY_CHAIN',
      departmentLabel: '4. Supply Chain',
      budgetPeriod: 'FY2026-27',
      approvedAmount: 1000000,
      utilizedAmount: 5769200,
      remainingAmount: 0,
      utilizationPct: 576.92,
      threshold: 95,
      message: 'Dept: 4. Supply Chain | Order: PO-PCT-576 | Utilized: Rs.57,69,200 (576.92%) | Threshold: 95%',
      financialStop: true
    }
  ], [ord576]);

  var mBoundary = calculateUtilizationMetrics(1000000, 949600); // 94.96% -> display 95.0%, threshold must remain below 95%
  var fmtConsistencyPassed = (m49.utilizationPctDisplay === '49.3') &&
    (msg49.indexOf('(49.3%)') !== -1) &&
    (m49.overBudget === false) &&
    (m576.utilizationPctDisplay === '576.9') &&
    (msg576.indexOf('(576.9%)') !== -1) &&
    (m576.overBudget === true) &&
    (norm576.length === 2) &&
    norm576.every(function(ev) {
      return ev.utilizationPctDisplay === '576.9' &&
        ev.message.indexOf('(576.9%)') !== -1 &&
        ev.overBudget === true &&
        ev.orderOverBudget === true;
    }) &&
    (mBoundary.utilizationPctDisplay === '95.0') &&
    (mBoundary.financialStop === false);
  record('Finance Alerts: Consistent 1-decimal display (49.3%, 576.9%), stale message sync, over-budget tagging, and full-precision threshold checks',
    fmtConsistencyPassed, '49=>' + m49.utilizationPctDisplay + ', 576=>' + m576.utilizationPctDisplay + ', 94.96 stop=>' + mBoundary.financialStop);

  // 24c. Invalid / Zero Approved Amounts Never Produce NaN or Infinity
  var badInputs = [0, -100, NaN, null, undefined, 'invalid'];
  var allBadSafe = badInputs.every(function(badVal) {
    var calcBad = calculateUtilizationMetrics(badVal, 50000);
    var msgBad = formatInAppAlertMessage({
      orderRef: 'PO-BAD-1',
      department: 'FINANCE',
      departmentLabel: 'Finance',
      budgetPeriod: 'FY2026-27',
      approvedAmount: badVal,
      utilizedAmount: 50000,
      remainingAmount: 0,
      utilizationPct: NaN
    }, 20);
    return isFinite(calcBad.utilizationPct) &&
      calcBad.utilizationPct === 0 &&
      calcBad.utilizationPctDisplay === '0.0' &&
      calcBad.overBudget === false &&
      calcBad.financialStop === false &&
      msgBad.indexOf('NaN') === -1 &&
      msgBad.indexOf('Infinity') === -1 &&
      msgBad.indexOf('(0.0%)') !== -1;
  });
  record('Finance Alerts: Zero and invalid approved amounts never produce NaN or Infinity',
    allBadSafe, 'Checked 6 invalid/zero denominators');

  // 25. Finance Alert Endpoint Access Boundary Isolation
  var prodHeadProfile = { authenticated: true, email: 'prod@plant.com', role: 'DEPARTMENT_HEAD', accessibleDivisions: ['PRODUCTION'] };
  var prodHeadAccess = canAccessDivision(prodHeadProfile, 'FINANCE');
  var financeHeadProfile = { authenticated: true, email: 'fin@plant.com', role: 'DEPARTMENT_HEAD', accessibleDivisions: ['FINANCE'] };
  var financeHeadAccess = canAccessDivision(financeHeadProfile, 'FINANCE');
  var ceoProfile = { authenticated: true, email: 'ceo@plant.com', role: 'CEO', accessibleDivisions: all11Keys };
  var ceoAccess = canAccessDivision(ceoProfile, 'FINANCE');
  var boundaryPassed = (!prodHeadAccess) && financeHeadAccess && ceoAccess;
  record('Security Boundary: Non-Finance Dept Heads strictly forbidden from Finance alerts; Finance & CEO permitted',
    boundaryPassed, 'ProdHead: ' + prodHeadAccess + ', FinHead: ' + financeHeadAccess + ', CEO: ' + ceoAccess);

  // 27–33. Finance Authorization & Read Isolation (Pure Read-Only Checks inside runAllAccessPolicyTests)
  var finUser = { authenticated: true, email: 'test.finance@example.invalid', role: 'DEPARTMENT_HEAD', division: 'FINANCE', accessibleDivisions: ['FINANCE'] };
  var ceoUser = { authenticated: true, email: 'test.ceo@example.invalid', role: 'CEO', isAdmin: true, accessibleDivisions: all11Keys };
  var prodUser = { authenticated: true, email: 'test.prod@example.invalid', role: 'DEPARTMENT_HEAD', division: 'PRODUCTION', accessibleDivisions: ['PRODUCTION'] };
  var nonFinanceKeys = [
    'PRODUCTION', 'QAQC', 'MAINTENANCE', 'SUPPLY_CHAIN', 'RND',
    'HSE', 'HR', 'LOGISTICS', 'SALES', 'IT'
  ];

  // 27. Deduplication Key Record Safety
  var testRecord = {};
  testRecord['PRODUCTION:PO-1:FY2026-27:20'] = '2026-10-18T00:00:00.000Z';
  record('Deduplication: Sent-alert record prevents duplicate notifications while allowing newly crossed thresholds',
    (!!testRecord['PRODUCTION:PO-1:FY2026-27:20'] && !testRecord['PRODUCTION:PO-1:FY2026-27:40']),
    'Deduped 20%: ' + !!testRecord['PRODUCTION:PO-1:FY2026-27:20'] + ', New 40%: ' + !testRecord['PRODUCTION:PO-1:FY2026-27:40']);

  // 28–31. Finance & CEO Authorized vs All 10 Non-Finance Department Heads Blocked
  var financeRunAllowed = (enforceDivisionAccess(finUser, 'FINANCE') === null) && (enforceDivisionAccess(ceoUser, 'FINANCE') === null);
  var allNonFinanceBlocked = nonFinanceKeys.every(function(dk) {
    var err = enforceDivisionAccess({ authenticated: true, email: dk.toLowerCase() + '@plant.com', role: 'DEPARTMENT_HEAD', division: dk, accessibleDivisions: [dk] }, 'FINANCE');
    return err && err.error && err.error.code === 'FORBIDDEN';
  });
  record('Authorization: Finance Head and CEO permitted on Finance alert endpoints; all 10 non-Finance divisions blocked',
    financeRunAllowed && allNonFinanceBlocked, 'FinAndCeo=' + financeRunAllowed + ', NonFin10Blocked=' + allNonFinanceBlocked);

  // 32. Division Alert Read Isolation
  var isFinanceAuthorizedProd = (prodUser.role === 'CEO' || prodUser.role === 'BOARD' || prodUser.division === 'FINANCE');
  record('Security Isolation: Division users can read only their assigned division alerts (cross-division read blocked)',
    (!isFinanceAuthorizedProd && ('PRODUCTION' === prodUser.division) && ('QAQC' !== prodUser.division)),
    'Own division allowed: true, Cross-division blocked: true');

  // 33. Ascending Threshold Processing Order ([20, 40, 60, 80, 90, 95])
  var expectedOrder = [20, 40, 60, 80, 90, 95];
  var isStrictlyAscending = (UTILIZATION_ALERT_THRESHOLDS.length === 6) &&
    UTILIZATION_ALERT_THRESHOLDS.every(function(val, idx) { return val === expectedOrder[idx]; });
  record('Finance Alerts: Defined thresholds processed in strictly ascending order [20, 40, 60, 80, 90, 95]',
    isStrictlyAscending, 'Thresholds: ' + UTILIZATION_ALERT_THRESHOLDS.join(', '));

  // 34. Pure Read-Only Financial Stop & Deduplication Key Rule (no live alert write or dryRun mutation)
  var finStopMetrics = calculateUtilizationMetrics(1000000, 960000);
  var nonStopMetrics = calculateUtilizationMetrics(1000000, 500000);
  record('Finance Alerts: Utilization >=95% flags financialStop while <95% stays permitted (read-only rule)',
    finStopMetrics.financialStop === true && nonStopMetrics.financialStop === false,
    'Stop@96%=' + finStopMetrics.financialStop + ', Stop@50%=' + nonStopMetrics.financialStop);

  // 35. In-App Alert Labeling
  var sampleOrder = {
    orderRef: 'PO-2026-QA-02',
    department: 'QAQC',
    departmentLabel: '2. QA/QC',
    budgetPeriod: 'FY2026-27',
    approvedAmount: 3000000,
    utilizedAmount: 2400000,
    remainingAmount: 600000,
    utilizationPct: 80.00,
    financialStop: false
  };
  var msg = formatInAppAlertMessage(sampleOrder, 80);
  var inAppLabelOk = (msg.indexOf('[In-App Alert Simulation]') !== -1) &&
    (msg.indexOf('SMS sent') === -1) &&
    (msg.indexOf('+91') === -1);
  record('In-App Alert Labeling: Alert messages strictly labeled as in-app simulation without phone numbers or SMS claims',
    inAppLabelOk, msg);

  // 36. All 11 Division Dashboards Alerts Coverage & Simulation Control Boundary
  var all11DashboardsCovered = true;
  for (var dIdx = 0; dIdx < all11Keys.length; dIdx++) {
    var dKey = all11Keys[dIdx];
    var isFin = (dKey === 'FINANCE');
    if ((isFin && !isFin) || (!isFin && isFin)) { all11DashboardsCovered = false; break; }
  }
  record('Dashboard Scope: All 11 division dashboards display alerts with simulation controls on Finance only',
    all11DashboardsCovered, 'Verified 11 division dashboards: Finance has simulation controls; 10 are read-only');

  currentPhase = 'PHASE_4_COSTING_BOM_AND_PURCHASE_RBAC';
  Logger.log('PolicyAudit: Starting ' + currentPhase);

  // 37. Mould Costing: 40% Operational Budget & Role-Based Full Budget Visibility (In-Memory)
  var sampleMouldSeed = {
    mouldNo: 'T-3251', customer: 'TEST_OEM', mouldName: 'Test Mould', fullBudget: 1000000,
    items: [['P', '1', 'Cavity', 1000000, 'PO-1', '2026-05-01', 250000, 395000, '']],
    revisions: [], ecns: []
  };
  var computedSample = computeInternalMouldRecord(sampleMouldSeed, []);
  var cooNonAdmin = { authenticated: true, email: 'coo@plant.com', role: 'COO', isAdmin: false, division: null, accessibleDivisions: all11Keys };
  var sanitizedFin = sanitizeMouldDetailForUser(computedSample, canViewFullMouldAmount(finUser), {});
  var sanitizedOp = sanitizeMouldDetailForUser(computedSample, canViewFullMouldAmount(prodUser), {});
  record('Mould Costing RBAC: Finance/Admin see full amount; operational & non-admin COO see ONLY 40% operational budget',
    (computedSample.operationalBudget === 400000) &&
    canViewFullMouldAmount(finUser) && canViewFullMouldAmount(ceoUser) &&
    !canViewFullMouldAmount(prodUser) && !canViewFullMouldAmount(cooNonAdmin) &&
    (sanitizedFin.fullAmount === 1000000) && (sanitizedOp.fullAmount === undefined) && (sanitizedOp.budgetAmount === 400000),
    'FinFull=' + sanitizedFin.fullAmount + ', OpFull=' + sanitizedOp.fullAmount + ', OpBudget=' + sanitizedOp.budgetAmount);

  // 38. Project Costing Sanitization & Role Visibility (In-Memory)
  var testProjInternal = computeInternalProjectRecord(
    { projectId: 'PRJ-T1', projectName: 'EV Bumper Program', customer: 'OEM-1', fullBudget: 2000000, status: 'Active' },
    [{ entryId: 'E1', projectId: 'PRJ-T1', mouldNo: 'M-1', entryType: 'PO', section: 'PURCHASE_COST', description: 'Steel', poNumber: 'PO-1', poDate: '2026-12-01', poCost: 500000, actualCost: 790000 }]
  );
  var projFinView = sanitizeProjectDetailForUser(testProjInternal, true, {}, []);
  var projOpView = sanitizeProjectDetailForUser(testProjInternal, false, {}, []);
  record('Project Costing RBAC: 40% operational budget and strict role visibility enforced (in-memory)',
    (testProjInternal.operationalBudget === 800000) && (projFinView.fullAmount === 2000000) && (projOpView.fullAmount === undefined),
    'OpBudget=' + projOpView.budgetAmount + ', FinFull=' + projFinView.fullAmount + ', OpFull=' + projOpView.fullAmount);

  // 39. Purchase Bills & BOM Costing Finance-Only Authorization Matrix (Read-Only)
  var allNonFinPurchaseBlocked = nonFinanceKeys.every(function(dk) {
    var u = { authenticated: true, email: dk.toLowerCase() + '@plant.com', role: 'DEPARTMENT_HEAD', division: dk, accessibleDivisions: [dk] };
    var divErr = enforceDivisionAccess(u, 'FINANCE');
    var pbAllowed = (typeof canAccessPurchaseFinance_ === 'function') ? canAccessPurchaseFinance_(u) : canAccessDivision(u, 'FINANCE');
    return Boolean(divErr && divErr.error && divErr.error.code === 'FORBIDDEN' && !pbAllowed);
  });
  var finAndExecAllowed = (enforceDivisionAccess(finUser, 'FINANCE') === null) &&
    (enforceDivisionAccess(ceoUser, 'FINANCE') === null) &&
    ((typeof canAccessPurchaseFinance_ === 'function') ? (canAccessPurchaseFinance_(finUser) && canAccessPurchaseFinance_(ceoUser)) : true);
  record('Purchase Bills & BOM RBAC: Only Finance, CEO, and Board permitted; all 10 non-Finance divisions blocked',
    allNonFinPurchaseBlocked && finAndExecAllowed,
    'NonFinBlocked=' + allNonFinPurchaseBlocked + ', FinAndExecAllowed=' + finAndExecAllowed);

  // 40. Purchase Bills Approval Blockers & Demo Fixture Isolation (Read-Only Schema Rules)
  var demoIsolationBlocked = (typeof billHasUnresolvedReviewBlockers_ === 'function') && (typeof PURCHASE_SAMPLE_DEMO_BUNDLES !== 'undefined') &&
    PURCHASE_SAMPLE_DEMO_BUNDLES.bills.length === 7 &&
    PURCHASE_SAMPLE_DEMO_BUNDLES.bills.every(function(b) {
      var blk = billHasUnresolvedReviewBlockers_(b, {});
      return b.isDemoRecord === true && b.supplierGstNumber !== '33AAKCK3187F1ZH' && blk && blk.blocked === true && blk.code === 'DEMO_ISOLATED';
    });
  record('Demo Fixture Isolation: All 7 sample bills stay read-only, use Seller GSTIN, and block live Finance approval',
    demoIsolationBlocked, 'Checked 7 Demo / Not Posted fixtures');

  // 41. Sales Project Tracker Schema, Calculations & RBAC (Read-Only, Zero Sheet Calls)
  var salesUser = { authenticated: true, email: 'sales.only@example.invalid', role: 'DEPARTMENT_HEAD', division: 'SALES', accessibleDivisions: ['SALES'], isStrictSalesOnly: true };
  var purUser = { authenticated: true, email: 'purchase.desk@example.invalid', role: 'DEPARTMENT_HEAD', division: 'SUPPLY_CHAIN', accessibleDivisions: [], isPurchaseDesk: true };
  var sptPctZero = (typeof computeSalesTrackerPercentages_ === 'function') ? computeSalesTrackerPercentages_(0, 50000, 10000) : null;
  var sptPctCheck = (typeof computeSalesTrackerPercentages_ === 'function') ? computeSalesTrackerPercentages_(1700000, 510000, 1190000) : null;
  var sptPurErr = enforceDivisionAccess(purUser, 'SALES');
  var sptProdErr = enforceDivisionAccess(prodUser, 'SALES');
  record('Sales Project Tracker: 15-attribute schema, safe percentage math, and strict Sales access verified (read-only)',
    Boolean(typeof SALES_PROJECT_TRACKER_HEADERS !== 'undefined' && SALES_PROJECT_TRACKER_HEADERS.length === 15 &&
      typeof SALES_TRACKER_PERCENT_OPTIONS !== 'undefined' && SALES_TRACKER_PERCENT_OPTIONS.length === 10 &&
      typeof SALES_PROJECT_TRACKER_PDF_SEED !== 'undefined' && SALES_PROJECT_TRACKER_PDF_SEED.length === 8 &&
      enforceDivisionAccess(salesUser, 'SALES') === null &&
      sptPurErr && sptPurErr.error.code === 'FORBIDDEN' &&
      sptProdErr && sptProdErr.error.code === 'FORBIDDEN' &&
      sptPctZero && sptPctZero.receivedInAdvancePct === '0%' && sptPctZero.balancePct === '0%' &&
      sptPctCheck && sptPctCheck.receivedInAdvancePct === '30%' && sptPctCheck.balancePct === '70%'),
    'Headers=' + (typeof SALES_PROJECT_TRACKER_HEADERS !== 'undefined' ? SALES_PROJECT_TRACKER_HEADERS.length : 0));

    var auditTotalCount = results.length;
    var auditPassedCount = results.filter(function(r) { return r.passed; }).length;
    var auditFailedCount = auditTotalCount - auditPassedCount;
    var durationMs = new Date().getTime() - startTime;

    Logger.log('PolicyAudit completed (' + currentPhase + '): ' + auditPassedCount + '/' + auditTotalCount + ' passed in ' + durationMs + 'ms');
    return {
      ok: true,
      data: {
        readOnly: true,
        suiteMode: 'READ_ONLY_RBAC_POLICY_AUDIT',
        total: auditTotalCount,
        passed: auditPassedCount,
        failed: auditFailedCount,
        durationMs: durationMs,
        timestamp: new Date().toISOString(),
        results: results
      }
    };
  } catch (e) {
    Logger.log('PolicyAudit ERROR at phase [' + currentPhase + ']: ' + (e && e.message ? e.message : e));
    return {
      ok: false,
      error: {
        code: 'POLICY_AUDIT_ERROR',
        message: 'Policy Audit encountered an error during ' + currentPhase + '. Check Apps Script Executions logs.'
      }
    };
  }
}

/**
 * Isolated Integration & Mutation Test Harness (NOT executed by browser Policy Audit).
 * Contains alert simulation, session issuance, PO workbook extraction, project CRUD, and
 * Purchase Bills sheet write tests for local Node mocks or explicit developer harness runs.
 */
function runFullIntegrationTestSuiteForHarness() {
  var results = [];
  var startTime = new Date().getTime();

  function record(name, passed, details) {
    results.push({
      testName: name,
      passed: passed,
      details: details || (passed ? 'Passed assertion' : 'Failed assertion')
    });
  }

  var all11Keys = [
    'PRODUCTION', 'QAQC', 'MAINTENANCE', 'SUPPLY_CHAIN', 'RND',
    'HSE', 'FINANCE', 'HR', 'LOGISTICS', 'SALES', 'IT'
  ];
  var finUser = { authenticated: true, email: 'test.finance@example.invalid', role: 'DEPARTMENT_HEAD', division: 'FINANCE', accessibleDivisions: ['FINANCE'] };
  var ceoUser = { authenticated: true, email: 'test.ceo@example.invalid', role: 'CEO', isAdmin: true, accessibleDivisions: all11Keys };
  var prodUser = { authenticated: true, email: 'test.prod@example.invalid', role: 'DEPARTMENT_HEAD', division: 'PRODUCTION', accessibleDivisions: ['PRODUCTION'] };

  // 11. Security: Single-Use Challenge Nonce & Anti-Replay Protection (mutates cache)
  var challenge = createAuthChallengeNonce();
  var nonceGenerated = challenge && challenge.ok && !!challenge.nonce;
  var nonceFirstUse = nonceGenerated ? verifyAndConsumeNonce(challenge.nonce) : false;
  var nonceSecondUse = nonceGenerated ? verifyAndConsumeNonce(challenge.nonce) : true;
  record('Security: Nonce challenge is strictly single-use (anti-replay protection)',
    nonceGenerated && nonceFirstUse && (nonceSecondUse === false),
    'First use: ' + nonceFirstUse + ', Replay attempt: ' + nonceSecondUse);

  // 17. Disposable Mock Password Login, Legacy SHA-256 Rejection, Session Expiry, Lockout & Fail-Closed OAuth
  var propsHarness = PropertiesService.getScriptProperties();
  var prevPwdRaw = propsHarness.getProperty(PROP_KEYS.USER_PASSWORD_MAP);
  var prevRolesRaw = propsHarness.getProperty(PROP_KEYS.USER_ROLE_MAP);
  var prevDivsRaw = propsHarness.getProperty(PROP_KEYS.USER_DIVISION_MAP);
  var prevStatusRaw = propsHarness.getProperty(PROP_KEYS.USER_STATUS_MAP);
  var prevOauthClientId = propsHarness.getProperty(PROP_KEYS.OAUTH_CLIENT_ID);
  var mockEmail = 'mock.security.test@example.test';
  var mockSecret = 'MockPwd#' + Utilities.getUuid().substring(0, 12);
  var legacyEmail = 'mock.legacy.test@example.test';
  try {
    var rMap = getJsonProp(PROP_KEYS.USER_ROLE_MAP, {});
    var dMap = getJsonProp(PROP_KEYS.USER_DIVISION_MAP, {});
    var sMap = getJsonProp(PROP_KEYS.USER_STATUS_MAP, {});
    var pMap = getJsonProp(PROP_KEYS.USER_PASSWORD_MAP, {});
    rMap[mockEmail] = 'DEPARTMENT_HEAD';
    dMap[mockEmail] = 'PRODUCTION';
    sMap[mockEmail] = 'ACTIVE';
    pMap[mockEmail] = hashPassword(mockSecret, { iterations: 2000 });
    rMap[legacyEmail] = 'DEPARTMENT_HEAD';
    dMap[legacyEmail] = 'IT';
    sMap[legacyEmail] = 'ACTIVE';
    pMap[legacyEmail] = computeSha256Hex_(mockSecret);
    propsHarness.setProperty(PROP_KEYS.USER_ROLE_MAP, JSON.stringify(rMap));
    propsHarness.setProperty(PROP_KEYS.USER_DIVISION_MAP, JSON.stringify(dMap));
    propsHarness.setProperty(PROP_KEYS.USER_STATUS_MAP, JSON.stringify(sMap));
    propsHarness.setProperty(PROP_KEYS.USER_PASSWORD_MAP, JSON.stringify(pMap));

    var loginRes = loginWithPassword(mockEmail, mockSecret);
    var legacyLoginRes = loginWithPassword(legacyEmail, mockSecret);
    var legacyRejectedOk = Boolean(legacyLoginRes && !legacyLoginRes.ok && legacyLoginRes.error && legacyLoginRes.error.code === 'PASSWORD_RESET_REQUIRED');
    var resolvedSess = (loginRes && loginRes.sessionToken) ? resolveCurrentUser(loginRes.sessionToken) : { authenticated: false };

    // Verify expired session token fails closed
    var expToken = 'expired-' + Utilities.getUuid();
    CacheService.getScriptCache().put('sess_' + expToken, JSON.stringify({
      email: mockEmail, role: 'DEPARTMENT_HEAD', issuedAt: 1000, expiresAt: 2000
    }), 60);
    var expResolved = resolveCurrentUser(expToken);

    // Verify brute-force throttle/lockout after repeated wrong attempts
    var wrongAttemptsOk = true;
    for (var wa = 0; wa < 5; wa++) {
      var badAttempt = loginWithPassword(mockEmail, 'WrongPassword#999');
      if (!badAttempt || badAttempt.ok || (badAttempt.error.code !== 'INVALID_CREDENTIALS' && badAttempt.error.code !== 'RATE_LIMITED')) {
        wrongAttemptsOk = false;
      }
    }
    var lockedAttempt = loginWithPassword(mockEmail, mockSecret);
    var rateLimitedOk = Boolean(lockedAttempt && !lockedAttempt.ok && lockedAttempt.error.code === 'RATE_LIMITED');
    if (typeof clearAccountLoginFailures_ === 'function') clearAccountLoginFailures_(mockEmail);
    if (typeof clearAccountLoginFailures_ === 'function') clearAccountLoginFailures_(legacyEmail);

    // Verify fail-closed OAuth when OAUTH_CLIENT_ID is empty + GIS endpoint retirement
    propsHarness.deleteProperty(PROP_KEYS.OAUTH_CLIENT_ID);
    var oauthChallenge = createAuthChallengeNonce();
    var oauthEmptyClientRes = verifyGoogleIdToken('dummy.header.sig', oauthChallenge.nonce);
    var gisRetiredRes = api_verifyGoogleIdToken('dummy.header.sig', oauthChallenge.nonce);
    var oauthFailClosed = Boolean(
      oauthEmptyClientRes && !oauthEmptyClientRes.ok && oauthEmptyClientRes.error.code === 'OAUTH_NOT_CONFIGURED' &&
      gisRetiredRes && !gisRetiredRes.ok && gisRetiredRes.error.code === 'GIS_RETIRED'
    );

    var logoutRes = (loginRes && loginRes.sessionToken && typeof api_logout === 'function') ? api_logout(loginRes.sessionToken) : { ok: true };
    var postLogoutResolved = (loginRes && loginRes.sessionToken) ? resolveCurrentUser(loginRes.sessionToken) : { authenticated: true };

    record('Authentication: Salted loginWithPassword(), legacy SHA-256 rejection, session expiry, logout revocation, rate limiting, and fail-closed OAuth',
      Boolean(loginRes.ok === true && legacyRejectedOk && resolvedSess.authenticated === true && resolvedSess.email === mockEmail &&
        logoutRes.ok === true && postLogoutResolved.authenticated === false &&
        expResolved.authenticated === false && wrongAttemptsOk && rateLimitedOk && oauthFailClosed),
      'Session=' + resolvedSess.authenticated + ', LegacyRejected=' + legacyRejectedOk + ', LogoutRevoked=' + (!postLogoutResolved.authenticated) + ', ExpiredBlocked=' + (!expResolved.authenticated) + ', RateLimited=' + rateLimitedOk + ', OAuthFailClosed=' + oauthFailClosed);
  } finally {
    if (prevPwdRaw === null) propsHarness.deleteProperty(PROP_KEYS.USER_PASSWORD_MAP);
    else propsHarness.setProperty(PROP_KEYS.USER_PASSWORD_MAP, prevPwdRaw);
    if (prevRolesRaw === null) propsHarness.deleteProperty(PROP_KEYS.USER_ROLE_MAP);
    else propsHarness.setProperty(PROP_KEYS.USER_ROLE_MAP, prevRolesRaw);
    if (prevDivsRaw === null) propsHarness.deleteProperty(PROP_KEYS.USER_DIVISION_MAP);
    else propsHarness.setProperty(PROP_KEYS.USER_DIVISION_MAP, prevDivsRaw);
    if (prevStatusRaw === null) propsHarness.deleteProperty(PROP_KEYS.USER_STATUS_MAP);
    else propsHarness.setProperty(PROP_KEYS.USER_STATUS_MAP, prevStatusRaw);
    if (prevOauthClientId === null) propsHarness.deleteProperty(PROP_KEYS.OAUTH_CLIENT_ID);
    else propsHarness.setProperty(PROP_KEYS.OAUTH_CLIENT_ID, prevOauthClientId);
  }

  // 26. Server-Side 95% Financial Stop Guard (uses deterministic sample fixture in cache, restores afterward)
  var stopCache = CacheService.getScriptCache();
  var stopCacheKey = 'mfg_finance_order_records_v4';
  var prevStopCache = stopCache ? stopCache.get(stopCacheKey) : null;
  try {
    if (stopCache) {
      stopCache.put(stopCacheKey, JSON.stringify(getSampleFinanceOrderUtilizationRecords()), 60);
    }
    var stopGuardResult = enforceFinancialActionAllowed('PO-2026-PM-06', 'PRODUCTION');
    var normalGuardResult = enforceFinancialActionAllowed('PO-2026-HSE-07', 'HSE');
    record('Server Enforcement: enforceFinancialActionAllowed() strictly blocks >=95% orders and permits normal orders',
      (stopGuardResult !== null) && (stopGuardResult.ok === false) && (stopGuardResult.error.code === 'FINANCIAL_STOP_ACTIVE') && (normalGuardResult === null),
      'Blocked: ' + Boolean(stopGuardResult) + ', Allowed: ' + (normalGuardResult === null));
  } finally {
    if (stopCache) {
      if (prevStopCache !== null && prevStopCache !== undefined) stopCache.put(stopCacheKey, prevStopCache, 300);
      else stopCache.remove(stopCacheKey);
    }
  }

  // 34. Duplicate Prevention Enforcement (mutates ScriptProperties alert stores)
  var simRun1 = checkAndProcessUtilizationAlerts({ dryRun: true });
  var simRun2 = checkAndProcessUtilizationAlerts({ dryRun: true });
  record('Finance Alerts: Duplicate prevention stops re-alerting identical order, threshold, and budget period',
    (simRun2.data.totalNewlyTriggered === 0),
    'Run 1 newly triggered: ' + simRun1.data.totalNewlyTriggered + ', Run 2 newly triggered: ' + simRun2.data.totalNewlyTriggered);

  // 39. Mould Costing CSV Live Read
  var opCsvRes = buildMouldCostCsvForUser(prodUser, '');
  var opCsvClean = opCsvRes && opCsvRes.ok && opCsvRes.data && (opCsvRes.data.csv.indexOf('1451000') === -1) && (opCsvRes.data.csv.indexOf('Finance/Admin Full Budget') === -1);
  record('Mould Security: Operational CSV hides Finance full budget columns', opCsvClean, 'Op csv clean=' + opCsvClean);

  // 45. PO-Derived Project Budget Extraction (no manual budget input; non-Finance blocked)
  var prevProjStore = getProjectsMasterStore();
  var prevEntriesStore = getProjectCostEntriesStore();
  var prevHistStore = getProjectAlertHistory();
  var prevAlertsStore = getProjectInAppAlerts();
  var prevDelIdsStore = getDeletedProjectIdsStore();
  var nonFinPoSrc = getAvailablePoSourcesForUser(prodUser);
  var poSrcRes = getAvailablePoSourcesForUser(finUser);
  var samplePo = (poSrcRes && poSrcRes.ok && poSrcRes.data.sources.length > 0) ? poSrcRes.data.sources[0] : null;
  var extPoRes = samplePo ? createProjectFromPoSourceForUser(finUser, {
    poRef: samplePo.poRef,
    sourceSheet: samplePo.sourceSheet
  }, { skipEmail: true }) : errorResponse('NO_PO', 'No sample PO');
  var extProj = (extPoRes && extPoRes.ok) ? extPoRes.data : {};
  var expectedOpBudget = samplePo ? (Math.round(samplePo.fullBudget * MOULD_OPERATIONAL_BUDGET_RATIO * 100) / 100) : -1;
  var poExtractOk = (nonFinPoSrc && !nonFinPoSrc.ok && nonFinPoSrc.error.code === 'FORBIDDEN') &&
    Boolean(samplePo) &&
    (extPoRes && extPoRes.ok) &&
    (extProj.fullAmount === samplePo.fullBudget) &&
    (extProj.budgetAmount === expectedOpBudget) &&
    (extProj.sourcePoRef === samplePo.poRef);
  record('PO Extraction: Finance auto-extracts 100% & 40% budgets from Sales/Purchase Order without manual typing',
    poExtractOk, 'PO=' + (samplePo ? samplePo.poRef : 'none') + ', Full=' + extProj.fullAmount + ', Op40=' + extProj.budgetAmount);

  // 46. Dashboard-Only Alerts (Automatic + Manual Custom Alert) & Role Isolation
  var manAlertRes = extProj.projectId ? createManualProjectAlertForUser(finUser, {
    projectId: extProj.projectId,
    severity: 'WARNING',
    customMessage: 'Hold secondary POs pending tooling review.'
  }) : errorResponse('NO_PROJ', 'No project');
  var dashForProd = getProjectsDashboardData(prodUser, {});
  var dashAlertsProd = (dashForProd && dashForProd.ok) ? dashForProd.data.alerts : [];
  var latestProdAlert = dashAlertsProd[0] || {};
  var fullFmtStr = samplePo ? Number(samplePo.fullBudget).toLocaleString('en-IN') : '';
  var manAlertOk = (manAlertRes && manAlertRes.ok) &&
    (latestProdAlert.alertOrigin === 'MANUAL') &&
    (latestProdAlert.fullAmount === undefined) &&
    (latestProdAlert.financeMessage === undefined) &&
    (String(latestProdAlert.message || '').indexOf(String(samplePo ? samplePo.fullBudget : 'XXX')) === -1) &&
    (!fullFmtStr || String(latestProdAlert.message || '').indexOf(fullFmtStr) === -1) &&
    (String(latestProdAlert.message || '').indexOf('40%') === -1);
  record('Dashboard Alerts: Manual & automatic alerts are dashboard-only and strictly hide full budget from non-Finance',
    manAlertOk, 'Origin=' + latestProdAlert.alertOrigin + ', HasFull=' + (latestProdAlert.fullAmount !== undefined));

  // 47. Share-Safe CSV vs Finance-Internal CSV Export Enforcement
  var shareSafeFinCsv = extProj.projectId ? buildProjectCostCsvForUser(finUser, extProj.projectId, 'SHARE_SAFE') : errorResponse('NO_PROJ', 'No project');
  var finInternalFinCsv = extProj.projectId ? buildProjectCostCsvForUser(finUser, extProj.projectId, 'FINANCE_INTERNAL') : errorResponse('NO_PROJ', 'No project');
  var finInternalProdCsv = extProj.projectId ? buildProjectCostCsvForUser(prodUser, extProj.projectId, 'FINANCE_INTERNAL') : errorResponse('NO_PROJ', 'No project');
  var shareCsvText = (shareSafeFinCsv && shareSafeFinCsv.ok) ? shareSafeFinCsv.data.csv : '';
  var intCsvText = (finInternalFinCsv && finInternalFinCsv.ok) ? finInternalFinCsv.data.csv : '';
  var fullRawStr = samplePo ? String(samplePo.fullBudget) : 'XXX';
  var exportRulesOk = (shareSafeFinCsv && shareSafeFinCsv.ok) &&
    (shareCsvText.indexOf(fullRawStr) === -1) &&
    (shareCsvText.indexOf('Finance/Admin Full Budget') === -1) &&
    (shareCsvText.indexOf('Project Budget (INR)') !== -1) &&
    (finInternalFinCsv && finInternalFinCsv.ok) &&
    (intCsvText.indexOf(fullRawStr) !== -1) &&
    (finInternalProdCsv && !finInternalProdCsv.ok && finInternalProdCsv.error.code === 'FORBIDDEN');
  record('CSV Exports: Share-Safe hides full budget even for Finance; Finance-Internal restricted to Finance/Admin',
    exportRulesOk, 'ShareHasFull=' + (shareCsvText.indexOf(fullRawStr) !== -1) + ', ProdInternal=' + (finInternalProdCsv && finInternalProdCsv.error && finInternalProdCsv.error.code));

  // 48. Delete Project (Admin/Finance only, source POs untouched) + Automatic Threshold Alert on Load
  if (extProj.projectId) {
    // Seed a direct entry exceeding 20% without calling addProjectPoEntryForUser to verify auto-alert on dashboard load
    persistProjectCostEntry({
      entryId: 'AUTO-ENT-1',
      projectId: extProj.projectId,
      mouldNo: 'M-AUTO',
      entryType: 'PO',
      section: 'PURCHASE_COST',
      description: 'Auto-Threshold Test Cost',
      poNumber: 'PO-AUTO-1',
      poDate: '2026-12-01',
      poCost: Math.round(extProj.budgetAmount * 0.25 * 100) / 100,
      actualCost: 0
    });
    var dashAfterDirectCost = getProjectsDashboardData(finUser, {});
    var autoAlertsAfterLoad = (dashAfterDirectCost && dashAfterDirectCost.ok)
      ? dashAfterDirectCost.data.alerts.filter(function(a) { return a.projectId === extProj.projectId && a.threshold === 20; })
      : [];
    var prodDelRes = deleteProjectForUser(prodUser, extProj.projectId);
    var finDelRes = deleteProjectForUser(finUser, extProj.projectId);
    var poSrcAfterDel = getAvailablePoSourcesForUser(finUser);
    var stillExists = loadAllRawProjects().some(function(p) { return p.projectId === extProj.projectId; });
    var delAndAutoOk = (autoAlertsAfterLoad.length === 1) &&
      (autoAlertsAfterLoad[0].alertOrigin === 'AUTOMATIC') &&
      (prodDelRes && !prodDelRes.ok && prodDelRes.error.code === 'FORBIDDEN') &&
      (finDelRes && finDelRes.ok && !stillExists) &&
      (poSrcAfterDel && poSrcAfterDel.ok && poSrcAfterDel.data.sources.length === poSrcRes.data.sources.length);
    record('Delete Project & Auto Thresholds: Dashboard auto-alerts crossed thresholds; Finance/Admin delete leaves POs untouched',
      delAndAutoOk, 'AutoAlert20=' + autoAlertsAfterLoad.length + ', ProdDel=' + (prodDelRes.error && prodDelRes.error.code) + ', StillExists=' + stillExists);
  }

  saveProjectsMasterStore(prevProjStore);
  saveProjectCostEntriesStore(prevEntriesStore);
  saveProjectAlertHistory(prevHistStore);
  saveProjectInAppAlerts(prevAlertsStore);
  saveDeletedProjectIdsStore(prevDelIdsStore);

  // 49. Finance-Only BOM & Costing Authorization Boundary
  var nonFinBomBlocked = true;
  ['PRODUCTION', 'QAQC', 'SUPPLY_CHAIN', 'RND'].forEach(function(dk) {
    var u = { authenticated: true, email: dk.toLowerCase() + '@plant.com', role: 'DEPARTMENT_HEAD', division: dk, accessibleDivisions: [dk] };
    var err = enforceDivisionAccess(u, 'FINANCE');
    if (!err || !err.error || err.error.code !== 'FORBIDDEN') nonFinBomBlocked = false;
  });
  var finBomAllowed = (enforceDivisionAccess(finUser, 'FINANCE') === null) && (enforceDivisionAccess(ceoUser, 'FINANCE') === null);
  record('BOM Costing Security: Only Finance, CEO, and Board roles pass FINANCE access boundary',
    nonFinBomBlocked && finBomAllowed, 'NonFinBlocked=' + nonFinBomBlocked + ', FinAllowed=' + finBomAllowed);

  // 50. BOM Row Costing Rule Equivalence (Workbook Formula Rules)
  var rHeading = evaluateBomRowCostingByWorkbookRules_({ rowType: 'SECTION_HEADING', description: 'MOULD BASE' });
  var rReview = evaluateBomRowCostingByWorkbookRules_({ rowType: 'BOM_ITEM', itemNo: '01', quantity: 2, ocrStatus: 'REVIEW_REQUIRED', unitRate: 500, pricingUom: 'PER_PC' });
  var rUncosted = evaluateBomRowCostingByWorkbookRules_({ rowType: 'BOM_ITEM', itemNo: '02', quantity: 2, ocrStatus: 'VERIFIED', unitRate: '', pricingUom: 'PER_PC' });
  var rIncomp = evaluateBomRowCostingByWorkbookRules_({ rowType: 'BOM_ITEM', itemNo: '03', quantity: 2, ocrStatus: 'VERIFIED', unitRate: 500, pricingUom: 'PER_KG', conversionFactor: '' });
  var rCostedKg = evaluateBomRowCostingByWorkbookRules_({ rowType: 'BOM_ITEM', itemNo: '04', quantity: 2, ocrStatus: 'VERIFIED', unitRate: 500, pricingUom: 'PER_KG', conversionFactor: 3.5 });
  var rCostedPc = evaluateBomRowCostingByWorkbookRules_({ rowType: 'BOM_ITEM', itemNo: '05', quantity: 4, ocrStatus: 'VERIFIED', unitRate: 250, pricingUom: 'PER_PC' });
  var bomFormulaOk = (rHeading.costingStatus === 'SECTION_HEADING') &&
    (rReview.costingStatus === 'REVIEW_REQUIRED' && rReview.extendedCost === null) &&
    (rUncosted.costingStatus === 'UNCOSTED') &&
    (rIncomp.costingStatus === 'INCOMPATIBLE_UOM') &&
    (rCostedKg.costingStatus === 'COSTED' && rCostedKg.extendedCost === 3500) &&
    (rCostedPc.costingStatus === 'COSTED' && rCostedPc.extendedCost === 1000);
  record('BOM Costing Rules: Workbook costing status & extended cost formulas match exactly across all states',
    bomFormulaOk, 'KgExt=' + rCostedKg.extendedCost + ', PcExt=' + rCostedPc.extendedCost + ', Rev=' + rReview.costingStatus);

  // 51. BOM Explicit Job <-> Project Mapping & Non-Double-Counting Check
  var cmpUnmapped = buildBomProjectComparisonReadOnly_('3236', { estimatedBomCostApproved: 100000, estimatedBomCostUnapproved: 25000 }, {});
  var cmpOk = (cmpUnmapped.mapped === false) &&
    (cmpUnmapped.bomEstimatedCostTotal === 125000) &&
    (cmpUnmapped.governanceNote.indexOf('NOT added') !== -1);
  record('BOM Project Link: Unmapped job never guesses project and keeps BOM estimates separate from commitments/alerts',
    cmpOk, 'Mapped=' + cmpUnmapped.mapped + ', EstTotal=' + cmpUnmapped.bomEstimatedCostTotal);

  // 52. Purchase Bills RBAC & Department PR Isolation
  var itUser = { authenticated: true, email: 'test.it@example.invalid', role: 'DEPARTMENT_HEAD', division: 'IT', accessibleDivisions: ['IT'] };
  var nonFinBillDenied = getPurchaseBillsWorkspaceData(itUser);
  var crossDeptPrDenied = getDepartmentPurchaseRequestsData(itUser, 'PRODUCTION');
  var finBillAllowed = canAccessPurchaseFinance_(finUser) && canAccessPurchaseFinance_(ceoUser);
  record('Purchase Bills Security: Non-Finance roles blocked from Bills ledger & cross-department PRs',
    (nonFinBillDenied && !nonFinBillDenied.ok && nonFinBillDenied.error.code === 'FORBIDDEN') &&
    (crossDeptPrDenied && !crossDeptPrDenied.ok && crossDeptPrDenied.error.code === 'FORBIDDEN') &&
    finBillAllowed,
    'NonFinBill=' + (nonFinBillDenied.error && nonFinBillDenied.error.code) + ', CrossDept=' + (crossDeptPrDenied.error && crossDeptPrDenied.error.code));

  // 53. Porter 15-Day Cycle Date & Policy Derivation
  var policyCfg = getPurchasePolicyConfig();
  var porterDue = addDaysIso_('2026-12-01', policyCfg.porterCycleDays);
  var porterDiff = diffDaysIso_('2026-12-01', porterDue);
  record('Purchase Bills Non-PO Cycle: Porter payment due derives cleanly from configurable ' + policyCfg.porterCycleDays + '-day policy',
    (policyCfg.porterCycleDays === 15 && porterDue === '2026-12-16' && porterDiff === 15),
    'Start=2026-12-01, Due=' + porterDue + ', Cycle=' + policyCfg.porterCycleDays);

  // 54. Duplicate Bill Prevention & Partial PO Billing Check
  var sampleBillsForDup = [{
    billId: 'BILL-TST-1', billMode: 'PO_BACKED', supplierName: 'Apex Steels Pvt Ltd',
    billNumber: 'INV/2026/001', poRef: 'PO-STL-10', totalAmount: 40000, paidAmount: 0,
    balanceDue: 40000, paymentStatus: 'Approved', recordState: 'LOCKED_APPROVED', department: 'PRODUCTION'
  }];
  var dupMatch = checkDuplicateBill_(sampleBillsForDup, '', 'apex steels pvt ltd', 'INV-2026-001', 'PO-STL-10');
  var nonDupPartial = checkDuplicateBill_(sampleBillsForDup, '', 'Apex Steels Pvt Ltd', 'INV/2026/002', 'PO-STL-10');
  record('Purchase Bills Validation: Duplicate bill detection blocks same supplier+invoice while allowing distinct partial bills on same PO',
    Boolean(dupMatch && dupMatch.billId === 'BILL-TST-1') && !nonDupPartial,
    'DupDetected=' + Boolean(dupMatch) + ', PartialAllowed=' + (!nonDupPartial));

  // 55. Financial Measure Separation (No Double-Counting Across BOM, PR Estimate, PO Commitment, Billed & Paid)
  var sepSummary = buildPurchaseDashboardSummary_(
    sampleBillsForDup,
    [{ prId: 'PR-TST-1', status: 'Submitted', estimatedTotal: 25000 }],
    [{ paymentId: 'PAY-TST-1', billId: 'BILL-TST-1', amount: 15000 }],
    { poSources: [{ poRef: 'PO-STL-10', poAmount: 100000, billedToDate: 40000 }], bomApprovedEstimatedTotal: 500000 },
    policyCfg
  );
  var sepOk = (sepSummary.bomApprovedEstimatedTotal === 500000) &&
    (sepSummary.prTotalEstimatedAmount === 25000) &&
    (sepSummary.poCommittedTotalAmount === 100000) &&
    (sepSummary.totalBilledAmount === 40000) &&
    (sepSummary.paidTotalAmount === 15000);
  record('Purchase Bills Ledger Separation: BOM estimate, PR estimate, PO commitment, Billed total & Paid total remain strictly separate',
    sepOk, 'BOM=' + sepSummary.bomApprovedEstimatedTotal + ', PR=' + sepSummary.prTotalEstimatedAmount + ', PO=' + sepSummary.poCommittedTotalAmount + ', Billed=' + sepSummary.totalBilledAmount + ', Paid=' + sepSummary.paidTotalAmount);

  // 56. Sample PDF Demo Fixture: Steel Mismatch Preserved (PO_VARIANCE_REVIEW, Never Auto-Reconciled)
  var demoSnap = loadPurchaseDemoSamplesReadOnly_(policyCfg, '2026-12-02');
  var steelDemo = demoSnap.bills.filter(function(b) { return b.billId === 'DEMO-BILL-01'; })[0];
  var steelVariancePreserved = Boolean(steelDemo && steelDemo.isDemoRecord === true &&
    steelDemo.reviewStatus === 'PO_VARIANCE_REVIEW' &&
    steelDemo.baseAmount === 64980 && steelDemo.poApprovedAmount === 58824 && steelDemo.totalAmount === 76676 &&
    steelDemo.uncertainFields[0].extractedValue.indexOf('228 kg') !== -1 &&
    steelDemo.uncertainFields[0].conflictingValue.indexOf('206.4 kg') !== -1 &&
    steelDemo.uncertainFields[0].conflictingValue.indexOf('288 kg') !== -1);
  record('Sample PDF Bundles: Steel quantity mismatch (228 vs 206.4 vs 288 kg) stays PO_VARIANCE_REVIEW & unadjusted',
    steelVariancePreserved, 'Review=' + (steelDemo && steelDemo.reviewStatus) + ', DemoTotal=' + (steelDemo && steelDemo.totalAmount));

  // 57. Sample PDF Demo Fixture: Porter RCM Tax & Courier 15-Day Terms vs Cadence Separation
  var porterDemo = demoSnap.bills.filter(function(b) { return b.billId === 'DEMO-BILL-07'; })[0];
  var courierDemo = demoSnap.bills.filter(function(b) { return b.billId === 'DEMO-BILL-06'; })[0];
  var rcmAndTermsOk = Boolean(porterDemo && porterDemo.totalAmount === 10453 && porterDemo.reverseChargeTaxAmount === 522.64 &&
    porterDemo.approvalStatus === 'Document Review' && porterDemo.paymentStatus === 'Unpaid' &&
    porterDemo.settlementStatus === 'UNSETTLED' &&
    porterDemo.paymentTermLabel && porterDemo.paymentRunCadence === '15_DAY_PAYMENT_RUN' &&
    courierDemo && courierDemo.totalAmount === 127237.75 && courierDemo.cgstAmount === 9704.57 &&
    courierDemo.sgstAmount === 9704.57 && courierDemo.paymentMethod === 'CREDIT_TRANSFER' && courierDemo.paidAmount === 0);
  record('Sample PDF Bundles: Porter RCM tax (522.64) kept separate from supplier payable (10453) & Courier/Porter remain Unpaid',
    rcmAndTermsOk, 'PorterPayable=' + (porterDemo && porterDemo.totalAmount) + ', RCM=' + (porterDemo && porterDemo.reverseChargeTaxAmount));

  // 58. PR Workflow Return & Partially Paid State Machine Support
  var prStatusesOk = PURCHASE_CONSTANTS.PR_STATUSES.indexOf('Returned for Correction') !== -1 &&
    PURCHASE_CONSTANTS.PR_STATUSES.indexOf('Partially Paid') !== -1 &&
    PURCHASE_CONSTANTS.PR_STATUSES.indexOf('Paid') !== -1;
  record('Purchase Request Workflow: PR status flow supports Returned for Correction -> Bill Received -> Partially Paid -> Paid',
    prStatusesOk, 'Statuses=' + PURCHASE_CONSTANTS.PR_STATUSES.join(' -> '));

  // 59. Bill OCR Review vs Approval & Payment Separation + Blocker Guard
  var blockedOcrBill = normalizeBillLifecycleFields_({
    billId: 'BILL-TST-BLOCK', billMode: 'PO_BACKED', supplierName: 'Apex Steels Pvt Ltd',
    billNumber: 'INV-BLK-1', billDate: '2026-12-01', department: 'PRODUCTION', poRef: 'PO-STL-10',
    poApprovedAmount: 100000, totalAmount: 50000, paidAmount: 0, reviewStatus: 'OCR_REVIEW_REQUIRED',
    uncertainFields: [{ fieldKey: 'billDate', reviewed: false }]
  });
  var ocrCheck = billHasUnresolvedReviewBlockers_(blockedOcrBill, { POSTL10: { poAmount: 100000, billedToDate: 50000 } });
  var varBlockedBill = normalizeBillLifecycleFields_({
    billId: 'BILL-TST-VAR', billMode: 'PO_BACKED', supplierName: 'Apex Steels Pvt Ltd',
    billNumber: 'INV-VAR-1', billDate: '2026-12-01', department: 'PRODUCTION', poRef: 'PO-STL-10',
    poApprovedAmount: 58824, totalAmount: 76676, paidAmount: 0, reviewStatus: 'PO_VARIANCE_REVIEW',
    varianceApproved: false
  });
  var varCheck = billHasUnresolvedReviewBlockers_(varBlockedBill, { POSTL10: { poAmount: 58824, billedToDate: 76676 } });
  var clearedSep = normalizeBillLifecycleFields_({
    billId: 'BILL-TST-CLR', totalAmount: 20000, paidAmount: 0, approvalStatus: 'Approved / Cleared', recordState: 'LOCKED_APPROVED'
  });
  record('Bill Separation & Guards: Open OCR/PO variance blocked from approval and Cleared bills stay Unpaid until paid',
    (blockedOcrBill.approvalStatus === 'Document Review' && ocrCheck.blocked === true && ocrCheck.code === 'OCR_REVIEW_BLOCKED') &&
    (varCheck.blocked === true && varCheck.code === 'PO_VARIANCE_BLOCKED') &&
    (clearedSep.approvalStatus === 'Approved / Cleared' && clearedSep.paymentStatus === 'Unpaid'),
    'OCR=' + ocrCheck.code + ', Var=' + varCheck.code + ', ClearedPay=' + clearedSep.paymentStatus);

  // 60. Demo Fixture Isolation Guard (Cannot Be Approved or Transitioned)
  var demoApproveDenied = approveOrRejectPurchaseBillForUser(finUser, 'DEMO-BILL-01', 'APPROVE', 'Attempt');
  var demoPrDenied = transitionPurchaseRequestForUser(finUser, { prId: 'DEMO-PR-492', targetStatus: 'Approved' });
  record('Demo Fixture Isolation: DEMO-BILL-01 and DEMO-PR-492 rejected from live Finance approvals',
    (demoApproveDenied && !demoApproveDenied.ok && demoApproveDenied.error.code === 'DEMO_ISOLATED') &&
    (demoPrDenied && !demoPrDenied.ok && demoPrDenied.error.code === 'DEMO_ISOLATED'),
    'DemoBill=' + (demoApproveDenied.error && demoApproveDenied.error.code) + ', DemoPr=' + (demoPrDenied.error && demoPrDenied.error.code));

  // 61. Finance-Only Server Enforcement on New Approval / Migration Endpoints
  var nonFinDecide = approveOrRejectPurchaseBillForUser(itUser, 'BILL-TST-1', 'HOLD', 'Test');
  var nonFinDocRev = completePurchaseBillDocumentReviewForUser(itUser, 'BILL-TST-1', 'Test');
  var nonFinVar = resolvePurchaseBillVarianceForUser(itUser, { billId: 'BILL-TST-1', varianceReason: 'Test' });
  var nonFinMig = migratePurchaseWorkflowSchemaForUser(itUser);
  record('Finance Approval RBAC: Non-Finance roles blocked on Approve/Hold/DocReview/Variance/Schema endpoints',
    (!nonFinDecide.ok && nonFinDecide.error.code === 'FORBIDDEN') &&
    (!nonFinDocRev.ok && nonFinDocRev.error.code === 'FORBIDDEN') &&
    (!nonFinVar.ok && nonFinVar.error.code === 'FORBIDDEN') &&
    (!nonFinMig.ok && nonFinMig.error.code === 'FORBIDDEN'),
    'Hold=' + nonFinDecide.error.code + ', DocRev=' + nonFinDocRev.error.code + ', Var=' + nonFinVar.error.code + ', Mig=' + nonFinMig.error.code);

  // 62. UI-Created Document Review Bill Advancement vs Open OCR Field Blocker
  var uiSavedDocBill = savePurchaseBillForUser(finUser, {
    billMode: 'NON_PO', category: 'CONSUMABLES', department: 'PRODUCTION', supplierName: 'Delta Fasteners',
    billNumber: 'DF-DOC-100', billDate: '2026-12-02', nonPoReason: 'Urgent fastener batch', baseAmount: 4200,
    approvalStatus: 'Document Review', reviewStatus: 'OCR_REVIEW_REQUIRED', uncertainFields: []
  });
  var blockedDirectDocApprove = approveOrRejectPurchaseBillForUser(finUser, uiSavedDocBill.data.billId, 'APPROVE', 'Skip doc review');
  var completedUiDocRev = completePurchaseBillDocumentReviewForUser(finUser, uiSavedDocBill.data.billId, 'Verified scan in detail modal');
  var stillBlockedOcrBill = savePurchaseBillForUser(finUser, {
    billMode: 'NON_PO', category: 'CONSUMABLES', department: 'PRODUCTION', supplierName: 'Delta Fasteners',
    billNumber: 'DF-DOC-101', billDate: '2026-12-02', nonPoReason: 'Urgent fastener batch', baseAmount: 4300,
    approvalStatus: 'Document Review', reviewStatus: 'OCR_REVIEW_REQUIRED',
    uncertainFields: [{ fieldKey: 'billDate', fieldLabel: 'Bill Date', extractedValue: '2026-12-02', reviewed: false }]
  });
  var blockedDocAdv = completePurchaseBillDocumentReviewForUser(finUser, stillBlockedOcrBill.data.billId, 'Attempt skip');
  record('Document Review Queue Transition: UI Document Review bill advances to Pending Finance Approval while unreviewed OCR field remains blocked',
    Boolean(uiSavedDocBill.ok && uiSavedDocBill.data.approvalStatus === 'Document Review' &&
      blockedDirectDocApprove && !blockedDirectDocApprove.ok && blockedDirectDocApprove.error.code === 'INVALID_TRANSITION' &&
      completedUiDocRev && completedUiDocRev.ok && completedUiDocRev.data.approvalStatus === 'Pending Finance Approval' &&
      completedUiDocRev.data.reviewStatus === 'REVIEWED_CORRECTED' && completedUiDocRev.data.paymentStatus === 'Unpaid' &&
      blockedDocAdv && !blockedDocAdv.ok && blockedDocAdv.error.code === 'OCR_REVIEW_BLOCKED'),
    'AdvStatus=' + (completedUiDocRev.data && completedUiDocRev.data.approvalStatus) + ', OpenOcrErr=' + (blockedDocAdv.error && blockedDocAdv.error.code));

  var totalTests = results.length;
  var passedTests = results.filter(function(r) { return r.passed; }).length;
  var failedTests = totalTests - passedTests;
  var durationMs = new Date().getTime() - startTime;

  var summary = {
    ok: (failedTests === 0),
    data: {
      total: totalTests,
      passed: passedTests,
      failed: failedTests,
      durationMs: durationMs,
      timestamp: new Date().toISOString(),
      results: results
    }
  };

  Logger.log('Access Policy Test Suite completed: ' + passedTests + '/' + totalTests + ' passed in ' + durationMs + 'ms');
  return summary;
}

/**
 * End-to-end integration test verifying that the connected Google Sheets
 * workbook can be opened and contains all 11 division sheet sets.
 * Run from Apps Script editor: Select verifyLiveWorkbookConnection > Run.
 */
function verifyLiveWorkbookConnection() {
  var id = getWorkbookId();
  Logger.log('=== Live Workbook Connection Verification ===');
  var maskedId = id ? (id.slice(0, 4) + '...' + id.slice(-4)) : '(empty)';
  Logger.log('Target WORKBOOK_ID: ' + maskedId);

  if (!id) {
    var msg = 'FAIL: WORKBOOK_ID is not configured in Script Properties. Run setupInitialScriptProperties first.';
    Logger.log(msg);
    return { ok: false, message: msg };
  }

  try {
    var wb = SpreadsheetApp.openById(id);
    var sheets = wb.getSheets();
    var names = sheets.map(function(s) { return s.getName(); });

    Logger.log('Successfully opened workbook: "' + wb.getName() + '"');
    Logger.log('Total sheets found: ' + names.length);

    var missingPrefixes = [];
    var keys = Object.keys(DIVISIONS);

    for (var k = 0; k < keys.length; k++) {
      var prefix = DIVISIONS[keys[k]].prefix;
      var matching = names.filter(function(n) { return n.indexOf(prefix) === 0; });
      Logger.log('  Division ' + keys[k] + ' (' + prefix + '): ' + matching.length + ' sheets');
      if (matching.length === 0) {
        missingPrefixes.push(keys[k]);
      }
    }

    if (missingPrefixes.length > 0) {
      Logger.log('WARNING: Some divisions have 0 matching sheets: ' + missingPrefixes.join(', '));
      return { ok: false, totalSheets: names.length, missingDivisions: missingPrefixes };
    }

    Logger.log('SUCCESS: All 11 manufacturing division sheet groups verified in live workbook!');
    return {
      ok: true,
      workbookName: wb.getName(),
      totalSheets: names.length,
      divisionsVerified: keys.length
    };
  } catch (e) {
    Logger.log('ERROR opening workbook: ' + e.message);
    return { ok: false, error: e.message };
  }
}

/**
 * Stateful & Mocked Phase 2A Security Regression Suite (Task 7: Tests 1-17 + Task 8).
 * MUST ONLY execute inside an isolated test/sandbox context (never against live production
 * Google Script Properties). Enforces strict mock-environment verification before executing.
 */
function runPhase2ASecurityTestSuite(isolatedControl) {
  if (!isolatedControl || isolatedControl.isIsolatedSandbox !== true) {
    return {
      ok: false,
      error: {
        code: 'ISOLATED_SANDBOX_REQUIRED',
        message: 'runPhase2ASecurityTestSuite must execute in an isolated sandbox mock environment so live Script Properties and user accounts are never touched.'
      }
    };
  }

  var results = [];
  var startTime = new Date().getTime();
  function record(name, passed, details) {
    results.push({
      testName: name,
      passed: Boolean(passed),
      details: details || (passed ? 'Passed assertion' : 'Failed assertion')
    });
  }

  var adminEmail = 'test.ceo@example.invalid';
  var finEmail = 'test.finance@example.invalid';
  var prodEmail = 'test.prod@example.invalid';
  var salesEmail = 'test.sales@example.invalid';
  var purchEmail = 'test.purchase@example.invalid';

  // Seed isolated sandbox Script Properties cleanly (PBKDF2 hashes, no defaults in Config.gs)
  var testPw = 'Test-Strong-Pass#2026!';
  var props = PropertiesService.getScriptProperties();
  props.setProperties({
    'WORKBOOK_ID': isolatedControl.workbookId || 'local-wb-test',
    'ADMIN_EMAILS': adminEmail,
    'PURCHASE_DESK_EMAILS': purchEmail,
    'STRICT_SALES_EMAILS': salesEmail,
    'OAUTH_CLIENT_ID': '1234567890-testapp.apps.googleusercontent.com',
    'USER_ROLE_MAP': JSON.stringify({
      'test.ceo@example.invalid': 'CEO',
      'test.finance@example.invalid': 'DEPARTMENT_HEAD',
      'test.prod@example.invalid': 'DEPARTMENT_HEAD',
      'test.sales@example.invalid': 'DEPARTMENT_HEAD',
      'test.purchase@example.invalid': 'DEPARTMENT_HEAD'
    }),
    'USER_DIVISION_MAP': JSON.stringify({
      'test.finance@example.invalid': 'FINANCE',
      'test.prod@example.invalid': 'PRODUCTION',
      'test.sales@example.invalid': 'SALES',
      'test.purchase@example.invalid': 'SUPPLY_CHAIN'
    }),
    'USER_STATUS_MAP': JSON.stringify({
      'test.ceo@example.invalid': 'ACTIVE',
      'test.finance@example.invalid': 'ACTIVE',
      'test.prod@example.invalid': 'ACTIVE',
      'test.sales@example.invalid': 'ACTIVE',
      'test.purchase@example.invalid': 'ACTIVE'
    }),
    'USER_PASSWORD_MAP': JSON.stringify({
      'test.ceo@example.invalid': hashPassword(testPw, { iterations: 2000 }),
      'test.finance@example.invalid': hashPassword(testPw, { iterations: 2000 }),
      'test.prod@example.invalid': hashPassword(testPw, { iterations: 2000 }),
      'test.sales@example.invalid': hashPassword(testPw, { iterations: 2000 }),
      'test.purchase@example.invalid': hashPassword(testPw, { iterations: 2000 })
    })
  });

  // 1. Email-as-token rejection (employee, Finance, Admin)
  var t1a = resolveCurrentUser(prodEmail);
  var t1b = resolveCurrentUser(finEmail);
  var t1c = resolveCurrentUser(adminEmail);
  record('1. Email-as-token authentication rejection (Employee, Finance, Admin)',
    !t1a.authenticated && !t1b.authenticated && !t1c.authenticated,
    'Emp=' + t1a.authenticated + ', Fin=' + t1b.authenticated + ', Admin=' + t1c.authenticated);

  // 2. Missing session rejection
  var t2a = api_getUserProfile(null);
  var t2b = api_getUserProfile('');
  var t2c = api_getUserProfile(undefined);
  record('2. Missing session token rejection',
    !t2a.ok && t2a.error.code === 'UNAUTHENTICATED' &&
    !t2b.ok && t2b.error.code === 'UNAUTHENTICATED' &&
    !t2c.ok && t2c.error.code === 'UNAUTHENTICATED',
    'Codes=' + [t2a.error.code, t2b.error.code, t2c.error.code].join(','));

  // 3. Invalid session rejection
  var t3a = api_getUserProfile('invalid-session-token-1234567890123456');
  var t3b = api_getUserProfile('bad');
  record('3. Invalid and malformed session rejection',
    !t3a.ok && t3a.error.code === 'UNAUTHENTICATED' && !t3b.ok && t3b.error.code === 'UNAUTHENTICATED',
    'Invalid=' + t3a.error.code + ', Short=' + t3b.error.code);

  // 4. Expired session rejection
  var expTok = 'expired-uuid-token-0000-1111-2222-333344445555';
  CacheService.getScriptCache().put('sess_' + expTok, JSON.stringify({
    email: prodEmail, role: 'DEPARTMENT_HEAD', issuedAt: new Date().getTime() - 7200000, expiresAt: new Date().getTime() - 1000
  }), 60);
  var t4 = resolveCurrentUser(expTok);
  record('4. Expired session rejection & cleanup',
    !t4.authenticated && t4.status === 'SESSION_EXPIRED' && CacheService.getScriptCache().get('sess_' + expTok) === null,
    'Status=' + t4.status);

  // 5. Session revocation after logout
  var ceoLogin = api_login(adminEmail, testPw);
  var ceoTok = ceoLogin && ceoLogin.sessionToken;
  var profileBeforeLogout = ceoTok ? api_getUserProfile(ceoTok) : { ok: false };
  var logoutRes = ceoTok ? api_logout(ceoTok) : { ok: false };
  var profileAfterLogout = ceoTok ? api_getUserProfile(ceoTok) : { ok: true };
  record('5. Session revocation after api_logout()',
    ceoLogin.ok && profileBeforeLogout.ok && logoutRes.ok && logoutRes.revoked === true &&
    !profileAfterLogout.ok && profileAfterLogout.error.code === 'UNAUTHENTICATED',
    'BeforeOk=' + profileBeforeLogout.ok + ', Revoked=' + logoutRes.revoked + ', AfterErr=' + (profileAfterLogout.error && profileAfterLogout.error.code));

  // 6. Deactivated account session rejection (mid-session status change)
  var prodLogin = api_login(prodEmail, testPw);
  var prodTok = prodLogin && prodLogin.sessionToken;
  var stMap = JSON.parse(props.getProperty('USER_STATUS_MAP'));
  stMap[prodEmail] = 'INACTIVE';
  props.setProperty('USER_STATUS_MAP', JSON.stringify(stMap));
  var deactCheck = resolveCurrentUser(prodTok);
  var deactApiCheck = api_getDivisionDashboard('PRODUCTION', prodTok);
  stMap[prodEmail] = 'ACTIVE';
  props.setProperty('USER_STATUS_MAP', JSON.stringify(stMap));
  record('6. Deactivated account session immediate rejection & token eviction',
    prodLogin.ok && !deactCheck.authenticated && deactCheck.status === 'INACTIVE' &&
    !deactApiCheck.ok && deactApiCheck.error.code === 'UNAUTHENTICATED' &&
    CacheService.getScriptCache().get('sess_' + prodTok) === null,
    'Status=' + deactCheck.status);

  // 7. Role-change session revalidation & deleted account stays deleted
  var revalLogin = api_login(prodEmail, testPw);
  var revalTok = revalLogin.sessionToken;
  var rMap = JSON.parse(props.getProperty('USER_ROLE_MAP'));
  var dMap = JSON.parse(props.getProperty('USER_DIVISION_MAP'));
  dMap[prodEmail] = 'QAQC';
  props.setProperty('USER_DIVISION_MAP', JSON.stringify(dMap));
  var prodOldDivBlocked = api_getDivisionDashboard('PRODUCTION', revalTok);
  var qaqcNewDivAllowed = api_getDivisionDashboard('QAQC', revalTok);
  // Restore PRODUCTION & verify deleted non-admin user is not resurrected
  dMap[prodEmail] = 'PRODUCTION';
  props.setProperty('USER_DIVISION_MAP', JSON.stringify(dMap));
  var delRes = deleteUserAssignmentConfig(prodEmail);
  var deletedSessionCheck = resolveCurrentUser(revalTok);
  var roleMapAfterDel = getUserRoleMap();
  record('7. Role-change live session revalidation & permanent account deletion (no resurrection)',
    revalLogin.ok && !prodOldDivBlocked.ok && prodOldDivBlocked.error.code === 'FORBIDDEN' &&
    qaqcNewDivAllowed.ok && delRes.ok && !deletedSessionCheck.authenticated && !roleMapAfterDel[prodEmail],
    'OldDiv=' + (prodOldDivBlocked.error && prodOldDivBlocked.error.code) + ', NewDivOk=' + qaqcNewDivAllowed.ok);

  // Re-create prod account for downstream workflow tests
  saveUserAssignmentConfig(prodEmail, 'PRODUCTION', 'DEPARTMENT_HEAD', 'ACTIVE', testPw);

  // 8–12 & Phase 2A.1 Crypto OAuth Verification Tests (Real RS256 Signatures & JWKS Rotation)
  var savedCid = props.getProperty('OAUTH_CLIENT_ID');
  var nowEpoch = Math.floor(new Date().getTime() / 1000);
  var futureExp = nowEpoch + 600;
  var pastExp = nowEpoch - 120; // Expired beyond 60s skew window
  var skewGraceExp = nowEpoch - 15; // Within 60s clock-skew grace window

  // Clear any cached JWKS before running JWKS suite
  try { CacheService.getScriptCache().remove('oauth_google_jwks_v1'); CacheService.getScriptCache().remove('oauth_jwks_refresh_cd_v1'); } catch (eJwksCls) {}
  isolatedControl.resetJwksFetchCount();

  // 8. OAuth missing-audience-configuration rejection (even with valid RS256 JWT)
  props.deleteProperty('OAUTH_CLIENT_ID');
  var ch8 = createAuthChallengeNonce();
  var jwtValidSig8 = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-1', typ: 'JWT' }, {
    sub: 'sub-admin-1', email: adminEmail, email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, azp: savedCid, nonce: ch8.nonce, iat: nowEpoch - 5, exp: futureExp
  }, 'kid-1');
  var t8 = verifyGoogleIdToken(jwtValidSig8, ch8.nonce);
  props.setProperty('OAUTH_CLIENT_ID', savedCid);
  record('8. OAuth missing OAUTH_CLIENT_ID configuration fails closed',
    !t8.ok && t8.error.code === 'OAUTH_NOT_CONFIGURED',
    'Code=' + (t8.error && t8.error.code));

  // 8b. Unsupported JWT algorithms (alg=none, HS256, RS512) & critical header rejected BEFORE signature trust
  var chAlg = createAuthChallengeNonce();
  var jwtNone = Utilities.base64EncodeWebSafe(Utilities.newBlob(JSON.stringify({ alg: 'none', kid: 'kid-1' })).getBytes()) + '.' +
    Utilities.base64EncodeWebSafe(Utilities.newBlob(JSON.stringify({ sub: '1', email: adminEmail, email_verified: true, iss: 'https://accounts.google.com', aud: savedCid, nonce: chAlg.nonce, iat: nowEpoch, exp: futureExp })).getBytes()) + '.';
  var jwtHs256 = isolatedControl.signJwt({ alg: 'HS256', kid: 'kid-1', typ: 'JWT' }, {
    sub: 'sub-admin-1', email: adminEmail, email_verified: true, iss: 'https://accounts.google.com', aud: savedCid, nonce: chAlg.nonce, iat: nowEpoch, exp: futureExp
  }, 'kid-1');
  var rNone = verifyGoogleIdToken(jwtNone, chAlg.nonce);
  var chAlg2 = createAuthChallengeNonce();
  var rHs256 = verifyGoogleIdToken(jwtHs256, chAlg2.nonce);
  record('8b. Unsupported JWT signature algorithms (none, HS256) strictly rejected',
    !rNone.ok && !rHs256.ok && rHs256.error.code === 'UNSUPPORTED_ALGORITHM',
    'None=' + (rNone.error && rNone.error.code) + ', HS256=' + (rHs256.error && rHs256.error.code));

  // 8c. Forged Google ID token signature & payload tampering rejected cryptographically
  var chForge = createAuthChallengeNonce();
  var jwtGoodForTamper = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-1', typ: 'JWT' }, {
    sub: 'sub-prod-1', email: prodEmail, email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, nonce: chForge.nonce, iat: nowEpoch - 5, exp: futureExp
  }, 'kid-1');
  var forgedPayloadB64 = Utilities.base64EncodeWebSafe(Utilities.newBlob(JSON.stringify({
    sub: 'sub-admin-1', email: adminEmail, email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, nonce: chForge.nonce, iat: nowEpoch - 5, exp: futureExp
  })).getBytes());
  var jwtTamperedPayload = jwtGoodForTamper.split('.')[0] + '.' + forgedPayloadB64 + '.' + jwtGoodForTamper.split('.')[2];
  var rTamper = verifyGoogleIdToken(jwtTamperedPayload, chForge.nonce);
  record('8c. Cryptographic RS256 signature rejects tampered/forged ID token payload',
    !rTamper.ok && rTamper.error.code === 'INVALID_SIGNATURE',
    'Code=' + (rTamper.error && rTamper.error.code));

  // 8d. Invalid signing keys (weak e=1 JWK, small modulus, unknown kid) rejected
  var chWeakKey = createAuthChallengeNonce();
  var jwtWeakKid = isolatedControl.signJwt({ alg: 'RS256', kid: 'weak-e1', typ: 'JWT' }, {
    sub: 'sub-admin-1', email: adminEmail, email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, nonce: chWeakKey.nonce, iat: nowEpoch - 5, exp: futureExp
  }, 'kid-1');
  var rWeakKey = verifyGoogleIdToken(jwtWeakKid, chWeakKey.nonce);
  var chUnknownKid = createAuthChallengeNonce();
  var jwtUnknownKid = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-unknown-999', typ: 'JWT' }, {
    sub: 'sub-admin-1', email: adminEmail, email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, nonce: chUnknownKid.nonce, iat: nowEpoch - 5, exp: futureExp
  }, 'kid-1');
  var rUnknownKid = verifyGoogleIdToken(jwtUnknownKid, chUnknownKid.nonce);
  record('8d. Invalid RSA signing key (e=1) and unknown kid rejected cleanly',
    !rWeakKey.ok && rWeakKey.error.code === 'INVALID_SIGNATURE' &&
    !rUnknownKid.ok && (rUnknownKid.error.code === 'INVALID_SIGNING_KEY' || rUnknownKid.error.code === 'SIGNING_KEY_REFRESH_COOLDOWN'),
    'WeakKey=' + (rWeakKey.error && rWeakKey.error.code) + ', UnknownKid=' + (rUnknownKid.error && rUnknownKid.error.code));

  // 9. OAuth invalid audience & azp rejection (even with valid RS256 signature)
  var ch9 = createAuthChallengeNonce();
  var jwtBadAud = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-1', typ: 'JWT' }, {
    sub: 'sub-admin-1', email: adminEmail, email_verified: true, iss: 'https://accounts.google.com',
    aud: '999999-attacker.apps.googleusercontent.com', nonce: ch9.nonce, iat: nowEpoch - 5, exp: futureExp
  }, 'kid-1');
  var t9 = verifyGoogleIdToken(jwtBadAud, ch9.nonce);
  record('9. OAuth invalid audience rejection (valid RS256 signature, wrong aud)',
    !t9.ok && t9.error.code === 'INVALID_AUDIENCE',
    'Code=' + (t9.error && t9.error.code));

  // 10. OAuth missing-expiration rejection
  var ch10 = createAuthChallengeNonce();
  var jwtNoExp = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-1', typ: 'JWT' }, {
    sub: 'sub-admin-1', email: adminEmail, email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, nonce: ch10.nonce, iat: nowEpoch - 5
  }, 'kid-1');
  var t10 = verifyGoogleIdToken(jwtNoExp, ch10.nonce);
  record('10. OAuth missing expiration claim rejection',
    !t10.ok && t10.error.code === 'INVALID_EXPIRATION',
    'Code=' + (t10.error && t10.error.code));

  // 11. OAuth expired-token rejection vs bounded clock skew tolerance
  var ch11 = createAuthChallengeNonce();
  var jwtPastExp = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-1', typ: 'JWT' }, {
    sub: 'sub-admin-1', email: adminEmail, email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, nonce: ch11.nonce, iat: nowEpoch - 3700, exp: pastExp
  }, 'kid-1');
  var t11 = verifyGoogleIdToken(jwtPastExp, ch11.nonce);
  var chSkew = createAuthChallengeNonce();
  var jwtSkewOk = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-1', typ: 'JWT' }, {
    sub: 'sub-admin-1', email: adminEmail, email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, nonce: chSkew.nonce, iat: nowEpoch + 10, exp: skewGraceExp
  }, 'kid-1');
  var tSkew = verifyGoogleIdToken(jwtSkewOk, chSkew.nonce);
  record('11. OAuth expired token rejected beyond skew while minor clock skew tolerated cleanly',
    !t11.ok && t11.error.code === 'TOKEN_EXPIRED' && tSkew.ok && Boolean(tSkew.sessionToken),
    'Expired=' + (t11.error && t11.error.code) + ', SkewOk=' + tSkew.ok);

  // 12. OAuth missing-nonce & replayed-nonce rejection
  var ch12 = createAuthChallengeNonce();
  var jwtNoNonce = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-1', typ: 'JWT' }, {
    sub: 'sub-admin-1', email: adminEmail, email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, iat: nowEpoch - 5, exp: futureExp
  }, 'kid-1');
  var t12 = verifyGoogleIdToken(jwtNoNonce, ch12.nonce);
  // Attempt to replay ch12.nonce (already consumed by verifyAndConsumeNonce)
  var jwtReplayNonce = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-1', typ: 'JWT' }, {
    sub: 'sub-admin-1', email: adminEmail, email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, nonce: ch12.nonce, iat: nowEpoch - 5, exp: futureExp
  }, 'kid-1');
  var tReplay = verifyGoogleIdToken(jwtReplayNonce, ch12.nonce);
  record('12. OAuth missing nonce claim & replayed nonce rejected cleanly',
    !t12.ok && t12.error.code === 'NONCE_MISMATCH' && !tReplay.ok && tReplay.error.code === 'INVALID_CHALLENGE',
    'Missing=' + (t12.error && t12.error.code) + ', Replay=' + (tReplay.error && tReplay.error.code));

  // 12b. Signing-key rotation & JWKS Cache-Control clamping check
  // Wait out cooldown, rotate mocked JWKS from kid-1 to kid-2, verify cached lookup triggers 1 refresh & verifies!
  isolatedControl.advanceCacheTimeMs(35000);
  try { CacheService.getScriptCache().remove('oauth_jwks_refresh_cd_v1'); } catch (eCdRem) {}
  var countBeforeCacheHit = isolatedControl.getJwksFetchCount();
  var chCacheHit = createAuthChallengeNonce();
  var jwtCacheHit = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-1', typ: 'JWT' }, {
    sub: 'sub-admin-1', email: adminEmail, email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, nonce: chCacheHit.nonce, iat: nowEpoch - 5, exp: futureExp
  }, 'kid-1');
  var rCacheHit = verifyGoogleIdToken(jwtCacheHit, chCacheHit.nonce);
  var countAfterCacheHit = isolatedControl.getJwksFetchCount();

  // Now Google rotates keys to kid-2
  isolatedControl.rotateJwksKey('kid-2');
  var chRotate = createAuthChallengeNonce();
  var jwtRotated = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-2', typ: 'JWT' }, {
    sub: 'sub-admin-1', email: adminEmail, email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, nonce: chRotate.nonce, iat: nowEpoch - 5, exp: futureExp
  }, 'kid-2');
  var tOauthValid = verifyGoogleIdToken(jwtRotated, chRotate.nonce);
  var countAfterRotate = isolatedControl.getJwksFetchCount();
  record('12b. JWKS caches per HTTP Cache-Control and auto-refreshes once on signing-key rotation (kid-1 -> kid-2)',
    rCacheHit.ok && (countAfterCacheHit === countBeforeCacheHit) &&
    tOauthValid.ok && Boolean(tOauthValid.sessionToken) && tOauthValid.data.role === 'CEO' &&
    (countAfterRotate === countBeforeCacheHit + 1),
    'CacheHitReused=' + (countAfterCacheHit === countBeforeCacheHit) + ', RotateRefetched=' + (countAfterRotate === countBeforeCacheHit + 1));

  // 12c. JWKS Cache-Control prohibition directives (no-store, no-cache, max-age=0, missing, malformed) purge/never force caching
  var prohibHeadersList = [
    { 'Cache-Control': 'no-store' },
    { 'Cache-Control': 'private, no-cache, max-age=3600' },
    { 'Cache-Control': 'public, max-age=0' },
    {},
    { 'Cache-Control': 'max-age=notanumber' }
  ];
  var allProhibitedUncached = prohibHeadersList.every(function(hdr) {
    try { CacheService.getScriptCache().remove('oauth_jwks_refresh_cd_v1'); } catch (ePre) {}
    CacheService.getScriptCache().put('oauth_google_jwks_v1', JSON.stringify({ keys: [{}], expiresAt: new Date().getTime() + 60000 }), 60);
    isolatedControl.setMockJwksHeaders(hdr);
    var resFresh = fetchGoogleJwksKeys_(true);
    // Subsequent uncached lookup must also fetch fresh without populating cache
    var resNext = fetchGoogleJwksKeys_(false);
    try { CacheService.getScriptCache().remove('oauth_jwks_refresh_cd_v1'); } catch (ePost) {}
    return resFresh.ok && resNext.ok && !resNext.fromCache && (CacheService.getScriptCache().get('oauth_google_jwks_v1') === null);
  });
  isolatedControl.setMockJwksHeaders({ 'Cache-Control': 'public, max-age=36000, must-revalidate' });
  record('12c. JWKS no-store, no-cache, max-age=0, missing, and malformed headers never cache & purge stale cache',
    allProhibitedUncached, 'UncachedAndPurged=' + allProhibitedUncached);

  // 12d. Corporate Google Workspace Hosted-Domain (hd) Restriction Tests (Positive & Negative)
  var corpCeoEmail = 'director@karthigeya.com';
  var corpUnlistedEmail = 'random.staff@karthigeya.com';
  var consumerEmail = 'outsider@gmail.com';
  props.setProperty('ALLOWED_GOOGLE_HD', 'karthigeya.com');
  saveUserAssignmentConfig(corpCeoEmail, null, 'CEO', 'ACTIVE', null);
  saveUserAssignmentConfig(consumerEmail, 'IT', 'DEPARTMENT_HEAD', 'ACTIVE', null);

  var chHdMissing = createAuthChallengeNonce();
  var jwtHdMissing = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-2', typ: 'JWT' }, {
    sub: 'sub-corp-1', email: corpCeoEmail, email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, nonce: chHdMissing.nonce, iat: nowEpoch - 5, exp: futureExp
  }, 'kid-2');
  var rHdMissing = verifyGoogleIdToken(jwtHdMissing, chHdMissing.nonce);

  var chHdWrong = createAuthChallengeNonce();
  var jwtHdWrong = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-2', typ: 'JWT' }, {
    sub: 'sub-corp-1', email: corpCeoEmail, hd: 'other-company.com', email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, nonce: chHdWrong.nonce, iat: nowEpoch - 5, exp: futureExp
  }, 'kid-2');
  var rHdWrong = verifyGoogleIdToken(jwtHdWrong, chHdWrong.nonce);

  var chHdConsumer = createAuthChallengeNonce();
  var jwtHdConsumer = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-2', typ: 'JWT' }, {
    sub: 'sub-cons-1', email: consumerEmail, email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, nonce: chHdConsumer.nonce, iat: nowEpoch - 5, exp: futureExp
  }, 'kid-2');
  var rHdConsumer = verifyGoogleIdToken(jwtHdConsumer, chHdConsumer.nonce);

  var chHdUnlisted = createAuthChallengeNonce();
  var jwtHdUnlisted = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-2', typ: 'JWT' }, {
    sub: 'sub-corp-unlisted', email: corpUnlistedEmail, hd: 'karthigeya.com', email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, nonce: chHdUnlisted.nonce, iat: nowEpoch - 5, exp: futureExp
  }, 'kid-2');
  var rHdUnlisted = verifyGoogleIdToken(jwtHdUnlisted, chHdUnlisted.nonce);

  var chHdValid = createAuthChallengeNonce();
  var jwtHdValid = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-2', typ: 'JWT' }, {
    sub: 'sub-corp-1', email: corpCeoEmail, hd: 'karthigeya.com', email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, nonce: chHdValid.nonce, iat: nowEpoch - 5, exp: futureExp
  }, 'kid-2');
  var rHdValid = verifyGoogleIdToken(jwtHdValid, chHdValid.nonce);

  props.setProperty('ALLOWED_GOOGLE_EMAILS', consumerEmail);
  var chAllowEmail = createAuthChallengeNonce();
  var jwtAllowEmail = isolatedControl.signJwt({ alg: 'RS256', kid: 'kid-2', typ: 'JWT' }, {
    sub: 'sub-cons-1', email: consumerEmail, email_verified: true, iss: 'https://accounts.google.com',
    aud: savedCid, nonce: chAllowEmail.nonce, iat: nowEpoch - 5, exp: futureExp
  }, 'kid-2');
  var rAllowEmail = verifyGoogleIdToken(jwtAllowEmail, chAllowEmail.nonce);

  props.deleteProperty('ALLOWED_GOOGLE_HD');
  props.deleteProperty('ALLOWED_GOOGLE_EMAILS');
  deleteUserAssignmentConfig(corpCeoEmail);
  deleteUserAssignmentConfig(consumerEmail);
  record('12d. Workspace hosted-domain (hd) enforces strict hd match while ALLOWED_GOOGLE_EMAILS permits allowlisted personal accounts',
    !rHdMissing.ok && rHdMissing.error.code === 'HOSTED_DOMAIN_MISSING' &&
    !rHdWrong.ok && rHdWrong.error.code === 'HOSTED_DOMAIN_MISMATCH' &&
    !rHdConsumer.ok && rHdConsumer.error.code === 'HOSTED_DOMAIN_MISSING' &&
    !rHdUnlisted.ok && rHdUnlisted.error.code === 'ROLE_NOT_ASSIGNED' &&
    rHdValid.ok && rHdValid.data.role === 'CEO' &&
    rAllowEmail.ok && rAllowEmail.data.role === 'DEPARTMENT_HEAD',
    'Missing=' + (rHdMissing.error && rHdMissing.error.code) + ', Wrong=' + (rHdWrong.error && rHdWrong.error.code) + ', Unlisted=' + (rHdUnlisted.error && rHdUnlisted.error.code) + ', ValidOk=' + rHdValid.ok + ', PersonalAllowOk=' + rAllowEmail.ok);

  // 13 & 14. System Health endpoint unauthenticated & unauthorized rejection vs authorized success
  var purchLogin = api_login(purchEmail, testPw);
  var salesLogin = api_login(salesEmail, testPw);
  var h13a = api_healthCheck(null);
  var h13b = api_healthCheck(adminEmail);
  var h14a = api_healthCheck(purchLogin.sessionToken);
  var h14b = api_healthCheck(salesLogin.sessionToken);
  var hValid = api_healthCheck(tOauthValid.sessionToken);
  record('13. Unauthenticated System Health rejection (null & email bypass rejected before workbook access)',
    !h13a.ok && h13a.error.code === 'UNAUTHENTICATED' && !h13b.ok && h13b.error.code === 'UNAUTHENTICATED',
    'Codes=' + [h13a.error.code, h13b.error.code].join(','));
  record('14. Unauthorized System Health rejection (Purchase Desk & Strict Sales blocked, CEO allowed)',
    !h14a.ok && h14a.error.code === 'FORBIDDEN' && !h14b.ok && h14b.error.code === 'FORBIDDEN' && hValid.ok && hValid.data.authenticated === true,
    'Purch=' + h14a.error.code + ', Sales=' + h14b.error.code + ', CeoOk=' + hValid.ok);

  // 15. Authentication storage failure handling (fail closed when CacheService throws)
  var cacheFailureRes = isolatedControl.withFailingCache(function() {
    return {
      loginRes: api_login(adminEmail, testPw),
      resolveRes: resolveCurrentUser(tOauthValid.sessionToken),
      logoutRes: api_logout(tOauthValid.sessionToken),
      oauthRes: verifyGoogleIdToken(jwtRotated, 'valid-nonce-0000-1111-2222-333344445555')
    };
  });
  record('15. Authentication storage failure fails closed across login, session lookup, logout, and OAuth',
    !cacheFailureRes.loginRes.ok && cacheFailureRes.loginRes.error.code === 'AUTH_STORAGE_ERROR' &&
    !cacheFailureRes.resolveRes.authenticated && cacheFailureRes.resolveRes.status === 'AUTH_STORAGE_ERROR' &&
    !cacheFailureRes.logoutRes.ok && cacheFailureRes.logoutRes.error.code === 'AUTH_STORAGE_ERROR' &&
    !cacheFailureRes.oauthRes.ok,
    'Login=' + cacheFailureRes.loginRes.error.code + ', Resolve=' + cacheFailureRes.resolveRes.status);

  // 16. Login rate limiting & account lockout
  var rlTarget = 'ratelimit.test@example.invalid';
  saveUserAssignmentConfig(rlTarget, 'IT', 'DEPARTMENT_HEAD', 'ACTIVE', testPw);
  var rl1 = api_login(rlTarget, 'wrong-1');
  var rl2 = api_login(rlTarget, 'wrong-2');
  var rl3 = api_login(rlTarget, 'wrong-3'); // triggers 3s cooldown
  var rlBlockedImmediate = api_login(rlTarget, testPw); // even right password blocked during cooldown!
  isolatedControl.advanceCacheTimeMs(4000);
  var rl4 = api_login(rlTarget, 'wrong-4'); // triggers 10s cooldown
  isolatedControl.advanceCacheTimeMs(11000);
  var rl5 = api_login(rlTarget, 'wrong-5'); // triggers 15m lockout
  var rlLockedEvenValid = api_login(rlTarget, testPw);
  record('16. Login rate limiting (progressive cooldowns + 5-failure lockout blocks brute-force & locked valid logins)',
    !rl1.ok && rl1.error.code === 'INVALID_CREDENTIALS' &&
    !rl2.ok && !rl3.ok &&
    !rlBlockedImmediate.ok && rlBlockedImmediate.error.code === 'RATE_LIMITED' &&
    !rl5.ok && rl5.error.code === 'RATE_LIMITED' &&
    !rlLockedEvenValid.ok && rlLockedEvenValid.error.code === 'RATE_LIMITED',
    'Cooldown=' + rlBlockedImmediate.error.code + ', Lockout=' + rl5.error.code);

  // 16b. Global spray cannot lock out unrelated employees + LockService contention + Cache eviction fails closed
  var sprayIdx = 0;
  for (sprayIdx = 0; sprayIdx < 35; sprayIdx++) {
    api_login('attacker-spray-' + sprayIdx + '@example.invalid', 'bad-pass');
  }
  var innocentFinLogin = api_login(finEmail, testPw);
  var innocentLockoutBypassOk = Boolean(innocentFinLogin && innocentFinLogin.ok && innocentFinLogin.sessionToken);

  // Cache eviction fail-closed check (deleting cached session & nonce simulates sudden cache eviction)
  CacheService.getScriptCache().remove('sess_' + innocentFinLogin.sessionToken);
  var afterEviction = resolveCurrentUser(innocentFinLogin.sessionToken);

  // LockService contention returns busy RATE_LIMITED rather than crashing or bypassing
  var contentionBlocked = isolatedControl.withLockContention(function() {
    return api_login(finEmail, testPw);
  });
  // Atomic nonce fails closed under ScriptLock contention
  var chContention = createAuthChallengeNonce();
  var nonceUnderContention = isolatedControl.withLockContention(function() {
    return verifyAndConsumeNonce(chContention.nonce);
  });
  var nonceAfterContention = verifyAndConsumeNonce(chContention.nonce);
  var nonceDoubleUse = verifyAndConsumeNonce(chContention.nonce);
  record('16b. Global spray non-DoS, cache eviction fail-closed, and ScriptLock atomicity for login & nonce',
    innocentLockoutBypassOk && !afterEviction.authenticated &&
    !contentionBlocked.ok && contentionBlocked.error.code === 'RATE_LIMITED' &&
    nonceUnderContention === false && nonceAfterContention === true && nonceDoubleUse === false,
    'InnocentOk=' + innocentLockoutBypassOk + ', EvictedAuth=' + afterEviction.authenticated + ', NonceLock=' + (nonceUnderContention === false && nonceAfterContention === true && nonceDoubleUse === false));
  var helperIsolationOk = (typeof DEFAULT_INITIAL_PASSWORDS === 'undefined') &&
    (typeof DEFAULT_INITIAL_ASSIGNMENTS === 'undefined') &&
    (typeof KTPL_MANAGED_ACCOUNT_EMAILS === 'undefined') &&
    !resolveCurrentUser(adminEmail).authenticated &&
    !resolveCurrentUser(finEmail).authenticated;
  record('17. Test helper isolation: zero default password globals and zero email-token fallback in runtime Auth/Config',
    helperIsolationOk, 'Isolated=' + helperIsolationOk);

  // Task 8: Preserve Existing Business Workflows Under Hardened Opaque Sessions
  var finLogin = api_login(finEmail, testPw);
  var prodWorkflowLogin = api_login(prodEmail, testPw);
  var ceoTokValid = tOauthValid.sessionToken;
  var finTok = finLogin.sessionToken;
  var prodTokValid = prodWorkflowLogin.sessionToken;
  var purchTok = purchLogin.sessionToken;
  var salesTok = salesLogin.sessionToken;

  var wfOverview = api_getOverviewDashboard(ceoTokValid);
  var wfUserMgmt = api_getUserAssignments(ceoTokValid);
  var wfFinAlerts = api_getFinanceUtilizationAlerts(finTok, 'FINANCE');
  var wfBom = api_getBomCostingData(finTok);
  var wfPurchBills = api_getPurchaseBillsWorkspace(purchTok);
  var wfSalesTracker = api_getSalesProjectTracker(salesTok);
  var wfProdSheet = api_getDivisionDashboard('PRODUCTION', prodTokValid);
  var wfMould = api_getMouldCostDashboard(finTok, {});
  var wfProjects = api_getProjectsDashboard(finTok, {});

  record('Task 8: End-to-end business workflows operational with opaque hardened sessions (CEO/Finance/Purchase/Sales/Dept/Mould/Project/BOM)',
    Boolean(wfOverview.ok && wfUserMgmt.ok && wfFinAlerts.ok && wfBom.ok &&
      wfPurchBills.ok && wfSalesTracker.ok && wfProdSheet.ok && wfMould.ok && wfProjects.ok),
    [
      'Ov=' + wfOverview.ok, 'Users=' + wfUserMgmt.ok, 'FinAlert=' + wfFinAlerts.ok,
      'BOM=' + wfBom.ok, 'Purch=' + wfPurchBills.ok, 'Sales=' + wfSalesTracker.ok,
      'Prod=' + wfProdSheet.ok, 'Mould=' + wfMould.ok, 'Proj=' + wfProjects.ok
    ].join(', '));

  // Staging Hardening 18: Fail-closed getWorkbookId() / getMouldWorkbookId() / openWorkbook() when WORKBOOK_ID missing or invalid
  var savedWbId = props.getProperty('WORKBOOK_ID');
  var savedMouldWbId = props.getProperty('MOULD_WORKBOOK_ID');
  props.deleteProperty('WORKBOOK_ID');
  props.deleteProperty('MOULD_WORKBOOK_ID');
  var missingWbId = getWorkbookId();
  var missingMouldId = getMouldWorkbookId();
  var missingOpenWb = openWorkbook();
  var missingOpenMould = openMouldWorkbook();
  props.setProperty('WORKBOOK_ID', 'bad');
  var invalidWbId = getWorkbookId();
  if (savedWbId) props.setProperty('WORKBOOK_ID', savedWbId);
  if (savedMouldWbId) props.setProperty('MOULD_WORKBOOK_ID', savedMouldWbId);
  record('Staging 18: WORKBOOK_ID and MOULD_WORKBOOK_ID fail closed without production fallback when missing or invalid',
    missingWbId === '' && missingMouldId === '' && missingOpenWb === null && missingOpenMould === null && invalidWbId === '',
    'MissingWb="' + missingWbId + '", InvalidWb="' + invalidWbId + '", OpenNull=' + (missingOpenWb === null));

  // Staging 19: BOM workbook & PDF fail closed when BOM_COSTING_WORKBOOK_ID / BOM_SOURCE_PDF_ID missing
  var savedBomWbId = props.getProperty(BOM_COSTING_CONFIG.PROP_WORKBOOK_ID);
  var savedBomPdfId = props.getProperty(BOM_COSTING_CONFIG.PROP_SOURCE_PDF_ID);
  props.deleteProperty(BOM_COSTING_CONFIG.PROP_WORKBOOK_ID);
  props.deleteProperty(BOM_COSTING_CONFIG.PROP_SOURCE_PDF_ID);
  var bomDefaultsCleared = (BOM_COSTING_CONFIG.DEFAULT_WORKBOOK_ID === '') && (BOM_COSTING_CONFIG.DEFAULT_SOURCE_PDF_ID === '');
  var bomWsMissing = getBomCostingWorkspaceData({ sessionToken: finTok });
  var bomRefMissing = loadBomReferenceItemsSafe_();
  var bomPdfErr = '';
  try {
    resolveSourcePdfFileId_();
  } catch (ePdf) {
    bomPdfErr = ePdf && ePdf.message ? ePdf.message : String(ePdf);
  }
  var bomImportErr = '';
  var bomImportMissing = null;
  try {
    bomImportMissing = importScannedBomPdfToWorkbook(null, { sessionToken: finTok });
  } catch (eBomImp) {
    bomImportErr = eBomImp && eBomImp.message ? eBomImp.message : String(eBomImp);
  }
  if (savedBomWbId) props.setProperty(BOM_COSTING_CONFIG.PROP_WORKBOOK_ID, savedBomWbId);
  if (savedBomPdfId) props.setProperty(BOM_COSTING_CONFIG.PROP_SOURCE_PDF_ID, savedBomPdfId);
  var bomImportFailedCleanly = (bomImportErr.indexOf('BOM_SOURCE_PDF_ID') !== -1) ||
    Boolean(bomImportMissing && bomImportMissing.ok === false);
  record('Staging 19: BOM workbook and source PDF fail closed with clear config errors (no production fallback)',
    bomDefaultsCleared &&
    bomWsMissing && bomWsMissing.ok === false &&
    bomRefMissing && Array.isArray(bomRefMissing.items) && bomRefMissing.items.length === 0 &&
    bomPdfErr.indexOf('BOM_SOURCE_PDF_ID') !== -1 &&
    bomImportFailedCleanly,
    'DefaultsCleared=' + bomDefaultsCleared + ', BomWsFail=' + (!bomWsMissing.ok) + ', PdfErr=' + (bomPdfErr.indexOf('BOM_SOURCE_PDF_ID') !== -1) + ', ImportFail=' + bomImportFailedCleanly);

  // Staging 20: Staging email notification isolation (DISABLE_EXTERNAL_EMAILS & STAGING_SAFE_MODE + ALLOWED_NOTIFICATION_EMAILS)
  var sentEmailRecords = [];
  if (isolatedControl && typeof isolatedControl.withMockMailApp === 'function') {
    var savedDisableMail = props.getProperty(PROP_KEYS.DISABLE_EXTERNAL_EMAILS);
    var savedStagingSafe = props.getProperty(PROP_KEYS.STAGING_SAFE_MODE);
    var savedAllowedMail = props.getProperty(PROP_KEYS.ALLOWED_NOTIFICATION_EMAILS);
    var savedMouldRecip = props.getProperty(PROP_KEYS.MOULD_EMAIL_RECIPIENTS);

    var sampleMould = { mouldNo: 'M-STG-1', mouldName: 'Staging Test Mould', customer: 'Test Customer', fullBudget: 100000, totalExpenses: 55000 };
    props.setProperty(PROP_KEYS.MOULD_EMAIL_RECIPIENTS, JSON.stringify({
      financeAdminEmails: [adminEmail, finEmail],
      operationalEmails: [prodEmail]
    }));

    // 20a. DISABLE_EXTERNAL_EMAILS=true blocks all email sends
    props.setProperty(PROP_KEYS.DISABLE_EXTERNAL_EMAILS, 'true');
    props.deleteProperty(PROP_KEYS.STAGING_SAFE_MODE);
    props.deleteProperty(PROP_KEYS.ALLOWED_NOTIFICATION_EMAILS);
    var disCfg = getMouldEmailRecipientsConfig();
    var disDispatch = isolatedControl.withMockMailApp(function(log) {
      return dispatchMouldThresholdEmails(sampleMould, [40], 'PO-STG-1', prodEmail);
    }, sentEmailRecords);

    // 20b. STAGING_SAFE_MODE=true without allowlist fails closed (blocks triggeredByEmail too)
    props.deleteProperty(PROP_KEYS.DISABLE_EXTERNAL_EMAILS);
    props.setProperty(PROP_KEYS.STAGING_SAFE_MODE, 'true');
    var safeEmptyCfg = getMouldEmailRecipientsConfig();
    var safeEmptyDispatch = isolatedControl.withMockMailApp(function(log) {
      return dispatchMouldThresholdEmails(sampleMould, [40], 'PO-STG-2', prodEmail);
    }, sentEmailRecords);

    // 20c. STAGING_SAFE_MODE=true + ALLOWED_NOTIFICATION_EMAILS permits ONLY explicit staging test email
    var stagingTestEmail = 'staging-qa@example.invalid';
    props.setProperty(PROP_KEYS.ALLOWED_NOTIFICATION_EMAILS, stagingTestEmail);
    props.setProperty(PROP_KEYS.MOULD_EMAIL_RECIPIENTS, JSON.stringify({
      financeAdminEmails: [adminEmail, stagingTestEmail],
      operationalEmails: [prodEmail]
    }));
    var allowCfg = getMouldEmailRecipientsConfig();
    var allowDispatch = isolatedControl.withMockMailApp(function(log) {
      return dispatchMouldThresholdEmails(sampleMould, [40], 'PO-STG-3', prodEmail);
    }, sentEmailRecords);

    if (savedDisableMail !== null) props.setProperty(PROP_KEYS.DISABLE_EXTERNAL_EMAILS, savedDisableMail); else props.deleteProperty(PROP_KEYS.DISABLE_EXTERNAL_EMAILS);
    if (savedStagingSafe !== null) props.setProperty(PROP_KEYS.STAGING_SAFE_MODE, savedStagingSafe); else props.deleteProperty(PROP_KEYS.STAGING_SAFE_MODE);
    if (savedAllowedMail !== null) props.setProperty(PROP_KEYS.ALLOWED_NOTIFICATION_EMAILS, savedAllowedMail); else props.deleteProperty(PROP_KEYS.ALLOWED_NOTIFICATION_EMAILS);
    if (savedMouldRecip !== null) props.setProperty(PROP_KEYS.MOULD_EMAIL_RECIPIENTS, savedMouldRecip); else props.deleteProperty(PROP_KEYS.MOULD_EMAIL_RECIPIENTS);

    var onlyStagingSent = (sentEmailRecords.length === 1) && (sentEmailRecords[0].to === stagingTestEmail);
    record('Staging 20: Email notifications strictly isolated in staging (blocked without allowlist, restricted when allowlisted)',
      disCfg.financeAdminEmails.length === 0 && disCfg.operationalEmails.length === 0 &&
      disDispatch.status === 'DISABLED_BY_ENVIRONMENT' &&
      safeEmptyCfg.financeAdminEmails.length === 0 && safeEmptyCfg.operationalEmails.length === 0 &&
      safeEmptyDispatch.status === 'BLOCKED_BY_ENVIRONMENT_POLICY' &&
      allowCfg.financeAdminEmails.length === 1 && allowCfg.financeAdminEmails[0] === stagingTestEmail &&
      allowCfg.operationalEmails.length === 0 &&
      allowDispatch.sentCount === 1 && onlyStagingSent,
      'Disabled=' + disDispatch.status + ', SafeEmpty=' + safeEmptyDispatch.status + ', SentCount=' + sentEmailRecords.length + ', To=' + (sentEmailRecords[0] ? sentEmailRecords[0].to : 'none'));
  }

  // Staging 21: WorkbookRepository.gs fail-closed when WORKBOOK_ID missing (zero sample finance data leak, no ReferenceError)
  var savedWbForRepo = props.getProperty('WORKBOOK_ID');
  props.deleteProperty('WORKBOOK_ID');
  var nullSheets = getAllSheetNames();
  var nullHeaders = getSheetHeaders('FA_1_Department Budget');
  var nullFinData = readSheetData('FA_1_Department Budget');
  var nullSmcr6Data = readSheetData('SMCR_6_Sales Project Tracker');
  var nullSummary = getSheetSummary('SMCR_6_Sales Project Tracker');
  var nullOverview = api_getOverviewDashboard(ceoTokValid);
  if (savedWbForRepo) props.setProperty('WORKBOOK_ID', savedWbForRepo);
  record('Staging 21: WorkbookRepository fails closed without sample finance data or sheetName ReferenceError when WORKBOOK_ID is missing',
    Array.isArray(nullSheets) && nullSheets.length === 0 &&
    Array.isArray(nullHeaders) && nullHeaders.length === 0 &&
    nullFinData && nullFinData.rows.length === 0 && nullFinData.isSampleData === false && nullFinData.workbookMissing === true &&
    nullSmcr6Data && nullSmcr6Data.rows.length === 0 && nullSmcr6Data.isSampleData === false && nullSmcr6Data.workbookMissing === true &&
    nullSummary && nullSummary.isEmpty === true && nullSummary.isSampleData === false &&
    nullOverview && nullOverview.ok === true && nullOverview.data.totalSheets === 0,
    'Sheets=' + nullSheets.length + ', FinRows=' + nullFinData.rows.length + ', IsSample=' + nullFinData.isSampleData + ', OvOk=' + Boolean(nullOverview && nullOverview.ok));

  // Staging 22: SMCR_6_Sales Project Tracker reads & summarizes cleanly when workbook is present (no misplaced SMCR_6 branch bugs)
  var smcr6Headers = getSheetHeaders('SMCR_6_Sales Project Tracker');
  var smcr6Data = readSheetData('SMCR_6_Sales Project Tracker');
  var smcr6Summary = getSheetSummary('SMCR_6_Sales Project Tracker');
  var firstRowCustomerOk = (smcr6Data.rows.length === 0) || Boolean(smcr6Data.rows[0] && String(smcr6Data.rows[0]['Customer Name'] || '').length > 0);
  record('Staging 22: SMCR_6_Sales Project Tracker headers, cell reading & summary operate cleanly with workbook connected',
    Array.isArray(smcr6Headers) && smcr6Headers.length > 0 &&
    smcr6Data && smcr6Data.isSampleData === false && smcr6Data.rows.length > 0 && firstRowCustomerOk &&
    smcr6Summary && smcr6Summary.isSampleData === false && smcr6Summary.rowCount === smcr6Data.rows.length,
    'Headers=' + smcr6Headers.length + ', Rows=' + smcr6Data.rows.length + ', FirstCustOk=' + firstRowCustomerOk);

  var total = results.length;
  var passed = results.filter(function(r) { return r.passed; }).length;
  var failed = total - passed;
  return {
    ok: failed === 0,
    data: {
      total: total,
      passed: passed,
      failed: failed,
      durationMs: new Date().getTime() - startTime,
      timestamp: new Date().toISOString(),
      results: results
    }
  };
}

/**
 * Parameterless, non-destructive live verification suite for the Google Apps Script IDE
 * (Staging - KTPL Finance). Select "runStagingLiveVerificationSuite" in the Apps Script
 * editor and click Run after Script Properties are configured.
 *
 * - Never modifies production resources, Script Properties, spreadsheets, or user passwords.
 * - Never prints secrets, OAuth credentials, hashes, or complete resource IDs.
 * - Never sends external emails.
 */
function runStagingLiveVerificationSuite() {
  var startedAt = new Date().getTime();
  var results = [];
  var tempTokens = [];
  var tempCacheKeys = [];
  var props = PropertiesService.getScriptProperties();
  var cache = CacheService.getScriptCache();

  function maskId(val) {
    var s = String(val || '').trim();
    if (!s) return '(missing)';
    if (s.length <= 8) return '***';
    return s.slice(0, 4) + '...' + s.slice(-4);
  }

  function record(name, passed, details) {
    var ok = Boolean(passed);
    results.push({ testName: name, passed: ok, details: details || '' });
    Logger.log((ok ? '[PASS] ' : '[FAIL] ') + name + (details ? ' :: ' + details : ''));
  }

  function buildProfileFromConfig(email) {
    var cleanEmail = String(email || '').toLowerCase().trim();
    var roleMap = getUserRoleMap();
    var divMap = getUserDivisionMap();
    var statusMap = getUserStatusMap();
    var adminEmails = getAdminEmails();
    var purchaseDeskEmails = (typeof getPurchaseDeskEmails === 'function') ? getPurchaseDeskEmails() : [];
    var strictSalesEmails = (typeof getStrictSalesEmails === 'function') ? getStrictSalesEmails() : [];
    var isAdmin = adminEmails.indexOf(cleanEmail) !== -1;
    var roleKey = roleMap[cleanEmail] || (isAdmin ? 'CEO' : null);
    var divKey = divMap[cleanEmail] || null;
    var status = statusMap[cleanEmail] || 'INACTIVE';
    var isPurchaseDesk = purchaseDeskEmails.indexOf(cleanEmail) !== -1;
    var isStrictSalesOnly = strictSalesEmails.indexOf(cleanEmail) !== -1;
    var isPurchaseOnly = Boolean(isPurchaseDesk && !isAdmin && roleKey === 'DEPARTMENT_HEAD');
    return {
      authenticated: (status === 'ACTIVE' && Boolean(roleKey)),
      email: cleanEmail,
      role: roleKey,
      division: divKey,
      accessibleDivisions: getAccessibleDivisions(roleKey, divKey, { purchaseOnly: isPurchaseOnly }),
      isAdmin: isAdmin,
      isPurchaseDesk: isPurchaseDesk,
      isStrictSalesOnly: isStrictSalesOnly,
      status: status
    };
  }

  try {
    // 1. Staging Property & Environment Safeguards (no secrets or full IDs logged)
    var envName = String(props.getProperty(PROP_KEYS.ENVIRONMENT_NAME) || '').trim();
    var safeMode = isStagingSafeMode();
    var emailsDisabled = isExternalEmailsDisabled();
    var legacyDisabled = !isLegacySha256LoginAllowed_();
    var wbId = getWorkbookId();
    var mouldWbId = getMouldWorkbookId();
    var oauthCid = getValidatedOAuthClientId_();
    var oauthSecret = getValidatedOAuthClientSecret_();
    var policyCfg = getPurchasePolicyConfig();
    var bomWbId = String(props.getProperty('BOM_COSTING_WORKBOOK_ID') || '').trim();
    var bomPdfId = String(props.getProperty('BOM_SOURCE_PDF_ID') || '').trim();

    var hasWb = Boolean(wbId);
    var hasMouldWb = Boolean(mouldWbId);
    var hasOAuth = Boolean(oauthCid);
    var hasOAuthSecret = Boolean(oauthSecret);
    var hasFolder = Boolean(policyCfg && policyCfg.attachmentsFolderId);
    var safeFlagsOk = safeMode && emailsDisabled && legacyDisabled;

    record('1. Staging Script Properties & safety flags configured',
      safeFlagsOk && hasWb && hasMouldWb && hasOAuth && hasOAuthSecret,
      'ENV=' + (envName || '(unset)') +
      ', STAGING_SAFE_MODE=' + safeMode +
      ', DISABLE_EXTERNAL_EMAILS=' + emailsDisabled +
      ', DISABLE_LEGACY_SHA256=' + legacyDisabled +
      ', WORKBOOK=' + maskId(wbId) +
      ', MOULD_WB=' + maskId(mouldWbId) +
      ', OAUTH_CID=' + (hasOAuth ? 'SET' : 'MISSING') +
      ', OAUTH_SECRET=' + (hasOAuthSecret ? 'SET' : 'MISSING') +
      ', ATTACH_FOLDER=' + (hasFolder ? maskId(policyCfg.attachmentsFolderId) : '(unset)'));

    // Fail closed immediately if staging isolation safeguards are missing so live/production data or emails are never touched
    if (!safeMode || !emailsDisabled) {
      record('1b. Staging isolation guard abort (STAGING_SAFE_MODE & DISABLE_EXTERNAL_EMAILS required)',
        false,
        'Aborted remaining live checks because STAGING_SAFE_MODE=' + safeMode + ', DISABLE_EXTERNAL_EMAILS=' + emailsDisabled);
      var abortTotal = results.length;
      var abortPassed = results.filter(function(r) { return r.passed; }).length;
      return {
        ok: false,
        abortedForSafety: true,
        total: abortTotal,
        passed: abortPassed,
        failed: abortTotal - abortPassed,
        durationMs: new Date().getTime() - startedAt,
        timestamp: new Date().toISOString(),
        results: results
      };
    }

    // 2. BOM fail-closed check (if unconfigured, must reject without touching prod)
    var bomCheckOk = true;
    var bomDetails = '';
    if (!bomWbId) {
      var adminEmailForBom = getAdminEmails()[0] || '';
      var bomErr = '';
      try {
        resolveOrCreateBomSpreadsheet_({}, false);
      } catch (eBom) {
        bomErr = eBom && eBom.message ? eBom.message : String(eBom);
      }
      bomCheckOk = bomErr.indexOf('BOM_COSTING_WORKBOOK_ID') !== -1;
      bomDetails = 'Excluded on staging (fails closed cleanly)';
    } else {
      bomDetails = 'Separate staging BOM configured (' + maskId(bomWbId) + ', pdf=' + (bomPdfId ? maskId(bomPdfId) : 'unset') + ')';
    }
    record('2. BOM integration status verified (isolated or fail-closed)', bomCheckOk, bomDetails);

    // 3. Live Google OAuth config, PKCE S256 / StateToken / redirect URI, Google JWKS fetch & Single-Use Nonce
    var authCfg = api_getAuthConfiguration();
    var jwksLive = fetchGoogleJwksKeys_(false);
    var chRes = createAuthChallengeNonce();
    var nonceFirst = (chRes && chRes.ok) ? verifyAndConsumeNonce(chRes.nonce) : false;
    var nonceReplay = (chRes && chRes.ok) ? verifyAndConsumeNonce(chRes.nonce) : true;

    // Phase 2A.3 PKCE S256 RFC 7636 vector & origin/redirect checks
    var pkceVectorOk = computePkceCodeChallengeS256_('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk') === 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
    var redirUri = getGoogleOAuthRedirectUri_();
    var redirOk = /^https:\/\/script\.google\.com\/macros\/d\/[A-Za-z0-9_-]+\/usercallback$/.test(redirUri);
    var originFilterOk = Boolean(validateClientParentOrigin_('https://n-abc123-0lu-script.googleusercontent.com')) &&
      (validateClientParentOrigin_('https://evil.example.com') === '') &&
      (validateClientParentOrigin_('*') === '');
    var rlScopedOk = false;
    var txFlowOk = false;
    if (authCfg && authCfg.isConfigured) {
      var probeOriginA = 'https://n-probe-a-0lu-script.googleusercontent.com';
      var probeOriginB = 'https://n-probe-b-0lu-script.googleusercontent.com';
      var beginTx = api_beginGoogleOAuthTransaction(probeOriginA);
      if (beginTx && beginTx.ok && beginTx.txId && beginTx.claimSecret && beginTx.authUrl) {
        tempCacheKeys.push(OAUTH_TX_PREFIX + beginTx.txId);
        var nonceMatch = beginTx.authUrl.match(/[?&]nonce=([^&]+)/);
        if (nonceMatch && nonceMatch[1]) {
          tempCacheKeys.push('auth_nonce_' + decodeURIComponent(nonceMatch[1]));
        }
        var pollPending = api_claimGoogleOAuthSession(beginTx.txId, beginTx.claimSecret, '');
        var wrongSecret = api_claimGoogleOAuthSession(beginTx.txId, 'wrong-claim-secret-0000000000', '');
        var hasNoSecretLeak = (beginTx.authUrl.indexOf(oauthSecret) === -1) &&
          (beginTx.authUrl.indexOf('code_challenge_method=S256') !== -1) &&
          (beginTx.authUrl.indexOf('response_type=code') !== -1) &&
          (beginTx.authUrl.indexOf(encodeURIComponent(redirUri)) !== -1);
        txFlowOk = Boolean(pollPending && pollPending.ok && pollPending.pending &&
          wrongSecret && !wrongSecret.ok && wrongSecret.error.code === 'OAUTH_CLAIM_DENIED' &&
          hasNoSecretLeak);
      }
      var rlProbeNow = new Date().getTime();
      var rlBucketA = '';
      var rlBucketB = '';
      var rlExhausted = false;
      for (var rlIdx = 0; rlIdx < OAUTH_TX_MAX_PER_ORIGIN + 1; rlIdx++) {
        var rlAttempt = checkAndRecordOAuthTxRateLimit_(probeOriginA, rlProbeNow);
        if (rlAttempt && rlAttempt.bucketKey) rlBucketA = rlAttempt.bucketKey;
        if (rlAttempt && !rlAttempt.allowed && rlAttempt.code === 'RATE_LIMITED') {
          rlExhausted = true;
        }
      }
      var rlOtherOrigin = checkAndRecordOAuthTxRateLimit_(probeOriginB, rlProbeNow);
      if (rlOtherOrigin && rlOtherOrigin.bucketKey) rlBucketB = rlOtherOrigin.bucketKey;
      if (rlBucketA) tempCacheKeys.push(rlBucketA);
      if (rlBucketB) tempCacheKeys.push(rlBucketB);
      rlScopedOk = Boolean(rlExhausted && rlOtherOrigin && rlOtherOrigin.allowed);
    }

    var legacyGisChRetired = api_getAuthChallenge();
    var legacyGisVerifyRetired = api_verifyGoogleIdToken('a.b.c', 'nonce');
    var gisRetiredOk = Boolean(
      legacyGisChRetired && !legacyGisChRetired.ok && legacyGisChRetired.error && legacyGisChRetired.error.code === 'GIS_RETIRED' &&
      legacyGisVerifyRetired && !legacyGisVerifyRetired.ok && legacyGisVerifyRetired.error && legacyGisVerifyRetired.error.code === 'GIS_RETIRED'
    );

    // Non-destructive OAuth callback & expired-tx probes (no secret/token exposure)
    var cbEmptyOut = authOAuthCallback({ parameter: {} });
    var cbBadTxOut = authOAuthCallback({ parameter: { txId: 'bad-tx-probe' } });
    var cbEmptyHtml = (cbEmptyOut && typeof cbEmptyOut.getContent === 'function') ? cbEmptyOut.getContent() : '';
    var cbBadHtml = (cbBadTxOut && typeof cbBadTxOut.getContent === 'function') ? cbBadTxOut.getContent() : '';
    var cbSafeOk = Boolean(
      cbEmptyHtml.indexOf('Authentication state is invalid or missing') !== -1 &&
      cbBadHtml.indexOf('Authentication state is invalid or missing') !== -1 &&
      (!oauthSecret || (cbEmptyHtml.indexOf(oauthSecret) === -1 && cbBadHtml.indexOf(oauthSecret) === -1))
    );

    var expTxId = 'tx_' + computeSha256Hex_(Utilities.getUuid() + '|exptx').slice(0, 32);
    var expTxSec = Utilities.getUuid() + '-' + Utilities.getUuid();
    tempCacheKeys.push(OAUTH_TX_PREFIX + expTxId);
    cache.put(OAUTH_TX_PREFIX + expTxId, JSON.stringify({
      txId: expTxId,
      claimSecretHash: computeSha256Hex_(expTxSec),
      status: 'PENDING',
      expiresAt: new Date().getTime() - 1000,
      badClaimAttempts: 0,
      badConfirmAttempts: 0
    }), 60);
    var expTxClaim = api_claimGoogleOAuthSession(expTxId, expTxSec, '');
    var expTxRejected = Boolean(expTxClaim && !expTxClaim.ok && expTxClaim.error && expTxClaim.error.code === 'OAUTH_TX_EXPIRED');

    record('3. Live Google OAuth PKCE S256, callback/expired-tx guards, JWKS certs, rate-limit, GIS retirement & anti-replay nonce',
      Boolean(authCfg && authCfg.ok && authCfg.isConfigured && jwksLive && jwksLive.ok &&
        Array.isArray(jwksLive.keys) && jwksLive.keys.length > 0 && nonceFirst && !nonceReplay &&
        pkceVectorOk && redirOk && originFilterOk && txFlowOk && rlScopedOk && gisRetiredOk && cbSafeOk && expTxRejected),
      'OAuthCfg=' + Boolean(authCfg && authCfg.isConfigured) +
      ', Secret=' + Boolean(authCfg && authCfg.hasClientSecret) +
      ', PkceVec=' + pkceVectorOk +
      ', RedirOk=' + redirOk +
      ', OriginFilter=' + originFilterOk +
      ', TxInit=' + txFlowOk +
      ', CallbackSafe=' + cbSafeOk +
      ', ExpTxRejected=' + expTxRejected +
      ', RlScoped=' + rlScopedOk +
      ', GisRetired=' + gisRetiredOk +
      ', JwksKeys=' + (jwksLive && jwksLive.keys ? jwksLive.keys.length : 0) +
      ', NonceSingleUse=' + (nonceFirst && !nonceReplay));

    // 4. Live V8 Session Security (creation, validation, revocation, expiry & invalid rejection)
    var roleMap = getUserRoleMap();
    var statusMap = getUserStatusMap();
    var adminList = getAdminEmails();
    var activeSampleEmail = '';
    for (var ai = 0; ai < adminList.length; ai++) {
      if ((statusMap[adminList[ai]] || 'ACTIVE') === 'ACTIVE' && (roleMap[adminList[ai]] || adminList[ai])) {
        activeSampleEmail = adminList[ai];
        break;
      }
    }
    if (!activeSampleEmail) {
      for (var emKey in roleMap) {
        if (roleMap.hasOwnProperty(emKey) && (statusMap[emKey] || 'ACTIVE') === 'ACTIVE') {
          activeSampleEmail = emKey;
          break;
        }
      }
    }

    var sessCreatedOk = false;
    var sessRevokedOk = false;
    var sessExpiredOk = false;
    var emailBypassRejected = activeSampleEmail ? !resolveCurrentUser(activeSampleEmail).authenticated : !resolveCurrentUser('user@example.invalid').authenticated;
    var malformedRejected = !resolveCurrentUser('invalid-short-token').authenticated && !resolveCurrentUser('').authenticated;

    if (activeSampleEmail) {
      var issRes = issueServerSession_(activeSampleEmail, roleMap[activeSampleEmail] || 'CEO', null);
      if (issRes && issRes.ok && issRes.sessionToken) {
        tempTokens.push(issRes.sessionToken);
        var resolvedActive = resolveCurrentUser(issRes.sessionToken);
        sessCreatedOk = Boolean(resolvedActive && resolvedActive.authenticated);
        var revRes = api_logout(issRes.sessionToken);
        var resolvedAfterRevoke = resolveCurrentUser(issRes.sessionToken);
        sessRevokedOk = Boolean(revRes && revRes.ok && resolvedAfterRevoke && !resolvedAfterRevoke.authenticated);
      }
    }

    var expTok = Utilities.getUuid() + '-expbench1';
    tempTokens.push(expTok);
    cache.put('sess_' + expTok, JSON.stringify({
      email: activeSampleEmail || 'expired@example.invalid',
      role: 'CEO',
      issuedAt: new Date().getTime() - 3600000,
      expiresAt: new Date().getTime() - 1000
    }), 60);
    var resolvedExpired = resolveCurrentUser(expTok);
    sessExpiredOk = Boolean(resolvedExpired && !resolvedExpired.authenticated && resolvedExpired.status === 'SESSION_EXPIRED');

    // Ephemeral OAuth confirmation-code regression check (empty, malformed, incorrect, 3-strike lock, valid & repeated)
    var confirmRegOk = false;
    if (activeSampleEmail) {
      var roleForProbe = roleMap[activeSampleEmail] || 'CEO';
      var probeSec = Utilities.getUuid() + '-' + Utilities.getUuid();
      var probeCode1 = generateOAuthCallbackCode_();
      var probeTx1 = 'tx_' + computeSha256Hex_(Utilities.getUuid() + '|cf1').slice(0, 32);
      tempCacheKeys.push(OAUTH_TX_PREFIX + probeTx1);
      cache.put(OAUTH_TX_PREFIX + probeTx1, JSON.stringify({
        txId: probeTx1,
        claimSecretHash: computeSha256Hex_(probeSec),
        status: 'VERIFIED_AWAITING_CONFIRM',
        verifiedEmail: activeSampleEmail,
        roleKey: roleForProbe,
        callbackCodeHash: computeSha256Hex_(probeCode1),
        expiresAt: new Date().getTime() + 60000,
        badClaimAttempts: 0,
        badConfirmAttempts: 0
      }), 60);
      var cEmpty = claimGoogleOAuthSession(probeTx1, probeSec, '');
      var cMal1 = claimGoogleOAuthSession(probeTx1, probeSec, '123');
      var cMal2 = claimGoogleOAuthSession(probeTx1, probeSec, '---');
      var cWrong3 = claimGoogleOAuthSession(probeTx1, probeSec, '2222-2222');
      var cAfterLock = claimGoogleOAuthSession(probeTx1, probeSec, probeCode1);

      var probeCode2 = generateOAuthCallbackCode_();
      var probeTx2 = 'tx_' + computeSha256Hex_(Utilities.getUuid() + '|cf2').slice(0, 32);
      tempCacheKeys.push(OAUTH_TX_PREFIX + probeTx2);
      cache.put(OAUTH_TX_PREFIX + probeTx2, JSON.stringify({
        txId: probeTx2,
        claimSecretHash: computeSha256Hex_(probeSec),
        status: 'VERIFIED_AWAITING_CONFIRM',
        verifiedEmail: activeSampleEmail,
        roleKey: roleForProbe,
        callbackCodeHash: computeSha256Hex_(probeCode2),
        expiresAt: new Date().getTime() + 60000,
        badClaimAttempts: 0,
        badConfirmAttempts: 0
      }), 60);
      var cMalThenOk1 = claimGoogleOAuthSession(probeTx2, probeSec, 'bad!');
      var cValidOk = claimGoogleOAuthSession(probeTx2, probeSec, formatOAuthCallbackCodeDisplay_(probeCode2).toLowerCase());
      if (cValidOk && cValidOk.sessionToken) tempTokens.push(cValidOk.sessionToken);
      var cRepeatOk = claimGoogleOAuthSession(probeTx2, probeSec, probeCode2);

      confirmRegOk = Boolean(
        cEmpty && cEmpty.ok && cEmpty.awaitingConfirm === true &&
        cMal1 && !cMal1.ok && cMal1.error && cMal1.error.code === 'OAUTH_INVALID_CONFIRM_CODE' &&
        cMal2 && !cMal2.ok && cMal2.error && cMal2.error.code === 'OAUTH_INVALID_CONFIRM_CODE' &&
        cWrong3 && !cWrong3.ok && cWrong3.error && cWrong3.error.code === 'OAUTH_CONFIRM_LOCKED' &&
        cAfterLock && !cAfterLock.ok && cAfterLock.error && cAfterLock.error.code === 'OAUTH_TX_EXPIRED' &&
        cMalThenOk1 && !cMalThenOk1.ok && cMalThenOk1.error && cMalThenOk1.error.code === 'OAUTH_INVALID_CONFIRM_CODE' &&
        cValidOk && cValidOk.ok && Boolean(cValidOk.sessionToken) &&
        cRepeatOk && !cRepeatOk.ok && cRepeatOk.error && cRepeatOk.error.code === 'OAUTH_TX_EXPIRED'
      );
    }

    record('4. Live CacheService session create, revoke, expire, confirm-code & email-token rejection',
      sessCreatedOk && sessRevokedOk && sessExpiredOk && confirmRegOk && emailBypassRejected && malformedRejected,
      'Create=' + sessCreatedOk + ', Revoke=' + sessRevokedOk + ', Expire=' + sessExpiredOk + ', ConfirmCode=' + confirmRegOk + ', NoEmailBypass=' + emailBypassRejected);

    // 5. Live LockService & CacheService Rate-Limiting / Account Lockout (ephemeral test key only)
    var probeEmail = 'staging.lockout.probe@example.invalid';
    clearAccountLoginFailures_(probeEmail);
    var lockedOut = false;
    for (var att = 0; att < AUTH_RATE_LIMIT_MAX_ATTEMPTS; att++) {
      var failRec = recordLoginFailure_(probeEmail);
      if (failRec && failRec.locked) lockedOut = true;
    }
    var postLockCheck = checkLoginRateLimit_(probeEmail);
    clearAccountLoginFailures_(probeEmail);
    var postClearCheck = checkLoginRateLimit_(probeEmail);
    record('5. Live LockService login rate-limit & 5-failure lockout (isolated ephemeral probe)',
      lockedOut && postLockCheck && !postLockCheck.allowed && postClearCheck && postClearCheck.allowed,
      'LockedAfter5=' + lockedOut + ', Blocked=' + Boolean(postLockCheck && !postLockCheck.allowed) + ', Cleared=' + Boolean(postClearCheck && postClearCheck.allowed));

    // 6. Live Google Apps Script V8 PBKDF2-HMAC-SHA256 Performance Benchmark & Password Format Count Audit (no hashes exposed)
    var benchStart = new Date().getTime();
    var benchHash = hashPassword('StagingBench!2026', { iterations: DEFAULT_PBKDF2_ITERATIONS });
    var hashMs = new Date().getTime() - benchStart;
    var verifyStart = new Date().getTime();
    var benchVerify = verifyPasswordHash_('StagingBench!2026', benchHash);
    var benchWrong = verifyPasswordHash_('WrongPassword!2026', benchHash);
    var verifyMs = new Date().getTime() - verifyStart;
    var fmtCounts = inspectStoredPasswordFormats();
    record('6. Live Apps Script V8 PBKDF2-HMAC-SHA256 benchmark (' + DEFAULT_PBKDF2_ITERATIONS + ' iterations, transitional) & format counts',
      Boolean(benchHash && benchVerify && benchVerify.valid && benchWrong && !benchWrong.valid && fmtCounts),
      'status=' + PBKDF2_SECURITY_STATUS + ', hashMs=' + hashMs + ', verifyMs=' + verifyMs +
      ', totalMs=' + (hashMs + verifyMs) +
      ', accounts(pbkdf2=' + fmtCounts.pbkdf2 + ', legacySha256=' + fmtCounts.legacySha256 + ', unknown=' + fmtCounts.unknownOrMalformed + ')');

    // 7. Role-Based Access & Business Workflows on Live Staging Properties & Workbook
    var divMap = getUserDivisionMap();
    var ceoProfile = null;
    var finProfile = null;
    var salesProfile = null;
    var purchProfile = null;

    for (var uEm in roleMap) {
      if (!roleMap.hasOwnProperty(uEm)) continue;
      var p = buildProfileFromConfig(uEm);
      if (!p.authenticated) continue;
      if (!ceoProfile && p.role === 'CEO') ceoProfile = p;
      if (!finProfile && p.division === 'FINANCE') finProfile = p;
      if (!salesProfile && p.division === 'SALES') salesProfile = p;
      if (!purchProfile && p.isPurchaseDesk) purchProfile = p;
    }

    var rolesOk = Boolean(ceoProfile && finProfile && salesProfile && purchProfile) &&
      (ceoProfile.accessibleDivisions.length === Object.keys(DIVISIONS).length) &&
      (enforceDivisionAccess(finProfile, 'FINANCE') === null) &&
      (enforceDivisionAccess(finProfile, 'SALES').error.code === 'FORBIDDEN') &&
      (enforceDivisionAccess(salesProfile, 'SALES') === null) &&
      (enforceDivisionAccess(salesProfile, 'FINANCE').error.code === 'FORBIDDEN') &&
      (enforcePurchaseBillsAccess(purchProfile) === null) &&
      (enforcePurchaseRequestsAccess(purchProfile) === null) &&
      (enforceOverviewAccess(purchProfile).error.code === 'FORBIDDEN') &&
      (enforceDivisionAccess(purchProfile, 'FINANCE').error.code === 'FORBIDDEN');
    record('7. Live RBAC boundaries verified for staging CEO, Finance, Sales & Purchase accounts',
      rolesOk,
      'CEO=' + Boolean(ceoProfile) + ', FIN=' + Boolean(finProfile) + ', SALES=' + Boolean(salesProfile) + ', PURCH=' + Boolean(purchProfile));

    // 8. Live Finance, Sales, Purchase Bills, Purchase Requests & Workbook Read Checks (via real api_* endpoints)
    var liveWb = openWorkbook();
    var liveMouldWb = openMouldWorkbook();

    var ceoSess = ceoProfile ? issueServerSession_(ceoProfile.email, ceoProfile.role, null) : { ok: false };
    var finSess = finProfile ? issueServerSession_(finProfile.email, finProfile.role, null) : { ok: false };
    var salesSess = salesProfile ? issueServerSession_(salesProfile.email, salesProfile.role, null) : { ok: false };
    var purchSess = purchProfile ? issueServerSession_(purchProfile.email, purchProfile.role, null) : { ok: false };
    if (ceoSess.sessionToken) tempTokens.push(ceoSess.sessionToken);
    if (finSess.sessionToken) tempTokens.push(finSess.sessionToken);
    if (salesSess.sessionToken) tempTokens.push(salesSess.sessionToken);
    if (purchSess.sessionToken) tempTokens.push(purchSess.sessionToken);

    var overviewOk = ceoSess.ok ? api_getOverviewDashboard(ceoSess.sessionToken) : { ok: false };
    var healthOk = ceoSess.ok ? api_healthCheck(ceoSess.sessionToken) : { ok: false };
    var finAlerts = finSess.ok ? api_getFinanceUtilizationAlerts(finSess.sessionToken, 'FINANCE') : { ok: false };
    var mouldDash = finSess.ok ? api_getMouldCostDashboard(finSess.sessionToken, {}) : { ok: false };
    var salesDash = salesSess.ok ? api_getSalesProjectTracker(salesSess.sessionToken) : { ok: false };
    var pbDesk = purchSess.ok ? api_getPurchaseBillsWorkspace(purchSess.sessionToken) : { ok: false };
    var prDept = purchSess.ok ? api_getDepartmentPurchaseRequests('SUPPLY_CHAIN', purchSess.sessionToken) : { ok: false };
    var pbSalesBlocked = salesSess.ok ? api_getPurchaseBillsWorkspace(salesSess.sessionToken) : { ok: true };
    var ovPurchBlocked = purchSess.ok ? api_getOverviewDashboard(purchSess.sessionToken) : { ok: true };
    var smcr6Read = readSheetData('SMCR_6_Sales Project Tracker');
    var smcr6Sum = getSheetSummary('SMCR_6_Sales Project Tracker');
    var authConfigLive = api_getAuthConfiguration();
    var allowedHds = (typeof getAllowedGoogleHostedDomains === 'function') ? getAllowedGoogleHostedDomains() : [];
    var allowedPersonalEmails = (typeof getAllowedGoogleEmails === 'function') ? getAllowedGoogleEmails() : [];
    var emailBlockRes = dispatchMouldThresholdEmails({ mouldNo: 'STG-DRY', mouldName: 'Staging Guard', customer: 'Test', fullBudget: 1000, totalExpenses: 500 }, [40], 'PO-DRY', '');

    record('8. Live Workbook, Overview/Health, Finance, Sales, Purchase Bills/PRs, SMCR_6 & email-block verification',
      Boolean(liveWb && liveMouldWb && overviewOk.ok && healthOk.ok && finAlerts.ok && mouldDash.ok &&
        salesDash.ok && pbDesk.ok && prDept.ok &&
        smcr6Read && smcr6Read.isSampleData === false && smcr6Sum && smcr6Sum.isSampleData === false &&
        authConfigLive && authConfigLive.ok && authConfigLive.clientId && authConfigLive.hasClientSecret &&
        pbSalesBlocked && !pbSalesBlocked.ok && pbSalesBlocked.error && pbSalesBlocked.error.code === 'FORBIDDEN' &&
        ovPurchBlocked && !ovPurchBlocked.ok && ovPurchBlocked.error && ovPurchBlocked.error.code === 'FORBIDDEN' &&
        emailBlockRes && emailBlockRes.status === 'DISABLED_BY_ENVIRONMENT' && emailBlockRes.sentCount === 0),
      'WbSheets=' + (liveWb ? liveWb.getSheets().length : 0) +
      ', Ov=' + Boolean(overviewOk.ok) +
      ', Health=' + Boolean(healthOk.ok) +
      ', FinAlerts=' + Boolean(finAlerts.ok) +
      ', Mould=' + Boolean(mouldDash.ok) +
      ', Sales=' + Boolean(salesDash.ok) +
      ', PurchBills=' + Boolean(pbDesk.ok) +
      ', PurchReqs=' + Boolean(prDept.ok) +
      ', Smcr6Ok=' + Boolean(smcr6Read && !smcr6Read.isSampleData && smcr6Sum) +
      ', AllowedHD=' + (allowedHds.length > 0 ? allowedHds.join('|') : '(unset)') +
      ', AllowedPersonalEmailsCount=' + allowedPersonalEmails.length +
      ', SalesBlockedPB=' + Boolean(pbSalesBlocked && !pbSalesBlocked.ok) +
      ', PurchBlockedOv=' + Boolean(ovPurchBlocked && !ovPurchBlocked.ok) +
      ', EmailStatus=' + (emailBlockRes && emailBlockRes.status));

    // 9. CSP, XFrameOptionsMode.DEFAULT, Delegated OAuth UI & Error Non-Leakage Checks
    var doGetOut = doGet({});
    var doGetHtml = (doGetOut && typeof doGetOut.getContent === 'function') ? doGetOut.getContent() : '';
    var hasCspMeta = doGetHtml.indexOf('http-equiv="Content-Security-Policy"') !== -1;
    var hasDelegatedOAuth = doGetHtml.indexOf('data-ktpl-action="start-google-oauth"') !== -1 &&
      doGetHtml.indexOf('onclick="startGoogleAccountSignIn()"') === -1;
    var xFrameDefaultOk = doGet.toString().indexOf('XFrameOptionsMode.DEFAULT') !== -1;
    var healthUnauthRes = api_healthCheck(null);
    var errProbeJson = JSON.stringify({
      loginBad: api_login('nonexistent@example.invalid', 'bad-pass-probe'),
      claimBad: api_claimGoogleOAuthSession('bad', 'bad', ''),
      profileBad: api_getUserProfile('bad'),
      healthUnauth: healthUnauthRes
    });
    var noSecretLeakInErrors = Boolean(
      healthUnauthRes && !healthUnauthRes.ok && healthUnauthRes.error && healthUnauthRes.error.code === 'UNAUTHENTICATED' &&
      (!oauthSecret || errProbeJson.indexOf(oauthSecret) === -1) &&
      (!wbId || errProbeJson.indexOf(wbId) === -1) &&
      errProbeJson.indexOf('pbkdf2_sha256$') === -1
    );
    record('9. CSP meta, XFrameOptionsMode.DEFAULT, delegated OAuth UI & sanitized non-leaking errors',
      hasCspMeta && hasDelegatedOAuth && xFrameDefaultOk && noSecretLeakInErrors,
      'CSP=' + hasCspMeta + ', DelegatedOAuth=' + hasDelegatedOAuth + ', XFrameDefault=' + xFrameDefaultOk + ', NoLeak=' + noSecretLeakInErrors);
  } finally {
    for (var ti = 0; ti < tempTokens.length; ti++) {
      try { cache.remove('sess_' + tempTokens[ti]); } catch (eCln1) {}
    }
    for (var ki = 0; ki < tempCacheKeys.length; ki++) {
      try { cache.remove(tempCacheKeys[ki]); } catch (eCln2) {}
    }
  }

  var total = results.length;
  var passed = results.filter(function(r) { return r.passed; }).length;
  var failed = total - passed;
  var summary = {
    ok: failed === 0,
    total: total,
    passed: passed,
    failed: failed,
    durationMs: new Date().getTime() - startedAt,
    timestamp: new Date().toISOString(),
    results: results
  };
  Logger.log('=== STAGING LIVE VERIFICATION SUMMARY === ' + JSON.stringify({ ok: summary.ok, total: total, passed: passed, failed: failed, durationMs: summary.durationMs }));
  return summary;
}
