/**
 * SalesProformaInvoices.gs — Sales Proforma Invoices, Customer Payment Receipts,
 * GST & Outstanding Tracking, Operational WIP Stages, Cancelled Mould Credit
 * Adjustments, and Automatic Synchronization with Sales Project Tracker.
 *
 * Strictly isolated from supplier Purchase Orders (`Purchase_Orders`) and
 * supplier Purchase Bills (`Purchase_Bills`). Tally remains the accounting
 * tax invoicing system; optional Tally invoice metadata can be linked here.
 */

var SALES_PI_STAGES = ['Advance', 'Trial', 'Before Dispatch', 'SOP'];
var SALES_WIP_STAGES = ['Design', 'Manufacturing', 'Trial', 'Hold'];
var SALES_PI_STATUSES = ['Issued', 'Partially Paid', 'Closed', 'Cancelled'];
var SALES_VIEW_STAGES = ['ACTIVE_WIP', 'SALES', 'CLOSED'];

var SALES_PI_SHEET_NAMES = {
  PROFORMA_INVOICES: 'Sales_Proforma_Invoices',
  CUSTOMER_RECEIPTS: 'Customer_Payment_Receipts',
  CREDIT_ADJUSTMENTS: 'Customer_Credit_Adjustments',
  FINANCE_PROFILES: 'Sales_Finance_Profiles'
};

var SALES_PI_SHEET_HEADERS = {
  PROFORMA_INVOICES: [
    'PI_ID', 'PI_Number', 'PI_Date', 'Fiscal_Year', 'Sequence_No',
    'Tracker_ID', 'Mould_Number', 'Customer_Name', 'Customer_Address', 'Customer_GSTIN',
    'Customer_PO_Number', 'Customer_PO_Date', 'Project_Name', 'Project_Description',
    'Payment_Stage', 'Subject', 'Description_Note', 'Line_Items_JSON',
    'Base_Amount', 'Payment_Percentage', 'Payable_Before_GST',
    'GST_Rate_Pct', 'GST_Amount', 'Total_Payable', 'Amount_In_Words',
    'Terms_And_Remarks', 'Paid_Amount', 'Pending_Amount', 'Status',
    'Created_By', 'Created_At', 'Updated_By', 'Updated_At', 'Closed_At',
    'Cancelled_At', 'Cancel_Reason'
  ],
  CUSTOMER_RECEIPTS: [
    'Receipt_ID', 'Receipt_Number', 'Tracker_ID', 'Mould_Number', 'Customer_Name',
    'PI_ID', 'PI_Number', 'Payment_Stage', 'Received_Amount', 'Received_Date',
    'Payment_Reference', 'Remarks', 'Base_Mould_Cost_Snapshot',
    'Remaining_On_PI_Snapshot', 'Remaining_Project_Balance_Snapshot',
    'Status', 'Idempotency_Key', 'Created_By', 'Created_At'
  ],
  CREDIT_ADJUSTMENTS: [
    'Adjustment_ID', 'Adjustment_Number', 'Customer_Name',
    'Source_Tracker_ID', 'Source_Mould_Number',
    'Target_Tracker_ID', 'Target_Mould_Number',
    'Target_Stage', 'Target_PI_ID', 'Target_PI_Number',
    'Amount', 'Transfer_Date', 'Remarks',
    'Created_By', 'Created_At'
  ],
  FINANCE_PROFILES: [
    'Tracker_ID', 'Mould_Number', 'Customer_Name', 'Customer_Address', 'Customer_GSTIN',
    'Customer_PO_Date', 'GST_Rate_Pct', 'WIP_Stage', 'WIP_Status', 'View_Stage',
    'Moved_To_Sales_By', 'Moved_To_Sales_At',
    'Tally_Invoice_No', 'Tally_Invoice_Date', 'Tally_Invoice_Status',
    'Tally_Attachment_File_ID', 'Tally_Attachment_Name',
    'Closing_Remarks', 'Closing_Department', 'Closing_Date', 'Closed_By', 'Closed_At',
    'Updated_By', 'Updated_At'
  ]
};

// ─── Small Utility & Validation Helpers ─────────────────────────────────────

function spiTrim_(val) {
  return String(val === null || val === undefined ? '' : val).trim();
}

function spiRound2_(num) {
  var n = Number(num);
  if (!isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function spiParseNum_(val, fallback) {
  if (val === null || val === undefined || val === '') return fallback;
  var cleaned = String(val).replace(/[₹,\s%]/g, '').trim();
  if (!cleaned) return fallback;
  var n = Number(cleaned);
  return isFinite(n) ? n : fallback;
}

function spiNormalizeKey_(val) {
  return spiTrim_(val).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function spiTodayIso_() {
  try {
    if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.formatDate === 'function') {
      return Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
    }
  } catch (eDt) {}
  return new Date().toISOString().slice(0, 10);
}

function spiNowIso_() {
  return new Date().toISOString();
}

function spiParseIsoDate_(val) {
  if (val === null || val === undefined || val === '') return '';
  if (Object.prototype.toString.call(val) === '[object Date]' || (typeof val === 'object' && typeof val.getFullYear === 'function')) {
    if (isNaN(val.getTime())) return '';
    try {
      if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.formatDate === 'function') {
        return Utilities.formatDate(val, 'Asia/Kolkata', 'yyyy-MM-dd');
      }
    } catch (eFmt) {}
    return val.toISOString().slice(0, 10);
  }
  var s = spiTrim_(val);
  var mIso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (mIso) return mIso[1] + '-' + mIso[2] + '-' + mIso[3];
  var mDmy = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(s);
  if (mDmy) {
    var d = parseInt(mDmy[1], 10);
    var m = parseInt(mDmy[2], 10);
    var y = parseInt(mDmy[3], 10);
    if (y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return String(y) + '-' + (m < 10 ? '0' + m : String(m)) + '-' + (d < 10 ? '0' + d : String(d));
    }
  }
  return '';
}

function spiFormatDisplayDate_(isoDate) {
  var iso = spiParseIsoDate_(isoDate);
  if (!iso) return '';
  var parts = iso.split('-');
  return parts[2] + '.' + parts[1] + '.' + parts[0];
}

function spiComputeFyCode_(isoDate) {
  var iso = spiParseIsoDate_(isoDate) || spiTodayIso_();
  var parts = iso.split('-');
  var y = parseInt(parts[0], 10);
  var m = parseInt(parts[1], 10);
  var startY = (m >= 4) ? y : (y - 1);
  return String(startY) + '-' + String(startY + 1).slice(-2);
}

function spiFormatAmountInWords_(amount) {
  if (typeof formatAmountInWordsInr_ === 'function') {
    var rawWords = formatAmountInWordsInr_(amount);
    return rawWords.replace(/^Rupees\s+/i, 'INR Rs ').replace(/\s+Only$/i, ' only');
  }
  return 'INR Rs ' + spiRound2_(amount).toFixed(2) + ' only';
}

function spiNormalizeWipStage_(val, fallback) {
  var s = spiTrim_(val).toLowerCase();
  if (s === 'design') return 'Design';
  if (s === 'manufacturing' || s === 'mfg') return 'Manufacturing';
  if (s === 'trial' || s === 'trail') return 'Trial';
  if (s === 'hold') return 'Hold';
  return fallback !== undefined ? fallback : 'Design';
}

function spiWipStageToSalesMouldStatus_(wipStage) {
  var st = spiNormalizeWipStage_(wipStage, 'Trial');
  if (st === 'Trial') return 'TRAIL';
  return st;
}

function spiNormalizePiStage_(val, fallback) {
  var s = spiTrim_(val).toLowerCase();
  if (s === 'advance') return 'Advance';
  if (s === 'trial' || s === 'trail') return 'Trial';
  if (s === 'before dispatch' || s === 'beforedispatch' || s === 'before_dispatch') return 'Before Dispatch';
  if (s === 'sop') return 'SOP';
  return fallback !== undefined ? fallback : '';
}

function spiParseJsonSafe_(val, fallback) {
  if (Array.isArray(val) || (val && typeof val === 'object')) return val;
  var s = spiTrim_(val);
  if (!s) return fallback;
  try {
    return JSON.parse(s);
  } catch (e) {
    return fallback;
  }
}

function spiGenId_(prefix) {
  var stamp = spiTodayIso_().replace(/-/g, '');
  var rand = Math.floor(Math.random() * 0xFFFFFFFF).toString(16).toUpperCase();
  while (rand.length < 8) rand = '0' + rand;
  return prefix + '-' + stamp + '-' + rand.slice(0, 8);
}

// ─── Storage & Sheet Synchronization ────────────────────────────────────────

function spiGetJsonArrayProp_(propKey) {
  try {
    var sp = PropertiesService.getScriptProperties();
    var raw = sp.getProperty(propKey);
    if (!raw) return [];
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function spiSetJsonArrayPropSafe_(propKey, arr) {
  try {
    var json = JSON.stringify(arr || []);
    if (json.length <= 8500) {
      PropertiesService.getScriptProperties().setProperty(propKey, json);
      return true;
    }
    Logger.log('SalesProformaInvoices: Property "' + propKey + '" exceeded 8500-byte limit (' + json.length + ' bytes). Worksheet remains authoritative.');
    return false;
  } catch (e) {
    Logger.log('SalesProformaInvoices: Failed writing property "' + propKey + '": ' + e.message);
    return false;
  }
}

function spiOpenWorkbook_() {
  if (typeof openWorkbook_ === 'function') return openWorkbook_();
  if (typeof openMouldWorkbook_ === 'function') return openMouldWorkbook_();
  return null;
}

function spiReadSheetObjects_(wb, sheetName) {
  if (!wb || !sheetName) return [];
  try {
    var sheet = wb.getSheetByName(sheetName);
    if (!sheet || typeof sheet.getLastRow !== 'function' || typeof sheet.getLastColumn !== 'function') return [];
    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    if (lastRow <= 1 || lastCol < 1) return [];
    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) { return spiTrim_(h); });
    var rows = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    var out = [];
    for (var r = 0; r < rows.length; r++) {
      var cells = rows[r];
      var blank = cells.every(function(c) { return c === '' || c === null || c === undefined; });
      if (blank) continue;
      var obj = {};
      for (var c = 0; c < headers.length; c++) {
        if (headers[c]) obj[headers[c]] = cells[c];
      }
      out.push(obj);
    }
    return out;
  } catch (e) {
    Logger.log('SalesProformaInvoices: readSheet failed for ' + sheetName + ': ' + e.message);
    return [];
  }
}

function spiWriteSheetTable_(wb, sheetName, headers, rowArrays) {
  if (!wb || !sheetName || !Array.isArray(headers) || headers.length === 0) return false;
  var safe = (typeof sanitizeSpreadsheetCell_ === 'function') ? sanitizeSpreadsheetCell_ : function(v) { return v; };
  try {
    var sheet = wb.getSheetByName(sheetName);
    var created = false;
    if (!sheet && typeof wb.insertSheet === 'function') {
      sheet = wb.insertSheet(sheetName);
      created = true;
    }
    if (!sheet) return false;

    var matrix = [headers.slice()];
    (rowArrays || []).forEach(function(arr) {
      var outRow = [];
      for (var i = 0; i < headers.length; i++) {
        var v = (arr && i < arr.length) ? arr[i] : '';
        outRow.push((typeof v === 'number' || typeof v === 'boolean') ? v : safe(v === null || v === undefined ? '' : String(v)));
      }
      matrix.push(outRow);
    });

    if (typeof sheet.clearContents === 'function') sheet.clearContents();
    sheet.getRange(1, 1, matrix.length, headers.length).setValues(matrix);
    try {
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
      if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
    } catch (eStyle) {}
    if (created && typeof CacheService !== 'undefined') {
      try { CacheService.getScriptCache().remove('mfg_all_sheet_names'); } catch (eC) {}
    }
    return true;
  } catch (eW) {
    Logger.log('SalesProformaInvoices: writeSheet failed for ' + sheetName + ': ' + eW.message);
    return false;
  }
}

function spiMergeById_(propList, sheetList, idField, normalizerFn) {
  var map = {};
  var order = [];
  var upsert = function(raw) {
    if (!raw) return;
    var norm = normalizerFn(raw);
    if (!norm || !norm[idField]) return;
    var id = String(norm[idField]);
    if (!map[id]) {
      order.push(id);
      map[id] = norm;
      return;
    }
    var prevT = String(map[id].updatedAt || map[id].createdAt || '');
    var curT = String(norm.updatedAt || norm.createdAt || '');
    if (curT >= prevT) {
      map[id] = norm;
    }
  };
  (sheetList || []).forEach(upsert);
  (propList || []).forEach(upsert);
  return order.map(function(id) { return map[id]; });
}

// ─── Record Normalizers & Row Mappers ───────────────────────────────────────

function normalizeSalesProformaInvoice_(raw) {
  raw = raw || {};
  var piId = spiTrim_(raw.piId || raw.PI_ID) || spiGenId_('SPI');
  var piDate = spiParseIsoDate_(raw.piDate || raw.PI_Date) || spiTodayIso_();
  var fy = spiTrim_(raw.fiscalYear || raw.Fiscal_Year) || spiComputeFyCode_(piDate);
  var rawLines = spiParseJsonSafe_(raw.lineItems !== undefined ? raw.lineItems : raw.Line_Items_JSON, []);
  var lines = (Array.isArray(rawLines) ? rawLines : []).map(function(l, idx) {
    var qty = spiRound2_(Math.max(0, spiParseNum_(l && l.qty, 1)));
    if (!(qty > 0)) qty = 1;
    var unitPrice = spiRound2_(Math.max(0, spiParseNum_(l && l.unitPrice, 0)));
    var linePct = spiRound2_(Math.max(0, Math.min(100, spiParseNum_(l && l.paymentPct, spiParseNum_(raw.paymentPct || raw.Payment_Percentage, 0)))));
    var lineGross = spiRound2_(qty * unitPrice);
    var linePayable = (l && l.amountPayable !== undefined && l.amountPayable !== '')
      ? spiRound2_(Math.max(0, spiParseNum_(l.amountPayable, 0)))
      : spiRound2_((lineGross * linePct) / 100);
    return {
      sNo: parseInt(l && l.sNo, 10) || (idx + 1),
      description: spiTrim_(l && l.description),
      qty: qty,
      unitPrice: unitPrice,
      paymentPct: linePct,
      amountPayable: linePayable
    };
  });

  var baseAmount = spiRound2_(Math.max(0, spiParseNum_(raw.baseAmount !== undefined ? raw.baseAmount : raw.Base_Amount, 0)));
  if (!(baseAmount > 0) && lines.length > 0) {
    baseAmount = spiRound2_(lines.reduce(function(acc, l) { return acc + (l.qty * l.unitPrice); }, 0));
  }
  var paymentPct = spiRound2_(Math.max(0, Math.min(100, spiParseNum_(raw.paymentPct !== undefined ? raw.paymentPct : raw.Payment_Percentage, 0))));
  var payableBeforeGst = spiRound2_(Math.max(0, spiParseNum_(raw.payableBeforeGst !== undefined ? raw.payableBeforeGst : raw.Payable_Before_GST, 0)));
  if (!(payableBeforeGst > 0) && lines.length > 0) {
    payableBeforeGst = spiRound2_(lines.reduce(function(acc, l) { return acc + l.amountPayable; }, 0));
  }
  var gstRaw = (raw.gstRatePct !== undefined && raw.gstRatePct !== '' && raw.gstRatePct !== null)
    ? raw.gstRatePct
    : (raw.GST_Rate_Pct !== undefined && raw.GST_Rate_Pct !== '' && raw.GST_Rate_Pct !== null ? raw.GST_Rate_Pct : '');
  var hasGst = (gstRaw !== '' && gstRaw !== null && gstRaw !== undefined && isFinite(Number(gstRaw)));
  var gstRatePct = hasGst ? spiRound2_(Math.max(0, Math.min(50, Number(gstRaw)))) : '';
  var gstAmount = hasGst ? spiRound2_((payableBeforeGst * gstRatePct) / 100) : 0;
  var totalPayable = spiRound2_(payableBeforeGst + gstAmount);
  var paidAmount = spiRound2_(Math.max(0, spiParseNum_(raw.paidAmount !== undefined ? raw.paidAmount : raw.Paid_Amount, 0)));
  var pendingAmount = spiRound2_(Math.max(0, totalPayable - paidAmount));
  var status = spiTrim_(raw.status || raw.Status || 'Issued');
  if (SALES_PI_STATUSES.indexOf(status) === -1) status = 'Issued';

  return {
    piId: piId,
    piNumber: spiTrim_(raw.piNumber || raw.PI_Number) || piId,
    piDate: piDate,
    piDisplayDate: spiFormatDisplayDate_(piDate),
    fiscalYear: fy,
    sequenceNo: parseInt(raw.sequenceNo !== undefined ? raw.sequenceNo : raw.Sequence_No, 10) || 0,
    trackerId: spiTrim_(raw.trackerId || raw.Tracker_ID),
    mouldNumber: spiTrim_(raw.mouldNumber || raw.Mould_Number),
    customerName: spiTrim_(raw.customerName || raw.Customer_Name),
    customerAddress: spiTrim_(raw.customerAddress || raw.Customer_Address),
    customerGstin: spiTrim_(raw.customerGstin || raw.Customer_GSTIN).toUpperCase(),
    customerPoNumber: spiTrim_(raw.customerPoNumber || raw.Customer_PO_Number),
    customerPoDate: spiParseIsoDate_(raw.customerPoDate || raw.Customer_PO_Date),
    projectName: spiTrim_(raw.projectName || raw.Project_Name),
    projectDescription: spiTrim_(raw.projectDescription || raw.Project_Description),
    paymentStage: spiNormalizePiStage_(raw.paymentStage || raw.Payment_Stage, 'Advance'),
    subject: spiTrim_(raw.subject || raw.Subject),
    descriptionNote: spiTrim_(raw.descriptionNote || raw.Description_Note),
    lineItems: lines,
    baseAmount: baseAmount,
    paymentPct: paymentPct,
    payableBeforeGst: payableBeforeGst,
    gstRatePct: gstRatePct,
    gstAmount: gstAmount,
    totalPayable: totalPayable,
    amountInWords: spiTrim_(raw.amountInWords || raw.Amount_In_Words) || spiFormatAmountInWords_(totalPayable),
    termsAndRemarks: spiTrim_(raw.termsAndRemarks || raw.Terms_And_Remarks),
    paidAmount: paidAmount,
    pendingAmount: pendingAmount,
    status: status,
    createdBy: spiTrim_(raw.createdBy || raw.Created_By),
    createdAt: spiTrim_(raw.createdAt || raw.Created_At),
    updatedBy: spiTrim_(raw.updatedBy || raw.Updated_By),
    updatedAt: spiTrim_(raw.updatedAt || raw.Updated_At),
    closedAt: spiTrim_(raw.closedAt || raw.Closed_At),
    cancelledAt: spiTrim_(raw.cancelledAt || raw.Cancelled_At),
    cancelReason: spiTrim_(raw.cancelReason || raw.Cancel_Reason)
  };
}

function salesPiToSheetRow_(pi) {
  return [
    pi.piId, pi.piNumber, pi.piDate, pi.fiscalYear, pi.sequenceNo,
    pi.trackerId, pi.mouldNumber, pi.customerName, pi.customerAddress, pi.customerGstin,
    pi.customerPoNumber, pi.customerPoDate, pi.projectName, pi.projectDescription,
    pi.paymentStage, pi.subject, pi.descriptionNote, JSON.stringify(pi.lineItems || []),
    pi.baseAmount, pi.paymentPct, pi.payableBeforeGst,
    pi.gstRatePct === '' ? '' : pi.gstRatePct, pi.gstAmount, pi.totalPayable, pi.amountInWords,
    pi.termsAndRemarks, pi.paidAmount, pi.pendingAmount, pi.status,
    pi.createdBy, pi.createdAt, pi.updatedBy, pi.updatedAt, pi.closedAt || '',
    pi.cancelledAt || '', pi.cancelReason || ''
  ];
}

function normalizeCustomerPaymentReceipt_(raw) {
  raw = raw || {};
  var receiptId = spiTrim_(raw.receiptId || raw.Receipt_ID) || spiGenId_('RCPT');
  var recDate = spiParseIsoDate_(raw.receivedDate || raw.Received_Date) || spiTodayIso_();
  return {
    receiptId: receiptId,
    receiptNumber: spiTrim_(raw.receiptNumber || raw.Receipt_Number) || receiptId,
    trackerId: spiTrim_(raw.trackerId || raw.Tracker_ID),
    mouldNumber: spiTrim_(raw.mouldNumber || raw.Mould_Number),
    customerName: spiTrim_(raw.customerName || raw.Customer_Name),
    piId: spiTrim_(raw.piId || raw.PI_ID),
    piNumber: spiTrim_(raw.piNumber || raw.PI_Number),
    paymentStage: spiNormalizePiStage_(raw.paymentStage || raw.Payment_Stage, 'Advance'),
    receivedAmount: spiRound2_(Math.max(0, spiParseNum_(raw.receivedAmount !== undefined ? raw.receivedAmount : raw.Received_Amount, 0))),
    receivedDate: recDate,
    receivedDisplayDate: spiFormatDisplayDate_(recDate),
    paymentReference: spiTrim_(raw.paymentReference || raw.Payment_Reference),
    remarks: spiTrim_(raw.remarks || raw.Remarks),
    baseMouldCostSnapshot: spiRound2_(Math.max(0, spiParseNum_(raw.baseMouldCostSnapshot !== undefined ? raw.baseMouldCostSnapshot : raw.Base_Mould_Cost_Snapshot, 0))),
    remainingOnPiSnapshot: spiRound2_(Math.max(0, spiParseNum_(raw.remainingOnPiSnapshot !== undefined ? raw.remainingOnPiSnapshot : raw.Remaining_On_PI_Snapshot, 0))),
    remainingProjectBalanceSnapshot: spiRound2_(Math.max(0, spiParseNum_(raw.remainingProjectBalanceSnapshot !== undefined ? raw.remainingProjectBalanceSnapshot : raw.Remaining_Project_Balance_Snapshot, 0))),
    status: spiTrim_(raw.status || raw.Status || 'RECORDED') || 'RECORDED',
    idempotencyKey: spiTrim_(raw.idempotencyKey || raw.Idempotency_Key),
    createdBy: spiTrim_(raw.createdBy || raw.Created_By),
    createdAt: spiTrim_(raw.createdAt || raw.Created_At)
  };
}

function customerReceiptToSheetRow_(r) {
  return [
    r.receiptId, r.receiptNumber, r.trackerId, r.mouldNumber, r.customerName,
    r.piId, r.piNumber, r.paymentStage, r.receivedAmount, r.receivedDate,
    r.paymentReference, r.remarks, r.baseMouldCostSnapshot,
    r.remainingOnPiSnapshot, r.remainingProjectBalanceSnapshot,
    r.status, r.idempotencyKey, r.createdBy, r.createdAt
  ];
}

function normalizeCustomerCreditAdjustment_(raw) {
  raw = raw || {};
  var adjId = spiTrim_(raw.adjustmentId || raw.Adjustment_ID) || spiGenId_('CADJ');
  var txDate = spiParseIsoDate_(raw.transferDate || raw.Transfer_Date) || spiTodayIso_();
  return {
    adjustmentId: adjId,
    adjustmentNumber: spiTrim_(raw.adjustmentNumber || raw.Adjustment_Number) || adjId,
    customerName: spiTrim_(raw.customerName || raw.Customer_Name),
    sourceTrackerId: spiTrim_(raw.sourceTrackerId || raw.Source_Tracker_ID),
    sourceMouldNumber: spiTrim_(raw.sourceMouldNumber || raw.Source_Mould_Number),
    targetTrackerId: spiTrim_(raw.targetTrackerId || raw.Target_Tracker_ID),
    targetMouldNumber: spiTrim_(raw.targetMouldNumber || raw.Target_Mould_Number),
    targetStage: spiNormalizePiStage_(raw.targetStage || raw.Target_Stage, 'Advance'),
    targetPiId: spiTrim_(raw.targetPiId || raw.Target_PI_ID),
    targetPiNumber: spiTrim_(raw.targetPiNumber || raw.Target_PI_Number),
    amount: spiRound2_(Math.max(0, spiParseNum_(raw.amount !== undefined ? raw.amount : raw.Amount, 0))),
    transferDate: txDate,
    remarks: spiTrim_(raw.remarks || raw.Remarks),
    createdBy: spiTrim_(raw.createdBy || raw.Created_By),
    createdAt: spiTrim_(raw.createdAt || raw.Created_At)
  };
}

function customerCreditAdjToSheetRow_(a) {
  return [
    a.adjustmentId, a.adjustmentNumber, a.customerName,
    a.sourceTrackerId, a.sourceMouldNumber,
    a.targetTrackerId, a.targetMouldNumber,
    a.targetStage, a.targetPiId, a.targetPiNumber,
    a.amount, a.transferDate, a.remarks,
    a.createdBy, a.createdAt
  ];
}

function normalizeSalesFinanceProfile_(raw) {
  raw = raw || {};
  var trackerId = spiTrim_(raw.trackerId || raw.Tracker_ID);
  var mouldNo = spiTrim_(raw.mouldNumber || raw.Mould_Number);
  var rawGst = (raw.gstRatePct !== undefined && raw.gstRatePct !== null && raw.gstRatePct !== '')
    ? raw.gstRatePct
    : (raw.GST_Rate_Pct !== undefined && raw.GST_Rate_Pct !== null && raw.GST_Rate_Pct !== '' ? raw.GST_Rate_Pct : '');
  var hasGst = (rawGst !== '' && rawGst !== null && rawGst !== undefined && isFinite(Number(rawGst)));
  var gstRatePct = hasGst ? spiRound2_(Math.max(0, Math.min(50, Number(rawGst)))) : '';
  var viewStage = spiTrim_(raw.viewStage || raw.View_Stage || 'ACTIVE_WIP').toUpperCase();
  if (SALES_VIEW_STAGES.indexOf(viewStage) === -1) viewStage = 'ACTIVE_WIP';
  var wipStageRaw = spiTrim_(raw.wipStage || raw.WIP_Stage);
  var wipStage = wipStageRaw ? spiNormalizeWipStage_(wipStageRaw, 'Design') : '';

  return {
    trackerId: trackerId,
    mouldNumber: mouldNo,
    customerName: spiTrim_(raw.customerName || raw.Customer_Name),
    customerAddress: spiTrim_(raw.customerAddress || raw.Customer_Address),
    customerGstin: spiTrim_(raw.customerGstin || raw.Customer_GSTIN).toUpperCase(),
    customerPoDate: spiParseIsoDate_(raw.customerPoDate || raw.Customer_PO_Date),
    gstRatePct: gstRatePct,
    wipStage: wipStage,
    wipStatus: spiTrim_(raw.wipStatus || raw.WIP_Status),
    viewStage: viewStage,
    movedToSalesBy: spiTrim_(raw.movedToSalesBy || raw.Moved_To_Sales_By),
    movedToSalesAt: spiTrim_(raw.movedToSalesAt || raw.Moved_To_Sales_At),
    tallyInvoiceNo: spiTrim_(raw.tallyInvoiceNo || raw.Tally_Invoice_No),
    tallyInvoiceDate: spiParseIsoDate_(raw.tallyInvoiceDate || raw.Tally_Invoice_Date),
    tallyInvoiceStatus: spiTrim_(raw.tallyInvoiceStatus || raw.Tally_Invoice_Status || 'Not Invoiced') || 'Not Invoiced',
    tallyAttachmentFileId: spiTrim_(raw.tallyAttachmentFileId || raw.Tally_Attachment_File_ID),
    tallyAttachmentName: spiTrim_(raw.tallyAttachmentName || raw.Tally_Attachment_Name),
    closingRemarks: spiTrim_(raw.closingRemarks || raw.Closing_Remarks),
    closingDepartment: spiTrim_(raw.closingDepartment || raw.Closing_Department),
    closingDate: spiParseIsoDate_(raw.closingDate || raw.Closing_Date),
    closedBy: spiTrim_(raw.closedBy || raw.Closed_By),
    closedAt: spiTrim_(raw.closedAt || raw.Closed_At),
    updatedBy: spiTrim_(raw.updatedBy || raw.Updated_By),
    updatedAt: spiTrim_(raw.updatedAt || raw.Updated_At)
  };
}

function salesFinanceProfileToSheetRow_(p) {
  return [
    p.trackerId, p.mouldNumber, p.customerName, p.customerAddress, p.customerGstin,
    p.customerPoDate, p.gstRatePct === '' ? '' : p.gstRatePct, p.wipStage, p.wipStatus, p.viewStage,
    p.movedToSalesBy, p.movedToSalesAt,
    p.tallyInvoiceNo, p.tallyInvoiceDate, p.tallyInvoiceStatus,
    p.tallyAttachmentFileId, p.tallyAttachmentName,
    p.closingRemarks, p.closingDepartment, p.closingDate, p.closedBy, p.closedAt,
    p.updatedBy, p.updatedAt
  ];
}

// ─── Loaders & Persisters ───────────────────────────────────────────────────

function loadAllSalesProformaInvoices_() {
  var wb = spiOpenWorkbook_();
  var propList = spiGetJsonArrayProp_(PROP_KEYS.SALES_PROFORMA_INVOICES_STORE);
  var sheetList = spiReadSheetObjects_(wb, SALES_PI_SHEET_NAMES.PROFORMA_INVOICES);
  return spiMergeById_(propList, sheetList, 'piId', normalizeSalesProformaInvoice_);
}

function persistAllSalesProformaInvoices_(list) {
  var norm = (list || []).map(normalizeSalesProformaInvoice_);
  var propOk = spiSetJsonArrayPropSafe_(PROP_KEYS.SALES_PROFORMA_INVOICES_STORE, norm);
  var wb = spiOpenWorkbook_();
  var sheetOk = wb ? spiWriteSheetTable_(wb, SALES_PI_SHEET_NAMES.PROFORMA_INVOICES, SALES_PI_SHEET_HEADERS.PROFORMA_INVOICES, norm.map(salesPiToSheetRow_)) : false;
  if (!propOk && !sheetOk) {
    return { ok: false, error: errorResponse_('PERSISTENCE_FAILED', 'Unable to save Proforma Invoices (workbook unavailable and property store limit exceeded).') };
  }
  return { ok: true, propOk: propOk, sheetOk: sheetOk };
}

function loadAllCustomerPaymentReceipts_() {
  var wb = spiOpenWorkbook_();
  var propList = spiGetJsonArrayProp_(PROP_KEYS.CUSTOMER_PAYMENT_RECEIPTS_STORE);
  var sheetList = spiReadSheetObjects_(wb, SALES_PI_SHEET_NAMES.CUSTOMER_RECEIPTS);
  return spiMergeById_(propList, sheetList, 'receiptId', normalizeCustomerPaymentReceipt_);
}

function persistAllCustomerPaymentReceipts_(list) {
  var norm = (list || []).map(normalizeCustomerPaymentReceipt_);
  var propOk = spiSetJsonArrayPropSafe_(PROP_KEYS.CUSTOMER_PAYMENT_RECEIPTS_STORE, norm);
  var wb = spiOpenWorkbook_();
  var sheetOk = wb ? spiWriteSheetTable_(wb, SALES_PI_SHEET_NAMES.CUSTOMER_RECEIPTS, SALES_PI_SHEET_HEADERS.CUSTOMER_RECEIPTS, norm.map(customerReceiptToSheetRow_)) : false;
  if (!propOk && !sheetOk) {
    return { ok: false, error: errorResponse_('PERSISTENCE_FAILED', 'Unable to save Customer Payment Receipts.') };
  }
  return { ok: true, propOk: propOk, sheetOk: sheetOk };
}

function loadAllCustomerCreditAdjustments_() {
  var wb = spiOpenWorkbook_();
  var propList = spiGetJsonArrayProp_(PROP_KEYS.CUSTOMER_CREDIT_ADJUSTMENTS_STORE);
  var sheetList = spiReadSheetObjects_(wb, SALES_PI_SHEET_NAMES.CREDIT_ADJUSTMENTS);
  return spiMergeById_(propList, sheetList, 'adjustmentId', normalizeCustomerCreditAdjustment_);
}

function persistAllCustomerCreditAdjustments_(list) {
  var norm = (list || []).map(normalizeCustomerCreditAdjustment_);
  var propOk = spiSetJsonArrayPropSafe_(PROP_KEYS.CUSTOMER_CREDIT_ADJUSTMENTS_STORE, norm);
  var wb = spiOpenWorkbook_();
  var sheetOk = wb ? spiWriteSheetTable_(wb, SALES_PI_SHEET_NAMES.CREDIT_ADJUSTMENTS, SALES_PI_SHEET_HEADERS.CREDIT_ADJUSTMENTS, norm.map(customerCreditAdjToSheetRow_)) : false;
  if (!propOk && !sheetOk) {
    return { ok: false, error: errorResponse_('PERSISTENCE_FAILED', 'Unable to save Customer Credit Adjustments.') };
  }
  return { ok: true, propOk: propOk, sheetOk: sheetOk };
}

function loadAllSalesFinanceProfiles_() {
  var wb = spiOpenWorkbook_();
  var propList = spiGetJsonArrayProp_(PROP_KEYS.SALES_FINANCE_PROFILES_STORE);
  var sheetList = spiReadSheetObjects_(wb, SALES_PI_SHEET_NAMES.FINANCE_PROFILES);
  return spiMergeById_(propList, sheetList, 'trackerId', normalizeSalesFinanceProfile_);
}

function persistAllSalesFinanceProfiles_(list) {
  var norm = (list || []).map(normalizeSalesFinanceProfile_);
  var propOk = spiSetJsonArrayPropSafe_(PROP_KEYS.SALES_FINANCE_PROFILES_STORE, norm);
  var wb = spiOpenWorkbook_();
  var sheetOk = wb ? spiWriteSheetTable_(wb, SALES_PI_SHEET_NAMES.FINANCE_PROFILES, SALES_PI_SHEET_HEADERS.FINANCE_PROFILES, norm.map(salesFinanceProfileToSheetRow_)) : false;
  if (!propOk && !sheetOk) {
    return { ok: false, error: errorResponse_('PERSISTENCE_FAILED', 'Unable to save Sales Finance profiles.') };
  }
  return { ok: true, propOk: propOk, sheetOk: sheetOk };
}

function allocateNextSalesDocNumber_(counterPropKey, prefix, fyCode, existingNumbers) {
  var sp = PropertiesService.getScriptProperties();
  var raw = sp.getProperty(counterPropKey);
  var map = {};
  if (raw) {
    try { map = JSON.parse(raw) || {}; } catch (e) { map = {}; }
  }
  var curMax = parseInt(map[fyCode], 10) || 0;
  var escPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  var escFy = fyCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  var re = new RegExp('^' + escPrefix + '\\/' + escFy + '\\/(\\d+)$', 'i');
  (existingNumbers || []).forEach(function(numStr) {
    var m = re.exec(spiTrim_(numStr));
    if (m) {
      var n = parseInt(m[1], 10);
      if (isFinite(n) && n > curMax) curMax = n;
    }
  });
  var nextSeq = curMax + 1;
  map[fyCode] = nextSeq;
  sp.setProperty(counterPropKey, JSON.stringify(map));
  var seqStr = nextSeq < 10 ? ('0' + nextSeq) : String(nextSeq);
  return {
    number: prefix + '/' + fyCode + '/' + seqStr,
    fiscalYear: fyCode,
    sequenceNo: nextSeq
  };
}

// ─── Rollup, Stage Computation & Sales Project Tracker Sync ─────────────────

function findSalesTrackerRowIndexByIdOrMould_(rows, trackerId, mouldNumber) {
  var tid = spiTrim_(trackerId);
  var normMould = spiNormalizeKey_(mouldNumber);
  for (var i = 0; i < (rows || []).length; i++) {
    if (rows[i] && tid && spiTrim_(rows[i].trackerId) === tid) return i;
  }
  if (normMould) {
    for (var j = 0; j < rows.length; j++) {
      if (rows[j] && spiNormalizeKey_(rows[j].mouldNumber || rows[j].toolNumber) === normMould) return j;
    }
  }
  return -1;
}

function buildFinanceProfileLookupMap_(profiles) {
  var byTrackerId = {};
  var byMouldKey = {};
  (profiles || []).forEach(function(p) {
    if (!p) return;
    if (p.trackerId) byTrackerId[p.trackerId] = p;
    var mk = spiNormalizeKey_(p.mouldNumber);
    if (mk) byMouldKey[mk] = p;
  });
  return { byTrackerId: byTrackerId, byMouldKey: byMouldKey };
}

function findMatchingFinanceProfile_(salesRow, profileLookup) {
  if (!salesRow || !profileLookup) return null;
  if (salesRow.trackerId && profileLookup.byTrackerId[salesRow.trackerId]) {
    return profileLookup.byTrackerId[salesRow.trackerId];
  }
  var mk = spiNormalizeKey_(salesRow.mouldNumber || salesRow.toolNumber);
  return (mk && profileLookup.byMouldKey[mk]) || null;
}

function computeSalesLedgerRecord_(salesRow, finProfile, allPis, allReceipts, allAdjustments) {
  var tid = spiTrim_(salesRow.trackerId);
  var mouldNo = spiTrim_(salesRow.mouldNumber || salesRow.toolNumber);
  var mouldKey = spiNormalizeKey_(mouldNo);

  var matchesRow = function(itemTid, itemMould) {
    if (tid && spiTrim_(itemTid) === tid) return true;
    return Boolean(!tid && mouldKey && spiNormalizeKey_(itemMould) === mouldKey);
  };

  var rowPis = (allPis || []).filter(function(pi) {
    return pi && matchesRow(pi.trackerId, pi.mouldNumber);
  }).sort(function(a, b) {
    return String(b.createdAt || b.piDate).localeCompare(String(a.createdAt || a.piDate));
  });

  var rowReceipts = (allReceipts || []).filter(function(r) {
    return r && r.status !== 'VOID' && matchesRow(r.trackerId, r.mouldNumber);
  }).sort(function(a, b) {
    return String(b.createdAt || b.receivedDate).localeCompare(String(a.createdAt || a.receivedDate));
  });

  var adjInList = (allAdjustments || []).filter(function(a) {
    return a && matchesRow(a.targetTrackerId, a.targetMouldNumber);
  });
  var adjOutList = (allAdjustments || []).filter(function(a) {
    return a && matchesRow(a.sourceTrackerId, a.sourceMouldNumber);
  });

  // Roll up stage receipts and credit adjustments cleanly without ever overwriting original receipts
  var stageBuckets = {
    'Advance': { receipts: 0, adjIn: 0, count: 0 },
    'Trial': { receipts: 0, adjIn: 0, count: 0 },
    'Before Dispatch': { receipts: 0, adjIn: 0, count: 0 },
    'SOP': { receipts: 0, adjIn: 0, count: 0 }
  };

  var grossReceiptTotal = 0;
  rowReceipts.forEach(function(r) {
    var amt = spiRound2_(r.receivedAmount || 0);
    grossReceiptTotal = spiRound2_(grossReceiptTotal + amt);
    var st = stageBuckets[r.paymentStage] ? r.paymentStage : 'Advance';
    stageBuckets[st].receipts = spiRound2_(stageBuckets[st].receipts + amt);
    stageBuckets[st].count += 1;
  });

  var creditInTotal = 0;
  adjInList.forEach(function(a) {
    var amt = spiRound2_(a.amount || 0);
    creditInTotal = spiRound2_(creditInTotal + amt);
    var st = stageBuckets[a.targetStage] ? a.targetStage : 'Advance';
    stageBuckets[st].adjIn = spiRound2_(stageBuckets[st].adjIn + amt);
    stageBuckets[st].count += 1;
  });

  var creditOutTotal = 0;
  adjOutList.forEach(function(a) {
    creditOutTotal = spiRound2_(creditOutTotal + spiRound2_(a.amount || 0));
  });

  // If pre-existing SalesTracker row had receivedCost before Finance receipt tracking started,
  // preserve legacy baseline only if zero customer receipts/adjustments exist yet; once receipts
  // exist, net ledger governs totals accurately.
  var hasLedgerEntries = (rowReceipts.length > 0 || adjInList.length > 0 || adjOutList.length > 0);
  var legacySeededReceived = hasLedgerEntries ? 0 : spiRound2_(Math.max(0, Number(salesRow.receivedCost) || 0));
  var netEffectiveReceived = spiRound2_(Math.max(0, (hasLedgerEntries ? (grossReceiptTotal + creditInTotal - creditOutTotal) : legacySeededReceived)));

  var advanceReceived = hasLedgerEntries
    ? spiRound2_(stageBuckets['Advance'].receipts + stageBuckets['Advance'].adjIn)
    : legacySeededReceived;
  var trialReceived = spiRound2_(stageBuckets['Trial'].receipts + stageBuckets['Trial'].adjIn);
  var beforeDispatchReceived = spiRound2_(stageBuckets['Before Dispatch'].receipts + stageBuckets['Before Dispatch'].adjIn);
  var sopReceived = spiRound2_(stageBuckets['SOP'].receipts + stageBuckets['SOP'].adjIn);

  // Per-PI paid/pending calculation (respects partial payments and marks PI Closed when paid >= payable)
  var computedPis = rowPis.map(function(pi) {
    var piPaidFromRec = rowReceipts.reduce(function(acc, r) {
      return (r.piId && r.piId === pi.piId) ? spiRound2_(acc + r.receivedAmount) : acc;
    }, 0);
    var piPaidFromAdj = adjInList.reduce(function(acc, a) {
      return (a.targetPiId && a.targetPiId === pi.piId) ? spiRound2_(acc + a.amount) : acc;
    }, 0);
    var totalPiPaid = spiRound2_(piPaidFromRec + piPaidFromAdj);
    var totalPiPending = spiRound2_(Math.max(0, pi.totalPayable - totalPiPaid));
    var derivedStatus = pi.status;
    if (pi.status !== 'Cancelled') {
      if (pi.totalPayable > 0 && totalPiPaid >= pi.totalPayable - 0.01) {
        derivedStatus = 'Closed';
      } else if (totalPiPaid > 0) {
        derivedStatus = 'Partially Paid';
      } else {
        derivedStatus = 'Issued';
      }
    }
    return Object.assign({}, pi, {
      paidAmount: totalPiPaid,
      pendingAmount: totalPiPending,
      status: derivedStatus
    });
  });

  var mouldCost = spiRound2_(Math.max(0, Number(salesRow.mouldCost) || 0));
  var prof = finProfile || {};

  // GST % MUST NEVER be assumed: stays '' (unset) until Finance explicitly sets a rate
  var hasExplicitGst = (prof.gstRatePct !== undefined && prof.gstRatePct !== null && prof.gstRatePct !== '' && isFinite(Number(prof.gstRatePct)));
  var gstRatePct = hasExplicitGst ? spiRound2_(Math.max(0, Math.min(50, Number(prof.gstRatePct)))) : '';
  var gstAmount = hasExplicitGst ? spiRound2_((mouldCost * gstRatePct) / 100) : 0;
  var totalIncludingGst = spiRound2_(mouldCost + gstAmount);

  // Section 6 formulas:
  // - GST Amount = Mould Cost * GST % / 100
  // - Total Including GST = Mould Cost + GST Amount
  // - Pending Amount = Total Including GST - Total Received
  // - Base cost percentages remain calculated against Base Mould Cost
  var basePendingAmount = spiRound2_(Math.max(0, mouldCost - netEffectiveReceived));
  var remainingBalanceInclGst = spiRound2_(Math.max(0, totalIncludingGst - netEffectiveReceived));
  var receivedPct = mouldCost > 0 ? spiRound2_((netEffectiveReceived / mouldCost) * 100) : 0;
  var balancePct = spiRound2_(Math.max(0, 100 - receivedPct));

  var advPctNum = parseInt(salesRow.advancePct, 10) || 0;
  var triPctNum = parseInt(salesRow.trialPct, 10) || 0;
  var bdPctNum = parseInt(salesRow.beforeDispatchPct, 10) || 0;
  var sopPctNum = parseInt(salesRow.sopPct, 10) || 0;

  var buildStageSummary = function(stageName, pctNum, receivedVal, count) {
    var expected = spiRound2_((mouldCost * pctNum) / 100);
    var rec = spiRound2_(receivedVal);
    var stPending = spiRound2_(Math.max(0, expected - rec));
    var stStatus = 'Pending';
    if (rec > 0) {
      stStatus = (expected > 0 && rec >= expected - 0.01) ? 'Closed' : 'Partially Paid';
    }
    // Enforce Rule 4: Show SOP as Pending until payment is actually received
    if (stageName === 'SOP' && rec <= 0) {
      stStatus = 'Pending';
    }
    return {
      stage: stageName,
      agreedPct: pctNum,
      expectedAmount: expected,
      receivedAmount: rec,
      pendingAmount: stPending,
      receiptCount: count,
      status: stStatus
    };
  };

  var stageBreakdown = [
    buildStageSummary('Advance', advPctNum, advanceReceived, stageBuckets['Advance'].count),
    buildStageSummary('Trial', triPctNum, trialReceived, stageBuckets['Trial'].count),
    buildStageSummary('Before Dispatch', bdPctNum, beforeDispatchReceived, stageBuckets['Before Dispatch'].count),
    buildStageSummary('SOP', sopPctNum, sopReceived, stageBuckets['SOP'].count)
  ];

  var activePis = computedPis.filter(function(p) { return p.status !== 'Cancelled'; });
  var latestPi = activePis[0] || computedPis[0] || null;
  var tallyInvNo = spiTrim_(prof.tallyInvoiceNo || salesRow.financeInvoiceNo);
  var tallyInvStatus = spiTrim_(prof.tallyInvoiceStatus || salesRow.financeInvoiceStatus || (latestPi ? 'Proforma Issued' : 'Not Invoiced')) || 'Not Invoiced';
  if (sopReceived > 0 && basePendingAmount <= 0.01 && (!hasExplicitGst || remainingBalanceInclGst <= 0.01) && tallyInvStatus === 'GST Tax Invoice Issued') {
    tallyInvStatus = 'Settled';
  }

  var viewStage = spiTrim_(prof.viewStage || 'ACTIVE_WIP').toUpperCase();
  if (SALES_VIEW_STAGES.indexOf(viewStage) === -1) viewStage = 'ACTIVE_WIP';
  if (salesRow.currentStatus === 'Cancelled' && viewStage === 'ACTIVE_WIP') {
    viewStage = 'CLOSED';
  }

  var wipStage = '';
  if (prof.wipStage && salesRow.updatedAt && prof.updatedAt && String(salesRow.updatedAt) > String(prof.updatedAt) && salesRow.mouldStatus) {
    wipStage = spiNormalizeWipStage_(salesRow.mouldStatus, prof.wipStage);
  } else {
    wipStage = spiTrim_(prof.wipStage || '') || spiNormalizeWipStage_(salesRow.mouldStatus, 'Design');
  }
  var wipStatus = spiTrim_(prof.wipStatus || salesRow.wipStatus || '');
  if (viewStage === 'CLOSED') {
    wipStatus = 'Cancelled / Closed';
  } else if (viewStage === 'SALES') {
    wipStatus = (basePendingAmount <= 0.01 && (!hasExplicitGst || remainingBalanceInclGst <= 0.01) && sopReceived > 0)
      ? 'Completed (Settled)'
      : 'Trial Completed (Sales)';
  } else if (activePis.length > 0 && advanceReceived > 0) {
    // Section 5 & 6 automatic WIP transition when PI is issued and Advance is received
    wipStatus = 'WORK IN PROGRESS';
  } else if (activePis.length > 0) {
    wipStatus = 'PI Issued (Awaiting Advance)';
  } else if (!wipStatus) {
    wipStatus = 'Not Started';
  }

  // Derive synced advancePaymentProgress stage label for Sales Project Tracker
  var syncedAdvanceProgress = 'Not Paid';
  if (netEffectiveReceived > 0) {
    if (mouldCost > 0 && netEffectiveReceived >= mouldCost - 0.01) {
      syncedAdvanceProgress = 'Fully Paid';
    } else if (beforeDispatchReceived > 0 || trialReceived > 0) {
      syncedAdvanceProgress = 'Further Advance Paid';
    } else if (stageBuckets['Advance'].count > 1) {
      syncedAdvanceProgress = 'Second Advance Paid';
    } else {
      syncedAdvanceProgress = 'First Advance Paid';
    }
  }

  var availableCreditForTransfer = (viewStage === 'CLOSED')
    ? spiRound2_(Math.max(0, grossReceiptTotal + creditInTotal - creditOutTotal))
    : 0;

  var termsSummary = salesRow.remark || ('Advance: ' + (salesRow.advancePct || '40%') + ' | Trial: ' + (salesRow.trialPct || '30%') + ' | Before Dispatch: ' + (salesRow.beforeDispatchPct || '20%') + ' | SOP: ' + (salesRow.sopPct || '10%'));

  return {
    trackerId: tid,
    mouldNumber: mouldNo,
    customerName: salesRow.customerName || '',
    customerAddress: prof.customerAddress || '',
    customerGstin: prof.customerGstin || '',
    customerPoNumber: salesRow.customerPoNumber || '',
    customerPoDate: prof.customerPoDate || '',
    projectName: salesRow.projectName || '',
    projectDescription: salesRow.projectDescription || '',
    quantity: salesRow.quantity || 1,
    mouldCost: mouldCost,
    advancePct: salesRow.advancePct || '40%',
    trialPct: salesRow.trialPct || '30%',
    beforeDispatchPct: salesRow.beforeDispatchPct || '20%',
    sopPct: salesRow.sopPct || '10%',
    termsSummary: termsSummary,
    projectDate: salesRow.projectDate || '',
    latestPiId: latestPi ? latestPi.piId : '',
    proformaInvoiceNo: latestPi ? latestPi.piNumber : '',
    latestPiDate: latestPi ? latestPi.piDate : (salesRow.projectDate || ''),
    latestPiStatus: latestPi ? latestPi.status : '',
    proformaInvoices: computedPis,
    receipts: rowReceipts,
    creditTransfersIn: adjInList,
    creditTransfersOut: adjOutList,
    gstRatePct: gstRatePct,
    gstAmount: gstAmount,
    totalIncludingGst: totalIncludingGst,
    advanceReceived: advanceReceived,
    trialReceived: trialReceived,
    beforeDispatchReceived: beforeDispatchReceived,
    sopReceived: sopReceived,
    grossReceiptsTotal: grossReceiptTotal,
    creditInTotal: creditInTotal,
    creditOutTotal: creditOutTotal,
    totalReceived: netEffectiveReceived,
    basePendingAmount: basePendingAmount,
    pendingAmount: remainingBalanceInclGst,
    remainingBalanceInclGst: remainingBalanceInclGst,
    receivedPct: receivedPct,
    balancePct: balancePct,
    receivedPctLabel: spiRound2_(receivedPct) + '%',
    balancePctLabel: spiRound2_(balancePct) + '%',
    stageBreakdown: stageBreakdown,
    syncedAdvanceProgress: syncedAdvanceProgress,
    wipStage: wipStage,
    wipStatus: wipStatus,
    viewStage: viewStage,
    trialStatus: salesRow.trialStatus || 'Pending',
    operationalMilestone: salesRow.operationalMilestone || 'Advance Eligible',
    movedToSalesBy: prof.movedToSalesBy || '',
    movedToSalesAt: prof.movedToSalesAt || '',
    tallyInvoiceNo: tallyInvNo,
    tallyInvoiceDate: prof.tallyInvoiceDate || '',
    tallyInvoiceStatus: tallyInvStatus,
    tallyAttachmentFileId: prof.tallyAttachmentFileId || '',
    tallyAttachmentName: prof.tallyAttachmentName || '',
    closingRemarks: prof.closingRemarks || '',
    closingDepartment: prof.closingDepartment || '',
    closingDate: prof.closingDate || '',
    closedBy: prof.closedBy || '',
    closedAt: prof.closedAt || '',
    availableCreditForTransfer: availableCreditForTransfer,
    linkedPoId: salesRow.linkedPoId || '',
    linkedPoNumber: salesRow.linkedPoNumber || '',
    linkedProjectId: salesRow.linkedProjectId || '',
    updatedAt: prof.updatedAt || salesRow.updatedAt || ''
  };
}

function syncSalesLedgerRowBackToTracker_(trackerId, mouldNumber, actorEmail, optCtx) {
  if (typeof loadSalesProjectTrackerRowsReadOnly_ !== 'function' || typeof persistSalesTrackerRows_ !== 'function') {
    return { ok: false, skipped: true };
  }
  var ctx = optCtx || {};
  var pis = ctx.pis || loadAllSalesProformaInvoices_();
  var receipts = ctx.receipts || loadAllCustomerPaymentReceipts_();
  var adjustments = ctx.adjustments || loadAllCustomerCreditAdjustments_();
  var profiles = ctx.profiles || loadAllSalesFinanceProfiles_();
  var profMap = buildFinanceProfileLookupMap_(profiles);

  var rows = loadSalesProjectTrackerRowsReadOnly_().rows.slice();
  var idx = findSalesTrackerRowIndexByIdOrMould_(rows, trackerId, mouldNumber);
  if (idx === -1) return { ok: false, notFound: true };

  var prev = rows[idx];
  var prof = findMatchingFinanceProfile_(prev, profMap);
  var ledger = computeSalesLedgerRecord_(prev, prof, pis, receipts, adjustments);

  var nowIso = spiNowIso_();
  var merged = JSON.parse(JSON.stringify(prev));
  var mc = spiRound2_(Math.max(0, Number(merged.mouldCost) || 0));
  // Keep Sales Tracker `receivedCost + pendingCost` compatible with base Mould Cost invariants
  var syncedReceived = (mc > 0 && ledger.totalReceived > mc) ? mc : ledger.totalReceived;
  merged.receivedCost = spiRound2_(Math.max(0, syncedReceived));
  merged.pendingCost = spiRound2_(Math.max(0, mc - merged.receivedCost));
  merged.advancePaymentProgress = ledger.syncedAdvanceProgress;
  merged.mouldStatus = spiWipStageToSalesMouldStatus_(ledger.wipStage);
  merged.wipStatus = ledger.wipStatus;

  if (ledger.viewStage === 'CLOSED') {
    merged.currentStatus = 'Cancelled';
  } else if (ledger.wipStatus === 'WORK IN PROGRESS') {
    merged.currentStatus = 'WORK IN PROGRESS';
  } else if (ledger.viewStage === 'SALES') {
    merged.currentStatus = (ledger.tallyInvoiceStatus === 'Settled') ? 'Completed' : 'In Progress';
  }

  if (ledger.tallyInvoiceNo) merged.financeInvoiceNo = ledger.tallyInvoiceNo;
  if (ledger.tallyInvoiceStatus) merged.financeInvoiceStatus = ledger.tallyInvoiceStatus;
  if (ledger.gstRatePct !== '') merged.gstRatePct = ledger.gstRatePct;
  merged.updatedAt = nowIso;
  merged.updatedBy = actorEmail || merged.updatedBy || 'finance-sync';

  rows[idx] = normalizeSalesTrackerRow_(merged, idx);
  var persistRes = persistSalesTrackerRows_(rows);
  if (!persistRes || !persistRes.ok) {
    return { ok: false, error: (persistRes && persistRes.error) || errorResponse_('PERSISTENCE_FAILED', 'Unable to sync Sales Project Tracker.') };
  }
  if (typeof invalidateWorkbookReadCache_ === 'function' && typeof SALES_PROJECT_TRACKER_SHEET_NAME !== 'undefined') {
    invalidateWorkbookReadCache_(SALES_PROJECT_TRACKER_SHEET_NAME);
  }
  if (typeof bumpPortalSyncToken_ === 'function') {
    bumpPortalSyncToken_(['SPT', 'FIN_PROFORMA', 'PROJ', 'OVERVIEW']);
  }
  return { ok: true, row: rows[idx], ledger: ledger };
}

// ─── Read API ───────────────────────────────────────────────────────────────

function getSalesProformaWorkspaceForUser_(userProfile) {
  var authErr = enforceSalesProformaReadAccess_(userProfile);
  if (authErr) return authErr;

  var salesLoaded = (typeof loadSalesProjectTrackerRowsReadOnly_ === 'function')
    ? loadSalesProjectTrackerRowsReadOnly_()
    : { rows: [] };
  var salesRows = salesLoaded.rows || [];
  var pis = loadAllSalesProformaInvoices_();
  var receipts = loadAllCustomerPaymentReceipts_();
  var adjustments = loadAllCustomerCreditAdjustments_();
  var profiles = loadAllSalesFinanceProfiles_();
  var profMap = buildFinanceProfileLookupMap_(profiles);

  var ledgers = salesRows.map(function(r) {
    return computeSalesLedgerRecord_(r, findMatchingFinanceProfile_(r, profMap), pis, receipts, adjustments);
  });

  var ledgerById = {};
  ledgers.forEach(function(l) {
    if (l.trackerId) ledgerById[l.trackerId] = l;
  });

  var allPisEnriched = pis.map(function(pi) {
    var l = ledgerById[pi.trackerId];
    var matchPi = (l && l.proformaInvoices || []).filter(function(x) { return x.piId === pi.piId; })[0];
    return matchPi || pi;
  }).sort(function(a, b) {
    return String(b.createdAt || b.piDate).localeCompare(String(a.createdAt || a.piDate));
  });

  var allReceiptsSorted = receipts.slice().sort(function(a, b) {
    return String(b.createdAt || b.receivedDate).localeCompare(String(a.createdAt || a.receivedDate));
  });
  var allAdjustmentsSorted = adjustments.slice().sort(function(a, b) {
    return String(b.createdAt || a.transferDate).localeCompare(String(a.createdAt || a.transferDate));
  });

  var canManage = canManageSalesProformaFinance_(userProfile);
  var caps = (typeof getSalesAndProjectRoleCapabilities_ === 'function')
    ? getSalesAndProjectRoleCapabilities_(userProfile)
    : {};

  return {
    ok: true,
    syncToken: (typeof getPortalSyncTokenSnapshot_ === 'function') ? getPortalSyncTokenSnapshot_(['SPT', 'FIN_PROFORMA']) : '',
    serverTime: spiNowIso_(),
    data: {
      companyProfile: (typeof KTPL_SALES_PROFORMA_PROFILE !== 'undefined') ? KTPL_SALES_PROFORMA_PROFILE : {},
      ledgers: ledgers,
      proformaInvoices: allPisEnriched,
      receipts: allReceiptsSorted,
      creditAdjustments: allAdjustmentsSorted,
      capabilities: {
        canManageFinance: canManage,
        canUpdateWipStage: Boolean(caps.canUpdateSalesWipStage || caps.canUpdateOperationalMilestones || canManage),
        isReadOnly: !canManage
      },
      options: {
        piStages: SALES_PI_STAGES.slice(),
        wipStages: SALES_WIP_STAGES.slice(),
        tallyInvoiceStatuses: (typeof SALES_TRACKER_FINANCE_INVOICE_STATUS_OPTIONS !== 'undefined')
          ? SALES_TRACKER_FINANCE_INVOICE_STATUS_OPTIONS.slice()
          : ['Not Invoiced', 'Draft Invoice', 'Proforma Issued', 'GST Tax Invoice Issued', 'Settled'],
        closingDepartments: ['FINANCE', 'SALES', 'PRODUCTION', 'DESIGN', 'QAQC', 'MANAGEMENT']
      }
    }
  };
}

// ─── Write Operations ───────────────────────────────────────────────────────

function createSalesProformaInvoiceForUser_(userProfile, payload) {
  var authErr = enforceSalesProformaWriteAccess_(userProfile, 'Create Sales Proforma Invoice');
  if (authErr) return authErr;

  payload = payload || {};
  var trackerId = spiTrim_(payload.trackerId);
  var mouldNoInput = spiTrim_(payload.mouldNumber);
  if (!trackerId && !mouldNoInput) {
    return errorResponse_('INVALID_INPUT', 'Select a Sales Mould Number / project before generating a Proforma Invoice.');
  }

  var stage = spiNormalizePiStage_(payload.paymentStage, '');
  if (!stage || SALES_PI_STAGES.indexOf(stage) === -1) {
    return errorResponse_('INVALID_INPUT', 'Payment Stage must be one of: Advance, Trial, Before Dispatch, or SOP.');
  }

  var piDate = spiParseIsoDate_(payload.piDate) || spiTodayIso_();
  var custAddress = spiTrim_(payload.customerAddress);
  var custGstin = spiTrim_(payload.customerGstin).toUpperCase();
  var custPoNo = spiTrim_(payload.customerPoNumber);
  var custPoDate = spiParseIsoDate_(payload.customerPoDate);
  var subject = spiTrim_(payload.subject);
  var descNote = spiTrim_(payload.descriptionNote);
  var termsAndRemarks = spiTrim_(payload.termsAndRemarks);

  if (!subject) return errorResponse_('INVALID_INPUT', 'Proforma Invoice Subject is required.');
  if (custGstin && typeof isValidIndianGstinFormat_ === 'function' && !isValidIndianGstinFormat_(custGstin)) {
    return errorResponse_('INVALID_GSTIN', 'Customer GSTIN format is invalid (expected 15-character Indian GSTIN).');
  }
  if (typeof validateFreeTextFields_ === 'function') {
    var txtErr = validateFreeTextFields_([
      [custAddress, 'Customer Address', 500, false],
      [custPoNo, 'Customer PO Number', 100, false],
      [subject, 'Subject', 300, false],
      [descNote, 'Description', 500, false],
      [termsAndRemarks, 'Terms and Conditions / Remarks', 1000, false]
    ]);
    if (txtErr) return txtErr;
  }

  var rawLines = Array.isArray(payload.lineItems) ? payload.lineItems : [];
  if (rawLines.length === 0) {
    return errorResponse_('INVALID_INPUT', 'At least one Proforma Invoice line item is required.');
  }

  var pctInput = spiParseNum_(payload.paymentPct, NaN);
  if (!isFinite(pctInput) || pctInput <= 0 || pctInput > 100) {
    return errorResponse_('INVALID_INPUT', 'Payment Percentage must be greater than 0% and at most 100%.');
  }

  var gstRaw = payload.gstRatePct;
  var hasGst = (gstRaw !== undefined && gstRaw !== null && String(gstRaw).trim() !== '');
  var gstPct = '';
  if (hasGst) {
    var gNum = spiParseNum_(gstRaw, NaN);
    if (!isFinite(gNum) || gNum < 0 || gNum > 50) {
      return errorResponse_('INVALID_INPUT', 'GST Percentage must be between 0% and 50%.');
    }
    gstPct = spiRound2_(gNum);
  }

  var lines = [];
  for (var li = 0; li < rawLines.length; li++) {
    var rl = rawLines[li] || {};
    var lDesc = spiTrim_(rl.description);
    var lQty = spiRound2_(spiParseNum_(rl.qty, NaN));
    var lUnitPrice = spiRound2_(spiParseNum_(rl.unitPrice, NaN));
    var lPct = (rl.paymentPct !== undefined && rl.paymentPct !== '' && isFinite(Number(rl.paymentPct)))
      ? spiRound2_(Math.max(0, Math.min(100, Number(rl.paymentPct))))
      : spiRound2_(pctInput);
    if (!lDesc) return errorResponse_('INVALID_INPUT', 'Line item #' + (li + 1) + ' description is required.');
    if (!isFinite(lQty) || lQty <= 0) return errorResponse_('INVALID_INPUT', 'Line item #' + (li + 1) + ' quantity must be greater than 0.');
    if (!isFinite(lUnitPrice) || lUnitPrice < 0) return errorResponse_('INVALID_INPUT', 'Line item #' + (li + 1) + ' unit price must be non-negative.');
    var linePayable = spiRound2_((lQty * lUnitPrice * lPct) / 100);
    lines.push({
      sNo: li + 1,
      description: lDesc,
      qty: lQty,
      unitPrice: lUnitPrice,
      paymentPct: lPct,
      amountPayable: linePayable
    });
  }

  var lock = LockService.getScriptLock();
  if (!lock || !lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Sales Proforma module is busy. Please retry.');
  }
  try {
    var salesRows = (typeof loadSalesProjectTrackerRowsReadOnly_ === 'function')
      ? loadSalesProjectTrackerRowsReadOnly_().rows.slice()
      : [];
    var rowIdx = findSalesTrackerRowIndexByIdOrMould_(salesRows, trackerId, mouldNoInput);
    if (rowIdx === -1) {
      return errorResponse_('NOT_FOUND', 'Linked Sales project / Mould Number was not found.');
    }
    var salesRow = salesRows[rowIdx];

    var profiles = loadAllSalesFinanceProfiles_();
    var profIdx = -1;
    for (var pi = 0; pi < profiles.length; pi++) {
      if (profiles[pi] && profiles[pi].trackerId === salesRow.trackerId) { profIdx = pi; break; }
    }
    var existingProf = profIdx !== -1 ? profiles[profIdx] : null;
    if (existingProf && existingProf.viewStage === 'CLOSED') {
      return errorResponse_('MOULD_CLOSED', 'Cannot generate a Proforma Invoice for a Closed / Cancelled mould.');
    }

    var allPis = loadAllSalesProformaInvoices_();
    var fyCode = spiComputeFyCode_(piDate);
    var alloc = allocateNextSalesDocNumber_(PROP_KEYS.SALES_PROFORMA_COUNTER, 'KTPL/PI', fyCode, allPis.map(function(x) { return x.piNumber; }));
    var nowIso = spiNowIso_();

    var baseAmount = spiRound2_(lines.reduce(function(acc, l) { return acc + (l.qty * l.unitPrice); }, 0));
    var payableBeforeGst = spiRound2_(lines.reduce(function(acc, l) { return acc + l.amountPayable; }, 0));
    var gstAmount = hasGst ? spiRound2_((payableBeforeGst * gstPct) / 100) : 0;
    var totalPayable = spiRound2_(payableBeforeGst + gstAmount);

    var newPi = normalizeSalesProformaInvoice_({
      piId: spiGenId_('SPI'),
      piNumber: alloc.number,
      piDate: piDate,
      fiscalYear: alloc.fiscalYear,
      sequenceNo: alloc.sequenceNo,
      trackerId: salesRow.trackerId,
      mouldNumber: salesRow.mouldNumber || salesRow.toolNumber,
      customerName: salesRow.customerName,
      customerAddress: custAddress || (existingProf ? existingProf.customerAddress : ''),
      customerGstin: custGstin || (existingProf ? existingProf.customerGstin : ''),
      customerPoNumber: custPoNo || salesRow.customerPoNumber || '',
      customerPoDate: custPoDate || (existingProf ? existingProf.customerPoDate : ''),
      projectName: salesRow.projectName,
      projectDescription: salesRow.projectDescription || '',
      paymentStage: stage,
      subject: subject,
      descriptionNote: descNote,
      lineItems: lines,
      baseAmount: baseAmount,
      paymentPct: spiRound2_(pctInput),
      payableBeforeGst: payableBeforeGst,
      gstRatePct: hasGst ? gstPct : '',
      gstAmount: gstAmount,
      totalPayable: totalPayable,
      amountInWords: spiFormatAmountInWords_(totalPayable),
      termsAndRemarks: termsAndRemarks,
      paidAmount: 0,
      pendingAmount: totalPayable,
      status: 'Issued',
      createdBy: userProfile.email,
      createdAt: nowIso,
      updatedBy: userProfile.email,
      updatedAt: nowIso
    });

    allPis.push(newPi);
    var pRes = persistAllSalesProformaInvoices_(allPis);
    if (!pRes.ok) return pRes.error;

    // Persist Finance Customer Address / GSTIN / PO Date metadata alongside GST if supplied
    var updatedProf = normalizeSalesFinanceProfile_(Object.assign({}, existingProf || {}, {
      trackerId: salesRow.trackerId,
      mouldNumber: salesRow.mouldNumber || salesRow.toolNumber,
      customerName: salesRow.customerName,
      customerAddress: newPi.customerAddress,
      customerGstin: newPi.customerGstin,
      customerPoDate: newPi.customerPoDate,
      gstRatePct: hasGst ? gstPct : (existingProf ? existingProf.gstRatePct : ''),
      updatedBy: userProfile.email,
      updatedAt: nowIso
    }));
    if (profIdx !== -1) profiles[profIdx] = updatedProf;
    else profiles.push(updatedProf);
    persistAllSalesFinanceProfiles_(profiles);

    syncSalesLedgerRowBackToTracker_(salesRow.trackerId, salesRow.mouldNumber, userProfile.email, {
      pis: allPis,
      profiles: profiles
    });

    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'FINANCE',
        eventType: 'SALES_PROFORMA_INVOICE_CREATED',
        severity: 'INFO',
        outcome: 'SUCCESS',
        actor: userProfile.email,
        actorKnown: true,
        actorRole: userProfile.role,
        targetEntity: 'SALES_PROFORMA_INVOICE',
        resourceId: newPi.piNumber,
        summary: 'Generated Proforma Invoice ' + newPi.piNumber + ' (' + stage + ') for Mould ' + newPi.mouldNumber
      });
    }

    return {
      ok: true,
      data: {
        proformaInvoice: newPi,
        workspace: getSalesProformaWorkspaceForUser_(userProfile).data
      },
      message: 'Proforma Invoice ' + newPi.piNumber + ' generated for Mould ' + newPi.mouldNumber + '.'
    };
  } finally {
    try { lock.releaseLock(); } catch (eRel) {}
  }
}

function recordCustomerPaymentReceiptForUser_(userProfile, payload) {
  var authErr = enforceSalesProformaWriteAccess_(userProfile, 'Record Customer Payment Receipt');
  if (authErr) return authErr;

  payload = payload || {};
  var trackerId = spiTrim_(payload.trackerId);
  var mouldNoInput = spiTrim_(payload.mouldNumber);
  var piId = spiTrim_(payload.piId);
  var stage = spiNormalizePiStage_(payload.paymentStage, '');
  var recAmount = spiRound2_(spiParseNum_(payload.receivedAmount, NaN));
  var recDate = spiParseIsoDate_(payload.receivedDate);
  var payRef = spiTrim_(payload.paymentReference);
  var remarks = spiTrim_(payload.remarks);
  var idempKey = spiTrim_(payload.idempotencyKey);

  if (!trackerId && !mouldNoInput) return errorResponse_('INVALID_INPUT', 'Mould Number / Project is required.');
  if (!stage || SALES_PI_STAGES.indexOf(stage) === -1) {
    return errorResponse_('INVALID_INPUT', 'Payment Stage must be Advance, Trial, Before Dispatch, or SOP.');
  }
  if (!isFinite(recAmount) || recAmount <= 0 || recAmount > 1e12) {
    return errorResponse_('INVALID_INPUT', 'Received Amount must be a valid positive number.');
  }
  if (!recDate) return errorResponse_('INVALID_INPUT', 'Valid Received Date (YYYY-MM-DD) is required.');
  if (!payRef) return errorResponse_('INVALID_INPUT', 'Payment Reference (UTR / Cheque / NEFT Ref) is required to prevent duplicate entries.');

  if (typeof validateFreeTextFields_ === 'function') {
    var txtErr = validateFreeTextFields_([
      [payRef, 'Payment Reference', 120, false],
      [remarks, 'Remarks', 500, false]
    ]);
    if (txtErr) return txtErr;
  }

  var lock = LockService.getScriptLock();
  if (!lock || !lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Payment Receipt module is busy. Please retry.');
  }
  try {
    var salesRows = (typeof loadSalesProjectTrackerRowsReadOnly_ === 'function')
      ? loadSalesProjectTrackerRowsReadOnly_().rows.slice()
      : [];
    var rowIdx = findSalesTrackerRowIndexByIdOrMould_(salesRows, trackerId, mouldNoInput);
    if (rowIdx === -1) {
      return errorResponse_('NOT_FOUND', 'Sales project / Mould Number not found.');
    }
    var salesRow = salesRows[rowIdx];

    var allPis = loadAllSalesProformaInvoices_();
    var allReceipts = loadAllCustomerPaymentReceipts_();
    var allAdjustments = loadAllCustomerCreditAdjustments_();
    var profiles = loadAllSalesFinanceProfiles_();
    var profMap = buildFinanceProfileLookupMap_(profiles);
    var finProf = findMatchingFinanceProfile_(salesRow, profMap);

    if (finProf && finProf.viewStage === 'CLOSED') {
      return errorResponse_('MOULD_CLOSED', 'Cannot record new customer receipts against a Closed / Cancelled mould.');
    }

    // Duplicate receipt guard (preserves history and prevents accidental double-entry)
    var normRef = spiNormalizeKey_(payRef);
    var dupFound = allReceipts.some(function(r) {
      if (!r || r.status === 'VOID') return false;
      if (idempKey && r.idempotencyKey && r.idempotencyKey === idempKey) return true;
      var sameTarget = (r.trackerId === salesRow.trackerId) || (spiNormalizeKey_(r.mouldNumber) === spiNormalizeKey_(salesRow.mouldNumber));
      if (!sameTarget) return false;
      if (piId && r.piId && r.piId === piId && spiNormalizeKey_(r.paymentReference) === normRef && Math.abs(r.receivedAmount - recAmount) <= 0.01) {
        return true;
      }
      return (r.paymentStage === stage && r.receivedDate === recDate && spiNormalizeKey_(r.paymentReference) === normRef && Math.abs(r.receivedAmount - recAmount) <= 0.01);
    });
    if (dupFound) {
      return errorResponse_('DUPLICATE_RECEIPT', 'Duplicate customer receipt detected for reference "' + payRef + '" on ' + recDate + '. Existing payment history is preserved.');
    }

    // Optional linked Proforma Invoice validation
    var linkedPi = null;
    if (piId) {
      for (var piIdx = 0; piIdx < allPis.length; piIdx++) {
        if (allPis[piIdx] && allPis[piIdx].piId === piId) { linkedPi = allPis[piIdx]; break; }
      }
      if (!linkedPi) return errorResponse_('NOT_FOUND', 'Selected Proforma Invoice was not found.');
      if (linkedPi.trackerId !== salesRow.trackerId && spiNormalizeKey_(linkedPi.mouldNumber) !== spiNormalizeKey_(salesRow.mouldNumber)) {
        return errorResponse_('INVALID_INPUT', 'Selected Proforma Invoice belongs to a different mould.');
      }
      if (linkedPi.status === 'Cancelled') {
        return errorResponse_('PI_CANCELLED', 'Selected Proforma Invoice "' + linkedPi.piNumber + '" is Cancelled.');
      }
    }

    var currentLedger = computeSalesLedgerRecord_(salesRow, finProf, allPis, allReceipts, allAdjustments);
    var capTotal = Math.max(currentLedger.mouldCost, currentLedger.totalIncludingGst);
    if (capTotal > 0 && (currentLedger.totalReceived + recAmount) > (capTotal + 0.05)) {
      return errorResponse_('EXCEEDS_CONTRACT_VALUE',
        'Recorded receipts (₹' + spiRound2_(currentLedger.totalReceived + recAmount) + ') cannot exceed contract total (₹' + capTotal + '). Update GST % first if collecting GST.');
    }

    var fyCode = spiComputeFyCode_(recDate);
    var rcptAlloc = allocateNextSalesDocNumber_(PROP_KEYS.CUSTOMER_RECEIPT_COUNTER, 'KTPL/RCPT', fyCode, allReceipts.map(function(x) { return x.receiptNumber; }));
    var nowIso = spiNowIso_();

    var piRemainingBefore = 0;
    var piRemainingAfter = 0;
    if (linkedPi) {
      var prevPiMatch = currentLedger.proformaInvoices.filter(function(p) { return p.piId === linkedPi.piId; })[0];
      var prevPiPaid = prevPiMatch ? prevPiMatch.paidAmount : 0;
      piRemainingBefore = spiRound2_(Math.max(0, linkedPi.totalPayable - prevPiPaid));
      piRemainingAfter = spiRound2_(Math.max(0, linkedPi.totalPayable - (prevPiPaid + recAmount)));
    }
    var balanceBasis = (currentLedger.gstRatePct !== '') ? currentLedger.totalIncludingGst : currentLedger.mouldCost;
    var remProjectAfter = spiRound2_(Math.max(0, balanceBasis - (currentLedger.totalReceived + recAmount)));

    var newReceipt = normalizeCustomerPaymentReceipt_({
      receiptId: spiGenId_('RCPT'),
      receiptNumber: rcptAlloc.number,
      trackerId: salesRow.trackerId,
      mouldNumber: salesRow.mouldNumber || salesRow.toolNumber,
      customerName: salesRow.customerName,
      piId: linkedPi ? linkedPi.piId : '',
      piNumber: linkedPi ? linkedPi.piNumber : '',
      paymentStage: stage,
      receivedAmount: recAmount,
      receivedDate: recDate,
      paymentReference: payRef,
      remarks: remarks,
      baseMouldCostSnapshot: currentLedger.mouldCost,
      remainingOnPiSnapshot: piRemainingAfter,
      remainingProjectBalanceSnapshot: remProjectAfter,
      status: 'RECORDED',
      idempotencyKey: idempKey || (salesRow.trackerId + '|' + stage + '|' + recDate + '|' + normRef + '|' + recAmount),
      createdBy: userProfile.email,
      createdAt: nowIso
    });

    allReceipts.push(newReceipt);
    var recPersist = persistAllCustomerPaymentReceipts_(allReceipts);
    if (!recPersist.ok) return recPersist.error;

    // Update PI status snapshot (automatically closes PI when fully paid)
    if (linkedPi) {
      for (var upi = 0; upi < allPis.length; upi++) {
        if (allPis[upi] && allPis[upi].piId === linkedPi.piId) {
          var newPiPaid = spiRound2_(linkedPi.totalPayable - piRemainingBefore + recAmount);
          allPis[upi].paidAmount = newPiPaid;
          allPis[upi].pendingAmount = spiRound2_(Math.max(0, allPis[upi].totalPayable - newPiPaid));
          allPis[upi].status = (allPis[upi].totalPayable > 0 && newPiPaid >= allPis[upi].totalPayable - 0.01) ? 'Closed' : 'Partially Paid';
          if (allPis[upi].status === 'Closed' && !allPis[upi].closedAt) allPis[upi].closedAt = nowIso;
          allPis[upi].updatedBy = userProfile.email;
          allPis[upi].updatedAt = nowIso;
          break;
        }
      }
      persistAllSalesProformaInvoices_(allPis);
    }

    var syncRes = syncSalesLedgerRowBackToTracker_(salesRow.trackerId, salesRow.mouldNumber, userProfile.email, {
      pis: allPis,
      receipts: allReceipts,
      adjustments: allAdjustments,
      profiles: profiles
    });

    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'FINANCE',
        eventType: 'CUSTOMER_PAYMENT_RECEIPT_RECORDED',
        severity: 'INFO',
        outcome: 'SUCCESS',
        actor: userProfile.email,
        actorKnown: true,
        actorRole: userProfile.role,
        targetEntity: 'CUSTOMER_PAYMENT_RECEIPT',
        resourceId: newReceipt.receiptNumber,
        summary: 'Recorded receipt ' + newReceipt.receiptNumber + ' (' + stage + ': ₹' + recAmount + ') for Mould ' + newReceipt.mouldNumber
      });
    }

    return {
      ok: true,
      data: {
        receipt: newReceipt,
        syncedLedger: syncRes.ledger || null,
        workspace: getSalesProformaWorkspaceForUser_(userProfile).data
      },
      message: 'Receipt ' + newReceipt.receiptNumber + ' recorded for ' + stage + ' (₹' + recAmount + '). Sales Tracker synchronized.'
    };
  } finally {
    try { lock.releaseLock(); } catch (eRel) {}
  }
}

function updateSalesWipStageForUser_(userProfile, payload) {
  var authErr = enforceSalesWipStageUpdateAccess_(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var trackerId = spiTrim_(payload.trackerId);
  var mouldNoInput = spiTrim_(payload.mouldNumber);
  var wipStage = spiNormalizeWipStage_(payload.wipStage, '');
  if (!trackerId && !mouldNoInput) return errorResponse_('INVALID_INPUT', 'trackerId or mouldNumber is required.');
  if (!wipStage || SALES_WIP_STAGES.indexOf(wipStage) === -1) {
    return errorResponse_('INVALID_INPUT', 'WIP stage must be Design, Manufacturing, Trial, or Hold.');
  }

  var lock = LockService.getScriptLock();
  if (!lock || !lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'WIP status update is busy. Please retry.');
  }
  try {
    var salesRows = (typeof loadSalesProjectTrackerRowsReadOnly_ === 'function')
      ? loadSalesProjectTrackerRowsReadOnly_().rows.slice()
      : [];
    var rowIdx = findSalesTrackerRowIndexByIdOrMould_(salesRows, trackerId, mouldNoInput);
    if (rowIdx === -1) return errorResponse_('NOT_FOUND', 'Sales project not found.');
    var salesRow = salesRows[rowIdx];

    var profiles = loadAllSalesFinanceProfiles_();
    var profIdx = -1;
    for (var i = 0; i < profiles.length; i++) {
      if (profiles[i] && profiles[i].trackerId === salesRow.trackerId) { profIdx = i; break; }
    }
    var prevProf = profIdx !== -1 ? profiles[profIdx] : null;
    if (prevProf && prevProf.viewStage === 'CLOSED') {
      return errorResponse_('MOULD_CLOSED', 'Cannot update WIP stage on a Closed / Cancelled mould.');
    }

    var nowIso = spiNowIso_();
    var updatedProf = normalizeSalesFinanceProfile_(Object.assign({}, prevProf || {}, {
      trackerId: salesRow.trackerId,
      mouldNumber: salesRow.mouldNumber || salesRow.toolNumber,
      customerName: salesRow.customerName,
      wipStage: wipStage,
      updatedBy: userProfile.email,
      updatedAt: nowIso
    }));
    if (profIdx !== -1) profiles[profIdx] = updatedProf;
    else profiles.push(updatedProf);
    var saveProf = persistAllSalesFinanceProfiles_(profiles);
    if (!saveProf.ok) return saveProf.error;

    syncSalesLedgerRowBackToTracker_(salesRow.trackerId, salesRow.mouldNumber, userProfile.email, { profiles: profiles });

    return {
      ok: true,
      data: {
        wipStage: wipStage,
        workspace: canAccessSalesProformaWorkspace_(userProfile) ? getSalesProformaWorkspaceForUser_(userProfile).data : null
      },
      message: 'Updated WIP operational stage for Mould ' + (salesRow.mouldNumber || salesRow.toolNumber) + ' to "' + wipStage + '".'
    };
  } finally {
    try { lock.releaseLock(); } catch (eRel) {}
  }
}

function updateSalesFinanceGstAndTallyForUser_(userProfile, payload) {
  var authErr = enforceSalesProformaWriteAccess_(userProfile, 'Update GST & Tally Invoice Metadata');
  if (authErr) return authErr;

  payload = payload || {};
  var trackerId = spiTrim_(payload.trackerId);
  var mouldNoInput = spiTrim_(payload.mouldNumber);
  if (!trackerId && !mouldNoInput) return errorResponse_('INVALID_INPUT', 'trackerId or mouldNumber is required.');

  var hasGstInput = (payload.gstRatePct !== undefined && payload.gstRatePct !== null && String(payload.gstRatePct).trim() !== '');
  var gstVal = '';
  if (hasGstInput) {
    var gNum = spiParseNum_(payload.gstRatePct, NaN);
    if (!isFinite(gNum) || gNum < 0 || gNum > 50) {
      return errorResponse_('INVALID_INPUT', 'GST Percentage must be between 0% and 50%.');
    }
    gstVal = spiRound2_(gNum);
  }

  var custGstin = spiTrim_(payload.customerGstin).toUpperCase();
  if (custGstin && typeof isValidIndianGstinFormat_ === 'function' && !isValidIndianGstinFormat_(custGstin)) {
    return errorResponse_('INVALID_GSTIN', 'Customer GSTIN format is invalid.');
  }

  var tallyNo = spiTrim_(payload.tallyInvoiceNo);
  var tallyDate = spiParseIsoDate_(payload.tallyInvoiceDate);
  var tallyStatus = spiTrim_(payload.tallyInvoiceStatus);
  var allowedTallyStatuses = (typeof SALES_TRACKER_FINANCE_INVOICE_STATUS_OPTIONS !== 'undefined')
    ? SALES_TRACKER_FINANCE_INVOICE_STATUS_OPTIONS
    : ['Not Invoiced', 'Draft Invoice', 'Proforma Issued', 'GST Tax Invoice Issued', 'Settled'];
  if (tallyStatus && allowedTallyStatuses.indexOf(tallyStatus) === -1) {
    return errorResponse_('INVALID_INPUT', 'Invalid Tally Invoice Status "' + tallyStatus + '".');
  }
  var nextWipStage = (payload.wipStage !== undefined && payload.wipStage !== '')
    ? spiNormalizeWipStage_(payload.wipStage, '')
    : '';
  if (payload.wipStage !== undefined && payload.wipStage !== '' && (!nextWipStage || SALES_WIP_STAGES.indexOf(nextWipStage) === -1)) {
    return errorResponse_('INVALID_INPUT', 'WIP stage must be Design, Manufacturing, Trial, or Hold.');
  }

  var lock = LockService.getScriptLock();
  if (!lock || !lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Sales Finance update is busy. Please retry.');
  }
  try {
    var salesRows = (typeof loadSalesProjectTrackerRowsReadOnly_ === 'function')
      ? loadSalesProjectTrackerRowsReadOnly_().rows.slice()
      : [];
    var rowIdx = findSalesTrackerRowIndexByIdOrMould_(salesRows, trackerId, mouldNoInput);
    if (rowIdx === -1) return errorResponse_('NOT_FOUND', 'Sales project not found.');
    var salesRow = salesRows[rowIdx];

    var profiles = loadAllSalesFinanceProfiles_();
    var profIdx = -1;
    for (var i = 0; i < profiles.length; i++) {
      if (profiles[i] && profiles[i].trackerId === salesRow.trackerId) { profIdx = i; break; }
    }
    var prevProf = profIdx !== -1 ? profiles[profIdx] : {};
    var nowIso = spiNowIso_();

    var nextProf = normalizeSalesFinanceProfile_(Object.assign({}, prevProf, {
      trackerId: salesRow.trackerId,
      mouldNumber: salesRow.mouldNumber || salesRow.toolNumber,
      customerName: salesRow.customerName,
      customerAddress: payload.customerAddress !== undefined ? spiTrim_(payload.customerAddress) : prevProf.customerAddress,
      customerGstin: payload.customerGstin !== undefined ? custGstin : prevProf.customerGstin,
      customerPoDate: payload.customerPoDate !== undefined ? spiParseIsoDate_(payload.customerPoDate) : prevProf.customerPoDate,
      gstRatePct: payload.gstRatePct !== undefined ? (hasGstInput ? gstVal : '') : prevProf.gstRatePct,
      tallyInvoiceNo: payload.tallyInvoiceNo !== undefined ? tallyNo : prevProf.tallyInvoiceNo,
      tallyInvoiceDate: payload.tallyInvoiceDate !== undefined ? tallyDate : prevProf.tallyInvoiceDate,
      tallyInvoiceStatus: tallyStatus || prevProf.tallyInvoiceStatus || 'Not Invoiced',
      tallyAttachmentFileId: payload.tallyAttachmentFileId !== undefined ? spiTrim_(payload.tallyAttachmentFileId) : prevProf.tallyAttachmentFileId,
      tallyAttachmentName: payload.tallyAttachmentName !== undefined ? spiTrim_(payload.tallyAttachmentName) : prevProf.tallyAttachmentName,
      wipStage: (nextWipStage && prevProf.viewStage !== 'CLOSED') ? nextWipStage : prevProf.wipStage,
      updatedBy: userProfile.email,
      updatedAt: nowIso
    }));

    if (profIdx !== -1) profiles[profIdx] = nextProf;
    else profiles.push(nextProf);
    var pRes = persistAllSalesFinanceProfiles_(profiles);
    if (!pRes.ok) return pRes.error;

    syncSalesLedgerRowBackToTracker_(salesRow.trackerId, salesRow.mouldNumber, userProfile.email, { profiles: profiles });

    return {
      ok: true,
      data: {
        profile: nextProf,
        workspace: getSalesProformaWorkspaceForUser_(userProfile).data
      },
      message: 'Updated GST / Tally Invoice details for Mould ' + (salesRow.mouldNumber || salesRow.toolNumber) + '.'
    };
  } finally {
    try { lock.releaseLock(); } catch (eRel) {}
  }
}

function moveSalesMouldToSalesViewForUser_(userProfile, payload) {
  var authErr = enforceSalesProformaWriteAccess_(userProfile, 'Move Mould to Finance Sales View');
  if (authErr) return authErr;

  payload = payload || {};
  var trackerId = spiTrim_(payload.trackerId);
  var mouldNoInput = spiTrim_(payload.mouldNumber);
  if (!trackerId && !mouldNoInput) return errorResponse_('INVALID_INPUT', 'trackerId is required.');

  var lock = LockService.getScriptLock();
  if (!lock || !lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Sales view transition is busy. Please retry.');
  }
  try {
    var salesRows = (typeof loadSalesProjectTrackerRowsReadOnly_ === 'function')
      ? loadSalesProjectTrackerRowsReadOnly_().rows.slice()
      : [];
    var rowIdx = findSalesTrackerRowIndexByIdOrMould_(salesRows, trackerId, mouldNoInput);
    if (rowIdx === -1) return errorResponse_('NOT_FOUND', 'Sales project not found.');
    var salesRow = salesRows[rowIdx];

    var profiles = loadAllSalesFinanceProfiles_();
    var profIdx = -1;
    for (var i = 0; i < profiles.length; i++) {
      if (profiles[i] && profiles[i].trackerId === salesRow.trackerId) { profIdx = i; break; }
    }
    var prevProf = profIdx !== -1 ? profiles[profIdx] : {};
    if (prevProf.viewStage === 'CLOSED') {
      return errorResponse_('MOULD_CLOSED', 'Closed / Cancelled moulds cannot move to Sales View.');
    }
    var curStage = spiTrim_(prevProf.wipStage) || spiNormalizeWipStage_(salesRow.mouldStatus, 'Design');
    var trialApproved = (salesRow.trialStatus === 'T1 Trial Approved' || salesRow.trialStatus === 'Final Trial Approved');
    if (curStage !== 'Trial' && !trialApproved && payload.confirmTrialCompleted !== true) {
      return errorResponse_('TRIAL_NOT_COMPLETED',
        'Operational stage must reach Trial (or be explicitly confirmed completed) before moving from Active WIP to Finance Sales View.');
    }

    var nowIso = spiNowIso_();
    var nextProf = normalizeSalesFinanceProfile_(Object.assign({}, prevProf, {
      trackerId: salesRow.trackerId,
      mouldNumber: salesRow.mouldNumber || salesRow.toolNumber,
      customerName: salesRow.customerName,
      wipStage: 'Trial',
      viewStage: 'SALES',
      movedToSalesBy: userProfile.email,
      movedToSalesAt: nowIso,
      tallyInvoiceNo: payload.tallyInvoiceNo !== undefined ? spiTrim_(payload.tallyInvoiceNo) : (prevProf.tallyInvoiceNo || salesRow.financeInvoiceNo || ''),
      tallyInvoiceDate: payload.tallyInvoiceDate !== undefined ? spiParseIsoDate_(payload.tallyInvoiceDate) : prevProf.tallyInvoiceDate,
      tallyInvoiceStatus: payload.tallyInvoiceStatus !== undefined ? spiTrim_(payload.tallyInvoiceStatus) : (prevProf.tallyInvoiceStatus || salesRow.financeInvoiceStatus || 'Not Invoiced'),
      gstRatePct: payload.gstRatePct !== undefined && String(payload.gstRatePct).trim() !== ''
        ? spiRound2_(Math.max(0, Math.min(50, spiParseNum_(payload.gstRatePct, 0))))
        : prevProf.gstRatePct,
      updatedBy: userProfile.email,
      updatedAt: nowIso
    }));
    if (profIdx !== -1) profiles[profIdx] = nextProf;
    else profiles.push(nextProf);
    var pRes = persistAllSalesFinanceProfiles_(profiles);
    if (!pRes.ok) return pRes.error;

    syncSalesLedgerRowBackToTracker_(salesRow.trackerId, salesRow.mouldNumber, userProfile.email, { profiles: profiles });

    return {
      ok: true,
      data: {
        profile: nextProf,
        workspace: getSalesProformaWorkspaceForUser_(userProfile).data
      },
      message: 'Mould ' + (salesRow.mouldNumber || salesRow.toolNumber) + ' moved from Active WIP to Finance Sales View.'
    };
  } finally {
    try { lock.releaseLock(); } catch (eRel) {}
  }
}

function closeAndCancelSalesMouldForUser_(userProfile, payload) {
  var authErr = enforceSalesProformaWriteAccess_(userProfile, 'Close / Cancel Mould');
  if (authErr) return authErr;

  payload = payload || {};
  var trackerId = spiTrim_(payload.trackerId);
  var mouldNoInput = spiTrim_(payload.mouldNumber);
  var closingRemarks = spiTrim_(payload.closingRemarks);
  var closingDept = spiTrim_(payload.closingDepartment);
  var closingDate = spiParseIsoDate_(payload.closingDate);

  if (!trackerId && !mouldNoInput) return errorResponse_('INVALID_INPUT', 'trackerId or mouldNumber is required.');
  if (!closingRemarks) return errorResponse_('INVALID_INPUT', 'Closing Remarks are required when closing or cancelling a mould.');
  if (!closingDept) return errorResponse_('INVALID_INPUT', 'Closing Department is required.');
  if (!closingDate) return errorResponse_('INVALID_INPUT', 'Valid Closing Date (YYYY-MM-DD) is required.');
  if (typeof validateFreeTextFields_ === 'function') {
    var txtErr = validateFreeTextFields_([
      [closingRemarks, 'Closing Remarks', 500, false],
      [closingDept, 'Closing Department', 80, false]
    ]);
    if (txtErr) return txtErr;
  }

  var lock = LockService.getScriptLock();
  if (!lock || !lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Close / Cancel lock busy. Please retry.');
  }
  try {
    var salesRows = (typeof loadSalesProjectTrackerRowsReadOnly_ === 'function')
      ? loadSalesProjectTrackerRowsReadOnly_().rows.slice()
      : [];
    var rowIdx = findSalesTrackerRowIndexByIdOrMould_(salesRows, trackerId, mouldNoInput);
    if (rowIdx === -1) return errorResponse_('NOT_FOUND', 'Sales project not found.');
    var salesRow = salesRows[rowIdx];

    var profiles = loadAllSalesFinanceProfiles_();
    var profIdx = -1;
    for (var i = 0; i < profiles.length; i++) {
      if (profiles[i] && profiles[i].trackerId === salesRow.trackerId) { profIdx = i; break; }
    }
    var prevProf = profIdx !== -1 ? profiles[profIdx] : {};
    if (prevProf.viewStage === 'CLOSED') {
      return errorResponse_('ALREADY_CLOSED', 'Mould "' + (salesRow.mouldNumber || salesRow.toolNumber) + '" is already Closed / Cancelled.');
    }

    var nowIso = spiNowIso_();
    var allPis = loadAllSalesProformaInvoices_();
    var pisChanged = false;
    allPis.forEach(function(pi) {
      if (!pi) return;
      var sameTarget = (pi.trackerId === salesRow.trackerId) || (spiNormalizeKey_(pi.mouldNumber) === spiNormalizeKey_(salesRow.mouldNumber));
      if (sameTarget && pi.status !== 'Closed' && pi.status !== 'Cancelled') {
        pi.status = 'Cancelled';
        pi.cancelledAt = nowIso;
        pi.cancelReason = closingRemarks;
        pi.updatedBy = userProfile.email;
        pi.updatedAt = nowIso;
        pisChanged = true;
      }
    });
    if (pisChanged) persistAllSalesProformaInvoices_(allPis);

    var nextProf = normalizeSalesFinanceProfile_(Object.assign({}, prevProf, {
      trackerId: salesRow.trackerId,
      mouldNumber: salesRow.mouldNumber || salesRow.toolNumber,
      customerName: salesRow.customerName,
      wipStage: 'Hold',
      wipStatus: 'Cancelled / Closed',
      viewStage: 'CLOSED',
      closingRemarks: closingRemarks,
      closingDepartment: closingDept,
      closingDate: closingDate,
      closedBy: userProfile.email,
      closedAt: nowIso,
      updatedBy: userProfile.email,
      updatedAt: nowIso
    }));
    if (profIdx !== -1) profiles[profIdx] = nextProf;
    else profiles.push(nextProf);
    var pRes = persistAllSalesFinanceProfiles_(profiles);
    if (!pRes.ok) return pRes.error;

    syncSalesLedgerRowBackToTracker_(salesRow.trackerId, salesRow.mouldNumber, userProfile.email, {
      pis: allPis,
      profiles: profiles
    });

    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'FINANCE',
        eventType: 'SALES_MOULD_CLOSED_CANCELLED',
        severity: 'WARN',
        outcome: 'SUCCESS',
        actor: userProfile.email,
        actorKnown: true,
        actorRole: userProfile.role,
        targetEntity: 'SALES_FINANCE_PROFILE',
        resourceId: salesRow.mouldNumber || salesRow.trackerId,
        summary: 'Closed / Cancelled Mould ' + (salesRow.mouldNumber || salesRow.toolNumber) + ' (' + closingDept + ')'
      });
    }

    return {
      ok: true,
      data: {
        profile: nextProf,
        workspace: getSalesProformaWorkspaceForUser_(userProfile).data
      },
      message: 'Mould ' + (salesRow.mouldNumber || salesRow.toolNumber) + ' moved to Closed & Cancelled history. Original receipts remain intact.'
    };
  } finally {
    try { lock.releaseLock(); } catch (eRel) {}
  }
}

function transferCancelledMouldCreditForUser_(userProfile, payload) {
  var authErr = enforceSalesProformaWriteAccess_(userProfile, 'Transfer Cancelled Mould Credit');
  if (authErr) return authErr;

  payload = payload || {};
  var sourceId = spiTrim_(payload.sourceTrackerId);
  var targetId = spiTrim_(payload.targetTrackerId);
  var targetStage = spiNormalizePiStage_(payload.targetStage, 'Advance');
  var targetPiId = spiTrim_(payload.targetPiId);
  var amount = spiRound2_(spiParseNum_(payload.amount, NaN));
  var txDate = spiParseIsoDate_(payload.transferDate) || spiTodayIso_();
  var remarks = spiTrim_(payload.remarks);

  if (!sourceId || !targetId) return errorResponse_('INVALID_INPUT', 'Source cancelled mould and destination mould are both required.');
  if (sourceId === targetId) return errorResponse_('INVALID_INPUT', 'Cannot transfer credit to the same mould.');
  if (SALES_PI_STAGES.indexOf(targetStage) === -1) return errorResponse_('INVALID_INPUT', 'Invalid destination payment stage.');
  if (!isFinite(amount) || amount <= 0) return errorResponse_('INVALID_INPUT', 'Transfer amount must be greater than 0.');
  if (!remarks) return errorResponse_('INVALID_INPUT', 'Remarks explaining the credit adjustment are required.');

  var lock = LockService.getScriptLock();
  if (!lock || !lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Credit transfer lock busy. Please retry.');
  }
  try {
    var salesRows = (typeof loadSalesProjectTrackerRowsReadOnly_ === 'function')
      ? loadSalesProjectTrackerRowsReadOnly_().rows.slice()
      : [];
    var srcIdx = findSalesTrackerRowIndexByIdOrMould_(salesRows, sourceId, payload.sourceMouldNumber);
    var dstIdx = findSalesTrackerRowIndexByIdOrMould_(salesRows, targetId, payload.targetMouldNumber);
    if (srcIdx === -1) return errorResponse_('NOT_FOUND', 'Source cancelled mould was not found.');
    if (dstIdx === -1) return errorResponse_('NOT_FOUND', 'Destination mould was not found.');

    var srcRow = salesRows[srcIdx];
    var dstRow = salesRows[dstIdx];
    if (srcRow.trackerId === dstRow.trackerId) {
      return errorResponse_('INVALID_INPUT', 'Cannot transfer credit to the same mould.');
    }
    if (spiNormalizeKey_(srcRow.customerName) !== spiNormalizeKey_(dstRow.customerName)) {
      return errorResponse_('CUSTOMER_MISMATCH', 'Credit transfer is permitted only between moulds belonging to the same customer ("' + srcRow.customerName + '").');
    }

    var allPis = loadAllSalesProformaInvoices_();
    var allReceipts = loadAllCustomerPaymentReceipts_();
    var allAdjustments = loadAllCustomerCreditAdjustments_();
    var profiles = loadAllSalesFinanceProfiles_();
    var profMap = buildFinanceProfileLookupMap_(profiles);

    var srcLedger = computeSalesLedgerRecord_(srcRow, findMatchingFinanceProfile_(srcRow, profMap), allPis, allReceipts, allAdjustments);
    var dstLedger = computeSalesLedgerRecord_(dstRow, findMatchingFinanceProfile_(dstRow, profMap), allPis, allReceipts, allAdjustments);

    if (srcLedger.viewStage !== 'CLOSED') {
      return errorResponse_('SOURCE_NOT_CLOSED', 'Source mould "' + srcLedger.mouldNumber + '" must be Closed / Cancelled before transferring credit.');
    }
    if (dstLedger.viewStage === 'CLOSED') {
      return errorResponse_('TARGET_CLOSED', 'Destination mould "' + dstLedger.mouldNumber + '" is Closed / Cancelled and cannot receive credit.');
    }
    if (!(srcLedger.availableCreditForTransfer > 0) || amount > srcLedger.availableCreditForTransfer + 0.01) {
      return errorResponse_('INSUFFICIENT_CREDIT',
        'Requested transfer (₹' + amount + ') exceeds available transferable credit (₹' + srcLedger.availableCreditForTransfer + '). Double allocation prevented.');
    }

    var linkedTargetPi = null;
    if (targetPiId) {
      for (var tpi = 0; tpi < allPis.length; tpi++) {
        if (allPis[tpi] && allPis[tpi].piId === targetPiId) { linkedTargetPi = allPis[tpi]; break; }
      }
      if (!linkedTargetPi || linkedTargetPi.trackerId !== dstRow.trackerId || linkedTargetPi.status === 'Cancelled') {
        return errorResponse_('INVALID_INPUT', 'Selected destination Proforma Invoice is invalid or cancelled.');
      }
    }

    var nowIso = spiNowIso_();
    var fyCode = spiComputeFyCode_(txDate);
    var nextAdjIdx = allAdjustments.length + 1;
    var seqNum = 'KTPL/ADJ/' + fyCode + '/' + (nextAdjIdx < 10 ? ('0' + nextAdjIdx) : String(nextAdjIdx));
    var adjRecord = normalizeCustomerCreditAdjustment_({
      adjustmentId: spiGenId_('CADJ'),
      adjustmentNumber: seqNum,
      customerName: srcRow.customerName,
      sourceTrackerId: srcRow.trackerId,
      sourceMouldNumber: srcRow.mouldNumber || srcRow.toolNumber,
      targetTrackerId: dstRow.trackerId,
      targetMouldNumber: dstRow.mouldNumber || dstRow.toolNumber,
      targetStage: targetStage,
      targetPiId: linkedTargetPi ? linkedTargetPi.piId : '',
      targetPiNumber: linkedTargetPi ? linkedTargetPi.piNumber : '',
      amount: amount,
      transferDate: txDate,
      remarks: remarks,
      createdBy: userProfile.email,
      createdAt: nowIso
    });

    allAdjustments.push(adjRecord);
    var adjRes = persistAllCustomerCreditAdjustments_(allAdjustments);
    if (!adjRes.ok) return adjRes.error;

    if (linkedTargetPi) {
      var prevDstPi = dstLedger.proformaInvoices.filter(function(p) { return p.piId === linkedTargetPi.piId; })[0];
      var nextPaid = spiRound2_((prevDstPi ? prevDstPi.paidAmount : 0) + amount);
      for (var piU = 0; piU < allPis.length; piU++) {
        if (allPis[piU] && allPis[piU].piId === linkedTargetPi.piId) {
          allPis[piU].paidAmount = nextPaid;
          allPis[piU].pendingAmount = spiRound2_(Math.max(0, allPis[piU].totalPayable - nextPaid));
          allPis[piU].status = (allPis[piU].totalPayable > 0 && nextPaid >= allPis[piU].totalPayable - 0.01) ? 'Closed' : 'Partially Paid';
          if (allPis[piU].status === 'Closed' && !allPis[piU].closedAt) allPis[piU].closedAt = nowIso;
          allPis[piU].updatedBy = userProfile.email;
          allPis[piU].updatedAt = nowIso;
          break;
        }
      }
      persistAllSalesProformaInvoices_(allPis);
    }

    syncSalesLedgerRowBackToTracker_(srcRow.trackerId, srcRow.mouldNumber, userProfile.email, {
      pis: allPis, receipts: allReceipts, adjustments: allAdjustments, profiles: profiles
    });
    syncSalesLedgerRowBackToTracker_(dstRow.trackerId, dstRow.mouldNumber, userProfile.email, {
      pis: allPis, receipts: allReceipts, adjustments: allAdjustments, profiles: profiles
    });

    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'FINANCE',
        eventType: 'CUSTOMER_CREDIT_TRANSFERRED',
        severity: 'INFO',
        outcome: 'SUCCESS',
        actor: userProfile.email,
        actorKnown: true,
        actorRole: userProfile.role,
        targetEntity: 'CUSTOMER_CREDIT_ADJUSTMENT',
        resourceId: adjRecord.adjustmentNumber,
        summary: 'Transferred ₹' + amount + ' credit from cancelled Mould ' + adjRecord.sourceMouldNumber + ' to Mould ' + adjRecord.targetMouldNumber
      });
    }

    return {
      ok: true,
      data: {
        adjustment: adjRecord,
        workspace: getSalesProformaWorkspaceForUser_(userProfile).data
      },
      message: 'Transferred ₹' + amount + ' credit from ' + adjRecord.sourceMouldNumber + ' to ' + adjRecord.targetMouldNumber + '. Original receipt preserved.'
    };
  } finally {
    try { lock.releaseLock(); } catch (eRel) {}
  }
}

function syncSalesTrackerStageToFinanceProfile_(trackerId, mouldNumber, mouldStatus, actorEmail) {
  try {
    var tid = spiTrim_(trackerId);
    var normStage = spiNormalizeWipStage_(mouldStatus, '');
    if (!tid || !normStage) return false;
    var profiles = loadAllSalesFinanceProfiles_();
    var profIdx = -1;
    for (var i = 0; i < profiles.length; i++) {
      if (profiles[i] && profiles[i].trackerId === tid) { profIdx = i; break; }
    }
    var prevProf = profIdx !== -1 ? profiles[profIdx] : { trackerId: tid, mouldNumber: spiTrim_(mouldNumber) };
    if (prevProf.viewStage === 'CLOSED') return false;
    var nowIso = spiNowIso_();
    var nextProf = normalizeSalesFinanceProfile_(Object.assign({}, prevProf, {
      trackerId: tid,
      mouldNumber: spiTrim_(mouldNumber) || prevProf.mouldNumber,
      wipStage: normStage,
      updatedBy: actorEmail || prevProf.updatedBy || 'sales-sync',
      updatedAt: nowIso
    }));
    if (profIdx !== -1) profiles[profIdx] = nextProf;
    else profiles.push(nextProf);
    persistAllSalesFinanceProfiles_(profiles);
    return true;
  } catch (eSyncSt) {
    return false;
  }
}

function uploadSalesTallyAttachmentForUser_(userProfile, payload) {
  var authErr = enforceSalesProformaWriteAccess_(userProfile, 'Upload Tally Invoice Document');
  if (authErr) return authErr;
  if (typeof uploadPurchaseAttachmentForUser_ === 'function') {
    var res = uploadPurchaseAttachmentForUser_(userProfile, Object.assign({}, payload || {}, { scope: 'SALES_TALLY' }));
    if (res && res.ok && res.data) {
      res.data.fileId = res.data.fileId || res.data.attachmentFileId || '';
      res.data.fileName = res.data.fileName || res.data.attachmentName || '';
    }
    return res;
  }
  return errorResponse_('DRIVE_UNAVAILABLE', 'Private attachment service is unavailable.');
}

function getSalesTallyAttachmentForUser_(userProfile, payload) {
  var authErr = enforceSalesProformaReadAccess_(userProfile);
  if (authErr) return authErr;
  payload = payload || {};
  var trackerId = spiTrim_(payload.trackerId);
  var requestedFileId = spiTrim_(payload.fileId || payload.attachmentFileId);
  if (!trackerId) return errorResponse_('INVALID_INPUT', 'trackerId is required.');

  var profiles = loadAllSalesFinanceProfiles_();
  var targetProf = null;
  for (var i = 0; i < profiles.length; i++) {
    if (profiles[i] && profiles[i].trackerId === trackerId) { targetProf = profiles[i]; break; }
  }
  if (!targetProf || !targetProf.tallyAttachmentFileId) {
    return errorResponse_('ATTACHMENT_NOT_FOUND', 'No Tally invoice document is linked to this project.');
  }
  var expectedFileId = (typeof extractDriveFileIdFromRef_ === 'function')
    ? extractDriveFileIdFromRef_(targetProf.tallyAttachmentFileId, '')
    : spiTrim_(targetProf.tallyAttachmentFileId);
  if (requestedFileId && requestedFileId !== expectedFileId) {
    return errorResponse_('FORBIDDEN', 'Requested file ID does not match the Tally document linked to this project.');
  }
  if (typeof DriveApp === 'undefined') {
    return errorResponse_('DRIVE_UNAVAILABLE', 'Google Drive service is unavailable.');
  }
  var file = null;
  try {
    file = DriveApp.getFileById(expectedFileId);
  } catch (eGet) {
    return errorResponse_('ATTACHMENT_NOT_FOUND', 'Linked Tally Drive document could not be retrieved.');
  }
  if (!file) return errorResponse_('ATTACHMENT_NOT_FOUND', 'Linked Tally Drive document was not found.');

  var blob = file.getBlob();
  var bytes = blob ? blob.getBytes() : [];
  if (bytes && bytes.length > 10 * 1024 * 1024) {
    return errorResponse_('FILE_TOO_LARGE', 'Attachment exceeds maximum authenticated download size (10 MB).');
  }
  var mimeType = (blob && typeof blob.getContentType === 'function' ? blob.getContentType() : '') || 'application/pdf';
  var b64 = (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.base64Encode === 'function')
    ? Utilities.base64Encode(bytes)
    : '';
  return {
    ok: true,
    data: {
      fileId: expectedFileId,
      fileName: targetProf.tallyAttachmentName || file.getName() || 'tally-invoice.pdf',
      mimeType: mimeType,
      base64Data: b64
    }
  };
}
