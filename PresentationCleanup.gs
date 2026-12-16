/**
 * ============================================================================
 * PresentationCleanup.gs — Live Google Apps Script Presentation Data Cleanup
 * ============================================================================
 *
 * IDE-owner-only maintenance module for preparing the live Google Sheets +
 * ScriptProperties backend for a presentation by retaining exactly one
 * referentially consistent existing transaction record in each operational
 * table while preserving all workflows, settings, roles, and master/reference
 * data used by dropdowns and autofill.
 *
 * SAFE WORKFLOW (run in Apps Script Editor — executes against @HEAD, sharing
 * live Google Sheets, ScriptProperties, and CacheService with deployed Web App):
 *   1. inspectLivePresentationCleanup()   -> Read-only inspection & plan
 *   2. runLivePresentationCleanup()       -> Full Drive + JSON backup, then prune
 *   3. verifyLivePresentationState()      -> Verify 1-row tables & intact dropdowns
 *   4. restoreLivePresentationBackup()    -> Full 1-click restore from Drive backup
 */

var PRESENTATION_BACKUP_PROP_KEY_ = 'PRESENTATION_LAST_BACKUP_FILE_ID';

var PRESENTATION_MASTER_SHEETS_ = {
  'SCPS_2_Supplier Register': true,
  'HRA_1_Employee Master': true,
  'SMCR_2_Customer Register': true,
  'LDD_3_Fleet Register': true,
  'ITA_1_IT Asset Register': true,
  'Supplier_Profiles': true,
  'PO_Custom_Moulds': true,
  'PO_Custom_Descriptions': true
};

var PRESENTATION_BOM_MASTER_SHEETS_ = {
  'BOM Items': true,
  'Validation Lists': true,
  'Finance Summary': true
};

function presentationTrim_(v) {
  return (v === null || v === undefined) ? '' : String(v).trim();
}

function presentationIsTestNoise_(str) {
  var s = presentationTrim_(str).toLowerCase();
  if (!s) return false;
  return s.indexOf('test') !== -1 ||
    s.indexOf('seed pr') !== -1 ||
    s.indexOf('dynamic sequence') !== -1 ||
    s.indexOf('jfdgxc') !== -1 ||
    s.indexOf('quotiator') !== -1 ||
    s.indexOf('audit test') !== -1 ||
    s.indexOf('segregation test') !== -1 ||
    s.indexOf('manual po email') !== -1 ||
    s.indexOf('gsn retention') !== -1;
}

function presentationReadSheetMatrix_(wb, sheetName) {
  if (!wb) return null;
  var sh = wb.getSheetByName(sheetName);
  if (!sh) return null;
  var lastRow = sh.getLastRow();
  var lastCol = sh.getLastColumn();
  if (lastRow <= 0 || lastCol <= 0) {
    return { sheet: sh, headers: [], rows: [], objects: [] };
  }
  var values = sh.getRange(1, 1, lastRow, lastCol).getValues();
  var headers = values[0].map(presentationTrim_);
  var rows = [];
  var objects = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var hasAny = false;
    for (var c = 0; c < row.length; c++) {
      if (row[c] !== '' && row[c] !== null && row[c] !== undefined) {
        hasAny = true;
        break;
      }
    }
    if (!hasAny) continue;
    rows.push(row);
    var obj = { _rowIdx: rows.length - 1, _sheetRow: r + 1 };
    for (var ci = 0; ci < headers.length; ci++) {
      if (headers[ci]) obj[headers[ci]] = row[ci];
    }
    objects.push(obj);
  }
  return { sheet: sh, headers: headers, rows: rows, objects: objects, rawValues: values };
}

function presentationWriteSheetMatrix_(sh, headers, dataRows) {
  if (!sh) return;
  var width = headers.length;
  var matrix = [headers.slice()];
  for (var i = 0; i < dataRows.length; i++) {
    var row = dataRows[i].slice(0, width);
    while (row.length < width) row.push('');
    matrix.push(row);
  }
  if (typeof sh.clearContents === 'function') {
    sh.clearContents();
  }
  if (matrix.length > 0 && width > 0) {
    sh.getRange(1, 1, matrix.length, width).setValues(matrix);
  }
  try {
    var curLast = sh.getLastRow();
    if (curLast > matrix.length && typeof sh.deleteRows === 'function') {
      sh.deleteRows(matrix.length + 1, curLast - matrix.length);
    }
  } catch (eDel) {}
}

function presentationResolveWorkbooks_(options) {
  options = options || {};
  var props = PropertiesService.getScriptProperties();
  var primaryWbId = presentationTrim_(props.getProperty(PROP_KEYS.WORKBOOK_ID));
  var mouldWbId = presentationTrim_(props.getProperty(PROP_KEYS.MOULD_WORKBOOK_ID)) || primaryWbId;
  var bomWbId = presentationTrim_(props.getProperty('BOM_COSTING_WORKBOOK_ID'));

  var primaryWb = options._mockWorkbookForUnitTest || (typeof openWorkbook_ === 'function' ? openWorkbook_() : null);
  var mouldWb = (mouldWbId && mouldWbId !== primaryWbId)
    ? (typeof openMouldWorkbook_ === 'function' ? openMouldWorkbook_() : primaryWb)
    : primaryWb;
  var bomWb = null;
  if (bomWbId) {
    try {
      bomWb = SpreadsheetApp.openById(bomWbId);
    } catch (eBom) {
      bomWb = null;
    }
  }

  return {
    primaryWbId: primaryWbId,
    primaryWbName: primaryWb && typeof primaryWb.getName === 'function' ? primaryWb.getName() : '',
    primaryWbUrl: primaryWb && typeof primaryWb.getUrl === 'function' ? primaryWb.getUrl() : '',
    primaryWb: primaryWb,
    mouldWbId: mouldWbId,
    mouldWbSameAsPrimary: mouldWbId === primaryWbId,
    mouldWb: mouldWb,
    bomWbId: bomWbId,
    bomWbName: bomWb && typeof bomWb.getName === 'function' ? bomWb.getName() : '',
    bomWbUrl: bomWb && typeof bomWb.getUrl === 'function' ? bomWb.getUrl() : '',
    bomWb: bomWb
  };
}

function presentationBuildPlan_(options) {
  var props = PropertiesService.getScriptProperties();
  var env = presentationResolveWorkbooks_(options);
  var wb = env.primaryWb;
  var mWb = env.mouldWb || wb;
  var bomWb = env.bomWb;
  if (!wb) {
    return { ok: false, error: { code: 'WORKBOOK_UNAVAILABLE', message: 'Primary WORKBOOK_ID is not configured or cannot be opened.' } };
  }

  var readM = function(name) { return presentationReadSheetMatrix_(mWb, name); };
  var readP = function(name) { return presentationReadSheetMatrix_(wb, name); };

  var payData = readM('Purchase_Payments');
  var billData = readM('Purchase_Bills');
  var poData = readM('Purchase_Orders');
  var poLineData = readM('Purchase_Order_Lines');
  var prData = readM('Purchase_Requests');
  var auditData = readM('Purchase_Audit_Log');
  var projData = readM('Projects_Master');
  var projEntryData = readM('Project_Cost_Entries');
  var sptData = readP('SMCR_6_Sales Project Tracker');
  var scps1Data = readP('SCPS_1_Purchase Requisiti');
  var scps3Data = readP('SCPS_3_Purchase Orders');
  var fa3Data = readP('FA_3_Supplier Invoices');
  var mouldTxData = readM(typeof MOULD_TX_SHEET_NAME !== 'undefined' ? MOULD_TX_SHEET_NAME : 'Mould_PO_Transactions');
  var custPoData = readM('Customer_POs');

  // Index helpers
  var billsById = {};
  (billData ? billData.objects : []).forEach(function(b) {
    var id = presentationTrim_(b.Bill_ID);
    if (id) billsById[id] = b;
  });
  var posByNumber = {};
  var posById = {};
  (poData ? poData.objects : []).forEach(function(po) {
    var id = presentationTrim_(po.PO_ID);
    var num = presentationTrim_(po.PO_Number);
    if (id) posById[id] = po;
    if (num) posByNumber[num] = po;
  });
  var linesByPoId = {};
  (poLineData ? poLineData.objects : []).forEach(function(ln) {
    var pid = presentationTrim_(ln.PO_ID);
    if (!pid) return;
    if (!linesByPoId[pid]) linesByPoId[pid] = [];
    linesByPoId[pid].push(ln);
  });
  var prsById = {};
  (prData ? prData.objects : []).forEach(function(pr) {
    var id = presentationTrim_(pr.PR_ID);
    if (id) prsById[id] = pr;
  });
  var projsById = {};
  (projData ? projData.objects : []).forEach(function(p) {
    var id = presentationTrim_(p.Project_ID);
    if (id) projsById[id] = p;
  });

  // 1. Choose Purchase_Payments & Purchase_Bills consistently
  var chosenPayment = null;
  var chosenBill = null;
  var payObjs = payData ? payData.objects : [];
  for (var pi = 0; pi < payObjs.length; pi++) {
    var candPay = payObjs[pi];
    var parentBill = billsById[presentationTrim_(candPay.Bill_ID)];
    if (!parentBill) continue;
    var bStat = presentationTrim_(parentBill.Approval_Status || parentBill.Status).toLowerCase();
    if (bStat === 'cancelled' || bStat === 'reversed') continue;
    chosenPayment = candPay;
    chosenBill = parentBill;
    break;
  }
  if (!chosenBill && billData && billData.objects.length > 0) {
    // Prefer active/approved non-cancelled, non-reversed bill with valid PO or NON_PO
    var bestBill = null;
    for (var bi = 0; bi < billData.objects.length; bi++) {
      var cb = billData.objects[bi];
      var bs = presentationTrim_(cb.Approval_Status || cb.Status).toLowerCase();
      if (bs === 'cancelled' || bs === 'reversed') continue;
      var ref = presentationTrim_(cb.PO_Ref);
      var refValid = !ref || Boolean(posByNumber[ref]);
      if (refValid && (!bestBill || bs.indexOf('approved') !== -1)) {
        bestBill = cb;
        if (bs.indexOf('approved') !== -1) break;
      }
    }
    chosenBill = bestBill || billData.objects[0];
  }

  // 2. Choose Purchase_Orders & Purchase_Order_Lines consistently
  var chosenPo = null;
  if (chosenBill && presentationTrim_(chosenBill.PO_Ref) && posByNumber[presentationTrim_(chosenBill.PO_Ref)]) {
    chosenPo = posByNumber[presentationTrim_(chosenBill.PO_Ref)];
  }
  if (!chosenPo && poData && poData.objects.length > 0) {
    var bestScore = -999;
    for (var poi = 0; poi < poData.objects.length; poi++) {
      var cpo = poData.objects[poi];
      var poLines = linesByPoId[presentationTrim_(cpo.PO_ID)] || [];
      var st = presentationTrim_(cpo.Status).toUpperCase();
      var score = 0;
      if (poLines.length === 1) score += 50;
      else if (poLines.length > 1) score += 10;
      if (st === 'SUBMITTED') score += 25;
      else if (st === 'ISSUED') score += 20;
      else if (st === 'CANCELLED') score -= 40;
      else if (st === 'DRAFT') score -= 10;
      if (!presentationTrim_(cpo.PR_ID)) score += 10;
      if (!presentationTrim_(cpo.Linked_Bill_IDs)) score += 10;
      if (presentationIsTestNoise_(cpo.Supplier_Address) || presentationIsTestNoise_(cpo.Quotation_No)) score -= 30;
      if (poLines.length > 0 && presentationIsTestNoise_(poLines[0].Description)) score -= 30;
      if (presentationTrim_(cpo.Supplier_GSTIN)) score += 10;
      if (score > bestScore) {
        bestScore = score;
        chosenPo = cpo;
      }
    }
  }
  var chosenPoLines = chosenPo ? (linesByPoId[presentationTrim_(chosenPo.PO_ID)] || []) : [];

  // 3. Choose Purchase_Requests consistently
  var chosenPr = null;
  if (chosenPo && presentationTrim_(chosenPo.PR_ID) && prsById[presentationTrim_(chosenPo.PR_ID)]) {
    chosenPr = prsById[presentationTrim_(chosenPo.PR_ID)];
  } else if (chosenBill && presentationTrim_(chosenBill.PR_ID) && prsById[presentationTrim_(chosenBill.PR_ID)]) {
    chosenPr = prsById[presentationTrim_(chosenBill.PR_ID)];
  }
  if (!chosenPr && prData && prData.objects.length > 0) {
    var bestPrScore = -999;
    for (var pri = 0; pri < prData.objects.length; pri++) {
      var cpr = prData.objects[pri];
      var pScore = 0;
      if (!presentationTrim_(cpr.Linked_PO_Ref)) pScore += 20;
      if (!presentationTrim_(cpr.Linked_Bill_IDs)) pScore += 20;
      if (!presentationIsTestNoise_(cpr.Item_Title) && !presentationIsTestNoise_(cpr.Reason)) pScore += 25;
      if (presentationTrim_(cpr.Status) === 'Draft' || presentationTrim_(cpr.Status) === 'Submitted') pScore += 10;
      if (pScore > bestPrScore) {
        bestPrScore = pScore;
        chosenPr = cpr;
      }
    }
  }

  // 4. Choose Purchase_Audit_Log (must belong to a retained parent entity!)
  var chosenAudit = null;
  if (auditData && auditData.objects.length > 0) {
    var retainedIds = {};
    if (chosenPayment) retainedIds[presentationTrim_(chosenPayment.Payment_ID)] = 4;
    if (chosenBill) retainedIds[presentationTrim_(chosenBill.Bill_ID)] = 3;
    if (chosenPo) retainedIds[presentationTrim_(chosenPo.PO_ID)] = 2;
    if (chosenPr) retainedIds[presentationTrim_(chosenPr.PR_ID)] = 1;
    var bestAudPri = -1;
    for (var ai = 0; ai < auditData.objects.length; ai++) {
      var aObj = auditData.objects[ai];
      var eid = presentationTrim_(aObj.Entity_ID);
      if (retainedIds[eid] && retainedIds[eid] >= bestAudPri) {
        bestAudPri = retainedIds[eid];
        chosenAudit = aObj;
      }
    }
  }

  // 5. Choose Projects_Master + SMCR_6_Sales Project Tracker + Project_Cost_Entries consistently
  var sptObjs = sptData ? sptData.objects : [];
  var projPropList = [];
  try { projPropList = JSON.parse(props.getProperty(PROP_KEYS.PROJECTS_MASTER_STORE) || '[]'); } catch (e) { projPropList = []; }
  if (!Array.isArray(projPropList)) projPropList = [];
  var projPropById = {};
  projPropList.forEach(function(p) {
    if (p && p.projectId) projPropById[presentationTrim_(p.projectId)] = p;
  });

  var chosenProj = null;
  var chosenSpt = null;
  if (chosenPo && presentationTrim_(chosenPo.Project_ID) && projsById[presentationTrim_(chosenPo.Project_ID)]) {
    chosenProj = projsById[presentationTrim_(chosenPo.Project_ID)];
  } else if (chosenBill && presentationTrim_(chosenBill.Project_ID) && projsById[presentationTrim_(chosenBill.Project_ID)]) {
    chosenProj = projsById[presentationTrim_(chosenBill.Project_ID)];
  }
  if (!chosenProj && projData && projData.objects.length > 0) {
    // Prefer a non-test project that matches a non-test Sales Project Tracker row
    for (var pji = 0; pji < projData.objects.length; pji++) {
      var cpj = projData.objects[pji];
      if (presentationIsTestNoise_(cpj.Project_Name) || presentationIsTestNoise_(cpj.Customer)) continue;
      var pProp = projPropById[presentationTrim_(cpj.Project_ID)] || {};
      var pMould = presentationTrim_(cpj.Mould_Number || cpj.Tool_Number || pProp.mouldNumber);
      for (var si = 0; si < sptObjs.length; si++) {
        var cspt = sptObjs[si];
        if (presentationIsTestNoise_(cspt['Customer Name']) || presentationIsTestNoise_(cspt['Project Name / Description'])) continue;
        var sMold = presentationTrim_(cspt['Mold Number']);
        var sName = presentationTrim_(cspt['Project Name / Description']);
        if ((pMould && sMold === pMould) || (sName && sName === presentationTrim_(cpj.Project_Name))) {
          chosenProj = cpj;
          chosenSpt = cspt;
          break;
        }
      }
      if (chosenProj) break;
    }
    if (!chosenProj) chosenProj = projData.objects[0];
  }
  if (!chosenSpt && sptObjs.length > 0) {
    var matchMould = '';
    if (chosenProj) {
      var pMeta = projPropById[presentationTrim_(chosenProj.Project_ID)] || {};
      matchMould = presentationTrim_(chosenProj.Mould_Number || chosenProj.Tool_Number || pMeta.mouldNumber);
    }
    for (var si2 = 0; si2 < sptObjs.length; si2++) {
      if (matchMould && presentationTrim_(sptObjs[si2]['Mold Number']) === matchMould) {
        chosenSpt = sptObjs[si2];
        break;
      }
    }
    if (!chosenSpt) chosenSpt = sptObjs[0];
  }

  var chosenProjEntry = null;
  if (chosenProj && projEntryData && projEntryData.objects.length > 0) {
    var retainedPid = presentationTrim_(chosenProj.Project_ID);
    for (var pei = 0; pei < projEntryData.objects.length; pei++) {
      if (presentationTrim_(projEntryData.objects[pei].Project_ID) === retainedPid) {
        chosenProjEntry = projEntryData.objects[pei];
        break;
      }
    }
  }

  // 6. Choose linked division procurement chain (SCPS_1 / SCPS_3 / FA_3)
  var targetDivPo = chosenProj ? presentationTrim_(chosenProj.Source_PO_Ref) : '';
  var findByCol = function(data, colName, val) {
    if (!data || !data.objects.length || !val) return null;
    for (var i = 0; i < data.objects.length; i++) {
      if (presentationTrim_(data.objects[i][colName]) === val) return data.objects[i];
    }
    return null;
  };
  var chosenScps3 = findByCol(scps3Data, 'PO_ID', targetDivPo) || (scps3Data && scps3Data.objects[0]) || null;
  var divPoId = chosenScps3 ? presentationTrim_(chosenScps3.PO_ID) : '';
  var chosenScps1 = findByCol(scps1Data, 'PR_ID', divPoId) || (scps1Data && scps1Data.objects[0]) || null;
  var chosenFa3 = findByCol(fa3Data, 'PO_ID', divPoId) || (fa3Data && fa3Data.objects[0]) || null;

  // Build per-sheet plan across primary + mould + BOM workbooks
  var sheetPlans = [];
  var handled = {};
  var addSheetPlan = function(targetWb, wbTag, sheetName, dataObj, keptObjects, note) {
    if (!dataObj) return;
    handled[wbTag + ':' + sheetName] = true;
    var keptRows = keptObjects.map(function(o) { return dataObj.rows[o._rowIdx]; });
    var keptSummary = keptObjects.map(function(o) {
      return presentationTrim_(o.PR_ID || o.PO_ID || o.PO_Line_ID || o.Bill_ID || o.Payment_ID ||
        o.Audit_ID || o.Project_ID || o.Entry_ID || o['Mold Number'] || o.Invoice_ID ||
        o.Budget_ID || o.Plan_ID || o.Inspection_ID || o['Import Run ID'] || o.Record_ID ||
        ('Row ' + o._sheetRow));
    }).join(', ');
    sheetPlans.push({
      wbTag: wbTag,
      wb: targetWb,
      sheetName: sheetName,
      beforeCount: dataObj.rows.length,
      afterCount: keptRows.length,
      removedCount: Math.max(0, dataObj.rows.length - keptRows.length),
      retainedSummary: keptSummary || '(empty)',
      note: note || '',
      headers: dataObj.headers,
      keptRows: keptRows
    });
  };

  var mTag = env.mouldWbSameAsPrimary ? 'PRIMARY' : 'MOULD';
  addSheetPlan(mWb, mTag, 'Purchase_Requests', prData, chosenPr ? [chosenPr] : [], 'Consistent PR');
  addSheetPlan(mWb, mTag, 'Purchase_Orders', poData, chosenPo ? [chosenPo] : [], 'Consistent PO');
  addSheetPlan(mWb, mTag, 'Purchase_Order_Lines', poLineData, chosenPoLines, 'Lines of retained PO');
  addSheetPlan(mWb, mTag, 'Purchase_Bills', billData, chosenBill ? [chosenBill] : [], 'Consistent Bill');
  addSheetPlan(mWb, mTag, 'Purchase_Payments', payData, chosenPayment ? [chosenPayment] : [], 'Payment for retained Bill');
  addSheetPlan(mWb, mTag, 'Purchase_Audit_Log', auditData, chosenAudit ? [chosenAudit] : [], 'Audit for retained entity');
  addSheetPlan(mWb, mTag, 'Projects_Master', projData, chosenProj ? [chosenProj] : [], 'Project Cost Control retained project');
  addSheetPlan(mWb, mTag, 'Project_Cost_Entries', projEntryData, chosenProjEntry ? [chosenProjEntry] : [], 'Entries for retained project only');
  if (mouldTxData) {
    addSheetPlan(mWb, mTag, mouldTxData.sheet.getName(), mouldTxData, mouldTxData.objects.length > 0 ? [mouldTxData.objects[0]] : [], 'Mould transactions');
  }
  if (custPoData) {
    var matchedCustPo = null;
    if (chosenProj && custPoData.objects.length > 0) {
      var cPid = presentationTrim_(chosenProj.Project_ID);
      for (var ci = 0; ci < custPoData.objects.length; ci++) {
        if (presentationTrim_(custPoData.objects[ci].Project_ID) === cPid) {
          matchedCustPo = custPoData.objects[ci];
          break;
        }
      }
    }
    addSheetPlan(mWb, mTag, 'Customer_POs', custPoData, matchedCustPo ? [matchedCustPo] : [], 'Customer POs aligned to retained project');
  }

  addSheetPlan(wb, 'PRIMARY', 'SMCR_6_Sales Project Tracker', sptData, chosenSpt ? [chosenSpt] : [], 'Aligned with retained project');
  addSheetPlan(wb, 'PRIMARY', 'SCPS_1_Purchase Requisiti', scps1Data, chosenScps1 ? [chosenScps1] : [], 'Aligned division PR');
  addSheetPlan(wb, 'PRIMARY', 'SCPS_3_Purchase Orders', scps3Data, chosenScps3 ? [chosenScps3] : [], 'Aligned division PO');
  addSheetPlan(wb, 'PRIMARY', 'FA_3_Supplier Invoices', fa3Data, chosenFa3 ? [chosenFa3] : [], 'Aligned division Invoice');

  // All remaining operational sheets in Primary workbook (skip preserved master sheets)
  var preservedMasters = [];
  var allSheets = wb.getSheets();
  for (var siAll = 0; siAll < allSheets.length; siAll++) {
    var sName = allSheets[siAll].getName();
    if (PRESENTATION_MASTER_SHEETS_[sName]) {
      preservedMasters.push({ wbTag: 'PRIMARY', sheetName: sName, rows: Math.max(0, allSheets[siAll].getLastRow() - 1) });
      continue;
    }
    if (handled['PRIMARY:' + sName]) continue;
    var sData = readP(sName);
    addSheetPlan(wb, 'PRIMARY', sName, sData, (sData && sData.objects.length > 0) ? [sData.objects[0]] : [], 'Division operational sheet');
  }

  // BOM Workbook: preserve master sheets, prune Import Log to latest 1 row
  if (bomWb) {
    var bomSheets = bomWb.getSheets();
    for (var biAll = 0; biAll < bomSheets.length; biAll++) {
      var bName = bomSheets[biAll].getName();
      if (PRESENTATION_BOM_MASTER_SHEETS_[bName] || bName.indexOf('BOM_Items_Backup_') === 0) {
        preservedMasters.push({ wbTag: 'BOM', sheetName: bName, rows: Math.max(0, bomSheets[biAll].getLastRow() - 1) });
        continue;
      }
      if (bName === 'Import Log') {
        var impData = presentationReadSheetMatrix_(bomWb, 'Import Log');
        var latestImp = (impData && impData.objects.length > 0) ? [impData.objects[impData.objects.length - 1]] : [];
        addSheetPlan(bomWb, 'BOM', 'Import Log', impData, latestImp, 'Latest BOM import log entry');
      }
    }
  }

  return {
    ok: true,
    env: env,
    chosen: {
      prId: chosenPr ? presentationTrim_(chosenPr.PR_ID) : '',
      poId: chosenPo ? presentationTrim_(chosenPo.PO_ID) : '',
      poNumber: chosenPo ? presentationTrim_(chosenPo.PO_Number) : '',
      billId: chosenBill ? presentationTrim_(chosenBill.Bill_ID) : '',
      paymentId: chosenPayment ? presentationTrim_(chosenPayment.Payment_ID) : '',
      auditId: chosenAudit ? presentationTrim_(chosenAudit.Audit_ID) : '',
      projectId: chosenProj ? presentationTrim_(chosenProj.Project_ID) : '',
      projectName: chosenProj ? presentationTrim_(chosenProj.Project_Name) : '',
      salesMoldNumber: chosenSpt ? presentationTrim_(chosenSpt['Mold Number']) : '',
      faBudgetId: (function() {
        var fa1 = sheetPlans.filter(function(p) { return p.sheetName === 'FA_1_Department Budget'; })[0];
        return (fa1 && fa1.retainedSummary) ? fa1.retainedSummary : '';
      })()
    },
    sheetPlans: sheetPlans,
    preservedMasters: preservedMasters
  };
}

function presentationIsAuthorizedIdeRunner_(options) {
  if (typeof isIdeOwnerOrAuthorizedServerTest_ === 'function' && isIdeOwnerOrAuthorizedServerTest_(options)) {
    return { allowed: true, reason: 'OWNER_OR_SERVER_TEST', act: '', eff: '' };
  }
  var act = '';
  var eff = '';
  try {
    if (typeof Session !== 'undefined' && Session) {
      if (typeof Session.getActiveUser === 'function') act = String(Session.getActiveUser().getEmail() || '').toLowerCase().trim();
      if (typeof Session.getEffectiveUser === 'function') eff = String(Session.getEffectiveUser().getEmail() || '').toLowerCase().trim();
    }
  } catch (eSess) {}

  if (act && eff && act === eff) {
    return { allowed: true, reason: 'OWNER', act: act, eff: eff };
  }

  // Allow configured Admin / CEO / Board emails running inside Apps Script IDE
  if (act) {
    try {
      var admins = (typeof getAdminEmails_ === 'function') ? (getAdminEmails_() || []) : [];
      for (var i = 0; i < admins.length; i++) {
        if (String(admins[i] || '').toLowerCase().trim() === act) {
          return { allowed: true, reason: 'ADMIN_EMAIL', act: act, eff: eff };
        }
      }
      var roleMap = (typeof getUserRoleMap_ === 'function') ? (getUserRoleMap_() || {}) : {};
      var r = String(roleMap[act] || '').toUpperCase().trim();
      if (r === 'CEO' || r === 'BOARD') {
        return { allowed: true, reason: 'EXEC_ROLE_' + r, act: act, eff: eff };
      }
    } catch (eRole) {}

    // Allow any Google Drive Editor / Owner of this Apps Script project
    try {
      if (typeof ScriptApp !== 'undefined' && ScriptApp && typeof ScriptApp.getScriptId === 'function' &&
          typeof DriveApp !== 'undefined' && DriveApp && typeof DriveApp.getFileById === 'function') {
        var sf = DriveApp.getFileById(ScriptApp.getScriptId());
        var owner = sf.getOwner && sf.getOwner();
        if (owner && String(owner.getEmail() || '').toLowerCase().trim() === act) {
          return { allowed: true, reason: 'SCRIPT_FILE_OWNER', act: act, eff: eff };
        }
        var editors = sf.getEditors ? sf.getEditors() : [];
        for (var ei = 0; ei < editors.length; ei++) {
          if (String(editors[ei].getEmail() || '').toLowerCase().trim() === act) {
            return { allowed: true, reason: 'SCRIPT_FILE_EDITOR', act: act, eff: eff };
          }
        }
      }
    } catch (eDrive) {}
  }

  return { allowed: false, reason: 'NOT_OWNER_OR_EDITOR', act: act || '(empty)', eff: eff || '(empty)' };
}

function presentationCheckAuthOrLog_(fnName, options) {
  var chk = presentationIsAuthorizedIdeRunner_(options);
  Logger.log('[' + fnName + '] Auth check: allowed=' + chk.allowed + ' reason=' + chk.reason + ' activeUser=' + chk.act + ' effectiveUser=' + chk.eff);
  if (!chk.allowed) {
    var msg = 'BLOCKED (' + chk.reason + '): activeUser=' + chk.act + ', effectiveUser=' + chk.eff +
      '. Run from the Apps Script Editor while signed in as the project owner or an authorized editor/admin.';
    Logger.log('[' + fnName + '] ' + msg);
    return { ok: false, error: { code: 'FORBIDDEN', message: msg } };
  }
  return null;
}

/**
 * 1. READ-ONLY INSPECTION: Identifies the live Google Sheets workbooks & ScriptProperties
 * used by the deployed Apps Script app and lists every row planned to retain or remove.
 */
function inspectLivePresentationCleanup(options) {
  Logger.log('=== inspectLivePresentationCleanup START ===');
  var authErr = presentationCheckAuthOrLog_('inspectLivePresentationCleanup', options);
  if (authErr) return authErr;
  var plan = presentationBuildPlan_(options);
  if (!plan.ok) {
    Logger.log('[inspectLivePresentationCleanup] FAILED: ' + JSON.stringify(plan));
    return plan;
  }

  var props = PropertiesService.getScriptProperties();
  var propCounts = {};
  var propKeysToInspect = [
    PROP_KEYS.PURCHASE_REQUESTS_STORE,
    PROP_KEYS.PURCHASE_ORDERS_STORE,
    PROP_KEYS.PURCHASE_ORDER_LINES_STORE,
    PROP_KEYS.PURCHASE_BILLS_STORE,
    PROP_KEYS.PURCHASE_PAYMENTS_STORE,
    PROP_KEYS.PURCHASE_AUDIT_LOG_STORE,
    PROP_KEYS.PROJECTS_MASTER_STORE,
    PROP_KEYS.PROJECT_COST_ENTRIES_STORE,
    PROP_KEYS.SALES_PROJECT_TRACKER_STORE,
    PROP_KEYS.SALES_TRACKER_META_STORE,
    PROP_KEYS.IN_APP_ALERT_EVENTS,
    PROP_KEYS.SENT_UTILIZATION_ALERTS,
    PROP_KEYS.PROJECT_IN_APP_ALERTS,
    PROP_KEYS.PROJECT_ALERT_HISTORY,
    PROP_KEYS.MOULD_PO_ENTRIES,
    PROP_KEYS.MOULD_IN_APP_ALERTS,
    PROP_KEYS.SECURITY_AUDIT_FEED,
    PROP_KEYS.SECURITY_ALERT_FEED
  ];
  propKeysToInspect.forEach(function(k) {
    if (!k) return;
    var raw = props.getProperty(k);
    if (!raw) { propCounts[k] = 0; return; }
    try {
      var parsed = JSON.parse(raw);
      propCounts[k] = Array.isArray(parsed) ? parsed.length : Object.keys(parsed || {}).length;
    } catch (e) {
      propCounts[k] = raw.length;
    }
  });

  var summary = {
    ok: true,
    mode: 'READ_ONLY_INSPECTION',
    dataSources: {
      primaryWorkbookId: plan.env.primaryWbId,
      primaryWorkbookName: plan.env.primaryWbName,
      primaryWorkbookUrl: plan.env.primaryWbUrl,
      mouldWorkbookId: plan.env.mouldWbId,
      mouldWorkbookSameAsPrimary: plan.env.mouldWbSameAsPrimary,
      bomWorkbookId: plan.env.bomWbId,
      bomWorkbookName: plan.env.bomWbName,
      bomWorkbookUrl: plan.env.bomWbUrl
    },
    retainedConsistentIds: plan.chosen,
    operationalSheetsPlan: plan.sheetPlans.map(function(p) {
      return {
        wb: p.wbTag,
        sheet: p.sheetName,
        before: p.beforeCount,
        after: p.afterCount,
        willRemove: p.removedCount,
        retained: p.retainedSummary,
        note: p.note
      };
    }),
    preservedMasterSheets: plan.preservedMasters,
    scriptPropertyStoreCounts: propCounts
  };
  Logger.log(JSON.stringify(summary, null, 2));
  return summary;
}

/**
 * 2. BACKUP & CLEANUP: Creates full Google Drive copies of the live workbooks + a complete
 * JSON backup of all ScriptProperties & affected sheets, then prunes operational tables to
 * 1 consistent existing row each and flushes ScriptCache.
 */
function runLivePresentationCleanup(options) {
  Logger.log('=== runLivePresentationCleanup START ===');
  var authErr = presentationCheckAuthOrLog_('runLivePresentationCleanup', options);
  if (authErr) return authErr;
  var plan = presentationBuildPlan_(options);
  if (!plan.ok) {
    Logger.log('[runLivePresentationCleanup] FAILED: ' + JSON.stringify(plan));
    return plan;
  }

  var props = PropertiesService.getScriptProperties();
  var ts = new Date().toISOString().replace(/[:.]/g, '-');
  var env = plan.env;

  // Step 1A: Create full Google Drive spreadsheet backups before mutating any sheet
  var driveCopies = [];
  var tryCopyWorkbook = function(label, fileId) {
    if (!fileId) return;
    try {
      var f = DriveApp.getFileById(fileId);
      if (f && typeof f.makeCopy === 'function') {
        var cp = f.makeCopy('[KTPL Presentation Backup ' + ts + '] ' + f.getName());
        driveCopies.push({ label: label, sourceId: fileId, backupFileId: cp.getId(), backupUrl: cp.getUrl(), backupName: cp.getName() });
      }
    } catch (eCopy) {
      driveCopies.push({ label: label, sourceId: fileId, copied: false, note: eCopy.message });
    }
  };
  tryCopyWorkbook('PRIMARY_WORKBOOK', env.primaryWbId);
  if (!env.mouldWbSameAsPrimary && env.mouldWbId) {
    tryCopyWorkbook('MOULD_WORKBOOK', env.mouldWbId);
  }
  if (env.bomWbId) {
    tryCopyWorkbook('BOM_WORKBOOK', env.bomWbId);
  }

  // Step 1B: Capture complete JSON snapshot of all ScriptProperties + all affected sheet matrices
  var backupPayload = {
    createdAt: new Date().toISOString(),
    dataSources: {
      primaryWorkbookId: env.primaryWbId,
      mouldWorkbookId: env.mouldWbId,
      bomWorkbookId: env.bomWbId
    },
    driveWorkbookCopies: driveCopies,
    scriptProperties: props.getProperties(),
    sheets: {}
  };
  plan.sheetPlans.forEach(function(p) {
    var data = presentationReadSheetMatrix_(p.wb, p.sheetName);
    if (data && data.rawValues) {
      backupPayload.sheets[p.wbTag + '::' + p.sheetName] = data.rawValues;
    }
  });

  var backupFileName = 'KTPL_Presentation_Backup_' + ts + '.json';
  var backupFile = DriveApp.createFile(backupFileName, JSON.stringify(backupPayload), 'application/json');
  var backupFileId = backupFile.getId();
  var backupFileUrl = backupFile.getUrl();
  props.setProperty(PRESENTATION_BACKUP_PROP_KEY_, backupFileId);

  // Step 2: Apply 1-row pruning to every planned operational sheet
  var totalRemoved = 0;
  plan.sheetPlans.forEach(function(p) {
    presentationWriteSheetMatrix_(p.wb.getSheetByName(p.sheetName), p.headers, p.keptRows);
    totalRemoved += p.removedCount;
  });

  // Step 3: Prune & sync ScriptProperties operational stores so removed rows cannot resurface
  var safeJsonParse = function(key, fallback) {
    try {
      var v = props.getProperty(key);
      return v ? JSON.parse(v) : fallback;
    } catch (e) { return fallback; }
  };

  // Clear transaction caches backed by authoritative sheets
  props.setProperty(PROP_KEYS.PURCHASE_REQUESTS_STORE, '[]');
  props.setProperty(PROP_KEYS.PURCHASE_ORDERS_STORE, '[]');
  props.setProperty(PROP_KEYS.PURCHASE_ORDER_LINES_STORE, '[]');
  props.setProperty(PROP_KEYS.PURCHASE_BILLS_STORE, '[]');
  props.setProperty(PROP_KEYS.PURCHASE_AUDIT_LOG_STORE, '[]');
  if (props.getProperty(PROP_KEYS.PURCHASE_PAYMENTS_STORE)) {
    props.setProperty(PROP_KEYS.PURCHASE_PAYMENTS_STORE, '[]');
  }
  if (props.getProperty(PROP_KEYS.PURCHASE_SYNC_RECOVERY_QUEUE)) {
    props.setProperty(PROP_KEYS.PURCHASE_SYNC_RECOVERY_QUEUE, '[]');
  }

  // Sync PROJECTS_MASTER_STORE to retained Project_ID
  var retainedPid = plan.chosen.projectId;
  var pmStore = safeJsonParse(PROP_KEYS.PROJECTS_MASTER_STORE, []);
  if (Array.isArray(pmStore)) {
    var keptPm = retainedPid ? pmStore.filter(function(p) { return p && presentationTrim_(p.projectId) === retainedPid; }) : [];
    props.setProperty(PROP_KEYS.PROJECTS_MASTER_STORE, JSON.stringify(keptPm));
  }

  // Sync PROJECT_COST_ENTRIES_STORE
  var peStore = safeJsonParse(PROP_KEYS.PROJECT_COST_ENTRIES_STORE, []);
  if (Array.isArray(peStore) && peStore.length > 0) {
    var keptPe = retainedPid ? peStore.filter(function(e) { return e && presentationTrim_(e.projectId) === retainedPid; }).slice(0, 1) : [];
    props.setProperty(PROP_KEYS.PROJECT_COST_ENTRIES_STORE, JSON.stringify(keptPe));
  }

  // Sync SALES_PROJECT_TRACKER_STORE & SALES_TRACKER_META_STORE
  var retainedMold = plan.chosen.salesMoldNumber;
  var sptStore = safeJsonParse(PROP_KEYS.SALES_PROJECT_TRACKER_STORE, []);
  if (Array.isArray(sptStore) && sptStore.length > 0) {
    var keptSpt = retainedMold
      ? sptStore.filter(function(r) { return r && presentationTrim_(r.moldNumber || r.toolNumber) === retainedMold; }).slice(0, 1)
      : sptStore.slice(0, 1);
    props.setProperty(PROP_KEYS.SALES_PROJECT_TRACKER_STORE, JSON.stringify(keptSpt));
  }
  var sptMeta = safeJsonParse(PROP_KEYS.SALES_TRACKER_META_STORE, {});
  if (sptMeta && typeof sptMeta === 'object') {
    var keptMeta = {};
    if (retainedMold && sptMeta['T:' + retainedMold]) {
      keptMeta['T:' + retainedMold] = sptMeta['T:' + retainedMold];
    }
    props.setProperty(PROP_KEYS.SALES_TRACKER_META_STORE, JSON.stringify(keptMeta));
  }

  // Prune utilization / project / mould / security alert & audit feeds
  var faBudgetId = plan.chosen.faBudgetId;
  var utilAlerts = safeJsonParse(PROP_KEYS.IN_APP_ALERT_EVENTS, []);
  if (Array.isArray(utilAlerts) && utilAlerts.length > 0) {
    var keptUtil = faBudgetId ? utilAlerts.filter(function(a) { return a && presentationTrim_(a.orderRef) === faBudgetId; }).slice(0, 1) : [];
    props.setProperty(PROP_KEYS.IN_APP_ALERT_EVENTS, JSON.stringify(keptUtil));
  }
  if (props.getProperty(PROP_KEYS.SENT_UTILIZATION_ALERTS)) {
    props.setProperty(PROP_KEYS.SENT_UTILIZATION_ALERTS, '{}');
  }

  var projAlerts = safeJsonParse(PROP_KEYS.PROJECT_IN_APP_ALERTS, []);
  if (Array.isArray(projAlerts) && projAlerts.length > 0) {
    var keptProjA = retainedPid ? projAlerts.filter(function(a) { return a && presentationTrim_(a.projectId) === retainedPid; }).slice(0, 1) : [];
    props.setProperty(PROP_KEYS.PROJECT_IN_APP_ALERTS, JSON.stringify(keptProjA));
  }
  if (props.getProperty(PROP_KEYS.PROJECT_ALERT_HISTORY)) {
    props.setProperty(PROP_KEYS.PROJECT_ALERT_HISTORY, '{}');
  }

  var secAudit = safeJsonParse(PROP_KEYS.SECURITY_AUDIT_FEED, []);
  if (Array.isArray(secAudit) && secAudit.length > 1) {
    var cleanSec = secAudit.filter(function(e) { return e && presentationTrim_(e.outcome) === 'SUCCESS'; });
    props.setProperty(PROP_KEYS.SECURITY_AUDIT_FEED, JSON.stringify([cleanSec.length > 0 ? cleanSec[0] : secAudit[0]]));
  }
  var secAlerts = safeJsonParse(PROP_KEYS.SECURITY_ALERT_FEED, []);
  if (Array.isArray(secAlerts) && secAlerts.length > 1) {
    var cleanAl = secAlerts.filter(function(a) { return a && presentationTrim_(a.alertType) === 'USER_ASSIGNMENT_SAVED'; });
    props.setProperty(PROP_KEYS.SECURITY_ALERT_FEED, JSON.stringify([cleanAl.length > 0 ? cleanAl[0] : secAlerts[0]]));
  }

  // Step 4: Flush Google Sheets writes, ScriptCache & bump all sync tokens so deployed Web App reflects changes immediately
  try { if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.flush === 'function') SpreadsheetApp.flush(); } catch (eFlush) {}
  presentationFlushCachesAndTokens_(props, env);

  var result = {
    ok: true,
    backup: {
      jsonBackupFileId: backupFileId,
      jsonBackupFileName: backupFileName,
      jsonBackupUrl: backupFileUrl,
      driveWorkbookCopies: driveCopies
    },
    retainedConsistentIds: plan.chosen,
    tablesPruned: plan.sheetPlans.length,
    totalSheetRowsRemoved: totalRemoved,
    preservedMasterSheetsCount: plan.preservedMasters.length,
    restoreInstructions: 'Run restoreLivePresentationBackup("' + backupFileId + '") or restoreLivePresentationBackup() in Apps Script Editor.'
  };
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

/**
 * 3. VERIFICATION: Confirms every operational table has 1 valid row (or 0 if empty),
 * linked records are consistent, and master/dropdown/autofill catalogs still work.
 */
function verifyLivePresentationState(options) {
  Logger.log('=== verifyLivePresentationState START ===');
  var authErr = presentationCheckAuthOrLog_('verifyLivePresentationState', options);
  if (authErr) return authErr;
  var env = presentationResolveWorkbooks_(options);
  var wb = env.primaryWb;
  var mWb = env.mouldWb || wb;
  if (!wb) {
    var errRes = { ok: false, error: { code: 'WORKBOOK_UNAVAILABLE', message: 'Primary workbook unavailable.' } };
    Logger.log('[verifyLivePresentationState] FAILED: ' + JSON.stringify(errRes));
    return errRes;
  }

  var errors = [];
  var counts = {};
  var checkWbSheets = function(targetWb, prefix) {
    if (!targetWb) return;
    var sheets = targetWb.getSheets();
    for (var i = 0; i < sheets.length; i++) {
      var sh = sheets[i];
      var name = sh.getName();
      var data = presentationReadSheetMatrix_(targetWb, name);
      var n = data ? data.rows.length : 0;
      var key = prefix ? (prefix + ':' + name) : name;
      if (PRESENTATION_MASTER_SHEETS_[name]) {
        counts['MASTER:' + key] = n;
      } else {
        counts[key] = n;
        if (n > 1 && name !== 'Purchase_Order_Lines') {
          errors.push('Operational sheet ' + key + ' has ' + n + ' rows (expected <= 1).');
        }
      }
    }
  };
  checkWbSheets(wb, '');
  if (!env.mouldWbSameAsPrimary && mWb) {
    checkWbSheets(mWb, 'MOULD');
  }

  // Verify live backend loaders
  var orders = (typeof loadAllPurchaseOrders_ === 'function') ? loadAllPurchaseOrders_() : [];
  var bills = (typeof loadAllPurchaseBills_ === 'function') ? loadAllPurchaseBills_() : [];
  var prs = (typeof loadAllPurchaseRequests_ === 'function') ? loadAllPurchaseRequests_() : [];
  var payments = (typeof loadAllPurchasePayments_ === 'function') ? loadAllPurchasePayments_() : [];
  var projects = (typeof loadAllRawProjects_ === 'function') ? loadAllRawProjects_() : [];
  var utilOrders = (typeof getFinanceOrderUtilizationRecords_ === 'function') ? getFinanceOrderUtilizationRecords_() : [];
  var sptRes = (typeof loadSalesProjectTrackerRowsReadOnly_ === 'function') ? loadSalesProjectTrackerRowsReadOnly_() : { rows: [] };
  var catalogs = (typeof loadPurchaseReferenceCatalogs_ === 'function') ? loadPurchaseReferenceCatalogs_(bills, prs) : {};

  if (orders.length > 1) errors.push('loadAllPurchaseOrders_ returned ' + orders.length);
  if (bills.length > 1) errors.push('loadAllPurchaseBills_ returned ' + bills.length);
  if (prs.length > 1) errors.push('loadAllPurchaseRequests_ returned ' + prs.length);
  if (payments.length > 1) errors.push('loadAllPurchasePayments_ returned ' + payments.length);
  if (projects.length > 1) errors.push('loadAllRawProjects_ returned ' + projects.length);
  if (utilOrders.length > 1) errors.push('getFinanceOrderUtilizationRecords_ returned ' + utilOrders.length);
  if ((sptRes.rows || []).length > 1) errors.push('loadSalesProjectTrackerRowsReadOnly_ returned ' + (sptRes.rows || []).length);

  // Check payment -> bill parent consistency
  if (payments.length === 1 && bills.length === 1 && presentationTrim_(payments[0].billId) !== presentationTrim_(bills[0].billId)) {
    errors.push('Orphan payment: ' + payments[0].billId + ' != ' + bills[0].billId);
  }

  var report = {
    ok: errors.length === 0,
    errors: errors,
    liveLoaderCounts: {
      purchaseRequests: prs.length,
      purchaseOrders: orders.length,
      purchaseOrderLines: (orders[0] && orders[0].lines) ? orders[0].lines.length : 0,
      purchaseBills: bills.length,
      purchasePayments: payments.length,
      projectCostControlProjects: projects.length,
      financeOrderUtilizationRows: utilOrders.length,
      salesProjectTrackerRows: (sptRes.rows || []).length
    },
    dropdownAndMasterCatalogs: {
      suppliers: (catalogs.suppliers || []).length,
      projects: (catalogs.projects || []).length,
      moulds: (catalogs.moulds || []).length,
      bomItems: (catalogs.bomItems || []).length,
      departments: (typeof DIVISIONS !== 'undefined' && DIVISIONS) ? Object.keys(DIVISIONS).length : 0,
      customers: (catalogs.customers || []).length
    },
    sheetCounts: counts
  };
  Logger.log(JSON.stringify(report, null, 2));
  return report;
}

/**
 * 4. FULL RESTORE: Restores all backed-up sheets and ScriptProperties from the JSON backup
 * saved in Google Drive by runLivePresentationCleanup().
 */
function restoreLivePresentationBackup(backupFileId, options) {
  Logger.log('=== restoreLivePresentationBackup START ===');
  var authErr = presentationCheckAuthOrLog_('restoreLivePresentationBackup', options);
  if (authErr) return authErr;
  var props = PropertiesService.getScriptProperties();
  var fileId = presentationTrim_(backupFileId) || presentationTrim_(props.getProperty(PRESENTATION_BACKUP_PROP_KEY_));
  if (!fileId) {
    var errRes = { ok: false, error: { code: 'BACKUP_ID_REQUIRED', message: 'No backupFileId provided and PRESENTATION_LAST_BACKUP_FILE_ID is not set.' } };
    Logger.log('[restoreLivePresentationBackup] FAILED: ' + JSON.stringify(errRes));
    return errRes;
  }

  var file = DriveApp.getFileById(fileId);
  var rawText = file.getBlob().getDataAsString('UTF-8');
  var payload = JSON.parse(rawText);
  var env = presentationResolveWorkbooks_(options);

  var restoredSheets = 0;
  var sheetMap = payload.sheets || {};
  for (var key in sheetMap) {
    if (!sheetMap.hasOwnProperty(key)) continue;
    var sepIdx = key.indexOf('::');
    if (sepIdx === -1) continue;
    var wbTag = key.slice(0, sepIdx);
    var sheetName = key.slice(sepIdx + 2);
    var targetWb = wbTag === 'BOM' ? env.bomWb : (wbTag === 'MOULD' ? env.mouldWb : env.primaryWb);
    if (!targetWb) continue;
    var sh = targetWb.getSheetByName(sheetName);
    var rawVals = sheetMap[key];
    if (!sh || !Array.isArray(rawVals) || rawVals.length === 0) continue;
    presentationWriteSheetMatrix_(sh, rawVals[0], rawVals.slice(1));
    restoredSheets++;
  }

  var savedProps = payload.scriptProperties || {};
  for (var pk in savedProps) {
    if (!savedProps.hasOwnProperty(pk)) continue;
    props.setProperty(pk, String(savedProps[pk]));
  }
  props.setProperty(PRESENTATION_BACKUP_PROP_KEY_, fileId);
  try { if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.flush === 'function') SpreadsheetApp.flush(); } catch (eFlushR) {}
  presentationFlushCachesAndTokens_(props, env);

  var res = {
    ok: true,
    restoredFromBackupFileId: fileId,
    restoredSheetsCount: restoredSheets,
    restoredPropertiesCount: Object.keys(savedProps).length
  };
  Logger.log(JSON.stringify(res, null, 2));
  return res;
}

function presentationFlushCachesAndTokens_(props, env) {
  try {
    if (typeof invalidateWorkbookReadCache_ === 'function') {
      invalidateWorkbookReadCache_();
      if (env && env.primaryWbId) invalidateWorkbookReadCache_(null, env.primaryWbId);
      if (env && env.mouldWbId && env.mouldWbId !== env.primaryWbId) invalidateWorkbookReadCache_(null, env.mouldWbId);
      if (env && env.bomWbId) invalidateWorkbookReadCache_(null, env.bomWbId);
    }
  } catch (eInv) {}
  try {
    if (typeof bumpPortalSyncToken_ === 'function') {
      bumpPortalSyncToken_([
        'PO', 'PB', 'PR', 'PROJ', 'MOULD', 'OVERVIEW', 'SPT', 'ADMIN', 'BOM', 'DIVISION',
        'CAT_PO', 'CAT_PB', 'GLOBAL'
      ]);
    }
  } catch (eBump) {}
  try {
    var cache = CacheService.getScriptCache();
    if (cache && typeof cache.removeAll === 'function') {
      cache.removeAll([
        'mfg_finance_order_records_v5',
        'mfg_finance_order_records_v4',
        'mfg_sheet_names_v2',
        'mfg_workbook_metadata_v2'
      ]);
    }
  } catch (eCache) {}
  try {
    var tok = String(new Date().getTime()) + '_pres';
    var allP = props.getProperties();
    for (var k in allP) {
      if (allP.hasOwnProperty(k) && k.indexOf('ktpl_sync_tok_') === 0) {
        props.setProperty(k, tok);
      }
    }
  } catch (eTok) {}
}
