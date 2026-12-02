/**
 * ============================================================================
 * PurchaseBills.gs — Finance Purchase Bills, Purchase Requests (PRs),
 *                    Payments, Policy Config & Audit Ledger
 * ============================================================================
 *
 * Pure Google Apps Script (V8) backend extending the Financial Management portal.
 *
 * Storage & Existing Ledger Reuse:
 * - Reads existing POs (SCPS_3_Purchase Orders, Project_Cost_Entries,
 *   Mould_PO_Transactions, and PR-issued POs), suppliers (SCPS_2_Supplier Register),
 *   legacy invoices (FA_3_Supplier Invoices), projects (Projects_Master), moulds
 *   (live/MouldWorkbookSeed), and BOM line items (BOM_COSTING_WORKBOOK_ID -> BOM Items)
 *   without duplicating or mutating those source ledgers.
 * - Persists transactional Purchase_Bills, Purchase_Requests, Purchase_Payments,
 *   and Purchase_Audit_Log in openMouldWorkbook() mirrored with ScriptProperties.
 * - Strictly read-only on page load: zero sheet creation, zero emails, zero alerts,
 *   and zero automatic payment marking when loading views.
 * - Keeps BOM estimates, PR estimates, PO commitments, Supplier Bills, and Actual
 *   Payments strictly separated so amounts are never double-counted.
 */

var PURCHASE_SHEET_NAMES = {
  BILLS: 'Purchase_Bills',
  REQUESTS: 'Purchase_Requests',
  PAYMENTS: 'Purchase_Payments',
  AUDIT: 'Purchase_Audit_Log'
};

var PURCHASE_BILL_HEADERS = [
  'Bill_ID', 'Bill_Mode', 'Category', 'Department', 'Supplier_ID', 'Supplier_Name',
  'PO_Ref', 'PO_Source_Type', 'PO_Approved_Amount', 'PR_ID', 'Project_ID', 'Job_Number',
  'Mould_No', 'BOM_Stable_Key', 'Bill_Number', 'Bill_Date', 'Service_Period_Start',
  'Service_Period_End', 'Due_Date', 'Porter_Cycle_Days_Applied', 'Settlement_Mode',
  'Credit_Settlement_Ref', 'Credit_Transfer_Bank_Ref', 'Credit_Due_Date', 'Non_PO_Reason',
  'Currency', 'Base_Amount', 'Tax_Amount', 'Total_Amount', 'Paid_Amount', 'Balance_Due',
  'Payment_Status', 'Record_State', 'Variance_Approved', 'Variance_Amount',
  'Variance_Reason', 'Variance_Approved_By', 'Supersedes_Bill_ID', 'Reversed_By_ID',
  'Attachment_File_ID', 'Attachment_URL', 'Attachment_Name', 'Notes',
  'Created_By', 'Created_At', 'Approved_By', 'Approved_At', 'Updated_By', 'Updated_At'
];

var PURCHASE_REQUEST_HEADERS = [
  'PR_ID', 'Department', 'Requester_Email', 'Requester_Name', 'Category', 'Item_Title',
  'Specification', 'Quantity', 'UOM', 'Estimated_Unit_Price', 'Estimated_Total',
  'Currency', 'Reason', 'Needed_By_Date', 'Project_ID', 'Job_Number', 'Mould_No',
  'BOM_Stable_Key', 'Status', 'Linked_PO_Ref', 'PO_Committed_Amount', 'PO_Date',
  'PO_Supplier', 'Linked_Bill_IDs', 'Billed_Amount_Total', 'Paid_Amount_Total',
  'Attachment_File_ID', 'Attachment_URL', 'Attachment_Name', 'Finance_Reviewer',
  'Finance_Review_Notes', 'Rejection_Reason', 'Approved_By', 'Approved_At',
  'Created_By', 'Created_At', 'Updated_By', 'Updated_At'
];

var PURCHASE_PAYMENT_HEADERS = [
  'Payment_ID', 'Bill_ID', 'PR_ID', 'PO_Ref', 'Payment_Date', 'Amount', 'Currency',
  'Payment_Method', 'Payment_Reference', 'Settlement_Type', 'Attachment_File_ID',
  'Attachment_URL', 'Attachment_Name', 'Notes', 'Recorded_By', 'Recorded_At'
];

var PURCHASE_AUDIT_HEADERS = [
  'Audit_ID', 'Timestamp', 'Entity_Type', 'Entity_ID', 'Action', 'From_Status',
  'To_Status', 'Amount_Snapshot', 'Linked_IDs', 'Actor_Email', 'Actor_Role', 'Details'
];

var PURCHASE_CONSTANTS = {
  BILL_MODES: ['PO_BACKED', 'NON_PO'],
  BILL_CATEGORIES: [
    'STEEL_RAW_MATERIAL', 'MOULD_PURCHASE', 'COMPONENT_SERVICE',
    'IT_EQUIPMENT', 'CONSUMABLES', 'PORTER_DELIVERY', 'COURIER_CHARGES',
    'UTILITY_MISC', 'OTHER'
  ],
  PR_CATEGORIES: [
    'IT_EQUIPMENT', 'CONSUMABLES', 'STEEL_RAW_MATERIAL',
    'MOULD_COMPONENT', 'TOOLING_SERVICE', 'PORTER_DELIVERY', 'COURIER_CHARGES', 'OTHER'
  ],
  BILL_STATUSES: ['Draft', 'Pending Approval', 'Approved', 'Partially Paid', 'Paid', 'Rejected', 'Reversed'],
  PR_STATUSES: ['Draft', 'Submitted', 'Finance Review', 'Approved', 'Rejected', 'Ordered', 'Bill Received', 'Partially Paid', 'Paid', 'Cancelled'],
  REVIEW_STATUSES: ['VERIFIED', 'OCR_REVIEW_REQUIRED', 'PO_VARIANCE_REVIEW', 'PR_LINK_CONFIRMATION_NEEDED', 'DEPARTMENT_CONFIRMATION_NEEDED', 'REVIEWED_CORRECTED'],
  SETTLEMENT_STATUSES: ['UNSETTLED', 'PARTIALLY_SETTLED', 'SETTLED'],
  PAYMENT_METHODS: ['CREDIT_TRANSFER', 'NEFT_RTGS', 'UPI', 'CHEQUE', 'CASH', 'OTHER'],
  CURRENCIES: ['INR', 'USD', 'EUR', 'GBP', 'JPY', 'CHF'],
  DEFAULT_POLICY: {
    porterCycleDays: 15,
    dueSoonWindowDays: 7,
    defaultCurrency: 'INR',
    attachmentsFolderId: '',
    connectBillsToThresholdAlerts: false
  }
};

// ─── 1. Authorization & Common Formatting Helpers ────────────────────────────

function canAccessPurchaseFinance_(userProfile) {
  return typeof canAccessDivision === 'function' && canAccessDivision(userProfile, 'FINANCE');
}

function enforcePurchaseFinanceAccess_(userProfile) {
  if (typeof enforceDivisionAccess !== 'function') {
    return errorResponse('AUTH_MODULE_MISSING', 'Authorization module is unavailable.');
  }
  return enforceDivisionAccess(userProfile, 'FINANCE');
}

function purchaseRound2_(num) {
  var n = Number(num);
  if (!isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function purchaseTrim_(val) {
  return (val === null || val === undefined) ? '' : String(val).trim();
}

function purchaseTodayIso_() {
  try {
    return Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Kolkata', 'yyyy-MM-dd');
  } catch (e) {
    return new Date().toISOString().split('T')[0];
  }
}

function purchaseNowIso_() {
  return new Date().toISOString();
}

function purchaseGenId_(prefix) {
  var rand = '';
  try {
    rand = Utilities.getUuid().replace(/-/g, '').substring(0, 8).toUpperCase();
  } catch (e) {
    rand = Math.random().toString(36).substring(2, 10).toUpperCase();
  }
  return prefix + '-' + purchaseTodayIso_().replace(/-/g, '') + '-' + rand;
}

function parsePurchaseDateIso_(rawVal) {
  if (!rawVal) return '';
  if (rawVal instanceof Date) {
    if (isNaN(rawVal.getTime())) return '';
    return rawVal.toISOString().split('T')[0];
  }
  var s = String(rawVal).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    var d = new Date(s + 'T00:00:00Z');
    if (isNaN(d.getTime()) || d.toISOString().split('T')[0] !== s) return '';
    return s;
  }
  var dotMatch = /^(\d{2})[.\/-](\d{2})[.\/-](\d{4})$/.exec(s);
  if (dotMatch) {
    var iso = dotMatch[3] + '-' + dotMatch[2] + '-' + dotMatch[1];
    var dt = new Date(iso + 'T00:00:00Z');
    if (isNaN(dt.getTime()) || dt.toISOString().split('T')[0] !== iso) return '';
    return iso;
  }
  return '';
}

function addDaysIso_(isoDate, days) {
  var clean = parsePurchaseDateIso_(isoDate);
  var offset = parseInt(days, 10);
  if (!clean || isNaN(offset)) return '';
  var parts = clean.split('-');
  var dt = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]) + offset));
  return isNaN(dt.getTime()) ? '' : dt.toISOString().split('T')[0];
}

function diffDaysIso_(fromIso, toIso) {
  var a = parsePurchaseDateIso_(fromIso);
  var b = parsePurchaseDateIso_(toIso);
  if (!a || !b) return null;
  var pa = a.split('-');
  var pb = b.split('-');
  var t1 = Date.UTC(Number(pa[0]), Number(pa[1]) - 1, Number(pa[2]));
  var t2 = Date.UTC(Number(pb[0]), Number(pb[1]) - 1, Number(pb[2]));
  return Math.round((t2 - t1) / 86400000);
}

function validatePurchaseDepartmentKey_(deptRaw) {
  var s = purchaseTrim_(deptRaw);
  if (!s) return '';
  var upper = s.toUpperCase();
  if (DIVISIONS && DIVISIONS[upper]) return upper;
  for (var k in DIVISIONS) {
    if (!DIVISIONS.hasOwnProperty(k)) continue;
    var labelUpper = String(DIVISIONS[k].label || '').toUpperCase();
    var codeUpper = String(DIVISIONS[k].code || '').toUpperCase();
    if (labelUpper === upper || codeUpper === upper) return k;
  }
  return '';
}

function normalizePurchaseMatchKey_(val) {
  return purchaseTrim_(val).toUpperCase().replace(/[^A-Z0-9]+/g, '');
}

function validateAttachmentInput_(payload) {
  payload = payload || {};
  var fileId = purchaseTrim_(payload.attachmentFileId);
  var fileUrl = purchaseTrim_(payload.attachmentUrl);
  var fileName = purchaseTrim_(payload.attachmentName);

  if (!fileId && fileUrl) {
    var m = /\/d\/([A-Za-z0-9_-]{10,120})/.exec(fileUrl) || /[?&]id=([A-Za-z0-9_-]{10,120})/.exec(fileUrl);
    if (m) fileId = m[1];
  }

  if (fileId) {
    if (!/^[A-Za-z0-9_-]{10,120}$/.test(fileId)) {
      return { ok: false, error: errorResponse('INVALID_ATTACHMENT', 'Google Drive attachment file ID format is invalid.') };
    }
    if (!fileUrl) {
      fileUrl = 'https://drive.google.com/file/d/' + fileId + '/view';
    }
  }

  if (fileUrl) {
    var lowerUrl = fileUrl.toLowerCase();
    if (lowerUrl.indexOf('https://drive.google.com/') !== 0 && lowerUrl.indexOf('https://docs.google.com/') !== 0) {
      return { ok: false, error: errorResponse('INVALID_ATTACHMENT', 'Supporting links must use verified Google Drive or Google Docs HTTPS URLs.') };
    }
  }

  return {
    ok: true,
    attachmentFileId: fileId,
    attachmentUrl: fileUrl,
    attachmentName: fileName || (fileId ? ('Drive File ' + fileId.substring(0, 8)) : '')
  };
}

// ─── 2. Persistence Layer (Script Properties + Lazy Writable Sheet Sync) ────

function getPurchaseJsonArrayProp_(propKey) {
  var list = (typeof getJsonProp === 'function') ? getJsonProp(propKey, []) : [];
  return Array.isArray(list) ? list : [];
}

function savePurchaseJsonProp_(propKey, data) {
  PropertiesService.getScriptProperties().setProperty(propKey, JSON.stringify(data));
}

function getPurchasePolicyConfig() {
  var stored = (typeof getJsonProp === 'function') ? getJsonProp(PROP_KEYS.PURCHASE_POLICY_CONFIG, null) : null;
  var def = PURCHASE_CONSTANTS.DEFAULT_POLICY;
  if (!stored || typeof stored !== 'object') {
    return {
      porterCycleDays: def.porterCycleDays,
      dueSoonWindowDays: def.dueSoonWindowDays,
      defaultCurrency: def.defaultCurrency,
      attachmentsFolderId: def.attachmentsFolderId,
      connectBillsToThresholdAlerts: false,
      updatedBy: '',
      updatedAt: ''
    };
  }
  var days = parseInt(stored.porterCycleDays, 10);
  var soon = parseInt(stored.dueSoonWindowDays, 10);
  return {
    porterCycleDays: (isFinite(days) && days > 0 && days <= 180) ? days : def.porterCycleDays,
    dueSoonWindowDays: (isFinite(soon) && soon >= 1 && soon <= 60) ? soon : def.dueSoonWindowDays,
    defaultCurrency: PURCHASE_CONSTANTS.CURRENCIES.indexOf(stored.defaultCurrency) !== -1 ? stored.defaultCurrency : def.defaultCurrency,
    attachmentsFolderId: purchaseTrim_(stored.attachmentsFolderId),
    // Never turn on automatic bill/PR threshold alerts unless explicitly configured later
    connectBillsToThresholdAlerts: false,
    updatedBy: purchaseTrim_(stored.updatedBy),
    updatedAt: purchaseTrim_(stored.updatedAt)
  };
}

function readSheetObjectsSafe_(wb, sheetName) {
  if (!wb) return [];
  try {
    var sh = wb.getSheetByName(sheetName);
    if (!sh || sh.getLastRow() <= 1 || sh.getLastColumn() <= 0) return [];
    var vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
    var headers = vals[0].map(function(h) { return purchaseTrim_(h); });
    var out = [];
    for (var r = 1; r < vals.length; r++) {
      var rowObj = {};
      var hasAny = false;
      for (var c = 0; c < headers.length; c++) {
        if (!headers[c]) continue;
        var val = vals[r][c];
        if (val !== '' && val !== null && val !== undefined) hasAny = true;
        rowObj[headers[c]] = val;
      }
      if (hasAny) out.push(rowObj);
    }
    return out;
  } catch (e) {
    Logger.log('PurchaseBills: Read skipped for "' + sheetName + '": ' + e.message);
    return [];
  }
}

function mergeByImmutableId_(propList, sheetRows, idField, rowMapper) {
  var byId = {};
  var order = [];
  for (var i = 0; i < (propList || []).length; i++) {
    var item = propList[i];
    if (item && item[idField]) {
      var k = String(item[idField]).trim();
      byId[k] = JSON.parse(JSON.stringify(item));
      order.push(k);
    }
  }
  for (var j = 0; j < (sheetRows || []).length; j++) {
    var mapped = rowMapper(sheetRows[j]);
    if (mapped && mapped[idField]) {
      var mk = String(mapped[idField]).trim();
      if (!byId[mk]) order.push(mk);
      // ScriptProperties carries full fidelity state; sheet fills records added directly in Sheets
      if (!byId[mk]) {
        byId[mk] = mapped;
      }
    }
  }
  return order.map(function(id) { return byId[id]; });
}

function loadAllPurchaseBills_() {
  var propList = getPurchaseJsonArrayProp_(PROP_KEYS.PURCHASE_BILLS_STORE);
  var wb = (typeof openMouldWorkbook === 'function') ? openMouldWorkbook() : null;
  var sheetRows = readSheetObjectsSafe_(wb, PURCHASE_SHEET_NAMES.BILLS);
  return mergeByImmutableId_(propList, sheetRows, 'billId', function(r) {
    var baseAmt = parseMouldNum(r.Base_Amount);
    var taxAmt = parseMouldNum(r.Tax_Amount);
    var totAmt = parseMouldNum(r.Total_Amount) || purchaseRound2_(baseAmt + taxAmt);
    var paidAmt = parseMouldNum(r.Paid_Amount);
    return {
      billId: purchaseTrim_(r.Bill_ID),
      billMode: purchaseTrim_(r.Bill_Mode) || 'PO_BACKED',
      category: purchaseTrim_(r.Category) || 'OTHER',
      department: validatePurchaseDepartmentKey_(r.Department) || 'FINANCE',
      supplierId: purchaseTrim_(r.Supplier_ID),
      supplierName: purchaseTrim_(r.Supplier_Name),
      poRef: purchaseTrim_(r.PO_Ref),
      poSourceType: purchaseTrim_(r.PO_Source_Type),
      poApprovedAmount: parseMouldNum(r.PO_Approved_Amount),
      prId: purchaseTrim_(r.PR_ID),
      projectId: purchaseTrim_(r.Project_ID),
      jobNumber: purchaseTrim_(r.Job_Number),
      mouldNo: purchaseTrim_(r.Mould_No),
      bomStableKey: purchaseTrim_(r.BOM_Stable_Key),
      billNumber: purchaseTrim_(r.Bill_Number),
      billDate: parsePurchaseDateIso_(r.Bill_Date),
      servicePeriodStart: parsePurchaseDateIso_(r.Service_Period_Start),
      servicePeriodEnd: parsePurchaseDateIso_(r.Service_Period_End),
      dueDate: parsePurchaseDateIso_(r.Due_Date),
      porterCycleDaysApplied: parseMouldNum(r.Porter_Cycle_Days_Applied) || 0,
      settlementMode: purchaseTrim_(r.Settlement_Mode) || 'STANDARD',
      creditSettlementRef: purchaseTrim_(r.Credit_Settlement_Ref),
      creditTransferBankRef: purchaseTrim_(r.Credit_Transfer_Bank_Ref),
      creditDueDate: parsePurchaseDateIso_(r.Credit_Due_Date),
      nonPoReason: purchaseTrim_(r.Non_PO_Reason),
      currency: purchaseTrim_(r.Currency) || 'INR',
      baseAmount: baseAmt,
      taxAmount: taxAmt,
      totalAmount: totAmt,
      paidAmount: paidAmt,
      balanceDue: Math.max(0, purchaseRound2_(totAmt - paidAmt)),
      paymentStatus: purchaseTrim_(r.Payment_Status) || 'Pending Approval',
      recordState: purchaseTrim_(r.Record_State) || 'ACTIVE',
      varianceApproved: String(r.Variance_Approved).toUpperCase() === 'TRUE' || r.Variance_Approved === true,
      varianceAmount: parseMouldNum(r.Variance_Amount),
      varianceReason: purchaseTrim_(r.Variance_Reason),
      varianceApprovedBy: purchaseTrim_(r.Variance_Approved_By),
      supersedesBillId: purchaseTrim_(r.Supersedes_Bill_ID),
      reversedById: purchaseTrim_(r.Reversed_By_ID),
      attachmentFileId: purchaseTrim_(r.Attachment_File_ID),
      attachmentUrl: purchaseTrim_(r.Attachment_URL),
      attachmentName: purchaseTrim_(r.Attachment_Name),
      notes: purchaseTrim_(r.Notes),
      createdBy: purchaseTrim_(r.Created_By),
      createdAt: purchaseTrim_(r.Created_At),
      approvedBy: purchaseTrim_(r.Approved_By),
      approvedAt: purchaseTrim_(r.Approved_At),
      updatedBy: purchaseTrim_(r.Updated_By),
      updatedAt: purchaseTrim_(r.Updated_At)
    };
  });
}

function loadAllPurchaseRequests_() {
  var propList = getPurchaseJsonArrayProp_(PROP_KEYS.PURCHASE_REQUESTS_STORE);
  var wb = (typeof openMouldWorkbook === 'function') ? openMouldWorkbook() : null;
  var sheetRows = readSheetObjectsSafe_(wb, PURCHASE_SHEET_NAMES.REQUESTS);
  return mergeByImmutableId_(propList, sheetRows, 'prId', function(r) {
    var qty = parseMouldNum(r.Quantity);
    var estUnit = parseMouldNum(r.Estimated_Unit_Price);
    var linkedRaw = purchaseTrim_(r.Linked_Bill_IDs);
    return {
      prId: purchaseTrim_(r.PR_ID),
      department: validatePurchaseDepartmentKey_(r.Department) || 'PRODUCTION',
      requesterEmail: purchaseTrim_(r.Requester_Email),
      requesterName: purchaseTrim_(r.Requester_Name),
      category: purchaseTrim_(r.Category) || 'OTHER',
      itemTitle: purchaseTrim_(r.Item_Title),
      specification: purchaseTrim_(r.Specification),
      quantity: qty,
      uom: purchaseTrim_(r.UOM) || 'Nos',
      estimatedUnitPrice: estUnit,
      estimatedTotal: parseMouldNum(r.Estimated_Total) || purchaseRound2_(qty * estUnit),
      currency: purchaseTrim_(r.Currency) || 'INR',
      reason: purchaseTrim_(r.Reason),
      neededByDate: parsePurchaseDateIso_(r.Needed_By_Date),
      projectId: purchaseTrim_(r.Project_ID),
      jobNumber: purchaseTrim_(r.Job_Number),
      mouldNo: purchaseTrim_(r.Mould_No),
      bomStableKey: purchaseTrim_(r.BOM_Stable_Key),
      status: purchaseTrim_(r.Status) || 'Draft',
      linkedPoRef: purchaseTrim_(r.Linked_PO_Ref),
      poCommittedAmount: parseMouldNum(r.PO_Committed_Amount),
      poDate: parsePurchaseDateIso_(r.PO_Date),
      poSupplier: purchaseTrim_(r.PO_Supplier),
      linkedBillIds: linkedRaw ? linkedRaw.split(',').map(purchaseTrim_).filter(Boolean) : [],
      billedAmountTotal: parseMouldNum(r.Billed_Amount_Total),
      paidAmountTotal: parseMouldNum(r.Paid_Amount_Total),
      attachmentFileId: purchaseTrim_(r.Attachment_File_ID),
      attachmentUrl: purchaseTrim_(r.Attachment_URL),
      attachmentName: purchaseTrim_(r.Attachment_Name),
      financeReviewer: purchaseTrim_(r.Finance_Reviewer),
      financeReviewNotes: purchaseTrim_(r.Finance_Review_Notes),
      rejectionReason: purchaseTrim_(r.Rejection_Reason),
      approvedBy: purchaseTrim_(r.Approved_By),
      approvedAt: purchaseTrim_(r.Approved_At),
      createdBy: purchaseTrim_(r.Created_By),
      createdAt: purchaseTrim_(r.Created_At),
      updatedBy: purchaseTrim_(r.Updated_By),
      updatedAt: purchaseTrim_(r.Updated_At)
    };
  });
}

function loadAllPurchasePayments_() {
  var propList = getPurchaseJsonArrayProp_(PROP_KEYS.PURCHASE_PAYMENTS_STORE);
  var wb = (typeof openMouldWorkbook === 'function') ? openMouldWorkbook() : null;
  var sheetRows = readSheetObjectsSafe_(wb, PURCHASE_SHEET_NAMES.PAYMENTS);
  return mergeByImmutableId_(propList, sheetRows, 'paymentId', function(r) {
    return {
      paymentId: purchaseTrim_(r.Payment_ID),
      billId: purchaseTrim_(r.Bill_ID),
      prId: purchaseTrim_(r.PR_ID),
      poRef: purchaseTrim_(r.PO_Ref),
      paymentDate: parsePurchaseDateIso_(r.Payment_Date),
      amount: parseMouldNum(r.Amount),
      currency: purchaseTrim_(r.Currency) || 'INR',
      paymentMethod: purchaseTrim_(r.Payment_Method) || 'CREDIT_TRANSFER',
      paymentReference: purchaseTrim_(r.Payment_Reference),
      settlementType: purchaseTrim_(r.Settlement_Type) || 'FULL',
      attachmentFileId: purchaseTrim_(r.Attachment_File_ID),
      attachmentUrl: purchaseTrim_(r.Attachment_URL),
      attachmentName: purchaseTrim_(r.Attachment_Name),
      notes: purchaseTrim_(r.Notes),
      recordedBy: purchaseTrim_(r.Recorded_By),
      recordedAt: purchaseTrim_(r.Recorded_At)
    };
  });
}

function loadAllPurchaseAuditLog_() {
  var propList = getPurchaseJsonArrayProp_(PROP_KEYS.PURCHASE_AUDIT_LOG_STORE);
  var wb = (typeof openMouldWorkbook === 'function') ? openMouldWorkbook() : null;
  var sheetRows = readSheetObjectsSafe_(wb, PURCHASE_SHEET_NAMES.AUDIT);
  return mergeByImmutableId_(propList, sheetRows, 'auditId', function(r) {
    return {
      auditId: purchaseTrim_(r.Audit_ID),
      timestamp: purchaseTrim_(r.Timestamp),
      entityType: purchaseTrim_(r.Entity_Type),
      entityId: purchaseTrim_(r.Entity_ID),
      action: purchaseTrim_(r.Action),
      fromStatus: purchaseTrim_(r.From_Status),
      toStatus: purchaseTrim_(r.To_Status),
      amountSnapshot: purchaseTrim_(r.Amount_Snapshot),
      linkedIds: purchaseTrim_(r.Linked_IDs),
      actorEmail: purchaseTrim_(r.Actor_Email),
      actorRole: purchaseTrim_(r.Actor_Role),
      details: purchaseTrim_(r.Details)
    };
  });
}

function upsertSheetRowById_(sheetName, headers, idColIdx, idValue, rowValues) {
  var wb = (typeof openMouldWorkbook === 'function') ? openMouldWorkbook() : null;
  if (!wb) return;
  try {
    var sh = wb.getSheetByName(sheetName);
    if (!sh) {
      sh = wb.insertSheet(sheetName);
      sh.appendRow(headers);
    } else if (sh.getLastRow() === 0) {
      sh.appendRow(headers);
    }
    var lastRow = sh.getLastRow();
    var targetRow = -1;
    if (lastRow > 1) {
      var ids = sh.getRange(2, idColIdx, lastRow - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) {
        if (purchaseTrim_(ids[i][0]) === purchaseTrim_(idValue)) {
          targetRow = i + 2;
          break;
        }
      }
    }
    if (targetRow !== -1) {
      sh.getRange(targetRow, 1, 1, rowValues.length).setValues([rowValues]);
    } else {
      sh.appendRow(rowValues);
    }
  } catch (e) {
    Logger.log('PurchaseBills: Sheet write skipped for "' + sheetName + '" (' + e.message + '); saved in ScriptProperties.');
  }
}

function billToSheetRow_(b) {
  return [
    b.billId, b.billMode, b.category, b.department, b.supplierId || '', b.supplierName,
    b.poRef || '', b.poSourceType || '', b.poApprovedAmount || 0, b.prId || '',
    b.projectId || '', b.jobNumber || '', b.mouldNo || '', b.bomStableKey || '',
    b.billNumber, b.billDate, b.servicePeriodStart || '', b.servicePeriodEnd || '',
    b.dueDate || '', b.porterCycleDaysApplied || 0, b.settlementMode || 'STANDARD',
    b.creditSettlementRef || '', b.creditTransferBankRef || '', b.creditDueDate || '',
    b.nonPoReason || '', b.currency || 'INR', b.baseAmount || 0, b.taxAmount || 0,
    b.totalAmount || 0, b.paidAmount || 0, b.balanceDue || 0, b.paymentStatus,
    b.recordState || 'ACTIVE', Boolean(b.varianceApproved), b.varianceAmount || 0,
    b.varianceReason || '', b.varianceApprovedBy || '', b.supersedesBillId || '',
    b.reversedById || '', b.attachmentFileId || '', b.attachmentUrl || '',
    b.attachmentName || '', b.notes || '', b.createdBy || '', b.createdAt || '',
    b.approvedBy || '', b.approvedAt || '', b.updatedBy || '', b.updatedAt || ''
  ];
}

function requestToSheetRow_(pr) {
  return [
    pr.prId, pr.department, pr.requesterEmail, pr.requesterName || '', pr.category,
    pr.itemTitle, pr.specification || '', pr.quantity, pr.uom || 'Nos',
    pr.estimatedUnitPrice || 0, pr.estimatedTotal || 0, pr.currency || 'INR',
    pr.reason, pr.neededByDate || '', pr.projectId || '', pr.jobNumber || '',
    pr.mouldNo || '', pr.bomStableKey || '', pr.status, pr.linkedPoRef || '',
    pr.poCommittedAmount || 0, pr.poDate || '', pr.poSupplier || '',
    (pr.linkedBillIds || []).join(', '), pr.billedAmountTotal || 0, pr.paidAmountTotal || 0,
    pr.attachmentFileId || '', pr.attachmentUrl || '', pr.attachmentName || '',
    pr.financeReviewer || '', pr.financeReviewNotes || '', pr.rejectionReason || '',
    pr.approvedBy || '', pr.approvedAt || '', pr.createdBy || '', pr.createdAt || '',
    pr.updatedBy || '', pr.updatedAt || ''
  ];
}

function persistPurchaseBill_(bill, allBills) {
  var list = Array.isArray(allBills) ? allBills.slice() : loadAllPurchaseBills_();
  var idx = -1;
  for (var i = 0; i < list.length; i++) {
    if (list[i].billId === bill.billId) { idx = i; break; }
  }
  if (idx !== -1) list[idx] = bill;
  else list.push(bill);
  savePurchaseJsonProp_(PROP_KEYS.PURCHASE_BILLS_STORE, list);
  upsertSheetRowById_(PURCHASE_SHEET_NAMES.BILLS, PURCHASE_BILL_HEADERS, 1, bill.billId, billToSheetRow_(bill));
}

function persistPurchaseRequest_(pr, allPrs) {
  var list = Array.isArray(allPrs) ? allPrs.slice() : loadAllPurchaseRequests_();
  var idx = -1;
  for (var i = 0; i < list.length; i++) {
    if (list[i].prId === pr.prId) { idx = i; break; }
  }
  if (idx !== -1) list[idx] = pr;
  else list.push(pr);
  savePurchaseJsonProp_(PROP_KEYS.PURCHASE_REQUESTS_STORE, list);
  upsertSheetRowById_(PURCHASE_SHEET_NAMES.REQUESTS, PURCHASE_REQUEST_HEADERS, 1, pr.prId, requestToSheetRow_(pr));
}

function persistPurchasePayment_(pay) {
  var list = loadAllPurchasePayments_();
  list.push(pay);
  savePurchaseJsonProp_(PROP_KEYS.PURCHASE_PAYMENTS_STORE, list);
  upsertSheetRowById_(PURCHASE_SHEET_NAMES.PAYMENTS, PURCHASE_PAYMENT_HEADERS, 1, pay.paymentId, [
    pay.paymentId, pay.billId, pay.prId || '', pay.poRef || '', pay.paymentDate,
    pay.amount, pay.currency || 'INR', pay.paymentMethod, pay.paymentReference,
    pay.settlementType, pay.attachmentFileId || '', pay.attachmentUrl || '',
    pay.attachmentName || '', pay.notes || '', pay.recordedBy || '', pay.recordedAt || ''
  ]);
}

function appendPurchaseAuditEvent_(userProfile, entityType, entityId, action, fromStatus, toStatus, amountVal, linkedIds, details) {
  var ev = {
    auditId: purchaseGenId_('AUD'),
    timestamp: purchaseNowIso_(),
    entityType: entityType,
    entityId: entityId,
    action: action,
    fromStatus: fromStatus || '',
    toStatus: toStatus || '',
    amountSnapshot: (amountVal !== null && amountVal !== undefined) ? String(amountVal) : '',
    linkedIds: linkedIds || '',
    actorEmail: (userProfile && userProfile.email) ? userProfile.email : 'system',
    actorRole: (userProfile && userProfile.role) ? userProfile.role : 'SYSTEM',
    details: details || ''
  };
  var list = loadAllPurchaseAuditLog_();
  list.unshift(ev);
  if (list.length > 500) list = list.slice(0, 500);
  savePurchaseJsonProp_(PROP_KEYS.PURCHASE_AUDIT_LOG_STORE, list);
  upsertSheetRowById_(PURCHASE_SHEET_NAMES.AUDIT, PURCHASE_AUDIT_HEADERS, 1, ev.auditId, [
    ev.auditId, ev.timestamp, ev.entityType, ev.entityId, ev.action,
    ev.fromStatus, ev.toStatus, ev.amountSnapshot, ev.linkedIds,
    ev.actorEmail, ev.actorRole, ev.details
  ]);
  return ev;
}

// ─── 3. Read-Only Reference Catalogs & Validated ID Link Lookups ─────────────

function loadBomReferenceItemsSafe_() {
  try {
    if (typeof BOM_COSTING_CONFIG === 'undefined') {
      return { items: [], approvedEstimatedTotal: 0 };
    }
    var bomId = purchaseTrim_(PropertiesService.getScriptProperties().getProperty(BOM_COSTING_CONFIG.PROP_WORKBOOK_ID)) ||
      purchaseTrim_(BOM_COSTING_CONFIG.DEFAULT_WORKBOOK_ID);
    if (!bomId) return { items: [], approvedEstimatedTotal: 0 };
    var bomSs = SpreadsheetApp.openById(bomId);
    if (!bomSs) return { items: [], approvedEstimatedTotal: 0 };
    var bomSheetName = (BOM_COSTING_CONFIG.SHEETS && BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS) || 'BOM Items';
    var sheet = bomSs.getSheetByName(bomSheetName);
    if (!sheet || sheet.getLastRow() <= 1 || sheet.getLastColumn() <= 0) {
      return { items: [], approvedEstimatedTotal: 0 };
    }
    var vals = sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getValues();
    var hIdx = {};
    for (var hc = 0; hc < vals[0].length; hc++) {
      var hk = purchaseTrim_(vals[0][hc]).toLowerCase();
      if (hk && !hIdx.hasOwnProperty(hk)) hIdx[hk] = hc;
    }
    var col = function(name) {
      var k = name.toLowerCase();
      return hIdx.hasOwnProperty(k) ? hIdx[k] : -1;
    };
    var idxStableKey = col('Stable Key');
    var idxRowType = col('Row Type');
    var idxJob = col('Job Number');
    var idxSec = col('BOM Section');
    var idxItemNo = col('Source Item Number');
    var idxDesc = col('Description');
    var idxMat = col('Material');
    var idxExtCost = col('Extended Cost');
    var idxAppStatus = col('Approval Status');

    if (idxStableKey === -1) return { items: [], approvedEstimatedTotal: 0 };

    var items = [];
    var approvedEst = 0;

    for (var r = 1; r < vals.length; r++) {
      var row = vals[r];
      var key = purchaseTrim_(row[idxStableKey]);
      var rowType = idxRowType >= 0 ? purchaseTrim_(row[idxRowType]) : '';
      if (!key || rowType === 'SECTION_HEADING') continue;
      var desc = idxDesc >= 0 ? purchaseTrim_(row[idxDesc]) : '';
      var extCost = idxExtCost >= 0 ? parseMouldNum(row[idxExtCost]) : 0;
      var appStatus = idxAppStatus >= 0 ? purchaseTrim_(row[idxAppStatus]) : '';
      if (appStatus === 'Approved' && extCost > 0) approvedEst += extCost;
      items.push({
        stableKey: key,
        jobNumber: idxJob >= 0 ? purchaseTrim_(row[idxJob]) : '',
        section: idxSec >= 0 ? purchaseTrim_(row[idxSec]) : '',
        itemNo: idxItemNo >= 0 ? purchaseTrim_(row[idxItemNo]) : '',
        description: desc,
        material: idxMat >= 0 ? purchaseTrim_(row[idxMat]) : '',
        extendedCost: purchaseRound2_(extCost),
        approvalStatus: appStatus
      });
    }
    return { items: items, approvedEstimatedTotal: purchaseRound2_(approvedEst) };
  } catch (e) {
    Logger.log('PurchaseBills: BOM reference load skipped: ' + e.message);
    return { items: [], approvedEstimatedTotal: 0 };
  }
}

function loadPurchaseReferenceCatalogs_(bills, prs) {
  bills = Array.isArray(bills) ? bills : loadAllPurchaseBills_();
  prs = Array.isArray(prs) ? prs : loadAllPurchaseRequests_();

  var billedByPoNorm = {};
  for (var bi = 0; bi < bills.length; bi++) {
    var b = bills[bi];
    if (!b || !b.poRef || b.recordState === 'REVERSED' || b.paymentStatus === 'Rejected') continue;
    var pNorm = normalizePurchaseMatchKey_(b.poRef);
    billedByPoNorm[pNorm] = purchaseRound2_((billedByPoNorm[pNorm] || 0) + (Number(b.totalAmount) || 0));
  }

  var poMap = {};
  var poList = [];
  var upsertPo = function(rec) {
    var ref = purchaseTrim_(rec.poRef);
    if (!ref) return;
    var norm = normalizePurchaseMatchKey_(ref);
    if (!poMap[norm]) {
      var billedToDate = billedByPoNorm[norm] || 0;
      var poAmt = purchaseRound2_(Math.max(0, Number(rec.poAmount) || 0));
      poMap[norm] = {
        poRef: ref,
        poNorm: norm,
        sourceType: rec.sourceType || 'SCPS_3',
        supplier: purchaseTrim_(rec.supplier),
        department: rec.department || '',
        projectId: purchaseTrim_(rec.projectId),
        mouldNo: purchaseTrim_(rec.mouldNo),
        poDate: parsePurchaseDateIso_(rec.poDate),
        poAmount: poAmt,
        description: purchaseTrim_(rec.description),
        billedToDate: billedToDate,
        remainingPoBalance: purchaseRound2_(poAmt - billedToDate)
      };
      poList.push(poMap[norm]);
    } else if (Number(rec.poAmount) > poMap[norm].poAmount) {
      poMap[norm].poAmount = purchaseRound2_(rec.poAmount);
      poMap[norm].remainingPoBalance = purchaseRound2_(poMap[norm].poAmount - poMap[norm].billedToDate);
    }
  };

  // 1. Existing SCPS_3_Purchase Orders (from Reporting Workbook)
  try {
    var scps3 = (typeof readSheetData === 'function') ? readSheetData('SCPS_3_Purchase Orders') : null;
    if (scps3 && Array.isArray(scps3.rows)) {
      for (var i = 0; i < scps3.rows.length; i++) {
        var r3 = scps3.rows[i];
        var amt3 = parseMouldNum(r3.PO_Amount_INR || r3.Order_Value_INR);
        if (amt3 <= 0) amt3 = parseMouldNum(r3.Quantity) * parseMouldNum(r3.Unit_Price_INR);
        upsertPo({
          poRef: r3.PO_ID || r3.PO_No,
          sourceType: 'SCPS_3',
          supplier: r3.Supplier_ID || r3.Supplier_Name || '',
          department: 'SUPPLY_CHAIN',
          poDate: r3.Order_Date,
          poAmount: amt3,
          description: r3.Item_Code || 'SCPS Purchase Order'
        });
      }
    }
  } catch (e3) {}

  // 2. Project_Cost_Entries POs (ProjectCosting)
  try {
    if (typeof loadAllRawProjectEntries === 'function') {
      var peList = loadAllRawProjectEntries() || [];
      for (var pei = 0; pei < peList.length; pei++) {
        var pe = peList[pei];
        if (pe && pe.poNumber && parseMouldNum(pe.poCost) > 0) {
          upsertPo({
            poRef: pe.poNumber,
            sourceType: 'PROJECT_PO',
            department: 'PRODUCTION',
            projectId: pe.projectId,
            mouldNo: pe.mouldNo,
            poDate: pe.poDate,
            poAmount: parseMouldNum(pe.poCost),
            description: pe.description || 'Project PO'
          });
        }
      }
    }
  } catch (ePe) {}

  // 3. Mould_PO_Transactions POs (MouldCosting)
  try {
    if (typeof loadMouldPortalTransactions === 'function') {
      var mtList = loadMouldPortalTransactions() || [];
      for (var mti = 0; mti < mtList.length; mti++) {
        var mt = mtList[mti];
        if (mt && mt.poNumber && parseMouldNum(mt.poCost) > 0) {
          upsertPo({
            poRef: mt.poNumber,
            sourceType: 'MOULD_PO',
            department: validatePurchaseDepartmentKey_(mt.department) || 'PRODUCTION',
            mouldNo: mt.mouldNo,
            poDate: mt.poDate,
            poAmount: parseMouldNum(mt.poCost),
            description: mt.description || 'Mould PO'
          });
        }
      }
    }
  } catch (eMt) {}

  // 4. POs issued from approved Purchase Requests
  for (var pri = 0; pri < prs.length; pri++) {
    var pr = prs[pri];
    if (pr && pr.linkedPoRef && Number(pr.poCommittedAmount) > 0) {
      upsertPo({
        poRef: pr.linkedPoRef,
        sourceType: 'PR_PO',
        supplier: pr.poSupplier,
        department: pr.department,
        projectId: pr.projectId,
        mouldNo: pr.mouldNo,
        poDate: pr.poDate,
        poAmount: pr.poCommittedAmount,
        description: pr.itemTitle + ' (' + pr.prId + ')'
      });
    }
  }

  // Suppliers from SCPS_2_Supplier Register
  var suppliers = [];
  try {
    var sc2 = (typeof readSheetData === 'function') ? readSheetData('SCPS_2_Supplier Register') : null;
    if (sc2 && Array.isArray(sc2.rows)) {
      for (var si = 0; si < sc2.rows.length; si++) {
        var sr = sc2.rows[si];
        var sName = purchaseTrim_(sr.Supplier_Name || sr.Supplier || sr.Vendor || sr.Supplier_ID);
        if (sName) {
          suppliers.push({
            supplierId: purchaseTrim_(sr.Supplier_ID || ('SUP-' + (si + 1))),
            supplierName: sName
          });
        }
      }
    }
  } catch (eSup) {}

  // Legacy FA_3_Supplier Invoices (read-only reference only)
  var legacyInvoices = [];
  try {
    var fa3 = (typeof readSheetData === 'function') ? readSheetData('FA_3_Supplier Invoices') : null;
    if (fa3 && Array.isArray(fa3.rows)) {
      legacyInvoices = fa3.rows;
    }
  } catch (eFa3) {}

  // Projects (Projects_Master)
  var projects = [];
  try {
    if (typeof loadAllRawProjects === 'function') {
      projects = (loadAllRawProjects() || []).map(function(p) {
        return { projectId: String(p.projectId), projectName: String(p.projectName || p.projectId) };
      });
    }
  } catch (eProj) {}

  // Moulds
  var moulds = [];
  try {
    if (typeof loadBaseMouldRecords === 'function') {
      moulds = (loadBaseMouldRecords() || []).map(function(m) {
        return { mouldNo: String(m.mouldNo), mouldName: String(m.mouldName || ''), customer: String(m.customer || '') };
      });
    }
  } catch (eMld) {}

  var bomInfo = loadBomReferenceItemsSafe_();

  return {
    poMap: poMap,
    poSources: poList,
    suppliers: suppliers,
    legacyInvoices: legacyInvoices,
    projects: projects,
    moulds: moulds,
    bomItems: bomInfo.items,
    bomApprovedEstimatedTotal: bomInfo.approvedEstimatedTotal
  };
}

function validateExplicitRecordLinks_(payload, catalogs) {
  var projectId = purchaseTrim_(payload.projectId);
  var mouldNo = purchaseTrim_(payload.mouldNo);
  var bomStableKey = purchaseTrim_(payload.bomStableKey);

  if (projectId) {
    var hasProj = catalogs.projects.some(function(p) { return p.projectId === projectId; });
    if (!hasProj) {
      return errorResponse('INVALID_PROJECT_LINK', 'Project ID "' + projectId + '" was not found in Projects_Master. Links must use an existing Project ID.');
    }
  }
  if (mouldNo) {
    var hasMould = catalogs.moulds.some(function(m) { return m.mouldNo === mouldNo; });
    if (!hasMould) {
      return errorResponse('INVALID_MOULD_LINK', 'Mould No. "' + mouldNo + '" was not found in recognized mould records.');
    }
  }
  if (bomStableKey) {
    var hasBom = catalogs.bomItems.some(function(b) { return b.stableKey === bomStableKey; });
    if (!hasBom) {
      return errorResponse('INVALID_BOM_LINK', 'BOM Stable Key "' + bomStableKey + '" was not found in BOM Items.');
    }
  }
  return null;
}

// ─── 4. Bill Lifecycle Enrichment, Summary Metrics & Re-Sync Helpers ──────────

function enrichBillForView_(bill, poMap, policy, todayIso) {
  var clone = JSON.parse(JSON.stringify(bill));
  var total = purchaseRound2_(Number(clone.totalAmount) || 0);
  var paid = purchaseRound2_(Number(clone.paidAmount) || 0);
  var balance = Math.max(0, purchaseRound2_(total - paid));
  clone.totalAmount = total;
  clone.paidAmount = paid;
  clone.balanceDue = balance;

  var activeUnpaid = balance > 0 && clone.recordState !== 'REVERSED' &&
    clone.paymentStatus !== 'Rejected' && clone.paymentStatus !== 'Paid' && clone.paymentStatus !== 'Reversed';

  var dueRef = clone.creditDueDate || clone.dueDate || '';
  var daysUntil = dueRef ? diffDaysIso_(todayIso, dueRef) : null;
  clone.daysUntilDue = daysUntil;
  clone.isOverdue = activeUnpaid && daysUntil !== null && daysUntil < 0;
  clone.isDueSoon = activeUnpaid && daysUntil !== null && daysUntil >= 0 && daysUntil <= (policy.dueSoonWindowDays || 7);
  clone.effectiveDueLabel = clone.isOverdue
    ? ('Overdue by ' + Math.abs(daysUntil) + 'd')
    : (daysUntil === 0 && activeUnpaid ? 'Due Today' : (daysUntil !== null && activeUnpaid ? ('Due in ' + daysUntil + 'd') : '—'));

  if (clone.poRef) {
    var poNorm = normalizePurchaseMatchKey_(clone.poRef);
    var poMeta = poMap[poNorm];
    clone.poBilledToDate = poMeta ? poMeta.billedToDate : total;
    clone.poApprovedAmountLive = poMeta ? poMeta.poAmount : (Number(clone.poApprovedAmount) || 0);
    clone.poRemainingBalance = purchaseRound2_(clone.poApprovedAmountLive - clone.poBilledToDate);
  } else {
    clone.poBilledToDate = 0;
    clone.poApprovedAmountLive = 0;
    clone.poRemainingBalance = 0;
  }

  clone.isDemoRecord = Boolean(clone.isDemoRecord);
  clone.cgstAmount = purchaseRound2_(Number(clone.cgstAmount) || 0);
  clone.sgstAmount = purchaseRound2_(Number(clone.sgstAmount) || 0);
  clone.reverseChargeTaxAmount = purchaseRound2_(Number(clone.reverseChargeTaxAmount) || 0);
  clone.rcmCgstAmount = purchaseRound2_(Number(clone.rcmCgstAmount) || 0);
  clone.rcmSgstAmount = purchaseRound2_(Number(clone.rcmSgstAmount) || 0);
  clone.paymentTermLabel = purchaseTrim_(clone.paymentTermLabel);
  clone.paymentMethod = purchaseTrim_(clone.paymentMethod) || (clone.settlementMode === 'CREDIT_TRANSFER' ? 'CREDIT_TRANSFER' : 'STANDARD');
  clone.paymentRunCadence = purchaseTrim_(clone.paymentRunCadence) || (clone.porterCycleDaysApplied ? (clone.porterCycleDaysApplied + '_DAY_PAYMENT_RUN') : '');
  clone.scheduledPaymentRunDate = parsePurchaseDateIso_(clone.scheduledPaymentRunDate);
  clone.settlementStatus = clone.paymentStatus === 'Paid' ? 'SETTLED' : (paid > 0 ? 'PARTIALLY_SETTLED' : 'UNSETTLED');
  clone.prStatusNote = purchaseTrim_(clone.prStatusNote) || (clone.prId ? ('LINKED:' + clone.prId) : 'PR_NOT_LINKED_CONFIRMATION_NEEDED');
  clone.poStatusNote = purchaseTrim_(clone.poStatusNote);
  clone.reviewStatus = purchaseTrim_(clone.reviewStatus) || 'VERIFIED';
  clone.uncertainFields = Array.isArray(clone.uncertainFields) ? clone.uncertainFields : [];
  clone.lines = Array.isArray(clone.lines) ? clone.lines : [];
  clone.supportingDocs = Array.isArray(clone.supportingDocs) ? clone.supportingDocs : [];
  clone.poLines = Array.isArray(clone.poLines) ? clone.poLines : [];
  clone.sourceFileName = purchaseTrim_(clone.sourceFileName);
  clone.sourcePageCount = Number(clone.sourcePageCount) || 0;
  clone.sourcePageRefs = purchaseTrim_(clone.sourcePageRefs);

  return clone;
}

function buildPurchaseDashboardSummary_(enrichedBills, enrichedPrs, payments, catalogs, policy) {
  var sum = {
    totalBillsCount: 0,
    poBackedCount: 0,
    nonPoCount: 0,
    totalBilledAmount: 0,
    poBackedBilledAmount: 0,
    nonPoBilledAmount: 0,
    reverseChargeTaxTotal: 0,
    unpaidBillsCount: 0,
    unpaidAmount: 0,
    dueSoonCount: 0,
    dueSoonAmount: 0,
    overdueCount: 0,
    overdueAmount: 0,
    awaitingReviewCount: 0,
    paidTotalAmount: 0,
    prAwaitingApprovalCount: 0,
    prTotalEstimatedAmount: 0,
    poCommittedTotalAmount: 0,
    bomApprovedEstimatedTotal: catalogs.bomApprovedEstimatedTotal || 0,
    byDepartment: {},
    porterCycleDays: policy.porterCycleDays,
    dueSoonWindowDays: policy.dueSoonWindowDays
  };

  for (var i = 0; i < enrichedBills.length; i++) {
    var b = enrichedBills[i];
    if (b.recordState === 'REVERSED' || b.paymentStatus === 'Rejected') continue;
    sum.totalBillsCount++;
    sum.totalBilledAmount = purchaseRound2_(sum.totalBilledAmount + b.totalAmount);
    sum.reverseChargeTaxTotal = purchaseRound2_(sum.reverseChargeTaxTotal + (Number(b.reverseChargeTaxAmount) || 0));
    if (b.reviewStatus && b.reviewStatus !== 'VERIFIED' && b.reviewStatus !== 'REVIEWED_CORRECTED') {
      sum.awaitingReviewCount++;
    } else if (Array.isArray(b.uncertainFields) && b.uncertainFields.some(function(u) { return !u.reviewed; })) {
      sum.awaitingReviewCount++;
    }
    if (b.billMode === 'PO_BACKED') {
      sum.poBackedCount++;
      sum.poBackedBilledAmount = purchaseRound2_(sum.poBackedBilledAmount + b.totalAmount);
    } else {
      sum.nonPoCount++;
      sum.nonPoBilledAmount = purchaseRound2_(sum.nonPoBilledAmount + b.totalAmount);
    }

    if (b.balanceDue > 0) {
      sum.unpaidBillsCount++;
      sum.unpaidAmount = purchaseRound2_(sum.unpaidAmount + b.balanceDue);
    }
    if (b.isDueSoon) {
      sum.dueSoonCount++;
      sum.dueSoonAmount = purchaseRound2_(sum.dueSoonAmount + b.balanceDue);
    }
    if (b.isOverdue) {
      sum.overdueCount++;
      sum.overdueAmount = purchaseRound2_(sum.overdueAmount + b.balanceDue);
    }

    var dk = b.department || 'FINANCE';
    if (!sum.byDepartment[dk]) {
      sum.byDepartment[dk] = { department: dk, count: 0, billed: 0, paid: 0, unpaid: 0, overdue: 0 };
    }
    sum.byDepartment[dk].count++;
    sum.byDepartment[dk].billed = purchaseRound2_(sum.byDepartment[dk].billed + b.totalAmount);
    sum.byDepartment[dk].paid = purchaseRound2_(sum.byDepartment[dk].paid + b.paidAmount);
    sum.byDepartment[dk].unpaid = purchaseRound2_(sum.byDepartment[dk].unpaid + b.balanceDue);
    if (b.isOverdue) sum.byDepartment[dk].overdue++;
  }

  for (var pi = 0; pi < payments.length; pi++) {
    sum.paidTotalAmount = purchaseRound2_(sum.paidTotalAmount + (Number(payments[pi].amount) || 0));
  }

  for (var r = 0; r < enrichedPrs.length; r++) {
    var pr = enrichedPrs[r];
    if (pr.status === 'Rejected' || pr.status === 'Cancelled') continue;
    if (pr.status === 'Submitted' || pr.status === 'Finance Review') {
      sum.prAwaitingApprovalCount++;
    }
    sum.prTotalEstimatedAmount = purchaseRound2_(sum.prTotalEstimatedAmount + (Number(pr.estimatedTotal) || 0));
  }

  for (var poIdx = 0; poIdx < catalogs.poSources.length; poIdx++) {
    sum.poCommittedTotalAmount = purchaseRound2_(sum.poCommittedTotalAmount + (Number(catalogs.poSources[poIdx].poAmount) || 0));
  }

  return sum;
}

// ─── 5. Read APIs (Strictly Zero Writes, Zero Emails, Zero Alerts) ──────────

function getPurchaseBillsWorkspaceData(userProfile) {
  var authErr = enforcePurchaseFinanceAccess_(userProfile);
  if (authErr) return authErr;

  var policy = getPurchasePolicyConfig();
  var todayIso = purchaseTodayIso_();
  var rawBills = loadAllPurchaseBills_();
  var rawPrs = loadAllPurchaseRequests_();
  var payments = loadAllPurchasePayments_();
  var auditLog = loadAllPurchaseAuditLog_();
  var catalogs = loadPurchaseReferenceCatalogs_(rawBills, rawPrs);

  var enrichedBills = rawBills.map(function(b) {
    return enrichBillForView_(b, catalogs.poMap, policy, todayIso);
  });

  var summary = buildPurchaseDashboardSummary_(enrichedBills, rawPrs, payments, catalogs, policy);
  var demoSamples = (typeof loadPurchaseDemoSamplesReadOnly_ === 'function')
    ? loadPurchaseDemoSamplesReadOnly_(policy, todayIso, catalogs)
    : { banner: 'DEMO / NOT POSTED / PENDING REVIEW', bills: [], requests: [], poSources: [], auditLog: [], summary: { totalBillsCount: 0, awaitingReviewCount: 0, reverseChargeTaxTotal: 0, totalBilledAmount: 0 } };

  return {
    ok: true,
    data: {
      bills: enrichedBills,
      requests: rawPrs,
      payments: payments,
      auditLog: auditLog.slice(0, 150),
      summary: summary,
      demoSamples: demoSamples,
      policy: policy,
      catalogs: {
        poSources: catalogs.poSources,
        suppliers: catalogs.suppliers,
        projects: catalogs.projects,
        moulds: catalogs.moulds,
        bomItems: catalogs.bomItems,
        legacyInvoicesCount: catalogs.legacyInvoices.length,
        legacyInvoices: catalogs.legacyInvoices,
        departments: Object.keys(DIVISIONS).map(function(k) {
          return { key: k, label: DIVISIONS[k].label, code: DIVISIONS[k].code };
        })
      },
      financialGovernanceNote: 'BOM Estimated Cost, PR Estimates, PO Commitments, Supplier Bills, and Actual Payments are tracked as separate measures with zero double-counting. Opening this page triggers no writes, emails, or budget threshold alerts.'
    }
  };
}

function sanitizePrForDepartmentUser_(pr) {
  return {
    prId: pr.prId,
    department: pr.department,
    requesterEmail: pr.requesterEmail,
    requesterName: pr.requesterName,
    category: pr.category,
    itemTitle: pr.itemTitle,
    specification: pr.specification,
    quantity: pr.quantity,
    uom: pr.uom,
    estimatedUnitPrice: pr.estimatedUnitPrice,
    estimatedTotal: pr.estimatedTotal,
    currency: pr.currency,
    reason: pr.reason,
    neededByDate: pr.neededByDate,
    projectId: pr.projectId,
    jobNumber: pr.jobNumber,
    mouldNo: pr.mouldNo,
    bomStableKey: pr.bomStableKey,
    status: pr.status,
    linkedPoRef: pr.linkedPoRef || '',
    linkedBillCount: Array.isArray(pr.linkedBillIds) ? pr.linkedBillIds.length : 0,
    attachmentFileId: pr.attachmentFileId || '',
    attachmentUrl: pr.attachmentUrl || '',
    attachmentName: pr.attachmentName || '',
    rejectionReason: pr.rejectionReason || '',
    approvedAt: pr.approvedAt || '',
    createdBy: pr.createdBy || '',
    createdAt: pr.createdAt || '',
    updatedAt: pr.updatedAt || ''
  };
}

function getDepartmentPurchaseRequestsData(userProfile, requestedDept) {
  var authErr = enforceAuth(userProfile);
  if (authErr) return authErr;

  var isFinance = canAccessPurchaseFinance_(userProfile);
  var allPrs = loadAllPurchaseRequests_();

  if (isFinance) {
    var deptFilter = validatePurchaseDepartmentKey_(requestedDept);
    var filteredFin = deptFilter ? allPrs.filter(function(r) { return r.department === deptFilter; }) : allPrs;
    var catsFin = loadPurchaseReferenceCatalogs_([], allPrs);
    return {
      ok: true,
      data: {
        isFinance: true,
        department: deptFilter || 'ALL',
        requests: filteredFin,
        catalogs: {
          projects: catsFin.projects,
          moulds: catsFin.moulds,
          bomItems: catsFin.bomItems,
          departments: Object.keys(DIVISIONS).map(function(k) { return { key: k, label: DIVISIONS[k].label }; })
        }
      }
    };
  }

  // Non-Finance Department Head: isolated strictly to own authorized department!
  var userDept = validatePurchaseDepartmentKey_(userProfile.division);
  if (!userDept) {
    return errorResponse('FORBIDDEN', 'Your account has no authorized department for Purchase Requests.');
  }
  if (requestedDept && validatePurchaseDepartmentKey_(requestedDept) && validatePurchaseDepartmentKey_(requestedDept) !== userDept) {
    return errorResponse('FORBIDDEN', 'You can only view or submit Purchase Requests for your own department (' + userDept + ').');
  }

  var ownPrs = allPrs
    .filter(function(pr) { return pr.department === userDept; })
    .map(sanitizePrForDepartmentUser_);

  var projectsSafe = [];
  var mouldsSafe = [];
  try {
    if (typeof loadAllRawProjects === 'function') {
      projectsSafe = (loadAllRawProjects() || []).map(function(p) {
        return { projectId: String(p.projectId), projectName: String(p.projectName || p.projectId) };
      });
    }
    if (typeof loadBaseMouldRecords === 'function') {
      mouldsSafe = (loadBaseMouldRecords() || []).map(function(m) {
        return { mouldNo: String(m.mouldNo), mouldName: String(m.mouldName || '') };
      });
    }
  } catch (eRef) {}

  return {
    ok: true,
    data: {
      isFinance: false,
      confidentialFinanceStripped: true,
      department: userDept,
      departmentLabel: (DIVISIONS[userDept] && DIVISIONS[userDept].label) || userDept,
      requests: ownPrs,
      catalogs: {
        projects: projectsSafe,
        moulds: mouldsSafe,
        departments: [{ key: userDept, label: (DIVISIONS[userDept] && DIVISIONS[userDept].label) || userDept }]
      }
    }
  };
}

// ─── 6. Bill Write, Approval, Payment & Reversal Operations (Finance Only) ───

function checkDuplicateBill_(bills, excludeBillId, supplierName, billNumber, poRef) {
  var supNorm = normalizePurchaseMatchKey_(supplierName);
  var numNorm = normalizePurchaseMatchKey_(billNumber);
  var poNorm = normalizePurchaseMatchKey_(poRef);

  for (var i = 0; i < bills.length; i++) {
    var b = bills[i];
    if (!b || b.billId === excludeBillId) continue;
    if (b.recordState === 'REVERSED' || b.paymentStatus === 'Rejected') continue;
    var bSup = normalizePurchaseMatchKey_(b.supplierName);
    var bNum = normalizePurchaseMatchKey_(b.billNumber);
    var bPo = normalizePurchaseMatchKey_(b.poRef);

    if (supNorm && numNorm && bSup === supNorm && bNum === numNorm) {
      if (!poNorm || !bPo || bPo === poNorm) {
        return b;
      }
    }
    if (poNorm && numNorm && bPo === poNorm && bNum === numNorm) {
      return b;
    }
  }
  return null;
}

function syncLinkedPrTotals_(prId, allBills, allPrs, actor) {
  if (!prId) return;
  var prIdx = -1;
  for (var i = 0; i < allPrs.length; i++) {
    if (allPrs[i].prId === prId) { prIdx = i; break; }
  }
  if (prIdx === -1) return;

  var pr = JSON.parse(JSON.stringify(allPrs[prIdx]));
  var activeLinked = allBills.filter(function(b) {
    return b.prId === prId && b.recordState !== 'REVERSED' && b.paymentStatus !== 'Rejected';
  });

  pr.linkedBillIds = activeLinked.map(function(b) { return b.billId; });
  pr.billedAmountTotal = purchaseRound2_(activeLinked.reduce(function(acc, b) { return acc + (Number(b.totalAmount) || 0); }, 0));
  pr.paidAmountTotal = purchaseRound2_(activeLinked.reduce(function(acc, b) { return acc + (Number(b.paidAmount) || 0); }, 0));

  var oldStatus = pr.status;
  if (activeLinked.length > 0 && pr.status === 'Ordered') {
    pr.status = 'Bill Received';
  }
  if (activeLinked.length > 0 && (pr.status === 'Bill Received' || pr.status === 'Partially Paid')) {
    var allPaid = activeLinked.every(function(b) { return b.paymentStatus === 'Paid' && b.balanceDue <= 0; });
    if (allPaid && pr.paidAmountTotal > 0) {
      pr.status = 'Paid';
    } else if (pr.paidAmountTotal > 0) {
      pr.status = 'Partially Paid';
    }
  }
  pr.updatedBy = actor ? actor.email : pr.updatedBy;
  pr.updatedAt = purchaseNowIso_();

  persistPurchaseRequest_(pr, allPrs);
  if (oldStatus !== pr.status) {
    appendPurchaseAuditEvent_(actor, 'PR', pr.prId, 'PR_BILL_PAYMENT_SYNC', oldStatus, pr.status,
      pr.billedAmountTotal, pr.linkedBillIds.join(','), 'Synchronized PR status from linked Purchase Bill/Payment.');
  }
}

function savePurchaseBillForUser(userProfile, payload) {
  var authErr = enforcePurchaseFinanceAccess_(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var bills = loadAllPurchaseBills_();
    var prs = loadAllPurchaseRequests_();
    var catalogs = loadPurchaseReferenceCatalogs_(bills, prs);
    var policy = getPurchasePolicyConfig();

    var editBillId = purchaseTrim_(payload.billId);
    var existingBill = null;
    if (editBillId) {
      for (var ei = 0; ei < bills.length; ei++) {
        if (bills[ei].billId === editBillId) { existingBill = bills[ei]; break; }
      }
      if (!existingBill) {
        return errorResponse('NOT_FOUND', 'Purchase Bill "' + editBillId + '" was not found.');
      }
      if (existingBill.recordState === 'LOCKED_APPROVED' || existingBill.recordState === 'LOCKED_PAID' ||
          existingBill.recordState === 'REVERSED' || existingBill.paymentStatus === 'Approved' ||
          existingBill.paymentStatus === 'Partially Paid' || existingBill.paymentStatus === 'Paid' ||
          existingBill.paymentStatus === 'Reversed') {
        return errorResponse('RECORD_LOCKED_CORRECTION_REQUIRED',
          'Approved, Paid, or Reversed bills are protected from silent edits. Use the auditable Reversal / Correction workflow.');
      }
    }

    var billMode = purchaseTrim_(payload.billMode).toUpperCase();
    if (PURCHASE_CONSTANTS.BILL_MODES.indexOf(billMode) === -1) {
      return errorResponse('INVALID_INPUT', 'Bill mode must be PO_BACKED or NON_PO.');
    }

    var category = purchaseTrim_(payload.category).toUpperCase() || (billMode === 'NON_PO' ? 'PORTER_DELIVERY' : 'STEEL_RAW_MATERIAL');
    if (PURCHASE_CONSTANTS.BILL_CATEGORIES.indexOf(category) === -1) {
      return errorResponse('INVALID_INPUT', 'Invalid bill category "' + category + '".');
    }

    var department = validatePurchaseDepartmentKey_(payload.department);
    if (!department) {
      return errorResponse('INVALID_INPUT', 'Valid department is required.');
    }

    var supplierName = purchaseTrim_(payload.supplierName);
    if (!supplierName) {
      return errorResponse('INVALID_INPUT', 'Supplier / service provider name is required.');
    }

    var billNumber = purchaseTrim_(payload.billNumber);
    if (!billNumber) {
      return errorResponse('INVALID_INPUT', 'Supplier bill / invoice number is required.');
    }

    var billDate = parsePurchaseDateIso_(payload.billDate);
    if (!billDate) {
      return errorResponse('INVALID_INPUT', 'Valid Bill Date (YYYY-MM-DD) is required.');
    }

    var currency = purchaseTrim_(payload.currency).toUpperCase() || policy.defaultCurrency || 'INR';
    if (PURCHASE_CONSTANTS.CURRENCIES.indexOf(currency) === -1) {
      return errorResponse('INVALID_INPUT', 'Unsupported currency "' + currency + '".');
    }

    var baseAmount = purchaseRound2_(Number(payload.baseAmount));
    var taxAmount = payload.taxAmount !== undefined && payload.taxAmount !== '' ? purchaseRound2_(Number(payload.taxAmount)) : 0;
    if (!isFinite(baseAmount) || baseAmount <= 0) {
      return errorResponse('INVALID_INPUT', 'Bill base amount must be greater than zero.');
    }
    if (!isFinite(taxAmount) || taxAmount < 0) {
      return errorResponse('INVALID_INPUT', 'Tax amount cannot be negative.');
    }
    var totalAmount = purchaseRound2_(baseAmount + taxAmount);

    var linkErr = validateExplicitRecordLinks_(payload, catalogs);
    if (linkErr) return linkErr;

    var prId = purchaseTrim_(payload.prId);
    if (prId) {
      var prFound = prs.some(function(r) { return r.prId === prId; });
      if (!prFound) {
        return errorResponse('INVALID_PR_LINK', 'Purchase Request "' + prId + '" does not exist.');
      }
    }

    var attRes = validateAttachmentInput_(payload);
    if (!attRes.ok) return attRes.error;

    var poRef = purchaseTrim_(payload.poRef);
    var poSourceType = '';
    var poApprovedAmount = 0;
    var varianceApproved = Boolean(payload.varianceApproved);
    var varianceAmount = 0;
    var varianceReason = purchaseTrim_(payload.varianceReason);

    if (billMode === 'PO_BACKED') {
      if (!poRef) {
        return errorResponse('PO_REQUIRED', 'PO-backed bills require a Purchase Order (PO) reference.');
      }
      var poNorm = normalizePurchaseMatchKey_(poRef);
      var catalogPo = catalogs.poMap[poNorm];
      if (catalogPo) {
        poSourceType = catalogPo.sourceType;
        poApprovedAmount = catalogPo.poAmount;
      } else {
        poSourceType = 'VERIFIED_EXTERNAL_PO';
        poApprovedAmount = purchaseRound2_(Number(payload.poApprovedAmount));
        if (!isFinite(poApprovedAmount) || poApprovedAmount <= 0) {
          return errorResponse('PO_AMOUNT_REQUIRED', 'PO "' + poRef + '" was not found in PO sheets. Provide the explicit verified PO Approved Amount (> 0).');
        }
      }
    } else {
      poRef = '';
      poSourceType = '';
    }

    // Duplicate Check across supplier + billNumber (+ PO ref)
    var dup = checkDuplicateBill_(bills, editBillId, supplierName, billNumber, poRef);
    if (dup) {
      return errorResponse('DUPLICATE_BILL',
        'Duplicate bill prevented: Supplier "' + supplierName + '" already has active bill "' +
        billNumber + '" (' + dup.billId + (dup.poRef ? (' on PO ' + dup.poRef) : '') + ').');
    }

    // Partial Billing & Over-PO Variance Gate
    if (billMode === 'PO_BACKED' && poApprovedAmount > 0) {
      var existingBilled = 0;
      for (var bi = 0; bi < bills.length; bi++) {
        var bItem = bills[bi];
        if (!bItem || bItem.billId === editBillId) continue;
        if (bItem.recordState === 'REVERSED' || bItem.paymentStatus === 'Rejected') continue;
        if (normalizePurchaseMatchKey_(bItem.poRef) === normalizePurchaseMatchKey_(poRef)) {
          existingBilled += (Number(bItem.totalAmount) || 0);
        }
      }
      existingBilled = purchaseRound2_(existingBilled);
      var newCumulative = purchaseRound2_(existingBilled + totalAmount);
      if (newCumulative > poApprovedAmount + 0.01) {
        if (!varianceApproved || !varianceReason) {
          return errorResponse('PO_VARIANCE_APPROVAL_REQUIRED',
            'Billing ' + totalAmount + ' brings PO "' + poRef + '" cumulative billed to ' + newCumulative +
            ', exceeding PO amount ' + poApprovedAmount + ' (existing billed: ' + existingBilled + '). Approve variance with a documented reason to proceed.');
        }
        varianceAmount = purchaseRound2_(newCumulative - poApprovedAmount);
      } else {
        varianceApproved = false;
      }
    }

    // Non-PO validation & payment cycle logic (Porter 15-day / Courier Credit Transfer)
    var serviceStart = parsePurchaseDateIso_(payload.servicePeriodStart);
    var serviceEnd = parsePurchaseDateIso_(payload.servicePeriodEnd);
    var dueDate = parsePurchaseDateIso_(payload.dueDate);
    var creditDueDate = parsePurchaseDateIso_(payload.creditDueDate);
    var nonPoReason = purchaseTrim_(payload.nonPoReason);
    var creditSettlementRef = purchaseTrim_(payload.creditSettlementRef);
    var settlementMode = 'STANDARD';
    var porterCycleDaysApplied = 0;

    if (billMode === 'NON_PO') {
      if (!nonPoReason) {
        return errorResponse('REASON_REQUIRED', 'Non-PO bills require an explicit business reason / category explanation.');
      }
      if (category === 'PORTER_DELIVERY') {
        if (!serviceStart && !serviceEnd) {
          return errorResponse('SERVICE_DATES_REQUIRED', 'Porter delivery bills require service date(s) or billing period.');
        }
        var cycleAnchor = serviceEnd || serviceStart || billDate;
        porterCycleDaysApplied = policy.porterCycleDays;
        settlementMode = porterCycleDaysApplied + '_DAY_CYCLE';
        if (!dueDate) {
          dueDate = addDaysIso_(cycleAnchor, porterCycleDaysApplied);
        }
      } else if (category === 'COURIER_CHARGES') {
        if (!serviceStart && !serviceEnd) {
          return errorResponse('SERVICE_DATES_REQUIRED', 'Courier bills require the service / billing period start or end date.');
        }
        settlementMode = 'CREDIT_TRANSFER';
        creditDueDate = creditDueDate || dueDate;
        if (!creditDueDate) {
          return errorResponse('DUE_DATE_REQUIRED', 'Courier credit-transfer bills require an explicit Credit / Settlement Due Date.');
        }
        if (!creditSettlementRef) {
          return errorResponse('SETTLEMENT_REF_REQUIRED', 'Courier bills require a credit-transfer settlement or consignment batch reference.');
        }
        dueDate = creditDueDate;
      } else if (!dueDate) {
        dueDate = billDate;
      }
    } else if (!dueDate) {
      dueDate = billDate;
    }

    var reqStatus = purchaseTrim_(payload.paymentStatus);
    var initialStatus = (reqStatus === 'Draft') ? 'Draft' : 'Pending Approval';
    var nowIso = purchaseNowIso_();

    var record = {
      billId: existingBill ? existingBill.billId : purchaseGenId_('BILL'),
      billMode: billMode,
      category: category,
      department: department,
      supplierId: purchaseTrim_(payload.supplierId),
      supplierName: supplierName,
      poRef: poRef,
      poSourceType: poSourceType,
      poApprovedAmount: poApprovedAmount,
      prId: prId,
      projectId: purchaseTrim_(payload.projectId),
      jobNumber: purchaseTrim_(payload.jobNumber),
      mouldNo: purchaseTrim_(payload.mouldNo),
      bomStableKey: purchaseTrim_(payload.bomStableKey),
      billNumber: billNumber,
      billDate: billDate,
      servicePeriodStart: serviceStart,
      servicePeriodEnd: serviceEnd,
      dueDate: dueDate,
      porterCycleDaysApplied: porterCycleDaysApplied,
      settlementMode: settlementMode,
      creditSettlementRef: creditSettlementRef,
      creditTransferBankRef: purchaseTrim_(payload.creditTransferBankRef),
      creditDueDate: creditDueDate,
      nonPoReason: nonPoReason,
      currency: currency,
      baseAmount: baseAmount,
      taxAmount: taxAmount,
      cgstAmount: purchaseRound2_(Number(payload.cgstAmount) || 0),
      sgstAmount: purchaseRound2_(Number(payload.sgstAmount) || 0),
      reverseChargeTaxAmount: purchaseRound2_(Number(payload.reverseChargeTaxAmount) || 0),
      rcmCgstAmount: purchaseRound2_(Number(payload.rcmCgstAmount) || 0),
      rcmSgstAmount: purchaseRound2_(Number(payload.rcmSgstAmount) || 0),
      totalAmount: totalAmount,
      paidAmount: 0,
      balanceDue: totalAmount,
      paymentStatus: initialStatus,
      settlementStatus: 'UNSETTLED',
      paymentTermLabel: purchaseTrim_(payload.paymentTermLabel),
      paymentMethod: purchaseTrim_(payload.paymentMethod) || (settlementMode === 'CREDIT_TRANSFER' ? 'CREDIT_TRANSFER' : 'STANDARD'),
      paymentRunCadence: purchaseTrim_(payload.paymentRunCadence) || (porterCycleDaysApplied ? (porterCycleDaysApplied + '_DAY_PAYMENT_RUN') : ''),
      scheduledPaymentRunDate: parsePurchaseDateIso_(payload.scheduledPaymentRunDate),
      prStatusNote: prId ? ('LINKED:' + prId) : (purchaseTrim_(payload.prStatusNote) || 'PR_NOT_LINKED_CONFIRMATION_NEEDED'),
      poStatusNote: purchaseTrim_(payload.poStatusNote),
      reviewStatus: purchaseTrim_(payload.reviewStatus) || (varianceApproved ? 'PO_VARIANCE_REVIEW' : 'VERIFIED'),
      uncertainFields: Array.isArray(payload.uncertainFields) ? payload.uncertainFields : (existingBill && Array.isArray(existingBill.uncertainFields) ? existingBill.uncertainFields : []),
      lines: Array.isArray(payload.lines) ? payload.lines : (existingBill && Array.isArray(existingBill.lines) ? existingBill.lines : []),
      supportingDocs: Array.isArray(payload.supportingDocs) ? payload.supportingDocs : (existingBill && Array.isArray(existingBill.supportingDocs) ? existingBill.supportingDocs : []),
      sourceFileName: purchaseTrim_(payload.sourceFileName),
      sourcePageCount: Number(payload.sourcePageCount) || 0,
      sourcePageRefs: purchaseTrim_(payload.sourcePageRefs),
      isDemoRecord: false,
      recordState: 'ACTIVE',
      varianceApproved: varianceApproved,
      varianceAmount: varianceAmount,
      varianceReason: varianceReason,
      varianceApprovedBy: varianceApproved ? userProfile.email : '',
      supersedesBillId: existingBill ? existingBill.supersedesBillId : '',
      reversedById: existingBill ? existingBill.reversedById : '',
      attachmentFileId: attRes.attachmentFileId,
      attachmentUrl: attRes.attachmentUrl,
      attachmentName: attRes.attachmentName,
      notes: purchaseTrim_(payload.notes),
      createdBy: existingBill ? existingBill.createdBy : userProfile.email,
      createdAt: existingBill ? existingBill.createdAt : nowIso,
      approvedBy: '',
      approvedAt: '',
      updatedBy: userProfile.email,
      updatedAt: nowIso
    };

    persistPurchaseBill_(record, bills);
    var updatedBills = loadAllPurchaseBills_();
    if (record.prId) {
      syncLinkedPrTotals_(record.prId, updatedBills, prs, userProfile);
    }

    appendPurchaseAuditEvent_(userProfile, 'BILL', record.billId,
      existingBill ? 'BILL_UPDATED' : 'BILL_CREATED',
      existingBill ? existingBill.paymentStatus : '',
      record.paymentStatus,
      record.totalAmount,
      [record.poRef, record.prId, record.projectId, record.mouldNo, record.bomStableKey].filter(Boolean).join(','),
      (record.billMode + ' ' + record.category + ' bill #' + record.billNumber + (varianceApproved ? (' (PO variance approved: ' + varianceReason + ')') : '')));

    return {
      ok: true,
      data: record,
      message: (existingBill ? 'Updated ' : 'Recorded ') + 'Purchase Bill ' + record.billId + ' (' + record.billNumber + ').'
    };
  } finally {
    lock.releaseLock();
  }
}

function approveOrRejectPurchaseBillForUser(userProfile, billId, decision, note) {
  var authErr = enforcePurchaseFinanceAccess_(userProfile);
  if (authErr) return authErr;

  var cleanId = purchaseTrim_(billId);
  var dec = purchaseTrim_(decision).toUpperCase();
  var cleanNote = purchaseTrim_(note);
  if (!cleanId || (dec !== 'APPROVE' && dec !== 'REJECT')) {
    return errorResponse('INVALID_INPUT', 'Valid Bill ID and decision (APPROVE or REJECT) are required.');
  }
  if (dec === 'REJECT' && !cleanNote) {
    return errorResponse('REASON_REQUIRED', 'A rejection reason is required.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var bills = loadAllPurchaseBills_();
    var target = null;
    for (var i = 0; i < bills.length; i++) {
      if (bills[i].billId === cleanId) { target = bills[i]; break; }
    }
    if (!target) return errorResponse('NOT_FOUND', 'Purchase Bill "' + cleanId + '" was not found.');
    if (target.paymentStatus !== 'Draft' && target.paymentStatus !== 'Pending Approval') {
      return errorResponse('INVALID_TRANSITION', 'Only Draft or Pending Approval bills can be approved or rejected (current: ' + target.paymentStatus + ').');
    }

    var fromStatus = target.paymentStatus;
    var updated = JSON.parse(JSON.stringify(target));
    var nowIso = purchaseNowIso_();

    if (dec === 'APPROVE') {
      updated.paymentStatus = 'Approved';
      updated.recordState = 'LOCKED_APPROVED';
      updated.approvedBy = userProfile.email;
      updated.approvedAt = nowIso;
      if (cleanNote) updated.notes = (updated.notes ? (updated.notes + ' | ') : '') + '[Approval] ' + cleanNote;
    } else {
      updated.paymentStatus = 'Rejected';
      updated.recordState = 'REJECTED';
      updated.notes = (updated.notes ? (updated.notes + ' | ') : '') + '[Rejected] ' + cleanNote;
    }
    updated.updatedBy = userProfile.email;
    updated.updatedAt = nowIso;

    persistPurchaseBill_(updated, bills);
    var updatedBills = loadAllPurchaseBills_();
    if (updated.prId) {
      syncLinkedPrTotals_(updated.prId, updatedBills, loadAllPurchaseRequests_(), userProfile);
    }

    appendPurchaseAuditEvent_(userProfile, 'BILL', updated.billId,
      dec === 'APPROVE' ? 'BILL_APPROVED' : 'BILL_REJECTED',
      fromStatus, updated.paymentStatus, updated.totalAmount, updated.poRef || '',
      cleanNote || ('Bill ' + updated.paymentStatus));

    return { ok: true, data: updated, message: 'Bill ' + updated.billId + ' marked ' + updated.paymentStatus + '.' };
  } finally {
    lock.releaseLock();
  }
}

function recordPurchaseBillPaymentForUser(userProfile, payload) {
  var authErr = enforcePurchaseFinanceAccess_(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var billId = purchaseTrim_(payload.billId);
  var paymentDate = parsePurchaseDateIso_(payload.paymentDate);
  var amount = purchaseRound2_(Number(payload.amount));
  var method = purchaseTrim_(payload.paymentMethod).toUpperCase() || 'CREDIT_TRANSFER';
  var ref = purchaseTrim_(payload.paymentReference);
  var notes = purchaseTrim_(payload.notes);

  if (!billId) return errorResponse('INVALID_INPUT', 'Bill ID is required.');
  if (!paymentDate) return errorResponse('INVALID_INPUT', 'Valid Payment Date (YYYY-MM-DD) is required.');
  if (!isFinite(amount) || amount <= 0) return errorResponse('INVALID_INPUT', 'Payment amount must be greater than zero.');
  if (PURCHASE_CONSTANTS.PAYMENT_METHODS.indexOf(method) === -1) {
    return errorResponse('INVALID_INPUT', 'Unsupported payment method "' + method + '".');
  }
  if (!ref) return errorResponse('INVALID_INPUT', 'Payment / credit-transfer reference (UTR/Ref #) is required.');

  var attRes = validateAttachmentInput_(payload);
  if (!attRes.ok) return attRes.error;

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var bills = loadAllPurchaseBills_();
    var target = null;
    for (var i = 0; i < bills.length; i++) {
      if (bills[i].billId === billId) { target = bills[i]; break; }
    }
    if (!target) return errorResponse('NOT_FOUND', 'Purchase Bill "' + billId + '" not found.');
    if (target.paymentStatus !== 'Approved' && target.paymentStatus !== 'Partially Paid') {
      return errorResponse('BILL_NOT_APPROVED', 'Only Approved or Partially Paid bills can receive payments (current status: ' + target.paymentStatus + ').');
    }

    var currentBalance = Math.max(0, purchaseRound2_(target.totalAmount - (Number(target.paidAmount) || 0)));
    if (amount > currentBalance + 0.01) {
      return errorResponse('OVERPAYMENT_BLOCKED',
        'Payment amount ' + amount + ' exceeds remaining balance due (' + currentBalance + ') on bill ' + billId + '.');
    }

    var newPaid = purchaseRound2_((Number(target.paidAmount) || 0) + amount);
    var newBalance = Math.max(0, purchaseRound2_(target.totalAmount - newPaid));
    var fromStatus = target.paymentStatus;
    var toStatus = newBalance <= 0 ? 'Paid' : 'Partially Paid';

    var payRecord = {
      paymentId: purchaseGenId_('PAY'),
      billId: target.billId,
      prId: target.prId || '',
      poRef: target.poRef || '',
      paymentDate: paymentDate,
      amount: amount,
      currency: target.currency || 'INR',
      paymentMethod: method,
      paymentReference: ref,
      settlementType: target.category === 'COURIER_CHARGES' ? 'CREDIT_TRANSFER_SETTLEMENT' : (newBalance <= 0 ? 'FULL' : 'PARTIAL'),
      attachmentFileId: attRes.attachmentFileId,
      attachmentUrl: attRes.attachmentUrl,
      attachmentName: attRes.attachmentName,
      notes: notes,
      recordedBy: userProfile.email,
      recordedAt: purchaseNowIso_()
    };

    persistPurchasePayment_(payRecord);

    var updatedBill = JSON.parse(JSON.stringify(target));
    updatedBill.paidAmount = newPaid;
    updatedBill.balanceDue = newBalance;
    updatedBill.paymentStatus = toStatus;
    updatedBill.settlementStatus = newBalance <= 0 ? 'SETTLED' : 'PARTIALLY_SETTLED';
    updatedBill.recordState = 'LOCKED_PAID';
    if (method === 'CREDIT_TRANSFER' || updatedBill.category === 'COURIER_CHARGES') {
      updatedBill.creditTransferBankRef = ref;
    }
    updatedBill.updatedBy = userProfile.email;
    updatedBill.updatedAt = purchaseNowIso_();

    persistPurchaseBill_(updatedBill, bills);
    if (updatedBill.prId) {
      syncLinkedPrTotals_(updatedBill.prId, loadAllPurchaseBills_(), loadAllPurchaseRequests_(), userProfile);
    }

    appendPurchaseAuditEvent_(userProfile, 'PAYMENT', payRecord.paymentId, 'PAYMENT_RECORDED',
      fromStatus, toStatus, amount, updatedBill.billId + (updatedBill.poRef ? (',' + updatedBill.poRef) : ''),
      'Paid ' + amount + ' via ' + method + ' (Ref: ' + ref + ')');

    return {
      ok: true,
      data: { payment: payRecord, bill: updatedBill },
      message: 'Payment ' + payRecord.paymentId + ' recorded (' + toStatus + ').'
    };
  } finally {
    lock.releaseLock();
  }
}

function reverseOrCorrectPurchaseBillForUser(userProfile, payload) {
  var authErr = enforcePurchaseFinanceAccess_(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var billId = purchaseTrim_(payload.billId);
  var reason = purchaseTrim_(payload.correctionReason);
  if (!billId || !reason) {
    return errorResponse('INVALID_INPUT', 'Bill ID and an explicit correction/reversal reason are required.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var bills = loadAllPurchaseBills_();
    var target = null;
    for (var i = 0; i < bills.length; i++) {
      if (bills[i].billId === billId) { target = bills[i]; break; }
    }
    if (!target) return errorResponse('NOT_FOUND', 'Purchase Bill "' + billId + '" not found.');
    if (target.recordState === 'REVERSED' || target.paymentStatus === 'Reversed') {
      return errorResponse('ALREADY_REVERSED', 'Bill "' + billId + '" is already reversed.');
    }

    var revBill = JSON.parse(JSON.stringify(target));
    var fromStatus = revBill.paymentStatus;
    var nowIso = purchaseNowIso_();
    revBill.paymentStatus = 'Reversed';
    revBill.recordState = 'REVERSED';
    revBill.notes = (revBill.notes ? (revBill.notes + ' | ') : '') + '[Reversed] ' + reason;
    revBill.updatedBy = userProfile.email;
    revBill.updatedAt = nowIso;

    // If payments already existed on a reversed bill, record an offsetting negative reversal payment ledger line
    if ((Number(revBill.paidAmount) || 0) > 0) {
      persistPurchasePayment_({
        paymentId: purchaseGenId_('PAY-REV'),
        billId: revBill.billId,
        prId: revBill.prId || '',
        poRef: revBill.poRef || '',
        paymentDate: purchaseTodayIso_(),
        amount: -purchaseRound2_(revBill.paidAmount),
        currency: revBill.currency || 'INR',
        paymentMethod: 'OTHER',
        paymentReference: 'REV-' + revBill.billId,
        settlementType: 'REVERSAL',
        attachmentFileId: '',
        attachmentUrl: '',
        attachmentName: '',
        notes: 'Offsetting reversal entry: ' + reason,
        recordedBy: userProfile.email,
        recordedAt: nowIso
      });
    }

    var replacementBill = null;
    if (payload.replacement && typeof payload.replacement === 'object') {
      var repPayload = JSON.parse(JSON.stringify(payload.replacement));
      repPayload.billNumber = purchaseTrim_(repPayload.billNumber) || (target.billNumber + '-CORR');
      // Persist reversal first so duplicate check won't conflict with reversed bill
      persistPurchaseBill_(revBill, bills);
      var saveRep = savePurchaseBillForUser(userProfile, repPayload);
      if (!saveRep.ok) {
        return saveRep;
      }
      replacementBill = saveRep.data;
      replacementBill.supersedesBillId = revBill.billId;
      var latestBills = loadAllPurchaseBills_();
      persistPurchaseBill_(replacementBill, latestBills);
      revBill.reversedById = replacementBill.billId;
      persistPurchaseBill_(revBill, loadAllPurchaseBills_());
    } else {
      persistPurchaseBill_(revBill, bills);
    }

    if (revBill.prId) {
      syncLinkedPrTotals_(revBill.prId, loadAllPurchaseBills_(), loadAllPurchaseRequests_(), userProfile);
    }

    appendPurchaseAuditEvent_(userProfile, 'CORRECTION', revBill.billId, 'BILL_REVERSED',
      fromStatus, 'Reversed', revBill.totalAmount,
      replacementBill ? ('ReplacedBy:' + replacementBill.billId) : '', reason);

    return {
      ok: true,
      data: { reversedBill: revBill, replacementBill: replacementBill },
      message: 'Reversed bill ' + revBill.billId + (replacementBill ? (' and created replacement ' + replacementBill.billId) : '') + '.'
    };
  } finally {
    lock.releaseLock();
  }
}

// ─── 7. Purchase Request (PR) Creation, State Machine & PO/Bill Linkage ─────

function savePurchaseRequestForUser(userProfile, payload) {
  var authErr = enforceAuth(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var isFinance = canAccessPurchaseFinance_(userProfile);
  var requestedDept = validatePurchaseDepartmentKey_(payload.department || userProfile.division);
  if (!requestedDept) {
    return errorResponse('INVALID_INPUT', 'A valid requesting department is required.');
  }

  if (!isFinance) {
    var userDept = validatePurchaseDepartmentKey_(userProfile.division);
    if (!userDept || requestedDept !== userDept) {
      return errorResponse('FORBIDDEN', 'Department users can only create or edit Purchase Requests for their own department (' + (userDept || 'Unassigned') + ').');
    }
  }

  var itemTitle = purchaseTrim_(payload.itemTitle);
  var specification = purchaseTrim_(payload.specification);
  var reason = purchaseTrim_(payload.reason);
  var qty = purchaseRound2_(Number(payload.quantity));
  var estUnit = payload.estimatedUnitPrice !== undefined && payload.estimatedUnitPrice !== ''
    ? purchaseRound2_(Number(payload.estimatedUnitPrice))
    : 0;
  var neededByDate = parsePurchaseDateIso_(payload.neededByDate);
  var category = purchaseTrim_(payload.category).toUpperCase() || 'OTHER';

  if (!itemTitle) return errorResponse('INVALID_INPUT', 'Item title / short description is required.');
  if (PURCHASE_CONSTANTS.PR_CATEGORIES.indexOf(category) === -1) {
    return errorResponse('INVALID_INPUT', 'Unsupported Purchase Request category "' + category + '".');
  }
  if (!isFinite(qty) || qty <= 0) return errorResponse('INVALID_INPUT', 'Requested quantity must be greater than zero.');
  if (!isFinite(estUnit) || estUnit < 0) return errorResponse('INVALID_INPUT', 'Estimated unit price cannot be negative.');
  if (!reason) return errorResponse('INVALID_INPUT', 'Business justification / reason is required.');
  if (!neededByDate) return errorResponse('INVALID_INPUT', 'Valid Needed-By Date (YYYY-MM-DD) is required.');

  var attRes = validateAttachmentInput_(payload);
  if (!attRes.ok) return attRes.error;

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var prs = loadAllPurchaseRequests_();
    var catalogs = loadPurchaseReferenceCatalogs_(loadAllPurchaseBills_(), prs);
    var linkErr = validateExplicitRecordLinks_(payload, catalogs);
    if (linkErr) return linkErr;

    var editPrId = purchaseTrim_(payload.prId);
    var existing = null;
    if (editPrId) {
      for (var i = 0; i < prs.length; i++) {
        if (prs[i].prId === editPrId) { existing = prs[i]; break; }
      }
      if (!existing) return errorResponse('NOT_FOUND', 'Purchase Request "' + editPrId + '" was not found.');
      if (!isFinance && existing.department !== requestedDept) {
        return errorResponse('FORBIDDEN', 'You cannot modify another department\'s Purchase Request.');
      }
      if (existing.status !== 'Draft' && existing.status !== 'Submitted') {
        return errorResponse('RECORD_LOCKED', 'Approved, Ordered, Rejected, or Settled Purchase Requests cannot be silently edited.');
      }
    }

    var submitNow = Boolean(payload.submitNow);
    var newStatus = submitNow ? 'Submitted' : (existing ? existing.status : 'Draft');
    var nowIso = purchaseNowIso_();
    var estTotal = purchaseRound2_(qty * estUnit);

    var prRecord = {
      prId: existing ? existing.prId : purchaseGenId_('PR'),
      department: requestedDept,
      requesterEmail: existing ? existing.requesterEmail : userProfile.email,
      requesterName: purchaseTrim_(payload.requesterName) || (existing ? existing.requesterName : userProfile.email.split('@')[0]),
      category: category,
      itemTitle: itemTitle,
      specification: specification,
      quantity: qty,
      uom: purchaseTrim_(payload.uom) || 'Nos',
      estimatedUnitPrice: estUnit,
      estimatedTotal: estTotal,
      currency: PURCHASE_CONSTANTS.CURRENCIES.indexOf(purchaseTrim_(payload.currency).toUpperCase()) !== -1
        ? purchaseTrim_(payload.currency).toUpperCase() : 'INR',
      reason: reason,
      neededByDate: neededByDate,
      projectId: purchaseTrim_(payload.projectId),
      jobNumber: purchaseTrim_(payload.jobNumber),
      mouldNo: purchaseTrim_(payload.mouldNo),
      bomStableKey: purchaseTrim_(payload.bomStableKey),
      status: newStatus,
      linkedPoRef: existing ? existing.linkedPoRef : '',
      poCommittedAmount: existing ? existing.poCommittedAmount : 0,
      poDate: existing ? existing.poDate : '',
      poSupplier: existing ? existing.poSupplier : '',
      linkedBillIds: existing ? existing.linkedBillIds : [],
      billedAmountTotal: existing ? existing.billedAmountTotal : 0,
      paidAmountTotal: existing ? existing.paidAmountTotal : 0,
      attachmentFileId: attRes.attachmentFileId,
      attachmentUrl: attRes.attachmentUrl,
      attachmentName: attRes.attachmentName,
      financeReviewer: existing ? existing.financeReviewer : '',
      financeReviewNotes: existing ? existing.financeReviewNotes : '',
      rejectionReason: existing ? existing.rejectionReason : '',
      approvedBy: existing ? existing.approvedBy : '',
      approvedAt: existing ? existing.approvedAt : '',
      createdBy: existing ? existing.createdBy : userProfile.email,
      createdAt: existing ? existing.createdAt : nowIso,
      updatedBy: userProfile.email,
      updatedAt: nowIso
    };

    persistPurchaseRequest_(prRecord, prs);
    appendPurchaseAuditEvent_(userProfile, 'PR', prRecord.prId,
      existing ? 'PR_UPDATED' : (submitNow ? 'PR_CREATED_SUBMITTED' : 'PR_DRAFT_SAVED'),
      existing ? existing.status : '', prRecord.status,
      prRecord.estimatedTotal, [prRecord.department, prRecord.projectId, prRecord.mouldNo].filter(Boolean).join(','),
      prRecord.itemTitle + ' (Qty ' + prRecord.quantity + ' ' + prRecord.uom + ')');

    return {
      ok: true,
      data: isFinance ? prRecord : sanitizePrForDepartmentUser_(prRecord),
      message: 'Purchase Request ' + prRecord.prId + ' saved (' + prRecord.status + ').'
    };
  } finally {
    lock.releaseLock();
  }
}

function transitionPurchaseRequestForUser(userProfile, payload) {
  var authErr = enforceAuth(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var prId = purchaseTrim_(payload.prId);
  var targetStatus = purchaseTrim_(payload.targetStatus);
  if (!prId || PURCHASE_CONSTANTS.PR_STATUSES.indexOf(targetStatus) === -1) {
    return errorResponse('INVALID_INPUT', 'Valid Purchase Request ID and target status are required.');
  }

  var isFinance = canAccessPurchaseFinance_(userProfile);
  var userDept = validatePurchaseDepartmentKey_(userProfile.division);

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var prs = loadAllPurchaseRequests_();
    var target = null;
    for (var i = 0; i < prs.length; i++) {
      if (prs[i].prId === prId) { target = prs[i]; break; }
    }
    if (!target) return errorResponse('NOT_FOUND', 'Purchase Request "' + prId + '" was not found.');

    var currentStatus = target.status;
    if (currentStatus === targetStatus) {
      return errorResponse('INVALID_TRANSITION', 'Purchase Request is already in status "' + currentStatus + '".');
    }

    // Segregation of duties & strict allowed transitions
    var allowedMap = {
      'Draft': ['Submitted', 'Cancelled'],
      'Submitted': ['Finance Review', 'Approved', 'Rejected', 'Cancelled'],
      'Finance Review': ['Approved', 'Rejected'],
      'Approved': ['Ordered'],
      'Ordered': ['Bill Received'],
      'Bill Received': ['Partially Paid', 'Paid'],
      'Partially Paid': ['Paid']
    };
    if (!allowedMap[currentStatus] || allowedMap[currentStatus].indexOf(targetStatus) === -1) {
      return errorResponse('INVALID_TRANSITION', 'Cannot transition PR from "' + currentStatus + '" to "' + targetStatus + '".');
    }

    if (!isFinance) {
      if (!userDept || target.department !== userDept) {
        return errorResponse('FORBIDDEN', 'You can only manage Purchase Requests for your own department.');
      }
      if (targetStatus !== 'Submitted' && targetStatus !== 'Cancelled') {
        return errorResponse('FORBIDDEN', 'Only Finance / Executive approvers can move PRs to "' + targetStatus + '".');
      }
    }

    var updated = JSON.parse(JSON.stringify(target));
    var nowIso = purchaseNowIso_();
    var note = purchaseTrim_(payload.note);

    if (targetStatus === 'Finance Review') {
      updated.financeReviewer = userProfile.email;
      if (note) updated.financeReviewNotes = note;
    } else if (targetStatus === 'Approved') {
      updated.approvedBy = userProfile.email;
      updated.approvedAt = nowIso;
      if (note) updated.financeReviewNotes = note;
    } else if (targetStatus === 'Rejected') {
      var rejReason = purchaseTrim_(payload.rejectionReason || note);
      if (!rejReason) {
        return errorResponse('REASON_REQUIRED', 'A rejection reason is required when rejecting a Purchase Request.');
      }
      updated.rejectionReason = rejReason;
    } else if (targetStatus === 'Ordered') {
      var poRef = purchaseTrim_(payload.linkedPoRef);
      var poDate = parsePurchaseDateIso_(payload.poDate) || purchaseTodayIso_();
      var poSup = purchaseTrim_(payload.poSupplier);
      var poCommitted = purchaseRound2_(Number(payload.poCommittedAmount));
      if (!poRef) {
        return errorResponse('PO_REQUIRED', 'Marking a Purchase Request Ordered requires a PO reference.');
      }
      if (!isFinite(poCommitted) || poCommitted <= 0) {
        return errorResponse('PO_AMOUNT_REQUIRED', 'Provide a positive committed PO amount when converting an approved PR to Ordered.');
      }
      updated.linkedPoRef = poRef;
      updated.poCommittedAmount = poCommitted;
      updated.poDate = poDate;
      updated.poSupplier = poSup;
    } else if (targetStatus === 'Bill Received') {
      var billIdLink = purchaseTrim_(payload.billId);
      var bills = loadAllPurchaseBills_();
      var linked = bills.filter(function(b) {
        return (b.prId === prId || (billIdLink && b.billId === billIdLink)) &&
          b.recordState !== 'REVERSED' && b.paymentStatus !== 'Rejected';
      });
      if (linked.length === 0) {
        return errorResponse('BILL_REQUIRED', 'Link an active Purchase Bill before transitioning PR to "Bill Received".');
      }
      if (billIdLink) {
        for (var lb = 0; lb < bills.length; lb++) {
          if (bills[lb].billId === billIdLink && !bills[lb].prId) {
            var bMod = JSON.parse(JSON.stringify(bills[lb]));
            bMod.prId = prId;
            persistPurchaseBill_(bMod, bills);
          }
        }
      }
      var refreshedBills = loadAllPurchaseBills_().filter(function(b) {
        return b.prId === prId && b.recordState !== 'REVERSED' && b.paymentStatus !== 'Rejected';
      });
      updated.linkedBillIds = refreshedBills.map(function(b) { return b.billId; });
      updated.billedAmountTotal = purchaseRound2_(refreshedBills.reduce(function(a, b) { return a + (Number(b.totalAmount) || 0); }, 0));
    } else if (targetStatus === 'Partially Paid') {
      var partialBills = loadAllPurchaseBills_().filter(function(b) {
        return b.prId === prId && b.recordState !== 'REVERSED' && b.paymentStatus !== 'Rejected';
      });
      var partialPaidSum = purchaseRound2_(partialBills.reduce(function(a, b) { return a + (Number(b.paidAmount) || 0); }, 0));
      if (partialBills.length === 0 || partialPaidSum <= 0) {
        return errorResponse('PAYMENT_REQUIRED', 'PR cannot be marked Partially Paid without a posted partial payment on a linked bill.');
      }
      updated.paidAmountTotal = partialPaidSum;
    } else if (targetStatus === 'Paid') {
      var payBills = loadAllPurchaseBills_().filter(function(b) {
        return b.prId === prId && b.recordState !== 'REVERSED' && b.paymentStatus !== 'Rejected';
      });
      if (payBills.length === 0 || !payBills.every(function(b) { return b.paymentStatus === 'Paid' && b.balanceDue <= 0; })) {
        return errorResponse('PAYMENT_REQUIRED', 'PR cannot be marked Paid until all linked active Purchase Bills are fully paid.');
      }
      updated.paidAmountTotal = purchaseRound2_(payBills.reduce(function(a, b) { return a + (Number(b.paidAmount) || 0); }, 0));
    }

    updated.status = targetStatus;
    updated.updatedBy = userProfile.email;
    updated.updatedAt = nowIso;
    persistPurchaseRequest_(updated, prs);

    appendPurchaseAuditEvent_(userProfile, 'PR', updated.prId, 'PR_STATUS_CHANGED',
      currentStatus, targetStatus, updated.poCommittedAmount || updated.estimatedTotal,
      updated.linkedPoRef || '', note || updated.rejectionReason || ('Transition to ' + targetStatus));

    return {
      ok: true,
      data: isFinance ? updated : sanitizePrForDepartmentUser_(updated),
      message: 'Purchase Request ' + updated.prId + ' moved to "' + targetStatus + '".'
    };
  } finally {
    lock.releaseLock();
  }
}

// ─── 8. Policy Updates, Google Drive Attachment Upload & Finance Export ──────

function updatePurchasePolicyConfigForUser(userProfile, payload) {
  var authErr = enforcePurchaseFinanceAccess_(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var days = parseInt(payload.porterCycleDays, 10);
  var soon = parseInt(payload.dueSoonWindowDays, 10);
  var folderId = purchaseTrim_(payload.attachmentsFolderId);

  if (!isFinite(days) || days < 1 || days > 180) {
    return errorResponse('INVALID_INPUT', 'Porter payment cycle days must be between 1 and 180.');
  }
  if (!isFinite(soon) || soon < 1 || soon > 60) {
    return errorResponse('INVALID_INPUT', 'Due-soon window days must be between 1 and 60.');
  }
  if (folderId && !/^[A-Za-z0-9_-]{10,120}$/.test(folderId)) {
    return errorResponse('INVALID_INPUT', 'Attachments Google Drive folder ID format is invalid.');
  }

  var current = getPurchasePolicyConfig();
  var next = {
    porterCycleDays: days,
    dueSoonWindowDays: soon,
    defaultCurrency: PURCHASE_CONSTANTS.CURRENCIES.indexOf(purchaseTrim_(payload.defaultCurrency).toUpperCase()) !== -1
      ? purchaseTrim_(payload.defaultCurrency).toUpperCase() : current.defaultCurrency,
    attachmentsFolderId: folderId,
    connectBillsToThresholdAlerts: false,
    updatedBy: userProfile.email,
    updatedAt: purchaseNowIso_()
  };

  savePurchaseJsonProp_(PROP_KEYS.PURCHASE_POLICY_CONFIG, next);
  appendPurchaseAuditEvent_(userProfile, 'POLICY', 'PURCHASE_POLICY', 'POLICY_UPDATED',
    String(current.porterCycleDays), String(next.porterCycleDays), next.porterCycleDays, '',
    'Updated Porter cycle to ' + next.porterCycleDays + ' days, Due Soon window to ' + next.dueSoonWindowDays + ' days.');

  return { ok: true, data: next, message: 'Purchase policy settings updated.' };
}

function uploadPurchaseAttachmentForUser(userProfile, payload) {
  var authErr = enforceAuth(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var scope = purchaseTrim_(payload.scope).toUpperCase() || 'BILL';
  if (scope !== 'PR' && !canAccessPurchaseFinance_(userProfile)) {
    return errorResponse('FORBIDDEN', 'Only Finance or Admin users can upload Purchase Bill attachments.');
  }

  var fileName = purchaseTrim_(payload.fileName);
  var mimeType = purchaseTrim_(payload.mimeType);
  var b64 = purchaseTrim_(payload.base64Data);
  var allowedMimes = ['application/pdf', 'image/png', 'image/jpeg', 'text/csv',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];

  if (!fileName || !b64 || allowedMimes.indexOf(mimeType) === -1) {
    return errorResponse('INVALID_ATTACHMENT', 'Provide a valid PDF, PNG, JPEG, CSV, or XLSX attachment.');
  }
  var bytes = Utilities.base64Decode(b64);
  if (bytes.length > 5 * 1024 * 1024) {
    return errorResponse('FILE_TOO_LARGE', 'Attachment exceeds 5 MB upload limit.');
  }

  var safeName = fileName.replace(/[\\/:*?"<>|]+/g, '_');
  var blob = Utilities.newBlob(bytes, mimeType, safeName);
  var policy = getPurchasePolicyConfig();
  var file = null;
  if (policy.attachmentsFolderId && typeof DriveApp !== 'undefined') {
    file = DriveApp.getFolderById(policy.attachmentsFolderId).createFile(blob);
  } else if (typeof DriveApp !== 'undefined') {
    file = DriveApp.createFile(blob);
  } else {
    return errorResponse('DRIVE_UNAVAILABLE', 'Google Drive service is unavailable in this environment.');
  }

  return {
    ok: true,
    data: {
      attachmentFileId: file.getId(),
      attachmentUrl: file.getUrl(),
      attachmentName: file.getName()
    }
  };
}

function buildPurchaseBillsCsvForUser(userProfile) {
  var authErr = enforcePurchaseFinanceAccess_(userProfile);
  if (authErr) return authErr;

  var res = getPurchaseBillsWorkspaceData(userProfile);
  if (!res.ok) return res;

  var esc = function(v) {
    var s = String(v === null || v === undefined ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };

  var lines = [[
    'Bill_ID', 'Mode', 'Category', 'Department', 'Supplier', 'Bill_Number', 'Bill_Date',
    'Due_Date', 'PO_Ref', 'PR_ID', 'Project_ID', 'Mould_No', 'BOM_Stable_Key',
    'Currency', 'Base_Amount', 'Tax_Amount', 'Total_Amount', 'Paid_Amount', 'Balance_Due',
    'Payment_Status', 'Settlement_Mode', 'Settlement_Ref', 'Variance_Approved', 'Attachment_URL'
  ].map(esc).join(',')];

  var bills = res.data.bills || [];
  for (var i = 0; i < bills.length; i++) {
    var b = bills[i];
    lines.push([
      b.billId, b.billMode, b.category, b.department, b.supplierName, b.billNumber,
      b.billDate, b.dueDate, b.poRef, b.prId, b.projectId, b.mouldNo, b.bomStableKey,
      b.currency, b.baseAmount, b.taxAmount, b.totalAmount, b.paidAmount, b.balanceDue,
      b.paymentStatus, b.settlementMode, b.creditTransferBankRef || b.creditSettlementRef || '',
      b.varianceApproved ? 'YES' : 'NO', b.attachmentUrl || ''
    ].map(esc).join(','));
  }

  return {
    ok: true,
    data: {
      filename: 'purchase_bills_ledger_' + purchaseTodayIso_() + '.csv',
      csvContent: lines.join('\n')
    }
  };
}

// ─── 9. Finance-Only OCR Uncertainty Review & Audit Corrections ─────────────

function correctPurchaseBillOcrFieldForUser(userProfile, payload) {
  var authErr = enforcePurchaseFinanceAccess_(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var entityType = purchaseTrim_(payload.entityType).toUpperCase() || 'BILL';
  var entityId = purchaseTrim_(payload.entityId || payload.billId || payload.prId);
  var fieldKey = purchaseTrim_(payload.fieldKey);
  var correctedVal = payload.correctedValue !== undefined ? purchaseTrim_(payload.correctedValue) : '';
  var reviewNote = purchaseTrim_(payload.reviewNote);
  var keepVarianceFlag = Boolean(payload.keepVarianceFlag);

  if (!entityId || !fieldKey || !reviewNote) {
    return errorResponse('INVALID_INPUT', 'Entity ID, uncertain field key, and Finance audit review note are required.');
  }

  var confirmedDept = '';
  if (fieldKey === 'department' && correctedVal) {
    confirmedDept = validatePurchaseDepartmentKey_(correctedVal);
    if (!confirmedDept) {
      return errorResponse('INVALID_INPUT', 'Confirmed department "' + correctedVal + '" is not a valid plant division.');
    }
  }

  var isDemo = Boolean(payload.isDemoRecord) || entityId.indexOf('DEMO-') === 0;
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var nowIso = purchaseNowIso_();

    // Isolated Demo Sample Review Path — NEVER writes to live ledger stores or live Sheets
    if (isDemo) {
      if (typeof PURCHASE_SAMPLE_DEMO_BUNDLES === 'undefined' || typeof getPurchaseDemoOverridesReadOnly_ !== 'function') {
        return errorResponse('DEMO_UNAVAILABLE', 'Demo fixtures are unavailable.');
      }
      var list = entityType === 'PR' ? PURCHASE_SAMPLE_DEMO_BUNDLES.requests : PURCHASE_SAMPLE_DEMO_BUNDLES.bills;
      var demoTarget = null;
      for (var di = 0; di < list.length; di++) {
        if ((entityType === 'PR' ? list[di].prId : list[di].billId) === entityId) {
          demoTarget = list[di];
          break;
        }
      }
      if (!demoTarget) {
        return errorResponse('NOT_FOUND', 'Demo record "' + entityId + '" not found.');
      }

      var ov = getPurchaseDemoOverridesReadOnly_();
      var bucket = entityType === 'PR' ? ov.prOverrides : ov.billOverrides;
      if (!bucket[entityId]) bucket[entityId] = { fieldUpdates: {} };
      if (!bucket[entityId].fieldUpdates) bucket[entityId].fieldUpdates = {};

      bucket[entityId].fieldUpdates[fieldKey] = {
        reviewedValue: confirmedDept || correctedVal || 'CONFIRMED_REVIEW_NOTE',
        reviewNote: reviewNote,
        reviewedBy: userProfile.email,
        reviewedAt: nowIso
      };
      if (confirmedDept) {
        bucket[entityId].department = confirmedDept;
      }

      // Preserve PO_VARIANCE_REVIEW when explicitly kept or when unreviewed fields remain;
      // never silently clear or reconcile PO vs invoice mismatches!
      var mergedTarget = applyUncertainReviewOverlay_(demoTarget, bucket[entityId]);
      var remainingUnreviewed = (mergedTarget.uncertainFields || []).some(function(u) { return !u.reviewed; });
      if (demoTarget.reviewStatus === 'PO_VARIANCE_REVIEW' && keepVarianceFlag !== false && fieldKey === 'qty_mismatch' && !payload.resolveVarianceExplicitly) {
        bucket[entityId].reviewStatus = 'PO_VARIANCE_REVIEW';
      } else {
        bucket[entityId].reviewStatus = remainingUnreviewed ? demoTarget.reviewStatus : 'REVIEWED_CORRECTED';
      }

      ov.auditLog.unshift({
        auditId: purchaseGenId_('DAUD'),
        timestamp: nowIso,
        entityType: 'DEMO_' + entityType,
        entityId: entityId,
        action: 'OCR_FIELD_REVIEWED',
        fromStatus: demoTarget.reviewStatus || '',
        toStatus: bucket[entityId].reviewStatus,
        amountSnapshot: String(demoTarget.totalAmount || demoTarget.estimatedTotal || ''),
        linkedIds: fieldKey,
        actorEmail: userProfile.email,
        actorRole: userProfile.role,
        details: '[DEMO ONLY - NOT POSTED] Field "' + fieldKey + '" reviewed (' + (confirmedDept || correctedVal || 'note recorded') + '): ' + reviewNote
      });
      if (ov.auditLog.length > 200) ov.auditLog = ov.auditLog.slice(0, 200);
      savePurchaseJsonProp_(PROP_KEYS.PURCHASE_DEMO_OVERRIDES, ov);

      return {
        ok: true,
        isDemoRecord: true,
        data: applyUncertainReviewOverlay_(demoTarget, bucket[entityId]),
        message: 'Recorded Demo OCR review on ' + entityId + ' (isolated from live finance ledger).'
      };
    }

    // Live Ledger Bill OCR Review Path
    var bills = loadAllPurchaseBills_();
    var target = null;
    for (var bi = 0; bi < bills.length; bi++) {
      if (bills[bi].billId === entityId) { target = bills[bi]; break; }
    }
    if (!target) {
      return errorResponse('NOT_FOUND', 'Purchase Bill "' + entityId + '" not found.');
    }

    var updated = JSON.parse(JSON.stringify(target));
    var prevReview = updated.reviewStatus || 'OCR_REVIEW_REQUIRED';
    if (!Array.isArray(updated.uncertainFields)) updated.uncertainFields = [];

    var matched = false;
    for (var ui = 0; ui < updated.uncertainFields.length; ui++) {
      if (updated.uncertainFields[ui].fieldKey === fieldKey) {
        updated.uncertainFields[ui].reviewed = true;
        updated.uncertainFields[ui].reviewedValue = confirmedDept || correctedVal;
        updated.uncertainFields[ui].note = reviewNote;
        updated.uncertainFields[ui].reviewedBy = userProfile.email;
        updated.uncertainFields[ui].reviewedAt = nowIso;
        matched = true;
      }
    }
    if (!matched) {
      updated.uncertainFields.push({
        fieldKey: fieldKey,
        fieldLabel: fieldKey,
        extractedValue: String(updated[fieldKey] || ''),
        reviewed: true,
        reviewedValue: confirmedDept || correctedVal,
        note: reviewNote,
        reviewedBy: userProfile.email,
        reviewedAt: nowIso
      });
    }
    if (confirmedDept) updated.department = confirmedDept;

    var hasOpen = updated.uncertainFields.some(function(u) { return !u.reviewed; });
    if (!(prevReview === 'PO_VARIANCE_REVIEW' && keepVarianceFlag)) {
      updated.reviewStatus = hasOpen ? prevReview : 'REVIEWED_CORRECTED';
    }
    updated.updatedBy = userProfile.email;
    updated.updatedAt = nowIso;

    persistPurchaseBill_(updated, bills);
    appendPurchaseAuditEvent_(userProfile, 'BILL', updated.billId, 'OCR_FIELD_REVIEWED',
      prevReview, updated.reviewStatus, updated.totalAmount, fieldKey,
      'Field "' + fieldKey + '" reviewed (' + (confirmedDept || correctedVal || 'confirmed') + '): ' + reviewNote);

    return {
      ok: true,
      isDemoRecord: false,
      data: updated,
      message: 'Saved OCR review & audit log for ' + updated.billId + '.'
    };
  } finally {
    lock.releaseLock();
  }
}

function resetPurchaseDemoOverridesForUser(userProfile) {
  var authErr = enforcePurchaseFinanceAccess_(userProfile);
  if (authErr) return authErr;

  PropertiesService.getScriptProperties().deleteProperty(PROP_KEYS.PURCHASE_DEMO_OVERRIDES);
  return {
    ok: true,
    message: 'Reset all Demo Sample PDF review overlays to pristine sample state.'
  };
}
