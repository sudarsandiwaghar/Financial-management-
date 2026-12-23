/**
 * ============================================================================
 * Authorization.gs — Server-Side Role & Division Access Control
 * Role-Based Manufacturing Reporting Website
 * ============================================================================
 *
 * Enforces role-based boundaries on EVERY server API endpoint.
 * Frontend UI hiding is never treated as a security boundary.
 */

var EXTRA_DIVISION_ACCESS_BY_EMAIL = {
  'finance.ktpl@karthigeya.com': ['SALES'],
  'finance.ktpl@kartikageya.com': ['SALES']
};

function getExtraAuthorizedDivisionsForEmail_(email) {
  var normalized = String(email || '').trim().toLowerCase();
  if (!normalized || !EXTRA_DIVISION_ACCESS_BY_EMAIL[normalized]) {
    return [];
  }
  return EXTRA_DIVISION_ACCESS_BY_EMAIL[normalized].filter(function(dk) {
    return Boolean(dk && DIVISIONS[dk]);
  });
}

function getAccessibleDivisions_(roleKey, divisionKey, options) {
  if (!roleKey || !ROLES[roleKey]) {
    return [];
  }

  var opts = options || {};
  if (opts.purchaseOnly === true) {
    return [];
  }

  var allDivisionKeys = Object.keys(DIVISIONS);

  if (roleKey === 'BOARD' || roleKey === 'CEO') {
    return allDivisionKeys.slice();
  }

  if (roleKey === 'COO') {
    var restricted = getCooRestrictedDivisions_();
    if (!restricted || restricted.length === 0) {
      return allDivisionKeys.slice();
    }
    return allDivisionKeys.filter(function(dk) {
      return restricted.indexOf(dk) === -1;
    });
  }

  if (roleKey === 'DEPARTMENT_HEAD') {
    var assigned = [];
    if (divisionKey && DIVISIONS[divisionKey]) {
      assigned.push(divisionKey);
    }
    var extras = getExtraAuthorizedDivisionsForEmail_(opts.email);
    for (var ei = 0; ei < extras.length; ei++) {
      if (assigned.indexOf(extras[ei]) === -1) {
        assigned.push(extras[ei]);
      }
    }
    return assigned;
  }

  if (roleKey === 'EMPLOYEE') {
    return [];
  }

  return [];
}

function canAccessDivision_(userProfile, divisionKey) {
  if (!userProfile || !userProfile.authenticated || !userProfile.role) {
    return false;
  }
  if (isEmployeeMilestoneOnlyScope_(userProfile)) {
    return false;
  }
  if (!divisionKey || !DIVISIONS[divisionKey]) {
    return false;
  }
  var divs = userProfile.accessibleDivisions || [];
  for (var i = 0; i < divs.length; i++) {
    var k = (typeof divs[i] === 'object' && divs[i] !== null && divs[i].key) ? divs[i].key : divs[i];
    if (k === divisionKey) return true;
  }
  return false;
}

function getDivisionKeyForSheet_(sheetName) {
  if (!sheetName || typeof sheetName !== 'string') return null;

  var keys = Object.keys(DIVISIONS);
  for (var i = 0; i < keys.length; i++) {
    var prefix = DIVISIONS[keys[i]].prefix;
    if (sheetName.indexOf(prefix) === 0) {
      return keys[i];
    }
  }
  return null;
}

function canAccessSheet_(userProfile, sheetName) {
  var divisionKey = getDivisionKeyForSheet_(sheetName);
  if (!divisionKey) {
    return false;
  }
  return canAccessDivision_(userProfile, divisionKey);
}

function emitRbacDeniedEvent_(eventType, userProfile, targetEntity, resourceId, summary, severity) {
  if (typeof recordSecurityEvent_ !== 'function') return;
  var hasEmail = Boolean(userProfile && userProfile.email);
  recordSecurityEvent_({
    category: 'RBAC',
    eventType: eventType || 'ACCESS_DENIED',
    severity: severity || 'WARN',
    outcome: 'DENIED',
    actor: hasEmail ? userProfile.email : 'anonymous',
    actorKnown: hasEmail,
    actorRole: (userProfile && userProfile.role) || '',
    division: (userProfile && userProfile.division) || '',
    targetEntity: targetEntity || 'PROTECTED_RESOURCE',
    resourceId: resourceId || '',
    summary: summary || 'Authorization denied.'
  });
}

function enforceAuth_(userProfile) {
  if (!userProfile || !userProfile.authenticated) {
    emitRbacDeniedEvent_('AUTH_REQUIRED_DENIED', userProfile, 'AUTH_SESSION', (userProfile && userProfile.status) || 'UNAUTHENTICATED',
      'Unauthenticated or inactive session attempted protected access.', 'WARN');
    var inactiveMsg = (userProfile && userProfile.status === 'INACTIVE')
      ? 'Your Google account (' + (userProfile.email || 'user') + ') is deactivated. Please contact the administrator.'
      : 'Unable to determine your Google account identity. Please sign in with an authorized Google account.';
    return {
      ok: false,
      error: {
        code: 'UNAUTHENTICATED',
        message: inactiveMsg
      }
    };
  }

  if (!userProfile.role || !ROLES[userProfile.role]) {
    emitRbacDeniedEvent_('ROLE_MISSING_DENIED', userProfile, 'AUTH_ROLE', '', 'Authenticated account lacks assigned role.', 'WARN');
    return {
      ok: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Your Google account (' + userProfile.email + ') has no assigned role in the system. Please contact the plant administrator.'
      }
    };
  }

  return null;
}

function enforceSuperAdmin_(userProfile) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;

  if (!userProfile.isAdmin) {
    Logger.log('Access Denied: Non-admin user ' + userProfile.email + ' attempted admin operation.');
    emitRbacDeniedEvent_('ADMIN_ACCESS_DENIED', userProfile, 'SUPER_ADMIN_RESOURCE', '',
      'Non-admin user attempted Super Admin operation.', 'HIGH');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Super-admin authorization is strictly required for user and division management.'
      }
    };
  }

  return null;
}


function enforceDivisionAccess_(userProfile, divisionKey) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;

  if (!divisionKey || !DIVISIONS[divisionKey]) {
    return {
      ok: false,
      error: {
        code: 'INVALID_DIVISION',
        message: 'Division "' + divisionKey + '" is not recognized.'
      }
    };
  }

  if (!canAccessDivision_(userProfile, divisionKey)) {
    var safeDivLog = (typeof scrubSecurityString_ === 'function') ? scrubSecurityString_(divisionKey, 60) : String(divisionKey || '');
    Logger.log('Access Denied: User ' + userProfile.email + ' attempted unauthorized access to division ' + safeDivLog);
    emitRbacDeniedEvent_('DIVISION_ACCESS_DENIED', userProfile, 'DIVISION', divisionKey,
      'Unauthorized access attempt to division ' + safeDivLog + '.', 'WARN');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'You do not have access to the ' + DIVISIONS[divisionKey].label + ' division.'
      }
    };
  }

  return null;
}

function enforceSheetAccess_(userProfile, sheetName) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;

  if (!sheetName || typeof sheetName !== 'string') {
    return {
      ok: false,
      error: {
        code: 'INVALID_SHEET',
        message: 'Sheet name is required.'
      }
    };
  }

  var divisionKey = getDivisionKeyForSheet_(sheetName);
  if (!divisionKey) {
    return {
      ok: false,
      error: {
        code: 'INVALID_SHEET',
        message: 'Sheet "' + sheetName + '" does not belong to any recognized manufacturing division prefix.'
      }
    };
  }

  if (!canAccessDivision_(userProfile, divisionKey)) {
    var safeSheetLog = (typeof scrubSecurityString_ === 'function') ? scrubSecurityString_(sheetName, 80) : String(sheetName || '');
    Logger.log('Access Denied: User ' + userProfile.email + ' attempted unauthorized access to sheet ' + safeSheetLog);
    emitRbacDeniedEvent_('SHEET_ACCESS_DENIED', userProfile, 'WORKSHEET', sheetName,
      'Unauthorized access attempt to sheet ' + safeSheetLog + '.', 'WARN');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'You do not have access to the sheet "' + sheetName + '" in division ' + DIVISIONS[divisionKey].label + '.'
      }
    };
  }

  return null;
}

function isStrictPurchaseOnlyScope_(userProfile) {
  return Boolean(userProfile && userProfile.authenticated &&
    userProfile.isPurchaseDesk === true && !userProfile.isAdmin &&
    userProfile.role === 'DEPARTMENT_HEAD');
}

function isStrictSalesOnlyScope_(userProfile) {
  return Boolean(userProfile && userProfile.authenticated &&
    userProfile.isStrictSalesOnly === true && !userProfile.isAdmin &&
    userProfile.role === 'DEPARTMENT_HEAD');
}

var SALES_MILESTONE_EDIT_EMPLOYEE_EMAILS = [
  'employee1@karthigeya.com',
  'employee2@karthigeya.com'
];

function isAuthorizedSalesMilestoneEditEmployee_(userOrEmail) {
  var email = typeof userOrEmail === 'string'
    ? userOrEmail
    : ((userOrEmail && userOrEmail.email) || '');
  var normalized = String(email || '').trim().toLowerCase();
  return Boolean(normalized && SALES_MILESTONE_EDIT_EMPLOYEE_EMAILS.indexOf(normalized) !== -1);
}

function isEmployeeMilestoneOnlyScope_(userProfile) {
  return Boolean(
    userProfile &&
    userProfile.authenticated &&
    !userProfile.isAdmin &&
    (userProfile.role === 'EMPLOYEE' || userProfile.isSalesMilestoneOnly === true)
  );
}

function canAccessOverview_(userProfile) {
  return Boolean(userProfile && userProfile.authenticated &&
    !isStrictPurchaseOnlyScope_(userProfile));
}

var MOULD_COSTING_ALLOWED_DIVISIONS = [
  'FINANCE', 'PRODUCTION', 'SUPPLY_CHAIN', 'RND', 'MAINTENANCE', 'QAQC'
];

function canAccessMouldCosting_(userProfile) {
  if (!userProfile || !userProfile.authenticated || !userProfile.role || !ROLES[userProfile.role]) {
    return false;
  }
  if (isStrictPurchaseOnlyScope_(userProfile) || isStrictSalesOnlyScope_(userProfile) || isEmployeeMilestoneOnlyScope_(userProfile)) {
    return false;
  }
  var emailLower = String(userProfile.email || '').trim().toLowerCase();
  if (userProfile.isAdmin === true || userProfile.role === 'BOARD' || userProfile.role === 'CEO' || userProfile.role === 'COO' ||
      emailLower === 'parthasarathy.g@karthigeya.com' || emailLower === 'arasu.t@karthigeya.com') {
    return true;
  }
  return MOULD_COSTING_ALLOWED_DIVISIONS.indexOf(userProfile.division) !== -1;
}

function canModifyMouldCosting_(userProfile) {
  return (typeof canViewFullMouldAmount_ === 'function')
    ? canViewFullMouldAmount_(userProfile)
    : Boolean(userProfile && userProfile.authenticated && (userProfile.isAdmin === true || userProfile.division === 'FINANCE'));
}

function canAccessSystemHealth_(userProfile) {
  if (!userProfile || !userProfile.authenticated || !userProfile.role || !ROLES[userProfile.role]) {
    return false;
  }
  if (isStrictPurchaseOnlyScope_(userProfile) || isStrictSalesOnlyScope_(userProfile) || isEmployeeMilestoneOnlyScope_(userProfile)) {
    return false;
  }
  return Boolean(
    userProfile.isAdmin === true ||
    userProfile.role === 'BOARD' ||
    userProfile.role === 'CEO' ||
    userProfile.role === 'COO' ||
    userProfile.division === 'FINANCE' ||
    userProfile.division === 'IT'
  );
}

function canAccessPurchaseRequests_(userProfile) {
  return Boolean(userProfile && userProfile.authenticated &&
    !isStrictSalesOnlyScope_(userProfile) && !isEmployeeMilestoneOnlyScope_(userProfile));
}

function enforceOverviewAccess_(userProfile) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canAccessOverview_(userProfile)) {
    emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', userProfile, 'OVERVIEW', '', 'Restricted account attempted Overview access.', 'WARN');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Overview dashboard is not enabled for your account scope.'
      }
    };
  }
  return null;
}

function enforceMouldCostingAccess_(userProfile) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canAccessMouldCosting_(userProfile)) {
    emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', userProfile, 'MOULD_COSTING', '', 'Unauthorized account attempted Mould Costing read.', 'WARN');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Project Cost Control is not enabled for your account scope.'
      }
    };
  }
  return null;
}

function enforceMouldCostingWriteAccess_(userProfile) {
  var authErr = enforceMouldCostingAccess_(userProfile);
  if (authErr) return authErr;
  if (!canModifyMouldCosting_(userProfile)) {
    emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', userProfile, 'MOULD_COSTING_WRITE', '', 'Non-Finance user attempted Mould PO/cost write.', 'WARN');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Only Finance or Admin users can record or modify Mould PO and cost entries.'
      }
    };
  }
  return null;
}

function enforceSystemHealthAccess_(userProfile) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canAccessSystemHealth_(userProfile)) {
    emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', userProfile, 'SYSTEM_HEALTH', '', 'Unauthorized account attempted System Health access.', 'WARN');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'System Health & Diagnostics is not enabled for your account scope.'
      }
    };
  }
  return null;
}

function enforcePurchaseRequestsAccess_(userProfile) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canAccessPurchaseRequests_(userProfile)) {
    emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', userProfile, 'PURCHASE_REQUESTS', '', 'Restricted account attempted Purchase Requests access.', 'WARN');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Purchase Requests are not enabled for your account scope.'
      }
    };
  }
  return null;
}

function canAccessPurchaseBills_(userProfile) {
  if (!userProfile || !userProfile.authenticated) return false;
  if (isStrictSalesOnlyScope_(userProfile) || isEmployeeMilestoneOnlyScope_(userProfile)) return false;
  if (canAccessDivision_(userProfile, 'FINANCE')) return true;
  if (userProfile.role === 'COO' || userProfile.role === 'BOARD' || userProfile.role === 'CEO' || userProfile.isAdmin === true) return true;
  if (userProfile.isPurchaseDesk === true) return true;
  return false;
}

function canAccessPurchaseApprovalQueues_(userProfile) {
  if (!userProfile || !userProfile.authenticated) return false;
  if (isStrictSalesOnlyScope_(userProfile) || isStrictPurchaseOnlyScope_(userProfile) || isEmployeeMilestoneOnlyScope_(userProfile)) return false;
  if (canAccessDivision_(userProfile, 'FINANCE')) return true;
  return Boolean(userProfile.role === 'COO' || userProfile.role === 'BOARD' || userProfile.role === 'CEO' || userProfile.isAdmin === true);
}

function enforcePurchaseBillsAccess_(userProfile) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;

  if (!canAccessPurchaseBills_(userProfile)) {
    Logger.log('Access Denied: User ' + userProfile.email + ' attempted unauthorized access to Purchase Bills workspace.');
    emitRbacDeniedEvent_('PURCHASE_BILLS_ACCESS_DENIED', userProfile, 'PURCHASE_BILLS', '', 'Unauthorized user attempted Purchase Bills access.', 'WARN');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Purchase Bills access requires Finance, Executive, or authorized Purchase Desk permissions.'
      }
    };
  }

  return null;
}

/**
 * Enforces administrative Finance/Executive policy & schema authority.
 * Permits Finance Dept Head, Admin, CEO, and Board while blocking non-admin COO
 * and all other operational/department accounts.
 */
function enforceFinancePolicyAdminAccess_(userProfile, actionLabel) {
  var authErr = enforceDivisionAccess_(userProfile, 'FINANCE');
  if (authErr) return authErr;
  if (userProfile.role === 'COO' && userProfile.isAdmin !== true) {
    var safeActionLog = (typeof scrubSecurityString_ === 'function') ? scrubSecurityString_(actionLabel || 'policy update', 80) : String(actionLabel || 'policy update');
    Logger.log('Access Denied: Non-admin COO ' + userProfile.email + ' attempted Finance admin action: ' + safeActionLog);
    emitRbacDeniedEvent_('ADMIN_ACCESS_DENIED', userProfile, 'FINANCE_POLICY', actionLabel || '', 'Non-admin COO attempted Finance admin action.', 'HIGH');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Finance, CEO, Board, or Admin authorization is required for ' + (actionLabel || 'this administrative action') + '.'
      }
    };
  }
  return null;
}

/**
 * Purchase Order Management scope: permits Purchase Desk (cross-department PO creation),
 * Finance (verification), Plant Head / COO (stage 2 approval), and Directors (BOARD / CEO).
 */
function canAccessPurchaseOrders_(userProfile) {
  if (!userProfile || !userProfile.authenticated || !userProfile.role || !ROLES[userProfile.role]) {
    return false;
  }
  if (isStrictSalesOnlyScope_(userProfile) || isEmployeeMilestoneOnlyScope_(userProfile)) {
    return false;
  }
  var emailLower = String(userProfile.email || '').trim().toLowerCase();
  if (userProfile.isAdmin === true || userProfile.role === 'BOARD' || userProfile.role === 'CEO' || userProfile.role === 'COO' ||
      emailLower === 'parthasarathy.g@karthigeya.com' || emailLower === 'arasu.t@karthigeya.com') {
    return true;
  }
  if (userProfile.isPurchaseDesk === true) {
    return true;
  }
  return canAccessDivision_(userProfile, 'FINANCE');
}

function enforcePurchaseOrdersAccess_(userProfile) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canAccessPurchaseOrders_(userProfile)) {
    emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', userProfile, 'PURCHASE_ORDERS', '',
      'Unauthorized account attempted Purchase Order access.', 'WARN');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Purchase Order access requires Purchase Desk, Finance, Plant Head (COO), or Executive approval permissions.'
      }
    };
  }
  return null;
}

/**
 * Identifies Design (R&D / Product Design) users who own technical BOM
 * entries and must NEVER view or edit confidential pricing/rate data.
 */
function isDesignUser_(userProfile) {
  if (!userProfile || !userProfile.authenticated || !userProfile.role || !ROLES[userProfile.role]) {
    return false;
  }
  if (userProfile.isAdmin === true || userProfile.isPurchaseDesk === true) return false;
  if (userProfile.role === 'BOARD' || userProfile.role === 'CEO' || userProfile.role === 'COO') return false;
  if (canAccessDivision_(userProfile, 'FINANCE')) return false;
  return userProfile.division === 'RND' || canAccessDivision_(userProfile, 'RND');
}

function isAuthorizedRateEditor_(userProfile) {
  if (!userProfile || !userProfile.authenticated || !userProfile.role || !ROLES[userProfile.role]) {
    return false;
  }
  if (userProfile.isAdmin === true || canAccessDivision_(userProfile, 'FINANCE')) {
    return true;
  }
  if (typeof getAuthorizedRateEditors_ === 'function') {
    var em = String(userProfile.email || '').trim().toLowerCase();
    if (em && getAuthorizedRateEditors_().indexOf(em) !== -1) return true;
  }
  return false;
}

function isCostingUser_(userProfile) {
  if (!userProfile || !userProfile.authenticated || !userProfile.role || !ROLES[userProfile.role]) {
    return false;
  }
  if (userProfile.isAdmin === true || canAccessDivision_(userProfile, 'FINANCE')) {
    return true;
  }
  if (typeof getAuthorizedCostingEditors_ === 'function') {
    var em = String(userProfile.email || '').trim().toLowerCase();
    if (em && getAuthorizedCostingEditors_().indexOf(em) !== -1) return true;
  }
  return false;
}

/**
 * Identifies the Purchase Department Head (Supply Chain / Procurement Desk Head)
 * who is uniquely authorized to upload BOM files, add BOM rows, and edit technical BOM rows.
 */
function isPurchaseDepartmentHead_(userProfile) {
  if (!userProfile || !userProfile.authenticated || !userProfile.role || !ROLES[userProfile.role]) {
    return false;
  }
  if (userProfile.isEmployee === true || userProfile.role === 'EMPLOYEE' || isEmployeeMilestoneOnlyScope_(userProfile)) {
    return false;
  }
  if (userProfile.role !== 'DEPARTMENT_HEAD') return false;
  if (userProfile.isAdmin === true || canAccessDivision_(userProfile, 'FINANCE')) return false;
  return Boolean(userProfile.isPurchaseDesk === true || userProfile.division === 'SUPPLY_CHAIN');
}

/**
 * Separates technical BOM ownership (Purchase Department Head), Target Price (Costing),
 * Actual Price (Purchase), and Finance Rate (Finance / Authorized Rate Editor) strictly on the server.
 * Only Purchase Department Head can upload files, add rows, or edit BOM rows; all other non-employee
 * users may view the BOM table read-only without modifying it.
 */
function getBomWorkflowCapabilities_(userProfile) {
  var auth = Boolean(userProfile && userProfile.authenticated && userProfile.role && ROLES[userProfile.role]);
  if (!auth || isEmployeeMilestoneOnlyScope_(userProfile)) {
    return {
      isDesign: false,
      isPurchase: false,
      isPurchaseHead: false,
      isFinance: false,
      isCosting: false,
      isRateEditor: false,
      canAccessBomWorkspace: false,
      canViewTechnicalBom: false,
      canEditTechnicalBom: false,
      canImportTechnicalBom: false,
      canExportTechnicalBom: false,
      canViewTargetPrice: false,
      canEditTargetPrice: false,
      canViewActualPrice: false,
      canEditActualPrice: false,
      canViewFinanceRate: false,
      canEditFinanceRate: false,
      canExportPricingData: false,
      canImportPricingData: false,
      canUploadCostingBulk: false,
      canDownloadCostingTemplate: false,
      canViewCostingUploadHistory: false,
      canEditCostingSupplierRef: false,
      canCreatePo: false,
      canMigrate3283: false
    };
  }
  var isFin = Boolean(auth && (userProfile.isAdmin === true || canAccessDivision_(userProfile, 'FINANCE')));
  var isPurchaseHead = isPurchaseDepartmentHead_(userProfile);
  var isPurch = Boolean(auth && (isPurchaseHead || (userProfile.isPurchaseDesk === true && !isFin)));
  var isDesign = isDesignUser_(userProfile);
  var isRate = Boolean(auth && !isDesign && !isPurch && isAuthorizedRateEditor_(userProfile));
  var isCosting = Boolean(auth && !isDesign && isCostingUser_(userProfile));
  var canViewBom = Boolean(
    auth && (
      isFin || isDesign || isPurch || isPurchaseHead || isRate || isCosting ||
      userProfile.role === 'COO' || userProfile.role === 'BOARD' || userProfile.role === 'CEO' ||
      userProfile.isAdmin === true || Boolean(userProfile.division)
    )
  );

  return {
    isDesign: isDesign,
    isPurchase: isPurch,
    isPurchaseHead: isPurchaseHead,
    isFinance: isFin,
    isCosting: isCosting,
    isRateEditor: isRate,
    canAccessBomWorkspace: canViewBom,
    canViewTechnicalBom: canViewBom,
    canEditTechnicalBom: Boolean(auth && (isPurchaseHead || userProfile.isAdmin === true)),
    canImportTechnicalBom: Boolean(auth && (isPurchaseHead || userProfile.isAdmin === true)),
    canExportTechnicalBom: Boolean(auth && (isPurchaseHead || isFin || isDesign || isRate || isCosting || userProfile.role === 'CEO' || userProfile.role === 'BOARD' || userProfile.isAdmin === true)),
    canViewTargetPrice: Boolean(auth && !isDesign && isCosting),
    canEditTargetPrice: Boolean(auth && !isDesign && isCosting),
    canViewActualPrice: Boolean(auth && !isDesign && (isFin || isPurch || isCosting)),
    canEditActualPrice: Boolean(auth && !isDesign && (isPurch || isFin)),
    canViewFinanceRate: Boolean(auth && !isDesign && !isPurch && isRate),
    canEditFinanceRate: Boolean(auth && !isDesign && !isPurch && isRate),
    canExportPricingData: Boolean(auth && !isDesign && !isPurch && (isFin || isRate || isCosting)),
    canImportPricingData: Boolean(auth && !isDesign && !isPurch && (isFin || isRate || isCosting)),
    canUploadCostingBulk: Boolean(auth && !isDesign && (isFin || isRate || isCosting || isPurch)),
    canDownloadCostingTemplate: Boolean(auth && !isDesign && (isFin || isRate || isCosting || isPurch)),
    canViewCostingUploadHistory: Boolean(auth && !isDesign && (isFin || isRate || isCosting || isPurch)),
    canEditCostingSupplierRef: Boolean(auth && !isDesign && (isPurch || isFin || isRate)),
    canCreatePo: Boolean(auth && !isDesign && (typeof isPurchaseOrdersEditorRole_ === 'function' ? isPurchaseOrdersEditorRole_(userProfile) : (userProfile.isAdmin === true || userProfile.isPurchaseDesk === true || userProfile.division === 'SUPPLY_CHAIN' || userProfile.division === 'FINANCE'))),
    canMigrate3283: Boolean(auth && isFin)
  };
}

function canAccessBomWorkspace_(userProfile) {
  return getBomWorkflowCapabilities_(userProfile).canAccessBomWorkspace;
}

function enforceBomWorkspaceAccess_(userProfile) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canAccessBomWorkspace_(userProfile)) {
    emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', userProfile, 'BOM_WORKSPACE', '',
      'Unauthorized account attempted BOM workspace access.', 'WARN');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'BOM access requires an authorized non-restricted portal account.'
      }
    };
  }
  return null;
}

/**
 * Returns granular role-based capabilities across Sales Project Tracker,
 * ECN, Operational Milestones, and Finance Handover controls.
 */
function getSalesAndProjectRoleCapabilities_(userProfile) {
  var u = userProfile || {};
  if (!u.authenticated || !u.role || !ROLES[u.role]) {
    return {
      canViewSalesTracker: false,
      canViewEcn: false,
      canViewFinancialAmounts: false,
      canCreateSalesProject: false,
      canEditSalesMasterFields: false,
      canEditPaymentTerms: false,
      canRecordSalesPayments: false,
      canUpdateOperationalMilestones: false,
      canSyncDepartmentMilestones: false,
      canEditFinanceHandover: false,
      canOverrideProtectedLocks: false,
      isReadOnlyDirector: false,
      isDesignatedProjectTeam: false
    };
  }

  if (isEmployeeMilestoneOnlyScope_(u)) {
    var canEditEmpMilestone = isAuthorizedSalesMilestoneEditEmployee_(u);
    return {
      canViewSalesTracker: true,
      canViewMilestonesOnly: true,
      canViewEcn: false,
      canViewFinancialAmounts: false,
      canCreateSalesProject: false,
      canEditSalesMasterFields: false,
      canEditPaymentTerms: false,
      canRecordSalesPayments: false,
      canUpdateOperationalMilestones: canEditEmpMilestone,
      canSyncDepartmentMilestones: false,
      canEditFinanceHandover: false,
      canOverrideProtectedLocks: false,
      isReadOnlyDirector: false,
      isDesignatedProjectTeam: false,
      isSalesMilestoneOnly: true,
      salesMilestoneView: true,
      salesMilestoneEdit: canEditEmpMilestone,
      isReadOnlyEmployee: !canEditEmpMilestone
    };
  }

  var isAdmin = (u.isAdmin === true);
  var isCeo = (u.role === 'CEO');
  var isBoardDirector = (u.role === 'BOARD' && !isAdmin);
  var isPlantHead = (u.role === 'COO');
  var isSales = Boolean(canAccessDivision_(u, 'SALES'));
  var isFinance = Boolean(canAccessDivision_(u, 'FINANCE'));
  var isProjectTeam = Boolean(u.isProjectTeam === true);
  var isPurchaseOnly = isStrictPurchaseOnlyScope_(u);
  var hasExplicitSalesAccess = Boolean(
    u.division === 'SALES' ||
    (u.role === 'DEPARTMENT_HEAD' && getExtraAuthorizedDivisionsForEmail_(u.email).indexOf('SALES') !== -1 && isSales)
  );

  var hasSalesWrite = Boolean((isAdmin || isCeo || (hasExplicitSalesAccess && !isBoardDirector)) && !isPurchaseOnly && !isProjectTeam);
  var hasFinanceWrite = Boolean((isAdmin || isCeo || (u.division === 'FINANCE' && !isBoardDirector)) && !isPurchaseOnly && !isProjectTeam);
  var canViewFin = Boolean(!isProjectTeam || isAdmin || isCeo || isBoardDirector || isPlantHead || isFinance || hasExplicitSalesAccess);
  var canViewTracker = Boolean(!isPurchaseOnly && (isAdmin || isCeo || isBoardDirector || isPlantHead || isSales || isFinance || isProjectTeam));

  return {
    canViewSalesTracker: canViewTracker,
    canViewEcn: Boolean(isAdmin || isCeo || isBoardDirector || hasExplicitSalesAccess || isFinance),
    canViewFinancialAmounts: canViewFin,
    canCreateSalesProject: hasSalesWrite,
    canEditSalesMasterFields: hasSalesWrite,
    canEditPaymentTerms: Boolean(hasSalesWrite || (isPlantHead && !isBoardDirector)),
    canRecordSalesPayments: Boolean(hasSalesWrite || hasFinanceWrite),
    canUpdateOperationalMilestones: Boolean(isAdmin || isCeo || isPlantHead || isProjectTeam || isFinance || (hasExplicitSalesAccess && !isBoardDirector)),
    canSyncDepartmentMilestones: Boolean(isAdmin || isCeo || isPlantHead || isProjectTeam || hasExplicitSalesAccess || isFinance),
    canEditFinanceHandover: hasFinanceWrite,
    canAccessSalesProforma: Boolean(!isPurchaseOnly && !isProjectTeam && (hasFinanceWrite || isBoardDirector || isPlantHead || isCeo || isAdmin)),
    canManageSalesProforma: Boolean(hasFinanceWrite),
    canUpdateSalesWipStage: Boolean(isAdmin || isCeo || isPlantHead || isProjectTeam || hasFinanceWrite || (hasExplicitSalesAccess && !isBoardDirector)),
    canOverrideProtectedLocks: Boolean(isAdmin || isCeo),
    isReadOnlyDirector: isBoardDirector,
    isDesignatedProjectTeam: Boolean(isProjectTeam && !isAdmin && !isCeo && !isPlantHead && u.division !== 'SALES' && u.division !== 'FINANCE')
  };
}

function canAccessSalesTracker_(userProfile) {
  return getSalesAndProjectRoleCapabilities_(userProfile).canViewSalesTracker;
}

function enforceSalesTrackerReadAccess_(userProfile) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  var caps = getSalesAndProjectRoleCapabilities_(userProfile);
  if (!caps.canViewSalesTracker) {
    emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', userProfile, 'SALES_TRACKER', '',
      'Unauthorized account attempted Sales Project Tracker access.', 'WARN');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'You do not have access to view Sales Project Tracker records.'
      }
    };
  }
  return null;
}

function enforceSalesTrackerMilestoneWriteAccess_(userProfile) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  var caps = getSalesAndProjectRoleCapabilities_(userProfile);
  if (!caps.canUpdateOperationalMilestones) {
    emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', userProfile, 'SALES_MILESTONE_WRITE', '',
      'Unauthorized account attempted operational milestone update.', 'WARN');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Only Plant Head (COO), Designated Project Team, Sales, or Admin can update operational trial & milestone statuses.'
      }
    };
  }
  return null;
}

function enforceSalesTrackerFinanceHandoverAccess_(userProfile) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  var caps = getSalesAndProjectRoleCapabilities_(userProfile);
  if (!caps.canEditFinanceHandover) {
    emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', userProfile, 'SALES_FINANCE_HANDOVER', '',
      'Non-Finance user attempted Finance handover/GST update.', 'HIGH');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Only authorized Finance or Admin users can update invoice, GST, and final handover settlements.'
      }
    };
  }
  return null;
}

function canAccessSalesProformaWorkspace_(userProfile) {
  if (!userProfile || !userProfile.authenticated) return false;
  if (isStrictPurchaseOnlyScope_(userProfile) || isStrictSalesOnlyScope_(userProfile) || isEmployeeMilestoneOnlyScope_(userProfile)) return false;
  return Boolean(getSalesAndProjectRoleCapabilities_(userProfile).canAccessSalesProforma);
}

function canManageSalesProformaFinance_(userProfile) {
  if (!userProfile || !userProfile.authenticated) return false;
  if (isStrictPurchaseOnlyScope_(userProfile) || isStrictSalesOnlyScope_(userProfile) || isEmployeeMilestoneOnlyScope_(userProfile)) return false;
  return Boolean(getSalesAndProjectRoleCapabilities_(userProfile).canManageSalesProforma);
}

function enforceSalesProformaReadAccess_(userProfile) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canAccessSalesProformaWorkspace_(userProfile)) {
    emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', userProfile, 'SALES_PROFORMA_READ', '',
      'Unauthorized account attempted Sales Proforma Invoice & Customer Payment workspace access.', 'WARN');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Sales Proforma Invoice & Customer Payment Tracking is restricted to Finance, Executives, and authorized Oversight roles.'
      }
    };
  }
  return null;
}

function enforceSalesProformaWriteAccess_(userProfile, actionLabel) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canManageSalesProformaFinance_(userProfile)) {
    emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', userProfile, 'SALES_PROFORMA_WRITE', actionLabel || '',
      'Unauthorized account attempted Finance Sales Proforma or Customer Payment write: ' + (actionLabel || ''), 'HIGH');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Only authorized Finance, CEO, or Super-Admin users can create Proforma Invoices, record Customer Receipts, modify GST/Tally billing, or adjust mould credits.'
      }
    };
  }
  return null;
}

function enforceSalesWipStageUpdateAccess_(userProfile) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  var caps = getSalesAndProjectRoleCapabilities_(userProfile);
  if (!caps.canUpdateOperationalMilestones && !caps.canUpdateSalesWipStage) {
    emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', userProfile, 'SALES_WIP_STAGE_WRITE', '',
      'Unauthorized account attempted Sales WIP operational stage update.', 'WARN');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Only authorized Finance, Sales/BD, Plant Head, Project Team, CEO, or Admin teams can update WIP operational stages.'
      }
    };
  }
  return null;
}
