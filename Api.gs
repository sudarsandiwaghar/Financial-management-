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
  var params = (e && e.parameter) ? e.parameter : {};
  var verifyModeRaw = params.verify ? String(params.verify).trim().toLowerCase() : '';
  var viewModeRaw = params.view ? String(params.view).trim().toLowerCase() : '';
  var rawPoQuotId = (viewModeRaw === 'po-quotation' && params.poId) ? String(params.poId).trim() : '';
  var rawGsn = params.gsn ? String(params.gsn).trim() : '';
  var rawVt = params.vt ? String(params.vt).trim() : '';
  var rawRev = (params.rev !== undefined && params.rev !== null) ? String(params.rev).trim() : '';
  var rawLegacy = params.poVerify ? String(params.poVerify).trim() : '';
  var isPublicVerify = Boolean(verifyModeRaw === 'po' || (rawGsn && rawVt));
  var validPoQuotId = /^[A-Za-z0-9_-]{3,80}$/.test(rawPoQuotId) ? rawPoQuotId : '';
  template.initialPoVerifyMode = isPublicVerify ? 'public' : (rawLegacy ? 'portal' : '');
  template.initialPoVerifyRef = /^[A-Za-z0-9/_:-]{1,80}$/.test(rawGsn || rawLegacy) ? (rawGsn || rawLegacy) : '';
  template.initialPoVerifyToken = /^[A-Za-z0-9_-]{1,80}$/.test(rawVt) ? rawVt : '';
  template.initialPoVerifyRev = /^[0-9]{1,4}$/.test(rawRev) ? rawRev : '';
  template.initialStagingMode = (typeof isStagingSafeMode_ === 'function' && isStagingSafeMode_()) ? 'true' : 'false';
  template.initialPoQuotationId = validPoQuotId;
  var pageTitle = isPublicVerify
    ? 'KTPL Purchase Order Verification'
    : (validPoQuotId ? 'KTPL Purchase Order Quotation Viewer' : 'KTPL Financial Management Dashboard');
  var output = template.evaluate()
    .setTitle(pageTitle)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
  var faviconUrl = (typeof getKtplFaviconUrl_ === 'function') ? getKtplFaviconUrl_() : '';
  if (faviconUrl && typeof output.setFaviconUrl === 'function') {
    try {
      output.setFaviconUrl(faviconUrl);
    } catch (favErr) {
      Logger.log('Api: setFaviconUrl skipped: ' + favErr.message);
    }
  }
  return output;
}

function include(filename) {
  var allowedIncludes = { Stylesheet: true, JavaScript: true };
  if (!filename || typeof filename !== 'string' || !Object.prototype.hasOwnProperty.call(allowedIncludes, filename)) {
    return '';
  }
  try {
    return HtmlService.createHtmlOutputFromFile(filename).getContent();
  } catch (eInc) {
    Logger.log('Api: include failed for allowed partial.');
    return '';
  }
}

// ─── API Endpoints (Exposed to google.script.run) ───────────────────────────

/**
 * Retired legacy client-side GIS challenge endpoint.
 * Fails closed without allocating nonces; use api_beginGoogleOAuthTransaction() instead.
 */
function api_getAuthChallenge() {
  return errorResponse_('GIS_RETIRED', 'Direct client-side GIS login has been retired. Use the Google Sign-In button.');
}

/**
 * Retired legacy client-submitted Google ID Token endpoint.
 * Fails closed without processing client tokens; use server-side OAuth PKCE flow instead.
 */
function api_verifyGoogleIdToken(idToken, nonce) {
  return errorResponse_('GIS_RETIRED', 'Direct client-side ID token submission has been retired. Use server-side OAuth PKCE.');
}

/**
 * Returns public authentication configuration metadata (never exposes OAuth secrets).
 */
function api_getAuthConfiguration() {
  var isStaging = (typeof isStagingSafeMode_ === 'function') && isStagingSafeMode_();
  var mfaMeta = {
    mfaActive: false,
    mfaPolicy: isStaging
      ? 'NOT_AVAILABLE_IN_STAGING_PASSWORD_ONLY'
      : 'GOOGLE_WORKSPACE_2SV_IDP_ONLY_CUSTOM_TOTP_NOT_ACTIVE'
  };
  if (isStaging) {
    return Object.assign({
      ok: true,
      isStagingMode: true,
      googleSignInEnabled: false,
      clientId: '',
      hasClientSecret: false,
      isConfigured: false,
      oauthFlow: 'DISABLED_IN_STAGING',
      allowedDomains: []
    }, mfaMeta);
  }
  var cid = (typeof getValidatedOAuthClientId_ === 'function') ? getValidatedOAuthClientId_() : getOAuthClientId_();
  var hasSecret = (typeof getValidatedOAuthClientSecret_ === 'function') ? Boolean(getValidatedOAuthClientSecret_()) : false;
  var allowHds = (typeof getAllowedGoogleHostedDomains_ === 'function') ? getAllowedGoogleHostedDomains_() : [];
  return Object.assign({
    ok: true,
    isStagingMode: false,
    googleSignInEnabled: true,
    clientId: cid,
    hasClientSecret: hasSecret,
    isConfigured: cid.length > 0 && hasSecret,
    oauthFlow: 'AUTH_CODE_PKCE_USERCALLBACK',
    allowedDomains: allowHds
  }, mfaMeta);
}

/**
 * Starts a server-side OAuth 2.0 Authorization Code + PKCE S256 transaction.
 * Never exposes PKCE code_verifier or OAUTH_CLIENT_SECRET to client JavaScript.
 */
function api_beginGoogleOAuthTransaction(clientOrigin) {
  try {
    return beginGoogleOAuthTransaction_(clientOrigin);
  } catch (e) {
    Logger.log('API: api_beginGoogleOAuthTransaction error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to initialize Google Sign-In transaction.');
  }
}

/**
 * Claims a single KTPL session after /usercallback verification using both
 * the initiating tab's claimSecret and callback confirmation code.
 */
function api_claimGoogleOAuthSession(txId, claimSecret, callbackCode) {
  try {
    return claimGoogleOAuthSession_(txId, claimSecret, callbackCode);
  } catch (e) {
    Logger.log('API: api_claimGoogleOAuthSession error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to complete Google Sign-In verification.');
  }
}

/**
 * Direct typing login endpoint verifying email and password against secure hash.
 */
function api_login(email, password) {
  try {
    return loginWithPassword_(email, password);
  } catch (e) {
    Logger.log('API: api_login error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Login processing failed. Please try again.');
  }
}

/**
 * Server-side logout endpoint revoking the active session token immediately.
 */
function api_logout(sessionToken) {
  try {
    return revokeSessionToken_(sessionToken);
  } catch (e) {
    Logger.log('API: api_logout error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Sign-out failed. Please try again.');
  }
}

function api_getUserProfile(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;

    return {
      ok: true,
      data: formatUserProfileForClient_(user)
    };
  } catch (e) {
    Logger.log('API: api_getUserProfile error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to resolve user profile.');
  }
}

function api_getPortalBootstrap(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;

    var clientUser = formatUserProfileForClient_(user);
    var bootstrap = {
      user: clientUser,
      initialView: '',
      initialDivisionKey: '',
      initialOverview: null,
      initialDivision: null
    };

    var isMsOnly = (typeof isEmployeeMilestoneOnlyScope_ === 'function') && isEmployeeMilestoneOnlyScope_(user);
    var canOverview = (typeof enforceOverviewAccess_ !== 'function') || !enforceOverviewAccess_(user);
    if (canOverview && clientUser.canAccessOverview !== false) {
      var ovRes = getOverviewDashboard_(user, {});
      if (ovRes && ovRes.ok) {
        bootstrap.initialView = 'overview';
        bootstrap.initialOverview = ovRes;
      }
    } else if (!isMsOnly && !clientUser.canAccessPurchaseBills && Array.isArray(clientUser.accessibleDivisions) && clientUser.accessibleDivisions.length > 0) {
      var firstItem = clientUser.accessibleDivisions[0];
      var firstDiv = (typeof firstItem === 'object' && firstItem && firstItem.key) ? firstItem.key : String(firstItem || '');
      if (firstDiv) {
        bootstrap.initialView = 'division';
        bootstrap.initialDivisionKey = firstDiv;
        var divRes = getDivisionDashboard_(user, firstDiv, {});
        if (divRes && divRes.ok) {
          var divSheets = getDivisionSheetNames_(firstDiv);
          divRes.data.sheetsWithHeaders = divSheets.map(function(name) {
            return { name: name, headers: getSheetHeaders_(name) };
          });
          bootstrap.initialDivision = divRes;
        }
      }
    }

    return {
      ok: true,
      data: bootstrap
    };
  } catch (e) {
    Logger.log('API: api_getPortalBootstrap error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to initialize portal session.');
  }
}

function api_getSheetMetadata(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;

    var metadata = getAccessibleSheetMetadata_(user);
    return {
      ok: true,
      data: metadata,
      meta: {
        isWorkbookConfigured: isWorkbookConfigured_()
      }
    };
  } catch (e) {
    Logger.log('API: api_getSheetMetadata error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load sheet metadata.');
  }
}

function api_getOverviewDashboard(sessionToken, syncOpts) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getOverviewDashboard_(user, syncOpts || {});
  } catch (e) {
    Logger.log('API: api_getOverviewDashboard error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load overview dashboard.');
  }
}

function api_getDivisionDashboard(divisionKey, sessionToken, syncOpts) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getDivisionDashboard_(user, divisionKey, syncOpts || {});
  } catch (e) {
    Logger.log('API: api_getDivisionDashboard error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load division dashboard.');
  }
}

function api_getSheetData(sheetName, queryParams, sessionToken) {
  try {
    if (!sheetName || typeof sheetName !== 'string') {
      return errorResponse_('INVALID_INPUT', 'Sheet name is required.');
    }
    sheetName = sheetName.trim();
    if (sheetName.length > 200 || /[<>"'\\]/.test(sheetName)) {
      return errorResponse_('INVALID_INPUT', 'Invalid sheet name format.');
    }

    var user = resolveCurrentUser_(sessionToken);
    return getSheetReport_(user, sheetName, queryParams || {});
  } catch (e) {
    Logger.log('API: api_getSheetData error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to retrieve sheet records.');
  }
}

function api_getSheetColumns(sheetName, sessionToken) {
  try {
    if (!sheetName || typeof sheetName !== 'string') {
      return errorResponse_('INVALID_INPUT', 'Sheet name is required.');
    }
    sheetName = sheetName.trim();
    if (sheetName.length > 200 || /[<>"'\\]/.test(sheetName)) {
      return errorResponse_('INVALID_INPUT', 'Invalid sheet name format.');
    }

    var user = resolveCurrentUser_(sessionToken);
    return getSheetColumnsInfo_(user, sheetName);
  } catch (e) {
    Logger.log('API: api_getSheetColumns error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load column information.');
  }
}

function api_getDivisionFullView(divisionKey, sessionToken, syncOpts) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceDivisionAccess_(user, divisionKey);
    if (authErr) return authErr;

    var dashboard = getDivisionDashboard_(user, divisionKey, syncOpts || {});
    if (!dashboard.ok) return dashboard;
    if (dashboard.notModified) return dashboard;

    var sheetNames = getDivisionSheetNames_(divisionKey);
    var sheetsWithHeaders = sheetNames.map(function(name) {
      return {
        name: name,
        headers: getSheetHeaders_(name)
      };
    });

    dashboard.data.sheetsWithHeaders = sheetsWithHeaders;
    return dashboard;
  } catch (e) {
    Logger.log('API: api_getDivisionFullView error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load full division view.');
  }
}

function api_healthCheck(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var healthErr = enforceSystemHealthAccess_(user);
    if (healthErr) return healthErr;

    var wbConfigured = isWorkbookConfigured_();
    var wbAccessible = false;

    if (wbConfigured) {
      try {
        var wb = openWorkbook_();
        wbAccessible = (wb !== null);
      } catch (e) {}
    }

    return {
      ok: true,
      data: {
        authenticated: user.authenticated,
        email: user.email,
        roleAssigned: !!user.role,
        role: user.role,
        workbookConfigured: wbConfigured,
        workbookAccessible: wbAccessible,
        environmentLabel: typeof getEnvironmentLabel_ === 'function' ? getEnvironmentLabel_() : (wbConfigured ? 'Configured' : 'Unconfigured'),
        divisionsCount: Object.keys(DIVISIONS).length,
        timestamp: new Date().toISOString()
      }
    };
  } catch (e) {
    Logger.log('API: api_healthCheck error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Health check diagnostic failed.');
  }
}

function api_runAccessTests(sessionToken) {
  var phase = 'AUTH_SESSION';
  try {
    var caller = resolveCurrentUser_(sessionToken);
    var adminErr = enforceSuperAdmin_(caller);
    if (adminErr) {
      Logger.log('API: api_runAccessTests unauthorized attempt at phase [' + phase + ']');
      return adminErr;
    }

    phase = 'READ_ONLY_POLICY_AUDIT';
    Logger.log('API: api_runAccessTests started by ' + caller.email + ' in phase [' + phase + ']');
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'ACCESS_POLICY_SUITE_EXECUTED',
        severity: 'INFO',
        outcome: 'SUCCESS',
        actor: caller.email,
        actorKnown: true,
        actorRole: caller.role,
        division: caller.division || '',
        targetEntity: 'ACCESS_POLICY_TESTS',
        summary: 'Super Admin executed server-side access policy diagnostic suite.'
      });
    }
    var report = runAllAccessPolicyTestsInternal_();

    phase = 'VALIDATE_AUDIT_REPORT';
    if (!report || typeof report !== 'object' || report.ok !== true || !report.data || !Array.isArray(report.data.results)) {
      if (report && report.ok === false && report.error) {
        Logger.log('API: api_runAccessTests reported suite error at phase [' + phase + ']: ' + (report.error.code || 'AUDIT_ERROR'));
        return errorResponse_(report.error.code || 'AUDIT_FAILED', report.error.message || 'Policy Audit failed.');
      }
      Logger.log('API: api_runAccessTests invalid result object at phase [' + phase + ']');
      return errorResponse_('AUDIT_INVALID_RESULT', 'Policy Audit did not produce a valid results list.');
    }

    return {
      ok: true,
      data: report.data
    };
  } catch (e) {
    Logger.log('API: api_runAccessTests failed at phase [' + phase + ']: ' + (e && e.message ? e.message : e));
    return errorResponse_('AUDIT_EXECUTION_ERROR', 'Policy Audit failed during ' + phase + '. Check Apps Script Executions logs for details.');
  }
}

// ─── Super-Admin User Management Endpoints ─────────────────────────────────

function api_getUserAssignments(sessionToken, syncOpts) {
  try {
    syncOpts = syncOpts || {};
    var user = resolveCurrentUser_(sessionToken);
    var adminErr = enforceSuperAdmin_(user);
    if (adminErr) return adminErr;

    var adminTok = (typeof getCompositeSyncToken_ === 'function') ? getCompositeSyncToken_(['ADMIN']) : '';
    if (!syncOpts.forceRefresh && syncOpts.syncToken && adminTok && String(syncOpts.syncToken) === String(adminTok)) {
      return {
        ok: true,
        notModified: true,
        syncToken: adminTok,
        serverTime: new Date().toISOString()
      };
    }
    var assignments = getAllUserAssignments_();
    return {
      ok: true,
      syncToken: adminTok,
      serverTime: new Date().toISOString(),
      data: assignments
    };
  } catch (e) {
    Logger.log('API: api_getUserAssignments error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to retrieve user assignments.');
  }
}

function api_saveUserAssignment(assignmentPayload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var adminErr = enforceSuperAdmin_(user);
    if (adminErr) return adminErr;

    if (!assignmentPayload || typeof assignmentPayload !== 'object') {
      return errorResponse_('INVALID_INPUT', 'Assignment payload is required.');
    }

    return saveUserAssignmentConfig_(
      assignmentPayload.email,
      assignmentPayload.divisionKey,
      assignmentPayload.roleKey,
      assignmentPayload.status,
      assignmentPayload.password,
      {
        actorEmail: user.email,
        authorizedDirector: assignmentPayload.authorizedDirector
      }
    );
  } catch (e) {
    Logger.log('API: api_saveUserAssignment error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save user assignment.');
  }
}

function api_syncDirectorFromPeer(peerPayload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var adminErr = enforceSuperAdmin_(user);
    if (adminErr) return adminErr;

    if (!peerPayload || typeof peerPayload !== 'object') {
      return errorResponse_('INVALID_INPUT', 'Peer Director sync payload is required.');
    }

    return configureDirectorAccessFromPeer_(
      peerPayload.sourceEmail,
      peerPayload.targetEmail,
      { actorEmail: user.email }
    );
  } catch (e) {
    Logger.log('API: api_syncDirectorFromPeer error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to sync Director access from peer.');
  }
}

function api_deleteUserAssignment(email, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var adminErr = enforceSuperAdmin_(user);
    if (adminErr) return adminErr;

    return deleteUserAssignmentConfig_(email, { actorEmail: user.email });
  } catch (e) {
    Logger.log('API: api_deleteUserAssignment error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to remove user assignment.');
  }
}

function api_resetUserPassword(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var adminErr = enforceSuperAdmin_(user);
    if (adminErr) return adminErr;

    if (!payload || typeof payload !== 'object') {
      return errorResponse_('INVALID_INPUT', 'Password reset payload is required.');
    }
    return resetUserPasswordConfig_(payload.email, payload.password, { actorEmail: user.email });
  } catch (e) {
    Logger.log('API: api_resetUserPassword error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to reset user password.');
  }
}

// ─── Finance Order Utilization Alerts Endpoints ─────────────────────────────

/**
 * Returns order utilization records, crossed threshold statuses, financial stop
 * status, and SMS provider configuration. Accessible by all 11 plant divisions (filtered to their division).
 */
function api_getFinanceUtilizationAlerts(sessionToken, divisionKey) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;

    var isFinanceAuthorized = (user.role === 'CEO' || user.role === 'BOARD' || user.isAdmin === true ||
      (user.division === 'FINANCE' && (typeof isStrictPurchaseOnlyScope_ !== 'function' || !isStrictPurchaseOnlyScope_(user))));

    // Server-Side Division Access Restriction:
    // Non-Finance Department Heads can ONLY read alerts for their own assigned division!
    var targetDept = null;
    if (!isFinanceAuthorized) {
      if (!canAccessDivision_(user, user.division)) {
        if (typeof emitRbacDeniedEvent_ === 'function') {
          emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', user, 'FINANCE_ALERTS', user.division || '',
            'Division utilization alerts are not enabled for caller account scope.', 'WARN');
        }
        return errorResponse_('ACCESS_DENIED', 'Access Denied: Division utilization alerts are not enabled for your account scope.');
      }
      if (divisionKey && divisionKey !== user.division) {
        if (typeof emitRbacDeniedEvent_ === 'function') {
          emitRbacDeniedEvent_('DIVISION_ACCESS_DENIED', user, 'FINANCE_ALERTS', divisionKey,
            'Caller attempted to view utilization alerts for unauthorized division ' + divisionKey + '.', 'WARN');
        }
        return errorResponse_('ACCESS_DENIED', 'Access Denied: You are only authorized to view alerts for your assigned division (' + (DIVISIONS[user.division] ? DIVISIONS[user.division].label : user.division) + ').');
      }
      targetDept = user.division;
    } else {
      if (divisionKey && divisionKey !== 'FINANCE' && divisionKey !== 'ALL') {
        targetDept = divisionKey;
      } else {
        targetDept = null; // Full plant oversight for Finance / Executive management
      }
    }

    var sentRecord = getSentUtilizationAlertsRecord_();
    var allOrders = getFinanceOrderUtilizationRecords_();
    var allInAppEvents = getInAppAlertEvents_();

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

      var ordUtilPct = resolveUtilizationPct_(order);
      processedOrders.push({
        orderRef: order.orderRef,
        department: order.department,
        departmentLabel: order.departmentLabel,
        budgetPeriod: order.budgetPeriod,
        approvedAmount: order.approvedAmount,
        utilizedAmount: order.utilizedAmount,
        remainingAmount: order.remainingAmount,
        utilizationPct: ordUtilPct,
        utilizationPctDisplay: formatUtilizationPctDisplay_(ordUtilPct),
        overBudget: ordUtilPct >= 100 || order.overBudget === true,
        financialStop: order.financialStop,
        thresholdsReached: crossed,
        thresholdStatuses: thresholdStatuses,
        description: order.description
      });
    }

    // Filter and normalize in-app alerts for target division
    var normalizedAllAlerts = normalizeInAppAlertEvents_(allInAppEvents, allOrders);
    var divisionAlerts = normalizedAllAlerts;
    if (targetDept && targetDept !== 'ALL') {
      divisionAlerts = normalizedAllAlerts.filter(function(a) {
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
    return errorResponse_('INTERNAL_ERROR', 'Failed to retrieve Finance utilization alerts.');
  }
}

/**
 * Executes the budget alert threshold check and generates in-app alert events.
 * Strictly restricted server-side to Finance-authorized users and executive roles.
 */
function api_runFinanceUtilizationCheck(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceDivisionAccess_(user, 'FINANCE');
    if (authErr) return authErr;

    return checkAndProcessUtilizationAlerts_({ dryRun: true });
  } catch (e) {
    Logger.log('API: api_runFinanceUtilizationCheck error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to execute utilization check.');
  }
}

/**
 * Retrieves in-app alerts for a specific division with strict server-side read isolation.
 */
function api_getDivisionAlerts(sessionToken, divisionKey) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;

    var isFinanceAuthorized = (user.role === 'CEO' || user.role === 'BOARD' || user.isAdmin === true ||
      (user.division === 'FINANCE' && (typeof isStrictPurchaseOnlyScope_ !== 'function' || !isStrictPurchaseOnlyScope_(user))));
    var targetDept = divisionKey;

    if (!isFinanceAuthorized) {
      if (!canAccessDivision_(user, user.division)) {
        if (typeof emitRbacDeniedEvent_ === 'function') {
          emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', user, 'DIVISION_ALERTS', user.division || '',
            'Division utilization alerts are not enabled for caller account scope.', 'WARN');
        }
        return errorResponse_('ACCESS_DENIED', 'Access Denied: Division utilization alerts are not enabled for your account scope.');
      }
      if (divisionKey && divisionKey !== user.division) {
        if (typeof emitRbacDeniedEvent_ === 'function') {
          emitRbacDeniedEvent_('DIVISION_ACCESS_DENIED', user, 'DIVISION_ALERTS', divisionKey,
            'Caller attempted to view division alerts for unauthorized division ' + divisionKey + '.', 'WARN');
        }
        return errorResponse_('ACCESS_DENIED', 'Access Denied: You are only authorized to view alerts for your assigned division (' + (DIVISIONS[user.division] ? DIVISIONS[user.division].label : user.division) + ').');
      }
      targetDept = user.division;
    } else {
      if (!targetDept || targetDept === 'ALL') {
        targetDept = null;
      } else if (!DIVISIONS[targetDept]) {
        return errorResponse_('INVALID_DIVISION', 'Division key is not recognized.');
      }
    }

    var allOrders = getFinanceOrderUtilizationRecords_();
    var allEvents = normalizeInAppAlertEvents_(getInAppAlertEvents_(), allOrders);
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
    return errorResponse_('INTERNAL_ERROR', 'Failed to retrieve division alerts.');
  }
}

/**
 * Server-side guard testing financial write/approval stop enforcement at 95% utilization.
 */
function api_attemptFinancialWriteAction(orderRef, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceDivisionAccess_(user, 'FINANCE');
    if (authErr) return authErr;

    var stopCheck = enforceFinancialActionAllowed_(orderRef);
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
    return errorResponse_('INTERNAL_ERROR', 'Financial write action verification failed.');
  }
}

/**
 * Returns in-app alert preview text and metadata for an order.
 * Accessible by CEO, Finance, or the department owning the order.
 */
function api_previewOrderSmsAlert(orderRef, threshold, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;

    // Dept Heads can preview alerts ONLY for orders belonging to their assigned division
    if (user.role !== 'CEO' && user.role !== 'BOARD' && user.isAdmin !== true &&
        !(user.division === 'FINANCE' && (typeof isStrictPurchaseOnlyScope_ !== 'function' || !isStrictPurchaseOnlyScope_(user)))) {
      if (!canAccessDivision_(user, user.division)) {
        if (typeof emitRbacDeniedEvent_ === 'function') {
          emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', user, 'ORDER_ALERT_PREVIEW', orderRef || '',
            'Caller not authorized to preview division budget alerts.', 'WARN');
        }
        return errorResponse_('ACCESS_DENIED', 'You are not authorized to preview division budget alerts.');
      }
      var allOrders = getFinanceOrderUtilizationRecords_();
      var targetOrder = allOrders.find(function(o) { return o.orderRef === orderRef; });
      if (!targetOrder || targetOrder.department !== user.division) {
        if (typeof emitRbacDeniedEvent_ === 'function') {
          emitRbacDeniedEvent_('DIVISION_ACCESS_DENIED', user, 'ORDER_ALERT_PREVIEW', orderRef || '',
            'Caller attempted alert preview outside assigned division.', 'WARN');
        }
        return errorResponse_('ACCESS_DENIED', 'You can only preview alerts for your assigned division.');
      }
    }

    return getOrderInAppAlertPreview_(orderRef, threshold);
  } catch (e) {
    Logger.log('API: api_previewOrderSmsAlert error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to preview alert.');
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
    var user = resolveCurrentUser_(sessionToken);
    var authErr = (typeof enforceFinancePolicyAdminAccess_ === 'function')
      ? enforceFinancePolicyAdminAccess_(user, 'clear alert simulation history')
      : enforceDivisionAccess_(user, 'FINANCE');
    if (authErr) return authErr;

    saveSentUtilizationAlertsRecord_({});
    saveInAppAlertEvents_([]);
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'ALERT_HISTORY_CLEARED',
        severity: 'HIGH',
        outcome: 'SUCCESS',
        actor: user.email,
        actorKnown: true,
        actorRole: user.role,
        division: user.division || '',
        targetEntity: 'FINANCE_ALERT_SIMULATION',
        summary: 'Cleared simulated Finance alert history.'
      });
    }
    return {
      ok: true,
      message: 'In-app alert simulation history reset successfully. You can run new alert simulations.'
    };
  } catch (e) {
    Logger.log('API: api_clearSimulatedAlertsRecord error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to clear simulated alerts.');
  }
}

// ─── Mould Costing, 40% Operational Budget & 95% Hard Stop Endpoints ─────────

function api_getMouldCostDashboard(sessionToken, filters) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getMouldCostDashboardData_(user, filters || {});
  } catch (e) {
    Logger.log('API: api_getMouldCostDashboard error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load mould cost dashboard.');
  }
}

function api_getMouldDetail(mouldNo, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getMouldDetailForUser_(user, mouldNo);
  } catch (e) {
    Logger.log('API: api_getMouldDetail error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load mould detail.');
  }
}

function api_addMouldPoEntry(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return addMouldPoEntryForUser_(user, payload);
  } catch (e) {
    Logger.log('API: api_addMouldPoEntry error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to submit mould PO entry.');
  }
}

function api_addMouldActualCostEntry(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return addMouldActualCostEntryForUser_(user, payload);
  } catch (e) {
    Logger.log('API: api_addMouldActualCostEntry error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to record actual cost.');
  }
}

function api_runMouldThresholdCheck(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return runAllMouldThresholdChecksForUser_(user, {});
  } catch (e) {
    Logger.log('API: api_runMouldThresholdCheck error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to run mould threshold check.');
  }
}

function api_clearMouldAlertHistory(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    if (typeof clearMouldAlertHistoryForUser_ === 'function') {
      return clearMouldAlertHistoryForUser_(user);
    }
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;
    if (!canViewFullMouldAmount_(user)) {
      if (typeof emitRbacDeniedEvent_ === 'function') {
        emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', user, 'MOULD_ALERT_HISTORY', '',
          'Unauthorized attempt to reset mould alert history.', 'HIGH');
      }
      return errorResponse_('FORBIDDEN', 'Only Finance or Admin users can reset mould alert history.');
    }
    saveMouldAlertHistory_({});
    saveMouldInAppAlerts_([]);
    return {
      ok: true,
      message: 'Mould threshold alert history cleared.'
    };
  } catch (e) {
    Logger.log('API: api_clearMouldAlertHistory error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to clear mould alert history.');
  }
}

function api_exportMouldCostCsv(sessionToken, mouldNo) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return buildMouldCostCsvForUser_(user, mouldNo);
  } catch (e) {
    Logger.log('API: api_exportMouldCostCsv error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to export mould CSV report.');
  }
}

function api_getMouldEmailRecipients(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;
    if (!canViewFullMouldAmount_(user)) {
      if (typeof emitRbacDeniedEvent_ === 'function') {
        emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', user, 'MOULD_EMAIL_RECIPIENTS', '',
          'Unauthorized attempt to read mould alert recipient settings.', 'WARN');
      }
      return errorResponse_('FORBIDDEN', 'Only Finance or Admin users can view alert recipient settings.');
    }
    return {
      ok: true,
      data: getMouldEmailRecipientsConfig_()
    };
  } catch (e) {
    Logger.log('API: api_getMouldEmailRecipients error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load email recipient settings.');
  }
}

function api_saveMouldEmailRecipients(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;
    if (!canViewFullMouldAmount_(user)) {
      if (typeof emitRbacDeniedEvent_ === 'function') {
        emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', user, 'MOULD_EMAIL_RECIPIENTS', '',
          'Unauthorized attempt to modify mould alert recipient settings.', 'HIGH');
      }
      return errorResponse_('FORBIDDEN', 'Only Finance or Admin users can update alert recipient settings.');
    }
    var saved = saveMouldEmailRecipientsConfig_(payload || {}, { actorEmail: user.email });
    return {
      ok: true,
      data: saved,
      message: 'Mould alert email recipients updated.'
    };
  } catch (e) {
    Logger.log('API: api_saveMouldEmailRecipients error: ' + e.message);
    if (e && String(e.message || '').indexOf('CONCURRENT_LOCKED') === 0) {
      return errorResponse_('CONCURRENT_LOCKED', 'Another email recipient configuration update is in progress. Please retry.');
    }
    return errorResponse_('INTERNAL_ERROR', 'Failed to save email recipient settings.');
  }
}

// ─── Real Multi-Project Costing & Dedicated Project Page Endpoints ──────────

function api_getProjectsDashboard(sessionToken, filters) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getProjectsDashboardData_(user, filters || {});
  } catch (e) {
    Logger.log('API: api_getProjectsDashboard error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load projects dashboard.');
  }
}

function api_getProjectDetail(projectId, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getProjectDetailForUser_(user, projectId);
  } catch (e) {
    Logger.log('API: api_getProjectDetail error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load project details.');
  }
}

function api_saveProject(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return saveProjectForUser_(user, payload, {});
  } catch (e) {
    Logger.log('API: api_saveProject error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save project.');
  }
}

function api_runProjectThresholdCheck(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return runAllProjectThresholdChecksForUser_(user, {});
  } catch (e) {
    Logger.log('API: api_runProjectThresholdCheck error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to run project threshold check.');
  }
}

function api_clearProjectAlertHistory(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return clearProjectAlertHistoryForUser_(user);
  } catch (e) {
    Logger.log('API: api_clearProjectAlertHistory error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to clear project alert history.');
  }
}

function api_exportProjectCostCsv(sessionToken, projectId, exportMode) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return buildProjectCostCsvForUser_(user, projectId, exportMode);
  } catch (e) {
    Logger.log('API: api_exportProjectCostCsv error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to export project CSV report.');
  }
}

function api_getAvailablePoSources(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getAvailablePoSourcesForUser_(user);
  } catch (e) {
    Logger.log('API: api_getAvailablePoSources error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load PO sources.');
  }
}

function api_extractProjectFromPo(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return createProjectFromPoSourceForUser_(user, payload, {});
  } catch (e) {
    Logger.log('API: api_extractProjectFromPo error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to extract project from PO.');
  }
}

function api_syncProjectsFromPoSheet(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return syncProjectsFromPoSheetForUser_(user, {});
  } catch (e) {
    Logger.log('API: api_syncProjectsFromPoSheet error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to sync projects from PO sheet.');
  }
}

function api_createManualProjectAlert(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return createManualProjectAlertForUser_(user, payload);
  } catch (e) {
    Logger.log('API: api_createManualProjectAlert error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to create manual project alert.');
  }
}

function api_deleteProject(projectId, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return deleteProjectForUser_(user, projectId);
  } catch (e) {
    Logger.log('API: api_deleteProject error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to delete project.');
  }
}

// ─── Finance-Only BOM & Costing Endpoints ──────────────────────────────────

function api_getBomCostingData(sessionToken, syncOpts) {
  try {
    var safeSync = (syncOpts && typeof syncOpts === 'object' && !Array.isArray(syncOpts)) ? syncOpts : {};
    var opts = { sessionToken: sessionToken };
    if (safeSync.syncToken !== undefined) opts.syncToken = String(safeSync.syncToken || '');
    if (safeSync.forceRefresh === true) opts.forceRefresh = true;
    if (safeSync.onlyChanged === true) opts.onlyChanged = true;
    return getBomCostingWorkspaceData_(opts);
  } catch (e) {
    Logger.log('API: api_getBomCostingData error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load BOM & Costing workspace.');
  }
}

function api_saveBomItemCosting(payload, sessionToken) {
  try {
    return saveBomItemCostingFields_(payload || {}, { sessionToken: sessionToken });
  } catch (e) {
    Logger.log('API: api_saveBomItemCosting error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save BOM item costing.');
  }
}

function api_addBomValidationOption(payload, sessionToken) {
  try {
    var p = payload || {};
    return addApprovedBomValidationOption_(p.category, p.value, { sessionToken: sessionToken });
  } catch (e) {
    Logger.log('API: api_addBomValidationOption error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to add validation list option.');
  }
}

function api_saveBomJobProjectMapping(payload, sessionToken) {
  try {
    var p = payload || {};
    return saveExplicitBomJobProjectMapping_(p.jobNumber, p.projectId, p.note, { sessionToken: sessionToken });
  } catch (e) {
    Logger.log('API: api_saveBomJobProjectMapping error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save BOM project mapping.');
  }
}

function api_migrateBomTo3283Reference(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return migrateBomWorkbookTo3283ReferenceForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_migrateBomTo3283Reference error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to migrate BOM workbook to 3283 reference.');
  }
}

function api_previewBomImport(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;
    return previewBomImportForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_previewBomImport error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to preview BOM upload.');
  }
}

function api_confirmBomImport(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;
    return confirmBomImportForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_confirmBomImport error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to apply BOM import.');
  }
}

function api_submitBomRevisionRequest(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;
    return submitBomRevisionRequestForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_submitBomRevisionRequest error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to submit BOM revision request.');
  }
}

function api_transitionBomRevision(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;
    return transitionBomRevisionForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_transitionBomRevision error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to update BOM revision approval status.');
  }
}

function api_listBomRevisions(filterOrMouldNo, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;
    var filters = (filterOrMouldNo && typeof filterOrMouldNo === 'object')
      ? filterOrMouldNo
      : { mouldNo: filterOrMouldNo || '' };
    return listBomRevisionsForUser_(user, filters);
  } catch (e) {
    Logger.log('API: api_listBomRevisions error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load BOM revisions.');
  }
}

function api_saveBomTechnicalItem(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;
    return saveBomTechnicalItemForUser_(user, payload || {}, { sessionToken: sessionToken });
  } catch (e) {
    Logger.log('API: api_saveBomTechnicalItem error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save technical BOM item.');
  }
}

function api_getBomCostingMouldRevisions(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;
    return getBomMouldRevisionCatalogForUser_(user);
  } catch (e) {
    Logger.log('API: api_getBomCostingMouldRevisions error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load BOM Mould & Revision catalog.');
  }
}

function api_previewBomCostingUpload(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;
    return previewBomCostingUploadForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_previewBomCostingUpload error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to preview Costing Upload.');
  }
}

function api_confirmBomCostingUpload(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;
    return confirmBomCostingUploadForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_confirmBomCostingUpload error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to import Costing Upload.');
  }
}

function api_getBomCostingUploadHistory(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;
    return getBomCostingUploadHistoryForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_getBomCostingUploadHistory error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load Costing Upload History.');
  }
}

function api_getBomCostingTemplateData(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;
    return getBomCostingTemplateDataForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_getBomCostingTemplateData error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to generate Costing Template.');
  }
}

function api_saveBomActualPrice(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;
    return saveBomActualPriceForUser_(user, payload || {}, { sessionToken: sessionToken });
  } catch (e) {
    Logger.log('API: api_saveBomActualPrice error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save BOM Actual Price.');
  }
}

function api_exportBomCsv(options, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceAuth_(user);
    if (authErr) return authErr;
    return buildBomCsvForUser_(user, options || {});
  } catch (e) {
    Logger.log('API: api_exportBomCsv error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to export BOM CSV.');
  }
}

// ─── Purchase Bills & Purchase Requests Endpoints ───────────────────────────

function api_getPurchaseBillsWorkspace(sessionToken, syncOpts) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getPurchaseBillsWorkspaceData_(user, syncOpts || {});
  } catch (e) {
    Logger.log('API: api_getPurchaseBillsWorkspace error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load Purchase Bills workspace.');
  }
}

function api_getPurchaseBillAutoFillAmounts(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getPurchaseBillAutoFillAmountsForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_getPurchaseBillAutoFillAmounts error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load PO/PR auto-fill amounts.');
  }
}

function api_getDepartmentPurchaseRequests(requestedDept, sessionToken, syncOpts) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getDepartmentPurchaseRequestsData_(user, requestedDept, syncOpts || {});
  } catch (e) {
    Logger.log('API: api_getDepartmentPurchaseRequests error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load Purchase Requests.');
  }
}

function api_savePurchaseBill(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return savePurchaseBillForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_savePurchaseBill error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save Purchase Bill.');
  }
}

function api_approveOrRejectPurchaseBill(billId, decision, note, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return approveOrRejectPurchaseBillForUser_(user, billId, decision, note);
  } catch (e) {
    Logger.log('API: api_approveOrRejectPurchaseBill error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to process Purchase Bill decision.');
  }
}

function api_decidePurchaseBill(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var p = payload || {};
    return approveOrRejectPurchaseBillForUser_(user, p.billId, p.decision, p.note, p);
  } catch (e) {
    Logger.log('API: api_decidePurchaseBill error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to process Finance decision on Purchase Bill.');
  }
}

function api_completePurchaseBillDocumentReview(billId, note, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return completePurchaseBillDocumentReviewForUser_(user, billId, note);
  } catch (e) {
    Logger.log('API: api_completePurchaseBillDocumentReview error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to complete document review.');
  }
}

function api_resolvePurchaseBillVariance(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return resolvePurchaseBillVarianceForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_resolvePurchaseBillVariance error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to record PO variance resolution.');
  }
}

function api_migratePurchaseWorkflowSchema(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return migratePurchaseWorkflowSchemaForUser_(user);
  } catch (e) {
    Logger.log('API: api_migratePurchaseWorkflowSchema error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to verify purchase workflow schema.');
  }
}

function api_recordPurchaseBillPayment(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return recordPurchaseBillPaymentForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_recordPurchaseBillPayment error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to record bill payment.');
  }
}

function api_reverseOrCorrectPurchaseBill(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return reverseOrCorrectPurchaseBillForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_reverseOrCorrectPurchaseBill error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to reverse or correct Purchase Bill.');
  }
}

function api_savePurchaseRequest(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return savePurchaseRequestForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_savePurchaseRequest error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save Purchase Request.');
  }
}

function api_transitionPurchaseRequest(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return transitionPurchaseRequestForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_transitionPurchaseRequest error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to update Purchase Request status.');
  }
}

function api_deletePurchaseRequest(prId, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return deletePurchaseRequestForUser_(user, prId);
  } catch (e) {
    Logger.log('API: api_deletePurchaseRequest error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to delete Purchase Request.');
  }
}

function api_updatePurchasePolicy(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return updatePurchasePolicyConfigForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_updatePurchasePolicy error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to update Purchase Bills policy.');
  }
}

function api_uploadPurchaseAttachment(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return uploadPurchaseAttachmentForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_uploadPurchaseAttachment error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to upload attachment.');
  }
}

function api_provisionPrivateAttachmentsFolder(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return provisionPrivatePurchaseAttachmentsFolderForUser_(user);
  } catch (e) {
    Logger.log('API: api_provisionPrivateAttachmentsFolder error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to configure private attachments Drive folder.');
  }
}

function api_downloadPurchaseAttachment(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getPurchaseAttachmentForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_downloadPurchaseAttachment error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to download attachment.');
  }
}

function api_exportPurchaseBillsCsv(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return buildPurchaseBillsCsvForUser_(user);
  } catch (e) {
    Logger.log('API: api_exportPurchaseBillsCsv error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to export Purchase Bills CSV.');
  }
}

function api_correctPurchaseBillOcrField(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return correctPurchaseBillOcrFieldForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_correctPurchaseBillOcrField error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save OCR review / correction.');
  }
}

function api_resetPurchaseDemoOverrides(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return resetPurchaseDemoOverridesForUser_(user);
  } catch (e) {
    Logger.log('API: api_resetPurchaseDemoOverrides error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to reset Demo sample review overrides.');
  }
}

function api_attachPurchaseBillCertificate(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return attachPurchaseBillCertificateForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_attachPurchaseBillCertificate error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to attach certificate PDF.');
  }
}

function api_previewPurchaseBillImport(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return previewPurchaseBillImportForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_previewPurchaseBillImport error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to preview uploaded file.');
  }
}

function api_confirmPurchaseBillImport(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return confirmPurchaseBillImportForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_confirmPurchaseBillImport error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to confirm Purchase Bills import.');
  }
}

// ─── Sales Division Project Tracker Endpoints ──────────────────────────────

function api_getSalesProjectTracker(sessionToken, syncOpts) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getSalesProjectTrackerForUser_(user, syncOpts || {});
  } catch (e) {
    Logger.log('API: api_getSalesProjectTracker error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load Sales Project Tracker.');
  }
}

function api_saveSalesProjectTrackerRow(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return saveSalesProjectTrackerRowForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_saveSalesProjectTrackerRow error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save Sales Project Tracker row.');
  }
}

function api_previewSalesTrackerImport(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return previewSalesTrackerImportForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_previewSalesTrackerImport error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to preview uploaded Sales file.');
  }
}

function api_confirmSalesTrackerImport(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return confirmSalesTrackerImportForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_confirmSalesTrackerImport error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to import Sales Project Tracker rows.');
  }
}

function api_updateSalesTrackerMilestone(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return updateSalesProjectTrackerMilestoneForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_updateSalesTrackerMilestone error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to update operational milestone.');
  }
}

function api_syncProjectMilestonesFromSheet(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return syncApprovedMilestonesFromWorkbookForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_syncProjectMilestonesFromSheet error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to sync approved milestones from department sheets.');
  }
}

function api_getSalesTrackerPoChoices(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getSalesTrackerPoChoicesForUser_(user);
  } catch (e) {
    Logger.log('API: api_getSalesTrackerPoChoices error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load Purchase Order choices.');
  }
}

function api_updateSalesTrackerFinanceHandover(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return updateSalesTrackerFinanceHandoverForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_updateSalesTrackerFinanceHandover error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to update Finance handover details.');
  }
}

function api_syncSalesProjectsToBudget(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    var authErr = enforceMouldCostingWriteAccess_(user);
    if (authErr) return authErr;
    if (typeof canViewFullMouldAmount_ === 'function' && !canViewFullMouldAmount_(user)) {
      if (typeof emitRbacDeniedEvent_ === 'function') {
        emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', user, 'SALES_BUDGET_SYNC', '',
          'Blocked unauthorized role from syncing Sales projects to Project Costing budgets.', 'HIGH');
      }
      return errorResponse_('FORBIDDEN', 'Only Finance, CEO, or Admin can sync Sales Tracker projects to Project Costing budgets.');
    }
    var res = syncSalesTrackerMoldsToProjectCosting_(null, user.email);
    return {
      ok: true,
      data: res,
      message: 'Synced Sales molds to Project Costing budgets (' + (res.createdCount || 0) + ' created, ' + (res.updatedCount || 0) + ' updated).'
    };
  } catch (e) {
    Logger.log('API: api_syncSalesProjectsToBudget error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to sync Sales molds to Project Budgets.');
  }
}

// ─── Phase 2F: Super-Admin Security Audit & Monitoring Read Endpoints ──────

function api_getSecurityAuditLog(filters, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getSecurityAuditLogForUser_(user, filters || {});
  } catch (e) {
    Logger.log('API: api_getSecurityAuditLog error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load security audit log.');
  }
}

function api_getSecurityAlerts(filters, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getSecurityAlertsForUser_(user, filters || {});
  } catch (e) {
    Logger.log('API: api_getSecurityAlerts error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load security alerts.');
  }
}

function api_getInfrastructureSecurityStatus(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getInfrastructureSecurityStatusForUser_(user, {});
  } catch (e) {
    Logger.log('API: api_getInfrastructureSecurityStatus error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to inspect infrastructure security status.');
  }
}

// ─── Supplier Profiles & Purchase Order Management Endpoints ──────────────

function api_saveSupplierProfile(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return saveSupplierProfileForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_saveSupplierProfile error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save supplier profile.');
  }
}

function api_getPurchaseOrdersWorkspace(sessionToken, syncOpts) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getPurchaseOrdersWorkspaceData_(user, syncOpts || {});
  } catch (e) {
    Logger.log('API: api_getPurchaseOrdersWorkspace error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load Purchase Orders workspace.');
  }
}

function api_savePurchaseOrder(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return savePurchaseOrderForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_savePurchaseOrder error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save Purchase Order.');
  }
}

function api_transitionPurchaseOrder(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return transitionPurchaseOrderForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_transitionPurchaseOrder error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to update Purchase Order status.');
  }
}

function api_sendIssuedPurchaseOrderEmail(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return sendIssuedPurchaseOrderEmailForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_sendIssuedPurchaseOrderEmail error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to email issued Purchase Order.');
  }
}

function api_amendPurchaseOrder(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return amendPurchaseOrderForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_amendPurchaseOrder error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to amend Purchase Order.');
  }
}

function api_completePoCreditDays(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return completeMissingPoCreditDaysForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_completePoCreditDays error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to complete PO Credit Days.');
  }
}

function api_reconcilePurchaseSyncQueue(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return reconcilePendingCrossWorkbookSyncs_(user);
  } catch (e) {
    Logger.log('API: api_reconcilePurchaseSyncQueue error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to reconcile pending cross-workbook sync queue.');
  }
}

function api_verifyPurchaseOrderQr(poRef, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getPoVerificationRecordForUser_(user, poRef);
  } catch (e) {
    Logger.log('API: api_verifyPurchaseOrderQr error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to verify Purchase Order QR reference.');
  }
}

function api_addCustomPoUom(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return addCustomPoUomForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_addCustomPoUom error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save custom PO unit.');
  }
}

function api_addCustomPoMould(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return addCustomPoMouldForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_addCustomPoMould error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save quick-create Mould.');
  }
}

function api_addCustomPoDescription(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return addCustomPoDescriptionForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_addCustomPoDescription error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save quick-create Item Description.');
  }
}

/**
 * Authenticated PO QR capability revocation / rotation endpoint.
 * Immediately invalidates previously printed QR tokens for the PO without altering PO totals or GRNs.
 */
function api_rotatePoVerificationToken(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return rotatePoVerificationTokenForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_rotatePoVerificationToken error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to rotate PO QR verification token.');
  }
}

/**
 * Single public read-only API for external PO QR verification (no KTPL login required).
 * Requires a valid PO GSN paired with its server-issued tamper-resistant token,
 * enforces input validation + rate limits, and returns only minimal approved fields.
 */
function api_verifyPublicPoQr(gsn, verificationToken, revisionOpt) {
  try {
    return verifyPublicPurchaseOrderQr_(gsn, verificationToken, revisionOpt);
  } catch (e) {
    Logger.log('API: api_verifyPublicPoQr error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to verify Purchase Order QR record.');
  }
}

/**
 * Public read-only security-desk GRN context loader (no login required).
 * Returns non-commercial PO line items & outstanding quantities after verifying GSN + token.
 */
function api_getPublicPoGrnContext(gsn, verificationToken, revisionOpt) {
  try {
    return getPublicPoGrnContext_(gsn, verificationToken, revisionOpt);
  } catch (e) {
    Logger.log('API: api_getPublicPoGrnContext error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load PO receiving details.');
  }
}

/**
 * Public security-desk GRN submission endpoint (no login required).
 * Requires verified GSN + verificationToken, explicit confirmation, atomic ScriptLock
 * quantity validation, idempotencyKey, and private upload validation.
 */
function api_submitPublicPoGrn(payload) {
  try {
    return submitPublicPoGrn_(payload || {});
  } catch (e) {
    Logger.log('API: api_submitPublicPoGrn error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to submit Goods Receipt Note.');
  }
}

function api_exportPurchaseOrdersCsv(filters, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return buildPurchaseOrdersCsvForUser_(user, filters || {});
  } catch (e) {
    Logger.log('API: api_exportPurchaseOrdersCsv error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to export Purchase Orders CSV.');
  }
}

function api_migratePurchaseOrderGsns(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return migratePurchaseOrderGsnsForUser_(user);
  } catch (e) {
    Logger.log('API: api_migratePurchaseOrderGsns error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to migrate Purchase Order GSNs.');
  }
}

function api_backfillLegacyPoGsnAndQr(options, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return backfillLegacyApprovedPoGsnAndQrForUser_(user, options || {});
  } catch (e) {
    Logger.log('API: api_backfillLegacyPoGsnAndQr error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to backfill GSN and QR records for legacy POs.');
  }
}

function api_saveReceivedQuotation(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return saveReceivedQuotationForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_saveReceivedQuotation error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save received supplier quotation.');
  }
}

function api_finalizeSupplierQuotation(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return finalizeSupplierQuotationForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_finalizeSupplierQuotation error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to finalize supplier quotation.');
  }
}

function api_listQuotationsReceived(filter, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return listQuotationsReceivedForUser_(user, filter || {});
  } catch (e) {
    Logger.log('API: api_listQuotationsReceived error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to list received quotations.');
  }
}

function api_evaluatePoBudgetPreview(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return evaluatePoBudgetPreviewForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_evaluatePoBudgetPreview error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to evaluate PO budget utilization.');
  }
}

// ─── Sales Proforma Invoices, Customer Receipts & Credit Adjustments ────────

function api_getSalesProformaWorkspace(sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getSalesProformaWorkspaceForUser_(user);
  } catch (e) {
    Logger.log('API: api_getSalesProformaWorkspace error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load Sales Proforma & Customer Payment workspace.');
  }
}

function api_createSalesProformaInvoice(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return createSalesProformaInvoiceForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_createSalesProformaInvoice error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to generate Sales Proforma Invoice.');
  }
}

function api_recordCustomerPaymentReceipt(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return recordCustomerPaymentReceiptForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_recordCustomerPaymentReceipt error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to record customer payment receipt.');
  }
}

function api_updateSalesWipStage(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return updateSalesWipStageForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_updateSalesWipStage error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to update WIP stage.');
  }
}

function api_updateSalesFinanceGstAndTally(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return updateSalesFinanceGstAndTallyForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_updateSalesFinanceGstAndTally error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to update GST / Tally invoice details.');
  }
}

function api_moveSalesMouldToSalesView(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return moveSalesMouldToSalesViewForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_moveSalesMouldToSalesView error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to move mould to Finance Sales view.');
  }
}

function api_closeAndCancelSalesMould(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return closeAndCancelSalesMouldForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_closeAndCancelSalesMould error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to close or cancel mould.');
  }
}

function api_transferCancelledMouldCredit(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return transferCancelledMouldCreditForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_transferCancelledMouldCredit error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to transfer cancelled mould credit.');
  }
}

function api_uploadSalesTallyAttachment(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return uploadSalesTallyAttachmentForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_uploadSalesTallyAttachment error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to upload Tally invoice document.');
  }
}

function api_getSalesTallyAttachment(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return getSalesTallyAttachmentForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_getSalesTallyAttachment error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to load Tally invoice document.');
  }
}




function api_transitionSalesProformaApproval(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return transitionSalesProformaApprovalForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_transitionSalesProformaApproval error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to update Proforma Invoice approval status.');
  }
}

function api_upsertCustomerMaster(payload, sessionToken) {
  try {
    var user = resolveCurrentUser_(sessionToken);
    return upsertCustomerMasterForUser_(user, payload || {});
  } catch (e) {
    Logger.log('API: api_upsertCustomerMaster error: ' + e.message);
    return errorResponse_('INTERNAL_ERROR', 'Failed to save customer master details.');
  }
}
