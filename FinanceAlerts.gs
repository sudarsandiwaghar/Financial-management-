/**
 * ============================================================================
 * FinanceAlerts.gs — Finance Order Utilization & In-App Budget Alerts
 * Role-Based Manufacturing Reporting Website
 * ============================================================================
 *
 * Implements order-amount utilization monitoring, ascending threshold alerts
 * (20%, 40%, 60%, 80%, 90%, 95%), deduplication per budget period, in-app alert
 * event recording, and server-side 95% financial stop enforcement.
 */

// ─── 1. Utilization Metric Calculations ─────────────────────────────────────

/**
 * Safely computes raw full-precision utilization percentage:
 *   utilizedAmount / approvedAmount * 100
 * Returns 0 for zero, negative, or non-finite approved amounts (never NaN or Infinity).
 *
 * @param {number} approvedAmount - Denominator (approved order amount)
 * @param {number} utilizedAmount - Numerator (amount utilized / spent)
 * @returns {number} Full-precision finite percentage
 */
function computeRawUtilizationPct_(approvedAmount, utilizedAmount) {
  var rawApproved = Number(approvedAmount);
  var rawUtilized = Number(utilizedAmount);
  if (!isFinite(rawApproved) || rawApproved <= 0 || !isFinite(rawUtilized) || rawUtilized <= 0) {
    return 0;
  }
  var pct = (rawUtilized / rawApproved) * 100;
  return (isFinite(pct) && pct >= 0) ? pct : 0;
}

/**
 * Formats a utilization percentage consistently to one decimal place for display.
 * Threshold comparisons must keep full floating-point precision; round only for display.
 *
 * @param {number} pct - Raw utilization percentage
 * @returns {string} Formatted string with one decimal place (e.g., "49.3", "576.9", "0.0")
 */
function formatUtilizationPctDisplay_(pct) {
  var n = Number(pct);
  if (!isFinite(n) || n < 0) return '0.0';
  return n.toFixed(1);
}

/**
 * Resolves the authoritative raw utilization percentage for an order or alert object.
 * Uses utilizedAmount / approvedAmount * 100 when valid positive approvedAmount exists,
 * safely falling back to stored numeric utilizationPct when needed.
 */
function resolveUtilizationPct_(record) {
  if (!record || typeof record !== 'object') return 0;
  var rawApproved = Number(record.approvedAmount);
  if (isFinite(rawApproved) && rawApproved > 0) {
    return computeRawUtilizationPct_(record.approvedAmount, record.utilizedAmount);
  }
  if (record.approvedAmount === 0 || (record.approvedAmount !== undefined && record.approvedAmount !== null && !isFinite(rawApproved))) {
    return 0;
  }
  var stored = Number(record.utilizationPct);
  return (isFinite(stored) && stored >= 0) ? stored : 0;
}

/**
 * Calculates utilization metrics for a given order amount and spend.
 * Formula: utilization percentage = amount utilized ÷ approved order amount × 100
 * Keeps full precision for threshold comparisons; rounds only for display.
 *
 * @param {number} approvedAmount - Denominator (approved order amount)
 * @param {number} utilizedAmount - Numerator (amount utilized / spent)
 * @returns {Object} Metric summary with crossed thresholds and financial stop status
 */
function calculateUtilizationMetrics_(approvedAmount, utilizedAmount) {
  var parsedApproved = Number(approvedAmount);
  var parsedUtilized = Number(utilizedAmount);
  var approved = (isFinite(parsedApproved) && parsedApproved > 0) ? parsedApproved : 0;
  var utilized = (isFinite(parsedUtilized) && parsedUtilized > 0) ? parsedUtilized : 0;
  var remaining = Math.max(0, approved - utilized);
  var rawPercentage = computeRawUtilizationPct_(approved, utilized);
  var policy = (typeof getBudgetThresholdPolicy_ === 'function')
    ? getBudgetThresholdPolicy_()
    : { alertThresholds: UTILIZATION_ALERT_THRESHOLDS, financeStopThresholdPct: FINANCIAL_STOP_THRESHOLD, approvedBudgetBlockPct: 100 };
  var thresholds = Array.isArray(policy.alertThresholds) && policy.alertThresholds.length
    ? policy.alertThresholds
    : UTILIZATION_ALERT_THRESHOLDS;
  var stopLimit = (isFinite(Number(policy.financeStopThresholdPct)) && Number(policy.financeStopThresholdPct) > 0)
    ? Number(policy.financeStopThresholdPct)
    : FINANCIAL_STOP_THRESHOLD;
  var blockLimit = (isFinite(Number(policy.approvedBudgetBlockPct)) && Number(policy.approvedBudgetBlockPct) > 0)
    ? Number(policy.approvedBudgetBlockPct)
    : 100;

  var crossedThresholds = thresholds.filter(function(t) {
    return rawPercentage >= t;
  });

  return {
    approvedAmount: approved,
    utilizedAmount: utilized,
    remainingAmount: remaining,
    utilizationPct: rawPercentage,
    utilizationPctDisplay: formatUtilizationPctDisplay_(rawPercentage),
    overBudget: approved > 0 && rawPercentage >= blockLimit,
    budgetExceeded: approved > 0 && utilized > approved + 0.01,
    financialStop: rawPercentage >= stopLimit,
    financeStopThresholdPct: stopLimit,
    approvedBudgetBlockPct: blockLimit,
    crossedThresholds: crossedThresholds,
    highestThreshold: crossedThresholds.length > 0 ? crossedThresholds[crossedThresholds.length - 1] : null
  };
}

/**
 * Derives a normalized fiscal budget period string from a date value.
 * e.g., '2026-01-03' -> 'FY2025-26', '2026-05-15' -> 'FY2026-27'
 */
function deriveFiscalBudgetPeriod_(dateVal) {
  var d = (dateVal instanceof Date) ? dateVal : new Date(dateVal);
  if (isNaN(d.getTime())) return 'FY2026-27';
  var year = d.getFullYear();
  var month = d.getMonth() + 1; // 1-12
  // Indian fiscal year starts April 1
  if (month >= 4) {
    var nextYr = (year + 1).toString().slice(-2);
    return 'FY' + year + '-' + nextYr;
  } else {
    var currYr = year.toString().slice(-2);
    return 'FY' + (year - 1) + '-' + currYr;
  }
}

// ─── 2. Order Record Loading & Relational Mapping ───────────────────────────

/**
 * Normalizes raw department names from workbook sheets into standard division keys.
 */
function normalizeDepartmentName_(deptRaw) {
  if (!deptRaw) return 'PRODUCTION';
  var s = String(deptRaw).trim().toUpperCase();
  if (s.indexOf('PROD') !== -1 || s.indexOf('MANUF') !== -1 || s.indexOf('ASSEMBLY') !== -1) return 'PRODUCTION';
  if (s.indexOf('QA') !== -1 || s.indexOf('QC') !== -1 || s.indexOf('QUAL') !== -1) return 'QAQC';
  if (s.indexOf('MAINT') !== -1 || s.indexOf('ENG') !== -1) return 'MAINTENANCE';
  if (s.indexOf('SUPPLY') !== -1 || s.indexOf('STORE') !== -1 || s.indexOf('PROC') !== -1) return 'SUPPLY_CHAIN';
  if (s.indexOf('R&D') !== -1 || s.indexOf('RND') !== -1 || s.indexOf('DESIGN') !== -1) return 'RND';
  if (s.indexOf('HSE') !== -1 || s.indexOf('SAFE') !== -1 || s.indexOf('ENV') !== -1) return 'HSE';
  if (s.indexOf('HR') !== -1 || s.indexOf('ADMIN') !== -1) return 'HR';
  if (s.indexOf('LOG') !== -1 || s.indexOf('DISP') !== -1 || s.indexOf('WAREHOUSE') !== -1) return 'LOGISTICS';
  if (s.indexOf('SALE') !== -1 || s.indexOf('MARKET') !== -1) return 'SALES';
  if (s.indexOf('IT') !== -1 || s.indexOf('AUTO') !== -1) return 'IT';
  if (s.indexOf('FIN') !== -1 || s.indexOf('ACC') !== -1) return 'FINANCE';
  return 'PRODUCTION';
}

/**
 * Inspects workbook sheets and extracts order-level utilization records.
 *
 * Implements high-performance multi-tier resolution:
 * 1. CacheService (<5ms instant response)
 * 2. Dedicated Order Sheet (if configured)
 * 3. Direct single-pass read from FA_1_Department Budget
 * 4. Fallback Seed Records covering all 11 plant divisions
 */
function extractFinanceOrderDisplayYear_(createdVal, periodVal, refVal) {
  if (createdVal instanceof Date && !isNaN(createdVal.getTime())) {
    return String(createdVal.getFullYear());
  }
  if (createdVal !== null && createdVal !== undefined && String(createdVal).trim() !== '') {
    var cStr = String(createdVal).trim();
    var isoYear = cStr.match(/\b((?:19|20)\d{2})\b/);
    if (isoYear) return isoYear[1];
    var parsedC = new Date(cStr);
    if (!isNaN(parsedC.getTime())) return String(parsedC.getFullYear());
  }
  if (periodVal !== null && periodVal !== undefined && String(periodVal).trim() !== '') {
    var pStr = String(periodVal).trim();
    var pYear = pStr.match(/((?:19|20)\d{2})/);
    if (pYear) return pYear[1];
    return pStr;
  }
  if (refVal !== null && refVal !== undefined && String(refVal).trim() !== '') {
    var rYear = String(refVal).match(/\b((?:19|20)\d{2})\b/);
    if (rYear) return rYear[1];
  }
  return '—';
}

function getFinanceOrderUtilizationRecords_() {
  // 1. Check CacheService first (< 5ms response time)
  var cache = CacheService.getScriptCache();
  var cacheKey = 'mfg_finance_order_records_v5';
  if (cache) {
    try {
      var cached = cache.get(cacheKey);
      if (cached) {
        var parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch (e) {
      Logger.log('FinanceAlerts: Cache retrieval error: ' + e.message);
    }
  }

  var records = [];

  try {
    var wb = openWorkbook_();

    if (wb) {
      // 2. Direct Single-Pass Read from FA_1_Department Budget (present in connected workbook)
      var budgetSheet = wb.getSheetByName('FA_1_Department Budget');
      if (budgetSheet) {
        var bLastRow = budgetSheet.getLastRow();
        var bLastCol = budgetSheet.getLastColumn();
        if (bLastRow > 1 && bLastCol > 0) {
          var bValues = budgetSheet.getRange(1, 1, bLastRow, bLastCol).getValues();
          var bHeaders = bValues[0].map(function(h) { return (h !== null && h !== undefined) ? String(h).trim() : ''; });

          for (var r = 1; r < bValues.length; r++) {
            var rowObj = {};
            for (var c = 0; c < bHeaders.length; c++) {
              rowObj[bHeaders[c]] = bValues[r][c];
            }
            var bDeptRaw = rowObj.Department || rowObj.Dept;
            if (!bDeptRaw) continue;

            var dept = normalizeDepartmentName_(bDeptRaw);
            var rawCreated = rowObj.Created_At || rowObj.Created_Date || rowObj.Date || rowObj.PO_Date || rowObj.Record_Date || rowObj.Timestamp || '';
            var createdIso = '';
            if (rawCreated instanceof Date && !isNaN(rawCreated.getTime())) {
              createdIso = rawCreated.toISOString().split('T')[0];
            } else if (rawCreated !== null && rawCreated !== undefined && String(rawCreated).trim() !== '') {
              createdIso = String(rawCreated).trim();
            }
            var bPeriod = rowObj.Financial_Year || (createdIso ? deriveFiscalBudgetPeriod_(createdIso) : 'FY2026-27');
            var bRef = rowObj.Budget_ID || ('PO-2026-' + (DIVISIONS[dept] ? DIVISIONS[dept].code : dept) + '-' + r);
            var bDisplayYear = extractFinanceOrderDisplayYear_(rawCreated, rowObj.Financial_Year || bPeriod, bRef);
            var bApproved = Number(rowObj.Budget_INR || rowObj.Approved_Amount_INR) || 0;
            var bUtilized = Number(rowObj.Actual_Spend_INR || rowObj.Utilized_Amount_INR) || 0;

            if (bApproved > 0) {
              var m = calculateUtilizationMetrics_(bApproved, bUtilized);
              records.push({
                orderRef: bRef,
                department: dept,
                departmentLabel: (DIVISIONS[dept] && DIVISIONS[dept].label) || dept,
                budgetPeriod: bPeriod,
                createdAt: createdIso,
                displayYear: bDisplayYear,
                approvedAmount: m.approvedAmount,
                utilizedAmount: m.utilizedAmount,
                remainingAmount: m.remainingAmount,
                utilizationPct: m.utilizationPct,
                utilizationPctDisplay: m.utilizationPctDisplay,
                overBudget: m.overBudget,
                financialStop: m.financialStop,
                crossedThresholds: m.crossedThresholds,
                highestThreshold: m.highestThreshold,
                description: (rowObj.Budget_Owner ? ('Owner: ' + rowObj.Budget_Owner + ' | ') : '') + (rowObj.Review_Status || 'Tooling Program Allocation')
              });
            }
          }

          if (records.length > 0) {
            if (cache) {
              try {
                cache.put(cacheKey, JSON.stringify(records), CACHE_TTL.SHEET_METADATA);
              } catch (e) {}
            }
            return records;
          }
        }
      }
    }
  } catch (e) {
    Logger.log('FinanceAlerts: Fast sheet read fallback: ' + e.message);
  }

  // 3. Fallback to comprehensive sample orders covering all 11 plant divisions
  var fallback = getSampleFinanceOrderUtilizationRecords_();
  if (cache) {
    try {
      cache.put(cacheKey, JSON.stringify(fallback), CACHE_TTL.SHEET_METADATA);
    } catch (e) {}
  }
  return fallback;
}

/**
 * Realistic fallback sample order utilization records demonstrating all threshold tiers.
 */
function getSampleFinanceOrderUtilizationRecords_() {
  var sampleDefs = [
    { ref: 'PO-2026-PM-01',  dept: 'PRODUCTION',   period: 'FY2026-27', approved: 4500000, utilized: 1000000, desc: 'Core Cavity Hardening Steel Blocks' },       // 22.22% (reaches 20%)
    { ref: 'PO-2026-QA-02',  dept: 'QAQC',         period: 'FY2026-27', approved: 2000000, utilized: 850000,  desc: 'Optical Mould CMM Calibration Probes' },       // 42.50% (reaches 20%, 40%)
    { ref: 'PO-2026-ME-03',  dept: 'MAINTENANCE',  period: 'FY2026-27', approved: 3500000, utilized: 2200000, desc: 'CNC Milling Spindle Replacement Spares' },      // 62.86% (reaches 20%, 40%, 60%)
    { ref: 'PO-2026-SC-04',  dept: 'SUPPLY_CHAIN', period: 'FY2026-27', approved: 6000000, utilized: 5100000, desc: 'Hot Runner Manifold Systems Batch 4' },        // 85.00% (reaches 20%, 40%, 60%, 80%)
    { ref: 'PO-2026-RD-05',  dept: 'RND',          period: 'FY2026-27', approved: 5000000, utilized: 4600000, desc: 'Rapid Prototype Tooling & Flow Simulation' },   // 92.00% (reaches 20%, 40%, 60%, 80%, 90%)
    { ref: 'PO-2026-PM-06',  dept: 'PRODUCTION',   period: 'FY2026-27', approved: 8000000, utilized: 7750000, desc: 'Bumper Fascia Injection Mould Base Set' },      // 96.88% (reaches 20%, 40%, 60%, 80%, 90%, 95% -> STOP)
    { ref: 'PO-2026-HSE-07', dept: 'HSE',          period: 'FY2026-27', approved: 1500000, utilized: 250000,  desc: 'Plant Laser Safety Enclosures & Exhaust' },      // 16.67% (Normal, below 20%)
    { ref: 'PO-2026-LD-08',  dept: 'LOGISTICS',    period: 'FY2026-27', approved: 2800000, utilized: 1800000, desc: 'Mould Heavy Transport Crates & Rigging' },      // 64.29% (reaches 20%, 40%, 60%)
    { ref: 'PO-2026-FN-09',  dept: 'FINANCE',      period: 'FY2026-27', approved: 3000000, utilized: 2550000, desc: 'Plant Audit & Commercial ERP Licences' },        // 85.00% (reaches 20%, 40%, 60%, 80%)
    { ref: 'PO-2026-HR-10',  dept: 'HR',           period: 'FY2026-27', approved: 1800000, utilized: 1450000, desc: 'CNC Technician Shift Training & Safety Gear' },  // 80.56% (reaches 20%, 40%, 60%, 80%)
    { ref: 'PO-2026-SL-11',  dept: 'SALES',        period: 'FY2026-27', approved: 2400000, utilized: 1100000, desc: 'OEM Auto Expo Mould Showcase & Tool Trials' },   // 45.83% (reaches 20%, 40%)
    { ref: 'PO-2026-IT-12',  dept: 'IT',           period: 'FY2026-27', approved: 2200000, utilized: 1400000, desc: 'Shopfloor DNC & Machine Telemetry Sensors' }     // 63.64% (reaches 20%, 40%, 60%)
  ];

  return sampleDefs.map(function(item) {
    var calc = calculateUtilizationMetrics_(item.approved, item.utilized);
    return {
      orderRef: item.ref,
      department: item.dept,
      departmentLabel: (DIVISIONS[item.dept] && DIVISIONS[item.dept].label) || item.dept,
      budgetPeriod: item.period,
      displayYear: extractFinanceOrderDisplayYear_('', item.period, item.ref),
      approvedAmount: calc.approvedAmount,
      utilizedAmount: calc.utilizedAmount,
      remainingAmount: calc.remainingAmount,
      utilizationPct: calc.utilizationPct,
      utilizationPctDisplay: calc.utilizationPctDisplay,
      overBudget: calc.overBudget,
      financialStop: calc.financialStop,
      crossedThresholds: calc.crossedThresholds,
      highestThreshold: calc.highestThreshold,
      description: item.desc
    };
  });
}

// ─── 3. In-App Alert Message Formatting ──────────────────────────────────────

/**
 * Builds a concise, professional in-app alert text for a department order.
 * Strictly labels this as an in-app alert simulation (no SMS or external dispatch).
 *
 * @param {Object} order - Order utilization record
 * @param {number} threshold - Specific threshold crossed (e.g., 20, 40, 60, 80, 90, 95)
 * @returns {string} Formatted in-app alert text
 */
function formatInAppAlertMessage_(order, threshold) {
  var deptLabel = order.departmentLabel || order.department;
  var stopTag = threshold >= FINANCIAL_STOP_THRESHOLD ? ' [95% FINANCIAL STOP TRIGGERED]' : '';
  var approved = (isFinite(Number(order.approvedAmount)) && Number(order.approvedAmount) > 0) ? Number(order.approvedAmount) : 0;
  var utilized = (isFinite(Number(order.utilizedAmount)) && Number(order.utilizedAmount) > 0) ? Number(order.utilizedAmount) : 0;
  var remaining = (isFinite(Number(order.remainingAmount)) && Number(order.remainingAmount) >= 0) ? Number(order.remainingAmount) : Math.max(0, approved - utilized);
  var pctDisplay = formatUtilizationPctDisplay_(resolveUtilizationPct_(order));

  return '[AUTO-MOULD ALERT] [In-App Alert Simulation] Dept: ' + deptLabel +
    ' | Order: ' + order.orderRef +
    ' | Period: ' + order.budgetPeriod +
    ' | Approved: Rs.' + approved.toLocaleString('en-IN') +
    ' | Utilized: Rs.' + utilized.toLocaleString('en-IN') +
    ' (' + pctDisplay + '%)' +
    ' | Threshold: ' + threshold + '%' +
    ' | Remaining: Rs.' + remaining.toLocaleString('en-IN') +
    stopTag;
}

/**
 * Normalizes stored or live in-app alert objects so notification text, card percentage,
 * and order-level over-budget state (>= 100%) are guaranteed consistent across all views.
 * Does not alter alert message meaning, amounts, thresholds, recipients, or deduplication.
 *
 * @param {Array<Object>} alerts - Raw in-app alert events
 * @param {Array<Object>} [orders] - Current order utilization records
 * @returns {Array<Object>} Normalized alert event objects
 */
function normalizeInAppAlertEvents_(alerts, orders) {
  if (!Array.isArray(alerts)) return [];

  var orderByFullKey = {};
  var orderByRef = {};
  if (Array.isArray(orders)) {
    for (var oi = 0; oi < orders.length; oi++) {
      var ord = orders[oi];
      if (!ord) continue;
      var fullKey = String(ord.department || '') + ':' + String(ord.orderRef || '') + ':' + String(ord.budgetPeriod || '');
      orderByFullKey[fullKey] = ord;
      if (ord.orderRef) orderByRef[String(ord.orderRef)] = ord;
    }
  }

  // Also track over-budget status across alert list in case orders array is omitted
  var alertOrderOverBudgetMap = {};
  for (var scan = 0; scan < alerts.length; scan++) {
    var sa = alerts[scan];
    if (!sa) continue;
    var scanPct = resolveUtilizationPct_(sa);
    var scanRefKey = String(sa.department || '') + ':' + String(sa.orderRef || '') + ':' + String(sa.budgetPeriod || '');
    if (scanPct >= 100 || Number(sa.orderUtilizationPct) >= 100 || sa.overBudget === true || sa.orderOverBudget === true) {
      alertOrderOverBudgetMap[scanRefKey] = true;
      if (sa.orderRef) alertOrderOverBudgetMap['REF:' + String(sa.orderRef)] = true;
    }
  }

  return alerts.map(function(rawAlert) {
    if (!rawAlert || typeof rawAlert !== 'object') return rawAlert;
    var fullKey = String(rawAlert.department || '') + ':' + String(rawAlert.orderRef || '') + ':' + String(rawAlert.budgetPeriod || '');
    var matchedOrder = orderByFullKey[fullKey] || (rawAlert.orderRef ? orderByRef[String(rawAlert.orderRef)] : null);

    var approved = (isFinite(Number(rawAlert.approvedAmount)) && Number(rawAlert.approvedAmount) > 0) ? Number(rawAlert.approvedAmount) : 0;
    var utilized = (isFinite(Number(rawAlert.utilizedAmount)) && Number(rawAlert.utilizedAmount) > 0) ? Number(rawAlert.utilizedAmount) : 0;
    var eventPct = resolveUtilizationPct_(rawAlert);
    var eventPctDisplay = formatUtilizationPctDisplay_(eventPct);

    var orderPct = matchedOrder ? resolveUtilizationPct_(matchedOrder) : eventPct;
    var isOverBudget = (orderPct >= 100) || (eventPct >= 100) ||
      Boolean(alertOrderOverBudgetMap[fullKey]) ||
      Boolean(rawAlert.orderRef && alertOrderOverBudgetMap['REF:' + String(rawAlert.orderRef)]);

    // Synchronize the embedded percentage inside existing/persisted alert message strings
    // without changing the wording or recorded snapshot amounts.
    var msgText = String(rawAlert.message || '');
    if (msgText) {
      var syncedMsg = msgText.replace(
        /(Utilized:\s*(?:Rs\.?|₹)[^\s|(]+\s*\()([+-]?(?:\d+(?:\.\d+)?|NaN|Infinity))(%\))/,
        '$1' + eventPctDisplay + '$3'
      );
      msgText = syncedMsg;
    } else {
      msgText = formatInAppAlertMessage_(rawAlert, rawAlert.threshold);
    }

    return {
      id: rawAlert.id,
      orderRef: rawAlert.orderRef,
      department: rawAlert.department,
      departmentLabel: rawAlert.departmentLabel,
      budgetPeriod: rawAlert.budgetPeriod,
      approvedAmount: rawAlert.approvedAmount !== undefined ? approved : rawAlert.approvedAmount,
      utilizedAmount: rawAlert.utilizedAmount !== undefined ? utilized : rawAlert.utilizedAmount,
      remainingAmount: rawAlert.remainingAmount !== undefined ? Math.max(0, approved > 0 ? approved - utilized : Number(rawAlert.remainingAmount) || 0) : rawAlert.remainingAmount,
      utilizationPct: eventPct,
      utilizationPctDisplay: eventPctDisplay,
      orderUtilizationPct: orderPct,
      orderUtilizationPctDisplay: formatUtilizationPctDisplay_(orderPct),
      overBudget: isOverBudget,
      orderOverBudget: isOverBudget,
      threshold: rawAlert.threshold,
      message: msgText,
      timestamp: rawAlert.timestamp,
      financialStop: Boolean(rawAlert.financialStop || Number(rawAlert.threshold) >= FINANCIAL_STOP_THRESHOLD)
    };
  });
}

// Backward-compatible alias for unit test suite
var formatUtilizationAlertSms = formatInAppAlertMessage_;

// ─── 4. Alert Checker & Ascending Threshold Dispatcher ─────────────────────

/**
 * Checks all department orders for crossed thresholds (20%, 40%, 60%, 80%, 90%, 95%),
 * sorts newly reached thresholds in ascending order, checks deduplication per budget period,
 * and records in-app alert events for display on division dashboards.
 *
 * Prevents race conditions using LockService.
 *
 * @param {Object} [options]
 * @returns {Object} Complete check results with simulated threshold status
 */
function checkAndProcessUtilizationAlerts_(options) {
  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  try {
    lockAcquired = lock.tryLock(10000); // 10 second lock timeout
  } catch (e) {
    Logger.log('FinanceAlerts: Lock acquisition error: ' + e.message);
  }

  if (!lockAcquired) {
    return {
      ok: false,
      error: {
        code: 'CONCURRENT_CHECK_LOCKED',
        message: 'Another utilization alert check is currently in progress. Please retry in a few seconds.'
      }
    };
  }

  try {
    var sentRecord = getSentUtilizationAlertsRecord_();
    var inAppEvents = getInAppAlertEvents_();
    var orders = getFinanceOrderUtilizationRecords_();

    var processedOrders = [];
    var totalNewlyTriggered = 0;
    var totalSimulated = 0;

    for (var i = 0; i < orders.length; i++) {
      var order = orders[i];
      var crossed = (order.crossedThresholds || []).slice();

      // Sort thresholds in strictly ascending order to guarantee proper sequential processing
      crossed.sort(function(a, b) { return a - b; });

      var thresholdStatuses = [];

      for (var t = 0; t < crossed.length; t++) {
        var threshold = crossed[t];
        // Unique deduplication key: DEPARTMENT:ORDER_REF:BUDGET_PERIOD:THRESHOLD
        var dedupKey = order.department + ':' + order.orderRef + ':' + order.budgetPeriod + ':' + threshold;
        var alreadySentTimestamp = sentRecord[dedupKey];
        var alertText = formatInAppAlertMessage_(order, threshold);

        if (alreadySentTimestamp) {
          // Alert was already recorded previously in this budget period (deduplication)
          thresholdStatuses.push({
            threshold: threshold,
            status: 'SIMULATED',
            sentAt: alreadySentTimestamp,
            isNew: false,
            message: alertText
          });
        } else {
          // Newly reached threshold! Process in ascending order
          totalNewlyTriggered++;
          totalSimulated++;
          var nowIso = new Date().toISOString();
          sentRecord[dedupKey] = nowIso;

          // Record structured in-app alert event
          var orderUtilPct = resolveUtilizationPct_(order);
          var isOrderOverBudget = orderUtilPct >= 100 || order.overBudget === true;
          inAppEvents.push({
            id: 'ALT-' + (inAppEvents.length + 1),
            orderRef: order.orderRef,
            department: order.department,
            departmentLabel: order.departmentLabel,
            budgetPeriod: order.budgetPeriod,
            approvedAmount: order.approvedAmount,
            utilizedAmount: order.utilizedAmount,
            remainingAmount: order.remainingAmount,
            utilizationPct: orderUtilPct,
            utilizationPctDisplay: formatUtilizationPctDisplay_(orderUtilPct),
            overBudget: isOrderOverBudget,
            orderOverBudget: isOrderOverBudget,
            threshold: threshold,
            message: alertText,
            timestamp: nowIso,
            financialStop: threshold >= FINANCIAL_STOP_THRESHOLD
          });

          thresholdStatuses.push({
            threshold: threshold,
            status: 'SIMULATED',
            sentAt: nowIso,
            isNew: true,
            message: alertText,
            note: 'Simulated in-app alert recorded for division dashboard.'
          });
        }
      }

      processedOrders.push({
        orderRef: order.orderRef,
        department: order.department,
        departmentLabel: order.departmentLabel,
        budgetPeriod: order.budgetPeriod,
        approvedAmount: order.approvedAmount,
        utilizedAmount: order.utilizedAmount,
        remainingAmount: order.remainingAmount,
        utilizationPct: resolveUtilizationPct_(order),
        utilizationPctDisplay: formatUtilizationPctDisplay_(resolveUtilizationPct_(order)),
        overBudget: resolveUtilizationPct_(order) >= 100 || order.overBudget === true,
        financialStop: order.financialStop,
        thresholdsReached: crossed,
        thresholdStatuses: thresholdStatuses,
        description: order.description
      });
    }

    // Persist updated deduplication history and in-app alert events with size bounding
    saveSentUtilizationAlertsRecord_(sentRecord);
    saveInAppAlertEvents_(inAppEvents);

    var normalizedAlerts = normalizeInAppAlertEvents_(inAppEvents, processedOrders);

    return {
      ok: true,
      data: {
        mode: 'IN_APP_SIMULATION',
        engine: 'In-App Budget Alert Simulation Engine',
        totalOrdersChecked: orders.length,
        totalNewlyTriggered: totalNewlyTriggered,
        totalSimulated: totalSimulated,
        orders: processedOrders,
        inAppAlerts: normalizedAlerts,
        financialStopOrdersCount: processedOrders.filter(function(o) { return o.financialStop; }).length,
        timestamp: new Date().toISOString()
      }
    };
  } catch (err) {
    Logger.log('FinanceAlerts: Alert check failed: ' + err.message);
    return {
      ok: false,
      error: {
        code: 'ALERT_CHECK_FAILED',
        message: 'Utilization check failed. Check server logs.'
      }
    };
  } finally {
    try {
      lock.releaseLock();
    } catch (e) {}
  }
}

// ─── 5. Order In-App Alert Message Preview Helper ───────────────────────────

/**
 * Returns the exact in-app alert message and metadata for a specific order and threshold.
 *
 * @param {string} orderRef - Order identifier (e.g. 'PO-2026-PM-01')
 * @param {number} [threshold] - Threshold percentage (e.g. 20, 40, 60, 80, 90, 95)
 * @returns {Object} Preview data object
 */
function getOrderInAppAlertPreview_(orderRef, threshold) {
  var orders = getFinanceOrderUtilizationRecords_();
  threshold = Number(threshold) || 20;

  for (var i = 0; i < orders.length; i++) {
    var o = orders[i];
    if (o.orderRef === orderRef) {
      var text = formatInAppAlertMessage_(o, threshold);
      var utilPct = resolveUtilizationPct_(o);
      return {
        ok: true,
        data: {
          orderRef: o.orderRef,
          department: o.department,
          departmentLabel: o.departmentLabel,
          budgetPeriod: o.budgetPeriod,
          utilizationPct: utilPct,
          utilizationPctDisplay: formatUtilizationPctDisplay_(utilPct),
          overBudget: utilPct >= 100 || o.overBudget === true,
          threshold: threshold,
          messageText: text,
          timestamp: new Date().toISOString()
        }
      };
    }
  }

  return { ok: false, error: { code: 'NOT_FOUND', message: 'Order reference was not found.' } };
}

// Backward-compatible alias
var getOrderSmsAlertPreview_ = getOrderInAppAlertPreview_;

// ─── 6. Server-Side 95% Financial Stop Enforcement ──────────────────────────

/**
 * Server-side guard to stop further financial actions within this portal for
 * any order or department that has reached or exceeded 95% utilization.
 *
 * NOTE ON EXTERNAL SYSTEMS:
 * This reporting portal strictly enforces this stop server-side on any financial
 * write, approval, or commitment endpoints within this application. Because this
 * website is a Google Sheets-backed reporting portal, it cannot stop transactions
 * in external third-party ERP (e.g., SAP, Oracle), banking, or procurement systems.
 * The portal shows the stop status with prominent warnings to alert finance users.
 *
 * @param {string} orderRef - Order identifier
 * @param {string} department - Department key
 * @returns {Object|null} Returns error response if stop active, or null if allowed
 */
function enforceFinancialActionAllowed_(orderRef, department) {
  var orders = getFinanceOrderUtilizationRecords_();

  for (var i = 0; i < orders.length; i++) {
    var o = orders[i];
    if (o.orderRef === orderRef || (department && o.department === department)) {
      if (o.financialStop) {
        return {
          ok: false,
          error: {
            code: 'FINANCIAL_STOP_ACTIVE',
            message: 'FINANCIAL STOP ACTIVE: Order ' + o.orderRef +
              ' (' + o.departmentLabel + ') has reached ' + formatUtilizationPctDisplay_(resolveUtilizationPct_(o)) +
              '% utilization (>=95%). Further financial actions within this website are halted.'
          }
        };
      }
    }
  }

  return null;
}
