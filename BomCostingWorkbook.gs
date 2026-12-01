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
 *      - BOM_SOURCE_PDF_ID defaults to '1dafp9ODpcaTljvK-F8fkRL7Ac3RosfQt'.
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
  REVIEW_NOTE_PREFIX: '[BOM Review] ',
  DEFAULT_SOURCE_PDF_ID: '1dafp9ODpcaTljvK-F8fkRL7Ac3RosfQt',
  DEFAULT_WORKBOOK_ID: '',
  DEFAULT_WORKBOOK_TITLE: 'BOM Costing & Finance Control Workbook',
  EXPECTED_PDF_PAGES: 8,
  OCR_LANGUAGE: 'en',
  EDITABLE_BLANK_ROWS: 25,
  VALIDATION_LIST_MAX_ROWS: 500,
  LOCK_TIMEOUT_MS: 15000,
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

function setupBomCostingWorkbook(options) {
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
    recalculateBomFinanceSummary(ss);
    setupBomDropdownValidations(ss, sheets.validationLists, sheets.bomItems);
    formatBomCostingWorkbook(ss);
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
    return bomError_('SETUP_FAILED', err.message);
  } finally {
    try {
      lock.releaseLock();
    } catch (e) {}
  }
}

function configureBomSourceProperties(pdfFileId, workbookId, sessionToken) {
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
    return bomError_('CONFIGURATION_FAILED', err.message);
  }
}

/**
 * Runs the full BOM PDF import, verifies completion checks (all 8 pages,
 * column mapping, Validation Lists populated from verified BOM rows, and no
 * metadata leaks), and exports a fresh .xlsx only after all checks pass.
 */
function runFullBomImportAndExport(pdfFileId, options) {
  options = options || {};
  var importRes = importScannedBomPdfToWorkbook(pdfFileId, options);
  if (!importRes || !importRes.ok) {
    return importRes;
  }

  var completionRes = verifyBomWorkbookCompletion({
    spreadsheetId: importRes.data.spreadsheetId,
    expectedPages: Number(options.expectedPages) || BOM_COSTING_CONFIG.EXPECTED_PDF_PAGES,
    sessionToken: options.sessionToken
  });
  if (!completionRes || !completionRes.ok || !completionRes.data || !completionRes.data.ok) {
    var errMsg = (completionRes && completionRes.error && completionRes.error.message) ||
      (completionRes && completionRes.data && completionRes.data.errors && completionRes.data.errors.join(' | ')) ||
      'Completion checks failed.';
    return bomError_(
      'COMPLETION_CHECK_FAILED',
      'BOM import wrote workbook (' + importRes.data.spreadsheetUrl + '), but Excel (.xlsx) export was blocked because completion checks failed: ' + errMsg
    );
  }

  var exportRes = exportBomCostingWorkbookToExcel({
    spreadsheetId: importRes.data.spreadsheetId,
    targetFolderId: options.targetFolderId,
    exportFileName: options.exportFileName,
    sessionToken: options.sessionToken
  });

  if (!exportRes || !exportRes.ok) {
    return bomError_(
      'EXPORT_AFTER_IMPORT_FAILED',
      'BOM import and completion checks succeeded (' + importRes.data.spreadsheetUrl + '), but Excel export failed: ' +
      ((exportRes && exportRes.error && exportRes.error.message) || 'Unknown error')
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
 * in memory BEFORE touching BOM Items, preserves Finance-entered fields on
 * re-import, updates Validation Lists (via verified BOM rows), Finance Summary,
 * formatting, protections, completion checks, and Import Log.
 */
function importScannedBomPdfToWorkbook(pdfFileId, options) {
  options = options || {};
  var authResult = enforceBomFinanceAccess_(options.sessionToken);
  if (!authResult.ok) return authResult;
  var actorEmail = authResult.user.email;

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(BOM_COSTING_CONFIG.LOCK_TIMEOUT_MS)) {
    return bomError_('LOCK_TIMEOUT', 'Another BOM import is already in progress. Please retry shortly.');
  }

  var ss = null;
  var sheets = null;
  var runId = 'BOM-IMP-' + Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Kolkata', 'yyyyMMdd-HHmmss') + '-' + Utilities.getUuid().slice(0, 6);
  var importIso = new Date().toISOString();
  var resolvedPdfId = resolveSourcePdfFileId_(pdfFileId);
  var pdfMeta = null;

  try {
    pdfMeta = validateDrivePdfFile_(resolvedPdfId);
    ss = resolveOrCreateBomSpreadsheet_(options, true);
    sheets = ensureAllBomSheetsExist_(ss);

    var expectedPages = Number(options.expectedPages) || BOM_COSTING_CONFIG.EXPECTED_PDF_PAGES;
    var ocrDocPayload = extractScannedPdfViaDriveOcr_(pdfMeta.id, options.ocrLanguage || BOM_COSTING_CONFIG.OCR_LANGUAGE);
    var parsed = parseScannedBomDocument_(ocrDocPayload, {
      expectedPages: expectedPages
    });

    if (!parsed.records || parsed.records.length === 0) {
      throw new Error('OCR completed but no recognizable BOM rows or headings could be parsed from the PDF. Existing workbook rows were NOT modified.');
    }

    // Safe staging gate BEFORE modifying existing BOM Items / Validation Lists
    var validationCheck = validateParsedBomRecords_(parsed);
    if (!validationCheck.ok) {
      throw new Error(validationCheck.message + ' Existing BOM Items rows were NOT modified.');
    }

    var mergeResult = mergeBomRowsIntoSheet_(sheets.bomItems, parsed, importIso);

    ensureEditableBlankRows_(sheets.bomItems, BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS);
    applyBomItemFormulaTemplates_(sheets.bomItems);

    var postMergeAnalysis = extractBomSheetAnalysis_(sheets.bomItems);
    var seedSummary = seedAndMergeValidationLists_(sheets.validationLists, parsed.records, sheets.bomItems, postMergeAnalysis);

    recalculateBomFinanceSummary(ss);
    setupBomDropdownValidations(ss, sheets.validationLists, sheets.bomItems, postMergeAnalysis, seedSummary.lists);
    formatBomCostingWorkbook(ss);
    SpreadsheetApp.flush();

    var dropdownVerification = verifyBomValidationListsAndDropdowns(ss, seedSummary.financeConfirmed, postMergeAnalysis);
    var completionCheck = evaluateBomWorkbookCompletion_(ss, expectedPages, postMergeAnalysis, dropdownVerification);

    var logStatus = (mergeResult.rowsRequiringReview > 0 || parsed.warnings.length > 0)
      ? 'COMPLETED_WITH_REVIEW'
      : 'COMPLETED';
    if (!completionCheck.ok) {
      logStatus = 'COMPLETED_WITH_WARNINGS';
    }

    var combinedErrors = parsed.warnings.concat(completionCheck.errors || []);

    recordBomImportLog(ss, {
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

    Logger.log('BOM Import [' + runId + '] Status=' + logStatus +
      ' | Pages=' + parsed.pagesProcessed +
      ' | Items=' + mergeResult.itemRows +
      ' | Headings=' + mergeResult.sectionHeadingsPreserved +
      ' | Review=' + mergeResult.rowsRequiringReview +
      ' | Breakdown=' + parsed.pageBreakdownText +
      ' | MaterialsCount=' + (seedSummary.lists.Materials || []).length +
      ' | CompletionOk=' + completionCheck.ok +
      ' | Sheet=' + ss.getUrl());

    logRepresentativeSamplesByPage_(completionCheck.representativeSamplesByPage);

    return {
      ok: true,
      data: {
        runId: runId,
        status: logStatus,
        spreadsheetId: ss.getId(),
        spreadsheetUrl: ss.getUrl(),
        pdfFileId: pdfMeta.id,
        pdfName: pdfMeta.name,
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
          remarks: (seedSummary.lists.Remarks || []).length
        },
        completionCheck: completionCheck,
        warnings: combinedErrors
      }
    };
  } catch (err) {
    Logger.log('BomCostingWorkbook: importScannedBomPdfToWorkbook failed: ' + err.message);
    if (ss && sheets && sheets.importLog) {
      try {
        recordBomImportLog(ss, {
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
          errors: err.message,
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
    return bomError_('BOM_IMPORT_FAILED', err.message);
  } finally {
    try {
      lock.releaseLock();
    } catch (e) {}
  }
}

// ─── 2. Drive PDF Validation & OCR Extraction ───────────────────────────────

function resolveSourcePdfFileId_(explicitPdfId) {
  if (explicitPdfId && typeof explicitPdfId === 'string' && explicitPdfId.trim().length > 0) {
    return explicitPdfId.trim();
  }
  var propVal = '';
  try {
    propVal = PropertiesService.getScriptProperties().getProperty(BOM_COSTING_CONFIG.PROP_SOURCE_PDF_ID) || '';
  } catch (e) {}
  if (propVal && propVal.trim().length > 0) {
    return propVal.trim();
  }
  return (BOM_COSTING_CONFIG.DEFAULT_SOURCE_PDF_ID || '').trim();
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
    pd.continuationMerges += pageResult.diag.continuationMerges;
    pd.headings += pageResult.diag.headings;
    pd.unalignedFragments += pageResult.diag.unalignedFragments;
    pd.shiftedFieldSuspects += pageResult.diag.shiftedFieldSuspects;
    pd.metadataLeakCount += pageResult.diag.metadataLeakCount;
    pd.sampleRawLines = pd.sampleRawLines.concat(pageResult.diag.sampleRawLines).slice(0, 6);
    pd.sampleFailedRows = pd.sampleFailedRows.concat(pageResult.diag.sampleFailedRows).slice(0, 6);
  }

  var occurrenceCounter = {};
  var records = [];
  var pageCounts = {};
  var maxPageSeen = 1;

  for (var e = 0; e < rawEvents.length; e++) {
    var ev = rawEvents[e];
    var p = ev.page || 1;
    if (p > maxPageSeen) maxPageSeen = p;
    if (!pageCounts[p]) pageCounts[p] = { items: 0, headings: 0, review: 0 };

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
      var rowStatus = evaluateBomRowOcrStatus_(ev, header.isUncertain);
      if (rowStatus === BOM_COSTING_CONFIG.OCR_STATUS.REVIEW_REQUIRED || rowStatus === BOM_COSTING_CONFIG.OCR_STATUS.UNCERTAIN_HEADER) {
        pageCounts[p].review++;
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
    breakdownParts.push('P' + pgNum + ':' + pageCounts[pgNum].items + 'i/' + pageCounts[pgNum].headings + 'h');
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

function buildNormalizedOcrStream_(elements) {
  var stream = [];

  for (var i = 0; i < elements.length; i++) {
    var el = elements[i];
    if (el.kind === 'PAGE_BREAK') {
      stream.push({ kind: 'PAGE_BREAK' });
      continue;
    }

    if (el.kind === 'LINE') {
      var lineText = normalizeLineVerbatim_(el.text);
      if (!lineText) continue;
      stream.push({
        kind: 'LINE',
        text: lineText,
        isBold: !!el.isBold,
        alignment: el.alignment || ''
      });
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
          // Emit each cell line separately if multi-line box, or single space-joined if 2 header label/value cells
          if (rawCells.length === 2 && rowJoinedLines.length <= 2 && rawCells.every(function(c) { return String(c || '').indexOf('\n') === -1; })) {
            stream.push({
              kind: 'LINE',
              text: rowJoinedLines.join('\t'),
              isBold: !!rows[f].isBold,
              alignment: ''
            });
          } else {
            for (var rl = 0; rl < rowJoinedLines.length; rl++) {
              stream.push({
                kind: 'LINE',
                text: rowJoinedLines[rl],
                isBold: !!rows[f].isBold,
                alignment: ''
              });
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
  if (/\bPART\s*NAME\b/i.test(flat) && /\bPART\s*(?:NO|NUMBER)\b/i.test(flat)) return true;
  return false;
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
    var marker = detectExplicitPageMarker_(flat);
    var isColHeader = (tok.kind === 'TABLE_ROW' && !!detectBomColumnMapping_(tok.cells, tok.cellMetas)) ||
      (tok.kind === 'LINE' && !!detectBomColumnMapping_(splitTextLineIntoColumns_(tok.text), null));
    var isFooter = isPageFooterBoilerplateText_(flat, null);

    // Split when OCR omits PAGE_BREAK between pages:
    // 1. A new title block appears after BOM content or footer (never split inside the same title block)
    var isBillOfMatHeader = /\bBILL\s+[O0]F\s+MATERIAL[S]?\b/i.test(flat);
    if ((isTitleStart && (current.sawBomTableOrItems || current.sawFooter)) ||
        (isBillOfMatHeader && current.sawTitleBlock && current.tokens.length >= 3)) {
      pushCurrentIfNonEmpty();
    } else if (current.sawFooter && isColHeader && current.sawBomTableOrItems) {
      pushCurrentIfNonEmpty();
    } else if (marker && marker.page !== current.explicitPage && current.explicitPage !== null && current.sawBomTableOrItems) {
      // Check if previous 1-4 tokens in current belong to this new page's title block header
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

    current.tokens.push(tok);

    if (isTitleStart) current.sawTitleBlock = true;
    if (marker && (!marker.totalPages || marker.totalPages === expectedPages || marker.totalPages >= 2)) {
      current.explicitPage = marker.page;
    }
    if (isFooter) current.sawFooter = true;
    if (isColHeader) current.sawBomTableOrItems = true;
    if (tok.kind === 'TABLE_ROW' && !isTitleStart && !isFooter && !isColHeader && !isPageTitleBoilerplateText_(flat, null)) {
      var ne = (tok.cells || []).filter(function(c) { return c.length > 0; });
      if (ne.length >= 2) current.sawBomTableOrItems = true;
    }
  }

  pushCurrentIfNonEmpty();

  // Merge tiny pre-title orphan edge-bleed segments into the following page segment
  var cleaned = [];
  for (var s = 0; s < segments.length; s++) {
    var seg = segments[s];
    if (!seg.sawBomTableOrItems && !seg.sawTitleBlock && seg.tokens.length <= 4 && s + 1 < segments.length) {
      continue; // Discard tiny bleed fragments like "E NO. 8" before Page 3/7 header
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

  // Pass 2: inspect LINE tokens in header window
  for (var li = 0; li < Math.min(tokens.length, 24); li++) {
    if (tokens[li].kind !== 'LINE') continue;
    var line = normalizeLineVerbatim_(tokens[li].text);
    if (!line) continue;
    setPageFromMarker(detectExplicitPageMarker_(line));

    var nextLine = (li + 1 < tokens.length && tokens[li + 1].kind === 'LINE') ? normalizeLineVerbatim_(tokens[li + 1].text) : '';

    if (!productName) {
      var pm = line.match(/(?:PRODUCT|PROJECT|COMPONENT|PART\s*NAME|MOULD\s*NAME)\s*[:|-]?\s*([^\|\t]+?)(?:\s{2,}|\||$)/i);
      if (pm && pm[1] && !isBomHeaderLabel_(pm[1])) {
        productName = pm[1].trim();
      } else if (/^(?:PART\s*NAME|PRODUCT|PROJECT)$/i.test(line) && nextLine && !isBomHeaderLabel_(nextLine)) {
        productName = nextLine;
      }
    }
    if (!partNumber) {
      var pnm = line.match(/(?:PART\s*(?:NO|NUMBER|#)|PT\.?\s*NO|DRG\.?\s*NO)\s*[:|.-]?\s*([A-Z0-9][A-Z0-9\-\/._]*)/i);
      if (pnm && pnm[1] && !isBomHeaderLabel_(pnm[1])) {
        partNumber = pnm[1].trim();
      } else if (/^(?:PART\s*NUMBER|PART\s*NO\.?)$/i.test(line) && nextLine && !isBomHeaderLabel_(nextLine)) {
        partNumber = nextLine;
      }
    }
    if (!jobNumber) {
      var jbm = line.match(/(?:JOB\.?\s*(?:NO|NUMBER|#)|W\.?O\.?\s*NO)\s*[:|.-]?\s*([A-Z0-9][A-Z0-9\-\/._]*)/i);
      if (jbm && jbm[1] && !isBomHeaderLabel_(jbm[1])) {
        jobNumber = jbm[1].trim();
      } else if (/^JOB\.?\s*NO\.?$/i.test(line) && nextLine && /^\d{3,6}$/.test(nextLine)) {
        jobNumber = nextLine;
      }
    }
    if (/^PAGE\s*NO\.?$/i.test(line) && nextLine) {
      setPageFromMarker(detectExplicitPageMarker_(nextLine) || detectExplicitPageMarker_('PAGE NO. ' + nextLine));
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

  var diag = {
    tableItems: 0,
    tabularLineItems: 0,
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

  for (var i = 0; i < tokens.length; i++) {
    var token = tokens[i];
    var flat = getTokenFlatText_(token);
    if (!flat) continue;
    recordSampleLine(flat);

    if (token.kind === 'TABLE_ROW') {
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
        activeColMap = lineColMap;
        seenColHeaderOnPage = true;
        continue;
      }

      if (isLineBoilerplateOrHeaderValue_(lineText, docHeader, seenColHeaderOnPage)) {
        continue;
      }

      if (isLikelySectionHeading_(lineText, lineCols, token.isBold, token.alignment === 'CENTER')) {
        flushActiveTableItem();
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

      // Wrapped continuation of the immediately preceding structured item (not boilerplate, not heading, not standalone new ID)
      if (activeTableItem && activeTableItem.page === pageNum &&
          !isStandaloneBomItemId_(lineText) &&
          !isLikelyQtyToken_(lineText) &&
          lineText.length >= 2) {
        appendLineContinuationConservatively_(activeTableItem, lineText);
        diag.continuationMerges++;
        continue;
      }

      // Unaligned OCR fragment that cannot be grouped into table rows/columns without guessing
      diag.unalignedFragments++;
      if (diag.sampleFailedRows.length < 6) {
        diag.sampleFailedRows.push(lineText);
      }
    }
  }

  flushActiveTableItem();

  return {
    events: events,
    lastSection: currentSection,
    lastColMap: activeColMap,
    warnings: pageWarnings,
    diag: diag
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
  return /^(?:PRODUCT|PROJECT|COMPONENT|PART\s*NAME|MOULD\s*NAME|PART\s*NUMBER|PART\s*NO\.?|PT\.?\s*NO\.?|JOB\.?\s*NO\.?|JOB\s*NUMBER|PAGE\s*N[O0]\.?|REV(?:ISION)?(?:\s*\/\s*DATE)?|DATE|FILE\s*PATH|PREPARED\s*BY|CHECKED\s*BY|APPROVED\s*BY|NOTE:?|KTPL|BILL\s+[O0]F\s+MATERIAL[S]?|P\.?\s*NO\.?|ST\.?\s*NO\.?|STE\.?\s*NO\.?|DESCRIPTION|QTY|QUANTITY|FINISHED\s*SIZE|MATERIAL|CONDITION|REMARKS?)$/.test(s);
}

function isPageTitleBoilerplateText_(text, docHeader) {
  var s = String(text || '').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return true;
  var upper = s.toUpperCase();

  if (/^(?:KTPL|BILL\s+[O0]F\s+MATERIAL[S]?|REV(?:\s+00.*)?|DATE|PART\s*NAME|PART\s*NUMBER|JOB\.?\s*NO\.?|PAGE\s*N[O0]\.?|REV\s*00\s*01\s*02.*)$/.test(upper)) {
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
  if (/\bPART\s*NAME\b/.test(upper) && (/\bPART\s*(?:NO|NUMBER)\b/.test(upper) || /\bJOB\.?\s*NO\b/.test(upper))) {
    return true;
  }
  var marker = detectExplicitPageMarker_(s);
  if (marker) {
    var withoutMarker = s.replace(/\b(?:PAGE|PG)\s*(?:N[O0]\.?|NUMBER|#)?\s*[:#.-]?\s*[Il0-9]{1,2}(?:\s*(?:[O0]F|\/)\s*\d{1,2})?\b/ig, '')
      .replace(/\b\d{1,2}\s*[O0]F\s*\d{1,2}\b/ig, '')
      .replace(/[|:.\-\s]/g, '');
    if (withoutMarker.length === 0) return true;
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

  if (/(?:STRIKE\s*OUT\s*NOT\s*APPLICAP?LE\s*PARTS?|DIN\/STR\/F\/\d+|EFF\s*DATE\s*:|ISSUE\s*NO\.?\s*:|REV\.?\s*NO\.?\s*:)/.test(upper)) {
    return true;
  }
  if (/^(?:NOTE:?|M1\s*>>.*|>>\s*STRIKE\s*OUT.*)$/.test(upper)) {
    return true;
  }
  if (/^(?:PREPARED\s*BY|CHECKED\s*BY|APPROVED\s*BY|FILE\s*PATH)$/.test(upper) ||
      (/\bPREPARED\s*BY\b/.test(upper) && /\bCHECKED\s*BY\b/.test(upper))) {
    return true;
  }
  if (/^(?:NANTHAGOPAL\s*T|THIRUNAVUKKARASU\s*N|SYS\.?\s*\d{1,4})$/.test(upper) ||
      (/\bNANTHAGOPAL\b/.test(upper) && /\bTHIRUNAVUKKARASU\b/.test(upper))) {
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
  return /^(?:P\s*20|H\s*13|H13|NAK\s*80|S45C|C[-\s]?45|EN[-\s]?(?:8|9|19|24|31|36|353)|MS|M\.?S\.?|PB|SS\s*\d*|OHNS|D2|D3|M2|SKD\s*11|SKD\s*61|2311|2738|2344|1\.2311|1\.2738|1\.2344|SHEET\s*METAL|MISUMI|KTPL|LEGRIS|OMRON|HARTING|YUDO|BRASS|COPPER|ALUMINIUM|ALUMINUM|NYLON|DELRIN|POM|PP|ABS|PU|POLYURETHANE|SPRING\s*STEEL|TOOL\s*STEEL|ALLOY\s*STEEL|CAST\s*IRON|CI|STD\.?)$/i.test(s);
}

function isLikelyCondition_(text) {
  var s = String(text || '').trim().toUpperCase();
  if (!s) return false;
  return /^(?:EFFICIENT|WITHOUT\s*STOCK|HARDENED|HT|H\.?T\.?|C-?HRD.*|HRC.*|\d{2}\s*[-–]\s*\d{2}\s*HRC|NITRIDED|ANNEALED|ANLD|NORMALIZED|TEMPERED|CARBURIZED|CASE\s*HARDENED|GROUND|GRINDING|BLACKENED|BLACK\s*OD|PLATED|CHROME|SOFT|STD\.?|STANDARD|AS\s*SUPPLIED|STRESS\s*RELIEVED|TOUGHENED|PRE[-\s]*HARDENED|COOLING\s*DIA\s*\d+\s*MM|BAFFLE\s*DIA\s*\d+\s*MM|DINDERL\s*MOUNTING|\d+\s*PIN\s*MALE)$/i.test(s);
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
  var m = s.match(/^([A-Z]{1,3}[-\s]?\d{1,4}|\d{1,3}(?:\.\d{1,3})?[A-Z]?)\s+([A-Z].{2,})$/i);
  if (!m) return null;
  if (isLikelyDimension_(m[1] + ' ' + m[2])) return null;
  if (/^(?:PAGE|PG|REV|JOB|PART|NO|OF|SYS)$/i.test(m[1])) return null;
  return { itemNo: m[1].trim(), rest: m[2].trim() };
}

function matchesKnownBomSectionPattern_(s) {
  if (!s) return false;
  if (/^(?:SECTION|SUB[\s-]*ASSEMBLY|ASSEMBLY|GROUP|PART\s*[A-Z0-9])\b/i.test(s)) {
    return true;
  }
  return /^(?:MOULD\s*BASE|MOLD\s*BASE|CORE\s*(?:AND|&)\s*CAVITY\s*BLOCK|STD\s*PARTS|STANDARD\s*PARTS|ACCESSORIES|GATE\s*INSERT(?:\s*#?\d+)?|BLOCK\s*EJECTOR(?:\s*#?\d+)?|LIFTER\s*(?:&\s*LIFTER\s*ACCESSORIES)?|LIFTER\s*#\s*\d+|SLIDER\s*(?:&\s*SLIDER\s*ACCESSORIES)?|SLIDER\s*#\s*\d+|LIFTERS?\s*SCREWS?|SLIDER\s*SCREWS?|BLOCK\s*EJECTOR\s*SCREWS?|SLIDER\s*DOWELS?|SCREWS?|DOWELS?|EJECTOR\s*PINS?|COOLING\s*ACCESSORIES|CAVITY\s*COOLING|CORE\s*COOLING|LIMIT\s*SWITCH|HRS|SPARE\s*BOM|UPPER\s*HALF|LOWER\s*HALF|FIXED\s*HALF|MOVING\s*HALF|EJECTION\s*SYSTEM|EJECTOR\s*ASSEMBLY|HOT\s*RUNNER)$/i.test(s);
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
  if (isBomHeaderLabel_(desc) || isBomHeaderLabel_(no)) return true;
  if (isPageTitleBoilerplateText_(desc, docHeader) || isPageFooterBoilerplateText_(desc, docHeader)) return true;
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
  if (/[?\uFFFD]/.test(s)) {
    return { clear: false, value: '', reason: 'OCR uncertainty marker (?) in finished size: "' + s + '"' };
  }
  if (/^(?:X|×|L|M|[ØφΦ])$/i.test(s) || /(?:^|\s)[Xx×*]\s*$/.test(s) || /^\s*[Xx×*]\s*/.test(s)) {
    return { clear: false, value: '', reason: 'Incomplete or truncated finished-size expression: "' + s + '"' };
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
  if (isLikelyCondition_(s) && !/^\d+\s+MALE\s+PIN$/i.test(s)) {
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
      if (rec.ocrStatus === BOM_COSTING_CONFIG.OCR_STATUS.VERIFIED && rec.material) {
        verifiedMaterialCount++;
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

  // Check per-page OCR table structure diagnostics
  var diags = parsed.pageDiagnostics || {};
  var affectedPages = [];
  for (var pKey in diags) {
    if (!diags.hasOwnProperty(pKey)) continue;
    var pd = diags[pKey];
    var structuredTotal = pd.tableItems + pd.tabularLineItems;
    if (pd.unalignedFragments >= 3 && (structuredTotal === 0 || pd.unalignedFragments > structuredTotal)) {
      affectedPages.push(
        'Page ' + pd.page + ' (structured=' + structuredTotal +
        ', unalignedFragments=' + pd.unalignedFragments +
        ', samples=' + JSON.stringify(pd.sampleFailedRows.slice(0, 3)) + ')'
      );
    }
    if (pd.shiftedFieldSuspects > 0 && pd.shiftedFieldSuspects >= Math.ceil(Math.max(1, structuredTotal) * 0.25)) {
      affectedPages.push(
        'Page ' + pd.page + ' (shiftedColumnSuspects=' + pd.shiftedFieldSuspects +
        '/' + structuredTotal + ', samples=' + JSON.stringify(pd.sampleFailedRows.slice(0, 3)) + ')'
      );
    }
  }
  if (affectedPages.length > 0) {
    stagingErrors.push('OCR did not reliably preserve table structure on: ' + affectedPages.join('; '));
  }

  if (itemCount > 0 && verifiedMaterialCount === 0) {
    stagingErrors.push('Zero verified BOM rows have a populated Material value across ' + itemCount + ' items; aborting to prevent an empty Materials list from column misalignment.');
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
  if (typeof val === 'number') return val;
  var s = String(val === null || val === undefined ? '' : val);
  if (s.charAt(0) === '=') {
    return "'" + s;
  }
  return s;
}

// ─── 4. Workbook & Sheet Management (Idempotent Re-Import) ──────────────────

function resolveOrCreateBomSpreadsheet_(options, createIfMissing) {
  options = options || {};
  var props = PropertiesService.getScriptProperties();
  var targetId = '';

  if (options.spreadsheetId && typeof options.spreadsheetId === 'string' && options.spreadsheetId.trim().length > 0) {
    targetId = options.spreadsheetId.trim();
  } else {
    var propId = props.getProperty(BOM_COSTING_CONFIG.PROP_WORKBOOK_ID);
    if (propId && propId.trim().length > 0) {
      targetId = propId.trim();
    } else if (BOM_COSTING_CONFIG.DEFAULT_WORKBOOK_ID && BOM_COSTING_CONFIG.DEFAULT_WORKBOOK_ID.trim().length > 0) {
      targetId = BOM_COSTING_CONFIG.DEFAULT_WORKBOOK_ID.trim();
    }
  }

  if (targetId) {
    validateDriveFileIdFormat_(targetId, 'Spreadsheet ID');
    var existing = SpreadsheetApp.openById(targetId);
    if (!existing) {
      throw new Error('Could not open BOM costing spreadsheet ID "' + targetId + '".');
    }
    props.setProperty(BOM_COSTING_CONFIG.PROP_WORKBOOK_ID, existing.getId());
    return existing;
  }

  if (!createIfMissing) {
    throw new Error('BOM costing spreadsheet ID is not configured. Run setupBomCostingWorkbook() first.');
  }

  var title = (options.title && String(options.title).trim()) || BOM_COSTING_CONFIG.DEFAULT_WORKBOOK_TITLE;
  var created = SpreadsheetApp.create(title);
  props.setProperty(BOM_COSTING_CONFIG.PROP_WORKBOOK_ID, created.getId());
  return created;
}

function ensureAllBomSheetsExist_(ss) {
  var bomItems = ensureSheetWithHeaders_(ss, BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS, BOM_ITEM_HEADERS, false);
  var financeSummary = ensureSheetWithHeaders_(ss, BOM_COSTING_CONFIG.SHEETS.FINANCE_SUMMARY, FINANCE_SUMMARY_HEADERS, false);
  var validationLists = ensureSheetWithHeaders_(ss, BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS, VALIDATION_LIST_HEADERS, true);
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
        sheet.getRange(1, 1, 1, expectedHeaders.length).setValues([expectedHeaders]);
      }
      return sheet;
    }
  }

  var matches = existingHeaders.length === expectedHeaders.length;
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
    currency: findCol(['Currency'], 'Currency'),
    pricingUom: findCol(['Pricing Basis / UOM'], 'Pricing Basis / UOM'),
    approvalStatus: findCol(['Approval Status'], 'Approval Status'),
    ocrStatus: findCol(['OCR Review Status', 'OCR Confidence / Review Status'], 'OCR Review Status'),
    unitRate: findCol(['Finance Unit Rate'], null),
    conversionFactor: findCol(['Conversion Factor (UOM per BOM Qty)'], null),
    committedAmount: findCol(['Committed Amount'], null),
    actualSpend: findCol(['Actual Spend'], null)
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

function setupBomDropdownValidations(spreadsheet, validationSheet, bomSheet, precomputedBomAnalysis, precomputedListsMap) {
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
      .setAllowInvalid(false)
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
            .requireNumberGreaterThan(0)
            .setAllowInvalid(false)
            .setHelpText('Finance must enter a positive authoritative approved budget.')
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
function repairBomValidationListsAndDropdowns(options) {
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
    var dropdownStatus = setupBomDropdownValidations(ss, vSheet, bSheet, bomAnalysis, seedSummary.lists);
    SpreadsheetApp.flush();
    logPhase('Phase 4: ApplyDropdownValidations', 'END', p4Start, 'targetEndRow=' + Math.max(bomAnalysis.activeEndRow + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS, 1 + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS));

    var p5Start = new Date().getTime();
    logPhase('Phase 5: VerifyListsAndDropdowns', 'START', p5Start);
    var verification = verifyBomValidationListsAndDropdowns(ss, seedSummary.financeConfirmed, bomAnalysis);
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

function refreshBomDropdownValidations(options) {
  return repairBomValidationListsAndDropdowns(options);
}

/**
 * Efficiently verifies Validation Lists and BOM Items dropdowns using one batch
 * read of Validation Lists and boundary-row validation checks (row 2, last active
 * BOM row, and last editable append row) instead of scanning all sheet rows cell-by-cell.
 */
function verifyBomValidationListsAndDropdowns(spreadsheet, expectedFinanceConfirmedMap, precomputedBomAnalysis) {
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
  var futureStartRow = Math.max(2, (activeEndRow || 1) + 1);
  var futureEndRow = Math.max(futureStartRow, targetEndRow || (futureStartRow + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS - 1));
  if (bSheet.getMaxRows() < futureEndRow) {
    bSheet.insertRowsAfter(bSheet.getMaxRows(), futureEndRow - bSheet.getMaxRows());
  }
  var futureCount = futureEndRow - futureStartRow + 1;
  var futureRange = bSheet.getRange(futureStartRow, bomFinishedSizeCol, futureCount, 1);
  futureRange.setNumberFormat('@');

  if (!optionCount || optionCount <= 0) {
    futureRange.clearDataValidations();
    return {
      status: 'NO_VERIFIED_OPTIONS',
      activeOptionCount: 0,
      sourceRangeA1: null,
      bomRangeA1: futureRange.getA1Notation(),
      message: 'No verified finished sizes available; future-entry dropdown cleared to avoid blank options.'
    };
  }

  var srcRange = vSheet.getRange(2, valColIdx, optionCount, 1);
  var rule = SpreadsheetApp.newDataValidation()
    .requireValueInRange(srcRange, true)
    .setAllowInvalid(false)
    .build();
  futureRange.setDataValidation(rule);

  return {
    status: 'ACTIVE',
    activeOptionCount: optionCount,
    sourceRangeA1: srcRange.getA1Notation(),
    bomRangeA1: futureRange.getA1Notation()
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
  var sampleRows = [futureStartRow];
  if (futureEndRow > futureStartRow) sampleRows.push(futureEndRow);

  var ruleMatches = true;
  var verifiedRangeA1 = null;
  var dropdownMode = itemCount === 0 ? 'NO_VERIFIED_OPTIONS' : 'ACTIVE_EXACT_RANGE';

  for (var s = 0; s < sampleRows.length; s++) {
    var rowNum = sampleRows[s];
    var rule = bSheet.getRange(rowNum, bomFinishedSizeCol).getDataValidation();
    if (itemCount === 0) {
      if (rule !== null) {
        ruleMatches = false;
        errors.push('Finished Size future-entry row ' + rowNum + ' retains a residual dropdown despite 0 verified options.');
        break;
      }
    } else {
      if (!rule) {
        ruleMatches = false;
        errors.push('Finished Size future-entry dropdown missing at BOM Items row ' + rowNum + '.');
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
          'Finished Size dropdown at future-entry row ' + rowNum + ' points to ' +
          (targetRange ? targetRange.getA1Notation() : 'none') +
          ' instead of exact populated rows 2..' + expectedEndRow + ' of Finished Size Options.'
        );
        break;
      }
      if (rule.getAllowInvalid() !== false || showDropdown !== true) {
        ruleMatches = false;
        errors.push('Finished Size dropdown at row ' + rowNum + ' must enforce allowInvalid=false and showDropdown=true.');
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
 * Isolated BOM Finished Size repair entry point.
 *
 * Reads all 8 pages of the supplied PDF via Drive OCR into memory/staging first,
 * verifies page coverage (1..8) and (page, itemNo, description) mapping, updates
 * ONLY Finished Size (As Printed) and Split Dimensions (Clear Only) for safely
 * matched BOM Items (marking unclear sizes blank + REVIEW_REQUIRED), writes
 * Validation Lists -> "Finished Size Options" strictly from verified PDF rows,
 * and applies the dropdown to future Finance entries.
 *
 * Never modifies Materials, Conditions, Remarks, Finance rates, approvals,
 * notes, formulas, budgets, Import Log, or Nivetha's alert code/triggers.
 */
function repairBomFinishedSizesFromPdf(pdfFileId, options) {
  options = options || {};
  var authResult = enforceBomFinanceAccess_(options.sessionToken);
  if (!authResult.ok) return authResult;

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(BOM_COSTING_CONFIG.LOCK_TIMEOUT_MS)) {
    return bomError_('LOCK_TIMEOUT', 'Another BOM workbook operation is currently running. Please retry.');
  }

  var overallStartMs = new Date().getTime();
  function logFsPhase(phase, status, t0, extra) {
    var now = new Date();
    Logger.log('[BOM Finished Size Repair] ' + phase + ' | ' + status + ' | at=' + now.toISOString() +
      ' | elapsedMs=' + (now.getTime() - t0) + (extra ? (' | ' + extra) : ''));
  }

  try {
    var p1Start = new Date().getTime();
    logFsPhase('Phase 1: ResolvePdfAndWorkbook', 'START', p1Start);
    var resolvedPdfId = resolveSourcePdfFileId_(pdfFileId);
    var pdfMeta = validateDrivePdfFile_(resolvedPdfId);
    var ss = resolveOrCreateBomSpreadsheet_(options, false);
    var bSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
    var vSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS);
    if (!bSheet || !vSheet) {
      return bomError_('WORKBOOK_INCOMPLETE', 'Required "BOM Items" or "Validation Lists" sheet is missing.');
    }
    var expectedPages = Number(options.expectedPages) || BOM_COSTING_CONFIG.EXPECTED_PDF_PAGES;
    logFsPhase('Phase 1: ResolvePdfAndWorkbook', 'END', p1Start, 'pdf=' + pdfMeta.name + ', workbookId=' + ss.getId());

    // Phase 2: OCR & stage 8-page PDF in memory before making any spreadsheet edits
    var p2Start = new Date().getTime();
    logFsPhase('Phase 2: OcrAndStage8Pages', 'START', p2Start);
    var ocrPayload = extractScannedPdfViaDriveOcr_(pdfMeta.id, options.ocrLanguage || BOM_COSTING_CONFIG.OCR_LANGUAGE);
    var parsed = parseScannedBomDocument_(ocrPayload, { expectedPages: expectedPages });
    var stagingCheck = validateParsedBomRecords_(parsed);
    if (!stagingCheck.ok) {
      return bomError_('FINISHED_SIZE_STAGING_FAILED', stagingCheck.message + ' Existing workbook finished sizes were NOT modified.');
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

    logFsPhase('Phase 2: OcrAndStage8Pages', 'END', p2Start,
      'pages=' + parsed.pagesProcessed +
      ', stagedItems=' + stagedItems.length +
      ', verifiedUniqueSizes=' + verifiedSizeList.length +
      ', unclearPdfItems=' + unclearPdfItems.length +
      ', breakdown=' + parsed.pageBreakdownText);

    // Phase 3: Conservatively match staged PDF rows against existing BOM Items (never overwrite ambiguous rows)
    var p3Start = new Date().getTime();
    logFsPhase('Phase 3: MatchAndUpdateFinishedSizes', 'START', p3Start);

    var bLastRow = bSheet.getLastRow();
    var bLastCol = bSheet.getLastColumn();
    var bHeaderRow = bSheet.getRange(1, 1, 1, bLastCol).getValues()[0];
    var bomCols = getBomItemsColumnIndexMapFromRow_(bHeaderRow);
    if (!bomCols.finishedSize) {
      return bomError_('MISSING_FINISHED_SIZE_HEADER', 'Column "Finished Size (As Printed)" not found in BOM Items.');
    }

    var sheetScanRows = Math.max(0, bLastRow - 1);
    var sheetValues = sheetScanRows > 0 ? bSheet.getRange(2, 1, sheetScanRows, bLastCol).getValues() : [];

    // Count (itemNo, desc) occurrences on existing sheet to ensure secondary matching is strictly 1-to-1
    var sheetItemDescCount = {};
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

      if (sRowType === BOM_COSTING_CONFIG.ROW_TYPE.BOM_ITEM && sItemNo && sDesc) {
        var sigS = normalizeKeySegment_(sItemNo) + '|' + normalizeKeySegment_(sDesc);
        sheetItemDescCount[sigS] = (sheetItemDescCount[sigS] || 0) + 1;
      }
    }

    var usedSheetDataCount = Math.max(0, activeEndRow - 1);
    var outFinishedSizeCol = [];
    var outSplitDimCol = [];
    var outOcrStatusCol = [];
    var matchedUpdatedCount = 0;
    var blankedUnclearCount = 0;
    var skippedAmbiguousOrUnmatched = [];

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

      // Secondary strictly unique 1-to-1 match on (ItemNo + Description) if broken import had wrong page number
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

      // Safely matched: update ONLY Finished Size (As Printed), Split Dimensions (Clear Only), and review flag if unclear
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

    logFsPhase('Phase 3: MatchAndUpdateFinishedSizes', 'END', p3Start,
      'matchedUpdated=' + matchedUpdatedCount +
      ', blankedUnclear=' + blankedUnclearCount +
      ', skippedUnmatched=' + skippedAmbiguousOrUnmatched.length);

    // Phase 4: Populate Validation Lists -> Finished Size Options (ONLY) and apply future-entry dropdown
    var p4Start = new Date().getTime();
    logFsPhase('Phase 4: PopulateFinishedSizeOptionsAndDropdown', 'START', p4Start);

    ensureValidationGovernanceColumns_(vSheet);
    var vLastCol = vSheet.getLastColumn();
    var valCols = getValidationListColumnIndexMap_(vSheet);
    if (!valCols.finishedSizeOptions) {
      return bomError_('MISSING_VALIDATION_HEADER', 'Could not locate or create "Finished Size Options" header on Validation Lists.');
    }

    var dupInfo = detectPossibleListDuplicates_(verifiedSizeList);
    writeFinishedSizeOptionsColumn_(vSheet, valCols.finishedSizeOptions, verifiedSizeList, dupInfo.cellNotes);

    var targetEndRow = Math.max(activeEndRow + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS, 1 + BOM_COSTING_CONFIG.EDITABLE_BLANK_ROWS);
    var dropdownStatus = applyFinishedSizeDropdownValidation_(
      vSheet,
      bSheet,
      activeEndRow,
      targetEndRow,
      valCols.finishedSizeOptions,
      bomCols.finishedSize,
      verifiedSizeList.length
    );

    SpreadsheetApp.flush();
    logFsPhase('Phase 4: PopulateFinishedSizeOptionsAndDropdown', 'END', p4Start,
      'optionsWritten=' + verifiedSizeList.length + ', dropdownRange=' + dropdownStatus.bomRangeA1);

    // Phase 5: Verify Finished Size Options list & future-entry dropdown
    var p5Start = new Date().getTime();
    logFsPhase('Phase 5: VerifyFinishedSizeRepair', 'START', p5Start);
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
    logFsPhase('Phase 5: VerifyFinishedSizeRepair', 'END', p5Start, 'ok=' + verifyRes.ok + ', errors=' + verifyRes.errors.length);

    if (!verifyRes.ok) {
      return bomError_('FINISHED_SIZE_VERIFICATION_FAILED', verifyRes.errors.join(' | '));
    }

    return {
      ok: true,
      data: {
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
        skippedAmbiguousOrUnmatchedPreview: skippedAmbiguousOrUnmatched.slice(0, 15),
        unclearPdfItemsCount: unclearPdfItems.length,
        unclearPdfItemsPreview: unclearPdfItems.slice(0, 15),
        finishedSizeOptionsCount: verifiedSizeList.length,
        finishedSizeOptionsSample: verifiedSizeList.slice(0, 20),
        possibleSizeDuplicatesToReview: dupInfo.flags,
        dropdown: dropdownStatus,
        verification: verifyRes.detail,
        elapsedMs: new Date().getTime() - overallStartMs
      },
      message: 'Finished Size Options and future-entry dropdown updated safely from 8-page PDF without modifying Materials, Conditions, Remarks, Finance rates, formulas, or alerts.'
    };
  } catch (err) {
    Logger.log('BomCostingWorkbook: repairBomFinishedSizesFromPdf error: ' + err.message);
    return bomError_('FINISHED_SIZE_REPAIR_FAILED', err.message);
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

function verifyBomFinishedSizeRepair(options) {
  options = options || {};
  var authResult = enforceBomFinanceAccess_(options.sessionToken);
  if (!authResult.ok) return authResult;

  try {
    var ss = resolveOrCreateBomSpreadsheet_(options, false);
    var bSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS);
    var vSheet = ss.getSheetByName(BOM_COSTING_CONFIG.SHEETS.VALIDATION_LISTS);
    if (!bSheet || !vSheet) {
      return bomError_('WORKBOOK_INCOMPLETE', 'Required "BOM Items" or "Validation Lists" sheet is missing.');
    }

    var bomAnalysis = extractBomSheetAnalysis_(bSheet);
    var bomCols = bomAnalysis.bomCols;
    var valCols = getValidationListColumnIndexMap_(vSheet);
    if (!valCols.finishedSizeOptions || !bomCols.finishedSize) {
      return bomError_('MISSING_HEADERS', 'Missing "Finished Size Options" or "Finished Size (As Printed)" column.');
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
    return {
      ok: check.ok,
      data: check.detail,
      errors: check.errors
    };
  } catch (err) {
    return bomError_('FINISHED_SIZE_VERIFY_ERROR', err.message);
  }
}

// ─── 6. Finance Summary Calculations (Excludes Section Headings) ─────────────

function recalculateBomFinanceSummary(spreadsheet) {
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

  var defaultPeriod = typeof deriveFiscalBudgetPeriod === 'function'
    ? deriveFiscalBudgetPeriod(new Date())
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

function formatBomCostingWorkbook(spreadsheet) {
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
  var totalCols = BOM_ITEM_HEADERS.length;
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
    .setWrap(true)
    .setVerticalAlignment('middle');
  sheet.setRowHeight(1, 36);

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

  var editableHeaderCols = [
    BOM_COL.UNIT_RATE, BOM_COL.CURRENCY, BOM_COL.PRICING_UOM,
    BOM_COL.CONVERSION_FACTOR, BOM_COL.SUPPLIER_REF, BOM_COL.COMMITTED_AMOUNT,
    BOM_COL.ACTUAL_SPEND, BOM_COL.APPROVAL_STATUS, BOM_COL.APPROVED_BY,
    BOM_COL.APPROVED_DATE, BOM_COL.FINANCE_NOTES
  ];
  for (var e = 0; e < editableHeaderCols.length; e++) {
    sheet.getRange(1, editableHeaderCols[e]).setBackground('#2F5597');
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

  var colWidths = [
    180, 115, 210, 115, 95, 115, 160, 85, 110, 240, 80,
    170, 150, 135, 120, 150, 260, 165, 165, 120, 85, 145,
    145, 175, 140, 130, 130, 130, 130, 130, 115, 220
  ];
  for (var c = 0; c < colWidths.length; c++) {
    sheet.setColumnWidth(c + 1, colWidths[c]);
  }

  applySheetProtectionWithEditableRanges_(sheet, 'BOM Items: OCR source & formulas protected; Finance inputs editable', [
    sheet.getRange(2, BOM_COL.UNIT_RATE, dataCount, 5),
    sheet.getRange(2, BOM_COL.COMMITTED_AMOUNT, dataCount, 6)
  ].concat(buildBlankAppendEditableRanges_(sheet, activeEndRow)));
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

  sheet.setColumnWidth(1, 240);
  sheet.setColumnWidth(2, 360);
  sheet.setColumnWidth(3, 180);
  sheet.setColumnWidth(4, 290);
  sheet.setColumnWidth(5, 380);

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

  for (var c = 1; c <= lastCol; c++) {
    sheet.setColumnWidth(c, c <= 7 ? 175 : 220);
  }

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

  var widths = [190, 210, 200, 170, 200, 165, 110, 95, 95, 165, 145, 260, 100, 240, 280, 280];
  for (var c = 0; c < widths.length; c++) {
    sheet.setColumnWidth(c + 1, widths[c]);
  }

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

function recordBomImportLog(spreadsheet, entry) {
  var ss = spreadsheet || resolveOrCreateBomSpreadsheet_({}, false);
  var logSheet = ensureSheetWithHeaders_(ss, BOM_COSTING_CONFIG.SHEETS.IMPORT_LOG, IMPORT_LOG_HEADERS, true);

  logSheet.appendRow([
    entry.runId || '',
    entry.pdfFileId || '',
    entry.pdfName || '',
    entry.importTime || new Date().toISOString(),
    entry.executedBy || '',
    entry.status || '',
    Number(entry.pagesProcessed) || 0,
    Number(entry.rowsAdded) || 0,
    Number(entry.rowsUpdated) || 0,
    Number(entry.sectionHeadingsPreserved) || 0,
    Number(entry.rowsRequiringReview) || 0,
    entry.errors || '',
    Number(entry.itemRows) || 0,
    entry.pageBreakdown || '',
    entry.spreadsheetUrl || ss.getUrl(),
    entry.excelExportUrl || ''
  ]);
}

// ─── 9. Excel (.xlsx) Export via Drive Export API ───────────────────────────

function exportBomCostingWorkbookToExcel(options) {
  options = options || {};
  var authResult = enforceBomFinanceAccess_(options.sessionToken);
  if (!authResult.ok) return authResult;

  try {
    var ss = resolveOrCreateBomSpreadsheet_(options, false);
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
      throw new Error('Drive Excel export failed (HTTP ' + response.getResponseCode() + '): ' + response.getContentText());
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
    return bomError_('EXCEL_EXPORT_FAILED', err.message);
  }
}

// ─── 9B. Completion Check & Representative Row Audit ────────────────────────

function verifyBomWorkbookCompletion(options) {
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
    var dropdownCheck = verifyBomValidationListsAndDropdowns(ss, null, analysis);
    var result = evaluateBomWorkbookCompletion_(ss, expectedPages, analysis, dropdownCheck);
    logRepresentativeSamplesByPage_(result.representativeSamplesByPage);

    return {
      ok: true,
      data: result
    };
  } catch (err) {
    Logger.log('BomCostingWorkbook: verifyBomWorkbookCompletion error: ' + err.message);
    return bomError_('COMPLETION_CHECK_ERROR', err.message);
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
  var dropdownVerification = precomputedDropdownVerification || verifyBomValidationListsAndDropdowns(ss, null, analysis);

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

function getBomFinanceAlertHandoffPayload(options) {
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

    var metrics = (typeof calculateUtilizationMetrics === 'function')
      ? calculateUtilizationMetrics(approvedBudget, utilizedAmount)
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
    return bomError_('ALERT_HANDOFF_FAILED', err.message);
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
  if (typeof resolveCurrentUser !== 'function' || typeof enforceDivisionAccess !== 'function') {
    return bomError_('AUTH_MODULE_MISSING', 'Server-side authorization module (Auth.gs / Authorization.gs) is required.');
  }
  var user = resolveCurrentUser(sessionToken);
  var authErr = enforceDivisionAccess(user, 'FINANCE');
  if (authErr) {
    return authErr;
  }
  return { ok: true, user: user };
}

function bomError_(code, message) {
  if (typeof errorResponse === 'function') {
    return errorResponse(code, message);
  }
  return {
    ok: false,
    error: {
      code: code,
      message: message
    }
  };
}
