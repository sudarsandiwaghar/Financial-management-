/**
 * ============================================================================
 * Api.gs — Web App Entry Points & Server API Router
 * Role-Based Manufacturing Reporting Website
 * ============================================================================
 *
 * doGet()  — Serves the single-page HTML interface.
 * include() — Evaluates HTML partials (Stylesheet.html, JavaScript.html).
 * api_*()  — Global server functions callable from browser via google.script.run.
 */

function doGet(e) {
  var template = HtmlService.createTemplateFromFile('Index');
  var output = template.evaluate()
    .setTitle('Manufacturing Strategic Reporting Portal')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  return output;
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

// ─── API Endpoints (Exposed to google.script.run) ───────────────────────────

/**
 * Requests a single-use authentication nonce challenge and public OAuth Client ID.
 */
function api_getAuthChallenge() {
  try {
    var challenge = createAuthChallengeNonce();
    if (!challenge.ok) return challenge;
    return {
      ok: true,
      nonce: challenge.nonce,
      clientId: getOAuthClientId()
    };
  } catch (e) {
    Logger.log('API: api_getAuthChallenge error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Failed to generate authentication challenge.');
  }
}

/**
 * Endpoint for client-submitted Google ID Tokens.
 * Verifies single-use nonce challenge and Google cryptographic signature over HTTPS.
 */
function api_verifyGoogleIdToken(idToken, nonce) {
  try {
    return verifyGoogleIdToken(idToken, nonce);
  } catch (e) {
    Logger.log('API: api_verifyGoogleIdToken error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Google identity verification failed.');
  }
}

/**
 * Returns public authentication configuration metadata (Client ID).
 */
function api_getAuthConfiguration() {
  return {
    ok: true,
    clientId: getOAuthClientId(),
    isConfigured: getOAuthClientId().length > 0
  };
}

/**
 * Direct typing login endpoint verifying email and password against secure hash.
 */
function api_login(email, password) {
  try {
    return loginWithPassword(email, password);
  } catch (e) {
    Logger.log('API: api_login error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Login processing error: ' + e.message);
  }
}

function api_getUserProfile(sessionToken) {
  try {
    var user = resolveCurrentUser(sessionToken);
    var authErr = enforceAuth(user);
    if (authErr) return authErr;

    return {
      ok: true,
      data: formatUserProfileForClient(user)
    };
  } catch (e) {
    Logger.log('API: api_getUserProfile error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Failed to resolve user profile.');
  }
}

function api_getSheetMetadata(sessionToken) {
  try {
    var user = resolveCurrentUser(sessionToken);
    var authErr = enforceAuth(user);
    if (authErr) return authErr;

    var metadata = getAccessibleSheetMetadata(user);
    return {
      ok: true,
      data: metadata,
      meta: {
        isWorkbookConfigured: isWorkbookConfigured()
      }
    };
  } catch (e) {
    Logger.log('API: api_getSheetMetadata error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Failed to load sheet metadata.');
  }
}

function api_getOverviewDashboard(sessionToken) {
  try {
    var user = resolveCurrentUser(sessionToken);
    return getOverviewDashboard(user);
  } catch (e) {
    Logger.log('API: api_getOverviewDashboard error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Failed to load overview dashboard.');
  }
}

function api_getDivisionDashboard(divisionKey, sessionToken) {
  try {
    var user = resolveCurrentUser(sessionToken);
    return getDivisionDashboard(user, divisionKey);
  } catch (e) {
    Logger.log('API: api_getDivisionDashboard error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Failed to load division dashboard.');
  }
}

function api_getSheetData(sheetName, queryParams, sessionToken) {
  try {
    if (!sheetName || typeof sheetName !== 'string') {
      return errorResponse('INVALID_INPUT', 'Sheet name is required.');
    }
    sheetName = sheetName.trim();
    if (sheetName.length > 200 || /[<>"'\\]/.test(sheetName)) {
      return errorResponse('INVALID_INPUT', 'Invalid sheet name format.');
    }

    var user = resolveCurrentUser(sessionToken);
    return getSheetReport(user, sheetName, queryParams || {});
  } catch (e) {
    Logger.log('API: api_getSheetData error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Failed to retrieve sheet records.');
  }
}

function api_getSheetColumns(sheetName, sessionToken) {
  try {
    if (!sheetName || typeof sheetName !== 'string') {
      return errorResponse('INVALID_INPUT', 'Sheet name is required.');
    }
    sheetName = sheetName.trim();

    var user = resolveCurrentUser(sessionToken);
    return getSheetColumnsInfo(user, sheetName);
  } catch (e) {
    Logger.log('API: api_getSheetColumns error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Failed to load column information.');
  }
}

function api_getDivisionFullView(divisionKey, sessionToken) {
  try {
    var user = resolveCurrentUser(sessionToken);
    var authErr = enforceDivisionAccess(user, divisionKey);
    if (authErr) return authErr;

    var dashboard = getDivisionDashboard(user, divisionKey);
    if (!dashboard.ok) return dashboard;

    var sheetNames = getDivisionSheetNames(divisionKey);
    var sheetsWithHeaders = sheetNames.map(function(name) {
      return {
        name: name,
        headers: getSheetHeaders(name)
      };
    });

    dashboard.data.sheetsWithHeaders = sheetsWithHeaders;
    return dashboard;
  } catch (e) {
    Logger.log('API: api_getDivisionFullView error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Failed to load full division view.');
  }
}

function api_healthCheck(sessionToken) {
  try {
    var user = resolveCurrentUser(sessionToken);
    var wbConfigured = isWorkbookConfigured();
    var wbAccessible = false;

    if (wbConfigured) {
      try {
        var wb = openWorkbook();
        wbAccessible = (wb !== null);
      } catch (e) {}
    }

    return {
      ok: true,
      data: {
        authenticated: user.authenticated,
        email: user.authenticated ? user.email : null,
        roleAssigned: !!user.role,
        role: user.role,
        workbookConfigured: wbConfigured,
        workbookAccessible: wbAccessible,
        divisionsCount: Object.keys(DIVISIONS).length,
        timestamp: new Date().toISOString()
      }
    };
  } catch (e) {
    return errorResponse('INTERNAL_ERROR', 'Health check diagnostic failed.');
  }
}

function api_runAccessTests() {
  try {
    return runAllAccessPolicyTests();
  } catch (e) {
    Logger.log('API: api_runAccessTests error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Test execution error: ' + e.message);
  }
}

// ─── Super-Admin User Management Endpoints ─────────────────────────────────

function api_getUserAssignments(sessionToken) {
  try {
    var user = resolveCurrentUser(sessionToken);
    var adminErr = enforceSuperAdmin(user);
    if (adminErr) return adminErr;

    var assignments = getAllUserAssignments();
    return {
      ok: true,
      data: assignments
    };
  } catch (e) {
    Logger.log('API: api_getUserAssignments error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Failed to retrieve user assignments: ' + e.message);
  }
}

function api_saveUserAssignment(assignmentPayload, sessionToken) {
  try {
    var user = resolveCurrentUser(sessionToken);
    var adminErr = enforceSuperAdmin(user);
    if (adminErr) return adminErr;

    if (!assignmentPayload || typeof assignmentPayload !== 'object') {
      return errorResponse('INVALID_INPUT', 'Assignment payload is required.');
    }

    return saveUserAssignmentConfig(
      assignmentPayload.email,
      assignmentPayload.divisionKey,
      assignmentPayload.roleKey,
      assignmentPayload.status,
      assignmentPayload.password
    );
  } catch (e) {
    Logger.log('API: api_saveUserAssignment error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Failed to save user assignment: ' + e.message);
  }
}

function api_deleteUserAssignment(email, sessionToken) {
  try {
    var user = resolveCurrentUser(sessionToken);
    var adminErr = enforceSuperAdmin(user);
    if (adminErr) return adminErr;

    return deleteUserAssignmentConfig(email);
  } catch (e) {
    Logger.log('API: api_deleteUserAssignment error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Failed to remove user assignment: ' + e.message);
  }
}

// ─── Finance Order Utilization Alerts Endpoints ─────────────────────────────

/**
 * Returns order utilization records, crossed threshold statuses, financial stop
 * status, and SMS provider configuration. Accessible by all 11 plant divisions (filtered to their division).
 */
function api_getFinanceUtilizationAlerts(sessionToken, divisionKey) {
  try {
    var user = resolveCurrentUser(sessionToken);
    var authErr = enforceAuth(user);
    if (authErr) return authErr;

    var isFinanceAuthorized = (user.role === 'CEO' || user.role === 'BOARD' || user.division === 'FINANCE');

    // Server-Side Division Access Restriction:
    // Non-Finance Department Heads can ONLY read alerts for their own assigned division!
    var targetDept = null;
    if (!isFinanceAuthorized) {
      if (divisionKey && divisionKey !== user.division) {
        return errorResponse('ACCESS_DENIED', 'Access Denied: You are only authorized to view alerts for your assigned division (' + (DIVISIONS[user.division] ? DIVISIONS[user.division].label : user.division) + ').');
      }
      targetDept = user.division;
    } else {
      if (divisionKey && divisionKey !== 'FINANCE' && divisionKey !== 'ALL') {
        targetDept = divisionKey;
      } else {
        targetDept = null; // Full plant oversight for Finance / Executive management
      }
    }

    var sentRecord = getSentUtilizationAlertsRecord();
    var allOrders = getFinanceOrderUtilizationRecords();
    var allInAppEvents = getInAppAlertEvents();

    var orders = allOrders;
    if (targetDept && targetDept !== 'ALL') {
      orders = allOrders.filter(function(o) {
        return o.department === targetDept;
      });
    }

    var processedOrders = [];
    var stopCount = 0;

    for (var i = 0; i < orders.length; i++) {
      var order = orders[i];
      if (order.financialStop) stopCount++;

      var crossed = (order.crossedThresholds || []).slice().sort(function(a, b) { return a - b; });
      var thresholdStatuses = [];

      for (var t = 0; t < crossed.length; t++) {
        var threshold = crossed[t];
        var dedupKey = order.department + ':' + order.orderRef + ':' + order.budgetPeriod + ':' + threshold;
        var sentAt = sentRecord[dedupKey];

        thresholdStatuses.push({
          threshold: threshold,
          status: sentAt ? 'SIMULATED' : 'READY',
          sentAt: sentAt || null
        });
      }

      processedOrders.push({
        orderRef: order.orderRef,
        department: order.department,
        departmentLabel: order.departmentLabel,
        budgetPeriod: order.budgetPeriod,
        approvedAmount: order.approvedAmount,
        utilizedAmount: order.utilizedAmount,
        remainingAmount: order.remainingAmount,
        utilizationPct: order.utilizationPct,
        financialStop: order.financialStop,
        thresholdsReached: crossed,
        thresholdStatuses: thresholdStatuses,
        description: order.description
      });
    }

    // Filter in-app alerts for target division
    var divisionAlerts = allInAppEvents;
    if (targetDept && targetDept !== 'ALL') {
      divisionAlerts = allInAppEvents.filter(function(a) {
        return a.department === targetDept;
      });
    }
    divisionAlerts.sort(function(a, b) {
      return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
    });

    return {
      ok: true,
      data: {
        orders: processedOrders,
        inAppAlerts: divisionAlerts,
        canSimulate: isFinanceAuthorized,
        summary: {
          totalOrders: orders.length,
          financialStopOrdersCount: stopCount,
          thresholdsDefined: UTILIZATION_ALERT_THRESHOLDS,
          stopThreshold: FINANCIAL_STOP_THRESHOLD
        },
        alertSimulation: {
          isConfigured: true,
          mode: 'IN_APP_SIMULATION',
          label: 'In-App Budget Alert Simulation Engine'
        },
        isReadOnlyNotice: 'Automotive Mould Manufacturing Portal is an analytics and reporting portal. Server-side stops prevent actions within this website, but cannot stop transactions in external third-party ERP, banking, or procurement systems.'
      }
    };
  } catch (e) {
    Logger.log('API: api_getFinanceUtilizationAlerts error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Failed to retrieve Finance utilization alerts: ' + e.message);
  }
}

/**
 * Executes the budget alert threshold check and generates in-app alert events.
 * Strictly restricted server-side to Finance-authorized users and executive roles.
 */
function api_runFinanceUtilizationCheck(sessionToken) {
  try {
    var user = resolveCurrentUser(sessionToken);
    var authErr = enforceDivisionAccess(user, 'FINANCE');
    if (authErr) return authErr;

    return checkAndProcessUtilizationAlerts({ dryRun: true });
  } catch (e) {
    Logger.log('API: api_runFinanceUtilizationCheck error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Failed to execute utilization check: ' + e.message);
  }
}

/**
 * Retrieves in-app alerts for a specific division with strict server-side read isolation.
 */
function api_getDivisionAlerts(sessionToken, divisionKey) {
  try {
    var user = resolveCurrentUser(sessionToken);
    var authErr = enforceAuth(user);
    if (authErr) return authErr;

    var isFinanceAuthorized = (user.role === 'CEO' || user.role === 'BOARD' || user.division === 'FINANCE');
    var targetDept = divisionKey;

    if (!isFinanceAuthorized) {
      if (divisionKey && divisionKey !== user.division) {
        return errorResponse('ACCESS_DENIED', 'Access Denied: You are only authorized to view alerts for your assigned division (' + (DIVISIONS[user.division] ? DIVISIONS[user.division].label : user.division) + ').');
      }
      targetDept = user.division;
    } else {
      if (!targetDept || targetDept === 'ALL') {
        targetDept = null;
      }
    }

    var allEvents = getInAppAlertEvents();
    var filtered = allEvents;
    if (targetDept) {
      filtered = allEvents.filter(function(a) {
        return a.department === targetDept;
      });
    }
    filtered.sort(function(a, b) {
      return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
    });

    return {
      ok: true,
      data: {
        divisionKey: targetDept || 'ALL',
        divisionLabel: (DIVISIONS[targetDept] && DIVISIONS[targetDept].label) || (targetDept ? targetDept : 'All Plant Divisions'),
        alerts: filtered,
        totalAlerts: filtered.length,
        canSimulate: isFinanceAuthorized,
        financialStopActive: filtered.some(function(a) { return a.financialStop; })
      }
    };
  } catch (e) {
    Logger.log('API: api_getDivisionAlerts error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Failed to retrieve division alerts: ' + e.message);
  }
}

/**
 * Server-side guard testing financial write/approval stop enforcement at 95% utilization.
 */
function api_attemptFinancialWriteAction(orderRef, sessionToken) {
  try {
    var user = resolveCurrentUser(sessionToken);
    var authErr = enforceDivisionAccess(user, 'FINANCE');
    if (authErr) return authErr;

    var stopCheck = enforceFinancialActionAllowed(orderRef);
    if (stopCheck) return stopCheck;

    return {
      ok: true,
      data: {
        orderRef: orderRef,
        message: 'Action permitted. Order utilization is below 95% financial stop threshold.'
      }
    };
  } catch (e) {
    Logger.log('API: api_attemptFinancialWriteAction error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Financial write action verification failed: ' + e.message);
  }
}

/**
 * Returns in-app alert preview text and metadata for an order.
 * Accessible by CEO, Finance, or the department owning the order.
 */
function api_previewOrderSmsAlert(orderRef, threshold, sessionToken) {
  try {
    var user = resolveCurrentUser(sessionToken);
    var authErr = enforceAuth(user);
    if (authErr) return authErr;

    // Dept Heads can preview alerts for orders belonging to their division
    if (user.role !== 'CEO' && user.division !== 'FINANCE') {
      var allOrders = getFinanceOrderUtilizationRecords();
      var targetOrder = allOrders.find(function(o) { return o.orderRef === orderRef; });
      if (targetOrder && targetOrder.department !== user.division) {
        return errorResponse('ACCESS_DENIED', 'You can only preview alerts for your assigned division.');
      }
    }

    return getOrderInAppAlertPreview(orderRef, threshold);
  } catch (e) {
    Logger.log('API: api_previewOrderSmsAlert error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Failed to preview alert: ' + e.message);
  }
}

// In-app alert preview endpoint alias
var api_previewOrderInAppAlert = api_previewOrderSmsAlert;

/**
 * Clears simulated in-app alert history in Script Properties to allow re-running simulations.
 * Strictly restricted server-side to Finance-authorized users and executive roles.
 */
function api_clearSimulatedAlertsRecord(sessionToken) {
  try {
    var user = resolveCurrentUser(sessionToken);
    var authErr = enforceDivisionAccess(user, 'FINANCE');
    if (authErr) return authErr;

    saveSentUtilizationAlertsRecord({});
    saveInAppAlertEvents([]);
    return {
      ok: true,
      message: 'In-app alert simulation history reset successfully. You can run new alert simulations.'
    };
  } catch (e) {
    Logger.log('API: api_clearSimulatedAlertsRecord error: ' + e.message);
    return errorResponse('INTERNAL_ERROR', 'Failed to clear simulated alerts: ' + e.message);
  }
}


