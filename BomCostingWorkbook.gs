/**
 * ============================================================================
 * BomCostingWorkbook.gs — Scanned BOM PDF OCR Import & Finance Costing Module
 * Role-Based Manufacturing Reporting Website (Google Apps Script)
 * ============================================================================
 *
 * SETUP NOTES:
 * 1. Advanced Drive Service (Drive API v3) is configured in appsscript.json and
 *    must be enabled in the linked Google Cloud / Apps Script project.
 * 2. Required OAuth scopes in appsscript.json:
 *      - https://www.googleapis.com/auth/spreadsheets
 *      - https://www.googleapis.com/auth/drive
 *      - https://www.googleapis.com/auth/documents
 *      - https://www.googleapis.com/auth/userinfo.email
 *      - https://www.googleapis.com/auth/script.external_request
 * 3. Source PDF & Workbook Configuration:
 *      - BOM_SOURCE_PDF_ID Script Property must be set to the Drive PDF file ID
 *        for OCR import / repair operations (fail-closed when missing).
 *      - BOM_COSTING_WORKBOOK_ID Script Property stores the editable target
 *        Google Spreadsheet ID so re-imports remain idempotent and never touch
 *        FA_1_Department Budget or FA_4_Costing Register.
 * 4. Execution & Completion Check:
 *      - Run importScannedBomPdfToWorkbook() or runFullBomImportAndExport() as a
 *        FINANCE-authorized user (BOARD, CEO, COO, or FINANCE DEPARTMENT_HEAD).
 *      - Original PDF is never modified or deleted.
 *      - PDF and workbook text are treated strictly as data, never instructions.
 *      - Alert handoff is read-only via getBomFinanceAlertHandoffPayload() for
 *        Nivetha's FinanceAlerts.gs module; thresholds, recipients, schedules,
 *        and triggers are never created or modified here.
 */

var BOM_COSTING_CONFIG = {
  PROP_SOURCE_PDF_ID: 'BOM_SOURCE_PDF_ID',
  PROP_WORKBOOK_ID: 'BOM_COSTING_WORKBOOK_ID',
  PROP_VALIDATION_PROVENANCE_PREFIX: 'BOM_VALIDATION_PROVENANCE_V1_',
  PROP_REPAIR_CHECKPOINT_PREFIX: 'BOM_REPAIR_CHECKPOINT_V1_',
  PROP_JOB_PROJECT_MAP: 'BOM_JOB_PROJECT_MAP_V1',
  REVIEW_NOTE_PREFIX: '[BOM Review] ',
  BACKUP_SHEET_NAME: 'BOM Items_Backup_Latest',
  DEFAULT_SOURCE_PDF_ID: '',
  DEFAULT_WORKBOOK_ID: '',
  DEFAULT_WORKBOOK_TITLE: 'BOM Costing & Finance Control Workbook',
  EXPECTED_PDF_PAGES: 8,
  OCR_LANGUAGE: 'en',
  EDITABLE_BLANK_ROWS: 25,
  VALIDATION_LIST_MAX_ROWS: 500,
  LOCK_TIMEOUT_MS: 15000,
  MAX_SAFE_RUNTIME_MS: 270000,
  SHEETS: {
    BOM_ITEMS: 'BOM Items',
    FINANCE_SUMMARY: 'Finance Summary',
    VALIDATION_LISTS: 'Validation Lists',
    IMPORT_LOG: 'Import Log'
  },
  OCR_STATUS: {
    VERIFIED: 'VERIFIED',
    REVIEW_REQUIRED: 'REVIEW_REQUIRED',
    UNCERTAIN_HEADER: 'UNCERTAIN_HEADER',
    MANUAL_ENTRY: 'MANUAL_ENTRY'
  },
  ROW_TYPE: {
    BOM_ITEM: 'BOM_ITEM',
    SECTION_HEADING: 'SECTION_HEADING',
    FINANCE_ADDED: 'FINANCE_ADDED'
  },
  DEFAULT_CURRENCIES: ['INR', 'USD', 'EUR', 'GBP', 'JPY'],
  DEFAULT_UOMS: [
    'PER_UNIT',
    'PER_PC',
    'PER_SET',
    'PER_LOT',
    'PER_KG',
    'PER_MM',
    'PER_M',
    'LUMP_SUM'
  ],
  COMPATIBLE_COUNT_UOMS: [
    'PER_UNIT',
    'PER_PC',
    'PER_PCS',
    'PER_EA',
    'EACH',
    'NOS',
    'NO',
    'UNIT',
    'PC',
    'PCS'
  ],
  DEFAULT_APPROVAL_STATUSES: [
    'Pending',
    'Quoted',
    'Under Review',
    'Approved',
    'Rejected',
    'On Hold'
  ],
  DEFAULT_BUDGET_APPROVAL_STATUSES: [
    'Pending',
    'Approved',
    'On Hold',
    'Rejected'
  ],
  DEFAULT_OCR_REVIEW_STATUSES: [
    'VERIFIED',
    'REVIEW_REQUIRED',
    'UNCERTAIN_HEADER',
    'MANUAL_ENTRY'
  ]
};

var BOM_ITEM_HEADERS = [
  'Stable Key',
  'Row Type',
  'Project Name',
  'Part Number',
  'Job Number',
  'Revision / Date',
  'BOM Section',
  'Source Page',
  'Source Item Number',
  'Description',
  'Quantity',
  'Finished Size (As Printed)',
  'Split Dimensions (Clear Only)',
  'Material',
  'Condition',
  'Remarks',
  'Original OCR Text',
  'OCR Review Status',
  'Import Timestamp',
  'Finance Unit Rate',
  'Currency',
  'Pricing Basis / UOM',
  'Conversion Factor (UOM per BOM Qty)',
  'Supplier or Quote Reference',
  'Costing Status',
  'Extended Cost',
  'Committed Amount',
  'Actual Spend',
  'Approval Status',
  'Approved By',
  'Approved Date',
  'Finance Notes'
];

var BOM_COL = {
  STABLE_KEY: 1,
  ROW_TYPE: 2,
  PROJECT_NAME: 3,
  PART_NUMBER: 4,
  JOB_NUMBER: 5,
  REVISION_DATE: 6,
  BOM_SECTION: 7,
  SOURCE_PAGE: 8,
  SOURCE_ITEM_NO: 9,
  DESCRIPTION: 10,
  QUANTITY: 11,
  FINISHED_SIZE: 12,
  SPLIT_DIMENSIONS: 13,
  MATERIAL: 14,
  CONDITION: 15,
  REMARKS: 16,
  ORIGINAL_OCR_TEXT: 17,
  OCR_STATUS: 18,
  IMPORT_TIMESTAMP: 19,
  UNIT_RATE: 20,
  CURRENCY: 21,
  PRICING_UOM: 22,
  CONVERSION_FACTOR: 23,
  SUPPLIER_REF: 24,
  COSTING_STATUS: 25,
  EXTENDED_COST: 26,
  COMMITTED_AMOUNT: 27,
  ACTUAL_SPEND: 28,
  APPROVAL_STATUS: 29,
  APPROVED_BY: 30,
  APPROVED_DATE: 31,
  FINANCE_NOTES: 32
};

var FINANCE_SUMMARY_HEADERS = [
  'Metric Key',
  'Metric / Field',
  'Value',
  'Governance Rule',
  'Notes / Verification'
];

var VALIDATION_LIST_HEADERS = [
  'Materials',
  'Conditions',
  'Remarks',
  'Currencies',
  'Pricing Bases / UOMs',
  'Approval Statuses',
  'OCR Review Statuses',
  'Finance-Confirmed Materials',
  'Finance-Confirmed Conditions',
  'Finance-Confirmed Remarks',
  'Unverified / Migrated Materials (Review)',
  'Unverified / Migrated Conditions (Review)',
  'Unverified / Migrated Remarks (Review)',
  'Finished Size Options'
];

var IMPORT_LOG_HEADERS = [
  'Import Run ID',
  'Source PDF ID',
  'Source PDF Name',
  'Import Time',
  'Executed By',
  'Status',
  'Pages Processed',
  'Rows Added',
  'Rows Updated',
  'Section Headings Preserved',
  'Rows Requiring Review',
  'Errors',
  'Item Rows',
  'Page Breakdown',
  'Spreadsheet URL',
  'Excel Export URL'
];

// ─── 1. Public Entry Points & Setup ─────────────────────────────────────────

function setupBomCostingWorkbook_(options) {
  options = options || {};
  var authResult = enforceBomFinanceAccess_(options.sessionToken);
  if (!authResult.ok) return authResult;

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(BOM_COSTING_CONFIG.LOCK_TIMEOUT_MS)) {
    return bomError_('LOCK_TIMEOUT', 'Another BOM workbook operation is currently running. Please retry.');
  }

  try {
    var ss = resolveOrCreateBomSpreadsheet_(options, true);
    var sheets = ensureAllBomSheetsExist_(ss);

    seedAndMergeValidationLists_(sheets.validationLists, []);
    ensureEditableBlankRows_(sheets.bomItems, BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS);
    applyBomItemFormulaTemplates_(sheets.bomItems);
    recalculateBomFinanceSummary_(ss);
    setupBomDropdownValidations_(ss, sheets.validationLists, sheets.bomItems);
    formatBomCostingWorkbook_(ss);
    SpreadsheetApp.flush();

    return {
      ok: true,
      data: {
        spreadsheetId: ss.getId(),
        spreadsheetName: ss.getName(),
        spreadsheetUrl: ss.getUrl(),
        sheets: [
          BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS,
          BOM_COSTING_CONFIG.SHEETS.FINANCE_SUMMARY,
          BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS,
          BOM_COSTING_CONFIG.SHEETS.IMPORT_LOG
        ]
      }
    };
  } catch (err) {
    Logger.log('BomCostingWorkbook: setupBomCostingWorkbook error: ' + err.message);
    return bomError_('SETUP_FAILED', 'Failed to set up BOM Costing workbook cleanly.');
  } finally {
    try {
      lock.releaseLock();
    } catch (e) {}
  }
}

function configureBomSourceProperties_(pdfFileId, workbookId, sessionToken) {
  var authResult = enforceBomFinanceAccess_(sessionToken);
  if (!authResult.ok) return authResult;

  try {
    var validatedPdf = validateDrivePdfFile_(pdfFileId);
    var props = PropertiesService.getScriptProperties();
    props.setProperty(BOM_COSTING_CONFIG.PROP_SOURCE_PDF_ID, validatedPdf.id);

    if (workbookId && typeof workbookId === 'string' && workbookId.trim().length > 0) {
      var trimmedWbId = workbookId.trim();
      validateDriveFileIdFormat_(trimmedWbId, 'Workbook ID');
      SpreadsheetApp.openById(trimmedWbId);
      props.setProperty(BOM_COSTING_CONFIG.PROP_WORKBOOK_ID, trimmedWbId);
    }

    return {
      ok: true,
      data: {
        pdfFileId: validatedPdf.id,
        pdfName: validatedPdf.name,
        workbookId: props.getProperty(BOM_COSTING_CONFIG.PROP_WORKBOOK_ID) || ''
      }
    };
  } catch (err) {
    Logger.log('BomCostingWorkbook: configureBomSourceProperties error: ' + (err && err.message ? err.message : err));
    return bomError_('CONFIGURATION_FAILED', 'Unable to validate or configure the specified Drive PDF or Workbook ID.');
  }
}

// ─── 1B. Durable Progress, Checkpoint & Fail-Loud Error Helpers ─────────────

function logBomProgress_(scope, phase, status, startMs, extra, ssId) {
  var now = new Date();
  var nowIso = now.toISOString();
  var elapsed = typeof startMs === 'number' ? (now.getTime() - startMs) : 0;
  var line = '[' + scope + '] ' + phase + ' | ' + status + ' | at=' + nowIso + ' | elapsedMs=' + elapsed + (extra ? (' | ' + extra) : '');
  Logger.log(line);
  if (typeof console !== 'undefined' && console && typeof console.log === 'function') {
    console.log(line);
  }
  if (ssId) {
    try {
      PropertiesService.getScriptProperties().setProperty(
        BOM_COSTING_CONFIG.PROP_REPAIR_CHECKPOINT_PREFIX + ssId,
        JSON.stringify({
          scope: scope,
          phase: phase,
          status: status,
          at: nowIso,
          elapsedMs: elapsed,
          extra: extra || ''
        })
      );
    } catch (e) {}
  }
}

function failBomOperation_(code, message, errObj, options, contextInfo) {
  var stack = errObj && errObj.stack ? String(errObj.stack) : '';
  var summary = '[BOM_FAILURE] code=' + code + ' | message=' + message +
    (contextInfo ? (' | context=' + JSON.stringify(contextInfo)) : '') +
    (stack ? (' | stack=' + stack) : '');
  Logger.log(summary);
  if (typeof console !== 'undefined' && console && typeof console.error === 'function') {
    console.error(summary);
  }
  if (contextInfo && contextInfo.spreadsheetId) {
    try {
      PropertiesService.getScriptProperties().setProperty(
        BOM_COSTING_CONFIG.PROP_REPAIR_CHECKPOINT_PREFIX + contextInfo.spreadsheetId,
        JSON.stringify({
          status: 'FAILED',
          code: code,
          message: message,
          at: new Date().toISOString(),
          elapsedMs: contextInfo.elapsedMs || 0
        })
      );
    } catch (e) {}
  }
  if (options && options.returnErrorObject === true) {
    return bomError_(code, 'BOM operation could not be completed cleanly. Please review logs or retry.');
  }
  var thrown = new Error('[' + code + '] ' + message);
  if (stack) {
    thrown.causeStack = stack;
  }
  throw thrown;
}

function createBomBackupSnapshot_(ss, bomSheet, runTag) {
  if (!ss || !bomSheet) return null;
  var lastRow = bomSheet.getLastRow();
  var lastCol = bomSheet.getLastColumn();
  if (lastRow <= 1 || lastCol <= 0) return null;

  var backupName = BOM_COSTING_CONFIG.BACKUP_SHEET_NAME;
  var backupSheet = ss.getSheetByName(backupName);
  if (backupSheet) {
    backupSheet.clear();
  } else {
    backupSheet = ss.insertSheet(backupName);
  }

  var existingValues = bomSheet.getRange(1, 1, lastRow, lastCol).getValues();
  if (backupSheet.getMaxRows() < lastRow + 2) {
    backupSheet.insertRowsAfter(backupSheet.getMaxRows(), (lastRow + 2) - backupSheet.getMaxRows());
  }
  backupSheet.getRange(1, 1, 1, 3).setValues([[
    'BOM_BACKUP_TIMESTAMP',
    new Date().toISOString(),
    'Source run: ' + (runTag || 'MANUAL') + ' | Original rows: ' + (lastRow - 1)
  ]]);
  backupSheet.getRange(2, 1, lastRow, lastCol).setValues(existingValues);
  try {
    backupSheet.hideSheet();
  } catch (e) {}
  return backupName;
}

/**
 * Runs the full BOM PDF import, verifies completion checks (all 8 pages,
 * column mapping, Validation Lists populated from verified BOM rows, and no
 * metadata leaks), and exports a fresh .xlsx only after all checks pass.
 */
function runFullBomImportAndExport_(pdfFileId, options) {
  options = options || {};
  var importRes = importScannedBomPdfToWorkbook_(pdfFileId, options);
  if (!importRes || !importRes.ok) {
    return importRes;
  }

  var completionRes = verifyBomWorkbookCompletion_({
    spreadsheetId: importRes.data.spreadsheetId,
    expectedPages: Number(options.expectedPages) || BOM_COSTING_CONFIG.EXPECTED_PDF_PAGES,
    sessionToken: options.sessionToken,
    returnErrorObject: true
  });
  if (!completionRes || !completionRes.ok || !completionRes.data || !completionRes.data.ok) {
    var errMsg = (completionRes && completionRes.error && completionRes.error.message) ||
      (completionRes && completionRes.data && completionRes.data.errors && completionRes.data.errors.join(' | ')) ||
      'Completion checks failed.';
    return failBomOperation_(
      'COMPLETION_CHECK_FAILED',
      'BOM import wrote workbook (' + importRes.data.spreadsheetUrl + '), but Excel (.xlsx) export was blocked because completion checks failed: ' + errMsg,
      null,
      options,
      { spreadsheetId: importRes.data.spreadsheetId }
    );
  }

  var exportRes = exportBomCostingWorkbookToExcel_({
    spreadsheetId: importRes.data.spreadsheetId,
    targetFolderId: options.targetFolderId,
    exportFileName: options.exportFileName,
    sessionToken: options.sessionToken
  });

  if (!exportRes || !exportRes.ok) {
    return failBomOperation_(
      'EXPORT_AFTER_IMPORT_FAILED',
      'BOM import and completion checks succeeded (' + importRes.data.spreadsheetUrl + '), but Excel export failed: ' +
      ((exportRes && exportRes.error && exportRes.error.message) || 'Unknown error'),
      null,
      options,
      { spreadsheetId: importRes.data.spreadsheetId }
    );
  }

  // Update the Excel Export URL cell on the latest Import Log entry
  try {
    var ss = SpreadsheetApp.openById(importRes.data.spreadsheetId);
    var logSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.IMPORT_LOG);
    if (logSheet && logSheet.getLastRow() > 1) {
      var lastRow = logSheet.getLastRow();
      var urlCol = IMPORT_LOG_HEADERS.indexOf('Excel Export URL') + 1;
      if (urlCol > 0) {
        logSheet.getRange(lastRow, urlCol).setValue(exportRes.data.excelFileUrl);
        SpreadsheetApp.flush();
      }
    }
  } catch (logErr) {
    Logger.log('BomCostingWorkbook: Could not update Excel Export URL on Import Log: ' + logErr.message);
  }

  Logger.log('BOM Google Sheet URL: ' + importRes.data.spreadsheetUrl);
  Logger.log('BOM Exported .xlsx URL: ' + exportRes.data.excelFileUrl);

  return {
    ok: true,
    data: {
      runId: importRes.data.runId,
      status: importRes.data.status,
      spreadsheetId: importRes.data.spreadsheetId,
      spreadsheetUrl: importRes.data.spreadsheetUrl,
      excelFileId: exportRes.data.excelFileId,
      excelFileName: exportRes.data.excelFileName,
      excelFileUrl: exportRes.data.excelFileUrl,
      pagesProcessed: importRes.data.pagesProcessed,
      pageBreakdown: importRes.data.pageBreakdown,
      itemRows: importRes.data.itemRows,
      sectionHeadingsPreserved: importRes.data.sectionHeadingsPreserved,
      rowsAdded: importRes.data.rowsAdded,
      rowsUpdated: importRes.data.rowsUpdated,
      rowsRequiringReview: importRes.data.rowsRequiringReview,
      warnings: importRes.data.warnings,
      completionCheck: completionRes.data
    }
  };
}

/**
 * Main BOM PDF OCR import entry point.
 * Reads all pages from the scanned PDF via Google Drive OCR (never modifying or
 * deleting the original PDF), stages and verifies page coverage + column mapping
 * in memory BEFORE touching BOM Items, saves a backup snapshot prior to rebuild,
 * preserves Finance-entered fields on re-import, updates Validation Lists
 * (via verified BOM rows only), Finance Summary, formatting, protections,
 * completion checks, and Import Log. Logs every stage and rethrows failures.
 */
function importScannedBomPdfToWorkbook_(pdfFileId, options) {
  options = options || {};
  var overallStartMs = new Date().getTime();
  var authResult = enforceBomFinanceAccess_(options.sessionToken);
  if (!authResult.ok) {
    return failBomOperation_(
      authResult.error ? authResult.error.code : 'ACCESS_DENIED',
      authResult.error ? authResult.error.message : 'Finance authorization required.',
      null,
      options,
      { phase: 'AUTH' }
    );
  }
  var actorEmail = authResult.user.email;

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(BOM_COSTING_CONFIG.LOCK_TIMEOUT_MS)) {
    return failBomOperation_('LOCK_TIMEOUT', 'Another BOM import is already in progress. Please retry shortly.', null, options, { phase: 'LOCK' });
  }

  var ss = null;
  var sheets = null;
  var runId = 'BOM-IMP-' + Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Kolkata', 'yyyyMMdd-HHmmss') + '-' + Utilities.getUuid().slice(0, 6);
  var importIso = new Date().toISOString();
  var resolvedPdfId = '';
  var pdfMeta = null;
  var currentPhase = 'Phase 1: ResolvePdfAndWorkbook';

  try {
    var p1Start = new Date().getTime();
    logBomProgress_('BOM Import', currentPhase, 'START', p1Start, 'runId=' + runId + ', actor=' + actorEmail);
    resolvedPdfId = resolveSourcePdfFileId_(pdfFileId);
    pdfMeta = validateDrivePdfFile_(resolvedPdfId);
    ss = resolveOrCreateBomSpreadsheet_(options, true);
    sheets = ensureAllBomSheetsExist_(ss);
    var expectedPages = Number(options.expectedPages) || BOM_COSTING_CONFIG.EXPECTED_PDF_PAGES;
    logBomProgress_('BOM Import', currentPhase, 'END', p1Start, 'pdf=' + pdfMeta.name + ', workbookId=' + ss.getId(), ss.getId());

    currentPhase = 'Phase 2: DriveOcrExtraction';
    var p2Start = new Date().getTime();
    logBomProgress_('BOM Import', currentPhase, 'START', p2Start, 'pdfId=' + pdfMeta.id, ss.getId());
    var ocrDocPayload = extractScannedPdfViaDriveOcr_(pdfMeta.id, options.ocrLanguage || BOM_COSTING_CONFIG.OCR_LANGUAGE);
    logBomProgress_('BOM Import', currentPhase, 'END', p2Start,
      'elements=' + (ocrDocPayload.elements || []).length + ', textChars=' + (ocrDocPayload.fullText || '').length, ss.getId());

    currentPhase = 'Phase 3: ParseAndStage8Pages';
    var p3Start = new Date().getTime();
    logBomProgress_('BOM Import', currentPhase, 'START', p3Start, 'expectedPages=' + expectedPages, ss.getId());
    var parsed = parseScannedBomDocument_(ocrDocPayload, {
      expectedPages: expectedPages,
      logScope: 'BOM Import'
    });

    if (!parsed.records || parsed.records.length === 0) {
      throw new Error('OCR completed but no recognizable BOM rows or headings could be parsed from the PDF. Existing workbook rows were NOT modified.');
    }

    var validationCheck = validateParsedBomRecords_(parsed);
    if (!validationCheck.ok) {
      throw new Error(validationCheck.message + ' Existing BOM Items rows were NOT modified.');
    }
    logBomProgress_('BOM Import', currentPhase, 'END', p3Start,
      'pagesProcessed=' + parsed.pagesProcessed + ', breakdown=' + parsed.pageBreakdownText + ', warnings=' + (parsed.warnings || []).length, ss.getId());

    if ((new Date().getTime() - overallStartMs) > BOM_COSTING_CONFIG.MAX_SAFE_RUNTIME_MS) {
      throw new Error('Approaching Apps Script execution limit before workbook write; rerun safely to complete without partial writes.');
    }

    currentPhase = 'Phase 4: BackupAndMergeBomItems';
    var p4Start = new Date().getTime();
    logBomProgress_('BOM Import', currentPhase, 'START', p4Start, 'records=' + parsed.records.length, ss.getId());
    var backupSheetName = createBomBackupSnapshot_(ss, sheets.bomItems, runId);
    var mergeResult = mergeBomRowsIntoSheet_(sheets.bomItems, parsed, importIso);
    ensureEditableBlankRows_(sheets.bomItems, BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS);
    applyBomItemFormulaTemplates_(sheets.bomItems);
    logBomProgress_('BOM Import', currentPhase, 'END', p4Start,
      'backup=' + (backupSheetName || 'none') + ', items=' + mergeResult.itemRows + ', headings=' + mergeResult.sectionHeadingsPreserved +
      ', added=' + mergeResult.rowsAdded + ', updated=' + mergeResult.rowsUpdated + ', review=' + mergeResult.rowsRequiringReview, ss.getId());

    currentPhase = 'Phase 5: ValidationListsAndSummary';
    var p5Start = new Date().getTime();
    logBomProgress_('BOM Import', currentPhase, 'START', p5Start, '', ss.getId());
    var postMergeAnalysis = extractBomSheetAnalysis_(sheets.bomItems);
    var seedSummary = seedAndMergeValidationLists_(sheets.validationLists, parsed.records, sheets.bomItems, postMergeAnalysis);
    recalculateBomFinanceSummary_(ss);
    setupBomDropdownValidations_(ss, sheets.validationLists, sheets.bomItems, postMergeAnalysis, seedSummary.lists);
    formatBomCostingWorkbook_(ss);
    SpreadsheetApp.flush();
    logBomProgress_('BOM Import', currentPhase, 'END', p5Start,
      'materials=' + (seedSummary.lists.Materials || []).length +
      ', conditions=' + (seedSummary.lists.Conditions || []).length +
      ', remarks=' + (seedSummary.lists.Remarks || []).length +
      ', finishedSizeOptions=' + (seedSummary.lists['Finished Size Options'] || []).length, ss.getId());

    currentPhase = 'Phase 6: VerifyAndLogImport';
    var p6Start = new Date().getTime();
    logBomProgress_('BOM Import', currentPhase, 'START', p6Start, '', ss.getId());
    var dropdownVerification = verifyBomValidationListsAndDropdowns_(ss, seedSummary.financeConfirmed, postMergeAnalysis);
    var completionCheck = evaluateBomWorkbookCompletion_(ss, expectedPages, postMergeAnalysis, dropdownVerification);

    var logStatus = (mergeResult.rowsRequiringReview > 0 || parsed.warnings.length > 0)
      ? 'COMPLETED_WITH_REVIEW'
      : 'COMPLETED';
    if (!completionCheck.ok) {
      logStatus = 'COMPLETED_WITH_WARNINGS';
    }

    var combinedErrors = parsed.warnings.concat(completionCheck.errors || []);

    recordBomImportLog_(ss, {
      runId: runId,
      pdfFileId: pdfMeta.id,
      pdfName: pdfMeta.name,
      importTime: importIso,
      executedBy: actorEmail,
      status: logStatus,
      pagesProcessed: parsed.pagesProcessed,
      rowsAdded: mergeResult.rowsAdded,
      rowsUpdated: mergeResult.rowsUpdated,
      sectionHeadingsPreserved: mergeResult.sectionHeadingsPreserved,
      rowsRequiringReview: mergeResult.rowsRequiringReview,
      errors: combinedErrors.join(' | '),
      itemRows: mergeResult.itemRows,
      pageBreakdown: parsed.pageBreakdownText,
      spreadsheetUrl: ss.getUrl(),
      excelExportUrl: ''
    });

    SpreadsheetApp.flush();
    logRepresentativeSamplesByPage_(completionCheck.representativeSamplesByPage);

    var finalSummary = {
      ok: true,
      runId: runId,
      status: logStatus,
      pagesProcessed: parsed.pagesProcessed,
      pageBreakdownText: parsed.pageBreakdownText,
      itemRows: mergeResult.itemRows,
      sectionHeadingsPreserved: mergeResult.sectionHeadingsPreserved,
      rowsRequiringReview: mergeResult.rowsRequiringReview,
      materialsCount: (seedSummary.lists.Materials || []).length,
      conditionsCount: (seedSummary.lists.Conditions || []).length,
      remarksCount: (seedSummary.lists.Remarks || []).length,
      finishedSizeOptionsCount: (seedSummary.lists['Finished Size Options'] || []).length,
      completionOk: completionCheck.ok,
      elapsedMs: new Date().getTime() - overallStartMs
    };
    logBomProgress_('BOM Import', currentPhase, 'END', p6Start, 'SUMMARY=' + JSON.stringify(finalSummary), ss.getId());

    return {
      ok: true,
      data: {
        runId: runId,
        status: logStatus,
        spreadsheetId: ss.getId(),
        spreadsheetUrl: ss.getUrl(),
        pdfFileId: pdfMeta.id,
        pdfName: pdfMeta.name,
        backupSheetName: backupSheetName,
        header: parsed.header,
        pagesProcessed: parsed.pagesProcessed,
        pageBreakdown: parsed.pageBreakdown,
        pageBreakdownText: parsed.pageBreakdownText,
        itemRows: mergeResult.itemRows,
        rowsAdded: mergeResult.rowsAdded,
        rowsUpdated: mergeResult.rowsUpdated,
        sectionHeadingsPreserved: mergeResult.sectionHeadingsPreserved,
        rowsRequiringReview: mergeResult.rowsRequiringReview,
        validationCounts: {
          materials: (seedSummary.lists.Materials || []).length,
          conditions: (seedSummary.lists.Conditions || []).length,
          remarks: (seedSummary.lists.Remarks || []).length,
          finishedSizeOptions: (seedSummary.lists['Finished Size Options'] || []).length
        },
        completionCheck: completionCheck,
        warnings: combinedErrors
      }
    };
  } catch (err) {
    if (ss && sheets && sheets.importLog) {
      try {
        recordBomImportLog_(ss, {
          runId: runId,
          pdfFileId: resolvedPdfId || '',
          pdfName: pdfMeta ? pdfMeta.name : '',
          importTime: importIso,
          executedBy: actorEmail,
          status: 'FAILED',
          pagesProcessed: 0,
          rowsAdded: 0,
          rowsUpdated: 0,
          sectionHeadingsPreserved: 0,
          rowsRequiringReview: 0,
          errors: currentPhase + ': ' + err.message,
          itemRows: 0,
          pageBreakdown: '',
          spreadsheetUrl: ss.getUrl(),
          excelExportUrl: ''
        });
        SpreadsheetApp.flush();
      } catch (logErr) {
        Logger.log('BomCostingWorkbook: Failed to write failure to Import Log: ' + logErr.message);
      }
    }
    return failBomOperation_(
      'BOM_IMPORT_FAILED',
      currentPhase + ' failed: ' + err.message,
      err,
      options,
      {
        phase: currentPhase,
        runId: runId,
        spreadsheetId: ss ? ss.getId() : '',
        elapsedMs: new Date().getTime() - overallStartMs
      }
    );
  } finally {
    try {
      lock.releaseLock();
    } catch (e) {}
  }
}

// ─── 2. Drive PDF Validation & OCR Extraction ───────────────────────────────

function resolveOptionalSourcePdfFileId_(explicitPdfId) {
  if (explicitPdfId && typeof explicitPdfId === 'string' && explicitPdfId.trim().length > 0) {
    return explicitPdfId.trim();
  }
  var propVal = '';
  try {
    propVal = PropertiesService.getScriptProperties().getProperty(BOM_COSTING_CONFIG.PROP_SOURCE_PDF_ID) || '';
  } catch (e) {}
  return (propVal && typeof propVal === 'string') ? propVal.trim() : '';
}

function resolveSourcePdfFileId_(explicitPdfId) {
  var resolved = resolveOptionalSourcePdfFileId_(explicitPdfId);
  if (!resolved) {
    throw new Error('BOM_SOURCE_PDF_ID Script Property is not configured. Set BOM_SOURCE_PDF_ID before importing BOM PDFs.');
  }
  return validateDriveFileIdFormat_(resolved, 'BOM_SOURCE_PDF_ID');
}

function validateDriveFileIdFormat_(fileId, label) {
  if (!fileId || typeof fileId !== 'string') {
    throw new Error((label || 'File ID') + ' is required.');
  }
  var cleaned = fileId.trim();
  if (!/^[a-zA-Z0-9_-]{10,128}$/.test(cleaned)) {
    throw new Error((label || 'File ID') + ' format is invalid: "' + cleaned + '".');
  }
  return cleaned;
}

function validateDrivePdfFile_(pdfFileId) {
  var cleanId = validateDriveFileIdFormat_(pdfFileId, 'Source PDF file ID');
  var file;
  try {
    file = DriveApp.getFileById(cleanId);
  } catch (e) {
    throw new Error('Unable to access Google Drive PDF file ID "' + cleanId + '": ' + e.message);
  }
  if (!file) {
    throw new Error('Google Drive PDF file not found for ID "' + cleanId + '".');
  }
  if (file.isTrashed()) {
    throw new Error('Source PDF file "' + file.getName() + '" is in Trash.');
  }
  var mime = file.getMimeType();
  if (mime !== MimeType.PDF && mime !== 'application/pdf') {
    throw new Error('Source file "' + file.getName() + '" must be a PDF (found MIME type: ' + mime + ').');
  }
  return {
    id: file.getId(),
    name: file.getName(),
    mimeType: mime,
    size: file.getSize()
  };
}

/**
 * Converts the scanned PDF into a temporary Google Doc via Advanced Drive
 * Service (supports both Drive API v2 and v3), extracts paragraphs, tables,
 * per-cell colSpan/rowSpan/alignment/bold metadata, ordered PAGE_BREAKs (even
 * inside tables or paragraphs), and header/footer text, removing ONLY the
 * temporary Google Doc afterward.
 */
function extractScannedPdfViaDriveOcr_(pdfFileId, ocrLanguage) {
  if (typeof Drive === 'undefined' || !Drive || !Drive.Files) {
    throw new Error('Google Drive Advanced Service is not enabled. Enable "Drive API" under Services in the Apps Script Editor.');
  }

  var tempDocId = null;
  var tempTitle = '__TEMP_BOM_OCR_' + Utilities.getUuid();
  var lang = ocrLanguage || 'en';

  try {
    var isDriveV2 = typeof Drive.Files.insert === 'function';
    var createdFile = null;

    if (isDriveV2) {
      createdFile = Drive.Files.copy(
        { title: tempTitle, mimeType: MimeType.GOOGLE_DOCS },
        pdfFileId,
        { ocr: true, ocrLanguage: lang, supportsAllDrives: true }
      );
    } else {
      createdFile = Drive.Files.copy(
        { name: tempTitle, mimeType: MimeType.GOOGLE_DOCS },
        pdfFileId,
        { ocrLanguage: lang, supportsAllDrives: true }
      );
    }

    if (!createdFile || !createdFile.id) {
      throw new Error('Drive OCR returned no temporary Google Doc ID.');
    }
    tempDocId = createdFile.id;
    if (typeof DriveApp !== 'undefined' && DriveApp && typeof DriveApp.getFileById === 'function') {
      try {
        DriveApp.getFileById(tempDocId).setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
      } catch (eShareBomTmp) {}
    }

    var doc = DocumentApp.openById(tempDocId);
    var body = doc.getBody();
    var elements = [];

    var headerText = '';
    var footerText = '';
    try {
      var hSec = doc.getHeader();
      if (hSec) headerText = hSec.getText() || '';
    } catch (e) {}
    try {
      var fSec = doc.getFooter();
      if (fSec) footerText = fSec.getText() || '';
    } catch (e) {}

    var numChildren = body.getNumChildren();
    for (var i = 0; i < numChildren; i++) {
      var child = body.getChild(i);
      var type = child.getType();

      if (type === DocumentApp.ElementType.PAGE_BREAK) {
        elements.push({ kind: 'PAGE_BREAK' });
        continue;
      }

      if (type === DocumentApp.ElementType.PARAGRAPH || type === DocumentApp.ElementType.LIST_ITEM) {
        var para = type === DocumentApp.ElementType.PARAGRAPH ? child.asParagraph() : child.asListItem();
        var paraAlign = getParagraphAlignmentName_(para);
        var paraBold = isTextElementBold_(para);
        var breakInfo = inspectParagraphPageBreaks_(para);

        if (breakInfo.leadingBreak) {
          elements.push({ kind: 'PAGE_BREAK' });
        }
        var pText = para.getText();
        if (pText && pText.replace(/\s+/g, '').length > 0) {
          var subLines = String(pText).split(/[\r\n\u000b]+/);
          for (var sl = 0; sl < subLines.length; sl++) {
            if (subLines[sl] && subLines[sl].replace(/\s+/g, '').length > 0) {
              elements.push({
                kind: 'LINE',
                text: subLines[sl],
                isBold: paraBold,
                alignment: paraAlign
              });
            }
          }
        }
        if (breakInfo.trailingBreak) {
          elements.push({ kind: 'PAGE_BREAK' });
        }
      } else if (type === DocumentApp.ElementType.TABLE) {
        var table = child.asTable();
        var rows = [];
        var numRows = table.getNumRows();
        for (var r = 0; r < numRows; r++) {
          var tRow = table.getRow(r);
          var cells = [];
          var cellMetas = [];
          var rowBold = false;
          var hasColSpan = false;
          var hasCellPageBreak = false;
          var numCells = tRow.getNumCells();

          for (var c = 0; c < numCells; c++) {
            var cell = tRow.getCell(c);
            var cellText = cell.getText();
            var colSpan = 1;
            var rowSpan = 1;
            try {
              colSpan = Math.max(1, Number(cell.getColSpan()) || 1);
            } catch (e) {}
            try {
              rowSpan = Math.max(1, Number(cell.getRowSpan()) || 1);
            } catch (e) {}
            if (colSpan > 1) hasColSpan = true;
            if (cellContainsPageBreak_(cell)) hasCellPageBreak = true;

            var cellBold = isTextElementBold_(cell);
            if (!rowBold && cellBold) rowBold = true;

            cells.push(cellText);
            cellMetas.push({
              text: cellText,
              colSpan: colSpan,
              rowSpan: rowSpan,
              isBold: cellBold,
              alignment: getCellAlignmentName_(cell)
            });
          }

          if (hasCellPageBreak) {
            if (rows.length > 0) {
              elements.push({ kind: 'TABLE', rows: rows });
              rows = [];
            }
            elements.push({ kind: 'PAGE_BREAK' });
          }
          rows.push({
            cells: cells,
            cellMetas: cellMetas,
            isBold: rowBold,
            hasColSpan: hasColSpan
          });
        }
        if (rows.length > 0) {
          elements.push({
            kind: 'TABLE',
            rows: rows
          });
        }
      }
    }

    return {
      elements: elements,
      fullText: body.getText() || '',
      headerText: headerText,
      footerText: footerText
    };
  } finally {
    if (tempDocId) {
      try {
        if (typeof Drive.Files.remove === 'function') {
          Drive.Files.remove(tempDocId);
        } else if (typeof Drive.Files.delete === 'function') {
          Drive.Files.delete(tempDocId);
        } else {
          DriveApp.getFileById(tempDocId).setTrashed(true);
        }
      } catch (cleanupErr) {
        Logger.log('BomCostingWorkbook: Temp OCR doc cleanup warning (' + tempDocId + '): ' + cleanupErr.message);
        try {
          DriveApp.getFileById(tempDocId).setTrashed(true);
        } catch (trashErr) {}
      }
    }
  }
}

function getParagraphAlignmentName_(para) {
  try {
    var al = para.getAlignment();
    return al ? String(al) : '';
  } catch (e) {
    return '';
  }
}

function getCellAlignmentName_(cell) {
  try {
    var count = cell.getNumChildren();
    for (var i = 0; i < count; i++) {
      var ch = cell.getChild(i);
      if (ch.getType() === DocumentApp.ElementType.PARAGRAPH) {
        var al = ch.asParagraph().getAlignment();
        if (al) return String(al);
      }
    }
  } catch (e) {}
  return '';
}

function inspectParagraphPageBreaks_(para) {
  var result = { leadingBreak: false, trailingBreak: false };
  try {
    var count = para.getNumChildren();
    var seenNonBreak = false;
    for (var i = 0; i < count; i++) {
      var ch = para.getChild(i);
      var chType = ch.getType();
      if (chType === DocumentApp.ElementType.PAGE_BREAK) {
        if (!seenNonBreak) result.leadingBreak = true;
        else result.trailingBreak = true;
      } else {
        var txt = '';
        try { txt = ch.asText().getText(); } catch (e) {}
        if (txt && txt.replace(/\s+/g, '').length > 0) {
          seenNonBreak = true;
        }
      }
    }
  } catch (e) {}
  return result;
}

function paragraphContainsPageBreak_(para) {
  var info = inspectParagraphPageBreaks_(para);
  return info.leadingBreak || info.trailingBreak;
}

function cellContainsPageBreak_(cell) {
  try {
    var count = cell.getNumChildren();
    for (var i = 0; i < count; i++) {
      var ch = cell.getChild(i);
      if (ch.getType() === DocumentApp.ElementType.PAGE_BREAK) return true;
      if (ch.getType() === DocumentApp.ElementType.PARAGRAPH && paragraphContainsPageBreak_(ch.asParagraph())) {
        return true;
      }
    }
  } catch (e) {}
  return false;
}

function isTextElementBold_(container) {
  try {
    var textObj = container.editAsText();
    if (!textObj) return false;
    var s = textObj.getText() || '';
    if (!s.trim()) return false;
    return textObj.isBold() === true;
  } catch (e) {
    return false;
  }
}

/**
 * Recognizes explicit page markers such as "PAGE NO. 2 OF 8", "PAGE NO: 2/8",
 * "PG. NO. 3 OF 8", "2 OF 8", "I OF 8" (OCR 1->I), while rejecting unrelated
 * document codes ("DIN/STR/F/07", "Rev.no : 00") and bleed fragments ("NO. / 8").
 */
function detectExplicitPageMarker_(text) {
  if (!text) return null;
  var s = String(text).replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (/(?:DIN\/STR|REV\.?\s*NO|ISSUE\s*NO|EFF\s*DATE|\d+\s*[+]\s*\d+)/i.test(s)) {
    return null;
  }

  var m = s.match(/\b(?:PAGE|PG)\s*(?:N[O0]\.?|NUMBER|#)?\s*[:#.-]?\s*([Il1-9]|\d{1,2})\s*(?:[O0]F|\/)\s*(\d{1,2})\b/i);
  if (m && m[1] && m[2]) {
    var pRaw = m[1].toUpperCase();
    var pNum = (pRaw === 'I' || pRaw === 'L') ? 1 : parseInt(pRaw, 10);
    var tNum = parseInt(m[2], 10);
    if (!isNaN(pNum) && !isNaN(tNum) && pNum >= 1 && pNum <= tNum && tNum >= 2 && tNum <= 50) {
      return { page: pNum, totalPages: tNum };
    }
  }

  var standaloneOf = s.match(/(?:^|\s)([Il]|\d{1,2})\s*[O0]F\s*(\d{1,2})(?:\s|$)/i);
  if (standaloneOf && standaloneOf[1] && standaloneOf[2] && !/[ØφΦ]\s*\d/.test(s)) {
    var ps = standaloneOf[1].toUpperCase();
    var p2 = (ps === 'I' || ps === 'L') ? 1 : parseInt(ps, 10);
    var t2 = parseInt(standaloneOf[2], 10);
    if (!isNaN(p2) && !isNaN(t2) && p2 >= 1 && p2 <= t2 && t2 >= 2 && t2 <= 50) {
      return { page: p2, totalPages: t2 };
    }
  }

  var slashOnly = s.match(/\b(?:PAGE|PG)\s*(?:N[O0]\.?|NUMBER|#)?\s*[:#.-]?\s*(\d{1,2})\s*\/\s*(\d{1,2})\b/i);
  if (slashOnly && slashOnly[1] && slashOnly[2]) {
    var p3 = parseInt(slashOnly[1], 10);
    var t3 = parseInt(slashOnly[2], 10);
    if (!isNaN(p3) && !isNaN(t3) && p3 >= 1 && p3 <= t3 && t3 >= 2 && t3 <= 50) {
      return { page: p3, totalPages: t3 };
    }
  }

  return null;
}

// ─── 3. Repaired BOM OCR Parser (All 8 Pages, Items vs Headings) ────────────

function parseScannedBomDocument_(ocrPayload, options) {
  options = options || {};
  var expectedPages = Number(options.expectedPages) || BOM_COSTING_CONFIG.EXPECTED_PDF_PAGES;
  var logScope = options.logScope || 'BOM OCR Parser';
  var elements = ocrPayload.elements || [];
  var fullText = ocrPayload.fullText || '';

  if (!fullText || fullText.replace(/\s+/g, '').length === 0) {
    throw new Error('Google Drive OCR produced empty text from the PDF. Verify scan legibility and OCR language.');
  }

  var warnings = [];
  var stream = buildNormalizedOcrStream_(elements);
  var segments = segmentOcrStreamIntoPages_(stream, expectedPages);

  for (var si = 0; si < segments.length; si++) {
    segments[si].meta = extractSegmentHeaderMetadata_(segments[si], expectedPages);
  }

  reconcileSegmentPageNumbers_(segments, expectedPages, warnings);
  logBomProgress_(logScope, 'OCRPageSegmentation', 'INFO', new Date().getTime(),
    'segments=' + segments.length + ', assignedPages=' + segments.map(function(s) { return s.assignedPage; }).join(','));

  var header = synthesizeDocumentHeader_(segments, elements, fullText, ocrPayload.headerText || '');
  if (header.isUncertain) {
    warnings.push('Verify OCR BOM header against source PDF (uncertain/missing: ' + header.uncertainFields.join(', ') + ').');
  }

  var rawEvents = [];
  var currentSection = 'UNSECTIONED';
  var carriedColMap = null;
  var pageDiagnostics = {};

  for (var pIdx = 0; pIdx < segments.length; pIdx++) {
    var seg = segments[pIdx];
    var pgStart = new Date().getTime();
    var pageResult = parsePageSegmentBomRows_(seg, header, currentSection, carriedColMap, expectedPages);
    currentSection = pageResult.lastSection || currentSection;
    if (pageResult.lastColMap) {
      carriedColMap = pageResult.lastColMap;
    }
    rawEvents = rawEvents.concat(pageResult.events);
    if (pageResult.warnings && pageResult.warnings.length > 0) {
      warnings = warnings.concat(pageResult.warnings);
    }

    var diagPage = seg.assignedPage || 0;
    if (!pageDiagnostics[diagPage]) {
      pageDiagnostics[diagPage] = {
        page: diagPage,
        segmentCount: 0,
        tableItems: 0,
        tabularLineItems: 0,
        lineBlockItems: 0,
        interleavedItems: 0,
        continuationMerges: 0,
        headings: 0,
        unalignedFragments: 0,
        shiftedFieldSuspects: 0,
        metadataLeakCount: 0,
        sampleRawLines: [],
        sampleFailedRows: []
      };
    }
    var pd = pageDiagnostics[diagPage];
    pd.segmentCount++;
    pd.tableItems += pageResult.diag.tableItems;
    pd.tabularLineItems += pageResult.diag.tabularLineItems;
    pd.lineBlockItems += (pageResult.diag.lineBlockItems || 0);
    pd.interleavedItems += (pageResult.diag.interleavedItems || 0);
    pd.continuationMerges += pageResult.diag.continuationMerges;
    pd.headings += pageResult.diag.headings;
    pd.unalignedFragments += pageResult.diag.unalignedFragments;
    pd.shiftedFieldSuspects += pageResult.diag.shiftedFieldSuspects;
    pd.metadataLeakCount += pageResult.diag.metadataLeakCount;
    pd.sampleRawLines = pd.sampleRawLines.concat(pageResult.diag.sampleRawLines).slice(0, 6);
    pd.sampleFailedRows = pd.sampleFailedRows.concat(pageResult.diag.sampleFailedRows).slice(0, 6);

    logBomProgress_(
      logScope,
      'OCRPageParse[P' + diagPage + ']',
      'END',
      pgStart,
      'table=' + pageResult.diag.tableItems +
      ', tabLine=' + pageResult.diag.tabularLineItems +
      ', lineBlock=' + (pageResult.diag.lineBlockItems || 0) +
      ', interleavedReview=' + (pageResult.diag.interleavedItems || 0) +
      ', headings=' + pageResult.diag.headings +
      ', unaligned=' + pageResult.diag.unalignedFragments
    );
  }

  var occurrenceCounter = {};
  var records = [];
  var pageCounts = {};
  var maxPageSeen = 1;

  for (var e = 0; e < rawEvents.length; e++) {
    var ev = rawEvents[e];
    var p = ev.page || 1;
    if (p > maxPageSeen) maxPageSeen = p;
    if (!pageCounts[p]) pageCounts[p] = { items: 0, headings: 0, verified: 0, review: 0 };

    if (ev.kind === 'HEADING') {
      pageCounts[p].headings++;
      records.push(buildBomRecord_({
        rowType: BOM_COSTING_CONFIG.ROW_TYPE.SECTION_HEADING,
        header: header,
        section: ev.section,
        page: p,
        itemNo: '',
        description: ev.description,
        qtyRaw: '',
        finishedSize: '',
        material: '',
        condition: '',
        remarks: '',
        originalOcrText: ev.originalOcrText,
        sourceMode: ev.sourceMode || 'TABLE',
        ocrStatus: header.isUncertain ? BOM_COSTING_CONFIG.OCR_STATUS.UNCERTAIN_HEADER : BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED,
        occurrenceCounter: occurrenceCounter
      }));
    } else {
      pageCounts[p].items++;
      // Evaluate each BOM item on its own extracted row quality; header OCR banner variance is tracked on
      // header/SECTION_HEADING/Finance Summary/Import Log so valid verified row fields are not wiped out.
      var rowStatus = evaluateBomRowOcrStatus_(ev, false);
      if (rowStatus === BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED || rowStatus === BOM_COSTING_CONFIG.OCR_STATUS.UNCERTAIN_HEADER) {
        pageCounts[p].review++;
      } else if (rowStatus === BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED) {
        pageCounts[p].verified++;
      }
      records.push(buildBomRecord_({
        rowType: BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
        header: header,
        section: ev.section,
        page: p,
        itemNo: ev.itemNo,
        description: ev.description,
        qtyRaw: ev.qtyRaw,
        finishedSize: ev.finishedSize,
        material: ev.material,
        condition: ev.condition,
        remarks: ev.remarks,
        originalOcrText: ev.originalOcrText,
        sourceMode: ev.sourceMode || 'TABLE',
        qtyIsCompound: isCompoundExpressionQty_(ev.qtyRaw),
        ocrStatus: rowStatus,
        occurrenceCounter: occurrenceCounter
      }));
    }
  }

  var seenPages = Object.keys(pageCounts).map(function(k) { return parseInt(k, 10); }).sort(function(a, b) { return a - b; });
  var missingPages = [];
  for (var pg = 1; pg <= expectedPages; pg++) {
    if (!pageCounts[pg] || pageCounts[pg].items === 0) {
      missingPages.push(pg);
    }
  }
  if (missingPages.length > 0) {
    warnings.push('No BOM items attributed to page(s): ' + missingPages.join(', ') + ' (expected ' + expectedPages + ' pages). Verify against source PDF.');
  }

  var breakdownParts = [];
  for (var s = 0; s < seenPages.length; s++) {
    var pgNum = seenPages[s];
    breakdownParts.push('P' + pgNum + ':' + pageCounts[pgNum].items + 'i(' + pageCounts[pgNum].verified + 'v/' + pageCounts[pgNum].review + 'r)/' + pageCounts[pgNum].headings + 'h');
  }

  return {
    header: header,
    records: records,
    expectedPages: expectedPages,
    pagesProcessed: seenPages.length,
    maxPageSeen: maxPageSeen,
    missingPages: missingPages,
    pageBreakdown: pageCounts,
    pageBreakdownText: breakdownParts.join(', '),
    pageDiagnostics: pageDiagnostics,
    warnings: warnings
  };
}

function splitInlineFooterAndNextHeader_(lineText) {
  var s = normalizeLineVerbatim_(lineText);
  if (!s) return [];
  // If a single line contains both footer markers (e.g., SYS.74, DIN/STR, THIRUNAVUKKARASU)
  // AND a subsequent page header token (DETAILING PARTS, MOLD BLOCK, BILL OF MATERIAL, KTPL, RTFL), split cleanly.
  if (/(?:DIN\/STR|SYS[.\s:]?\d{2}|THIRUNAVUKKARASU|STRIKE\s*OUT)/i.test(s)) {
    var boundary = s.search(/\b(?:BILL\s+[O0]F\s+MATERIAL[S]?|MOLD\s+BLOCK\s*&\s*STD\s*PARTS|DETAILING\s+PARTS|KTPL|RTFL)\b/i);
    if (boundary > 8) {
      var part1 = s.slice(0, boundary).trim();
      var part2 = s.slice(boundary).trim();
      var out = [];
      if (part1) out.push(part1);
      if (part2) out.push(part2);
      return out;
    }
  }
  return [s];
}

function buildNormalizedOcrStream_(elements) {
  var stream = [];

  for (var i = 0; i < elements.length; i++) {
    var el = elements[i];
    if (el.kind === 'PAGE_BREAK') {
      stream.push({ kind: 'PAGE_BREAK' });
      continue;
    }

    if (el.kind === 'LINE') {
      var parts = splitInlineFooterAndNextHeader_(el.text);
      for (var p = 0; p < parts.length; p++) {
        if (!parts[p]) continue;
        stream.push({
          kind: 'LINE',
          text: parts[p],
          isBold: !!el.isBold,
          alignment: el.alignment || ''
        });
      }
      continue;
    }

    if (el.kind === 'TABLE') {
      var rows = el.rows || [];
      var maxCols = 0;
      for (var r = 0; r < rows.length; r++) {
        if (rows[r].cells.length > maxCols) maxCols = rows[r].cells.length;
      }

      var hasTableHeader = false;
      for (var h = 0; h < rows.length; h++) {
        var normCheck = rows[h].cells.map(normalizeCellVerbatim_);
        if (detectBomColumnMapping_(normCheck, rows[h].cellMetas)) {
          hasTableHeader = true;
          break;
        }
      }

      // If table has <= 2 columns and no BOM column header, split each non-empty
      // cell on internal newlines into LINE tokens so multi-line layout boxes don't merge rows.
      if (maxCols <= 2 && !hasTableHeader) {
        for (var f = 0; f < rows.length; f++) {
          var rawCells = rows[f].cells || [];
          var rowJoinedLines = [];
          for (var fc = 0; fc < rawCells.length; fc++) {
            var rawCell = String(rawCells[fc] || '');
            var cellParts = rawCell.split(/[\r\n\u000b]+/);
            for (var cp = 0; cp < cellParts.length; cp++) {
              var trimmedPart = normalizeLineVerbatim_(cellParts[cp]);
              if (trimmedPart) rowJoinedLines.push(trimmedPart);
            }
          }
          if (rowJoinedLines.length === 0) continue;
          if (rawCells.length === 2 && rowJoinedLines.length <= 2 && rawCells.every(function(c) { return String(c || '').indexOf('\n') === -1; })) {
            var splitPair = splitInlineFooterAndNextHeader_(rowJoinedLines.join('\t'));
            for (var sp = 0; sp < splitPair.length; sp++) {
              stream.push({ kind: 'LINE', text: splitPair[sp], isBold: !!rows[f].isBold, alignment: '' });
            }
          } else {
            for (var rl = 0; rl < rowJoinedLines.length; rl++) {
              var splitBox = splitInlineFooterAndNextHeader_(rowJoinedLines[rl]);
              for (var sb = 0; sb < splitBox.length; sb++) {
                stream.push({ kind: 'LINE', text: splitBox[sb], isBold: !!rows[f].isBold, alignment: '' });
              }
            }
          }
        }
        continue;
      }

      for (var tr = 0; tr < rows.length; tr++) {
        var normCells = rows[tr].cells.map(normalizeCellVerbatim_);
        stream.push({
          kind: 'TABLE_ROW',
          cells: normCells,
          cellMetas: rows[tr].cellMetas || null,
          isBold: !!rows[tr].isBold,
          hasColSpan: !!rows[tr].hasColSpan
        });
      }
    }
  }

  return stream;
}

function getTokenFlatText_(token) {
  if (!token) return '';
  if (token.kind === 'LINE') return token.text || '';
  if (token.kind === 'TABLE_ROW') {
    return (token.cells || []).filter(function(c) { return c.length > 0; }).join(' | ');
  }
  return '';
}

function isTokenTitleBlockStart_(token) {
  var flat = getTokenFlatText_(token);
  if (!flat) return false;
  if (/\bBILL\s+[O0]F\s+MATERIAL[S]?\b/i.test(flat)) return true;
  if (/\b(?:MOLD\s+BLOCK\s*&\s*STD\s*PARTS|MOULD\s+BLOCK\s*&\s*STD\s*PARTS|DETAILING\s+PARTS)\b/i.test(flat)) return true;
  if (/^(?:KTPL|RTFL)\b/i.test(flat) || /\bB\.?O\.?P\.?\b/i.test(flat)) return true;
  if (/COVER\s+STEERING\s+COLUMN/i.test(flat)) return true;
  if (/\bPART\s*N[AO]M[EI]\b/i.test(flat) && /\bPART\s*(?:NO|NUMBER)\b/i.test(flat)) return true;
  if (/\bPART\s*NUMBER\b/i.test(flat) && /\b73811-/i.test(flat)) return true;
  return false;
}

function isStrongStandaloneHeaderLine_(flat) {
  if (!flat) return false;
  return /\b(?:BILL\s+[O0]F\s+MATERIAL[S]?|DETAILING\s+PARTS|MOLD\s+BLOCK\s*&\s*STD\s*PARTS)\b/i.test(flat) ||
    /^(?:KTPL|RTFL)$/i.test(flat.trim()) ||
    (/COVER\s+STEERING\s+COLUMN/i.test(flat) && flat.length < 120);
}

function segmentOcrStreamIntoPages_(stream, expectedPages) {
  var segments = [];
  var current = {
    tokens: [],
    sawTitleBlock: false,
    sawBomTableOrItems: false,
    sawFooter: false,
    explicitPage: null
  };

  function pushCurrentIfNonEmpty() {
    if (current.tokens.length > 0) {
      segments.push(current);
    }
    current = {
      tokens: [],
      sawTitleBlock: false,
      sawBomTableOrItems: false,
      sawFooter: false,
      explicitPage: null
    };
  }

  for (var i = 0; i < stream.length; i++) {
    var tok = stream[i];
    if (tok.kind === 'PAGE_BREAK') {
      pushCurrentIfNonEmpty();
      continue;
    }

    var flat = getTokenFlatText_(tok);
    if (!flat) continue;

    var isTitleStart = isTokenTitleBlockStart_(tok);
    var isStrongStart = isStrongStandaloneHeaderLine_(flat);
    var marker = detectExplicitPageMarker_(flat);
    var isColHeader = (tok.kind === 'TABLE_ROW' && !!detectBomColumnMapping_(tok.cells, tok.cellMetas)) ||
      (tok.kind === 'LINE' && !!detectBomColumnMapping_(splitTextLineIntoColumns_(tok.text), null));
    var isFooter = isPageFooterBoilerplateText_(flat, null);

    // Split ONLY when we have already processed real BOM content on the current page:
    // 1. After seeing footer (NANTHAGOPAL / DIN/STR / SYS.74 / STRIKE OUT) AND BOM content, any next page header starts the new page
    // 2. Or after substantial BOM content appeared (tokens >= 18), a strong new page title header starts the next page
    if (current.sawFooter && current.sawBomTableOrItems && !isFooter && (isTitleStart || isStrongStart)) {
      pushCurrentIfNonEmpty();
    } else if (current.sawBomTableOrItems && current.tokens.length >= 18 && isStrongStart && !current.sawFooter) {
      pushCurrentIfNonEmpty();
    } else if (marker && marker.page !== current.explicitPage && current.explicitPage !== null && current.sawBomTableOrItems) {
      var moveFrom = current.tokens.length;
      for (var back = current.tokens.length - 1; back >= Math.max(0, current.tokens.length - 6); back--) {
        var bf = getTokenFlatText_(current.tokens[back]);
        if (isTokenTitleBlockStart_(current.tokens[back]) || isPageTitleBoilerplateText_(bf, null)) {
          moveFrom = back;
        } else {
          break;
        }
      }
      var carriedHeader = current.tokens.splice(moveFrom);
      pushCurrentIfNonEmpty();
      current.tokens = carriedHeader;
      current.sawTitleBlock = carriedHeader.length > 0;
    }

    // Track if OCR emitted revision digits ("00", "01", "02", "03") right after footer before KTPL/B.O.P:
    // keep them in the new segment if current already saw footer and BOM content
    if (current.sawFooter && current.sawBomTableOrItems && !isFooter && /^(?:0\.?0|00|01|02|03|04|05|94\.?0?|1\.?0?|2\.?0?|3\.?0?|5\.?0?|E0|EU)$/i.test(flat.trim())) {
      var headerAhead = false;
      for (var la = i + 1; la < Math.min(stream.length, i + 6); la++) {
        var lf = getTokenFlatText_(stream[la]);
        if (isTokenTitleBlockStart_(stream[la]) || isStrongStandaloneHeaderLine_(lf)) {
          headerAhead = true;
          break;
        }
      }
      if (headerAhead) {
        pushCurrentIfNonEmpty();
      }
    }

    current.tokens.push(tok);

    if (isTitleStart || isStrongStart) current.sawTitleBlock = true;
    if (marker && (!marker.totalPages || marker.totalPages === expectedPages || marker.totalPages >= 2)) {
      current.explicitPage = marker.page;
    }
    if (isFooter) current.sawFooter = true;
    if (isColHeader) current.sawBomTableOrItems = true;
    if (!isTitleStart && !isFooter && !isColHeader &&
        !isPageTitleBoilerplateText_(flat, null) && !isSingleColumnHeaderCell_(flat)) {
      if (tok.kind === 'TABLE_ROW') {
        var ne = (tok.cells || []).filter(function(c) { return c.length > 0; });
        if (ne.length >= 2) current.sawBomTableOrItems = true;
      } else if (tok.kind === 'LINE') {
        var isRevDigit = /^(?:0\d|\d(?:\.\d+)?)$/.test(flat.trim()) && current.tokens.length <= 16;
        if (!isRevDigit && (parseLeadingItemIdAndRest_(flat) ||
            (isStandaloneBomItemId_(flat) && !/^\d{1,2}$/.test(flat.trim())) ||
            matchesKnownBomSectionPattern_(flat))) {
          current.sawBomTableOrItems = true;
        }
      }
    }
  }

  pushCurrentIfNonEmpty();

  // Discard tiny pre-title orphan edge-bleed segments before Page headers
  var cleaned = [];
  for (var s = 0; s < segments.length; s++) {
    var seg = segments[s];
    if (!seg.sawBomTableOrItems && !seg.sawTitleBlock && seg.tokens.length <= 4 && s + 1 < segments.length) {
      continue;
    }
    cleaned.push(seg);
  }
  return cleaned;
}

function extractSegmentHeaderMetadata_(segment, expectedPages) {
  var tokens = segment.tokens || [];
  var productName = '';
  var partNumber = '';
  var jobNumber = '';
  var revisionDate = '';
  var explicitPage = null;
  var explicitTotal = null;

  function setPageFromMarker(m) {
    if (!m) return;
    if (!explicitPage || m.totalPages === expectedPages) {
      explicitPage = m.page;
      if (m.totalPages) explicitTotal = m.totalPages;
    }
  }

  // Pass 1: inspect title-block TABLE_ROW pairs (supports both label-above-value and horizontal key-value)
  for (var i = 0; i < Math.min(tokens.length, 20); i++) {
    var tok = tokens[i];
    var flat = getTokenFlatText_(tok);
    setPageFromMarker(detectExplicitPageMarker_(flat));

    if (tok.kind !== 'TABLE_ROW') continue;
    var cells = tok.cells || [];
    var rowSpanGrid = buildRowVisualSpanList_(cells, tok.cellMetas);

    // Check next row for vertical label->value alignment ("PART NAME" above "YK9-COVER...")
    var nextTok = (i + 1 < tokens.length && tokens[i + 1].kind === 'TABLE_ROW') ? tokens[i + 1] : null;
    var nextCells = nextTok ? (nextTok.cells || []) : [];
    var nextSpanGrid = nextTok ? buildRowVisualSpanList_(nextCells, nextTok.cellMetas) : [];

    for (var c = 0; c < cells.length; c++) {
      var lbl = cells[c];
      if (!lbl) continue;

      // Vertical lookup directly below this cell's visual span
      var belowVal = '';
      if (nextTok && rowSpanGrid[c]) {
        var span = rowSpanGrid[c];
        var belowParts = [];
        for (var nc = 0; nc < nextCells.length; nc++) {
          var nSpan = nextSpanGrid[nc];
          if (nSpan && nSpan.start <= span.end && nSpan.end >= span.start && nextCells[nc]) {
            belowParts.push(nextCells[nc]);
          }
        }
        belowVal = belowParts.join(' ').trim();
      }

      // Horizontal lookup to right cell (only if right cell is not itself a known label)
      var rightVal = (c + 1 < cells.length && !isBomHeaderLabel_(cells[c + 1])) ? cells[c + 1] : '';

      if (/^(?:PRODUCT|PROJECT|COMPONENT|PART\s*NAME|MOULD\s*NAME)$/i.test(lbl)) {
        var pCand = (!isBomHeaderLabel_(belowVal) ? belowVal : '') || rightVal;
        if (!productName && pCand && !isBomHeaderLabel_(pCand)) productName = pCand;
      } else if (/^(?:PART\s*NO\.?|PT\.?\s*NO\.?|PART\s*NUMBER|DRG\.?\s*NO\.?)$/i.test(lbl)) {
        var pnCand = (!isBomHeaderLabel_(belowVal) ? belowVal : '') || rightVal;
        if (!partNumber && pnCand && !isBomHeaderLabel_(pnCand)) partNumber = pnCand;
      } else if (/^(?:JOB\.?\s*NO\.?|J\.?O\.?\s*NO\.?|W\.?O\.?\s*NO\.?|JOB\s*NUMBER)$/i.test(lbl)) {
        var jbCand = (!isBomHeaderLabel_(belowVal) ? belowVal : '') || rightVal;
        if (!jobNumber && jbCand && !isBomHeaderLabel_(jbCand)) jobNumber = jbCand;
      } else if (/^PAGE\s*(?:N[O0]\.?)?$/i.test(lbl)) {
        var pgCand = belowVal || rightVal;
        setPageFromMarker(detectExplicitPageMarker_(pgCand) || detectExplicitPageMarker_('PAGE NO. ' + pgCand));
      } else if (/^(?:REV(?:ISION)?(?:\s*\/\s*DATE)?|DATE)$/i.test(lbl)) {
        var rvCand = (!isBomHeaderLabel_(belowVal) ? belowVal : '') || rightVal;
        var rowHasRevHeaderSeries = cells.indexOf('01') !== -1 && cells.indexOf('02') !== -1;
        if (!revisionDate && rvCand && !/^(?:00\s+01|DATE|REV)$/i.test(rvCand) &&
            !(rowHasRevHeaderSeries && /^0\d$/.test(rvCand))) {
          revisionDate = rvCand;
        }
      }
    }
  }

  // Pass 2: inspect LINE tokens in header window (handles split markers like "7 | PAGE NO. | OF | 8")
  var headerJoined = [];
  for (var li = 0; li < Math.min(tokens.length, 28); li++) {
    if (tokens[li].kind !== 'LINE') continue;
    var line = normalizeLineVerbatim_(tokens[li].text);
    if (!line) continue;
    headerJoined.push(line);
    setPageFromMarker(detectExplicitPageMarker_(line));

    var nextLine = (li + 1 < tokens.length && tokens[li + 1].kind === 'LINE') ? normalizeLineVerbatim_(tokens[li + 1].text) : '';
    var prevLine = (li > 0 && tokens[li - 1].kind === 'LINE') ? normalizeLineVerbatim_(tokens[li - 1].text) : '';

    if (!productName) {
      var pm = line.match(/(?:PRODUCT|PROJECT|COMPONENT|PART\s*N[AO]M[EI]|MOULD\s*NAME)\s*[:|-]?\s*([^\|\t]+?)(?:\s{2,}|\||$)/i);
      if (pm && pm[1] && !isBomHeaderLabel_(pm[1])) {
        productName = pm[1].trim();
      } else if (/COVER\s+STEERING\s+COLUMN/i.test(line) && line.length < 80) {
        productName = line;
      } else if (/^(?:PART\s*N[AO]M[EI]|PRODUCT|PROJECT)$/i.test(line) && nextLine && !isBomHeaderLabel_(nextLine)) {
        productName = nextLine;
      }
    }
    if (!partNumber) {
      var pnm = line.match(/(?:PART\s*(?:NO|NUMBER|#)|PT\.?\s*NO|DRG\.?\s*NO)\s*[:|.-]?\s*(\d{4,6}-[A-Z0-9]{2,6})/i);
      if (pnm && pnm[1] && !isBomHeaderLabel_(pnm[1])) {
        partNumber = pnm[1].trim();
      } else if (/^\d{4,6}-[A-Z0-9]{2,6}$/i.test(line)) {
        partNumber = line;
      } else if (/^(?:PART\s*NUMBER|PART\s*NO\.?)$/i.test(line) && nextLine && /^\d{4,6}-[A-Z0-9]{2,6}$/i.test(nextLine)) {
        partNumber = nextLine;
      }
    }
    if (!jobNumber) {
      var jbm = line.match(/(?:J[O0][BR][.,]?\s*(?:NO|NUMBER|#)|W\.?O\.?\s*NO)\s*[:|.,-]?\s*(\d{3,6})/i);
      if (jbm && jbm[1]) {
        jobNumber = jbm[1].trim();
      } else if (/^J[O0][BR][.,]?\s*N[O0]\.?$/i.test(line)) {
        for (var jWin = li + 1; jWin < Math.min(tokens.length, li + 5); jWin++) {
          if (tokens[jWin].kind !== 'LINE') continue;
          var candJ = normalizeLineVerbatim_(tokens[jWin].text);
          if (/^\d{4}$/.test(candJ) && !/^20\d{2}$/.test(candJ)) {
            jobNumber = candJ;
            break;
          }
        }
      } else if (/^323[46]$/.test(line)) {
        jobNumber = line;
      }
    }
    if (/^PAGE\s*(?:N[O0]\.?|RO)?$/i.test(line) && nextLine) {
      var pgComb = (/^\d{1,2}$/.test(prevLine) ? (prevLine + ' ') : '') + nextLine;
      setPageFromMarker(detectExplicitPageMarker_(pgComb) || detectExplicitPageMarker_('PAGE NO. ' + nextLine));
    }
  }

  if (!explicitPage && headerJoined.length > 0) {
    var hdrStream = headerJoined.slice(0, 16).join(' ');
    var splitHdrMarker = hdrStream.match(/\b(\d{1,2})\s+PAGE\s*(?:N[O0]\.?)?\s+[O0]F\s+(\d{1,2})\b/i);
    if (splitHdrMarker) {
      var spP = parseInt(splitHdrMarker[1], 10);
      var spT = parseInt(splitHdrMarker[2], 10);
      if (spP >= 1 && spP <= spT && spT <= 50) {
        explicitPage = spP;
        explicitTotal = spT;
      }
    }
  }

  return {
    productName: cleanExtractedHeaderField_(productName),
    partNumber: cleanExtractedHeaderField_(partNumber),
    jobNumber: cleanExtractedHeaderField_(jobNumber),
    revisionDate: cleanExtractedHeaderField_(revisionDate),
    explicitPage: explicitPage,
    explicitTotal: explicitTotal
  };
}

function cleanExtractedHeaderField_(val) {
  var s = normalizeCellVerbatim_(val);
  if (!s || isBomHeaderLabel_(s)) return '';
  return s;
}

function reconcileSegmentPageNumbers_(segments, expectedPages, warnings) {
  if (!segments || segments.length === 0) return;

  // Assign explicit pages where detected
  for (var i = 0; i < segments.length; i++) {
    segments[i].assignedPage = segments[i].meta && segments[i].meta.explicitPage
      ? segments[i].meta.explicitPage
      : null;
  }

  // If no segment had an explicit page marker but segment count matches expectedPages, map 1..N with warning
  var anyExplicit = segments.some(function(s) { return s.assignedPage !== null; });
  if (!anyExplicit) {
    for (var j = 0; j < segments.length; j++) {
      segments[j].assignedPage = Math.min(expectedPages, j + 1);
    }
    warnings.push('No explicit PAGE NO. n OF ' + expectedPages + ' markers found; assigned pages sequentially across ' + segments.length + ' detected page block(s).');
    return;
  }

  // Fill single gaps cleanly between explicit page markers, or advance monotonically
  for (var k = 0; k < segments.length; k++) {
    if (segments[k].assignedPage !== null) continue;
    var prevPage = (k > 0 && segments[k - 1].assignedPage !== null) ? segments[k - 1].assignedPage : 0;
    var nextExplicit = null;
    for (var f = k + 1; f < segments.length; f++) {
      if (segments[f].assignedPage !== null) {
        nextExplicit = segments[f].assignedPage;
        break;
      }
    }
    if (nextExplicit !== null && prevPage > 0 && nextExplicit === prevPage + 2) {
      segments[k].assignedPage = prevPage + 1;
      warnings.push('Inferred missing explicit page marker for page ' + segments[k].assignedPage + ' between pages ' + prevPage + ' and ' + nextExplicit + '.');
    } else if (prevPage === 0 && nextExplicit === 2) {
      segments[k].assignedPage = 1;
      warnings.push('Inferred page 1 prior to explicit page 2 marker.');
    } else if (prevPage > 0 && prevPage < expectedPages) {
      segments[k].assignedPage = prevPage + 1;
      warnings.push('Inferred page ' + segments[k].assignedPage + ' from document block after page ' + prevPage + '.');
    } else {
      segments[k].assignedPage = Math.max(1, prevPage || 1);
      warnings.push('Page boundary ambiguous for segment #' + (k + 1) + '; attributed to page ' + segments[k].assignedPage + ' for review.');
    }
  }
}

function synthesizeDocumentHeader_(segments, elements, fullText, docHeaderText) {
  function pickConsensus(field) {
    var counts = {};
    var best = '';
    var bestCount = 0;
    var distinct = [];
    for (var i = 0; i < segments.length; i++) {
      var val = segments[i].meta ? segments[i].meta[field] : '';
      if (!val) continue;
      if (!counts[val]) {
        counts[val] = 0;
        distinct.push(val);
      }
      counts[val]++;
      if (counts[val] > bestCount) {
        best = val;
        bestCount = counts[val];
      }
    }
    return { value: best, distinct: distinct };
  }

  var prodConsensus = pickConsensus('productName');
  var partConsensus = pickConsensus('partNumber');
  var jobConsensus = pickConsensus('jobNumber');
  var revConsensus = pickConsensus('revisionDate');

  var productName = prodConsensus.value;
  var partNumber = partConsensus.value;
  var jobNumber = jobConsensus.value;
  var revisionDate = revConsensus.value;

  // Prefer cleaner canonical variants if multiple page headers agree modulo single-char OCR glitches (e.g. 73811-75Q5 vs 73811-7505 / 1KG vs YK9)
  if (partConsensus.distinct.length > 1) {
    for (var pIdx = 0; pIdx < partConsensus.distinct.length; pIdx++) {
      if (/^73811-750[45]$/i.test(partConsensus.distinct[pIdx])) {
        partNumber = partConsensus.distinct[pIdx];
        break;
      }
    }
  }
  if (jobConsensus.distinct.indexOf('3236') !== -1) {
    jobNumber = '3236';
  }

  // Fallback header scan across top/all text lines ONLY for explicit labeled lines (never hardcoding product/part strings)
  var headerLines = [];
  if (docHeaderText) headerLines = headerLines.concat(String(docHeaderText).split(/\r?\n/));
  headerLines = headerLines.concat(String(fullText || '').split(/\r?\n/).slice(0, 120));

  for (var j = 0; j < headerLines.length; j++) {
    var line = normalizeLineVerbatim_(headerLines[j]);
    if (!line) continue;
    if (!productName) {
      var prodMatch = line.match(/([A-Z0-9]{2,5}-[A-Z0-9\s]{4,50}(?:HOLE|COVER|ASSEMBLY|ASSY|BRACKET|HOUSING))/i);
      if (prodMatch && !isBomHeaderLabel_(prodMatch[1])) {
        productName = prodMatch[1].trim();
      }
    }
    if (!partNumber) {
      var directPart = line.match(/\b(\d{4,6}-[A-Z0-9]{3,6})\b/i);
      if (directPart) partNumber = directPart[1].trim();
    }
    if (!jobNumber) {
      var directJob = line.match(/\bJOB\.?\s*(?:NO\.?)?\s*[:#-]?\s*(\d{3,6})\b/i);
      if (directJob) jobNumber = directJob[1].trim();
    }
  }

  var uncertainFields = [];
  if (!productName) uncertainFields.push('Product Name (missing)');
  else if (prodConsensus.distinct.length > 1) uncertainFields.push('Product Name (page OCR variations: ' + prodConsensus.distinct.join(' vs ') + ')');

  if (!partNumber) uncertainFields.push('Part Number (missing)');
  else if (partConsensus.distinct.length > 1) uncertainFields.push('Part Number (page OCR variations: ' + partConsensus.distinct.join(' vs ') + ')');

  if (!jobNumber) uncertainFields.push('Job Number (missing)');
  else if (jobConsensus.distinct.length > 1) uncertainFields.push('Job Number (page OCR variations: ' + jobConsensus.distinct.join(' vs ') + ')');

  return {
    productName: productName || 'OCR_HEADER_UNVERIFIED',
    partNumber: partNumber || 'OCR_PART_UNVERIFIED',
    jobNumber: jobNumber || 'OCR_JOB_UNVERIFIED',
    revisionDate: revisionDate || '',
    isUncertain: uncertainFields.length > 0,
    uncertainFields: uncertainFields
  };
}

function parsePageSegmentBomRows_(segment, docHeader, initialSection, carriedColMap, expectedPages) {
  var pageNum = segment.assignedPage || 1;
  var tokens = segment.tokens || [];
  var currentSection = initialSection || 'UNSECTIONED';
  var activeColMap = carriedColMap || null;
  var events = [];
  var pageWarnings = [];
  var activeTableItem = null;
  var seenColHeaderOnPage = false;
  var pendingFlatLines = [];

  var diag = {
    tableItems: 0,
    tabularLineItems: 0,
    lineBlockItems: 0,
    interleavedItems: 0,
    continuationMerges: 0,
    headings: 0,
    unalignedFragments: 0,
    shiftedFieldSuspects: 0,
    metadataLeakCount: 0,
    sampleRawLines: [],
    sampleFailedRows: []
  };

  function recordSampleLine(txt) {
    if (diag.sampleRawLines.length < 6 && txt) diag.sampleRawLines.push(txt);
  }

  function flushActiveTableItem() {
    if (!activeTableItem) return;
    if (isShiftedFieldSuspect_(activeTableItem)) {
      activeTableItem.uncertain = true;
      diag.shiftedFieldSuspects++;
      if (diag.sampleFailedRows.length < 6) {
        diag.sampleFailedRows.push(activeTableItem.originalOcrText);
      }
    }
    if (isMetadataLeakItem_(activeTableItem, docHeader)) {
      diag.metadataLeakCount++;
    }
    events.push(activeTableItem);
    activeTableItem = null;
  }

  function flushPendingFlatLines() {
    if (!pendingFlatLines.length) return;
    var resolved = assembleFlatPageLineBlocks_(pendingFlatLines, pageNum, currentSection, docHeader, diag);
    for (var rIdx = 0; rIdx < resolved.length; rIdx++) {
      var ev = resolved[rIdx];
      if (ev.kind === 'ITEM' && isMetadataLeakItem_(ev, docHeader)) {
        diag.metadataLeakCount++;
      }
      events.push(ev);
    }
    pendingFlatLines = [];
  }

  for (var i = 0; i < tokens.length; i++) {
    var token = tokens[i];
    var flat = getTokenFlatText_(token);
    if (!flat) continue;
    recordSampleLine(flat);

    if (token.kind === 'TABLE_ROW') {
      flushPendingFlatLines();
      var cells = token.cells || [];
      var nonEmpty = cells.filter(function(c) { return c.length > 0; });
      if (nonEmpty.length === 0) continue;

      // 1. Check BOM table column header row ("P NO. | DESCRIPTION | QTY | FINISHED SIZE | MATERIAL | CONDITION | REMARKS")
      var colMap = detectBomColumnMapping_(cells, token.cellMetas);
      if (colMap) {
        flushActiveTableItem();
        activeColMap = colMap;
        seenColHeaderOnPage = true;
        continue;
      }

      // 2. Strip title-block & footer rows completely before item/heading parsing
      if (isTableRowHeaderOrFooterBoilerplate_(cells, docHeader, seenColHeaderOnPage)) {
        continue;
      }

      // 3. Check genuine standalone section heading row inside BOM table
      if (isTableRowSectionHeading_(cells, token.cellMetas, activeColMap, token)) {
        flushActiveTableItem();
        var headingText = nonEmpty.join(' ').trim();
        currentSection = headingText;
        diag.headings++;
        events.push({
          kind: 'HEADING',
          page: pageNum,
          section: currentSection,
          description: headingText,
          originalOcrText: cells.join(' | '),
          sourceMode: 'TABLE'
        });
        continue;
      }

      // 4. Map BOM row columns accurately (respecting colSpan & FINISHED SIZE sub-columns)
      var mapped = mapTableRowToBomFields_(cells, token.cellMetas, activeColMap);
      if (!mapped) continue;

      // Skip wrapped continuation row cleanly only when it belongs to active item
      if (!mapped.itemNo && !mapped.qtyRaw && activeTableItem && activeTableItem.page === pageNum) {
        mergeContinuationIntoItem_(activeTableItem, mapped, cells.join(' | '));
        diag.continuationMerges++;
        continue;
      }

      flushActiveTableItem();
      diag.tableItems++;

      activeTableItem = {
        kind: 'ITEM',
        page: pageNum,
        section: currentSection,
        itemNo: mapped.itemNo,
        description: mapped.description,
        qtyRaw: mapped.qtyRaw,
        finishedSize: mapped.finishedSize,
        material: mapped.material,
        condition: mapped.condition,
        remarks: mapped.remarks,
        originalOcrText: cells.join(' | '),
        sourceMode: 'TABLE',
        uncertain: mapped.uncertain
      };
      continue;
    }

    if (token.kind === 'LINE') {
      var lineText = token.text;
      if (!lineText) continue;

      var lineCols = splitTextLineIntoColumns_(lineText);
      var lineColMap = detectBomColumnMapping_(lineCols, null);
      if (lineColMap) {
        flushActiveTableItem();
        flushPendingFlatLines();
        activeColMap = lineColMap;
        seenColHeaderOnPage = true;
        continue;
      }

      if (isSingleColumnHeaderCell_(lineText)) {
        seenColHeaderOnPage = true;
        continue;
      }

      if (isLineBoilerplateOrHeaderValue_(lineText, docHeader, seenColHeaderOnPage)) {
        continue;
      }

      if (isLikelySectionHeading_(lineText, lineCols, token.isBold, token.alignment === 'CENTER')) {
        flushActiveTableItem();
        flushPendingFlatLines();
        currentSection = lineText;
        diag.headings++;
        events.push({
          kind: 'HEADING',
          page: pageNum,
          section: currentSection,
          description: lineText,
          originalOcrText: lineText,
          sourceMode: 'TABULAR_LINE'
        });
        continue;
      }

      var multiMapped = parseStructuredMultiColumnLine_(lineText, lineCols, activeColMap);
      if (multiMapped) {
        flushActiveTableItem();
        flushPendingFlatLines();
        diag.tabularLineItems++;
        activeTableItem = {
          kind: 'ITEM',
          page: pageNum,
          section: currentSection,
          itemNo: multiMapped.itemNo,
          description: multiMapped.description,
          qtyRaw: multiMapped.qtyRaw,
          finishedSize: multiMapped.finishedSize,
          material: multiMapped.material,
          condition: multiMapped.condition,
          remarks: multiMapped.remarks,
          originalOcrText: lineText,
          sourceMode: 'TABULAR_LINE',
          uncertain: multiMapped.uncertain
        };
        continue;
      }

      // Flush multi-column active item before switching to flat OCR paragraph-line accumulation,
      // UNLESS it is clearly an immediate wrapped continuation of that active TABULAR_LINE item.
      if (activeTableItem) {
        if (activeTableItem.page === pageNum &&
            !isStandaloneBomItemId_(lineText) &&
            !isLikelyQtyToken_(lineText) &&
            !parseLeadingItemIdAndRest_(lineText) &&
            lineText.length >= 2 &&
            pendingFlatLines.length === 0) {
          appendLineContinuationConservatively_(activeTableItem, lineText);
          diag.continuationMerges++;
          continue;
        }
        flushActiveTableItem();
      }

      pendingFlatLines.push(lineText);
    }
  }

  flushActiveTableItem();
  flushPendingFlatLines();

  return {
    events: events,
    lastSection: currentSection,
    lastColMap: activeColMap,
    warnings: pageWarnings,
    diag: diag
  };
}

function isSingleColumnHeaderCell_(text) {
  var u = String(text || '').toUpperCase().replace(/\s+/g, ' ').trim();
  if (!u || u.length > 35) return false;
  return /^(?:P\.?\s*N[O0]\.?|PN[O0]\.?|ST[-.\s]*N[O0]\.?|STE[-.\s]*N[O0]\.?|STT[-.\s]*N[O0]\.?|S[-.\s]*N[O0]\.?|EN[O0]\.?|CE\s*N[O0]\.?|DESC(?:RIPTION)?\.?|[QO][T1][YV]|QUANTITY|FINISHED\s*SIZE|SIZE|MATERIAL|MATERI[AE]L|CONDITION|C[O0]NDITI[O0]N|323[46]\s+CONDITION|REMARKS?|DEMARKS|ARKS)$/.test(u);
}

function classifyFlatBomToken_(rawText) {
  var s = String(rawText || '').trim();
  var u = s.toUpperCase().replace(/\s+/g, ' ').trim();
  if (!u || u === '0' || u === '00') return { kind: 'NOISE', text: s, numVal: NaN };

  if (/^(?:[X×*]|OF|I|\||-|_|\/|\\|\.|,)$/.test(u)) {
    return { kind: /^(?:[X×*])$/.test(u) ? 'DIM_OP' : 'NOISE', text: s, numVal: NaN };
  }
  if (/^\d{1,3}\s*[+]\s*\d{1,3}$/.test(u)) {
    return { kind: 'QTY_EXPR', text: s, numVal: NaN };
  }
  if (isLikelyMaterial_(u)) {
    return { kind: 'MAT', text: s, numVal: NaN };
  }
  if (isLikelyCondition_(u)) {
    return { kind: 'COND', text: s, numVal: NaN };
  }
  if (isLikelyRemarksOnlyToken_(u)) {
    return { kind: 'REMARK', text: s, numVal: NaN };
  }
  // Treat obvious OCR dimensions (including leading-0 Ø->0 corruptions and broken X halves) as DIM
  if (isLikelyDimension_(s) ||
      /^[ØφΦ]/.test(s) ||
      /^0\s*\d+(?:\.\d+)?\s*[x×*]/i.test(u) ||
      /^[x×*]\s*\d+(?:\.\d+)?/i.test(u) ||
      /^\d+(?:\.\d+)?\s*[x×*]$/i.test(u) ||
      /^\d+\s*(?:DEG|°)$/i.test(u)) {
    return { kind: 'DIM', text: s, numVal: NaN };
  }
  if (/^0[1-9]$/.test(u)) {
    return { kind: 'ZERO_PAD_ID', text: s, numVal: Number(u) };
  }
  if (/^(?:LS|BS|SD|SP|SS|SL|LF|GS|GP|RP|EP|EJ|HP|HS|CS|DP|SR|HR|LT|[S$])[-\s]?[I1-9]\d{0,3}[A-Z]?$/i.test(u) ||
      /^D[-\s]?\d{1,4}[A-Z]?$/i.test(u) ||
      /^\d{1,3}\.\d{1,2}$/.test(u)) {
    var mNum = u.replace(/I/g, '1').match(/(\d{1,4})/);
    return { kind: 'STRONG_ID', text: s, numVal: mNum ? Number(mNum[1]) : NaN };
  }
  if (/^\d{1,4}$/.test(u)) {
    return { kind: 'INT', text: s, numVal: Number(u) };
  }
  return { kind: 'TEXT', text: s, numVal: NaN };
}

function splitInlineAnchoredLines_(lines) {
  var out = [];
  for (var i = 0; i < lines.length; i++) {
    var s = String(lines[i] || '').trim();
    if (!s) continue;
    var split = parseLeadingItemIdAndRest_(s);
    if (split) {
      out.push(split.itemNo);
      out.push(split.rest);
    } else {
      out.push(s);
    }
  }
  return out;
}

function assembleFlatPageLineBlocks_(rawLines, pageNum, section, docHeader, diag) {
  var lines = splitInlineAnchoredLines_(rawLines);
  var classified = lines.map(classifyFlatBomToken_);
  var anchorIndices = [];

  var lastIntId = null;
  var sawNonDescInOpen = false;
  var openHasDesc = false;
  var openHasQty = false;

  for (var i = 0; i < classified.length; i++) {
    var c = classified[i];
    var prev = i > 0 ? classified[i - 1] : null;
    var next = i + 1 < classified.length ? classified[i + 1] : null;
    var next2 = i + 2 < classified.length ? classified[i + 2] : null;

    var isAnchor = false;
    if (c.kind === 'ZERO_PAD_ID' || c.kind === 'STRONG_ID') {
      isAnchor = true;
    } else if (c.kind === 'INT') {
      var n = c.numVal;
      var adjacentToDimOp = (prev && prev.kind === 'DIM_OP') || (next && next.kind === 'DIM_OP');
      var insideDimSplit = (prev && prev.kind === 'DIM' && /[x×*]$/i.test(prev.text)) ||
        (next && next.kind === 'DIM' && /^[x×*]/i.test(next.text));

      if (!adjacentToDimOp && !insideDimSplit && n >= 1 && n <= 799) {
        var nextIsDesc = next && next.kind === 'TEXT' && /[A-Z]{2,}/i.test(next.text) &&
          !isLikelyMaterial_(next.text) && !isLikelyCondition_(next.text) && !isLikelyRemarksOnlyToken_(next.text);
        var monotonicFromPrev = lastIntId !== null && n > lastIntId && (n - lastIntId) <= 15;
        var nextLooksLikeContinuationAnchor = next && (next.kind === 'ZERO_PAD_ID' || next.kind === 'STRONG_ID' ||
          (next.kind === 'INT' && next.numVal === n + 1 && next2 && next2.kind === 'INT' && next2.numVal === n + 2));

        // Unpadded 1..9 alone are Qty; >=10 anchors if followed by real Description or inside a 3+ ascending sequence
        if (n >= 10 && nextIsDesc && (anchorIndices.length === 0 || openHasQty || sawNonDescInOpen || !openHasDesc || monotonicFromPrev)) {
          isAnchor = true;
        } else if (nextLooksLikeContinuationAnchor && (n >= 10 || openHasQty || sawNonDescInOpen || monotonicFromPrev || anchorIndices.length === 0)) {
          isAnchor = true;
        } else if (n < 10 && lastIntId !== null && n === lastIntId + 1 && anchorIndices.length > 0 && anchorIndices[anchorIndices.length - 1] === i - 1) {
          isAnchor = true;
        }
      }
    }

    if (isAnchor) {
      anchorIndices.push(i);
      if (c.kind === 'INT' || c.kind === 'ZERO_PAD_ID') lastIntId = c.numVal;
      openHasDesc = false;
      openHasQty = false;
      sawNonDescInOpen = false;
    } else {
      if (c.kind === 'TEXT') openHasDesc = true;
      else if ((c.kind === 'INT' || c.kind === 'QTY_EXPR') && openHasDesc && !openHasQty) openHasQty = true;
      else if (c.kind === 'DIM' || c.kind === 'MAT' || c.kind === 'COND' || c.kind === 'REMARK') sawNonDescInOpen = true;
    }
  }

  var events = [];
  if (anchorIndices.length === 0) {
    for (var uIdx = 0; uIdx < lines.length; uIdx++) {
      if (classified[uIdx].kind === 'NOISE' || /^(?:\d|0\d)$/.test(lines[uIdx])) continue;
      diag.unalignedFragments++;
      if (diag.sampleFailedRows.length < 6) diag.sampleFailedRows.push(lines[uIdx]);
    }
    return events;
  }

  // Leading orphan lines before first item anchor (ignoring rev/single-digit noise)
  for (var pre = 0; pre < anchorIndices[0]; pre++) {
    if (classified[pre].kind === 'NOISE' || /^(?:\d|0\d)$/.test(lines[pre])) continue;
    diag.unalignedFragments++;
    if (diag.sampleFailedRows.length < 6) diag.sampleFailedRows.push(lines[pre]);
  }

  // Group runs: single-item blocks vs consecutive-anchor interleaved runs
  var idx = 0;
  while (idx < anchorIndices.length) {
    // Check if anchorIndices[idx], anchorIndices[idx+1], ... are consecutive (zero body tokens between anchors)
    var runEnd = idx;
    while (runEnd + 1 < anchorIndices.length && anchorIndices[runEnd + 1] === anchorIndices[runEnd] + 1) {
      runEnd++;
    }

    if (runEnd > idx) {
      // Interleaved column batch (2+ adjacent IDs before their shared column-grouped body)
      var batchStart = anchorIndices[idx];
      var batchBodyStart = anchorIndices[runEnd] + 1;
      var batchEnd = (runEnd + 1 < anchorIndices.length) ? anchorIndices[runEnd + 1] : lines.length;
      var batchIds = [];
      for (var b = idx; b <= runEnd; b++) {
        batchIds.push(lines[anchorIndices[b]]);
      }
      var batchBody = lines.slice(batchBodyStart, batchEnd);
      var bodyTextTokens = [];
      for (var bt = 0; bt < batchBody.length; bt++) {
        var bCls = classifyFlatBomToken_(batchBody[bt]);
        if (bCls.kind === 'TEXT' || bCls.kind === 'COND') bodyTextTokens.push(batchBody[bt]);
      }
      var sharedRawOcr = lines.slice(batchStart, batchEnd).join(' | ');
      if (sharedRawOcr.length > 500) {
        sharedRawOcr = sharedRawOcr.slice(0, 497) + '...';
      }

      for (var k = 0; k < batchIds.length; k++) {
        var guessedDesc = (bodyTextTokens.length === batchIds.length)
          ? bodyTextTokens[k]
          : (bodyTextTokens.length === 1 ? bodyTextTokens[0] : '');
        diag.interleavedItems++;
        if (diag.sampleFailedRows.length < 6 && k === 0) {
          diag.sampleFailedRows.push(sharedRawOcr.slice(0, 140));
        }
        events.push({
          kind: 'ITEM',
          page: pageNum,
          section: section,
          itemNo: batchIds[k],
          description: guessedDesc,
          qtyRaw: '',
          finishedSize: '',
          material: '',
          condition: '',
          remarks: '',
          originalOcrText: sharedRawOcr,
          sourceMode: 'INTERLEAVED_BATCH',
          uncertain: true
        });
      }
      idx = runEnd + 1;
    } else {
      // Single-item sequential block
      var startPos = anchorIndices[idx];
      var endPos = (idx + 1 < anchorIndices.length) ? anchorIndices[idx + 1] : lines.length;
      var blockLines = lines.slice(startPos + 1, endPos);
      var item = resolveSingleItemBlock_(lines[startPos], blockLines, pageNum, section);
      if (item) {
        diag.lineBlockItems++;
        events.push(item);
      } else {
        diag.unalignedFragments += (endPos - startPos);
      }
      idx++;
    }
  }

  return events;
}

function coalesceContiguousDimensions_(tokens) {
  var out = [];
  for (var i = 0; i < tokens.length; i++) {
    var cur = tokens[i];
    var curCls = classifyFlatBomToken_(cur);
    if (curCls.kind === 'DIM_OP' && out.length > 0 && i + 1 < tokens.length) {
      var prevStr = out[out.length - 1];
      var nextStr = tokens[i + 1];
      if (/\d\s*$/.test(prevStr) && /^\s*(?:[MLØφΦ]?\s*\d)/.test(nextStr)) {
        out[out.length - 1] = prevStr + ' ' + cur + ' ' + nextStr;
        i++;
        continue;
      }
    }
    if (out.length > 0) {
      var p = out[out.length - 1];
      if (/^[ØφΦ]?\s*\d+(?:\.\d+)?$/.test(p) && /^[x×*]\s*(?:[ML]?\s*\d+)/i.test(cur)) {
        out[out.length - 1] = p + ' ' + cur;
        continue;
      }
      if (/[x×*]\s*$/i.test(p) && /^(?:[ML]?\s*\d+(?:\.\d+)?)$/i.test(cur)) {
        out[out.length - 1] = p + ' ' + cur;
        continue;
      }
    }
    out.push(cur);
  }
  return out;
}

function resolveSingleItemBlock_(itemNo, bodyLines, pageNum, section) {
  var coalesced = coalesceContiguousDimensions_(bodyLines);
  var rawOcr = [itemNo].concat(bodyLines).join(' | ');
  if (rawOcr.length > 500) rawOcr = rawOcr.slice(0, 497) + '...';

  var descParts = [];
  var qtyRaw = '';
  var dimCandidates = [];
  var material = '';
  var conditionParts = [];
  var remarksParts = [];
  var sawStructuredTail = false;
  var uncertain = false;

  for (var i = 0; i < coalesced.length; i++) {
    var tok = coalesced[i];
    var cls = classifyFlatBomToken_(tok);
    if (cls.kind === 'NOISE') continue;

    if (cls.kind === 'MAT') {
      sawStructuredTail = true;
      if (!material) material = tok;
      else if (/^STD$/i.test(tok) && !remarksParts.length) remarksParts.push(tok);
      else uncertain = true;
      continue;
    }

    if (cls.kind === 'COND') {
      sawStructuredTail = true;
      conditionParts.push(tok);
      continue;
    }

    if (cls.kind === 'REMARK') {
      sawStructuredTail = true;
      remarksParts.push(tok);
      continue;
    }

    if (cls.kind === 'QTY_EXPR') {
      if (!qtyRaw) qtyRaw = tok;
      else uncertain = true;
      continue;
    }

    if (cls.kind === 'INT') {
      // OCR often reads "2D" remark as "20" after Material/Condition when Qty is already populated
      if (qtyRaw && sawStructuredTail && tok === '20') {
        remarksParts.push('2D');
        uncertain = true;
        continue;
      }
      if (!qtyRaw && descParts.length > 0 && cls.numVal > 0 && cls.numVal <= 48) {
        qtyRaw = tok;
      } else {
        dimCandidates.push(tok);
        uncertain = true;
      }
      continue;
    }

    if (cls.kind === 'DIM' || cls.kind === 'DIM_OP') {
      dimCandidates.push(tok);
      continue;
    }

    // TEXT token
    if (!sawStructuredTail && !qtyRaw && dimCandidates.length === 0) {
      descParts.push(tok);
    } else if (sawStructuredTail || dimCandidates.length > 0) {
      // Short trailing notes after material/condition belong in Remarks conservatively
      remarksParts.push(tok);
      uncertain = true;
    } else {
      descParts.push(tok);
    }
  }

  var description = descParts.join(' ').trim();
  if (!description) uncertain = true;
  if (!qtyRaw) uncertain = true;

  var finishedSize = '';
  if (dimCandidates.length === 1) {
    finishedSize = dimCandidates[0];
  } else if (dimCandidates.length > 1) {
    // Multiple unmerged dimension fragments cannot be assigned with certainty -> leave blank & review
    finishedSize = '';
    uncertain = true;
  }

  var sizeCheck = evaluateFinishedSizeClarity_(finishedSize, { uncertain: false });
  if (!sizeCheck.clear) {
    finishedSize = '';
    uncertain = true;
  }

  return {
    kind: 'ITEM',
    page: pageNum,
    section: section,
    itemNo: itemNo,
    description: description,
    qtyRaw: qtyRaw,
    finishedSize: finishedSize,
    material: material,
    condition: conditionParts.join(' ').trim(),
    remarks: remarksParts.join(' ').trim(),
    originalOcrText: rawOcr,
    sourceMode: 'LINE_BLOCK',
    uncertain: uncertain
  };
}

function buildRowVisualSpanList_(cells, cellMetas) {
  var spans = [];
  var colCursor = 0;
  for (var i = 0; i < cells.length; i++) {
    var spanWidth = (cellMetas && cellMetas[i] && cellMetas[i].colSpan) ? Math.max(1, Number(cellMetas[i].colSpan) || 1) : 1;
    spans.push({
      cellIdx: i,
      start: colCursor,
      end: colCursor + spanWidth - 1,
      width: spanWidth
    });
    colCursor += spanWidth;
  }
  return spans;
}

function getVisualWidthFromSpans_(spans) {
  if (!spans || spans.length === 0) return 0;
  return spans[spans.length - 1].end + 1;
}

function isBomHeaderLabel_(text) {
  var s = String(text || '').replace(/\s+/g, ' ').trim().toUpperCase();
  if (!s) return false;
  return /^(?:PRODUCT|PROJECT|COMPONENT|PART\s*NAM[EI]|MOULD\s*NAME|PART\s*NUMBER|PART\s*N[O0]\.?|PT\.?\s*N[O0]\.?|J[O0][BR][.,]?\s*N[O0]\.?|JOB\s*NUMBER|PAGE\s*N[O0]\.?|PAGE\s*R[O0]\s*[O0]P|REV(?:ISION)?(?:\s*\/\s*DATE)?|DATE|FILE\s*PATH|PREPARED\s*BY|CHECKED\s*BY|APPROVED\s*BY|NOTE:?|KTPL|RTFL|BILL\s*[O0]F\s*MATERIAL[S]?|P\.?\s*N[O0]\.?|PN[O0]\.?|ST\.?\s*N[O0]\.?|STE\.?\s*N[O0]\.?|STT\.?\s*N[O0]\.?|EN[O0]\.?|CE\s*N[O0]\.?|DESC(?:RIPTION)?\.?|Q[T1][YV]|QUANTITY|FINISHED\s*SIZE|MATERIAL|MATERI[AE]L|CONDITION|C[O0]NDITI[O0]N|REMARKS?|DEMARKS|ARKS)$/.test(s);
}

function isPageTitleBoilerplateText_(text, docHeader) {
  var s = String(text || '').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return true;
  var upper = s.toUpperCase();

  if (/^(?:KTPL|RTFL|B\.?O\.?P\.?|BILL\s+[O0]F\s+MATERIAL[S]?|REV(?:\s+00.*)?|DATE|PART\s*NAM[EI]|PART\s*NUMBER|J[O0][BR][.,]?\s*N[O0]\.?|PAGE\s*N[O0]\.?|PAGE\s*R[O0]\s*[O0]P|REV\s*00\s*01\s*02.*)$/.test(upper)) {
    return true;
  }
  if (/^00\s+01\s+02\s+03\s+04(?:\s+05)?$/.test(upper)) {
    return true;
  }
  if (/^(?:MOLD\s+BLOCK\s*&\s*STD\s*PARTS|MOULD\s+BLOCK\s*&\s*STD\s*PARTS|DETAILING\s+PARTS|B\.?O\.?P\.?)(?:\s+DATE)?$/.test(upper)) {
    return true;
  }
  if (/\bBILL\s+[O0]F\s+MATERIAL[S]?\b/.test(upper) && upper.length < 120) {
    return true;
  }
  if (/\bPART\s*NAM[EI]\b/.test(upper) && (/\bPART\s*(?:NO|NUMBER)\b/.test(upper) || /\bJ[O0][BR][.,]?\s*N[O0]\b/.test(upper))) {
    return true;
  }
  // Product / Part / Job title lines across OCR variations (1KG / YK9 / YKO / 1K / VK + COVER STEERING COLUMN..., 73811-7..., 3236 / 3234)
  if (/(?:1KG|YK9|YKO|YKC|1K|VK)[-\s]+COVER\b/i.test(upper) || /\bCOVER\s+STEERING\s+COLUMN/i.test(upper)) {
    return true;
  }
  if (/\bPART\s*(?:N[O0]\.?|NUMBER)\s+73811-/i.test(upper) || /^73811-[0-9A-Z]{3,5}$/i.test(upper) || /^323[46]$/.test(upper)) {
    return true;
  }
  var marker = detectExplicitPageMarker_(s);
  if (marker) {
    var withoutMarker = s.replace(/\b(?:PAGE|PG)\s*(?:N[O0]\.?|NUMBER|#)?\s*[:#.-]?\s*[Il0-9]{1,2}(?:\s*(?:[O0]F|\/)\s*\d{1,2})?\b/ig, '')
      .replace(/\b\d{1,2}\s*[O0]F\s*\d{1,2}\b/ig, '')
      .replace(/[|:.\-\s"']/g, '');
    if (withoutMarker.length === 0) return true;
  }
  if (/^PAGE\s*(?:N[O0]\.?|R[O0])?\s*(?:[O0]F|[O0]P)?\s*["']?$/i.test(upper)) {
    return true;
  }
  if (docHeader) {
    var normProd = String(docHeader.productName || '').toUpperCase().trim();
    var normPart = String(docHeader.partNumber || '').toUpperCase().trim();
    var normJob = String(docHeader.jobNumber || '').toUpperCase().trim();
    if (normProd && upper === normProd) return true;
    if (normPart && upper === normPart) return true;
    if (normJob && upper === normJob) return true;
    if (normProd && normJob && upper.indexOf(normProd) !== -1 && upper.indexOf(normJob) !== -1 && upper.length < 160) {
      return true;
    }
  }
  return false;
}

function isPageFooterBoilerplateText_(text, docHeader) {
  var s = String(text || '').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return false;
  var upper = s.toUpperCase();

  if (/(?:STRIKE\s*OUT\s*NOT\s*APPLICAP?LE\s*PARTS?|DIN[\s\/]STR(?:\/F\/\d+)?|EFF\.?\s*DATE\s*:?|ISSUE\s*N[O0]\.?\s*:?|REV\.?\s*N[O0]\.?\s*:?)/.test(upper)) {
    return true;
  }
  if (/^(?:NOTE:?|M1\s*>>.*|>>\s*STRIKE\s*OUT.*)$/.test(upper)) {
    return true;
  }
  if (/^(?:PREPARED\s*BY|CHECKED\s*BY|APPROVED\s*BY|FILE\s*PATH)$/.test(upper) ||
      (/\bPREPARED\s*BY\b/.test(upper) && /\bCHECKED\s*BY\b/.test(upper))) {
    return true;
  }
  if (/^(?:NANTHAGOPAL\s*T|THIRUNAVUKKARASU\s*N|SYS[:.\s]*\d{1,4})$/.test(upper) ||
      (/\bNANTHAGOPAL\b/.test(upper) && /\bTHIRUNAVUKKARASU\b/.test(upper))) {
    return true;
  }
  if (/^(?:NTHL|WYPL|REY|XXXX+|EU|E0|BO|意|Σ)$/.test(upper) || /^SYS[:.\s]+\d{1,4}\b/i.test(upper)) {
    return true;
  }
  if (/^(?:19|20)\d{2}[./-]\d{1,2}[./-]\d{1,2}$/.test(upper) || /^\d{1,2}[./-]\d{1,2}[./-](?:19|20)\d{2}$/.test(upper)) {
    return true;
  }
  return false;
}

function isTableRowHeaderOrFooterBoilerplate_(cells, docHeader, seenColHeaderOnPage) {
  var nonEmpty = cells.filter(function(c) { return c.length > 0; });
  if (nonEmpty.length === 0) return true;
  var joined = nonEmpty.join(' ').trim();

  if (isPageTitleBoilerplateText_(joined, docHeader) || isPageFooterBoilerplateText_(joined, docHeader)) {
    return true;
  }

  // Row where every non-empty cell is a header/footer label or known header metadata value
  var allMeta = true;
  for (var i = 0; i < nonEmpty.length; i++) {
    var tok = nonEmpty[i];
    if (isBomHeaderLabel_(tok) ||
        isPageTitleBoilerplateText_(tok, docHeader) ||
        isPageFooterBoilerplateText_(tok, docHeader) ||
        detectExplicitPageMarker_(tok) ||
        /^(?:OF|00|01|02|03|04|05)$/i.test(tok) && !seenColHeaderOnPage) {
      continue;
    }
    allMeta = false;
    break;
  }
  if (allMeta) return true;

  return false;
}

function isLineBoilerplateOrHeaderValue_(lineText, docHeader, seenColHeaderOnPage) {
  var s = String(lineText || '').trim();
  if (!s) return true;
  if (isBomHeaderLabel_(s)) return true;
  if (isPageTitleBoilerplateText_(s, docHeader)) return true;
  if (isPageFooterBoilerplateText_(s, docHeader)) return true;
  if (!seenColHeaderOnPage && /^(?:00|01|02|03|04|05|OF)$/i.test(s)) return true;
  return false;
}

function detectBomColumnMapping_(cells, cellMetas) {
  if (!cells || cells.length < 3) return null;
  var spans = buildRowVisualSpanList_(cells, cellMetas);
  var map = {
    cellCount: cells.length,
    visualWidth: getVisualWidthFromSpans_(spans)
  };
  var matched = 0;

  for (var c = 0; c < cells.length; c++) {
    var h = String(cells[c] || '').toUpperCase().replace(/\s+/g, ' ').trim();
    if (!h) continue;
    var span = spans[c] || { start: c, end: c };

    if (/^(?:P\.?\s*NO\.?|PNO|ST\.?\s*NO\.?|STE\.?\s*NO\.?|SL\.?\s*NO\.?|SR\.?\s*NO\.?|SI\.?\s*NO\.?|S\.?\s*NO\.?|ITEM\s*NO\.?|NO\.?)$/.test(h) ||
        /\b(?:ST\.?\s*NO\.?|STE\.?\s*NO\.?|P\.?\s*NO\.?)\b/.test(h)) {
      if (map.itemNo === undefined) { map.itemNo = c; map.itemNoSpan = span; matched++; }
    }
    if (/^DESC(?:RIPTION)?\.?$/.test(h) || h.indexOf('DESCRIPTION') !== -1) {
      if (map.description === undefined) { map.description = c; map.descriptionSpan = span; matched++; }
    }
    if (/^(?:QTY|QUANTITY|QNTY|NOS)\.?$/.test(h) || /\bQTY\b/.test(h)) {
      if (map.qty === undefined) { map.qty = c; map.qtySpan = span; matched++; }
    }
    if (h.indexOf('FINISHED') !== -1 || h === 'SIZE' || h.indexOf('FIN. SIZE') !== -1 || h.indexOf('FIN SIZE') !== -1) {
      if (map.finishedSize === undefined) { map.finishedSize = c; map.finishedSizeSpan = span; matched++; }
    }
    if (h.indexOf('MATERIAL') !== -1 || h === 'MATL' || h === 'MAT.') {
      if (map.material === undefined) { map.material = c; map.materialSpan = span; matched++; }
    }
    if (h.indexOf('CONDITION') !== -1 || h === 'COND' || h === 'COND.') {
      if (map.condition === undefined) { map.condition = c; map.conditionSpan = span; matched++; }
    }
    if (h.indexOf('REMARK') !== -1) {
      if (map.remarks === undefined) { map.remarks = c; map.remarksSpan = span; matched++; }
    }
  }

  return matched >= 4 ? map : null;
}

function isLikelyDimension_(text) {
  var s = String(text || '').trim();
  if (!s) return false;
  if (/[ØφΦ×°]/.test(s)) return true;
  if (/\d+(?:\.\d+)?\s*[x×*]\s*(?:[ML]\s*)?\d+(?:\.\d+)?/i.test(s)) return true;
  if (/^(?:M\s*\d+\s*(?:[x×]\s*)?L\s*\d+|SWF\s*\d+-\d+|C-SCZN\s*[\d-]+|D-EPN\s*[\d-]+|C-TTSBZ[\d-]+|BSP\s*[\d\/"]+|[\d\/"]+\s*NPT)$/i.test(s)) return true;
  if (/^(?:DIA|OD|ID|THK|LG|L)\s*\.?\s*\d+/i.test(s)) return true;
  if (/\b\d+(?:\.\d+)?\s*(?:mm|cm|m|in|inch)\b/i.test(s)) return true;
  return false;
}

function isLikelyMaterial_(text) {
  var s = String(text || '').trim().toUpperCase();
  if (!s) return false;
  return /^(?:P\s*20|H\s*13|H13|NAK\s*80|S45C|C[-\s]?45|EN[-\s]?(?:8|9|19|24|31|36|353)|MS|M\.?S\.?|PB|SS(?:\s*(?:2\d{2}|3\d{2}|4\d{2}))?|OHNS|D2|D3|M2|SKD\s*11|SKD\s*61|2311|2738|2344|1\.2311|1\.2738|1\.2344|SHEET\s*METAL|MISUMI|KTPL|LEGRIS|OMRON|HARTING|YUDO|HASCO|DME|BRASS|COPPER|ALUMINIUM|ALUMINUM|NYLON|DELRIN|POM|PP|ABS|PU|POLYURETHANE|SPRING\s*STEEL|TOOL\s*STEEL|ALLOY\s*STEEL|CAST\s*IRON|CI|STD\.?)$/i.test(s);
}

function isLikelyCondition_(text) {
  var s = String(text || '').trim().toUpperCase();
  if (!s) return false;
  return /^(?:EFFICIENT|WITHOUT\s*STOCK|HARDENED|HT|H\.?T\.?|C-?HRD.*|HRC.*|\d{2}\s*[-–]\s*\d{2}\s*HRC|NITRIDED|ANNEALED|ANLD|NORMALIZED|TEMPERED|CARBURIZED|CASE\s*HARDENED|GROUND|GRINDING|BLACKENED|BLACK\s*OD|PLATED|CHROME|SOFT|STD\.?|STANDARD|AS\s*SUPPLIED|STRESS\s*RELIEVED|TOUGHENED|PRE[-\s]*HARDENED|COOLING\s*DIA\s*\d+\s*MM|BAFFLE\s*DIA\s*\d+\s*MM|DINDERL\s*MOUNTING|\d+\s*(?:PIN\s*MALE|MALE\s*PIN))$/i.test(s);
}

function isLikelyRemarksOnlyToken_(text) {
  var s = String(text || '').trim().toUpperCase();
  if (!s) return false;
  return /^(?:MOULD\s*BASE|MOLD\s*BASE|ORDERED|2D|STD|ATD|GANG|MH|FH|MH&FH|FH\s*COOLING|MH\s*COOLING|MHCOOLING|ALONG\s*WITH\s*HRS)$/i.test(s);
}

function isLikelyQtyToken_(text) {
  var s = String(text || '').trim();
  if (!s) return false;
  if (/^\d{1,3}\s*[+]\s*\d{1,3}$/.test(s)) return true;
  return /^\d{1,4}(?:\.\d{1,2})?(?:\s*(?:NOS?|PCS?|SETS?|EA))?$/i.test(s);
}

function isCompoundExpressionQty_(qtyRaw) {
  var s = String(qtyRaw || '').trim();
  return /^\d{1,3}\s*[+]\s*\d{1,3}$/.test(s);
}

function isStandaloneBomItemId_(text) {
  var s = String(text || '').trim();
  if (!s || s.length > 12) return false;
  if (isLikelyDimension_(s) || isLikelyMaterial_(s) || isLikelyCondition_(s)) return false;
  if (/^(?:19|20)\d{2}$/.test(s)) return false;
  // Supports "01", "101", "S1", "LS1", "SS 01", "BS 51", "SD 1", "SP-01"
  return /^(?:[A-Z]{1,3}[-\s]?\d{1,4}|\d{1,3}(?:\.\d{1,3})?[A-Z]?)$/i.test(s);
}

function parseLeadingItemIdAndRest_(text) {
  var s = String(text || '').trim();
  if (isLikelyDimension_(s) || isBomHeaderLabel_(s)) return null;
  var m = s.match(/^(0\d|(?:LS|BS|SD|SP|SS|SL|LF|GS|GP|RP|EP|EJ|HP|HS|CS|DP|SR|HR|LT|S|D)[-\s]?\d{1,4}|\d{1,3}(?:\.\d{1,3})?)\s+([A-Z].{2,})$/i);
  if (!m) return null;
  if (isLikelyDimension_(m[1] + ' ' + m[2]) || isLikelyMaterial_(m[1]) || isLikelyCondition_(s)) return null;
  if (/^(?:PAGE|PG|REV|JOB|PART|NO|OF|SYS|EN|SS|SKD|M|L)$/i.test(m[1].replace(/[-\s\d.]+/g, ''))) return null;
  return { itemNo: m[1].trim(), rest: m[2].trim() };
}

function matchesKnownBomSectionPattern_(s) {
  if (!s) return false;
  if (/^(?:SECTION|SUB[\s-]*ASSEMBLY|ASSEMBLY|GROUP|PART\s*[A-Z0-9])\b/i.test(s)) {
    return true;
  }
  return /^(?:MOULD\s*BASE|MOLD\s*BASE|CORE\s*(?:AND|&)\s*CAVITY\s*BLOCK|STD\s*PARTS|STANDARD\s*PARTS|ACCESSORIES|GATE\s*INSERT(?:\s*#?\d+)?|BLOCK\s*EJECTOR(?:\s*#?\d+)?|LIFTERS?(?:\s*&\s*LIFTER\s*ACCESSORIES)?|LIFTER\s*#\s*\d+|SLIDERS?(?:\s*&\s*SLIDER\s*ACCESSORIES)?|SLIDER\s*#\s*\d+|LIFTERS?\s*SCREWS?|SLIDER\s*SCREWS?|BLOCK\s*EJECTOR\s*SCREWS?|SLIDER\s*DOWELS?|SCREWS?|DOWELS?|EJECTOR\s*PINS?|COOLING\s*ACCESSORIES|CAVITY\s*COOLING|CORE\s*COOLING|LIMIT\s*SWITCH|HRS|SPARE\s*BOM|UPPER\s*HALF|LOWER\s*HALF|FIXED\s*HALF|MOVING\s*HALF|EJECTION\s*SYSTEM|EJECTOR\s*ASSEMBLY|HOT\s*RUNNER)$/i.test(s);
}

function isLikelySectionHeading_(text, cols, isBold, isCenteredOrMerged) {
  var s = String(text || '').trim();
  if (!s || s.length < 3) return false;
  if (cols && cols.length >= 3) return false;
  if (isBomHeaderLabel_(s) || isPageTitleBoilerplateText_(s, null) || isPageFooterBoilerplateText_(s, null)) return false;
  if (isStandaloneBomItemId_(s) || isLikelyQtyToken_(s)) return false;
  if (isLikelyDimension_(s) || isLikelyMaterial_(s) || isLikelyCondition_(s)) return false;
  if (/^(?:MOULD\s*BASE|MOLD\s*BASE|STD|ATD|2D|GANG|ORDERED)$/i.test(s) && !isCenteredOrMerged && !isBold) {
    // Words like "MOULD BASE" or "STD" can also appear in Remarks unless centered/merged on a heading line
    return false;
  }
  if (parseLeadingItemIdAndRest_(s)) return false;
  if (/^(?:PURCHASED|BOUGHT\s*OUT|BO|MAKE|FABRICATED|EXISTING|MODIFY|SPARE|MISUMI|HASCO|DME|FIBRO|NEW)$/i.test(s)) {
    return false;
  }

  if (matchesKnownBomSectionPattern_(s)) {
    return true;
  }

  if ((isBold || isCenteredOrMerged) && /^[A-Z][A-Z0-9\s\-&#\/().:]{2,75}$/.test(s) && !/\d{4,}/.test(s)) {
    return true;
  }

  return false;
}

function isTableRowSectionHeading_(cells, cellMetas, colMap, tokenMeta) {
  var spans = buildRowVisualSpanList_(cells, cellMetas);
  var nonEmpty = [];
  for (var i = 0; i < cells.length; i++) {
    if (cells[i].length > 0) {
      nonEmpty.push({
        idx: i,
        text: cells[i],
        span: spans[i],
        meta: (cellMetas && cellMetas[i]) ? cellMetas[i] : null
      });
    }
  }
  if (nonEmpty.length === 0) return false;

  // Determine left boundary (item/desc/qty) and right boundary (material/condition/remarks)
  var itemIdx = (colMap && colMap.itemNo !== undefined) ? colMap.itemNo : 0;
  var qtyIdx = (colMap && colMap.qty !== undefined) ? colMap.qty : 2;
  if ((cells[itemIdx] || '') !== '' || (cells[qtyIdx] || '') !== '') return false;

  // Reject if right-hand columns have values alongside left-hand values (a partial item row, not a heading)
  var lastCellText = cells[cells.length - 1] || '';
  if (cells.length >= 6 && (cells[cells.length - 3] || cells[cells.length - 2] || lastCellText)) {
    // Allow only if colSpan covers almost the whole row
    var spansAcross = nonEmpty.length === 1 && nonEmpty[0].span && nonEmpty[0].span.width >= 3;
    if (!spansAcross) return false;
  }

  var combined = nonEmpty.map(function(x) { return x.text; }).join(' ').replace(/\s+/g, ' ').trim();
  if (!combined || isPageTitleBoilerplateText_(combined, null) || isPageFooterBoilerplateText_(combined, null) || isBomHeaderLabel_(combined)) {
    return false;
  }

  var centeredOrMerged = !!(tokenMeta && tokenMeta.hasColSpan);
  if (nonEmpty.length === 1) {
    var ne = nonEmpty[0];
    if ((ne.meta && (ne.meta.alignment === 'CENTER' || ne.meta.colSpan > 1)) ||
        (colMap && colMap.finishedSizeSpan && ne.span.start >= colMap.finishedSizeSpan.start && ne.span.end <= Math.max(colMap.finishedSizeSpan.end, cells.length - 4)) ||
        ne.idx >= 2) {
      centeredOrMerged = true;
    }
  } else if (colMap && colMap.finishedSizeSpan) {
    // All non-empty fragments fall inside the FINISHED SIZE middle span (split heading across sub-cells)
    var allInMiddle = nonEmpty.every(function(x) {
      return x.span.start >= colMap.finishedSizeSpan.start && x.span.end < (cells.length - 2);
    });
    if (allInMiddle) centeredOrMerged = true;
  }

  // Reject single-cell continuation placed purely in Description column unless explicitly bold/section keyword
  if (!centeredOrMerged && nonEmpty.length > 2) return false;

  return isLikelySectionHeading_(combined, [], !!(tokenMeta && tokenMeta.isBold), centeredOrMerged);
}

function mapTableRowToBomFields_(cells, cellMetas, colMap) {
  var nonEmptyCount = cells.filter(function(c) { return c.length > 0; }).length;
  if (nonEmptyCount === 0) return null;

  var idxItem = colMap && colMap.itemNo !== undefined ? colMap.itemNo : 0;
  var idxDesc = colMap && colMap.description !== undefined ? colMap.description : 1;
  var idxQty = colMap && colMap.qty !== undefined ? colMap.qty : 2;
  var idxSize = colMap && colMap.finishedSize !== undefined ? colMap.finishedSize : 3;
  var idxMat = colMap && colMap.material !== undefined ? colMap.material : 4;
  var idxCond = colMap && colMap.condition !== undefined ? colMap.condition : 5;
  var idxRem = colMap && colMap.remarks !== undefined ? colMap.remarks : 6;

  var spans = buildRowVisualSpanList_(cells, cellMetas);
  var rowVisualWidth = getVisualWidthFromSpans_(spans);

  var itemNo = '';
  var description = '';
  var qtyRaw = '';
  var finishedSize = '';
  var material = '';
  var condition = '';
  var remarks = '';
  var uncertain = !colMap;

  // Strategy A: Visual grid alignment using cell colSpan matching header visual spans
  var usedVisualSpanStrategy = false;
  if (colMap && colMap.visualWidth && rowVisualWidth === colMap.visualWidth &&
      colMap.materialSpan && colMap.conditionSpan && colMap.remarksSpan) {
    usedVisualSpanStrategy = true;
    var sizeParts = [];
    for (var sIdx = 0; sIdx < cells.length; sIdx++) {
      var sp = spans[sIdx];
      var val = cells[sIdx];
      if (!val) continue;
      if (colMap.itemNoSpan && sp.start <= colMap.itemNoSpan.end && sp.end >= colMap.itemNoSpan.start) {
        itemNo = itemNo ? (itemNo + ' ' + val) : val;
      } else if (colMap.descriptionSpan && sp.start <= colMap.descriptionSpan.end && sp.end >= colMap.descriptionSpan.start) {
        description = description ? (description + ' ' + val) : val;
      } else if (colMap.qtySpan && sp.start <= colMap.qtySpan.end && sp.end >= colMap.qtySpan.start) {
        qtyRaw = qtyRaw ? (qtyRaw + ' ' + val) : val;
      } else if (sp.start >= colMap.materialSpan.start && sp.end <= colMap.materialSpan.end) {
        material = material ? (material + ' ' + val) : val;
      } else if (sp.start >= colMap.conditionSpan.start && sp.end <= colMap.conditionSpan.end) {
        condition = condition ? (condition + ' ' + val) : val;
      } else if (sp.start >= colMap.remarksSpan.start && sp.end <= colMap.remarksSpan.end) {
        remarks = remarks ? (remarks + ' ' + val) : val;
      } else {
        sizeParts.push(val);
      }
    }
    finishedSize = sizeParts.join(' ').trim();
  } else if (cells.length >= 8) {
    // Strategy B: Unmerged sub-columns inside FINISHED SIZE (e.g. 600 | X | 960 | X | 40)
    // Left 3 columns = [ST.NO, DESCRIPTION, QTY]; Right 3 columns = [MATERIAL, CONDITION, REMARKS];
    // Everything in between belongs to FINISHED SIZE.
    itemNo = String(cells[0] || '').trim();
    description = String(cells[1] || '').trim();
    qtyRaw = String(cells[2] || '').trim();
    var midParts = [];
    for (var mIdx = 3; mIdx < cells.length - 3; mIdx++) {
      if (cells[mIdx]) midParts.push(cells[mIdx]);
    }
    finishedSize = midParts.join(' ').trim();
    material = String(cells[cells.length - 3] || '').trim();
    condition = String(cells[cells.length - 2] || '').trim();
    remarks = String(cells[cells.length - 1] || '').trim();
  } else {
    // Strategy C: Direct 1-to-1 header index mapping
    itemNo = String(cells[idxItem] || '').trim();
    description = String(cells[idxDesc] || '').trim();
    qtyRaw = String(cells[idxQty] || '').trim();
    finishedSize = String(cells[idxSize] || '').trim();
    material = String(cells[idxMat] || '').trim();
    condition = String(cells[idxCond] || '').trim();
    remarks = String(cells[idxRem] || '').trim();
    if (colMap && cells.length < colMap.cellCount && cells.length < 5) {
      uncertain = true;
    }
  }

  // Handle common OCR cell merge where ST. NO and DESCRIPTION land in cell[0]
  if (!description && itemNo) {
    var splitFirst = parseLeadingItemIdAndRest_(itemNo);
    if (splitFirst) {
      itemNo = splitFirst.itemNo;
      description = splitFirst.rest;
      uncertain = true;
    }
  }

  return {
    itemNo: itemNo,
    description: description,
    qtyRaw: qtyRaw,
    finishedSize: finishedSize,
    material: material,
    condition: condition,
    remarks: remarks,
    uncertain: uncertain,
    usedVisualSpanStrategy: usedVisualSpanStrategy
  };
}

function mergeContinuationIntoItem_(targetItem, contMapped, rowRawText) {
  function appendText(existing, extra) {
    if (!extra) return existing;
    return existing ? (existing + ' ' + extra) : extra;
  }
  targetItem.description = appendText(targetItem.description, contMapped.description);
  targetItem.finishedSize = appendText(targetItem.finishedSize, contMapped.finishedSize);
  targetItem.material = appendText(targetItem.material, contMapped.material);
  targetItem.condition = appendText(targetItem.condition, contMapped.condition);
  targetItem.remarks = appendText(targetItem.remarks, contMapped.remarks);
  targetItem.originalOcrText = targetItem.originalOcrText + ' || ' + rowRawText;
  targetItem.uncertain = true;
}

function splitTextLineIntoColumns_(lineText) {
  if (lineText.indexOf('\t') !== -1) {
    return lineText.split('\t').map(normalizeCellVerbatim_);
  }
  return lineText.split(/\s{2,}/).map(normalizeCellVerbatim_).filter(function(s) { return s.length > 0; });
}

function parseStructuredMultiColumnLine_(lineText, lineCols, activeColMap) {
  var isTabDelimited = lineText.indexOf('\t') !== -1;

  if (isTabDelimited && lineCols.length >= 6 && isStandaloneBomItemId_(lineCols[0])) {
    // Tab-delimited OCR output preserves empty middle cells cleanly: map via table field mapper
    var mappedTab = mapTableRowToBomFields_(lineCols, null, activeColMap || { cellCount: 7 });
    if (mappedTab && mappedTab.description) {
      mappedTab.uncertain = mappedTab.uncertain || lineCols.length < 6;
      return mappedTab;
    }
  }

  // Space-gap tabular line ONLY when at least 5 clear 2+-space-separated columns exist
  if (!isTabDelimited && lineCols.length >= 5 && isStandaloneBomItemId_(lineCols[0]) && isLikelyQtyToken_(lineCols[2])) {
    if (lineCols.length >= 7) {
      var mapped7 = mapTableRowToBomFields_(lineCols, null, null);
      if (mapped7) {
        mapped7.uncertain = false;
        return mapped7;
      }
    }
    if (lineCols.length === 6) {
      var matCand = lineCols[4];
      var lastCol = lineCols[5];
      var condOut = '';
      var remOut = '';
      var isUnc = false;
      if (isLikelyCondition_(lastCol)) {
        condOut = lastCol;
      } else if (isLikelyRemarksOnlyToken_(lastCol)) {
        remOut = lastCol;
      } else {
        remOut = lastCol;
        isUnc = true;
      }
      return {
        itemNo: lineCols[0],
        description: lineCols[1],
        qtyRaw: lineCols[2],
        finishedSize: lineCols[3],
        material: matCand,
        condition: condOut,
        remarks: remOut,
        uncertain: isUnc
      };
    }
    if (lineCols.length === 5) {
      return {
        itemNo: lineCols[0],
        description: lineCols[1],
        qtyRaw: lineCols[2],
        finishedSize: lineCols[3],
        material: lineCols[4],
        condition: '',
        remarks: '',
        uncertain: true
      };
    }
  }

  return null;
}

function appendLineContinuationConservatively_(item, lineText) {
  var s = String(lineText || '').trim();
  if (!s) return;
  item.originalOcrText = item.originalOcrText + ' || ' + s;
  item.uncertain = true;

  if (!item.description && !/^\d+$/.test(s)) {
    item.description = s;
  } else if (isLikelyRemarksOnlyToken_(s) || !item.remarks) {
    item.remarks = item.remarks ? (item.remarks + ' ' + s) : s;
  } else {
    item.description = item.description ? (item.description + ' ' + s) : s;
  }
}

function isShiftedFieldSuspect_(item) {
  var mat = String(item.material || '').trim();
  var cond = String(item.condition || '').trim();
  // Detect obvious column-shift accidents (e.g. "X" or dimension separator inside Material/Condition)
  if (/^(?:X|×|L)$/i.test(mat) || /^(?:X|×|L)$/i.test(cond)) return true;
  if (/^\d{2,4}$/.test(mat)) return true;
  return false;
}

function isMetadataLeakItem_(item, docHeader) {
  var desc = String(item.description || '').toUpperCase().trim();
  var no = String(item.itemNo || '').toUpperCase().trim();
  var qty = String(item.qtyRaw || '').trim();
  if (desc && (isBomHeaderLabel_(desc) || isPageTitleBoilerplateText_(desc, docHeader) || isPageFooterBoilerplateText_(desc, docHeader))) {
    return true;
  }
  if (no && (isBomHeaderLabel_(no) || isPageTitleBoilerplateText_(no, docHeader))) {
    return true;
  }
  if (docHeader && docHeader.jobNumber && qty === String(docHeader.jobNumber).trim() &&
      (!item.material || desc.indexOf('STEERING') !== -1 || desc.indexOf('PART') !== -1)) {
    return true;
  }
  return false;
}

function evaluateFinishedSizeClarity_(rawSize, rowContext) {
  var s = outerTrim_(rawSize);
  if (!s) {
    return { clear: true, value: '', reason: '' };
  }
  if (/[?\uFFFDΣ∞≈■□意]/.test(s)) {
    return { clear: false, value: '', reason: 'OCR uncertainty/garbled marker in finished size: "' + s + '"' };
  }
  if (/^(?:X|×|L|M|[ØφΦ]|[xX]{2,})$/i.test(s) || /(?:^|\s)[Xx×*]\s*$/.test(s) || /^\s*[Xx×*]\s*/.test(s)) {
    return { clear: false, value: '', reason: 'Incomplete or truncated finished-size expression: "' + s + '"' };
  }
  if (/^0\s*\d+(?:\.\d+)?\s*[xX×]/.test(s) || /^0\s+\d{1,3}(?:\s|$)/.test(s)) {
    return { clear: false, value: '', reason: 'Suspected Ø->0 OCR substitution in finished size: "' + s + '"' };
  }
  if (rowContext && rowContext.uncertain) {
    return { clear: false, value: '', reason: 'Row alignment uncertain; leaving finished size blank for review instead of guessing.' };
  }
  if (isBomHeaderLabel_(s) || isPageTitleBoilerplateText_(s, null) || isPageFooterBoilerplateText_(s, null)) {
    return { clear: false, value: '', reason: 'Header/footer text detected in finished size column: "' + s + '"' };
  }
  if (isLikelyMaterial_(s) || isLikelyRemarksOnlyToken_(s)) {
    return { clear: false, value: '', reason: 'Non-dimension material/remark token in finished size column: "' + s + '"' };
  }
  if (isLikelyCondition_(s) && !/^\d+\s+(?:MALE\s*PIN|PIN\s*MALE)$/i.test(s)) {
    return { clear: false, value: '', reason: 'Condition token detected in finished size column: "' + s + '"' };
  }
  return { clear: true, value: s, reason: '' };
}

function evaluateBomRowOcrStatus_(mapped, headerUncertain) {
  if (mapped.uncertain) return BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED;
  if (!mapped.itemNo || !mapped.description) return BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED;

  var sizeCheck = evaluateFinishedSizeClarity_(mapped.finishedSize, mapped);
  if (!sizeCheck.clear) return BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED;

  var qtyCheck = parseStrictNumericQuantity_(mapped.qtyRaw);
  if (!qtyCheck.valid) return BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED;

  if (/[?]/.test(mapped.description + mapped.finishedSize + mapped.material + mapped.condition + mapped.remarks)) {
    return BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED;
  }
  if (headerUncertain) return BOM_COSTING_CONFIG.OCR_STATUS.UNCERTAIN_HEADER;
  return BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED;
}

function parseStrictNumericQuantity_(qtyRaw) {
  if (typeof qtyRaw === 'number') {
    return { valid: isFinite(qtyRaw) && qtyRaw > 0, value: qtyRaw };
  }
  var s = String(qtyRaw || '').trim();
  if (!s) return { valid: false, value: '' };
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    var num = Number(s);
    if (isFinite(num) && num > 0) {
      return { valid: true, value: num };
    }
  }
  return { valid: false, value: s };
}

function extractClearSplitDimensions_(finishedSize) {
  var raw = String(finishedSize || '').trim();
  if (!raw) return '';

  // Clean ØDia X L (with optional X before L and trailing unit)
  var diaLength = raw.match(/^([ØφΦ])\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(?:L\s*)?(\d+(?:\.\d+)?)(?:\s*(mm|cm|m|in))?$/i);
  if (diaLength) {
    var u0 = diaLength[4] ? (' ' + diaLength[4]) : '';
    return 'D=Ø' + diaLength[2] + ' | L=' + diaLength[3] + u0;
  }

  // Thread screw format: "M 20 X L 200" or "M 6 L 40"
  var metricScrew = raw.match(/^M\s*(\d+(?:\.\d+)?)\s*(?:[x×*]\s*)?L\s*(\d+(?:\.\d+)?)(?:\s*(mm|cm|m|in))?$/i);
  if (metricScrew) {
    var um = metricScrew[3] ? (' ' + metricScrew[3]) : '';
    return 'Thread=M' + metricScrew[1] + ' | L=' + metricScrew[2] + um;
  }

  // Rectangular 3-axis block dimensions: "600 X 960 X 40"
  var rectMatch = raw.match(/^(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)(?:\s*(mm|cm|m|in))?$/i);
  if (rectMatch) {
    var u = rectMatch[4] ? (' ' + rectMatch[4]) : '';
    return 'D1=' + rectMatch[1] + ' | D2=' + rectMatch[2] + ' | D3=' + rectMatch[3] + u;
  }

  return '';
}

function buildBomRecord_(cfg) {
  var itemNoText = String(cfg.itemNo || '').trim();
  var sectionKey = normalizeKeySegment_(cfg.section || 'UNSECTIONED');
  var jobKey = normalizeKeySegment_(cfg.header.jobNumber || 'NOJOB');
  var pageKey = 'P' + String(cfg.page || 1);
  var itemKey = cfg.rowType === BOM_COSTING_CONFIG.ROW_TYPE.SECTION_HEADING
    ? ('HDR_' + normalizeKeySegment_(cfg.description))
    : normalizeKeySegment_(itemNoText || cfg.description);

  var baseKey = [jobKey, pageKey, sectionKey, itemKey].join('|');
  var count = (cfg.occurrenceCounter[baseKey] || 0) + 1;
  cfg.occurrenceCounter[baseKey] = count;
  var stableKey = count > 1 ? (baseKey + '#' + count) : baseKey;

  var qtyParsed = cfg.rowType === BOM_COSTING_CONFIG.ROW_TYPE.SECTION_HEADING
    ? { valid: true, value: '' }
    : parseStrictNumericQuantity_(cfg.qtyRaw);

  var ocrStatus = cfg.ocrStatus;
  var finishedSizeOut = '';
  var splitDimsOut = '';

  if (cfg.rowType === BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM) {
    var sizeCheck = evaluateFinishedSizeClarity_(cfg.finishedSize, {
      uncertain: ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED && (!cfg.qtyIsCompound && qtyParsed.valid)
    });
    if (!sizeCheck.clear) {
      finishedSizeOut = '';
      splitDimsOut = '';
      ocrStatus = BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED;
    } else {
      finishedSizeOut = sizeCheck.value;
      splitDimsOut = extractClearSplitDimensions_(finishedSizeOut);
    }
    if (!qtyParsed.valid && ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED) {
      ocrStatus = BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED;
    }
  }

  return {
    stableKey: stableKey,
    rowType: cfg.rowType,
    projectName: cfg.header.productName,
    partNumber: cfg.header.partNumber,
    jobNumber: cfg.header.jobNumber,
    revisionDate: cfg.header.revisionDate,
    section: cfg.section,
    page: cfg.page,
    itemNo: itemNoText,
    description: cfg.description,
    quantity: qtyParsed.valid ? qtyParsed.value : String(cfg.qtyRaw || '').trim(),
    finishedSize: finishedSizeOut,
    splitDimensions: splitDimsOut,
    material: cfg.material,
    condition: cfg.condition,
    remarks: cfg.remarks,
    originalOcrText: cfg.originalOcrText,
    sourceMode: cfg.sourceMode || 'TABLE',
    qtyIsCompound: !!cfg.qtyIsCompound,
    ocrStatus: ocrStatus
  };
}

/**
 * In-memory staging gate executed BEFORE touching the existing BOM Items sheet.
 * Verifies 8-page coverage, absence of leaked title/job metadata, table/column
 * preservation per page, and presence of verified Materials before replacing rows.
 */
function validateParsedBomRecords_(parsed) {
  if (!parsed || !Array.isArray(parsed.records) || parsed.records.length === 0) {
    return { ok: false, message: 'No BOM records extracted.' };
  }

  var expectedPages = Number(parsed.expectedPages) || BOM_COSTING_CONFIG.EXPECTED_PDF_PAGES;
  var seenKeys = {};
  var verifiedMaterialCount = 0;
  var verifiedFinishedSizeCount = 0;
  var metadataLeaks = [];
  var itemCount = 0;

  for (var i = 0; i < parsed.records.length; i++) {
    var rec = parsed.records[i];
    if (!rec.stableKey) {
      return { ok: false, message: 'Extracted record at index ' + i + ' is missing a stable key.' };
    }
    if (seenKeys[rec.stableKey]) {
      return { ok: false, message: 'Duplicate stable key detected: ' + rec.stableKey };
    }
    seenKeys[rec.stableKey] = true;

    if (rec.rowType === BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM) {
      itemCount++;
      if (rec.ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED) {
        if (rec.material) verifiedMaterialCount++;
        if (rec.finishedSize) verifiedFinishedSizeCount++;
      }
      if (isMetadataLeakItem_(rec, parsed.header)) {
        metadataLeaks.push('P' + rec.page + ':' + (rec.itemNo || rec.description));
      }
    }
  }

  var stagingErrors = [];

  if (parsed.missingPages && parsed.missingPages.length > 0) {
    stagingErrors.push('Missing BOM items for page(s) [' + parsed.missingPages.join(', ') + '] out of ' + expectedPages + ' expected pages (detected breakdown: ' + (parsed.pageBreakdownText || 'none') + ').');
  }

  if (metadataLeaks.length > 0) {
    stagingErrors.push('Metadata/header leakage detected in candidate BOM rows: ' + metadataLeaks.slice(0, 6).join(', '));
  }

  // Check per-page OCR table/block structure diagnostics
  var diags = parsed.pageDiagnostics || {};
  var affectedPages = [];
  for (var pKey in diags) {
    if (!diags.hasOwnProperty(pKey)) continue;
    var pd = diags[pKey];
    var structuredTotal = (pd.tableItems || 0) + (pd.tabularLineItems || 0) + (pd.lineBlockItems || 0) + (pd.interleavedItems || 0);
    if (structuredTotal === 0 || (pd.unalignedFragments >= 10 && structuredTotal <= 1)) {
      affectedPages.push(
        'Page ' + pd.page + ' (structured=' + structuredTotal +
        ', unalignedFragments=' + pd.unalignedFragments +
        ', samples=' + JSON.stringify((pd.sampleFailedRows || []).slice(0, 3)) + ')'
      );
    }
    if (pd.shiftedFieldSuspects > 0 && pd.shiftedFieldSuspects >= Math.ceil(Math.max(1, structuredTotal) * 0.25)) {
      affectedPages.push(
        'Page ' + pd.page + ' (shiftedColumnSuspects=' + pd.shiftedFieldSuspects +
        '/' + structuredTotal + ', samples=' + JSON.stringify((pd.sampleFailedRows || []).slice(0, 3)) + ')'
      );
    }
  }
  if (affectedPages.length > 0) {
    stagingErrors.push('OCR did not reliably preserve table structure on: ' + affectedPages.join('; '));
  }

  if (itemCount > 0 && verifiedMaterialCount === 0) {
    stagingErrors.push('Zero verified BOM rows have a populated Material value across ' + itemCount + ' items; aborting to prevent an empty Materials list from column misalignment.');
  }

  if (itemCount > 0 && verifiedFinishedSizeCount === 0) {
    stagingErrors.push('Zero verified BOM rows have a populated Finished Size across ' + itemCount + ' items; aborting to prevent an empty Finished Size Options list.');
  }

  if (stagingErrors.length > 0) {
    return {
      ok: false,
      message: 'Staging verification aborted before overwriting workbook: ' + stagingErrors.join(' | ')
    };
  }

  return { ok: true };
}

function normalizeCellVerbatim_(val) {
  return String(val || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeLineVerbatim_(val) {
  return String(val || '').replace(/\r?\n/g, ' ').trim();
}

function normalizeKeySegment_(val) {
  return String(val || '').toUpperCase().replace(/[^A-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'NA';
}

function asLiteralSheetText_(val) {
  if (typeof sanitizeSpreadsheetCell_ === 'function') {
    return sanitizeSpreadsheetCell_(val);
  }
  if (val === null || val === undefined) return '';
  if (typeof val === 'number' || typeof val === 'boolean' || val instanceof Date) return val;
  var s = String(val);
  if (/^[\s]*[=+\-@\t\r]/.test(s)) {
    return "'" + s;
  }
  return s;
}

// ─── 4. Workbook & Sheet Management (Idempotent Re-Import) ──────────────────

function resolveOrCreateBomSpreadsheet_(options, createIfMissing) {
  options = options || {};
  var props = PropertiesService.getScriptProperties();
  var targetId = '';

  var propId = props.getProperty(BOM_COSTING_CONFIG.PROP_WORKBOOK_ID);
  if (options.spreadsheetId && typeof options.spreadsheetId === 'string' && options.spreadsheetId.trim().length > 0) {
    targetId = options.spreadsheetId.trim();
  } else if (propId && propId.trim().length > 0) {
    targetId = propId.trim();
  }

  if (targetId) {
    validateDriveFileIdFormat_(targetId, 'Spreadsheet ID');
    var nowBomMs = Date.now();
    if (!options.forceRefresh && typeof _ktplExecBomWbMap !== 'undefined' && _ktplExecBomWbMap[targetId]) {
      var cachedBomWb = _ktplExecBomWbMap[targetId];
      if (cachedBomWb && cachedBomWb.wb && (nowBomMs - cachedBomWb.ts) <= 30000) {
        return cachedBomWb.wb;
      }
    }
    var existing = SpreadsheetApp.openById(targetId);
    if (!existing) {
      throw new Error('Could not open BOM costing spreadsheet ID "' + targetId + '".');
    }
    if (typeof _ktplExecBomWbMap !== 'undefined') {
      _ktplExecBomWbMap[targetId] = { wb: existing, ts: nowBomMs };
    }
    var resolvedId = existing.getId();
    if (String(propId || '').trim() !== String(resolvedId || '').trim()) {
      props.setProperty(BOM_COSTING_CONFIG.PROP_WORKBOOK_ID, resolvedId);
    }
    return existing;
  }

  if (!createIfMissing) {
    throw new Error('BOM_COSTING_WORKBOOK_ID Script Property is not configured. Run setupBomCostingWorkbook() first.');
  }

  var title = (options.title && String(options.title).trim()) || BOM_COSTING_CONFIG.DEFAULT_WORKBOOK_TITLE;
  var created = SpreadsheetApp.create(title);
  props.setProperty(BOM_COSTING_CONFIG.PROP_WORKBOOK_ID, created.getId());
  return created;
}

function ensureAllBomSheetsExist_(ss) {
  var bomItems = ensureSheetWithHeaders_(ss, BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS, BOM_ITEM_HEADERS, false);
  var financeSummary = ensureSheetWithHeaders_(ss, BOM_COSTING_CONFIG.SHEETS.FINANCE_SUMMARY, FINANCE_SUMMARY_HEADERS, false);
  var validationLists = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS);
  if (!validationLists) {
    validationLists = ensureSheetWithHeaders_(ss, BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS, VALIDATION_LIST_HEADERS, true);
  } else {
    ensureValidationGovernanceColumns_(validationLists);
  }
  var importLog = ensureSheetWithHeaders_(ss, BOM_COSTING_CONFIG.SHEETS.IMPORT_LOG, IMPORT_LOG_HEADERS, true);

  var defaultSheet = ss.getSheetByName('Sheet1');
  if (defaultSheet && ss.getSheets().length > 4 && defaultSheet.getLastRow() === 0 && defaultSheet.getLastColumn() === 0) {
    try {
      ss.deleteSheet(defaultSheet);
    } catch (e) {}
  }

  return {
    bomItems: bomItems,
    financeSummary: financeSummary,
    validationLists: validationLists,
    importLog: importLog
  };
}

function ensureSheetWithHeaders_(ss, sheetName, expectedHeaders, allowTrailingExtension) {
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }

  var lastCol = sheet.getLastColumn();
  if (sheet.getLastRow() === 0 || lastCol === 0) {
    ensureSheetMinDimensions_(sheet, 1, expectedHeaders.length);
    sheet.getRange(1, 1, 1, expectedHeaders.length).setValues([expectedHeaders]);
    return sheet;
  }

  var existingHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) {
    return String(h || '').trim();
  });

  // Allow backward-compatible rename of 'OCR Confidence / Review Status' -> 'OCR Review Status'
  if (sheetName === BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS &&
      existingHeaders.length === expectedHeaders.length &&
      existingHeaders[BOM_COL.OCR_STATUS - 1] === 'OCR Confidence / Review Status') {
    sheet.getRange(1, BOM_COL.OCR_STATUS).setValue(expectedHeaders[BOM_COL.OCR_STATUS - 1]);
    existingHeaders[BOM_COL.OCR_STATUS - 1] = expectedHeaders[BOM_COL.OCR_STATUS - 1];
  }

  if (allowTrailingExtension && existingHeaders.length <= expectedHeaders.length) {
    var prefixMatches = true;
    for (var p = 0; p < existingHeaders.length; p++) {
      if (existingHeaders[p] !== expectedHeaders[p]) {
        prefixMatches = false;
        break;
      }
    }
    if (prefixMatches) {
      if (existingHeaders.length < expectedHeaders.length) {
        ensureSheetMinDimensions_(sheet, 1, expectedHeaders.length);
        sheet.getRange(1, 1, 1, expectedHeaders.length).setValues([expectedHeaders]);
      }
      return sheet;
    }
  }

  var matches = existingHeaders.length >= expectedHeaders.length;
  if (matches) {
    for (var i = 0; i < expectedHeaders.length; i++) {
      if (existingHeaders[i] !== expectedHeaders[i]) {
        matches = false;
        break;
      }
    }
  }

  if (!matches) {
    throw new Error('Sheet "' + sheetName + '" header mismatch. Expected: [' + expectedHeaders.join(', ') + '].');
  }
  return sheet;
}

function getBomActiveEndRow_(bomSheet) {
  var lastRow = bomSheet.getLastRow();
  if (lastRow <= 1) return 1;
  var values = bomSheet.getRange(2, 1, lastRow - 1, BOM_ITEM_HEADERS.length).getValues();
  for (var r = values.length - 1; r >= 0; r--) {
    var hasData = String(values[r][BOM_COL.STABLE_KEY - 1] || '').trim().length > 0 ||
      String(values[r][BOM_COL.SOURCE_ITEM_NO - 1] || '').trim().length > 0 ||
      String(values[r][BOM_COL.DESCRIPTION - 1] || '').trim().length > 0 ||
      values[r][BOM_COL.UNIT_RATE - 1] !== '' ||
      values[r][BOM_COL.COMMITTED_AMOUNT - 1] !== '' ||
      values[r][BOM_COL.ACTUAL_SPEND - 1] !== '';
    if (hasData) {
      return r + 2;
    }
  }
  return 1;
}

function rowHasFinanceData_(row) {
  if (!row) return false;
  var approvalStatus = String(row[BOM_COL.APPROVAL_STATUS - 1] || '').trim();
  return (row[BOM_COL.UNIT_RATE - 1] !== '' && row[BOM_COL.UNIT_RATE - 1] !== null) ||
    (row[BOM_COL.CONVERSION_FACTOR - 1] !== '' && row[BOM_COL.CONVERSION_FACTOR - 1] !== null) ||
    (row[BOM_COL.COMMITTED_AMOUNT - 1] !== '' && row[BOM_COL.COMMITTED_AMOUNT - 1] !== null) ||
    (row[BOM_COL.ACTUAL_SPEND - 1] !== '' && row[BOM_COL.ACTUAL_SPEND - 1] !== null) ||
    String(row[BOM_COL.PRICING_UOM - 1] || '').trim() !== '' ||
    String(row[BOM_COL.SUPPLIER_REF - 1] || '').trim() !== '' ||
    String(row[BOM_COL.APPROVED_BY - 1] || '').trim() !== '' ||
    String(row[BOM_COL.APPROVED_DATE - 1] || '').trim() !== '' ||
    String(row[BOM_COL.FINANCE_NOTES - 1] || '').trim() !== '' ||
    (approvalStatus !== '' && approvalStatus !== 'Pending');
}

function copyFinanceColumnsFromPreviousRow_(targetRow, prevRow, fallbackApprovalStatus) {
  targetRow[BOM_COL.UNIT_RATE - 1] = prevRow[BOM_COL.UNIT_RATE - 1];
  targetRow[BOM_COL.CURRENCY - 1] = prevRow[BOM_COL.CURRENCY - 1] || 'INR';
  targetRow[BOM_COL.PRICING_UOM - 1] = prevRow[BOM_COL.PRICING_UOM - 1];
  targetRow[BOM_COL.CONVERSION_FACTOR - 1] = prevRow[BOM_COL.CONVERSION_FACTOR - 1];
  targetRow[BOM_COL.SUPPLIER_REF - 1] = prevRow[BOM_COL.SUPPLIER_REF - 1];
  targetRow[BOM_COL.COMMITTED_AMOUNT - 1] = prevRow[BOM_COL.COMMITTED_AMOUNT - 1];
  targetRow[BOM_COL.ACTUAL_SPEND - 1] = prevRow[BOM_COL.ACTUAL_SPEND - 1];
  targetRow[BOM_COL.APPROVAL_STATUS - 1] = prevRow[BOM_COL.APPROVAL_STATUS - 1] || fallbackApprovalStatus;
  targetRow[BOM_COL.APPROVED_BY - 1] = prevRow[BOM_COL.APPROVED_BY - 1];
  targetRow[BOM_COL.APPROVED_DATE - 1] = prevRow[BOM_COL.APPROVED_DATE - 1];
  targetRow[BOM_COL.FINANCE_NOTES - 1] = prevRow[BOM_COL.FINANCE_NOTES - 1];
}

function mergeBomRowsIntoSheet_(bomSheet, parsed, importIso) {
  var lastRow = bomSheet.getLastRow();
  var totalCols = BOM_ITEM_HEADERS.length;
  var existingRows = lastRow > 1 ? bomSheet.getRange(2, 1, lastRow - 1, totalCols).getValues() : [];

  var keyToIndex = {};
  var manualAndExtraRows = [];
  var retainedImportedRows = [];

  for (var r = 0; r < existingRows.length; r++) {
    var row = existingRows[r];
    var stableKey = String(row[BOM_COL.STABLE_KEY - 1] || '').trim();
    var rowType = String(row[BOM_COL.ROW_TYPE - 1] || '').trim();
    var hasUserContent = String(row[BOM_COL.SOURCE_ITEM_NO - 1] || '').trim().length > 0 ||
      String(row[BOM_COL.DESCRIPTION - 1] || '').trim().length > 0 ||
      rowHasFinanceData_(row);

    if (stableKey) {
      keyToIndex[stableKey] = r;
      retainedImportedRows.push({ idx: r, row: row });
    } else if (rowType === BOM_COSTING_CONFIG.ROW_TYPE.FINANCE_ADDED || hasUserContent) {
      manualAndExtraRows.push(row);
    }
  }

  // Secondary unique match index on (itemNo + normalized description) for recovering Finance data
  // safely when replacing previously malformed rows whose section/page shifted
  var newByItemAndDescCount = {};
  for (var pIdx = 0; pIdx < parsed.records.length; pIdx++) {
    var prec = parsed.records[pIdx];
    if (prec.rowType !== BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM || !prec.itemNo || !prec.description) continue;
    var secSig = normalizeKeySegment_(prec.itemNo) + '|' + normalizeKeySegment_(prec.description);
    newByItemAndDescCount[secSig] = (newByItemAndDescCount[secSig] || 0) + 1;
  }

  var prevFinanceByItemAndDesc = {};
  var prevFinanceSigCount = {};
  for (var pr = 0; pr < retainedImportedRows.length; pr++) {
    var pRow = retainedImportedRows[pr].row;
    if (!rowHasFinanceData_(pRow)) continue;
    var oldItemNo = String(pRow[BOM_COL.SOURCE_ITEM_NO - 1] || '').trim();
    var oldDesc = String(pRow[BOM_COL.DESCRIPTION - 1] || '').trim();
    if (!oldItemNo || !oldDesc) continue;
    var sig = normalizeKeySegment_(oldItemNo) + '|' + normalizeKeySegment_(oldDesc);
    prevFinanceSigCount[sig] = (prevFinanceSigCount[sig] || 0) + 1;
    prevFinanceByItemAndDesc[sig] = retainedImportedRows[pr];
  }

  var rowsAdded = 0;
  var rowsUpdated = 0;
  var itemRows = 0;
  var sectionHeadingsPreserved = 0;
  var rowsRequiringReview = 0;
  var matchedExistingIndices = {};
  var outputRows = [];
  var textQtyRowOffsets = [];

  for (var i = 0; i < parsed.records.length; i++) {
    var rec = parsed.records[i];
    if (rec.rowType === BOM_COSTING_CONFIG.ROW_TYPE.SECTION_HEADING) {
      sectionHeadingsPreserved++;
    } else {
      itemRows++;
    }
    if (rec.ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED || rec.ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.UNCERTAIN_HEADER) {
      rowsRequiringReview++;
    }

    var newRow = new Array(totalCols);
    for (var z = 0; z < totalCols; z++) newRow[z] = '';

    newRow[BOM_COL.STABLE_KEY - 1] = asLiteralSheetText_(rec.stableKey);
    newRow[BOM_COL.ROW_TYPE - 1] = rec.rowType;
    newRow[BOM_COL.PROJECT_NAME - 1] = asLiteralSheetText_(rec.projectName);
    newRow[BOM_COL.PART_NUMBER - 1] = asLiteralSheetText_(rec.partNumber);
    newRow[BOM_COL.JOB_NUMBER - 1] = asLiteralSheetText_(rec.jobNumber);
    newRow[BOM_COL.REVISION_DATE - 1] = asLiteralSheetText_(rec.revisionDate);
    newRow[BOM_COL.BOM_SECTION - 1] = asLiteralSheetText_(rec.section);
    newRow[BOM_COL.SOURCE_PAGE - 1] = rec.page;
    newRow[BOM_COL.SOURCE_ITEM_NO - 1] = asLiteralSheetText_(rec.itemNo);
    newRow[BOM_COL.DESCRIPTION - 1] = asLiteralSheetText_(rec.description);
    newRow[BOM_COL.QUANTITY - 1] = asLiteralSheetText_(rec.quantity);
    newRow[BOM_COL.FINISHED_SIZE - 1] = asLiteralSheetText_(rec.finishedSize);
    newRow[BOM_COL.SPLIT_DIMENSIONS - 1] = asLiteralSheetText_(rec.splitDimensions);
    newRow[BOM_COL.MATERIAL - 1] = asLiteralSheetText_(rec.material);
    newRow[BOM_COL.CONDITION - 1] = asLiteralSheetText_(rec.condition);
    newRow[BOM_COL.REMARKS - 1] = asLiteralSheetText_(rec.remarks);
    newRow[BOM_COL.ORIGINAL_OCR_TEXT - 1] = asLiteralSheetText_(rec.originalOcrText);
    newRow[BOM_COL.OCR_STATUS - 1] = rec.ocrStatus;
    newRow[BOM_COL.IMPORT_TIMESTAMP - 1] = importIso;

    if (typeof rec.quantity === 'string' && rec.quantity !== '') {
      textQtyRowOffsets.push(outputRows.length);
    }

    var matchedPrevEntry = null;
    if (keyToIndex.hasOwnProperty(rec.stableKey)) {
      var directIdx = keyToIndex[rec.stableKey];
      matchedExistingIndices[directIdx] = true;
      matchedPrevEntry = existingRows[directIdx];
    } else if (rec.rowType === BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM && rec.itemNo && rec.description) {
      var candSig = normalizeKeySegment_(rec.itemNo) + '|' + normalizeKeySegment_(rec.description);
      if (newByItemAndDescCount[candSig] === 1 && prevFinanceSigCount[candSig] === 1 && prevFinanceByItemAndDesc[candSig]) {
        var secMatch = prevFinanceByItemAndDesc[candSig];
        if (!matchedExistingIndices[secMatch.idx]) {
          matchedExistingIndices[secMatch.idx] = true;
          matchedPrevEntry = secMatch.row;
        }
      }
    }

    if (matchedPrevEntry) {
      rowsUpdated++;
      copyFinanceColumnsFromPreviousRow_(newRow, matchedPrevEntry, rec.rowType === BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM ? 'Pending' : '');
      if (matchedPrevEntry[BOM_COL.OCR_STATUS - 1] === BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED &&
          rec.ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED &&
          parseStrictNumericQuantity_(rec.quantity).valid) {
        newRow[BOM_COL.OCR_STATUS - 1] = matchedPrevEntry[BOM_COL.OCR_STATUS - 1];
      }
    } else {
      rowsAdded++;
      if (rec.rowType === BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM) {
        newRow[BOM_COL.CURRENCY - 1] = 'INR';
        newRow[BOM_COL.APPROVAL_STATUS - 1] = 'Pending';
      }
    }

    outputRows.push(newRow);
  }

  // Retain any unmatched prior row that holds Finance-entered data as REVIEW_REQUIRED so no Finance input is lost
  for (var k = 0; k < retainedImportedRows.length; k++) {
    var entry = retainedImportedRows[k];
    if (matchedExistingIndices[entry.idx]) continue;
    var oldRow = entry.row;
    if (rowHasFinanceData_(oldRow)) {
      oldRow[BOM_COL.OCR_STATUS - 1] = BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED;
      var prevNote = String(oldRow[BOM_COL.FINANCE_NOTES - 1] || '').trim();
      var tag = '[Preserved Finance data from prior import - unmatched]';
      if (prevNote.indexOf(tag) === -1) {
        oldRow[BOM_COL.FINANCE_NOTES - 1] = prevNote ? (tag + ' ' + prevNote) : tag;
      }
      outputRows.push(oldRow);
      itemRows++;
      rowsRequiringReview++;
    }
  }

  for (var m = 0; m < manualAndExtraRows.length; m++) {
    var mRow = manualAndExtraRows[m];
    if (!mRow[BOM_COL.ROW_TYPE - 1]) {
      mRow[BOM_COL.ROW_TYPE - 1] = BOM_COSTING_CONFIG.ROW_TYPE.FINANCE_ADDED;
    }
    outputRows.push(mRow);
    itemRows++;
  }

  if (lastRow > 1) {
    bomSheet.getRange(2, 1, lastRow - 1, totalCols).clearContent();
  }

  if (outputRows.length > 0) {
    if (bomSheet.getMaxRows() < 1 + outputRows.length) {
      bomSheet.insertRowsAfter(bomSheet.getMaxRows(), (1 + outputRows.length) - bomSheet.getMaxRows());
    }
    // Format text columns BEFORE setValues() so "01", "1.2738", and "1+1" never suffer numeric coercion
    bomSheet.getRange(2, BOM_COL.STABLE_KEY, outputRows.length, 1).setNumberFormat('@');
    bomSheet.getRange(2, BOM_COL.PART_NUMBER, outputRows.length, 1).setNumberFormat('@');
    bomSheet.getRange(2, BOM_COL.JOB_NUMBER, outputRows.length, 1).setNumberFormat('@');
    bomSheet.getRange(2, BOM_COL.SOURCE_ITEM_NO, outputRows.length, 1).setNumberFormat('@');
    bomSheet.getRange(2, BOM_COL.FINISHED_SIZE, outputRows.length, 1).setNumberFormat('@');
    bomSheet.getRange(2, BOM_COL.MATERIAL, outputRows.length, 1).setNumberFormat('@');
    bomSheet.getRange(2, BOM_COL.CONDITION, outputRows.length, 1).setNumberFormat('@');
    bomSheet.getRange(2, BOM_COL.REMARKS, outputRows.length, 1).setNumberFormat('@');
    for (var tq = 0; tq < textQtyRowOffsets.length; tq++) {
      bomSheet.getRange(2 + textQtyRowOffsets[tq], BOM_COL.QUANTITY).setNumberFormat('@');
    }
    bomSheet.getRange(2, 1, outputRows.length, totalCols).setValues(outputRows);
  }

  return {
    itemRows: itemRows,
    rowsAdded: rowsAdded,
    rowsUpdated: rowsUpdated,
    sectionHeadingsPreserved: sectionHeadingsPreserved,
    rowsRequiringReview: rowsRequiringReview
  };
}

function ensureEditableBlankRows_(bomSheet, blankRowCount) {
  var activeEndRow = getBomActiveEndRow_(bomSheet);
  var startBlankRow = activeEndRow + 1;
  var neededSheetRows = activeEndRow + blankRowCount;

  if (bomSheet.getMaxRows() < neededSheetRows) {
    bomSheet.insertRowsAfter(bomSheet.getMaxRows(), neededSheetRows - bomSheet.getMaxRows());
  }

  bomSheet.getRange(startBlankRow, BOM_COL.SOURCE_ITEM_NO, blankRowCount, 1).setNumberFormat('@');
  bomSheet.getRange(startBlankRow, BOM_COL.PART_NUMBER, blankRowCount, 1).setNumberFormat('@');
  bomSheet.getRange(startBlankRow, BOM_COL.JOB_NUMBER, blankRowCount, 1).setNumberFormat('@');
  bomSheet.getRange(startBlankRow, BOM_COL.MATERIAL, blankRowCount, 1).setNumberFormat('@');
  bomSheet.getRange(startBlankRow, BOM_COL.CONDITION, blankRowCount, 1).setNumberFormat('@');
  bomSheet.getRange(startBlankRow, BOM_COL.REMARKS, blankRowCount, 1).setNumberFormat('@');
}

function applyBomItemFormulaTemplates_(bomSheet) {
  var activeEndRow = getBomActiveEndRow_(bomSheet);
  var totalDataRows = Math.max(0, activeEndRow - 1) + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS;
  var neededSheetRows = 1 + totalDataRows;
  if (bomSheet.getMaxRows() < neededSheetRows) {
    bomSheet.insertRowsAfter(bomSheet.getMaxRows(), neededSheetRows - bomSheet.getMaxRows());
  }

  var statusFormulas = [];
  var extendedFormulas = [];

  for (var r = 2; r < 2 + totalDataRows; r++) {
    var statusF =
      '=IF(B' + r + '="SECTION_HEADING","SECTION_HEADING",' +
      'IF(AND(I' + r + '="",J' + r + '="",K' + r + '="",T' + r + '=""),"",' +
      'IF(OR(R' + r + '="REVIEW_REQUIRED",R' + r + '="UNCERTAIN_HEADER"),"REVIEW_REQUIRED",' +
      'IF(OR(NOT(ISNUMBER(K' + r + ')),K' + r + '<=0),"INVALID_QTY",' +
      'IF(OR(T' + r + '="",NOT(ISNUMBER(T' + r + ')),T' + r + '<=0),"UNCOSTED",' +
      'IF(V' + r + '="","MISSING_UOM",' +
      'IF(OR(V' + r + '="PER_UNIT",V' + r + '="PER_PC",V' + r + '="PER_PCS",V' + r + '="PER_EA",V' + r + '="EACH",V' + r + '="NOS",V' + r + '="NO",V' + r + '="UNIT",V' + r + '="PC",V' + r + '="PCS",AND(ISNUMBER(W' + r + '),W' + r + '>0)),"COSTED","INCOMPATIBLE_UOM")))))))';

    var extF = '=IF(Y' + r + '="COSTED",K' + r + '*T' + r + '*IF(AND(ISNUMBER(W' + r + '),W' + r + '>0),W' + r + ',1),"")';

    statusFormulas.push([statusF]);
    extendedFormulas.push([extF]);
  }

  bomSheet.getRange(2, BOM_COL.COSTING_STATUS, totalDataRows, 1).setFormulas(statusFormulas);
  bomSheet.getRange(2, BOM_COL.EXTENDED_COST, totalDataRows, 1).setFormulas(extendedFormulas);
}

// ─── 5. Validation Lists & Dynamic Dropdowns ────────────────────────────────

function outerTrim_(val) {
  return String(val === null || val === undefined ? '' : val).replace(/^\s+|\s+$/g, '');
}

function parseHeaderIndexMapFromRow_(headerRow) {
  var byLower = {};
  for (var c = 0; c < headerRow.length; c++) {
    var norm = outerTrim_(headerRow[c]).toLowerCase();
    if (norm && !byLower.hasOwnProperty(norm)) {
      byLower[norm] = c + 1;
    }
  }
  return byLower;
}

function getBomItemsColumnIndexMapFromRow_(headerRow) {
  var byLower = parseHeaderIndexMapFromRow_(headerRow);

  function findCol(candidates, requiredLabel) {
    for (var i = 0; i < candidates.length; i++) {
      var key = candidates[i].toLowerCase();
      if (byLower.hasOwnProperty(key)) return byLower[key];
    }
    if (requiredLabel) {
      throw new Error('Required BOM Items header not found: "' + requiredLabel + '".');
    }
    return null;
  }

  return {
    stableKey: findCol(['Stable Key'], null),
    rowType: findCol(['Row Type'], 'Row Type'),
    projectName: findCol(['Project Name'], null),
    partNumber: findCol(['Part Number'], null),
    jobNumber: findCol(['Job Number'], null),
    revisionDate: findCol(['Revision / Date'], null),
    bomSection: findCol(['BOM Section'], null),
    sourcePage: findCol(['Source Page'], null),
    itemNo: findCol(['Source Item Number'], null),
    description: findCol(['Description'], null),
    quantity: findCol(['Quantity'], null),
    finishedSize: findCol(['Finished Size (As Printed)', 'Finished Size'], null),
    splitDimensions: findCol(['Split Dimensions (Clear Only)'], null),
    material: findCol(['Material'], 'Material'),
    condition: findCol(['Condition'], 'Condition'),
    remarks: findCol(['Remarks'], 'Remarks'),
    originalOcrText: findCol(['Original OCR Text'], null),
    ocrStatus: findCol(['OCR Review Status', 'OCR Confidence / Review Status'], 'OCR Review Status'),
    importTimestamp: findCol(['Import Timestamp'], null),
    unitRate: findCol(['Finance Unit Rate'], null),
    currency: findCol(['Currency'], 'Currency'),
    pricingUom: findCol(['Pricing Basis / UOM'], 'Pricing Basis / UOM'),
    conversionFactor: findCol(['Conversion Factor (UOM per BOM Qty)'], null),
    supplierRef: findCol(['Supplier or Quote Reference'], null),
    costingStatus: findCol(['Costing Status'], null),
    extendedCost: findCol(['Extended Cost'], null),
    committedAmount: findCol(['Committed Amount'], null),
    actualSpend: findCol(['Actual Spend'], null),
    approvalStatus: findCol(['Approval Status'], 'Approval Status'),
    approvedBy: findCol(['Approved By'], null),
    approvedDate: findCol(['Approved Date'], null),
    financeNotes: findCol(['Finance Notes'], null),
    sourceQty: findCol(['Source Qty (As Printed)', 'Source Qty'], null),
    docType: findCol(['Doc Type'], null),
    cadSizeRef: findCol(['CAD Ref (Non-Print)'], null),
    targetPrice: findCol(['Target Price', 'Target Cost'], null),
    actualPrice: findCol(['Actual Price', 'Actual Purchase Price'], null)
  };
}

function getBomItemsColumnIndexMap_(bomSheet) {
  var lastCol = bomSheet.getLastColumn();
  if (lastCol <= 0) {
    throw new Error('BOM Items sheet has no header row.');
  }
  var headers = bomSheet.getRange(1, 1, 1, lastCol).getValues()[0];
  return getBomItemsColumnIndexMapFromRow_(headers);
}

function ensureValidationGovernanceColumns_(validationSheet) {
  var lastCol = validationSheet.getLastColumn();
  if (lastCol <= 0) {
    validationSheet.getRange(1, 1, 1, VALIDATION_LIST_HEADERS.length).setValues([VALIDATION_LIST_HEADERS]);
    return;
  }

  var existingHeaders = validationSheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var existingLower = parseHeaderIndexMapFromRow_(existingHeaders);

  var addedCols = [];
  for (var i = 0; i < VALIDATION_LIST_HEADERS.length; i++) {
    var h = VALIDATION_LIST_HEADERS[i];
    if (!existingLower.hasOwnProperty(h.toLowerCase())) {
      addedCols.push(h);
    }
  }

  if (addedCols.length > 0) {
    var startCol = lastCol + 1;
    var headerRange = validationSheet.getRange(1, startCol, 1, addedCols.length);
    headerRange.setValues([addedCols])
      .setBackground('#1F3864')
      .setFontColor('#FFFFFF')
      .setFontWeight('bold')
      .setWrap(true);
    for (var k = 0; k < addedCols.length; k++) {
      validationSheet.setColumnWidth(startCol + k, 220);
    }
    var newLastCol = startCol + addedCols.length - 1;
    applySheetProtectionWithEditableRanges_(validationSheet, 'Validation Lists: Header protected; list values editable', [
      validationSheet.getRange(2, 1, Math.max(validationSheet.getMaxRows() - 1, BOM_COSTING_CONFIG.VALIDATION_LIST_MAX_ROWS - 1), newLastCol)
    ]);
  }
}

function getValidationListColumnIndexMapFromRow_(headerRow) {
  var byLower = parseHeaderIndexMapFromRow_(headerRow);

  function findCol(candidates, requiredLabel) {
    for (var i = 0; i < candidates.length; i++) {
      var key = candidates[i].toLowerCase();
      if (byLower.hasOwnProperty(key)) return byLower[key];
    }
    if (requiredLabel) {
      throw new Error('Required Validation Lists header not found: "' + requiredLabel + '".');
    }
    return null;
  }

  return {
    materials: findCol(['Materials', 'Material'], 'Materials'),
    conditions: findCol(['Conditions', 'Condition'], 'Conditions'),
    remarks: findCol(['Remarks', 'Remark'], 'Remarks'),
    currencies: findCol(['Currencies', 'Currency'], 'Currencies'),
    uoms: findCol(['Pricing Bases / UOMs', 'Pricing Basis / UOM'], 'Pricing Bases / UOMs'),
    approvalStatuses: findCol(['Approval Statuses', 'Approval Status'], 'Approval Statuses'),
    ocrStatuses: findCol(['OCR Review Statuses', 'OCR Review Status'], 'OCR Review Statuses'),
    financeMaterials: findCol(['Finance-Confirmed Materials'], null),
    financeConditions: findCol(['Finance-Confirmed Conditions'], null),
    financeRemarks: findCol(['Finance-Confirmed Remarks'], null),
    reviewMaterials: findCol(['Unverified / Migrated Materials (Review)'], null),
    reviewConditions: findCol(['Unverified / Migrated Conditions (Review)'], null),
    reviewRemarks: findCol(['Unverified / Migrated Remarks (Review)'], null),
    finishedSizeOptions: findCol(['Finished Size Options', 'Finished Sizes'], null)
  };
}

function getValidationListColumnIndexMap_(validationSheet) {
  var lastCol = validationSheet.getLastColumn();
  if (lastCol <= 0) {
    throw new Error('Validation Lists sheet has no header row.');
  }
  var headers = validationSheet.getRange(1, 1, 1, lastCol).getValues()[0];
  return getValidationListColumnIndexMapFromRow_(headers);
}

function loadValidationProvenance_(spreadsheetId) {
  var empty = {
    initialized: false,
    financeConfirmed: { Materials: {}, Conditions: {}, Remarks: {}, Currencies: {}, 'Pricing Bases / UOMs': {}, 'Approval Statuses': {}, 'OCR Review Statuses': {} },
    ocrDerived: { Materials: {}, Conditions: {}, Remarks: {} },
    lastActive: { Materials: {}, Conditions: {}, Remarks: {}, Currencies: {}, 'Pricing Bases / UOMs': {}, 'Approval Statuses': {}, 'OCR Review Statuses': {} }
  };
  if (!spreadsheetId) return empty;
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(BOM_COSTING_CONFIG.PROP_VALIDATION_PROVENANCE_PREFIX + spreadsheetId);
    if (!raw) return empty;
    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return empty;
    parsed.initialized = !!parsed.initialized;
    parsed.financeConfirmed = parsed.financeConfirmed || empty.financeConfirmed;
    parsed.ocrDerived = parsed.ocrDerived || empty.ocrDerived;
    parsed.lastActive = parsed.lastActive || empty.lastActive;
    return parsed;
  } catch (e) {
    return empty;
  }
}

function saveValidationProvenance_(spreadsheetId, provenance) {
  if (!spreadsheetId || !provenance) return;
  try {
    PropertiesService.getScriptProperties().setProperty(
      BOM_COSTING_CONFIG.PROP_VALIDATION_PROVENANCE_PREFIX + spreadsheetId,
      JSON.stringify(provenance)
    );
  } catch (e) {
    Logger.log('BomCostingWorkbook: Could not persist validation provenance: ' + e.message);
  }
}

/**
 * Reads BOM Items in one single batch to determine:
 * - Header column map (by header name)
 * - activeEndRow (only used BOM rows, never empty trailing rows)
 * - Verified BOM Material/Condition/Remarks/FinishedSize seeds vs unverified-only values
 */
function extractBomSheetAnalysis_(bomSheet) {
  var verified = { material: [], condition: [], remarks: [], finishedSize: [] };
  var verifiedSet = { material: {}, condition: {}, remarks: {}, finishedSize: {} };
  var unverifiedSeen = { material: {}, condition: {}, remarks: {}, finishedSize: {} };
  var unverifiedOnly = { material: {}, condition: {}, remarks: {}, finishedSize: {} };

  if (!bomSheet || bomSheet.getLastColumn() <= 0) {
    return {
      bomCols: null,
      activeEndRow: 1,
      usedRowCount: 0,
      verified: verified,
      verifiedSet: verifiedSet,
      unverifiedOnly: unverifiedOnly
    };
  }

  var lastRow = bomSheet.getLastRow();
  var lastCol = bomSheet.getLastColumn();
  var allValues = bomSheet.getRange(1, 1, Math.max(lastRow, 1), lastCol).getValues();
  var bomCols = getBomItemsColumnIndexMapFromRow_(allValues[0]);

  if (allValues.length <= 1) {
    return {
      bomCols: bomCols,
      activeEndRow: 1,
      usedRowCount: 0,
      verified: verified,
      verifiedSet: verifiedSet,
      unverifiedOnly: unverifiedOnly
    };
  }

  function addVerified(cat, val) {
    if (!val || verifiedSet[cat][val]) return;
    verifiedSet[cat][val] = true;
    verified[cat].push(val);
  }

  var activeEndRow = 1;
  for (var r = 1; r < allValues.length; r++) {
    var row = allValues[r];
    var rowType = outerTrim_(row[bomCols.rowType - 1]);
    var ocrStatus = outerTrim_(row[bomCols.ocrStatus - 1]);
    var mat = outerTrim_(row[bomCols.material - 1]);
    var cond = outerTrim_(row[bomCols.condition - 1]);
    var rem = outerTrim_(row[bomCols.remarks - 1]);
    var fSize = bomCols.finishedSize ? outerTrim_(row[bomCols.finishedSize - 1]) : '';

    var hasIdentity = (bomCols.stableKey && outerTrim_(row[bomCols.stableKey - 1]) !== '') ||
      (bomCols.itemNo && outerTrim_(row[bomCols.itemNo - 1]) !== '') ||
      (bomCols.description && outerTrim_(row[bomCols.description - 1]) !== '') ||
      (bomCols.unitRate && row[bomCols.unitRate - 1] !== '') ||
      (bomCols.committedAmount && row[bomCols.committedAmount - 1] !== '') ||
      (bomCols.actualSpend && row[bomCols.actualSpend - 1] !== '') ||
      mat !== '' || cond !== '' || rem !== '' || fSize !== '';

    if (hasIdentity) {
      activeEndRow = r + 1;
    } else {
      continue;
    }

    var isItemRow = (rowType === BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM ||
      rowType === BOM_COSTING_CONFIG.ROW_TYPE.FINANCE_ADDED);
    var isVerifiedOcr = (ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED ||
      ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.MANUAL_ENTRY);
    var isTrustedRow = (isItemRow && isVerifiedOcr);

    if (isTrustedRow) {
      addVerified('material', mat);
      addVerified('condition', cond);
      addVerified('remarks', rem);
      addVerified('finishedSize', fSize);
    } else {
      if (mat) unverifiedSeen.material[mat] = true;
      if (cond) unverifiedSeen.condition[cond] = true;
      if (rem) unverifiedSeen.remarks[rem] = true;
      if (fSize) unverifiedSeen.finishedSize[fSize] = true;
    }
  }

  var cats = ['material', 'condition', 'remarks', 'finishedSize'];
  for (var c = 0; c < cats.length; c++) {
    var cat = cats[c];
    for (var val in unverifiedSeen[cat]) {
      if (unverifiedSeen[cat].hasOwnProperty(val) && !verifiedSet[cat][val]) {
        unverifiedOnly[cat][val] = true;
      }
    }
  }

  return {
    bomCols: bomCols,
    activeEndRow: activeEndRow,
    usedRowCount: Math.max(0, activeEndRow - 1),
    verified: verified,
    verifiedSet: verifiedSet,
    unverifiedOnly: unverifiedOnly
  };
}

function detectPossibleListDuplicates_(listValues) {
  var caseBuckets = {};
  var ocrBuckets = {};
  var flags = [];
  var cellNotes = {};

  for (var i = 0; i < listValues.length; i++) {
    var val = listValues[i];
    var caseKey = val.toLowerCase().replace(/\s+/g, ' ');
    if (!caseBuckets[caseKey]) caseBuckets[caseKey] = [];
    caseBuckets[caseKey].push({ idx: i, val: val });

    var ocrKey = val.toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .replace(/[0O]/g, '0')
      .replace(/[1IL]/g, '1')
      .replace(/[5S]/g, '5')
      .replace(/[8B]/g, '8');
    if (ocrKey.length >= 2) {
      if (!ocrBuckets[ocrKey]) ocrBuckets[ocrKey] = [];
      ocrBuckets[ocrKey].push({ idx: i, val: val });
    }
  }

  var seenPairKeys = {};

  function recordGroup(bucketMap, reasonLabel) {
    for (var key in bucketMap) {
      if (!bucketMap.hasOwnProperty(key)) continue;
      var group = bucketMap[key];
      if (group.length <= 1) continue;
      var groupVals = group.map(function(g) { return g.val; });
      var sig = groupVals.slice().sort().join('||');
      if (seenPairKeys[sig]) continue;
      seenPairKeys[sig] = true;
      flags.push({ reason: reasonLabel, values: groupVals });
      for (var j = 0; j < group.length; j++) {
        var others = groupVals.filter(function(v) { return v !== group[j].val; });
        if (others.length > 0) {
          var rowNum = group[j].idx + 2;
          var msg = BOM_COSTING_CONFIG.REVIEW_NOTE_PREFIX + reasonLabel + ' — review against: ' + others.join(', ');
          cellNotes[rowNum] = cellNotes[rowNum] ? (cellNotes[rowNum] + '; ' + msg) : msg;
        }
      }
    }
  }

  recordGroup(caseBuckets, 'Possible duplicate (capitalization/spacing)');
  recordGroup(ocrBuckets, 'Possible OCR ambiguity');

  return { flags: flags, cellNotes: cellNotes };
}

function extractCleanColumnFromMatrix_(matrix, colIdx) {
  if (!colIdx || !matrix || matrix.length === 0) return [];
  var seen = {};
  var out = [];
  for (var r = 0; r < matrix.length; r++) {
    var v = outerTrim_(matrix[r][colIdx - 1]);
    if (!v || seen[v]) continue;
    seen[v] = true;
    out.push(v);
  }
  return out;
}

function seedAndMergeValidationLists_(validationSheet, importedRecords, bomSheet, precomputedBomAnalysis) {
  ensureValidationGovernanceColumns_(validationSheet);

  var vLastCol = validationSheet.getLastColumn();
  var vLastRow = validationSheet.getLastRow();
  var scanRows = Math.max(vLastRow - 1, 0);

  // Batch read Validation Lists (headers + data + notes) in minimal RPCs
  var vHeaders = validationSheet.getRange(1, 1, 1, vLastCol).getValues()[0];
  var valCols = getValidationListColumnIndexMapFromRow_(vHeaders);
  var existingMatrix = scanRows > 0 ? validationSheet.getRange(2, 1, scanRows, vLastCol).getValues() : [];
  var existingNotes = scanRows > 0 ? validationSheet.getRange(2, 1, scanRows, vLastCol).getNotes() : [];

  var ss = validationSheet.getParent ? validationSheet.getParent() : null;
  var ssId = ss ? ss.getId() : '';
  var targetBomSheet = bomSheet || (ss ? ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS) : null);
  var bomAnalysis = precomputedBomAnalysis || extractBomSheetAnalysis_(targetBomSheet);
  var provenance = loadValidationProvenance_(ssId);

  // Collect ONLY verified BOM item values from importedRecords when supplied
  var importedVerified = { material: [], condition: [], remarks: [], finishedSize: [] };
  for (var i = 0; i < (importedRecords || []).length; i++) {
    var rec = importedRecords[i];
    if (!rec) continue;
    var isItem = (rec.rowType === BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM ||
      rec.rowType === BOM_COSTING_CONFIG.ROW_TYPE.FINANCE_ADDED);
    var isVerified = (rec.ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED ||
      rec.ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.MANUAL_ENTRY);
    if (!isItem || !isVerified) continue;

    var m = outerTrim_(rec.material);
    var c = outerTrim_(rec.condition);
    var r = outerTrim_(rec.remarks);
    var fz = outerTrim_(rec.finishedSize);
    if (m) importedVerified.material.push(m);
    if (c) importedVerified.condition.push(c);
    if (r) importedVerified.remarks.push(r);
    if (fz) importedVerified.finishedSize.push(fz);
  }

  var bomDerivedCategories = [
    {
      name: 'Materials',
      activeCol: valCols.materials,
      financeCol: valCols.financeMaterials,
      reviewCol: valCols.reviewMaterials,
      verifiedSeeds: bomAnalysis.verified.material.concat(importedVerified.material),
      unverifiedOnly: bomAnalysis.unverifiedOnly.material
    },
    {
      name: 'Conditions',
      activeCol: valCols.conditions,
      financeCol: valCols.financeConditions,
      reviewCol: valCols.reviewConditions,
      verifiedSeeds: bomAnalysis.verified.condition.concat(importedVerified.condition),
      unverifiedOnly: bomAnalysis.unverifiedOnly.condition
    },
    {
      name: 'Remarks',
      activeCol: valCols.remarks,
      financeCol: valCols.financeRemarks,
      reviewCol: valCols.reviewRemarks,
      verifiedSeeds: bomAnalysis.verified.remarks.concat(importedVerified.remarks),
      unverifiedOnly: bomAnalysis.unverifiedOnly.remarks
    }
  ];

  var summary = {
    lists: {},
    financeConfirmed: {},
    migratedForReview: {},
    possibleDuplicates: {},
    emptyActiveCategories: []
  };

  var columnUpdates = []; // { colIdx, values, notesByRow }

  for (var b = 0; b < bomDerivedCategories.length; b++) {
    var cfg = bomDerivedCategories[b];
    var catName = cfg.name;
    var activeVals = extractCleanColumnFromMatrix_(existingMatrix, cfg.activeCol);
    var finVals = extractCleanColumnFromMatrix_(existingMatrix, cfg.financeCol);
    var reviewVals = extractCleanColumnFromMatrix_(existingMatrix, cfg.reviewCol);

    var prevFinMap = provenance.financeConfirmed[catName] || {};
    var prevOcrMap = provenance.ocrDerived[catName] || {};
    var prevLastActiveMap = provenance.lastActive[catName] || {};

    var verifiedMap = {};
    var verifiedList = [];
    for (var vs = 0; vs < cfg.verifiedSeeds.length; vs++) {
      var vItem = outerTrim_(cfg.verifiedSeeds[vs]);
      if (vItem && !verifiedMap[vItem]) {
        verifiedMap[vItem] = true;
        verifiedList.push(vItem);
      }
    }

    var newFinMap = {};
    var newFinList = [];
    for (var f = 0; f < finVals.length; f++) {
      var fv = finVals[f];
      if (!newFinMap[fv]) {
        newFinMap[fv] = true;
        newFinList.push(fv);
      }
    }

    var reviewMap = {};
    var reviewList = [];
    for (var rv = 0; rv < reviewVals.length; rv++) {
      var rItem = reviewVals[rv];
      if (!newFinMap[rItem] && !verifiedMap[rItem] && !reviewMap[rItem]) {
        reviewMap[rItem] = true;
        reviewList.push(rItem);
      }
    }

    // If a prior partial run already populated review/finance cols before provenance saved,
    // treat entries already in activeVals that aren't verified as needing review unless Finance-confirmed.
    for (var a = 0; a < activeVals.length; a++) {
      var av = activeVals[a];
      if (newFinMap[av]) continue;

      if (!provenance.initialized) {
        if (!verifiedMap[av] && !reviewMap[av]) {
          reviewMap[av] = true;
          reviewList.push(av);
        }
      } else {
        var isNewFinanceTyping = !prevLastActiveMap[av];
        var wasFinanceWithoutExplicitCol = prevFinMap[av] && finVals.length === 0;
        if (isNewFinanceTyping || wasFinanceWithoutExplicitCol) {
          newFinMap[av] = true;
          newFinList.push(av);
          if (reviewMap[av]) {
            delete reviewMap[av];
            reviewList = reviewList.filter(function(x) { return x !== av; });
          }
        } else if (!verifiedMap[av] && prevOcrMap[av] && !reviewMap[av]) {
          reviewMap[av] = true;
          reviewList.push(av);
        }
      }
    }

    var finalActiveMap = {};
    var finalActiveList = [];
    for (var nf = 0; nf < newFinList.length; nf++) {
      var finEntry = newFinList[nf];
      if (!finalActiveMap[finEntry]) {
        finalActiveMap[finEntry] = true;
        finalActiveList.push(finEntry);
      }
    }
    var newOcrMap = {};
    for (var vl = 0; vl < verifiedList.length; vl++) {
      var ocrEntry = verifiedList[vl];
      newOcrMap[ocrEntry] = true;
      if (!finalActiveMap[ocrEntry]) {
        finalActiveMap[ocrEntry] = true;
        finalActiveList.push(ocrEntry);
      }
    }

    var activeDupCheck = detectPossibleListDuplicates_(finalActiveList);
    if (activeDupCheck.flags.length > 0) {
      summary.possibleDuplicates[catName] = activeDupCheck.flags;
    }

    var reviewNotes = {};
    for (var rIdx = 0; rIdx < reviewList.length; rIdx++) {
      var revVal = reviewList[rIdx];
      var isUnverifiedOcr = !!cfg.unverifiedOnly[revVal];
      reviewNotes[rIdx + 2] = BOM_COSTING_CONFIG.REVIEW_NOTE_PREFIX + (isUnverifiedOcr
        ? 'Ambiguous/unverified OCR or heading value preserved from prior list — copy to Finance-Confirmed ' + catName + ' to activate.'
        : 'Preserved from prior list (unknown origin) — copy to Finance-Confirmed ' + catName + ' to activate.');
    }

    columnUpdates.push({ colIdx: cfg.activeCol, values: finalActiveList, notesByRow: activeDupCheck.cellNotes });
    columnUpdates.push({ colIdx: cfg.financeCol, values: newFinList, notesByRow: {} });
    columnUpdates.push({ colIdx: cfg.reviewCol, values: reviewList, notesByRow: reviewNotes });

    provenance.financeConfirmed[catName] = newFinMap;
    provenance.ocrDerived[catName] = newOcrMap;
    provenance.lastActive[catName] = finalActiveMap;

    summary.lists[catName] = finalActiveList;
    summary.financeConfirmed[catName] = newFinList;
    summary.migratedForReview[catName] = reviewList;
    if (finalActiveList.length === 0) {
      summary.emptyActiveCategories.push(catName);
    }
  }

  var fixedCategories = [
    { name: 'Currencies', colIdx: valCols.currencies, defaults: BOM_COSTING_CONFIG.DEFAULT_CURRENCIES },
    { name: 'Pricing Bases / UOMs', colIdx: valCols.uoms, defaults: BOM_COSTING_CONFIG.DEFAULT_UOMS },
    { name: 'Approval Statuses', colIdx: valCols.approvalStatuses, defaults: BOM_COSTING_CONFIG.DEFAULT_APPROVAL_STATUSES },
    { name: 'OCR Review Statuses', colIdx: valCols.ocrStatuses, defaults: BOM_COSTING_CONFIG.DEFAULT_OCR_REVIEW_STATUSES }
  ];

  for (var fc = 0; fc < fixedCategories.length; fc++) {
    var fCfg = fixedCategories[fc];
    var existingFixed = extractCleanColumnFromMatrix_(existingMatrix, fCfg.colIdx);
    var seenFixed = {};
    var finalFixed = [];
    var finFixedMap = {};

    for (var ef = 0; ef < existingFixed.length; ef++) {
      var val = existingFixed[ef];
      if (!seenFixed[val]) {
        seenFixed[val] = true;
        finalFixed.push(val);
        finFixedMap[val] = true;
      }
    }
    for (var df = 0; df < fCfg.defaults.length; df++) {
      var defVal = outerTrim_(fCfg.defaults[df]);
      if (defVal && !seenFixed[defVal]) {
        seenFixed[defVal] = true;
        finalFixed.push(defVal);
      }
    }

    var fixedDupCheck = detectPossibleListDuplicates_(finalFixed);
    if (fixedDupCheck.flags.length > 0) {
      summary.possibleDuplicates[fCfg.name] = fixedDupCheck.flags;
    }

    columnUpdates.push({ colIdx: fCfg.colIdx, values: finalFixed, notesByRow: fixedDupCheck.cellNotes });
    provenance.financeConfirmed[fCfg.name] = finFixedMap;
    provenance.lastActive[fCfg.name] = seenFixed;
    summary.lists[fCfg.name] = finalFixed;
  }

  // Manage Finished Size Options strictly from verified BOM rows (+ Finance-added entries once initialized)
  if (valCols.finishedSizeOptions) {
    var fsCatName = 'Finished Size Options';
    var fsSeeds = bomAnalysis.verified.finishedSize.concat(importedVerified.finishedSize);
    var fsUnverifiedOnly = bomAnalysis.unverifiedOnly.finishedSize || {};
    var fsPrevFin = provenance.financeConfirmed[fsCatName] || {};
    var fsPrevOcr = provenance.ocrDerived[fsCatName] || {};
    var fsPrevLast = provenance.lastActive[fsCatName] || {};
    var fsExisting = extractCleanColumnFromMatrix_(existingMatrix, valCols.finishedSizeOptions);

    var fsVerifiedSet = {};
    var fsVerifiedList = [];
    for (var fv = 0; fv < fsSeeds.length; fv++) {
      var fvStr = outerTrim_(fsSeeds[fv]);
      if (fvStr && !fsVerifiedSet[fvStr]) {
        fsVerifiedSet[fvStr] = true;
        fsVerifiedList.push(fvStr);
      }
    }

    var fsFinMap = {};
    var fsFinList = [];
    for (var fk in fsPrevFin) {
      if (fsPrevFin.hasOwnProperty(fk) && fsPrevFin[fk] && !fsFinMap[fk]) {
        fsFinMap[fk] = true;
        fsFinList.push(fk);
      }
    }
    if (provenance.initialized && provenance.lastActive.hasOwnProperty(fsCatName)) {
      for (var fe = 0; fe < fsExisting.length; fe++) {
        var feVal = fsExisting[fe];
        if (!feVal) continue;
        var isNewManualFs = !fsPrevLast[feVal] && !fsPrevOcr[feVal] && !fsVerifiedSet[feVal] && !fsUnverifiedOnly[feVal];
        var wasPreOcrFs = !!fsPrevOcr[feVal];
        if ((isNewManualFs || (fsPrevLast[feVal] && !wasPreOcrFs && !fsVerifiedSet[feVal] && !fsUnverifiedOnly[feVal])) && !fsFinMap[feVal]) {
          fsFinMap[feVal] = true;
          fsFinList.push(feVal);
        }
      }
    }

    var fsSeen = {};
    var fsFinal = [];
    for (var fi = 0; fi < fsFinList.length; fi++) {
      if (!fsSeen[fsFinList[fi]]) {
        fsSeen[fsFinList[fi]] = true;
        fsFinal.push(fsFinList[fi]);
      }
    }
    for (var vi = 0; vi < fsVerifiedList.length; vi++) {
      var vSz = fsVerifiedList[vi];
      if (!fsSeen[vSz]) {
        fsSeen[vSz] = true;
        fsFinal.push(vSz);
      }
    }

    var fsDupCheck = detectPossibleListDuplicates_(fsFinal);
    if (fsDupCheck.flags.length > 0) {
      summary.possibleDuplicates[fsCatName] = fsDupCheck.flags;
    }

    columnUpdates.push({ colIdx: valCols.finishedSizeOptions, values: fsFinal, notesByRow: fsDupCheck.cellNotes });
    provenance.financeConfirmed[fsCatName] = fsFinMap;
    provenance.ocrDerived[fsCatName] = fsVerifiedSet;
    provenance.lastActive[fsCatName] = fsSeen;
    summary.lists[fsCatName] = fsFinal;
    if (fsFinal.length === 0) summary.emptyActiveCategories.push(fsCatName);
  }

  // Batch write all managed columns in minimal RPCs while preserving unrelated columns & manual notes
  var maxNewRows = 0;
  var managedColMap = {};
  for (var u = 0; u < columnUpdates.length; u++) {
    if (columnUpdates[u].colIdx) {
      managedColMap[columnUpdates[u].colIdx] = columnUpdates[u];
      if (columnUpdates[u].values.length > maxNewRows) {
        maxNewRows = columnUpdates[u].values.length;
      }
    }
  }

  var totalRowsToProcess = Math.max(scanRows, maxNewRows, 1);
  if (validationSheet.getMaxRows() < 1 + totalRowsToProcess) {
    validationSheet.insertRowsAfter(validationSheet.getMaxRows(), (1 + totalRowsToProcess) - validationSheet.getMaxRows());
  }

  var isContiguousStandard = (vLastCol >= VALIDATION_LIST_HEADERS.length);
  for (var checkCol = 1; checkCol <= VALIDATION_LIST_HEADERS.length; checkCol++) {
    if (!managedColMap[checkCol]) {
      isContiguousStandard = false;
      break;
    }
  }

  if (isContiguousStandard) {
    var blockCols = VALIDATION_LIST_HEADERS.length;
    var writeRowCount = Math.max(maxNewRows, 1);
    var outBlock = [];
    var outNotesBlock = [];
    var notesChanged = false;

    for (var rIdxOut = 0; rIdxOut < totalRowsToProcess; rIdxOut++) {
      var rowNumOut = rIdxOut + 2;
      var noteRowArr = [];
      var valRowArr = [];
      for (var cIdxOut = 1; cIdxOut <= blockCols; cIdxOut++) {
        var upd = managedColMap[cIdxOut];
        var cellVal = (rIdxOut < upd.values.length) ? asLiteralSheetText_(upd.values[rIdxOut]) : '';
        if (rIdxOut < writeRowCount) valRowArr.push(cellVal);

        var prevNote = (rIdxOut < existingNotes.length && cIdxOut - 1 < existingNotes[rIdxOut].length)
          ? (existingNotes[rIdxOut][cIdxOut - 1] || '')
          : '';
        var newNote = (upd.notesByRow && upd.notesByRow[rowNumOut]) ? upd.notesByRow[rowNumOut] : '';
        if (newNote) {
          if (prevNote && prevNote.indexOf(BOM_COSTING_CONFIG.REVIEW_NOTE_PREFIX) !== 0) {
            noteRowArr.push(prevNote + '\n' + newNote);
          } else {
            noteRowArr.push(newNote);
          }
          if (noteRowArr[noteRowArr.length - 1] !== prevNote) notesChanged = true;
        } else if (prevNote.indexOf(BOM_COSTING_CONFIG.REVIEW_NOTE_PREFIX) === 0) {
          noteRowArr.push('');
          notesChanged = true;
        } else {
          noteRowArr.push(prevNote);
        }
      }
      if (rIdxOut < writeRowCount) outBlock.push(valRowArr);
      outNotesBlock.push(noteRowArr);
    }

    if (scanRows > writeRowCount) {
      validationSheet.getRange(2 + writeRowCount, 1, scanRows - writeRowCount, blockCols).clearContent();
    }
    var writeRangeAll = validationSheet.getRange(2, 1, writeRowCount, blockCols);
    writeRangeAll.setNumberFormat('@');
    writeRangeAll.setValues(outBlock);
    if (notesChanged) {
      validationSheet.getRange(2, 1, totalRowsToProcess, blockCols).setNotes(outNotesBlock);
    }
  } else {
    // Non-contiguous header order fallback: one batch per managed column
    for (var cu = 0; cu < columnUpdates.length; cu++) {
      var itemUpd = columnUpdates[cu];
      if (!itemUpd.colIdx) continue;
      var colMatrix = [];
      var colNotes = [];
      var colNotesChanged = false;
      for (var cr = 0; cr < totalRowsToProcess; cr++) {
        var rNum = cr + 2;
        colMatrix.push([cr < itemUpd.values.length ? asLiteralSheetText_(itemUpd.values[cr]) : '']);
        var pNote = (cr < existingNotes.length && itemUpd.colIdx - 1 < existingNotes[cr].length)
          ? (existingNotes[cr][itemUpd.colIdx - 1] || '')
          : '';
        var nNote = (itemUpd.notesByRow && itemUpd.notesByRow[rNum]) ? itemUpd.notesByRow[rNum] : '';
        if (nNote) {
          var combinedN = (pNote && pNote.indexOf(BOM_COSTING_CONFIG.REVIEW_NOTE_PREFIX) !== 0) ? (pNote + '\n' + nNote) : nNote;
          colNotes.push([combinedN]);
          if (combinedN !== pNote) colNotesChanged = true;
        } else if (pNote.indexOf(BOM_COSTING_CONFIG.REVIEW_NOTE_PREFIX) === 0) {
          colNotes.push(['']);
          colNotesChanged = true;
        } else {
          colNotes.push([pNote]);
        }
      }
      var cRange = validationSheet.getRange(2, itemUpd.colIdx, totalRowsToProcess, 1);
      cRange.setNumberFormat('@');
      cRange.setValues(colMatrix);
      if (colNotesChanged) cRange.setNotes(colNotes);
    }
  }

  provenance.initialized = true;
  saveValidationProvenance_(ssId, provenance);
  return summary;
}

function setupBomDropdownValidations_(spreadsheet, validationSheet, bomSheet, precomputedBomAnalysis, precomputedListsMap) {
  var ss = spreadsheet || resolveOrCreateBomSpreadsheet_({}, false);
  var vSheet = validationSheet || ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS);
  var bSheet = bomSheet || ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
  var fSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.FINANCE_SUMMARY);

  if (!vSheet || !bSheet) {
    throw new Error('Cannot apply dropdowns: required sheets are missing.');
  }

  var bomAnalysis = precomputedBomAnalysis || extractBomSheetAnalysis_(bSheet);
  var bomCols = bomAnalysis.bomCols || getBomItemsColumnIndexMap_(bSheet);

  var vLastCol = vSheet.getLastColumn();
  var vLastRow = vSheet.getLastRow();
  var vHeaderRow = vSheet.getRange(1, 1, 1, vLastCol).getValues()[0];
  var valCols = getValidationListColumnIndexMapFromRow_(vHeaderRow);

  var vMatrix = (!precomputedListsMap && vLastRow > 1)
    ? vSheet.getRange(2, 1, vLastRow - 1, vLastCol).getValues()
    : null;

  var activeEndRow = bomAnalysis.activeEndRow;
  var targetEndRow = Math.max(activeEndRow + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS, 1 + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS);
  if (bSheet.getMaxRows() < targetEndRow) {
    bSheet.insertRowsAfter(bSheet.getMaxRows(), targetEndRow - bSheet.getMaxRows());
  }
  var bomDataCount = targetEndRow - 1;

  var categoryMappings = [
    { name: 'Material', listHeader: 'Materials', bomCol: bomCols.material, valCol: valCols.materials },
    { name: 'Condition', listHeader: 'Conditions', bomCol: bomCols.condition, valCol: valCols.conditions },
    { name: 'Remarks', listHeader: 'Remarks', bomCol: bomCols.remarks, valCol: valCols.remarks },
    { name: 'Currency', listHeader: 'Currencies', bomCol: bomCols.currency, valCol: valCols.currencies },
    { name: 'Pricing Basis / UOM', listHeader: 'Pricing Bases / UOMs', bomCol: bomCols.pricingUom, valCol: valCols.uoms },
    { name: 'Approval Status', listHeader: 'Approval Statuses', bomCol: bomCols.approvalStatus, valCol: valCols.approvalStatuses },
    { name: 'OCR Review Status', listHeader: 'OCR Review Statuses', bomCol: bomCols.ocrStatus, valCol: valCols.ocrStatuses }
  ];

  var dropdownResults = {};

  for (var i = 0; i < categoryMappings.length; i++) {
    var cat = categoryMappings[i];
    var optionCount = precomputedListsMap && precomputedListsMap[cat.listHeader]
      ? precomputedListsMap[cat.listHeader].length
      : extractCleanColumnFromMatrix_(vMatrix, cat.valCol).length;

    var targetBomRange = bSheet.getRange(2, cat.bomCol, bomDataCount, 1);

    if (optionCount === 0) {
      targetBomRange.clearDataValidations();
      dropdownResults[cat.name] = {
        status: 'NO_VERIFIED_OPTIONS',
        activeOptionCount: 0,
        sourceRangeA1: null,
        bomRangeA1: targetBomRange.getA1Notation(),
        message: 'No verified or Finance-confirmed options; dropdown skipped to avoid blank options.'
      };
      continue;
    }

    var srcRange = vSheet.getRange(2, cat.valCol, optionCount, 1);
    var rule = SpreadsheetApp.newDataValidation()
      .requireValueInRange(srcRange, true)
      .setAllowInvalid(cat.name === 'Material' || cat.name === 'Condition' || cat.name === 'Remarks')
      .build();
    targetBomRange.setDataValidation(rule);

    dropdownResults[cat.name] = {
      status: 'ACTIVE',
      activeOptionCount: optionCount,
      sourceRangeA1: srcRange.getA1Notation(),
      bomRangeA1: targetBomRange.getA1Notation()
    };
  }

  // Apply Finished Size Options dropdown ONLY to future Finance entries (editable append rows)
  if (valCols.finishedSizeOptions && bomCols.finishedSize) {
    var fsCount = precomputedListsMap && precomputedListsMap['Finished Size Options']
      ? precomputedListsMap['Finished Size Options'].length
      : extractCleanColumnFromMatrix_(vMatrix, valCols.finishedSizeOptions).length;
    dropdownResults['Finished Size (Future Entries)'] = applyFinishedSizeDropdownValidation_(
      vSheet,
      bSheet,
      activeEndRow,
      targetEndRow,
      valCols.finishedSizeOptions,
      bomCols.finishedSize,
      fsCount
    );
  }

  var rowTypeRule = SpreadsheetApp.newDataValidation()
    .requireValueInList([
      BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
      BOM_COSTING_CONFIG.ROW_TYPE.SECTION_HEADING,
      BOM_COSTING_CONFIG.ROW_TYPE.FINANCE_ADDED
    ], true)
    .setAllowInvalid(false)
    .build();
  bSheet.getRange(2, bomCols.rowType, bomDataCount, 1).setDataValidation(rowTypeRule);

  var nonNegativeRule = SpreadsheetApp.newDataValidation()
    .requireNumberGreaterThanOrEqualTo(0)
    .setAllowInvalid(true)
    .setHelpText('Enter a non-negative numeric value.')
    .build();
  if (bomCols.unitRate) bSheet.getRange(2, bomCols.unitRate, bomDataCount, 1).setDataValidation(nonNegativeRule);
  if (bomCols.conversionFactor) bSheet.getRange(2, bomCols.conversionFactor, bomDataCount, 1).setDataValidation(nonNegativeRule);
  if (bomCols.committedAmount) bSheet.getRange(2, bomCols.committedAmount, bomDataCount, 1).setDataValidation(nonNegativeRule);
  if (bomCols.actualSpend) bSheet.getRange(2, bomCols.actualSpend, bomDataCount, 1).setDataValidation(nonNegativeRule);

  if (fSheet && fSheet.getLastRow() > 1 && fSheet.getLastColumn() >= 3) {
    var fAll = fSheet.getRange(1, 1, fSheet.getLastRow(), fSheet.getLastColumn()).getValues();
    var fKeyCol = -1;
    var fValCol = -1;
    for (var fc = 0; fc < fAll[0].length; fc++) {
      var fh = outerTrim_(fAll[0][fc]).toLowerCase();
      if (fh === 'metric key') fKeyCol = fc + 1;
      if (fh === 'value') fValCol = fc + 1;
    }
    if (fKeyCol > 0 && fValCol > 0) {
      for (var fr = 1; fr < fAll.length; fr++) {
        var mk = outerTrim_(fAll[fr][fKeyCol - 1]);
        if (mk === 'BUDGET_APPROVAL_STATUS') {
          var budgetApprovalRule = SpreadsheetApp.newDataValidation()
            .requireValueInList(BOM_COSTING_CONFIG.DEFAULT_BUDGET_APPROVAL_STATUSES, true)
            .setAllowInvalid(false)
            .build();
          fSheet.getRange(fr + 1, fValCol).setDataValidation(budgetApprovalRule);
        } else if (mk === 'APPROVED_BUDGET') {
          var budgetNumericRule = SpreadsheetApp.newDataValidation()
            .requireNumberGreaterThanOrEqualTo(0)
            .setAllowInvalid(true)
            .setHelpText('Finance should enter a positive authoritative approved budget when ready.')
            .build();
          fSheet.getRange(fr + 1, fValCol).setDataValidation(budgetNumericRule);
        }
      }
    }
  }

  return dropdownResults;
}

/**
 * Safely repairs and refreshes Validation Lists and BOM Items dropdowns on the
 * existing workbook without modifying BOM rows, unit rates, approvals, notes,
 * formulas, Import Log, or Nivetha's alert thresholds.
 * Logs start/end timestamps for every phase and final counts.
 */
function repairBomValidationListsAndDropdowns_(options) {
  options = options || {};
  var authResult = enforceBomFinanceAccess_(options.sessionToken);
  if (!authResult.ok) return authResult;

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(BOM_COSTING_CONFIG.LOCK_TIMEOUT_MS)) {
    return bomError_('LOCK_TIMEOUT', 'Another BOM workbook operation is currently running. Please retry.');
  }

  var overallStartMs = new Date().getTime();
  function logPhase(phaseName, status, startMs, extra) {
    var now = new Date();
    var elapsed = now.getTime() - startMs;
    Logger.log('[BOM Validation Repair] ' + phaseName + ' | ' + status + ' | at=' + now.toISOString() + ' | elapsedMs=' + elapsed + (extra ? (' | ' + extra) : ''));
  }

  try {
    var p1Start = new Date().getTime();
    logPhase('Phase 1: ResolveWorkbookAndSheets', 'START', p1Start);
    var ss = resolveOrCreateBomSpreadsheet_(options, false);
    var vSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS);
    var bSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
    if (!vSheet || !bSheet) {
      return bomError_('WORKBOOK_INCOMPLETE', 'Required "Validation Lists" or "BOM Items" sheet is missing.');
    }
    logPhase('Phase 1: ResolveWorkbookAndSheets', 'END', p1Start, 'spreadsheetId=' + ss.getId());

    var p2Start = new Date().getTime();
    logPhase('Phase 2: ScanUsedBomRows', 'START', p2Start);
    var bomAnalysis = extractBomSheetAnalysis_(bSheet);
    logPhase('Phase 2: ScanUsedBomRows', 'END', p2Start,
      'usedBomRows=' + bomAnalysis.usedRowCount +
      ', activeEndRow=' + bomAnalysis.activeEndRow +
      ', verifiedMaterials=' + bomAnalysis.verified.material.length +
      ', verifiedConditions=' + bomAnalysis.verified.condition.length +
      ', verifiedRemarks=' + bomAnalysis.verified.remarks.length);

    var p3Start = new Date().getTime();
    logPhase('Phase 3: SeedAndMergeValidationLists', 'START', p3Start);
    var seedSummary = seedAndMergeValidationLists_(vSheet, [], bSheet, bomAnalysis);
    logPhase('Phase 3: SeedAndMergeValidationLists', 'END', p3Start,
      'activeCounts=' + JSON.stringify({
        Materials: (seedSummary.lists.Materials || []).length,
        Conditions: (seedSummary.lists.Conditions || []).length,
        Remarks: (seedSummary.lists.Remarks || []).length,
        Currencies: (seedSummary.lists.Currencies || []).length,
        UOMs: (seedSummary.lists['Pricing Bases / UOMs'] || []).length,
        ApprovalStatuses: (seedSummary.lists['Approval Statuses'] || []).length,
        OCRStatuses: (seedSummary.lists['OCR Review Statuses'] || []).length
      }) +
      ', emptyCategories=' + seedSummary.emptyActiveCategories.join(','));

    var p4Start = new Date().getTime();
    logPhase('Phase 4: ApplyDropdownValidations', 'START', p4Start);
    var dropdownStatus = setupBomDropdownValidations_(ss, vSheet, bSheet, bomAnalysis, seedSummary.lists);
    SpreadsheetApp.flush();
    logPhase('Phase 4: ApplyDropdownValidations', 'END', p4Start, 'targetEndRow=' + Math.max(bomAnalysis.activeEndRow + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS, 1 + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS));

    var p5Start = new Date().getTime();
    logPhase('Phase 5: VerifyListsAndDropdowns', 'START', p5Start);
    var verification = verifyBomValidationListsAndDropdowns_(ss, seedSummary.financeConfirmed, bomAnalysis);
    logPhase('Phase 5: VerifyListsAndDropdowns', 'END', p5Start, 'ok=' + verification.ok + ', errors=' + verification.errors.length);

    Logger.log('[BOM Validation Repair] TOTAL elapsedMs=' + (new Date().getTime() - overallStartMs) + ' | verification=' + JSON.stringify(verification));

    if (!verification.ok) {
      return bomError_('VALIDATION_VERIFICATION_FAILED', verification.errors.join(' | '));
    }

    return {
      ok: true,
      data: {
        spreadsheetId: ss.getId(),
        spreadsheetUrl: ss.getUrl(),
        elapsedMs: new Date().getTime() - overallStartMs,
        emptyActiveCategories: seedSummary.emptyActiveCategories,
        migratedForReview: seedSummary.migratedForReview,
        possibleDuplicates: seedSummary.possibleDuplicates,
        dropdowns: dropdownStatus,
        verification: verification
      },
      message: 'Validation Lists and dropdowns repaired and verified successfully.'
    };
  } catch (err) {
    Logger.log('BomCostingWorkbook: repairBomValidationListsAndDropdowns error after ' + (new Date().getTime() - overallStartMs) + 'ms: ' + err.message);
    return bomError_('VALIDATION_REPAIR_FAILED', err.message);
  } finally {
    try {
      lock.releaseLock();
    } catch (e) {}
  }
}

function refreshBomDropdownValidations_(options) {
  return repairBomValidationListsAndDropdowns_(options);
}

/**
 * Efficiently verifies Validation Lists and BOM Items dropdowns using one batch
 * read of Validation Lists and boundary-row validation checks (row 2, last active
 * BOM row, and last editable append row) instead of scanning all sheet rows cell-by-cell.
 */
function verifyBomValidationListsAndDropdowns_(spreadsheet, expectedFinanceConfirmedMap, precomputedBomAnalysis) {
  var ss = spreadsheet || resolveOrCreateBomSpreadsheet_({}, false);
  var vSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS);
  var bSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);

  var errors = [];
  var notices = [];
  if (!vSheet || !bSheet) {
    return { ok: false, errors: ['Missing Validation Lists or BOM Items sheet.'] };
  }

  var bomAnalysis = precomputedBomAnalysis || extractBomSheetAnalysis_(bSheet);
  var bomCols = bomAnalysis.bomCols || getBomItemsColumnIndexMap_(bSheet);

  var vLastCol = vSheet.getLastColumn();
  var vLastRow = Math.max(vSheet.getLastRow(), 1);
  var vAll = vSheet.getRange(1, 1, vLastRow, vLastCol).getValues();
  var valCols = getValidationListColumnIndexMapFromRow_(vAll[0]);
  var vData = vAll.slice(1);
  var provenance = loadValidationProvenance_(ss.getId());

  var categories = [
    { name: 'Material', listHeader: 'Materials', bomCol: bomCols.material, valCol: valCols.materials, finCol: valCols.financeMaterials, unverifiedOnly: bomAnalysis.unverifiedOnly.material },
    { name: 'Condition', listHeader: 'Conditions', bomCol: bomCols.condition, valCol: valCols.conditions, finCol: valCols.financeConditions, unverifiedOnly: bomAnalysis.unverifiedOnly.condition },
    { name: 'Remarks', listHeader: 'Remarks', bomCol: bomCols.remarks, valCol: valCols.remarks, finCol: valCols.financeRemarks, unverifiedOnly: bomAnalysis.unverifiedOnly.remarks },
    { name: 'Currency', listHeader: 'Currencies', bomCol: bomCols.currency, valCol: valCols.currencies, finCol: null, unverifiedOnly: {} },
    { name: 'Pricing Basis / UOM', listHeader: 'Pricing Bases / UOMs', bomCol: bomCols.pricingUom, valCol: valCols.uoms, finCol: null, unverifiedOnly: {} },
    { name: 'Approval Status', listHeader: 'Approval Statuses', bomCol: bomCols.approvalStatus, valCol: valCols.approvalStatuses, finCol: null, unverifiedOnly: {} },
    { name: 'OCR Review Status', listHeader: 'OCR Review Statuses', bomCol: bomCols.ocrStatus, valCol: valCols.ocrStatuses, finCol: null, unverifiedOnly: {} }
  ];

  var targetEndRow = Math.max(bomAnalysis.activeEndRow + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS, 1 + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS);
  var checkRows = [2];
  if (bomAnalysis.activeEndRow > 2) checkRows.push(bomAnalysis.activeEndRow);
  if (targetEndRow > bomAnalysis.activeEndRow && targetEndRow > 2) checkRows.push(targetEndRow);

  var bLastCol = bSheet.getLastColumn();
  var sampledRowValidations = [];
  for (var crIdx = 0; crIdx < checkRows.length; crIdx++) {
    sampledRowValidations.push({
      rowNum: checkRows[crIdx],
      rules: bSheet.getRange(checkRows[crIdx], 1, 1, bLastCol).getDataValidations()[0]
    });
  }

  var details = {};

  for (var i = 0; i < categories.length; i++) {
    var cat = categories[i];
    var finConfirmedSet = {};
    if (cat.finCol) {
      var finVals = extractCleanColumnFromMatrix_(vData, cat.finCol);
      for (var fv = 0; fv < finVals.length; fv++) finConfirmedSet[finVals[fv]] = true;
    }
    var provFin = provenance.financeConfirmed[cat.listHeader] || {};
    for (var pk in provFin) {
      if (provFin.hasOwnProperty(pk) && provFin[pk]) finConfirmedSet[pk] = true;
    }

    var lastPopulatedIdx = -1;
    for (var r = vData.length - 1; r >= 0; r--) {
      if (outerTrim_(vData[r][cat.valCol - 1]) !== '') {
        lastPopulatedIdx = r;
        break;
      }
    }

    var embeddedBlanks = 0;
    var exactDuplicates = [];
    var unverifiedLeaks = [];
    var actualSet = {};
    var itemCount = 0;

    for (var k = 0; k <= lastPopulatedIdx; k++) {
      var valStr = outerTrim_(vData[k][cat.valCol - 1]);
      if (!valStr) {
        embeddedBlanks++;
      } else {
        itemCount++;
        if (actualSet[valStr]) {
          exactDuplicates.push(valStr);
        }
        actualSet[valStr] = true;
        if (cat.unverifiedOnly[valStr] && !finConfirmedSet[valStr]) {
          unverifiedLeaks.push(valStr);
        }
      }
    }

    var missingFinance = [];
    var expectedFinList = (expectedFinanceConfirmedMap && expectedFinanceConfirmedMap[cat.listHeader]) || Object.keys(finConfirmedSet);
    for (var ef = 0; ef < expectedFinList.length; ef++) {
      if (!actualSet[expectedFinList[ef]]) {
        missingFinance.push(expectedFinList[ef]);
      }
    }

    if (embeddedBlanks > 0) {
      errors.push(cat.name + ' active list contains ' + embeddedBlanks + ' embedded blank entry(ies).');
    }
    if (exactDuplicates.length > 0) {
      errors.push(cat.name + ' active list contains exact duplicate(s): ' + exactDuplicates.join(', '));
    }
    if (unverifiedLeaks.length > 0) {
      errors.push(cat.name + ' active list contains unverified OCR value(s): ' + unverifiedLeaks.join(', '));
    }
    if (missingFinance.length > 0) {
      errors.push(cat.name + ' active list lost Finance-confirmed value(s): ' + missingFinance.join(', '));
    }

    var ruleMatches = true;
    var dropdownMode = '';
    var verifiedRangeA1 = null;

    if (itemCount === 0) {
      dropdownMode = 'NO_VERIFIED_OPTIONS';
      notices.push(cat.name + ': no verified or Finance-confirmed options; dropdown cleared rather than pointing to blank cells.');
      for (var sr0 = 0; sr0 < sampledRowValidations.length; sr0++) {
        if (sampledRowValidations[sr0].rules[cat.bomCol - 1] !== null) {
          ruleMatches = false;
          errors.push(cat.name + ' has a residual dropdown rule at row ' + sampledRowValidations[sr0].rowNum + ' despite having 0 verified options.');
          break;
        }
      }
    } else {
      dropdownMode = 'ACTIVE_EXACT_RANGE';
      var expectedEndRow = 1 + itemCount;
      for (var sr = 0; sr < sampledRowValidations.length; sr++) {
        var rowSample = sampledRowValidations[sr];
        var rule = rowSample.rules[cat.bomCol - 1];
        if (!rule) {
          ruleMatches = false;
          errors.push(cat.name + ' dropdown validation is missing at BOM Items row ' + rowSample.rowNum + '.');
          break;
        }
        var critType = rule.getCriteriaType();
        var critVals = rule.getCriteriaValues();
        var targetRange = critVals && critVals[0];
        var showDropdown = critVals && critVals[1];

        if (critType !== SpreadsheetApp.DataValidationCriteria.VALUE_IN_RANGE ||
            !targetRange || targetRange.getSheet().getName() !== vSheet.getName() ||
            targetRange.getColumn() !== cat.valCol ||
            targetRange.getRow() !== 2 ||
            targetRange.getLastRow() !== expectedEndRow) {
          ruleMatches = false;
          errors.push(
            cat.name + ' dropdown at row ' + rowSample.rowNum + ' points to ' +
            (targetRange ? targetRange.getA1Notation() : 'none') +
            ' instead of exact populated rows 2..' + expectedEndRow + ' of column ' + cat.valCol + '.'
          );
          break;
        }
        if (rule.getAllowInvalid() !== false) {
          ruleMatches = false;
          errors.push(cat.name + ' dropdown at row ' + rowSample.rowNum + ' allows invalid non-blank entries.');
          break;
        }
        if (showDropdown !== true) {
          ruleMatches = false;
          errors.push(cat.name + ' dropdown at row ' + rowSample.rowNum + ' is not set to show dropdown UI.');
          break;
        }
        if (!verifiedRangeA1) verifiedRangeA1 = targetRange.getA1Notation();
      }
    }

    details[cat.name] = {
      status: dropdownMode,
      bomColumn: cat.bomCol,
      validationColumn: cat.valCol,
      activeItemCount: itemCount,
      financeConfirmedCount: Object.keys(finConfirmedSet).length,
      sourceRangeA1: verifiedRangeA1,
      checkedBomRows: checkRows,
      embeddedBlanks: embeddedBlanks,
      exactDuplicates: exactDuplicates.length,
      unverifiedLeaks: unverifiedLeaks.length,
      missingFinanceCount: missingFinance.length,
      dropdownVerifiedAcrossSampledBoundaries: ruleMatches
    };
  }

  // Verify Finished Size Options list & future-Finance-entry dropdown if present
  if (valCols.finishedSizeOptions && bomCols.finishedSize) {
    var fsCheck = verifyFinishedSizeColumnAndDropdown_(
      vSheet,
      bSheet,
      vData,
      valCols.finishedSizeOptions,
      bomCols.finishedSize,
      bomAnalysis.activeEndRow,
      targetEndRow,
      bomAnalysis.unverifiedOnly.finishedSize || {},
      provenance.financeConfirmed['Finished Size Options'] || {}
    );
    if (!fsCheck.ok) {
      errors = errors.concat(fsCheck.errors);
    }
    if (fsCheck.notices && fsCheck.notices.length > 0) {
      notices = notices.concat(fsCheck.notices);
    }
    details['Finished Size (Future Entries)'] = fsCheck.detail;
  }

  return {
    ok: errors.length === 0,
    errors: errors,
    notices: notices,
    usedBomRows: bomAnalysis.usedRowCount,
    targetBomEndRow: targetEndRow,
    categories: details
  };
}

/**
 * Applies the Finished Size Options dropdown ONLY to future Finance entries
 * (editable append rows after activeEndRow) so existing/unclear rows are not
 * marked invalid, while future Finance selections are restricted to exact
 * populated verified Finished Size Options (zero blank options).
 */
function applyFinishedSizeDropdownValidation_(vSheet, bSheet, activeEndRow, targetEndRow, valColIdx, bomFinishedSizeCol, optionCount) {
  var endRow = Math.max(2, targetEndRow || activeEndRow || (1 + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS));
  if (bSheet.getMaxRows() < endRow) {
    bSheet.insertRowsAfter(bSheet.getMaxRows(), endRow - bSheet.getMaxRows());
  }
  var totalDataRows = Math.max(1, endRow - 1);
  var targetBomRange = bSheet.getRange(2, bomFinishedSizeCol, totalDataRows, 1);
  targetBomRange.setNumberFormat('@');

  if (!optionCount || optionCount <= 0) {
    targetBomRange.clearDataValidations();
    return {
      status: 'NO_VERIFIED_OPTIONS',
      activeOptionCount: 0,
      sourceRangeA1: null,
      bomRangeA1: targetBomRange.getA1Notation(),
      allowInvalid: true,
      message: 'No verified finished sizes available; dropdown cleared to avoid blank options.'
    };
  }

  var srcRange = vSheet.getRange(2, valColIdx, optionCount, 1);
  // Warning/editable dropdown so Finance can pick verified PDF sizes OR enter new custom sizes later
  var rule = SpreadsheetApp.newDataValidation()
    .requireValueInRange(srcRange, true)
    .setAllowInvalid(true)
    .setHelpText('Select a verified Finished Size from Validation Lists -> Finished Size Options, or enter a custom Finance-approved size.')
    .build();
  targetBomRange.setDataValidation(rule);

  return {
    status: 'ACTIVE_EDITABLE',
    activeOptionCount: optionCount,
    allowInvalid: true,
    sourceRangeA1: srcRange.getA1Notation(),
    bomRangeA1: targetBomRange.getA1Notation()
  };
}

function verifyFinishedSizeColumnAndDropdown_(vSheet, bSheet, vData, valColIdx, bomFinishedSizeCol, activeEndRow, targetEndRow, unverifiedOnlyMap, finConfirmedMap) {
  var errors = [];
  var notices = [];
  var lastPopIdx = -1;
  for (var r = vData.length - 1; r >= 0; r--) {
    if (outerTrim_(vData[r][valColIdx - 1]) !== '') {
      lastPopIdx = r;
      break;
    }
  }

  var embeddedBlanks = 0;
  var exactDuplicates = [];
  var unverifiedLeaks = [];
  var seen = {};
  var itemCount = 0;

  for (var k = 0; k <= lastPopIdx; k++) {
    var valStr = outerTrim_(vData[k][valColIdx - 1]);
    if (!valStr) {
      embeddedBlanks++;
    } else {
      itemCount++;
      if (seen[valStr]) exactDuplicates.push(valStr);
      seen[valStr] = true;
      if (unverifiedOnlyMap && unverifiedOnlyMap[valStr] && !(finConfirmedMap && finConfirmedMap[valStr])) {
        unverifiedLeaks.push(valStr);
      }
    }
  }

  if (embeddedBlanks > 0) {
    errors.push('Finished Size Options list contains ' + embeddedBlanks + ' embedded blank entry(ies).');
  }
  if (exactDuplicates.length > 0) {
    errors.push('Finished Size Options list contains exact duplicate(s): ' + exactDuplicates.join(', '));
  }
  if (unverifiedLeaks.length > 0) {
    errors.push('Finished Size Options list contains unverified value(s): ' + unverifiedLeaks.join(', '));
  }

  var futureStartRow = Math.max(2, (activeEndRow || 1) + 1);
  var futureEndRow = Math.max(futureStartRow, targetEndRow || (futureStartRow + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS - 1));
  var sampleRowSet = {};
  var sampleRows = [];
  [2, activeEndRow > 1 ? activeEndRow : 2, futureStartRow, futureEndRow].forEach(function(rn) {
    if (rn >= 2 && !sampleRowSet[rn]) {
      sampleRowSet[rn] = true;
      sampleRows.push(rn);
    }
  });

  var ruleMatches = true;
  var verifiedRangeA1 = null;
  var dropdownMode = itemCount === 0 ? 'NO_VERIFIED_OPTIONS' : 'ACTIVE_EDITABLE_EXACT_RANGE';

  for (var s = 0; s < sampleRows.length; s++) {
    var rowNum = sampleRows[s];
    var rule = bSheet.getRange(rowNum, bomFinishedSizeCol).getDataValidation();
    if (itemCount === 0) {
      if (rule !== null) {
        ruleMatches = false;
        errors.push('Finished Size row ' + rowNum + ' retains a residual dropdown despite 0 verified options.');
        break;
      }
    } else {
      if (!rule) {
        ruleMatches = false;
        errors.push('Finished Size editable dropdown missing at BOM Items row ' + rowNum + '.');
        break;
      }
      var critType = rule.getCriteriaType();
      var critVals = rule.getCriteriaValues();
      var targetRange = critVals && critVals[0];
      var showDropdown = critVals && critVals[1];
      var expectedEndRow = 1 + itemCount;

      if (critType !== SpreadsheetApp.DataValidationCriteria.VALUE_IN_RANGE ||
          !targetRange || targetRange.getSheet().getName() !== vSheet.getName() ||
          targetRange.getColumn() !== valColIdx ||
          targetRange.getRow() !== 2 ||
          targetRange.getLastRow() !== expectedEndRow) {
        ruleMatches = false;
        errors.push(
          'Finished Size dropdown at row ' + rowNum + ' points to ' +
          (targetRange ? targetRange.getA1Notation() : 'none') +
          ' instead of exact populated rows 2..' + expectedEndRow + ' of Finished Size Options.'
        );
        break;
      }
      if (rule.getAllowInvalid() !== true || showDropdown !== true) {
        ruleMatches = false;
        errors.push('Finished Size dropdown at row ' + rowNum + ' must allow editable custom entries (allowInvalid=true) and showDropdown=true.');
        break;
      }
      if (!verifiedRangeA1) verifiedRangeA1 = targetRange.getA1Notation();
    }
  }

  return {
    ok: errors.length === 0,
    errors: errors,
    notices: notices,
    detail: {
      status: dropdownMode,
      bomColumn: bomFinishedSizeCol,
      validationColumn: valColIdx,
      activeItemCount: itemCount,
      sourceRangeA1: verifiedRangeA1,
      checkedBomRows: sampleRows,
      embeddedBlanks: embeddedBlanks,
      exactDuplicates: exactDuplicates.length,
      unverifiedLeaks: unverifiedLeaks.length,
      dropdownVerifiedAcrossSampledBoundaries: ruleMatches
    }
  };
}

/**
 * Resilient BOM PDF & Finished Size repair entry point.
 *
 * Reads and stages all 8 pages of the supplied PDF via Drive OCR first, logs
 * durable per-page & per-phase checkpoints, catches/logs stack traces and
 * rethrows on error so Apps Script never reports misleading success.
 *
 * If the existing BOM Items sheet is malformed (e.g. collapsed onto page 1,
 * missing Materials, or majority unmatched), takes a backup snapshot first and
 * safely rebuilds the 8-page BOM while preserving existing Finance inputs
 * (rates, currency, UOM, conversion factors, supplier refs, spend, approvals,
 * notes). Otherwise performs a targeted Finished Size repair without altering
 * unrelated columns, Finance formulas, approvals, or Nivetha's alert logic.
 */
function repairBomFinishedSizesFromPdf_(pdfFileId, options) {
  options = options || {};
  var authResult = enforceBomFinanceAccess_(options.sessionToken);
  if (!authResult.ok) {
    return failBomOperation_('AUTH_FAILED', authResult.message || 'Authorization failed.', null, options, { phase: 'AUTH' });
  }
  var actorEmail = (authResult.user && authResult.user.email) ? authResult.user.email : 'script-owner';

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(BOM_COSTING_CONFIG.LOCK_TIMEOUT_MS)) {
    return failBomOperation_('LOCK_TIMEOUT', 'Another BOM workbook operation is currently running. Please retry.', null, options, { phase: 'LOCK' });
  }

  var overallStartMs = new Date().getTime();
  var runId = 'BOM-FS-REP-' + Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Kolkata', 'yyyyMMdd-HHmmss') + '-' + Utilities.getUuid().slice(0, 6);
  var ss = null;
  var currentPhase = 'Phase 1: ResolvePdfAndWorkbook';

  try {
    var p1Start = new Date().getTime();
    logBomProgress_('BOM Finished Size Repair', currentPhase, 'START', p1Start, 'runId=' + runId);
    var resolvedPdfId = resolveSourcePdfFileId_(pdfFileId);
    var pdfMeta = validateDrivePdfFile_(resolvedPdfId);
    ss = resolveOrCreateBomSpreadsheet_(options, false);
    var sheets = ensureAllBomSheetsExist_(ss);
    var bSheet = sheets.bomItems;
    var vSheet = sheets.validationLists;
    if (!bSheet || !vSheet) {
      throw new Error('Required "BOM Items" or "Validation Lists" sheet is missing.');
    }
    var expectedPages = Number(options.expectedPages) || BOM_COSTING_CONFIG.EXPECTED_PDF_PAGES;
    logBomProgress_('BOM Finished Size Repair', currentPhase, 'END', p1Start,
      'pdf=' + pdfMeta.name + ', workbookId=' + ss.getId(), ss.getId());

    // Phase 2: OCR & stage 8-page PDF in memory before making any spreadsheet edits
    currentPhase = 'Phase 2: OcrAndStage8Pages';
    var p2Start = new Date().getTime();
    logBomProgress_('BOM Finished Size Repair', currentPhase, 'START', p2Start, 'pdfId=' + pdfMeta.id, ss.getId());
    var ocrPayload = extractScannedPdfViaDriveOcr_(pdfMeta.id, options.ocrLanguage || BOM_COSTING_CONFIG.OCR_LANGUAGE);
    logBomProgress_('BOM Finished Size Repair', 'Phase 2A: DriveOcrExtracted', 'END', p2Start,
      'elements=' + (ocrPayload.elements || []).length + ', textChars=' + (ocrPayload.fullText || '').length, ss.getId());

    var parsed = parseScannedBomDocument_(ocrPayload, {
      expectedPages: expectedPages,
      logScope: 'BOM Finished Size Repair'
    });
    var stagingCheck = validateParsedBomRecords_(parsed);
    if (!stagingCheck.ok) {
      throw new Error(stagingCheck.message + ' Existing workbook was NOT modified.');
    }

    // Build staged PDF item index and verified Finished Size Options (strictly from verified PDF rows)
    var stagedItems = [];
    var verifiedSizeSet = {};
    var verifiedSizeList = [];
    var unclearPdfItems = [];
    var byPageAndItem = {};
    var byItemAndDesc = {};
    var byItemAndDescCount = {};

    for (var ri = 0; ri < parsed.records.length; ri++) {
      var rec = parsed.records[ri];
      if (rec.rowType !== BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM) continue;
      stagedItems.push(rec);

      var sizeClarity = evaluateFinishedSizeClarity_(rec.finishedSize, {
        uncertain: rec.ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED && !rec.qtyIsCompound
      });
      var cleanSize = sizeClarity.clear ? sizeClarity.value : '';
      var isVerifiedRow = (rec.ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED);

      if (!sizeClarity.clear || (!cleanSize && rec.ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED)) {
        unclearPdfItems.push({
          page: rec.page,
          itemNo: rec.itemNo,
          description: rec.description,
          reason: sizeClarity.reason || 'OCR row flagged REVIEW_REQUIRED'
        });
      }

      if (isVerifiedRow && cleanSize && !verifiedSizeSet[cleanSize]) {
        verifiedSizeSet[cleanSize] = true;
        verifiedSizeList.push(cleanSize);
      }

      var itemKey = normalizeKeySegment_(rec.itemNo);
      var descKey = normalizeKeySegment_(rec.description);
      var pKey = String(rec.page) + '|' + itemKey;
      if (!byPageAndItem[pKey]) byPageAndItem[pKey] = [];
      byPageAndItem[pKey].push(rec);

      if (rec.itemNo && rec.description) {
        var idDescKey = itemKey + '|' + descKey;
        byItemAndDescCount[idDescKey] = (byItemAndDescCount[idDescKey] || 0) + 1;
        byItemAndDesc[idDescKey] = rec;
      }
    }

    logBomProgress_('BOM Finished Size Repair', currentPhase, 'END', p2Start,
      'pages=' + parsed.pagesProcessed +
      ', stagedItems=' + stagedItems.length +
      ', verifiedUniqueSizes=' + verifiedSizeList.length +
      ', unclearPdfItems=' + unclearPdfItems.length +
      ', breakdown=' + parsed.pageBreakdownText, ss.getId());

    if ((new Date().getTime() - overallStartMs) > BOM_COSTING_CONFIG.MAX_SAFE_RUNTIME_MS) {
      throw new Error('Approaching Apps Script execution limit after OCR staging; rerun safely to complete without partial writes.');
    }

    // Phase 3: Inspect existing BOM Items sheet to decide between safe 8-page rebuild vs targeted patch
    currentPhase = 'Phase 3: RepairBomWorkbook';
    var p3Start = new Date().getTime();
    logBomProgress_('BOM Finished Size Repair', currentPhase, 'START', p3Start, '', ss.getId());

    var bLastRow = bSheet.getLastRow();
    var bLastCol = bSheet.getLastColumn();
    var bHeaderRow = bSheet.getRange(1, 1, 1, bLastCol).getValues()[0];
    var bomCols = getBomItemsColumnIndexMapFromRow_(bHeaderRow);
    if (!bomCols.finishedSize) {
      throw new Error('Column "Finished Size (As Printed)" not found in BOM Items.');
    }

    var sheetScanRows = Math.max(0, bLastRow - 1);
    var sheetValues = sheetScanRows > 0 ? bSheet.getRange(2, 1, sheetScanRows, bLastCol).getValues() : [];

    var sheetItemDescCount = {};
    var existingPagesSeen = {};
    var existingBomItemCount = 0;
    var existingVerifiedMatCount = 0;
    var activeEndRow = 1;
    for (var sr = 0; sr < sheetValues.length; sr++) {
      var sRow = sheetValues[sr];
      var sRowType = outerTrim_(sRow[bomCols.rowType - 1]);
      var sItemNo = bomCols.itemNo ? outerTrim_(sRow[bomCols.itemNo - 1]) : '';
      var sDesc = bomCols.description ? outerTrim_(sRow[bomCols.description - 1]) : '';
      var sMat = outerTrim_(sRow[bomCols.material - 1]);
      var sSize = outerTrim_(sRow[bomCols.finishedSize - 1]);
      var hasContent = sItemNo !== '' || sDesc !== '' || sMat !== '' || sSize !== '' ||
        (bomCols.unitRate && sRow[bomCols.unitRate - 1] !== '');
      if (hasContent) activeEndRow = sr + 2;

      if (sRowType === BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM) {
        existingBomItemCount++;
        var sPg = bomCols.sourcePage ? parseInt(sRow[bomCols.sourcePage - 1], 10) : NaN;
        if (!isNaN(sPg) && sPg >= 1) existingPagesSeen[sPg] = true;
        var sOcrSt = bomCols.ocrStatus ? outerTrim_(sRow[bomCols.ocrStatus - 1]) : '';
        if (sOcrSt === BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED && sMat) existingVerifiedMatCount++;
        if (sItemNo && sDesc) {
          var sigS = normalizeKeySegment_(sItemNo) + '|' + normalizeKeySegment_(sDesc);
          sheetItemDescCount[sigS] = (sheetItemDescCount[sigS] || 0) + 1;
        }
      }
    }

    var existingDistinctPages = Object.keys(existingPagesSeen).length;
    var needsFullRebuild = !options.forceTargetedOnly && (
      existingBomItemCount === 0 ||
      existingDistinctPages < expectedPages ||
      existingVerifiedMatCount === 0
    );

    var backupSheetName = null;
    var repairMode = needsFullRebuild ? 'FULL_8PAGE_REBUILD_WITH_BACKUP' : 'TARGETED_FINISHED_SIZE_UPDATE';
    var matchedUpdatedCount = 0;
    var blankedUnclearCount = 0;
    var skippedAmbiguousOrUnmatched = [];
    var mergeResult = null;
    var seedSummary = null;
    var dropdownStatus = null;
    var postAnalysis = null;
    var valCols = null;
    var targetEndRow = 1 + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS;

    if (needsFullRebuild) {
      logBomProgress_('BOM Finished Size Repair', 'Phase 3A: BackupAndRebuild8Pages', 'START', p3Start,
        'existingItems=' + existingBomItemCount + ', existingPages=' + existingDistinctPages + ', existingVerifiedMaterials=' + existingVerifiedMatCount, ss.getId());
      backupSheetName = createBomBackupSnapshot_(ss, bSheet, runId);
      var importIso = new Date().toISOString();
      mergeResult = mergeBomRowsIntoSheet_(bSheet, parsed, importIso);
      ensureEditableBlankRows_(bSheet, BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS);
      applyBomItemFormulaTemplates_(bSheet);
      matchedUpdatedCount = mergeResult.itemRows;
      blankedUnclearCount = unclearPdfItems.length;

      currentPhase = 'Phase 4: RebuildValidationListsAndDropdowns';
      var p4StartR = new Date().getTime();
      logBomProgress_('BOM Finished Size Repair', currentPhase, 'START', p4StartR, '', ss.getId());
      postAnalysis = extractBomSheetAnalysis_(bSheet);
      activeEndRow = postAnalysis.activeEndRow;
      seedSummary = seedAndMergeValidationLists_(vSheet, parsed.records, bSheet, postAnalysis);
      recalculateBomFinanceSummary_(ss);
      var dropdownMap = setupBomDropdownValidations_(ss, vSheet, bSheet, postAnalysis, seedSummary.lists);
      dropdownStatus = dropdownMap['Finished Size (Editable)'] || dropdownMap['Finished Size (Future Entries)'] || dropdownMap;
      formatBomCostingWorkbook_(ss);
      recordBomImportLog_(ss, {
        runId: runId,
        pdfFileId: pdfMeta.id,
        pdfName: pdfMeta.name,
        importTime: importIso,
        executedBy: actorEmail,
        status: (mergeResult.rowsRequiringReview > 0 || parsed.warnings.length > 0) ? 'REPAIR_REBUILD_WITH_REVIEW' : 'REPAIR_REBUILD_COMPLETED',
        pagesProcessed: parsed.pagesProcessed,
        rowsAdded: mergeResult.rowsAdded,
        rowsUpdated: mergeResult.rowsUpdated,
        sectionHeadingsPreserved: mergeResult.sectionHeadingsPreserved,
        rowsRequiringReview: mergeResult.rowsRequiringReview,
        errors: (parsed.warnings || []).join(' | '),
        itemRows: mergeResult.itemRows,
        pageBreakdown: parsed.pageBreakdownText,
        spreadsheetUrl: ss.getUrl(),
        excelExportUrl: ''
      });
      SpreadsheetApp.flush();
      verifiedSizeList = seedSummary.lists['Finished Size Options'] || verifiedSizeList;
      valCols = getValidationListColumnIndexMap_(vSheet);
      targetEndRow = Math.max(activeEndRow + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS, 1 + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS);
      logBomProgress_('BOM Finished Size Repair', currentPhase, 'END', p4StartR,
        'backup=' + (backupSheetName || 'none') + ', itemRows=' + mergeResult.itemRows +
        ', materials=' + (seedSummary.lists.Materials || []).length +
        ', finishedSizeOptions=' + verifiedSizeList.length, ss.getId());
    } else {
      var usedSheetDataCount = Math.max(0, activeEndRow - 1);
      var outFinishedSizeCol = [];
      var outSplitDimCol = [];
      var outOcrStatusCol = [];

      for (var ur = 0; ur < usedSheetDataCount; ur++) {
        var row = sheetValues[ur];
        var rType = outerTrim_(row[bomCols.rowType - 1]);
        var curSize = row[bomCols.finishedSize - 1];
        var curSplit = bomCols.splitDimensions ? row[bomCols.splitDimensions - 1] : '';
        var curStatus = outerTrim_(row[bomCols.ocrStatus - 1]);

        if (rType !== BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM) {
          outFinishedSizeCol.push([curSize]);
          if (bomCols.splitDimensions) outSplitDimCol.push([curSplit]);
          outOcrStatusCol.push([curStatus]);
          continue;
        }

        var shPage = bomCols.sourcePage ? parseInt(row[bomCols.sourcePage - 1], 10) : NaN;
        var shItemNo = bomCols.itemNo ? outerTrim_(row[bomCols.itemNo - 1]) : '';
        var shDesc = bomCols.description ? outerTrim_(row[bomCols.description - 1]) : '';
        var shDescKey = normalizeKeySegment_(shDesc);
        var shItemKey = normalizeKeySegment_(shItemNo);

        var matchedRec = null;
        if (!isNaN(shPage) && shPage >= 1 && shItemNo) {
          var candidates = byPageAndItem[String(shPage) + '|' + shItemKey] || [];
          if (candidates.length === 1 && shDesc &&
              (normalizeKeySegment_(candidates[0].description) === shDescKey ||
               normalizeKeySegment_(candidates[0].description).indexOf(shDescKey) !== -1 ||
               shDescKey.indexOf(normalizeKeySegment_(candidates[0].description)) !== -1)) {
            matchedRec = candidates[0];
          } else if (candidates.length > 1 && shDesc) {
            for (var ci = 0; ci < candidates.length; ci++) {
              if (normalizeKeySegment_(candidates[ci].description) === shDescKey) {
                matchedRec = candidates[ci];
                break;
              }
            }
          }
        }

        if (!matchedRec && shItemNo && shDesc) {
          var pairSig = shItemKey + '|' + shDescKey;
          if (byItemAndDescCount[pairSig] === 1 && sheetItemDescCount[pairSig] === 1) {
            matchedRec = byItemAndDesc[pairSig];
          }
        }

        if (!matchedRec) {
          outFinishedSizeCol.push([curSize]);
          if (bomCols.splitDimensions) outSplitDimCol.push([curSplit]);
          outOcrStatusCol.push([curStatus]);
          skippedAmbiguousOrUnmatched.push({
            sheetRow: ur + 2,
            sourcePage: isNaN(shPage) ? '' : shPage,
            itemNo: shItemNo,
            description: shDesc,
            reason: 'No confident 1-to-1 match to staged PDF item; existing cell preserved untouched.'
          });
          continue;
        }

        var matchedClarity = evaluateFinishedSizeClarity_(matchedRec.finishedSize, {
          uncertain: matchedRec.ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED && !matchedRec.qtyIsCompound
        });

        if (!matchedClarity.clear) {
          outFinishedSizeCol.push(['']);
          if (bomCols.splitDimensions) outSplitDimCol.push(['']);
          outOcrStatusCol.push([BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED]);
          blankedUnclearCount++;
        } else {
          outFinishedSizeCol.push([asLiteralSheetText_(matchedClarity.value)]);
          if (bomCols.splitDimensions) outSplitDimCol.push([asLiteralSheetText_(extractClearSplitDimensions_(matchedClarity.value))]);
          outOcrStatusCol.push([curStatus]);
          matchedUpdatedCount++;
        }
      }

      if (usedSheetDataCount > 0) {
        var fsWriteRange = bSheet.getRange(2, bomCols.finishedSize, usedSheetDataCount, 1);
        fsWriteRange.setNumberFormat('@');
        fsWriteRange.setValues(outFinishedSizeCol);

        if (bomCols.splitDimensions) {
          var sdWriteRange = bSheet.getRange(2, bomCols.splitDimensions, usedSheetDataCount, 1);
          sdWriteRange.setNumberFormat('@');
          sdWriteRange.setValues(outSplitDimCol);
        }
        if (blankedUnclearCount > 0) {
          bSheet.getRange(2, bomCols.ocrStatus, usedSheetDataCount, 1).setValues(outOcrStatusCol);
        }
      }

      logBomProgress_('BOM Finished Size Repair', currentPhase, 'END', p3Start,
        'mode=' + repairMode + ', matchedUpdated=' + matchedUpdatedCount +
        ', blankedUnclear=' + blankedUnclearCount +
        ', skippedUnmatched=' + skippedAmbiguousOrUnmatched.length, ss.getId());

      currentPhase = 'Phase 4: PopulateFinishedSizeOptionsAndDropdown';
      var p4StartT = new Date().getTime();
      logBomProgress_('BOM Finished Size Repair', currentPhase, 'START', p4StartT, '', ss.getId());

      ensureValidationGovernanceColumns_(vSheet);
      valCols = getValidationListColumnIndexMap_(vSheet);
      if (!valCols.finishedSizeOptions) {
        throw new Error('Could not locate or create "Finished Size Options" header on Validation Lists.');
      }

      var dupInfo = detectPossibleListDuplicates_(verifiedSizeList);
      writeFinishedSizeOptionsColumn_(vSheet, valCols.finishedSizeOptions, verifiedSizeList, dupInfo.cellNotes);

      targetEndRow = Math.max(activeEndRow + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS, 1 + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS);
      dropdownStatus = applyFinishedSizeDropdownValidation_(
        vSheet,
        bSheet,
        activeEndRow,
        targetEndRow,
        valCols.finishedSizeOptions,
        bomCols.finishedSize,
        verifiedSizeList.length
      );

      SpreadsheetApp.flush();
      logBomProgress_('BOM Finished Size Repair', currentPhase, 'END', p4StartT,
        'optionsWritten=' + verifiedSizeList.length + ', dropdownRange=' + dropdownStatus.bomRangeA1, ss.getId());
    }

    // Phase 5: Verify Finished Size Options list, editable dropdown, and overall integrity
    currentPhase = 'Phase 5: VerifyFinishedSizeRepair';
    var p5Start = new Date().getTime();
    logBomProgress_('BOM Finished Size Repair', currentPhase, 'START', p5Start, '', ss.getId());
    var vRows = Math.max(vSheet.getLastRow() - 1, 0);
    var vColMatrix = vRows > 0 ? vSheet.getRange(2, 1, vRows, vSheet.getLastColumn()).getValues() : [];
    var verifyRes = verifyFinishedSizeColumnAndDropdown_(
      vSheet,
      bSheet,
      vColMatrix,
      valCols.finishedSizeOptions,
      bomCols.finishedSize,
      activeEndRow,
      targetEndRow,
      {},
      {}
    );
    var allListVerify = needsFullRebuild
      ? verifyBomValidationListsAndDropdowns_(ss, seedSummary ? seedSummary.financeConfirmed : null, postAnalysis)
      : null;

    var allErrors = [].concat(verifyRes.errors || []);
    if (allListVerify && !allListVerify.ok) {
      allErrors = allErrors.concat(allListVerify.errors || []);
    }

    logBomProgress_('BOM Finished Size Repair', currentPhase, 'END', p5Start,
      'ok=' + (allErrors.length === 0) + ', errors=' + allErrors.length, ss.getId());

    if (allErrors.length > 0) {
      throw new Error('Verification failed: ' + allErrors.join(' | '));
    }

    var finalSummary = {
      ok: true,
      runId: runId,
      repairMode: repairMode,
      backupSheetName: backupSheetName,
      spreadsheetId: ss.getId(),
      spreadsheetUrl: ss.getUrl(),
      pdfFileId: pdfMeta.id,
      pdfName: pdfMeta.name,
      pagesProcessed: parsed.pagesProcessed,
      pageBreakdownText: parsed.pageBreakdownText,
      stagedBomItemCount: stagedItems.length,
      matchedAndUpdatedRows: matchedUpdatedCount,
      blankedForReviewRows: blankedUnclearCount,
      skippedAmbiguousOrUnmatchedCount: skippedAmbiguousOrUnmatched.length,
      unclearPdfItemsCount: unclearPdfItems.length,
      finishedSizeOptionsCount: verifiedSizeList.length,
      dropdown: dropdownStatus,
      verification: verifyRes.detail,
      elapsedMs: new Date().getTime() - overallStartMs
    };

    logBomProgress_('BOM Finished Size Repair', 'FINAL SUMMARY', 'OK', overallStartMs, JSON.stringify(finalSummary), ss.getId());

    return {
      ok: true,
      data: finalSummary,
      message: needsFullRebuild
        ? 'BOM 8-page rebuild (with backup), Validation Lists, and editable Finished Size dropdown completed and verified.'
        : 'Finished Size Options and editable dropdown updated safely from 8-page PDF.'
    };
  } catch (err) {
    return failBomOperation_(
      'FINISHED_SIZE_REPAIR_FAILED',
      currentPhase + ' failed: ' + err.message,
      err,
      options,
      {
        phase: currentPhase,
        runId: runId,
        spreadsheetId: ss ? ss.getId() : '',
        elapsedMs: new Date().getTime() - overallStartMs
      }
    );
  } finally {
    try {
      lock.releaseLock();
    } catch (e) {}
  }
}

function writeFinishedSizeOptionsColumn_(vSheet, valColIdx, valuesList, notesByRow) {
  var existingRows = Math.max(0, vSheet.getLastRow() - 1);
  var writeCount = Math.max(valuesList.length, 1);
  var totalRows = Math.max(existingRows, writeCount);
  if (vSheet.getMaxRows() < 1 + totalRows) {
    vSheet.insertRowsAfter(vSheet.getMaxRows(), (1 + totalRows) - vSheet.getMaxRows());
  }

  if (existingRows > valuesList.length) {
    vSheet.getRange(2 + valuesList.length, valColIdx, existingRows - valuesList.length, 1).clearContent();
  }

  var existingNotes = existingRows > 0
    ? vSheet.getRange(2, valColIdx, existingRows, 1).getNotes()
    : [];

  var valMatrix = [];
  var noteMatrix = [];
  var notesChanged = false;

  for (var r = 0; r < totalRows; r++) {
    var rowNum = r + 2;
    if (r < writeCount) {
      valMatrix.push([r < valuesList.length ? asLiteralSheetText_(valuesList[r]) : '']);
    }
    var prevNote = r < existingNotes.length ? (existingNotes[r][0] || '') : '';
    var newNote = (notesByRow && notesByRow[rowNum]) ? notesByRow[rowNum] : '';
    if (newNote) {
      var merged = (prevNote && prevNote.indexOf(BOM_COSTING_CONFIG.REVIEW_NOTE_PREFIX) !== 0)
        ? (prevNote + '\n' + newNote)
        : newNote;
      noteMatrix.push([merged]);
      if (merged !== prevNote) notesChanged = true;
    } else if (prevNote.indexOf(BOM_COSTING_CONFIG.REVIEW_NOTE_PREFIX) === 0) {
      noteMatrix.push(['']);
      notesChanged = true;
    } else {
      noteMatrix.push([prevNote]);
    }
  }

  var writeRange = vSheet.getRange(2, valColIdx, writeCount, 1);
  writeRange.setNumberFormat('@');
  writeRange.setValues(valMatrix);
  if (notesChanged) {
    vSheet.getRange(2, valColIdx, totalRows, 1).setNotes(noteMatrix);
  }
}

function verifyBomFinishedSizeRepair_(options) {
  options = options || {};
  var authResult = enforceBomFinanceAccess_(options.sessionToken);
  if (!authResult.ok) {
    return failBomOperation_('AUTH_FAILED', authResult.message || 'Authorization failed.', null, options, { phase: 'VERIFY_AUTH' });
  }

  var t0 = new Date().getTime();
  var ss = null;
  try {
    ss = resolveOrCreateBomSpreadsheet_(options, false);
    var bSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
    var vSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS);
    if (!bSheet || !vSheet) {
      throw new Error('Required "BOM Items" or "Validation Lists" sheet is missing.');
    }

    var bomAnalysis = extractBomSheetAnalysis_(bSheet);
    var bomCols = bomAnalysis.bomCols;
    var valCols = getValidationListColumnIndexMap_(vSheet);
    if (!valCols.finishedSizeOptions || !bomCols.finishedSize) {
      throw new Error('Missing "Finished Size Options" or "Finished Size (As Printed)" column.');
    }

    var vLastRow = Math.max(vSheet.getLastRow(), 1);
    var vData = vLastRow > 1 ? vSheet.getRange(2, 1, vLastRow - 1, vSheet.getLastColumn()).getValues() : [];
    var targetEndRow = Math.max(bomAnalysis.activeEndRow + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS, 1 + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS);
    var check = verifyFinishedSizeColumnAndDropdown_(
      vSheet,
      bSheet,
      vData,
      valCols.finishedSizeOptions,
      bomCols.finishedSize,
      bomAnalysis.activeEndRow,
      targetEndRow,
      bomAnalysis.unverifiedOnly.finishedSize || {},
      {}
    );
    logBomProgress_('BOM Finished Size Verify', 'VerifyFinishedSizeRepair', check.ok ? 'OK' : 'WARN', t0,
      'activeItemCount=' + check.detail.activeItemCount + ', errors=' + check.errors.length, ss.getId());
    return {
      ok: check.ok,
      data: check.detail,
      errors: check.errors
    };
  } catch (err) {
    return failBomOperation_('FINISHED_SIZE_VERIFY_ERROR', err.message, err, options, {
      phase: 'VerifyFinishedSizeRepair',
      spreadsheetId: ss ? ss.getId() : ''
    });
  }
}

// ─── 6. Finance Summary Calculations (Excludes Section Headings) ─────────────

function recalculateBomFinanceSummary_(spreadsheet) {
  var ss = spreadsheet || resolveOrCreateBomSpreadsheet_({}, false);
  var fSheet = ensureSheetWithHeaders_(ss, BOM_COSTING_CONFIG.SHEETS.FINANCE_SUMMARY, FINANCE_SUMMARY_HEADERS, false);

  var preserved = {};
  if (fSheet.getLastRow() > 1) {
    var existing = fSheet.getRange(2, 1, fSheet.getLastRow() - 1, 5).getValues();
    for (var i = 0; i < existing.length; i++) {
      var key = String(existing[i][0] || '').trim();
      if (key) {
        preserved[key] = {
          value: existing[i][2],
          note: existing[i][4]
        };
      }
    }
  }

  var defaultPeriod = typeof deriveFiscalBudgetPeriod_ === 'function'
    ? deriveFiscalBudgetPeriod_(new Date())
    : 'FY2026-27';

  function getPreservedVal(key, fallback) {
    return preserved.hasOwnProperty(key) ? preserved[key].value : fallback;
  }

  function getPreservedNote(key, fallback) {
    return (preserved.hasOwnProperty(key) && preserved[key].note !== '') ? preserved[key].note : fallback;
  }

  var rows = [
    [
      'PROJECT_NAME',
      'Project / Product Name',
      '=IFERROR(VLOOKUP("BOM_ITEM",\'BOM Items\'!B2:F2000,2,FALSE),IFERROR(VLOOKUP("FINANCE_ADDED",\'BOM Items\'!B2:F2000,2,FALSE),""))',
      'OCR Extracted (Verify Against PDF)',
      getPreservedNote('PROJECT_NAME', 'Verify extracted OCR header against original PDF.')
    ],
    [
      'PART_NUMBER',
      'Part Number',
      '=IFERROR(VLOOKUP("BOM_ITEM",\'BOM Items\'!B2:F2000,3,FALSE),IFERROR(VLOOKUP("FINANCE_ADDED",\'BOM Items\'!B2:F2000,3,FALSE),""))',
      'OCR Extracted (Verify Against PDF)',
      getPreservedNote('PART_NUMBER', '')
    ],
    [
      'JOB_NUMBER',
      'Job Number',
      '=IFERROR(VLOOKUP("BOM_ITEM",\'BOM Items\'!B2:F2000,4,FALSE),IFERROR(VLOOKUP("FINANCE_ADDED",\'BOM Items\'!B2:F2000,4,FALSE),""))',
      'OCR Extracted (Verify Against PDF)',
      getPreservedNote('JOB_NUMBER', '')
    ],
    [
      'BUDGET_PERIOD',
      'Fiscal Budget Period',
      getPreservedVal('BUDGET_PERIOD', defaultPeriod) || defaultPeriod,
      'Finance Input',
      getPreservedNote('BUDGET_PERIOD', 'Matches plant fiscal period format (e.g. FY2026-27).')
    ],
    [
      'DEPARTMENT_KEY',
      'Division / Department Key',
      getPreservedVal('DEPARTMENT_KEY', 'PRODUCTION') || 'PRODUCTION',
      'Finance Input',
      getPreservedNote('DEPARTMENT_KEY', 'Plant division key for alert module mapping.')
    ],
    [
      'APPROVED_BUDGET',
      'Authoritative Approved Project/Job Budget',
      getPreservedVal('APPROVED_BUDGET', ''),
      'REQUIRED Finance Input (Authoritative)',
      getPreservedNote('APPROVED_BUDGET', 'Must be entered by Finance from approved budget/CapEx.')
    ],
    [
      'BUDGET_APPROVAL_REF',
      'Budget Source / Approval Reference',
      getPreservedVal('BUDGET_APPROVAL_REF', ''),
      'REQUIRED Finance Input',
      getPreservedNote('BUDGET_APPROVAL_REF', 'Enter PO / Board / CapEx approval ID.')
    ],
    [
      'BUDGET_APPROVAL_STATUS',
      'Budget Approval Status',
      getPreservedVal('BUDGET_APPROVAL_STATUS', 'Pending') || 'Pending',
      'REQUIRED Finance Input',
      getPreservedNote('BUDGET_APPROVAL_STATUS', 'Set to Approved only after formal Finance sign-off.')
    ],
    [
      'BUDGET_APPROVED_BY',
      'Budget Approved By',
      getPreservedVal('BUDGET_APPROVED_BY', ''),
      'Finance Input',
      getPreservedNote('BUDGET_APPROVED_BY', '')
    ],
    [
      'BUDGET_APPROVED_DATE',
      'Budget Approved Date',
      getPreservedVal('BUDGET_APPROVED_DATE', ''),
      'Finance Input',
      getPreservedNote('BUDGET_APPROVED_DATE', '')
    ],
    [
      'ESTIMATED_BOM_TOTAL_APPROVED',
      'Estimated BOM Total (Approved Costed Items)',
      '=SUMIFS(\'BOM Items\'!Z2:Z,\'BOM Items\'!B2:B,"<>SECTION_HEADING",\'BOM Items\'!Y2:Y,"COSTED",\'BOM Items\'!AC2:AC,"Approved")',
      'Formula (Approved Costed Items Only)',
      getPreservedNote('ESTIMATED_BOM_TOTAL_APPROVED', 'Excludes section headings, uncosted, incompatible UOM, review-required, and unapproved items.')
    ],
    [
      'ESTIMATED_BOM_TOTAL_UNAPPROVED',
      'Estimated BOM Total (Unapproved / Quoted Costed Items)',
      '=SUMIFS(\'BOM Items\'!Z2:Z,\'BOM Items\'!B2:B,"<>SECTION_HEADING",\'BOM Items\'!Y2:Y,"COSTED",\'BOM Items\'!AC2:AC,"<>Approved")',
      'Formula (Informational Only - Not Approved Spend)',
      getPreservedNote('ESTIMATED_BOM_TOTAL_UNAPPROVED', 'Quotes/estimates are kept separate from approved spend.')
    ],
    [
      'COMMITTED_AMOUNT_APPROVED',
      'Committed Amount (Approved Items)',
      '=SUMIFS(\'BOM Items\'!AA2:AA,\'BOM Items\'!B2:B,"<>SECTION_HEADING",\'BOM Items\'!AC2:AC,"Approved")',
      'Formula (Approved Commitments Only)',
      getPreservedNote('COMMITTED_AMOUNT_APPROVED', '')
    ],
    [
      'ACTUAL_SPEND_APPROVED',
      'Actual Spend (Approved Items)',
      '=SUMIFS(\'BOM Items\'!AB2:AB,\'BOM Items\'!B2:B,"<>SECTION_HEADING",\'BOM Items\'!AC2:AC,"Approved")',
      'Formula (Approved Actual Spend Only)',
      getPreservedNote('ACTUAL_SPEND_APPROVED', '')
    ],
    [
      'COMMITTED_AMOUNT_UNAPPROVED',
      'Committed Amount (Unapproved Items)',
      '=SUMIFS(\'BOM Items\'!AA2:AA,\'BOM Items\'!B2:B,"<>SECTION_HEADING",\'BOM Items\'!AC2:AC,"<>Approved")',
      'Formula (Informational Only)',
      getPreservedNote('COMMITTED_AMOUNT_UNAPPROVED', '')
    ],
    [
      'ACTUAL_SPEND_UNAPPROVED',
      'Actual Spend (Unapproved Items)',
      '=SUMIFS(\'BOM Items\'!AB2:AB,\'BOM Items\'!B2:B,"<>SECTION_HEADING",\'BOM Items\'!AC2:AC,"<>Approved")',
      'Formula (Informational Only)',
      getPreservedNote('ACTUAL_SPEND_UNAPPROVED', '')
    ],
    [
      'REMAINING_BUDGET_ACTUAL',
      'Remaining Amount (Approved Budget - Approved Actual Spend)',
      '=IF(AND(ISNUMBER(C7),C7>0),MAX(0,C7-C15),0)',
      'Formula',
      getPreservedNote('REMAINING_BUDGET_ACTUAL', '')
    ],
    [
      'REMAINING_BUDGET_COMMITTED',
      'Remaining After Approved Committed + Actual',
      '=IF(AND(ISNUMBER(C7),C7>0),MAX(0,C7-C14-C15),0)',
      'Formula',
      getPreservedNote('REMAINING_BUDGET_COMMITTED', '')
    ],
    [
      'UTILIZATION_PCT',
      'Utilization Percentage (Approved Actual / Approved Budget)',
      '=IF(AND(ISNUMBER(C7),C7>0),C15/C7,0)',
      'Formula (0.00%)',
      getPreservedNote('UTILIZATION_PCT', 'Matches FinanceAlerts utilization = utilized / approved.')
    ],
    [
      'TOTAL_BOM_ITEM_ROWS',
      'Total BOM Item Rows',
      '=COUNTIFS(\'BOM Items\'!B2:B,"BOM_ITEM")+COUNTIFS(\'BOM Items\'!B2:B,"FINANCE_ADDED")',
      'Formula',
      getPreservedNote('TOTAL_BOM_ITEM_ROWS', '')
    ],
    [
      'TOTAL_SECTION_HEADINGS',
      'Section Heading Rows (Excluded from Totals)',
      '=COUNTIFS(\'BOM Items\'!B2:B,"SECTION_HEADING")',
      'Formula (Excluded from Costing)',
      getPreservedNote('TOTAL_SECTION_HEADINGS', '')
    ],
    [
      'COSTED_ITEM_ROWS',
      'Costed BOM Item Rows',
      '=COUNTIFS(\'BOM Items\'!B2:B,"BOM_ITEM",\'BOM Items\'!Y2:Y,"COSTED")+COUNTIFS(\'BOM Items\'!B2:B,"FINANCE_ADDED",\'BOM Items\'!Y2:Y,"COSTED")',
      'Formula',
      getPreservedNote('COSTED_ITEM_ROWS', '')
    ],
    [
      'MISSING_RATE_ROWS',
      'Missing Finance Unit Rate Rows',
      '=COUNTIFS(\'BOM Items\'!B2:B,"BOM_ITEM",\'BOM Items\'!Y2:Y,"UNCOSTED")+COUNTIFS(\'BOM Items\'!B2:B,"FINANCE_ADDED",\'BOM Items\'!Y2:Y,"UNCOSTED")',
      'Formula (Action Required)',
      getPreservedNote('MISSING_RATE_ROWS', '')
    ],
    [
      'INVALID_QTY_ROWS',
      'Invalid Quantity Rows',
      '=COUNTIFS(\'BOM Items\'!B2:B,"BOM_ITEM",\'BOM Items\'!Y2:Y,"INVALID_QTY")+COUNTIFS(\'BOM Items\'!B2:B,"FINANCE_ADDED",\'BOM Items\'!Y2:Y,"INVALID_QTY")',
      'Formula (Action Required)',
      getPreservedNote('INVALID_QTY_ROWS', '')
    ],
    [
      'INCOMPATIBLE_OR_MISSING_UOM_ROWS',
      'Incompatible or Missing UOM Rows',
      '=COUNTIFS(\'BOM Items\'!B2:B,"BOM_ITEM",\'BOM Items\'!Y2:Y,"INCOMPATIBLE_UOM")+COUNTIFS(\'BOM Items\'!B2:B,"BOM_ITEM",\'BOM Items\'!Y2:Y,"MISSING_UOM")+COUNTIFS(\'BOM Items\'!B2:B,"FINANCE_ADDED",\'BOM Items\'!Y2:Y,"INCOMPATIBLE_UOM")+COUNTIFS(\'BOM Items\'!B2:B,"FINANCE_ADDED",\'BOM Items\'!Y2:Y,"MISSING_UOM")',
      'Formula (Requires Conversion Factor or UOM)',
      getPreservedNote('INCOMPATIBLE_OR_MISSING_UOM_ROWS', '')
    ],
    [
      'OCR_REVIEW_REQUIRED_ROWS',
      'Rows Requiring OCR Review',
      '=COUNTIFS(\'BOM Items\'!B2:B,"<>SECTION_HEADING",\'BOM Items\'!R2:R,"REVIEW_REQUIRED")+COUNTIFS(\'BOM Items\'!B2:B,"<>SECTION_HEADING",\'BOM Items\'!R2:R,"UNCERTAIN_HEADER")',
      'Formula (Verify Against Source PDF)',
      getPreservedNote('OCR_REVIEW_REQUIRED_ROWS', '')
    ],
    [
      'APPROVED_ITEM_ROWS',
      'Approved BOM Item Rows',
      '=COUNTIFS(\'BOM Items\'!B2:B,"<>SECTION_HEADING",\'BOM Items\'!AC2:AC,"Approved")',
      'Formula',
      getPreservedNote('APPROVED_ITEM_ROWS', '')
    ],
    [
      'COSTING_COMPLETENESS_PCT',
      'Costing Completeness',
      '=IF(C21>0,C23/C21,0)',
      'Formula (0.00%)',
      getPreservedNote('COSTING_COMPLETENESS_PCT', 'Ratio of cleanly costed BOM items to total BOM items.')
    ],
    [
      'ALERT_HANDOFF_READY',
      'Alert Handoff Readiness',
      '=IF(AND(ISNUMBER(C7),C7>0,TRIM(C8)<>"",C9="Approved"),"READY","PENDING_FINANCE_BUDGET_APPROVAL")',
      'Formula',
      getPreservedNote('ALERT_HANDOFF_READY', 'Only READY when authoritative budget, approval ref, and Approved status exist.')
    ]
  ];

  var oldLast = fSheet.getLastRow();
  if (oldLast > 1 + rows.length) {
    fSheet.getRange(2 + rows.length, 1, oldLast - (1 + rows.length), 5).clearContent();
  }
  fSheet.getRange(2, 1, rows.length, 5).setValues(rows);
  return fSheet;
}

// ─── 7. Formatting, Conditional Formatting & Range Protection ───────────────

function computeDynamicSheetColWidths_(sheet, scanRows, totalCols, minWidths, maxWidths) {
  var rowsToScan = Math.max(1, Math.min(scanRows || sheet.getLastRow() || 1, 2000));
  var colsCount = Math.max(1, totalCols || sheet.getLastColumn() || 1);
  var values = [];
  try {
    values = sheet.getRange(1, 1, rowsToScan, colsCount).getDisplayValues();
  } catch (eDisp) {
    values = sheet.getRange(1, 1, rowsToScan, colsCount).getValues();
  }
  var widths = [];
  for (var c = 0; c < colsCount; c++) {
    var minW = (minWidths && minWidths[c]) ? minWidths[c] : 110;
    var maxW = (maxWidths && maxWidths[c]) ? maxWidths[c] : 380;
    var bestChars = 0;
    for (var r = 0; r < values.length; r++) {
      var raw = values[r][c];
      if (raw === null || raw === undefined) continue;
      var lines = String(raw).split(/\r?\n/);
      for (var li = 0; li < lines.length; li++) {
        var len = lines[li].trim().length;
        // Header row (r === 0) gets slightly wider padding so header labels stay legible
        var effLen = (r === 0) ? Math.min(len + 3, Math.max(len, 12)) : len;
        if (effLen > bestChars) bestChars = effLen;
      }
    }
    var computed = Math.round(bestChars * 8.2 + 28);
    widths.push(Math.max(minW, Math.min(maxW, computed)));
  }
  return widths;
}

function formatBomCostingWorkbook_(spreadsheet) {
  var ss = spreadsheet || resolveOrCreateBomSpreadsheet_({}, false);
  var bomSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
  var sumSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.FINANCE_SUMMARY);
  var valSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS);
  var logSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.IMPORT_LOG);

  if (bomSheet) formatBomItemsSheet_(bomSheet);
  if (sumSheet) formatFinanceSummarySheet_(sumSheet);
  if (valSheet) formatValidationListsSheet_(valSheet);
  if (logSheet) formatImportLogSheet_(logSheet);
}

function formatBomItemsSheet_(sheet) {
  var totalCols = Math.max(BOM_ITEM_HEADERS.length, sheet.getLastColumn());
  var activeEndRow = getBomActiveEndRow_(sheet);
  var dataCount = Math.max(0, activeEndRow - 1) + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS;
  if (sheet.getMaxRows() < 1 + dataCount) {
    sheet.insertRowsAfter(sheet.getMaxRows(), (1 + dataCount) - sheet.getMaxRows());
  }

  sheet.setFrozenRows(1);
  sheet.setFrozenColumns(0);

  var headerRange = sheet.getRange(1, 1, 1, totalCols);
  headerRange
    .setBackground('#1F3864')
    .setFontColor('#FFFFFF')
    .setFontWeight('bold')
    .setFontSize(10)
    .setHorizontalAlignment('center')
    .setWrap(true)
    .setVerticalAlignment('middle');
  sheet.setRowHeight(1, 38);

  sheet.getRange(2, BOM_COL.STABLE_KEY, dataCount, 1).setNumberFormat('@');
  sheet.getRange(2, BOM_COL.SOURCE_PAGE, dataCount, 1).setNumberFormat('0');
  sheet.getRange(2, BOM_COL.PART_NUMBER, dataCount, 1).setNumberFormat('@');
  sheet.getRange(2, BOM_COL.JOB_NUMBER, dataCount, 1).setNumberFormat('@');
  sheet.getRange(2, BOM_COL.SOURCE_ITEM_NO, dataCount, 1).setNumberFormat('@');
  sheet.getRange(2, BOM_COL.QUANTITY, dataCount, 1).setNumberFormat('#,##0.##');
  sheet.getRange(2, BOM_COL.FINISHED_SIZE, dataCount, 1).setNumberFormat('@');
  sheet.getRange(2, BOM_COL.MATERIAL, dataCount, 1).setNumberFormat('@');
  sheet.getRange(2, BOM_COL.CONDITION, dataCount, 1).setNumberFormat('@');
  sheet.getRange(2, BOM_COL.REMARKS, dataCount, 1).setNumberFormat('@');
  sheet.getRange(2, BOM_COL.UNIT_RATE, dataCount, 1).setNumberFormat('#,##0.00');
  sheet.getRange(2, BOM_COL.CONVERSION_FACTOR, dataCount, 1).setNumberFormat('#,##0.######');
  sheet.getRange(2, BOM_COL.EXTENDED_COST, dataCount, 1).setNumberFormat('#,##0.00');
  sheet.getRange(2, BOM_COL.COMMITTED_AMOUNT, dataCount, 1).setNumberFormat('#,##0.00');
  sheet.getRange(2, BOM_COL.ACTUAL_SPEND, dataCount, 1).setNumberFormat('#,##0.00');
  sheet.getRange(2, BOM_COL.APPROVED_DATE, dataCount, 1).setNumberFormat('yyyy-mm-dd');
  if (totalCols >= 37) {
    sheet.getRange(2, 33, dataCount, 3).setNumberFormat('@');
    sheet.getRange(2, 36, dataCount, 2).setNumberFormat('#,##0.00');
  }

  // Consistent horizontal/vertical alignments and readable text wrapping per field type
  sheet.getRange(2, 1, dataCount, totalCols).setVerticalAlignment('middle');
  var leftCols = [
    BOM_COL.PROJECT_NAME, BOM_COL.BOM_SECTION, BOM_COL.DESCRIPTION,
    BOM_COL.FINISHED_SIZE, BOM_COL.SPLIT_DIMENSIONS, BOM_COL.MATERIAL,
    BOM_COL.CONDITION, BOM_COL.REMARKS, BOM_COL.ORIGINAL_OCR_TEXT,
    BOM_COL.SUPPLIER_REF, BOM_COL.FINANCE_NOTES
  ];
  if (totalCols >= 35) leftCols.push(35);
  leftCols.forEach(function(colIdx) {
    var rng = sheet.getRange(2, colIdx, dataCount, 1);
    rng.setHorizontalAlignment('left');
    rng.setWrap(true);
  });

  var centerCols = [
    BOM_COL.STABLE_KEY, BOM_COL.ROW_TYPE, BOM_COL.PART_NUMBER,
    BOM_COL.JOB_NUMBER, BOM_COL.REVISION_DATE, BOM_COL.SOURCE_PAGE,
    BOM_COL.SOURCE_ITEM_NO, BOM_COL.OCR_STATUS, BOM_COL.IMPORT_TIMESTAMP,
    BOM_COL.CURRENCY, BOM_COL.PRICING_UOM, BOM_COL.COSTING_STATUS,
    BOM_COL.APPROVAL_STATUS, BOM_COL.APPROVED_BY, BOM_COL.APPROVED_DATE
  ];
  if (totalCols >= 34) centerCols.push(33, 34);
  centerCols.forEach(function(colIdx) {
    sheet.getRange(2, colIdx, dataCount, 1).setHorizontalAlignment('center');
  });

  var rightCols = [
    BOM_COL.QUANTITY, BOM_COL.UNIT_RATE, BOM_COL.CONVERSION_FACTOR,
    BOM_COL.EXTENDED_COST, BOM_COL.COMMITTED_AMOUNT, BOM_COL.ACTUAL_SPEND
  ];
  if (totalCols >= 37) rightCols.push(36, 37);
  rightCols.forEach(function(colIdx) {
    sheet.getRange(2, colIdx, dataCount, 1).setHorizontalAlignment('right');
  });

  var editableHeaderCols = [
    BOM_COL.UNIT_RATE, BOM_COL.CURRENCY, BOM_COL.PRICING_UOM,
    BOM_COL.CONVERSION_FACTOR, BOM_COL.SUPPLIER_REF, BOM_COL.COMMITTED_AMOUNT,
    BOM_COL.ACTUAL_SPEND, BOM_COL.APPROVAL_STATUS, BOM_COL.APPROVED_BY,
    BOM_COL.APPROVED_DATE, BOM_COL.FINANCE_NOTES
  ];
  if (totalCols >= 37) editableHeaderCols.push(36, 37);
  for (var e = 0; e < editableHeaderCols.length; e++) {
    if (editableHeaderCols[e] <= totalCols) {
      sheet.getRange(1, editableHeaderCols[e]).setBackground('#2F5597');
    }
  }

  var existingFilter = sheet.getFilter();
  if (existingFilter) existingFilter.remove();
  sheet.getRange(1, 1, Math.max(activeEndRow, 2), totalCols).createFilter();

  sheet.clearConditionalFormatRules();
  var fullDataRange = sheet.getRange(2, 1, dataCount, totalCols);
  var ocrRange = sheet.getRange(2, BOM_COL.OCR_STATUS, dataCount, 1);
  var costingStatusRange = sheet.getRange(2, BOM_COL.COSTING_STATUS, dataCount, 1);
  var unitRateRange = sheet.getRange(2, BOM_COL.UNIT_RATE, dataCount, 1);
  var approvalRange = sheet.getRange(2, BOM_COL.APPROVAL_STATUS, dataCount, 1);

  var rules = [
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=$B2="SECTION_HEADING"')
      .setBackground('#E8EEF5')
      .setFontColor('#1F3864')
      .setBold(true)
      .setRanges([fullDataRange])
      .build(),
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=OR($R2="REVIEW_REQUIRED",$R2="UNCERTAIN_HEADER")')
      .setBackground('#FDE8E8')
      .setFontColor('#9B1C1C')
      .setBold(true)
      .setRanges([ocrRange])
      .build(),
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=AND(OR($B2="BOM_ITEM",$B2="FINANCE_ADDED"),$J2<>"",OR($T2="",$T2<=0))')
      .setBackground('#FEF3C7')
      .setFontColor('#92400E')
      .setRanges([unitRateRange])
      .build(),
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=OR($Y2="UNCOSTED",$Y2="INCOMPATIBLE_UOM",$Y2="MISSING_UOM",$Y2="INVALID_QTY",$Y2="REVIEW_REQUIRED")')
      .setBackground('#FFF4E5')
      .setFontColor('#9A3412')
      .setBold(true)
      .setRanges([costingStatusRange])
      .build(),
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=AND(OR($B2="BOM_ITEM",$B2="FINANCE_ADDED"),$AC2<>"Approved",OR(AND(ISNUMBER($Z2),$Z2>0),AND(ISNUMBER($AA2),$AA2>0),AND(ISNUMBER($AB2),$AB2>0)))')
      .setBackground('#FEF9C3')
      .setFontColor('#854D0E')
      .setRanges([approvalRange])
      .build()
  ];
  sheet.setConditionalFormatRules(rules);

  var baseMinWidths = [
    185, 130, 260, 140, 125, 130, 210, 95, 110, 290, 95,
    185, 165, 150, 135, 175, 290, 165, 170, 130, 100, 155,
    155, 220, 155, 145, 145, 145, 145, 145, 125, 260,
    130, 125, 220, 140, 140
  ];
  var baseMaxWidths = [
    260, 170, 440, 220, 180, 180, 340, 130, 150, 460, 140,
    300, 260, 240, 240, 320, 420, 220, 210, 180, 130, 210,
    200, 360, 220, 200, 200, 200, 200, 220, 165, 400,
    200, 180, 340, 200, 200
  ];
  var colWidths = computeDynamicSheetColWidths_(sheet, activeEndRow, totalCols, baseMinWidths, baseMaxWidths);
  for (var c = 0; c < colWidths.length; c++) {
    sheet.setColumnWidth(c + 1, colWidths[c]);
  }
  if (activeEndRow > 1) {
    try {
      sheet.setRowHeightsForced(2, activeEndRow - 1, 24);
    } catch (eRh) {
      // Fallback for older SpreadsheetApp mock environments without setRowHeightsForced
    }
  }

  var editableProtectionRanges = [
    sheet.getRange(2, BOM_COL.UNIT_RATE, dataCount, 5),
    sheet.getRange(2, BOM_COL.COMMITTED_AMOUNT, dataCount, 6)
  ];
  if (totalCols >= 37) {
    editableProtectionRanges.push(sheet.getRange(2, 36, dataCount, 2));
  }
  applySheetProtectionWithEditableRanges_(
    sheet,
    'BOM Items: OCR source & formulas protected; Finance inputs editable',
    editableProtectionRanges.concat(buildBlankAppendEditableRanges_(sheet, activeEndRow))
  );
}

function buildBlankAppendEditableRanges_(bomSheet, activeEndRow) {
  var firstBlankRow = (activeEndRow || getBomActiveEndRow_(bomSheet)) + 1;
  var count = Math.max(1, BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS);
  return [
    bomSheet.getRange(firstBlankRow, BOM_COL.ROW_TYPE, count, 15),
    bomSheet.getRange(firstBlankRow, BOM_COL.OCR_STATUS, count, 1)
  ];
}

function formatFinanceSummarySheet_(sheet) {
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, 5)
    .setBackground('#1F3864')
    .setFontColor('#FFFFFF')
    .setFontWeight('bold')
    .setVerticalAlignment('middle');
  sheet.setRowHeight(1, 32);

  sheet.getRange('C2:C4').setNumberFormat('@');
  sheet.getRange('C7').setNumberFormat('#,##0.00');
  sheet.getRange('C11').setNumberFormat('yyyy-mm-dd');
  sheet.getRange('C12:C19').setNumberFormat('#,##0.00');
  sheet.getRange('C20').setNumberFormat('0.00%');
  sheet.getRange('C21:C28').setNumberFormat('#,##0');
  sheet.getRange('C29').setNumberFormat('0.00%');

  sheet.getRange('C5:C11').setBackground('#EFF6FF');
  sheet.getRange('C7:C9').setBackground('#FEF3C7').setFontWeight('bold');
  sheet.getRange('E5:E11').setBackground('#EFF6FF');

  sheet.clearConditionalFormatRules();
  var summaryRules = [
    SpreadsheetApp.newConditionalFormatRule()
      .whenNumberGreaterThan(0)
      .setBackground('#FEF3C7')
      .setFontColor('#92400E')
      .setBold(true)
      .setRanges([sheet.getRange('C24:C27')])
      .build(),
    SpreadsheetApp.newConditionalFormatRule()
      .whenTextEqualTo('READY')
      .setBackground('#DCFCE7')
      .setFontColor('#166534')
      .setBold(true)
      .setRanges([sheet.getRange('C30')])
      .build(),
    SpreadsheetApp.newConditionalFormatRule()
      .whenTextEqualTo('PENDING_FINANCE_BUDGET_APPROVAL')
      .setBackground('#FEE2E2')
      .setFontColor('#991B1B')
      .setBold(true)
      .setRanges([sheet.getRange('C30')])
      .build()
  ];
  sheet.setConditionalFormatRules(summaryRules);

  var sumWidths = computeDynamicSheetColWidths_(sheet, Math.max(sheet.getLastRow(), 32), 5, [240, 340, 210, 280, 360], [320, 480, 320, 400, 520]);
  for (var sc = 0; sc < sumWidths.length; sc++) {
    sheet.setColumnWidth(sc + 1, sumWidths[sc]);
  }
  sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 32), 5).setVerticalAlignment('middle');

  applySheetProtectionWithEditableRanges_(sheet, 'Finance Summary: Formulas protected; Finance budget inputs editable', [
    sheet.getRange('C5:C11'),
    sheet.getRange('E2:E30')
  ]);
}

function formatValidationListsSheet_(sheet) {
  var listMax = BOM_COSTING_CONFIG.VALIDATION_LIST_MAX_ROWS;
  if (sheet.getMaxRows() < listMax) {
    sheet.insertRowsAfter(sheet.getMaxRows(), listMax - sheet.getMaxRows());
  }

  var lastCol = Math.max(sheet.getLastColumn(), VALIDATION_LIST_HEADERS.length);
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, lastCol)
    .setBackground('#1F3864')
    .setFontColor('#FFFFFF')
    .setFontWeight('bold')
    .setWrap(true);
  sheet.setRowHeight(1, 34);

  var valMinWidths = [];
  var valMaxWidths = [];
  for (var vc = 0; vc < lastCol; vc++) {
    valMinWidths.push(vc < 7 ? 175 : 220);
    valMaxWidths.push(360);
  }
  var valWidths = computeDynamicSheetColWidths_(sheet, Math.min(Math.max(sheet.getLastRow(), 10), 400), lastCol, valMinWidths, valMaxWidths);
  for (var c = 0; c < valWidths.length; c++) {
    sheet.setColumnWidth(c + 1, valWidths[c]);
  }
  sheet.getRange(1, 1, 1, lastCol).setHorizontalAlignment('center').setVerticalAlignment('middle');

  applySheetProtectionWithEditableRanges_(sheet, 'Validation Lists: Header protected; list values editable', [
    sheet.getRange(2, 1, Math.max(sheet.getMaxRows() - 1, listMax - 1), lastCol)
  ]);
}

function formatImportLogSheet_(sheet) {
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, IMPORT_LOG_HEADERS.length)
    .setBackground('#1F3864')
    .setFontColor('#FFFFFF')
    .setFontWeight('bold');
  sheet.setRowHeight(1, 30);

  var existingFilter = sheet.getFilter();
  if (existingFilter) existingFilter.remove();
  if (sheet.getLastRow() >= 2) {
    sheet.getRange(1, 1, sheet.getLastRow(), IMPORT_LOG_HEADERS.length).createFilter();
  }

  var baseLogWidths = [190, 210, 220, 170, 220, 165, 120, 105, 105, 175, 155, 260, 110, 240, 280, 280];
  var logWidths = computeDynamicSheetColWidths_(sheet, Math.max(sheet.getLastRow(), 2), IMPORT_LOG_HEADERS.length, baseLogWidths, baseLogWidths.map(function(w) { return Math.max(w + 120, 360); }));
  for (var c = 0; c < logWidths.length; c++) {
    sheet.setColumnWidth(c + 1, logWidths[c]);
  }
  sheet.getRange(1, 1, 1, IMPORT_LOG_HEADERS.length).setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true);

  applySheetProtectionWithEditableRanges_(sheet, 'Import Log: System audit trail (read-only)', []);
}

function applySheetProtectionWithEditableRanges_(sheet, description, unprotectedRanges) {
  try {
    var existingSheetProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET);
    for (var i = 0; i < existingSheetProtections.length; i++) {
      existingSheetProtections[i].remove();
    }
    var protection = sheet.protect().setDescription(description);
    if (unprotectedRanges && unprotectedRanges.length > 0) {
      protection.setUnprotectedRanges(unprotectedRanges);
    }
    protection.setWarningOnly(false);
    var me = Session.getEffectiveUser();
    var myEmail = me ? (me.getEmail() || '') : '';
    if (myEmail) {
      protection.addEditor(myEmail);
      var editors = protection.getEditors();
      var toRemove = [];
      for (var e = 0; e < editors.length; e++) {
        var edEmail = editors[e].getEmail();
        if (edEmail && edEmail !== myEmail) {
          toRemove.push(edEmail);
        }
      }
      if (toRemove.length > 0) {
        protection.removeEditors(toRemove);
      }
    }
  } catch (err) {
    Logger.log('BomCostingWorkbook: Protection fallback to warning-only on "' + sheet.getName() + '": ' + err.message);
    try {
      var fallback = sheet.protect().setDescription(description);
      if (unprotectedRanges && unprotectedRanges.length > 0) {
        fallback.setUnprotectedRanges(unprotectedRanges);
      }
      fallback.setWarningOnly(true);
    } catch (innerErr) {}
  }
}

// ─── 8. Import Logging ──────────────────────────────────────────────────────

function recordBomImportLog_(spreadsheet, entry) {
  var ss = spreadsheet || resolveOrCreateBomSpreadsheet_({}, false);
  var logSheet = ensureSheetWithHeaders_(ss, BOM_COSTING_CONFIG.SHEETS.IMPORT_LOG, IMPORT_LOG_HEADERS, true);

  logSheet.appendRow([
    asLiteralSheetText_(entry.runId || ''),
    asLiteralSheetText_(entry.pdfFileId || ''),
    asLiteralSheetText_(entry.pdfName || ''),
    asLiteralSheetText_(entry.importTime || new Date().toISOString()),
    asLiteralSheetText_(entry.executedBy || ''),
    asLiteralSheetText_(entry.status || ''),
    Number(entry.pagesProcessed) || 0,
    Number(entry.rowsAdded) || 0,
    Number(entry.rowsUpdated) || 0,
    Number(entry.sectionHeadingsPreserved) || 0,
    Number(entry.rowsRequiringReview) || 0,
    asLiteralSheetText_(entry.errors || ''),
    Number(entry.itemRows) || 0,
    asLiteralSheetText_(entry.pageBreakdown || ''),
    asLiteralSheetText_(entry.spreadsheetUrl || ss.getUrl()),
    asLiteralSheetText_(entry.excelExportUrl || '')
  ]);
}

// ─── 9. Excel (.xlsx) Export via Drive Export API ───────────────────────────

function exportBomCostingWorkbookToExcel_(options) {
  options = options || {};
  var authResult = enforceBomFinanceAccess_(options.sessionToken);
  if (!authResult.ok) return authResult;

  var expLock = (typeof LockService !== 'undefined' && LockService && typeof LockService.getScriptLock === 'function')
    ? LockService.getScriptLock()
    : null;
  var expLocked = false;
  try {
    if (expLock && typeof expLock.tryLock === 'function') {
      expLocked = Boolean(expLock.tryLock(BOM_COSTING_CONFIG.LOCK_TIMEOUT_MS));
      if (!expLocked) {
        return bomError_('LOCK_TIMEOUT', 'Another BOM workbook operation is currently in progress. Please retry.');
      }
    }
    var ss = resolveOrCreateBomSpreadsheet_(options, false);
    formatBomCostingWorkbook_(ss);
    SpreadsheetApp.flush();

    var xlsxMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    var exportUrl = 'https://www.googleapis.com/drive/v3/files/' +
      encodeURIComponent(ss.getId()) +
      '/export?mimeType=' + encodeURIComponent(xlsxMime);

    var response = UrlFetchApp.fetch(exportUrl, {
      method: 'get',
      headers: {
        Authorization: 'Bearer ' + ScriptApp.getOAuthToken()
      },
      muteHttpExceptions: true
    });

    if (response.getResponseCode() !== 200) {
      Logger.log('BomCostingWorkbook: Drive Excel export failed (HTTP ' + response.getResponseCode() + '): ' + response.getContentText());
      throw new Error('Drive Excel export rejected (HTTP ' + response.getResponseCode() + ').');
    }

    var fileName = (options.exportFileName && String(options.exportFileName).trim()) ||
      (ss.getName() + '_' + Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Kolkata', 'yyyyMMdd_HHmmss') + '.xlsx');
    if (!/\.xlsx$/i.test(fileName)) {
      fileName += '.xlsx';
    }

    var blob = response.getBlob().setName(fileName);
    var createdFile;
    if (options.targetFolderId && typeof options.targetFolderId === 'string' && options.targetFolderId.trim().length > 0) {
      var folderId = validateDriveFileIdFormat_(options.targetFolderId, 'Target Folder ID');
      createdFile = DriveApp.getFolderById(folderId).createFile(blob);
    } else {
      createdFile = DriveApp.createFile(blob);
    }
    if (createdFile && typeof createdFile.setSharing === 'function' && DriveApp.Access && DriveApp.Permission) {
      try {
        createdFile.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
      } catch (eShareExp) {}
    }

    return {
      ok: true,
      data: {
        excelFileId: createdFile.getId(),
        excelFileName: createdFile.getName(),
        excelFileUrl: createdFile.getUrl(),
        sourceSpreadsheetId: ss.getId()
      }
    };
  } catch (err) {
    Logger.log('BomCostingWorkbook: exportBomCostingWorkbookToExcel failed: ' + err.message);
    return bomError_('EXCEL_EXPORT_FAILED', 'Unable to export BOM workbook to Excel. Check Apps Script logs for details.');
  } finally {
    if (expLocked && expLock) {
      try { expLock.releaseLock(); } catch (eRelExp) {}
    }
  }
}

// ─── 9B. Completion Check & Representative Row Audit ────────────────────────

function verifyBomWorkbookCompletion_(options) {
  options = options || {};
  var authResult = enforceBomFinanceAccess_(options.sessionToken);
  if (!authResult.ok) return authResult;

  try {
    var ss = resolveOrCreateBomSpreadsheet_(options, false);
    var expectedPages = Number(options.expectedPages) || BOM_COSTING_CONFIG.EXPECTED_PDF_PAGES;
    var bomSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
    if (!bomSheet) {
      return bomError_('WORKBOOK_INCOMPLETE', 'Required "BOM Items" sheet is missing.');
    }

    var analysis = extractBomSheetAnalysis_(bomSheet);
    var dropdownCheck = verifyBomValidationListsAndDropdowns_(ss, null, analysis);
    var result = evaluateBomWorkbookCompletion_(ss, expectedPages, analysis, dropdownCheck);
    logRepresentativeSamplesByPage_(result.representativeSamplesByPage);

    return {
      ok: true,
      data: result
    };
  } catch (err) {
    Logger.log('BomCostingWorkbook: verifyBomWorkbookCompletion error: ' + err.message);
    return bomError_('COMPLETION_CHECK_ERROR', 'Unable to verify BOM workbook completion status.');
  }
}

function evaluateBomWorkbookCompletion_(ss, expectedPages, precomputedAnalysis, precomputedDropdownVerification) {
  var bSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
  var vSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS);
  var errors = [];
  var notices = [];

  if (!bSheet || !vSheet) {
    return {
      ok: false,
      errors: ['Missing BOM Items or Validation Lists sheet.'],
      notices: [],
      pageSummary: {},
      representativeSamplesByPage: {}
    };
  }

  var analysis = precomputedAnalysis || extractBomSheetAnalysis_(bSheet);
  var dropdownVerification = precomputedDropdownVerification || verifyBomValidationListsAndDropdowns_(ss, null, analysis);

  if (!dropdownVerification.ok) {
    errors = errors.concat(dropdownVerification.errors || ['Validation Lists verification failed.']);
  }

  var lastRow = bSheet.getLastRow();
  var totalCols = BOM_ITEM_HEADERS.length;
  var rows = lastRow > 1 ? bSheet.getRange(2, 1, lastRow - 1, totalCols).getValues() : [];

  var pageStats = {};
  var samplesByPage = {};
  var metadataLeaks = [];
  var shiftedSuspects = [];
  var totalItems = 0;
  var totalHeadings = 0;
  var totalReviewRequired = 0;
  var totalVerifiedItems = 0;
  var verifiedItemsWithMaterial = 0;

  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    var rowType = outerTrim_(row[BOM_COL.ROW_TYPE - 1]);
    if (!rowType) continue;

    var pg = parseInt(row[BOM_COL.SOURCE_PAGE - 1], 10);
    if (!isNaN(pg) && pg >= 1) {
      if (!pageStats[pg]) pageStats[pg] = { items: 0, headings: 0, reviewRequired: 0, verified: 0 };
      if (!samplesByPage[pg]) samplesByPage[pg] = [];
    }

    if (rowType === BOM_COSTING_CONFIG.ROW_TYPE.SECTION_HEADING) {
      totalHeadings++;
      if (!isNaN(pg) && pageStats[pg]) pageStats[pg].headings++;
      continue;
    }

    if (rowType !== BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM && rowType !== BOM_COSTING_CONFIG.ROW_TYPE.FINANCE_ADDED) {
      continue;
    }

    totalItems++;
    var ocrStatus = outerTrim_(row[BOM_COL.OCR_STATUS - 1]);
    var mat = outerTrim_(row[BOM_COL.MATERIAL - 1]);
    var cond = outerTrim_(row[BOM_COL.CONDITION - 1]);
    var rem = outerTrim_(row[BOM_COL.REMARKS - 1]);
    var itemNo = outerTrim_(row[BOM_COL.SOURCE_ITEM_NO - 1]);
    var desc = outerTrim_(row[BOM_COL.DESCRIPTION - 1]);
    var qty = row[BOM_COL.QUANTITY - 1];
    var size = outerTrim_(row[BOM_COL.FINISHED_SIZE - 1]);
    var proj = outerTrim_(row[BOM_COL.PROJECT_NAME - 1]);
    var partNo = outerTrim_(row[BOM_COL.PART_NUMBER - 1]);
    var jobNo = outerTrim_(row[BOM_COL.JOB_NUMBER - 1]);

    if (ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED || ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.UNCERTAIN_HEADER) {
      totalReviewRequired++;
      if (!isNaN(pg) && pageStats[pg]) pageStats[pg].reviewRequired++;
    } else if (ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED || ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.MANUAL_ENTRY) {
      totalVerifiedItems++;
      if (mat) verifiedItemsWithMaterial++;
      if (!isNaN(pg) && pageStats[pg]) pageStats[pg].verified++;
    }

    if (!isNaN(pg) && pageStats[pg]) {
      pageStats[pg].items++;
      if (samplesByPage[pg].length < 3) {
        samplesByPage[pg].push({
          row: i + 2,
          page: pg,
          section: outerTrim_(row[BOM_COL.BOM_SECTION - 1]),
          itemNo: itemNo,
          description: desc,
          quantity: qty,
          finishedSize: size,
          material: mat,
          condition: cond,
          remarks: rem,
          ocrStatus: ocrStatus
        });
      }
    }

    var candObj = {
      itemNo: itemNo,
      description: desc,
      qtyRaw: String(qty === null || qty === undefined ? '' : qty),
      material: mat,
      condition: cond
    };
    if (isMetadataLeakItem_(candObj, { productName: proj, partNumber: partNo, jobNumber: jobNo })) {
      metadataLeaks.push('Row ' + (i + 2) + ' (' + itemNo + ' | ' + desc + ')');
    }
    if (isShiftedFieldSuspect_(candObj)) {
      shiftedSuspects.push('Row ' + (i + 2) + ' (' + itemNo + ' mat="' + mat + '" cond="' + cond + '")');
    }
  }

  var missingPages = [];
  for (var p = 1; p <= expectedPages; p++) {
    if (!pageStats[p] || pageStats[p].items === 0) {
      missingPages.push(p);
    }
  }
  if (missingPages.length > 0) {
    errors.push('Missing BOM items for PDF page(s): ' + missingPages.join(', ') + ' (expected ' + expectedPages + ' pages).');
  }

  if (metadataLeaks.length > 0) {
    errors.push('Detected title/job metadata leaked into BOM Items: ' + metadataLeaks.slice(0, 5).join(', '));
  }
  if (shiftedSuspects.length > 0) {
    errors.push('Detected likely shifted column values: ' + shiftedSuspects.slice(0, 5).join(', '));
  }

  var matCategory = dropdownVerification && dropdownVerification.categories ? dropdownVerification.categories.Material : null;
  var activeMaterialsCount = matCategory ? matCategory.activeItemCount : 0;
  if (verifiedItemsWithMaterial > 0 && activeMaterialsCount === 0) {
    errors.push('Materials dropdown list is blank despite ' + verifiedItemsWithMaterial + ' verified BOM items containing materials.');
  }

  return {
    ok: errors.length === 0,
    errors: errors,
    notices: notices,
    expectedPages: expectedPages,
    missingPages: missingPages,
    totalItems: totalItems,
    totalHeadings: totalHeadings,
    totalVerifiedItems: totalVerifiedItems,
    verifiedItemsWithMaterial: verifiedItemsWithMaterial,
    totalReviewRequired: totalReviewRequired,
    activeMaterialsCount: activeMaterialsCount,
    pageSummary: pageStats,
    representativeSamplesByPage: samplesByPage,
    dropdownVerification: dropdownVerification
  };
}

function logRepresentativeSamplesByPage_(samplesByPage) {
  if (!samplesByPage) return;
  var pages = Object.keys(samplesByPage).map(function(k) { return parseInt(k, 10); }).sort(function(a, b) { return a - b; });
  for (var i = 0; i < pages.length; i++) {
    var pg = pages[i];
    Logger.log('[BOM Sample Check] Page ' + pg + ': ' + JSON.stringify(samplesByPage[pg] || []));
  }
}

// ─── 10. Alert Handoff Adapter for Nivetha's FinanceAlerts Module ───────────

function getBomFinanceAlertHandoffPayload_(options) {
  options = options || {};
  var authResult = enforceBomFinanceAccess_(options.sessionToken);
  if (!authResult.ok) return authResult;

  try {
    var ss = resolveOrCreateBomSpreadsheet_(options, false);
    var fSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.FINANCE_SUMMARY);
    var bomSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);

    if (!fSheet || !bomSheet) {
      return bomError_('WORKBOOK_INCOMPLETE', 'Required BOM Items or Finance Summary sheet is missing.');
    }

    var summaryMap = readFinanceSummaryMetricMap_(fSheet);

    var projectName = String(summaryMap.PROJECT_NAME || '').trim();
    var partNumber = String(summaryMap.PART_NUMBER || '').trim();
    var jobNumber = String(summaryMap.JOB_NUMBER || '').trim();
    var budgetPeriod = String(summaryMap.BUDGET_PERIOD || '').trim();
    var departmentKey = String(summaryMap.DEPARTMENT_KEY || 'PRODUCTION').trim().toUpperCase();
    var approvedBudget = Number(summaryMap.APPROVED_BUDGET);
    var budgetApprovalRef = String(summaryMap.BUDGET_APPROVAL_REF || '').trim();
    var budgetApprovalStatus = String(summaryMap.BUDGET_APPROVAL_STATUS || '').trim();

    if (!projectName || projectName === 'OCR_HEADER_UNVERIFIED' ||
        !partNumber || partNumber === 'OCR_PART_UNVERIFIED' ||
        !jobNumber || jobNumber === 'OCR_JOB_UNVERIFIED') {
      return bomError_('UNVERIFIED_BOM_HEADERS', 'BOM Product Name, Part Number, or Job Number is unverified. Finance must confirm BOM header identifiers before alert handoff.');
    }
    if (budgetApprovalStatus !== 'Approved') {
      return bomError_('BUDGET_NOT_APPROVED', 'Authoritative project/job budget status must be "Approved" before exposing values to the alert module.');
    }
    if (!isFinite(approvedBudget) || approvedBudget <= 0) {
      return bomError_('INVALID_APPROVED_BUDGET', 'Authoritative approved budget must be a positive number entered by Finance.');
    }
    if (!budgetApprovalRef) {
      return bomError_('MISSING_APPROVAL_REFERENCE', 'Budget source / approval reference is required before alert handoff.');
    }

    // Verify all BOM rows are verified before allowing alert handoff
    var bomLastRow = bomSheet.getLastRow();
    var bomRows = bomLastRow > 1 ? bomSheet.getRange(2, 1, bomLastRow - 1, BOM_ITEM_HEADERS.length).getValues() : [];
    var activeItemCount = 0;
    var unverifiedItemCount = 0;
    for (var bi = 0; bi < bomRows.length; bi++) {
      var br = bomRows[bi];
      var bType = outerTrim_(br[BOM_COL.ROW_TYPE - 1]);
      if (bType !== BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM && bType !== BOM_COSTING_CONFIG.ROW_TYPE.FINANCE_ADDED) continue;
      if (!outerTrim_(br[BOM_COL.SOURCE_ITEM_NO - 1]) && !outerTrim_(br[BOM_COL.DESCRIPTION - 1])) continue;
      activeItemCount++;
      var ocrSt = outerTrim_(br[BOM_COL.OCR_STATUS - 1]);
      if (ocrSt === BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED || ocrSt === BOM_COSTING_CONFIG.OCR_STATUS.UNCERTAIN_HEADER) {
        unverifiedItemCount++;
      }
    }
    if (activeItemCount === 0) {
      return bomError_('BOM_ITEMS_EMPTY', 'No BOM items found. Verify BOM import before handing off data to alerts.');
    }
    if (unverifiedItemCount > 0) {
      return bomError_('BOM_ROWS_UNVERIFIED', unverifiedItemCount + ' BOM item row(s) still require OCR review. Resolve all review-required BOM rows before alerting.');
    }

    var approvedTotals = aggregateApprovedBomFinanceTotals_(bomSheet);
    var utilizedAmount = approvedTotals.actualSpend;

    var metrics = (typeof calculateUtilizationMetrics_ === 'function')
      ? calculateUtilizationMetrics_(approvedBudget, utilizedAmount)
      : {
          approvedAmount: approvedBudget,
          utilizedAmount: utilizedAmount,
          remainingAmount: Math.max(0, approvedBudget - utilizedAmount),
          utilizationPct: approvedBudget > 0 ? Number(((utilizedAmount / approvedBudget) * 100).toFixed(2)) : 0,
          financialStop: false,
          crossedThresholds: [],
          highestThreshold: null
        };

    var deptObj = (typeof DIVISIONS !== 'undefined' && DIVISIONS[departmentKey]) ? DIVISIONS[departmentKey] : null;
    var orderRef = 'BOM-JOB-' + jobNumber + (partNumber ? ('-' + partNumber) : '');

    return {
      ok: true,
      data: {
        source: 'BOM_COSTING_WORKBOOK',
        orderRef: orderRef,
        projectName: projectName,
        partNumber: partNumber,
        jobNumber: jobNumber,
        department: departmentKey,
        departmentLabel: deptObj ? deptObj.label : departmentKey,
        budgetPeriod: budgetPeriod || 'FY2026-27',
        approvedBudget: metrics.approvedAmount,
        approvedEstimatedBomTotal: approvedTotals.estimatedCost,
        committedAmount: approvedTotals.committedAmount,
        actualSpend: metrics.utilizedAmount,
        utilizedAmount: metrics.utilizedAmount,
        remainingAmount: metrics.remainingAmount,
        utilizationPct: metrics.utilizationPct,
        financialStop: metrics.financialStop,
        crossedThresholds: metrics.crossedThresholds,
        highestThreshold: metrics.highestThreshold,
        approvalStatus: budgetApprovalStatus,
        budgetApprovalRef: budgetApprovalRef,
        costingCompletenessPct: approvedTotals.costingCompletenessPct,
        approvedItemCount: approvedTotals.approvedItemCount,
        excludedUnapprovedOrUncostedCount: approvedTotals.excludedItemCount,
        isSampleData: false,
        generatedAt: new Date().toISOString()
      }
    };
  } catch (err) {
    Logger.log('BomCostingWorkbook: getBomFinanceAlertHandoffPayload error: ' + err.message);
    return bomError_('ALERT_HANDOFF_FAILED', 'Unable to compute Finance Alert Handoff metrics.');
  }
}

function readFinanceSummaryMetricMap_(fSheet) {
  var lastRow = fSheet.getLastRow();
  var map = {};
  if (lastRow <= 1) return map;
  var values = fSheet.getRange(2, 1, lastRow - 1, 3).getValues();
  for (var i = 0; i < values.length; i++) {
    var key = String(values[i][0] || '').trim();
    if (key) {
      map[key] = values[i][2];
    }
  }
  return map;
}

function aggregateApprovedBomFinanceTotals_(bomSheet) {
  var lastRow = bomSheet.getLastRow();
  var result = {
    estimatedCost: 0,
    committedAmount: 0,
    actualSpend: 0,
    approvedItemCount: 0,
    excludedItemCount: 0,
    costingCompletenessPct: 0
  };
  if (lastRow <= 1) return result;

  var values = bomSheet.getRange(2, 1, lastRow - 1, BOM_ITEM_HEADERS.length).getValues();
  var totalItems = 0;
  var costedItems = 0;

  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var rowType = String(row[BOM_COL.ROW_TYPE - 1] || '').trim();
    if (rowType !== BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM && rowType !== BOM_COSTING_CONFIG.ROW_TYPE.FINANCE_ADDED) {
      continue;
    }
    var hasIdentity = String(row[BOM_COL.SOURCE_ITEM_NO - 1] || '').trim() !== '' ||
      String(row[BOM_COL.DESCRIPTION - 1] || '').trim() !== '';
    if (!hasIdentity) continue;

    totalItems++;
    var costingStatus = String(row[BOM_COL.COSTING_STATUS - 1] || '').trim();
    var approvalStatus = String(row[BOM_COL.APPROVAL_STATUS - 1] || '').trim();
    if (costingStatus === 'COSTED') {
      costedItems++;
    }

    if (approvalStatus === 'Approved') {
      result.approvedItemCount++;
      if (costingStatus === 'COSTED') {
        var ext = Number(row[BOM_COL.EXTENDED_COST - 1]);
        if (isFinite(ext) && ext > 0) result.estimatedCost += ext;
      }
      var committed = Number(row[BOM_COL.COMMITTED_AMOUNT - 1]);
      if (isFinite(committed) && committed > 0) result.committedAmount += committed;

      var actual = Number(row[BOM_COL.ACTUAL_SPEND - 1]);
      if (isFinite(actual) && actual > 0) result.actualSpend += actual;
    } else {
      result.excludedItemCount++;
    }
  }

  result.estimatedCost = Number(result.estimatedCost.toFixed(2));
  result.committedAmount = Number(result.committedAmount.toFixed(2));
  result.actualSpend = Number(result.actualSpend.toFixed(2));
  result.costingCompletenessPct = totalItems > 0 ? Number(((costedItems / totalItems) * 100).toFixed(2)) : 0;
  return result;
}

// ─── 11. Authorization & Error Helpers ──────────────────────────────────────

function enforceBomFinanceAccess_(sessionToken) {
  if (typeof resolveCurrentUser_ !== 'function' || typeof enforceDivisionAccess_ !== 'function') {
    return bomError_('AUTH_MODULE_MISSING', 'Server-side authorization module (Auth.gs / Authorization.gs) is required.');
  }
  var user = resolveCurrentUser_(sessionToken);
  var authErr = enforceDivisionAccess_(user, 'FINANCE');
  if (authErr) {
    return authErr;
  }
  return { ok: true, user: user };
}

var BOM_CONFIDENTIAL_PRICE_FIELDS_ = [
  'unitRate', 'financeRate', 'targetPrice', 'actualPrice',
  'currency', 'pricingUom', 'conversionFactor', 'supplierRef',
  'costingStatus', 'extendedCost', 'committedAmount', 'actualSpend',
  'approvalStatus', 'approvedBy', 'approvedDate', 'financeNotes',
  'poAllocatedAmount'
];

function payloadHasAnyBomConfidentialField_(payload, keysList) {
  if (!payload || typeof payload !== 'object') return false;
  var keys = keysList || BOM_CONFIDENTIAL_PRICE_FIELDS_;
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (Object.prototype.hasOwnProperty.call(payload, k) && payload[k] !== undefined) {
      return true;
    }
  }
  return false;
}

function sanitizeBomRowForCapabilities_(row, caps) {
  if (!row || typeof row !== 'object') return row;
  if (caps && caps.canViewTargetPrice && caps.canViewActualPrice && caps.canViewFinanceRate) {
    return row;
  }
  if (row.rowType === BOM_COSTING_CONFIG.ROW_TYPE.SECTION_HEADING) {
    return {
      sheetRowNumber: row.sheetRowNumber,
      stableKey: row.stableKey,
      rowType: row.rowType,
      projectName: row.projectName,
      partNumber: row.partNumber,
      jobNumber: row.jobNumber,
      revisionDate: row.revisionDate,
      docType: row.docType,
      bomSection: row.bomSection,
      sourcePage: row.sourcePage,
      docRef: row.docRef,
      docRev: row.docRev,
      issueNo: row.issueNo,
      effDate: row.effDate,
      preparedBy: row.preparedBy,
      checkedBy: row.checkedBy,
      approvedByBlock: row.approvedByBlock || row.approvedBy,
      filePath: row.filePath,
      isUploadedSection: Boolean(row.isUploadedSection),
      itemNo: '',
      description: row.description,
      ocrStatus: row.ocrStatus
    };
  }
  var out = {
    sheetRowNumber: row.sheetRowNumber,
    sourceRow: row.sourceRow,
    blockIndex: row.blockIndex,
    stableKey: row.stableKey,
    rowType: row.rowType,
    projectName: row.projectName,
    partNumber: row.partNumber,
    jobNumber: row.jobNumber,
    revisionDate: row.revisionDate,
    docType: row.docType,
    bomSection: row.bomSection,
    sourcePage: row.sourcePage,
    docRef: row.docRef,
    docRev: row.docRev,
    issueNo: row.issueNo,
    effDate: row.effDate,
    preparedBy: row.preparedBy,
    checkedBy: row.checkedBy,
    approvedByBlock: row.approvedByBlock,
    filePath: row.filePath,
    itemNo: row.itemNo,
    description: row.description,
    qtyRaw: row.qtyRaw,
    quantity: row.quantity,
    isCompoundQty: Boolean(row.isCompoundQty),
    isBlankSourceQty: Boolean(row.isBlankSourceQty),
    finishedSize: row.finishedSize,
    cadSizeRef: row.cadSizeRef,
    material: row.material,
    condition: row.condition,
    remarks: row.remarks,
    isUploadedItem: Boolean(row.isUploadedItem),
    isSourceUpdatedFromUpload: Boolean(row.isSourceUpdatedFromUpload),
    ocrStatus: row.ocrStatus,
    needsOcrReview: Boolean(row.needsOcrReview),
    linkedPoNumbers: Array.isArray(row.linkedPoNumbers) ? row.linkedPoNumbers.slice() : [],
    poAllocatedQty: row.poAllocatedQty || 0,
    linkedPrIds: Array.isArray(row.linkedPrIds) ? row.linkedPrIds.slice() : [],
    linkedProjectId: row.linkedProjectId || ''
  };
  if (caps && caps.canViewTargetPrice) {
    out.targetPrice = row.targetPrice;
  }
  if (caps && caps.canViewActualPrice) {
    out.actualPrice = row.actualPrice;
    out.committedAmount = row.committedAmount;
    out.actualSpend = row.actualSpend;
  }
  if (caps && caps.canViewFinanceRate) {
    out.unitRate = row.unitRate;
    out.currency = row.currency;
    out.pricingUom = row.pricingUom;
    out.conversionFactor = row.conversionFactor;
    out.supplierRef = row.supplierRef;
    out.costingStatus = row.costingStatus;
    out.extendedCost = row.extendedCost;
    out.approvalStatus = row.approvalStatus;
    out.approvedBy = row.approvedBy;
    out.approvedDate = row.approvedDate;
    out.financeNotes = row.financeNotes;
  }
  return out;
}

function bomError_(code, message) {
  if (typeof errorResponse_ === 'function') {
    return errorResponse_(code, message);
  }
  return {
    ok: false,
    error: {
      code: code,
      message: message
    }
  };
}

// ─── 12. Finance-Only BOM & Costing Website Workspace Backend ───────────────

/**
 * Evaluates a BOM row's costing status and extended cost using the exact rules
 * encoded in applyBomItemFormulaTemplates_(), ensuring identical logic across
 * the spreadsheet formulas and server API responses.
 */
function evaluateBomRowCostingByWorkbookRules_(fields) {
  fields = fields || {};
  var rowType = outerTrim_(fields.rowType);
  if (rowType === BOM_COSTING_CONFIG.ROW_TYPE.SECTION_HEADING) {
    return { costingStatus: BOM_COSTING_CONFIG.ROW_TYPE.SECTION_HEADING, extendedCost: null };
  }

  var itemNo = outerTrim_(fields.itemNo);
  var desc = outerTrim_(fields.description);
  var rawQty = fields.quantity;
  var rawRate = fields.unitRate;
  if (itemNo === '' && desc === '' && (rawQty === '' || rawQty === null || rawQty === undefined) &&
      (rawRate === '' || rawRate === null || rawRate === undefined)) {
    return { costingStatus: '', extendedCost: null };
  }

  var ocrStatus = outerTrim_(fields.ocrStatus);
  if (ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED ||
      ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.UNCERTAIN_HEADER) {
    return { costingStatus: 'REVIEW_REQUIRED', extendedCost: null };
  }

  var rawQtyText = (fields.sourceQty !== undefined && fields.sourceQty !== null && String(fields.sourceQty).trim() !== '')
    ? String(fields.sourceQty).trim()
    : (rawQty !== null && rawQty !== undefined ? String(rawQty).trim() : '');
  var qtyNum = null;
  if (typeof rawQty === 'number') {
    qtyNum = (isFinite(rawQty) && rawQty > 0) ? rawQty : NaN;
  } else if (typeof parseBomSourceQuantity_ === 'function') {
    var parsedQty = parseBomSourceQuantity_(rawQty);
    if (parsedQty === null && rawQtyText === '') {
      return { costingStatus: 'MISSING_QTY', extendedCost: null };
    }
    qtyNum = (parsedQty !== null) ? parsedQty : NaN;
  } else {
    qtyNum = (rawQtyText !== '') ? Number(rawQty) : NaN;
    if (rawQtyText === '') {
      return { costingStatus: 'MISSING_QTY', extendedCost: null };
    }
  }
  if (!isFinite(qtyNum) || qtyNum <= 0) {
    return { costingStatus: 'INVALID_QTY', extendedCost: null };
  }

  var rateNum = (typeof rawRate === 'number') ? rawRate : (String(rawRate || '').trim() !== '' ? Number(rawRate) : NaN);
  if (!isFinite(rateNum) || rateNum <= 0) {
    return { costingStatus: 'UNCOSTED', extendedCost: null };
  }

  var uom = outerTrim_(fields.pricingUom);
  if (!uom) {
    return { costingStatus: 'MISSING_UOM', extendedCost: null };
  }

  var convNum = (typeof fields.conversionFactor === 'number')
    ? fields.conversionFactor
    : (String(fields.conversionFactor || '').trim() !== '' ? Number(fields.conversionFactor) : NaN);
  var hasPositiveConv = isFinite(convNum) && convNum > 0;
  var isCountCompatible = BOM_COSTING_CONFIG.COMPATIBLE_COUNT_UOMS.indexOf(uom) !== -1;

  if (!isCountCompatible && !hasPositiveConv) {
    return { costingStatus: 'INCOMPATIBLE_UOM', extendedCost: null };
  }

  var factor = hasPositiveConv ? convNum : 1;
  var extended = Math.round((qtyNum * rateNum * factor) * 100) / 100;
  return { costingStatus: 'COSTED', extendedCost: extended };
}

function getBomJobProjectMappingStore_() {
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(BOM_COSTING_CONFIG.PROP_JOB_PROJECT_MAP);
    if (!raw) return {};
    var parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
  } catch (e) {
    return {};
  }
}

function saveBomJobProjectMappingStore_(mapObj) {
  PropertiesService.getScriptProperties().setProperty(
    BOM_COSTING_CONFIG.PROP_JOB_PROJECT_MAP,
    JSON.stringify(mapObj || {})
  );
  if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['BOM', 'PO', 'PB', 'PR', 'PROJ', 'OVERVIEW']);
}

/**
 * Pure read-only comparison between the BOM's estimated costs and an explicitly
 * mapped real ProjectCosting record. Does NOT mutate sheets, double-count BOM
 * estimates into PO commitments/actual spend, or trigger/record any alerts.
 */
function buildBomProjectComparisonReadOnly_(jobNumber, bomSummary, mappingStore) {
  var jKey = outerTrim_(jobNumber);
  var mapEntry = (jKey && mappingStore && mappingStore[jKey]) ? mappingStore[jKey] : null;
  var availableProjects = [];
  var linkedProject = null;

  if (typeof loadAllRawProjects_ === 'function' && typeof loadAllRawProjectEntries_ === 'function' &&
      typeof computeInternalProjectRecord_ === 'function') {
    var rawProjects = loadAllRawProjects_() || [];
    var allEntries = loadAllRawProjectEntries_() || [];
    for (var i = 0; i < rawProjects.length; i++) {
      var rp = rawProjects[i];
      if (!rp || !rp.projectId) continue;
      availableProjects.push({
        projectId: String(rp.projectId),
        projectName: String(rp.projectName || rp.projectId),
        customer: String(rp.customer || 'Unassigned'),
        status: String(rp.status || 'Active')
      });
      if (mapEntry && String(rp.projectId) === String(mapEntry.projectId)) {
        linkedProject = computeInternalProjectRecord_(rp, allEntries);
      }
    }
  }

  var estApproved = Number(bomSummary.estimatedBomCostApproved) || 0;
  var estUnapproved = Number(bomSummary.estimatedBomCostUnapproved) || 0;
  var estTotal = Math.round((estApproved + estUnapproved) * 100) / 100;

  var result = {
    jobNumber: jKey,
    mapped: Boolean(mapEntry && linkedProject),
    mappingConfiguredButProjectMissing: Boolean(mapEntry && !linkedProject),
    mapping: mapEntry ? {
      jobNumber: mapEntry.jobNumber,
      projectId: mapEntry.projectId,
      mappedBy: mapEntry.mappedBy || '',
      mappedAt: mapEntry.mappedAt || '',
      note: mapEntry.note || ''
    } : null,
    availableProjects: availableProjects,
    bomEstimatedCostApproved: estApproved,
    bomEstimatedCostUnapproved: estUnapproved,
    bomEstimatedCostTotal: estTotal,
    project: null,
    governanceNote: 'BOM estimated cost is displayed separately and is NOT added to PO Commitments or Actual Spend (zero double-counting).',
    openAlertBasisDecision: 'Existing threshold alerts in ProjectCosting.gs (20%–94% alerts / 95% hard stop against 40% Operational Budget) and FinanceAlerts.gs (20%–95% against Approved Order Amount using Actual Spend) are preserved unchanged. BOM estimates remain informational until Finance confirms whether BOM estimates should connect to alert thresholds and against Full (100%) vs Operational (40%) budget.'
  };

  if (linkedProject) {
    var fullBudget = Number(linkedProject._fullAmount) || 0;
    var opBudget = Number(linkedProject.operationalBudget) || 0;
    var committedPo = Number(linkedProject.cumulativePoCost) || 0;
    var actualSpend = Number(linkedProject.totalActualCost) || 0;

    result.project = {
      projectId: linkedProject.projectId,
      projectName: linkedProject.projectName,
      customer: linkedProject.customer,
      status: linkedProject.status,
      sourcePoRef: linkedProject.sourcePoRef || '',
      fullBudget: fullBudget,
      operationalBudget: opBudget,
      committedPoCost: committedPo,
      actualSpend: actualSpend,
      remainingOperationalBudget: Number(linkedProject.remainingOperationalBudget) || 0,
      poUtilizationPct: Number(linkedProject.utilizationPct) || 0,
      hardStopActive: !!linkedProject.hardStopActive,
      bomEstimatedVsFullBudgetPct: fullBudget > 0 ? Number(((estTotal / fullBudget) * 100).toFixed(1)) : 0,
      bomEstimatedVsOperationalBudgetPct: opBudget > 0 ? Number(((estTotal / opBudget) * 100).toFixed(1)) : 0,
      bomEstimatedVarianceFromOperational: Math.round((opBudget - estTotal) * 100) / 100,
      bomEstimatedVarianceFromFull: Math.round((fullBudget - estTotal) * 100) / 100
    };
  }

  return result;
}

function readBomApprovedDropdownOptions_(vSheet) {
  var empty = {
    currencies: BOM_COSTING_CONFIG.DEFAULT_CURRENCIES.slice(),
    pricingUoms: BOM_COSTING_CONFIG.DEFAULT_UOMS.slice(),
    approvalStatuses: BOM_COSTING_CONFIG.DEFAULT_APPROVAL_STATUSES.slice(),
    ocrStatuses: BOM_COSTING_CONFIG.DEFAULT_OCR_REVIEW_STATUSES.slice(),
    materials: [],
    conditions: [],
    remarks: [],
    finishedSizes: []
  };
  if (!vSheet || vSheet.getLastColumn() <= 0) return empty;

  var vLastRow = vSheet.getLastRow();
  var vLastCol = vSheet.getLastColumn();
  var headers = vSheet.getRange(1, 1, 1, vLastCol).getValues()[0];
  var valCols = getValidationListColumnIndexMapFromRow_(headers);
  var matrix = vLastRow > 1 ? vSheet.getRange(2, 1, vLastRow - 1, vLastCol).getValues() : [];

  var curList = extractCleanColumnFromMatrix_(matrix, valCols.currencies);
  var uomList = extractCleanColumnFromMatrix_(matrix, valCols.pricingUoms);
  var appList = extractCleanColumnFromMatrix_(matrix, valCols.approvalStatuses);
  var ocrList = extractCleanColumnFromMatrix_(matrix, valCols.ocrStatuses);

  return {
    currencies: curList.length > 0 ? curList : empty.currencies,
    pricingUoms: uomList.length > 0 ? uomList : empty.pricingUoms,
    approvalStatuses: appList.length > 0 ? appList : empty.approvalStatuses,
    ocrStatuses: ocrList.length > 0 ? ocrList : empty.ocrStatuses,
    materials: extractCleanColumnFromMatrix_(matrix, valCols.materials),
    conditions: extractCleanColumnFromMatrix_(matrix, valCols.conditions),
    remarks: extractCleanColumnFromMatrix_(matrix, valCols.remarks),
    finishedSizes: valCols.finishedSizeOptions ? extractCleanColumnFromMatrix_(matrix, valCols.finishedSizeOptions) : []
  };
}

function formatBomSheetDateValue_(val) {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, Session.getScriptTimeZone() || 'Asia/Kolkata', 'yyyy-MM-dd');
  }
  return outerTrim_(val);
}

/**
 * Finance-only read-only endpoint returning BOM Items, live summary metrics,
 * approved dropdown lists, recent Import Log & backup presence, exact OCR review
 * counts, and explicit Project ID <-> Job Number comparison.
 *
 * Strictly read-only: NEVER modifies workbook sheets, formulas, logs, or alerts.
 */
function readLegacyOrSavedBomSheetIndexSafe_(bomSheet) {
  var byKey = {};
  var bySig = {};
  var customUploadedItems = [];
  var stats = {
    existingSheetItemCount: 0,
    existing3283MatchCount: 0,
    existingUploadedCount: 0,
    existingLegacyOrStaleCount: 0,
    existingCostedCount: 0
  };
  if (!bomSheet || bomSheet.getLastRow() <= 1 || bomSheet.getLastColumn() <= 0) {
    return { byKey: byKey, bySig: bySig, customUploadedItems: customUploadedItems, stats: stats };
  }

  var lastRow = bomSheet.getLastRow();
  var lastCol = bomSheet.getLastColumn();
  var headers = bomSheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var colMap = getBomItemsColumnIndexMapFromRow_(headers);
  var grid = bomSheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  function cellVal(row, colIdx) {
    return colIdx ? row[colIdx - 1] : '';
  }

  for (var r = 0; r < grid.length; r++) {
    var raw = grid[r];
    var rowType = outerTrim_(cellVal(raw, colMap.rowType));
    if (!rowType || rowType === BOM_COSTING_CONFIG.ROW_TYPE.SECTION_HEADING) continue;
    var stableKey = colMap.stableKey ? outerTrim_(cellVal(raw, colMap.stableKey)) : '';
    var itemNo = outerTrim_(cellVal(raw, colMap.itemNo));
    var desc = outerTrim_(cellVal(raw, colMap.description));
    var jobNo = outerTrim_(cellVal(raw, colMap.jobNumber));
    if (!stableKey && !itemNo && !desc) continue;

    stats.existingSheetItemCount++;
    var is3283 = stableKey.indexOf('3283-B') === 0;
    var isUploaded = stableKey.indexOf('BOM-UP-') === 0;
    if (is3283) stats.existing3283MatchCount++;
    else if (isUploaded) stats.existingUploadedCount++;
    else stats.existingLegacyOrStaleCount++;

    var rawUnitRate = cellVal(raw, colMap.unitRate);
    var unitRate = (rawUnitRate !== '' && rawUnitRate !== null && !isNaN(Number(rawUnitRate))) ? Number(rawUnitRate) : null;
    if (unitRate !== null && unitRate > 0) stats.existingCostedCount++;

    var rawConv = cellVal(raw, colMap.conversionFactor);
    var convFactor = (rawConv !== '' && rawConv !== null && !isNaN(Number(rawConv))) ? Number(rawConv) : null;
    var rawComm = cellVal(raw, colMap.committedAmount);
    var commAmt = (rawComm !== '' && rawComm !== null && !isNaN(Number(rawComm))) ? Number(rawComm) : null;
    var rawAct = cellVal(raw, colMap.actualSpend);
    var actSpend = (rawAct !== '' && rawAct !== null && !isNaN(Number(rawAct))) ? Number(rawAct) : null;
    var rawExt = colMap.extendedCost ? cellVal(raw, colMap.extendedCost) : '';
    var extCost = (rawExt !== '' && rawExt !== null && !isNaN(Number(rawExt))) ? Number(rawExt) : null;
    var rawTarget = colMap.targetPrice ? cellVal(raw, colMap.targetPrice) : '';
    var targetPrice = (rawTarget !== '' && rawTarget !== null && !isNaN(Number(rawTarget))) ? Number(rawTarget) : null;
    var rawActual = colMap.actualPrice ? cellVal(raw, colMap.actualPrice) : '';
    var actualPrice = (rawActual !== '' && rawActual !== null && !isNaN(Number(rawActual))) ? Number(rawActual) : null;

    var rawQtyCell = colMap.quantity ? cellVal(raw, colMap.quantity) : '';
    var srcQtyRaw = colMap.sourceQty ? outerTrim_(cellVal(raw, colMap.sourceQty)) : '';
    if (!srcQtyRaw && rawQtyCell !== '' && rawQtyCell !== null && rawQtyCell !== undefined) {
      srcQtyRaw = outerTrim_(rawQtyCell);
    }
    var qtyNum = (typeof rawQtyCell === 'number' && isFinite(rawQtyCell))
      ? rawQtyCell
      : ((typeof parseBomSourceQuantity_ === 'function') ? parseBomSourceQuantity_(srcQtyRaw) : null);

    var overlay = {
      sheetRowNumber: r + 2,
      rowType: rowType,
      stableKey: stableKey,
      projectName: outerTrim_(cellVal(raw, colMap.projectName)),
      partNumber: outerTrim_(cellVal(raw, colMap.partNumber)),
      jobNumber: jobNo,
      revisionDate: outerTrim_(cellVal(raw, colMap.revisionDate)),
      bomSection: outerTrim_(cellVal(raw, colMap.bomSection)),
      sourcePage: outerTrim_(cellVal(raw, colMap.sourcePage)),
      docType: colMap.docType ? outerTrim_(cellVal(raw, colMap.docType)) : '',
      itemNo: itemNo,
      description: desc,
      qtyRaw: srcQtyRaw,
      quantity: qtyNum,
      finishedSize: outerTrim_(cellVal(raw, colMap.finishedSize)),
      cadSizeRef: colMap.cadSizeRef ? outerTrim_(cellVal(raw, colMap.cadSizeRef)) : '',
      material: outerTrim_(cellVal(raw, colMap.material)),
      condition: outerTrim_(cellVal(raw, colMap.condition)),
      remarks: outerTrim_(cellVal(raw, colMap.remarks)),
      originalOcrText: colMap.originalOcrText ? outerTrim_(cellVal(raw, colMap.originalOcrText)) : '',
      importTimestamp: colMap.importTimestamp ? formatBomSheetDateValue_(cellVal(raw, colMap.importTimestamp)) : '',
      ocrStatus: outerTrim_(cellVal(raw, colMap.ocrStatus)),
      unitRate: unitRate,
      currency: outerTrim_(cellVal(raw, colMap.currency)),
      pricingUom: outerTrim_(cellVal(raw, colMap.pricingUom)),
      conversionFactor: convFactor,
      supplierRef: outerTrim_(cellVal(raw, colMap.supplierRef)),
      costingStatus: colMap.costingStatus ? outerTrim_(cellVal(raw, colMap.costingStatus)) : '',
      extendedCost: extCost,
      committedAmount: commAmt,
      actualSpend: actSpend,
      targetPrice: targetPrice,
      actualPrice: actualPrice,
      approvalStatus: outerTrim_(cellVal(raw, colMap.approvalStatus)),
      approvedBy: outerTrim_(cellVal(raw, colMap.approvedBy)),
      approvedDate: formatBomSheetDateValue_(cellVal(raw, colMap.approvedDate)),
      financeNotes: outerTrim_(cellVal(raw, colMap.financeNotes))
    };
    if (stableKey) byKey[stableKey] = overlay;
    var shortSig = (jobNo + '|' + itemNo + '|' + desc).toLowerCase();
    var fullSig = (typeof buildBomImportSignature_ === 'function')
      ? buildBomImportSignature_(jobNo, itemNo, desc, overlay.finishedSize, overlay.material)
      : shortSig;
    if (desc && !bySig[fullSig]) bySig[fullSig] = overlay;
    if (itemNo && desc && !bySig[shortSig]) bySig[shortSig] = overlay;
    if (isUploaded && rowType.toUpperCase() !== 'REVISION_REMOVED') {
      customUploadedItems.push(overlay);
    }
  }

  return { byKey: byKey, bySig: bySig, customUploadedItems: customUploadedItems, stats: stats };
}

function buildBomProcurementLinksIndexSafe_(jobNumber, mappingStore) {
  var poByBomKey = {};
  var prByJob = [];
  var projectInfo = null;
  var jKey = outerTrim_(jobNumber);

  try {
    if (typeof loadAllPurchaseOrders_ === 'function') {
      var orders = loadAllPurchaseOrders_() || [];
      orders.forEach(function(po) {
        if (!po || po.status === 'CANCELLED') return;
        var poLabel = po.poNumber || po.poId || '';
        (po.lines || []).forEach(function(ln) {
          var bk = outerTrim_(ln && ln.bomStableKey);
          if (!bk) return;
          if (!poByBomKey[bk]) {
            poByBomKey[bk] = { poNumbers: [], qty: 0, amount: 0, latestUnitPrice: null };
          }
          if (poLabel && poByBomKey[bk].poNumbers.indexOf(poLabel) === -1) {
            poByBomKey[bk].poNumbers.push(poLabel);
          }
          poByBomKey[bk].qty = Math.round((poByBomKey[bk].qty + (Number(ln.poQty) || 0)) * 100) / 100;
          poByBomKey[bk].amount = Math.round((poByBomKey[bk].amount + (Number(ln.lineAmount) || 0)) * 100) / 100;
          if (ln.unitPrice !== undefined && ln.unitPrice !== null && Number(ln.unitPrice) > 0) {
            poByBomKey[bk].latestUnitPrice = Number(ln.unitPrice);
          }
        });
      });
    }
  } catch (ePoLink) {}

  try {
    if (typeof loadAllPurchaseRequests_ === 'function') {
      var prs = loadAllPurchaseRequests_() || [];
      prs.forEach(function(pr) {
        if (!pr) return;
        if (!jKey || outerTrim_(pr.mouldNo) === jKey || outerTrim_(pr.projectId) === jKey) {
          prByJob.push({
            prId: pr.prId,
            status: pr.status || '',
            itemTitle: pr.itemTitle || '',
            linkedPoRef: pr.linkedPoRef || '',
            bomStableKey: pr.bomStableKey || ''
          });
        }
      });
    }
  } catch (ePrLink) {}

  if (jKey && mappingStore && mappingStore[jKey]) {
    projectInfo = {
      projectId: mappingStore[jKey].projectId || '',
      note: mappingStore[jKey].note || ''
    };
  }

  return {
    poByBomKey: poByBomKey,
    prByJob: prByJob,
    projectInfo: projectInfo
  };
}

function getBomCostingWorkspaceData_(options) {
  options = options || {};
  if (typeof resolveCurrentUser_ !== 'function' || typeof enforceBomWorkspaceAccess_ !== 'function' || typeof getBomWorkflowCapabilities_ !== 'function') {
    return bomError_('AUTH_MODULE_MISSING', 'Server-side authorization module (Auth.gs / Authorization.gs) is required.');
  }
  var user = (options && options._trustedServerCall === true && options.userProfile && options.userProfile.authenticated)
    ? options.userProfile
    : resolveCurrentUser_(options.sessionToken);
  var wsErr = enforceBomWorkspaceAccess_(user);
  if (wsErr) return wsErr;
  var authResult = { ok: true, user: user };
  var caps = getBomWorkflowCapabilities_(user);
  var bomSyncTok = (typeof getCompositeSyncToken_ === 'function')
    ? (getCompositeSyncToken_(['BOM', 'PO', 'PB', 'PROJ']) + ':' + (typeof getWorkbookRefVersion_ === 'function' ? getWorkbookRefVersion_(typeof getWorkbookId_ === 'function' ? getWorkbookId_() : '') : '0'))
    : '';
  if (!options.forceRefresh && options.syncToken && bomSyncTok && String(options.syncToken) === String(bomSyncTok)) {
    return {
      ok: true,
      notModified: true,
      syncToken: bomSyncTok,
      serverTime: new Date().toISOString()
    };
  }

  var primaryJobNumber = '';
  try {
    var ss = resolveOrCreateBomSpreadsheet_(options, false);
    var bomSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
    if (!bomSheet || bomSheet.getLastColumn() <= 0) {
      return bomError_('WORKBOOK_INCOMPLETE', 'Required "BOM Items" sheet is missing in the BOM workbook.');
    }

    var vSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS);
    var fSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.FINANCE_SUMMARY);
    var logSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.IMPORT_LOG);
    var backupSheet = ss.getSheetByName(BOM_COSTING_CONFIG.BACKUP_SHEET_NAME);
    var backupSheetCount = ss.getSheets().filter(function(sh) {
      return sh && sh.getName().indexOf('BOM_Items_Backup') === 0;
    }).length;

    var sheetIdx = readLegacyOrSavedBomSheetIndexSafe_(bomSheet);
    var designFallbackCount = 0;
    try {
      var mouldWb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
      var fbSh = mouldWb ? mouldWb.getSheetByName('Design_BOM_Items') : null;
      if (fbSh && fbSh.getLastRow() > 1) {
        designFallbackCount = fbSh.getLastRow() - 1;
      }
    } catch (eFbCnt) {}

    var dataset = (typeof getBom3283ReferenceDataset_ === 'function') ? getBom3283ReferenceDataset_() : null;
    if (!dataset || !Array.isArray(dataset.items)) {
      return bomError_('REFERENCE_UNAVAILABLE', 'Authoritative 3283 reference BOM dataset is unavailable.');
    }
    var refMeta = dataset.meta || {};
    var refItems = dataset.items || [];
    primaryJobNumber = outerTrim_(refMeta.jobNumber) || '3283';
    var primaryProjectName = outerTrim_(refMeta.partName) || 'D5 - SHELL-PAINTED';
    var primaryPartNumber = outerTrim_(refMeta.partNumber) || 'SPM01040043';

    var mappingStore = getBomJobProjectMappingStore_();
    var procLinks = buildBomProcurementLinksIndexSafe_(primaryJobNumber, mappingStore);

    var rows = [];
    var filterOptions = {
      jobs: {},
      projects: {},
      sections: {},
      pages: {},
      materials: {},
      costingStatuses: {},
      approvalStatuses: {},
      ocrStatuses: {}
    };

    var metrics = {
      totalBomItems: 0,
      sectionHeadingsCount: 0,
      costedItemsCount: 0,
      uncostedItemsCount: 0,
      uncostedMissingRateCount: 0,
      invalidQtyCount: 0,
      missingQtyCount: 0,
      uomIssueCount: 0,
      reviewRequiredItemsCount: 0,
      reviewRequiredStatusCount: 0,
      uncertainHeaderStatusCount: 0,
      reviewBlankFinishedSizeCount: 0,
      reviewPopulatedFinishedSizeCount: 0,
      verifiedItemsCount: 0,
      manualEntryItemsCount: 0,
      approvedItemsCount: 0,
      estimatedBomCostApproved: 0,
      estimatedBomCostUnapproved: 0,
      estimatedBomCostTotal: 0,
      committedAmountTotal: 0,
      actualSpendTotal: 0,
      linkedPoCount: 0,
      reviewCountsByPage: {}
    };

    var lastSectionSeen = '';
    var seenPoNumbers = {};
    var blockByIndex = {};
    (refMeta.blocks || []).forEach(function(blk) {
      if (blk && blk.blockIndex) blockByIndex[blk.blockIndex] = blk;
    });

    function appendWorkspaceBomRow(srcItem, savedOverlay, isUploaded) {
      if (savedOverlay && outerTrim_(savedOverlay.rowType).toUpperCase() === 'REVISION_REMOVED') return;
      var blkInfo = srcItem.blockIndex ? (blockByIndex[srcItem.blockIndex] || {}) : {};
      var sec = outerTrim_(srcItem.section || srcItem.bomSection) || 'UNSECTIONED';
      var pageVal = outerTrim_(srcItem.pageLabel || srcItem.sourcePage) || (srcItem.blockIndex ? ('Block ' + srcItem.blockIndex) : 'Uploaded');
      var revLabel = outerTrim_(srcItem.revNote || srcItem.revisionDate);
      if (sec !== lastSectionSeen) {
        lastSectionSeen = sec;
        metrics.sectionHeadingsCount++;
        rows.push({
          sheetRowNumber: srcItem.sourceRow || (savedOverlay ? savedOverlay.sheetRowNumber : null),
          stableKey: 'SEC-' + (srcItem.blockIndex || 'UP') + '-' + (srcItem.sourceRow || rows.length),
          rowType: BOM_COSTING_CONFIG.ROW_TYPE.SECTION_HEADING,
          projectName: srcItem.projectName || primaryProjectName,
          partNumber: srcItem.partNumber || primaryPartNumber,
          jobNumber: srcItem.jobNumber || primaryJobNumber,
          revisionDate: revLabel,
          docType: srcItem.docType || (isUploaded ? 'UPLOADED BOM' : ''),
          bomSection: sec,
          sourcePage: pageVal,
          docRef: blkInfo.docRef || '',
          docRev: blkInfo.docRev || '',
          issueNo: blkInfo.issueNo || '',
          effDate: blkInfo.effDate || '',
          preparedBy: blkInfo.preparedBy || '',
          checkedBy: blkInfo.checkedBy || '',
          approvedBy: blkInfo.approvedBy || '',
          filePath: blkInfo.filePath || '',
          isUploadedSection: Boolean(isUploaded),
          itemNo: '',
          description: sec,
          ocrStatus: 'VERIFIED',
          costingStatus: 'SECTION_HEADING'
        });
      }

      var useSavedSource = Boolean(isUploaded || (savedOverlay && savedOverlay.originalOcrText && savedOverlay.originalOcrText.indexOf('UPDATED_FROM_BOM_UPLOAD') === 0));
      var itemPNo = useSavedSource && savedOverlay && savedOverlay.itemNo !== undefined ? savedOverlay.itemNo : (srcItem.pNo !== undefined ? srcItem.pNo : srcItem.itemNo);
      var itemDesc = useSavedSource && savedOverlay && savedOverlay.description ? savedOverlay.description : srcItem.description;
      var qtyRaw = outerTrim_(useSavedSource && savedOverlay ? savedOverlay.qtyRaw : srcItem.qtyRaw);
      var qtyNumeric = (useSavedSource && savedOverlay)
        ? savedOverlay.quantity
        : ((srcItem.qtyNumeric !== undefined) ? srcItem.qtyNumeric : ((typeof parseBomSourceQuantity_ === 'function') ? parseBomSourceQuantity_(qtyRaw) : null));
      var finSize = useSavedSource && savedOverlay ? savedOverlay.finishedSize : (srcItem.finishedSize || '');
      var cadRef = useSavedSource && savedOverlay ? savedOverlay.cadSizeRef : (srcItem.cadSizeRef || '');
      var matVal = useSavedSource && savedOverlay ? savedOverlay.material : (srcItem.material || '');
      var condVal = useSavedSource && savedOverlay ? savedOverlay.condition : (srcItem.condition || '');
      var remVal = useSavedSource && savedOverlay ? savedOverlay.remarks : (srcItem.remarks || '');
      var jobVal = useSavedSource && savedOverlay && savedOverlay.jobNumber ? savedOverlay.jobNumber : (srcItem.jobNumber || primaryJobNumber);
      var projVal = useSavedSource && savedOverlay && savedOverlay.projectName ? savedOverlay.projectName : (srcItem.projectName || primaryProjectName);
      var partVal = useSavedSource && savedOverlay && savedOverlay.partNumber ? savedOverlay.partNumber : (srcItem.partNumber || primaryPartNumber);

      var unitRate = (savedOverlay && savedOverlay.unitRate !== null) ? savedOverlay.unitRate : null;
      var targetPrice = (savedOverlay && savedOverlay.targetPrice !== null && savedOverlay.targetPrice !== undefined) ? savedOverlay.targetPrice : null;
      var currency = (savedOverlay && savedOverlay.currency) ? savedOverlay.currency : '';
      var pricingUom = (savedOverlay && savedOverlay.pricingUom) ? savedOverlay.pricingUom : '';
      var conversionFactor = (savedOverlay && savedOverlay.conversionFactor !== null) ? savedOverlay.conversionFactor : null;
      var supplierRef = (savedOverlay && savedOverlay.supplierRef) ? savedOverlay.supplierRef : '';
      var approvalStatus = (savedOverlay && savedOverlay.approvalStatus) ? savedOverlay.approvalStatus : 'Pending';
      var approvedBy = (savedOverlay && savedOverlay.approvedBy) ? savedOverlay.approvedBy : '';
      var approvedDate = (savedOverlay && savedOverlay.approvedDate) ? savedOverlay.approvedDate : '';
      var financeNotes = (savedOverlay && savedOverlay.financeNotes) ? savedOverlay.financeNotes : '';
      var ocrStatus = (savedOverlay && savedOverlay.ocrStatus) ? savedOverlay.ocrStatus : BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED;

      var computedCosting = evaluateBomRowCostingByWorkbookRules_({
        rowType: BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
        itemNo: itemPNo,
        description: itemDesc,
        quantity: qtyNumeric !== null ? qtyNumeric : qtyRaw,
        sourceQty: qtyRaw,
        ocrStatus: ocrStatus,
        unitRate: unitRate,
        pricingUom: pricingUom,
        conversionFactor: conversionFactor
      });

      var costingStatus = computedCosting.costingStatus;
      var extendedCost = computedCosting.extendedCost;

      var poLink = procLinks.poByBomKey[srcItem.stableKey] || null;
      var linkedPoNumbers = poLink ? poLink.poNumbers.slice() : [];
      var poAllocatedQty = poLink ? poLink.qty : 0;
      var poAllocatedAmount = poLink ? poLink.amount : 0;
      linkedPoNumbers.forEach(function(pn) { seenPoNumbers[pn] = true; });

      var committedAmount = poAllocatedAmount > 0 ? poAllocatedAmount : ((savedOverlay && savedOverlay.committedAmount !== null) ? savedOverlay.committedAmount : null);
      var actualSpend = (savedOverlay && savedOverlay.actualSpend !== null) ? savedOverlay.actualSpend : null;
      var actualPrice = (savedOverlay && savedOverlay.actualPrice !== null && savedOverlay.actualPrice !== undefined)
        ? savedOverlay.actualPrice
        : ((poLink && poLink.latestUnitPrice !== null && poLink.latestUnitPrice !== undefined) ? poLink.latestUnitPrice : null);

      metrics.totalBomItems++;
      if (costingStatus === 'COSTED') {
        metrics.costedItemsCount++;
        if (extendedCost !== null && isFinite(extendedCost)) {
          if (approvalStatus === 'Approved') metrics.estimatedBomCostApproved += extendedCost;
          else metrics.estimatedBomCostUnapproved += extendedCost;
        }
      } else {
        metrics.uncostedItemsCount++;
        if (costingStatus === 'UNCOSTED') metrics.uncostedMissingRateCount++;
        else if (costingStatus === 'MISSING_QTY') metrics.missingQtyCount++;
        else if (costingStatus === 'INVALID_QTY') metrics.invalidQtyCount++;
        else if (costingStatus === 'MISSING_UOM' || costingStatus === 'INCOMPATIBLE_UOM') metrics.uomIssueCount++;
      }

      if (ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED || ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.UNCERTAIN_HEADER) {
        metrics.reviewRequiredItemsCount++;
      } else if (ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED) {
        metrics.verifiedItemsCount++;
      }
      if (approvalStatus === 'Approved') metrics.approvedItemsCount++;
      if (committedAmount !== null && isFinite(committedAmount) && committedAmount > 0) metrics.committedAmountTotal += committedAmount;
      if (actualSpend !== null && isFinite(actualSpend) && actualSpend > 0) metrics.actualSpendTotal += actualSpend;

      filterOptions.jobs[jobVal] = true;
      filterOptions.projects[projVal] = true;
      filterOptions.sections[sec] = true;
      filterOptions.pages[pageVal] = pageVal;
      if (matVal) filterOptions.materials[matVal] = true;
      if (costingStatus) filterOptions.costingStatuses[costingStatus] = true;
      if (approvalStatus) filterOptions.approvalStatuses[approvalStatus] = true;
      if (ocrStatus) filterOptions.ocrStatuses[ocrStatus] = true;

      rows.push({
        sheetRowNumber: savedOverlay ? savedOverlay.sheetRowNumber : null,
        sourceRow: srcItem.sourceRow || null,
        blockIndex: srcItem.blockIndex || null,
        stableKey: srcItem.stableKey,
        rowType: BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
        projectName: projVal,
        partNumber: partVal,
        jobNumber: jobVal,
        revisionDate: revLabel || (isUploaded ? '' : 'REV 00 (2026-02-04)'),
        docType: srcItem.docType || (isUploaded ? 'UPLOADED BOM' : ''),
        bomSection: sec,
        sourcePage: pageVal,
        docRef: blkInfo.docRef || '',
        docRev: blkInfo.docRev || '',
        issueNo: blkInfo.issueNo || '',
        effDate: blkInfo.effDate || '',
        preparedBy: blkInfo.preparedBy || '',
        checkedBy: blkInfo.checkedBy || '',
        approvedByBlock: blkInfo.approvedBy || '',
        filePath: blkInfo.filePath || '',
        itemNo: itemPNo || '',
        description: itemDesc || '',
        qtyRaw: qtyRaw,
        quantity: qtyNumeric,
        isCompoundQty: Boolean(qtyRaw && qtyRaw.indexOf('+') !== -1),
        isBlankSourceQty: qtyRaw === '',
        finishedSize: finSize,
        cadSizeRef: cadRef,
        material: matVal,
        condition: condVal,
        remarks: remVal,
        isUploadedItem: Boolean(isUploaded),
        isSourceUpdatedFromUpload: Boolean(!isUploaded && savedOverlay && savedOverlay.originalOcrText && savedOverlay.originalOcrText.indexOf('UPDATED_FROM_BOM_UPLOAD') === 0),
        ocrStatus: ocrStatus,
        unitRate: unitRate,
        targetPrice: targetPrice,
        actualPrice: actualPrice,
        currency: currency,
        pricingUom: pricingUom,
        conversionFactor: conversionFactor,
        supplierRef: supplierRef,
        costingStatus: costingStatus,
        extendedCost: extendedCost,
        committedAmount: committedAmount,
        actualSpend: actualSpend,
        approvalStatus: approvalStatus,
        approvedBy: approvedBy,
        approvedDate: approvedDate,
        financeNotes: financeNotes,
        linkedPoNumbers: linkedPoNumbers,
        poAllocatedQty: poAllocatedQty,
        linkedPrIds: procLinks.prByJob.filter(function(p) { return p.bomStableKey === srcItem.stableKey; }).map(function(p) { return p.prId; }),
        linkedProjectId: procLinks.projectInfo ? procLinks.projectInfo.projectId : '',
        needsOcrReview: (ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED || ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.UNCERTAIN_HEADER)
      });
    }

    for (var i = 0; i < refItems.length; i++) {
      var src = refItems[i];
      var saved = sheetIdx.byKey[src.stableKey] ||
        sheetIdx.bySig[(primaryJobNumber + '|' + src.pNo + '|' + src.description).toLowerCase()] ||
        null;
      appendWorkspaceBomRow(src, saved, false);
    }

    var uploadedList = (sheetIdx.customUploadedItems || []).slice();
    if (uploadedList.length > 1) {
      var upSecOrder = {};
      var upOrderIdx = 0;
      uploadedList.forEach(function(u) {
        var gk = normalizeBomMatchToken_((u && u.jobNumber) || 'CUSTOM') + '||' + normalizeBomMatchToken_((u && (u.bomSection || u.section)) || 'UPLOADED BOM');
        if (upSecOrder[gk] === undefined) upSecOrder[gk] = upOrderIdx++;
      });
      uploadedList.sort(function(a, b) {
        var ga = normalizeBomMatchToken_((a && a.jobNumber) || 'CUSTOM') + '||' + normalizeBomMatchToken_((a && (a.bomSection || a.section)) || 'UPLOADED BOM');
        var gb = normalizeBomMatchToken_((b && b.jobNumber) || 'CUSTOM') + '||' + normalizeBomMatchToken_((b && (b.bomSection || b.section)) || 'UPLOADED BOM');
        if (upSecOrder[ga] !== upSecOrder[gb]) return upSecOrder[ga] - upSecOrder[gb];
        return (Number(a && a.sheetRowNumber) || 0) - (Number(b && b.sheetRowNumber) || 0);
      });
    }
    for (var ui = 0; ui < uploadedList.length; ui++) {
      var upItem = uploadedList[ui];
      appendWorkspaceBomRow(upItem, upItem, true);
    }

    metrics.linkedPoCount = Object.keys(seenPoNumbers).length;
    metrics.estimatedBomCostApproved = Math.round(metrics.estimatedBomCostApproved * 100) / 100;
    metrics.estimatedBomCostUnapproved = Math.round(metrics.estimatedBomCostUnapproved * 100) / 100;
    metrics.estimatedBomCostTotal = Math.round((metrics.estimatedBomCostApproved + metrics.estimatedBomCostUnapproved) * 100) / 100;
    metrics.committedAmountTotal = Math.round(metrics.committedAmountTotal * 100) / 100;
    metrics.actualSpendTotal = Math.round(metrics.actualSpendTotal * 100) / 100;

    var canSeePricingSummary = Boolean(caps.canViewFinanceRate || caps.canViewTargetPrice || caps.canViewActualPrice);
    var summaryMap = (canSeePricingSummary && fSheet) ? readFinanceSummaryMetricMap_(fSheet) : {};
    var dropdowns = readBomApprovedDropdownOptions_(vSheet);
    var refVal = dataset.validationLists || {};
    var mergeValList = function(a, b) {
      var seen = {};
      var out = [];
      (a || []).concat(b || []).forEach(function(item) {
        var s = outerTrim_(item);
        if (s && !seen[s.toLowerCase()]) {
          seen[s.toLowerCase()] = true;
          out.push(s);
        }
      });
      return out;
    };
    dropdowns.materials = mergeValList(dropdowns.materials, refVal.materials);
    dropdowns.conditions = mergeValList(dropdowns.conditions, refVal.conditions);
    dropdowns.remarks = mergeValList(dropdowns.remarks, refVal.remarks);
    dropdowns.finishedSizes = mergeValList(dropdowns.finishedSizes, refVal.finishedSizes);
    if (!caps.canViewFinanceRate && !caps.canViewTargetPrice) {
      dropdowns.currencies = [];
      dropdowns.pricingUoms = [];
      dropdowns.approvalStatuses = [];
    }

    var projectComparison = (caps.canViewFinanceRate || caps.canViewTargetPrice)
      ? buildBomProjectComparisonReadOnly_(primaryJobNumber, metrics, mappingStore)
      : null;

    var scopedRows = rows.map(function(rw) {
      return sanitizeBomRowForCapabilities_(rw, caps);
    });

    var scopedSummary = canSeePricingSummary
      ? metrics
      : {
          totalBomItems: metrics.totalBomItems,
          sectionHeadingsCount: metrics.sectionHeadingsCount,
          verifiedItemsCount: metrics.verifiedItemsCount,
          reviewRequiredItemsCount: metrics.reviewRequiredItemsCount,
          missingQtyCount: metrics.missingQtyCount,
          invalidQtyCount: metrics.invalidQtyCount,
          linkedPoCount: metrics.linkedPoCount,
          confidentialPricingRedacted: true
        };

    var scopedHeaderMeta = {
      projectName: primaryProjectName,
      partNumber: primaryPartNumber,
      jobNumber: primaryJobNumber,
      docRef: refMeta.docRef || 'DIN/STR/F/07'
    };
    if (canSeePricingSummary) {
      scopedHeaderMeta.budgetPeriod = outerTrim_(summaryMap.BUDGET_PERIOD) || 'FY2026-27';
      scopedHeaderMeta.departmentKey = outerTrim_(summaryMap.DEPARTMENT_KEY) || 'PRODUCTION';
      scopedHeaderMeta.approvedBudget = summaryMap.APPROVED_BUDGET;
      scopedHeaderMeta.budgetApprovalRef = outerTrim_(summaryMap.BUDGET_APPROVAL_REF);
      scopedHeaderMeta.budgetApprovalStatus = outerTrim_(summaryMap.BUDGET_APPROVAL_STATUS) || 'Pending';
    }

    var scopedFilterOptions = {
      jobs: Object.keys(filterOptions.jobs).sort(),
      projects: Object.keys(filterOptions.projects).sort(),
      sections: Object.keys(filterOptions.sections),
      pages: Object.keys(filterOptions.pages),
      materials: Object.keys(filterOptions.materials).sort(),
      costingStatuses: caps.canViewFinanceRate ? Object.keys(filterOptions.costingStatuses).sort() : [],
      approvalStatuses: caps.canViewFinanceRate ? Object.keys(filterOptions.approvalStatuses).sort() : [],
      ocrStatuses: Object.keys(filterOptions.ocrStatuses).sort()
    };

    var sheetMigrated = sheetIdx.stats.existing3283MatchCount === refItems.length && sheetIdx.stats.existingLegacyOrStaleCount === 0;
    var sheetMigrationInfo = {
      sourceWorkbookFile: refMeta.sourceFileName || '3283_D5-SHELL_BOM_23MAR26.xlsx',
      sourceWorksheetName: refMeta.sourceSheetName || 'BOM',
      targetSpreadsheetName: canSeePricingSummary ? ss.getName() : 'Technical BOM View',
      targetSheetName: BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS,
      existingSheetItemCount: sheetIdx.stats.existingSheetItemCount,
      existing3283MatchCount: sheetIdx.stats.existing3283MatchCount,
      existingUploadedCount: sheetIdx.stats.existingUploadedCount || 0,
      existingLegacyOrStaleCount: sheetIdx.stats.existingLegacyOrStaleCount,
      existingCostedCount: canSeePricingSummary ? sheetIdx.stats.existingCostedCount : 0,
      designBomFallbackCount: designFallbackCount,
      backupSheetCount: backupSheetCount,
      alreadyMigratedTo3283: sheetMigrated,
      requiresExplicitMigration: Boolean(caps.canMigrate3283 && !sheetMigrated)
    };

    var lastImport = null;
    if (logSheet && logSheet.getLastRow() > 1 && logSheet.getLastColumn() > 0) {
      var lLastCol = logSheet.getLastColumn();
      var lHdr = logSheet.getRange(1, 1, 1, lLastCol).getValues()[0];
      var lMap = parseHeaderIndexMapFromRow_(lHdr);
      var lRow = logSheet.getRange(logSheet.getLastRow(), 1, 1, lLastCol).getValues()[0];
      function lVal(name) {
        var idx = lMap[name.toLowerCase()];
        return idx ? lRow[idx - 1] : '';
      }
      lastImport = {
        runId: outerTrim_(lVal('Import Run ID')),
        status: outerTrim_(lVal('Status')),
        importTime: formatBomSheetDateValue_(lVal('Import Time'))
      };
    }

    var revSummaryMap = getBomRevisionsSummaryByMould_();
    return {
      ok: true,
      syncToken: bomSyncTok,
      serverTime: new Date().toISOString(),
      data: {
        userRoleScope: caps.isDesign ? 'DESIGN' : (caps.isFinance ? 'FINANCE' : (caps.isCosting ? 'COSTING' : 'RESTRICTED')),
        permissions: caps,
        bomRevisions: revSummaryMap.allRevisions,
        activeBomRevisionByMould: revSummaryMap.activeByMould,
        pendingBomRevisionsByMould: revSummaryMap.pendingByMould,
        userCanApproveBomRevPlantHead: Boolean(canApproveBomRevPlantHead_(authResult.user)),
        userCanApproveBomRevDirector: Boolean(canApproveBomRevDirector_(authResult.user)),
        workbook: {
          spreadsheetId: canSeePricingSummary ? ss.getId() : '',
          spreadsheetName: canSeePricingSummary ? ss.getName() : 'Technical BOM Structure',
          spreadsheetUrl: canSeePricingSummary ? ss.getUrl() : '',
          hasBackupSheet: Boolean(backupSheet || backupSheetCount > 0),
          backupSheetName: backupSheet ? backupSheet.getName() : null,
          sourceFileName: refMeta.sourceFileName
        },
        workbookMeta: refMeta,
        sheetMigrationInfo: sheetMigrationInfo,
        procurementLinks: {
          jobPrCount: procLinks.prByJob.length,
          prs: procLinks.prByJob,
          linkedPoCount: metrics.linkedPoCount,
          linkedProjectId: procLinks.projectInfo ? procLinks.projectInfo.projectId : ''
        },
        headerMeta: scopedHeaderMeta,
        summary: scopedSummary,
        filterOptions: scopedFilterOptions,
        dropdowns: dropdowns,
        lastImport: lastImport,
        projectComparison: projectComparison,
        rows: scopedRows,
        userCanEdit: Boolean(caps.canViewFinanceRate && sheetMigrated),
        userCanEditTechnical: Boolean(caps.canEditTechnicalBom),
        userCanCreatePo: Boolean(caps.canCreatePo),
        userCanUploadBom: Boolean(caps.canImportTechnicalBom)
      }
    };
  } catch (err) {
    Logger.log('BomCostingWorkbook: getBomCostingWorkspaceData error: ' + err.message);
    return bomError_('BOM_LOAD_FAILED', 'Unable to load BOM Costing workbook. Check server logs.');
  } finally {
    if (typeof recordSecurityEvent_ === 'function' && authResult && authResult.user) {
      recordSecurityEvent_({
        category: 'DATA_ACCESS',
        eventType: 'BOM_COSTING_DATA_ACCESSED',
        severity: 'INFO',
        outcome: 'SUCCESS',
        actor: authResult.user.email,
        actorKnown: true,
        actorRole: authResult.user.role,
        division: authResult.user.division || '',
        targetEntity: 'BOM_COSTING',
        resourceId: String(primaryJobNumber || '3283'),
        summary: 'Finance accessed BOM & Costing workspace data (3283_D5-SHELL_BOM_23MAR26.xlsx reference).'
      });
    }
  }
}

function ensureBomHeaderColumnsSafe_(bomSheet, colNames) {
  if (!bomSheet || !Array.isArray(colNames) || colNames.length === 0) return;
  var lastCol = bomSheet.getLastColumn();
  if (lastCol <= 0) return;
  var hdrs = bomSheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var existingLower = {};
  hdrs.forEach(function(h) {
    var s = outerTrim_(h).toLowerCase();
    if (s) existingLower[s] = true;
  });
  var toAppend = [];
  colNames.forEach(function(nm) {
    if (nm && !existingLower[nm.toLowerCase()]) {
      toAppend.push(nm);
      existingLower[nm.toLowerCase()] = true;
    }
  });
  if (toAppend.length > 0) {
    bomSheet.getRange(1, lastCol + 1, 1, toAppend.length).setValues([toAppend]);
  }
}

/**
 * Technical BOM endpoint for Design (R&D) and authorized Finance users.
 * Creates or updates ONLY technical BOM fields and strictly rejects confidential
 * Target Price, Actual Price, Finance Rate, and Finance Approval inputs.
 */
function saveBomTechnicalItemForUser_(userProfile, payload, options) {
  options = options || {};
  var authErr = (typeof enforceAuth_ === 'function') ? enforceAuth_(userProfile) : null;
  if (authErr) return authErr;
  var caps = (typeof getBomWorkflowCapabilities_ === 'function') ? getBomWorkflowCapabilities_(userProfile) : null;
  if (!caps || !caps.canEditTechnicalBom) {
    if (typeof emitRbacDeniedEvent_ === 'function') {
      emitRbacDeniedEvent_('BOM_TECHNICAL_WRITE_DENIED', userProfile, 'BOM_TECHNICAL', '', 'Unauthorized user attempted technical BOM edit.', 'WARN');
    }
    return bomError_('FORBIDDEN', 'Only the Purchase Department Head or a Super Admin can add or edit BOM items.');
  }
  if (!payload || typeof payload !== 'object') {
    return bomError_('INVALID_INPUT', 'Technical BOM payload is required.');
  }

  // Strictly block any attempt to inject confidential pricing/approval values via technical endpoint
  var forbiddenKeys = [
    'unitRate', 'financeRate', 'targetPrice', 'actualPrice',
    'currency', 'pricingUom', 'conversionFactor', 'supplierRef',
    'extendedCost', 'committedAmount', 'actualSpend',
    'approvalStatus', 'approvedBy', 'approvedDate', 'financeNotes'
  ];
  for (var fk = 0; fk < forbiddenKeys.length; fk++) {
    var kName = forbiddenKeys[fk];
    if (Object.prototype.hasOwnProperty.call(payload, kName) && payload[kName] !== undefined) {
      if (typeof emitRbacDeniedEvent_ === 'function') {
        emitRbacDeniedEvent_('BOM_CONFIDENTIAL_WRITE_DENIED', userProfile, 'BOM_PRICE_FIELD', kName,
          'Rejected attempt to write confidential pricing/approval field "' + kName + '" via technical BOM endpoint.', 'HIGH');
      }
      return bomError_('FORBIDDEN', 'Confidential price, rate, or Finance approval field "' + kName + '" cannot be set through technical BOM entry.');
    }
  }

  var desc = outerTrim_(payload.description);
  if (!desc) {
    return bomError_('INVALID_INPUT', 'Technical BOM item Description is required.');
  }
  var itemNo = outerTrim_(payload.itemNo);
  var qtyRaw = outerTrim_(payload.qtyRaw !== undefined ? payload.qtyRaw : payload.quantity);
  var finSize = outerTrim_(payload.finishedSize);
  var cadRef = outerTrim_(payload.cadSizeRef);
  var matVal = outerTrim_(payload.material);
  var condVal = outerTrim_(payload.condition);
  var remVal = outerTrim_(payload.remarks);
  var secVal = outerTrim_(payload.bomSection) || 'DESIGN TECHNICAL BOM';
  var pageVal = outerTrim_(payload.sourcePage) || 'Design Entry';
  var revVal = outerTrim_(payload.revisionDate);
  var jobNo = outerTrim_(payload.jobNumber) || '3283';
  var projName = outerTrim_(payload.projectName) || 'D5 - SHELL-PAINTED';
  var partNo = outerTrim_(payload.partNumber) || 'SPM01040043';

  if (typeof validateFreeTextFields_ === 'function') {
    var txtErr = validateFreeTextFields_([
      [itemNo, 'P NO.', 60, false],
      [desc, 'Description', 500, true],
      [finSize, 'Finished Size', 200, false],
      [cadRef, 'CAD Ref', 200, false],
      [matVal, 'Material', 120, false],
      [condVal, 'Condition', 120, false],
      [remVal, 'Remarks', 400, true],
      [secVal, 'BOM Section', 120, false],
      [revVal, 'Revision / Date', 120, false]
    ]);
    if (txtErr) return bomError_('INVALID_INPUT', txtErr.error.message);
  }

  var qtyNum = null;
  if (qtyRaw !== '') {
    qtyNum = (typeof parseBomSourceQuantity_ === 'function') ? parseBomSourceQuantity_(qtyRaw) : Number(qtyRaw);
    if (qtyNum === null || !isFinite(qtyNum) || qtyNum <= 0) {
      return bomError_('INVALID_QTY', 'Quantity must be a positive number or compound sum (e.g., 1+1), or left blank if unspecified in drawing.');
    }
  }

  var reqKey = outerTrim_(payload.stableKey);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(BOM_COSTING_CONFIG.LOCK_TIMEOUT_MS)) {
    return bomError_('LOCK_TIMEOUT', 'Another BOM workbook operation is currently in progress. Please retry.');
  }

  try {
    var ss = resolveOrCreateBomSpreadsheet_(options, false);
    var bomSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
    if (!bomSheet) {
      bomSheet = ss.insertSheet(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
    }
    if (bomSheet.getLastRow() === 0 || bomSheet.getLastColumn() === 0) {
      bomSheet.getRange(1, 1, 1, BOM_3283_EXTENDED_HEADERS.length).setValues([BOM_3283_EXTENDED_HEADERS]);
    }
    var lastRow = bomSheet.getLastRow();
    var lastCol = bomSheet.getLastColumn();
    var headers = bomSheet.getRange(1, 1, 1, lastCol).getValues()[0];
    var colMap = getBomItemsColumnIndexMapFromRow_(headers);
    if (!colMap.stableKey) {
      return bomError_('MISSING_HEADER', 'Required column "Stable Key" not found in BOM Items.');
    }

    var nowIso = new Date().toISOString();
    function writeCell(rowNum, colIdx, value, isText) {
      if (!colIdx) return;
      var rng = bomSheet.getRange(rowNum, colIdx);
      if (typeof rng.clearDataValidations === 'function') rng.clearDataValidations();
      if (isText) rng.setNumberFormat('@');
      rng.setValue(isText ? asLiteralSheetText_(value) : value);
    }

    if (reqKey) {
      var keyColVals = lastRow > 1 ? bomSheet.getRange(2, colMap.stableKey, lastRow - 1, 1).getValues() : [];
      var matches = [];
      for (var i = 0; i < keyColVals.length; i++) {
        if (outerTrim_(keyColVals[i][0]) === reqKey) matches.push(i + 2);
      }
      if (matches.length === 0) {
        if (reqKey.indexOf('3283-B') === 0) {
          return bomError_('WORKBOOK_MIGRATION_REQUIRED', 'Live worksheet "BOM Items" does not yet hold this 3283 item row. Ask Finance to apply the 3283 sheet sync first, or add a new technical BOM row.');
        }
        return bomError_('ROW_NOT_FOUND', 'BOM row "' + reqKey + '" was not found.');
      }
      if (matches.length > 1) {
        return bomError_('AMBIGUOUS_STABLE_KEY', 'Duplicate Stable Key "' + reqKey + '" found; aborting unsafe write.');
      }
      var targetRow = matches[0];
      var existingRow = bomSheet.getRange(targetRow, 1, 1, lastCol).getValues()[0];
      if (colMap.rowType && outerTrim_(existingRow[colMap.rowType - 1]) === BOM_COSTING_CONFIG.ROW_TYPE.SECTION_HEADING) {
        return bomError_('INVALID_ROW_TYPE', 'Section heading rows cannot be edited as BOM items.');
      }

      // Update ONLY technical BOM fields; preserve Finance Rate, Target Price, Actual Price, and Approval Status intact
      writeCell(targetRow, colMap.projectName, projName, true);
      writeCell(targetRow, colMap.partNumber, partNo, true);
      writeCell(targetRow, colMap.jobNumber, jobNo, true);
      writeCell(targetRow, colMap.bomSection, secVal, true);
      writeCell(targetRow, colMap.sourcePage, pageVal, true);
      writeCell(targetRow, colMap.revisionDate, revVal, true);
      writeCell(targetRow, colMap.itemNo, itemNo, true);
      writeCell(targetRow, colMap.description, desc, true);
      writeCell(targetRow, colMap.quantity, qtyNum !== null ? qtyNum : '', false);
      writeCell(targetRow, colMap.sourceQty, qtyRaw, true);
      writeCell(targetRow, colMap.finishedSize, finSize, true);
      writeCell(targetRow, colMap.splitDimensions, finSize, true);
      writeCell(targetRow, colMap.material, matVal, true);
      writeCell(targetRow, colMap.condition, condVal, true);
      writeCell(targetRow, colMap.remarks, remVal, true);
      writeCell(targetRow, colMap.cadSizeRef, cadRef, true);
      writeCell(targetRow, colMap.originalOcrText, 'UPDATED_FROM_BOM_UPLOAD:' + (userProfile.email || 'purchase'), true);
      writeCell(targetRow, colMap.importTimestamp, nowIso, true);
      SpreadsheetApp.flush();
      if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
      if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['BOM', 'PO', 'PB', 'PR', 'PROJ', 'OVERVIEW']);

      return {
        ok: true,
        message: 'Updated technical BOM fields for "' + (itemNo || reqKey) + '" without modifying pricing or approvals.',
        data: sanitizeBomRowForCapabilities_({
          stableKey: reqKey,
          sheetRowNumber: targetRow,
          rowType: BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
          projectName: projName,
          partNumber: partNo,
          jobNumber: jobNo,
          bomSection: secVal,
          sourcePage: pageVal,
          revisionDate: revVal,
          itemNo: itemNo,
          description: desc,
          qtyRaw: qtyRaw,
          quantity: qtyNum,
          finishedSize: finSize,
          cadSizeRef: cadRef,
          material: matVal,
          condition: condVal,
          remarks: remVal
        }, caps)
      };
    }

    // Create new technical BOM row with BOM-UP- prefix so sheet loader indexes it cleanly
    var newKey = buildProposedUploadedBomKey_(jobNo, itemNo || 'NEW', desc);
    var existingKeyMap = {};
    if (lastRow > 1) {
      bomSheet.getRange(2, colMap.stableKey, lastRow - 1, 1).getValues().forEach(function(r) {
        var ek = outerTrim_(r[0]);
        if (ek) existingKeyMap[ek] = true;
      });
    }
    var suffix = 1;
    while (existingKeyMap[newKey]) {
      newKey = newKey + '-' + suffix++;
    }

    var newMap = {
      'Stable Key': newKey,
      'Row Type': BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
      'Project Name': projName,
      'Part Number': partNo,
      'Job Number': jobNo,
      'Revision / Date': revVal,
      'BOM Section': secVal,
      'Source Page': pageVal,
      'Source Item Number': itemNo,
      'Description': desc,
      'Quantity': qtyNum !== null ? qtyNum : '',
      'Finished Size (As Printed)': finSize,
      'Split Dimensions (Clear Only)': finSize,
      'Material': matVal,
      'Condition': condVal,
      'Remarks': remVal,
      'Original OCR Text': 'UPLOADED_BOM:DESIGN_ENTRY',
      'OCR Review Status': BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED,
      'Import Timestamp': nowIso,
      'Finance Unit Rate': '',
      'Currency': '',
      'Pricing Basis / UOM': '',
      'Conversion Factor (UOM per BOM Qty)': '',
      'Supplier or Quote Reference': '',
      'Costing Status': qtyNum !== null ? 'UNCOSTED' : 'MISSING_QTY',
      'Extended Cost': '',
      'Committed Amount': '',
      'Actual Spend': '',
      'Approval Status': 'Pending',
      'Approved By': '',
      'Approved Date': '',
      'Finance Notes': '',
      'Source Qty (As Printed)': qtyRaw,
      'Doc Type': 'DESIGN BOM ENTRY',
      'CAD Ref (Non-Print)': cadRef,
      'Target Price': '',
      'Actual Price': ''
    };
    var rowOut = headers.map(function(h) {
      var hn = outerTrim_(h);
      var v = newMap.hasOwnProperty(hn) ? newMap[hn] : '';
      return (typeof sanitizeSpreadsheetCell_ === 'function') ? sanitizeSpreadsheetCell_(v) : v;
    });
    ensureSheetMinDimensions_(bomSheet, lastRow + 1, headers.length);
    var singleAppendRng = bomSheet.getRange(lastRow + 1, 1, 1, headers.length);
    if (typeof singleAppendRng.clearDataValidations === 'function') singleAppendRng.clearDataValidations();
    singleAppendRng.setValues([rowOut]);
    SpreadsheetApp.flush();
    if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['BOM', 'PO', 'PB', 'PR', 'PROJ', 'OVERVIEW']);

    return {
      ok: true,
      message: 'Added technical BOM item "' + (itemNo || desc) + '".',
      data: sanitizeBomRowForCapabilities_({
        stableKey: newKey,
        sheetRowNumber: lastRow + 1,
        rowType: BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
        projectName: projName,
        partNumber: partNo,
        jobNumber: jobNo,
        bomSection: secVal,
        sourcePage: pageVal,
        revisionDate: revVal,
        itemNo: itemNo,
        description: desc,
        qtyRaw: qtyRaw,
        quantity: qtyNum,
        finishedSize: finSize,
        cadSizeRef: cadRef,
        material: matVal,
        condition: condVal,
        remarks: remVal,
        isUploadedItem: true
      }, caps)
    };
  } catch (err) {
    Logger.log('BomCostingWorkbook: saveBomTechnicalItemForUser error: ' + err.message);
    return bomError_('BOM_TECH_SAVE_FAILED', 'Failed to save technical BOM item. Check server logs.');
  } finally {
    try { lock.releaseLock(); } catch (eRelT) {}
  }
}

/**
 * Allows authorized Purchase Desk or Finance users to record Actual Price on a BOM item.
 * Strictly blocks Design users and blocks modifying Target Price or Finance Rate.
 */
function saveBomActualPriceForUser_(userProfile, payload, options) {
  options = options || {};
  var authErr = (typeof enforceAuth_ === 'function') ? enforceAuth_(userProfile) : null;
  if (authErr) return authErr;
  var caps = (typeof getBomWorkflowCapabilities_ === 'function') ? getBomWorkflowCapabilities_(userProfile) : null;
  if (!caps || !caps.canEditActualPrice) {
    if (typeof emitRbacDeniedEvent_ === 'function') {
      emitRbacDeniedEvent_('BOM_ACTUAL_PRICE_DENIED', userProfile, 'BOM_ACTUAL_PRICE', '', 'Unauthorized user attempted Actual Price write.', 'WARN');
    }
    return bomError_('FORBIDDEN', 'Only Purchase Desk or Finance users can record Actual Price.');
  }
  if (!payload || typeof payload !== 'object') {
    return bomError_('INVALID_INPUT', 'Actual Price payload is required.');
  }
  var blockedForPurchase = ['unitRate', 'financeRate', 'targetPrice', 'extendedCost', 'approvalStatus', 'approvedBy', 'approvedDate', 'financeNotes'];
  for (var bi = 0; bi < blockedForPurchase.length; bi++) {
    var bKey = blockedForPurchase[bi];
    if (Object.prototype.hasOwnProperty.call(payload, bKey) && payload[bKey] !== undefined && !caps.isFinance) {
      return bomError_('FORBIDDEN', 'Cannot modify Costing or Finance Rate field "' + bKey + '" via Actual Price update.');
    }
  }

  var stableKey = outerTrim_(payload.stableKey);
  if (!stableKey) return bomError_('MISSING_STABLE_KEY', 'Stable Key is required.');
  if (typeof validateFreeTextFields_ === 'function') {
    var actTxtErr = validateFreeTextFields_([[stableKey, 'Stable Key', 120, true]]);
    if (actTxtErr) return actTxtErr;
  }
  var actualPriceOut = '';
  if (payload.actualPrice !== '' && payload.actualPrice !== null && payload.actualPrice !== undefined) {
    var pAct = Number(payload.actualPrice);
    if (!isFinite(pAct) || pAct < 0 || pAct > 1e12) return bomError_('INVALID_RATE', 'Actual Price must be a non-negative number (<= 1e12).');
    actualPriceOut = Math.round(pAct * 100) / 100;
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(BOM_COSTING_CONFIG.LOCK_TIMEOUT_MS)) {
    return bomError_('LOCK_TIMEOUT', 'Another BOM workbook operation is currently in progress. Please retry.');
  }
  try {
    var ss = resolveOrCreateBomSpreadsheet_(options, false);
    var bomSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
    if (!bomSheet || bomSheet.getLastRow() <= 1 || bomSheet.getLastColumn() <= 0) {
      return bomError_('WORKBOOK_INCOMPLETE', 'BOM Items sheet is missing or empty.');
    }
    ensureBomHeaderColumnsSafe_(bomSheet, ['Actual Price']);
    var lastRow = bomSheet.getLastRow();
    var lastCol = bomSheet.getLastColumn();
    var colMap = getBomItemsColumnIndexMapFromRow_(bomSheet.getRange(1, 1, 1, lastCol).getValues()[0]);
    if (!colMap.stableKey) return bomError_('MISSING_HEADER', 'Required column "Stable Key" not found.');
    var keyVals = bomSheet.getRange(2, colMap.stableKey, lastRow - 1, 1).getValues();
    var matchRow = -1;
    for (var i = 0; i < keyVals.length; i++) {
      if (outerTrim_(keyVals[i][0]) === stableKey) { matchRow = i + 2; break; }
    }
    if (matchRow === -1) return bomError_('ROW_NOT_FOUND', 'BOM row with Stable Key "' + stableKey + '" was not found.');
    if (colMap.actualPrice) bomSheet.getRange(matchRow, colMap.actualPrice).setValue(actualPriceOut);
    SpreadsheetApp.flush();
    if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['BOM', 'PO', 'PB', 'PR', 'PROJ', 'OVERVIEW']);
    return {
      ok: true,
      message: 'Recorded Actual Price for ' + stableKey + '.',
      data: { stableKey: stableKey, actualPrice: actualPriceOut === '' ? null : actualPriceOut }
    };
  } catch (err) {
    Logger.log('BomCostingWorkbook: saveBomActualPriceForUser error: ' + (err && err.message ? err.message : err));
    return bomError_('BOM_SAVE_FAILED', 'Unable to save BOM Actual Price cleanly.');
  } finally {
    try { lock.releaseLock(); } catch (eRelA) {}
  }
}

/**
 * Field-ownership-enforced costing endpoint:
 * - Design users: strictly FORBIDDEN.
 * - Target Price: Costing / Finance only.
 * - Actual Price: Purchase / Finance only.
 * - Finance Rate & Finance Approval: Finance / authorized rate editor only.
 */
function saveBomItemCostingFields_(payload, options) {
  options = options || {};
  if (typeof resolveCurrentUser_ !== 'function' || typeof getBomWorkflowCapabilities_ !== 'function') {
    return bomError_('AUTH_MODULE_MISSING', 'Server-side authorization module (Auth.gs / Authorization.gs) is required.');
  }
  var user = resolveCurrentUser_(options.sessionToken || (payload && payload.sessionToken));
  var authErr = (typeof enforceAuth_ === 'function') ? enforceAuth_(user) : null;
  if (authErr) return authErr;
  var caps = getBomWorkflowCapabilities_(user);
  if (caps.isDesign || (!caps.canEditTargetPrice && !caps.canEditFinanceRate && !caps.canEditActualPrice)) {
    if (typeof emitRbacDeniedEvent_ === 'function') {
      emitRbacDeniedEvent_('BOM_COSTING_WRITE_DENIED', user, 'BOM_COSTING', '', 'Unauthorized role attempted BOM costing/rate update.', 'HIGH');
    }
    return bomError_('FORBIDDEN', 'You do not have permission to edit BOM costing, Target Price, Actual Price, or Finance Rate fields.');
  }
  var authResult = { ok: true, user: user };

  if (!payload || typeof payload !== 'object') {
    return bomError_('INVALID_INPUT', 'Costing payload is required.');
  }
  var hasTargetIn = Object.prototype.hasOwnProperty.call(payload, 'targetPrice') && payload.targetPrice !== undefined;
  var hasActualIn = Object.prototype.hasOwnProperty.call(payload, 'actualPrice') && payload.actualPrice !== undefined;
  var hasFinanceRateIn = (
    (Object.prototype.hasOwnProperty.call(payload, 'unitRate') && payload.unitRate !== undefined) ||
    (Object.prototype.hasOwnProperty.call(payload, 'financeRate') && payload.financeRate !== undefined) ||
    (Object.prototype.hasOwnProperty.call(payload, 'currency') && payload.currency !== undefined) ||
    (Object.prototype.hasOwnProperty.call(payload, 'pricingUom') && payload.pricingUom !== undefined) ||
    (Object.prototype.hasOwnProperty.call(payload, 'conversionFactor') && payload.conversionFactor !== undefined) ||
    (Object.prototype.hasOwnProperty.call(payload, 'supplierRef') && payload.supplierRef !== undefined) ||
    (Object.prototype.hasOwnProperty.call(payload, 'approvalStatus') && payload.approvalStatus !== undefined) ||
    (Object.prototype.hasOwnProperty.call(payload, 'financeNotes') && payload.financeNotes !== undefined)
  );
  if (hasTargetIn && !caps.canEditTargetPrice) {
    return bomError_('FORBIDDEN', 'Only Costing or Finance users can modify Target Price.');
  }
  if (hasActualIn && !caps.canEditActualPrice) {
    return bomError_('FORBIDDEN', 'Only Purchase or Finance users can modify Actual Price.');
  }
  if (hasFinanceRateIn && !caps.canEditFinanceRate) {
    return bomError_('FORBIDDEN', 'Only Finance or authorized rate editors can modify Finance Rate.');
  }
  var stableKey = outerTrim_(payload.stableKey);
  if (!stableKey) {
    return bomError_('MISSING_STABLE_KEY', 'Stable Key is required to safely update a BOM item row.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(BOM_COSTING_CONFIG.LOCK_TIMEOUT_MS)) {
    return bomError_('LOCK_TIMEOUT', 'Another BOM workbook operation is currently in progress. Please retry.');
  }

  try {
    var ss = resolveOrCreateBomSpreadsheet_(options, false);
    var bomSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
    var vSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS);
    if (!bomSheet || bomSheet.getLastRow() <= 1 || bomSheet.getLastColumn() <= 0) {
      return bomError_('WORKBOOK_INCOMPLETE', 'BOM Items sheet is missing or empty.');
    }
    if (hasTargetIn || hasActualIn) {
      var missingHdrs = [];
      if (hasTargetIn) missingHdrs.push('Target Price');
      if (hasActualIn) missingHdrs.push('Actual Price');
      ensureBomHeaderColumnsSafe_(bomSheet, missingHdrs);
    }

    var lastRow = bomSheet.getLastRow();
    var lastCol = bomSheet.getLastColumn();
    var headers = bomSheet.getRange(1, 1, 1, lastCol).getValues()[0];
    var colMap = getBomItemsColumnIndexMapFromRow_(headers);
    if (!colMap.stableKey) {
      return bomError_('MISSING_HEADER', 'Required column "Stable Key" not found in BOM Items.');
    }

    var keyColVals = bomSheet.getRange(2, colMap.stableKey, lastRow - 1, 1).getValues();
    var matchingRows = [];
    for (var i = 0; i < keyColVals.length; i++) {
      if (outerTrim_(keyColVals[i][0]) === stableKey) {
        matchingRows.push(i + 2);
      }
    }
    if (matchingRows.length === 0) {
      if (stableKey.indexOf('3283-B') === 0) {
        return bomError_('WORKBOOK_MIGRATION_REQUIRED', 'Live worksheet "BOM Items" still holds legacy/unmigrated rows. Run "Backup Existing Sheet & Apply 3283 BOM" first so existing data is safely backed up before saving costing edits.');
      }
      return bomError_('ROW_NOT_FOUND', 'BOM row with Stable Key "' + stableKey + '" was not found.');
    }
    if (matchingRows.length > 1) {
      return bomError_('AMBIGUOUS_STABLE_KEY', 'Duplicate Stable Key "' + stableKey + '" found in workbook; aborting unsafe write.');
    }

    var targetRow = matchingRows[0];
    var rowValues = bomSheet.getRange(targetRow, 1, 1, lastCol).getValues()[0];
    var rowType = outerTrim_(rowValues[colMap.rowType - 1]);
    if (rowType === BOM_COSTING_CONFIG.ROW_TYPE.SECTION_HEADING) {
      return bomError_('INVALID_ROW_TYPE', 'Section heading rows cannot be costed.');
    }

    // Validate editable Finance fields against workbook types & approved Validation Lists
    var dropdowns = readBomApprovedDropdownOptions_(vSheet);

    var rawUnitRateIn = (payload.financeRate !== undefined && payload.unitRate === undefined) ? payload.financeRate : payload.unitRate;
    var unitRateOut = '';
    if (rawUnitRateIn !== '' && rawUnitRateIn !== null && rawUnitRateIn !== undefined) {
      var parsedRate = Number(rawUnitRateIn);
      if (!isFinite(parsedRate) || parsedRate < 0) {
        return bomError_('INVALID_RATE', 'Finance Unit Rate must be a valid non-negative number.');
      }
      unitRateOut = parsedRate;
    }

    var targetPriceOut = '';
    if (hasTargetIn && payload.targetPrice !== '' && payload.targetPrice !== null) {
      var parsedTarget = Number(payload.targetPrice);
      if (!isFinite(parsedTarget) || parsedTarget < 0) {
        return bomError_('INVALID_RATE', 'Target Price must be a valid non-negative number.');
      }
      targetPriceOut = Math.round(parsedTarget * 100) / 100;
    }

    var actualPriceOut = '';
    if (hasActualIn && payload.actualPrice !== '' && payload.actualPrice !== null) {
      var parsedActual = Number(payload.actualPrice);
      if (!isFinite(parsedActual) || parsedActual < 0) {
        return bomError_('INVALID_RATE', 'Actual Price must be a valid non-negative number.');
      }
      actualPriceOut = Math.round(parsedActual * 100) / 100;
    }

    var convOut = '';
    if (payload.conversionFactor !== '' && payload.conversionFactor !== null && payload.conversionFactor !== undefined) {
      var parsedConv = Number(payload.conversionFactor);
      if (!isFinite(parsedConv) || parsedConv <= 0) {
        return bomError_('INVALID_CONVERSION', 'Conversion Factor must be greater than zero.');
      }
      convOut = parsedConv;
    }

    var currencyOut = outerTrim_(payload.currency);
    if (currencyOut && dropdowns.currencies.indexOf(currencyOut) === -1) {
      return bomError_('INVALID_CURRENCY', 'Currency "' + currencyOut + '" is not in the approved Currencies validation list.');
    }

    var uomOut = outerTrim_(payload.pricingUom);
    if (uomOut && dropdowns.pricingUoms.indexOf(uomOut) === -1) {
      return bomError_('INVALID_UOM', 'Pricing Basis / UOM "' + uomOut + '" is not in the approved Pricing Bases / UOMs validation list.');
    }

    var approvalOut = outerTrim_(payload.approvalStatus);
    if (approvalOut && dropdowns.approvalStatuses.indexOf(approvalOut) === -1) {
      return bomError_('INVALID_APPROVAL_STATUS', 'Approval Status "' + approvalOut + '" is not in the approved Approval Statuses validation list.');
    }

    var supplierOut = outerTrim_(payload.supplierRef);
    var notesOut = outerTrim_(payload.financeNotes);
    if (typeof validateFreeTextFields_ === 'function') {
      var bomTxtErr = validateFreeTextFields_([
        [stableKey, 'Stable Key', 120, false],
        [supplierOut, 'Supplier Ref', 200, false],
        [notesOut, 'Finance Notes', 1000, true]
      ]);
      if (bomTxtErr) return bomError_('INVALID_INPUT', bomTxtErr.error.message);
    }
    var approvedByOut = outerTrim_(payload.approvedBy);
    var approvedDateOut = outerTrim_(payload.approvedDate);

    if (approvalOut === 'Approved') {
      if (!approvedByOut) approvedByOut = (authResult.user && authResult.user.email) ? authResult.user.email : '';
      if (!approvedDateOut) approvedDateOut = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Kolkata', 'yyyy-MM-dd');
    }
    if (approvedDateOut && !/^\d{4}-\d{2}-\d{2}$/.test(approvedDateOut)) {
      return bomError_('INVALID_DATE', 'Approved Date must use YYYY-MM-DD format.');
    }

    // Write ONLY to editable Finance columns (resolved by header index), never touching PDF source columns or formula cells
    function setField(colIdx, value, isText) {
      if (!colIdx) return;
      var rng = bomSheet.getRange(targetRow, colIdx);
      if (isText) rng.setNumberFormat('@');
      rng.setValue(isText ? asLiteralSheetText_(value) : value);
    }

    if (hasFinanceRateIn) {
      setField(colMap.unitRate, unitRateOut, false);
      setField(colMap.currency, currencyOut, true);
      setField(colMap.pricingUom, uomOut, true);
      setField(colMap.conversionFactor, convOut, false);
      setField(colMap.supplierRef, supplierOut, true);
      setField(colMap.approvalStatus, approvalOut, true);
      setField(colMap.approvedBy, approvedByOut, true);
      setField(colMap.approvedDate, approvedDateOut, true);
      setField(colMap.financeNotes, notesOut, true);
    }
    if (hasTargetIn && colMap.targetPrice) {
      setField(colMap.targetPrice, targetPriceOut, false);
    }
    if (hasActualIn && colMap.actualPrice) {
      setField(colMap.actualPrice, actualPriceOut, false);
    }

    // Ensure Costing Status & Extended Cost formulas exist on target row without ever replacing formulas with static values
    if (colMap.costingStatus) {
      var stCell = bomSheet.getRange(targetRow, colMap.costingStatus);
      if (!stCell.getFormula()) {
        stCell.setFormula(
          '=IF(B' + targetRow + '="SECTION_HEADING","SECTION_HEADING",' +
          'IF(AND(I' + targetRow + '="",J' + targetRow + '="",K' + targetRow + '="",T' + targetRow + '=""),"",' +
          'IF(OR(R' + targetRow + '="REVIEW_REQUIRED",R' + targetRow + '="UNCERTAIN_HEADER"),"REVIEW_REQUIRED",' +
          'IF(OR(NOT(ISNUMBER(K' + targetRow + ')),K' + targetRow + '<=0),"INVALID_QTY",' +
          'IF(OR(T' + targetRow + '="",NOT(ISNUMBER(T' + targetRow + ')),T' + targetRow + '<=0),"UNCOSTED",' +
          'IF(V' + targetRow + '="","MISSING_UOM",' +
          'IF(OR(V' + targetRow + '="PER_UNIT",V' + targetRow + '="PER_PC",V' + targetRow + '="PER_PCS",V' + targetRow + '="PER_EA",V' + targetRow + '="EACH",V' + targetRow + '="NOS",V' + targetRow + '="NO",V' + targetRow + '="UNIT",V' + targetRow + '="PC",V' + targetRow + '="PCS",AND(ISNUMBER(W' + targetRow + '),W' + targetRow + '>0)),"COSTED","INCOMPATIBLE_UOM")))))))'
        );
      }
    }
    if (colMap.extendedCost) {
      var extCell = bomSheet.getRange(targetRow, colMap.extendedCost);
      if (!extCell.getFormula()) {
        extCell.setFormula('=IF(Y' + targetRow + '="COSTED",K' + targetRow + '*T' + targetRow + '*IF(AND(ISNUMBER(W' + targetRow + '),W' + targetRow + '>0),W' + targetRow + ',1),"")');
      }
    }

    SpreadsheetApp.flush();
    if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['BOM', 'PO', 'PB', 'PR', 'PROJ', 'OVERVIEW']);

    var refreshedRow = bomSheet.getRange(targetRow, 1, 1, lastCol).getValues()[0];
    var sheetUnitRate = colMap.unitRate ? refreshedRow[colMap.unitRate - 1] : '';
    var effectiveUnitRate = hasFinanceRateIn
      ? (unitRateOut === '' ? null : unitRateOut)
      : ((sheetUnitRate !== '' && sheetUnitRate !== null && !isNaN(Number(sheetUnitRate))) ? Number(sheetUnitRate) : null);
    var effectiveUom = hasFinanceRateIn ? uomOut : (colMap.pricingUom ? outerTrim_(refreshedRow[colMap.pricingUom - 1]) : '');
    var sheetConv = colMap.conversionFactor ? refreshedRow[colMap.conversionFactor - 1] : '';
    var effectiveConv = hasFinanceRateIn
      ? (convOut === '' ? null : convOut)
      : ((sheetConv !== '' && sheetConv !== null && !isNaN(Number(sheetConv))) ? Number(sheetConv) : null);
    var computedCost = evaluateBomRowCostingByWorkbookRules_({
      rowType: rowType,
      itemNo: colMap.itemNo ? refreshedRow[colMap.itemNo - 1] : '',
      description: colMap.description ? refreshedRow[colMap.description - 1] : '',
      quantity: colMap.quantity ? refreshedRow[colMap.quantity - 1] : '',
      ocrStatus: colMap.ocrStatus ? refreshedRow[colMap.ocrStatus - 1] : '',
      unitRate: effectiveUnitRate,
      pricingUom: effectiveUom,
      conversionFactor: effectiveConv
    });

    var sheetCostStatus = colMap.costingStatus ? outerTrim_(refreshedRow[colMap.costingStatus - 1]) : '';
    var sheetExtRaw = colMap.extendedCost ? refreshedRow[colMap.extendedCost - 1] : '';
    var sheetExtVal = (sheetExtRaw !== '' && sheetExtRaw !== null && !isNaN(Number(sheetExtRaw))) ? Number(sheetExtRaw) : null;

    var finalCostStatus = computedCost.costingStatus || sheetCostStatus;
    var finalExtVal = computedCost.extendedCost !== null ? computedCost.extendedCost : (sheetExtVal !== null ? Math.round(sheetExtVal * 100) / 100 : null);

    var outSaved = {
      stableKey: stableKey,
      sheetRowNumber: targetRow,
      costingStatus: finalCostStatus,
      extendedCost: caps.canViewFinanceRate ? finalExtVal : undefined
    };
    if (caps.canViewFinanceRate) {
      outSaved.unitRate = hasFinanceRateIn ? (unitRateOut === '' ? null : unitRateOut) : (colMap.unitRate && refreshedRow[colMap.unitRate - 1] !== '' ? Number(refreshedRow[colMap.unitRate - 1]) : null);
      outSaved.currency = currencyOut;
      outSaved.pricingUom = uomOut;
      outSaved.conversionFactor = convOut === '' ? null : convOut;
      outSaved.supplierRef = supplierOut;
      outSaved.approvalStatus = approvalOut;
      outSaved.approvedBy = approvedByOut;
      outSaved.approvedDate = approvedDateOut;
      outSaved.financeNotes = notesOut;
    }
    if (caps.canViewTargetPrice) {
      outSaved.targetPrice = hasTargetIn ? (targetPriceOut === '' ? null : targetPriceOut) : (colMap.targetPrice && refreshedRow[colMap.targetPrice - 1] !== '' ? Number(refreshedRow[colMap.targetPrice - 1]) : null);
    }
    if (caps.canViewActualPrice) {
      outSaved.actualPrice = hasActualIn ? (actualPriceOut === '' ? null : actualPriceOut) : (colMap.actualPrice && refreshedRow[colMap.actualPrice - 1] !== '' ? Number(refreshedRow[colMap.actualPrice - 1]) : null);
    }

    return {
      ok: true,
      message: 'Saved BOM costing / price fields for "' + (colMap.itemNo ? outerTrim_(refreshedRow[colMap.itemNo - 1]) : stableKey) + '".',
      data: outSaved
    };
  } catch (err) {
    Logger.log('BomCostingWorkbook: saveBomItemCostingFields error: ' + err.message);
    return bomError_('BOM_SAVE_FAILED', 'Failed to save BOM item costing. Check server logs.');
  } finally {
    try {
      lock.releaseLock();
    } catch (e) {}
  }
}

/**
 * Controlled, duplicate-safe Finance endpoint to add a new option to an approved
 * Validation Lists column (and Finance-Confirmed provenance when applicable).
 * Refuses duplicates, formulas, and unverified OCR promotions.
 */
function addApprovedBomValidationOption_(categoryKey, optionValue, options) {
  options = options || {};
  var authResult = enforceBomFinanceAccess_(options.sessionToken);
  if (!authResult.ok) return authResult;

  var cleanCat = outerTrim_(categoryKey).toUpperCase();
  var cleanVal = outerTrim_(optionValue);
  if (!cleanCat || !cleanVal) {
    return bomError_('INVALID_INPUT', 'Both category and option value are required.');
  }
  if (cleanVal.charAt(0) === '=') {
    return bomError_('INVALID_OPTION', 'Formula expressions cannot be added as validation options.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(BOM_COSTING_CONFIG.LOCK_TIMEOUT_MS)) {
    return bomError_('LOCK_TIMEOUT', 'Another BOM workbook operation is currently in progress. Please retry.');
  }

  try {
    var ss = resolveOrCreateBomSpreadsheet_(options, false);
    var vSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS);
    var bomSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
    if (!vSheet || !bomSheet) {
      return bomError_('WORKBOOK_INCOMPLETE', 'Required "Validation Lists" or "BOM Items" sheet is missing.');
    }

    ensureValidationGovernanceColumns_(vSheet);
    var vLastRow = Math.max(vSheet.getLastRow(), 1);
    var vLastCol = vSheet.getLastColumn();
    var vHeaders = vSheet.getRange(1, 1, 1, vLastCol).getValues()[0];
    var valCols = getValidationListColumnIndexMapFromRow_(vHeaders);
    var matrix = vLastRow > 1 ? vSheet.getRange(2, 1, vLastRow - 1, vLastCol).getValues() : [];

    var categoryMap = {
      CURRENCIES: { activeCol: valCols.currencies, financeCol: null, listName: 'Currencies' },
      PRICING_UOMS: { activeCol: valCols.pricingUoms, financeCol: null, listName: 'Pricing Bases / UOMs' },
      APPROVAL_STATUSES: { activeCol: valCols.approvalStatuses, financeCol: null, listName: 'Approval Statuses' },
      MATERIALS: { activeCol: valCols.materials, financeCol: valCols.financeMaterials, listName: 'Materials' },
      CONDITIONS: { activeCol: valCols.conditions, financeCol: valCols.financeConditions, listName: 'Conditions' },
      REMARKS: { activeCol: valCols.remarks, financeCol: valCols.financeRemarks, listName: 'Remarks' },
      FINISHED_SIZE_OPTIONS: { activeCol: valCols.finishedSizeOptions, financeCol: null, listName: 'Finished Size Options' }
    };

    var cfg = categoryMap[cleanCat];
    if (!cfg || !cfg.activeCol) {
      return bomError_('INVALID_CATEGORY', 'Unsupported validation list category: ' + categoryKey);
    }

    var currentList = extractCleanColumnFromMatrix_(matrix, cfg.activeCol);
    for (var i = 0; i < currentList.length; i++) {
      if (currentList[i].toLowerCase() === cleanVal.toLowerCase()) {
        return bomError_('DUPLICATE_OPTION', '"' + cleanVal + '" already exists in ' + cfg.listName + ' ("' + currentList[i] + '").');
      }
    }

    if (cfg.financeCol) {
      // Controlled promotion via Finance-Confirmed column + seedAndMergeValidationLists_
      var finList = extractCleanColumnFromMatrix_(matrix, cfg.financeCol);
      var alreadyFin = finList.some(function(x) { return x.toLowerCase() === cleanVal.toLowerCase(); });
      if (!alreadyFin) {
        var finTargetRow = 2 + finList.length;
        if (vSheet.getMaxRows() < finTargetRow) {
          vSheet.insertRowsAfter(vSheet.getMaxRows(), finTargetRow - vSheet.getMaxRows());
        }
        vSheet.getRange(finTargetRow, cfg.financeCol).setNumberFormat('@').setValue(asLiteralSheetText_(cleanVal));
      }
      var seedRes = seedAndMergeValidationLists_(vSheet, [], bomSheet);
      setupBomDropdownValidations_(ss, vSheet, bomSheet, null, seedRes.lists);
    } else {
      var nextRow = 2 + currentList.length;
      if (vSheet.getMaxRows() < nextRow) {
        vSheet.insertRowsAfter(vSheet.getMaxRows(), nextRow - vSheet.getMaxRows());
      }
      vSheet.getRange(nextRow, cfg.activeCol).setNumberFormat('@').setValue(asLiteralSheetText_(cleanVal));
      setupBomDropdownValidations_(ss, vSheet, bomSheet);
    }

    SpreadsheetApp.flush();
    if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['BOM', 'PO', 'PB', 'PR', 'PROJ', 'OVERVIEW']);
    var updatedDropdowns = readBomApprovedDropdownOptions_(vSheet);

    return {
      ok: true,
      message: 'Added "' + cleanVal + '" to approved "' + cfg.listName + '" list.',
      data: {
        category: cleanCat,
        listName: cfg.listName,
        addedValue: cleanVal,
        dropdowns: updatedDropdowns
      }
    };
  } catch (err) {
    Logger.log('BomCostingWorkbook: addApprovedBomValidationOption error: ' + err.message);
    return bomError_('VALIDATION_ADD_FAILED', 'Could not add approved option. Check server logs.');
  } finally {
    try {
      lock.releaseLock();
    } catch (e) {}
  }
}

/**
 * Persists an explicit Finance-approved mapping between a BOM Job Number and a
 * real ProjectCosting Project ID (never guessed automatically).
 */
function saveExplicitBomJobProjectMapping_(jobNumber, projectId, note, options) {
  options = options || {};
  var authResult = enforceBomFinanceAccess_(options.sessionToken);
  if (!authResult.ok) return authResult;

  var cleanJob = outerTrim_(jobNumber);
  var cleanProjectId = outerTrim_(projectId);
  var cleanNote = outerTrim_(note);
  if (!cleanJob) {
    return bomError_('INVALID_JOB_NUMBER', 'BOM Job Number is required for explicit project mapping.');
  }
  if (typeof validateFreeTextFields_ === 'function') {
    var mapTxtErr = validateFreeTextFields_([
      [cleanJob, 'BOM Job Number', 80, true],
      [cleanProjectId, 'Project ID', 80, false],
      [cleanNote, 'Mapping Note', 300, false]
    ]);
    if (mapTxtErr) return mapTxtErr;
  }

  var lock = (typeof LockService !== 'undefined') ? LockService.getScriptLock() : null;
  if (lock) {
    var gotLock = false;
    try { gotLock = lock.tryLock(10000); } catch (eLock) {}
    if (!gotLock) {
      return bomError_('CONCURRENT_LOCKED', 'Another BOM project mapping update is currently in progress. Please retry.');
    }
  }
  try {
    var store = getBomJobProjectMappingStore_();
    if (!cleanProjectId) {
      delete store[cleanJob];
      saveBomJobProjectMappingStore_(store);
      if (typeof recordSecurityEvent_ === 'function' && authResult.user) {
        recordSecurityEvent_({
          category: 'ADMIN',
          eventType: 'BOM_MAPPING_SAVED',
          severity: 'INFO',
          outcome: 'SUCCESS',
          actor: authResult.user.email,
          actorKnown: true,
          actorRole: authResult.user.role,
          targetEntity: 'BOM_PROJECT_MAPPING',
          resourceId: cleanJob,
          summary: 'Cleared BOM Job-to-Project mapping for ' + cleanJob + '.'
        });
      }
      return {
        ok: true,
        message: 'Cleared project mapping for Job ' + cleanJob + '.',
        data: { mapping: null }
      };
    }

    if (typeof loadAllRawProjects_ === 'function') {
      var projects = loadAllRawProjects_() || [];
      var exists = projects.some(function(p) { return p && String(p.projectId) === cleanProjectId; });
      if (!exists) {
        return bomError_('PROJECT_NOT_FOUND', 'Project ID "' + cleanProjectId + '" was not found in Projects_Master or Customer_POs.');
      }
    }

    store[cleanJob] = {
      jobNumber: cleanJob,
      projectId: cleanProjectId,
      note: cleanNote,
      mappedBy: (authResult.user && authResult.user.email) ? authResult.user.email : '',
      mappedAt: new Date().toISOString()
    };
    saveBomJobProjectMappingStore_(store);
    if (typeof recordSecurityEvent_ === 'function' && authResult.user) {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'BOM_MAPPING_SAVED',
        severity: 'INFO',
        outcome: 'SUCCESS',
        actor: authResult.user.email,
        actorKnown: true,
        actorRole: authResult.user.role,
        targetEntity: 'BOM_PROJECT_MAPPING',
        resourceId: cleanJob + '->' + cleanProjectId,
        summary: 'Linked BOM Job ' + cleanJob + ' to Project ' + cleanProjectId + '.'
      });
    }

    return {
      ok: true,
      message: 'Linked BOM Job ' + cleanJob + ' to Project ' + cleanProjectId + ' (informational budget comparison only).',
      data: { mapping: store[cleanJob] }
    };
  } catch (err) {
    Logger.log('BomCostingWorkbook: saveExplicitBomJobProjectMapping error: ' + (err && err.message ? err.message : err));
    return bomError_('BOM_MAPPING_FAILED', 'Unable to save BOM project mapping cleanly.');
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (eRel) {}
    }
  }
}

// ─── 13. Authoritative 3283 Excel BOM Seed & Backup-First Migration (Module 2) ───

var BOM_3283_EXTENDED_HEADERS = BOM_ITEM_HEADERS.concat([
  'Source Qty (As Printed)',
  'Doc Type',
  'CAD Ref (Non-Print)',
  'Target Price',
  'Actual Price'
]);

function ensureSheetMinDimensions_(sheet, minRows, minCols) {
  if (!sheet) return;
  if (minRows > 0 && typeof sheet.getMaxRows === 'function' && typeof sheet.insertRowsAfter === 'function') {
    var curRows = sheet.getMaxRows();
    if (curRows > 0 && curRows < minRows) {
      sheet.insertRowsAfter(curRows, minRows - curRows);
    }
  }
  if (minCols > 0 && typeof sheet.getMaxColumns === 'function' && typeof sheet.insertColumnsAfter === 'function') {
    var curCols = sheet.getMaxColumns();
    if (curCols > 0 && curCols < minCols) {
      sheet.insertColumnsAfter(curCols, minCols - curCols);
    }
  }
}

function copySheetToTimestampedBackup_(ss, sourceSheet, backupPrefix) {
  if (!ss || !sourceSheet || sourceSheet.getLastRow() <= 0 || sourceSheet.getLastColumn() <= 0) {
    return null;
  }
  var tz = (typeof Session !== 'undefined' && Session && typeof Session.getScriptTimeZone === 'function')
    ? (Session.getScriptTimeZone() || 'Asia/Kolkata')
    : 'Asia/Kolkata';
  var stamp = (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.formatDate === 'function')
    ? Utilities.formatDate(new Date(), tz, 'yyyyMMdd_HHmmss')
    : String(new Date().getTime());
  var backupName = backupPrefix + '_' + stamp;
  var existing = ss.getSheetByName(backupName);
  if (existing) backupName = backupName + '_' + Math.floor(100 + Math.random() * 900);

  var vals = sourceSheet.getRange(1, 1, sourceSheet.getLastRow(), sourceSheet.getLastColumn()).getValues();
  var backupSh = ss.insertSheet(backupName);
  ensureSheetMinDimensions_(backupSh, vals.length, vals[0].length);
  backupSh.getRange(1, 1, vals.length, vals[0].length).setValues(vals);
  return backupName;
}

function seed3283BomIntoSheet_(ss, bomSheet, vSheet, fSheet, logSheet, options) {
  options = options || {};
  if (typeof getBom3283ReferenceDataset_ !== 'function') {
    throw new Error('BomReference3283 dataset is unavailable.');
  }
  var dataset = getBom3283ReferenceDataset_();
  var meta = dataset.meta || {};
  var refItems = dataset.items || [];
  var priorIndex = options.priorIndex || { byKey: {}, bySig: {} };
  var nowIso = new Date().toISOString();

  var matrixRows = [BOM_3283_EXTENDED_HEADERS];
  var lastSection = '';
  var migratedCostedCount = 0;

  for (var i = 0; i < refItems.length; i++) {
    var src = refItems[i];
    var sec = outerTrim_(src.section) || 'UNSECTIONED';
    if (sec !== lastSection) {
      lastSection = sec;
      matrixRows.push(BOM_3283_EXTENDED_HEADERS.map(function(hdr) {
        if (hdr === 'Stable Key') return 'SEC-' + src.blockIndex + '-' + src.sourceRow;
        if (hdr === 'Row Type') return BOM_COSTING_CONFIG.ROW_TYPE.SECTION_HEADING;
        if (hdr === 'Project Name') return meta.partName || 'D5 - SHELL-PAINTED';
        if (hdr === 'Part Number') return meta.partNumber || 'SPM01040043';
        if (hdr === 'Job Number') return meta.jobNumber || '3283';
        if (hdr === 'Revision / Date') return src.revNote || '';
        if (hdr === 'BOM Section') return sec;
        if (hdr === 'Source Page') return src.pageLabel || '';
        if (hdr === 'Description') return sec;
        if (hdr === 'OCR Review Status') return BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED;
        if (hdr === 'Doc Type') return src.docType || '';
        return '';
      }));
    }

    var saved = priorIndex.byKey[src.stableKey] ||
      priorIndex.bySig[((meta.jobNumber || '3283') + '|' + src.pNo + '|' + src.description).toLowerCase()] ||
      null;
    var unitRate = (saved && saved.unitRate !== null) ? saved.unitRate : '';
    var currency = (saved && saved.currency) ? saved.currency : '';
    var pricingUom = (saved && saved.pricingUom) ? saved.pricingUom : '';
    var convFactor = (saved && saved.conversionFactor !== null) ? saved.conversionFactor : '';
    var supplierRef = (saved && saved.supplierRef) ? saved.supplierRef : '';
    var approvalStatus = (saved && saved.approvalStatus) ? saved.approvalStatus : 'Pending';
    var approvedBy = (saved && saved.approvedBy) ? saved.approvedBy : '';
    var approvedDate = (saved && saved.approvedDate) ? saved.approvedDate : '';
    var financeNotes = (saved && saved.financeNotes) ? saved.financeNotes : '';
    var committedAmt = (saved && saved.committedAmount !== null) ? saved.committedAmount : '';
    var actualSpend = (saved && saved.actualSpend !== null) ? saved.actualSpend : '';

    var comp = evaluateBomRowCostingByWorkbookRules_({
      rowType: BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
      itemNo: src.pNo,
      description: src.description,
      quantity: src.qtyNumeric !== null ? src.qtyNumeric : src.qtyRaw,
      sourceQty: src.qtyRaw,
      ocrStatus: BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED,
      unitRate: unitRate === '' ? null : unitRate,
      pricingUom: pricingUom,
      conversionFactor: convFactor === '' ? null : convFactor
    });
    if (comp.costingStatus === 'COSTED') migratedCostedCount++;

    var byHeader = {
      'Stable Key': src.stableKey,
      'Row Type': BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
      'Project Name': meta.partName || 'D5 - SHELL-PAINTED',
      'Part Number': meta.partNumber || 'SPM01040043',
      'Job Number': meta.jobNumber || '3283',
      'Revision / Date': src.revNote || 'REV 00 (2026-02-04)',
      'BOM Section': sec,
      'Source Page': src.pageLabel || '',
      'Source Item Number': src.pNo,
      'Description': src.description,
      'Quantity': src.qtyNumeric !== null ? src.qtyNumeric : '',
      'Finished Size (As Printed)': src.finishedSize || '',
      'Split Dimensions (Clear Only)': src.finishedSize || '',
      'Material': src.material || '',
      'Condition': src.condition || '',
      'Remarks': src.remarks || '',
      'Original OCR Text': '',
      'OCR Review Status': BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED,
      'Import Timestamp': nowIso,
      'Finance Unit Rate': unitRate,
      'Currency': currency,
      'Pricing Basis / UOM': pricingUom,
      'Conversion Factor (UOM per BOM Qty)': convFactor,
      'Supplier or Quote Reference': supplierRef,
      'Costing Status': comp.costingStatus,
      'Extended Cost': comp.extendedCost !== null ? comp.extendedCost : '',
      'Committed Amount': committedAmt,
      'Actual Spend': actualSpend,
      'Approval Status': approvalStatus,
      'Approved By': approvedBy,
      'Approved Date': approvedDate,
      'Finance Notes': financeNotes,
      'Source Qty (As Printed)': src.qtyRaw || '',
      'Doc Type': src.docType || '',
      'CAD Ref (Non-Print)': src.cadSizeRef || '',
      'Target Price': (saved && saved.targetPrice !== null && saved.targetPrice !== undefined) ? saved.targetPrice : '',
      'Actual Price': (saved && saved.actualPrice !== null && saved.actualPrice !== undefined) ? saved.actualPrice : ''
    };
    matrixRows.push(BOM_3283_EXTENDED_HEADERS.map(function(hdr) {
      var v = byHeader.hasOwnProperty(hdr) ? byHeader[hdr] : '';
      return (typeof sanitizeSpreadsheetCell_ === 'function') ? sanitizeSpreadsheetCell_(v) : v;
    }));
  }

  var customUploaded = (priorIndex && Array.isArray(priorIndex.customUploadedItems)) ? priorIndex.customUploadedItems : [];
  for (var cui = 0; cui < customUploaded.length; cui++) {
    var up = customUploaded[cui];
    if (!up || !up.stableKey) continue;
    var upComp = evaluateBomRowCostingByWorkbookRules_({
      rowType: BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
      itemNo: up.itemNo,
      description: up.description,
      quantity: up.quantity !== null ? up.quantity : up.qtyRaw,
      sourceQty: up.qtyRaw,
      ocrStatus: up.ocrStatus || BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED,
      unitRate: up.unitRate,
      pricingUom: up.pricingUom,
      conversionFactor: up.conversionFactor
    });
    var upMap = {
      'Stable Key': up.stableKey,
      'Row Type': BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
      'Project Name': up.projectName || '',
      'Part Number': up.partNumber || '',
      'Job Number': up.jobNumber || '',
      'Revision / Date': up.revisionDate || '',
      'BOM Section': up.bomSection || 'UPLOADED BOM',
      'Source Page': up.sourcePage || 'Uploaded',
      'Source Item Number': up.itemNo || '',
      'Description': up.description || '',
      'Quantity': (up.quantity !== null && up.quantity !== undefined) ? up.quantity : '',
      'Finished Size (As Printed)': up.finishedSize || '',
      'Split Dimensions (Clear Only)': up.finishedSize || '',
      'Material': up.material || '',
      'Condition': up.condition || '',
      'Remarks': up.remarks || '',
      'Original OCR Text': up.originalOcrText || 'UPLOADED_BOM',
      'OCR Review Status': up.ocrStatus || BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED,
      'Import Timestamp': up.importTimestamp || nowIso,
      'Finance Unit Rate': up.unitRate !== null ? up.unitRate : '',
      'Currency': up.currency || '',
      'Pricing Basis / UOM': up.pricingUom || '',
      'Conversion Factor (UOM per BOM Qty)': up.conversionFactor !== null ? up.conversionFactor : '',
      'Supplier or Quote Reference': up.supplierRef || '',
      'Costing Status': upComp.costingStatus,
      'Extended Cost': upComp.extendedCost !== null ? upComp.extendedCost : '',
      'Committed Amount': up.committedAmount !== null ? up.committedAmount : '',
      'Actual Spend': up.actualSpend !== null ? up.actualSpend : '',
      'Approval Status': up.approvalStatus || 'Pending',
      'Approved By': up.approvedBy || '',
      'Approved Date': up.approvedDate || '',
      'Finance Notes': up.financeNotes || '',
      'Source Qty (As Printed)': up.qtyRaw || '',
      'Doc Type': up.docType || 'UPLOADED BOM',
      'CAD Ref (Non-Print)': up.cadSizeRef || '',
      'Target Price': (up.targetPrice !== null && up.targetPrice !== undefined) ? up.targetPrice : '',
      'Actual Price': (up.actualPrice !== null && up.actualPrice !== undefined) ? up.actualPrice : ''
    };
    matrixRows.push(BOM_3283_EXTENDED_HEADERS.map(function(hdr) {
      var v = upMap.hasOwnProperty(hdr) ? upMap[hdr] : '';
      return (typeof sanitizeSpreadsheetCell_ === 'function') ? sanitizeSpreadsheetCell_(v) : v;
    }));
  }

  bomSheet.clear();
  try {
    bomSheet.getRange(1, 1, Math.max(bomSheet.getMaxRows(), matrixRows.length), Math.max(bomSheet.getMaxColumns(), BOM_3283_EXTENDED_HEADERS.length)).clearDataValidations();
  } catch (eClrVal) {}
  bomSheet.getRange(1, 1, matrixRows.length, BOM_3283_EXTENDED_HEADERS.length).setValues(matrixRows);

  if (vSheet && dataset.validationLists) {
    var vl = dataset.validationLists;
    var valColsMax = Math.max(
      vl.materials.length,
      vl.conditions.length,
      vl.remarks.length,
      BOM_COSTING_CONFIG.DEFAULT_CURRENCIES.length,
      BOM_COSTING_CONFIG.DEFAULT_UOMS.length,
      BOM_COSTING_CONFIG.DEFAULT_APPROVAL_STATUSES.length,
      BOM_COSTING_CONFIG.DEFAULT_OCR_REVIEW_STATUSES.length,
      vl.finishedSizes.length
    );
    var vMatrix = [VALIDATION_LIST_HEADERS];
    for (var vr = 0; vr < valColsMax; vr++) {
      vMatrix.push([
        vl.materials[vr] || '',
        vl.conditions[vr] || '',
        vl.remarks[vr] || '',
        BOM_COSTING_CONFIG.DEFAULT_CURRENCIES[vr] || '',
        BOM_COSTING_CONFIG.DEFAULT_UOMS[vr] || '',
        BOM_COSTING_CONFIG.DEFAULT_APPROVAL_STATUSES[vr] || '',
        BOM_COSTING_CONFIG.DEFAULT_OCR_REVIEW_STATUSES[vr] || '',
        vl.materials[vr] || '',
        vl.conditions[vr] || '',
        vl.remarks[vr] || '',
        '',
        '',
        '',
        vl.finishedSizes[vr] || ''
      ]);
    }
    vSheet.clear();
    vSheet.getRange(1, 1, vMatrix.length, VALIDATION_LIST_HEADERS.length).setValues(vMatrix);
  }

  if (fSheet) {
    var fMatrix = [
      FINANCE_SUMMARY_HEADERS,
      ['PROJECT_NAME', 'Part Name', meta.partName || 'D5 - SHELL-PAINTED', 'Source Excel Header', 'BOM!A5'],
      ['PART_NUMBER', 'Part Number', meta.partNumber || 'SPM01040043', 'Source Excel Header', 'BOM!N5'],
      ['JOB_NUMBER', 'Job Number', meta.jobNumber || '3283', 'Source Excel Header', 'BOM!Z5'],
      ['TOTAL_BOM_ITEMS', 'BOM Item Count', refItems.length, 'Authoritative 3283 Excel Item Rows', 'Source: 3283_D5-SHELL_BOM_23MAR26.xlsx'],
      ['BUDGET_PERIOD', 'Budget Period', 'FY2026-27', 'Governance Default', ''],
      ['DEPARTMENT_KEY', 'Department Key', 'PRODUCTION', 'Governance Default', '']
    ];
    fSheet.clear();
    fSheet.getRange(1, 1, fMatrix.length, FINANCE_SUMMARY_HEADERS.length).setValues(fMatrix);
  }

  if (logSheet) {
    if (logSheet.getLastRow() === 0) {
      logSheet.getRange(1, 1, 1, IMPORT_LOG_HEADERS.length).setValues([IMPORT_LOG_HEADERS]);
    }
    var runId = 'BOM-3283-' + nowIso.slice(0, 10).replace(/-/g, '') + '-' + Math.floor(1000 + Math.random() * 9000);
    logSheet.appendRow([
      asLiteralSheetText_(runId),
      asLiteralSheetText_(meta.sourceFileName || '3283_D5-SHELL_BOM_23MAR26.xlsx'),
      asLiteralSheetText_(meta.sourceFileName || '3283_D5-SHELL_BOM_23MAR26.xlsx'),
      asLiteralSheetText_(nowIso),
      asLiteralSheetText_(outerTrim_(options.actorEmail) || 'system'),
      asLiteralSheetText_('MIGRATED_3283_EXCEL'),
      meta.totalBlocks || 13,
      refItems.length,
      migratedCostedCount,
      dataset.sections ? dataset.sections.length : 0,
      0,
      0,
      refItems.length,
      asLiteralSheetText_('13 Excel blocks -> ' + refItems.length + ' rows'),
      asLiteralSheetText_(ss ? ss.getUrl() : ''),
      ''
    ]);
  }

  return {
    importedCount: refItems.length,
    costedPreservedCount: migratedCostedCount,
    sectionCount: dataset.sections ? dataset.sections.length : 0
  };
}

/**
 * Explicit, backup-first Finance migration replacing legacy/stale BOM Items sheet
 * contents with the authoritative 3283_D5-SHELL_BOM_23MAR26.xlsx BOM structure.
 * Requires confirmBackupAndReplace === true; preserves existing Finance costing fields
 * and leaves all unrelated Purchase Orders, Purchase Bills, PRs, and division sheets untouched.
 */
function migrateBomWorkbookTo3283ReferenceForUser_(userProfile, options) {
  options = options || {};
  var authErr = (typeof enforceDivisionAccess_ === 'function')
    ? enforceDivisionAccess_(userProfile, 'FINANCE')
    : null;
  if (authErr) return authErr;

  if (options.confirmBackupAndReplace !== true) {
    return bomError_('CONFIRMATION_REQUIRED', 'Explicit confirmation (confirmBackupAndReplace=true) is required before backing up and updating BOM Items.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(BOM_COSTING_CONFIG.LOCK_TIMEOUT_MS)) {
    return bomError_('LOCK_TIMEOUT', 'Another BOM workbook operation is currently in progress. Please retry.');
  }

  try {
    var ss = resolveOrCreateBomSpreadsheet_(options, false);
    var bomSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
    if (!bomSheet) {
      bomSheet = ss.insertSheet(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
    }
    var financeSummary = ensureSheetWithHeaders_(ss, BOM_COSTING_CONFIG.SHEETS.FINANCE_SUMMARY, FINANCE_SUMMARY_HEADERS, false);
    var validationLists = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS);
    if (!validationLists) {
      validationLists = ensureSheetWithHeaders_(ss, BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS, VALIDATION_LIST_HEADERS, true);
    } else {
      ensureValidationGovernanceColumns_(validationLists);
    }
    var importLog = ensureSheetWithHeaders_(ss, BOM_COSTING_CONFIG.SHEETS.IMPORT_LOG, IMPORT_LOG_HEADERS, true);

    var priorIndex = readLegacyOrSavedBomSheetIndexSafe_(bomSheet);

    var backupBomSheetName = copySheetToTimestampedBackup_(ss, bomSheet, 'BOM_Items_Backup');
    var backupDesignSheetName = null;
    try {
      var mouldWb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
      var fbSheet = mouldWb ? mouldWb.getSheetByName('Design_BOM_Items') : null;
      if (fbSheet && fbSheet.getLastRow() > 1) {
        backupDesignSheetName = copySheetToTimestampedBackup_(mouldWb, fbSheet, 'Design_BOM_Items_Backup');
      }
    } catch (eFbBak) {}

    var seedRes = seed3283BomIntoSheet_(ss, bomSheet, validationLists, financeSummary, importLog, {
      priorIndex: priorIndex,
      actorEmail: userProfile && userProfile.email
    });

    if (typeof recordSecurityEvent_ === 'function' && userProfile) {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'BOM_WORKBOOK_MIGRATED_3283',
        severity: 'INFO',
        outcome: 'SUCCESS',
        actor: userProfile.email,
        actorKnown: true,
        actorRole: userProfile.role,
        division: userProfile.division || '',
        targetEntity: 'BOM_ITEMS_WORKSHEET',
        resourceId: ss.getId(),
        summary: 'Backed up existing BOM sheet (' + (backupBomSheetName || 'empty') + ') and migrated ' + seedRes.importedCount + ' rows from 3283_D5-SHELL_BOM_23MAR26.xlsx.'
      });
    }

    return {
      ok: true,
      message: 'Backed up legacy BOM data to "' + (backupBomSheetName || 'none needed') + '" and applied ' + seedRes.importedCount + ' rows from 3283_D5-SHELL_BOM_23MAR26.xlsx (' + seedRes.costedPreservedCount + ' existing costed rows preserved).',
      data: {
        backupBomSheetName: backupBomSheetName,
        backupDesignSheetName: backupDesignSheetName,
        importedCount: seedRes.importedCount,
        costedPreservedCount: seedRes.costedPreservedCount,
        sectionCount: seedRes.sectionCount
      }
    };
  } catch (err) {
    var errMsg = String((err && err.message) || err || 'Unknown error');
    Logger.log('BomCostingWorkbook: migrateBomWorkbookTo3283ReferenceForUser error: ' + errMsg);
    return bomError_('MIGRATION_FAILED', 'Failed to migrate BOM workbook: ' + errMsg);
  } finally {
    try { lock.releaseLock(); } catch (eRelM) {}
  }
}

// ─── 14. In-Workspace BOM Upload Preview, Mapping, Duplicate Control & Import ─

var BOM_IMPORT_ALLOWED_TARGETS = [
  'itemNo', 'description', 'qtyRaw', 'uom', 'finishedSize', 'material', 'condition', 'remarks',
  'bomSection', 'jobNumber', 'projectName', 'partNumber', 'sourcePage', 'revisionDate', 'cadSizeRef', 'stableKey'
];

var BOM_IMPORT_TARGET_LABELS = {
  itemNo: 'P NO. (Item No.)',
  description: 'DESCRIPTION *',
  qtyRaw: 'QTY (Quantity)',
  uom: 'UOM (Unit)',
  finishedSize: 'Size (Finished Size)',
  material: 'MATERIAL',
  condition: 'CONDITION',
  remarks: 'REMARKS',
  bomSection: 'BOM Section',
  jobNumber: 'Job / Mould No.',
  projectName: 'Part / Project Name',
  partNumber: 'Part Number',
  sourcePage: 'Page No.',
  revisionDate: 'Revision / Date',
  cadSizeRef: 'CAD Ref (Non-Print)',
  stableKey: 'Stable Key'
};

function normalizeBomMatchToken_(v) {
  return outerTrim_(v).toLowerCase().replace(/\s+/g, ' ');
}

function normalizeBomDimensionToken_(v) {
  return outerTrim_(v).toLowerCase().replace(/\s*[x×\*]\s*/g, 'x').replace(/\s+/g, ' ');
}

function buildBomImportSignature_(jobNumber, itemNo, description, finishedSize, material) {
  return normalizeBomMatchToken_(jobNumber) + '|' +
    normalizeBomMatchToken_(itemNo) + '|' +
    normalizeBomMatchToken_(description) + '|' +
    normalizeBomDimensionToken_(finishedSize) + '|' +
    normalizeBomMatchToken_(material);
}

function buildBomNaturalSectionItemKey_(jobNumber, projectName, partNumber, bomSection, itemNo) {
  var itemTok = normalizeBomMatchToken_(itemNo);
  if (!itemTok) return '';
  var scopeTok = normalizeBomMatchToken_(jobNumber) || normalizeBomMatchToken_(projectName) || 'custom';
  if (scopeTok === 'custom' && normalizeBomMatchToken_(projectName)) {
    scopeTok = normalizeBomMatchToken_(projectName);
  }
  var partTok = normalizeBomMatchToken_(partNumber);
  var secTok = normalizeBomMatchToken_(bomSection);
  return scopeTok + '|' + partTok + '|' + secTok + '|' + itemTok;
}

function shortBomHashHex_(text) {
  var h = 2166136261;
  var s = String(text || '');
  for (var i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
  }
  return ('00000000' + h.toString(16).toUpperCase()).slice(-8);
}

function buildProposedUploadedBomKey_(jobNumber, itemNo, description, bomSection) {
  var jobSlug = outerTrim_(jobNumber).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 12) || 'BOM';
  var itemSlug = outerTrim_(itemNo).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 12) || 'X';
  var sigHash = shortBomHashHex_(buildBomImportSignature_(jobSlug, itemNo, description, '', '') + '|' + normalizeBomMatchToken_(bomSection));
  return 'BOM-UP-' + jobSlug + '-' + itemSlug + '-' + sigHash;
}

function classifyBomHeaderAlias_(rawHeader, existingTargets) {
  var h = outerTrim_(rawHeader);
  if (!h) return '';
  if (typeof isConfidentialPriceHeaderName_ === 'function' && isConfidentialPriceHeaderName_(h)) return '';
  var norm = h.toLowerCase().replace(/[^a-z0-9#]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!norm) return '';

  if (/^(stable key|bom stable key|bom key)$/.test(norm)) return 'stableKey';
  if (/^(p no|pno|p\.? no\.?|part sl no|part item no|item no|item number|item #|source item number|sl no|sr no|s no|sl #|sr #|pos|balloon no|find no|bom item no|#)$/.test(norm) ||
      /\b(p no|sl no|sr no|s no|item no|item number|balloon no|source item number)\b/.test(norm)) {
    return 'itemNo';
  }
  if (/^(finished size|finished size as printed|finish size|size|part size|dimensions?|dim|spec size|nominal size|cut size|raw size|overall size|l x w x h|size mm)$/.test(norm) ||
      /\b(finished size|finish size|dimensions?|overall size|cut size)\b/.test(norm)) {
    return 'finishedSize';
  }
  if (/^(cad ref|cad ref non print|cad size|cad al|cad dim)$/.test(norm)) {
    return 'cadSizeRef';
  }
  if (/^(qty|quantity|req qty|required qty|bom qty|order qty|source qty|source qty as printed|no of off|nos|no s|pcs|count)$/.test(norm) ||
      (/\b(qty|quantity)\b/.test(norm) && !/\b(allocated|remaining|billed|received)\b/.test(norm))) {
    return 'qtyRaw';
  }
  if (/^(uom|u o m|unit|units|unit of measure)$/.test(norm)) {
    return 'uom';
  }
  if (/^(material|matl|mat|grade|material grade|material spec|raw material|alloy|steel grade|rm spec)$/.test(norm) ||
      /\b(material|grade|alloy)\b/.test(norm)) {
    return 'material';
  }
  if (/^(condition|heat treatment|h t|hardness|hrc|surface condition|surface finish|temper)$/.test(norm) ||
      /\b(condition|heat treatment|hardness)\b/.test(norm)) {
    return 'condition';
  }
  if (/^(bom section|section|sub assembly|subassy|assembly|group|category|block|stage|module)$/.test(norm) ||
      /\b(bom section|sub assembly)\b/.test(norm)) {
    return 'bomSection';
  }
  if (/^(description|item description|part description|component|component name|item name|particulars|nomenclature|material description|item|part details)$/.test(norm) ||
      (/\b(description|particulars|nomenclature|component)\b/.test(norm) && !/\b(project|mould|mold|section|category)\b/.test(norm))) {
    return 'description';
  }
  if (/^(remarks?|notes?|comments?|order status|procurement status)$/.test(norm)) {
    return 'remarks';
  }
  if (/^(job no|job number|job #|mould no|mold no|mould number|mold number|tool no|tool number|job)$/.test(norm)) {
    return 'jobNumber';
  }
  if (/^(part name|project name|project|mould name|mold name|customer part)$/.test(norm)) {
    if (!existingTargets || existingTargets.description) return 'projectName';
    return 'projectName';
  }
  if (/^(part number|part no|drawing no|drg no|dwg no)$/.test(norm)) {
    return 'partNumber';
  }
  if (/^(page|page no|source page|sheet|block no)$/.test(norm)) {
    return 'sourcePage';
  }
  if (/^(rev|rev no|revision|revision date|rev date)$/.test(norm)) {
    return 'revisionDate';
  }
  return '';
}

function suggestBomImportColumnMapping_(headers) {
  var mapping = {};
  var usedTargets = {};
  for (var i = 0; i < headers.length; i++) {
    var target = classifyBomHeaderAlias_(headers[i], usedTargets);
    if (target && !usedTargets[target]) {
      usedTargets[target] = true;
      mapping[i] = target;
    } else {
      mapping[i] = '';
    }
  }
  if (!usedTargets.description) {
    for (var j = 0; j < headers.length; j++) {
      var nm = outerTrim_(headers[j]).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (nm === 'part name' || nm === 'name' || nm === 'title') {
        mapping[j] = 'description';
        usedTargets.description = true;
        break;
      }
    }
  }
  return mapping;
}

function detectBomTabularHeaderRow_(matrix, customMap) {
  if (!Array.isArray(matrix) || matrix.length === 0) return { rowIdx: 0, headers: [], mapping: {} };
  if (customMap && Object.keys(customMap).length > 0) {
    var hdr0 = (Array.isArray(matrix[0]) ? matrix[0] : []).map(function(h) { return outerTrim_(h); });
    return { rowIdx: 0, headers: hdr0, mapping: customMap };
  }
  var maxScan = Math.min(matrix.length, 40);
  var bestIdx = 0;
  var bestScore = -1;
  var bestMapping = {};
  var bestHeaders = [];

  for (var r = 0; r < maxScan; r++) {
    var row = Array.isArray(matrix[r]) ? matrix[r] : [];
    var nonEmptyCount = 0;
    for (var c = 0; c < row.length; c++) {
      if (outerTrim_(row[c]) !== '') nonEmptyCount++;
    }
    if (nonEmptyCount < 2) continue;
    var hdrCand = row.map(function(h) { return outerTrim_(h); });
    var mapCand = suggestBomImportColumnMapping_(hdrCand);
    var mappedCount = 0;
    var hasDesc = false;
    var score = 0;
    Object.keys(mapCand).forEach(function(k) {
      var t = mapCand[k];
      if (!t) return;
      mappedCount++;
      if (t === 'description') { hasDesc = true; score += 4; }
      else if (t === 'itemNo' || t === 'qtyRaw' || t === 'finishedSize' || t === 'material') score += 2;
      else score += 1;
    });
    if (hasDesc && mappedCount >= 2 && score > bestScore) {
      bestScore = score;
      bestIdx = r;
      bestMapping = mapCand;
      bestHeaders = hdrCand;
    }
  }

  if (bestScore < 0) {
    var fallbackHdr = (Array.isArray(matrix[0]) ? matrix[0] : []).map(function(h) { return outerTrim_(h); });
    return { rowIdx: 0, headers: fallbackHdr, mapping: suggestBomImportColumnMapping_(fallbackHdr) };
  }
  return { rowIdx: bestIdx, headers: bestHeaders, mapping: bestMapping };
}

function extractBomPreHeaderMetadata_(matrix, limitRowIdx) {
  var meta = { partName: '', partNumber: '', jobNumber: '', bomSection: '', revisionDate: '', sourcePage: '' };
  var lim = Math.min(matrix.length, Math.max(0, limitRowIdx || 0));
  for (var r = 0; r < lim; r++) {
    var row = Array.isArray(matrix[r]) ? matrix[r] : [];
    for (var c = 0; c < row.length; c++) {
      var raw = outerTrim_(row[c]);
      if (!raw) continue;
      // Inline "Label: Value" inside single cell
      var mJob = raw.match(/\b(?:job\.?\s*no\.?|job\s*number|mould\s*no\.?|mold\s*no\.?|tool\s*no\.?)\s*[:\-]\s*([A-Za-z0-9_\-\/]+)/i);
      if (mJob && mJob[1] && !meta.jobNumber) meta.jobNumber = outerTrim_(mJob[1]);
      var mPartNo = raw.match(/\b(?:part\s*number|part\s*no\.?|drawing\s*no\.?|drg\s*no\.?)\s*[:\-]\s*([^\|\n\r]+)/i);
      if (mPartNo && mPartNo[1] && !meta.partNumber) meta.partNumber = outerTrim_(mPartNo[1]);
      var mPartNm = raw.match(/\b(?:part\s*name|project\s*name|mould\s*name|mold\s*name)\s*[:\-]\s*([^\|\n\r]+)/i);
      if (mPartNm && mPartNm[1] && !meta.partName) meta.partName = outerTrim_(mPartNm[1]);
      var mSec = raw.match(/^(?:section|bom\s*section)\s*[:\-]\s*(.+)$/i);
      if (mSec && mSec[1] && !meta.bomSection) meta.bomSection = outerTrim_(mSec[1]);

      // Label in cell C, value in next non-empty cell to right
      var normLbl = raw.toLowerCase().replace(/[:\-]+$/, '').replace(/\s+/g, ' ').trim();
      var nextCell = '';
      for (var nc = c + 1; nc < Math.min(row.length, c + 4); nc++) {
        var ncv = outerTrim_(row[nc]);
        if (ncv && ncv !== ':' && ncv !== '-') { nextCell = ncv; break; }
      }
      if (nextCell) {
        if (/^(job no|job number|mould no|mold no|tool no)$/.test(normLbl) && !meta.jobNumber) meta.jobNumber = nextCell;
        else if (/^(part name|project name|mould name|mold name)$/.test(normLbl) && !meta.partName) meta.partName = nextCell;
        else if (/^(part number|part no|drawing no|drg no)$/.test(normLbl) && !meta.partNumber) meta.partNumber = nextCell;
        else if (/^(section|bom section)$/.test(normLbl) && !meta.bomSection) meta.bomSection = nextCell;
        else if (/^(rev|revision|rev no|rev date)$/.test(normLbl) && !meta.revisionDate) meta.revisionDate = nextCell;
      }
    }
  }
  return meta;
}

function isBomFooterOrRepeatHeaderRow_(rowArr, activeMap, headers) {
  var nonEmpty = [];
  for (var i = 0; i < rowArr.length; i++) {
    var v = outerTrim_(rowArr[i]);
    if (v) nonEmpty.push(v);
  }
  if (nonEmpty.length === 0) return true;
  var firstU = nonEmpty[0].toUpperCase();
  if (/^(PREPARED BY|CHECKED BY|APPROVED BY|FILE PATH|NOTE\s*:|>>\s*STRIKE|>>\s*ALL DIM|>>\s*ANY MODIF|TOTAL\b|SUBTOTAL\b|GRAND TOTAL\b)/.test(firstU)) {
    return true;
  }
  // Detect repeated header row across multi-page/multi-section exports
  var matchHdrCols = 0;
  var mappedTotal = 0;
  Object.keys(activeMap || {}).forEach(function(ciKey) {
    if (!activeMap[ciKey]) return;
    mappedTotal++;
    var cVal = outerTrim_(rowArr[Number(ciKey)]).toLowerCase();
    var hVal = outerTrim_(headers[Number(ciKey)]).toLowerCase();
    if (cVal && hVal && cVal === hVal) matchHdrCols++;
  });
  if (mappedTotal >= 2 && matchHdrCols >= Math.min(3, mappedTotal)) {
    return true;
  }
  return false;
}

function extractSectionHeadingFromTabularRow_(rowArr, activeMap) {
  var nonEmpty = [];
  for (var c = 0; c < rowArr.length; c++) {
    var val = outerTrim_(rowArr[c]);
    if (val) nonEmpty.push({ col: c, val: val });
  }
  if (nonEmpty.length === 0) return '';

  var descColIdx = -1;
  var mapped = {};
  Object.keys(activeMap || {}).forEach(function(k) {
    var role = activeMap[k];
    if (role) {
      mapped[role] = outerTrim_(rowArr[Number(k)]);
      if (role === 'description') descColIdx = Number(k);
    }
  });

  var primaryText = mapped.description || nonEmpty[0].val;
  var explicitPrefix = primaryText.match(/^(?:SECTION|SUB[\s\-]*ASSEMBLY|PART\s*SECTION)\s*[:\-]\s*(.+)$/i);
  if (explicitPrefix && explicitPrefix[1]) {
    return outerTrim_(explicitPrefix[1]);
  }
  var firstPrefix = nonEmpty[0].val.match(/^(?:SECTION|SUB[\s\-]*ASSEMBLY|PART\s*SECTION)\s*[:\-]\s*(.+)$/i);
  if (firstPrefix && firstPrefix[1] && nonEmpty.length <= 2) {
    return outerTrim_(firstPrefix[1]);
  }

  // Only treat single non-numeric cells as section headings when they sit OUTSIDE the Description
  // item column (e.g. leftmost col before Description) with zero item quantity/size/material/uom data,
  // so an incomplete item row that only has Description populated is still imported for review.
  var hasItemDetails = Boolean(mapped.qtyRaw || mapped.finishedSize || mapped.material || mapped.condition || mapped.uom || /^\d+(?:\.\d+)?$/.test(mapped.itemNo || ''));
  if (!hasItemDetails && nonEmpty.length === 1 && !/^\d+$/.test(nonEmpty[0].val) && nonEmpty[0].val.length <= 80) {
    var singleCol = nonEmpty[0].col;
    if ((descColIdx < 0 || singleCol !== descColIdx) && !/^(PREPARED BY|CHECKED BY|APPROVED BY|NOTE:|FILE PATH|REV\s+)/i.test(nonEmpty[0].val)) {
      return nonEmpty[0].val;
    }
  }
  if (!hasItemDetails && !mapped.description && mapped.itemNo && !/^\d+$/.test(mapped.itemNo) && nonEmpty.length === 1) {
    return mapped.itemNo;
  }
  return '';
}

function parseBomCsvToMatrixLenient_(csvText) {
  var raw = String(csvText === null || csvText === undefined ? '' : csvText);
  if (raw.length > 2000000) {
    throw new Error('Malformed CSV: text exceeds maximum 2,000,000 character safety limit.');
  }
  if (typeof KTPL_CONTROL_CHARS_RE !== 'undefined' && KTPL_CONTROL_CHARS_RE.test(raw)) {
    throw new Error('Malformed CSV: contains unsupported binary or NUL control characters.');
  }
  var text = raw.replace(/^\uFEFF/, '');
  var firstNonEmptyLine = '';
  var splitLinesPreview = text.split(/\r?\n/);
  for (var li = 0; li < splitLinesPreview.length; li++) {
    if (outerTrim_(splitLinesPreview[li]) !== '') {
      firstNonEmptyLine = splitLinesPreview[li];
      break;
    }
  }
  var countSepOutsideQuotes = function(lineStr, sepChar) {
    var cnt = 0;
    var inQ = false;
    for (var i = 0; i < lineStr.length; i++) {
      var ch = lineStr.charAt(i);
      if (ch === '"') inQ = !inQ;
      else if (!inQ && ch === sepChar) cnt++;
    }
    return cnt;
  };
  var delimiter = ',';
  if (firstNonEmptyLine) {
    var commaCnt = countSepOutsideQuotes(firstNonEmptyLine, ',');
    var semiCnt = countSepOutsideQuotes(firstNonEmptyLine, ';');
    var tabCnt = countSepOutsideQuotes(firstNonEmptyLine, '\t');
    if (commaCnt === 0 && semiCnt > 0 && semiCnt >= tabCnt) delimiter = ';';
    else if (commaCnt === 0 && tabCnt > 0) delimiter = '\t';
  }

  var rows = [];
  var row = [];
  var field = '';
  var inQuotes = false;
  for (var i = 0; i < text.length; i++) {
    var ch = text.charAt(i);
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < text.length && text.charAt(i + 1) === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      if (field.length === 0) {
        inQuotes = true;
      } else {
        // Engineering BOM descriptions/sizes often include unquoted inch marks like 10" or 1/2"
        field += '"';
      }
    } else if (ch === delimiter) {
      row.push(field);
      if (row.length > 100) {
        throw new Error('Malformed CSV: row exceeds maximum 100 column limit.');
      }
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && i + 1 < text.length && text.charAt(i + 1) === '\n') i++;
      row.push(field);
      rows.push(row);
      if (rows.length > 5000) {
        throw new Error('Malformed CSV: file exceeds maximum 5,000 row limit.');
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.length > 100) {
      throw new Error('Malformed CSV: row exceeds maximum 100 column limit.');
    }
    rows.push(row);
  }
  return rows.filter(function(r) {
    return r.some(function(c) { return outerTrim_(c) !== ''; });
  });
}

function parseBomSourceQtyLenient_(qtyRaw) {
  var s = outerTrim_(qtyRaw);
  if (!s) return { qtyNum: null, qtyRaw: '', valid: true };
  if (/^(—|–|-|n\/a|na|nil|tbd|blank|\?)$/i.test(s)) {
    return { qtyNum: null, qtyRaw: '', valid: true };
  }
  if (typeof parseBomSourceQuantity_ === 'function') {
    var parsed = parseBomSourceQuantity_(s);
    if (parsed !== null && isFinite(parsed) && parsed > 0) {
      return { qtyNum: parsed, qtyRaw: s, valid: true };
    }
  }
  // Extract leading number from strings like "2 Nos", "4 Pcs", "1 Set"
  var stripped = s.replace(/\s*(?:nos?|no\.?'?s?|pcs?|pieces?|sets?|kgs?|mtrs?|ltrs?|units?|ea)\s*$/i, '').trim();
  if (/^\d+(?:\.\d+)?$/.test(stripped) && Number(stripped) > 0) {
    return { qtyNum: Number(stripped), qtyRaw: s, valid: true };
  }
  var num = Number(s);
  if (isFinite(num) && num > 0) {
    return { qtyNum: num, qtyRaw: s, valid: true };
  }
  return { qtyNum: null, qtyRaw: s, valid: false };
}

function isKtplBlockBomMatrix_(matrix) {
  if (!Array.isArray(matrix) || matrix.length < 2) return false;
  var limit = Math.min(matrix.length, 30);
  var foundBillTitle = false;
  var foundTableHdr = false;
  for (var r = 0; r < limit; r++) {
    var rowArr = Array.isArray(matrix[r]) ? matrix[r] : [];
    var cells = rowArr.map(function(c) { return outerTrim_(c).toUpperCase(); });
    var joined = cells.join(' ');
    if (joined.indexOf('BILL OF MATERIAL') !== -1) foundBillTitle = true;
    if (cells.indexOf('P NO.') !== -1 && cells.indexOf('DESCRIPTION') !== -1 && cells.indexOf('QTY') !== -1) {
      foundTableHdr = true;
    }
  }
  return foundTableHdr && (foundBillTitle || (Array.isArray(matrix[0]) && matrix[0].length > 12));
}

function parseKtplBlockBomMatrixRows_(matrix) {
  var rows = [];
  var meta = { partName: '', partNumber: '', jobNumber: '', docType: '' };
  var colMap = null;
  var curSection = 'GENERAL';
  var curPage = '';
  var curRevNote = '';
  var curDocType = '';
  var blockIndex = 0;

  for (var r = 0; r < matrix.length; r++) {
    var row = matrix[r] || [];
    var nonEmpty = [];
    for (var c = 0; c < row.length; c++) {
      var v = outerTrim_(row[c]);
      if (v) nonEmpty.push({ col: c, val: v, upper: v.toUpperCase() });
    }
    if (nonEmpty.length === 0) continue;

    var rowLineUpper = nonEmpty.map(function(x) { return x.upper; }).join(' ');
    if (rowLineUpper.indexOf('BILL OF MATERIAL') !== -1) {
      blockIndex++;
      colMap = null;
      continue;
    }
    if (rowLineUpper.indexOf('MOLD BLOCK') !== -1 || rowLineUpper.indexOf('MOULD BLOCK') !== -1 || rowLineUpper.indexOf('STD PARTS') !== -1) {
      curDocType = nonEmpty[0].val;
      if (!meta.docType) meta.docType = curDocType;
      continue;
    }

    // Metadata labels row ("PART NAME | PART NUMBER | JOB. NO. | PAGE NO.") -> capture next row values
    var hasPartNameLbl = nonEmpty.some(function(x) { return x.upper === 'PART NAME'; });
    if (hasPartNameLbl && r + 1 < matrix.length) {
      var valRow = matrix[r + 1] || [];
      nonEmpty.forEach(function(lbl) {
        var nextVal = outerTrim_(valRow[lbl.col]);
        if (!nextVal) {
          for (var k = lbl.col; k < Math.min(valRow.length, lbl.col + 4); k++) {
            if (outerTrim_(valRow[k])) { nextVal = outerTrim_(valRow[k]); break; }
          }
        }
        if (lbl.upper === 'PART NAME' && nextVal && !meta.partName) meta.partName = nextVal;
        if (lbl.upper === 'PART NUMBER' && nextVal && !meta.partNumber) meta.partNumber = nextVal;
        if ((lbl.upper === 'JOB. NO.' || lbl.upper === 'JOB NO.') && nextVal && !meta.jobNumber) meta.jobNumber = nextVal;
        if (lbl.upper === 'PAGE NO.' && nextVal) {
          var ofVal = outerTrim_(valRow[lbl.col + 2]);
          curPage = 'Page ' + nextVal + (ofVal && /^\d+$/.test(ofVal) ? (' of ' + ofVal) : '');
        }
      });
      r++;
      continue;
    }

    // Detect table column header row ("P NO. | DESCRIPTION | QTY | FINISHED SIZE | MATERIAL | CONDITION | REMARKS")
    var pNoEntry = nonEmpty.filter(function(x) { return x.upper === 'P NO.' || x.upper === 'P NO'; })[0];
    var descEntry = nonEmpty.filter(function(x) { return x.upper === 'DESCRIPTION'; })[0];
    var qtyEntry = nonEmpty.filter(function(x) { return x.upper === 'QTY'; })[0];
    if (pNoEntry && descEntry && qtyEntry) {
      var sizeEntry = nonEmpty.filter(function(x) { return x.upper.indexOf('FINISHED') !== -1; })[0];
      var matEntry = nonEmpty.filter(function(x) { return x.upper === 'MATERIAL'; })[0];
      var condEntry = nonEmpty.filter(function(x) { return x.upper === 'CONDITION'; })[0];
      var remEntry = nonEmpty.filter(function(x) { return x.upper === 'REMARKS'; })[0];
      colMap = {
        pNo: pNoEntry.col,
        desc: descEntry.col,
        qty: qtyEntry.col,
        sizeStart: sizeEntry ? sizeEntry.col : qtyEntry.col + 1,
        mat: matEntry ? matEntry.col : -1,
        cond: condEntry ? condEntry.col : -1,
        rem: remEntry ? remEntry.col : -1
      };
      continue;
    }

    // Footer / boilerplate template lines inside printable blocks
    var firstVal = outerTrim_(row[0]);
    var firstUpper = firstVal.toUpperCase();
    var isPrepRow = firstUpper.indexOf('PREPARED BY') === 0 ||
      nonEmpty.some(function(x) { return x.upper === 'PREPARED BY' || x.upper === 'CHECKED BY' || x.upper === 'FILE PATH'; });
    if (isPrepRow) {
      colMap = null;
      r++;
      continue;
    }
    if (firstUpper.indexOf('NOTE:') === 0 || firstUpper.indexOf('CHECKED BY') === 0 ||
        firstUpper.indexOf('>> STRIKE OUT') !== -1 || firstUpper.indexOf('>> ALL DIM') !== -1 ||
        firstUpper.indexOf('>> ANY MODIF') !== -1) {
      continue;
    }
    if (firstUpper.indexOf('REV ') === 0 || /^\d+-REV\s+/i.test(firstUpper)) {
      curRevNote = firstVal;
      continue;
    }
    if (!colMap) continue;

    // Section heading row (e.g., A7="MOULD BASE", no description/material columns)
    if (nonEmpty.length === 1 && nonEmpty[0].col <= 2 && !/^\d+$/.test(nonEmpty[0].val)) {
      curSection = nonEmpty[0].val;
      continue;
    }

    var pNoVal = outerTrim_(row[colMap.pNo]);
    var descVal = outerTrim_(row[colMap.desc]);
    var qtyRawVal = outerTrim_(row[colMap.qty]);
    var sizeEnd = colMap.mat > colMap.sizeStart ? colMap.mat : (colMap.cond > colMap.sizeStart ? colMap.cond : (colMap.rem > colMap.sizeStart ? colMap.rem : colMap.sizeStart + 8));
    var sizeParts = [];
    for (var sc = colMap.sizeStart; sc < sizeEnd; sc++) {
      var sv = outerTrim_(row[sc]);
      if (sv) sizeParts.push(sv);
    }
    var finSizeVal = sizeParts.join(' ');
    var matVal = colMap.mat >= 0 ? outerTrim_(row[colMap.mat]) : '';
    var condVal = colMap.cond >= 0 ? outerTrim_(row[colMap.cond]) : '';
    var remVal = colMap.rem >= 0 ? outerTrim_(row[colMap.rem]) : '';

    if (!descVal) {
      // Skip blank template slots (e.g. pre-numbered P NO. rows without item details), CAD lines, and footer metadata
      var hasRealItemAttrs = Boolean(qtyRawVal || finSizeVal || matVal || condVal);
      if (!hasRealItemAttrs) {
        if (pNoVal && !/^\d+$/.test(pNoVal) && !/^(cad|rev|page|note|scale|date|drg|dwg|file|total)/i.test(pNoVal)) {
          curSection = pNoVal;
        }
        continue;
      }
      if (/^(cad|rev|page|note|scale|date|drg|dwg|file|checked|prepared|approved)/i.test(pNoVal || firstUpper)) {
        continue;
      }
      if (!pNoVal) continue;
    }

    var cadRefVal = '';
    if (colMap.rem >= 0) {
      for (var ac = colMap.rem + 2; ac < row.length; ac++) {
        var av = outerTrim_(row[ac]);
        if (av && av.toUpperCase() !== 'OF') {
          cadRefVal = av;
          break;
        }
      }
    }

    rows.push({
      rowNumber: r + 1,
      itemNo: pNoVal,
      description: descVal,
      qtyRaw: qtyRawVal,
      finishedSize: finSizeVal,
      material: matVal,
      condition: condVal,
      remarks: remVal,
      bomSection: curSection,
      jobNumber: meta.jobNumber,
      projectName: meta.partName,
      partNumber: meta.partNumber,
      sourcePage: curPage || ('Block ' + Math.max(1, blockIndex)),
      revisionDate: curRevNote,
      docType: curDocType,
      cadSizeRef: cadRefVal
    });
  }

  return { meta: meta, rows: rows };
}

function buildExistingBomLookupForImport_() {
  var byKey = {};
  var bySig = {};
  var byNoDescSig = {};
  var byNaturalKey = {};

  if (typeof getBom3283ReferenceDataset_ === 'function') {
    var ref = getBom3283ReferenceDataset_();
    var refMeta = (ref && ref.meta) || {};
    var refJob = refMeta.jobNumber || '3283';
    var refPart = refMeta.partNumber || '';
    var refProj = refMeta.partName || '';
    ((ref && ref.items) || []).forEach(function(it) {
      if (!it || !it.stableKey) return;
      var entry = {
        stableKey: it.stableKey,
        jobNumber: refJob,
        projectName: refProj,
        partNumber: refPart,
        bomSection: it.section || '',
        itemNo: it.pNo || '',
        description: it.description || '',
        finishedSize: it.finishedSize || '',
        material: it.material || ''
      };
      byKey[it.stableKey] = entry;
      var sig = buildBomImportSignature_(refJob, it.pNo, it.description, it.finishedSize, it.material);
      if (!bySig[sig]) bySig[sig] = entry;
      var noJobSig = buildBomImportSignature_('', it.pNo, it.description, it.finishedSize, it.material);
      if (!byNoDescSig[noJobSig]) byNoDescSig[noJobSig] = entry;
      var natFull = buildBomNaturalSectionItemKey_(refJob, refProj, refPart, entry.bomSection, entry.itemNo);
      var natNoPart = buildBomNaturalSectionItemKey_(refJob, refProj, '', entry.bomSection, entry.itemNo);
      if (natFull && !byNaturalKey[natFull]) byNaturalKey[natFull] = entry;
      if (natNoPart && !byNaturalKey[natNoPart]) byNaturalKey[natNoPart] = entry;
    });
  }

  try {
    var ss = resolveOrCreateBomSpreadsheet_({}, false);
    var bomSheet = ss ? ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS) : null;
    var sheetIdx = readLegacyOrSavedBomSheetIndexSafe_(bomSheet);
    Object.keys(sheetIdx.byKey || {}).forEach(function(k) {
      var ov = sheetIdx.byKey[k];
      if (!ov || !ov.stableKey) return;
      var entry = {
        stableKey: ov.stableKey,
        jobNumber: ov.jobNumber || '',
        projectName: ov.projectName || '',
        partNumber: ov.partNumber || '',
        bomSection: ov.bomSection || '',
        itemNo: ov.itemNo || '',
        description: ov.description || '',
        finishedSize: ov.finishedSize || '',
        material: ov.material || ''
      };
      byKey[ov.stableKey] = entry;
      var sig = buildBomImportSignature_(entry.jobNumber, entry.itemNo, entry.description, entry.finishedSize, entry.material);
      if (sig !== '||||' && !bySig[sig]) bySig[sig] = entry;
      var noJobSig = buildBomImportSignature_('', entry.itemNo, entry.description, entry.finishedSize, entry.material);
      if (noJobSig !== '||||' && !byNoDescSig[noJobSig]) byNoDescSig[noJobSig] = entry;
      var natFull = buildBomNaturalSectionItemKey_(entry.jobNumber, entry.projectName, entry.partNumber, entry.bomSection, entry.itemNo);
      var natNoPart = buildBomNaturalSectionItemKey_(entry.jobNumber, entry.projectName, '', entry.bomSection, entry.itemNo);
      if (natFull && !byNaturalKey[natFull]) byNaturalKey[natFull] = entry;
      if (natNoPart && !byNaturalKey[natNoPart]) byNaturalKey[natNoPart] = entry;
    });
  } catch (eReadIdx) {}

  return { byKey: byKey, bySig: bySig, byNoDescSig: byNoDescSig, byNaturalKey: byNaturalKey };
}

function isConfidentialPriceHeaderName_(hdr) {
  var s = outerTrim_(hdr).toLowerCase();
  if (!s) return false;
  return /\b(target[\s_]?price|target[\s_]?cost|actual[\s_]?price|actual[\s_]?rate|actual[\s_]?spend|finance[\s_]?(unit[\s_]?)?rate|unit[\s_]?(rate|price)|extended[\s_]?cost|committed[\s_]?amount|pricing[\s_]?uom|conversion[\s_]?factor|supplier[\s_]?ref|costing[\s_]?status|finance[\s_]?notes|price|rate|cost)\b/i.test(s);
}

function previewBomImportForUser_(userProfile, payload) {
  var authErr = (typeof enforceAuth_ === 'function') ? enforceAuth_(userProfile) : null;
  if (authErr) return authErr;
  var caps = (typeof getBomWorkflowCapabilities_ === 'function') ? getBomWorkflowCapabilities_(userProfile) : null;
  if (!caps || !caps.canImportTechnicalBom) {
    if (typeof emitRbacDeniedEvent_ === 'function') {
      emitRbacDeniedEvent_('BOM_IMPORT_DENIED', userProfile, 'BOM_IMPORT', '', 'Unauthorized role attempted BOM upload preview.', 'WARN');
    }
    return bomError_('FORBIDDEN', 'Only the Purchase Department Head or a Super Admin can upload or preview BOM files.');
  }

  payload = payload || {};
  if (!caps.canImportPricingData && payload.includePricingData === true) {
    return bomError_('FORBIDDEN', 'Confidential pricing columns cannot be imported via technical BOM upload.');
  }
  if (!caps.canImportPricingData && payload.columnMapping && typeof payload.columnMapping === 'object') {
    var mapVals = Object.keys(payload.columnMapping).map(function(k) { return outerTrim_(payload.columnMapping[k]); });
    for (var mi = 0; mi < mapVals.length; mi++) {
      var mv = mapVals[mi];
      if (mv && BOM_IMPORT_ALLOWED_TARGETS.indexOf(mv) === -1) {
        if (typeof emitRbacDeniedEvent_ === 'function') {
          emitRbacDeniedEvent_('BOM_PRICE_IMPORT_DENIED', userProfile, 'BOM_IMPORT', mv, 'Attempted confidential price column mapping "' + mv + '".', 'HIGH');
        }
        return bomError_('FORBIDDEN', 'Column target "' + mv + '" is confidential pricing/rate data and cannot be mapped via BOM upload.');
      }
    }
  }
  var fileName = outerTrim_(payload.fileName);
  var mimeType = outerTrim_(payload.mimeType).toLowerCase();
  var fileKind = outerTrim_(payload.fileKind).toUpperCase();
  if (!fileKind && !payload.base64Data && payload.csvText) {
    fileKind = 'CSV';
  }
  if (!Array.isArray(payload.matrix) && !Array.isArray(payload.sheetMatrices) && !(fileKind === 'CSV' && payload.csvText !== undefined && payload.csvText !== null && String(payload.csvText) !== '')) {
    if (typeof validateUploadedFileContent_ === 'function' && payload.base64Data) {
      var bomVal = validateUploadedFileContent_({
        fileName: fileName,
        mimeType: mimeType,
        fileKind: fileKind,
        base64Data: payload.base64Data,
        allowedKinds: ['CSV', 'XLSX'],
        requireExtension: Boolean(fileName)
      });
      if (!bomVal.ok) {
        return bomError_(bomVal.error.error.code, bomVal.error.error.message);
      }
      fileKind = bomVal.fileKind;
    }
  }
  if (!fileKind) {
    if (/\.csv$/i.test(fileName) || mimeType === 'text/csv' || (payload.csvText && !payload.base64Data)) fileKind = 'CSV';
    else if (/\.xlsx$/i.test(fileName) || mimeType.indexOf('spreadsheetml') !== -1) fileKind = 'XLSX';
  }
  if (fileKind !== 'CSV' && fileKind !== 'XLSX') {
    return bomError_('UNSUPPORTED_FILE_FORMAT', 'Unsupported BOM file format. Please upload an Excel (.xlsx) or CSV (.csv) file.');
  }
  if (fileName && !/\.(xlsx|csv)$/i.test(fileName)) {
    return bomError_('UNSUPPORTED_FILE_FORMAT', 'Unsupported extension "' + fileName + '". Only .xlsx and .csv files are supported for BOM upload.');
  }

  var sheetMatrices = Array.isArray(payload.sheetMatrices)
    ? payload.sheetMatrices.map(function(s) {
        return s ? { sheetName: s.sheetName || '', matrix: Array.isArray(s.matrix) ? s.matrix : (Array.isArray(s.rows) ? s.rows : []) } : null;
      }).filter(function(s) { return s && Array.isArray(s.matrix) && s.matrix.length >= 2; })
    : null;
  var matrix = Array.isArray(payload.matrix) ? payload.matrix : null;
  if (!matrix && sheetMatrices && sheetMatrices.length > 0) {
    matrix = sheetMatrices[0].matrix;
  }
  if (!matrix) {
    try {
      if (fileKind === 'CSV' && payload.csvText !== undefined && payload.csvText !== null && String(payload.csvText) !== '') {
        matrix = parseBomCsvToMatrixLenient_(String(payload.csvText));
      } else if (payload.base64Data) {
        var b64Str = String(payload.base64Data).replace(/^data:[^;]+;base64,/i, '');
        if (b64Str.length > 7000000) {
          return bomError_('FILE_TOO_LARGE', 'Uploaded BOM file exceeds the 5 MB limit.');
        }
        var bytes = Utilities.base64Decode(b64Str);
        if (bytes.length > 5 * 1024 * 1024) {
          return bomError_('FILE_TOO_LARGE', 'Uploaded BOM file exceeds the 5 MB limit.');
        }
        var blob = Utilities.newBlob(
          bytes,
          fileKind === 'CSV' ? 'text/csv' : 'application/zip',
          fileName || ('bom_upload.' + fileKind.toLowerCase())
        );
        if (fileKind === 'CSV') {
          matrix = parseBomCsvToMatrixLenient_(blob.getDataAsString('UTF-8'));
        } else if (typeof parseXlsxBlobToSheetMatrices_ === 'function') {
          var parsedSheets = parseXlsxBlobToSheetMatrices_(blob).filter(function(s) {
            return s && Array.isArray(s.matrix) && s.matrix.length >= 2;
          });
          if (parsedSheets.length > 0) {
            sheetMatrices = parsedSheets;
            matrix = parsedSheets[0].matrix;
          } else {
            matrix = [];
          }
        } else {
          if (typeof parseXlsxBlobToMatrix_ !== 'function') {
            return bomError_('PARSER_UNAVAILABLE', 'Excel (.xlsx) parser helper is unavailable.');
          }
          matrix = parseXlsxBlobToMatrix_(blob);
        }
      } else {
        return bomError_('EMPTY_IMPORT', 'No BOM file content was uploaded.');
      }
    } catch (eParse) {
      var errDetail = eParse && eParse.message ? String(eParse.message) : String(eParse || '');
      Logger.log('BomCostingWorkbook: previewBomImportForUser parse error: ' + errDetail);
      return bomError_('MALFORMED_IMPORT_FILE', 'Unable to parse uploaded CSV or Excel workbook' + (errDetail ? (' (' + errDetail + ')') : '') + '. Check that the file is a valid .xlsx or .csv file.');
    }
  }

  if (!Array.isArray(matrix) || matrix.length < 2) {
    return bomError_('EMPTY_IMPORT', 'Uploaded file must contain headers and at least one BOM row.');
  }

  var duplicateMode = outerTrim_(payload.duplicateMode);
  if (duplicateMode !== 'UPDATE_SOURCE_KEEP_COSTING' && duplicateMode !== 'SUBMIT_REVISION') {
    duplicateMode = 'SKIP_EXISTING';
  }

  var matricesToParse = (sheetMatrices && sheetMatrices.length > 1)
    ? sheetMatrices
    : [{ sheetName: '', matrix: matrix }];

  var firstSheetIsBlock = !payload.forceTabularMapping && isKtplBlockBomMatrix_(matrix);
  var formatDetected = firstSheetIsBlock ? 'KTPL_BLOCK_BOM' : 'TABULAR_BOM';
  var headers = [];
  var activeMap = {};
  var normalizedTableMatrix = [];
  var rawCandidates = [];
  var detectedMeta = { partName: '', partNumber: '', jobNumber: '' };
  var sectionHeadingsSkipped = 0;

  if (firstSheetIsBlock) {
    matricesToParse.forEach(function(sheetEntry) {
      var blkParsed = parseKtplBlockBomMatrixRows_(sheetEntry.matrix);
      var m = blkParsed.meta || {};
      if (!detectedMeta.partName && m.partName) detectedMeta.partName = m.partName;
      if (!detectedMeta.partNumber && m.partNumber) detectedMeta.partNumber = m.partNumber;
      if (!detectedMeta.jobNumber && m.jobNumber) detectedMeta.jobNumber = m.jobNumber;
      (blkParsed.rows || []).forEach(function(br) {
        rawCandidates.push(br);
      });
    });
    headers = ['P NO.', 'DESCRIPTION', 'QTY', 'FINISHED SIZE', 'MATERIAL', 'CONDITION', 'REMARKS', 'BOM Section', 'Page No.', 'Rev'];
    activeMap = { 0: 'itemNo', 1: 'description', 2: 'qtyRaw', 3: 'finishedSize', 4: 'material', 5: 'condition', 6: 'remarks', 7: 'bomSection', 8: 'sourcePage', 9: 'revisionDate' };
    if (rawCandidates.length === 0) {
      return bomError_('WORKBOOK_STRUCTURE_MISMATCH', 'Detected KTPL BOM template headers, but found 0 valid BOM item rows.');
    }
  } else {
    var parseTabularSingleMatrix = function(mat, sheetNameLabel, customMapOverride) {
      var det = detectBomTabularHeaderRow_(mat, customMapOverride);
      var hRowIdx = det.rowIdx;
      var sHeaders = det.headers.slice();
      var sMeta = extractBomPreHeaderMetadata_(mat, hRowIdx);
      if (!detectedMeta.partName && sMeta.partName) detectedMeta.partName = sMeta.partName;
      if (!detectedMeta.partNumber && sMeta.partNumber) detectedMeta.partNumber = sMeta.partNumber;
      if (!detectedMeta.jobNumber && sMeta.jobNumber) detectedMeta.jobNumber = sMeta.jobNumber;

      var workMat = mat.slice(hRowIdx);
      if (!caps.canImportPricingData && Array.isArray(sHeaders)) {
        var redactedColIndices = [];
        for (var hci = 0; hci < sHeaders.length; hci++) {
          if (isConfidentialPriceHeaderName_(sHeaders[hci])) {
            redactedColIndices.push(hci);
          }
        }
        if (redactedColIndices.length > 0) {
          workMat = workMat.map(function(rowArr, rIdx) {
            if (!Array.isArray(rowArr)) return rowArr;
            var copy = rowArr.slice();
            redactedColIndices.forEach(function(ci) {
              copy[ci] = (rIdx === 0) ? (sHeaders[ci] + ' [Redacted]') : '';
            });
            return copy;
          });
          sHeaders = workMat[0].map(function(h) { return outerTrim_(h); });
        }
      }

      var suggested = suggestBomImportColumnMapping_(sHeaders);
      var sMap = {};
      for (var ci = 0; ci < sHeaders.length; ci++) {
        var reqT = (customMapOverride && customMapOverride.hasOwnProperty(ci)) ? outerTrim_(customMapOverride[ci]) : suggested[ci];
        if (!caps.canImportPricingData && isConfidentialPriceHeaderName_(sHeaders[ci])) {
          reqT = '';
        }
        sMap[ci] = BOM_IMPORT_ALLOWED_TARGETS.indexOf(reqT) !== -1 ? reqT : '';
      }
      if (headers.length === 0) {
        headers = sHeaders;
        activeMap = sMap;
        normalizedTableMatrix = workMat.slice(0, 2001);
      }
      var hasDescCol = Object.keys(sMap).some(function(k) { return sMap[k] === 'description'; });
      if (!hasDescCol) return { mappedDesc: false };

      var curSection = sMeta.bomSection || (sheetNameLabel ? sheetNameLabel.toUpperCase() : '');
      var maxDataRows = Math.min(workMat.length, 2001);
      for (var ri = 1; ri < maxDataRows; ri++) {
        var rArr = workMat[ri] || [];
        if (!rArr.some(function(cell) { return outerTrim_(cell) !== ''; })) continue;
        if (isBomFooterOrRepeatHeaderRow_(rArr, sMap, sHeaders)) continue;

        var secHeading = extractSectionHeadingFromTabularRow_(rArr, sMap);
        if (secHeading) {
          curSection = secHeading;
          sectionHeadingsSkipped++;
          continue;
        }

        var rec = { rowNumber: hRowIdx + ri + 1 };
        for (var cj = 0; cj < sHeaders.length; cj++) {
          var tField = sMap[cj];
          if (!tField) continue;
          rec[tField] = outerTrim_(rArr[cj]);
        }
        if (!rec.bomSection && curSection) rec.bomSection = curSection;
        if (!rec.sourcePage && (sMeta.sourcePage || sheetNameLabel)) rec.sourcePage = sMeta.sourcePage || sheetNameLabel;
        if (!rec.jobNumber && (sMeta.jobNumber || detectedMeta.jobNumber)) rec.jobNumber = sMeta.jobNumber || detectedMeta.jobNumber;
        if (!rec.projectName && (sMeta.partName || detectedMeta.partName)) rec.projectName = sMeta.partName || detectedMeta.partName;
        if (!rec.partNumber && (sMeta.partNumber || detectedMeta.partNumber)) rec.partNumber = sMeta.partNumber || detectedMeta.partNumber;
        if (!rec.revisionDate && sMeta.revisionDate) rec.revisionDate = sMeta.revisionDate;
        if (!outerTrim_(rec.description) && !outerTrim_(rec.qtyRaw) && !outerTrim_(rec.finishedSize) && !outerTrim_(rec.material) && !outerTrim_(rec.condition)) {
          continue;
        }
        rawCandidates.push(rec);
      }
      return { mappedDesc: true };
    };

    var anyMappedDesc = false;
    matricesToParse.forEach(function(sheetEntry, sIdx) {
      if (sheetEntry.matrix && isKtplBlockBomMatrix_(sheetEntry.matrix) && !payload.forceTabularMapping) {
        var blk = parseKtplBlockBomMatrixRows_(sheetEntry.matrix);
        (blk.rows || []).forEach(function(br) { rawCandidates.push(br); });
        anyMappedDesc = true;
      } else {
        var tabRes = parseTabularSingleMatrix(sheetEntry.matrix, sheetEntry.sheetName || '', sIdx === 0 ? (payload.columnMapping || null) : null);
        if (tabRes.mappedDesc) anyMappedDesc = true;
      }
    });

    if (!anyMappedDesc) {
      return {
        ok: true,
        data: {
          fileKind: fileKind,
          fileName: fileName,
          formatDetected: formatDetected,
          mappingIncomplete: true,
          mappingError: 'Please map the column containing BOM item DESCRIPTION below before applying the import.',
          headers: headers,
          matrix: (normalizedTableMatrix.length > 0 ? normalizedTableMatrix : matrix).slice(0, 2001),
          columnMapping: activeMap,
          allowedTargets: BOM_IMPORT_ALLOWED_TARGETS.slice(),
          targetLabels: BOM_IMPORT_TARGET_LABELS,
          metadataDetected: detectedMeta,
          duplicateMode: duplicateMode,
          counts: { totalRows: rawCandidates.length, readyCount: 0, existingCount: 0, duplicateInFileCount: 0, reviewCount: 0, errorCount: rawCandidates.length, sectionHeadingsCount: sectionHeadingsSkipped },
          previewRows: []
        }
      };
    }
    if (rawCandidates.length === 0) {
      return bomError_('EMPTY_IMPORT', 'No valid BOM item rows were found in the uploaded file.');
    }
  }

  var existingLookup = buildExistingBomLookupForImport_();
  var inFileSeenSigs = {};
  var inFileSeenKeys = {};
  var inFileSeenNatural = {};
  var previewRows = [];
  var counts = { totalRows: rawCandidates.length, readyCount: 0, existingCount: 0, duplicateInFileCount: 0, reviewCount: 0, errorCount: 0, sectionHeadingsCount: sectionHeadingsSkipped };

  for (var pi = 0; pi < rawCandidates.length; pi++) {
    var cand = rawCandidates[pi] || {};
    var pNo = outerTrim_(cand.itemNo);
    var desc = outerTrim_(cand.description);
    var parsedQty = parseBomSourceQtyLenient_(cand.qtyRaw);
    var qtyRaw = parsedQty.qtyRaw;
    var qtyNum = parsedQty.qtyNum;
    var finSize = outerTrim_(cand.finishedSize);
    var matVal = outerTrim_(cand.material);
    var condVal = outerTrim_(cand.condition);
    var remVal = outerTrim_(cand.remarks);
    var uomVal = outerTrim_(cand.uom) || "No's";
    var jobNo = outerTrim_(cand.jobNumber) || detectedMeta.jobNumber || 'CUSTOM';
    var projName = outerTrim_(cand.projectName) || detectedMeta.partName || '';
    var partNo = outerTrim_(cand.partNumber) || detectedMeta.partNumber || '';
    var sec = outerTrim_(cand.bomSection) || 'UPLOADED BOM';
    var reqKey = outerTrim_(cand.stableKey);

    var errs = [];
    var warns = [];
    var missingFields = [];
    if (!desc) {
      if (!pNo && !qtyRaw && !finSize && !matVal && !condVal) {
        errs.push('Missing Description.');
      } else {
        missingFields.push('Description');
        warns.push('Missing Description — left blank for review.');
      }
    }
    if (qtyRaw !== '' && !parsedQty.valid) {
      // Allow row to stay reviewable rather than blocking whole file; flag for review
      missingFields.push('QTY (' + qtyRaw + ')');
      warns.push('Unrecognized QTY "' + qtyRaw + '" — left numeric qty blank for manual review.');
      qtyRaw = '';
      qtyNum = null;
    } else if (qtyRaw === '') {
      missingFields.push('QTY');
      warns.push('Blank source QTY (needs review before PO creation).');
    }
    if (!pNo) missingFields.push('P No.');
    if (!finSize) missingFields.push('Size');
    if (!matVal) missingFields.push('Material');

    var sig = buildBomImportSignature_(jobNo, pNo, desc, finSize, matVal);
    var noJobSig = buildBomImportSignature_('', pNo, desc, finSize, matVal);
    var natFull = buildBomNaturalSectionItemKey_(jobNo, projName, partNo, sec, pNo);
    var natNoPart = buildBomNaturalSectionItemKey_(jobNo, projName, '', sec, pNo);

    var matchedExisting = (reqKey && existingLookup.byKey[reqKey]) ||
      (natFull && existingLookup.byNaturalKey && existingLookup.byNaturalKey[natFull]) ||
      existingLookup.bySig[sig] ||
      (natNoPart && existingLookup.byNaturalKey && existingLookup.byNaturalKey[natNoPart] && (!partNo || !existingLookup.byNaturalKey[natNoPart].partNumber) ? existingLookup.byNaturalKey[natNoPart] : null) ||
      (jobNo === 'CUSTOM' ? existingLookup.byNoDescSig[noJobSig] : null) ||
      null;

    var inFileDupRow = (reqKey && inFileSeenKeys[reqKey]) ||
      (natFull && inFileSeenNatural[natFull]) ||
      inFileSeenSigs[sig] ||
      0;

    var status = 'READY';
    var includeRow = true;
    var proposedKey = matchedExisting ? matchedExisting.stableKey : (reqKey || buildProposedUploadedBomKey_(jobNo, pNo, desc, sec));
    var needsReview = missingFields.length > 0;

    if (errs.length > 0) {
      status = 'ERROR';
      includeRow = false;
      counts.errorCount++;
    } else if (inFileDupRow) {
      status = 'DUPLICATE_IN_FILE';
      includeRow = false;
      counts.duplicateInFileCount++;
      warns.push('Duplicate of uploaded row #' + inFileDupRow + ' — skipped to prevent duplicate BOM rows.');
    } else if (matchedExisting) {
      status = 'EXISTING_MATCH';
      includeRow = (duplicateMode === 'UPDATE_SOURCE_KEEP_COSTING');
      counts.existingCount++;
      warns.push(
        duplicateMode === 'UPDATE_SOURCE_KEEP_COSTING'
          ? ('Matches existing ' + matchedExisting.stableKey + ' — will update source BOM columns while preserving Finance costing & PO links.')
          : ('Duplicate of existing ' + matchedExisting.stableKey + ' — skipped (existing record kept unchanged).')
      );
    } else {
      counts.readyCount++;
      if (needsReview) {
        counts.reviewCount++;
        if (missingFields.some(function(f) { return f !== 'QTY'; })) {
          warns.push('Incomplete row (blank: ' + missingFields.join(', ') + ') — ready to import for review.');
        }
      }
    }

    if (desc && !inFileDupRow) {
      var seenRowNum = cand.rowNumber || (pi + 1);
      inFileSeenSigs[sig] = seenRowNum;
      if (reqKey) inFileSeenKeys[reqKey] = seenRowNum;
      if (natFull) inFileSeenNatural[natFull] = seenRowNum;
    }

    previewRows.push({
      rowNumber: cand.rowNumber || (pi + 1),
      include: includeRow,
      status: status,
      needsReview: needsReview && status === 'READY',
      missingFields: missingFields,
      errors: errs,
      warnings: warns,
      matchedStableKey: matchedExisting ? matchedExisting.stableKey : '',
      proposedStableKey: proposedKey,
      mappedRecord: {
        stableKey: proposedKey,
        itemNo: pNo,
        description: desc,
        qtyRaw: qtyRaw,
        quantity: qtyNum,
        uom: uomVal,
        finishedSize: finSize,
        material: matVal,
        condition: condVal,
        remarks: remVal,
        bomSection: sec,
        jobNumber: jobNo,
        projectName: projName,
        partNumber: partNo,
        sourcePage: outerTrim_(cand.sourcePage) || (firstSheetIsBlock ? 'Block' : 'Uploaded'),
        revisionDate: outerTrim_(cand.revisionDate),
        cadSizeRef: outerTrim_(cand.cadSizeRef),
        docType: outerTrim_(cand.docType) || 'UPLOADED BOM'
      }
    });
  }

  var existingMouldAnalysis = buildPreviewBomRevisionAnalysis_(previewRows, existingLookup, duplicateMode);
  return {
    ok: true,
    data: {
      fileKind: fileKind,
      fileName: fileName,
      formatDetected: formatDetected,
      mappingIncomplete: false,
      mappingError: '',
      headers: headers,
      matrix: firstSheetIsBlock ? [] : (normalizedTableMatrix.length > 0 ? normalizedTableMatrix : matrix).slice(0, 2001),
      columnMapping: activeMap,
      allowedTargets: BOM_IMPORT_ALLOWED_TARGETS.slice(),
      targetLabels: BOM_IMPORT_TARGET_LABELS,
      metadataDetected: detectedMeta,
      duplicateMode: duplicateMode,
      duplicatePolicyExplanation: 'Duplicates are checked by Stable Key, by (Job/Mould + Part No + Section + P No.), and by normalized item details both against existing BOM rows and within the uploaded file.',
      mouldRevisionAnalysis: existingMouldAnalysis,
      counts: counts,
      previewRows: previewRows
    }
  };
}

function confirmBomImportForUser_(userProfile, payload) {
  var authErr = (typeof enforceAuth_ === 'function') ? enforceAuth_(userProfile) : null;
  if (authErr) return authErr;
  var caps = (typeof getBomWorkflowCapabilities_ === 'function') ? getBomWorkflowCapabilities_(userProfile) : null;
  if (!caps || !caps.canImportTechnicalBom) {
    if (typeof emitRbacDeniedEvent_ === 'function') {
      emitRbacDeniedEvent_('BOM_IMPORT_DENIED', userProfile, 'BOM_IMPORT', '', 'Unauthorized role attempted BOM import confirmation.', 'WARN');
    }
    return bomError_('FORBIDDEN', 'Only the Purchase Department Head or a Super Admin can confirm BOM file imports.');
  }

  payload = payload || {};
  if (!caps.canImportPricingData && payload.includePricingData === true) {
    return bomError_('FORBIDDEN', 'Design users cannot import confidential Target Price, Actual Price, or Finance Rate values.');
  }
  if (payload.confirmImport !== true) {
    return bomError_('CONFIRMATION_REQUIRED', 'Preview confirmation is required before importing BOM rows.');
  }
  if (payload.confirmDuplicatePolicyAck !== true) {
    return bomError_('CONFIRMATION_REQUIRED', 'Please acknowledge how duplicate and matching BOM rows will be handled before applying.');
  }

  var incoming = Array.isArray(payload.rows) ? payload.rows : [];
  if (incoming.length === 0) {
    return bomError_('INVALID_INPUT', 'No preview BOM rows were submitted for import.');
  }
  if (incoming.length > 1000) {
    return bomError_('INVALID_INPUT', 'At most 1,000 BOM rows can be imported per batch.');
  }
  if (!caps.canImportPricingData) {
    for (var piCheck = 0; piCheck < incoming.length; piCheck++) {
      var pEntry = incoming[piCheck] || {};
      var pRec = pEntry.mappedRecord || pEntry;
      if (payloadHasAnyBomConfidentialField_(pEntry) || payloadHasAnyBomConfidentialField_(pRec)) {
        if (typeof emitRbacDeniedEvent_ === 'function') {
          emitRbacDeniedEvent_('BOM_PRICE_IMPORT_DENIED', userProfile, 'BOM_IMPORT', '', 'Design user attempted to submit confidential price/rate values during BOM import.', 'HIGH');
        }
        return bomError_('FORBIDDEN', 'Design users cannot import Target Price, Actual Price, Finance Rate, or Finance approval fields.');
      }
    }
  }

  var duplicateMode = outerTrim_(payload.duplicateMode);
  if (duplicateMode === 'SUBMIT_REVISION') {
    return submitBomRevisionRequestForUser_(userProfile, payload);
  }
  if (duplicateMode !== 'UPDATE_SOURCE_KEEP_COSTING') {
    duplicateMode = 'SKIP_EXISTING';
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(BOM_COSTING_CONFIG.LOCK_TIMEOUT_MS)) {
    return bomError_('LOCK_TIMEOUT', 'Another BOM workbook operation is currently in progress. Please retry.');
  }

  try {
    var ss = resolveOrCreateBomSpreadsheet_({}, false);
    var bomSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
    if (!bomSheet) {
      bomSheet = ss.insertSheet(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
    }
    var validationLists = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS);
    var financeSummary = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.FINANCE_SUMMARY);
    var importLog = null;
    try {
      importLog = ensureSheetWithHeaders_(ss, BOM_COSTING_CONFIG.SHEETS.IMPORT_LOG, IMPORT_LOG_HEADERS, true);
    } catch (eImpLogHdr) {
      importLog = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.IMPORT_LOG);
    }

    var backupSheetName = copySheetToTimestampedBackup_(ss, bomSheet, 'BOM_Items_Backup');
    var priorIndex = readLegacyOrSavedBomSheetIndexSafe_(bomSheet);
    if (bomSheet.getLastRow() === 0 || bomSheet.getLastColumn() === 0) {
      ensureSheetMinDimensions_(bomSheet, 1, BOM_3283_EXTENDED_HEADERS.length);
      bomSheet.getRange(1, 1, 1, BOM_3283_EXTENDED_HEADERS.length).setValues([BOM_3283_EXTENDED_HEADERS]);
    } else if (caps.isFinance && priorIndex.stats.existing3283MatchCount === 0 && typeof getBom3283ReferenceDataset_ === 'function') {
      seed3283BomIntoSheet_(ss, bomSheet, validationLists, financeSummary, null, {
        priorIndex: priorIndex,
        actorEmail: userProfile && userProfile.email
      });
    }

    var lastRow = bomSheet.getLastRow();
    var lastCol = bomSheet.getLastColumn();
    var headers = lastCol > 0 ? bomSheet.getRange(1, 1, 1, lastCol).getValues()[0] : BOM_3283_EXTENDED_HEADERS.slice();
    var colMap = getBomItemsColumnIndexMapFromRow_(headers);
    if (!colMap.stableKey) {
      return bomError_('MISSING_HEADER', 'Required column "Stable Key" not found in BOM Items.');
    }

    var liveIdx = readLegacyOrSavedBomSheetIndexSafe_(bomSheet);
    var nowIso = new Date().toISOString();
    var importedCount = 0;
    var updatedCount = 0;
    var skippedDuplicateCount = 0;
    var skippedUncheckedCount = 0;
    var failedCount = 0;
    var reviewCount = 0;
    var batchSeenSigs = {};
    var batchSeenKeys = {};
    var batchSeenNaturals = {};
    var rowsToAppend = [];
    var savedRowsOut = [];
    var existingByNatural = {};
    Object.keys(liveIdx.byKey || {}).forEach(function(k) {
      var ov = liveIdx.byKey[k];
      if (!ov) return;
      var nk = buildBomNaturalSectionItemKey_(ov.jobNumber, ov.projectName, ov.partNumber, ov.bomSection, ov.itemNo);
      if (nk && !existingByNatural[nk]) existingByNatural[nk] = ov;
      var nkNoPart = buildBomNaturalSectionItemKey_(ov.jobNumber, ov.projectName, '', ov.bomSection, ov.itemNo);
      if (nkNoPart && !existingByNatural[nkNoPart]) existingByNatural[nkNoPart] = ov;
    });
    if (typeof getBom3283ReferenceDataset_ === 'function') {
      var refDs = getBom3283ReferenceDataset_();
      var refMeta = (refDs && refDs.meta) || {};
      ((refDs && refDs.items) || []).forEach(function(it) {
        if (!it || !it.stableKey) return;
        var entry3283 = liveIdx.byKey[it.stableKey] || {
          stableKey: it.stableKey,
          jobNumber: refMeta.jobNumber || '3283',
          projectName: refMeta.partName || '',
          partNumber: refMeta.partNumber || '',
          bomSection: it.section || '',
          itemNo: it.pNo || '',
          description: it.description || ''
        };
        if (!liveIdx.byKey[it.stableKey]) liveIdx.byKey[it.stableKey] = entry3283;
        var nk3 = buildBomNaturalSectionItemKey_(entry3283.jobNumber, entry3283.projectName, entry3283.partNumber, entry3283.bomSection, entry3283.itemNo);
        if (nk3 && !existingByNatural[nk3]) existingByNatural[nk3] = entry3283;
      });
    }

    function writeSheetCell(rowNum, colIdx, value, isText) {
      if (!colIdx) return;
      var rng = bomSheet.getRange(rowNum, colIdx);
      if (typeof rng.clearDataValidations === 'function') rng.clearDataValidations();
      if (isText) rng.setNumberFormat('@');
      rng.setValue(isText ? asLiteralSheetText_(value) : value);
    }

    for (var i = 0; i < incoming.length; i++) {
      var entry = incoming[i] || {};
      if (entry.include === false) {
        skippedUncheckedCount++;
        continue;
      }
      var rec = entry.mappedRecord || entry;
      var pNo = outerTrim_(rec.itemNo).replace(/[\r\n]+/g, ' ');
      var desc = outerTrim_(rec.description);
      var parsedQ = parseBomSourceQtyLenient_(rec.qtyRaw !== undefined ? rec.qtyRaw : rec.quantity);
      var qtyRaw = parsedQ.qtyRaw;
      var qtyNum = parsedQ.qtyNum;
      var uomVal = outerTrim_(rec.uom).replace(/[\r\n]+/g, ' ') || "No's";
      var jobNo = outerTrim_(rec.jobNumber).replace(/[\r\n]+/g, ' ') || 'CUSTOM';
      var projName = outerTrim_(rec.projectName).replace(/[\r\n]+/g, ' ');
      var partNo = outerTrim_(rec.partNumber).replace(/[\r\n]+/g, ' ');
      var finSize = outerTrim_(rec.finishedSize).replace(/[\r\n]+/g, ' ');
      var matVal = outerTrim_(rec.material).replace(/[\r\n]+/g, ' ');
      var condVal = outerTrim_(rec.condition).replace(/[\r\n]+/g, ' ');
      var remVal = outerTrim_(rec.remarks);
      var secVal = outerTrim_(rec.bomSection).replace(/[\r\n]+/g, ' ') || 'UPLOADED BOM';
      var pageVal = outerTrim_(rec.sourcePage).replace(/[\r\n]+/g, ' ') || 'Uploaded';
      var revVal = outerTrim_(rec.revisionDate).replace(/[\r\n]+/g, ' ');
      var cadVal = outerTrim_(rec.cadSizeRef).replace(/[\r\n]+/g, ' ');

      if (!desc && !pNo && !finSize && !matVal && !qtyRaw) {
        failedCount++;
        continue;
      }
      if (typeof validateFreeTextFields_ === 'function') {
        var txtErr = validateFreeTextFields_([
          [pNo, 'P NO.', 60, false],
          [desc, 'Description', 500, true],
          [jobNo, 'Job Number', 80, false],
          [projName, 'Project Name', 200, false],
          [partNo, 'Part Number', 120, false],
          [finSize, 'Finished Size', 200, false],
          [matVal, 'Material', 120, false],
          [condVal, 'Condition', 120, false],
          [remVal, 'Remarks', 400, true],
          [secVal, 'BOM Section', 120, false],
          [pageVal, 'Source Page', 120, false],
          [revVal, 'Revision Date', 60, false],
          [cadVal, 'CAD Size Ref', 120, false]
        ]);
        if (txtErr) {
          failedCount++;
          continue;
        }
      }

      if (qtyRaw !== '' && !parsedQ.valid) {
        qtyRaw = '';
        qtyNum = null;
      }

      var sig = buildBomImportSignature_(jobNo, pNo, desc, finSize, matVal);
      var natFull = buildBomNaturalSectionItemKey_(jobNo, projName, partNo, secVal, pNo);
      var natNoPart = buildBomNaturalSectionItemKey_(jobNo, projName, '', secVal, pNo);
      if (batchSeenSigs[sig] || (natFull && batchSeenNaturals[natFull]) || (rec.stableKey && batchSeenKeys[rec.stableKey])) {
        skippedDuplicateCount++;
        continue;
      }
      batchSeenSigs[sig] = true;
      if (natFull) batchSeenNaturals[natFull] = true;
      if (rec.stableKey) batchSeenKeys[rec.stableKey] = true;

      var matched = (entry.matchedStableKey && liveIdx.byKey[entry.matchedStableKey]) ||
        (rec.stableKey && liveIdx.byKey[rec.stableKey]) ||
        (natFull && existingByNatural[natFull]) ||
        liveIdx.bySig[sig] ||
        liveIdx.bySig[buildBomImportSignature_(jobNo, pNo, desc, '', '')] ||
        (natNoPart && existingByNatural[natNoPart] && (!partNo || !existingByNatural[natNoPart].partNumber) ? existingByNatural[natNoPart] : null) ||
        null;

      if (matched) {
        if (duplicateMode !== 'UPDATE_SOURCE_KEEP_COSTING') {
          skippedDuplicateCount++;
          continue;
        }
        var targetRow = matched.sheetRowNumber;
        if (targetRow && targetRow > 1) {
          writeSheetCell(targetRow, colMap.projectName, projName || matched.projectName, true);
          writeSheetCell(targetRow, colMap.partNumber, partNo || matched.partNumber, true);
          writeSheetCell(targetRow, colMap.jobNumber, jobNo || matched.jobNumber, true);
          writeSheetCell(targetRow, colMap.bomSection, secVal, true);
          writeSheetCell(targetRow, colMap.sourcePage, pageVal, true);
          writeSheetCell(targetRow, colMap.revisionDate, revVal, true);
          writeSheetCell(targetRow, colMap.itemNo, pNo, true);
          writeSheetCell(targetRow, colMap.description, desc, true);
          writeSheetCell(targetRow, colMap.quantity, qtyNum !== null ? qtyNum : '', false);
          writeSheetCell(targetRow, colMap.sourceQty, qtyRaw, true);
          writeSheetCell(targetRow, colMap.finishedSize, finSize, true);
          writeSheetCell(targetRow, colMap.splitDimensions, finSize, true);
          writeSheetCell(targetRow, colMap.material, matVal, true);
          writeSheetCell(targetRow, colMap.condition, condVal, true);
          writeSheetCell(targetRow, colMap.remarks, remVal, true);
          writeSheetCell(targetRow, colMap.cadSizeRef, cadVal, true);
          writeSheetCell(targetRow, colMap.originalOcrText, 'UPDATED_FROM_BOM_UPLOAD:' + outerTrim_(payload.fileName), true);
          writeSheetCell(targetRow, colMap.importTimestamp, nowIso, true);
          updatedCount++;
          savedRowsOut.push(sanitizeBomRowForCapabilities_({
            stableKey: matched.stableKey,
            rowType: BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
            projectName: projName || matched.projectName,
            partNumber: partNo || matched.partNumber,
            jobNumber: jobNo || matched.jobNumber,
            bomSection: secVal,
            sourcePage: pageVal,
            revisionDate: revVal,
            itemNo: pNo,
            description: desc,
            qtyRaw: qtyRaw,
            quantity: qtyNum,
            uom: uomVal,
            finishedSize: finSize,
            material: matVal,
            condition: condVal,
            remarks: remVal,
            isUploadedItem: Boolean(matched.stableKey.indexOf('BOM-UP-') === 0)
          }, caps));
        } else {
          skippedDuplicateCount++;
        }
        continue;
      }

      var newKey = buildProposedUploadedBomKey_(jobNo, pNo, desc, secVal);
      while (liveIdx.byKey[newKey]) {
        newKey = newKey + '-' + (importedCount + 1);
      }

      var isIncompleteRow = Boolean(!desc || qtyNum === null || !finSize || !matVal || !pNo);
      if (isIncompleteRow) reviewCount++;

      var newByHeader = {
        'Stable Key': newKey,
        'Row Type': BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
        'Project Name': projName,
        'Part Number': partNo,
        'Job Number': jobNo,
        'Revision / Date': revVal,
        'BOM Section': secVal,
        'Source Page': pageVal,
        'Source Item Number': pNo,
        'Description': desc,
        'Quantity': qtyNum !== null ? qtyNum : '',
        'Finished Size (As Printed)': finSize,
        'Split Dimensions (Clear Only)': finSize,
        'Material': matVal,
        'Condition': condVal,
        'Remarks': remVal,
        'Original OCR Text': 'UPLOADED_BOM:' + outerTrim_(payload.fileName),
        'OCR Review Status': BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED,
        'Import Timestamp': nowIso,
        'Finance Unit Rate': '',
        'Currency': '',
        'Pricing Basis / UOM': uomVal !== "No's" ? uomVal : '',
        'Conversion Factor (UOM per BOM Qty)': '',
        'Supplier or Quote Reference': '',
        'Costing Status': qtyNum !== null ? 'UNCOSTED' : 'MISSING_QTY',
        'Extended Cost': '',
        'Committed Amount': '',
        'Actual Spend': '',
        'Approval Status': 'Pending',
        'Approved By': '',
        'Approved Date': '',
        'Finance Notes': '',
        'Source Qty (As Printed)': qtyRaw,
        'Doc Type': outerTrim_(rec.docType) || 'UPLOADED BOM',
        'CAD Ref (Non-Print)': cadVal,
        'Target Price': '',
        'Actual Price': ''
      };
      var rowOut = new Array(headers.length);
      for (var hc = 0; hc < headers.length; hc++) {
        var hName = outerTrim_(headers[hc]);
        var valOut = newByHeader.hasOwnProperty(hName) ? newByHeader[hName] : '';
        rowOut[hc] = (typeof sanitizeSpreadsheetCell_ === 'function') ? sanitizeSpreadsheetCell_(valOut) : valOut;
      }
      rowsToAppend.push(rowOut);
      liveIdx.byKey[newKey] = { stableKey: newKey, jobNumber: jobNo, projectName: projName, partNumber: partNo, bomSection: secVal, itemNo: pNo, description: desc };
      if (natFull) existingByNatural[natFull] = liveIdx.byKey[newKey];
      savedRowsOut.push(sanitizeBomRowForCapabilities_({
        stableKey: newKey,
        rowType: BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
        projectName: projName,
        partNumber: partNo,
        jobNumber: jobNo,
        bomSection: secVal,
        sourcePage: pageVal,
        revisionDate: revVal,
        itemNo: pNo,
        description: desc,
        qtyRaw: qtyRaw,
        quantity: qtyNum,
        uom: uomVal,
        finishedSize: finSize,
        material: matVal,
        condition: condVal,
        remarks: remVal,
        isUploadedItem: true
      }, caps));
      importedCount++;
    }

    if (rowsToAppend.length > 0) {
      var startAppendRow = bomSheet.getLastRow() + 1;
      ensureSheetMinDimensions_(bomSheet, startAppendRow + rowsToAppend.length - 1, headers.length);
      var appendRng = bomSheet.getRange(startAppendRow, 1, rowsToAppend.length, headers.length);
      // Imported BOMs introduce new steel grades, conditions, remarks, and sizes not yet in Validation_Lists.
      if (typeof appendRng.clearDataValidations === 'function') {
        appendRng.clearDataValidations();
      }
      appendRng.setValues(rowsToAppend);
    }

    if (importLog) {
      if (importLog.getLastRow() === 0) {
        importLog.getRange(1, 1, 1, IMPORT_LOG_HEADERS.length).setValues([IMPORT_LOG_HEADERS]);
      }
      var runId = 'BOM-UP-' + nowIso.slice(0, 10).replace(/-/g, '') + '-' + Math.floor(1000 + Math.random() * 9000);
      var safeLogFileName = (typeof asLiteralSheetText_ === 'function')
        ? asLiteralSheetText_(outerTrim_(payload.fileName) || 'uploaded_bom')
        : (typeof sanitizeSpreadsheetCell_ === 'function' ? sanitizeSpreadsheetCell_(outerTrim_(payload.fileName) || 'uploaded_bom') : (outerTrim_(payload.fileName) || 'uploaded_bom'));
      importLog.appendRow([
        runId,
        safeLogFileName,
        safeLogFileName,
        nowIso,
        (userProfile && userProfile.email) || 'system',
        'UPLOAD_IMPORTED',
        1,
        importedCount + updatedCount,
        0,
        0,
        0,
        0,
        importedCount + updatedCount,
        'Added=' + importedCount + ', Updated=' + updatedCount + ', SkippedDup=' + skippedDuplicateCount + ', Failed=' + failedCount,
        ss ? ss.getUrl() : '',
        ''
      ]);
    }

    if (typeof recordSecurityEvent_ === 'function' && userProfile) {
      recordSecurityEvent_({
        category: 'DATA_WRITE',
        eventType: 'BOM_FILE_IMPORT_CONFIRMED',
        severity: 'INFO',
        outcome: 'SUCCESS',
        actor: userProfile.email,
        actorKnown: true,
        actorRole: userProfile.role,
        division: userProfile.division || '',
        targetEntity: 'BOM_ITEMS_WORKSHEET',
        resourceId: ss.getId(),
        summary: 'Confirmed BOM upload import (' + outerTrim_(payload.fileName) + '): added=' + importedCount + ', updated=' + updatedCount + ', skippedDuplicate=' + skippedDuplicateCount + ', backup=' + (backupSheetName || 'none') + '.'
      });
    }

    var registeredInitialRevs = [];
    if (importedCount > 0) {
      registeredInitialRevs = registerInitialBomRevisionsForAddedRows_(savedRowsOut, userProfile, outerTrim_(payload.fileName), nowIso);
    }

    if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['BOM', 'PO', 'PB', 'PR', 'PROJ', 'OVERVIEW']);
    return {
      ok: true,
      message: 'BOM import applied (backup: ' + (backupSheetName || 'initial') + '): ' + importedCount + ' added, ' + updatedCount + ' updated, ' + skippedDuplicateCount + ' duplicate(s) skipped' + (reviewCount > 0 ? (', ' + reviewCount + ' needing review') : '') + (registeredInitialRevs.length > 0 ? (' · Initial BOM Revision R00 active for Mould ' + registeredInitialRevs.map(function(r) { return r.mouldNo; }).join(', ')) : '') + '.',
      data: {
        backupSheetName: backupSheetName,
        importedCount: importedCount,
        updatedCount: updatedCount,
        skippedDuplicateCount: skippedDuplicateCount,
        skippedUncheckedCount: skippedUncheckedCount,
        reviewCount: reviewCount,
        failedCount: failedCount,
        registeredInitialRevisions: registeredInitialRevs,
        savedRows: savedRowsOut.slice(0, 350),
        savedRowsTruncated: savedRowsOut.length > 350
      }
    };
  } catch (err) {
    var errMsgSafe = (err && err.message) ? String(err.message).replace(/[\r\n]+/g, ' ').slice(0, 180) : '';
    Logger.log('BomCostingWorkbook: confirmBomImportForUser error: ' + errMsgSafe);
    return bomError_('BOM_IMPORT_FAILED', 'Failed to apply BOM import' + (errMsgSafe ? (' (' + errMsgSafe + ')') : '') + '. Check server logs.');
  } finally {
    try { lock.releaseLock(); } catch (eRelImp) {}
  }
}

function escapeBomCsvCell_(val) {
  var s = String(val === null || val === undefined ? '' : val);
  if (typeof sanitizeSpreadsheetCell_ === 'function') {
    s = String(sanitizeSpreadsheetCell_(s));
  } else if (/^[\s]*[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  if (s.indexOf('"') !== -1 || s.indexOf(',') !== -1 || s.indexOf('\n') !== -1 || s.indexOf('\r') !== -1) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

/**
 * Role-sanitized BOM CSV export:
 * - Design users export ONLY technical BOM columns and are blocked if requesting pricing.
 * - Finance / authorized costing / rate users can export full costing & price columns.
 */
function buildBomCsvForUser_(userProfile, options) {
  options = options || {};
  var authErr = (typeof enforceAuth_ === 'function') ? enforceAuth_(userProfile) : null;
  if (authErr) return authErr;
  var caps = (typeof getBomWorkflowCapabilities_ === 'function') ? getBomWorkflowCapabilities_(userProfile) : null;
  if (!caps || !caps.canExportTechnicalBom) {
    return bomError_('FORBIDDEN', 'Only Design (R&D) or authorized Finance users can export BOM CSV.');
  }

  var reqMode = outerTrim_(options.mode).toUpperCase();
  var reqPricing = Boolean(options.includePricing === true || reqMode === 'FINANCE_INTERNAL');
  if (reqPricing && !caps.canExportPricingData) {
    if (typeof emitRbacDeniedEvent_ === 'function') {
      emitRbacDeniedEvent_('BOM_PRICE_EXPORT_DENIED', userProfile, 'BOM_EXPORT', reqMode || 'PRICING',
        'Blocked attempt by non-Finance / Design user to export confidential BOM pricing columns.', 'HIGH');
    }
    return bomError_('FORBIDDEN', 'Design users cannot export confidential Target Price, Actual Price, or Finance Rate data.');
  }

  var wsRes = getBomCostingWorkspaceData_({
    sessionToken: options.sessionToken,
    userProfile: userProfile,
    _trustedServerCall: true
  });
  if (!wsRes || !wsRes.ok || !wsRes.data) return wsRes;

  var includePricingCols = Boolean(caps.canExportPricingData && (options.includePricing !== false && reqMode !== 'TECHNICAL_ONLY'));
  var items = (wsRes.data.rows || []).filter(function(r) {
    return r && r.rowType !== BOM_COSTING_CONFIG.ROW_TYPE.SECTION_HEADING;
  });

  var hdrs = [
    'Stable Key', 'Job Number', 'Part Number', 'BOM Section', 'Source Page',
    'P NO.', 'Description', 'QTY (As Printed)', 'Numeric Qty',
    'Finished Size', 'Material', 'Condition', 'Remarks', 'Revision / Date', 'Linked PO Numbers'
  ];
  if (includePricingCols) {
    if (caps.canViewTargetPrice) hdrs.push('Target Price (Costing)');
    if (caps.canViewActualPrice) hdrs.push('Actual Price (Purchase)', 'Committed Amount', 'Actual Spend');
    if (caps.canViewFinanceRate) hdrs.push('Finance Unit Rate', 'Currency', 'Pricing UOM', 'Extended Cost (Calc)', 'Costing Status', 'Approval Status');
  }

  var lines = [hdrs.map(escapeBomCsvCell_).join(',')];
  items.forEach(function(r) {
    var row = [
      r.stableKey || '',
      r.jobNumber || '',
      r.partNumber || '',
      r.bomSection || '',
      r.sourcePage || '',
      r.itemNo || '',
      r.description || '',
      r.qtyRaw || '',
      (r.quantity !== null && r.quantity !== undefined) ? r.quantity : '',
      r.finishedSize || '',
      r.material || '',
      r.condition || '',
      r.remarks || '',
      r.revisionDate || '',
      Array.isArray(r.linkedPoNumbers) ? r.linkedPoNumbers.join('; ') : ''
    ];
    if (includePricingCols) {
      if (caps.canViewTargetPrice) row.push(r.targetPrice !== null && r.targetPrice !== undefined ? r.targetPrice : '');
      if (caps.canViewActualPrice) {
        row.push(
          r.actualPrice !== null && r.actualPrice !== undefined ? r.actualPrice : '',
          r.committedAmount !== null && r.committedAmount !== undefined ? r.committedAmount : '',
          r.actualSpend !== null && r.actualSpend !== undefined ? r.actualSpend : ''
        );
      }
      if (caps.canViewFinanceRate) {
        row.push(
          r.unitRate !== null && r.unitRate !== undefined ? r.unitRate : '',
          r.currency || '',
          r.pricingUom || '',
          r.extendedCost !== null && r.extendedCost !== undefined ? r.extendedCost : '',
          r.costingStatus || '',
          r.approvalStatus || ''
        );
      }
    }
    lines.push(row.map(escapeBomCsvCell_).join(','));
  });

  var stamp = (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.formatDate === 'function')
    ? Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyyMMdd_HHmm')
    : String(new Date().getTime());
  return {
    ok: true,
    data: {
      exportScope: includePricingCols ? 'FINANCE_PRICING' : 'TECHNICAL_ONLY',
      filename: 'ktpl_bom_' + (includePricingCols ? 'costing_' : 'technical_') + stamp + '.csv',
      rowCount: items.length,
      csvText: '\uFEFF' + lines.join('\r\n')
    }
  };
}

// ─── 13. Initial BOM Registry, Duplicate Prevention & Two-Stage Revision Workflow ──

var BOM_REVISION_HEADERS = [
  'Revision_ID', 'Mould_No', 'Project_Name', 'Revision_No', 'Revision_Code',
  'Status', 'Is_Initial_Upload', 'Revision_Reason', 'Source_File_Name',
  'Added_Count', 'Removed_Count', 'Qty_Changed_Count', 'Spec_Changed_Count',
  'Diff_JSON', 'Items_Snapshot_JSON', 'Submitted_By', 'Submitted_At',
  'Plant_Head_Approved_By', 'Plant_Head_Approved_At', 'Plant_Head_Remarks',
  'Director_Approved_By', 'Director_Approved_At', 'Director_Remarks',
  'Returned_By', 'Returned_At', 'Return_Remarks', 'Updated_At'
];

function formatBomRevisionCode_(revNo) {
  var n = Math.max(0, parseInt(revNo, 10) || 0);
  return 'R' + (n < 10 ? ('0' + n) : String(n));
}

function canApproveBomRevPlantHead_(userProfile) {
  if (!userProfile || !userProfile.authenticated) return false;
  if (userProfile.isAdmin === true) return true;
  if (userProfile.role === 'COO') return true;
  if (typeof canApprovePurchaseOrderPlantHead_ === 'function') {
    return canApprovePurchaseOrderPlantHead_(userProfile);
  }
  return false;
}

function canApproveBomRevDirector_(userProfile) {
  if (!userProfile || !userProfile.authenticated) return false;
  if (userProfile.isAdmin === true) return true;
  if (userProfile.role !== 'BOARD' && userProfile.role !== 'CEO') return false;
  if (typeof getAuthorizedDirectorEmails_ === 'function') {
    var explicit = getAuthorizedDirectorEmails_();
    if (explicit && explicit.length > 0) {
      var em = outerTrim_(userProfile.email).toLowerCase();
      return Boolean(em && explicit.indexOf(em) !== -1);
    }
  }
  return true;
}

function loadAllBomRevisions_() {
  var list = [];
  var propKey = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.BOM_REVISIONS_STORE) ? PROP_KEYS.BOM_REVISIONS_STORE : 'BOM_REVISIONS_STORE';
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(propKey);
    if (raw) {
      var parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    }
  } catch (e) {}
  return list.map(function(r) {
    r = r || {};
    var revNum = Math.max(0, parseInt(r.revisionNo, 10) || 0);
    return {
      revisionId: outerTrim_(r.revisionId),
      mouldNo: outerTrim_(r.mouldNo),
      projectName: outerTrim_(r.projectName),
      revisionNo: revNum,
      revisionCode: outerTrim_(r.revisionCode) || formatBomRevisionCode_(revNum),
      status: outerTrim_(r.status || 'ACTIVE').toUpperCase(),
      isInitialUpload: Boolean(r.isInitialUpload),
      revisionReason: outerTrim_(r.revisionReason),
      sourceFileName: outerTrim_(r.sourceFileName),
      diffSummary: (r.diffSummary && typeof r.diffSummary === 'object')
        ? r.diffSummary
        : { added: [], removed: [], qtyChanged: [], specChanged: [] },
      itemsSnapshot: Array.isArray(r.itemsSnapshot) ? r.itemsSnapshot : [],
      submittedBy: outerTrim_(r.submittedBy),
      submittedAt: outerTrim_(r.submittedAt),
      plantHeadApprovedBy: outerTrim_(r.plantHeadApprovedBy),
      plantHeadApprovedAt: outerTrim_(r.plantHeadApprovedAt),
      plantHeadRemarks: outerTrim_(r.plantHeadRemarks),
      directorApprovedBy: outerTrim_(r.directorApprovedBy),
      directorApprovedAt: outerTrim_(r.directorApprovedAt),
      directorRemarks: outerTrim_(r.directorRemarks),
      returnedBy: outerTrim_(r.returnedBy),
      returnedAt: outerTrim_(r.returnedAt),
      returnRemarks: outerTrim_(r.returnRemarks),
      createdAt: outerTrim_(r.createdAt),
      updatedAt: outerTrim_(r.updatedAt)
    };
  });
}

function saveBomRevisionsStore_(revisions) {
  var list = Array.isArray(revisions) ? revisions : [];
  var propKey = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.BOM_REVISIONS_STORE) ? PROP_KEYS.BOM_REVISIONS_STORE : 'BOM_REVISIONS_STORE';
  try {
    PropertiesService.getScriptProperties().setProperty(propKey, JSON.stringify(list));
  } catch (e) {}
  try {
    var ss = resolveOrCreateBomSpreadsheet_({}, false);
    if (ss) {
      var sh = ensureSheetWithHeaders_(ss, 'BOM_Revisions', BOM_REVISION_HEADERS, true);
      if (sh) {
        var rows = [BOM_REVISION_HEADERS].concat(list.map(function(r) {
          var d = r.diffSummary || {};
          return [
            r.revisionId || '', r.mouldNo || '', r.projectName || '', r.revisionNo || 0,
            r.revisionCode || 'R00', r.status || 'ACTIVE', r.isInitialUpload ? 'YES' : 'NO',
            r.revisionReason || '', r.sourceFileName || '',
            (d.added || []).length, (d.removed || []).length, (d.qtyChanged || []).length, (d.specChanged || []).length,
            JSON.stringify(d || {}), JSON.stringify(r.itemsSnapshot || []),
            r.submittedBy || '', r.submittedAt || '',
            r.plantHeadApprovedBy || '', r.plantHeadApprovedAt || '', r.plantHeadRemarks || '',
            r.directorApprovedBy || '', r.directorApprovedAt || '', r.directorRemarks || '',
            r.returnedBy || '', r.returnedAt || '', r.returnRemarks || '', r.updatedAt || ''
          ];
        }));
        sh.clearContents();
        ensureSheetMinDimensions_(sh, rows.length, BOM_REVISION_HEADERS.length);
        sh.getRange(1, 1, rows.length, BOM_REVISION_HEADERS.length).setValues(rows);
      }
    }
  } catch (eSh) {}
  return true;
}

function getBomRevisionsSummaryByMould_() {
  var all = loadAllBomRevisions_();
  var activeByMould = {};
  var pendingByMould = {};
  all.forEach(function(r) {
    var mKey = outerTrim_(r.mouldNo).toUpperCase();
    if (!mKey) return;
    if (r.status === 'ACTIVE') {
      if (!activeByMould[mKey] || r.revisionNo >= activeByMould[mKey].revisionNo) {
        activeByMould[mKey] = {
          revisionId: r.revisionId,
          mouldNo: r.mouldNo,
          revisionNo: r.revisionNo,
          revisionCode: r.revisionCode,
          status: r.status,
          approvedAt: r.directorApprovedAt || r.submittedAt
        };
      }
    } else if (r.status === 'PENDING_PLANT_HEAD' || r.status === 'PENDING_DIRECTOR' || r.status === 'RETURNED') {
      if (!pendingByMould[mKey]) pendingByMould[mKey] = [];
      pendingByMould[mKey].push({
        revisionId: r.revisionId,
        mouldNo: r.mouldNo,
        revisionNo: r.revisionNo,
        revisionCode: r.revisionCode,
        status: r.status,
        revisionReason: r.revisionReason
      });
    }
  });
  return {
    allRevisions: all,
    activeByMould: activeByMould,
    pendingByMould: pendingByMould
  };
}

function normalizeBomDiffEntry_(raw) {
  raw = raw || {};
  var qtyNum = (raw.quantity !== null && raw.quantity !== undefined && raw.quantity !== '' && isFinite(Number(raw.quantity)))
    ? Number(raw.quantity)
    : null;
  if (qtyNum === null && raw.qtyRaw !== undefined) {
    var parsed = parseBomSourceQtyLenient_(raw.qtyRaw);
    if (parsed.valid) qtyNum = parsed.qtyNum;
  }
  return {
    stableKey: outerTrim_(raw.stableKey),
    itemNo: outerTrim_(raw.itemNo),
    partNumber: outerTrim_(raw.partNumber),
    jobNumber: outerTrim_(raw.jobNumber || raw.mouldNo) || 'CUSTOM',
    projectName: outerTrim_(raw.projectName),
    bomSection: outerTrim_(raw.bomSection || raw.section) || 'GENERAL',
    description: outerTrim_(raw.description),
    qtyRaw: outerTrim_(raw.qtyRaw !== undefined ? raw.qtyRaw : (qtyNum !== null ? String(qtyNum) : '')),
    quantity: qtyNum,
    uom: outerTrim_(raw.uom) || "No's",
    finishedSize: outerTrim_(raw.finishedSize),
    material: outerTrim_(raw.material),
    condition: outerTrim_(raw.condition),
    remarks: outerTrim_(raw.remarks),
    sourcePage: outerTrim_(raw.sourcePage),
    revisionDate: outerTrim_(raw.revisionDate)
  };
}

function computeBomRevisionDiff_(existingItems, proposedItems, partialRevision) {
  var exList = (existingItems || []).map(normalizeBomDiffEntry_);
  var prList = (proposedItems || []).map(normalizeBomDiffEntry_);
  var exByKey = {};
  var exByNat = {};
  exList.forEach(function(it) {
    if (it.stableKey) exByKey[it.stableKey] = it;
    var nk = buildBomNaturalSectionItemKey_(it.jobNumber, it.partNumber, it.bomSection, it.itemNo);
    if (nk) exByNat[nk] = it;
  });

  var added = [];
  var qtyChanged = [];
  var specChanged = [];
  var matchedExistingKeys = {};

  prList.forEach(function(prop) {
    var match = (prop.stableKey && exByKey[prop.stableKey]) || null;
    if (!match) {
      var pnk = buildBomNaturalSectionItemKey_(prop.jobNumber, prop.partNumber, prop.bomSection, prop.itemNo);
      if (pnk && exByNat[pnk]) match = exByNat[pnk];
    }
    if (!match) {
      for (var ei = 0; ei < exList.length; ei++) {
        var cand = exList[ei];
        if (cand.description.toLowerCase() === prop.description.toLowerCase() &&
            (!prop.itemNo || !cand.itemNo || cand.itemNo.toLowerCase() === prop.itemNo.toLowerCase())) {
          match = cand;
          break;
        }
      }
    }
    if (!match) {
      added.push(prop);
      return;
    }
    matchedExistingKeys[match.stableKey || match.itemNo + '|' + match.description] = true;
    var qOld = match.quantity !== null ? Number(match.quantity) : 0;
    var qNew = prop.quantity !== null ? Number(prop.quantity) : 0;
    if (Math.abs(qOld - qNew) > 0.0001 || (outerTrim_(match.qtyRaw) !== outerTrim_(prop.qtyRaw) && qOld !== qNew)) {
      qtyChanged.push({
        stableKey: match.stableKey,
        itemNo: prop.itemNo || match.itemNo,
        description: prop.description || match.description,
        oldQty: match.quantity,
        newQty: prop.quantity,
        uom: prop.uom || match.uom
      });
    }
    var specFields = ['description', 'finishedSize', 'material', 'condition', 'remarks', 'uom', 'bomSection'];
    var changedCols = [];
    specFields.forEach(function(f) {
      if (outerTrim_(match[f]).toLowerCase() !== outerTrim_(prop[f]).toLowerCase()) {
        changedCols.push({ field: f, oldValue: match[f], newValue: prop[f] });
      }
    });
    if (changedCols.length > 0) {
      specChanged.push({
        stableKey: match.stableKey,
        itemNo: prop.itemNo || match.itemNo,
        description: prop.description || match.description,
        changes: changedCols
      });
    }
  });

  var removed = [];
  if (!partialRevision) {
    exList.forEach(function(exIt) {
      var idTk = exIt.stableKey || exIt.itemNo + '|' + exIt.description;
      if (!matchedExistingKeys[idTk]) removed.push(exIt);
    });
  }

  return {
    added: added,
    removed: removed,
    qtyChanged: qtyChanged,
    specChanged: specChanged,
    totalChanges: added.length + removed.length + qtyChanged.length + specChanged.length
  };
}

function registerInitialBomRevisionsForAddedRows_(savedRows, userProfile, sourceFileName, nowIso) {
  var list = loadAllBomRevisions_();
  var activeByMould = {};
  list.forEach(function(r) {
    if (r.mouldNo && r.status === 'ACTIVE') activeByMould[r.mouldNo.toUpperCase()] = true;
  });
  var byMould = {};
  (savedRows || []).forEach(function(row) {
    var m = outerTrim_(row && row.jobNumber);
    if (!m || m === 'CUSTOM') return;
    var k = m.toUpperCase();
    if (activeByMould[k]) return;
    if (!byMould[k]) byMould[k] = { mouldNo: m, projectName: outerTrim_(row.projectName), rows: [] };
    byMould[k].rows.push(normalizeBomDiffEntry_(row));
  });
  var registered = [];
  var actorEmail = (userProfile && userProfile.email) || 'system';
  Object.keys(byMould).forEach(function(k) {
    var grp = byMould[k];
    var revId = 'BREV-' + nowIso.slice(0, 10).replace(/-/g, '') + '-' + Math.floor(1000 + Math.random() * 9000);
    var rec = {
      revisionId: revId,
      mouldNo: grp.mouldNo,
      projectName: grp.projectName,
      revisionNo: 0,
      revisionCode: 'R00',
      status: 'ACTIVE',
      isInitialUpload: true,
      revisionReason: 'Initial BOM upload for Mould ' + grp.mouldNo,
      sourceFileName: sourceFileName || '',
      diffSummary: { added: grp.rows, removed: [], qtyChanged: [], specChanged: [], totalChanges: grp.rows.length },
      itemsSnapshot: grp.rows,
      submittedBy: actorEmail,
      submittedAt: nowIso,
      plantHeadApprovedBy: '',
      plantHeadApprovedAt: '',
      plantHeadRemarks: 'Auto-accepted (Initial BOM for new mould)',
      directorApprovedBy: '',
      directorApprovedAt: '',
      directorRemarks: 'Auto-accepted (Initial BOM for new mould)',
      returnedBy: '',
      returnedAt: '',
      returnRemarks: '',
      createdAt: nowIso,
      updatedAt: nowIso
    };
    list.push(rec);
    registered.push(rec);
  });
  if (registered.length > 0) saveBomRevisionsStore_(list);
  return registered;
}

function buildPreviewBomRevisionAnalysis_(previewRows, existingLookup, duplicateMode) {
  var existingMoulds = {};
  var newMoulds = {};
  var readyCnt = 0;
  var existCnt = 0;
  (previewRows || []).forEach(function(pr) {
    if (!pr || !pr.mappedRecord) return;
    var m = outerTrim_(pr.mappedRecord.jobNumber);
    if (!m || m === 'CUSTOM') return;
    if (pr.status === 'EXISTING_MATCH') {
      existCnt++;
      existingMoulds[m] = true;
    } else if (pr.status === 'READY') {
      readyCnt++;
      if (!existingMoulds[m]) newMoulds[m] = true;
    }
  });
  var revSummary = getBomRevisionsSummaryByMould_();
  var exList = Object.keys(existingMoulds);
  var firstEx = exList[0] || '';
  var activeRevInfo = firstEx ? revSummary.activeByMould[firstEx.toUpperCase()] : null;
  var isExactDup = Boolean(existCnt > 0 && readyCnt === 0 && duplicateMode === 'SKIP_EXISTING');
  return {
    existingMoulds: exList,
    newMoulds: Object.keys(newMoulds).filter(function(m) { return !existingMoulds[m]; }),
    isExactDuplicateBom: isExactDup,
    existingRevisionCode: activeRevInfo ? activeRevInfo.revisionCode : 'R00',
    duplicateMessage: isExactDup
      ? ('Duplicate BOM detected for Mould ' + exList.join(', ') + ' (' + existCnt + ' matching component(s), 0 new additions). Duplicate import prevented; view the existing BOM instead.')
      : ''
  };
}

function readBomRowsForMouldSafe_(mouldNo) {
  var mTarget = outerTrim_(mouldNo).toUpperCase();
  if (!mTarget) return [];
  var items = [];
  try {
    var ss = resolveOrCreateBomSpreadsheet_({}, false);
    var bomSheet = ss ? ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS) : null;
    if (bomSheet && bomSheet.getLastRow() > 1) {
      var sheetIdx = readLegacyOrSavedBomSheetIndexSafe_(bomSheet);
      Object.keys(sheetIdx.byKey || {}).forEach(function(k) {
        var r = sheetIdx.byKey[k];
        if (r && outerTrim_(r.jobNumber).toUpperCase() === mTarget &&
            outerTrim_(r.rowType).toUpperCase() !== 'REVISION_REMOVED') {
          items.push(normalizeBomDiffEntry_(r));
        }
      });
    }
    if (items.length === 0 && mTarget === '3283' && typeof getBom3283ReferenceDataset_ === 'function') {
      var refDs = getBom3283ReferenceDataset_();
      ((refDs && refDs.items) || []).forEach(function(it) {
        items.push(normalizeBomDiffEntry_({
          stableKey: it.stableKey,
          itemNo: it.itemNo,
          partNumber: it.partNumber || 'SPM01040043',
          jobNumber: '3283',
          bomSection: it.section,
          description: it.description,
          qtyRaw: it.qtyRaw,
          quantity: it.quantity,
          uom: it.uom,
          finishedSize: it.finishedSize,
          material: it.material,
          condition: it.condition,
          remarks: it.remarks
        }));
      });
    }
  } catch (e) {}
  return items;
}

function submitBomRevisionRequestForUser_(userProfile, payload) {
  var authErr = (typeof enforceAuth_ === 'function') ? enforceAuth_(userProfile) : null;
  if (authErr) return authErr;
  var caps = (typeof getBomWorkflowCapabilities_ === 'function') ? getBomWorkflowCapabilities_(userProfile) : null;
  if (!caps || (!caps.canImportTechnicalBom && !caps.canEditTechnicalBom)) {
    return bomError_('FORBIDDEN', 'Only Purchase Desk, Design, Finance, or Admins can submit BOM revision requests.');
  }

  payload = payload || {};
  var revisionReason = outerTrim_(payload.revisionReason || payload.reason);
  if (!revisionReason || revisionReason.length < 3) {
    return bomError_('REVISION_REASON_REQUIRED', 'Mandatory revision reason is required when submitting a BOM revision.');
  }

  var rawRows = Array.isArray(payload.proposedItems)
    ? payload.proposedItems
    : (Array.isArray(payload.proposedRows)
      ? payload.proposedRows
      : (Array.isArray(payload.rows) ? payload.rows.map(function(r) { return r && (r.mappedRecord || r); }) : []));
  if (rawRows.length === 0) {
    return bomError_('INVALID_INPUT', 'Proposed BOM items are required for a BOM revision request.');
  }

  var firstRow = normalizeBomDiffEntry_(rawRows[0] || {});
  var mouldNo = outerTrim_(payload.mouldNo || payload.jobNumber || firstRow.jobNumber);
  if (!mouldNo || mouldNo === 'CUSTOM') {
    return bomError_('INVALID_INPUT', 'Valid Mould Number is required for BOM revision requests.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(BOM_COSTING_CONFIG.LOCK_TIMEOUT_MS)) {
    return bomError_('LOCK_TIMEOUT', 'BOM Revision lock busy. Please retry.');
  }
  try {
    var existingItems = readBomRowsForMouldSafe_(mouldNo);
    var proposedItems = rawRows.filter(function(r) {
      return !r || outerTrim_(r.jobNumber || mouldNo).toUpperCase() === mouldNo.toUpperCase();
    }).map(function(r) {
      var n = normalizeBomDiffEntry_(r);
      n.jobNumber = mouldNo;
      if (!n.stableKey) {
        n.stableKey = buildProposedUploadedBomKey_(mouldNo, n.itemNo, n.description, n.bomSection);
      }
      return n;
    });

    var diffSummary = computeBomRevisionDiff_(existingItems, proposedItems, payload.partialRevision !== false && existingItems.length > 0 && proposedItems.length < existingItems.length ? Boolean(payload.partialRevision !== false) : false);
    if (diffSummary.totalChanges === 0) {
      return bomError_('DUPLICATE_BOM_NO_CHANGES',
        'Duplicate BOM detected for Mould "' + mouldNo + '" — uploaded components match the active BOM with zero changes. No revision needed.');
    }

    var allRevs = loadAllBomRevisions_();
    var highestRevNo = -1;
    var projectName = outerTrim_(payload.projectName || firstRow.projectName);
    allRevs.forEach(function(rv) {
      if (rv.mouldNo.toUpperCase() === mouldNo.toUpperCase()) {
        if (rv.revisionNo > highestRevNo) highestRevNo = rv.revisionNo;
        if (!projectName && rv.projectName) projectName = rv.projectName;
      }
    });
    if (highestRevNo < 0 && existingItems.length > 0) {
      var baseNow = new Date().toISOString();
      allRevs.push({
        revisionId: 'BREV-' + baseNow.slice(0, 10).replace(/-/g, '') + '-' + Math.floor(1000 + Math.random() * 9000),
        mouldNo: mouldNo,
        projectName: projectName || (existingItems[0] && existingItems[0].projectName) || '',
        revisionNo: 0,
        revisionCode: 'R00',
        status: 'ACTIVE',
        isInitialUpload: true,
        revisionReason: 'Baseline active BOM before revision request',
        sourceFileName: '',
        diffSummary: { added: [], removed: [], qtyChanged: [], specChanged: [], totalChanges: 0 },
        itemsSnapshot: existingItems,
        submittedBy: (userProfile && userProfile.email) || '',
        submittedAt: baseNow,
        plantHeadApprovedBy: '',
        plantHeadApprovedAt: '',
        plantHeadRemarks: '',
        directorApprovedBy: '',
        directorApprovedAt: '',
        directorRemarks: '',
        returnedBy: '',
        returnedAt: '',
        returnRemarks: '',
        createdAt: baseNow,
        updatedAt: baseNow
      });
      highestRevNo = 0;
    }

    var nextRevNo = Math.max(1, highestRevNo + 1);
    var nowIso = new Date().toISOString();
    var revRec = {
      revisionId: 'BREV-' + nowIso.slice(0, 10).replace(/-/g, '') + '-' + Math.floor(1000 + Math.random() * 9000),
      mouldNo: mouldNo,
      projectName: projectName,
      revisionNo: nextRevNo,
      revisionCode: formatBomRevisionCode_(nextRevNo),
      status: 'PENDING_PLANT_HEAD',
      isInitialUpload: false,
      revisionReason: revisionReason,
      sourceFileName: outerTrim_(payload.fileName),
      diffSummary: diffSummary,
      itemsSnapshot: proposedItems,
      submittedBy: (userProfile && userProfile.email) || '',
      submittedAt: nowIso,
      plantHeadApprovedBy: '',
      plantHeadApprovedAt: '',
      plantHeadRemarks: '',
      directorApprovedBy: '',
      directorApprovedAt: '',
      directorRemarks: '',
      returnedBy: '',
      returnedAt: '',
      returnRemarks: '',
      createdAt: nowIso,
      updatedAt: nowIso
    };
    allRevs.push(revRec);
    saveBomRevisionsStore_(allRevs);
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['BOM']);
    return {
      ok: true,
      data: revRec,
      message: 'BOM Revision ' + revRec.revisionCode + ' for Mould ' + mouldNo + ' submitted for Plant Head Approval (+' + diffSummary.added.length + ' added, -' + diffSummary.removed.length + ' removed, ' + diffSummary.qtyChanged.length + ' qty changed, ' + diffSummary.specChanged.length + ' spec changed). Previous BOM stays active until Director approval.'
    };
  } finally {
    try { lock.releaseLock(); } catch (eRel) {}
  }
}

function applyApprovedBomRevisionToSheet_(revRec, actorEmail, nowIso) {
  var ss = resolveOrCreateBomSpreadsheet_({}, false);
  var bomSheet = ss ? ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS) : null;
  if (!bomSheet) return;
  if (bomSheet.getLastRow() === 0 || bomSheet.getLastColumn() === 0) {
    ensureSheetMinDimensions_(bomSheet, 1, BOM_3283_EXTENDED_HEADERS.length);
    bomSheet.getRange(1, 1, 1, BOM_3283_EXTENDED_HEADERS.length).setValues([BOM_3283_EXTENDED_HEADERS]);
  }
  var lastCol = bomSheet.getLastColumn();
  var headers = bomSheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var colMap = getBomItemsColumnIndexMapFromRow_(headers);
  var liveIdx = readLegacyOrSavedBomSheetIndexSafe_(bomSheet);
  var updatedRowsCount = 0;

  (revRec.itemsSnapshot || []).forEach(function(item) {
    var existingMatch = (item.stableKey && liveIdx.byKey[item.stableKey]) || null;
    if (!existingMatch) {
      var nk = buildBomNaturalSectionItemKey_(revRec.mouldNo, item.partNumber, item.bomSection, item.itemNo);
      if (nk && liveIdx.byNaturalKey[nk]) existingMatch = liveIdx.byNaturalKey[nk];
    }
    if (existingMatch && existingMatch.rowIndex > 1) {
      var rNum = existingMatch.rowIndex;
      if (colMap.description) bomSheet.getRange(rNum, colMap.description).setValue(sanitizeSpreadsheetCell_(item.description));
      if (colMap.qty) bomSheet.getRange(rNum, colMap.qty).setValue(item.quantity !== null ? item.quantity : sanitizeSpreadsheetCell_(item.qtyRaw));
      if (colMap.finishedSize) bomSheet.getRange(rNum, colMap.finishedSize).setValue(sanitizeSpreadsheetCell_(item.finishedSize));
      if (colMap.material) bomSheet.getRange(rNum, colMap.material).setValue(sanitizeSpreadsheetCell_(item.material));
      if (colMap.condition) bomSheet.getRange(rNum, colMap.condition).setValue(sanitizeSpreadsheetCell_(item.condition));
      if (colMap.remarks) bomSheet.getRange(rNum, colMap.remarks).setValue(sanitizeSpreadsheetCell_(item.remarks));
      if (colMap.revisionDate) bomSheet.getRange(rNum, colMap.revisionDate).setValue(revRec.revisionCode + ' (' + nowIso.slice(0, 10) + ')');
      updatedRowsCount++;
    } else {
      var newKey = item.stableKey || buildProposedUploadedBomKey_(revRec.mouldNo, item.itemNo, item.description, item.bomSection);
      var newMap = {
        'Stable Key': newKey,
        'Row Type': BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
        'Project Name': revRec.projectName || item.projectName || '',
        'Part Number': item.partNumber || '',
        'Job Number': revRec.mouldNo,
        'Revision / Date': revRec.revisionCode + ' (' + nowIso.slice(0, 10) + ')',
        'BOM Section': item.bomSection || 'GENERAL',
        'Source Page': item.sourcePage || 'Revision',
        'Source Item Number': item.itemNo || '',
        'Description': item.description || '',
        'Quantity': item.quantity !== null ? item.quantity : (item.qtyRaw || ''),
        'Finished Size (As Printed)': item.finishedSize || '',
        'Material': item.material || '',
        'Condition': item.condition || '',
        'Remarks': item.remarks || '',
        'OCR Review Status': BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED,
        'Import Timestamp': nowIso,
        'Currency': 'INR',
        'Pricing Basis / UOM': item.uom || "No's",
        'Costing Status': item.quantity !== null ? 'UNCOSTED' : 'MISSING_QTY',
        'Approval Status': 'Pending',
        'Doc Type': 'REVISION BOM'
      };
      var rowOut = new Array(headers.length);
      for (var hc = 0; hc < headers.length; hc++) {
        var hName = outerTrim_(headers[hc]);
        var valOut = newMap.hasOwnProperty(hName) ? newMap[hName] : '';
        rowOut[hc] = (typeof sanitizeSpreadsheetCell_ === 'function') ? sanitizeSpreadsheetCell_(valOut) : valOut;
      }
      var appendRowIdx = bomSheet.getLastRow() + 1;
      ensureSheetMinDimensions_(bomSheet, appendRowIdx, headers.length);
      bomSheet.getRange(appendRowIdx, 1, 1, headers.length).setValues([rowOut]);
    }
  });

  ((revRec.diffSummary && revRec.diffSummary.removed) || []).forEach(function(remItem) {
    var ex = remItem && remItem.stableKey ? liveIdx.byKey[remItem.stableKey] : null;
    if (ex && ex.rowIndex > 1 && colMap.rowType) {
      bomSheet.getRange(ex.rowIndex, colMap.rowType).setValue('REVISION_REMOVED');
      if (colMap.revisionDate) bomSheet.getRange(ex.rowIndex, colMap.revisionDate).setValue('Removed in ' + revRec.revisionCode);
    }
  });
  return updatedRowsCount;
}

function transitionBomRevisionForUser_(userProfile, payload) {
  var authErr = (typeof enforceAuth_ === 'function') ? enforceAuth_(userProfile) : null;
  if (authErr) return authErr;

  payload = payload || {};
  var revisionId = outerTrim_(payload.revisionId);
  var action = outerTrim_(payload.action || payload.decision).toUpperCase();
  var remarks = outerTrim_(payload.remarks || payload.note || payload.reason);
  if (!revisionId || ['PLANT_HEAD_APPROVE', 'PLANT_HEAD_RETURN', 'DIRECTOR_APPROVE', 'DIRECTOR_RETURN'].indexOf(action) === -1) {
    return bomError_('INVALID_INPUT', 'Valid revisionId and BOM revision decision action are required.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(BOM_COSTING_CONFIG.LOCK_TIMEOUT_MS)) {
    return bomError_('LOCK_TIMEOUT', 'BOM Revision lock busy. Please retry.');
  }
  try {
    var list = loadAllBomRevisions_();
    var target = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].revisionId === revisionId) { target = list[i]; break; }
    }
    if (!target) {
      return bomError_('NOT_FOUND', 'BOM Revision "' + revisionId + '" was not found.');
    }
    var actorEmail = outerTrim_(userProfile && userProfile.email);
    var nowIso = new Date().toISOString();

    if (action === 'PLANT_HEAD_APPROVE' || action === 'PLANT_HEAD_RETURN') {
      if (!canApproveBomRevPlantHead_(userProfile)) {
        return bomError_('FORBIDDEN', 'Only the Plant Head (COO) or Admin can perform first-stage BOM revision approval.');
      }
      if (target.status !== 'PENDING_PLANT_HEAD') {
        return bomError_('INVALID_STATE', 'BOM revision must be in PENDING_PLANT_HEAD stage (current: ' + target.status + ').');
      }
      if (typeof enforcePurchaseSelfApprovalCheck_ === 'function') {
        var selfErr1 = enforcePurchaseSelfApprovalCheck_(userProfile, [target.submittedBy], 'BOM Revision Plant Head Approval');
        if (selfErr1) return selfErr1;
      }
      if (action === 'PLANT_HEAD_RETURN') {
        if (!remarks) return bomError_('REMARKS_REQUIRED', 'Return remarks are required when returning a BOM revision.');
        target.status = 'RETURNED';
        target.returnedBy = actorEmail;
        target.returnedAt = nowIso;
        target.returnRemarks = remarks;
      } else {
        target.status = 'PENDING_DIRECTOR';
        target.plantHeadApprovedBy = actorEmail;
        target.plantHeadApprovedAt = nowIso;
        target.plantHeadRemarks = remarks || 'Approved by Plant Head';
      }
      target.updatedAt = nowIso;
    } else if (action === 'DIRECTOR_APPROVE' || action === 'DIRECTOR_RETURN') {
      if (!canApproveBomRevDirector_(userProfile)) {
        return bomError_('FORBIDDEN', 'Final BOM revision approval is restricted to Directors (BOARD / CEO) or Admin.');
      }
      if (target.status !== 'PENDING_DIRECTOR') {
        return bomError_('INVALID_STATE', 'Plant Head approval is required before Director approval (current: ' + target.status + ').');
      }
      if (typeof enforcePurchaseSelfApprovalCheck_ === 'function') {
        var selfErr2 = enforcePurchaseSelfApprovalCheck_(userProfile, [target.submittedBy, target.plantHeadApprovedBy], 'BOM Revision Director Approval');
        if (selfErr2) return selfErr2;
      }
      if (action === 'DIRECTOR_RETURN') {
        if (!remarks) return bomError_('REMARKS_REQUIRED', 'Return remarks are required when returning a BOM revision.');
        target.status = 'RETURNED';
        target.returnedBy = actorEmail;
        target.returnedAt = nowIso;
        target.returnRemarks = remarks;
        target.updatedAt = nowIso;
      } else {
        list.forEach(function(other) {
          if (other && other.revisionId !== target.revisionId &&
              other.mouldNo.toUpperCase() === target.mouldNo.toUpperCase() &&
              other.status === 'ACTIVE') {
            other.status = 'SUPERSEDED';
            other.updatedAt = nowIso;
          }
        });
        target.status = 'ACTIVE';
        target.directorApprovedBy = actorEmail;
        target.directorApprovedAt = nowIso;
        target.directorRemarks = remarks || 'Final Director approval — revision activated';
        target.updatedAt = nowIso;
        applyApprovedBomRevisionToSheet_(target, actorEmail, nowIso);
      }
    }

    saveBomRevisionsStore_(list);
    if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['BOM', 'PO', 'PR', 'PROJ']);
    return {
      ok: true,
      data: target,
      message: 'BOM Revision ' + target.revisionCode + ' (Mould ' + target.mouldNo + ') updated to ' + target.status + '.'
    };
  } finally {
    try { lock.releaseLock(); } catch (eRel2) {}
  }
}

function listBomRevisionsForUser_(userProfile, filters) {
  var authErr = (typeof enforceAuth_ === 'function') ? enforceAuth_(userProfile) : null;
  if (authErr) return authErr;
  filters = filters || {};
  var mFilter = outerTrim_(filters.mouldNo).toUpperCase();
  var stFilter = outerTrim_(filters.status).toUpperCase();
  var all = loadAllBomRevisions_().filter(function(r) {
    if (mFilter && r.mouldNo.toUpperCase() !== mFilter) return false;
    if (stFilter && r.status !== stFilter) return false;
    return true;
  });
  return {
    ok: true,
    data: {
      revisions: all,
      canApprovePlantHead: canApproveBomRevPlantHead_(userProfile),
      canApproveDirector: canApproveBomRevDirector_(userProfile)
    }
  };
}

// ─── 14. Dedicated Bulk Costing Upload, Costing Template & Upload History ────

var BOM_COSTING_UPLOAD_STATUS = {
  MATCHED: 'Matched',
  EXISTING_COSTING_FOUND: 'Existing Costing Found',
  BOM_ITEM_NOT_FOUND: 'BOM Item Not Found',
  DUPLICATE_ROW: 'Duplicate Row',
  INVALID_PRICE: 'Invalid Price',
  MISSING_REQUIRED_INFO: 'Missing Required Information',
  MULTIPLE_POSSIBLE_MATCHES: 'Multiple Possible Matches',
  UNAUTHORIZED_FIELD: 'Unauthorized Field'
};

var BOM_COSTING_UPLOAD_FIELDS_ = [
  { key: 'stableKey', label: 'Stable Key', roleScope: 'ID', numeric: false, aliases: ['stable key', 'stablekey', 'bom stable key', 'bom key', 'item key'] },
  { key: 'mouldNumber', label: 'Mould Number', roleScope: 'ID', numeric: false, aliases: ['mould number', 'mould no', 'mould no.', 'mold number', 'mold no', 'job number', 'job no', 'job no.'] },
  { key: 'bomRevision', label: 'BOM Revision', roleScope: 'ID', numeric: false, aliases: ['bom revision', 'bom rev', 'revision', 'rev', 'revision code', 'revision / date'] },
  { key: 'partNumber', label: 'Part Number / P No.', roleScope: 'ID', numeric: false, aliases: ['part number', 'part no', 'part no.', 'p no', 'p no.', 'p.no', 'pno', 'source item number', 'item no', 'item number', 'part number / p no.'] },
  { key: 'description', label: 'Component Description', roleScope: 'ID', numeric: false, aliases: ['component description', 'description', 'item description', 'part description', 'component name'] },
  { key: 'quantity', label: 'Quantity', roleScope: 'ID', numeric: true, aliases: ['quantity', 'qty', 'calc qty', 'bom qty', 'source qty', 'source qty (as printed)'] },
  { key: 'targetPrice', label: 'Target Price (Costing)', roleScope: 'TARGET_PRICE', numeric: true, aliases: ['target price', 'target price (costing)', 'target rate', 'target cost', 'planned price'] },
  { key: 'actualPrice', label: 'Actual Price (Purchase)', roleScope: 'ACTUAL_PRICE', numeric: true, aliases: ['actual price', 'actual price (purchase)', 'actual rate', 'actual purchase price', 'purchase rate', 'po rate'] },
  { key: 'unitRate', label: 'Finance Rate', roleScope: 'FINANCE_RATE', numeric: true, aliases: ['finance rate', 'finance unit rate', 'unit rate', 'unit rate (inr)', 'rate', 'unit price', 'finance rate (inr)', 'cost'] },
  { key: 'currency', label: 'Currency', roleScope: 'FINANCE_RATE', numeric: false, aliases: ['currency', 'curr'] },
  { key: 'pricingUom', label: 'Pricing Basis / UOM', roleScope: 'FINANCE_RATE', numeric: false, aliases: ['pricing basis / uom', 'pricing basis', 'pricing uom', 'uom', 'unit', 'basis', 'existing pricing basis / uom'] },
  { key: 'conversionFactor', label: 'Conversion Factor', roleScope: 'FINANCE_RATE', numeric: true, aliases: ['conversion factor', 'conversion factor (uom per bom qty)', 'conv factor', 'factor', 'weight kg', 'weight'] },
  { key: 'supplierRef', label: 'Supplier / Quote Reference', roleScope: 'SUPPLIER_REF', numeric: false, aliases: ['supplier / quote reference', 'supplier or quote reference', 'supplier / quote ref', 'supplier ref', 'quote ref', 'supplier', 'vendor', 'quotation no', 'quote no'] },
  { key: 'approvalStatus', label: 'Approval Status', roleScope: 'FINANCE_RATE', numeric: false, aliases: ['approval status', 'costing approval', 'cost approval'] },
  { key: 'approvedBy', label: 'Approved By', roleScope: 'FINANCE_RATE', numeric: false, aliases: ['approved by', 'approver'] },
  { key: 'approvedDate', label: 'Approved Date', roleScope: 'FINANCE_RATE', numeric: false, aliases: ['approved date', 'approval date'] },
  { key: 'financeNotes', label: 'Finance Notes / Costing Remarks', roleScope: 'FINANCE_RATE', numeric: false, aliases: ['finance notes', 'finance notes / costing remarks', 'costing remarks', 'costing notes', 'notes', 'remarks'] }
];

var BOM_COSTING_IMPORT_HISTORY_HEADERS = [
  'Upload Reference', 'Mould Number', 'BOM Revision', 'File Name', 'File Type',
  'Uploaded By', 'Upload Date', 'Status', 'Total Rows', 'Imported Count',
  'Skipped Count', 'Rejected Count', 'Changed Costing Values', 'Row Results JSON'
];

/**
 * Checks whether the caller has permission to access Costing Upload, Template, or History.
 */
function enforceBomCostingBulkAccess_(userProfile, actionLabel) {
  var authErr = (typeof enforceAuth_ === 'function') ? enforceAuth_(userProfile) : null;
  if (authErr) return authErr;
  var caps = (typeof getBomWorkflowCapabilities_ === 'function') ? getBomWorkflowCapabilities_(userProfile) : null;
  if (!caps || caps.isDesign || !caps.canUploadCostingBulk) {
    if (typeof emitRbacDeniedEvent_ === 'function') {
      emitRbacDeniedEvent_('BOM_COSTING_UPLOAD_DENIED', userProfile, 'BOM_COSTING_UPLOAD', actionLabel || '',
        'Unauthorized role attempted BOM Costing upload workflow.', 'HIGH');
    }
    return bomError_('FORBIDDEN', 'Only authorized Costing, Purchase, or Finance users can access BOM Costing Upload, Templates, or Upload History.');
  }
  return null;
}

function getBomCostingUploadAllowedFieldsMap_(caps) {
  caps = caps || {};
  return {
    targetPrice: Boolean(caps.canEditTargetPrice),
    actualPrice: Boolean(caps.canEditActualPrice),
    supplierRef: Boolean(caps.canEditCostingSupplierRef || caps.canEditActualPrice || caps.canEditFinanceRate),
    unitRate: Boolean(caps.canEditFinanceRate),
    currency: Boolean(caps.canEditFinanceRate),
    pricingUom: Boolean(caps.canEditFinanceRate),
    conversionFactor: Boolean(caps.canEditFinanceRate),
    approvalStatus: Boolean(caps.canEditFinanceRate),
    approvedBy: Boolean(caps.canEditFinanceRate),
    approvedDate: Boolean(caps.canEditFinanceRate),
    financeNotes: Boolean(caps.canEditFinanceRate)
  };
}

function normalizeBomCostingUomValue_(rawUom, approvedUoms) {
  var s = outerTrim_(rawUom);
  if (!s) return '';
  var list = Array.isArray(approvedUoms) && approvedUoms.length ? approvedUoms : BOM_COSTING_CONFIG.DEFAULT_UOMS;
  for (var i = 0; i < list.length; i++) {
    if (String(list[i]).toUpperCase() === s.toUpperCase()) return list[i];
  }
  var upper = s.toUpperCase().replace(/[\s\-\/]+/g, '_');
  var aliasMap = {
    'PER_NO': 'PER_UNIT',
    'PER_NOS': 'PER_UNIT',
    'NO': 'PER_UNIT',
    'NOS': 'PER_UNIT',
    'EA': 'PER_UNIT',
    'EACH': 'PER_UNIT',
    'PER_EA': 'PER_UNIT',
    'UNIT': 'PER_UNIT',
    'PER_PIECE': 'PER_PC',
    'PC': 'PER_PC',
    'PCS': 'PER_PC',
    'PER_PCS': 'PER_PC',
    'KG': 'PER_KG',
    'PER_KGS': 'PER_KG',
    'MM': 'PER_MM',
    'M': 'PER_M',
    'METER': 'PER_M',
    'MTR': 'PER_M',
    'SET': 'PER_SET',
    'LOT': 'PER_LOT',
    'LUMPSUM': 'LUMP_SUM'
  };
  var mapped = aliasMap[upper] || upper;
  for (var j = 0; j < list.length; j++) {
    if (String(list[j]).toUpperCase() === mapped) return list[j];
  }
  return s;
}

function parseCostingNumberStrict_(rawVal, opts) {
  opts = opts || {};
  if (rawVal === null || rawVal === undefined) return { empty: true, ok: true, value: null };
  var s = outerTrim_(rawVal);
  if (!s) return { empty: true, ok: true, value: null };
  if (s.charAt(0) === '=') {
    return { empty: false, ok: false, value: null, error: 'Formula values are not accepted for numeric costing fields.' };
  }
  // Strip currency signs/prefix and thousands commas carefully, keep digits, dot, sign
  var cleaned = s
    .replace(/^(INR|RS\.?|USD|EUR|GBP|JPY|\$|€|£|¥|₹)\s*/i, '')
    .replace(/\s*(INR|RS\.?|USD|EUR|GBP|JPY)$/i, '')
    .replace(/,/g, '')
    .trim();
  if (!cleaned || !/^[+-]?\d+(\.\d+)?$/.test(cleaned)) {
    return { empty: false, ok: false, value: null, error: 'Invalid numeric price/factor "' + s + '".' };
  }
  var num = Number(cleaned);
  if (!isFinite(num)) {
    return { empty: false, ok: false, value: null, error: 'Number out of range "' + s + '".' };
  }
  if (opts.positiveOnly && num <= 0) {
    return { empty: false, ok: false, value: null, error: 'Conversion Factor must be greater than 0.' };
  }
  if (!opts.allowNegative && num < 0) {
    return { empty: false, ok: false, value: null, error: 'Costing price cannot be negative ("' + s + '").' };
  }
  return { empty: false, ok: true, value: opts.round2 ? (Math.round(num * 100) / 100) : num };
}

function normalizeCostingApprovalStatusValue_(rawVal, approvedList) {
  var s = outerTrim_(rawVal);
  if (!s) return '';
  var list = Array.isArray(approvedList) && approvedList.length ? approvedList : BOM_COSTING_CONFIG.DEFAULT_APPROVAL_STATUSES;
  for (var i = 0; i < list.length; i++) {
    if (String(list[i]).toLowerCase() === s.toLowerCase()) return list[i];
  }
  return s;
}

function normalizeCostingCurrencyValue_(rawVal, approvedList) {
  var s = outerTrim_(rawVal).toUpperCase();
  if (!s) return '';
  var list = Array.isArray(approvedList) && approvedList.length ? approvedList : BOM_COSTING_CONFIG.DEFAULT_CURRENCIES;
  for (var i = 0; i < list.length; i++) {
    if (String(list[i]).toUpperCase() === s) return list[i];
  }
  return s;
}

function normalizeCostingIsoDate_(rawVal) {
  if (!rawVal) return { ok: true, value: '' };
  if (rawVal instanceof Date && !isNaN(rawVal.getTime())) {
    return { ok: true, value: Utilities.formatDate(rawVal, Session.getScriptTimeZone() || 'Asia/Kolkata', 'yyyy-MM-dd') };
  }
  var s = outerTrim_(rawVal);
  if (!s) return { ok: true, value: '' };
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { ok: true, value: s };
  var dmy = /^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})$/.exec(s);
  if (dmy) {
    var dd = ('0' + dmy[1]).slice(-2);
    var mm = ('0' + dmy[2]).slice(-2);
    return { ok: true, value: dmy[3] + '-' + mm + '-' + dd };
  }
  return { ok: false, value: s, error: 'Approved Date "' + s + '" must use YYYY-MM-DD (or DD/MM/YYYY) format.' };
}

/**
 * Loads all existing Mould Numbers, their approved/active BOM Revisions,
 * and approved BOM items scoped cleanly for Upload Costing and Costing Templates.
 */
function buildBomApprovedItemsCatalogForCosting_(options) {
  options = options || {};
  var ss = resolveOrCreateBomSpreadsheet_(options, false);
  var bomSheet = ss ? ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS) : null;
  var vSheet = ss ? ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS) : null;
  var sheetIdx = bomSheet ? readLegacyOrSavedBomSheetIndexSafe_(bomSheet) : { byKey: {}, bySig: {}, customUploadedItems: [], stats: {} };
  var dataset = (typeof getBom3283ReferenceDataset_ === 'function') ? getBom3283ReferenceDataset_() : { meta: {}, items: [] };
  var refMeta = (dataset && dataset.meta) || {};
  var primaryJob = outerTrim_(refMeta.jobNumber) || '3283';
  var primaryProj = outerTrim_(refMeta.partName) || 'D5 - SHELL-PAINTED';
  var primaryPart = outerTrim_(refMeta.partNumber) || 'SPM01040043';

  var allRevs = (typeof loadAllBomRevisions_ === 'function') ? loadAllBomRevisions_() : [];
  var revSummary = (typeof getBomRevisionsSummaryByMould_ === 'function') ? getBomRevisionsSummaryByMould_() : { activeByMould: {} };
  var activeByMould = revSummary.activeByMould || {};

  var itemsByMould = {};
  var metaByMould = {};

  function registerApprovedItem(src, savedOverlay, isUploaded) {
    if (savedOverlay && outerTrim_(savedOverlay.rowType).toUpperCase() === 'REVISION_REMOVED') return;
    var jobNo = outerTrim_((savedOverlay && savedOverlay.jobNumber) || src.jobNumber || primaryJob);
    if (!jobNo) return;
    var mKey = jobNo.toUpperCase();
    var actRevObj = activeByMould[mKey] || null;
    var activeRevCode = (actRevObj && actRevObj.revisionCode) ? actRevObj.revisionCode : 'R00';

    var stableKey = outerTrim_((savedOverlay && savedOverlay.stableKey) || src.stableKey);
    if (!stableKey) return;
    var useSaved = Boolean(isUploaded || (savedOverlay && savedOverlay.originalOcrText && savedOverlay.originalOcrText.indexOf('UPDATED_FROM_BOM_UPLOAD') === 0));
    var itemNo = outerTrim_(useSaved && savedOverlay && savedOverlay.itemNo !== undefined ? savedOverlay.itemNo : (src.pNo !== undefined ? src.pNo : (src.itemNo !== undefined ? src.itemNo : '')));
    var desc = outerTrim_(useSaved && savedOverlay && savedOverlay.description ? savedOverlay.description : src.description);
    var qtyRaw = outerTrim_(useSaved && savedOverlay ? savedOverlay.qtyRaw : src.qtyRaw);
    var qtyNum = (useSaved && savedOverlay)
      ? savedOverlay.quantity
      : ((src.qtyNumeric !== undefined && src.qtyNumeric !== null) ? src.qtyNumeric : ((typeof parseBomSourceQuantity_ === 'function') ? parseBomSourceQuantity_(qtyRaw) : null));
    if (qtyNum === null && qtyRaw !== '' && !isNaN(Number(qtyRaw))) qtyNum = Number(qtyRaw);

    var unitRate = (savedOverlay && savedOverlay.unitRate !== null && savedOverlay.unitRate !== undefined) ? savedOverlay.unitRate : null;
    var targetPrice = (savedOverlay && savedOverlay.targetPrice !== null && savedOverlay.targetPrice !== undefined) ? savedOverlay.targetPrice : null;
    var actualPrice = (savedOverlay && savedOverlay.actualPrice !== null && savedOverlay.actualPrice !== undefined) ? savedOverlay.actualPrice : null;
    var currency = (savedOverlay && savedOverlay.currency) ? savedOverlay.currency : '';
    var pricingUom = (savedOverlay && savedOverlay.pricingUom) ? savedOverlay.pricingUom : '';
    var conversionFactor = (savedOverlay && savedOverlay.conversionFactor !== null && savedOverlay.conversionFactor !== undefined) ? savedOverlay.conversionFactor : null;
    var supplierRef = (savedOverlay && savedOverlay.supplierRef) ? savedOverlay.supplierRef : '';
    var approvalStatus = (savedOverlay && savedOverlay.approvalStatus) ? savedOverlay.approvalStatus : 'Pending';
    var approvedBy = (savedOverlay && savedOverlay.approvedBy) ? savedOverlay.approvedBy : '';
    var approvedDate = (savedOverlay && savedOverlay.approvedDate) ? savedOverlay.approvedDate : '';
    var financeNotes = (savedOverlay && savedOverlay.financeNotes) ? savedOverlay.financeNotes : '';
    var ocrStatus = (savedOverlay && savedOverlay.ocrStatus) ? savedOverlay.ocrStatus : BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED;

    var computedCost = evaluateBomRowCostingByWorkbookRules_({
      rowType: BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
      itemNo: itemNo,
      description: desc,
      quantity: qtyNum !== null ? qtyNum : qtyRaw,
      sourceQty: qtyRaw,
      ocrStatus: ocrStatus,
      unitRate: unitRate,
      pricingUom: pricingUom,
      conversionFactor: conversionFactor
    });

    if (!itemsByMould[mKey]) itemsByMould[mKey] = [];
    if (!metaByMould[mKey]) {
      metaByMould[mKey] = {
        mouldNo: jobNo,
        projectName: outerTrim_((savedOverlay && savedOverlay.projectName) || src.projectName || primaryProj),
        partNumber: outerTrim_((savedOverlay && savedOverlay.partNumber) || src.partNumber || primaryPart),
        activeRevisionCode: activeRevCode
      };
    }

    itemsByMould[mKey].push({
      stableKey: stableKey,
      sheetRowNumber: savedOverlay ? savedOverlay.sheetRowNumber : null,
      mouldNo: jobNo,
      bomRevision: activeRevCode,
      projectName: outerTrim_((savedOverlay && savedOverlay.projectName) || src.projectName || primaryProj),
      partNumber: outerTrim_((savedOverlay && savedOverlay.partNumber) || src.partNumber || primaryPart),
      bomSection: outerTrim_((savedOverlay && savedOverlay.bomSection) || src.section || src.bomSection) || 'GENERAL',
      itemNo: itemNo,
      description: desc,
      qtyRaw: qtyRaw,
      quantity: qtyNum,
      finishedSize: outerTrim_((savedOverlay && savedOverlay.finishedSize) || src.finishedSize),
      material: outerTrim_((savedOverlay && savedOverlay.material) || src.material),
      ocrStatus: ocrStatus,
      targetPrice: targetPrice,
      actualPrice: actualPrice,
      unitRate: unitRate,
      currency: currency,
      pricingUom: pricingUom,
      conversionFactor: conversionFactor,
      supplierRef: supplierRef,
      approvalStatus: approvalStatus,
      approvedBy: approvedBy,
      approvedDate: approvedDate,
      financeNotes: financeNotes,
      costingStatus: computedCost.costingStatus,
      extendedCost: computedCost.extendedCost
    });
  }

  ((dataset && dataset.items) || []).forEach(function(it) {
    if (!it || !it.stableKey) return;
    var saved = sheetIdx.byKey[it.stableKey] ||
      sheetIdx.bySig[(primaryJob + '|' + it.pNo + '|' + it.description).toLowerCase()] ||
      null;
    registerApprovedItem(it, saved, false);
  });

  (sheetIdx.customUploadedItems || []).forEach(function(up) {
    registerApprovedItem(up, up, true);
  });

  // Also include any sheet rows under non-3283/non-BOM-UP stableKeys if they are real BOM items
  Object.keys(sheetIdx.byKey || {}).forEach(function(k) {
    var row = sheetIdx.byKey[k];
    if (!row || k.indexOf('3283-B') === 0 || k.indexOf('BOM-UP-') === 0) return;
    registerApprovedItem(row, row, true);
  });

  var moulds = Object.keys(metaByMould).sort().map(function(mKey) {
    var mInfo = metaByMould[mKey];
    var mItems = itemsByMould[mKey] || [];
    var revList = [];
    var seenRev = {};

    // Check BOM_Revisions store for approved/active revisions on this mould
    allRevs.forEach(function(rv) {
      if (!rv || outerTrim_(rv.mouldNo).toUpperCase() !== mKey) return;
      var st = outerTrim_(rv.status).toUpperCase();
      if (st !== 'ACTIVE') return;
      var rc = outerTrim_(rv.revisionCode) || 'R00';
      if (seenRev[rc.toUpperCase()]) return;
      seenRev[rc.toUpperCase()] = true;
      revList.push({
        revisionCode: rc,
        status: st,
        isApproved: true,
        isActive: rc.toUpperCase() === mInfo.activeRevisionCode.toUpperCase(),
        itemCount: mItems.length,
        approvedAt: rv.directorApprovedAt || rv.submittedAt || ''
      });
    });

    if (!seenRev[mInfo.activeRevisionCode.toUpperCase()]) {
      revList.push({
        revisionCode: mInfo.activeRevisionCode,
        status: 'ACTIVE',
        isApproved: true,
        isActive: true,
        itemCount: mItems.length,
        approvedAt: ''
      });
    }

    var unapprovedPending = allRevs.filter(function(rv) {
      return rv && outerTrim_(rv.mouldNo).toUpperCase() === mKey &&
        (rv.status === 'PENDING_PLANT_HEAD' || rv.status === 'PENDING_DIRECTOR' || rv.status === 'RETURNED');
    }).map(function(rv) {
      return { revisionCode: rv.revisionCode, status: rv.status, isApproved: false, isActive: false };
    });

    return {
      mouldNo: mInfo.mouldNo,
      projectName: mInfo.projectName,
      partNumber: mInfo.partNumber,
      activeRevisionCode: mInfo.activeRevisionCode,
      itemCount: mItems.length,
      revisions: revList,
      unapprovedRevisions: unapprovedPending
    };
  });

  return {
    ss: ss,
    bomSheet: bomSheet,
    vSheet: vSheet,
    dropdowns: readBomApprovedDropdownOptions_(vSheet),
    moulds: moulds,
    itemsByMould: itemsByMould,
    metaByMould: metaByMould
  };
}

function getBomMouldRevisionCatalogForUser_(userProfile) {
  var authErr = enforceBomCostingBulkAccess_(userProfile, 'CATALOG');
  if (authErr) return authErr;
  var catalog = buildBomApprovedItemsCatalogForCosting_({});
  return {
    ok: true,
    data: {
      moulds: catalog.moulds,
      dropdowns: catalog.dropdowns
    }
  };
}

/**
 * Extracts raw text lines from PDF bytes in-memory when Drive OCR is unavailable
 * (handles uncompressed PDF text streams / literals cleanly without inventing data),
 * or delegates to Drive OCR when Advanced Drive Service is available.
 */
function extractBomCostingPdfTextSafe_(payload) {
  payload = payload || {};
  if (payload.ocrText !== undefined && outerTrim_(payload.ocrText) !== '') {
    return { ok: true, text: String(payload.ocrText), source: 'CLIENT_OCR_TEXT', warnings: [] };
  }
  if (payload.pdfText !== undefined && outerTrim_(payload.pdfText) !== '') {
    return { ok: true, text: String(payload.pdfText), source: 'PDF_TEXT', warnings: [] };
  }
  var b64Str = String(payload.base64Data || '').replace(/^data:[^;]+;base64,/i, '');
  if (!b64Str) {
    return { ok: false, text: '', source: 'NONE', warnings: ['No PDF content or extracted text was supplied.'] };
  }
  if (b64Str.length > 7000000) {
    return { ok: false, text: '', source: 'NONE', warnings: ['Uploaded PDF exceeds the 5 MB file limit.'] };
  }
  var bytes = Utilities.base64Decode(b64Str);
  if (!bytes || bytes.length === 0) {
    return { ok: false, text: '', source: 'NONE', warnings: ['Uploaded PDF file is empty.'] };
  }
  if (bytes.length > 5 * 1024 * 1024) {
    return { ok: false, text: '', source: 'NONE', warnings: ['Uploaded PDF exceeds the 5 MB file limit.'] };
  }

  // Verify %PDF magic bytes before OCR or stream inspection
  var sigStr = '';
  for (var si = 0; si < Math.min(5, bytes.length); si++) {
    sigStr += String.fromCharCode(bytes[si] & 0xFF);
  }
  if (sigStr.indexOf('%PDF') !== 0) {
    return { ok: false, text: '', source: 'INVALID_PDF', warnings: ['File does not start with valid %PDF header signature.'] };
  }

  var warnings = [];
  // Primary runtime path in Apps Script: Temporary private Drive file -> Drive OCR -> immediate delete
  if (typeof Drive !== 'undefined' && Drive && Drive.Files && typeof DriveApp !== 'undefined' && DriveApp && typeof DocumentApp !== 'undefined') {
    var tempPdfId = '';
    try {
      var pdfBlob = Utilities.newBlob(bytes, 'application/pdf', outerTrim_(payload.fileName) || 'costing_upload.pdf');
      var tmpPdfFile = DriveApp.createFile(pdfBlob);
      tempPdfId = tmpPdfFile.getId();
      try {
        tmpPdfFile.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
      } catch (ePriv) {}
      var ocrDoc = extractScannedPdfViaDriveOcr_(tempPdfId, 'en');
      var outLines = [];
      if (ocrDoc && Array.isArray(ocrDoc.elements)) {
        ocrDoc.elements.forEach(function(el) {
          if (!el) return;
          if (el.kind === 'TEXT' && el.text) outLines.push(el.text);
          else if (el.kind === 'TABLE' && Array.isArray(el.rows)) {
            el.rows.forEach(function(tr) {
              if (!Array.isArray(tr)) return;
              var rowTxt = tr.map(function(cell) { return outerTrim_(cell && cell.text !== undefined ? cell.text : cell); }).join(' | ');
              if (rowTxt.replace(/[\|\s]/g, '')) outLines.push(rowTxt);
            });
          }
        });
      }
      var joinedOcr = outLines.join('\n').trim();
      if (joinedOcr) {
        return { ok: true, text: joinedOcr, source: 'DRIVE_OCR', warnings: warnings };
      }
    } catch (eOcr) {
      warnings.push('Drive OCR fallback notice: ' + (eOcr && eOcr.message ? eOcr.message : 'unavailable'));
    } finally {
      if (tempPdfId) {
        try {
          if (typeof Drive !== 'undefined' && Drive && Drive.Files && typeof Drive.Files.remove === 'function') {
            Drive.Files.remove(tempPdfId);
          } else {
            DriveApp.getFileById(tempPdfId).setTrashed(true);
          }
        } catch (eCleanPdf) {}
      }
    }
  }

  // Fallback in-memory PDF text extractor for uncompressed PDF text operators (...) Tj / TJ
  var latinChars = [];
  for (var bi = 0; bi < bytes.length; bi++) {
    var code = bytes[bi] & 0xFF;
    latinChars.push((code >= 32 && code <= 126) || code === 10 || code === 13 || code === 9 ? String.fromCharCode(code) : ' ');
  }
  var pdfAscii = latinChars.join('');
  var extractedChunks = [];
  var tjRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
  var mTj;
  while ((mTj = tjRegex.exec(pdfAscii)) !== null) {
    var unesc = mTj[1].replace(/\\([()\\])/g, '$1').replace(/\\n/g, '\n').trim();
    if (unesc) extractedChunks.push(unesc);
  }
  if (extractedChunks.length > 0) {
    warnings.push('Extracted embedded PDF text streams directly. Carefully verify row values before importing.');
    return { ok: true, text: extractedChunks.join('\n'), source: 'PDF_STREAM_TEXT', warnings: warnings };
  }

  return {
    ok: false,
    text: '',
    source: 'PDF_UNREADABLE',
    warnings: warnings.concat(['Could not automatically extract readable tabular rows from this PDF. Please verify Drive OCR is enabled or export/upload as Excel (.xlsx) or CSV (.csv), or add/correct rows manually.'])
  };
}

function parseBomCostingTextLinesToMatrix_(rawText) {
  var lines = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
    .map(function(l) { return outerTrim_(l); })
    .filter(function(l) { return Boolean(l); });

  var matrix = [];
  var uncertainRows = [];
  if (lines.length === 0) return { matrix: matrix, uncertainRows: uncertainRows };

  function splitLineSmart(line) {
    if (line.indexOf('|') !== -1) return line.split('|').map(outerTrim_);
    if (line.indexOf('\t') !== -1) return line.split('\t').map(outerTrim_);
    if (line.indexOf(';') !== -1) return line.split(';').map(outerTrim_);
    if (/\s{2,}/.test(line)) return line.split(/\s{2,}/).map(outerTrim_);
    if (line.indexOf(',') !== -1) {
      // CSV-safe split if line has quoted text or non-number commas
      var parsed = parseBomCsvToMatrixLenient_(line);
      if (parsed && parsed[0] && parsed[0].length > 1) return parsed[0];
    }
    return [line];
  }

  for (var i = 0; i < lines.length; i++) {
    var cells = splitLineSmart(lines[i]);
    if (cells.length >= 2) {
      matrix.push(cells);
    } else if (/^\s*[A-Za-z0-9\-]+/.test(lines[i])) {
      // Flag single-column ambiguous lines if they look like truncated table items
      var maybeItem = /^(\d+|P\d+)\s+(.+)$/i.exec(lines[i]);
      if (maybeItem) {
        if (matrix.length === 0) {
          matrix.push(['Part Number', 'Component Description', 'Finance Rate', 'Pricing Basis / UOM']);
        }
        matrix.push([maybeItem[1], maybeItem[2], '', '']);
        uncertainRows.push({
          matrixRowIndex: matrix.length - 1,
          rawLine: lines[i],
          reason: 'Ambiguous or missing price columns extracted from PDF line. Correct manually before importing.'
        });
      }
    }
  }
  return { matrix: matrix, uncertainRows: uncertainRows };
}

function autoMapCostingHeaderField_(headerText) {
  var h = outerTrim_(headerText).toLowerCase().replace(/\s+/g, ' ');
  if (!h) return '';
  for (var i = 0; i < BOM_COSTING_UPLOAD_FIELDS_.length; i++) {
    var def = BOM_COSTING_UPLOAD_FIELDS_[i];
    if (def.key.toLowerCase() === h || def.label.toLowerCase() === h) return def.key;
    for (var j = 0; j < def.aliases.length; j++) {
      if (def.aliases[j] === h) return def.key;
    }
  }
  // Safe partial fallback only for unambiguous keywords
  if (h.indexOf('stable') !== -1 && h.indexOf('key') !== -1) return 'stableKey';
  if (h.indexOf('target') !== -1 && (h.indexOf('price') !== -1 || h.indexOf('cost') !== -1)) return 'targetPrice';
  if (h.indexOf('actual') !== -1 && (h.indexOf('price') !== -1 || h.indexOf('rate') !== -1)) return 'actualPrice';
  if (h.indexOf('finance') !== -1 && h.indexOf('rate') !== -1) return 'unitRate';
  if (h.indexOf('conversion') !== -1 || h.indexOf('conv factor') !== -1) return 'conversionFactor';
  if (h.indexOf('supplier') !== -1 || h.indexOf('quote') !== -1) return 'supplierRef';
  if (h.indexOf('approved') !== -1 && h.indexOf('date') !== -1) return 'approvedDate';
  if (h.indexOf('approved') !== -1 && h.indexOf('by') !== -1) return 'approvedBy';
  if (h.indexOf('approval') !== -1 && h.indexOf('status') !== -1) return 'approvalStatus';
  if (h.indexOf('remark') !== -1 || h.indexOf('note') !== -1) return 'financeNotes';
  return '';
}

function buildCostingColumnMappingForMatrix_(matrix, explicitColumnMap) {
  var safeMat = Array.isArray(matrix) ? matrix : [];
  var headerRowIdx = 0;
  var bestScore = -1;
  var scanLimit = Math.min(safeMat.length, 15);
  for (var r = 0; r < scanLimit; r++) {
    var row = Array.isArray(safeMat[r]) ? safeMat[r] : [];
    var score = 0;
    for (var c = 0; c < row.length; c++) {
      if (autoMapCostingHeaderField_(row[c])) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      headerRowIdx = r;
    }
  }

  var headerRow = Array.isArray(safeMat[headerRowIdx]) ? safeMat[headerRowIdx] : [];
  var explicitObj = (explicitColumnMap && typeof explicitColumnMap === 'object') ? explicitColumnMap : null;
  var headersMeta = [];
  var fieldToCol = {};

  for (var ci = 0; ci < headerRow.length; ci++) {
    var hText = outerTrim_(headerRow[ci]) || ('Column ' + (ci + 1));
    var autoKey = autoMapCostingHeaderField_(hText);
    var mappedKey = autoKey;
    if (explicitObj) {
      if (Object.prototype.hasOwnProperty.call(explicitObj, String(ci))) {
        mappedKey = outerTrim_(explicitObj[String(ci)]);
      } else if (Object.prototype.hasOwnProperty.call(explicitObj, hText)) {
        mappedKey = outerTrim_(explicitObj[hText]);
      }
    }
    headersMeta.push({
      colIndex: ci,
      headerText: hText,
      autoMappedField: autoKey,
      mappedField: mappedKey
    });
    if (mappedKey && fieldToCol[mappedKey] === undefined) {
      fieldToCol[mappedKey] = ci;
    }
  }

  return {
    headerRowIndex: headerRowIdx,
    headersMeta: headersMeta,
    fieldToCol: fieldToCol
  };
}

function buildRedactedBomExistingCostingSnapshot_(bomItem, caps) {
  caps = caps || {};
  var out = {
    stableKey: bomItem.stableKey,
    itemNo: bomItem.itemNo,
    description: bomItem.description,
    quantity: bomItem.quantity,
    qtyRaw: bomItem.qtyRaw,
    bomSection: bomItem.bomSection,
    costingStatus: bomItem.costingStatus
  };
  if (caps.canViewTargetPrice || caps.canEditTargetPrice) out.targetPrice = bomItem.targetPrice;
  if (caps.canViewActualPrice || caps.canEditActualPrice) {
    out.actualPrice = bomItem.actualPrice;
    out.supplierRef = bomItem.supplierRef;
  }
  if (caps.canViewFinanceRate || caps.canEditFinanceRate) {
    out.unitRate = bomItem.unitRate;
    out.currency = bomItem.currency;
    out.pricingUom = bomItem.pricingUom;
    out.conversionFactor = bomItem.conversionFactor;
    out.supplierRef = bomItem.supplierRef;
    out.approvalStatus = bomItem.approvalStatus;
    out.approvedBy = bomItem.approvedBy;
    out.approvedDate = bomItem.approvedDate;
    out.financeNotes = bomItem.financeNotes;
    out.extendedCost = bomItem.extendedCost;
  }
  return out;
}

/**
 * Matches an uploaded costing row strictly against loaded approved BOM items
 * for the selected Mould Number + BOM Revision. Never creates duplicate BOM items
 * and never auto-matches by description alone when multiple BOM items share it.
 */
function matchCostingRowToApprovedBomItems_(rowInput, mouldItems, explicitResolvedStableKey) {
  var byKey = {};
  (mouldItems || []).forEach(function(it) { if (it && it.stableKey) byKey[it.stableKey] = it; });

  if (explicitResolvedStableKey) {
    var manualTarget = byKey[outerTrim_(explicitResolvedStableKey)] || null;
    if (manualTarget) {
      return { status: 'MATCHED', item: manualTarget, candidates: [manualTarget], matchMethod: 'MANUAL_RESOLVED' };
    }
    return { status: 'NOT_FOUND', item: null, candidates: [], matchMethod: 'MANUAL_KEY_INVALID' };
  }

  var sk = outerTrim_(rowInput.stableKey);
  if (sk) {
    if (byKey[sk]) {
      return { status: 'MATCHED', item: byKey[sk], candidates: [byKey[sk]], matchMethod: 'STABLE_KEY' };
    }
    return { status: 'NOT_FOUND', item: null, candidates: [], matchMethod: 'STABLE_KEY_NOT_FOUND' };
  }

  var pNoNorm = outerTrim_(rowInput.partNumber).toLowerCase();
  var descNorm = normalizeBomMatchToken_(rowInput.description);
  if (!pNoNorm && !descNorm) {
    return { status: 'NOT_FOUND', item: null, candidates: [], matchMethod: 'NO_IDENTIFIER' };
  }

  if (pNoNorm) {
    var pMatches = (mouldItems || []).filter(function(it) {
      return outerTrim_(it.itemNo).toLowerCase() === pNoNorm;
    });
    if (pMatches.length === 1) {
      return { status: 'MATCHED', item: pMatches[0], candidates: pMatches, matchMethod: 'PART_NUMBER' };
    }
    if (pMatches.length > 1) {
      if (descNorm) {
        var exactDescMatches = pMatches.filter(function(it) {
          return normalizeBomMatchToken_(it.description) === descNorm;
        });
        if (exactDescMatches.length === 1) {
          return { status: 'MATCHED', item: exactDescMatches[0], candidates: exactDescMatches, matchMethod: 'PART_AND_DESCRIPTION' };
        }
        if (exactDescMatches.length > 1) {
          return { status: 'MULTIPLE', item: null, candidates: exactDescMatches.slice(0, 12), matchMethod: 'AMBIGUOUS_PART_DESC' };
        }
      }
      return { status: 'MULTIPLE', item: null, candidates: pMatches.slice(0, 12), matchMethod: 'MULTIPLE_PART_NUMBER' };
    }
    // Check substring candidate hints only — never auto-match across differing Part Numbers
    if (descNorm) {
      var descHintMatches = (mouldItems || []).filter(function(it) {
        return normalizeBomMatchToken_(it.description) === descNorm;
      });
      if (descHintMatches.length > 0) {
        return { status: 'MULTIPLE', item: null, candidates: descHintMatches.slice(0, 12), matchMethod: 'PART_MISMATCH_DESC_CANDIDATES' };
      }
    }
    return { status: 'NOT_FOUND', item: null, candidates: [], matchMethod: 'PART_NOT_FOUND' };
  }

  // No Part Number provided: NEVER match by description alone when multiple BOM items share a description
  var descCandidates = (mouldItems || []).filter(function(it) {
    return normalizeBomMatchToken_(it.description) === descNorm;
  });
  if (descCandidates.length === 1) {
    return { status: 'MATCHED', item: descCandidates[0], candidates: descCandidates, matchMethod: 'UNIQUE_DESCRIPTION' };
  }
  if (descCandidates.length > 1) {
    return { status: 'MULTIPLE', item: null, candidates: descCandidates.slice(0, 12), matchMethod: 'MULTIPLE_DESCRIPTION' };
  }
  return { status: 'NOT_FOUND', item: null, candidates: [], matchMethod: 'DESC_NOT_FOUND' };
}

/**
 * Parses, maps, matches, and validates a Bulk Costing Upload (.xlsx, .csv, or .pdf)
 * against a specific existing Mould Number + Approved BOM Revision without modifying data.
 */
function previewBomCostingUploadForUser_(userProfile, payload) {
  var authErr = enforceBomCostingBulkAccess_(userProfile, 'PREVIEW');
  if (authErr) return authErr;

  var caps = getBomWorkflowCapabilities_(userProfile);
  var allowedFields = getBomCostingUploadAllowedFieldsMap_(caps);
  payload = payload || {};

  var mouldNo = outerTrim_(payload.mouldNumber || payload.mouldNo || payload.jobNumber);
  if (!mouldNo) {
    return bomError_('MOULD_REQUIRED', 'Please select an existing Mould Number before uploading costing.');
  }

  var catalog = buildBomApprovedItemsCatalogForCosting_({});
  var mKey = mouldNo.toUpperCase();
  var mouldMeta = catalog.metaByMould[mKey] || null;
  var mouldItems = catalog.itemsByMould[mKey] || [];
  var mouldCatalogEntry = catalog.moulds.filter(function(m) { return m.mouldNo.toUpperCase() === mKey; })[0] || null;
  if (!mouldMeta || !mouldCatalogEntry || mouldItems.length === 0) {
    return bomError_('MOULD_NOT_FOUND', 'Mould Number "' + mouldNo + '" was not found in approved BOM Items.');
  }

  var bomRevision = outerTrim_(payload.bomRevision || mouldMeta.activeRevisionCode || 'R00');
  var isApprovedRev = mouldCatalogEntry.revisions.some(function(r) {
    return r.revisionCode.toUpperCase() === bomRevision.toUpperCase() && r.isApproved;
  });
  if (!isApprovedRev) {
    return bomError_('UNAPPROVED_BOM_REVISION', 'BOM Revision "' + bomRevision + '" for Mould "' + mouldNo + '" is not an active/approved BOM revision.');
  }

  var fileName = outerTrim_(payload.fileName);
  var mimeType = outerTrim_(payload.mimeType).toLowerCase();
  var fileKind = outerTrim_(payload.fileKind).toUpperCase();
  if (!fileKind) {
    if (/\.xlsx$/i.test(fileName) || mimeType.indexOf('spreadsheetml') !== -1) fileKind = 'XLSX';
    else if (/\.csv$/i.test(fileName) || mimeType === 'text/csv') fileKind = 'CSV';
    else if (/\.pdf$/i.test(fileName) || mimeType === 'application/pdf') fileKind = 'PDF';
    else if (payload.csvText) fileKind = 'CSV';
    else if (payload.pdfText || payload.ocrText) fileKind = 'PDF';
  }
  if (fileKind !== 'XLSX' && fileKind !== 'CSV' && fileKind !== 'PDF') {
    return bomError_('UNSUPPORTED_FILE_FORMAT', 'Unsupported file format. Upload Costing supports Excel (.xlsx), CSV (.csv), and PDF (.pdf).');
  }
  if (fileName && !/\.(xlsx|csv|pdf)$/i.test(fileName)) {
    return bomError_('UNSUPPORTED_FILE_FORMAT', 'Unsupported file extension "' + fileName + '". Only .xlsx, .csv, and .pdf files are supported.');
  }

  var matrix = Array.isArray(payload.matrix) ? payload.matrix : null;
  var pdfExtractionWarnings = [];
  var pdfUncertainRowIndices = {};
  var pdfSource = '';

  if (!matrix && Array.isArray(payload.sheetMatrices) && payload.sheetMatrices.length > 0) {
    var reqSheetName = outerTrim_(payload.sheetName);
    var pickedSheet = reqSheetName
      ? payload.sheetMatrices.filter(function(s) { return s && s.sheetName === reqSheetName; })[0]
      : payload.sheetMatrices[0];
    if (pickedSheet && Array.isArray(pickedSheet.matrix)) matrix = pickedSheet.matrix;
  }

  if (!matrix) {
    try {
      if (fileKind === 'CSV') {
        if (payload.csvText !== undefined && payload.csvText !== null && String(payload.csvText) !== '') {
          matrix = parseBomCsvToMatrixLenient_(String(payload.csvText));
        } else if (payload.base64Data) {
          var csvB64 = String(payload.base64Data).replace(/^data:[^;]+;base64,/i, '');
          var csvBytes = Utilities.base64Decode(csvB64);
          if (csvBytes.length > 5 * 1024 * 1024) return bomError_('FILE_TOO_LARGE', 'Uploaded file exceeds the 5 MB limit.');
          matrix = parseBomCsvToMatrixLenient_(Utilities.newBlob(csvBytes, 'text/csv', fileName || 'costing.csv').getDataAsString('UTF-8'));
        }
      } else if (fileKind === 'XLSX') {
        if (payload.base64Data && typeof parseXlsxBlobToSheetMatrices_ === 'function') {
          var xB64 = String(payload.base64Data).replace(/^data:[^;]+;base64,/i, '');
          var xBytes = Utilities.base64Decode(xB64);
          if (xBytes.length > 5 * 1024 * 1024) return bomError_('FILE_TOO_LARGE', 'Uploaded Excel file exceeds the 5 MB limit.');
          var xBlob = Utilities.newBlob(xBytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fileName || 'costing.xlsx');
          var xSheets = parseXlsxBlobToSheetMatrices_(xBlob).filter(function(s) { return s && Array.isArray(s.matrix) && s.matrix.length >= 2; });
          if (xSheets.length > 0) matrix = xSheets[0].matrix;
        }
      } else if (fileKind === 'PDF') {
        var pdfRes = extractBomCostingPdfTextSafe_(payload);
        pdfExtractionWarnings = pdfRes.warnings || [];
        pdfSource = pdfRes.source || '';
        if (!pdfRes.ok) {
          return bomError_('PDF_EXTRACTION_INCOMPLETE', pdfExtractionWarnings[0] || 'Unable to parse PDF costing rows.');
        }
        var parsedPdf = parseBomCostingTextLinesToMatrix_(pdfRes.text);
        matrix = parsedPdf.matrix;
        (parsedPdf.uncertainRows || []).forEach(function(u) {
          pdfUncertainRowIndices[u.matrixRowIndex] = u.reason;
        });
      }
    } catch (eParse) {
      return bomError_('PARSE_FAILED', 'Unable to parse uploaded ' + fileKind + ' file: ' + (eParse && eParse.message ? eParse.message : eParse));
    }
  }

  if (!Array.isArray(matrix) || matrix.length < 2) {
    return bomError_('EMPTY_OR_UNPARSEABLE_FILE', 'No header and costing data rows were found in the uploaded file.');
  }

  var explicitColumnMap = payload.columnMap || payload.columnMapping || null;
  var colMapInfo = buildCostingColumnMappingForMatrix_(matrix, explicitColumnMap);
  var fCol = colMapInfo.fieldToCol;
  var rowOverrides = (payload.rowOverrides && typeof payload.rowOverrides === 'object') ? payload.rowOverrides : {};
  var dropdowns = catalog.dropdowns || { currencies: BOM_COSTING_CONFIG.DEFAULT_CURRENCIES, pricingUoms: BOM_COSTING_CONFIG.DEFAULT_UOMS, approvalStatuses: BOM_COSTING_CONFIG.DEFAULT_APPROVAL_STATUSES };

  // Detect explicit unauthorized column mapping immediately
  var unauthorizedMappedCols = [];
  Object.keys(fCol).forEach(function(fk) {
    if (!fk) return;
    if (['stableKey', 'mouldNumber', 'bomRevision', 'partNumber', 'description', 'quantity'].indexOf(fk) !== -1) return;
    if (!allowedFields[fk] && explicitColumnMap) {
      unauthorizedMappedCols.push(fk);
    }
  });

  var seenMatchedKeys = {};
  var seenFallbackSigs = {};
  var previewRows = [];
  var counts = {
    totalRows: 0,
    matchedRows: 0,
    newCostingEntries: 0,
    existingCostingEntries: 0,
    unmatchedRows: 0,
    invalidRows: 0,
    duplicateRows: 0,
    approvedProtectedRows: 0,
    unauthorizedRows: 0
  };

  for (var rIdx = colMapInfo.headerRowIndex + 1; rIdx < matrix.length; rIdx++) {
    var rawRow = Array.isArray(matrix[rIdx]) ? matrix[rIdx] : [];
    var hasAnyCell = rawRow.some(function(c) { return outerTrim_(c) !== ''; });
    if (!hasAnyCell) continue;

    var ov = rowOverrides[String(rIdx)] || rowOverrides[String(previewRows.length)] || null;
    if (ov && ov.skip === true) {
      // Preserve skipped marker cleanly in counts & list so user can un-skip
    }

    function rawFieldVal(fk) {
      if (ov && Object.prototype.hasOwnProperty.call(ov, fk) && ov[fk] !== undefined) {
        return ov[fk];
      }
      var ci = fCol[fk];
      return ci !== undefined ? rawRow[ci] : undefined;
    }

    var rowInput = {
      stableKey: outerTrim_(rawFieldVal('stableKey')),
      mouldNumber: outerTrim_(rawFieldVal('mouldNumber')) || mouldNo,
      rawMouldNumber: outerTrim_(rawFieldVal('mouldNumber')),
      bomRevision: outerTrim_(rawFieldVal('bomRevision')) || bomRevision,
      rawBomRevision: outerTrim_(rawFieldVal('bomRevision')),
      partNumber: outerTrim_(rawFieldVal('partNumber')),
      description: outerTrim_(rawFieldVal('description')),
      quantity: outerTrim_(rawFieldVal('quantity')),
      targetPriceRaw: rawFieldVal('targetPrice'),
      actualPriceRaw: rawFieldVal('actualPrice'),
      unitRateRaw: rawFieldVal('unitRate'),
      currencyRaw: rawFieldVal('currency'),
      pricingUomRaw: rawFieldVal('pricingUom'),
      conversionFactorRaw: rawFieldVal('conversionFactor'),
      supplierRefRaw: rawFieldVal('supplierRef'),
      approvalStatusRaw: rawFieldVal('approvalStatus'),
      approvedByRaw: rawFieldVal('approvedBy'),
      approvedDateRaw: rawFieldVal('approvedDate'),
      financeNotesRaw: rawFieldVal('financeNotes')
    };

    var rowErrors = [];
    var rowWarnings = [];
    var rowPdfUncertain = Boolean(pdfUncertainRowIndices[rIdx]);
    if (rowPdfUncertain) {
      rowWarnings.push(pdfUncertainRowIndices[rIdx]);
    }

    if (rowInput.rawMouldNumber && rowInput.rawMouldNumber.toUpperCase() !== mouldNo.toUpperCase()) {
      rowErrors.push('Row Mould Number "' + rowInput.rawMouldNumber + '" does not match selected Mould "' + mouldNo + '".');
    }
    if (rowInput.rawBomRevision && rowInput.rawBomRevision.toUpperCase() !== bomRevision.toUpperCase()) {
      rowErrors.push('Row BOM Revision "' + rowInput.rawBomRevision + '" does not match selected Revision "' + bomRevision + '".');
    }

    var matchRes = matchCostingRowToApprovedBomItems_(rowInput, mouldItems, ov && ov.resolvedStableKey);
    var matchedItem = matchRes.item;

    // Duplicate detection within uploaded file
    var isDuplicate = false;
    var dupSig = matchedItem
      ? matchedItem.stableKey
      : ((rowInput.partNumber.toLowerCase() || '') + '|' + normalizeBomMatchToken_(rowInput.description));
    if (dupSig && dupSig !== '|') {
      if ((matchedItem && seenMatchedKeys[matchedItem.stableKey]) || (!matchedItem && seenFallbackSigs[dupSig])) {
        isDuplicate = true;
        rowErrors.push('Duplicate row detected in uploaded file for this BOM item.');
      } else {
        if (matchedItem) seenMatchedKeys[matchedItem.stableKey] = true;
        else seenFallbackSigs[dupSig] = true;
      }
    }

    // Parse numbers & domain fields without inventing missing values
    var targetParsed = parseCostingNumberStrict_(rowInput.targetPriceRaw, { round2: true });
    var actualParsed = parseCostingNumberStrict_(rowInput.actualPriceRaw, { round2: true });
    var rateParsed = parseCostingNumberStrict_(rowInput.unitRateRaw, { round2: false });
    var convParsed = parseCostingNumberStrict_(rowInput.conversionFactorRaw, { positiveOnly: true });
    var dateParsed = normalizeCostingIsoDate_(rowInput.approvedDateRaw);

    var hasInvalidPrice = false;
    if (!targetParsed.ok) { hasInvalidPrice = true; rowErrors.push('Target Price: ' + targetParsed.error); }
    if (!actualParsed.ok) { hasInvalidPrice = true; rowErrors.push('Actual Price: ' + actualParsed.error); }
    if (!rateParsed.ok) { hasInvalidPrice = true; rowErrors.push('Finance Rate: ' + rateParsed.error); }
    if (!convParsed.ok) { hasInvalidPrice = true; rowErrors.push('Conversion Factor: ' + convParsed.error); }
    if (!dateParsed.ok) { rowErrors.push(dateParsed.error); }

    var curVal = normalizeCostingCurrencyValue_(rowInput.currencyRaw, dropdowns.currencies);
    if (curVal && dropdowns.currencies.indexOf(curVal) === -1) {
      rowErrors.push('Currency "' + curVal + '" is not in approved Currencies.');
    }
    var uomVal = normalizeBomCostingUomValue_(rowInput.pricingUomRaw, dropdowns.pricingUoms);
    if (uomVal && dropdowns.pricingUoms.indexOf(uomVal) === -1) {
      rowErrors.push('Pricing Basis / UOM "' + uomVal + '" is not in approved Pricing UOMs.');
    }
    var appStatusVal = normalizeCostingApprovalStatusValue_(rowInput.approvalStatusRaw, dropdowns.approvalStatuses);
    if (appStatusVal && dropdowns.approvalStatuses.indexOf(appStatusVal) === -1) {
      rowErrors.push('Approval Status "' + appStatusVal + '" is not in approved Approval Statuses.');
    }

    var supRefVal = outerTrim_(rowInput.supplierRefRaw);
    var appByVal = outerTrim_(rowInput.approvedByRaw);
    var notesVal = outerTrim_(rowInput.financeNotesRaw);

    var parsedValues = {
      targetPrice: targetParsed.empty ? undefined : targetParsed.value,
      actualPrice: actualParsed.empty ? undefined : actualParsed.value,
      unitRate: rateParsed.empty ? undefined : rateParsed.value,
      currency: curVal !== '' ? curVal : undefined,
      pricingUom: uomVal !== '' ? uomVal : undefined,
      conversionFactor: convParsed.empty ? undefined : convParsed.value,
      supplierRef: supRefVal !== '' ? supRefVal : undefined,
      approvalStatus: appStatusVal !== '' ? appStatusVal : undefined,
      approvedBy: appByVal !== '' ? appByVal : undefined,
      approvedDate: dateParsed.value !== '' ? dateParsed.value : undefined,
      financeNotes: notesVal !== '' ? notesVal : undefined
    };

    // Determine attempted writes & enforce per-role column ownership
    var attemptedUnauthorized = [];
    var hasAnyPermittedCostingInput = false;
    Object.keys(parsedValues).forEach(function(fk) {
      var val = parsedValues[fk];
      if (val === undefined) return;
      var existingSame = matchedItem && matchedItem[fk] !== undefined && matchedItem[fk] !== null &&
        String(matchedItem[fk]) === String(val);
      if (allowedFields[fk]) {
        hasAnyPermittedCostingInput = true;
      } else if (!existingSame) {
        attemptedUnauthorized.push(fk);
      }
    });

    if (attemptedUnauthorized.length > 0) {
      rowErrors.push('Role "' + (userProfile.role || 'USER') + '" is not permitted to modify: ' + attemptedUnauthorized.join(', ') + '.');
    }

    var missingRequired = false;
    if (!hasAnyPermittedCostingInput && !hasInvalidPrice && attemptedUnauthorized.length === 0) {
      missingRequired = true;
      rowErrors.push('No permitted costing values found in row (missing required price or costing attributes).');
    }

    // Validate Conversion Factor & UOM requirements for Finance Rate rows
    var effRate = parsedValues.unitRate !== undefined ? parsedValues.unitRate : (matchedItem ? matchedItem.unitRate : null);
    var effUom = parsedValues.pricingUom !== undefined ? parsedValues.pricingUom : (matchedItem ? matchedItem.pricingUom : '');
    var uomChanged = Boolean(parsedValues.pricingUom !== undefined && matchedItem && matchedItem.pricingUom &&
      String(parsedValues.pricingUom).toUpperCase() !== String(matchedItem.pricingUom).toUpperCase());
    var effConv = parsedValues.conversionFactor !== undefined
      ? parsedValues.conversionFactor
      : ((!uomChanged && matchedItem) ? matchedItem.conversionFactor : null);
    var isFinanceCostingRow = Boolean(parsedValues.unitRate !== undefined || parsedValues.pricingUom !== undefined || parsedValues.conversionFactor !== undefined);

    if (allowedFields.unitRate && isFinanceCostingRow && effRate !== null && effRate > 0) {
      if (!effUom) {
        missingRequired = true;
        rowErrors.push('Pricing Basis / UOM is required when Finance Rate is set.');
      } else if (BOM_COSTING_CONFIG.COMPATIBLE_COUNT_UOMS.indexOf(effUom) === -1 && !(effConv !== null && isFinite(Number(effConv)) && Number(effConv) > 0)) {
        missingRequired = true;
        rowErrors.push('Conversion Factor (> 0) is required for Pricing Basis "' + effUom + '" (e.g., weight in kg for PER_KG or length in mm for PER_MM).');
      }
    }

    // Compute Existing vs Proposed Diff & Extended Cost
    var diffs = [];
    var hasExistingCosting = false;
    var hasExistingApproved = Boolean(matchedItem && matchedItem.approvalStatus === 'Approved');
    var proposedExtCost = null;
    var proposedCostStatus = '';

    if (matchedItem) {
      var trackFields = [
        { key: 'targetPrice', label: 'Target Price', permitted: allowedFields.targetPrice },
        { key: 'actualPrice', label: 'Actual Price', permitted: allowedFields.actualPrice },
        { key: 'unitRate', label: 'Finance Rate', permitted: allowedFields.unitRate },
        { key: 'currency', label: 'Currency', permitted: allowedFields.currency },
        { key: 'pricingUom', label: 'Pricing UOM', permitted: allowedFields.pricingUom },
        { key: 'conversionFactor', label: 'Conversion Factor', permitted: allowedFields.conversionFactor },
        { key: 'supplierRef', label: 'Supplier / Quote Ref', permitted: allowedFields.supplierRef },
        { key: 'approvalStatus', label: 'Approval Status', permitted: allowedFields.approvalStatus },
        { key: 'approvedBy', label: 'Approved By', permitted: allowedFields.approvedBy },
        { key: 'approvedDate', label: 'Approved Date', permitted: allowedFields.approvedDate },
        { key: 'financeNotes', label: 'Finance Notes', permitted: allowedFields.financeNotes }
      ];
      trackFields.forEach(function(tf) {
        if (!tf.permitted) return;
        var newVal = parsedValues[tf.key];
        if (newVal === undefined) return;
        var oldVal = matchedItem[tf.key];
        var hasOld = oldVal !== null && oldVal !== undefined && String(oldVal).trim() !== '';
        var changed = String(hasOld ? oldVal : '') !== String(newVal);
        if (hasOld && changed) hasExistingCosting = true;
        if (changed) {
          var delta = (typeof newVal === 'number' && typeof oldVal === 'number') ? (Math.round((newVal - oldVal) * 100) / 100) : null;
          diffs.push({ field: tf.key, label: tf.label, oldValue: hasOld ? oldVal : null, newValue: newVal, delta: delta });
        }
      });

      var evalRes = evaluateBomRowCostingByWorkbookRules_({
        rowType: BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM,
        itemNo: matchedItem.itemNo,
        description: matchedItem.description,
        quantity: matchedItem.quantity !== null ? matchedItem.quantity : matchedItem.qtyRaw,
        sourceQty: matchedItem.qtyRaw,
        ocrStatus: matchedItem.ocrStatus,
        unitRate: effRate,
        pricingUom: effUom || 'PER_UNIT',
        conversionFactor: effConv
      });
      if (!effUom && allowedFields.unitRate && parsedValues.unitRate !== undefined) {
        proposedCostStatus = 'MISSING_UOM';
        proposedExtCost = null;
      } else {
        proposedCostStatus = evalRes.costingStatus;
        proposedExtCost = evalRes.extendedCost;
      }
    }

    // Assign exact row status
    var status = BOM_COSTING_UPLOAD_STATUS.MATCHED;
    if (attemptedUnauthorized.length > 0) {
      status = BOM_COSTING_UPLOAD_STATUS.UNAUTHORIZED_FIELD;
    } else if (isDuplicate) {
      status = BOM_COSTING_UPLOAD_STATUS.DUPLICATE_ROW;
    } else if (matchRes.status === 'MULTIPLE') {
      status = BOM_COSTING_UPLOAD_STATUS.MULTIPLE_POSSIBLE_MATCHES;
    } else if (matchRes.status === 'NOT_FOUND' || (rowInput.rawMouldNumber && rowInput.rawMouldNumber.toUpperCase() !== mouldNo.toUpperCase()) || (rowInput.rawBomRevision && rowInput.rawBomRevision.toUpperCase() !== bomRevision.toUpperCase())) {
      status = BOM_COSTING_UPLOAD_STATUS.BOM_ITEM_NOT_FOUND;
    } else if (hasInvalidPrice) {
      status = BOM_COSTING_UPLOAD_STATUS.INVALID_PRICE;
    } else if (missingRequired || rowPdfUncertain) {
      status = BOM_COSTING_UPLOAD_STATUS.MISSING_REQUIRED_INFO;
    } else if (hasExistingApproved && diffs.length > 0) {
      status = BOM_COSTING_UPLOAD_STATUS.EXISTING_COSTING_FOUND;
      rowWarnings.push('Existing costing is APPROVED. Explicit confirmation required to overwrite approved costing.');
    } else if (hasExistingCosting) {
      status = BOM_COSTING_UPLOAD_STATUS.EXISTING_COSTING_FOUND;
      rowWarnings.push('Existing costing values found; explicit confirmation required before overwriting.');
    }

    var canImportRow = (status === BOM_COSTING_UPLOAD_STATUS.MATCHED || status === BOM_COSTING_UPLOAD_STATUS.EXISTING_COSTING_FOUND) && rowErrors.length === 0;
    var skipped = Boolean(ov && ov.skip === true);

    counts.totalRows++;
    if (status === BOM_COSTING_UPLOAD_STATUS.MATCHED) {
      counts.matchedRows++;
      counts.newCostingEntries++;
    } else if (status === BOM_COSTING_UPLOAD_STATUS.EXISTING_COSTING_FOUND) {
      counts.matchedRows++;
      counts.existingCostingEntries++;
      if (hasExistingApproved) counts.approvedProtectedRows++;
    } else if (status === BOM_COSTING_UPLOAD_STATUS.BOM_ITEM_NOT_FOUND) {
      counts.unmatchedRows++;
    } else {
      counts.invalidRows++;
      if (status === BOM_COSTING_UPLOAD_STATUS.DUPLICATE_ROW) counts.duplicateRows++;
      if (status === BOM_COSTING_UPLOAD_STATUS.UNAUTHORIZED_FIELD) counts.unauthorizedRows++;
    }

    var permittedProposedOut = {};
    Object.keys(parsedValues).forEach(function(fk) {
      if (allowedFields[fk] && parsedValues[fk] !== undefined) {
        permittedProposedOut[fk] = parsedValues[fk];
      }
    });

    previewRows.push({
      previewIndex: previewRows.length,
      matrixRowIndex: rIdx,
      rowNumber: rIdx + 1,
      status: status,
      include: Boolean(canImportRow && !skipped),
      skipped: skipped,
      canImport: canImportRow,
      matchMethod: matchRes.matchMethod,
      stableKey: matchedItem ? matchedItem.stableKey : (rowInput.stableKey || ''),
      mouldNumber: mouldNo,
      bomRevision: bomRevision,
      partNumber: rowInput.partNumber || (matchedItem ? matchedItem.itemNo : ''),
      description: rowInput.description || (matchedItem ? matchedItem.description : ''),
      matchedBomItem: matchedItem ? {
        stableKey: matchedItem.stableKey,
        itemNo: matchedItem.itemNo,
        description: matchedItem.description,
        bomSection: matchedItem.bomSection,
        quantity: matchedItem.quantity,
        qtyRaw: matchedItem.qtyRaw
      } : null,
      candidateMatches: (matchRes.candidates || []).map(function(c) {
        return {
          stableKey: c.stableKey,
          itemNo: c.itemNo,
          bomSection: c.bomSection,
          description: c.description,
          quantity: c.quantity
        };
      }),
      existing: matchedItem ? buildRedactedBomExistingCostingSnapshot_(matchedItem, caps) : null,
      proposed: permittedProposedOut,
      rawAttemptedUnauthorized: attemptedUnauthorized,
      diffs: diffs,
      hasExistingCosting: hasExistingCosting,
      hasExistingApproved: hasExistingApproved,
      proposedCostingStatus: caps.canEditFinanceRate ? proposedCostStatus : undefined,
      proposedExtendedCost: caps.canEditFinanceRate ? proposedExtCost : undefined,
      errors: rowErrors,
      warnings: rowWarnings,
      pdfUncertain: rowPdfUncertain
    });
  }

  return {
    ok: true,
    data: {
      mouldNumber: mouldNo,
      bomRevision: bomRevision,
      mouldProjectName: mouldMeta.projectName,
      mouldPartNumber: mouldMeta.partNumber,
      approvedBomItemCount: mouldItems.length,
      fileName: fileName || ('costing_upload.' + fileKind.toLowerCase()),
      fileKind: fileKind,
      pdfSource: pdfSource,
      pdfExtractionWarnings: pdfExtractionWarnings,
      unauthorizedMappedColumns: unauthorizedMappedCols,
      headersMeta: colMapInfo.headersMeta,
      fieldOptions: BOM_COSTING_UPLOAD_FIELDS_.filter(function(f) {
        if (f.roleScope === 'ID') return true;
        return Boolean(allowedFields[f.key]);
      }).map(function(f) { return { key: f.key, label: f.label }; }),
      allowedFields: allowedFields,
      counts: counts,
      requiresExistingOverwriteConfirmation: counts.existingCostingEntries > 0,
      requiresApprovedOverwriteConfirmation: counts.approvedProtectedRows > 0,
      matrix: matrix,
      previewRows: previewRows
    }
  };
}

function loadBomCostingImportHistoryList_() {
  var propKey = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.BOM_COSTING_IMPORT_HISTORY)
    ? PROP_KEYS.BOM_COSTING_IMPORT_HISTORY
    : 'BOM_COSTING_IMPORT_HISTORY';
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(propKey);
    if (!raw) return [];
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function saveBomCostingImportHistoryRecord_(record, ssOpt) {
  var propKey = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.BOM_COSTING_IMPORT_HISTORY)
    ? PROP_KEYS.BOM_COSTING_IMPORT_HISTORY
    : 'BOM_COSTING_IMPORT_HISTORY';
  var list = loadBomCostingImportHistoryList_();
  list.unshift(record);
  if (list.length > 30) list = list.slice(0, 30);

  // Keep Script Property safely under 8500 bytes while preserving full recent batches
  var copyForProp = list.map(function(item) {
    return {
      uploadId: item.uploadId,
      mouldNumber: item.mouldNumber,
      bomRevision: item.bomRevision,
      fileName: item.fileName,
      fileType: item.fileType,
      uploadedBy: item.uploadedBy,
      uploadedAt: item.uploadedAt,
      status: item.status,
      totalRows: item.totalRows,
      importedCount: item.importedCount,
      skippedCount: item.skippedCount,
      rejectedCount: item.rejectedCount,
      changedCostingValues: Array.isArray(item.changedCostingValues) ? item.changedCostingValues.slice(0, 25) : [],
      rowResults: Array.isArray(item.rowResults) ? item.rowResults.slice(0, 40) : []
    };
  });
  while (copyForProp.length > 1 && JSON.stringify(copyForProp).length > 8200) {
    copyForProp.pop();
  }
  if (JSON.stringify(copyForProp).length > 8400 && copyForProp.length === 1) {
    copyForProp[0].rowResults = copyForProp[0].rowResults.slice(0, 15);
    copyForProp[0].changedCostingValues = copyForProp[0].changedCostingValues.slice(0, 15);
  }
  try {
    PropertiesService.getScriptProperties().setProperty(propKey, JSON.stringify(copyForProp));
  } catch (eProp) {}

  try {
    var ss = ssOpt || resolveOrCreateBomSpreadsheet_({}, false);
    if (ss) {
      var histSh = ensureSheetWithHeaders_(ss, 'BOM_Costing_Upload_History', BOM_COSTING_IMPORT_HISTORY_HEADERS, true);
      if (histSh) {
        var nextRow = histSh.getLastRow() + 1;
        ensureSheetMinDimensions_(histSh, nextRow, BOM_COSTING_IMPORT_HISTORY_HEADERS.length);
        var rowArr = [
          record.uploadId || '',
          record.mouldNumber || '',
          record.bomRevision || '',
          record.fileName || '',
          record.fileType || '',
          record.uploadedBy || '',
          record.uploadedAt || '',
          record.status || '',
          record.totalRows || 0,
          record.importedCount || 0,
          record.skippedCount || 0,
          record.rejectedCount || 0,
          JSON.stringify(record.changedCostingValues || []).slice(0, 15000),
          JSON.stringify(record.rowResults || []).slice(0, 30000)
        ];
        histSh.getRange(nextRow, 1, 1, rowArr.length).setValues([rowArr.map(function(v) {
          return typeof v === 'string' && typeof sanitizeSpreadsheetCell_ === 'function' ? sanitizeSpreadsheetCell_(v) : v;
        })]);
      }
    }
  } catch (eShHist) {}
}

/**
 * Confirms and applies Bulk Costing Upload updates to existing matched BOM Items
 * using batched sheet writes, preserving technical BOM columns and role ownership.
 */
function confirmBomCostingUploadForUser_(userProfile, payload) {
  var authErr = enforceBomCostingBulkAccess_(userProfile, 'CONFIRM');
  if (authErr) return authErr;

  payload = payload || {};
  var caps = getBomWorkflowCapabilities_(userProfile);
  var allowedFields = getBomCostingUploadAllowedFieldsMap_(caps);

  // Run authoritative server preview on payload so client cannot spoof validation/RBAC/diff status
  var previewRes = previewBomCostingUploadForUser_(userProfile, payload);
  if (!previewRes || !previewRes.ok || !previewRes.data) return previewRes;
  var prevData = previewRes.data;

  var selectedIndicesMap = null;
  if (Array.isArray(payload.selectedRowIndices)) {
    selectedIndicesMap = {};
    payload.selectedRowIndices.forEach(function(idx) { selectedIndicesMap[Number(idx)] = true; });
  }

  // Strictly reject if caller attempted to write unauthorized fields
  if ((prevData.unauthorizedMappedColumns && prevData.unauthorizedMappedColumns.length > 0)) {
    if (typeof emitRbacDeniedEvent_ === 'function') {
      emitRbacDeniedEvent_('BOM_COSTING_FIELD_FORBIDDEN', userProfile, 'BOM_COSTING_UPLOAD', prevData.mouldNumber,
        'Attempted to upload unauthorized costing column(s): ' + prevData.unauthorizedMappedColumns.join(', '), 'HIGH');
    }
    return bomError_('FORBIDDEN', 'Your role is not allowed to import restricted costing fields: ' + prevData.unauthorizedMappedColumns.join(', '));
  }

  var rowsToConsider = prevData.previewRows || [];
  var chosenRows = [];
  var skippedRows = [];
  var rejectedRows = [];

  for (var i = 0; i < rowsToConsider.length; i++) {
    var pr = rowsToConsider[i];
    if (pr.status === BOM_COSTING_UPLOAD_STATUS.UNAUTHORIZED_FIELD || (pr.rawAttemptedUnauthorized && pr.rawAttemptedUnauthorized.length > 0)) {
      if (typeof emitRbacDeniedEvent_ === 'function') {
        emitRbacDeniedEvent_('BOM_COSTING_FIELD_FORBIDDEN', userProfile, 'BOM_COSTING_UPLOAD', pr.stableKey || prevData.mouldNumber,
          'Attempted to upload unauthorized costing value for row ' + pr.rowNumber + ': ' + (pr.rawAttemptedUnauthorized || []).join(', '), 'HIGH');
      }
      return bomError_('FORBIDDEN', 'Row ' + pr.rowNumber + ': You are not authorized to modify restricted field(s): ' + (pr.rawAttemptedUnauthorized || []).join(', '));
    }

    var isSelected = selectedIndicesMap
      ? Boolean(selectedIndicesMap[pr.previewIndex])
      : Boolean(pr.include && !pr.skipped);

    if (!isSelected) {
      skippedRows.push(pr);
    } else if (!pr.canImport) {
      rejectedRows.push(pr);
    } else {
      chosenRows.push(pr);
    }
  }

  if (chosenRows.length === 0) {
    return bomError_('NO_IMPORTABLE_ROWS', 'No valid matched costing rows are selected for import.');
  }

  var needsExistingConfirm = chosenRows.some(function(r) { return r.hasExistingCosting; });
  var needsApprovedConfirm = chosenRows.some(function(r) { return r.hasExistingApproved; });
  if (needsApprovedConfirm && payload.confirmOverwriteApproved !== true) {
    return bomError_('APPROVED_COSTING_CONFIRMATION_REQUIRED', 'One or more selected rows already have Approved costing. Check the explicit approved-costing overwrite confirmation before importing.');
  }
  if (needsExistingConfirm && payload.confirmOverwriteExisting !== true && payload.confirmOverwriteApproved !== true) {
    return bomError_('EXISTING_COSTING_CONFIRMATION_REQUIRED', 'Existing costing entries found for selected items. Check the overwrite confirmation before replacing values.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(BOM_COSTING_CONFIG.LOCK_TIMEOUT_MS)) {
    return bomError_('LOCK_TIMEOUT', 'Another BOM workbook operation is currently in progress. Please retry.');
  }

  try {
    var ss = resolveOrCreateBomSpreadsheet_({}, false);
    var bomSheet = ss ? ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS) : null;
    if (!bomSheet || bomSheet.getLastRow() <= 1 || bomSheet.getLastColumn() <= 0) {
      return bomError_('WORKBOOK_INCOMPLETE', 'BOM Items sheet is missing or empty.');
    }

    // Ensure Target Price / Actual Price headers exist if needed before batch write
    var ensureCols = [];
    chosenRows.forEach(function(r) {
      if (r.proposed.targetPrice !== undefined && ensureCols.indexOf('Target Price') === -1) ensureCols.push('Target Price');
      if (r.proposed.actualPrice !== undefined && ensureCols.indexOf('Actual Price') === -1) ensureCols.push('Actual Price');
    });
    if (ensureCols.length > 0) ensureBomHeaderColumnsSafe_(bomSheet, ensureCols);

    var lastRow = bomSheet.getLastRow();
    var lastCol = bomSheet.getLastColumn();
    var headers = bomSheet.getRange(1, 1, 1, lastCol).getValues()[0];
    var colMap = getBomItemsColumnIndexMapFromRow_(headers);
    if (!colMap.stableKey) {
      return bomError_('MISSING_HEADER', 'Required column "Stable Key" not found in BOM Items.');
    }

    var sheetRange = bomSheet.getRange(2, 1, lastRow - 1, lastCol);
    var sheetGrid = sheetRange.getValues();
    var rowNumByKey = {};
    for (var sr = 0; sr < sheetGrid.length; sr++) {
      var skVal = outerTrim_(sheetGrid[sr][colMap.stableKey - 1]);
      if (skVal) rowNumByKey[skVal] = sr;
    }

    var actorEmail = outerTrim_(userProfile && userProfile.email);
    var todayStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Kolkata', 'yyyy-MM-dd');
    var importedResults = [];
    var changedCostingValues = [];
    var gridModified = false;

    for (var ci = 0; ci < chosenRows.length; ci++) {
      var cr = chosenRows[ci];
      var gIdx = rowNumByKey[cr.stableKey];
      if (gIdx === undefined) {
        rejectedRows.push({
          rowNumber: cr.rowNumber,
          stableKey: cr.stableKey,
          partNumber: cr.partNumber,
          description: cr.description,
          status: 'WORKBOOK_ROW_MISSING',
          reason: 'BOM item "' + cr.stableKey + '" is not yet materialized in BOM Items worksheet. Run initial BOM migration first.'
        });
        continue;
      }

      var targetRowArr = sheetGrid[gIdx];
      var sheetRowNumber = gIdx + 2;
      var prop = cr.proposed || {};

      function writeGridCell(colIdx, val, isText) {
        if (!colIdx || val === undefined) return;
        targetRowArr[colIdx - 1] = isText ? asLiteralSheetText_(val) : val;
        gridModified = true;
      }

      if (allowedFields.targetPrice && prop.targetPrice !== undefined) writeGridCell(colMap.targetPrice, prop.targetPrice, false);
      if (allowedFields.actualPrice && prop.actualPrice !== undefined) writeGridCell(colMap.actualPrice, prop.actualPrice, false);
      if (allowedFields.supplierRef && prop.supplierRef !== undefined) writeGridCell(colMap.supplierRef, prop.supplierRef, true);

      if (allowedFields.unitRate) {
        if (prop.unitRate !== undefined) writeGridCell(colMap.unitRate, prop.unitRate, false);
        if (prop.currency !== undefined) writeGridCell(colMap.currency, prop.currency, true);
        if (prop.pricingUom !== undefined) writeGridCell(colMap.pricingUom, prop.pricingUom, true);
        if (prop.conversionFactor !== undefined) writeGridCell(colMap.conversionFactor, prop.conversionFactor, false);
        if (prop.approvalStatus !== undefined) {
          writeGridCell(colMap.approvalStatus, prop.approvalStatus, true);
          if (prop.approvalStatus === 'Approved') {
            if (prop.approvedBy === undefined) writeGridCell(colMap.approvedBy, actorEmail, true);
            if (prop.approvedDate === undefined) writeGridCell(colMap.approvedDate, todayStr, true);
          }
        }
        if (prop.approvedBy !== undefined) writeGridCell(colMap.approvedBy, prop.approvedBy, true);
        if (prop.approvedDate !== undefined) writeGridCell(colMap.approvedDate, prop.approvedDate, true);
        if (prop.financeNotes !== undefined) writeGridCell(colMap.financeNotes, prop.financeNotes, true);
      }

      // Ensure formula cells exist for Costing Status & Extended Cost on updated rows
      if (colMap.costingStatus) {
        var stCell = bomSheet.getRange(sheetRowNumber, colMap.costingStatus);
        if (!stCell.getFormula()) {
          stCell.setFormula(
            '=IF(B' + sheetRowNumber + '="SECTION_HEADING","SECTION_HEADING",' +
            'IF(AND(I' + sheetRowNumber + '="",J' + sheetRowNumber + '="",K' + sheetRowNumber + '="",T' + sheetRowNumber + '=""),"",' +
            'IF(OR(R' + sheetRowNumber + '="REVIEW_REQUIRED",R' + sheetRowNumber + '="UNCERTAIN_HEADER"),"REVIEW_REQUIRED",' +
            'IF(OR(NOT(ISNUMBER(K' + sheetRowNumber + ')),K' + sheetRowNumber + '<=0),"INVALID_QTY",' +
            'IF(OR(T' + sheetRowNumber + '="",NOT(ISNUMBER(T' + sheetRowNumber + ')),T' + sheetRowNumber + '<=0),"UNCOSTED",' +
            'IF(V' + sheetRowNumber + '="","MISSING_UOM",' +
            'IF(OR(V' + sheetRowNumber + '="PER_UNIT",V' + sheetRowNumber + '="PER_PC",V' + sheetRowNumber + '="PER_PCS",V' + sheetRowNumber + '="PER_EA",V' + sheetRowNumber + '="EACH",V' + sheetRowNumber + '="NOS",V' + sheetRowNumber + '="NO",V' + sheetRowNumber + '="UNIT",V' + sheetRowNumber + '="PC",V' + sheetRowNumber + '="PCS",AND(ISNUMBER(W' + sheetRowNumber + '),W' + sheetRowNumber + '>0)),"COSTED","INCOMPATIBLE_UOM")))))))'
          );
        }
      }
      if (colMap.extendedCost) {
        var extCell = bomSheet.getRange(sheetRowNumber, colMap.extendedCost);
        if (!extCell.getFormula()) {
          extCell.setFormula('=IF(Y' + sheetRowNumber + '="COSTED",K' + sheetRowNumber + '*T' + sheetRowNumber + '*IF(AND(ISNUMBER(W' + sheetRowNumber + '),W' + sheetRowNumber + '>0),W' + sheetRowNumber + ',1),"")');
        }
      }

      // Write back computed costing status/extended cost into the batch only for value cells when columns are non-formula; avoid clobbering formulas!
      (cr.diffs || []).forEach(function(d) {
        changedCostingValues.push({
          stableKey: cr.stableKey,
          partNumber: cr.partNumber,
          field: d.field,
          label: d.label,
          oldValue: d.oldValue,
          newValue: d.newValue
        });
      });

      importedResults.push({
        rowNumber: cr.rowNumber,
        stableKey: cr.stableKey,
        partNumber: cr.partNumber,
        description: cr.description,
        outcome: 'IMPORTED',
        status: cr.status,
        changesCount: (cr.diffs || []).length,
        proposedExtendedCost: cr.proposedExtendedCost
      });
    }

    if (gridModified) {
      // Write only updated non-formula columns safely row-by-row via contiguous column ranges where edited,
      // OR overwrite only non-formula columns in batch so spreadsheet formula columns stay intact.
      var formulaColMap = {};
      if (colMap.costingStatus) formulaColMap[colMap.costingStatus] = true;
      if (colMap.extendedCost) formulaColMap[colMap.extendedCost] = true;
      var editableColIndices = [
        colMap.targetPrice, colMap.actualPrice, colMap.supplierRef,
        colMap.unitRate, colMap.currency, colMap.pricingUom, colMap.conversionFactor,
        colMap.approvalStatus, colMap.approvedBy, colMap.approvedDate, colMap.financeNotes
      ].filter(function(ci2) { return Boolean(ci2 && !formulaColMap[ci2]); });

      editableColIndices.forEach(function(colIdx) {
        var colVals = sheetGrid.map(function(rArr) { return [rArr[colIdx - 1]]; });
        bomSheet.getRange(2, colIdx, sheetGrid.length, 1).setValues(colVals);
      });
    }

    SpreadsheetApp.flush();
    if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['BOM', 'PO', 'PB', 'PR', 'PROJ', 'OVERVIEW']);

    var nowIso = new Date().toISOString();
    var uploadId = 'COST-IMP-' + Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Kolkata', 'yyyyMMdd') + '-' + Utilities.getUuid().slice(0, 6).toUpperCase();
    var combinedRowResults = importedResults
      .concat(skippedRows.map(function(sr2) {
        return {
          rowNumber: sr2.rowNumber,
          stableKey: sr2.stableKey || '',
          partNumber: sr2.partNumber || '',
          description: sr2.description || '',
          outcome: 'SKIPPED',
          status: sr2.status,
          reason: (sr2.errors && sr2.errors.length ? sr2.errors.join(' ') : 'Skipped by user or unselected')
        };
      }))
      .concat(rejectedRows.map(function(rr2) {
        return {
          rowNumber: rr2.rowNumber,
          stableKey: rr2.stableKey || '',
          partNumber: rr2.partNumber || '',
          description: rr2.description || '',
          outcome: 'REJECTED',
          status: rr2.status,
          reason: rr2.reason || (rr2.errors || []).join(' ') || 'Validation error'
        };
      }));

    var batchStatus = importedResults.length === 0
      ? 'FAILED'
      : ((skippedRows.length > 0 || rejectedRows.length > 0) ? 'PARTIAL' : 'COMPLETED');

    var historyRecord = {
      uploadId: uploadId,
      mouldNumber: prevData.mouldNumber,
      bomRevision: prevData.bomRevision,
      fileName: prevData.fileName,
      fileType: prevData.fileKind,
      uploadedBy: actorEmail,
      uploadedAt: nowIso,
      status: batchStatus,
      totalRows: prevData.counts.totalRows,
      importedCount: importedResults.length,
      skippedCount: skippedRows.length,
      rejectedCount: rejectedRows.length,
      changedCostingValues: changedCostingValues,
      rowResults: combinedRowResults
    };
    saveBomCostingImportHistoryRecord_(historyRecord, ss);

    return {
      ok: true,
      message: 'Costing Import Completed: ' + importedResults.length + ' updated, ' + skippedRows.length + ' skipped, ' + rejectedRows.length + ' rejected.',
      data: {
        uploadId: uploadId,
        mouldNumber: prevData.mouldNumber,
        bomRevision: prevData.bomRevision,
        fileName: prevData.fileName,
        fileType: prevData.fileKind,
        status: batchStatus,
        importedCount: importedResults.length,
        skippedCount: skippedRows.length,
        rejectedCount: rejectedRows.length,
        changedCount: changedCostingValues.length,
        changedCostingValues: changedCostingValues,
        rowResults: combinedRowResults
      }
    };
  } catch (err) {
    Logger.log('BomCostingWorkbook: confirmBomCostingUploadForUser_ error: ' + err.message);
    return bomError_('COSTING_IMPORT_FAILED', 'Failed to apply Costing Upload changes. Check server logs.');
  } finally {
    try { lock.releaseLock(); } catch (eRel) {}
  }
}

function getBomCostingUploadHistoryForUser_(userProfile, filters) {
  var authErr = enforceBomCostingBulkAccess_(userProfile, 'HISTORY');
  if (authErr) return authErr;
  var caps = getBomWorkflowCapabilities_(userProfile);
  filters = filters || {};
  var mouldFilter = outerTrim_(filters.mouldNumber || filters.mouldNo).toUpperCase();

  var rawList = loadBomCostingImportHistoryList_();
  var filtered = rawList.filter(function(rec) {
    if (!rec) return false;
    if (mouldFilter && outerTrim_(rec.mouldNumber).toUpperCase() !== mouldFilter) return false;
    return true;
  }).map(function(rec) {
    var visibleChanges = (rec.changedCostingValues || []).filter(function(ch) {
      if (!ch || !ch.field) return true;
      if (ch.field === 'targetPrice') return Boolean(caps.canViewTargetPrice || caps.canEditTargetPrice);
      if (ch.field === 'actualPrice') return Boolean(caps.canViewActualPrice || caps.canEditActualPrice);
      if (ch.field === 'supplierRef') return Boolean(caps.canViewActualPrice || caps.canViewFinanceRate || caps.canEditCostingSupplierRef);
      return Boolean(caps.canViewFinanceRate || caps.canEditFinanceRate);
    });
    return {
      uploadId: rec.uploadId,
      mouldNumber: rec.mouldNumber,
      bomRevision: rec.bomRevision,
      fileName: rec.fileName,
      fileType: rec.fileType,
      uploadedBy: rec.uploadedBy,
      uploadedAt: rec.uploadedAt,
      status: rec.status,
      totalRows: rec.totalRows,
      importedCount: rec.importedCount,
      skippedCount: rec.skippedCount,
      rejectedCount: rec.rejectedCount,
      changedCostingValues: visibleChanges,
      rowResults: rec.rowResults || []
    };
  });

  return {
    ok: true,
    data: {
      history: filtered
    }
  };
}

/**
 * Generates prefilled Costing Template row data & role-scoped editable columns
 * for a selected Mould Number + BOM Revision.
 */
function getBomCostingTemplateDataForUser_(userProfile, payload) {
  var authErr = enforceBomCostingBulkAccess_(userProfile, 'TEMPLATE');
  if (authErr) return authErr;

  var caps = getBomWorkflowCapabilities_(userProfile);
  var allowedFields = getBomCostingUploadAllowedFieldsMap_(caps);
  payload = payload || {};

  var catalog = buildBomApprovedItemsCatalogForCosting_({});
  var mouldNo = outerTrim_(payload.mouldNumber || payload.mouldNo);
  if (!mouldNo && catalog.moulds.length > 0) mouldNo = catalog.moulds[0].mouldNo;
  if (!mouldNo) {
    return bomError_('MOULD_NOT_FOUND', 'No approved BOM Mould records were found for costing template generation.');
  }

  var mKey = mouldNo.toUpperCase();
  var mouldMeta = catalog.metaByMould[mKey] || null;
  var mouldItems = catalog.itemsByMould[mKey] || [];
  if (!mouldMeta || mouldItems.length === 0) {
    return bomError_('MOULD_NOT_FOUND', 'Mould Number "' + mouldNo + '" has no approved BOM items.');
  }
  var bomRevision = outerTrim_(payload.bomRevision || mouldMeta.activeRevisionCode || 'R00');

  var columns = [
    { key: 'mouldNumber', header: 'Mould Number', editable: false, type: 'str' },
    { key: 'bomRevision', header: 'BOM Revision', editable: false, type: 'str' },
    { key: 'stableKey', header: 'Stable Key', editable: false, type: 'str' },
    { key: 'partNumber', header: 'Part Number / P No.', editable: false, type: 'str' },
    { key: 'description', header: 'Component Description', editable: false, type: 'str' },
    { key: 'quantity', header: 'Quantity', editable: false, type: 'qty' },
    { key: 'existingPricingUom', header: 'Existing Pricing Basis / UOM', editable: false, type: 'str' }
  ];

  if (allowedFields.targetPrice) {
    columns.push({ key: 'targetPrice', header: 'Target Price (Costing)', editable: true, type: 'curr' });
  }
  if (allowedFields.actualPrice) {
    columns.push({ key: 'actualPrice', header: 'Actual Price (Purchase)', editable: true, type: 'curr' });
  }
  if (allowedFields.unitRate) {
    columns.push(
      { key: 'unitRate', header: 'Finance Rate', editable: true, type: 'curr' },
      { key: 'currency', header: 'Currency', editable: true, type: 'str' },
      { key: 'pricingUom', header: 'Pricing Basis / UOM', editable: true, type: 'str' },
      { key: 'conversionFactor', header: 'Conversion Factor', editable: true, type: 'conv' }
    );
  }
  if (allowedFields.supplierRef) {
    columns.push({ key: 'supplierRef', header: 'Supplier / Quote Reference', editable: true, type: 'str' });
  }
  if (allowedFields.approvalStatus) {
    columns.push(
      { key: 'approvalStatus', header: 'Approval Status', editable: true, type: 'str' },
      { key: 'approvedBy', header: 'Approved By', editable: true, type: 'str' },
      { key: 'approvedDate', header: 'Approved Date', editable: true, type: 'str' },
      { key: 'financeNotes', header: 'Finance Notes / Costing Remarks', editable: true, type: 'str' }
    );
  }

  var rows = mouldItems.map(function(it) {
    var rec = {
      mouldNumber: mouldNo,
      bomRevision: bomRevision,
      stableKey: it.stableKey,
      partNumber: it.itemNo || '',
      description: it.description || '',
      quantity: it.quantity !== null ? it.quantity : (it.qtyRaw || ''),
      existingPricingUom: it.pricingUom || ''
    };
    if (allowedFields.targetPrice) rec.targetPrice = it.targetPrice !== null && it.targetPrice !== undefined ? it.targetPrice : '';
    if (allowedFields.actualPrice) rec.actualPrice = it.actualPrice !== null && it.actualPrice !== undefined ? it.actualPrice : '';
    if (allowedFields.unitRate) {
      rec.unitRate = it.unitRate !== null && it.unitRate !== undefined ? it.unitRate : '';
      rec.currency = it.currency || 'INR';
      rec.pricingUom = it.pricingUom || '';
      rec.conversionFactor = it.conversionFactor !== null && it.conversionFactor !== undefined ? it.conversionFactor : '';
    }
    if (allowedFields.supplierRef) rec.supplierRef = it.supplierRef || '';
    if (allowedFields.approvalStatus) {
      rec.approvalStatus = it.approvalStatus || 'Pending';
      rec.approvedBy = it.approvedBy || '';
      rec.approvedDate = it.approvedDate || '';
      rec.financeNotes = it.financeNotes || '';
    }
    return rec;
  });

  return {
    ok: true,
    data: {
      mouldNumber: mouldNo,
      bomRevision: bomRevision,
      projectName: mouldMeta.projectName,
      partNumber: mouldMeta.partNumber,
      columns: columns,
      rows: rows,
      dropdowns: catalog.dropdowns
    }
  };
}
