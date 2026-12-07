/**
 * ============================================================================
 * Authorization.gs — Server-Side Role & Division Access Control
 * Role-Based Manufacturing Reporting Website
 * ============================================================================
 *
 * Enforces role-based boundaries on EVERY server API endpoint.
 * Frontend UI hiding is never treated as a security boundary.
 */

function getAccessibleDivisions(roleKey, divisionKey, options) {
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
    var restricted = getCooRestrictedDivisions();
    if (!restricted || restricted.length === 0) {
      return allDivisionKeys.slice();
    }
    return allDivisionKeys.filter(function(dk) {
      return restricted.indexOf(dk) === -1;
    });
  }

  if (roleKey === 'DEPARTMENT_HEAD') {
    if (divisionKey && DIVISIONS[divisionKey]) {
      return [divisionKey];
    }
    return [];
  }

  return [];
}

function canAccessDivision(userProfile, divisionKey) {
  if (!userProfile || !userProfile.authenticated || !userProfile.role) {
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

function getDivisionKeyForSheet(sheetName) {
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

function canAccessSheet(userProfile, sheetName) {
  var divisionKey = getDivisionKeyForSheet(sheetName);
  if (!divisionKey) {
    return false;
  }
  return canAccessDivision(userProfile, divisionKey);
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

function enforceAuth(userProfile) {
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

function enforceSuperAdmin(userProfile) {
  var authErr = enforceAuth(userProfile);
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


function enforceDivisionAccess(userProfile, divisionKey) {
  var authErr = enforceAuth(userProfile);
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

  if (!canAccessDivision(userProfile, divisionKey)) {
    Logger.log('Access Denied: User ' + userProfile.email + ' attempted unauthorized access to division ' + divisionKey);
    emitRbacDeniedEvent_('DIVISION_ACCESS_DENIED', userProfile, 'DIVISION', divisionKey,
      'Unauthorized access attempt to division ' + divisionKey + '.', 'WARN');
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

function enforceSheetAccess(userProfile, sheetName) {
  var authErr = enforceAuth(userProfile);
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

  var divisionKey = getDivisionKeyForSheet(sheetName);
  if (!divisionKey) {
    return {
      ok: false,
      error: {
        code: 'INVALID_SHEET',
        message: 'Sheet "' + sheetName + '" does not belong to any recognized manufacturing division prefix.'
      }
    };
  }

  if (!canAccessDivision(userProfile, divisionKey)) {
    Logger.log('Access Denied: User ' + userProfile.email + ' attempted unauthorized access to sheet ' + sheetName);
    emitRbacDeniedEvent_('SHEET_ACCESS_DENIED', userProfile, 'WORKSHEET', sheetName,
      'Unauthorized access attempt to sheet ' + sheetName + '.', 'WARN');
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

function isStrictPurchaseOnlyScope(userProfile) {
  return Boolean(userProfile && userProfile.authenticated &&
    userProfile.isPurchaseDesk === true && !userProfile.isAdmin &&
    userProfile.role === 'DEPARTMENT_HEAD');
}

function isStrictSalesOnlyScope(userProfile) {
  return Boolean(userProfile && userProfile.authenticated &&
    userProfile.isStrictSalesOnly === true && !userProfile.isAdmin &&
    userProfile.role === 'DEPARTMENT_HEAD');
}

function canAccessOverview(userProfile) {
  return Boolean(userProfile && userProfile.authenticated &&
    !isStrictPurchaseOnlyScope(userProfile) && !isStrictSalesOnlyScope(userProfile));
}

var MOULD_COSTING_ALLOWED_DIVISIONS = [
  'FINANCE', 'PRODUCTION', 'SUPPLY_CHAIN', 'RND', 'MAINTENANCE', 'QAQC'
];

function canAccessMouldCosting(userProfile) {
  if (!userProfile || !userProfile.authenticated || !userProfile.role || !ROLES[userProfile.role]) {
    return false;
  }
  if (isStrictPurchaseOnlyScope(userProfile) || isStrictSalesOnlyScope(userProfile)) {
    return false;
  }
  if (userProfile.isAdmin === true || userProfile.role === 'BOARD' || userProfile.role === 'CEO' || userProfile.role === 'COO') {
    return true;
  }
  return MOULD_COSTING_ALLOWED_DIVISIONS.indexOf(userProfile.division) !== -1;
}

function canModifyMouldCosting(userProfile) {
  return (typeof canViewFullMouldAmount === 'function')
    ? canViewFullMouldAmount(userProfile)
    : Boolean(userProfile && userProfile.authenticated && (userProfile.isAdmin === true || userProfile.division === 'FINANCE'));
}

function canAccessSystemHealth(userProfile) {
  if (!userProfile || !userProfile.authenticated || !userProfile.role || !ROLES[userProfile.role]) {
    return false;
  }
  if (isStrictPurchaseOnlyScope(userProfile) || isStrictSalesOnlyScope(userProfile)) {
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

function canAccessPurchaseRequests(userProfile) {
  return Boolean(userProfile && userProfile.authenticated && !isStrictSalesOnlyScope(userProfile));
}

function enforceOverviewAccess(userProfile) {
  var authErr = enforceAuth(userProfile);
  if (authErr) return authErr;
  if (!canAccessOverview(userProfile)) {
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

function enforceMouldCostingAccess(userProfile) {
  var authErr = enforceAuth(userProfile);
  if (authErr) return authErr;
  if (!canAccessMouldCosting(userProfile)) {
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

function enforceMouldCostingWriteAccess(userProfile) {
  var authErr = enforceMouldCostingAccess(userProfile);
  if (authErr) return authErr;
  if (!canModifyMouldCosting(userProfile)) {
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

function enforceSystemHealthAccess(userProfile) {
  var authErr = enforceAuth(userProfile);
  if (authErr) return authErr;
  if (!canAccessSystemHealth(userProfile)) {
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

function enforcePurchaseRequestsAccess(userProfile) {
  var authErr = enforceAuth(userProfile);
  if (authErr) return authErr;
  if (!canAccessPurchaseRequests(userProfile)) {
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

function canAccessPurchaseBills(userProfile) {
  if (!userProfile || !userProfile.authenticated) return false;
  if (canAccessDivision(userProfile, 'FINANCE')) return true;
  if (userProfile.isPurchaseDesk === true) return true;
  return false;
}

function enforcePurchaseBillsAccess(userProfile) {
  var authErr = enforceAuth(userProfile);
  if (authErr) return authErr;

  if (!canAccessPurchaseBills(userProfile)) {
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
function enforceFinancePolicyAdminAccess(userProfile, actionLabel) {
  var authErr = enforceDivisionAccess(userProfile, 'FINANCE');
  if (authErr) return authErr;
  if (userProfile.role === 'COO' && userProfile.isAdmin !== true) {
    Logger.log('Access Denied: Non-admin COO ' + userProfile.email + ' attempted Finance admin action: ' + (actionLabel || 'policy update'));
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
 * Design BOM Upload scope: permits R&D / Product Design (RND), Finance,
 * Executive roles (BOARD, CEO, COO), and Admin; excludes strict Purchase Desk & Sales.
 */
function canAccessDesignBomUpload(userProfile) {
  if (!userProfile || !userProfile.authenticated || !userProfile.role || !ROLES[userProfile.role]) {
    return false;
  }
  if (isStrictPurchaseOnlyScope(userProfile) || isStrictSalesOnlyScope(userProfile)) {
    return false;
  }
  if (userProfile.isAdmin === true || userProfile.role === 'BOARD' || userProfile.role === 'CEO' || userProfile.role === 'COO') {
    return true;
  }
  return userProfile.division === 'RND' || userProfile.division === 'FINANCE';
}

function enforceDesignBomUploadAccess(userProfile) {
  var authErr = enforceAuth(userProfile);
  if (authErr) return authErr;
  if (!canAccessDesignBomUpload(userProfile)) {
    emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', userProfile, 'DESIGN_BOM_UPLOAD', '',
      'Unauthorized account attempted Design BOM upload.', 'WARN');
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Design BOM upload requires R&D / Design, Finance, Executive, or Admin permissions.'
      }
    };
  }
  return null;
}

/**
 * Purchase Order Management scope: permits Purchase Desk (cross-department PO creation),
 * Finance (verification), Plant Head / COO (stage 2 approval), and Directors (BOARD / CEO).
 */
function canAccessPurchaseOrders(userProfile) {
  if (!userProfile || !userProfile.authenticated || !userProfile.role || !ROLES[userProfile.role]) {
    return false;
  }
  if (isStrictSalesOnlyScope(userProfile)) {
    return false;
  }
  if (userProfile.isAdmin === true || userProfile.role === 'BOARD' || userProfile.role === 'CEO' || userProfile.role === 'COO') {
    return true;
  }
  if (userProfile.isPurchaseDesk === true) {
    return true;
  }
  return canAccessDivision(userProfile, 'FINANCE');
}

function enforcePurchaseOrdersAccess(userProfile) {
  var authErr = enforceAuth(userProfile);
  if (authErr) return authErr;
  if (!canAccessPurchaseOrders(userProfile)) {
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
