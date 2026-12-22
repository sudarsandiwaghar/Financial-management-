/**
 * ============================================================================
 * ProjectCosting.gs — Real Multi-Project Cost Tracking, PO-Derived Budget,
 *                     40% Operational Budget & 95% Hard Stop Engine
 * ============================================================================
 *
 * Pure Google Apps Script (V8) module.
 * - Counts ONLY real projects entered via PO Extraction or Google Sheets (`Projects_Master` / `Customer_POs`).
 * - Finance & Admin extract project Full Budget directly from POs (no manual double-entry on site)
 *   and support two-way Google Sheets sync.
 * - Operational Budget = 40% of Full Project Budget.
 * - Non-Finance / Non-Admin users see ONLY Operational Budget as their 100% total.
 * - Share-Safe CSV/Excel export hides Full Budget for ALL users (40% Operational Budget shown as 100%).
 * - Optional Finance-Internal CSV export is strictly restricted to Finance & Admin.
 * - Dashboard-Only Alerts (Automatic on PO threshold crossing + Manual scan & custom manual alerts).
 * - PO thresholds: [20, 40, 60, 80, 90, 92, 94]%; Hard Stop at 95% of Operational Budget.
 * - Actual Costs are tracked and shown separately; never counted toward thresholds/stop.
 */

var PROJECT_SHEET_NAMES = {
  PROJECTS: 'Projects_Master',
  ENTRIES:  'Project_Cost_Entries',
  CUSTOMER_POS: 'Customer_POs'
};

var PROJECT_MASTER_HEADERS = [
  'Project_ID', 'Project_Name', 'Customer', 'Full_Budget_INR',
  'Status', 'Notes', 'Source_PO_Ref', 'Created_By', 'Created_At', 'Updated_At'
];

var PROJECT_ENTRY_HEADERS = [
  'Entry_ID', 'Project_ID', 'Mould_No', 'Entry_Type', 'Section',
  'Description', 'Reason', 'PO_Number', 'PO_Date', 'PO_Cost',
  'Actual_Cost', 'Remarks', 'Entered_By', 'Entered_At'
];

var PROJECT_COSTING_LOCK_TIMEOUT_MS = 10000;
var projectCostingLockDepth_ = 0;

/**
 * Acquires ScriptLock for ProjectCosting critical read-modify-write sections.
 * Supports safe re-entrancy within the same V8 execution so nested helper calls
 * (e.g. syncProjectsFromPoSheetForUser -> createProjectFromPoSourceForUser -> saveProjectForUser)
 * neither deadlock on a second tryLock nor release the outer lock prematurely.
 */
function withProjectCostingLock_(fn, timeoutMs, busyMessage) {
  if (projectCostingLockDepth_ > 0) {
    projectCostingLockDepth_++;
    try {
      return fn();
    } finally {
      projectCostingLockDepth_--;
    }
  }

  var waitMs = (typeof timeoutMs === 'number' && timeoutMs >= 0)
    ? timeoutMs
    : PROJECT_COSTING_LOCK_TIMEOUT_MS;
  var lock = null;
  var locked = false;

  try {
    lock = LockService.getScriptLock();
    if (!lock || typeof lock.tryLock !== 'function') {
      return errorResponse_('CONCURRENT_LOCKED', busyMessage || 'Lock service is unavailable. Please retry.');
    }
    locked = Boolean(lock.tryLock(waitMs));
  } catch (eLock) {
    Logger.log('ProjectCosting: Lock acquisition error: ' + eLock.message);
    return errorResponse_('CONCURRENT_LOCKED', busyMessage || 'Another project costing operation is currently processing. Please retry.');
  }

  if (!locked) {
    return errorResponse_('CONCURRENT_LOCKED', busyMessage || 'Another project costing operation is currently processing. Please retry.');
  }

  projectCostingLockDepth_++;
  try {
    return fn();
  } finally {
    projectCostingLockDepth_--;
    if (projectCostingLockDepth_ === 0) {
      try {
        if (lock && typeof lock.releaseLock === 'function') {
          lock.releaseLock();
        }
      } catch (eRel) {
        Logger.log('ProjectCosting: Lock release warning: ' + eRel.message);
      }
    }
  }
}

function hasProjectSourcePoRefMatch_(existingSourcePoRef, targetPoRef) {
  var target = String(targetPoRef || '').trim().toUpperCase();
  if (!target || !existingSourcePoRef) return false;
  var parts = String(existingSourcePoRef).split(',');
  for (var i = 0; i < parts.length; i++) {
    if (String(parts[i] || '').trim().toUpperCase() === target) {
      return true;
    }
  }
  return false;
}

// ─── 1. Two-Way Google Sheets Sync & Persistence ────────────────────────────

/**
 * Ensures `Projects_Master` and `Project_Cost_Entries` tabs exist when workbook is writable.
 */
function ensureProjectSheetTabs_(wb) {
  if (!wb) return { projectsSheet: null, entriesSheet: null };
  var pSheet = null;
  var eSheet = null;
  try {
    pSheet = wb.getSheetByName(PROJECT_SHEET_NAMES.PROJECTS);
    if (!pSheet) {
      pSheet = wb.insertSheet(PROJECT_SHEET_NAMES.PROJECTS);
      pSheet.appendRow(PROJECT_MASTER_HEADERS);
    }
    eSheet = wb.getSheetByName(PROJECT_SHEET_NAMES.ENTRIES);
    if (!eSheet) {
      eSheet = wb.insertSheet(PROJECT_SHEET_NAMES.ENTRIES);
      eSheet.appendRow(PROJECT_ENTRY_HEADERS);
    }
  } catch (e) {
    Logger.log('ProjectCosting: Unable to ensure project sheet tabs: ' + e.message);
  }
  return { projectsSheet: pSheet, entriesSheet: eSheet };
}

/**
 * Reads all real projects from `Projects_Master` sheet (taking precedence on conflicts)
 * merged with `PROJECTS_MASTER_STORE` in Script Properties.
 * Returns [] when no real projects have been entered.
 */
function loadAllRawProjects_() {
  var byId = {};
  var order = [];

  var propList = getProjectsMasterStore_();
  for (var i = 0; i < propList.length; i++) {
    var p = propList[i];
    if (p && p.projectId) {
      var pid = String(p.projectId).trim();
      byId[pid] = {
        projectId: pid,
        projectName: String(p.projectName || '').trim(),
        customer: String(p.customer || 'Unassigned').trim(),
        mouldNumber: String(p.mouldNumber || p.toolNumber || '').trim(),
        fullBudget: Math.max(0, parseMouldNum_(p.fullBudget)),
        status: String(p.status || 'Active').trim() || 'Active',
        notes: String(p.notes || '').trim(),
        sourcePoRef: String(p.sourcePoRef || '').trim(),
        sourceSheet: String(p.sourceSheet || '').trim(),
        linkedTrackerId: String(p.linkedTrackerId || '').trim(),
        createdBy: String(p.createdBy || '').trim(),
        createdAt: String(p.createdAt || '').trim(),
        updatedAt: String(p.updatedAt || '').trim(),
        source: String(p.source || 'DASHBOARD')
      };
      order.push(pid);
    }
  }

  var wb = openMouldWorkbook_();
  if (wb) {
    // Auto-derive projects from dedicated live `Customer_POs` sheet tab if present
    try {
      var poSh = wb.getSheetByName(PROJECT_SHEET_NAMES.CUSTOMER_POS);
      if (poSh && poSh.getLastRow() > 1) {
        var poVals = poSh.getRange(1, 1, poSh.getLastRow(), poSh.getLastColumn()).getValues();
        var poHeaders = poVals[0].map(function(h) { return String(h || '').trim(); });
        var groupedByPid = {};
        for (var pr = 1; pr < poVals.length; pr++) {
          var pRowObj = {};
          for (var pc = 0; pc < poHeaders.length; pc++) {
            pRowObj[poHeaders[pc]] = poVals[pr][pc];
          }
          var poNo = String(pRowObj.Customer_PO_No || pRowObj.PO_No || pRowObj.PO_ID || pRowObj.Order_ID || '').trim();
          var cPid = String(pRowObj.Project_ID || '').trim() || (poNo ? ('PRJ-' + poNo) : '');
          if (!cPid) continue;
          var amt = parseMouldNum_(pRowObj.PO_Amount_INR || pRowObj.Order_Value_INR || pRowObj.Full_Budget_INR);
          if (amt <= 0) {
            amt = parseMouldNum_(pRowObj.Quantity) * parseMouldNum_(pRowObj.Unit_Price_INR);
          }
          if (!groupedByPid[cPid]) {
            groupedByPid[cPid] = {
              projectId: cPid,
              projectName: String(pRowObj.Project_Name || pRowObj.Product || cPid).trim(),
              customer: String(pRowObj.Customer || pRowObj.Customer_ID || 'Unassigned').trim(),
              fullBudget: 0,
              status: String(pRowObj.Status || pRowObj.Order_Status || 'Active').trim() || 'Active',
              notes: String(pRowObj.Notes || ('Auto-extracted from Customer_POs')).trim(),
              sourcePoRefs: [],
              sourceSheet: PROJECT_SHEET_NAMES.CUSTOMER_POS,
              createdBy: 'Customer_POs Sheet',
              createdAt: formatMouldDate_(pRowObj.PO_Date || pRowObj.Order_Date),
              updatedAt: ''
            };
          }
          groupedByPid[cPid].fullBudget += Math.max(0, amt);
          if (poNo && groupedByPid[cPid].sourcePoRefs.indexOf(poNo) === -1) {
            groupedByPid[cPid].sourcePoRefs.push(poNo);
          }
        }
        for (var gPid in groupedByPid) {
          if (!groupedByPid.hasOwnProperty(gPid)) continue;
          var deletedIds = getDeletedProjectIdsStore_();
          if (deletedIds.indexOf(gPid) !== -1 && !byId[gPid]) continue;
          var gp = groupedByPid[gPid];
          if (!byId[gPid]) order.push(gPid);
          byId[gPid] = {
            projectId: gp.projectId,
            projectName: gp.projectName,
            customer: gp.customer,
            fullBudget: Math.max(0, Math.round(gp.fullBudget * 100) / 100),
            status: gp.status,
            notes: gp.notes,
            sourcePoRef: gp.sourcePoRefs.join(', '),
            sourceSheet: gp.sourceSheet,
            createdBy: gp.createdBy,
            createdAt: gp.createdAt,
            updatedAt: gp.updatedAt,
            source: 'CUSTOMER_POS_SHEET'
          };
        }
      }
    } catch (ePo) {
      Logger.log('ProjectCosting: Error reading Customer_POs sheet: ' + ePo.message);
    }

    try {
      var sh = wb.getSheetByName(PROJECT_SHEET_NAMES.PROJECTS);
      if (sh && sh.getLastRow() > 1) {
        var vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
        var headers = vals[0].map(function(h) { return String(h || '').trim(); });
        for (var r = 1; r < vals.length; r++) {
          var rowObj = {};
          for (var c = 0; c < headers.length; c++) {
            rowObj[headers[c]] = vals[r][c];
          }
          var sPid = String(rowObj.Project_ID || '').trim();
          var sName = String(rowObj.Project_Name || '').trim();
          var sBudget = parseMouldNum_(rowObj.Full_Budget_INR);
          if (!sPid && !sName) continue;
          if (!sPid) sPid = 'PRJ-' + String(r).padStart(3, '0');

          var prevProp = byId[sPid] || {};
          if (!byId[sPid]) order.push(sPid);
          var sheetMouldNo = String(rowObj.Mould_Number || rowObj.Tool_Number || prevProp.mouldNumber || '').trim();
          byId[sPid] = {
            projectId: sPid,
            projectName: sName || sPid,
            customer: String(rowObj.Customer || 'Unassigned').trim(),
            mouldNumber: sheetMouldNo,
            fullBudget: Math.max(0, sBudget),
            status: String(rowObj.Status || 'Active').trim() || 'Active',
            notes: String(rowObj.Notes || '').trim(),
            sourcePoRef: String(rowObj.Source_PO_Ref || rowObj.Customer_PO_No || '').trim(),
            sourceSheet: String(prevProp.sourceSheet || PROJECT_SHEET_NAMES.PROJECTS),
            linkedTrackerId: prevProp.linkedTrackerId || '',
            createdBy: String(rowObj.Created_By || '').trim(),
            createdAt: formatMouldDate_(rowObj.Created_At),
            updatedAt: formatMouldDate_(rowObj.Updated_At),
            source: prevProp.source || 'GOOGLE_SHEET'
          };
        }
      }
    } catch (e) {
      Logger.log('ProjectCosting: Error reading Projects_Master sheet: ' + e.message);
    }
  }

  return order.map(function(id) { return byId[id]; });
}

/**
 * Reads all project cost entries from `Project_Cost_Entries` sheet merged with
 * `PROJECT_COST_ENTRIES_STORE` in Script Properties.
 */
function loadAllRawProjectEntries_() {
  var byId = {};
  var order = [];

  var propEntries = getProjectCostEntriesStore_();
  for (var i = 0; i < propEntries.length; i++) {
    var pe = propEntries[i];
    if (pe && pe.entryId && !byId[pe.entryId]) {
      byId[pe.entryId] = pe;
      order.push(pe.entryId);
    }
  }

  var wb = openMouldWorkbook_();
  if (wb) {
    try {
      var sh = wb.getSheetByName(PROJECT_SHEET_NAMES.ENTRIES);
      if (sh && sh.getLastRow() > 1) {
        var vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
        var headers = vals[0].map(function(h) { return String(h || '').trim(); });
        for (var r = 1; r < vals.length; r++) {
          var rowObj = {};
          for (var c = 0; c < headers.length; c++) {
            rowObj[headers[c]] = vals[r][c];
          }
          var eid = String(rowObj.Entry_ID || '').trim();
          var pid = String(rowObj.Project_ID || '').trim();
          if (!pid) continue;
          if (!eid) eid = 'SHEET-ENT-' + r;

          byId[eid] = {
            entryId: eid,
            projectId: pid,
            mouldNo: String(rowObj.Mould_No || '').trim(),
            entryType: String(rowObj.Entry_Type || 'PO').trim().toUpperCase(),
            section: String(rowObj.Section || 'PURCHASE_COST').trim().toUpperCase(),
            description: String(rowObj.Description || '').trim(),
            reason: String(rowObj.Reason || '').trim(),
            poNumber: String(rowObj.PO_Number || '').trim(),
            poDate: formatMouldDate_(rowObj.PO_Date),
            poCost: parseMouldNum_(rowObj.PO_Cost),
            actualCost: parseMouldNum_(rowObj.Actual_Cost),
            remarks: String(rowObj.Remarks || '').trim(),
            enteredBy: String(rowObj.Entered_By || '').trim(),
            enteredAt: String(rowObj.Entered_At || '').trim()
          };
          if (order.indexOf(eid) === -1) order.push(eid);
        }
      }
    } catch (e) {
      Logger.log('ProjectCosting: Error reading Project_Cost_Entries sheet: ' + e.message);
    }
  }

  return order.map(function(id) { return byId[id]; });
}

/**
 * Persists a project row into Script Properties AND `Projects_Master` sheet (update or append).
 * Protected by ScriptLock so concurrent writes do not overwrite each other.
 */
function persistProjectRecord_(projObj) {
  if (!projObj || typeof projObj !== 'object' || !String(projObj.projectId || '').trim()) {
    return errorResponse_('INVALID_INPUT', 'Project record with a valid projectId is required.');
  }

  return withProjectCostingLock_(function() {
    var list = getProjectsMasterStore_();
    var foundIdx = -1;
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].projectId) === String(projObj.projectId)) {
        foundIdx = i;
        break;
      }
    }
    if (foundIdx !== -1) {
      list[foundIdx] = projObj;
    } else {
      list.push(projObj);
    }
    if (!saveProjectsMasterStore_(list)) {
      return errorResponse_('PERSISTENCE_FAILED', 'Unable to save project record to Script Properties.');
    }

    var wb = openMouldWorkbook_();
    if (wb) {
      try {
        var tabs = ensureProjectSheetTabs_(wb);
        var sh = tabs.projectsSheet;
        if (sh) {
          var rowValues = [
            projObj.projectId, projObj.projectName, projObj.customer,
            projObj.fullBudget, projObj.status, projObj.notes || '',
            projObj.sourcePoRef || '', projObj.createdBy || '', projObj.createdAt || '', projObj.updatedAt || ''
          ];
          var lastRow = sh.getLastRow();
          var updatedRow = -1;
          if (lastRow > 1) {
            var idVals = sh.getRange(2, 1, lastRow - 1, 1).getValues();
            for (var r = 0; r < idVals.length; r++) {
              if (String(idVals[r][0] || '').trim() === String(projObj.projectId)) {
                updatedRow = r + 2;
                break;
              }
            }
          }
          var safeRowValues = (typeof sanitizeSpreadsheetCell_ === 'function')
            ? rowValues.map(sanitizeSpreadsheetCell_)
            : rowValues;
          if (updatedRow !== -1) {
            sh.getRange(updatedRow, 1, 1, safeRowValues.length).setValues([safeRowValues]);
          } else {
            sh.appendRow(safeRowValues);
          }
        }
      } catch (e) {
        Logger.log('ProjectCosting: Sheet write skipped/read-only (' + e.message + '); saved in Script Properties.');
      }
    }

    if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['PROJ', 'CAT_PO', 'CAT_PB', 'PO', 'PB', 'PR', 'BOM', 'OVERVIEW', 'SPT']);
    return { ok: true, data: projObj };
  }, PROJECT_COSTING_LOCK_TIMEOUT_MS, 'Another project save is currently processing. Please retry.');
}

/**
 * Persists a project cost entry into Script Properties AND `Project_Cost_Entries` sheet.
 * Validates inputs, acquires ScriptLock, prevents duplicate submissions, rejects writes to
 * deleted projects, optionally enforces the 95% hard stop atomically, and returns updated totals.
 */
function persistProjectCostEntry_(entryObj, options) {
  if (!entryObj || typeof entryObj !== 'object') {
    return errorResponse_('INVALID_INPUT', 'Project cost entry payload is required.');
  }

  var projectId = String(entryObj.projectId || '').trim();
  if (!projectId) {
    return errorResponse_('INVALID_INPUT', 'Project ID is required for project cost entry.');
  }

  var poCost = Math.round(parseMouldNum_(entryObj.poCost) * 100) / 100;
  var actualCost = Math.round(parseMouldNum_(entryObj.actualCost) * 100) / 100;
  if (!isFinite(poCost) || poCost < 0 || !isFinite(actualCost) || actualCost < 0) {
    return errorResponse_('INVALID_INPUT', 'PO cost and actual cost must be non-negative numbers.');
  }

  options = options || {};

  return withProjectCostingLock_(function() {
    var rawProjects = loadAllRawProjects_();
    var targetProject = null;
    for (var pi = 0; pi < rawProjects.length; pi++) {
      if (String(rawProjects[pi].projectId) === projectId) {
        targetProject = rawProjects[pi];
        break;
      }
    }

    var deletedIds = getDeletedProjectIdsStore_();
    if (!targetProject && deletedIds.indexOf(projectId) !== -1) {
      return errorResponse_('PROJECT_NOT_FOUND', 'Project "' + projectId + '" has been deleted.');
    }

    var storeEntries = getProjectCostEntriesStore_();
    var allEntries = loadAllRawProjectEntries_();
    var existingById = {};
    for (var ei = 0; ei < storeEntries.length; ei++) {
      if (storeEntries[ei] && storeEntries[ei].entryId) {
        existingById[String(storeEntries[ei].entryId).trim()] = true;
      }
    }
    for (var ai = 0; ai < allEntries.length; ai++) {
      if (allEntries[ai] && allEntries[ai].entryId) {
        existingById[String(allEntries[ai].entryId).trim()] = true;
      }
    }

    var cleanEntryId = String(entryObj.entryId || '').trim();
    if (cleanEntryId) {
      if (existingById[cleanEntryId]) {
        return errorResponse_('DUPLICATE_ENTRY', 'Project cost entry "' + cleanEntryId + '" already exists.');
      }
    } else {
      var seq = allEntries.length + 1;
      var ts = new Date().getTime();
      do {
        cleanEntryId = 'ENT-' + ts + '-' + seq;
        seq++;
      } while (existingById[cleanEntryId]);
    }

    var entryType = String(entryObj.entryType || 'PO').trim().toUpperCase();
    var section = String(entryObj.section || 'PURCHASE_COST').trim().toUpperCase();
    var description = String(entryObj.description || '').trim();
    var poNumber = String(entryObj.poNumber || '').trim();
    var poDate = formatMouldDate_(entryObj.poDate);

    if (poNumber && !options.allowDuplicate) {
      var normPo = poNumber.toUpperCase();
      var normDesc = description.toUpperCase();
      for (var di = 0; di < allEntries.length; di++) {
        var ex = allEntries[di];
        if (!ex) continue;
        if (String(ex.projectId || '').trim() === projectId &&
            String(ex.poNumber || '').trim().toUpperCase() === normPo &&
            String(ex.entryType || 'PO').trim().toUpperCase() === entryType &&
            String(ex.section || 'PURCHASE_COST').trim().toUpperCase() === section &&
            String(formatMouldDate_(ex.poDate) || '') === String(poDate || '') &&
            Math.round(parseMouldNum_(ex.poCost) * 100) / 100 === poCost &&
            Math.round(parseMouldNum_(ex.actualCost) * 100) / 100 === actualCost &&
            String(ex.description || '').trim().toUpperCase() === normDesc) {
          return errorResponse_('DUPLICATE_ENTRY', 'Duplicate project cost entry detected for PO "' + poNumber + '".');
        }
      }
    }

    if (options.enforceHardStop === true && poCost > 0) {
      if (!targetProject) {
        return errorResponse_('PROJECT_NOT_FOUND', 'Project "' + projectId + '" was not found.');
      }
      var preComputed = computeInternalProjectRecord_(targetProject, allEntries);
      var projectedPoCost = Math.round((preComputed.cumulativePoCost + poCost) * 100) / 100;
      var projectedPct = preComputed.operationalBudget > 0
        ? Number(((projectedPoCost / preComputed.operationalBudget) * 100).toFixed(2))
        : 100;
      if (preComputed.operationalBudget <= 0 || projectedPct >= MOULD_HARD_STOP_THRESHOLD || projectedPoCost >= preComputed.hardStopLimit) {
        return errorResponse_(
          'PROJECT_HARD_STOP_95',
          '95% Hard Stop enforced for project "' + projectId + '": cumulative PO cost would reach ' + projectedPct + '% (limit Rs.' + preComputed.hardStopLimit.toLocaleString('en-IN') + ').'
        );
      }
    }

    var normalizedEntry = {
      entryId: cleanEntryId,
      projectId: projectId,
      mouldNo: String(entryObj.mouldNo || '').trim(),
      entryType: entryType,
      section: section,
      description: description,
      reason: String(entryObj.reason || '').trim(),
      poNumber: poNumber,
      poDate: poDate,
      poCost: poCost,
      actualCost: actualCost,
      remarks: String(entryObj.remarks || '').trim(),
      enteredBy: String(entryObj.enteredBy || '').trim(),
      enteredAt: String(entryObj.enteredAt || new Date().toISOString()).trim()
    };

    storeEntries.push(normalizedEntry);
    if (!saveProjectCostEntriesStore_(storeEntries)) {
      return errorResponse_('PERSISTENCE_FAILED', 'Unable to save project cost entry to Script Properties.');
    }

    var wb = openMouldWorkbook_();
    if (wb) {
      try {
        var tabs = ensureProjectSheetTabs_(wb);
        var sh = tabs.entriesSheet;
        if (sh) {
          var entryRowValues = [
            normalizedEntry.entryId, normalizedEntry.projectId, normalizedEntry.mouldNo || '',
            normalizedEntry.entryType, normalizedEntry.section, normalizedEntry.description,
            normalizedEntry.reason || '', normalizedEntry.poNumber || '', normalizedEntry.poDate || '',
            normalizedEntry.poCost || 0, normalizedEntry.actualCost || 0, normalizedEntry.remarks || '',
            normalizedEntry.enteredBy || '', normalizedEntry.enteredAt || ''
          ];
          sh.appendRow(typeof sanitizeSpreadsheetCell_ === 'function' ? entryRowValues.map(sanitizeSpreadsheetCell_) : entryRowValues);
        }
      } catch (e) {
        Logger.log('ProjectCosting: Entry sheet append skipped (' + e.message + '); saved in Script Properties.');
      }
    }

    var updatedSummary = null;
    if (targetProject) {
      var refreshedEntries = loadAllRawProjectEntries_();
      updatedSummary = computeInternalProjectRecord_(targetProject, refreshedEntries);
    }
    if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['PROJ', 'PO', 'PB', 'PR', 'BOM', 'OVERVIEW', 'SPT']);

    return {
      ok: true,
      data: {
        entry: normalizedEntry,
        project: updatedSummary
      }
    };
  }, PROJECT_COSTING_LOCK_TIMEOUT_MS, 'Another project cost entry is currently processing. Please retry.');
}

// ─── 2. Operational Budget (40%) & Project Cost Computations ────────────────

function computeInternalProjectRecord_(rawProj, allEntries) {
  var fullAmount = Math.max(0, parseMouldNum_(rawProj.fullBudget));
  var operationalBudget = Math.round(fullAmount * MOULD_OPERATIONAL_BUDGET_RATIO * 100) / 100;
  var hardStopLimit = Math.round(operationalBudget * (MOULD_HARD_STOP_THRESHOLD / 100) * 100) / 100;

  var entries = [];
  var poEntries = [];
  var actualEntries = [];
  var ecnEntries = [];
  var revisionEntries = [];
  var mouldTagsMap = {};

  var cumulativePoCost = 0;
  var totalActualCost = 0;
  var ecnPoCost = 0;
  var ecnActualCost = 0;
  var revisionPoCost = 0;
  var purchasePoCost = 0;
  var jobWorkPoCost = 0;
  var generalPoCost = 0;

  for (var i = 0; i < (allEntries || []).length; i++) {
    var e = allEntries[i];
    if (!e || String(e.projectId) !== String(rawProj.projectId)) continue;
    if (String(e.status || '').trim().toUpperCase() === 'CANCELLED' || e.isCancelled === true) continue;

    var cloned = JSON.parse(JSON.stringify(e));
    var poVal = parseMouldNum_(cloned.poCost);
    var actVal = parseMouldNum_(cloned.actualCost);
    var sec = String(cloned.section || 'PURCHASE_COST').toUpperCase();

    cumulativePoCost += poVal;
    totalActualCost += actVal;

    if (sec === 'ECN') {
      ecnPoCost += poVal;
      ecnActualCost += actVal;
      ecnEntries.push(cloned);
    } else if (sec === 'REVISION') {
      revisionPoCost += poVal;
      revisionEntries.push(cloned);
    } else if (sec === 'JOB_WORK') {
      jobWorkPoCost += poVal;
    } else if (sec === 'GENERAL') {
      generalPoCost += poVal;
    } else {
      purchasePoCost += poVal;
    }

    if (poVal > 0) poEntries.push(cloned);
    if (actVal > 0) actualEntries.push(cloned);

    if (cloned.mouldNo) {
      var mKey = String(cloned.mouldNo).trim();
      if (!mouldTagsMap[mKey]) {
        mouldTagsMap[mKey] = { mouldNo: mKey, poCost: 0, actualCost: 0, entryCount: 0 };
      }
      mouldTagsMap[mKey].poCost = Math.round((mouldTagsMap[mKey].poCost + poVal) * 100) / 100;
      mouldTagsMap[mKey].actualCost = Math.round((mouldTagsMap[mKey].actualCost + actVal) * 100) / 100;
      mouldTagsMap[mKey].entryCount++;
    }

    entries.push(cloned);
  }

  cumulativePoCost = Math.round(cumulativePoCost * 100) / 100;
  totalActualCost = Math.round(totalActualCost * 100) / 100;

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
  if (hardStopActive) statusLabel = '95% Hard Stop Active';
  else if (highestThreshold !== null) statusLabel = highestThreshold + '% Threshold Crossed';

  var mouldRollups = Object.keys(mouldTagsMap).map(function(k) { return mouldTagsMap[k]; });

  return {
    projectId: rawProj.projectId,
    projectName: rawProj.projectName,
    customer: rawProj.customer || 'Unassigned',
    mouldNumber: rawProj.mouldNumber || '',
    status: rawProj.status || 'Active',
    notes: rawProj.notes || '',
    sourcePoRef: rawProj.sourcePoRef || '',
    sourceSheet: rawProj.sourceSheet || '',
    source: rawProj.source || 'DASHBOARD',
    createdBy: rawProj.createdBy || '',
    createdAt: rawProj.createdAt || '',
    updatedAt: rawProj.updatedAt || '',

    // Finance / Admin ONLY fields
    _fullAmount: fullAmount,
    _fullVariation: Math.round((fullAmount - cumulativePoCost) * 100) / 100,
    _fullRemaining: Math.max(0, Math.round((fullAmount - cumulativePoCost) * 100) / 100),

    // Operational Budget (100% total for all other users)
    operationalBudget: operationalBudget,
    hardStopLimit: hardStopLimit,
    cumulativePoCost: cumulativePoCost,
    purchasePoCost: Math.round(purchasePoCost * 100) / 100,
    jobWorkPoCost: Math.round(jobWorkPoCost * 100) / 100,
    generalPoCost: Math.round(generalPoCost * 100) / 100,
    ecnPoCost: Math.round(ecnPoCost * 100) / 100,
    revisionPoCost: Math.round(revisionPoCost * 100) / 100,
    remainingOperationalBudget: remainingOperationalBudget,
    operationalVariation: operationalVariation,
    remainingHardStopCapacity: remainingHardStopCapacity,
    utilizationPct: utilizationPct,
    hardStopActive: hardStopActive,
    crossedThresholds: crossedThresholds,
    highestThreshold: highestThreshold,
    nextThreshold: nextThreshold,
    statusLabel: statusLabel,

    // Actual Costs (strictly separate; excluded from thresholds & hard stop)
    totalActualCost: totalActualCost,
    actualVsPoVariance: Math.round((totalActualCost - cumulativePoCost) * 100) / 100,
    ecnActualCost: Math.round(ecnActualCost * 100) / 100,

    entryCount: entries.length,
    poCount: poEntries.length,
    actualEntryCount: actualEntries.length,
    ecnCount: ecnEntries.length,
    revisionCount: revisionEntries.length,
    mouldRollups: mouldRollups,
    entries: entries,
    actualEntries: actualEntries,
    ecnEntries: ecnEntries,
    revisionEntries: revisionEntries
  };
}

function getAllInternalProjectRecords_() {
  var projs = loadAllRawProjects_();
  var entries = loadAllRawProjectEntries_();
  return projs.map(function(p) {
    return computeInternalProjectRecord_(p, entries);
  });
}

// ─── 3. Strict Role-Based Sanitization ──────────────────────────────────────

function sanitizeProjectSummaryForUser_(p, canSeeFull, alertHistory) {
  alertHistory = alertHistory || {};
  var thresholdStatuses = p.crossedThresholds.map(function(th) {
    var key = 'PROJECT:' + p.projectId + ':' + th;
    var rec = alertHistory[key];
    return {
      threshold: th,
      alerted: !!rec,
      sentAt: rec ? rec.sentAt : null,
      emailStatus: rec ? rec.emailStatus : 'PENDING'
    };
  });

  var out = {
    projectId: p.projectId,
    projectName: p.projectName,
    customer: p.customer,
    mouldNumber: p.mouldNumber || '',
    linkedTrackerId: p.linkedTrackerId || '',
    status: p.status,
    notes: p.notes,
    sourcePoRef: p.sourcePoRef || '',
    sourceSheet: p.sourceSheet || '',
    source: p.source,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,

    budgetAmount: p.operationalBudget,
    operationalBudget: p.operationalBudget,
    hardStopLimit: p.hardStopLimit,
    cumulativePoCost: p.cumulativePoCost,
    purchasePoCost: p.purchasePoCost,
    jobWorkPoCost: p.jobWorkPoCost,
    generalPoCost: p.generalPoCost,
    ecnPoCost: p.ecnPoCost,
    revisionPoCost: p.revisionPoCost,
    remainingBudget: p.remainingOperationalBudget,
    budgetVariation: p.operationalVariation,
    remainingHardStopCapacity: p.remainingHardStopCapacity,
    utilizationPct: p.utilizationPct,
    hardStopActive: p.hardStopActive,
    crossedThresholds: p.crossedThresholds.slice(),
    thresholdStatuses: thresholdStatuses,
    highestThreshold: p.highestThreshold,
    nextThreshold: p.nextThreshold,
    statusLabel: p.statusLabel,

    totalActualCost: p.totalActualCost,
    actualVsPoVariance: p.actualVsPoVariance,
    ecnActualCost: p.ecnActualCost,

    entryCount: p.entryCount,
    poCount: p.poCount,
    actualEntryCount: p.actualEntryCount,
    ecnCount: p.ecnCount,
    revisionCount: p.revisionCount,
    mouldCount: p.mouldRollups.length
  };

  if (canSeeFull) {
    out.canViewFullAmount = true;
    out.fullAmount = p._fullAmount;
    out.fullVariation = p._fullVariation;
    out.fullRemaining = p._fullRemaining;
    out.operationalRatioPct = Math.round(MOULD_OPERATIONAL_BUDGET_RATIO * 100);
  } else {
    out.canViewFullAmount = false;
  }

  return out;
}

function sanitizeProjectAlertsForUser_(alerts, canSeeFull) {
  return (alerts || []).map(function(a) {
    var out = {
      id: a.id,
      projectId: a.projectId,
      projectName: a.projectName,
      customer: a.customer,
      threshold: (a.threshold === null || a.threshold === undefined) ? null : a.threshold,
      alertType: a.alertType || 'THRESHOLD',
      alertOrigin: a.alertOrigin || 'AUTOMATIC',
      severity: a.severity || ((a.threshold && a.threshold >= 90) ? 'CRITICAL' : ((a.threshold && a.threshold >= 60) ? 'WARNING' : 'INFO')),
      alertLabel: a.alertLabel || (a.threshold !== null && a.threshold !== undefined ? (a.threshold + '% PO Threshold') : 'Manual Alert'),
      budgetAmount: a.operationalBudget,
      cumulativePoCost: a.cumulativePoCost,
      remainingBudget: a.remainingOperationalBudget,
      remainingHardStopCapacity: a.remainingHardStopCapacity,
      utilizationPct: a.utilizationPct,
      totalActualCost: a.totalActualCost || 0,
      poNumber: a.poNumber || '',
      alertStatus: a.alertStatus || 'ACTIVE',
      emailStatus: a.emailStatus || 'DASHBOARD_ONLY',
      triggeredBy: a.triggeredBy || '',
      timestamp: a.timestamp,
      message: a.operationalMessage || ''
    };
    if (canSeeFull) {
      out.fullAmount = a.fullAmount;
      out.financeMessage = a.financeMessage || '';
    }
    return out;
  });
}

function sanitizeProjectDetailForUser_(p, canSeeFull, alertHistory, projectAlerts) {
  var detail = sanitizeProjectSummaryForUser_(p, canSeeFull, alertHistory);
  detail.entries = (p.entries || []).slice().reverse();
  detail.actualEntries = (p.actualEntries || []).slice().reverse();
  detail.ecnEntries = (p.ecnEntries || []).slice().reverse();
  detail.revisionEntries = (p.revisionEntries || []).slice().reverse();
  detail.mouldRollups = (p.mouldRollups || []).slice();
  detail.alerts = sanitizeProjectAlertsForUser_(projectAlerts, canSeeFull);
  return detail;
}

function normalizeProjectMouldKey_(val) {
  return String(val || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function findMatchingSalesTrackerRowForProject_(trackerId, mouldNumber) {
  if (typeof loadSalesProjectTrackerRowsReadOnly_ !== 'function') return null;
  var loaded = loadSalesProjectTrackerRowsReadOnly_();
  var sptRows = (loaded && Array.isArray(loaded.rows)) ? loaded.rows : [];
  if (!sptRows.length) return null;

  var tid = String(trackerId || '').trim();
  if (tid) {
    for (var i = 0; i < sptRows.length; i++) {
      if (sptRows[i] && String(sptRows[i].trackerId || '').trim() === tid) {
        return sptRows[i];
      }
    }
  }

  var mNorm = normalizeProjectMouldKey_(mouldNumber);
  if (mNorm) {
    for (var j = 0; j < sptRows.length; j++) {
      var sr = sptRows[j];
      if (!sr) continue;
      if (normalizeProjectMouldKey_(sr.mouldNumber || sr.toolNumber) === mNorm ||
          normalizeProjectMouldKey_(sr.toolNumber) === mNorm) {
        return sr;
      }
    }
  }
  return null;
}

function linkSalesTrackerRowToProjectId_(trackerId, mouldNumber, projectId) {
  if (!projectId || typeof loadSalesProjectTrackerRowsReadOnly_ !== 'function' || typeof persistSalesTrackerRows_ !== 'function') {
    return false;
  }
  try {
    var loaded = loadSalesProjectTrackerRowsReadOnly_();
    var rows = (loaded && Array.isArray(loaded.rows)) ? loaded.rows.slice() : [];
    if (!rows.length) return false;

    var tid = String(trackerId || '').trim();
    var mNorm = normalizeProjectMouldKey_(mouldNumber);
    var targetIdx = -1;

    if (tid) {
      for (var i = 0; i < rows.length; i++) {
        if (rows[i] && String(rows[i].trackerId || '').trim() === tid) {
          targetIdx = i;
          break;
        }
      }
    }
    if (targetIdx === -1 && mNorm) {
      for (var j = 0; j < rows.length; j++) {
        if (!rows[j]) continue;
        if (normalizeProjectMouldKey_(rows[j].mouldNumber || rows[j].toolNumber) === mNorm ||
            normalizeProjectMouldKey_(rows[j].toolNumber) === mNorm) {
          targetIdx = j;
          break;
        }
      }
    }
    if (targetIdx === -1) return false;
    if (String(rows[targetIdx].linkedProjectId || '').trim() === String(projectId)) return true;

    rows[targetIdx] = JSON.parse(JSON.stringify(rows[targetIdx]));
    rows[targetIdx].linkedProjectId = String(projectId);
    var res = persistSalesTrackerRows_(rows);
    return Boolean(res && res.ok);
  } catch (eLink) {
    Logger.log('ProjectCosting: linkSalesTrackerRowToProjectId_ skipped: ' + eLink.message);
    return false;
  }
}

function buildSalesMoldsCatalogForProjects_(allProjects, userProfile, canSeeFull) {
  if (typeof loadSalesProjectTrackerRowsReadOnly_ !== 'function') return [];
  var caps = (typeof getSalesAndProjectRoleCapabilities_ === 'function')
    ? getSalesAndProjectRoleCapabilities_(userProfile)
    : null;
  if (!caps || !caps.canViewSalesTracker) return [];

  var loaded = loadSalesProjectTrackerRowsReadOnly_();
  var sptRows = (loaded && Array.isArray(loaded.rows)) ? loaded.rows : [];
  if (!sptRows.length) return [];

  var projById = {};
  var projByMould = {};
  (allProjects || []).forEach(function(p) {
    if (!p || !p.projectId) return;
    projById[String(p.projectId).trim()] = p;
    var mk = normalizeProjectMouldKey_(p.mouldNumber);
    if (mk) {
      if (!projByMould[mk]) projByMould[mk] = [];
      projByMould[mk].push(p);
    }
  });

  var out = [];
  for (var i = 0; i < sptRows.length; i++) {
    var sr = sptRows[i];
    if (!sr) continue;
    var safeSr = (typeof sanitizeSalesTrackerRowForCapabilities_ === 'function')
      ? sanitizeSalesTrackerRowForCapabilities_(sr, caps)
      : sr;
    var mouldNo = String(safeSr.mouldNumber || safeSr.toolNumber || '').trim();
    if (!mouldNo) continue;

    var matchedProj = (safeSr.linkedProjectId && projById[String(safeSr.linkedProjectId).trim()]) || null;
    if (!matchedProj) {
      var candList = projByMould[normalizeProjectMouldKey_(mouldNo)] || [];
      for (var c = 0; c < candList.length; c++) {
        if (!String(candList[c].sourcePoRef || '').trim()) {
          matchedProj = candList[c];
          break;
        }
      }
      if (!matchedProj && candList.length > 0) matchedProj = candList[0];
    }

    var canAmt = Boolean(canSeeFull || (caps && caps.canViewFinancialAmounts !== false));
    var mouldCostVal = canAmt ? (Math.round((Number(safeSr.mouldCost) || 0) * 100) / 100) : null;
    out.push({
      trackerId: String(safeSr.trackerId || '').trim(),
      mouldNumber: mouldNo,
      toolNumber: String(safeSr.toolNumber || mouldNo).trim(),
      customerName: String(safeSr.customerName || '').trim(),
      projectName: String(safeSr.projectName || '').trim(),
      mouldCost: mouldCostVal,
      currentStatus: String(safeSr.currentStatus || 'Active').trim() || 'Active',
      mouldStatus: String(safeSr.mouldStatus || '').trim(),
      trialStatus: String(safeSr.trialStatus || 'Pending').trim(),
      eligibleStage: String(safeSr.eligibleStage || safeSr.operationalMilestone || '').trim(),
      milestoneNote: String(safeSr.milestoneNote || '').trim(),
      linkedProjectId: matchedProj ? matchedProj.projectId : String(safeSr.linkedProjectId || '').trim(),
      existingProjectId: matchedProj ? matchedProj.projectId : '',
      existingProjectName: matchedProj ? (matchedProj.projectName || '') : '',
      existingCustomer: matchedProj ? (matchedProj.customer || '') : '',
      existingSourcePoRef: matchedProj ? (matchedProj.sourcePoRef || '') : '',
      existingStatus: matchedProj ? (matchedProj.status || 'Active') : '',
      existingNotes: matchedProj ? (matchedProj.notes || '') : '',
      hasExistingPo: Boolean(matchedProj && String(matchedProj.sourcePoRef || '').trim())
    });
  }

  out.sort(function(a, b) {
    var aRank = !a.existingProjectId ? 0 : (!a.hasExistingPo ? 1 : 2);
    var bRank = !b.existingProjectId ? 0 : (!b.hasExistingPo ? 1 : 2);
    if (aRank !== bRank) return aRank - bRank;
    return String(a.mouldNumber || '').localeCompare(String(b.mouldNumber || ''), undefined, { numeric: true });
  });
  return out;
}

function attachSalesTrackerSummariesToProjects_(items, userProfile) {
  if (!items || !items.length) return;
  if (typeof loadSalesProjectTrackerRowsReadOnly_ !== 'function') return;
  var caps = (typeof getSalesAndProjectRoleCapabilities_ === 'function')
    ? getSalesAndProjectRoleCapabilities_(userProfile)
    : null;
  if (!caps || !caps.canViewSalesTracker) return;

  var loaded = loadSalesProjectTrackerRowsReadOnly_();
  var sptRows = (loaded && Array.isArray(loaded.rows)) ? loaded.rows : [];
  if (!sptRows.length) return;

  var byId = {};
  var byTool = {};
  for (var i = 0; i < sptRows.length; i++) {
    var sr = sptRows[i];
    if (!sr) continue;
    var safeSr = (typeof sanitizeSalesTrackerRowForCapabilities_ === 'function')
      ? sanitizeSalesTrackerRowForCapabilities_(sr, caps)
      : sr;
    if (safeSr.trackerId) byId[String(safeSr.trackerId).trim()] = safeSr;
    var tk = normalizeProjectMouldKey_(safeSr.mouldNumber || safeSr.toolNumber);
    if (tk && !byTool[tk]) byTool[tk] = safeSr;
  }

  for (var j = 0; j < items.length; j++) {
    var p = items[j];
    if (!p) continue;
    var match = (p.linkedTrackerId && byId[String(p.linkedTrackerId).trim()]) || null;
    if (!match && p.mouldNumber) {
      var mk = normalizeProjectMouldKey_(p.mouldNumber);
      if (mk && byTool[mk]) match = byTool[mk];
    }
    if (match) {
      p.linkedTrackerId = match.trackerId;
      p.salesTracker = match;
    }
  }
}

// ─── 4. Project Dashboard Alert Formatter & Engine (No Email Sending) ────────

function formatProjectThresholdAlertMessage_(p, thresholdsList, poRef, includeFullAmount) {
  var sorted = (thresholdsList || []).slice().sort(function(a, b) { return a - b; });
  var thLabel = sorted.map(function(t) { return t + '%'; }).join(', ');

  var lines = [
    'Project Cost Threshold Alert — ' + p.projectId + ' (' + p.projectName + ')',
    'Customer: ' + p.customer,
    'Newly Crossed Threshold(s): ' + thLabel,
    'Triggering PO Reference: ' + (poRef || 'Project Threshold Check'),
    '------------------------------------------------------------'
  ];

  if (includeFullAmount) {
    lines.push('Finance/Admin Full Project Budget: Rs.' + Number(p._fullAmount).toLocaleString('en-IN'));
    lines.push('Operational Budget (40%): Rs.' + Number(p.operationalBudget).toLocaleString('en-IN'));
  } else {
    lines.push('Approved Project Budget (100%): Rs.' + Number(p.operationalBudget).toLocaleString('en-IN'));
  }

  lines.push('Cumulative PO Cost: Rs.' + Number(p.cumulativePoCost).toLocaleString('en-IN') + ' (' + p.utilizationPct + '%)');
  lines.push('Remaining Budget: Rs.' + Number(p.remainingOperationalBudget).toLocaleString('en-IN'));
  lines.push('Remaining Capacity Before 95% Hard Stop: Rs.' + Number(p.remainingHardStopCapacity).toLocaleString('en-IN'));
  lines.push('Actual Cost (Tracked Separately): Rs.' + Number(p.totalActualCost).toLocaleString('en-IN'));
  if (p.hardStopActive) {
    lines.push('STATUS: 95% HARD STOP ACTIVE — Further new PO entries for this project are blocked.');
  }

  return lines.join('\n');
}

function formatManualProjectAlertMessage_(p, customMessage, severity, poRef, includeFullAmount) {
  var lines = [
    'Manual Project Dashboard Alert [' + severity + '] — ' + p.projectId + ' (' + p.projectName + ')',
    'Customer: ' + p.customer,
    'Note: ' + customMessage
  ];
  if (poRef) lines.push('Related PO Reference: ' + poRef);
  lines.push('------------------------------------------------------------');
  if (includeFullAmount) {
    lines.push('Finance/Admin Full Project Budget: Rs.' + Number(p._fullAmount).toLocaleString('en-IN'));
    lines.push('Operational Budget (40%): Rs.' + Number(p.operationalBudget).toLocaleString('en-IN'));
  } else {
    lines.push('Approved Project Budget (100%): Rs.' + Number(p.operationalBudget).toLocaleString('en-IN'));
  }
  lines.push('Cumulative PO Cost: Rs.' + Number(p.cumulativePoCost).toLocaleString('en-IN') + ' (' + p.utilizationPct + '%)');
  lines.push('Remaining Budget: Rs.' + Number(p.remainingOperationalBudget).toLocaleString('en-IN'));
  lines.push('Remaining Capacity Before 95% Hard Stop: Rs.' + Number(p.remainingHardStopCapacity).toLocaleString('en-IN'));
  return lines.join('\n');
}

function processNewlyCrossedProjectThresholds_(p, poRef, triggeredByEmail, options) {
  options = options || {};
  var origin = String(options.alertOrigin || 'AUTOMATIC').toUpperCase();
  var lockTimeout = (typeof options.lockTimeoutMs === 'number') ? options.lockTimeoutMs : PROJECT_COSTING_LOCK_TIMEOUT_MS;

  var lockRes = withProjectCostingLock_(function() {
    var history = getProjectAlertHistory_();
    var inAppAlerts = getProjectInAppAlerts_();

    var crossed = (p.crossedThresholds || []).slice().sort(function(a, b) { return a - b; });
    var newlyCrossed = [];
    for (var i = 0; i < crossed.length; i++) {
      var key = 'PROJECT:' + p.projectId + ':' + crossed[i];
      if (!history[key]) newlyCrossed.push(crossed[i]);
    }

    if (newlyCrossed.length === 0) {
      return {
        ok: true,
        newlyCrossed: [],
        alertResult: { count: 0, status: 'ALREADY_ALERTED', origin: origin }
      };
    }

    var nowIso = new Date().toISOString();
    for (var j = 0; j < newlyCrossed.length; j++) {
      var thVal = newlyCrossed[j];
      var dKey = 'PROJECT:' + p.projectId + ':' + thVal;
      var severity = thVal >= 90 ? 'CRITICAL' : (thVal >= 60 ? 'WARNING' : 'INFO');

      history[dKey] = {
        triggeredAt: nowIso,
        poNumber: poRef || 'CHECK',
        alertStatus: 'DASHBOARD_ACTIVE',
        emailStatus: 'DASHBOARD_ONLY',
        alertOrigin: origin
      };

      inAppAlerts.push({
        id: 'PA-' + new Date().getTime() + '-' + j,
        projectId: p.projectId,
        projectName: p.projectName,
        customer: p.customer,
        alertType: 'THRESHOLD',
        alertOrigin: origin,
        severity: severity,
        alertLabel: thVal + '% PO Threshold Crossed',
        threshold: thVal,
        fullAmount: p._fullAmount,
        operationalBudget: p.operationalBudget,
        cumulativePoCost: p.cumulativePoCost,
        remainingOperationalBudget: p.remainingOperationalBudget,
        remainingHardStopCapacity: p.remainingHardStopCapacity,
        utilizationPct: p.utilizationPct,
        totalActualCost: p.totalActualCost,
        poNumber: poRef || 'CHECK',
        alertStatus: 'ACTIVE',
        emailStatus: 'DASHBOARD_ONLY',
        triggeredBy: triggeredByEmail || 'SYSTEM',
        timestamp: nowIso,
        operationalMessage: formatProjectThresholdAlertMessage_(p, [thVal], poRef, false),
        financeMessage: formatProjectThresholdAlertMessage_(p, [thVal], poRef, true)
      });
    }

    saveProjectAlertHistory_(history);
    saveProjectInAppAlerts_(inAppAlerts);

    return {
      ok: true,
      newlyCrossed: newlyCrossed,
      alertResult: { count: newlyCrossed.length, status: 'DASHBOARD_ONLY', origin: origin }
    };
  }, lockTimeout);

  if (lockRes && lockRes.ok === false && !lockRes.newlyCrossed) {
    return {
      newlyCrossed: [],
      alertResult: { count: 0, status: 'LOCK_CONTENTION_SKIPPED', origin: origin }
    };
  }
  return {
    newlyCrossed: (lockRes && lockRes.newlyCrossed) || [],
    alertResult: (lockRes && lockRes.alertResult) || { count: 0, status: 'ALREADY_ALERTED', origin: origin }
  };
}

/**
 * Automatically ensures dashboard alerts exist for every crossed threshold across projects,
 * catching budget updates or PO cost entries synced from Google Sheets as well as portal entries.
 */
function ensureAutomaticProjectThresholdAlerts_(allProjects, actorEmail) {
  if (!allProjects || allProjects.length === 0) return 0;
  var history = getProjectAlertHistory_();
  var unalertedProjects = [];

  for (var i = 0; i < allProjects.length; i++) {
    var p = allProjects[i];
    if (!p || !p.crossedThresholds || p.crossedThresholds.length === 0) continue;
    var hasUnalerted = false;
    for (var j = 0; j < p.crossedThresholds.length; j++) {
      var key = 'PROJECT:' + p.projectId + ':' + p.crossedThresholds[j];
      if (!history[key]) {
        hasUnalerted = true;
        break;
      }
    }
    if (hasUnalerted) {
      unalertedProjects.push(p);
    }
  }

  if (unalertedProjects.length === 0) return 0;

  var lockRes = withProjectCostingLock_(function() {
    var count = 0;
    for (var u = 0; u < unalertedProjects.length; u++) {
      var proj = unalertedProjects[u];
      var res = processNewlyCrossedProjectThresholds_(
        proj,
        proj.sourcePoRef || 'AUTO_THRESHOLD_CHECK',
        actorEmail || 'SYSTEM',
        { alertOrigin: 'AUTOMATIC' }
      );
      count += (res.newlyCrossed && res.newlyCrossed.length) || 0;
    }
    return { ok: true, count: count };
  }, 3000);

  return (lockRes && lockRes.ok) ? lockRes.count : 0;
}

// ─── 5. Public Project Costing Operations ───────────────────────────────────

function getProjectsDashboardData_(userProfile, filters) {
  var authErr = (typeof enforceMouldCostingAccess_ === 'function') ? enforceMouldCostingAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  filters = filters || {};
  var projSyncTok = (typeof getCompositeSyncToken_ === 'function')
    ? (getCompositeSyncToken_(['PROJ', 'SPT', 'PO', 'OVERVIEW']) + ':' + (typeof getWorkbookRefVersion_ === 'function' ? getWorkbookRefVersion_(typeof getMouldWorkbookId_ === 'function' ? getMouldWorkbookId_() : '') : '0'))
    : '';
  var hasFilterSubset = Boolean(filters.search || filters.mouldNumber || filters.projectId || filters.projectName || filters.customer || filters.projectStatus || (filters.status && filters.status !== 'ALL'));
  if (!filters.forceRefresh && !hasFilterSubset && filters.syncToken && projSyncTok && String(filters.syncToken) === String(projSyncTok)) {
    return {
      ok: true,
      notModified: true,
      syncToken: projSyncTok,
      serverTime: new Date().toISOString()
    };
  }
  var canSeeFull = canViewFullMouldAmount_(userProfile);
  var allProjects = getAllInternalProjectRecords_();
  ensureAutomaticProjectThresholdAlerts_(allProjects, userProfile.email);
  var history = getProjectAlertHistory_();
  var rawAlerts = getProjectInAppAlerts_();

  var totalFullBudget = 0;
  var totalOperationalBudget = 0;
  var totalCumulativePoCost = 0;
  var totalActualCost = 0;
  var totalRemainingOperational = 0;
  var hardStoppedCount = 0;
  var alertActiveCount = 0;
  var normalCount = 0;
  var hasEcnCount = 0;
  var mouldNumbersMap = {};
  var projectIdsMap = {};
  var projectNamesMap = {};
  var customersMap = {};
  var statusesMap = {};

  var sanitizedProjects = [];
  var search = String(filters.search || '').trim().toLowerCase();
  var statusFilter = String(filters.status || 'ALL').trim().toUpperCase();
  var mouldFilter = String(filters.mouldNumber || '').trim().toLowerCase();
  var projectIdFilter = String(filters.projectId || '').trim().toLowerCase();
  var projectNameFilter = String(filters.projectName || '').trim().toLowerCase();
  var customerFilter = String(filters.customer || '').trim().toLowerCase();
  var projectStatusFilter = String(filters.projectStatus || '').trim().toLowerCase();

  for (var i = 0; i < allProjects.length; i++) {
    var p = allProjects[i];
    totalFullBudget += p._fullAmount;
    totalOperationalBudget += p.operationalBudget;
    totalCumulativePoCost += p.cumulativePoCost;
    totalActualCost += p.totalActualCost;
    totalRemainingOperational += p.remainingOperationalBudget;

    if (p.hardStopActive) hardStoppedCount++;
    else if (p.crossedThresholds.length > 0) alertActiveCount++;
    else normalCount++;
    if (p.ecnCount > 0 || p.revisionCount > 0 || p.notes) hasEcnCount++;
    if (p.mouldNumber) mouldNumbersMap[String(p.mouldNumber).trim()] = true;
    if (p.projectId) projectIdsMap[String(p.projectId).trim()] = true;
    if (p.projectName) projectNamesMap[String(p.projectName).trim()] = true;
    if (p.customer) customersMap[String(p.customer).trim()] = true;
    if (p.status) statusesMap[String(p.status).trim()] = true;

    if (search) {
      var hay = (p.projectId + ' ' + p.projectName + ' ' + p.customer + ' ' + (p.mouldNumber || '')).toLowerCase();
      if (hay.indexOf(search) === -1) continue;
    }

    if (mouldFilter && String(p.mouldNumber || '').trim().toLowerCase() !== mouldFilter) continue;
    if (projectIdFilter && String(p.projectId || '').trim().toLowerCase().indexOf(projectIdFilter) === -1) continue;
    if (projectNameFilter && String(p.projectName || '').trim().toLowerCase().indexOf(projectNameFilter) === -1) continue;
    if (customerFilter && String(p.customer || '').trim().toLowerCase().indexOf(customerFilter) === -1) continue;
    if (projectStatusFilter && String(p.status || '').trim().toLowerCase() !== projectStatusFilter) continue;

    if (statusFilter === 'HARD_STOP' && !p.hardStopActive) continue;
    if (statusFilter === 'ALERT_ACTIVE' && (p.hardStopActive || p.crossedThresholds.length === 0)) continue;
    if (statusFilter === 'NORMAL' && (p.hardStopActive || p.crossedThresholds.length > 0)) continue;
    if (statusFilter === 'HAS_ECN' && p.ecnCount === 0 && p.revisionCount === 0 && !p.notes) continue;

    sanitizedProjects.push(sanitizeProjectSummaryForUser_(p, canSeeFull, history));
  }

  var availableMouldNumbers = Object.keys(mouldNumbersMap).sort();
  var availableProjectIds = Object.keys(projectIdsMap).sort();
  var availableProjectNames = Object.keys(projectNamesMap).sort();
  var availableCustomers = Object.keys(customersMap).sort();
  var availableStatuses = Object.keys(statusesMap).sort();

  var overallPct = totalOperationalBudget > 0
    ? Number(((totalCumulativePoCost / totalOperationalBudget) * 100).toFixed(2))
    : 0;

  var summary = {
    totalProjects: allProjects.length,
    filteredCount: sanitizedProjects.length,
    operationalBudgetTotal: Math.round(totalOperationalBudget * 100) / 100,
    budgetTotal: Math.round(totalOperationalBudget * 100) / 100,
    cumulativePoCostTotal: Math.round(totalCumulativePoCost * 100) / 100,
    remainingOperationalTotal: Math.round(totalRemainingOperational * 100) / 100,
    totalActualCost: Math.round(totalActualCost * 100) / 100,
    overallUtilizationPct: overallPct,
    hardStoppedCount: hardStoppedCount,
    alertActiveCount: alertActiveCount,
    normalCount: normalCount,
    hasEcnCount: hasEcnCount,
    availableMouldNumbers: availableMouldNumbers,
    availableProjectIds: availableProjectIds,
    availableProjectNames: availableProjectNames,
    availableCustomers: availableCustomers,
    availableStatuses: availableStatuses,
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

  var sanitizedAlerts = sanitizeProjectAlertsForUser_(rawAlerts, canSeeFull);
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
      targetEntity: 'PROJECT_COSTING_DASHBOARD',
      summary: 'Finance/Admin read full-budget Project Costing dashboard (' + sanitizedProjects.length + ' projects).',
      meta: { projectCount: sanitizedProjects.length }
    });
  }

  attachSalesTrackerSummariesToProjects_(sanitizedProjects, userProfile);
  var salesMoldsCatalog = buildSalesMoldsCatalogForProjects_(allProjects, userProfile, canSeeFull);
  var poSuggestions = [];
  if (canSeeFull) {
    try {
      poSuggestions = buildPoSourceCatalog_().map(function(src) {
        return {
          poRef: src.poRef,
          sourceSheet: src.sourceSheet,
          customer: src.customer,
          projectName: src.projectName,
          mouldNumber: src.mouldNumber || '',
          fullBudget: src.fullBudget,
          poDate: src.poDate || '',
          alreadyLinked: Boolean(src.alreadyLinked),
          alreadyLinkedProjectId: src.alreadyLinkedProjectId || ''
        };
      });
    } catch (ePoSug) {
      Logger.log('ProjectCosting: PO suggestions lookup skipped: ' + ePoSug.message);
      poSuggestions = [];
    }
  }

  return {
    ok: true,
    syncToken: projSyncTok,
    serverTime: new Date().toISOString(),
    data: {
      summary: summary,
      projects: sanitizedProjects,
      alerts: sanitizedAlerts,
      salesMolds: salesMoldsCatalog,
      poSuggestions: poSuggestions
    }
  };
}

function getProjectDetailForUser_(userProfile, projectId) {
  var authErr = (typeof enforceMouldCostingAccess_ === 'function') ? enforceMouldCostingAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  if (!projectId) {
    return errorResponse_('INVALID_INPUT', 'Project ID is required.');
  }

  var canSeeFull = canViewFullMouldAmount_(userProfile);
  var allProjects = getAllInternalProjectRecords_();
  ensureAutomaticProjectThresholdAlerts_(allProjects, userProfile.email);
  var history = getProjectAlertHistory_();
  var allAlerts = getProjectInAppAlerts_();
  var target = null;

  for (var i = 0; i < allProjects.length; i++) {
    if (String(allProjects[i].projectId) === String(projectId).trim()) {
      target = allProjects[i];
      break;
    }
  }
  if (!target) {
    return errorResponse_('PROJECT_NOT_FOUND', 'Project "' + projectId + '" was not found.');
  }

  var projAlerts = allAlerts.filter(function(a) {
    return String(a.projectId) === String(target.projectId);
  }).sort(function(a, b) {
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
      targetEntity: 'PROJECT_DETAIL',
      resourceId: target.projectId,
      summary: 'Finance/Admin viewed full-budget detail for project ' + target.projectId + '.'
    });
  }

  var detailOut = sanitizeProjectDetailForUser_(target, canSeeFull, history, projAlerts);
  attachSalesTrackerSummariesToProjects_([detailOut], userProfile);

  return {
    ok: true,
    data: detailOut
  };
}

/**
 * Creates or updates a real project and its Finance/Admin Full Budget.
 * Strictly restricted server-side to Finance & Admin users.
 */
function saveProjectForUser_(userProfile, payload, options) {
  var authErr = (typeof enforceMouldCostingAccess_ === 'function') ? enforceMouldCostingAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  if (!canViewFullMouldAmount_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Finance or Admin users can create or edit project budgets.');
  }

  if (!payload || typeof payload !== 'object') {
    return errorResponse_('INVALID_INPUT', 'Project payload is required.');
  }

  var projectName = String(payload.projectName || '').trim();
  var customer = String(payload.customer || '').trim() || 'Unassigned';
  var fullBudget = parseMouldNum_(payload.fullBudget);
  var status = String(payload.status || 'Active').trim();
  if (status !== 'Closed') status = 'Active';
  var notes = String(payload.notes || '').trim();

  var requestedProjectId = String(payload.projectId || '').trim();
  var requestedTrackerId = String(payload.linkedTrackerId || '').trim();
  var mouldNumberInput = String(payload.mouldNumber || '').trim();
  var matchedSalesRow = findMatchingSalesTrackerRowForProject_(requestedTrackerId, mouldNumberInput);
  if (matchedSalesRow && payload.lockBudgetToSalesMould === true) {
    var bdMouldCost = parseMouldNum_(matchedSalesRow.mouldCost);
    if (isFinite(bdMouldCost) && bdMouldCost > 0) {
      fullBudget = Math.round(bdMouldCost * 100) / 100;
    }
  }

  if (!projectName) return errorResponse_('INVALID_INPUT', 'Project name is required.');
  if (!isFinite(fullBudget) || fullBudget <= 0) return errorResponse_('INVALID_INPUT', 'Full project budget must be greater than zero.');
  var sourcePoRefInput = String(payload.sourcePoRef || '').trim();
  if (payload.requirePoNumber === true && !sourcePoRefInput) {
    return errorResponse_('INVALID_INPUT', 'PO Number is required.');
  }
  if (typeof validateFreeTextFields_ === 'function') {
    var projTxtErr = validateFreeTextFields_([
      [projectName, 'Project name', 200, false],
      [customer, 'Customer name', 200, false],
      [mouldNumberInput, 'Mould number', 60, false],
      [sourcePoRefInput, 'Source PO reference', 200, false],
      [notes, 'Project notes', 1000, true]
    ]);
    if (projTxtErr) return projTxtErr;
  }

  options = options || {};
  var expectedUpdatedAt = payload.expectedUpdatedAt ? String(payload.expectedUpdatedAt).trim() : '';

  return withProjectCostingLock_(function() {
    var existing = loadAllRawProjects_();
    var projectId = requestedProjectId;
    var existingRec = null;

    // Option A: When auto-linking to an existing project for this BD mold, resolve existing projectId first
    if (!projectId && payload.autoLinkExistingMouldProject === true) {
      var targetTrackerId = matchedSalesRow ? String(matchedSalesRow.trackerId || '').trim() : requestedTrackerId;
      var targetMouldNorm = normalizeProjectMouldKey_(mouldNumberInput || (matchedSalesRow && (matchedSalesRow.mouldNumber || matchedSalesRow.toolNumber)));
      var matchedCandidate = null;
      if (matchedSalesRow && matchedSalesRow.linkedProjectId) {
        for (var ml = 0; ml < existing.length; ml++) {
          if (String(existing[ml].projectId) === String(matchedSalesRow.linkedProjectId)) {
            matchedCandidate = existing[ml];
            break;
          }
        }
      }
      if (!matchedCandidate && targetTrackerId) {
        for (var tl = 0; tl < existing.length; tl++) {
          if (String(existing[tl].linkedTrackerId || '').trim() === targetTrackerId) {
            matchedCandidate = existing[tl];
            break;
          }
        }
      }
      if (!matchedCandidate && targetMouldNorm) {
        for (var k = 0; k < existing.length; k++) {
          if (normalizeProjectMouldKey_(existing[k].mouldNumber) === targetMouldNorm) {
            if (!String(existing[k].sourcePoRef || '').trim()) {
              matchedCandidate = existing[k];
              break;
            }
            if (!matchedCandidate) matchedCandidate = existing[k];
          }
        }
      }
      if (matchedCandidate) {
        projectId = matchedCandidate.projectId;
      }
    }

    if (sourcePoRefInput && !options.allowDuplicatePoRef) {
      for (var d = 0; d < existing.length; d++) {
        if (projectId && String(existing[d].projectId) === projectId) continue;
        if (hasProjectSourcePoRefMatch_(existing[d].sourcePoRef, sourcePoRefInput)) {
          return errorResponse_(
            'DUPLICATE_PROJECT',
            'Project "' + existing[d].projectId + '" already exists for PO "' + sourcePoRefInput + '".'
          );
        }
      }
    }

    if (!projectId) {
      var maxNum = 0;
      for (var i = 0; i < existing.length; i++) {
        var m = /^PRJ-(\d+)$/i.exec(existing[i].projectId);
        if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
      }
      var nextNum = String(maxNum + 1);
      while (nextNum.length < 3) nextNum = '0' + nextNum;
      projectId = 'PRJ-' + nextNum;
    } else {
      for (var j = 0; j < existing.length; j++) {
        if (String(existing[j].projectId) === projectId) {
          existingRec = existing[j];
          break;
        }
      }
      if (expectedUpdatedAt && existingRec && existingRec.updatedAt && String(existingRec.updatedAt) !== expectedUpdatedAt) {
        return errorResponse_(
          'CONCURRENT_MODIFICATION',
          'Project "' + projectId + '" was updated by another user. Please refresh and retry.'
        );
      }
    }

    var nowIso = new Date().toISOString();
    var resolvedMouldNo = mouldNumberInput ||
      (matchedSalesRow ? String(matchedSalesRow.mouldNumber || matchedSalesRow.toolNumber || '').trim() : '') ||
      (existingRec ? (existingRec.mouldNumber || '') : '');
    var resolvedTrackerId = requestedTrackerId ||
      (matchedSalesRow ? String(matchedSalesRow.trackerId || '').trim() : '') ||
      (existingRec ? (existingRec.linkedTrackerId || '') : '');

    var projObj = {
      projectId: projectId,
      projectName: projectName,
      customer: customer,
      mouldNumber: resolvedMouldNo,
      linkedTrackerId: resolvedTrackerId,
      fullBudget: fullBudget,
      status: status,
      notes: notes,
      sourcePoRef: sourcePoRefInput || (existingRec ? (existingRec.sourcePoRef || '') : ''),
      sourceSheet: payload.sourceSheet ? String(payload.sourceSheet).trim() : (existingRec ? (existingRec.sourceSheet || '') : ''),
      createdBy: existingRec ? existingRec.createdBy : userProfile.email,
      createdAt: existingRec ? existingRec.createdAt : nowIso,
      updatedAt: nowIso
    };

    var persistRes = persistProjectRecord_(projObj);
    if (!persistRes || !persistRes.ok) {
      return persistRes || errorResponse_('PERSISTENCE_FAILED', 'Unable to persist project record.');
    }

    // Clear deleted marker if re-creating / re-extracting a previously deleted project ID
    var delIds = getDeletedProjectIdsStore_();
    if (delIds.indexOf(projectId) !== -1) {
      saveDeletedProjectIdsStore_(delIds.filter(function(id) { return id !== projectId; }));
    }

    if (resolvedTrackerId || resolvedMouldNo) {
      linkSalesTrackerRowToProjectId_(resolvedTrackerId, resolvedMouldNo, projectId);
    }

    var allEntries = loadAllRawProjectEntries_();
    var computed = computeInternalProjectRecord_(projObj, allEntries);
    var alertRes = processNewlyCrossedProjectThresholds_(computed, 'BUDGET_UPDATE', userProfile.email, options);
    var history = getProjectAlertHistory_();
    var summaryOut = sanitizeProjectSummaryForUser_(computed, true, history);
    attachSalesTrackerSummariesToProjects_([summaryOut], userProfile);

    return {
      ok: true,
      data: summaryOut,
      linkedExistingProject: Boolean(existingRec),
      newlyCrossedThresholds: alertRes.newlyCrossed,
      message: (existingRec ? 'Updated' : 'Created') + ' project ' + projectId + ' (' + projectName + ').'
    };
  }, PROJECT_COSTING_LOCK_TIMEOUT_MS, 'Another project save is currently processing. Please retry.');
}

function runAllProjectThresholdChecksForUser_(userProfile, options) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canViewFullMouldAmount_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Finance or Admin users can generate manual threshold alerts.');
  }

  options = options || {};
  options.alertOrigin = options.alertOrigin || 'MANUAL_SCAN';

  return withProjectCostingLock_(function() {
    var allProjects = getAllInternalProjectRecords_();
    var totalNewlyTriggered = 0;
    var alertsGenerated = 0;

    for (var i = 0; i < allProjects.length; i++) {
      var p = allProjects[i];
      if (p.crossedThresholds.length === 0) continue;
      var res = processNewlyCrossedProjectThresholds_(p, 'MANUAL_THRESHOLD_SCAN', userProfile.email, options);
      totalNewlyTriggered += res.newlyCrossed.length;
      alertsGenerated += (res.alertResult && res.alertResult.count) || 0;
    }

    return {
      ok: true,
      data: {
        projectsChecked: allProjects.length,
        totalNewlyTriggered: totalNewlyTriggered,
        alertsGenerated: alertsGenerated
      },
      message: 'Evaluated ' + allProjects.length + ' project(s). ' + totalNewlyTriggered + ' new dashboard threshold alert(s) generated.'
    };
  }, PROJECT_COSTING_LOCK_TIMEOUT_MS, 'Another project threshold scan is currently processing. Please retry.');
}

function buildProjectCostCsvForUser_(userProfile, projectId, exportMode) {
  var authErr = (typeof enforceMouldCostingAccess_ === 'function') ? enforceMouldCostingAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  var normalizedMode = String(exportMode || 'SHARE_SAFE').trim().toUpperCase();
  if (normalizedMode !== 'FINANCE_INTERNAL') {
    normalizedMode = 'SHARE_SAFE';
  }

  if (normalizedMode === 'FINANCE_INTERNAL' && !canViewFullMouldAmount_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Finance or Admin users can export the internal full-budget report.');
  }

  // Strictly FALSE for SHARE_SAFE even when triggered by Finance/Admin so exported sheet never reveals full PO budget
  var includeFull = normalizedMode === 'FINANCE_INTERNAL';
  var allProjects = getAllInternalProjectRecords_();
  var history = getProjectAlertHistory_();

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
  if (projectId) {
    var target = null;
    for (var i = 0; i < allProjects.length; i++) {
      if (allProjects[i].projectId === String(projectId).trim()) { target = allProjects[i]; break; }
    }
    if (!target) return errorResponse_('PROJECT_NOT_FOUND', 'Project "' + projectId + '" not found.');

    var detail = sanitizeProjectSummaryForUser_(target, includeFull, history);
    var pHeaders = ['Project ID', 'Project Name', 'Customer'];
    if (includeFull) {
      pHeaders.push('Finance/Admin Full Budget (INR)');
      pHeaders.push('Operational Budget 40% (INR)');
    } else {
      pHeaders.push('Project Budget (INR)');
    }
    pHeaders = pHeaders.concat([
      'Entry ID', 'Mould / Tag', 'Entry Type', 'Section',
      'Description', 'PO #', 'PO Date', 'PO Cost (INR)', 'Actual Cost Separate (INR)', 'Remarks', 'Entered By'
    ]);
    lines.push(pHeaders.map(csvEscape).join(','));

    if (target.entries.length === 0) {
      var emptyRow = [detail.projectId, detail.projectName, detail.customer];
      if (includeFull) emptyRow.push(detail.fullAmount);
      emptyRow = emptyRow.concat([detail.budgetAmount, '', '', '', '', 'No cost entries yet', '', '', 0, 0, '', '']);
      lines.push(emptyRow.map(csvEscape).join(','));
    } else {
      for (var j = 0; j < target.entries.length; j++) {
        var e = target.entries[j];
        var row = [detail.projectId, detail.projectName, detail.customer];
        if (includeFull) row.push(detail.fullAmount);
        row = row.concat([
          detail.budgetAmount, e.entryId, e.mouldNo, e.entryType, e.section,
          e.description, e.poNumber, e.poDate, e.poCost, e.actualCost, e.remarks, e.enteredBy
        ]);
        lines.push(row.map(csvEscape).join(','));
      }
    }

    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'EXPORT',
        eventType: 'FINANCIAL_CSV_EXPORT',
        severity: includeFull ? 'HIGH' : 'INFO',
        outcome: 'SUCCESS',
        actor: userProfile.email,
        actorKnown: true,
        actorRole: userProfile.role,
        division: userProfile.division || '',
        targetEntity: 'PROJECT_COSTING_CSV',
        resourceId: detail.projectId,
        summary: 'Exported project CSV (' + normalizedMode + ') for ' + detail.projectId + '.',
        meta: { exportMode: normalizedMode, rowCount: lines.length - 1 }
      });
    }

    return {
      ok: true,
      data: {
        exportMode: normalizedMode,
        filename: 'project_' + detail.projectId + (includeFull ? '_finance_internal' : '_share_safe') + '_report.csv',
        csv: '\uFEFF' + lines.join('\n')
      }
    };
  }

  var sumHeaders = ['Project ID', 'Project Name', 'Customer', 'Status'];
  if (includeFull) {
    sumHeaders.push('Finance/Admin Full Budget (INR)');
    sumHeaders.push('Operational Budget 40% (INR)');
  } else {
    sumHeaders.push('Project Budget (INR)');
  }
  sumHeaders = sumHeaders.concat([
    'Cumulative PO Cost (INR)', 'Remaining Budget (INR)',
    'PO Utilization %', 'Remaining Capacity Before 95% Stop (INR)',
    'Thresholds Crossed', 'Hard Stop Status', 'Actual Cost Separate (INR)', 'ECN PO Cost (INR)'
  ]);
  lines.push(sumHeaders.map(csvEscape).join(','));

  for (var k = 0; k < allProjects.length; k++) {
    var s = sanitizeProjectSummaryForUser_(allProjects[k], includeFull, history);
    var r = [s.projectId, s.projectName, s.customer, s.status];
    if (includeFull) r.push(s.fullAmount);
    r = r.concat([
      s.budgetAmount, s.cumulativePoCost, s.remainingBudget,
      s.utilizationPct + '%', s.remainingHardStopCapacity,
      s.crossedThresholds.map(function(t) { return t + '%'; }).join(' | ') || 'None',
      s.hardStopActive ? '95% HARD STOP' : 'Open',
      s.totalActualCost, s.ecnPoCost
    ]);
    lines.push(r.map(csvEscape).join(','));
  }

  if (typeof recordSecurityEvent_ === 'function') {
    recordSecurityEvent_({
      category: 'EXPORT',
      eventType: 'FINANCIAL_CSV_EXPORT',
      severity: includeFull ? 'HIGH' : 'INFO',
      outcome: 'SUCCESS',
      actor: userProfile.email,
      actorKnown: true,
      actorRole: userProfile.role,
      division: userProfile.division || '',
      targetEntity: 'PROJECT_COSTING_CSV',
      resourceId: 'ALL',
      summary: 'Exported all-projects CSV (' + normalizedMode + ', ' + allProjects.length + ' projects).',
      meta: { exportMode: normalizedMode, rowCount: allProjects.length }
    });
  }

  return {
    ok: true,
    data: {
      exportMode: normalizedMode,
      filename: includeFull ? 'projects_cost_finance_internal_report.csv' : 'projects_cost_share_safe_report.csv',
      csv: '\uFEFF' + lines.join('\n')
    }
  };
}

// ─── 6. PO-Derived Project Budget Extraction & Manual Dashboard Alerts ──────

/**
 * Internal helper that reads incoming/customer PO sources from Customer_POs,
 * SMCR_1_Sales Orders, and SCPS_3_Purchase Orders so Finance/Admin can extract
 * a project's Full Budget directly from the PO without manual re-entry.
 */
function buildPoSourceCatalog_() {
  var existingProjects = loadAllRawProjects_();
  var linkedPoRefs = {};
  for (var i = 0; i < existingProjects.length; i++) {
    var refStr = String(existingProjects[i].sourcePoRef || '').trim();
    if (refStr) {
      var parts = refStr.split(',');
      for (var p = 0; p < parts.length; p++) {
        var cleanRef = String(parts[p] || '').trim();
        if (cleanRef) linkedPoRefs[cleanRef] = existingProjects[i].projectId;
      }
    }
  }

  var catalog = [];
  var seenKeys = {};

  var pushSource = function(item) {
    if (!item || !item.poRef || item.fullBudget <= 0) return;
    var key = item.sourceSheet + ':' + item.poRef;
    if (seenKeys[key]) return;
    seenKeys[key] = true;
    item.poKey = key;
    item.operationalBudget = Math.round(item.fullBudget * MOULD_OPERATIONAL_BUDGET_RATIO * 100) / 100;
    item.alreadyLinkedProjectId = linkedPoRefs[item.poRef] || '';
    item.alreadyLinked = Boolean(item.alreadyLinkedProjectId);
    catalog.push(item);
  };

  // 1. Live `Customer_POs` sheet if present
  var wb = openMouldWorkbook_();
  if (wb) {
    try {
      var cpSh = wb.getSheetByName(PROJECT_SHEET_NAMES.CUSTOMER_POS);
      if (cpSh && cpSh.getLastRow() > 1) {
        var cpVals = cpSh.getRange(1, 1, cpSh.getLastRow(), cpSh.getLastColumn()).getValues();
        var cpHeaders = cpVals[0].map(function(h) { return String(h || '').trim(); });
        for (var r = 1; r < cpVals.length; r++) {
          var rowObj = {};
          for (var c = 0; c < cpHeaders.length; c++) {
            rowObj[cpHeaders[c]] = cpVals[r][c];
          }
          var poRef = String(rowObj.Customer_PO_No || rowObj.PO_No || rowObj.PO_ID || rowObj.Order_ID || '').trim();
          var amt = parseMouldNum_(rowObj.PO_Amount_INR || rowObj.Order_Value_INR || rowObj.Full_Budget_INR);
          if (amt <= 0) amt = parseMouldNum_(rowObj.Quantity) * parseMouldNum_(rowObj.Unit_Price_INR);
          pushSource({
            poRef: poRef,
            sourceSheet: PROJECT_SHEET_NAMES.CUSTOMER_POS,
            suggestedProjectId: String(rowObj.Project_ID || '').trim(),
            projectName: String(rowObj.Project_Name || rowObj.Product || ('Project ' + poRef)).trim(),
            customer: String(rowObj.Customer || rowObj.Customer_ID || 'Unassigned').trim(),
            mouldNumber: String(rowObj.Mould_Number || rowObj.Mould_No || rowObj.Tool_Number || '').trim(),
            fullBudget: Math.round(amt * 100) / 100,
            poDate: formatMouldDate_(rowObj.PO_Date || rowObj.Order_Date),
            status: String(rowObj.Status || rowObj.Order_Status || 'Active').trim(),
            notes: String(rowObj.Notes || '').trim()
          });
        }
      }
    } catch (eCp) {
      Logger.log('ProjectCosting: Customer_POs catalog read skipped: ' + eCp.message);
    }
  }

  // 2. Customer Sales Orders (`SMCR_1_Sales Orders`) via WorkbookRepository
  try {
    var soData = readSheetData_('SMCR_1_Sales Orders');
    if (soData && Array.isArray(soData.rows)) {
      for (var si = 0; si < soData.rows.length; si++) {
        var sr = soData.rows[si];
        var sPoRef = String(sr.Order_ID || '').trim();
        var sAmt = parseMouldNum_(sr.Order_Value_INR);
        if (sAmt <= 0) sAmt = parseMouldNum_(sr.Quantity) * parseMouldNum_(sr.Unit_Price_INR);
        pushSource({
          poRef: sPoRef,
          sourceSheet: 'SMCR_1_Sales Orders',
          suggestedProjectId: '',
          projectName: String(sr.Product || ('Order ' + sPoRef)).trim() + ' — ' + sPoRef,
          customer: String(sr.Customer_ID || 'Customer Order').trim(),
          fullBudget: Math.round(sAmt * 100) / 100,
          poDate: formatMouldDate_(sr.Order_Date),
          status: String(sr.Order_Status || 'Open').trim(),
          notes: 'Extracted from SMCR_1_Sales Orders (' + sPoRef + ')'
        });
      }
    }
  } catch (eSo) {
    Logger.log('ProjectCosting: SMCR_1_Sales Orders catalog read skipped: ' + eSo.message);
  }

  // 3. Purchase Orders (`SCPS_3_Purchase Orders`) via WorkbookRepository
  try {
    var poData = readSheetData_('SCPS_3_Purchase Orders');
    if (poData && Array.isArray(poData.rows)) {
      for (var pi = 0; pi < poData.rows.length; pi++) {
        var pr = poData.rows[pi];
        var pPoRef = String(pr.PO_ID || '').trim();
        var pAmt = parseMouldNum_(pr.PO_Amount_INR || pr.Order_Value_INR);
        if (pAmt <= 0) pAmt = parseMouldNum_(pr.Quantity) * parseMouldNum_(pr.Unit_Price_INR);
        pushSource({
          poRef: pPoRef,
          sourceSheet: 'SCPS_3_Purchase Orders',
          suggestedProjectId: '',
          projectName: String(pr.Item_Code || 'PO') + ' — ' + pPoRef,
          customer: String(pr.Supplier_ID || 'Supplier PO').trim(),
          fullBudget: Math.round(pAmt * 100) / 100,
          poDate: formatMouldDate_(pr.Order_Date),
          status: String(pr.PO_Status || 'Issued').trim(),
          notes: 'Extracted from SCPS_3_Purchase Orders (' + pPoRef + ')'
        });
      }
    }
  } catch (ePoCat) {
    Logger.log('ProjectCosting: SCPS_3_Purchase Orders catalog read skipped: ' + ePoCat.message);
  }

  return catalog;
}

/**
 * Lists available PO sources with full budgets for Finance/Admin to select and extract into Projects.
 */
function getAvailablePoSourcesForUser_(userProfile) {
  var authErr = (typeof enforceMouldCostingAccess_ === 'function') ? enforceMouldCostingAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  if (!canViewFullMouldAmount_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Finance or Admin users can inspect full PO budget sources.');
  }

  var catalog = buildPoSourceCatalog_();
  return {
    ok: true,
    data: {
      sources: catalog,
      operationalRatioPct: Math.round(MOULD_OPERATIONAL_BUDGET_RATIO * 100)
    }
  };
}

/**
 * Creates (or updates) a Project by automatically extracting Full Budget, Customer, and defaults from a PO.
 * Client never types Full Budget manually.
 */
function createProjectFromPoSourceForUser_(userProfile, payload, options) {
  var authErr = (typeof enforceMouldCostingAccess_ === 'function') ? enforceMouldCostingAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  if (!canViewFullMouldAmount_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Finance or Admin users can extract projects from PO sources.');
  }

  if (!payload || typeof payload !== 'object') {
    return errorResponse_('INVALID_INPUT', 'PO extraction payload is required.');
  }

  var poRef = String(payload.poRef || '').trim();
  var sourceSheet = String(payload.sourceSheet || '').trim();
  if (!poRef) return errorResponse_('INVALID_INPUT', 'PO reference (poRef) is required.');

  options = options || {};

  return withProjectCostingLock_(function() {
    var catalog = buildPoSourceCatalog_();
    var matched = null;
    for (var i = 0; i < catalog.length; i++) {
      if (catalog[i].poRef === poRef && (!sourceSheet || catalog[i].sourceSheet === sourceSheet)) {
        matched = catalog[i];
        break;
      }
    }

    if (!matched) {
      return errorResponse_('PO_NOT_FOUND', 'PO "' + poRef + '" was not found in available PO categories.');
    }
    if (matched.fullBudget <= 0) {
      return errorResponse_('INVALID_PO_BUDGET', 'Selected PO "' + poRef + '" does not have a valid positive budget amount.');
    }

    var customName = String(payload.projectName || '').trim();
    var customNotes = String(payload.notes || '').trim();
    var explicitProjectId = String(payload.projectId || '').trim();

    if (!explicitProjectId && !matched.suggestedProjectId && matched.alreadyLinked && matched.alreadyLinkedProjectId) {
      if (options.rejectDuplicate === true) {
        return errorResponse_(
          'DUPLICATE_PROJECT',
          'PO "' + poRef + '" is already linked to project "' + matched.alreadyLinkedProjectId + '".'
        );
      }
      explicitProjectId = matched.alreadyLinkedProjectId;
    }

    var customProjectId = explicitProjectId || matched.suggestedProjectId || '';

    return saveProjectForUser_(userProfile, {
      projectId: customProjectId,
      projectName: customName || matched.projectName,
      customer: matched.customer,
      fullBudget: matched.fullBudget,
      status: 'Active',
      notes: customNotes || matched.notes || ('Budget auto-extracted from PO ' + matched.poRef),
      sourcePoRef: matched.poRef,
      sourceSheet: matched.sourceSheet
    }, options);
  }, PROJECT_COSTING_LOCK_TIMEOUT_MS, 'Another PO extraction is currently processing. Please retry.');
}

/**
 * Syncs projects from the `Customer_POs` Google Sheet tab (grouping by Project_ID or Customer_PO_No)
 * into `Projects_Master` and Script Properties.
 */
function syncProjectsFromPoSheetForUser_(userProfile, options) {
  var authErr = (typeof enforceMouldCostingAccess_ === 'function') ? enforceMouldCostingAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  if (!canViewFullMouldAmount_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Finance or Admin users can sync projects from PO sheets.');
  }

  return withProjectCostingLock_(function() {
    var catalog = buildPoSourceCatalog_();
    var sheetSources = catalog.filter(function(c) {
      return c.sourceSheet === PROJECT_SHEET_NAMES.CUSTOMER_POS;
    });

    if (sheetSources.length === 0) {
      return {
        ok: true,
        data: { syncedCount: 0, skippedReason: 'No rows in Customer_POs sheet tab' },
        message: 'No rows found in Customer_POs sheet tab. Use "+ Extract Project from PO" to import from Sales/Purchase Orders.'
      };
    }

    var existingById = {};
    var existingRaw = loadAllRawProjects_();
    for (var er = 0; er < existingRaw.length; er++) {
      existingById[existingRaw[er].projectId] = existingRaw[er];
    }
    var deletedIds = getDeletedProjectIdsStore_();

    var syncedCount = 0;
    var updatedCount = 0;
    for (var i = 0; i < sheetSources.length; i++) {
      var src = sheetSources[i];
      if (src.alreadyLinked) {
        var linkedRec = existingById[src.alreadyLinkedProjectId];
        if (linkedRec && Math.abs(Number(linkedRec.fullBudget || 0) - Number(src.fullBudget || 0)) > 0.01) {
          var updRes = createProjectFromPoSourceForUser_(userProfile, {
            projectId: linkedRec.projectId,
            projectName: linkedRec.projectName,
            notes: linkedRec.notes,
            poRef: src.poRef,
            sourceSheet: src.sourceSheet
          }, options);
          if (updRes && updRes.ok) updatedCount++;
        }
        continue;
      }
      if (src.suggestedProjectId && deletedIds.indexOf(src.suggestedProjectId) !== -1) {
        continue;
      }
      var res = createProjectFromPoSourceForUser_(userProfile, {
        poRef: src.poRef,
        sourceSheet: src.sourceSheet
      }, options);
      if (res && res.ok) syncedCount++;
    }

    return {
      ok: true,
      data: { syncedCount: syncedCount, updatedCount: updatedCount, availableSheetPoRows: sheetSources.length },
      message: 'Synced ' + syncedCount + ' new project(s) and updated ' + updatedCount + ' budget(s) from Customer_POs without altering source POs.'
    };
  }, PROJECT_COSTING_LOCK_TIMEOUT_MS, 'Another PO sheet sync is currently processing. Please retry.');
}

/**
 * Establishes or updates initial Project Budget records in `Projects_Master` directly from
 * Sales-registered Mold / Tool numbers without requiring a PO number at project creation time.
 */
function syncSalesTrackerMoldsToProjectCosting_(salesRows, actorEmail) {
  var rows = Array.isArray(salesRows)
    ? salesRows
    : ((typeof loadSalesProjectTrackerRowsReadOnly_ === 'function') ? loadSalesProjectTrackerRowsReadOnly_().rows : []);
  if (!Array.isArray(rows) || rows.length === 0) {
    return { ok: true, createdCount: 0, updatedCount: 0, linkedProjectMap: {} };
  }

  return withProjectCostingLock_(function() {
    var existing = loadAllRawProjects_();
    var deletedIds = getDeletedProjectIdsStore_();
    var byMouldNorm = {};
    var maxNum = 0;

    for (var i = 0; i < existing.length; i++) {
      var p = existing[i];
      if (!p) continue;
      var m = /^PRJ-(\d+)$/i.exec(String(p.projectId || ''));
      if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
      var mk = String(p.mouldNumber || '').toLowerCase().trim();
      if (mk && !byMouldNorm[mk]) byMouldNorm[mk] = p;
    }

    var createdCount = 0;
    var updatedCount = 0;
    var linkedProjectMap = {};
    var nowIso = new Date().toISOString();

    for (var ri = 0; ri < rows.length; ri++) {
      var sRow = rows[ri];
      if (!sRow) continue;
      var mouldNo = String(sRow.mouldNumber || sRow.toolNumber || '').trim();
      var fullBudget = parseMouldNum_(sRow.mouldCost);
      if (!mouldNo || !isFinite(fullBudget) || fullBudget <= 0) continue;

      var normKey = mouldNo.toLowerCase();
      var matched = byMouldNorm[normKey] || null;
      var nextStatus = (String(sRow.currentStatus || '').trim() === 'Closed') ? 'Closed' : 'Active';
      var projName = String(sRow.projectName || ('Mold ' + mouldNo)).trim();
      var custName = String(sRow.customerName || 'Unassigned').trim();

      if (matched) {
        linkedProjectMap[sRow.trackerId] = matched.projectId;
        var hasAttachedPo = Boolean(String(matched.sourcePoRef || '').trim());
        var isSalesOriginated = (String(matched.sourceSheet || '') === 'SMCR_6_Sales Project Tracker' || !hasAttachedPo);
        var nextProjName = hasAttachedPo ? (matched.projectName || projName) : projName;
        var nextCustName = hasAttachedPo ? (matched.customer || custName) : custName;
        if (isSalesOriginated &&
            (Math.abs(parseMouldNum_(matched.fullBudget) - fullBudget) > 0.01 ||
             String(matched.customer || '') !== nextCustName ||
             String(matched.projectName || '') !== nextProjName ||
             String(matched.status || 'Active') !== nextStatus ||
             !matched.linkedTrackerId)) {
          var updObj = {
            projectId: matched.projectId,
            projectName: nextProjName,
            customer: nextCustName,
            mouldNumber: mouldNo,
            linkedTrackerId: matched.linkedTrackerId || sRow.trackerId,
            fullBudget: fullBudget,
            status: nextStatus,
            notes: matched.notes || ('Initial budget auto-created from Sales Project Tracker (' + sRow.trackerId + ') without PO'),
            sourcePoRef: matched.sourcePoRef || '',
            sourceSheet: matched.sourceSheet || 'SMCR_6_Sales Project Tracker',
            createdBy: matched.createdBy || actorEmail || 'sales-sync',
            createdAt: matched.createdAt || nowIso,
            updatedAt: nowIso
          };
          var updRes = persistProjectRecord_(updObj);
          if (updRes && updRes.ok) {
            byMouldNorm[normKey] = updObj;
            updatedCount++;
          }
        }
        continue;
      }

      maxNum += 1;
      var nextIdStr = String(maxNum);
      while (nextIdStr.length < 3) nextIdStr = '0' + nextIdStr;
      var newProjId = 'PRJ-' + nextIdStr;
      if (deletedIds.indexOf(newProjId) !== -1) {
        saveDeletedProjectIdsStore_(deletedIds.filter(function(id) { return id !== newProjId; }));
      }

      var newProj = {
        projectId: newProjId,
        projectName: projName,
        customer: custName,
        mouldNumber: mouldNo,
        linkedTrackerId: sRow.trackerId,
        fullBudget: fullBudget,
        status: nextStatus,
        notes: 'Initial budget auto-created from Sales Project Tracker (' + sRow.trackerId + ') without PO',
        sourcePoRef: '',
        sourceSheet: 'SMCR_6_Sales Project Tracker',
        createdBy: actorEmail || sRow.updatedBy || 'sales-sync',
        createdAt: nowIso,
        updatedAt: nowIso
      };
      var creRes = persistProjectRecord_(newProj);
      if (creRes && creRes.ok) {
        byMouldNorm[normKey] = newProj;
        linkedProjectMap[sRow.trackerId] = newProjId;
        createdCount++;
      }
    }

    return {
      ok: true,
      createdCount: createdCount,
      updatedCount: updatedCount,
      linkedProjectMap: linkedProjectMap
    };
  }, PROJECT_COSTING_LOCK_TIMEOUT_MS, 'Project Costing lock busy during Sales budget sync. Please retry.');
}

/**
 * Deletes a specific project from the Project Costing stores and tracking sheets
 * (`Projects_Master`, `Project_Cost_Entries`, alerts). Strictly Admin or Finance only.
 * Never alters source PO categories (`Customer_POs`, `SMCR_1_Sales Orders`, `SCPS_3_Purchase Orders`).
 */
function deleteProjectForUser_(userProfile, projectId) {
  var authErr = (typeof enforceMouldCostingAccess_ === 'function') ? enforceMouldCostingAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  if (!canViewFullMouldAmount_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Finance or Admin users can delete projects.');
  }

  var cleanId = String(projectId || '').trim();
  if (!cleanId) {
    return errorResponse_('INVALID_INPUT', 'Project ID is required to delete a project.');
  }

  return withProjectCostingLock_(function() {
    var existing = loadAllRawProjects_();
    var target = null;
    for (var i = 0; i < existing.length; i++) {
      if (String(existing[i].projectId) === cleanId) {
        target = existing[i];
        break;
      }
    }
    if (!target) {
      return errorResponse_('PROJECT_NOT_FOUND', 'Project "' + cleanId + '" was not found.');
    }

    // Snapshot stores in case a persistence write fails mid-delete
    var origProjects = getProjectsMasterStore_();
    var origEntries = getProjectCostEntriesStore_();
    var origHistory = getProjectAlertHistory_();
    var origAlerts = getProjectInAppAlerts_();
    var origDelIds = getDeletedProjectIdsStore_();

    // 1. Remove from Script Properties stores
    var propProjects = origProjects.filter(function(p) {
      return p && String(p.projectId) !== cleanId;
    });
    var propEntries = origEntries.filter(function(e) {
      return e && String(e.projectId) !== cleanId;
    });
    var histPrefix = 'PROJECT:' + cleanId + ':';
    var newHistory = {};
    for (var k in origHistory) {
      if (origHistory.hasOwnProperty(k) && k.indexOf(histPrefix) !== 0) {
        newHistory[k] = origHistory[k];
      }
    }
    var remainingAlerts = origAlerts.filter(function(a) {
      return a && String(a.projectId) !== cleanId;
    });
    var delIds = origDelIds.slice();
    if (delIds.indexOf(cleanId) === -1) {
      delIds.push(cleanId);
    }

    var okProj = saveProjectsMasterStore_(propProjects);
    var okEnt = okProj && saveProjectCostEntriesStore_(propEntries);
    var okHist = okEnt && saveProjectAlertHistory_(newHistory);
    var okAlerts = okHist && saveProjectInAppAlerts_(remainingAlerts);
    var okDel = okAlerts && saveDeletedProjectIdsStore_(delIds);

    if (!okDel) {
      saveProjectsMasterStore_(origProjects);
      saveProjectCostEntriesStore_(origEntries);
      saveProjectAlertHistory_(origHistory);
      saveProjectInAppAlerts_(origAlerts);
      saveDeletedProjectIdsStore_(origDelIds);
      return errorResponse_('PERSISTENCE_FAILED', 'Failed to delete project consistently from Script Properties.');
    }

    // 2. Remove rows from tracking Google Sheets tabs (`Projects_Master` & `Project_Cost_Entries`), never source PO sheets
    var wb = openMouldWorkbook_();
    if (wb) {
      try {
        var pSh = wb.getSheetByName(PROJECT_SHEET_NAMES.PROJECTS);
        if (pSh && pSh.getLastRow() > 1) {
          var pIds = pSh.getRange(2, 1, pSh.getLastRow() - 1, 1).getValues();
          for (var pr = pIds.length - 1; pr >= 0; pr--) {
            if (String(pIds[pr][0] || '').trim() === cleanId) {
              pSh.deleteRow(pr + 2);
            }
          }
        }
        var eSh = wb.getSheetByName(PROJECT_SHEET_NAMES.ENTRIES);
        if (eSh && eSh.getLastRow() > 1) {
          var ePids = eSh.getRange(2, 2, eSh.getLastRow() - 1, 1).getValues();
          for (var er = ePids.length - 1; er >= 0; er--) {
            if (String(ePids[er][0] || '').trim() === cleanId) {
              eSh.deleteRow(er + 2);
            }
          }
        }
      } catch (eSheet) {
        Logger.log('ProjectCosting: Sheet row delete skipped (' + eSheet.message + '); deleted in Script Properties.');
      }
    }

    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'PROJECT_DELETED',
        severity: 'HIGH',
        outcome: 'SUCCESS',
        actor: userProfile.email,
        actorKnown: true,
        actorRole: userProfile.role,
        division: userProfile.division || '',
        targetEntity: 'PROJECT',
        resourceId: cleanId,
        summary: 'Deleted project ' + cleanId + '.'
      });
    }

    if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['PROJ', 'CAT_PO', 'CAT_PB', 'PO', 'PB', 'PR', 'BOM', 'OVERVIEW', 'SPT']);

    return {
      ok: true,
      data: {
        deletedProjectId: cleanId,
        deletedProjectName: target.projectName
      },
      message: 'Deleted project ' + cleanId + ' (' + target.projectName + '). Source POs remain untouched.'
    };
  }, PROJECT_COSTING_LOCK_TIMEOUT_MS, 'Another project deletion or update is currently processing. Please retry.');
}

/**
 * Creates a custom Manual Dashboard Alert on a project (Finance/Admin only, no emails sent).
 * Operational message is strictly role-sanitized (omits full project budget and 40%).
 */
function createManualProjectAlertForUser_(userProfile, payload) {
  var authErr = (typeof enforceMouldCostingAccess_ === 'function') ? enforceMouldCostingAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  if (!canViewFullMouldAmount_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Finance or Admin users can create manual project alerts.');
  }

  if (!payload || typeof payload !== 'object') {
    return errorResponse_('INVALID_INPUT', 'Manual alert payload is required.');
  }

  var projectId = String(payload.projectId || '').trim();
  var customMessage = String(payload.customMessage || payload.message || '').trim();
  var severity = String(payload.severity || 'WARNING').trim().toUpperCase();
  var poNumber = String(payload.poNumber || '').trim();

  if (['INFO', 'WARNING', 'CRITICAL', 'HOLD'].indexOf(severity) === -1) {
    severity = 'WARNING';
  }

  if (!projectId) return errorResponse_('INVALID_INPUT', 'Project ID is required.');
  if (!customMessage) return errorResponse_('INVALID_INPUT', 'Alert message is required.');
  if (typeof validateFreeTextFields_ === 'function') {
    var alertTxtErr = validateFreeTextFields_([
      [projectId, 'Project ID', 60, false],
      [poNumber, 'PO number', 80, false],
      [customMessage, 'Alert message', 1000, true]
    ]);
    if (alertTxtErr) return alertTxtErr;
  }

  return withProjectCostingLock_(function() {
    var allProjects = getAllInternalProjectRecords_();
    var target = null;
    for (var i = 0; i < allProjects.length; i++) {
      if (allProjects[i].projectId === projectId) {
        target = allProjects[i];
        break;
      }
    }
    if (!target) {
      return errorResponse_('PROJECT_NOT_FOUND', 'Project "' + projectId + '" not found.');
    }

    var nowIso = new Date().toISOString();
    var rawAlerts = getProjectInAppAlerts_();
    var alertObj = {
      id: 'MA-' + new Date().getTime() + '-' + (rawAlerts.length + 1),
      projectId: target.projectId,
      projectName: target.projectName,
      customer: target.customer,
      alertType: 'MANUAL',
      alertOrigin: 'MANUAL',
      severity: severity,
      alertLabel: 'Manual Alert (' + severity + ')',
      threshold: null,
      fullAmount: target._fullAmount,
      operationalBudget: target.operationalBudget,
      cumulativePoCost: target.cumulativePoCost,
      remainingOperationalBudget: target.remainingOperationalBudget,
      remainingHardStopCapacity: target.remainingHardStopCapacity,
      utilizationPct: target.utilizationPct,
      totalActualCost: target.totalActualCost,
      poNumber: poNumber || (target.sourcePoRef || 'MANUAL_ALERT'),
      alertStatus: 'ACTIVE',
      emailStatus: 'DASHBOARD_ONLY',
      triggeredBy: userProfile.email,
      timestamp: nowIso,
      operationalMessage: formatManualProjectAlertMessage_(target, customMessage, severity, poNumber, false),
      financeMessage: formatManualProjectAlertMessage_(target, customMessage, severity, poNumber, true)
    };

    rawAlerts.push(alertObj);
    if (!saveProjectInAppAlerts_(rawAlerts)) {
      return errorResponse_('PERSISTENCE_FAILED', 'Unable to save manual dashboard alert.');
    }

    return {
      ok: true,
      data: sanitizeProjectAlertsForUser_([alertObj], true)[0],
      message: 'Manual dashboard alert posted for Project ' + target.projectId + '.'
    };
  }, PROJECT_COSTING_LOCK_TIMEOUT_MS, 'Another project alert operation is currently processing. Please retry.');
}

/**
 * Clears project threshold alert history and in-app alerts under ScriptLock (Finance/Admin only).
 */
function clearProjectAlertHistoryForUser_(userProfile) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canViewFullMouldAmount_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Finance or Admin users can reset project alert history.');
  }

  return withProjectCostingLock_(function() {
    var okHist = saveProjectAlertHistory_({});
    var okAlerts = saveProjectInAppAlerts_([]);
    if (!okHist || !okAlerts) {
      return errorResponse_('PERSISTENCE_FAILED', 'Failed to clear project threshold alert history.');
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
        targetEntity: 'PROJECT_ALERTS',
        summary: 'Cleared project threshold alert history.'
      });
    }
    return { ok: true, message: 'Project threshold alert history cleared.' };
  }, PROJECT_COSTING_LOCK_TIMEOUT_MS, 'Another project alert operation is currently processing. Please retry.');
}
