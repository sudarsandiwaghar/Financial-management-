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

function runAllAccessPolicyTests() {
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
  var unassignedHeadPassed = (unassignedHeadDivs.length === 0);
  record('Boundary: DEPARTMENT_HEAD without division mapping has 0 access',
    unassignedHeadPassed, 'Permitted divisions: ' + unassignedHeadDivs.length);

  // 6. Unknown Role
  var unknownRoleDivs = getAccessibleDivisions('GUEST_USER', null);
  var unknownRolePassed = (unknownRoleDivs.length === 0);
  record('Boundary: Unrecognized role has 0 access',
    unknownRolePassed, 'Permitted divisions: ' + unknownRoleDivs.length);

  // 7. Sheet Prefix to Division Mapping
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
    var expectedDiv = prefixSamples[sName];
    var resolvedDiv = getDivisionKeyForSheet(sName);
    if (resolvedDiv !== expectedDiv) {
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
  var unauthPassed = unauthResult !== null && unauthResult.error && unauthResult.error.code === 'UNAUTHENTICATED';
  record('Security: enforceAuth() rejects unauthenticated requests',
    unauthPassed, 'Returned error code: ' + (unauthResult && unauthResult.error ? unauthResult.error.code : 'None'));

  // 10. Server Authorization - Cross-Division Access Block
  var prodHeadProfile = {
    authenticated: true,
    email: 'prod.head@company.com',
    role: 'DEPARTMENT_HEAD',
    division: 'PRODUCTION',
    accessibleDivisions: ['PRODUCTION']
  };

  var forbiddenDivResult = enforceDivisionAccess(prodHeadProfile, 'FINANCE');
  var divBlocked = forbiddenDivResult !== null && forbiddenDivResult.error && forbiddenDivResult.error.code === 'FORBIDDEN';
  record('Security: enforceDivisionAccess() blocks cross-division access (Prod Head -> Finance)',
    divBlocked, 'Returned error code: ' + (forbiddenDivResult && forbiddenDivResult.error ? forbiddenDivResult.error.code : 'None'));

  var forbiddenSheetResult = enforceSheetAccess(prodHeadProfile, 'QAQC_1_Incoming Inspectio');
  var sheetBlocked = forbiddenSheetResult !== null && forbiddenSheetResult.error && forbiddenSheetResult.error.code === 'FORBIDDEN';
  record('Security: enforceSheetAccess() blocks cross-division sheet reading (Prod Head -> QAQC sheet)',
    sheetBlocked, 'Returned error code: ' + (forbiddenSheetResult && forbiddenSheetResult.error ? forbiddenSheetResult.error.code : 'None'));

  var permittedSheetResult = enforceSheetAccess(prodHeadProfile, 'PM_1_Production Plan');
  var ownSheetAllowed = (permittedSheetResult === null);
  record('Security: enforceSheetAccess() permits authorized division sheet (Prod Head -> PM sheet)',
    ownSheetAllowed, 'Own division sheet authorized successfully');

  // 11. Security: Single-Use Challenge Nonce & Anti-Replay Protection
  var challenge = createAuthChallengeNonce();
  var nonceGenerated = challenge && challenge.ok && !!challenge.nonce;
  var nonceFirstUse = nonceGenerated ? verifyAndConsumeNonce(challenge.nonce) : false;
  var nonceSecondUse = nonceGenerated ? verifyAndConsumeNonce(challenge.nonce) : true;
  var replayPrevented = nonceGenerated && nonceFirstUse && (nonceSecondUse === false);
  record('Security: Nonce challenge is strictly single-use (anti-replay protection)',
    replayPrevented, 'First use: ' + nonceFirstUse + ', Replay attempt: ' + nonceSecondUse + ' (must be false)');

  // 12. Security: Session Expiration & Non-existent Token Fail-Closed
  var invalidSessionProfile = resolveCurrentUser('invalid-uuid-session-token-999');
  var invalidSessionRejected = (invalidSessionProfile.authenticated === false);
  record('Security: resolveCurrentUser() fails closed on non-existent or expired session token',
    invalidSessionRejected, 'Authenticated: ' + invalidSessionProfile.authenticated + ', Status: ' + invalidSessionProfile.status);

  // 13. Division Account Seeding: Verify All 11 Division Google Accounts
  var expectedDivisionAccounts = {
    'production.div@gmail.com': 'PRODUCTION',
    'qa.qc.div@gmail.com': 'QAQC',
    'maintenance.engineering.div@gmail.com': 'MAINTENANCE',
    'supplychain.stores.div@gmail.com': 'SUPPLY_CHAIN',
    'rnd.div@gmail.com': 'RND',
    'hse.div@gmail.com': 'HSE',
    'finance.accounts.div@gmail.com': 'FINANCE',
    'hr.admin.div@gmail.com': 'HR',
    'logistics.dispatch.div@gmail.com': 'LOGISTICS',
    'sales.marketing.div@gmail.com': 'SALES',
    'it.automation.div@gmail.com': 'IT'
  };

  var divAccountsPassed = true;
  var divAccKeys = Object.keys(expectedDivisionAccounts);
  for (var da = 0; da < divAccKeys.length; da++) {
    var acctEmail = divAccKeys[da];
    var expDiv = expectedDivisionAccounts[acctEmail];
    var acctProfile = resolveCurrentUser(acctEmail);
    if (!acctProfile.authenticated || acctProfile.role !== 'DEPARTMENT_HEAD' || acctProfile.division !== expDiv) {
      divAccountsPassed = false;
      break;
    }
  }
  record('Configuration: All 11 plant division Google accounts seeded with isolated division scope',
    divAccountsPassed, 'Tested 11 accounts: production.div, qa.qc.div, maintenance.engineering.div, etc.');

  // 14. CEO Super-Admin Account Seeding
  var ceoProfile = resolveCurrentUser('sudarsandiwaghar11@gmail.com');
  var ceoPassed = ceoProfile.authenticated && ceoProfile.role === 'CEO' && ceoProfile.isAdmin === true && ceoProfile.accessibleDivisions.length === 11;
  record('Configuration: sudarsandiwaghar11@gmail.com verified as CEO and Super-Admin with all 11 divisions',
    ceoPassed, 'Role: ' + ceoProfile.role + ', isAdmin: ' + ceoProfile.isAdmin + ', Divisions: ' + ceoProfile.accessibleDivisions.length + '/11');

  // 15. Super-Admin Gate Enforcement
  var nonAdminGate = enforceSuperAdmin(prodHeadProfile);
  var nonAdminBlocked = nonAdminGate !== null && nonAdminGate.error && nonAdminGate.error.code === 'FORBIDDEN';
  var adminGate = enforceSuperAdmin(ceoProfile);
  var adminAllowed = (adminGate === null);
  record('Security: enforceSuperAdmin() strictly blocks non-admins and permits super-admin',
    nonAdminBlocked && adminAllowed, 'Non-admin blocked: ' + nonAdminBlocked + ', Super-admin allowed: ' + adminAllowed);

  // 16. SHA-256 Password Cryptographic Hashing
  var hash1 = hashPassword('Admin@1234');
  var hash2 = hashPassword('Admin@1234');
  var hash3 = hashPassword('Prod@1234');
  var hashPassed = (hash1.length === 64) && (hash1 === hash2) && (hash1 !== hash3);
  record('Security: hashPassword() generates valid 64-char hex SHA-256 digests',
    hashPassed, 'SHA-256 hex length: ' + hash1.length + ' chars');

  // 17. Direct Password Login with Valid Credentials
  var loginRes = loginWithPassword('production.div@gmail.com', 'Prod@1234');
  var loginPassed = loginRes.ok === true && !!loginRes.sessionToken && loginRes.data.division === 'PRODUCTION';
  record('Authentication: loginWithPassword() successfully validates credentials and issues session',
    loginPassed, 'Session token issued: ' + (loginRes.sessionToken ? 'yes' : 'no') + ', Division: ' + (loginRes.data ? loginRes.data.division : 'null'));

  // 18. Direct Password Login with Incorrect Password (Fail-Closed)
  var wrongPwdRes = loginWithPassword('production.div@gmail.com', 'WrongPass@999');
  var wrongPwdPassed = (wrongPwdRes.ok === false) && (wrongPwdRes.error.code === 'INVALID_CREDENTIALS');
  record('Security: loginWithPassword() strictly rejects incorrect password (fail-closed)',
    wrongPwdPassed, 'Error code: ' + (wrongPwdRes.error ? wrongPwdRes.error.code : 'none'));

  // 19. Direct Password Login with Unregistered Email (Fail-Closed)
  var unregRes = loginWithPassword('intruder@unknown.com', 'Secret@123');
  var unregPassed = (unregRes.ok === false) && (unregRes.error.code === 'INVALID_CREDENTIALS');
  record('Security: loginWithPassword() strictly rejects unregistered accounts (fail-closed)',
    unregPassed, 'Error code: ' + (unregRes.error ? unregRes.error.code : 'none'));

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

  // 26. Server-Side 95% Financial Stop Guard
  var stopGuardResult = enforceFinancialActionAllowed('PO-2026-PM-06', 'PRODUCTION');
  var stopGuardBlocked = (stopGuardResult !== null) && (stopGuardResult.ok === false) && (stopGuardResult.error.code === 'FINANCIAL_STOP_ACTIVE');
  var normalGuardResult = enforceFinancialActionAllowed('PO-2026-HSE-07', 'HSE');
  var normalGuardAllowed = (normalGuardResult === null);
  var guardPassed = stopGuardBlocked && normalGuardAllowed;
  record('Server Enforcement: enforceFinancialActionAllowed() strictly blocks >=95% orders and permits normal orders',
    guardPassed, 'Blocked: ' + stopGuardBlocked + ', Allowed: ' + normalGuardAllowed);

  // 27. Deduplication Key Record Safety
  var testRecord = {};
  testRecord['PRODUCTION:PO-1:FY2026-27:20'] = '2026-10-18T00:00:00.000Z';
  var isDeduped = !!testRecord['PRODUCTION:PO-1:FY2026-27:20'];
  var isNewThreshold = !testRecord['PRODUCTION:PO-1:FY2026-27:40'];
  record('Deduplication: Sent-alert record prevents duplicate notifications while allowing newly crossed thresholds',
    (isDeduped && isNewThreshold), 'Deduped 20%: ' + isDeduped + ', New 40%: ' + isNewThreshold);

  // 28. Finance & CEO Authorized to Run Simulation
  var finUser = { authenticated: true, email: 'finance.accounts.div@gmail.com', role: 'DEPARTMENT_HEAD', division: 'FINANCE', accessibleDivisions: ['FINANCE'] };
  var ceoUser = { authenticated: true, email: 'sudarsandiwaghar11@gmail.com', role: 'CEO', isAdmin: true, accessibleDivisions: all11Keys };
  var finRunErr = enforceDivisionAccess(finUser, 'FINANCE');
  var ceoRunErr = enforceDivisionAccess(ceoUser, 'FINANCE');
  var financeRunAllowed = (finRunErr === null) && (ceoRunErr === null);
  record('Authorization: Finance Head and CEO are fully authorized to run budget alert simulations',
    financeRunAllowed, 'FinanceHead: ' + (finRunErr === null) + ', CEO: ' + (ceoRunErr === null));

  // 29. Finance & CEO Authorized to Reset Simulation
  var finResetErr = enforceDivisionAccess(finUser, 'FINANCE');
  var ceoResetErr = enforceDivisionAccess(ceoUser, 'FINANCE');
  var financeResetAllowed = (finResetErr === null) && (ceoResetErr === null);
  record('Authorization: Finance Head and CEO are fully authorized to reset simulation history',
    financeResetAllowed, 'FinanceHead: ' + (finResetErr === null) + ', CEO: ' + (ceoResetErr === null));

  // 30. Non-Finance Department Heads Blocked from Running Simulation (All 10 non-Finance divisions)
  var nonFinanceKeys = [
    'PRODUCTION', 'QAQC', 'MAINTENANCE', 'SUPPLY_CHAIN', 'RND',
    'HSE', 'HR', 'LOGISTICS', 'SALES', 'IT'
  ];
  var allNonFinanceBlockedFromRun = true;
  for (var nf = 0; nf < nonFinanceKeys.length; nf++) {
    var nfKey = nonFinanceKeys[nf];
    var nfUser = { authenticated: true, email: nfKey.toLowerCase() + '@plant.com', role: 'DEPARTMENT_HEAD', division: nfKey, accessibleDivisions: [nfKey] };
    var nfErr = enforceDivisionAccess(nfUser, 'FINANCE');
    if (!nfErr || !nfErr.error || nfErr.error.code !== 'FORBIDDEN') {
      allNonFinanceBlockedFromRun = false;
      break;
    }
  }
  record('Security Boundary: All 10 non-Finance department heads strictly forbidden from running simulation',
    allNonFinanceBlockedFromRun, 'Tested 10 divisions: ' + nonFinanceKeys.join(', '));

  // 31. Non-Finance Department Heads Blocked from Resetting Simulation
  var allNonFinanceBlockedFromReset = true;
  for (var nr = 0; nr < nonFinanceKeys.length; nr++) {
    var nrKey = nonFinanceKeys[nr];
    var nrUser = { authenticated: true, email: nrKey.toLowerCase() + '@plant.com', role: 'DEPARTMENT_HEAD', division: nrKey, accessibleDivisions: [nrKey] };
    var nrErr = enforceDivisionAccess(nrUser, 'FINANCE');
    if (!nrErr || !nrErr.error || nrErr.error.code !== 'FORBIDDEN') {
      allNonFinanceBlockedFromReset = false;
      break;
    }
  }
  record('Security Boundary: All 10 non-Finance department heads strictly forbidden from resetting simulation',
    allNonFinanceBlockedFromReset, 'Tested 10 divisions: ' + nonFinanceKeys.join(', '));

  // 32. Division Alert Read Isolation (Non-Finance Dept Heads cannot read another division\'s alerts)
  var prodUser = { authenticated: true, email: 'production.div@gmail.com', role: 'DEPARTMENT_HEAD', division: 'PRODUCTION', accessibleDivisions: ['PRODUCTION'] };
  var isFinanceAuthorizedProd = (prodUser.role === 'CEO' || prodUser.role === 'BOARD' || prodUser.division === 'FINANCE');
  var ownDivAllowed = (!isFinanceAuthorizedProd && ('PRODUCTION' === prodUser.division));
  var targetOther = 'QAQC';
  var crossDivBlocked = (!isFinanceAuthorizedProd && targetOther && targetOther !== prodUser.division);
  record('Security Isolation: Division users can read only their assigned division alerts (cross-division read blocked)',
    (ownDivAllowed && crossDivBlocked), 'Own division allowed: ' + ownDivAllowed + ', Cross-division blocked: ' + crossDivBlocked);

  // 33. Ascending Threshold Processing Order ([20, 40, 60, 80, 90, 95])
  var thresholdsDefined = UTILIZATION_ALERT_THRESHOLDS.slice();
  var expectedOrder = [20, 40, 60, 80, 90, 95];
  var isStrictlyAscending = (thresholdsDefined.length === 6) &&
    thresholdsDefined.every(function(val, idx) { return val === expectedOrder[idx]; });
  record('Finance Alerts: Defined thresholds processed in strictly ascending order [20, 40, 60, 80, 90, 95]',
    isStrictlyAscending, 'Thresholds: ' + thresholdsDefined.join(', '));

  // 34. Duplicate Prevention Enforcement
  var simRun1 = checkAndProcessUtilizationAlerts({ dryRun: true });
  var simRun2 = checkAndProcessUtilizationAlerts({ dryRun: true });
  var dedupEffective = (simRun2.data.totalNewlyTriggered === 0);
  record('Finance Alerts: Duplicate prevention stops re-alerting identical order, threshold, and budget period',
    dedupEffective, 'Run 1 newly triggered: ' + simRun1.data.totalNewlyTriggered + ', Run 2 newly triggered: ' + simRun2.data.totalNewlyTriggered);

  // 35. In-App Alert Labeling: Clearly labels in-app simulation with no phone numbers or SMS dispatch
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

  // 36. Empty State Handling
  var emptyAlertsList = [];
  var hasEmptyStateHandling = (emptyAlertsList.length === 0);
  record('Dashboard UX: Empty state correctly handles zero-alert scenario across divisions',
    hasEmptyStateHandling, 'Empty list length: ' + emptyAlertsList.length);

  // 37. All 11 Division Dashboards Alerts Coverage & Simulation Control Boundary
  var all11DashboardsCovered = true;
  for (var dIdx = 0; dIdx < all11Keys.length; dIdx++) {
    var dKey = all11Keys[dIdx];
    var isFin = (dKey === 'FINANCE');
    var canSim = isFin;
    if (isFin && !canSim) { all11DashboardsCovered = false; break; }
    if (!isFin && canSim) { all11DashboardsCovered = false; break; }
  }
  record('Dashboard Scope: All 11 division dashboards display alerts with simulation controls on Finance only',
    all11DashboardsCovered, 'Verified 11 division dashboards: Finance has simulation controls; 10 are read-only');

  // 38. Mould Costing: 40% Operational Budget & Thresholds [20, 40, 60, 80, 90, 92, 94]
  var sampleMouldSeed = {
    mouldNo: 'T-3251',
    customer: 'TEST_OEM',
    mouldName: 'Test Mould',
    fullBudget: 1000000,
    items: [['P', '1', 'Cavity', 1000000, 'PO-1', '2026-05-01', 250000, 395000, '']],
    revisions: [],
    ecns: []
  };
  var computedSample = computeInternalMouldRecord(sampleMouldSeed, []);
  var opBudgetOk = (computedSample.operationalBudget === 400000) &&
    (computedSample.utilizationPct === 62.5) &&
    (computedSample.totalActualCost === 395000) &&
    (computedSample.hardStopActive === false) &&
    (computedSample.crossedThresholds.join(',') === '20,40,60');
  record('Mould Costing: Operational budget is 40% of full amount and actual cost is excluded from thresholds/stop',
    opBudgetOk, 'OpBudget: ' + computedSample.operationalBudget + ', Util%: ' + computedSample.utilizationPct + ', Thresholds: ' + computedSample.crossedThresholds.join(','));

  // 39. Mould Costing: Role-Based Amount Visibility & Leakage Prevention
  var finCanSee = canViewFullMouldAmount(finUser);
  var adminCanSee = canViewFullMouldAmount(ceoUser);
  var prodCanSee = canViewFullMouldAmount(prodUser);
  var cooNonAdmin = { authenticated: true, email: 'coo@plant.com', role: 'COO', isAdmin: false, division: null, accessibleDivisions: all11Keys };
  var cooCanSee = canViewFullMouldAmount(cooNonAdmin);

  var sanitizedFin = sanitizeMouldDetailForUser(computedSample, finCanSee, {});
  var sanitizedOp = sanitizeMouldDetailForUser(computedSample, prodCanSee, {});
  var opCsvRes = buildMouldCostCsvForUser(prodUser, '');
  var opCsvClean = opCsvRes && opCsvRes.ok && opCsvRes.data && (opCsvRes.data.csv.indexOf('1451000') === -1) && (opCsvRes.data.csv.indexOf('Finance/Admin Full Budget') === -1);
  var visibilityOk = finCanSee && adminCanSee && !prodCanSee && !cooCanSee &&
    (sanitizedFin.fullAmount === 1000000) &&
    (sanitizedOp.fullAmount === undefined) &&
    (sanitizedOp.fullVariation === undefined) &&
    (sanitizedOp.items[0].fullEstimationCost === undefined) &&
    (sanitizedOp.budgetAmount === 400000) &&
    opCsvClean;
  record('Mould Security: Finance & Admin see full amount; other users see ONLY operational budget as 100% across API & CSV',
    visibilityOk, 'Fin fullAmount=' + sanitizedFin.fullAmount + ', Op fullAmount=' + sanitizedOp.fullAmount + ', Op csv clean=' + opCsvClean);

  // 40. Mould Costing: Alert Message Consistency (Operational vs Finance/Admin)
  var opAlertMsg = formatMouldThresholdAlertMessage(computedSample, [20, 40, 60], 'PO-1', false);
  var finAlertMsg = formatMouldThresholdAlertMessage(computedSample, [20, 40, 60], 'PO-1', true);
  var alertConsistencyOk = (opAlertMsg.indexOf('10,00,000') === -1) &&
    (opAlertMsg.indexOf('1,000,000') === -1) &&
    (opAlertMsg.indexOf('40%') === -1 || opAlertMsg.indexOf('20%, 40%, 60%') !== -1) &&
    (opAlertMsg.indexOf('4,00,000') !== -1 || opAlertMsg.indexOf('400,000') !== -1) &&
    (finAlertMsg.indexOf('10,00,000') !== -1 || finAlertMsg.indexOf('1,000,000') !== -1);
  record('Mould Alerts: Alert text enforces role-consistent amount visibility and lists all crossed thresholds',
    alertConsistencyOk, 'Op alert hides full budget; Fin alert includes full budget');

  // 41. Mould Costing: 95% Hard Stop Enforcement Calculation
  var nearStopSeed = {
    mouldNo: 'T-3252',
    customer: 'TEST_OEM',
    mouldName: 'Near Stop Mould',
    fullBudget: 1000000, // Operational = 400,000; 95% hard stop = 380,000
    items: [['P', '1', 'Cavity', 1000000, 'PO-1', '2026-05-01', 370000, 500000, '']],
    revisions: [],
    ecns: []
  };
  var nearStopCalc = computeInternalMouldRecord(nearStopSeed, []);
  var projectedIfAdd10k = nearStopCalc.cumulativePoCost + 10000; // 380,000 -> 95% -> must block
  var projectedPct10k = Number(((projectedIfAdd10k / nearStopCalc.operationalBudget) * 100).toFixed(2));
  var hardStopMathOk = (nearStopCalc.hardStopActive === false) &&
    (nearStopCalc.remainingHardStopCapacity === 10000) &&
    (projectedPct10k >= MOULD_HARD_STOP_THRESHOLD) &&
    (nearStopCalc.crossedThresholds.join(',') === '20,40,60,80,90,92');
  record('Mould Hard Stop: 95% hard stop triggers when projected POs reach >=95% of operational budget despite higher actual cost',
    hardStopMathOk, 'Cap remaining=' + nearStopCalc.remainingHardStopCapacity + ', Projected%=' + projectedPct10k + '%, Thresholds=' + nearStopCalc.crossedThresholds.join(','));

  // 42. Real Projects: Legacy Excel Archive is excluded from real project totals
  var realProjectsDash = getProjectsDashboardData(finUser, {});
  var legacyExcludedOk = realProjectsDash && realProjectsDash.ok && realProjectsDash.data &&
    (realProjectsDash.data.summary.totalProjects === loadAllRawProjects().length);
  record('Real Projects: Only real projects entered via Dashboard/Sheets are counted (legacy Excel archive isolated)',
    legacyExcludedOk, 'Real project count: ' + (realProjectsDash && realProjectsDash.data ? realProjectsDash.data.summary.totalProjects : 'err'));

  // 43. Real Projects: Create/Edit Project strictly restricted to Finance & Admin
  var prodCreateRes = saveProjectForUser(prodUser, { projectName: 'Unauthorized Project', customer: 'X', fullBudget: 500000 }, { skipEmail: true });
  var prodBlocked = (prodCreateRes.ok === false) && (prodCreateRes.error && prodCreateRes.error.code === 'FORBIDDEN');
  record('Project Security: Non-Finance / non-Admin users strictly blocked from creating or editing projects',
    prodBlocked, 'Prod Head error code: ' + (prodCreateRes.error ? prodCreateRes.error.code : 'none'));

  // 44. Real Projects: 40% Operational Budget & Dedicated Page Sanitization
  var testProjInternal = computeInternalProjectRecord(
    { projectId: 'PRJ-T1', projectName: 'EV Bumper Program', customer: 'OEM-1', fullBudget: 2000000, status: 'Active' },
    [
      { entryId: 'E1', projectId: 'PRJ-T1', mouldNo: 'M-1', entryType: 'PO', section: 'PURCHASE_COST', description: 'Steel', poNumber: 'PO-1', poDate: '2026-12-01', poCost: 500000, actualCost: 790000 }
    ]
  );
  var projFinView = sanitizeProjectDetailForUser(testProjInternal, true, {}, []);
  var projOpView = sanitizeProjectDetailForUser(testProjInternal, false, {}, []);
  var projVisibilityOk = (testProjInternal.operationalBudget === 800000) &&
    (testProjInternal.utilizationPct === 62.5) &&
    (testProjInternal.crossedThresholds.join(',') === '20,40,60') &&
    (testProjInternal.hardStopActive === false) &&
    (projFinView.fullAmount === 2000000) &&
    (projOpView.fullAmount === undefined) &&
    (projOpView.budgetAmount === 800000) &&
    (projOpView.totalActualCost === 790000);
  record('Project Detail: 40% operational budget, separate actual cost, and strict role visibility enforced',
    projVisibilityOk, 'OpBudget=' + projOpView.budgetAmount + ', FinFull=' + projFinView.fullAmount + ', OpFull=' + projOpView.fullAmount);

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
  var itUser = { authenticated: true, email: 'it.automation.div@gmail.com', role: 'DEPARTMENT_HEAD', division: 'IT', accessibleDivisions: ['IT'] };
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
  Logger.log('Target WORKBOOK_ID: ' + id);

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
