/**
 * ============================================================================
 * Reports.gs — Dashboard Metrics & Report Aggregation
 * Role-Based Manufacturing Reporting Website
 * ============================================================================
 *
 * Generates verified summary metrics and aggregates for dashboard views.
 * Every function strictly checks server-side authorization before returning data.
 */

function getOverviewDashboard_(userProfile, syncOpts) {
  syncOpts = syncOpts || {};
  var authErr = (typeof enforceOverviewAccess_ === 'function') ? enforceOverviewAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  if (typeof isEmployeeMilestoneOnlyScope_ === 'function' && isEmployeeMilestoneOnlyScope_(userProfile)) {
    var msOvTok = (typeof getCompositeSyncToken_ === 'function')
      ? ('EMP_MS_OV:' + getCompositeSyncToken_(['SPT']) + ':' + (typeof getWorkbookRefVersion_ === 'function' ? getWorkbookRefVersion_(typeof getWorkbookId_ === 'function' ? getWorkbookId_() : '') : '0'))
      : '';
    if (!syncOpts.forceRefresh && syncOpts.syncToken && msOvTok && String(syncOpts.syncToken) === String(msOvTok)) {
      return {
        ok: true,
        notModified: true,
        syncToken: msOvTok,
        serverTime: new Date().toISOString()
      };
    }

    var sptRes = (typeof getSalesProjectTrackerForUser_ === 'function')
      ? getSalesProjectTrackerForUser_(userProfile, { forceRefresh: true })
      : null;
    var msRows = (sptRes && sptRes.ok && sptRes.data && Array.isArray(sptRes.data.rows)) ? sptRes.data.rows : [];
    var eligibleCnt = 0;
    var trialApprovedCnt = 0;
    var holdCnt = 0;
    var stageCounts = {};

    for (var mi = 0; mi < msRows.length; mi++) {
      var mr = msRows[mi] || {};
      if (mr.paymentEligible) eligibleCnt++;
      var trialLow = String(mr.trialStatus || '').toLowerCase();
      if (trialLow.indexOf('approved') !== -1) trialApprovedCnt++;
      if (String(mr.mouldStatus || '').toLowerCase() === 'hold' || trialLow === 'hold') holdCnt++;
      var stLbl = String(mr.operationalMilestone || mr.eligibleStage || 'Advance Eligible').trim();
      stageCounts[stLbl] = (stageCounts[stLbl] || 0) + 1;
    }

    return {
      ok: true,
      syncToken: msOvTok,
      serverTime: new Date().toISOString(),
      data: {
        milestoneOverviewOnly: true,
        accessibleDivisionCount: 1,
        totalDivisions: 1,
        totalSheets: 1,
        totalRecords: msRows.length,
        divisions: [],
        mouldSupplierKpis: null,
        projectCostSummary: null,
        financialOverview: null,
        milestoneSummary: {
          totalProjects: msRows.length,
          paymentEligibleCount: eligibleCnt,
          trialApprovedCount: trialApprovedCnt,
          holdCount: holdCnt,
          stageCounts: stageCounts,
          recentMilestones: msRows.slice(0, 6)
        },
        isSampleData: false
      },
      meta: {
        generatedAt: new Date().toISOString(),
        userRole: userProfile.roleLabel || 'Employee',
        scope: 'SALES_MILESTONES_READ_ONLY'
      }
    };
  }

  var ovSyncTok = (typeof getCompositeSyncToken_ === 'function')
    ? (getCompositeSyncToken_(['OVERVIEW', 'PROJ', 'PO', 'PB', 'PR', 'SPT', 'BOM', 'ADMIN']) + ':' + (typeof getWorkbookRefVersion_ === 'function' ? getWorkbookRefVersion_(typeof getWorkbookId_ === 'function' ? getWorkbookId_() : '') : '0'))
    : '';
  if (!syncOpts.forceRefresh && syncOpts.syncToken && ovSyncTok && String(syncOpts.syncToken) === String(ovSyncTok)) {
    return {
      ok: true,
      notModified: true,
      syncToken: ovSyncTok,
      serverTime: new Date().toISOString()
    };
  }
  var readOpts = { forceRefresh: Boolean(syncOpts.forceRefresh) };

  var accessibleDivisions = userProfile.accessibleDivisions || [];
  var ovStrictPurchase = (typeof isStrictPurchaseOnlyScope_ === 'function' && isStrictPurchaseOnlyScope_(userProfile)) ? '1' : '0';
  var ovMouldCost = (typeof canAccessMouldCosting_ === 'function' && canAccessMouldCosting_(userProfile)) ? '1' : '0';
  var ovScopeKey = [
    userProfile.role || '',
    userProfile.division || '',
    userProfile.isAdmin ? '1' : '0',
    ovStrictPurchase,
    ovMouldCost,
    accessibleDivisions.map(function(it) {
      return (typeof it === 'object' && it && it.key) ? it.key : String(it || '');
    }).sort().join(',')
  ].join('|');
  var ovRespCacheKey = (!readOpts.forceRefresh && ovSyncTok) ? ('ktpl_ov_v1_' + ovSyncTok + '_' + ovScopeKey) : '';
  var ovCache = null;
  if (ovRespCacheKey) {
    try {
      ovCache = CacheService.getScriptCache();
      if (ovCache) {
        var cachedOvRaw = ovCache.get(ovRespCacheKey);
        if (cachedOvRaw) {
          var parsedOv = JSON.parse(cachedOvRaw);
          if (parsedOv && parsedOv.ok && parsedOv.data) {
            parsedOv.serverTime = new Date().toISOString();
            return parsedOv;
          }
        }
      }
    } catch (eOvGet) {}
  }

  var divisionSummaries = [];
  var totalSheets = 0;
  var totalRecords = 0;
  var isSample = false;

  for (var i = 0; i < accessibleDivisions.length; i++) {
    var item = accessibleDivisions[i];
    var dk = (typeof item === 'object' && item !== null && item.key) ? item.key : String(item);
    var div = DIVISIONS[dk];
    if (!div) continue;

    var sheetNames = getDivisionSheetNames_(dk);
    var divRecordCount = 0;

    for (var s = 0; s < sheetNames.length; s++) {
      try {
        var sheetData = readSheetData_(sheetNames[s], readOpts);
        divRecordCount += sheetData.totalRows;
        if (sheetData.isSampleData) isSample = true;
      } catch (e) {
        Logger.log('Reports: Error reading sheet ' + sheetNames[s] + ': ' + e.message);
      }
    }

    divisionSummaries.push({
      divisionKey: dk,
      divisionLabel: div.label,
      code: div.code,
      icon: div.icon,
      prefix: div.prefix,
      sheetCount: sheetNames.length,
      recordCount: divRecordCount
    });

    totalSheets += sheetNames.length;
    totalRecords += divRecordCount;
  }

  // Compute Automotive Mould Supplier Operational Metrics from actual workbook sheets
  var mouldMetrics = computeMouldDomainMetrics_(accessibleDivisions);

  // Compute role-sanitized Real Project Cost Control Summary (40% operational budget basis; excludes legacy Excel archive)
  var projectCostSummary = null;
  try {
    if (typeof canAccessMouldCosting_ !== 'function' || canAccessMouldCosting_(userProfile)) {
      var pcRes = getProjectsDashboardData_(userProfile, {});
      if (pcRes && pcRes.ok && pcRes.data) {
        projectCostSummary = pcRes.data.summary;
      }
    }
  } catch (e) {
    Logger.log('Reports: Failed to compute projectCostSummary: ' + e.message);
  }

  var financialOverview = null;
  try {
    financialOverview = getOverviewFinancialAnalytics_(userProfile);
  } catch (eFinOv) {
    Logger.log('Reports: Failed to compute financialOverview: ' + eFinOv.message);
  }

  var ovResponse = {
    ok: true,
    syncToken: ovSyncTok,
    serverTime: new Date().toISOString(),
    data: {
      accessibleDivisionCount: accessibleDivisions.length,
      totalDivisions: Object.keys(DIVISIONS).length,
      totalSheets: totalSheets,
      totalRecords: totalRecords,
      divisions: divisionSummaries,
      mouldSupplierKpis: mouldMetrics,
      projectCostSummary: projectCostSummary,
      financialOverview: financialOverview,
      isSampleData: isSample
    },
    meta: {
      generatedAt: new Date().toISOString(),
      userRole: userProfile.roleLabel,
      industryContext: 'Automotive Four-Wheeler Mould & Tooling Supplier'
    }
  };
  if (ovRespCacheKey && ovCache) {
    try {
      var serializedOv = JSON.stringify(ovResponse);
      if (serializedOv.length <= 90000) {
        ovCache.put(ovRespCacheKey, serializedOv, 300);
      }
    } catch (eOvPut) {}
  }
  return ovResponse;
}

/**
 * Computes verified domain metrics for automotive four-wheeler mould production
 * based strictly on actual workbook sheet columns.
 */
function computeMouldDomainMetrics_(accessibleDivisions) {
  var divKeys = (accessibleDivisions || []).map(function(item) {
    return (typeof item === 'object' && item !== null && item.key) ? item.key : String(item);
  });

  var kpis = {
    production: null,
    quality: null,
    maintenance: null,
    supplyChain: null,
    dispatch: null,
    finance: null,
    sales: null,
    missingFields: [
      {
        metric: 'Tool Cavity Shot Life & Wear Counter',
        status: 'Omitted from calculation',
        reason: 'Current workbook does not have "Current_Shot_Count" or "Rated_Life_Shots" columns in ME or PM sheets.'
      },
      {
        metric: 'Tooling Tryout Milestones (T0 / T1 / T2 Trial Dates)',
        status: 'Omitted from calculation',
        reason: 'Current workbook does not contain dedicated tryout milestone date columns in PM_1 or QAQC_3.'
      },
      {
        metric: 'Vehicle Program / OEM Platform Code',
        status: 'Omitted from calculation',
        reason: 'Workbook records component "Product" (e.g. Motor Housing, Valve Body), but lacks a dedicated "OEM_Program_Code" or "Vehicle_Platform" column.'
      }
    ]
  };

  // 1. Production Progress (PM_1_Production Plan & PM_2_Daily Output)
  if (divKeys.indexOf('PRODUCTION') !== -1) {
    try {
      var pm1 = readSheetData_('PM_1_Production Plan');
      var pm2 = readSheetData_('PM_2_Daily Output');
      var totalPlanned = 0;
      var totalActual = 0;

      if (pm1 && pm1.rows) {
        for (var i = 0; i < pm1.rows.length; i++) {
          var p = Number(pm1.rows[i].Planned_Units) || 0;
          var a = Number(pm1.rows[i].Actual_Units) || 0;
          totalPlanned += p;
          totalActual += a;
        }
      }

      var totalProduced = 0;
      var totalRejects = 0;
      if (pm2 && pm2.rows) {
        for (var j = 0; j < pm2.rows.length; j++) {
          totalProduced += (Number(pm2.rows[j].Units_Produced) || 0);
          totalRejects += (Number(pm2.rows[j].Reject_Units) || 0);
        }
      }

      var achievementPct = totalPlanned > 0 ? Math.round((totalActual / totalPlanned) * 100) : 0;
      var rejectPct = (totalProduced + totalRejects) > 0 ? Math.round((totalRejects / (totalProduced + totalRejects)) * 1000) / 10 : 0;

      kpis.production = {
        totalPlannedUnits: totalPlanned,
        totalActualUnits: totalActual,
        outputAchievementPct: achievementPct,
        dailyProducedUnits: totalProduced,
        totalRejects: totalRejects,
        rejectionRatePct: rejectPct
      };
    } catch (e) {
      Logger.log('Mould Metrics: Failed to compute production: ' + e.message);
    }
  }

  // 2. Quality Inspections & Defects (QAQC_1, QAQC_3, QAQC_4)
  if (accessibleDivisions.indexOf('QAQC') !== -1) {
    try {
      var q1 = readSheetData_('QAQC_1_Incoming Inspectio');
      var q3 = readSheetData_('QAQC_3_Final Inspection');
      var q4 = readSheetData_('QAQC_4_Nonconformance Reg');

      var incAccepted = 0, incRejected = 0;
      if (q1 && q1.rows) {
        for (var k = 0; k < q1.rows.length; k++) {
          incAccepted += (Number(q1.rows[k].Accepted_Units) || 0);
          incRejected += (Number(q1.rows[k].Rejected_Units) || 0);
        }
      }
      var incomingPassRate = (incAccepted + incRejected) > 0 ? Math.round((incAccepted / (incAccepted + incRejected)) * 100) : 0;

      var finalInspected = 0, finalPassed = 0;
      if (q3 && q3.rows) {
        for (var m = 0; m < q3.rows.length; m++) {
          finalInspected += (Number(q3.rows[m].Units_Inspected) || 0);
          finalPassed += (Number(q3.rows[m].Units_Passed) || 0);
        }
      }
      var finalPassRate = finalInspected > 0 ? Math.round((finalPassed / finalInspected) * 100) : 0;

      kpis.quality = {
        incomingPassRatePct: incomingPassRate,
        incomingInspectedUnits: incAccepted + incRejected,
        finalPassRatePct: finalPassRate,
        finalInspectedUnits: finalInspected,
        totalNonconformances: q4 && q4.rows ? q4.rows.length : 0
      };
    } catch (e) {
      Logger.log('Mould Metrics: Failed to compute quality: ' + e.message);
    }
  }

  // 3. Mould Maintenance & Downtime (ME_2, PM_5)
  if (accessibleDivisions.indexOf('MAINTENANCE') !== -1) {
    try {
      var me2 = readSheetData_('ME_2_Breakdown Log');
      var totalDowntimeMinutes = 0;
      if (me2 && me2.rows) {
        for (var n = 0; n < me2.rows.length; n++) {
          totalDowntimeMinutes += (Number(me2.rows[n].Repair_Minutes) || 0);
        }
      }
      kpis.maintenance = {
        breakdownIncidents: me2 && me2.rows ? me2.rows.length : 0,
        totalRepairMinutes: totalDowntimeMinutes,
        totalDowntimeHours: Math.round((totalDowntimeMinutes / 60) * 10) / 10
      };
    } catch (e) {
      Logger.log('Mould Metrics: Failed to compute maintenance: ' + e.message);
    }
  }

  // 4. Material Procurement & Inventory (SCPS_2, SCPS_4)
  if (accessibleDivisions.indexOf('SUPPLY_CHAIN') !== -1) {
    try {
      var sc2 = readSheetData_('SCPS_2_Supplier Register');
      var sc4 = readSheetData_('SCPS_4_Inventory Stock');
      kpis.supplyChain = {
        activeSuppliersCount: sc2 && sc2.rows ? sc2.rows.length : 0,
        inventoryItemCount: sc4 && sc4.rows ? sc4.rows.length : 0
      };
    } catch (e) {
      Logger.log('Mould Metrics: Failed to compute supply chain: ' + e.message);
    }
  }

  // 5. Dispatch & Delivery (LDD_1, LDD_2)
  if (accessibleDivisions.indexOf('LOGISTICS') !== -1) {
    try {
      var ld1 = readSheetData_('LDD_1_Dispatch Register');
      var ld2 = readSheetData_('LDD_2_Shipment Tracking');
      var totalDispatchedQty = 0;
      if (ld1 && ld1.rows) {
        for (var p = 0; p < ld1.rows.length; p++) {
          totalDispatchedQty += (Number(ld1.rows[p].Quantity) || 0);
        }
      }
      kpis.dispatch = {
        totalDispatches: ld1 && ld1.rows ? ld1.rows.length : 0,
        dispatchedQuantity: totalDispatchedQty,
        activeShipments: ld2 && ld2.rows ? ld2.rows.length : 0
      };
    } catch (e) {
      Logger.log('Mould Metrics: Failed to compute logistics: ' + e.message);
    }
  }

  // 6. Costs & Budget Utilization (FA_1, FA_4)
  if (accessibleDivisions.indexOf('FINANCE') !== -1) {
    try {
      var fa1 = readSheetData_('FA_1_Department Budget');
      var fa4 = readSheetData_('FA_4_Costing Register');
      var totalBudget = 0, totalSpend = 0;
      if (fa1 && fa1.rows) {
        for (var b = 0; b < fa1.rows.length; b++) {
          totalBudget += (Number(fa1.rows[b].Budget_INR) || 0);
          totalSpend += (Number(fa1.rows[b].Actual_Spend_INR) || 0);
        }
      }
      var avgMargin = 0;
      if (fa4 && fa4.rows && fa4.rows.length > 0) {
        var sumMargin = 0;
        for (var c = 0; c < fa4.rows.length; c++) {
          sumMargin += (Number(fa4.rows[c].Margin_Pct) || 0);
        }
        avgMargin = Math.round(sumMargin / fa4.rows.length);
      }
      kpis.finance = {
        totalBudgetINR: totalBudget,
        actualSpendINR: totalSpend,
        budgetUtilizationPct: totalBudget > 0 ? Math.round((totalSpend / totalBudget) * 100) : 0,
        avgMouldMarginPct: avgMargin,
        costingRowsCount: (fa4 && fa4.rows) ? fa4.rows.length : 0
      };
    } catch (e) {
      Logger.log('Mould Metrics: Failed to compute finance: ' + e.message);
    }
  }

  // 7. Tooling Orders & Customers (SMCR_1, SMCR_2)
  if (accessibleDivisions.indexOf('SALES') !== -1) {
    try {
      var sm1 = readSheetData_('SMCR_1_Sales Orders');
      var sm2 = readSheetData_('SMCR_2_Customer Register');
      var totalOrderValue = 0;
      if (sm1 && sm1.rows) {
        for (var s = 0; s < sm1.rows.length; s++) {
          totalOrderValue += (Number(sm1.rows[s].Order_Value_INR) || 0);
        }
      }
      kpis.sales = {
        totalOrderValueINR: totalOrderValue,
        activeOrdersCount: sm1 && sm1.rows ? sm1.rows.length : 0,
        registeredCustomersCount: sm2 && sm2.rows ? sm2.rows.length : 0
      };
    } catch (e) {
      Logger.log('Mould Metrics: Failed to compute sales: ' + e.message);
    }
  }

  return kpis;
}

function getDivisionDashboard_(userProfile, divisionKey, syncOpts) {
  syncOpts = syncOpts || {};
  var authErr = enforceDivisionAccess_(userProfile, divisionKey);
  if (authErr) return authErr;

  var divSyncTok = (typeof getCompositeSyncToken_ === 'function')
    ? ('DIV:' + String(divisionKey || '').toUpperCase() + ':' + getCompositeSyncToken_(['OVERVIEW', 'SPT', 'PROJ']) + ':' + (typeof getWorkbookRefVersion_ === 'function' ? getWorkbookRefVersion_(typeof getWorkbookId_ === 'function' ? getWorkbookId_() : '') : '0'))
    : '';
  if (!syncOpts.forceRefresh && syncOpts.syncToken && divSyncTok && String(syncOpts.syncToken) === String(divSyncTok)) {
    return {
      ok: true,
      notModified: true,
      syncToken: divSyncTok,
      serverTime: new Date().toISOString()
    };
  }

  var divCache = null;
  var divRespCacheKey = (!syncOpts.forceRefresh && divSyncTok) ? ('ktpl_div_v1_' + divSyncTok) : '';
  if (divRespCacheKey) {
    try {
      divCache = CacheService.getScriptCache();
      if (divCache) {
        var cachedDivRaw = divCache.get(divRespCacheKey);
        if (cachedDivRaw) {
          var parsedDiv = JSON.parse(cachedDivRaw);
          if (parsedDiv && parsedDiv.ok && parsedDiv.data) {
            parsedDiv.serverTime = new Date().toISOString();
            return parsedDiv;
          }
        }
      }
    } catch (eDivGet) {}
  }

  var div = DIVISIONS[divisionKey];
  var sheetNames = getDivisionSheetNames_(divisionKey);
  var sheets = [];
  var totalRecords = 0;
  var isSample = false;

  for (var i = 0; i < sheetNames.length; i++) {
    try {
      var summary = getSheetSummary_(sheetNames[i]);
      sheets.push(summary);
      totalRecords += summary.rowCount;
      if (summary.isSampleData) isSample = true;
    } catch (e) {
      Logger.log('Reports: Failed to summarize sheet ' + sheetNames[i] + ': ' + e.message);
      sheets.push({
        sheetName: sheetNames[i],
        rowCount: 0,
        columns: {},
        isEmpty: true,
        error: 'Unable to read sheet'
      });
    }
  }

  var divResponse = {
    ok: true,
    syncToken: divSyncTok,
    serverTime: new Date().toISOString(),
    data: {
      divisionKey: divisionKey,
      divisionLabel: div.label,
      code: div.code,
      icon: div.icon,
      sheetCount: sheetNames.length,
      totalRecords: totalRecords,
      sheets: sheets,
      isSampleData: isSample
    },
    meta: {
      generatedAt: new Date().toISOString()
    }
  };
  if (divRespCacheKey && divCache) {
    try {
      var serializedDiv = JSON.stringify(divResponse);
      if (serializedDiv.length <= 90000) {
        divCache.put(divRespCacheKey, serializedDiv, 300);
      }
    } catch (eDivPut) {}
  }
  return divResponse;
}

function getSheetReport_(userProfile, sheetName, queryParams) {
  var authErr = enforceSheetAccess_(userProfile, sheetName);
  if (authErr) return authErr;

  var allSheets = getAllSheetNames_();
  if (allSheets.indexOf(sheetName) === -1) {
    return errorResponse_('SHEET_NOT_FOUND', 'Sheet "' + sheetName + '" does not exist in the workbook.');
  }

  return querySheetData_(sheetName, queryParams);
}

function getSheetColumnsInfo_(userProfile, sheetName) {
  var authErr = enforceSheetAccess_(userProfile, sheetName);
  if (authErr) return authErr;

  var allSheets = getAllSheetNames_();
  if (allSheets.indexOf(sheetName) === -1) {
    return errorResponse_('SHEET_NOT_FOUND', 'Sheet "' + sheetName + '" does not exist.');
  }

  var summary = getSheetSummary_(sheetName);
  var headers = getSheetHeaders_(sheetName);

  return {
    ok: true,
    data: {
      sheetName: sheetName,
      headers: headers,
      columns: summary.columns,
      rowCount: summary.rowCount,
      isSampleData: summary.isSampleData
    }
  };
}

function ovExtractMonthKey_(rawVal) {
  if (rawVal === null || rawVal === undefined) return '';
  var s = String(rawVal).trim();
  if (!s) return '';
  var iso = s.match(/^(\d{4})-(\d{2})/);
  if (iso) return iso[1] + '-' + iso[2];
  var dmy = s.match(/^(\d{2})[-\/](\d{2})[-\/](\d{4})$/);
  if (dmy) return dmy[3] + '-' + dmy[2];
  return '';
}

function ovFormatMonthLabel_(monthKey) {
  if (!monthKey || monthKey === 'UNDATED') return 'Undated / General';
  var m = String(monthKey).match(/^(\d{4})-(\d{2})$/);
  if (!m) return monthKey;
  var names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var idx = parseInt(m[2], 10) - 1;
  return (names[idx] || m[2]) + ' ' + m[1];
}

function ovRound2_(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function ovIsSampleFa1Row_(cr, sheetIsSample) {
  if (sheetIsSample) return true;
  if (!cr) return true;
  var bid = String(cr.Budget_ID || '').trim();
  return /^B-2026-(PM|ME|QA|SC)$/i.test(bid);
}

function ovIsSampleFa3Row_(inv, sheetIsSample) {
  if (sheetIsSample) return true;
  if (!inv) return true;
  var iid = String(inv.Invoice_ID || '').trim();
  var sid = String(inv.Supplier_ID || '').trim();
  return /^INV-10[1-6]$/i.test(iid) && /^SUP-0[1-6]$/i.test(sid);
}

function getOverviewFinancialAnalytics_(userProfile) {
  if (!userProfile || !userProfile.authenticated) {
    return null;
  }
  var hasFinDiv = (typeof canAccessDivision_ === 'function') && canAccessDivision_(userProfile, 'FINANCE');
  var hasSalesDiv = (typeof canAccessDivision_ === 'function') && canAccessDivision_(userProfile, 'SALES');
  var hasSupplyDiv = (typeof canAccessDivision_ === 'function') && canAccessDivision_(userProfile, 'SUPPLY_CHAIN');
  var isStrictPurch = (typeof isStrictPurchaseOnlyScope_ === 'function') && isStrictPurchaseOnlyScope_(userProfile);

  var isFullExecOrFinance = Boolean(
    userProfile.isAdmin === true ||
    userProfile.role === 'BOARD' ||
    userProfile.role === 'CEO' ||
    userProfile.role === 'COO' ||
    hasFinDiv
  );

  var scope = 'NONE';
  var allowedLenses = [];
  if (isFullExecOrFinance) {
    scope = 'FULL';
    allowedLenses = ['INWARD_VS_OUTWARD', 'INWARD_BREAKDOWN', 'OUTWARD_BREAKDOWN', 'COSTING'];
  } else if (hasSalesDiv) {
    scope = 'SALES_INWARD';
    allowedLenses = ['INWARD_BREAKDOWN'];
  } else if (hasSupplyDiv && !isStrictPurch) {
    scope = 'SUPPLY_CHAIN_OUTWARD';
    allowedLenses = ['OUTWARD_BREAKDOWN'];
  }

  if (scope === 'NONE') {
    return {
      enabled: false,
      scope: 'NONE',
      allowedLenses: [],
      years: [],
      months: [],
      inwardItems: [],
      outwardItems: [],
      costingItems: []
    };
  }

  var includeInward = (scope === 'FULL' || scope === 'SALES_INWARD');
  var includeOutward = (scope === 'FULL' || scope === 'SUPPLY_CHAIN_OUTWARD');
  var includeCosting = (scope === 'FULL');

  var monthSet = {};
  var yearSet = {};
  var trackMonth = function(mk) {
    if (!mk) return;
    monthSet[mk] = true;
    var ym = String(mk).match(/^(\d{4})-/);
    if (ym) yearSet[ym[1]] = true;
  };

  var resolveDeptLabel = function(deptKey) {
    var k = String(deptKey || 'OTHER').trim() || 'OTHER';
    if (typeof DIVISIONS !== 'undefined' && DIVISIONS[k] && DIVISIONS[k].label) {
      return String(DIVISIONS[k].label).replace(/^\d+\.\s*/, '').trim();
    }
    return k;
  };

  var inwardItems = [];
  if (includeInward) {
    try {
      var sptData = (typeof loadSalesProjectTrackerRowsReadOnly_ === 'function')
        ? loadSalesProjectTrackerRowsReadOnly_()
        : { rows: [] };
      var sptRows = (sptData && Array.isArray(sptData.rows)) ? sptData.rows : [];
      for (var si = 0; si < sptRows.length; si++) {
        var sr = sptRows[si];
        if (!sr) continue;
        var mkIn = ovExtractMonthKey_(sr.monthKey || sr.projectDate || sr.milestoneUpdatedAt || '') || 'UNDATED';
        trackMonth(mkIn);
        inwardItems.push({
          monthKey: mkIn,
          monthLabel: sr.monthLabel || ovFormatMonthLabel_(mkIn),
          customer: String(sr.customerName || 'Sales Customer').trim() || 'Sales Customer',
          mouldNo: String(sr.mouldNumber || sr.toolNumber || '').trim(),
          projectName: String(sr.projectName || '').trim(),
          received: ovRound2_(sr.receivedCost),
          pending: ovRound2_(sr.pendingCost),
          total: ovRound2_(sr.mouldCost)
        });
      }
    } catch (eSpt) {
      Logger.log('Reports: Inward SMCR_6 read skipped: ' + eSpt.message);
    }
  }

  var outwardItems = [];
  var activeBillList = [];
  var nonSampleFa3Rows = [];
  if (includeOutward) {
    var seenBillKeys = {};
    try {
      var bills = (typeof loadAllPurchaseBills_ === 'function') ? (loadAllPurchaseBills_() || []) : [];
      var payments = (typeof loadAllPurchasePayments_ === 'function') ? (loadAllPurchasePayments_() || []) : [];
      var activeBillById = {};
      var recordedPayByBill = {};

      for (var bi = 0; bi < bills.length; bi++) {
        var b = bills[bi];
        if (!b) continue;
        var isAct = (typeof isBillActiveForTotals_ === 'function') ? isBillActiveForTotals_(b) : (b.approvalStatus !== 'Rejected' && b.approvalStatus !== 'Cancelled');
        if (!isAct) continue;
        if (scope === 'SUPPLY_CHAIN_OUTWARD' && b.department !== 'SUPPLY_CHAIN') continue;
        activeBillById[b.billId] = b;
        activeBillList.push(b);
        if (b.billNumber) seenBillKeys[String(b.billNumber).trim().toUpperCase()] = true;
      }

      for (var pi = 0; pi < payments.length; pi++) {
        var p = payments[pi];
        if (!p || !p.billId || !activeBillById[p.billId]) continue;
        var pb = activeBillById[p.billId];
        var payAmt = ovRound2_(p.amount);
        if (payAmt <= 0) continue;
        recordedPayByBill[p.billId] = ovRound2_((recordedPayByBill[p.billId] || 0) + payAmt);
        var mkPay = ovExtractMonthKey_(p.paymentDate || p.createdAt || pb.financeDate || pb.purchaseDate || pb.createdAt) || 'UNDATED';
        trackMonth(mkPay);
        var deptLbl = resolveDeptLabel(pb.department);
        var catLbl = (typeof getPurchaseCategoryLabel_ === 'function') ? getPurchaseCategoryLabel_(pb.category) : (pb.category || 'General');
        outwardItems.push({
          monthKey: mkPay,
          monthLabel: ovFormatMonthLabel_(mkPay),
          department: pb.department || 'OTHER',
          departmentLabel: deptLbl,
          category: pb.category || 'OTHER',
          categoryLabel: catLbl,
          supplierName: pb.supplierName || 'Supplier',
          paid: payAmt,
          pending: 0,
          billed: 0,
          source: 'PAYMENT'
        });
      }

      var bIds = Object.keys(activeBillById);
      for (var bki = 0; bki < bIds.length; bki++) {
        var ab = activeBillById[bIds[bki]];
        var mkBill = ovExtractMonthKey_(ab.financeDate || ab.invoiceReceivedDate || ab.purchaseDate || ab.billDate || ab.createdAt) || 'UNDATED';
        trackMonth(mkBill);
        var deptLblB = resolveDeptLabel(ab.department);
        var catLblB = (typeof getPurchaseCategoryLabel_ === 'function') ? getPurchaseCategoryLabel_(ab.category) : (ab.category || 'General');
        var recPay = recordedPayByBill[ab.billId] || 0;
        var extraPaid = Math.max(0, ovRound2_((Number(ab.paidAmount) || 0) - recPay));
        var balDue = ovRound2_(ab.balanceDue !== undefined ? ab.balanceDue : Math.max(0, (Number(ab.totalAmount) || 0) - (Number(ab.paidAmount) || 0)));
        outwardItems.push({
          monthKey: mkBill,
          monthLabel: ovFormatMonthLabel_(mkBill),
          department: ab.department || 'OTHER',
          departmentLabel: deptLblB,
          category: ab.category || 'OTHER',
          categoryLabel: catLblB,
          supplierName: ab.supplierName || 'Supplier',
          paid: extraPaid,
          pending: balDue,
          billed: ovRound2_(ab.totalAmount),
          source: 'BILL'
        });
      }
    } catch (eBills) {
      Logger.log('Reports: Outward bills read skipped: ' + eBills.message);
    }

    if (scope === 'FULL') {
      try {
        var fa3 = (typeof readSheetData_ === 'function') ? readSheetData_('FA_3_Supplier Invoices') : null;
        if (fa3 && Array.isArray(fa3.rows) && !fa3.isSampleData) {
          for (var fi = 0; fi < fa3.rows.length; fi++) {
            var inv = fa3.rows[fi];
            if (!inv || ovIsSampleFa3Row_(inv, fa3.isSampleData)) continue;
            var invId = String(inv.Invoice_ID || '').trim().toUpperCase();
            if (invId && seenBillKeys[invId]) continue;
            var invAmt = ovRound2_(inv.Invoice_Amount_INR);
            if (invAmt <= 0) continue;
            var isPaidInv = String(inv.Payment_Status || '').trim().toLowerCase() === 'paid';
            var mkInv = ovExtractMonthKey_(isPaidInv ? (inv.Payment_Date || inv.Invoice_Date) : (inv.Invoice_Date || inv.Due_Date)) || 'UNDATED';
            trackMonth(mkInv);
            var fa3Item = {
              monthKey: mkInv,
              monthLabel: ovFormatMonthLabel_(mkInv),
              department: 'SUPPLY_CHAIN',
              departmentLabel: 'Supply Chain & Procurement',
              category: 'SUPPLIER_INVOICE',
              categoryLabel: 'Supplier Invoices (FA_3)',
              supplierName: String(inv.Supplier_ID || 'Supplier').trim(),
              paid: isPaidInv ? invAmt : 0,
              pending: isPaidInv ? 0 : invAmt,
              billed: invAmt,
              source: 'FA_3'
            };
            outwardItems.push(fa3Item);
            nonSampleFa3Rows.push(fa3Item);
          }
        }
      } catch (eFa3Ov) {}
    }
  }

  var costingItems = [];
  if (includeCosting) {
    // 1. Live Purchase Orders (committed PO budget by department and PO month)
    try {
      var allPos = (typeof loadAllPurchaseOrders_ === 'function') ? (loadAllPurchaseOrders_() || []) : [];
      for (var poi = 0; poi < allPos.length; poi++) {
        var po = allPos[poi];
        if (!po) continue;
        var poSt = String(po.status || '').trim().toUpperCase();
        if (poSt === 'CANCELLED' || poSt === 'REJECTED') continue;
        var poVal = ovRound2_(po.finalPayableAmount !== undefined ? po.finalPayableAmount : po.totalPoValue);
        if (poVal <= 0) continue;
        var mkPo = ovExtractMonthKey_(po.poDate || po.issuedAt || po.createdAt) || 'UNDATED';
        trackMonth(mkPo);
        var poDept = po.buyerDepartment || po.department || 'SUPPLY_CHAIN';
        costingItems.push({
          monthKey: mkPo,
          monthLabel: ovFormatMonthLabel_(mkPo),
          departmentKey: poDept,
          department: resolveDeptLabel(poDept),
          budget: poVal,
          spend: 0,
          source: 'PO'
        });
      }
    } catch (ePoOv) {}

    // 2. Live active Purchase Bills (actual invoiced spend by department and bill/finance month)
    for (var abi = 0; abi < activeBillList.length; abi++) {
      var cb = activeBillList[abi];
      var cbAmt = ovRound2_(cb.totalAmount);
      if (cbAmt <= 0) continue;
      var mkCb = ovExtractMonthKey_(cb.financeDate || cb.invoiceReceivedDate || cb.purchaseDate || cb.billDate || cb.createdAt) || 'UNDATED';
      trackMonth(mkCb);
      var cbDept = cb.department || cb.buyerDepartment || 'OTHER';
      costingItems.push({
        monthKey: mkCb,
        monthLabel: ovFormatMonthLabel_(mkCb),
        departmentKey: cbDept,
        department: resolveDeptLabel(cbDept),
        budget: 0,
        spend: cbAmt,
        source: 'BILL'
      });
    }

    // 3. Any live non-sample FA_3 invoices & non-sample FA_1 budget rows entered in Google Sheets
    for (var f3i = 0; f3i < nonSampleFa3Rows.length; f3i++) {
      var f3r = nonSampleFa3Rows[f3i];
      costingItems.push({
        monthKey: f3r.monthKey,
        monthLabel: f3r.monthLabel,
        departmentKey: f3r.department,
        department: f3r.departmentLabel,
        budget: 0,
        spend: ovRound2_(f3r.billed),
        source: 'FA_3'
      });
    }

    try {
      var fa1Ov = (typeof readSheetData_ === 'function') ? readSheetData_('FA_1_Department Budget') : null;
      if (fa1Ov && Array.isArray(fa1Ov.rows) && !fa1Ov.isSampleData) {
        for (var ci = 0; ci < fa1Ov.rows.length; ci++) {
          var cr = fa1Ov.rows[ci];
          if (!cr || !cr.Department || ovIsSampleFa1Row_(cr, fa1Ov.isSampleData)) continue;
          var mkFa1 = ovExtractMonthKey_(cr.Date || cr.Period || cr.Updated_At || '') || 'UNDATED';
          trackMonth(mkFa1);
          costingItems.push({
            monthKey: mkFa1,
            monthLabel: ovFormatMonthLabel_(mkFa1),
            departmentKey: String(cr.Department).trim(),
            department: resolveDeptLabel(cr.Department),
            budget: ovRound2_(cr.Budget_INR),
            spend: ovRound2_(cr.Actual_Spend_INR),
            source: 'FA_1'
          });
        }
      }
    } catch (eFa1Ov) {}
  }

  var yearKeys = Object.keys(yearSet).filter(function(y) { return /^\d{4}$/.test(y); }).sort().reverse();
  var monthKeys = Object.keys(monthSet).filter(function(k) { return k && k !== 'UNDATED'; }).sort().reverse();
  var months = monthKeys.map(function(mk) {
    return { key: mk, label: ovFormatMonthLabel_(mk) };
  });
  if (monthSet.UNDATED) {
    months.push({ key: 'UNDATED', label: 'Undated / General' });
  }

  return {
    enabled: true,
    scope: scope,
    allowedLenses: allowedLenses,
    years: yearKeys,
    months: months,
    inwardItems: inwardItems,
    outwardItems: outwardItems,
    costingItems: costingItems
  };
}
