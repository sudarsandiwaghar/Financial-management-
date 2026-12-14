/**
 * ============================================================================
 * MouldCosting.gs — Automated Mould Cost Tracking, 40% Operational Budget,
 *                   PO Threshold Email Alerts & 95% Hard Stop Engine
 * ============================================================================
 *
 * Pure Google Apps Script (V8) module extending the existing Financial
 * Management Dashboard to automate Karthigeya Toolroom mould cost tracking.
 *
 * Core Invariants:
 * 1. Operational Budget = 40% of Finance/Admin Full Amount.
 * 2. Finance & Admin see BOTH Full Amount and Operational Budget.
 * 3. All other users see ONLY the Operational Budget as their 100% total;
 *    Full Amount is strictly stripped from all UI payloads, reports, exports,
 *    and alerts for non-Finance / non-Admin users.
 * 4. Cumulative PO costs are tracked against Operational Budget with email
 *    alerts at [20%, 40%, 60%, 80%, 90%, 92%, 94%] and deduplication.
 * 5. At 95% of Operational Budget, a hard stop rejects any new PO entry that
 *    would bring cumulative PO costs to >= 95%, reporting reason & remaining capacity.
 * 6. Actual costs are tracked and shown separately; never counted toward
 *    alert thresholds or the 95% hard stop.
 */

var MOULD_TX_SHEET_NAME = 'Mould_PO_Transactions';

// ─── 1. Workbook Inspection & Mould Tab Parser ──────────────────────────────

/**
 * Safely parses a numeric value from a spreadsheet cell.
 */
function parseMouldNum_(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  var s = String(val).replace(/[,₹\s]/g, '').trim();
  if (!s || s === 'NaN' || s.toUpperCase() === 'NA' || s.toUpperCase() === 'N/A') return 0;
  var n = Number(s);
  return isNaN(n) ? 0 : n;
}

/**
 * Normalizes a date cell from DD.MM.YYYY or Date object into YYYY-MM-DD (or raw string).
 */
function formatMouldDate_(val) {
  if (!val) return '';
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return '';
    return val.toISOString().split('T')[0];
  }
  var s = String(val).trim();
  var m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s);
  if (m) {
    var yr = Number(m[3]);
    // Fix common Excel typo like 2206 -> 2026 if encountered, else keep exact
    if (yr > 2100 && yr < 2300) {
      yr = 2000 + (yr % 100);
    }
    return yr + '-' + m[2] + '-' + m[1];
  }
  return s;
}

/**
 * Parses a single Karthigeya Toolroom mould worksheet 2D array into a structured mould record.
 * Recognizes the exact Excel layout:
 *   - Header block: Customer, Mould No, Mould Name, Budget, Expenses, Variation, Steel Receipt Date, T0 Trial Date
 *   - Purchase Cost table (SI.NO 1..21)
 *   - JOB WORK table (A..H)
 *   - REVISION DESCRIPTION table
 *   - ECN COST table (ECN BUDGET, ECN EXPENSE, VARIATION + rows)
 */
function parseKarthigeyaMouldSheetGrid_(values, sheetName) {
  if (!Array.isArray(values) || values.length < 7) return null;

  var mouldNo = '';
  var customer = '';
  var mouldName = '';
  var fullBudget = 0;
  var sheetExpenses = 0;
  var sheetVariation = 0;
  var steelReceiptDate = '';
  var t0TrialDate = '';
  var ecnBudget = 0;
  var ecnExpense = 0;

  var items = [];
  var revisions = [];
  var ecns = [];

  var mode = 'HEADER'; // HEADER | PURCHASE | JOB_WORK | REVISION | ECN
  var headerScanLimit = Math.min(values.length, 10);

  for (var r = 0; r < headerScanLimit; r++) {
    var row = values[r] || [];
    var c0 = String(row[0] || '').trim();
    var c3 = String(row[3] || '').trim();
    var c4 = row[4];
    var c7 = String(row[7] || '').trim();

    if (/^Customer\s*:/i.test(c0)) {
      customer = c0.replace(/^Customer\s*:/i, '').trim() || 'Unassigned';
    } else if (/^Mould\s*No\s*:/i.test(c0)) {
      mouldNo = c0.replace(/^Mould\s*No\s*:/i, '').trim();
    } else if (/^Mould\s*Name\s*:/i.test(c0)) {
      mouldName = c0.replace(/^Mould\s*Name\s*:/i, '').trim();
    }

    if (/^Budget$/i.test(c3)) {
      fullBudget = parseMouldNum_(c4);
      if (row[7]) steelReceiptDate = formatMouldDate_(row[7]);
    } else if (/^Expenses$/i.test(c3)) {
      sheetExpenses = parseMouldNum_(c4);
    } else if (/^Variation$/i.test(c3)) {
      sheetVariation = parseMouldNum_(c4);
    }

    if (/T0\s*TRIAL\s*DATE/i.test(c7) && row[8]) {
      t0TrialDate = formatMouldDate_(row[8]);
    }
  }

  if (!mouldNo && /^\d{3,6}$/.test(String(sheetName || '').trim())) {
    mouldNo = String(sheetName).trim();
  }
  if (!mouldNo) return null;

  for (var i = 0; i < values.length; i++) {
    var row = values[i] || [];
    var col0 = String(row[0] || '').trim();
    var col1 = String(row[1] || '').trim();
    var col2 = String(row[2] || '').trim();

    // Detect table header transitions
    if (/^SI\.?NO$/i.test(col0) && /^DESCRIPTION$/i.test(col1)) {
      mode = 'PURCHASE';
      continue;
    }
    if (/^JOB\s*WORK$/i.test(col1)) {
      mode = 'JOB_WORK';
      continue;
    }
    if (/^SI\.?NO$/i.test(col0) && /REVISION\s*DESCRIPTION/i.test(col1)) {
      mode = 'REVISION';
      continue;
    }
    if (/^ECN\s*COST$/i.test(col0)) {
      ecnBudget = parseMouldNum_(row[4]);
      ecnExpense = parseMouldNum_(row[7]);
      continue;
    }
    if (/^SI\.?NO$/i.test(col0) && /ECN\s*DESCRIPTION/i.test(col1)) {
      mode = 'ECN';
      continue;
    }

    if (mode === 'PURCHASE' || mode === 'JOB_WORK') {
      // Skip blank subtotal rows (where SI.NO and DESCRIPTION are both empty)
      if (!col0 && !col1) continue;
      if (/^VALUE\s+ENTERED/i.test(String(row[8] || '').trim())) continue;

      var estCost = parseMouldNum_(row[2]);
      var poNum = String(row[3] || '').trim();
      var poDate = formatMouldDate_(row[4]);
      var poCost = parseMouldNum_(row[5]);
      var actualCost = parseMouldNum_(row[6]);
      var remarks = String(row[7] || '').trim();

      if (col1 || estCost > 0 || poCost > 0 || actualCost > 0 || poNum) {
        items.push([
          mode === 'JOB_WORK' ? 'J' : 'P',
          col0,
          col1,
          estCost,
          poNum,
          poDate,
          poCost,
          actualCost,
          remarks
        ]);
      }
    } else if (mode === 'REVISION') {
      if (!col0 && !col1) continue;
      var revPoCost = parseMouldNum_(row[7]);
      var revActualCost = parseMouldNum_(row[8]);
      var revPoNum = String(row[5] || '').trim();
      if (col1 || revPoCost > 0 || revActualCost > 0 || revPoNum) {
        revisions.push({
          siNo: col0,
          revisionDescription: col1,
          reason: col2,
          department: String(row[3] || '').trim(),
          name: String(row[4] || '').trim(),
          poNumber: revPoNum,
          poDate: formatMouldDate_(row[6]),
          poCost: revPoCost,
          actualCost: revActualCost,
          sign: String(row[9] || '').trim()
        });
      }
    } else if (mode === 'ECN') {
      if (!col0 && !col1) continue;
      var ecnEst = parseMouldNum_(row[2]);
      var ecnPoNum = String(row[4] || '').trim();
      var ecnPoCost = parseMouldNum_(row[7]);
      var ecnActual = parseMouldNum_(row[8]);
      if (col1 || ecnEst > 0 || ecnPoCost > 0 || ecnActual > 0 || ecnPoNum) {
        ecns.push({
          siNo: col0,
          ecnDescription: col1,
          estimationCost: ecnEst,
          poNumber: ecnPoNum,
          poDate: formatMouldDate_(row[6]),
          poCost: ecnPoCost,
          actualCost: ecnActual,
          remarks: String(row[9] || '').trim()
        });
      }
    }
  }

  return {
    mouldNo: mouldNo,
    customer: customer || 'Unassigned',
    mouldName: mouldName || ('Mould ' + mouldNo),
    fullBudget: fullBudget,
    sheetExpenses: sheetExpenses,
    sheetVariation: sheetVariation,
    steelReceiptDate: steelReceiptDate,
    t0TrialDate: t0TrialDate,
    ecnBudget: ecnBudget,
    ecnExpense: ecnExpense,
    items: items,
    revisions: revisions,
    ecns: ecns,
    sourceSheet: sheetName || mouldNo
  };
}

/**
 * Opens the target Mould Google Sheets workbook if configured/accessible.
 */
function openMouldWorkbook_(opts) {
  opts = opts || {};
  var id = getMouldWorkbookId_();
  if (!id) return null;
  var cleanId = String(id).trim();
  if (!cleanId) return null;
  var forceRefresh = Boolean(opts.forceRefresh);
  var now = Date.now();
  if (!forceRefresh && typeof _ktplExecMouldWbMap !== 'undefined' && _ktplExecMouldWbMap[cleanId]) {
    var entry = _ktplExecMouldWbMap[cleanId];
    if (entry && entry.wb && (now - entry.ts) <= 30000) {
      return entry.wb;
    }
  }
  try {
    var wb = SpreadsheetApp.openById(cleanId);
    if (wb && typeof _ktplExecMouldWbMap !== 'undefined') {
      _ktplExecMouldWbMap[cleanId] = { wb: wb, ts: Date.now() };
    }
    return wb;
  } catch (e) {
    Logger.log('MouldCosting: Unable to open workbook "' + id + '": ' + e.message);
    return null;
  }
}

/**
 * Reads live mould tabs from the connected Google Spreadsheet (if present).
 * Falls back gracefully to MOULD_WORKBOOK_SEED when the spreadsheet only holds
 * the 56 division reporting sheets.
 */
function loadBaseMouldRecords_() {
  var cache = CacheService.getScriptCache();
  var cacheKey = 'mould_base_records_v1';
  if (cache) {
    try {
      var cached = cache.get(cacheKey);
      if (cached) {
        var parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (e) {}
  }

  var liveMoulds = [];
  var wb = openMouldWorkbook_();

  if (wb) {
    try {
      var sheets = wb.getSheets();
      for (var i = 0; i < sheets.length; i++) {
        var sh = sheets[i];
        var sName = sh.getName();
        // Check tabs named as mould numbers (e.g. "3251") or containing Karthigeya mould headers
        var looksLikeMouldTab = /^\d{3,6}$/.test(sName.trim()) || /^MOULD_/i.test(sName);
        if (!looksLikeMouldTab) {
          if (sh.getLastRow() >= 6 && sh.getLastColumn() >= 5) {
            var topCell = String(sh.getRange(1, 1).getValue() || '');
            var mouldCell = String(sh.getRange(5, 1).getValue() || '');
            if (topCell.indexOf('KARTHIGEYA') !== -1 || /^Mould\s*No\s*:/i.test(mouldCell)) {
              looksLikeMouldTab = true;
            }
          }
        }
        if (looksLikeMouldTab) {
          var lastR = sh.getLastRow();
          var lastC = Math.max(10, sh.getLastColumn());
          if (lastR >= 7) {
            var vals = sh.getRange(1, 1, lastR, lastC).getValues();
            var parsedMould = parseKarthigeyaMouldSheetGrid_(vals, sName);
            if (parsedMould) {
              parsedMould.dataSource = 'LIVE_SHEET';
              liveMoulds.push(parsedMould);
            }
          }
        }
      }
    } catch (e) {
      Logger.log('MouldCosting: Error scanning live mould tabs: ' + e.message);
    }
  }

  var result = (liveMoulds.length > 0) ? liveMoulds : MOULD_WORKBOOK_SEED.map(function(m) {
    var clone = JSON.parse(JSON.stringify(m));
    clone.dataSource = 'EXCEL_WORKBOOK_MAPPED';
    return clone;
  });

  if (cache && result.length > 0) {
    try {
      cache.put(cacheKey, JSON.stringify(result), 120);
    } catch (e) {}
  }
  return result;
}

/**
 * Reads portal-recorded PO, Actual Cost, Revision, and ECN transactions from
 * the `Mould_PO_Transactions` sheet (if present) merged with Script Properties.
 */
function loadMouldPortalTransactions_() {
  var propEntries = getMouldPoEntriesStore_();
  var byId = {};
  var merged = [];

  for (var i = 0; i < propEntries.length; i++) {
    var pe = propEntries[i];
    if (pe && pe.id && !byId[pe.id]) {
      byId[pe.id] = true;
      merged.push(pe);
    }
  }

  var wb = openMouldWorkbook_();
  if (wb) {
    try {
      var txSheet = wb.getSheetByName(MOULD_TX_SHEET_NAME);
      if (txSheet && txSheet.getLastRow() > 1) {
        var vals = txSheet.getRange(1, 1, txSheet.getLastRow(), txSheet.getLastColumn()).getValues();
        var headers = vals[0].map(function(h) { return String(h || '').trim(); });
        for (var r = 1; r < vals.length; r++) {
          var rowObj = {};
          for (var c = 0; c < headers.length; c++) {
            rowObj[headers[c]] = vals[r][c];
          }
          var txId = String(rowObj.Transaction_ID || '').trim();
          if (txId && !byId[txId]) {
            byId[txId] = true;
            merged.push({
              id: txId,
              mouldNo: String(rowObj.Mould_No || '').trim(),
              entryType: String(rowObj.Entry_Type || 'PO').trim(),
              section: String(rowObj.Section || 'PURCHASE_COST').trim(),
              description: String(rowObj.Description || '').trim(),
              reason: String(rowObj.Reason || '').trim(),
              department: String(rowObj.Department || '').trim(),
              poNumber: String(rowObj.PO_Number || '').trim(),
              poDate: formatMouldDate_(rowObj.PO_Date),
              poCost: parseMouldNum_(rowObj.PO_Cost),
              actualCost: parseMouldNum_(rowObj.Actual_Cost),
              remarks: String(rowObj.Remarks || '').trim(),
              enteredBy: String(rowObj.Entered_By || '').trim(),
              enteredAt: String(rowObj.Entered_At || '').trim()
            });
          }
        }
      }
    } catch (e) {
      Logger.log('MouldCosting: Error reading Mould_PO_Transactions sheet: ' + e.message);
    }
  }

  return merged;
}

var _mouldScriptLockDepth = 0;

function withMouldScriptLock_(fn, busyMessage) {
  if (_mouldScriptLockDepth > 0 || typeof LockService === 'undefined' || typeof LockService.getScriptLock !== 'function') {
    _mouldScriptLockDepth++;
    try {
      return fn();
    } finally {
      _mouldScriptLockDepth--;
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
    return errorResponse_('CONCURRENT_LOCKED', busyMessage || 'Another Mould Costing write is currently processing. Please retry.');
  }
  _mouldScriptLockDepth++;
  try {
    return fn();
  } finally {
    _mouldScriptLockDepth--;
    try { lock.releaseLock(); } catch (eRel) {}
  }
}

function generateMouldTxId_(prefix) {
  var rand = Math.floor(Math.random() * 1000000);
  return (prefix || 'MTX') + '-' + new Date().getTime() + '-' + String(rand);
}

/**
 * Persists a new PO / Actual / ECN transaction into Script Properties AND
 * appends to `Mould_PO_Transactions` sheet in the connected workbook if writable.
 * Fails closed when Script Properties overflow or neither store can persist.
 */
function persistMouldPortalTransaction_(tx) {
  var entries = getMouldPoEntriesStore_();
  entries.push(tx);
  var propSaved = saveMouldPoEntriesStore_(entries);
  var sheetSynced = false;
  var sheetError = '';

  var wb = openMouldWorkbook_();
  if (wb) {
    try {
      var txSheet = wb.getSheetByName(MOULD_TX_SHEET_NAME);
      if (!txSheet) {
        txSheet = wb.insertSheet(MOULD_TX_SHEET_NAME);
        txSheet.appendRow([
          'Transaction_ID', 'Mould_No', 'Entry_Type', 'Section', 'Description',
          'Reason', 'Department', 'PO_Number', 'PO_Date', 'PO_Cost',
          'Actual_Cost', 'Remarks', 'Entered_By', 'Entered_At'
        ]);
      }
      var rowVals = [
        tx.id, tx.mouldNo, tx.entryType, tx.section, tx.description,
        tx.reason || '', tx.department || '', tx.poNumber || '', tx.poDate || '',
        tx.poCost || 0, tx.actualCost || 0, tx.remarks || '',
        tx.enteredBy || '', tx.enteredAt || ''
      ];
      txSheet.appendRow(typeof sanitizeSpreadsheetCell_ === 'function' ? rowVals.map(sanitizeSpreadsheetCell_) : rowVals);
      sheetSynced = true;
    } catch (e) {
      sheetError = e.message || 'Worksheet write failed';
      Logger.log('MouldCosting: Workbook sheet append skipped/read-only (' + sheetError + '); propSaved=' + propSaved);
    }
  }

  if (!propSaved && !sheetSynced) {
    return {
      ok: false,
      propSaved: false,
      sheetSynced: false,
      sheetError: sheetError,
      error: errorResponse_('PERSISTENCE_FAILED', 'Unable to persist Mould transaction: Script Properties limit reached and worksheet is unavailable.')
    };
  }
  return {
    ok: true,
    propSaved: propSaved,
    sheetSynced: sheetSynced,
    sheetError: sheetError
  };
}

// ─── 2. Operational Budget (40%) & Threshold Calculations ───────────────────

/**
 * Computes full mould cost summary internally (before role-based sanitization).
 * Operational Budget = 40% of Full Amount.
 * Alert thresholds = [20, 40, 60, 80, 90, 92, 94]% of Operational Budget.
 * Hard Stop = 95% of Operational Budget.
 * Actual Costs are calculated separately and NEVER count toward thresholds or hard stop.
 */
function computeInternalMouldRecord_(rawMould, portalTxs) {
  var fullAmount = Math.max(0, parseMouldNum_(rawMould.fullBudget));
  var operationalBudget = Math.round(fullAmount * MOULD_OPERATIONAL_BUDGET_RATIO * 100) / 100;
  var hardStopLimit = Math.round(operationalBudget * (MOULD_HARD_STOP_THRESHOLD / 100) * 100) / 100;

  var basePurchasePoCost = 0;
  var basePurchaseActualCost = 0;
  var jobWorkPoCost = 0;
  var jobWorkActualCost = 0;
  var itemCountWithPo = 0;

  var detailedItems = [];
  var items = rawMould.items || [];
  for (var i = 0; i < items.length; i++) {
    var tuple = items[i];
    var sec = tuple[0] === 'J' ? 'JOB_WORK' : 'PURCHASE_COST';
    var estCost = parseMouldNum_(tuple[3]);
    var poCost = parseMouldNum_(tuple[6]);
    var actualCost = parseMouldNum_(tuple[7]);

    if (sec === 'JOB_WORK') {
      jobWorkPoCost += poCost;
      jobWorkActualCost += actualCost;
    } else {
      basePurchasePoCost += poCost;
      basePurchaseActualCost += actualCost;
    }
    if (poCost > 0 || String(tuple[4] || '').trim()) {
      itemCountWithPo++;
    }

    detailedItems.push({
      source: 'WORKBOOK',
      section: sec,
      siNo: tuple[1],
      description: tuple[2],
      estimationCost: estCost,
      operationalAllocation: Math.round(estCost * MOULD_OPERATIONAL_BUDGET_RATIO * 100) / 100,
      poNumber: tuple[4] || '',
      poDate: formatMouldDate_(tuple[5]),
      poCost: poCost,
      actualCost: actualCost,
      remarks: tuple[8] || ''
    });
  }

  var revisionPoCost = 0;
  var revisionActualCost = 0;
  var detailedRevisions = [];
  var revs = rawMould.revisions || [];
  for (var rv = 0; rv < revs.length; rv++) {
    var rObj = revs[rv];
    var rPo = parseMouldNum_(rObj.poCost);
    var rAct = parseMouldNum_(rObj.actualCost);
    revisionPoCost += rPo;
    revisionActualCost += rAct;
    detailedRevisions.push(JSON.parse(JSON.stringify(rObj)));
  }

  var ecnPoCost = 0;
  var ecnActualCost = 0;
  var ecnEstTotal = 0;
  var detailedEcns = [];
  var ecns = rawMould.ecns || [];
  for (var ec = 0; ec < ecns.length; ec++) {
    var eObj = ecns[ec];
    var eEst = parseMouldNum_(eObj.estimationCost);
    var ePo = parseMouldNum_(eObj.poCost);
    var eAct = parseMouldNum_(eObj.actualCost);
    ecnEstTotal += eEst;
    ecnPoCost += ePo;
    ecnActualCost += eAct;
    var clonedEcn = JSON.parse(JSON.stringify(eObj));
    clonedEcn.operationalAllocation = Math.round(eEst * MOULD_OPERATIONAL_BUDGET_RATIO * 100) / 100;
    detailedEcns.push(clonedEcn);
  }

  // Merge portal transactions for this mould
  var mouldTxs = [];
  var portalPoCost = 0;
  var portalActualCost = 0;
  for (var t = 0; t < portalTxs.length; t++) {
    var tx = portalTxs[t];
    if (String(tx.mouldNo) !== String(rawMould.mouldNo)) continue;

    var tPo = parseMouldNum_(tx.poCost);
    var tAct = parseMouldNum_(tx.actualCost);
    portalPoCost += tPo;
    portalActualCost += tAct;

    if (tx.section === 'ECN') {
      ecnPoCost += tPo;
      ecnActualCost += tAct;
      detailedEcns.push({
        source: 'PORTAL',
        siNo: tx.id,
        ecnDescription: tx.description,
        estimationCost: 0,
        operationalAllocation: 0,
        poNumber: tx.poNumber || '',
        poDate: tx.poDate || '',
        poCost: tPo,
        actualCost: tAct,
        remarks: tx.remarks || tx.reason || ''
      });
    } else if (tx.section === 'REVISION') {
      revisionPoCost += tPo;
      revisionActualCost += tAct;
      detailedRevisions.push({
        source: 'PORTAL',
        siNo: tx.id,
        revisionDescription: tx.description,
        reason: tx.reason || '',
        department: tx.department || '',
        name: tx.enteredBy || '',
        poNumber: tx.poNumber || '',
        poDate: tx.poDate || '',
        poCost: tPo,
        actualCost: tAct,
        sign: 'PORTAL'
      });
    } else {
      if (tx.section === 'JOB_WORK') {
        jobWorkPoCost += tPo;
        jobWorkActualCost += tAct;
      } else {
        basePurchasePoCost += tPo;
        basePurchaseActualCost += tAct;
      }
      detailedItems.push({
        source: 'PORTAL',
        section: tx.section || 'PURCHASE_COST',
        siNo: tx.id,
        description: tx.description,
        estimationCost: 0,
        operationalAllocation: 0,
        poNumber: tx.poNumber || '',
        poDate: tx.poDate || '',
        poCost: tPo,
        actualCost: tAct,
        remarks: tx.remarks || ''
      });
    }
    if (tPo > 0) itemCountWithPo++;
    mouldTxs.push(tx);
  }

  var cumulativePoCost = Math.round((basePurchasePoCost + jobWorkPoCost + revisionPoCost + ecnPoCost) * 100) / 100;
  var totalActualCost = Math.round((basePurchaseActualCost + jobWorkActualCost + revisionActualCost + ecnActualCost) * 100) / 100;

  var utilizationPct = operationalBudget > 0
    ? Number(((cumulativePoCost / operationalBudget) * 100).toFixed(2))
    : 0;

  var operationalVariation = Math.round((operationalBudget - cumulativePoCost) * 100) / 100;
  var remainingOperationalBudget = Math.max(0, operationalVariation);
  var remainingHardStopCapacity = Math.max(0, Math.round((hardStopLimit - cumulativePoCost) * 100) / 100);
  var hardStopActive = operationalBudget > 0 && utilizationPct >= MOULD_HARD_STOP_THRESHOLD;

  var crossedThresholds = MOULD_ALERT_THRESHOLDS.filter(function(th) {
    return utilizationPct >= th;
  });
  var highestThreshold = crossedThresholds.length > 0 ? crossedThresholds[crossedThresholds.length - 1] : null;
  var nextThreshold = null;
  for (var nt = 0; nt < MOULD_ALERT_THRESHOLDS.length; nt++) {
    if (utilizationPct < MOULD_ALERT_THRESHOLDS[nt]) {
      nextThreshold = MOULD_ALERT_THRESHOLDS[nt];
      break;
    }
  }

  var statusLabel = 'Normal';
  if (hardStopActive) {
    statusLabel = '95% Hard Stop Active';
  } else if (highestThreshold !== null) {
    statusLabel = highestThreshold + '% Threshold Crossed';
  }

  return {
    mouldNo: String(rawMould.mouldNo),
    customer: rawMould.customer || 'Unassigned',
    mouldName: rawMould.mouldName || ('Mould ' + rawMould.mouldNo),
    steelReceiptDate: rawMould.steelReceiptDate || '',
    t0TrialDate: rawMould.t0TrialDate || '',
    dataSource: rawMould.dataSource || 'EXCEL_WORKBOOK_MAPPED',

    // Finance / Admin ONLY fields (must be stripped before returning to non-Finance/Admin!)
    _fullAmount: fullAmount,
    _fullVariation: Math.round((fullAmount - cumulativePoCost) * 100) / 100,
    _fullRemaining: Math.max(0, Math.round((fullAmount - cumulativePoCost) * 100) / 100),
    _sheetExpenses: parseMouldNum_(rawMould.sheetExpenses),
    _sheetVariation: parseMouldNum_(rawMould.sheetVariation),
    _ecnBudgetFull: Math.max(parseMouldNum_(rawMould.ecnBudget), ecnEstTotal),

    // Operational Budget (100% total for non-Finance/non-Admin users)
    operationalBudget: operationalBudget,
    hardStopLimit: hardStopLimit,
    cumulativePoCost: cumulativePoCost,
    basePurchasePoCost: Math.round(basePurchasePoCost * 100) / 100,
    jobWorkPoCost: Math.round(jobWorkPoCost * 100) / 100,
    revisionPoCost: Math.round(revisionPoCost * 100) / 100,
    ecnPoCost: Math.round(ecnPoCost * 100) / 100,
    portalPoCost: Math.round(portalPoCost * 100) / 100,
    remainingOperationalBudget: remainingOperationalBudget,
    operationalVariation: operationalVariation,
    remainingHardStopCapacity: remainingHardStopCapacity,
    utilizationPct: utilizationPct,
    hardStopActive: hardStopActive,
    crossedThresholds: crossedThresholds,
    highestThreshold: highestThreshold,
    nextThreshold: nextThreshold,
    statusLabel: statusLabel,

    // Actual Costs (strictly separate; never counted toward thresholds or hard stop)
    totalActualCost: totalActualCost,
    actualVsPoVariance: Math.round((totalActualCost - cumulativePoCost) * 100) / 100,
    ecnActualCost: Math.round(ecnActualCost * 100) / 100,

    // Counts & Line Details
    poLineCount: itemCountWithPo,
    totalLineItems: detailedItems.length,
    revisionCount: detailedRevisions.length,
    ecnCount: detailedEcns.length,
    portalTxCount: mouldTxs.length,
    items: detailedItems,
    revisions: detailedRevisions,
    ecns: detailedEcns,
    portalTransactions: mouldTxs
  };
}

/**
 * Loads all internal mould records with merged portal transactions.
 */
function getAllInternalMouldRecords_() {
  var base = loadBaseMouldRecords_();
  var txs = loadMouldPortalTransactions_();
  return base.map(function(m) {
    return computeInternalMouldRecord_(m, txs);
  });
}

// ─── 3. Strict Role-Based Projection & Sanitization ─────────────────────────

/**
 * Projects an internal mould summary record according to user visibility.
 * CRITICAL SECURITY INVARIANT:
 *   When `canSeeFull` is false, NO field containing or deriving the 100%
 *   Finance/Admin full amount is included in the returned object.
 *   Operational budget is presented as `budgetAmount` (100% total).
 */
function sanitizeMouldSummaryForUser_(m, canSeeFull, alertHistory) {
  alertHistory = alertHistory || {};
  var thresholdStatuses = m.crossedThresholds.map(function(th) {
    var key = 'MOULD:' + m.mouldNo + ':' + th;
    var rec = alertHistory[key];
    return {
      threshold: th,
      alerted: !!rec,
      sentAt: rec ? rec.sentAt : null,
      emailStatus: rec ? rec.emailStatus : 'PENDING'
    };
  });

  var base = {
    mouldNo: m.mouldNo,
    customer: m.customer,
    mouldName: m.mouldName,
    steelReceiptDate: m.steelReceiptDate,
    t0TrialDate: m.t0TrialDate,
    dataSource: m.dataSource,

    // For non-Finance/non-Admin users, budgetAmount IS their 100% operational budget.
    budgetAmount: m.operationalBudget,
    operationalBudget: m.operationalBudget,
    hardStopLimit: m.hardStopLimit,
    cumulativePoCost: m.cumulativePoCost,
    basePurchasePoCost: m.basePurchasePoCost,
    jobWorkPoCost: m.jobWorkPoCost,
    revisionPoCost: m.revisionPoCost,
    ecnPoCost: m.ecnPoCost,
    remainingBudget: m.remainingOperationalBudget,
    budgetVariation: m.operationalVariation,
    remainingHardStopCapacity: m.remainingHardStopCapacity,
    utilizationPct: m.utilizationPct,
    hardStopActive: m.hardStopActive,
    crossedThresholds: m.crossedThresholds.slice(),
    thresholdStatuses: thresholdStatuses,
    highestThreshold: m.highestThreshold,
    nextThreshold: m.nextThreshold,
    statusLabel: m.statusLabel,

    // Actual costs tracked and shown separately
    totalActualCost: m.totalActualCost,
    actualVsPoVariance: m.actualVsPoVariance,
    ecnActualCost: m.ecnActualCost,

    poLineCount: m.poLineCount,
    totalLineItems: m.totalLineItems,
    revisionCount: m.revisionCount,
    ecnCount: m.ecnCount,
    portalTxCount: m.portalTxCount
  };

  // ONLY Finance & Admin receive the full amount fields
  if (canSeeFull) {
    base.canViewFullAmount = true;
    base.fullAmount = m._fullAmount;
    base.fullVariation = m._fullVariation;
    base.fullRemaining = m._fullRemaining;
    base.operationalRatioPct = Math.round(MOULD_OPERATIONAL_BUDGET_RATIO * 100);
    base.ecnBudgetFull = m._ecnBudgetFull;
  } else {
    base.canViewFullAmount = false;
  }

  return base;
}

/**
 * Projects full line-item mould details according to user visibility.
 * Strips raw `estimationCost` (whose sum equals Finance/Admin full amount) for
 * non-Finance / non-Admin users.
 */
function sanitizeMouldDetailForUser_(m, canSeeFull, alertHistory) {
  var summary = sanitizeMouldSummaryForUser_(m, canSeeFull, alertHistory);

  summary.items = (m.items || []).map(function(item) {
    var out = {
      source: item.source,
      section: item.section,
      siNo: item.siNo,
      description: item.description,
      allocatedBudget: item.operationalAllocation,
      poNumber: item.poNumber,
      poDate: item.poDate,
      poCost: item.poCost,
      actualCost: item.actualCost,
      remarks: item.remarks
    };
    if (canSeeFull) {
      out.fullEstimationCost = item.estimationCost;
    }
    return out;
  });

  summary.revisions = (m.revisions || []).map(function(rev) {
    return JSON.parse(JSON.stringify(rev));
  });

  summary.ecns = (m.ecns || []).map(function(ecn) {
    var out = {
      source: ecn.source || 'WORKBOOK',
      siNo: ecn.siNo,
      ecnDescription: ecn.ecnDescription,
      allocatedBudget: ecn.operationalAllocation || 0,
      poNumber: ecn.poNumber,
      poDate: ecn.poDate,
      poCost: ecn.poCost,
      actualCost: ecn.actualCost,
      remarks: ecn.remarks
    };
    if (canSeeFull) {
      out.fullEstimationCost = ecn.estimationCost || 0;
    }
    return out;
  });

  summary.portalTransactions = (m.portalTransactions || []).map(function(tx) {
    return JSON.parse(JSON.stringify(tx));
  });

  return summary;
}

/**
 * Sanitizes stored mould alert log entries for the requesting user.
 */
function sanitizeMouldAlertsForUser_(alerts, canSeeFull) {
  return (alerts || []).map(function(a) {
    var out = {
      id: a.id,
      mouldNo: a.mouldNo,
      mouldName: a.mouldName,
      customer: a.customer,
      threshold: a.threshold,
      thresholdsCrossed: a.thresholdsCrossed || [a.threshold],
      budgetAmount: a.operationalBudget,
      cumulativePoCost: a.cumulativePoCost,
      remainingBudget: a.remainingOperationalBudget,
      remainingHardStopCapacity: a.remainingHardStopCapacity,
      utilizationPct: a.utilizationPct,
      totalActualCost: a.totalActualCost || 0,
      poNumber: a.poNumber || '',
      emailStatus: a.emailStatus || 'RECORDED',
      timestamp: a.timestamp,
      message: a.operationalMessage || a.message || ''
    };
    if (canSeeFull) {
      out.fullAmount = a.fullAmount;
      out.financeMessage = a.financeMessage || a.message || '';
    }
    return out;
  });
}

// ─── 4. Email Alert Dispatcher & Deduplication ──────────────────────────────

/**
 * Formats an alert message strictly respecting role visibility.
 * When `includeFullAmount` is false, ONLY the operational budget (as 100% total)
 * is included — never the Finance/Admin full amount or the 40% ratio.
 */
function formatMouldThresholdAlertMessage_(m, thresholdsList, poRef, includeFullAmount) {
  var sorted = (thresholdsList || []).slice().sort(function(a, b) { return a - b; });
  var thLabel = sorted.map(function(t) { return t + '%'; }).join(', ');

  var lines = [
    'Mould Cost Threshold Alert — Mould #' + m.mouldNo + ' (' + m.mouldName + ')',
    'Customer: ' + m.customer,
    'Newly Crossed Threshold(s): ' + thLabel,
    'Triggering PO Reference: ' + (poRef || 'Workbook Baseline Evaluation'),
    '------------------------------------------------------------'
  ];

  if (includeFullAmount) {
    lines.push('Finance/Admin Full Budget: Rs.' + Number(m._fullAmount).toLocaleString('en-IN'));
    lines.push('Operational Budget (40%): Rs.' + Number(m.operationalBudget).toLocaleString('en-IN'));
  } else {
    lines.push('Approved Mould Budget (100%): Rs.' + Number(m.operationalBudget).toLocaleString('en-IN'));
  }

  lines.push('Cumulative PO Cost: Rs.' + Number(m.cumulativePoCost).toLocaleString('en-IN') + ' (' + m.utilizationPct + '%)');
  lines.push('Remaining Budget: Rs.' + Number(m.remainingOperationalBudget).toLocaleString('en-IN'));
  lines.push('Remaining Capacity Before 95% Hard Stop: Rs.' + Number(m.remainingHardStopCapacity).toLocaleString('en-IN'));
  lines.push('Actual Cost (Tracked Separately): Rs.' + Number(m.totalActualCost).toLocaleString('en-IN'));
  if (m.hardStopActive) {
    lines.push('STATUS: 95% HARD STOP ACTIVE — Further new PO entries are blocked.');
  }

  return lines.join('\n');
}

/**
 * Dispatches threshold email alerts via Google Apps Script MailApp.
 * Sends role-consistent messages:
 *   - Finance/Admin recipients receive full + operational context.
 *   - Operational recipients receive ONLY operational budget (100% total).
 * Never throws if MailApp quota is reached or unavailable in headless tests.
 */
function dispatchMouldThresholdEmails_(m, newlyCrossedThresholds, poRef, triggeredByEmail) {
  if (!newlyCrossedThresholds || newlyCrossedThresholds.length === 0) {
    return { sentCount: 0, status: 'NO_NEW_THRESHOLDS' };
  }

  if (typeof isExternalEmailsDisabled_ === 'function' && isExternalEmailsDisabled_()) {
    return { sentCount: 0, status: 'DISABLED_BY_ENVIRONMENT' };
  }

  var recipientsCfg = getMouldEmailRecipientsConfig_();
  var finRecipients = (recipientsCfg.financeAdminEmails || []).slice();
  var opRecipients = (recipientsCfg.operationalEmails || []).slice();

  // If the submitting user is operational (non-Finance/non-Admin), include them on operational notice
  if (triggeredByEmail) {
    var cleanActor = String(triggeredByEmail).toLowerCase().trim();
    if (finRecipients.indexOf(cleanActor) === -1 && opRecipients.indexOf(cleanActor) === -1) {
      opRecipients.push(cleanActor);
    }
  }

  if (typeof filterNotificationRecipients_ === 'function') {
    finRecipients = filterNotificationRecipients_(finRecipients);
    opRecipients = filterNotificationRecipients_(opRecipients);
  }

  if (finRecipients.length === 0 && opRecipients.length === 0) {
    return { sentCount: 0, status: 'BLOCKED_BY_ENVIRONMENT_POLICY' };
  }

  var sorted = newlyCrossedThresholds.slice().sort(function(a, b) { return a - b; });
  var sentCount = 0;
  var statuses = [];

  // Send one email per newly crossed threshold (reporting each threshold distinctly)
  for (var i = 0; i < sorted.length; i++) {
    var th = sorted[i];
    var subject = '[AutoMould Alert] Mould #' + m.mouldNo + ' (' + m.mouldName + ') crossed ' + th + '% PO Budget Threshold';
    var finBody = formatMouldThresholdAlertMessage_(m, [th], poRef, true);
    var opBody = formatMouldThresholdAlertMessage_(m, [th], poRef, false);

    var quotaLeft = 0;
    try {
      quotaLeft = MailApp.getRemainingDailyQuota();
    } catch (e) {
      quotaLeft = 0;
    }

    if (quotaLeft <= 0) {
      statuses.push('LOGGED_QUOTA_UNAVAILABLE');
      continue;
    }

    try {
      if (finRecipients.length > 0) {
        MailApp.sendEmail({
          to: finRecipients.join(','),
          subject: subject,
          body: finBody
        });
        sentCount++;
      }
      if (opRecipients.length > 0 && MailApp.getRemainingDailyQuota() > 0) {
        MailApp.sendEmail({
          to: opRecipients.join(','),
          subject: subject,
          body: opBody
        });
        sentCount++;
      }
      statuses.push('EMAIL_SENT');
    } catch (e) {
      Logger.log('MouldCosting: MailApp.sendEmail warning for Mould ' + m.mouldNo + ' @ ' + th + '%: ' + e.message);
      statuses.push('EMAIL_DEFERRED:' + e.message);
    }
  }

  var finalStatus = statuses.indexOf('EMAIL_SENT') !== -1 ? 'EMAIL_SENT' : (statuses[0] || 'RECORDED');
  return { sentCount: sentCount, status: finalStatus };
}

/**
 * Evaluates newly crossed thresholds for a mould, updates deduplication history,
 * records in-app alerts, and dispatches email alerts.
 */
function processNewlyCrossedMouldThresholds_(m, poRef, triggeredByEmail, options) {
  options = options || {};
  var history = getMouldAlertHistory_();
  var inAppAlerts = getMouldInAppAlerts_();

  var newlyCrossed = [];
  var crossed = (m.crossedThresholds || []).slice().sort(function(a, b) { return a - b; });

  for (var i = 0; i < crossed.length; i++) {
    var th = crossed[i];
    var dedupKey = 'MOULD:' + m.mouldNo + ':' + th;
    if (!history[dedupKey]) {
      newlyCrossed.push(th);
    }
  }

  if (newlyCrossed.length === 0) {
    return { newlyCrossed: [], emailResult: { sentCount: 0, status: 'ALREADY_ALERTED' } };
  }

  var emailResult = options.skipEmail
    ? { sentCount: 0, status: 'LOGGED_DRY_RUN' }
    : dispatchMouldThresholdEmails_(m, newlyCrossed, poRef, triggeredByEmail);

  var nowIso = new Date().toISOString();
  for (var j = 0; j < newlyCrossed.length; j++) {
    var thVal = newlyCrossed[j];
    var dKey = 'MOULD:' + m.mouldNo + ':' + thVal;
    history[dKey] = {
      sentAt: nowIso,
      poNumber: poRef || 'BASELINE',
      emailStatus: emailResult.status
    };

    var opMsg = formatMouldThresholdAlertMessage_(m, [thVal], poRef, false);
    var finMsg = formatMouldThresholdAlertMessage_(m, [thVal], poRef, true);

    inAppAlerts.push({
      id: 'MA-' + new Date().getTime() + '-' + j,
      mouldNo: m.mouldNo,
      mouldName: m.mouldName,
      customer: m.customer,
      threshold: thVal,
      thresholdsCrossed: [thVal],
      fullAmount: m._fullAmount,
      operationalBudget: m.operationalBudget,
      cumulativePoCost: m.cumulativePoCost,
      remainingOperationalBudget: m.remainingOperationalBudget,
      remainingHardStopCapacity: m.remainingHardStopCapacity,
      utilizationPct: m.utilizationPct,
      totalActualCost: m.totalActualCost,
      poNumber: poRef || 'BASELINE',
      emailStatus: emailResult.status,
      timestamp: nowIso,
      operationalMessage: opMsg,
      financeMessage: finMsg
    });
  }

  saveMouldAlertHistory_(history);
  saveMouldInAppAlerts_(inAppAlerts);

  return {
    newlyCrossed: newlyCrossed,
    emailResult: emailResult
  };
}

// ─── 5. Public Service Operations (Dashboard, PO Entry, Hard Stop, Export) ──

/**
 * Builds the complete role-sanitized Mould Costing Dashboard payload.
 */
function getMouldCostDashboardData_(userProfile, filters) {
  var authErr = (typeof enforceMouldCostingAccess_ === 'function') ? enforceMouldCostingAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  filters = filters || {};
  var canSeeFull = canViewFullMouldAmount_(userProfile);
  var allMoulds = getAllInternalMouldRecords_();
  var history = getMouldAlertHistory_();
  var rawAlerts = getMouldInAppAlerts_();

  var totalFullBudget = 0;
  var totalOperationalBudget = 0;
  var totalCumulativePoCost = 0;
  var totalActualCost = 0;
  var totalRemainingOperational = 0;
  var hardStoppedCount = 0;
  var alertActiveCount = 0;
  var normalCount = 0;

  var sanitizedMoulds = [];
  var search = String(filters.search || '').trim().toLowerCase();
  var statusFilter = String(filters.status || 'ALL').trim().toUpperCase();

  for (var i = 0; i < allMoulds.length; i++) {
    var m = allMoulds[i];
    totalFullBudget += m._fullAmount;
    totalOperationalBudget += m.operationalBudget;
    totalCumulativePoCost += m.cumulativePoCost;
    totalActualCost += m.totalActualCost;
    totalRemainingOperational += m.remainingOperationalBudget;

    if (m.hardStopActive) {
      hardStoppedCount++;
    } else if (m.crossedThresholds.length > 0) {
      alertActiveCount++;
    } else {
      normalCount++;
    }

    if (search) {
      var hay = (m.mouldNo + ' ' + m.mouldName + ' ' + m.customer).toLowerCase();
      if (hay.indexOf(search) === -1) continue;
    }

    if (statusFilter === 'HARD_STOP' && !m.hardStopActive) continue;
    if (statusFilter === 'ALERT_ACTIVE' && (m.hardStopActive || m.crossedThresholds.length === 0)) continue;
    if (statusFilter === 'NORMAL' && (m.hardStopActive || m.crossedThresholds.length > 0)) continue;
    if (statusFilter === 'HAS_ECN' && (m.ecnCount === 0 && m.revisionCount === 0)) continue;

    sanitizedMoulds.push(sanitizeMouldSummaryForUser_(m, canSeeFull, history));
  }

  var overallPct = totalOperationalBudget > 0
    ? Number(((totalCumulativePoCost / totalOperationalBudget) * 100).toFixed(2))
    : 0;

  var summary = {
    totalMoulds: allMoulds.length,
    filteredCount: sanitizedMoulds.length,
    operationalBudgetTotal: Math.round(totalOperationalBudget * 100) / 100,
    budgetTotal: Math.round(totalOperationalBudget * 100) / 100,
    cumulativePoCostTotal: Math.round(totalCumulativePoCost * 100) / 100,
    remainingOperationalTotal: Math.round(totalRemainingOperational * 100) / 100,
    totalActualCost: Math.round(totalActualCost * 100) / 100,
    overallUtilizationPct: overallPct,
    hardStoppedCount: hardStoppedCount,
    alertActiveCount: alertActiveCount,
    normalCount: normalCount,
    thresholdsDefined: MOULD_ALERT_THRESHOLDS,
    hardStopThreshold: MOULD_HARD_STOP_THRESHOLD,
    canViewFullAmount: canSeeFull,
    isFinanceOrAdmin: canSeeFull
  };

  if (canSeeFull) {
    summary.fullBudgetTotal = Math.round(totalFullBudget * 100) / 100;
    summary.fullVariationTotal = Math.round((totalFullBudget - totalCumulativePoCost) * 100) / 100;
    summary.operationalRatioPct = Math.round(MOULD_OPERATIONAL_BUDGET_RATIO * 100);
  }

  var sanitizedAlerts = sanitizeMouldAlertsForUser_(rawAlerts, canSeeFull);
  sanitizedAlerts.sort(function(a, b) {
    return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
  });

  if (canSeeFull && typeof recordSecurityEvent_ === 'function') {
    recordSecurityEvent_({
      category: 'DATA_ACCESS',
      eventType: 'FINANCE_INTERNAL_BUDGET_READ',
      severity: 'INFO',
      outcome: 'SUCCESS',
      actor: userProfile.email,
      actorKnown: true,
      actorRole: userProfile.role,
      division: userProfile.division || '',
      targetEntity: 'MOULD_COSTING_DASHBOARD',
      summary: 'Finance/Admin read full-budget Mould Costing dashboard (' + sanitizedMoulds.length + ' moulds).',
      meta: { mouldCount: sanitizedMoulds.length }
    });
  }

  return {
    ok: true,
    data: {
      summary: summary,
      moulds: sanitizedMoulds,
      alerts: sanitizedAlerts
    }
  };
}

/**
 * Returns role-sanitized detail view for a single mould.
 */
function getMouldDetailForUser_(userProfile, mouldNo) {
  var authErr = (typeof enforceMouldCostingAccess_ === 'function') ? enforceMouldCostingAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  if (!mouldNo) {
    return errorResponse_('INVALID_INPUT', 'Mould number is required.');
  }

  var canSeeFull = canViewFullMouldAmount_(userProfile);
  var allMoulds = getAllInternalMouldRecords_();
  var history = getMouldAlertHistory_();
  var target = null;

  for (var i = 0; i < allMoulds.length; i++) {
    if (String(allMoulds[i].mouldNo) === String(mouldNo).trim()) {
      target = allMoulds[i];
      break;
    }
  }

  if (!target) {
    return errorResponse_('MOULD_NOT_FOUND', 'Mould #' + mouldNo + ' was not found.');
  }

  if (canSeeFull && typeof recordSecurityEvent_ === 'function') {
    recordSecurityEvent_({
      category: 'DATA_ACCESS',
      eventType: 'FINANCE_INTERNAL_BUDGET_READ',
      severity: 'INFO',
      outcome: 'SUCCESS',
      actor: userProfile.email,
      actorKnown: true,
      actorRole: userProfile.role,
      division: userProfile.division || '',
      targetEntity: 'MOULD_DETAIL',
      resourceId: target.mouldNo,
      summary: 'Finance/Admin viewed full-budget detail for mould ' + target.mouldNo + '.'
    });
  }

  return {
    ok: true,
    data: sanitizeMouldDetailForUser_(target, canSeeFull, history)
  };
}

/**
 * Adds a new PO entry (Purchase Cost, Job Work, Revision, or ECN) for a mould.
 * Enforces the 95% hard stop against the 40% operational budget server-side.
 * Actual costs passed here are stored separately and NOT counted toward thresholds or hard stop.
 */
function addMouldPoEntryForUser_(userProfile, payload, options) {
  var authErr = (typeof enforceMouldCostingWriteAccess_ === 'function')
    ? enforceMouldCostingWriteAccess_(userProfile)
    : enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canViewFullMouldAmount_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Finance or Admin users can record Mould PO entries.');
  }

  if (!payload || typeof payload !== 'object') {
    return errorResponse_('INVALID_INPUT', 'PO entry payload is required.');
  }
  if (payload.enteredBy && String(payload.enteredBy).trim().toLowerCase() !== String(userProfile.email || '').trim().toLowerCase()) {
    return errorResponse_('PAYLOAD_TAMPERING_DETECTED', 'Entered-by identity cannot be spoofed in PO entry payload.');
  }

  var mouldNo = String(payload.mouldNo || '').trim();
  var description = String(payload.description || '').trim();
  var poNumber = String(payload.poNumber || '').trim();
  var poDate = formatMouldDate_(payload.poDate) || new Date().toISOString().split('T')[0];
  var section = String(payload.section || 'PURCHASE_COST').trim().toUpperCase();
  var rawPoCostNum = Number(String(payload.poCost === undefined || payload.poCost === null ? '' : payload.poCost).replace(/[,₹\s]/g, ''));
  if (payload.poCost === undefined || payload.poCost === null || String(payload.poCost).trim() === '' || !isFinite(rawPoCostNum)) {
    return errorResponse_('INVALID_INPUT', 'PO cost must be a valid finite number.');
  }
  if (payload.actualCost !== undefined && payload.actualCost !== null && String(payload.actualCost).trim() !== '') {
    var rawActCostNum = Number(String(payload.actualCost).replace(/[,₹\s]/g, ''));
    if (!isFinite(rawActCostNum)) {
      return errorResponse_('INVALID_INPUT', 'Actual cost must be a valid finite number.');
    }
  }
  var poCost = Math.round(parseMouldNum_(payload.poCost) * 100) / 100;
  var actualCost = Math.round(parseMouldNum_(payload.actualCost) * 100) / 100;
  var remarks = String(payload.remarks || '').trim();
  var reason = String(payload.reason || '').trim();

  if (!mouldNo) return errorResponse_('INVALID_INPUT', 'Mould number is required.');
  if (!description) return errorResponse_('INVALID_INPUT', 'Line item / PO description is required.');
  if (!poNumber) return errorResponse_('INVALID_INPUT', 'PO number is required.');
  if (typeof validateFreeTextFields_ === 'function') {
    var mouldPoTxtErr = validateFreeTextFields_([
      [mouldNo, 'Mould number', 60, false],
      [poNumber, 'PO number', 80, false],
      [description, 'PO description', 500, true],
      [reason, 'Reason', 500, true],
      [remarks, 'Remarks', 1000, true]
    ]);
    if (mouldPoTxtErr) return mouldPoTxtErr;
  }
  if (poCost <= 0) return errorResponse_('INVALID_INPUT', 'PO cost must be greater than zero.');
  if (actualCost < 0) return errorResponse_('INVALID_INPUT', 'Actual cost cannot be negative.');

  if (['PURCHASE_COST', 'JOB_WORK', 'REVISION', 'ECN'].indexOf(section) === -1) {
    section = 'PURCHASE_COST';
  }

  var lock = LockService.getScriptLock();
  var locked = false;
  try {
    locked = lock.tryLock(10000);
  } catch (e) {}

  if (!locked) {
    return errorResponse_('CONCURRENT_LOCKED', 'Another PO submission is currently processing. Please retry.');
  }

  try {
    var allMoulds = getAllInternalMouldRecords_();
    var target = null;
    for (var i = 0; i < allMoulds.length; i++) {
      if (allMoulds[i].mouldNo === mouldNo) {
        target = allMoulds[i];
        break;
      }
    }
    if (!target) {
      return errorResponse_('MOULD_NOT_FOUND', 'Mould #' + mouldNo + ' not found.');
    }

    var existingTxsForDup = loadMouldPortalTransactions_();
    var normPoNum = poNumber.toUpperCase();
    if (!(options && options.allowDuplicatePoNumber)) {
      for (var dIdx = 0; dIdx < existingTxsForDup.length; dIdx++) {
        var dTx = existingTxsForDup[dIdx];
        if (!dTx) continue;
        if (String(dTx.mouldNo || '').trim() === mouldNo &&
            String(dTx.entryType || 'PO').trim().toUpperCase() === 'PO' &&
            String(dTx.poNumber || '').trim().toUpperCase() === normPoNum) {
          return errorResponse_('DUPLICATE_PO', 'PO #' + poNumber + ' has already been recorded for Mould #' + mouldNo + '.');
        }
      }
    }

    var operationalBudget = target.operationalBudget;
    var hardStopLimit = target.hardStopLimit;
    var currentPoCost = target.cumulativePoCost;
    var projectedPoCost = Math.round((currentPoCost + poCost) * 100) / 100;
    var projectedPct = operationalBudget > 0
      ? Number(((projectedPoCost / operationalBudget) * 100).toFixed(2))
      : 100;

    // 95% HARD STOP ENFORCEMENT (Strictly ignores actualCost!)
    if (operationalBudget <= 0 || projectedPct >= MOULD_HARD_STOP_THRESHOLD || projectedPoCost >= hardStopLimit) {
      var remainingBeforeStop = Math.max(0, Math.round((hardStopLimit - currentPoCost) * 100) / 100);
      var remainingOpBudget = Math.max(0, Math.round((operationalBudget - currentPoCost) * 100) / 100);

      var rejectMsg = 'HARD STOP ENFORCED (95% Limit): PO #' + poNumber + ' (Rs.' +
        poCost.toLocaleString('en-IN') + ') for Mould #' + mouldNo + ' (' + target.mouldName + ') is rejected because it would bring cumulative PO costs to Rs.' +
        projectedPoCost.toLocaleString('en-IN') + ' (' + projectedPct + '% of the Rs.' +
        operationalBudget.toLocaleString('en-IN') + ' budget), reaching or exceeding the 95% hard stop limit (Rs.' +
        hardStopLimit.toLocaleString('en-IN') + '). Remaining capacity before 95% stop: Rs.' +
        remainingBeforeStop.toLocaleString('en-IN') + ' (Remaining total budget: Rs.' +
        remainingOpBudget.toLocaleString('en-IN') + ').';

      return {
        ok: false,
        error: {
          code: 'MOULD_HARD_STOP_95',
          message: rejectMsg,
          details: {
            mouldNo: mouldNo,
            mouldName: target.mouldName,
            budgetAmount: operationalBudget,
            hardStopLimit: hardStopLimit,
            currentPoCost: currentPoCost,
            requestedPoCost: poCost,
            projectedPoCost: projectedPoCost,
            projectedPct: projectedPct,
            remainingHardStopCapacity: remainingBeforeStop,
            remainingBudget: remainingOpBudget
          }
        }
      };
    }

    var tx = {
      id: generateMouldTxId_('PO'),
      mouldNo: mouldNo,
      entryType: 'PO',
      section: section,
      description: description,
      reason: reason,
      department: userProfile.division || userProfile.role || 'FINANCE',
      poNumber: poNumber,
      poDate: poDate,
      poCost: poCost,
      actualCost: actualCost,
      remarks: remarks,
      enteredBy: userProfile.email,
      enteredAt: new Date().toISOString()
    };

    var persistRes = persistMouldPortalTransaction_(tx);
    if (persistRes && persistRes.ok === false) {
      return persistRes.error;
    }

    // Recompute updated mould record
    var updatedBase = loadBaseMouldRecords_().filter(function(b) { return String(b.mouldNo) === mouldNo; })[0];
    var updatedTxs = loadMouldPortalTransactions_();
    var updatedMould = computeInternalMouldRecord_(updatedBase, updatedTxs);

    // Evaluate newly crossed thresholds [20, 40, 60, 80, 90, 92, 94] and send emails
    var alertResult = processNewlyCrossedMouldThresholds_(updatedMould, poNumber, userProfile.email, options);

    var canSeeFull = canViewFullMouldAmount_(userProfile);
    var history = getMouldAlertHistory_();
    if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['PROJ', 'OVERVIEW']);

    return {
      ok: true,
      data: {
        mould: sanitizeMouldSummaryForUser_(updatedMould, canSeeFull, history),
        transaction: tx,
        newlyCrossedThresholds: alertResult.newlyCrossed,
        emailStatus: alertResult.emailResult.status,
        emailsSentCount: alertResult.emailResult.sentCount
      },
      message: 'PO #' + poNumber + ' recorded for Mould #' + mouldNo + '.' +
        (alertResult.newlyCrossed.length > 0
          ? ' Newly crossed threshold(s): ' + alertResult.newlyCrossed.join('%, ') + '%.'
          : '')
    };
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

/**
 * Records a standalone Actual Cost or ECN/Revision metadata entry (PO Cost = 0).
 * Actual costs NEVER trigger threshold alerts or the 95% hard stop.
 */
function addMouldActualCostEntryForUser_(userProfile, payload) {
  var authErr = (typeof enforceMouldCostingWriteAccess_ === 'function')
    ? enforceMouldCostingWriteAccess_(userProfile)
    : enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canViewFullMouldAmount_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Finance or Admin users can record Mould actual cost entries.');
  }

  if (!payload || typeof payload !== 'object') {
    return errorResponse_('INVALID_INPUT', 'Entry payload is required.');
  }
  if (payload.enteredBy && String(payload.enteredBy).trim().toLowerCase() !== String(userProfile.email || '').trim().toLowerCase()) {
    return errorResponse_('PAYLOAD_TAMPERING_DETECTED', 'Entered-by identity cannot be spoofed in actual cost entry payload.');
  }

  var mouldNo = String(payload.mouldNo || '').trim();
  var description = String(payload.description || '').trim();
  var section = String(payload.section || 'PURCHASE_COST').trim().toUpperCase();
  var rawActEntryNum = Number(String(payload.actualCost === undefined || payload.actualCost === null ? '' : payload.actualCost).replace(/[,₹\s]/g, ''));
  if (payload.actualCost === undefined || payload.actualCost === null || String(payload.actualCost).trim() === '' || !isFinite(rawActEntryNum)) {
    return errorResponse_('INVALID_INPUT', 'Actual cost must be a valid finite number.');
  }
  var actualCost = Math.round(parseMouldNum_(payload.actualCost) * 100) / 100;
  var poNumber = String(payload.poNumber || '').trim();
  var poDate = formatMouldDate_(payload.poDate) || new Date().toISOString().split('T')[0];
  var remarks = String(payload.remarks || '').trim();

  if (!mouldNo) return errorResponse_('INVALID_INPUT', 'Mould number is required.');
  if (!description) return errorResponse_('INVALID_INPUT', 'Description is required.');
  if (typeof validateFreeTextFields_ === 'function') {
    var mouldActTxtErr = validateFreeTextFields_([
      [mouldNo, 'Mould number', 60, false],
      [poNumber, 'PO number', 80, false],
      [description, 'Description', 500, true],
      [payload.reason, 'Reason', 500, true],
      [remarks, 'Remarks', 1000, true]
    ]);
    if (mouldActTxtErr) return mouldActTxtErr;
  }
  if (actualCost <= 0) return errorResponse_('INVALID_INPUT', 'Actual cost must be greater than zero.');

  return withMouldScriptLock_(function() {
    var allMoulds = getAllInternalMouldRecords_();
    var exists = allMoulds.some(function(m) { return m.mouldNo === mouldNo; });
    if (!exists) return errorResponse_('MOULD_NOT_FOUND', 'Mould #' + mouldNo + ' not found.');

    var tx = {
      id: generateMouldTxId_('ACT'),
      mouldNo: mouldNo,
      entryType: 'ACTUAL_COST',
      section: section,
      description: description,
      reason: String(payload.reason || '').trim(),
      department: userProfile.division || userProfile.role || 'FINANCE',
      poNumber: poNumber,
      poDate: poDate,
      poCost: 0,
      actualCost: actualCost,
      remarks: remarks,
      enteredBy: userProfile.email,
      enteredAt: new Date().toISOString()
    };

    var persistRes = persistMouldPortalTransaction_(tx);
    if (persistRes && persistRes.ok === false) {
      return persistRes.error;
    }

    var updatedBase = loadBaseMouldRecords_().filter(function(b) { return String(b.mouldNo) === mouldNo; })[0];
    var updatedTxs = loadMouldPortalTransactions_();
    var updatedMould = computeInternalMouldRecord_(updatedBase, updatedTxs);
    var canSeeFull = canViewFullMouldAmount_(userProfile);
    var history = getMouldAlertHistory_();
    if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['PROJ', 'OVERVIEW']);

    return {
      ok: true,
      data: {
        mould: sanitizeMouldSummaryForUser_(updatedMould, canSeeFull, history),
        transaction: tx,
        persistenceWarning: (persistRes && persistRes.sheetError) ? 'Sheet backup mirror could not be updated automatically; saved to Script Properties.' : ''
      },
      message: 'Actual cost Rs.' + actualCost.toLocaleString('en-IN') + ' recorded separately for Mould #' + mouldNo + ' (does not affect PO thresholds or hard stop).'
    };
  }, 'Another Mould actual cost submission is currently processing. Please retry.');
}

function clearMouldAlertHistoryForUser_(userProfile) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canViewFullMouldAmount_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Finance or Admin users can reset mould alert history.');
  }
  return withMouldScriptLock_(function() {
    var okHist = saveMouldAlertHistory_({});
    var okFeed = saveMouldInAppAlerts_([]);
    if (!okHist || !okFeed) {
      return errorResponse_('PERSISTENCE_FAILED', 'Unable to clear mould alert history in Script Properties.');
    }
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'ALERT_HISTORY_CLEARED',
        severity: 'WARN',
        outcome: 'SUCCESS',
        actor: userProfile.email,
        actorKnown: true,
        actorRole: userProfile.role,
        division: userProfile.division || '',
        targetEntity: 'MOULD_ALERTS',
        summary: 'Cleared mould threshold alert history.'
      });
    }
    return {
      ok: true,
      message: 'Mould threshold alert history cleared.'
    };
  }, 'Another Mould alert operation is currently processing. Please retry.');
}

/**
 * Evaluates all moulds against [20, 40, 60, 80, 90, 92, 94] and sends
 * deduplicated email alerts for newly crossed thresholds.
 * Restricted to Finance & Admin users.
 */
function runAllMouldThresholdChecksForUser_(userProfile, options) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canViewFullMouldAmount_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Finance or Admin users can run batch mould threshold email checks.');
  }

  options = options || {};
  var lock = LockService.getScriptLock();
  var locked = false;
  try {
    locked = lock.tryLock(10000);
  } catch (e) {}

  if (!locked) {
    return errorResponse_('CONCURRENT_LOCKED', 'Batch mould threshold check already running.');
  }

  try {
    var allMoulds = getAllInternalMouldRecords_();
    var totalNewlyTriggered = 0;
    var mouldsAlerted = [];
    var emailsSent = 0;

    for (var i = 0; i < allMoulds.length; i++) {
      var m = allMoulds[i];
      if (m.crossedThresholds.length === 0) continue;

      var res = processNewlyCrossedMouldThresholds_(m, 'WORKBOOK_SYNC', userProfile.email, options);
      if (res.newlyCrossed.length > 0) {
        totalNewlyTriggered += res.newlyCrossed.length;
        emailsSent += res.emailResult.sentCount || 0;
        mouldsAlerted.push({
          mouldNo: m.mouldNo,
          mouldName: m.mouldName,
          newlyCrossed: res.newlyCrossed,
          emailStatus: res.emailResult.status
        });
      }
    }

    return {
      ok: true,
      data: {
        mouldsChecked: allMoulds.length,
        totalNewlyTriggered: totalNewlyTriggered,
        emailsSent: emailsSent,
        mouldsAlerted: mouldsAlerted
      },
      message: 'Evaluated ' + allMoulds.length + ' moulds. ' + totalNewlyTriggered + ' new threshold alert(s) recorded.'
    };
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

/**
 * Generates a role-sanitized CSV export of mould cost reports.
 * Non-Finance / non-Admin exports NEVER contain the Finance/Admin full amount.
 */
function buildMouldCostCsvForUser_(userProfile, mouldNo) {
  var authErr = (typeof enforceMouldCostingAccess_ === 'function') ? enforceMouldCostingAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  var canSeeFull = canViewFullMouldAmount_(userProfile);
  var allMoulds = getAllInternalMouldRecords_();
  var history = getMouldAlertHistory_();

  var csvEscape = (typeof escapeCsvCell_ === 'function')
    ? escapeCsvCell_
    : function(v) {
        var s = String(v === null || v === undefined ? '' : v);
        if (/^[\s]*[=+\-@\t\r]/.test(s)) s = "'" + s;
        if (s.indexOf(',') !== -1 || s.indexOf('"') !== -1 || s.indexOf('\n') !== -1 || s.indexOf('\r') !== -1) {
          return '"' + s.replace(/"/g, '""') + '"';
        }
        return s;
      };

  var lines = [];

  if (mouldNo) {
    var target = null;
    for (var i = 0; i < allMoulds.length; i++) {
      if (allMoulds[i].mouldNo === String(mouldNo).trim()) {
        target = allMoulds[i];
        break;
      }
    }
    if (!target) return errorResponse_('MOULD_NOT_FOUND', 'Mould #' + mouldNo + ' not found.');

    var detail = sanitizeMouldDetailForUser_(target, canSeeFull, history);
    var headers = ['Mould No', 'Customer', 'Mould Name', 'Section', 'SI.NO', 'Description'];
    if (canSeeFull) headers.push('Finance/Admin Estimation (INR)');
    headers = headers.concat(['Budget Allocation (INR)', 'PO #', 'PO Date', 'PO Cost (INR)', 'Actual Cost (INR)', 'Remarks']);
    lines.push(headers.map(csvEscape).join(','));

    for (var j = 0; j < detail.items.length; j++) {
      var it = detail.items[j];
      var row = [detail.mouldNo, detail.customer, detail.mouldName, it.section, it.siNo, it.description];
      if (canSeeFull) row.push(it.fullEstimationCost);
      row = row.concat([it.allocatedBudget, it.poNumber, it.poDate, it.poCost, it.actualCost, it.remarks]);
      lines.push(row.map(csvEscape).join(','));
    }

    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'EXPORT',
        eventType: 'FINANCIAL_CSV_EXPORT',
        severity: canSeeFull ? 'HIGH' : 'INFO',
        outcome: 'SUCCESS',
        actor: userProfile.email,
        actorKnown: true,
        actorRole: userProfile.role,
        division: userProfile.division || '',
        targetEntity: 'MOULD_COSTING_CSV',
        resourceId: detail.mouldNo,
        summary: 'Exported mould CSV (' + (canSeeFull ? 'FINANCE_INTERNAL' : 'OPERATIONAL_REDACTED') + ') for ' + detail.mouldNo + '.',
        meta: { exportMode: canSeeFull ? 'FINANCE_INTERNAL' : 'OPERATIONAL_REDACTED', rowCount: lines.length - 1 }
      });
    }

    return {
      ok: true,
      data: {
        filename: 'mould_' + detail.mouldNo + '_cost_report.csv',
        csv: lines.join('\n')
      }
    };
  }

  var summaryHeaders = ['Mould No', 'Customer', 'Mould Name'];
  if (canSeeFull) summaryHeaders.push('Finance/Admin Full Budget (INR)');
  summaryHeaders = summaryHeaders.concat([
    'Budget (INR)', 'Cumulative PO Cost (INR)', 'Remaining Budget (INR)',
    'PO Utilization %', 'Remaining Capacity Before 95% Stop (INR)',
    'Thresholds Crossed', 'Hard Stop Status', 'Actual Cost Separate (INR)',
    'ECN PO Cost (INR)', 'ECN Count', 'Revision Count'
  ]);
  lines.push(summaryHeaders.map(csvEscape).join(','));

  for (var k = 0; k < allMoulds.length; k++) {
    var s = sanitizeMouldSummaryForUser_(allMoulds[k], canSeeFull, history);
    var r = [s.mouldNo, s.customer, s.mouldName];
    if (canSeeFull) r.push(s.fullAmount);
    r = r.concat([
      s.budgetAmount, s.cumulativePoCost, s.remainingBudget,
      s.utilizationPct + '%', s.remainingHardStopCapacity,
      s.crossedThresholds.map(function(t) { return t + '%'; }).join(' | ') || 'None',
      s.hardStopActive ? '95% HARD STOP' : 'Normal',
      s.totalActualCost, s.ecnPoCost, s.ecnCount, s.revisionCount
    ]);
    lines.push(r.map(csvEscape).join(','));
  }

  if (typeof recordSecurityEvent_ === 'function') {
    recordSecurityEvent_({
      category: 'EXPORT',
      eventType: 'FINANCIAL_CSV_EXPORT',
      severity: canSeeFull ? 'HIGH' : 'INFO',
      outcome: 'SUCCESS',
      actor: userProfile.email,
      actorKnown: true,
      actorRole: userProfile.role,
      division: userProfile.division || '',
      targetEntity: 'MOULD_COSTING_CSV',
      resourceId: 'ALL',
      summary: 'Exported all-moulds CSV (' + (canSeeFull ? 'FINANCE_INTERNAL' : 'OPERATIONAL_REDACTED') + ', ' + allMoulds.length + ' moulds).',
      meta: { exportMode: canSeeFull ? 'FINANCE_INTERNAL' : 'OPERATIONAL_REDACTED', rowCount: allMoulds.length }
    });
  }

  return {
    ok: true,
    data: {
      filename: 'mould_cost_summary_report.csv',
      csv: lines.join('\n')
    }
  };
}
