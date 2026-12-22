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
  'Created_By', 'Created_At', 'Approved_By', 'Approved_At', 'Updated_By', 'Updated_At',
  'Approval_Status', 'Payment_Only_Status', 'Review_Status', 'Approval_Note',
  'Rejection_Reason', 'Rejected_By', 'Rejected_At', 'Hold_Reason', 'Held_By', 'Held_At',
  'Return_Note', 'Returned_By', 'Returned_At', 'Doc_Review_Completed_By', 'Doc_Review_Completed_At',
  'Customer_Name', 'Supplier_GST_Number', 'GST_Certificate_File_ID', 'GST_Certificate_URL',
  'GST_Certificate_Name', 'MSME_Certificate_File_ID', 'MSME_Certificate_URL',
  'MSME_Certificate_Name', 'Web_Link', 'Purchase_Date', 'Finance_Date',
  'Credit_Period_Days', 'Supplier_Bill_Status', 'Due_Date_Source', 'Project_Name',
  'PO_ID', 'Supplier_Address', 'Buyer_Department', 'Payment_Term_Label',
  'GRN_Number', 'GRN_ID', 'Line_Items_JSON', 'Invoice_Received_Date',
  'Finance_Verified_By', 'Finance_Verified_At', 'Finance_Note',
  'Plant_Head_Approved_By', 'Plant_Head_Approved_At', 'Plant_Head_Note',
  'Director_Authorized_By', 'Director_Authorized_At', 'Director_Note',
  'Purchase_Reviewed_By', 'Purchase_Reviewed_At', 'Purchase_Note',
  'Returned_From_Stage', 'Returned_To_Stage',
  'Finance_Final_Approved_By', 'Finance_Final_Approved_At', 'Finance_Final_Action', 'Finance_Final_Note',
  'Supplier_Date',
  'Quotation_File_ID', 'Quotation_URL', 'Quotation_Name', 'Quotation_MIME_Type',
  'Excess_Qty', 'Excess_UOM', 'Excess_Amount', 'Excess_Qty_Remarks', 'Excess_Qty_Summary'
];

var PURCHASE_REQUEST_HEADERS = [
  'PR_ID', 'Department', 'Requester_Email', 'Requester_Name', 'Category', 'Item_Title',
  'Specification', 'Quantity', 'UOM', 'Estimated_Unit_Price', 'Estimated_Total',
  'Currency', 'Reason', 'Needed_By_Date', 'Project_ID', 'Job_Number', 'Mould_No',
  'BOM_Stable_Key', 'Status', 'Linked_PO_Ref', 'PO_Committed_Amount', 'PO_Date',
  'PO_Supplier', 'Linked_Bill_IDs', 'Billed_Amount_Total', 'Paid_Amount_Total',
  'Attachment_File_ID', 'Attachment_URL', 'Attachment_Name', 'Finance_Reviewer',
  'Finance_Review_Notes', 'Rejection_Reason', 'Approved_By', 'Approved_At',
  'Created_By', 'Created_At', 'Updated_By', 'Updated_At',
  'Return_Note', 'Returned_By', 'Returned_At', 'Finance_Reviewed_At', 'Items_JSON',
  'Submitted_At', 'Requester_Role', 'Finance_Reviewer_Name', 'Finance_Reviewer_Role',
  'Approved_By_Name', 'Approved_Role', 'Returned_By_Name', 'Returned_Role',
  'Rejected_By', 'Rejected_By_Name', 'Rejected_Role', 'Rejected_At', 'Approval_History_JSON',
  'Form_No', 'Rev_No', 'Issue_No', 'Effective_Date', 'Reg_No', 'PR_Date',
  'Proposed_Supplier', 'Purpose_Mode', 'Quotation_No', 'Discount_Pct', 'Discount_Amount',
  'Subtotal_Before_Discount', 'Bom_Component_Keys_JSON'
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
  BILL_APPROVAL_STATUSES: [
    'Draft', 'PURCHASE_REVIEW', 'PLANT_HEAD_REVIEW', 'FINANCE_FINAL_REVIEW',
    'CLEARED', 'RETURNED_FOR_CORRECTION', 'REJECTED', 'On Hold', 'Cancelled', 'Reversed'
  ],
  BILL_PAYMENT_STATUSES: ['Unpaid', 'Partially Paid', 'Paid', 'Reversed'],
  BILL_STATUSES: [
    'Draft', 'PURCHASE_REVIEW', 'PLANT_HEAD_REVIEW', 'FINANCE_FINAL_REVIEW',
    'CLEARED', 'RETURNED_FOR_CORRECTION', 'REJECTED', 'On Hold', 'Cancelled', 'Reversed'
  ],
  PR_STATUSES: [
    'Draft', 'Submitted', 'Finance Review', 'Returned for Correction',
    'Approved', 'Rejected', 'Ordered', 'Bill Received', 'Partially Paid', 'Paid', 'Cancelled'
  ],
  REVIEW_STATUSES: [
    'VERIFIED', 'OCR_REVIEW_REQUIRED', 'PO_VARIANCE_REVIEW', 'PO_VARIANCE_APPROVED',
    'PR_LINK_CONFIRMATION_NEEDED', 'DEPARTMENT_CONFIRMATION_NEEDED', 'REVIEWED_CORRECTED'
  ],
  SETTLEMENT_STATUSES: ['UNSETTLED', 'PARTIALLY_SETTLED', 'SETTLED'],
  SUPPLIER_BILL_STATUSES: ['Open', 'Partially Paid', 'Closed'],
  COMMON_CREDIT_PERIODS: [15, 30, 45, 60, 90, 120],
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

// Verified supplier options extracted verbatim from "Supplier karthigeya .jpeg" (rows 1-74; exact duplicate row 60 removed).
var KTPL_SUPPLIER_CATALOG_NAMES = [
  'Affinity Engineering Solution',
  'Ardee HI-Tech Private Limited',
  'Basanta Design',
  'CRD Solution',
  'Design Solutions',
  'Karpaga Consultancy',
  'Lavanya Design',
  'D.Rajesh Kumar - Designer',
  'Guha Engineering Technology',
  'JS Design Center / Suresh Kumar.S',
  'MCS Engineering and Technologies',
  'Mouldstudio TN- M.Thulasipathy',
  'Mrinal Das',
  'Mrs Romia patra',
  'Pick Design Solution (A.Kandhan)',
  'Precision Rev Tech Engineering',
  'S.M.Packaging',
  'Rheomold Engineering Solutions LLP',
  'Ved Engineering Design Pvt Ltd',
  'Venkadesan.M - Design',
  'Vetrivel Design Engineering',
  'Vishvakumar TM (Designer)',
  '3D Metrology',
  'A1G Plast',
  'Aadarsham Technologies',
  'Agask Milltronics',
  'Alpha ogen Tech',
  'Amirtha Offset Printers',
  'Annai Laser Tech',
  'AR Traders',
  'Aqua EDM Centre',
  'A. Rangan',
  'ARK Mouldtech Solutions',
  'ART Mould Texturing',
  'AVB Enterprises',
  'Balaji Engineering Services',
  'BHARATHI ENTERPRISES',
  'Cad Macro Design & Solutions (P) Ltd.,',
  'Capital Technical Services',
  'Chennai Laser Tech',
  'CMP Enterprises India LLP',
  'Concept 2 manufacture',
  'g KO Mountain Engineering Industries',
  'Cosmos Impex',
  'Cranesmith services private limited',
  'CRUX TECH METROLOGY',
  'Cuts& Curves Tooling Solutions',
  'D3 Laser Texture',
  'Delta Automation',
  'Hari Tools',
  'H.D.Traders',
  'Hifit Industries',
  'Botek India pvt ltd',
  'High Technologies',
  'Hydro-Pneumatic Accessories',
  'Hi Tech Tool & Traders',
  'Hot Mold Engineering India Pvt.Ltd',
  'HRS flow India Pvt Ltd',
  'Hydraulique Production Systems India Pvt Ltd',
  'Hydro Serve System',
  'Hyundai Engineering Plastics India Pvt Ltd',
  'Imosys Engineering Company Pvt Ltd',
  'IMT Industrial Solutions',
  'Industrial Equipment Stores',
  'Jasmine Enterprises',
  'JK Hydro Products',
  'JKS Engineering',
  'Karthikeya Industries',
  'Kingfa Science & Technology (India)LTD',
  'Kushal Metal & Steel',
  'K.V. Sky Industries',
  'Lakshan Engineering',
  'Lakshmi Tool Tech Pvt Ltd.,'
];

// ─── 1. Authorization & Common Formatting Helpers ────────────────────────────

function canAccessPurchaseFinance_(userProfile) {
  return typeof canAccessDivision_ === 'function' && canAccessDivision_(userProfile, 'FINANCE');
}

function canPurchaseReviewPurchaseBill_(userProfile) {
  if (!userProfile || !userProfile.authenticated) return false;
  if (userProfile.isAdmin === true) return true;
  if (userProfile.role === 'COO' || userProfile.role === 'BOARD' || userProfile.role === 'CEO') return false;
  return Boolean(userProfile.isPurchaseDesk === true || userProfile.division === 'SUPPLY_CHAIN');
}

function canApprovePurchaseBillPlantHead_(userProfile) {
  return Boolean(userProfile && userProfile.authenticated && (userProfile.role === 'COO' || userProfile.isAdmin === true));
}

function canApprovePurchaseBillFinalFinance_(userProfile) {
  if (!userProfile || !userProfile.authenticated) return false;
  if (userProfile.isAdmin === true) return true;
  if (userProfile.role === 'COO') return false;
  if (userProfile.isPurchaseDesk === true || userProfile.division === 'SUPPLY_CHAIN') return false;
  return userProfile.division === 'FINANCE';
}

function canApprovePurchaseBillDirector_(userProfile) {
  if (!userProfile || !userProfile.authenticated) return false;
  if (userProfile.isAdmin === true) return true;
  if (userProfile.role !== 'BOARD' && userProfile.role !== 'CEO') return false;
  var explicit = (typeof getAuthorizedDirectorEmails_ === 'function') ? getAuthorizedDirectorEmails_() : [];
  if (!explicit || explicit.length === 0) return true;
  var em = purchaseTrim_(userProfile.email).toLowerCase();
  return Boolean(em && explicit.indexOf(em) !== -1);
}

function canViewPurchaseBillsStageQueue_(userProfile) {
  return canPurchaseReviewPurchaseBill_(userProfile) ||
    canApprovePurchaseBillPlantHead_(userProfile) ||
    canApprovePurchaseBillFinalFinance_(userProfile) ||
    canAccessPurchaseFinance_(userProfile);
}

function enforcePurchaseFinanceAccess_(userProfile) {
  if (typeof enforceDivisionAccess_ !== 'function') {
    return errorResponse_('AUTH_MODULE_MISSING', 'Authorization module is unavailable.');
  }
  return enforceDivisionAccess_(userProfile, 'FINANCE');
}

function canAccessPurchaseBillsDesk_(userProfile) {
  if (canAccessPurchaseFinance_(userProfile)) return true;
  return Boolean(userProfile && userProfile.authenticated && userProfile.isPurchaseDesk === true);
}

function enforcePurchaseBillsDeskAccess_(userProfile) {
  if (typeof enforcePurchaseBillsAccess_ === 'function') {
    return enforcePurchaseBillsAccess_(userProfile);
  }
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canAccessPurchaseBillsDesk_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Purchase Bills access requires Finance, Executive, or authorized Purchase Desk permissions.');
  }
  return null;
}

function getPurchaseDeskDepartmentScope_(userProfile) {
  return validatePurchaseDepartmentKey_(userProfile && userProfile.division);
}

/**
 * Redacts raw Google Drive / Docs URLs from client-facing responses so files are
 * accessed only through authenticated record-linked download proxies.
 */
function redactDriveAttachmentUrl_(rawUrl) {
  var u = purchaseTrim_(rawUrl);
  if (!u) return '';
  var lower = u.toLowerCase();
  if (lower.indexOf('https://drive.google.com/') === 0 ||
      lower.indexOf('http://drive.google.com/') === 0 ||
      lower.indexOf('https://docs.google.com/') === 0 ||
      lower.indexOf('http://docs.google.com/') === 0) {
    return '';
  }
  return u;
}

function extractDriveFileIdFromRef_(fileId, fileUrl) {
  var id = purchaseTrim_(fileId);
  if (id && /^[A-Za-z0-9_-]{10,120}$/.test(id)) return id;
  var u = purchaseTrim_(fileUrl);
  if (!u) return '';
  var m = /\/d\/([A-Za-z0-9_-]{10,120})/.exec(u) || /[?&]id=([A-Za-z0-9_-]{10,120})/.exec(u);
  return (m && m[1]) ? m[1] : '';
}

function sanitizePurchaseAttachmentFieldsForClient_(rec) {
  if (!rec || typeof rec !== 'object') return rec;
  var out = JSON.parse(JSON.stringify(rec));
  out.hasAttachment = Boolean(out.attachmentFileId || out.attachmentUrl);
  out.hasGstCertificate = Boolean(out.gstCertificateFileId || out.gstCertificateUrl);
  out.hasMsmeCertificate = Boolean(out.msmeCertificateFileId || out.msmeCertificateUrl);
  if (!out.attachmentFileId && out.attachmentUrl) {
    out.attachmentFileId = extractDriveFileIdFromRef_('', out.attachmentUrl);
  }
  if (!out.gstCertificateFileId && out.gstCertificateUrl) {
    out.gstCertificateFileId = extractDriveFileIdFromRef_('', out.gstCertificateUrl);
  }
  if (!out.msmeCertificateFileId && out.msmeCertificateUrl) {
    out.msmeCertificateFileId = extractDriveFileIdFromRef_('', out.msmeCertificateUrl);
  }
  if (!out.quotationFileId && out.quotationUrl) {
    out.quotationFileId = extractDriveFileIdFromRef_('', out.quotationUrl);
  }
  out.hasBillQuotation = Boolean(out.quotationFileId || out.quotationUrl);
  out.hasQuotation = Boolean(out.hasQuotation || (out.billMode === 'PO_BACKED' ? out.poQuotationFileId : (out.quotationFileId || out.quotationUrl)));
  out.attachmentUrl = redactDriveAttachmentUrl_(out.attachmentUrl);
  out.gstCertificateUrl = redactDriveAttachmentUrl_(out.gstCertificateUrl);
  out.msmeCertificateUrl = redactDriveAttachmentUrl_(out.msmeCertificateUrl);
  out.quotationUrl = redactDriveAttachmentUrl_(out.quotationUrl);
  out.webLink = redactDriveAttachmentUrl_(out.webLink);
  return out;
}

/**
 * Redacts Finance-only payment, settlement, bank reference, raw Drive links,
 * and internal approval fields from a Purchase Bill before returning it to a Purchase Desk user.
 */
function sanitizePurchaseBillForDeskUser_(b) {
  if (!b || typeof b !== 'object') return null;
  var attFileId = b.attachmentFileId || extractDriveFileIdFromRef_('', b.attachmentUrl);
  var gstFileId = b.gstCertificateFileId || extractDriveFileIdFromRef_('', b.gstCertificateUrl);
  var msmeFileId = b.msmeCertificateFileId || extractDriveFileIdFromRef_('', b.msmeCertificateUrl);
  var quotFileId = b.quotationFileId || extractDriveFileIdFromRef_('', b.quotationUrl);
  return {
    billId: b.billId,
    billMode: b.billMode,
    category: b.category,
    department: b.department,
    supplierId: b.supplierId || '',
    supplierName: b.supplierName,
    poRef: b.poRef || '',
    poId: b.poId || '',
    poSourceType: b.poSourceType || '',
    prId: b.prId || '',
    projectId: b.projectId || '',
    projectName: b.projectName || '',
    jobNumber: b.jobNumber || '',
    mouldNo: b.mouldNo || '',
    bomStableKey: b.bomStableKey || '',
    billNumber: b.billNumber,
    customerName: b.customerName || '',
    supplierAddress: b.supplierAddress || '',
    buyerDepartment: b.buyerDepartment || b.department || '',
    paymentTermLabel: b.paymentTermLabel || '',
    creditPeriodDays: b.poCreditDaysMissing ? 0 : (b.creditPeriodDays || 0),
    creditDays: b.poCreditDaysMissing ? null : ((b.creditDays !== undefined && b.creditDays !== null && String(b.creditDays).trim() !== '') ? Number(b.creditDays) : (b.creditPeriodDays > 0 ? Number(b.creditPeriodDays) : null)),
    poCreditDays: b.poCreditDays !== undefined ? b.poCreditDays : null,
    poCreditDaysMissing: Boolean(b.poCreditDaysMissing),
    poCreditDaysSource: b.poCreditDaysSource || '',
    dueDateBasisMissing: Boolean(b.dueDateBasisMissing),
    grnNumber: b.grnNumber || '',
    grnId: b.grnId || '',
    supplierGstNumber: b.supplierGstNumber || '',
    gstCertificateFileId: gstFileId || '',
    gstCertificateUrl: '',
    gstCertificateName: b.gstCertificateName || '',
    hasGstCertificate: Boolean(gstFileId || b.gstCertificateUrl),
    msmeCertificateFileId: msmeFileId || '',
    msmeCertificateUrl: '',
    msmeCertificateName: b.msmeCertificateName || '',
    hasMsmeCertificate: Boolean(msmeFileId || b.msmeCertificateUrl),
    webLink: redactDriveAttachmentUrl_(b.webLink),
    supplierDate: b.supplierDate || '',
    purchaseDate: b.purchaseDate || '',
    financeDate: b.financeDate || '',
    billDate: b.billDate || '',
    servicePeriodStart: b.servicePeriodStart || '',
    servicePeriodEnd: b.servicePeriodEnd || '',
    dueDate: b.dueDate || '',
    dueDateSource: b.dueDateSource || '',
    nonPoReason: b.nonPoReason || '',
    currency: b.currency || 'INR',
    baseAmount: b.baseAmount || 0,
    taxAmount: b.taxAmount || 0,
    taxRate: (b.taxRate !== undefined && b.taxRate !== null && b.taxRate !== '') ? b.taxRate : '',
    taxSplitMode: b.taxSplitMode || 'MANUAL',
    cgstAmount: b.cgstAmount || 0,
    sgstAmount: b.sgstAmount || 0,
    igstAmount: b.igstAmount || 0,
    reverseChargeTaxAmount: b.reverseChargeTaxAmount || 0,
    rcmCgstAmount: b.rcmCgstAmount || 0,
    rcmSgstAmount: b.rcmSgstAmount || 0,
    totalAmount: b.totalAmount || 0,
    approvalStatus: b.approvalStatus || 'PURCHASE_REVIEW',
    reviewStatus: b.reviewStatus || 'VERIFIED',
    uncertainFields: Array.isArray(b.uncertainFields) ? b.uncertainFields : [],
    lines: Array.isArray(b.lines) ? b.lines : [],
    supportingDocs: Array.isArray(b.supportingDocs) ? b.supportingDocs : [],
    sourceFileName: b.sourceFileName || '',
    sourcePageCount: b.sourcePageCount || 0,
    sourcePageRefs: b.sourcePageRefs || '',
    isDemoRecord: Boolean(b.isDemoRecord),
    recordState: b.recordState || 'ACTIVE',
    attachmentFileId: attFileId || '',
    attachmentUrl: '',
    attachmentName: b.attachmentName || '',
    hasAttachment: Boolean(attFileId || b.attachmentUrl),
    quotationSource: b.quotationSource || (b.billMode === 'PO_BACKED' ? 'PO' : 'BILL'),
    quotationFileId: quotFileId || '',
    quotationUrl: '',
    quotationName: b.quotationName || '',
    quotationMimeType: b.quotationMimeType || '',
    hasQuotation: Boolean(b.hasQuotation),
    hasBillQuotation: Boolean(quotFileId || b.quotationUrl),
    poQuotationNo: b.poQuotationNo || '',
    poQuotationDate: b.poQuotationDate || '',
    poQuotationFileId: b.poQuotationFileId || '',
    poQuotationName: b.poQuotationName || '',
    poQuotationMimeType: b.poQuotationMimeType || '',
    effectivePoIdForQuotation: b.effectivePoIdForQuotation || b.poId || '',
    excessQty: Number(b.excessQty) || 0,
    excessUom: b.excessUom || '',
    excessAmount: Number(b.excessAmount) || 0,
    excessQtyRemarks: b.excessQtyRemarks || '',
    excessQtySummary: b.excessQtySummary || '',
    notes: b.notes || '',
    returnNote: b.returnNote || '',
    returnedBy: b.returnedBy || '',
    returnedAt: b.returnedAt || '',
    returnedFromStage: b.returnedFromStage || '',
    returnedToStage: b.returnedToStage || '',
    rejectionReason: b.rejectionReason || '',
    rejectedBy: b.rejectedBy || '',
    rejectedAt: b.rejectedAt || '',
    purchaseReviewedBy: b.purchaseReviewedBy || '',
    purchaseReviewedAt: b.purchaseReviewedAt || '',
    purchaseNote: b.purchaseNote || '',
    plantHeadApprovedBy: b.plantHeadApprovedBy || '',
    plantHeadApprovedAt: b.plantHeadApprovedAt || '',
    plantHeadNote: b.plantHeadNote || '',
    financeFinalApprovedAt: b.financeFinalApprovedAt || '',
    financeFinalAction: b.financeFinalAction || '',
    financeFinalNote: b.financeFinalNote || '',
    approvalBlocker: b.approvalBlocker || null,
    createdBy: b.createdBy || '',
    createdAt: b.createdAt || '',
    updatedBy: b.updatedBy || '',
    updatedAt: b.updatedAt || '',
    isRedactedForDesk: true
  };
}

/**
 * Enforces segregation of duties across all roles (including Admin/CEO/Board/Finance):
 * a requester or record creator cannot approve their own request, bill, or PO variance.
 */
function enforcePurchaseSelfApprovalCheck_(userProfile, creatorEmails, entityLabel) {
  var actorEmail = purchaseTrim_(userProfile && userProfile.email).toLowerCase();
  if (!actorEmail || !Array.isArray(creatorEmails)) return null;
  for (var i = 0; i < creatorEmails.length; i++) {
    var ownerEmail = purchaseTrim_(creatorEmails[i]).toLowerCase();
    if (ownerEmail && ownerEmail === actorEmail) {
      if (typeof recordSecurityEvent_ === 'function') {
        recordSecurityEvent_({
          category: 'RBAC',
          eventType: 'SELF_APPROVAL_BLOCKED',
          severity: 'WARN',
          outcome: 'DENIED',
          actor: userProfile.email,
          actorKnown: true,
          actorRole: userProfile.role,
          division: userProfile.division || '',
          targetEntity: 'SEGREGATION_OF_DUTIES',
          resourceId: entityLabel || 'RECORD',
          summary: 'Blocked self-approval attempt on ' + (entityLabel || 'record') + '.'
        });
      }
      return errorResponse_(
        'SELF_APPROVAL_FORBIDDEN',
        'Segregation of duties violation: a requester or creator cannot approve their own ' +
          (entityLabel || 'record') + ' (applies to every role, including Admin).'
      );
    }
  }
  return null;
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

function getPurchaseAttachmentMetaMap_() {
  var map = (typeof getJsonProp_ === 'function' && PROP_KEYS && PROP_KEYS.PURCHASE_ATTACHMENT_META_STORE)
    ? getJsonProp_(PROP_KEYS.PURCHASE_ATTACHMENT_META_STORE, {})
    : {};
  return (map && typeof map === 'object' && !Array.isArray(map)) ? map : {};
}

function savePurchaseAttachmentMetaMap_(mapObj) {
  if (!PROP_KEYS || !PROP_KEYS.PURCHASE_ATTACHMENT_META_STORE) return false;
  if (typeof saveBoundedMapProp_ === 'function') {
    return saveBoundedMapProp_(PROP_KEYS.PURCHASE_ATTACHMENT_META_STORE, mapObj || {}, 40);
  }
  savePurchaseJsonProp_(PROP_KEYS.PURCHASE_ATTACHMENT_META_STORE, mapObj || {});
  return true;
}

function bindAttachmentMetaToRecord_(fileIds, entityType, entityId, department) {
  if (!Array.isArray(fileIds) || fileIds.length === 0 || !entityId) return;
  var map = getPurchaseAttachmentMetaMap_();
  var changed = false;
  for (var i = 0; i < fileIds.length; i++) {
    var fid = purchaseTrim_(fileIds[i]);
    if (!fid || !map[fid]) continue;
    map[fid].entityType = entityType;
    map[fid].entityId = entityId;
    if (department) map[fid].recordDepartment = department;
    map[fid].boundAt = purchaseNowIso_();
    changed = true;
  }
  if (changed) savePurchaseAttachmentMetaMap_(map);
}

function unregisterPurchaseAttachmentMeta_(fileId) {
  var fid = purchaseTrim_(fileId);
  if (!fid) return;
  var map = getPurchaseAttachmentMetaMap_();
  if (Object.prototype.hasOwnProperty.call(map, fid)) {
    delete map[fid];
    savePurchaseAttachmentMetaMap_(map);
  }
}

function verifyAttachmentLinkOwnership_(fileId, userProfile, targetDept, currentEntityType, currentEntityId, existingAllowedIds, allBills, allPrs) {
  var fid = purchaseTrim_(fileId);
  if (!fid) return null;
  if (Array.isArray(existingAllowedIds) && existingAllowedIds.indexOf(fid) !== -1) {
    return null;
  }

  var isFinance = canAccessPurchaseFinance_(userProfile);
  var actorLower = purchaseTrim_(userProfile && userProfile.email).toLowerCase();
  var metaMap = getPurchaseAttachmentMetaMap_();
  var meta = metaMap[fid] || null;
  if (meta) {
    if (!isFinance) {
      if (meta.departmentScope && targetDept && meta.departmentScope !== targetDept) {
        return errorResponse_('FORBIDDEN', 'Cannot link a Drive attachment uploaded for another department.');
      }
      if (meta.uploadedBy && actorLower && purchaseTrim_(meta.uploadedBy).toLowerCase() !== actorLower) {
        return errorResponse_('FORBIDDEN', 'Department users can only link attachments they uploaded.');
      }
    }
    if (meta.entityId && currentEntityId && meta.entityId !== currentEntityId) {
      return errorResponse_('ATTACHMENT_ALREADY_LINKED', 'Drive attachment "' + fid + '" is already linked to ' + (meta.entityType || 'record') + ' ' + meta.entityId + '.');
    }
    if (meta.entityId && !currentEntityId) {
      return errorResponse_('ATTACHMENT_ALREADY_LINKED', 'Drive attachment "' + fid + '" is already bound to ' + (meta.entityType || 'record') + ' ' + meta.entityId + '.');
    }
  }

  var bills = Array.isArray(allBills) ? allBills : [];
  for (var bi = 0; bi < bills.length; bi++) {
    var b = bills[bi];
    if (!b || (currentEntityType === 'BILL' && b.billId === currentEntityId)) continue;
    var bIds = [
      b.attachmentFileId || extractDriveFileIdFromRef_('', b.attachmentUrl),
      b.gstCertificateFileId || extractDriveFileIdFromRef_('', b.gstCertificateUrl),
      b.msmeCertificateFileId || extractDriveFileIdFromRef_('', b.msmeCertificateUrl),
      b.quotationFileId || extractDriveFileIdFromRef_('', b.quotationUrl)
    ].filter(Boolean);
    if (bIds.indexOf(fid) !== -1) {
      if (!isFinance && ((b.department && targetDept && b.department !== targetDept) ||
          (b.createdBy && actorLower && purchaseTrim_(b.createdBy).toLowerCase() !== actorLower))) {
        return errorResponse_('FORBIDDEN', 'Cannot reference a Drive attachment linked to another Purchase Bill (' + b.billId + ').');
      }
    }
  }

  var prs = Array.isArray(allPrs) ? allPrs : [];
  for (var pi = 0; pi < prs.length; pi++) {
    var p = prs[pi];
    if (!p || (currentEntityType === 'PR' && p.prId === currentEntityId)) continue;
    var pFid = p.attachmentFileId || extractDriveFileIdFromRef_('', p.attachmentUrl);
    if (pFid && pFid === fid) {
      if (!isFinance && ((p.department && targetDept && p.department !== targetDept) ||
          (p.requesterEmail && actorLower && purchaseTrim_(p.requesterEmail).toLowerCase() !== actorLower))) {
        return errorResponse_('FORBIDDEN', 'Cannot reference a Drive attachment linked to another Purchase Request (' + p.prId + ').');
      }
    }
  }

  return null;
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
      return { ok: false, error: errorResponse_('INVALID_ATTACHMENT', 'Google Drive attachment file ID format is invalid.') };
    }
    if (!fileUrl) {
      fileUrl = 'https://drive.google.com/file/d/' + fileId + '/view';
    }
  }

  if (fileUrl) {
    var lowerUrl = fileUrl.toLowerCase();
    if (lowerUrl.indexOf('https://drive.google.com/') !== 0 && lowerUrl.indexOf('https://docs.google.com/') !== 0) {
      return { ok: false, error: errorResponse_('INVALID_ATTACHMENT', 'Supporting links must use verified Google Drive or Google Docs HTTPS URLs.') };
    }
  }

  return {
    ok: true,
    attachmentFileId: fileId,
    attachmentUrl: fileUrl,
    attachmentName: fileName || (fileId ? ('Drive File ' + fileId.substring(0, 8)) : '')
  };
}

function validateWebLinkUrl_(rawUrl) {
  var u = purchaseTrim_(rawUrl);
  if (!u) return { ok: true, webLink: '' };
  if (u.length > 1000 || /[\s"'<>]/.test(u)) {
    return { ok: false, error: errorResponse_('INVALID_WEB_LINK', 'Web Link must be a single valid HTTPS or HTTP URL without spaces.') };
  }
  var lower = u.toLowerCase();
  if (lower.indexOf('https://') !== 0 && lower.indexOf('http://') !== 0) {
    return { ok: false, error: errorResponse_('INVALID_WEB_LINK', 'Web Link must start with https:// or http://.') };
  }
  return { ok: true, webLink: u };
}

function parsePurchaseCreditPeriodDays_(rawDays, termLabel, porterDays) {
  if (rawDays !== undefined && rawDays !== null && String(rawDays).trim() !== '') {
    var n = parseInt(String(rawDays).replace(/[^0-9-]/g, ''), 10);
    if (isFinite(n) && n >= 0 && n <= 3650) return n;
  }
  var lbl = purchaseTrim_(termLabel);
  if (lbl) {
    var m = /(\d{1,3})\s*(?:days?|d\b)/i.exec(lbl);
    if (m) {
      var parsed = parseInt(m[1], 10);
      if (isFinite(parsed) && parsed > 0 && parsed <= 3650) return parsed;
    }
  }
  var pDays = parseInt(porterDays, 10);
  return (isFinite(pDays) && pDays > 0 && pDays <= 3650) ? pDays : 0;
}

function computeSupplierBillStatus_(bill) {
  if (!bill) return 'Open';
  var appSt = getEffectiveBillApprovalStatus_(bill);
  var paySt = getEffectiveBillPaymentStatus_(bill);
  var paid = purchaseRound2_(Number(bill.paidAmount) || 0);
  var total = purchaseRound2_(Number(bill.totalAmount) || 0);
  var bal = Math.max(0, purchaseRound2_(total - paid));
  if (appSt === 'Reversed' || bill.recordState === 'REVERSED' || paySt === 'Reversed') {
    return 'Closed';
  }
  if (paySt === 'Paid' && bal <= 0.005 && (total <= 0 || paid >= total - 0.01)) {
    return 'Closed';
  }
  if (paySt === 'Partially Paid' || (paid > 0 && bal > 0.005)) {
    return 'Partially Paid';
  }
  return 'Open';
}

function computeBillCreditDueDate_(bill, policy) {
  bill = bill || {};
  policy = policy || PURCHASE_CONSTANTS.DEFAULT_POLICY;
  var explicitCreditDue = parsePurchaseDateIso_(bill.creditDueDate);
  if (explicitCreditDue) {
    return { dueDate: explicitCreditDue, source: 'MANUAL_OVERRIDE' };
  }
  var storedDue = parsePurchaseDateIso_(bill.dueDate);
  var storedSource = purchaseTrim_(bill.dueDateSource).toUpperCase();
  if (storedDue && (storedSource === 'MANUAL_OVERRIDE' || storedSource === 'EXPLICIT' || storedSource === 'MANUAL' ||
      (storedSource !== 'FINANCE_RECEIPT_CREDIT' && storedSource !== 'PURCHASE_DATE_CREDIT' &&
       storedSource !== 'IMMEDIATE_ON_RECEIPT' && storedSource !== 'IMMEDIATE_ON_PURCHASE' &&
       storedSource !== 'PORTER_POLICY' && storedSource !== 'MISSING_BASIS' && storedSource !== 'NONE'))) {
    return { dueDate: storedDue, source: storedSource || 'MANUAL_OVERRIDE' };
  }
  if (bill.category === 'PORTER_DELIVERY') {
    var svcAnchor = parsePurchaseDateIso_(bill.servicePeriodEnd) || parsePurchaseDateIso_(bill.servicePeriodStart);
    var pDays = parseInt(bill.porterCycleDaysApplied || policy.porterCycleDays || 15, 10);
    if (svcAnchor && isFinite(pDays) && pDays > 0) {
      return { dueDate: addDaysIso_(svcAnchor, pDays), source: 'PORTER_POLICY' };
    }
  }
  var finDate = parsePurchaseDateIso_(bill.invoiceReceivedDate || bill.financeDate);
  var purchAnchor = parsePurchaseDateIso_(bill.purchaseDate || bill.billDate);
  if (bill.poCreditDaysMissing && !storedDue) {
    return { dueDate: '', source: 'MISSING_BASIS' };
  }
  var rawCdVal = (bill.creditDays !== undefined && bill.creditDays !== null && String(bill.creditDays).trim() !== '')
    ? bill.creditDays
    : bill.creditPeriodDays;
  var credDays = parsePurchaseCreditPeriodDays_(rawCdVal, bill.paymentTermLabel, bill.porterCycleDaysApplied);
  var hasZeroCreditConfigured = (credDays === 0) && (
    bill.creditDays === 0 || String(bill.creditDays).trim() === '0' ||
    bill.poCreditDays === 0 ||
    (bill.creditPeriodDays === 0 && (bill.poSourceType === 'KTPL_PO' || bill.creditDaysConfigured === true))
  );

  if (finDate && credDays > 0) {
    return { dueDate: addDaysIso_(finDate, credDays), source: 'FINANCE_RECEIPT_CREDIT' };
  }
  if (finDate && hasZeroCreditConfigured) {
    return { dueDate: finDate, source: 'IMMEDIATE_ON_RECEIPT' };
  }
  if (purchAnchor && credDays > 0) {
    return { dueDate: addDaysIso_(purchAnchor, credDays), source: 'PURCHASE_DATE_CREDIT' };
  }
  if (purchAnchor && hasZeroCreditConfigured) {
    return { dueDate: purchAnchor, source: 'IMMEDIATE_ON_PURCHASE' };
  }
  if (storedDue) {
    return { dueDate: storedDue, source: storedSource || 'MANUAL_OVERRIDE' };
  }
  return { dueDate: '', source: 'NONE' };
}

// ─── 2. Persistence Layer (Script Properties + Lazy Writable Sheet Sync) ────

function getPurchaseJsonArrayProp_(propKey) {
  var list = (typeof getJsonProp_ === 'function') ? getJsonProp_(propKey, []) : [];
  return Array.isArray(list) ? list : [];
}

function savePurchaseJsonProp_(propKey, data) {
  var listOrObj = data;
  var json = JSON.stringify(listOrObj);
  if (propKey === PROP_KEYS.PURCHASE_AUDIT_LOG_STORE && Array.isArray(listOrObj)) {
    listOrObj = listOrObj.slice();
    while (json.length > 8500 && listOrObj.length > 0) {
      listOrObj.pop();
      json = JSON.stringify(listOrObj);
    }
  } else if (json.length > 8500) {
    Logger.log('PurchaseBills: Property "' + propKey + '" overflowed safe 8500-byte limit (' + json.length + ' bytes). Refusing silent truncation.');
    return {
      ok: false,
      overflow: true,
      message: 'Store "' + propKey + '" exceeded the 8500-byte Script Property safety limit.'
    };
  }
  try {
    PropertiesService.getScriptProperties().setProperty(propKey, json);
    return { ok: true, overflow: false, message: '' };
  } catch (e) {
    Logger.log('PurchaseBills: Failed to persist property "' + propKey + '": ' + e.message);
    return { ok: false, overflow: false, message: 'Property write failed. Please check server logs.' };
  }
}

var _pbScriptLockDepth = 0;

function withPurchaseBillScriptLock_(fn, busyMessage) {
  if (_pbScriptLockDepth > 0 || typeof LockService === 'undefined' || !LockService || typeof LockService.getScriptLock !== 'function') {
    _pbScriptLockDepth++;
    try {
      return fn();
    } finally {
      _pbScriptLockDepth--;
    }
  }
  var lock = LockService.getScriptLock();
  if (!lock || typeof lock.tryLock !== 'function' || !lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', busyMessage || 'Purchase Bill ledger lock busy. Please retry.');
  }
  _pbScriptLockDepth++;
  try {
    return fn();
  } finally {
    _pbScriptLockDepth--;
    try { lock.releaseLock(); } catch (eRelPb) {}
  }
}

function getPurchasePolicyConfig_() {
  var stored = (typeof getJsonProp_ === 'function') ? getJsonProp_(PROP_KEYS.PURCHASE_POLICY_CONFIG, null) : null;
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

function normalizeBillPaymentOnlyStatus_(rawPaymentStatus, approvalStatus, paidAmt, totAmt, recordState) {
  var paid = purchaseRound2_(Number(paidAmt) || 0);
  var total = purchaseRound2_(Number(totAmt) || 0);
  var rawPay = purchaseTrim_(rawPaymentStatus);
  var app = purchaseTrim_(approvalStatus);
  if (app === 'Reversed' || recordState === 'REVERSED' || rawPay === 'Reversed') {
    return 'Reversed';
  }
  if (total > 0 && paid >= total - 0.01) {
    return 'Paid';
  }
  if (paid > 0) {
    return 'Partially Paid';
  }
  if (rawPay === 'Paid' && paid > 0) return 'Paid';
  if (rawPay === 'Partially Paid' && paid > 0) return 'Partially Paid';
  return 'Unpaid';
}

function normalizeBillApprovalStatus_(rawApprovalStatus, rawPaymentStatus, recordState, reviewStatus, uncertainFields, plantHeadApprovedBy) {
  var explicit = purchaseTrim_(rawApprovalStatus);
  if (PURCHASE_CONSTANTS.BILL_APPROVAL_STATUSES.indexOf(explicit) !== -1) {
    return explicit;
  }
  var legacy = purchaseTrim_(rawPaymentStatus);
  if (recordState === 'REVERSED' || legacy === 'Reversed') return 'Reversed';
  if (recordState === 'CANCELLED' || legacy === 'Cancelled') return 'Cancelled';
  if (recordState === 'REJECTED' || legacy === 'Rejected' || explicit === 'Rejected') return 'REJECTED';
  if (recordState === 'ON_HOLD' || legacy === 'On Hold' || explicit === 'On Hold') return 'On Hold';
  if (legacy === 'Returned for Correction' || explicit === 'Returned for Correction') return 'RETURNED_FOR_CORRECTION';
  if (legacy === 'Approved' || legacy === 'Approved / Cleared' || legacy === 'Partially Paid' || legacy === 'Paid' ||
      explicit === 'Approved' || explicit === 'Approved / Cleared' ||
      recordState === 'LOCKED_APPROVED' || recordState === 'LOCKED_PAID') {
    return 'CLEARED';
  }
  if (explicit === 'Pending Plant Head Approval' || legacy === 'Pending Plant Head Approval') return 'PLANT_HEAD_REVIEW';
  if (explicit === 'Pending Directors Approval' || legacy === 'Pending Directors Approval') return 'FINANCE_FINAL_REVIEW';
  if (explicit === 'Pending Finance Approval' || legacy === 'Pending Finance Approval') {
    return purchaseTrim_(plantHeadApprovedBy) ? 'FINANCE_FINAL_REVIEW' : 'PURCHASE_REVIEW';
  }
  if (explicit === 'Document Review' || legacy === 'Document Review') return 'PURCHASE_REVIEW';
  if (explicit === 'Draft' || legacy === 'Draft') return 'Draft';
  return 'PURCHASE_REVIEW';
}

function normalizeBillLifecycleFields_(b) {
  if (!b || typeof b !== 'object') return b;
  var baseAmt = purchaseRound2_(Number(b.baseAmount) || 0);
  var taxAmt = purchaseRound2_(Number(b.taxAmount) || 0);
  var totAmt = purchaseRound2_(Number(b.totalAmount) || (baseAmt + taxAmt));
  var paidAmt = purchaseRound2_(Number(b.paidAmount) || 0);
  var recState = purchaseTrim_(b.recordState) || 'ACTIVE';
  var approvalStatus = normalizeBillApprovalStatus_(b.approvalStatus, b.paymentStatus, recState, b.reviewStatus, b.uncertainFields, b.plantHeadApprovedBy);
  var paymentStatus = normalizeBillPaymentOnlyStatus_(b.paymentOnlyStatus || b.paymentStatus, approvalStatus, paidAmt, totAmt, recState);

  b.baseAmount = baseAmt;
  b.taxAmount = taxAmt;
  b.totalAmount = totAmt;
  b.paidAmount = paidAmt;
  b.balanceDue = Math.max(0, purchaseRound2_(totAmt - paidAmt));
  b.approvalStatus = approvalStatus;
  b.paymentOnlyStatus = paymentStatus;
  b.paymentStatus = paymentStatus;
  b.settlementStatus = paymentStatus === 'Paid' ? 'SETTLED' : (paidAmt > 0 ? 'PARTIALLY_SETTLED' : 'UNSETTLED');
  b.reviewStatus = purchaseTrim_(b.reviewStatus) || 'VERIFIED';
  b.approvalNote = purchaseTrim_(b.approvalNote);
  b.rejectionReason = purchaseTrim_(b.rejectionReason);
  b.holdReason = purchaseTrim_(b.holdReason);
  b.heldBy = purchaseTrim_(b.heldBy);
  b.heldAt = purchaseTrim_(b.heldAt);
  b.returnNote = purchaseTrim_(b.returnNote);
  b.returnedBy = purchaseTrim_(b.returnedBy);
  b.returnedAt = purchaseTrim_(b.returnedAt);
  b.rejectedBy = purchaseTrim_(b.rejectedBy);
  b.rejectedAt = purchaseTrim_(b.rejectedAt);
  b.docReviewCompletedBy = purchaseTrim_(b.docReviewCompletedBy);
  b.docReviewCompletedAt = purchaseTrim_(b.docReviewCompletedAt);
  b.customerName = purchaseTrim_(b.customerName);
  b.customerNameSourceRef = purchaseTrim_(b.customerNameSourceRef);
  b.supplierGstNumber = purchaseTrim_(b.supplierGstNumber).toUpperCase();
  b.supplierGstSourceRef = purchaseTrim_(b.supplierGstSourceRef);
  b.gstVerificationNeeded = !b.supplierGstNumber;
  b.gstCertificateFileId = purchaseTrim_(b.gstCertificateFileId);
  b.gstCertificateUrl = purchaseTrim_(b.gstCertificateUrl);
  b.gstCertificateName = purchaseTrim_(b.gstCertificateName);
  b.msmeCertificateFileId = purchaseTrim_(b.msmeCertificateFileId);
  b.msmeCertificateUrl = purchaseTrim_(b.msmeCertificateUrl);
  b.msmeCertificateName = purchaseTrim_(b.msmeCertificateName);
  b.quotationFileId = purchaseTrim_(b.quotationFileId);
  b.quotationUrl = purchaseTrim_(b.quotationUrl);
  b.quotationName = purchaseTrim_(b.quotationName);
  b.quotationMimeType = purchaseTrim_(b.quotationMimeType);
  b.webLink = purchaseTrim_(b.webLink || b.attachmentUrl);
  b.supplierDate = parsePurchaseDateIso_(b.supplierDate);
  b.purchaseDate = parsePurchaseDateIso_(b.purchaseDate);
  b.invoiceReceivedDate = parsePurchaseDateIso_(b.invoiceReceivedDate || b.financeDate);
  b.financeDate = parsePurchaseDateIso_(b.financeDate || b.invoiceReceivedDate);
  var rawCdField = (b.creditDays !== undefined && b.creditDays !== null && String(b.creditDays).trim() !== '')
    ? b.creditDays
    : b.creditPeriodDays;
  var hasExplicitCdVal = (rawCdField !== undefined && rawCdField !== null && String(rawCdField).trim() !== '' && /^\d+$/.test(String(rawCdField).trim()));
  if (b.poCreditDaysMissing) {
    b.creditPeriodDays = 0;
    b.creditDays = null;
  } else {
    b.creditPeriodDays = parsePurchaseCreditPeriodDays_(rawCdField, b.paymentTermLabel, b.porterCycleDaysApplied);
    b.creditDays = (hasExplicitCdVal || b.creditPeriodDays > 0 || b.poSourceType === 'KTPL_PO')
      ? b.creditPeriodDays
      : null;
  }
  b.dueDateSource = purchaseTrim_(b.dueDateSource);
  b.poId = purchaseTrim_(b.poId);
  b.supplierAddress = purchaseTrim_(b.supplierAddress);
  b.buyerDepartment = purchaseTrim_(b.buyerDepartment);
  b.paymentTermLabel = purchaseTrim_(b.paymentTermLabel);
  b.grnNumber = purchaseTrim_(b.grnNumber);
  b.grnId = purchaseTrim_(b.grnId);
  b.financeVerifiedBy = purchaseTrim_(b.financeVerifiedBy);
  b.financeVerifiedAt = purchaseTrim_(b.financeVerifiedAt);
  b.financeNote = purchaseTrim_(b.financeNote);
  b.plantHeadApprovedBy = purchaseTrim_(b.plantHeadApprovedBy);
  b.plantHeadApprovedAt = purchaseTrim_(b.plantHeadApprovedAt);
  b.plantHeadNote = purchaseTrim_(b.plantHeadNote);
  b.directorAuthorizedBy = purchaseTrim_(b.directorAuthorizedBy);
  b.directorAuthorizedAt = purchaseTrim_(b.directorAuthorizedAt);
  b.directorNote = purchaseTrim_(b.directorNote);
  b.purchaseReviewedBy = purchaseTrim_(b.purchaseReviewedBy);
  b.purchaseReviewedAt = purchaseTrim_(b.purchaseReviewedAt);
  b.purchaseNote = purchaseTrim_(b.purchaseNote);
  b.returnedFromStage = purchaseTrim_(b.returnedFromStage);
  b.returnedToStage = purchaseTrim_(b.returnedToStage);
  b.financeFinalApprovedBy = purchaseTrim_(b.financeFinalApprovedBy);
  b.financeFinalApprovedAt = purchaseTrim_(b.financeFinalApprovedAt);
  b.financeFinalAction = purchaseTrim_(b.financeFinalAction);
  b.financeFinalNote = purchaseTrim_(b.financeFinalNote);
  if (!Array.isArray(b.lines)) b.lines = [];
  b.excessQty = purchaseRound2_(Math.max(0, Number(b.excessQty) || 0));
  b.excessUom = purchaseTrim_(b.excessUom);
  b.excessAmount = purchaseRound2_(Math.max(0, Number(b.excessAmount) || 0));
  b.excessQtyRemarks = purchaseTrim_(b.excessQtyRemarks);
  b.excessQtySummary = purchaseTrim_(b.excessQtySummary);
  if (b.excessQty <= 0 && b.lines.length > 0) {
    var lineExQtySum = 0;
    var lineExAmtSum = 0;
    var lineExByUom = {};
    b.lines.forEach(function(ln) {
      var lq = purchaseRound2_(Math.max(0, Number(ln && ln.excessQty) || 0));
      var la = purchaseRound2_(Math.max(0, Number(ln && ln.excessAmount) || 0));
      if (lq > 0.0001) {
        lineExQtySum = purchaseRound2_(lineExQtySum + lq);
        lineExAmtSum = purchaseRound2_(lineExAmtSum + la);
        var lu = purchaseTrim_(ln.uom) || '';
        lineExByUom[lu] = purchaseRound2_((lineExByUom[lu] || 0) + lq);
      }
    });
    if (lineExQtySum > 0.0001) {
      b.excessQty = lineExQtySum;
      if (b.excessAmount <= 0) b.excessAmount = lineExAmtSum;
      var luKeys = Object.keys(lineExByUom);
      if (!b.excessUom) b.excessUom = luKeys.length === 1 ? luKeys[0] : (luKeys.length > 1 ? 'MULTI' : '');
      if (!b.excessQtySummary && typeof buildExcessQtySummary_ === 'function') {
        b.excessQtySummary = buildExcessQtySummary_(lineExByUom);
      }
    }
  }
  if (b.excessQty > 0 && !b.excessQtySummary) {
    var qtyLabel = (typeof formatPurchaseQtyNum_ === 'function') ? formatPurchaseQtyNum_(b.excessQty) : String(b.excessQty);
    b.excessQtySummary = qtyLabel + (b.excessUom && b.excessUom !== 'MULTI' ? (' ' + b.excessUom) : '');
  }
  b.supplierBillStatus = computeSupplierBillStatus_(b);
  return b;
}

function getEffectiveBillApprovalStatus_(b) {
  if (!b) return 'PURCHASE_REVIEW';
  return normalizeBillApprovalStatus_(b.approvalStatus, b.paymentStatus, b.recordState, b.reviewStatus, b.uncertainFields, b.plantHeadApprovedBy);
}

function getEffectiveBillPaymentStatus_(b) {
  if (!b) return 'Unpaid';
  var app = getEffectiveBillApprovalStatus_(b);
  return normalizeBillPaymentOnlyStatus_(b.paymentOnlyStatus || b.paymentStatus, app, b.paidAmount, b.totalAmount, b.recordState);
}

function isBillActiveForTotals_(b) {
  if (!b) return false;
  var app = getEffectiveBillApprovalStatus_(b);
  return b.recordState !== 'REVERSED' && b.recordState !== 'CANCELLED' &&
    app !== 'REJECTED' && app !== 'Rejected' && app !== 'Cancelled' && app !== 'Reversed' &&
    b.paymentStatus !== 'Rejected' && b.paymentStatus !== 'Cancelled' && b.paymentStatus !== 'Reversed';
}

function billHasUnresolvedReviewBlockers_(bill, poMap) {
  if (!bill) return { blocked: true, code: 'NOT_FOUND', message: 'Purchase Bill was not found.' };
  if (bill.isDemoRecord || String(bill.billId).indexOf('DEMO-') === 0) {
    return { blocked: true, code: 'DEMO_ISOLATED', message: 'Demo Sample PDF fixtures are isolated and cannot be approved as live records.' };
  }
  if (!purchaseTrim_(bill.supplierName) || !purchaseTrim_(bill.billNumber) ||
      !parsePurchaseDateIso_(bill.purchaseDate || bill.financeDate || bill.billDate) ||
      !validatePurchaseDepartmentKey_(bill.department) || !(Number(bill.totalAmount) > 0)) {
    return { blocked: true, code: 'INCOMPLETE_BILL', message: 'Incomplete bill: supplier, bill number, valid bill/purchase/finance date, department, and positive total amount are required before approval.' };
  }
  if (bill.billMode === 'PO_BACKED') {
    if (!purchaseTrim_(bill.poRef)) {
      return { blocked: true, code: 'PO_REQUIRED', message: 'PO-backed bills require a linked PO reference before approval.' };
    }
    if (!parsePurchaseDateIso_(bill.creditDueDate || bill.dueDate) &&
        (bill.dueDateBasisMissing || (bill.poCreditDaysMissing && !(Number(bill.poCreditDays) >= 0)))) {
      return { blocked: true, code: 'DUE_DATE_BASIS_MISSING', message: 'Bill due date basis is missing (missing Purchase Date / PO Credit Days). Enter Purchase Date or Credit Days, or specify a manual due date before submission or Finance approval.' };
    }
    if (bill.poCreditDaysMissing && !(Number(bill.poCreditDays) >= 0) && !parsePurchaseDateIso_(bill.creditDueDate || bill.dueDate)) {
      return { blocked: true, code: 'PO_CREDIT_DAYS_MISSING', message: 'Linked Purchase Order is missing Credit Days. Complete Credit Days on the PO or enter a manual due date before approval.' };
    }
    var poLiveAmt = Number(bill.poApprovedAmountLive || bill.poApprovedAmount) || 0;
    if (poLiveAmt <= 0) {
      return { blocked: true, code: 'PO_AMOUNT_REQUIRED', message: 'PO-backed bills require a valid approved PO amount before approval.' };
    }
    var billedToDate = (poMap && poMap[normalizePurchaseMatchKey_(bill.poRef)])
      ? ((bill.poSourceType === 'KTPL_PO' && poMap[normalizePurchaseMatchKey_(bill.poRef)].billedBaseToDate !== undefined)
          ? poMap[normalizePurchaseMatchKey_(bill.poRef)].billedBaseToDate
          : poMap[normalizePurchaseMatchKey_(bill.poRef)].billedToDate)
      : Number(bill.poBilledToDate || (bill.poSourceType === 'KTPL_PO' ? bill.baseAmount : bill.totalAmount));
    var approvedVarTotal = (poMap && poMap[normalizePurchaseMatchKey_(bill.poRef)])
      ? (Number(poMap[normalizePurchaseMatchKey_(bill.poRef)].approvedVarianceTotal) || 0)
      : ((bill.varianceApproved && purchaseTrim_(bill.varianceReason)) ? (Number(bill.varianceAmount) || 0) : 0);
    var acceptedExcessTotal = (poMap && poMap[normalizePurchaseMatchKey_(bill.poRef)])
      ? (Number(poMap[normalizePurchaseMatchKey_(bill.poRef)].acceptedExcessAmountTotal) || 0)
      : ((Number(bill.excessQty) > 0 && purchaseTrim_(bill.excessQtyRemarks)) ? (Number(bill.excessAmount) || 0) : 0);
    var allowedPoCeiling = purchaseRound2_(poLiveAmt + approvedVarTotal + acceptedExcessTotal);
    if (billedToDate > allowedPoCeiling + 0.01 && (!bill.varianceApproved || !purchaseTrim_(bill.varianceReason))) {
      return { blocked: true, code: 'PO_VARIANCE_BLOCKED', message: 'PO variance exceeds approved PO ceiling (' + billedToDate + ' > ' + poLiveAmt + '). Resolve variance or explicitly approve variance with a documented reason first.' };
    }
  } else {
    if (!purchaseTrim_(bill.nonPoReason)) {
      return { blocked: true, code: 'REASON_REQUIRED', message: 'Non-PO bills require an explicit documented business reason before approval.' };
    }
    if (bill.category === 'PORTER_DELIVERY' && ((!bill.servicePeriodStart && !bill.servicePeriodEnd) || !bill.dueDate)) {
      return { blocked: true, code: 'INCOMPLETE_BILL', message: 'Porter delivery bills require service period dates and a policy due date before approval.' };
    }
    if (bill.category === 'COURIER_CHARGES' && ((!bill.servicePeriodStart && !bill.servicePeriodEnd) || !(bill.creditDueDate || bill.dueDate) || !purchaseTrim_(bill.creditSettlementRef))) {
      return { blocked: true, code: 'INCOMPLETE_BILL', message: 'Courier credit-transfer bills require service dates, settlement due date, and settlement reference before approval.' };
    }
  }
  if (Array.isArray(bill.uncertainFields) && bill.uncertainFields.some(function(u) { return u && !u.reviewed; })) {
    return { blocked: true, code: 'OCR_REVIEW_BLOCKED', message: 'Unresolved OCR / document uncertainty remains. Review all flagged fields before Finance approval.' };
  }
  var rv = purchaseTrim_(bill.reviewStatus);
  if (rv === 'OCR_REVIEW_REQUIRED' || rv === 'DEPARTMENT_CONFIRMATION_NEEDED' || rv === 'PR_LINK_CONFIRMATION_NEEDED') {
    return { blocked: true, code: 'DOC_REVIEW_BLOCKED', message: 'Document review status (' + rv + ') is not resolved. Complete OCR/document review before Finance approval.' };
  }
  if (rv === 'PO_VARIANCE_REVIEW' && (!bill.varianceApproved || !purchaseTrim_(bill.varianceReason))) {
    return { blocked: true, code: 'PO_VARIANCE_BLOCKED', message: 'PO discrepancy (' + rv + ') requires Finance variance resolution or explicit variance approval with a reason before bill clearance.' };
  }
  return { blocked: false };
}

function loadAllPurchaseBills_() {
  var propList = getPurchaseJsonArrayProp_(PROP_KEYS.PURCHASE_BILLS_STORE);
  var wb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
  var sheetRows = readSheetObjectsSafe_(wb, PURCHASE_SHEET_NAMES.BILLS);
  return mergeByImmutableId_(propList, sheetRows, 'billId', function(r) {
    var baseAmt = parseMouldNum_(r.Base_Amount);
    var taxAmt = parseMouldNum_(r.Tax_Amount);
    var totAmt = parseMouldNum_(r.Total_Amount) || purchaseRound2_(baseAmt + taxAmt);
    var paidAmt = parseMouldNum_(r.Paid_Amount);
    return normalizeBillLifecycleFields_({
      billId: purchaseTrim_(r.Bill_ID),
      billMode: purchaseTrim_(r.Bill_Mode) || 'PO_BACKED',
      category: purchaseTrim_(r.Category) || 'OTHER',
      department: validatePurchaseDepartmentKey_(r.Department) || 'FINANCE',
      supplierId: purchaseTrim_(r.Supplier_ID),
      supplierName: purchaseTrim_(r.Supplier_Name),
      poRef: purchaseTrim_(r.PO_Ref),
      poSourceType: purchaseTrim_(r.PO_Source_Type),
      poApprovedAmount: parseMouldNum_(r.PO_Approved_Amount),
      prId: purchaseTrim_(r.PR_ID),
      projectId: purchaseTrim_(r.Project_ID),
      projectName: purchaseTrim_(r.Project_Name),
      jobNumber: purchaseTrim_(r.Job_Number),
      mouldNo: purchaseTrim_(r.Mould_No),
      bomStableKey: purchaseTrim_(r.BOM_Stable_Key),
      billNumber: purchaseTrim_(r.Bill_Number),
      billDate: parsePurchaseDateIso_(r.Bill_Date),
      servicePeriodStart: parsePurchaseDateIso_(r.Service_Period_Start),
      servicePeriodEnd: parsePurchaseDateIso_(r.Service_Period_End),
      dueDate: parsePurchaseDateIso_(r.Due_Date),
      porterCycleDaysApplied: parseMouldNum_(r.Porter_Cycle_Days_Applied) || 0,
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
      approvalStatus: purchaseTrim_(r.Approval_Status),
      paymentOnlyStatus: purchaseTrim_(r.Payment_Only_Status),
      paymentStatus: purchaseTrim_(r.Payment_Status),
      reviewStatus: purchaseTrim_(r.Review_Status) || 'VERIFIED',
      recordState: purchaseTrim_(r.Record_State) || 'ACTIVE',
      varianceApproved: String(r.Variance_Approved).toUpperCase() === 'TRUE' || r.Variance_Approved === true,
      varianceAmount: parseMouldNum_(r.Variance_Amount),
      varianceReason: purchaseTrim_(r.Variance_Reason),
      varianceApprovedBy: purchaseTrim_(r.Variance_Approved_By),
      supersedesBillId: purchaseTrim_(r.Supersedes_Bill_ID),
      reversedById: purchaseTrim_(r.Reversed_By_ID),
      attachmentFileId: purchaseTrim_(r.Attachment_File_ID),
      attachmentUrl: purchaseTrim_(r.Attachment_URL),
      attachmentName: purchaseTrim_(r.Attachment_Name),
      notes: purchaseTrim_(r.Notes),
      approvalNote: purchaseTrim_(r.Approval_Note),
      rejectionReason: purchaseTrim_(r.Rejection_Reason),
      rejectedBy: purchaseTrim_(r.Rejected_By),
      rejectedAt: purchaseTrim_(r.Rejected_At),
      holdReason: purchaseTrim_(r.Hold_Reason),
      heldBy: purchaseTrim_(r.Held_By),
      heldAt: purchaseTrim_(r.Held_At),
      returnNote: purchaseTrim_(r.Return_Note),
      returnedBy: purchaseTrim_(r.Returned_By),
      returnedAt: purchaseTrim_(r.Returned_At),
      docReviewCompletedBy: purchaseTrim_(r.Doc_Review_Completed_By),
      docReviewCompletedAt: purchaseTrim_(r.Doc_Review_Completed_At),
      customerName: purchaseTrim_(r.Customer_Name),
      supplierGstNumber: purchaseTrim_(r.Supplier_GST_Number).toUpperCase(),
      gstCertificateFileId: purchaseTrim_(r.GST_Certificate_File_ID),
      gstCertificateUrl: purchaseTrim_(r.GST_Certificate_URL),
      gstCertificateName: purchaseTrim_(r.GST_Certificate_Name),
      msmeCertificateFileId: purchaseTrim_(r.MSME_Certificate_File_ID),
      msmeCertificateUrl: purchaseTrim_(r.MSME_Certificate_URL),
      msmeCertificateName: purchaseTrim_(r.MSME_Certificate_Name),
      quotationFileId: purchaseTrim_(r.Quotation_File_ID),
      quotationUrl: purchaseTrim_(r.Quotation_URL),
      quotationName: purchaseTrim_(r.Quotation_Name),
      quotationMimeType: purchaseTrim_(r.Quotation_MIME_Type),
      webLink: purchaseTrim_(r.Web_Link || r.Attachment_URL),
      supplierDate: parsePurchaseDateIso_(r.Supplier_Date),
      purchaseDate: parsePurchaseDateIso_(r.Purchase_Date),
      invoiceReceivedDate: parsePurchaseDateIso_(r.Invoice_Received_Date || r.Finance_Date),
      financeDate: parsePurchaseDateIso_(r.Finance_Date || r.Invoice_Received_Date),
      creditPeriodDays: parsePurchaseCreditPeriodDays_(r.Credit_Period_Days !== '' && r.Credit_Period_Days !== undefined ? r.Credit_Period_Days : r.Credit_Days, r.Payment_Term_Label || '', r.Porter_Cycle_Days_Applied),
      creditDays: (function() {
        var rawSheetCd = (r.Credit_Period_Days !== undefined && r.Credit_Period_Days !== null && String(r.Credit_Period_Days).trim() !== '')
          ? r.Credit_Period_Days
          : r.Credit_Days;
        if (rawSheetCd !== undefined && rawSheetCd !== null && String(rawSheetCd).trim() !== '' && /^\d+$/.test(String(rawSheetCd).trim())) {
          return parseInt(String(rawSheetCd).trim(), 10);
        }
        var fromTerm = parsePurchaseCreditPeriodDays_('', r.Payment_Term_Label || '', r.Porter_Cycle_Days_Applied);
        return fromTerm > 0 ? fromTerm : null;
      })(),
      dueDateSource: purchaseTrim_(r.Due_Date_Source),
      poId: purchaseTrim_(r.PO_ID),
      supplierAddress: purchaseTrim_(r.Supplier_Address),
      buyerDepartment: purchaseTrim_(r.Buyer_Department),
      paymentTermLabel: purchaseTrim_(r.Payment_Term_Label),
      grnNumber: purchaseTrim_(r.GRN_Number),
      grnId: purchaseTrim_(r.GRN_ID),
      lines: (function() {
        try {
          var parsedLines = r.Line_Items_JSON ? JSON.parse(String(r.Line_Items_JSON)) : [];
          return Array.isArray(parsedLines) ? parsedLines : [];
        } catch (eLj) { return []; }
      })(),
      createdBy: purchaseTrim_(r.Created_By),
      createdAt: purchaseTrim_(r.Created_At),
      approvedBy: purchaseTrim_(r.Approved_By),
      approvedAt: purchaseTrim_(r.Approved_At),
      financeVerifiedBy: purchaseTrim_(r.Finance_Verified_By),
      financeVerifiedAt: purchaseTrim_(r.Finance_Verified_At),
      financeNote: purchaseTrim_(r.Finance_Note),
      plantHeadApprovedBy: purchaseTrim_(r.Plant_Head_Approved_By),
      plantHeadApprovedAt: purchaseTrim_(r.Plant_Head_Approved_At),
      plantHeadNote: purchaseTrim_(r.Plant_Head_Note),
      directorAuthorizedBy: purchaseTrim_(r.Director_Authorized_By),
      directorAuthorizedAt: purchaseTrim_(r.Director_Authorized_At),
      directorNote: purchaseTrim_(r.Director_Note),
      purchaseReviewedBy: purchaseTrim_(r.Purchase_Reviewed_By),
      purchaseReviewedAt: purchaseTrim_(r.Purchase_Reviewed_At),
      purchaseNote: purchaseTrim_(r.Purchase_Note),
      returnedFromStage: purchaseTrim_(r.Returned_From_Stage),
      returnedToStage: purchaseTrim_(r.Returned_To_Stage),
      financeFinalApprovedBy: purchaseTrim_(r.Finance_Final_Approved_By),
      financeFinalApprovedAt: purchaseTrim_(r.Finance_Final_Approved_At),
      financeFinalAction: purchaseTrim_(r.Finance_Final_Action),
      financeFinalNote: purchaseTrim_(r.Finance_Final_Note),
      excessQty: parseMouldNum_(r.Excess_Qty),
      excessUom: purchaseTrim_(r.Excess_UOM),
      excessAmount: parseMouldNum_(r.Excess_Amount),
      excessQtyRemarks: purchaseTrim_(r.Excess_Qty_Remarks),
      excessQtySummary: purchaseTrim_(r.Excess_Qty_Summary),
      updatedBy: purchaseTrim_(r.Updated_By),
      updatedAt: purchaseTrim_(r.Updated_At)
    });
  }).map(normalizeBillLifecycleFields_);
}

function getPrActorDisplayName_(userProfile) {
  if (typeof getPoActorDisplayName_ === 'function') {
    return getPoActorDisplayName_(userProfile);
  }
  if (!userProfile) return '';
  var explicitName = purchaseTrim_(userProfile.displayName) || purchaseTrim_(userProfile.name);
  if (explicitName && explicitName.indexOf('@') === -1) return explicitName;
  var source = explicitName || purchaseTrim_(userProfile.email);
  if (!source) return '';
  var local = source.split('@')[0] || source;
  return local.split(/[._-]+/).filter(Boolean).map(function(w) {
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join(' ');
}

function getPrActorRoleTitle_(userProfile, stageOpt) {
  if (typeof getPoActorRoleTitle_ === 'function') {
    var poRole = getPoActorRoleTitle_(userProfile, stageOpt);
    if (poRole) return poRole;
  }
  if (!userProfile || !userProfile.authenticated) return '';
  return purchaseTrim_(userProfile.roleLabel) || purchaseTrim_(userProfile.role) || '';
}

function recordPrApprovalEvent_(prObj, stage, stageLabel, statusOutcome, actorEmail, actorName, actorRole, timestampIso, note) {
  if (!prObj) return [];
  var hist = Array.isArray(prObj.approvalHistory) ? prObj.approvalHistory.slice() : [];
  hist.push({
    stage: purchaseTrim_(stage),
    stageLabel: purchaseTrim_(stageLabel),
    status: purchaseTrim_(statusOutcome),
    actorEmail: purchaseTrim_(actorEmail),
    actorName: purchaseTrim_(actorName),
    actorRole: purchaseTrim_(actorRole),
    timestamp: purchaseTrim_(timestampIso),
    note: purchaseTrim_(note)
  });
  prObj.approvalHistory = hist;
  return hist;
}

function normalizePrApprovalFields_(pr) {
  if (!pr || typeof pr !== 'object') return pr;
  var hist = Array.isArray(pr.approvalHistory) ? pr.approvalHistory.filter(function(e) { return e && typeof e === 'object'; }) : [];
  if (hist.length === 0) {
    if (pr.status && pr.status !== 'Draft' && (pr.submittedAt || pr.createdAt)) {
      hist.push({
        stage: 'REQUESTED',
        stageLabel: 'Requested / Submitted',
        status: 'Submitted',
        actorEmail: pr.requesterEmail || pr.createdBy || '',
        actorName: pr.requesterName || '',
        actorRole: pr.requesterRole || 'Requester',
        timestamp: pr.submittedAt || pr.createdAt || '',
        note: ''
      });
    }
    if (pr.financeReviewedAt || pr.financeReviewer || pr.financeReviewerName) {
      hist.push({
        stage: 'FINANCE_REVIEW',
        stageLabel: 'Finance Review',
        status: 'Finance Review',
        actorEmail: pr.financeReviewer || '',
        actorName: pr.financeReviewerName || '',
        actorRole: pr.financeReviewerRole || 'Finance Review',
        timestamp: pr.financeReviewedAt || '',
        note: pr.financeReviewNotes || ''
      });
    }
    if (pr.returnedAt || pr.returnedBy || pr.returnedByName) {
      hist.push({
        stage: 'RETURNED',
        stageLabel: 'Returned for Correction',
        status: 'Returned for Correction',
        actorEmail: pr.returnedBy || '',
        actorName: pr.returnedByName || '',
        actorRole: pr.returnedRole || '',
        timestamp: pr.returnedAt || '',
        note: pr.returnNote || ''
      });
    }
    if (pr.approvedAt || pr.approvedBy || pr.approvedByName) {
      hist.push({
        stage: 'APPROVED',
        stageLabel: 'Approved',
        status: 'Approved',
        actorEmail: pr.approvedBy || '',
        actorName: pr.approvedByName || '',
        actorRole: pr.approvedRole || 'Approver',
        timestamp: pr.approvedAt || '',
        note: pr.financeReviewNotes || ''
      });
    }
    if (pr.status === 'Rejected' && (pr.rejectedAt || pr.rejectedBy || pr.rejectedByName || pr.rejectionReason)) {
      hist.push({
        stage: 'REJECTED',
        stageLabel: 'Rejected',
        status: 'Rejected',
        actorEmail: pr.rejectedBy || '',
        actorName: pr.rejectedByName || '',
        actorRole: pr.rejectedRole || '',
        timestamp: pr.rejectedAt || pr.updatedAt || '',
        note: pr.rejectionReason || ''
      });
    }
  }
  pr.approvalHistory = hist;
  pr.formNo = purchaseTrim_(pr.formNo) || 'DIN/F/PRD/02';
  pr.revNo = purchaseTrim_(pr.revNo) || '00';
  pr.issueNo = purchaseTrim_(pr.issueNo) || '00';
  pr.effectiveDate = parsePurchaseDateIso_(pr.effectiveDate) || '2023-07-01';
  pr.regNo = purchaseTrim_(pr.regNo);
  pr.prDate = parsePurchaseDateIso_(pr.prDate) || (pr.submittedAt ? pr.submittedAt.slice(0, 10) : (pr.createdAt ? pr.createdAt.slice(0, 10) : ''));
  pr.proposedSupplier = purchaseTrim_(pr.proposedSupplier || pr.poSupplier);
  pr.purposeMode = purchaseTrim_(pr.purposeMode).toUpperCase() || (pr.mouldNo ? 'MOULD' : 'GENERAL');
  pr.quotationNo = purchaseTrim_(pr.quotationNo);
  pr.discountPct = purchaseRound2_(Math.max(0, Math.min(100, Number(pr.discountPct) || 0)));
  pr.discountAmount = purchaseRound2_(Math.max(0, Number(pr.discountAmount) || 0));
  pr.subtotalBeforeDiscount = purchaseRound2_(Math.max(0, Number(pr.subtotalBeforeDiscount !== undefined ? pr.subtotalBeforeDiscount : ((Number(pr.estimatedTotal) || 0) + pr.discountAmount))));
  var bKeys = Array.isArray(pr.bomComponentKeys) ? pr.bomComponentKeys.slice() : [];
  if (pr.bomStableKey && bKeys.indexOf(pr.bomStableKey) === -1) bKeys.push(pr.bomStableKey);
  (Array.isArray(pr.items) ? pr.items : []).forEach(function(it) {
    var k = purchaseTrim_(it && it.bomStableKey);
    if (k && bKeys.indexOf(k) === -1) bKeys.push(k);
  });
  pr.bomComponentKeys = bKeys;
  return pr;
}

function loadAllPurchaseRequests_() {
  var propList = getPurchaseJsonArrayProp_(PROP_KEYS.PURCHASE_REQUESTS_STORE);
  var wb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
  var sheetRows = readSheetObjectsSafe_(wb, PURCHASE_SHEET_NAMES.REQUESTS);
  return mergeByImmutableId_(propList, sheetRows, 'prId', function(r) {
    var qty = parseMouldNum_(r.Quantity);
    var estUnit = parseMouldNum_(r.Estimated_Unit_Price);
    var linkedRaw = purchaseTrim_(r.Linked_Bill_IDs);
    var parsedItems = [];
    if (r.Items_JSON) {
      try {
        var tmpItems = JSON.parse(String(r.Items_JSON));
        if (Array.isArray(tmpItems)) parsedItems = tmpItems;
      } catch (eItems) {}
    }
    if (parsedItems.length === 0 && purchaseTrim_(r.Item_Title)) {
      parsedItems = [{
        itemName: purchaseTrim_(r.Item_Title),
        specification: purchaseTrim_(r.Specification),
        uom: purchaseTrim_(r.UOM) || 'Nos',
        quantity: qty,
        rate: estUnit,
        amount: parseMouldNum_(r.Estimated_Total) || purchaseRound2_(qty * estUnit)
      }];
    }
    var parsedApprovalHist = [];
    if (r.Approval_History_JSON) {
      try {
        var tmpAh = JSON.parse(String(r.Approval_History_JSON));
        if (Array.isArray(tmpAh)) parsedApprovalHist = tmpAh;
      } catch (eAh) {}
    }
    return {
      prId: purchaseTrim_(r.PR_ID),
      department: validatePurchaseDepartmentKey_(r.Department) || 'PRODUCTION',
      requesterEmail: purchaseTrim_(r.Requester_Email),
      requesterName: purchaseTrim_(r.Requester_Name),
      requesterRole: purchaseTrim_(r.Requester_Role),
      submittedAt: purchaseTrim_(r.Submitted_At),
      category: purchaseTrim_(r.Category) || 'OTHER',
      itemTitle: purchaseTrim_(r.Item_Title),
      specification: purchaseTrim_(r.Specification),
      quantity: qty,
      uom: purchaseTrim_(r.UOM) || 'Nos',
      estimatedUnitPrice: estUnit,
      estimatedTotal: parseMouldNum_(r.Estimated_Total) || purchaseRound2_(qty * estUnit),
      items: parsedItems,
      itemCount: parsedItems.length,
      totalQuantity: qty,
      currency: purchaseTrim_(r.Currency) || 'INR',
      reason: purchaseTrim_(r.Reason),
      neededByDate: parsePurchaseDateIso_(r.Needed_By_Date),
      projectId: purchaseTrim_(r.Project_ID),
      jobNumber: purchaseTrim_(r.Job_Number),
      mouldNo: purchaseTrim_(r.Mould_No),
      bomStableKey: purchaseTrim_(r.BOM_Stable_Key),
      status: purchaseTrim_(r.Status) || 'Draft',
      linkedPoRef: purchaseTrim_(r.Linked_PO_Ref),
      poCommittedAmount: parseMouldNum_(r.PO_Committed_Amount),
      poDate: parsePurchaseDateIso_(r.PO_Date),
      poSupplier: purchaseTrim_(r.PO_Supplier),
      linkedBillIds: linkedRaw ? linkedRaw.split(',').map(purchaseTrim_).filter(Boolean) : [],
      billedAmountTotal: parseMouldNum_(r.Billed_Amount_Total),
      paidAmountTotal: parseMouldNum_(r.Paid_Amount_Total),
      attachmentFileId: purchaseTrim_(r.Attachment_File_ID),
      attachmentUrl: purchaseTrim_(r.Attachment_URL),
      attachmentName: purchaseTrim_(r.Attachment_Name),
      financeReviewer: purchaseTrim_(r.Finance_Reviewer),
      financeReviewerName: purchaseTrim_(r.Finance_Reviewer_Name),
      financeReviewerRole: purchaseTrim_(r.Finance_Reviewer_Role),
      financeReviewedAt: purchaseTrim_(r.Finance_Reviewed_At),
      financeReviewNotes: purchaseTrim_(r.Finance_Review_Notes),
      returnNote: purchaseTrim_(r.Return_Note),
      returnedBy: purchaseTrim_(r.Returned_By),
      returnedByName: purchaseTrim_(r.Returned_By_Name),
      returnedRole: purchaseTrim_(r.Returned_Role),
      returnedAt: purchaseTrim_(r.Returned_At),
      rejectionReason: purchaseTrim_(r.Rejection_Reason),
      rejectedBy: purchaseTrim_(r.Rejected_By),
      rejectedByName: purchaseTrim_(r.Rejected_By_Name),
      rejectedRole: purchaseTrim_(r.Rejected_Role),
      rejectedAt: purchaseTrim_(r.Rejected_At),
      approvedBy: purchaseTrim_(r.Approved_By),
      approvedByName: purchaseTrim_(r.Approved_By_Name),
      approvedRole: purchaseTrim_(r.Approved_Role),
      approvedAt: purchaseTrim_(r.Approved_At),
      approvalHistory: parsedApprovalHist,
      createdBy: purchaseTrim_(r.Created_By),
      createdAt: purchaseTrim_(r.Created_At),
      updatedBy: purchaseTrim_(r.Updated_By),
      updatedAt: purchaseTrim_(r.Updated_At),
      formNo: purchaseTrim_(r.Form_No) || 'DIN/F/PRD/02',
      revNo: purchaseTrim_(r.Rev_No) || '00',
      issueNo: purchaseTrim_(r.Issue_No) || '00',
      effectiveDate: parsePurchaseDateIso_(r.Effective_Date) || '2023-07-01',
      regNo: purchaseTrim_(r.Reg_No),
      prDate: parsePurchaseDateIso_(r.PR_Date),
      proposedSupplier: purchaseTrim_(r.Proposed_Supplier),
      purposeMode: purchaseTrim_(r.Purpose_Mode).toUpperCase(),
      quotationNo: purchaseTrim_(r.Quotation_No),
      discountPct: parseMouldNum_(r.Discount_Pct),
      discountAmount: parseMouldNum_(r.Discount_Amount),
      subtotalBeforeDiscount: r.Subtotal_Before_Discount !== '' && r.Subtotal_Before_Discount !== undefined && r.Subtotal_Before_Discount !== null ? parseMouldNum_(r.Subtotal_Before_Discount) : undefined,
      bomComponentKeys: (function() {
        try {
          var parsedBk = r.Bom_Component_Keys_JSON ? JSON.parse(String(r.Bom_Component_Keys_JSON)) : [];
          return Array.isArray(parsedBk) ? parsedBk.map(purchaseTrim_).filter(Boolean) : [];
        } catch (eBk) { return []; }
      })()
    };
  }).map(normalizePrApprovalFields_);
}

function loadAllPurchasePayments_() {
  var propList = getPurchaseJsonArrayProp_(PROP_KEYS.PURCHASE_PAYMENTS_STORE);
  var wb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
  var sheetRows = readSheetObjectsSafe_(wb, PURCHASE_SHEET_NAMES.PAYMENTS);
  return mergeByImmutableId_(propList, sheetRows, 'paymentId', function(r) {
    return {
      paymentId: purchaseTrim_(r.Payment_ID),
      billId: purchaseTrim_(r.Bill_ID),
      prId: purchaseTrim_(r.PR_ID),
      poRef: purchaseTrim_(r.PO_Ref),
      paymentDate: parsePurchaseDateIso_(r.Payment_Date),
      amount: parseMouldNum_(r.Amount),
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
  var wb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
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

function ensureSheetHeadersIdempotent_(sh, expectedHeaders) {
  if (!sh || !Array.isArray(expectedHeaders) || expectedHeaders.length === 0) return expectedHeaders || [];
  var lastRow = sh.getLastRow();
  var lastCol = sh.getLastColumn();
  if (lastRow === 0 || lastCol === 0) {
    sh.appendRow(expectedHeaders);
    return expectedHeaders.slice();
  }
  var existing = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) { return purchaseTrim_(h); });
  var missing = [];
  for (var i = 0; i < expectedHeaders.length; i++) {
    if (existing.indexOf(expectedHeaders[i]) === -1) {
      missing.push(expectedHeaders[i]);
    }
  }
  if (missing.length > 0) {
    var startCol = existing.length + 1;
    sh.getRange(1, startCol, 1, missing.length).setValues([missing]);
    existing = existing.concat(missing);
  }
  return existing;
}

function alignRowValuesToSheetHeaders_(sheetHeaders, canonicalHeaders, canonicalValues) {
  var byHeader = {};
  for (var i = 0; i < canonicalHeaders.length; i++) {
    byHeader[canonicalHeaders[i]] = (i < canonicalValues.length) ? canonicalValues[i] : '';
  }
  return sheetHeaders.map(function(h) {
    return byHeader.hasOwnProperty(h) ? byHeader[h] : '';
  });
}

function upsertSheetRowById_(sheetName, headers, idColIdx, idValue, rowValues) {
  var wb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
  if (!wb) return { synced: false, skipped: true, error: '' };
  try {
    var sh = wb.getSheetByName(sheetName);
    if (!sh) {
      sh = wb.insertSheet(sheetName);
    }
    var actualHeaders = ensureSheetHeadersIdempotent_(sh, headers);
    var alignedValues = alignRowValuesToSheetHeaders_(actualHeaders, headers, rowValues);
    if (typeof sanitizeSpreadsheetCell_ === 'function') {
      alignedValues = alignedValues.map(sanitizeSpreadsheetCell_);
    }
    var idHeader = headers[idColIdx - 1];
    var actualIdCol = actualHeaders.indexOf(idHeader);
    var colToScan = actualIdCol !== -1 ? (actualIdCol + 1) : idColIdx;

    var lastRow = sh.getLastRow();
    var targetRow = -1;
    if (lastRow > 1) {
      var ids = sh.getRange(2, colToScan, lastRow - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) {
        if (purchaseTrim_(ids[i][0]) === purchaseTrim_(idValue)) {
          targetRow = i + 2;
          break;
        }
      }
    }
    if (targetRow !== -1) {
      sh.getRange(targetRow, 1, 1, alignedValues.length).setValues([alignedValues]);
    } else {
      sh.appendRow(alignedValues);
    }
    return { synced: true, skipped: false, error: '' };
  } catch (e) {
    Logger.log('PurchaseBills: Sheet write skipped for "' + sheetName + '" (' + e.message + ').');
    return { synced: false, skipped: false, error: e.message || 'Sheet write failed' };
  }
}

function migratePurchaseWorkflowSchemaForUser_(userProfile) {
  var authErr = (typeof enforceFinancePolicyAdminAccess_ === 'function')
    ? enforceFinancePolicyAdminAccess_(userProfile, 'workflow schema migration')
    : enforcePurchaseFinanceAccess_(userProfile);
  if (authErr) return authErr;
  var wb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
  if (!wb) return errorResponse_('WORKBOOK_UNAVAILABLE', 'Mould/Finance workbook is unavailable.');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Purchase Bill ledger lock busy. Please retry.');
  }
  try {
    var schemaSpec = [
      { name: PURCHASE_SHEET_NAMES.BILLS, headers: PURCHASE_BILL_HEADERS },
      { name: PURCHASE_SHEET_NAMES.REQUESTS, headers: PURCHASE_REQUEST_HEADERS },
      { name: PURCHASE_SHEET_NAMES.PAYMENTS, headers: PURCHASE_PAYMENT_HEADERS },
      { name: PURCHASE_SHEET_NAMES.AUDIT, headers: PURCHASE_AUDIT_HEADERS }
    ];
    if (typeof PO_SHEET_NAMES !== 'undefined') {
      schemaSpec.push({ name: PO_SHEET_NAMES.SUPPLIER_PROFILES, headers: SUPPLIER_PROFILE_HEADERS });
      schemaSpec.push({ name: PO_SHEET_NAMES.ORDERS, headers: PURCHASE_ORDER_HEADERS });
      schemaSpec.push({ name: PO_SHEET_NAMES.ORDER_LINES, headers: PURCHASE_ORDER_LINE_HEADERS });
    }
    var migrated = {};
    for (var i = 0; i < schemaSpec.length; i++) {
      var spec = schemaSpec[i];
      var sh = wb.getSheetByName(spec.name);
      if (!sh) sh = wb.insertSheet(spec.name);
      var hdrs = ensureSheetHeadersIdempotent_(sh, spec.headers);
      migrated[spec.name] = hdrs.length;
    }
    appendPurchaseAuditEvent_(userProfile, 'SCHEMA', 'PURCHASE_WORKFLOW', 'SCHEMA_MIGRATED', '', 'ACTIVE',
      '', '', 'Verified idempotent purchase workflow sheet headers across 4 sheets.');
    return { ok: true, data: migrated, message: 'Purchase workflow sheets and columns verified cleanly.' };
  } finally {
    lock.releaseLock();
  }
}

function billToSheetRow_(b) {
  var nb = normalizeBillLifecycleFields_(JSON.parse(JSON.stringify(b)));
  return [
    nb.billId, nb.billMode, nb.category, nb.department, nb.supplierId || '', nb.supplierName,
    nb.poRef || '', nb.poSourceType || '', nb.poApprovedAmount || 0, nb.prId || '',
    nb.projectId || '', nb.jobNumber || '', nb.mouldNo || '', nb.bomStableKey || '',
    nb.billNumber, nb.billDate, nb.servicePeriodStart || '', nb.servicePeriodEnd || '',
    nb.dueDate || '', nb.porterCycleDaysApplied || 0, nb.settlementMode || 'STANDARD',
    nb.creditSettlementRef || '', nb.creditTransferBankRef || '', nb.creditDueDate || '',
    nb.nonPoReason || '', nb.currency || 'INR', nb.baseAmount || 0, nb.taxAmount || 0,
    nb.totalAmount || 0, nb.paidAmount || 0, nb.balanceDue || 0, nb.paymentStatus,
    nb.recordState || 'ACTIVE', Boolean(nb.varianceApproved), nb.varianceAmount || 0,
    nb.varianceReason || '', nb.varianceApprovedBy || '', nb.supersedesBillId || '',
    nb.reversedById || '', nb.attachmentFileId || '', nb.attachmentUrl || '',
    nb.attachmentName || '', nb.notes || '', nb.createdBy || '', nb.createdAt || '',
    nb.approvedBy || '', nb.approvedAt || '', nb.updatedBy || '', nb.updatedAt || '',
    nb.approvalStatus, nb.paymentStatus, nb.reviewStatus || 'VERIFIED', nb.approvalNote || '',
    nb.rejectionReason || '', nb.rejectedBy || '', nb.rejectedAt || '',
    nb.holdReason || '', nb.heldBy || '', nb.heldAt || '',
    nb.returnNote || '', nb.returnedBy || '', nb.returnedAt || '',
    nb.docReviewCompletedBy || '', nb.docReviewCompletedAt || '',
    nb.customerName || '', nb.supplierGstNumber || '',
    nb.gstCertificateFileId || '', nb.gstCertificateUrl || '', nb.gstCertificateName || '',
    nb.msmeCertificateFileId || '', nb.msmeCertificateUrl || '', nb.msmeCertificateName || '',
    nb.webLink || '', nb.purchaseDate || '', nb.financeDate || '',
    nb.creditPeriodDays || 0, nb.supplierBillStatus || computeSupplierBillStatus_(nb),
    nb.dueDateSource || '', nb.projectName || '',
    nb.poId || '', nb.supplierAddress || '', nb.buyerDepartment || '',
    nb.paymentTermLabel || '', nb.grnNumber || '', nb.grnId || '',
    JSON.stringify(Array.isArray(nb.lines) ? nb.lines : []),
    nb.invoiceReceivedDate || nb.financeDate || '',
    nb.financeVerifiedBy || '', nb.financeVerifiedAt || '', nb.financeNote || '',
    nb.plantHeadApprovedBy || '', nb.plantHeadApprovedAt || '', nb.plantHeadNote || '',
    nb.directorAuthorizedBy || '', nb.directorAuthorizedAt || '', nb.directorNote || '',
    nb.purchaseReviewedBy || '', nb.purchaseReviewedAt || '', nb.purchaseNote || '',
    nb.returnedFromStage || '', nb.returnedToStage || '',
    nb.financeFinalApprovedBy || '', nb.financeFinalApprovedAt || '', nb.financeFinalAction || '', nb.financeFinalNote || '',
    nb.supplierDate || '',
    nb.quotationFileId || '', nb.quotationUrl || '', nb.quotationName || '', nb.quotationMimeType || '',
    nb.excessQty || 0, nb.excessUom || '', nb.excessAmount || 0, nb.excessQtyRemarks || '', nb.excessQtySummary || ''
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
    pr.updatedBy || '', pr.updatedAt || '',
    pr.returnNote || '', pr.returnedBy || '', pr.returnedAt || '', pr.financeReviewedAt || '',
    JSON.stringify(Array.isArray(pr.items) ? pr.items : []),
    pr.submittedAt || '', pr.requesterRole || '',
    pr.financeReviewerName || '', pr.financeReviewerRole || '',
    pr.approvedByName || '', pr.approvedRole || '',
    pr.returnedByName || '', pr.returnedRole || '',
    pr.rejectedBy || '', pr.rejectedByName || '', pr.rejectedRole || '', pr.rejectedAt || '',
    JSON.stringify(Array.isArray(pr.approvalHistory) ? pr.approvalHistory : []),
    pr.formNo || 'DIN/F/PRD/02', pr.revNo || '00', pr.issueNo || '00', pr.effectiveDate || '2023-07-01',
    pr.regNo || '', pr.prDate || '', pr.proposedSupplier || '', pr.purposeMode || '',
    pr.quotationNo || '', pr.discountPct || 0, pr.discountAmount || 0,
    pr.subtotalBeforeDiscount !== undefined ? pr.subtotalBeforeDiscount : (pr.estimatedTotal || 0),
    JSON.stringify(Array.isArray(pr.bomComponentKeys) ? pr.bomComponentKeys : [])
  ];
}

function persistPurchaseEntityWithSheetFallback_(propKey, list, sheetName, headers, idValue, rowValues, failMsg) {
  var propRes = savePurchaseJsonProp_(propKey, list);
  var sheetRes = upsertSheetRowById_(sheetName, headers, 1, idValue, rowValues);
  if (!propRes.ok && !sheetRes.synced) {
    return {
      ok: false,
      error: errorResponse_('PERSISTENCE_FAILED', propRes.message || failMsg)
    };
  }
  var propertyTrimmedToSheetCache = false;
  if (!propRes.ok && sheetRes.synced && Array.isArray(list) && list.length > 1) {
    // Sheet is authoritative and synced; cache most-recent records (with updated record at tail) within 8500-byte property cap
    var cached = list.slice();
    while (cached.length > 1 && JSON.stringify(cached).length > 8500) {
      cached.shift();
    }
    var cacheRes = savePurchaseJsonProp_(propKey, cached);
    propertyTrimmedToSheetCache = Boolean(cacheRes && cacheRes.ok);
  }
  var cacheResMsg = {
    ok: true,
    propSaved: propRes.ok,
    sheetSynced: sheetRes.synced,
    propertyTrimmedToSheetCache: propertyTrimmedToSheetCache,
    sheetError: sheetRes.error || ''
  };
  if (typeof invalidateWorkbookReadCache_ === 'function') {
    invalidateWorkbookReadCache_(sheetName);
  }
  if (typeof bumpPortalSyncToken_ === 'function') {
    var domainsToBump = ['OVERVIEW'];
    if (typeof PROP_KEYS !== 'undefined') {
      if (propKey === PROP_KEYS.SUPPLIER_PROFILES_STORE ||
          propKey === PROP_KEYS.PO_CUSTOM_UOMS_STORE ||
          propKey === PROP_KEYS.PO_CUSTOM_MOULDS_STORE ||
          propKey === PROP_KEYS.PO_CUSTOM_DESCRIPTIONS_STORE) domainsToBump = ['CAT_PO', 'CAT_PB', 'PO', 'PB', 'PR', 'BOM', 'PROJ', 'OVERVIEW'];
      else if (propKey === PROP_KEYS.PURCHASE_ORDERS_STORE || propKey === PROP_KEYS.PURCHASE_GRNS_STORE) domainsToBump = ['PO', 'PB', 'PROJ', 'OVERVIEW'];
      else if (propKey === PROP_KEYS.PURCHASE_REQUESTS_STORE) domainsToBump = ['PR', 'PB', 'PO', 'PROJ', 'OVERVIEW'];
      else domainsToBump = ['PB', 'OVERVIEW'];
    }
    bumpPortalSyncToken_(domainsToBump);
  }
  return cacheResMsg;
}

function persistPurchaseBill_(bill, allBills) {
  normalizeBillLifecycleFields_(bill);
  var list = Array.isArray(allBills) ? allBills.slice() : loadAllPurchaseBills_();
  var existingIdx = -1;
  for (var i = 0; i < list.length; i++) {
    if (list[i] && list[i].billId === bill.billId) {
      existingIdx = i;
      break;
    }
  }
  if (existingIdx !== -1) {
    list[existingIdx] = bill;
  } else {
    list.push(bill);
  }
  return persistPurchaseEntityWithSheetFallback_(
    PROP_KEYS.PURCHASE_BILLS_STORE,
    list,
    PURCHASE_SHEET_NAMES.BILLS,
    PURCHASE_BILL_HEADERS,
    bill.billId,
    billToSheetRow_(bill),
    'Unable to persist Purchase Bill to Script Properties or worksheet.'
  );
}

function splitPoBillsChronologicallyForEdit_(bills, ktplPo, targetBillId) {
  var list = Array.isArray(bills) ? bills : [];
  var linked = [];
  for (var i = 0; i < list.length; i++) {
    var b = list[i];
    if (!b || !isBillActiveForTotals_(b) || !isBillLinkedToKtplPo_(b, ktplPo)) continue;
    linked.push({
      bill: b,
      origIdx: i,
      sortTs: purchaseTrim_(b.createdAt || b.billDate || '')
    });
  }
  linked.sort(function(a, b) {
    if (a.sortTs < b.sortTs) return -1;
    if (a.sortTs > b.sortTs) return 1;
    return a.origIdx - b.origIdx;
  });
  var tId = purchaseTrim_(targetBillId);
  var targetPos = -1;
  if (tId) {
    for (var j = 0; j < linked.length; j++) {
      if (linked[j].bill.billId === tId) {
        targetPos = j;
        break;
      }
    }
  }
  var prior = [];
  var subsequent = [];
  if (targetPos === -1) {
    prior = linked.map(function(x) { return x.bill; });
  } else {
    prior = linked.slice(0, targetPos).map(function(x) { return x.bill; });
    subsequent = linked.slice(targetPos + 1).map(function(x) { return x.bill; });
  }
  return { prior: prior, subsequent: subsequent };
}

function resyncSubsequentPoBillsExcess_(ktplPo, allBills, editedBillId) {
  if (!ktplPo || typeof reconcileBillLinesAgainstKtplPo_ !== 'function') return allBills;
  var working = Array.isArray(allBills) ? allBills.slice() : loadAllPurchaseBills_();
  var split = splitPoBillsChronologicallyForEdit_(working, ktplPo, editedBillId);
  if (!split.subsequent || split.subsequent.length === 0) return working;
  for (var i = 0; i < split.subsequent.length; i++) {
    var sub = split.subsequent[i];
    if (!sub || !Array.isArray(sub.lines) || sub.lines.length === 0) continue;
    var subPrior = splitPoBillsChronologicallyForEdit_(working, ktplPo, sub.billId).prior;
    var recRes = reconcileBillLinesAgainstKtplPo_(ktplPo, sub.lines, subPrior);
    if (!recRes || !recRes.ok) continue;
    var exQtyChanged = Math.abs((Number(sub.excessQty) || 0) - (Number(recRes.totalExcessQty) || 0)) > 0.0001;
    var exAmtChanged = Math.abs((Number(sub.excessAmount) || 0) - (Number(recRes.totalExcessAmount) || 0)) > 0.01;
    if (exQtyChanged || exAmtChanged) {
      var updatedSub = JSON.parse(JSON.stringify(sub));
      updatedSub.lines = recRes.lines;
      updatedSub.excessQty = Number(recRes.totalExcessQty) || 0;
      updatedSub.excessUom = purchaseTrim_(recRes.excessUom);
      updatedSub.excessAmount = purchaseRound2_(Number(recRes.totalExcessAmount) || 0);
      updatedSub.excessQtySummary = purchaseTrim_(recRes.excessQtySummary);
      persistPurchaseBill_(updatedSub, working);
      working = loadAllPurchaseBills_();
    }
  }
  return working;
}

function persistPurchaseRequest_(pr, allPrs) {
  var list = Array.isArray(allPrs) ? allPrs.slice() : loadAllPurchaseRequests_();
  var filtered = list.filter(function(item) { return item && item.prId !== pr.prId; });
  filtered.push(pr);
  return persistPurchaseEntityWithSheetFallback_(
    PROP_KEYS.PURCHASE_REQUESTS_STORE,
    filtered,
    PURCHASE_SHEET_NAMES.REQUESTS,
    PURCHASE_REQUEST_HEADERS,
    pr.prId,
    requestToSheetRow_(pr),
    'Unable to persist Purchase Request to Script Properties or worksheet.'
  );
}

function persistPurchasePayment_(pay) {
  var list = loadAllPurchasePayments_();
  list.push(pay);
  return persistPurchaseEntityWithSheetFallback_(
    PROP_KEYS.PURCHASE_PAYMENTS_STORE,
    list,
    PURCHASE_SHEET_NAMES.PAYMENTS,
    PURCHASE_PAYMENT_HEADERS,
    pay.paymentId,
    [
      pay.paymentId, pay.billId, pay.prId || '', pay.poRef || '', pay.paymentDate,
      pay.amount, pay.currency || 'INR', pay.paymentMethod, pay.paymentReference,
      pay.settlementType, pay.attachmentFileId || '', pay.attachmentUrl || '',
      pay.attachmentName || '', pay.notes || '', pay.recordedBy || '', pay.recordedAt || ''
    ],
    'Unable to persist payment record to Script Properties or worksheet.'
  );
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
  return withPurchaseBillScriptLock_(function() {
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
  }, 'Purchase audit log lock busy.');
}

// ─── 3. Read-Only Reference Catalogs & Validated ID Link Lookups ─────────────

function extractBomItemsFromSheetSafe_(sheet, items, seenKeys, stats) {
  if (!sheet || sheet.getLastRow() <= 1 || sheet.getLastColumn() <= 0) return;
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
  var idxProj = col('Project Name');
  var idxPart = col('Part Number');
  var idxJob = col('Job Number');
  var idxMould = col('Mould No');
  var idxSec = col('BOM Section');
  var idxItemNo = col('Source Item Number');
  var idxDesc = col('Description');
  var idxQty = col('Quantity');
  var idxSourceQty = col('Source Qty (As Printed)');
  var idxSize = col('Finished Size (As Printed)');
  var idxUom = col('Pricing Basis / UOM');
  if (idxUom === -1) idxUom = col('UOM');
  var idxMat = col('Material');
  var idxCond = col('Condition');
  var idxRem = col('Remarks');
  var idxPage = col('Source Page');
  var idxRev = col('Revision / Date');
  var idxOcrText = col('Original OCR Text');
  var idxUnitRate = col('Finance Unit Rate');
  if (idxUnitRate === -1) idxUnitRate = col('Unit Rate');
  var idxExtCost = col('Extended Cost');
  var idxAppStatus = col('Approval Status');
  var idxOcrStatus = col('OCR Review Status');
  var idxUploadedBy = col('Uploaded By');
  var idxBatchId = col('Upload Batch ID');
  var idxSupName = col('Supplier Name');
  if (idxSupName === -1) idxSupName = col('Preferred Supplier');
  if (idxSupName === -1) idxSupName = col('Supplier');
  if (idxSupName === -1) idxSupName = col('Vendor Name');
  if (idxSupName === -1) idxSupName = col('Vendor');

  if (idxStableKey === -1) return;

  for (var r = 1; r < vals.length; r++) {
    var row = vals[r];
    var key = purchaseTrim_(row[idxStableKey]);
    var rowType = idxRowType >= 0 ? purchaseTrim_(row[idxRowType]) : '';
    if (!key || rowType === 'SECTION_HEADING' || seenKeys[key]) continue;
    var projVal = idxProj >= 0 ? purchaseTrim_(row[idxProj]) : '';
    var partVal = idxPart >= 0 ? purchaseTrim_(row[idxPart]) : '';
    if (projVal === 'OCR_HEADER_UNVERIFIED' || partVal === 'OCR_PART_UNVERIFIED') continue;
    seenKeys[key] = true;
    var desc = idxDesc >= 0 ? purchaseTrim_(row[idxDesc]) : '';
    var rawQtyCell = idxQty >= 0 ? row[idxQty] : '';
    var sourceQtyStr = idxSourceQty >= 0 ? purchaseTrim_(row[idxSourceQty]) : purchaseTrim_(rawQtyCell);
    var qtyNum = (typeof parseBomSourceQuantity_ === 'function')
      ? parseBomSourceQuantity_(rawQtyCell !== '' && rawQtyCell !== null ? rawQtyCell : sourceQtyStr)
      : (idxQty >= 0 ? parseMouldNum_(rawQtyCell) : 0);
    if (qtyNum === null || !(qtyNum > 0)) qtyNum = 0;
    var unitRate = idxUnitRate >= 0 ? parseMouldNum_(row[idxUnitRate]) : 0;
    var extCost = idxExtCost >= 0 ? parseMouldNum_(row[idxExtCost]) : 0;
    if (!(extCost > 0) && unitRate > 0 && qtyNum > 0) {
      extCost = unitRate * qtyNum;
    }
    var appStatus = idxAppStatus >= 0 ? purchaseTrim_(row[idxAppStatus]) : '';
    var ocrStatus = idxOcrStatus >= 0 ? purchaseTrim_(row[idxOcrStatus]) : '';
    if (appStatus === 'Approved' && extCost > 0) stats.approvedEst += extCost;
    var jobVal = idxJob >= 0 ? purchaseTrim_(row[idxJob]) : '';
    var mouldVal = idxMould >= 0 ? purchaseTrim_(row[idxMould]) : '';
    if (!mouldVal && jobVal) mouldVal = jobVal;
    var isValidatedForPo = Boolean(desc && ocrStatus !== 'REVIEW_REQUIRED' && ocrStatus !== 'UNCERTAIN_HEADER');
    items.push({
      stableKey: key,
      batchId: idxBatchId >= 0 ? purchaseTrim_(row[idxBatchId]) : '',
      projectName: projVal,
      partNumber: partVal,
      jobNumber: jobVal,
      mouldNo: mouldVal,
      section: idxSec >= 0 ? purchaseTrim_(row[idxSec]) : '',
      itemNo: idxItemNo >= 0 ? purchaseTrim_(row[idxItemNo]) : '',
      description: desc,
      qtyRaw: sourceQtyStr,
      quantity: qtyNum > 0 ? purchaseRound2_(qtyNum) : null,
      finishedSize: idxSize >= 0 ? purchaseTrim_(row[idxSize]) : '',
      uom: (idxUom >= 0 ? purchaseTrim_(row[idxUom]) : '') || "No's",
      material: idxMat >= 0 ? purchaseTrim_(row[idxMat]) : '',
      condition: idxCond >= 0 ? purchaseTrim_(row[idxCond]) : '',
      remarks: idxRem >= 0 ? purchaseTrim_(row[idxRem]) : '',
      sourcePage: idxPage >= 0 ? purchaseTrim_(row[idxPage]) : '',
      revisionDate: idxRev >= 0 ? purchaseTrim_(row[idxRev]) : '',
      originalOcrText: idxOcrText >= 0 ? purchaseTrim_(row[idxOcrText]) : '',
      uploadedBy: idxUploadedBy >= 0 ? purchaseTrim_(row[idxUploadedBy]) : '',
      ocrStatus: ocrStatus,
      isValidatedForPo: isValidatedForPo,
      unitRate: unitRate > 0 ? purchaseRound2_(unitRate) : 0,
      extendedCost: purchaseRound2_(extCost),
      approvalStatus: appStatus,
      supplierName: idxSupName >= 0 ? purchaseTrim_(row[idxSupName]) : ''
    });
  }
}

function loadBomReferenceItemsSafe_() {
  try {
    var items = [];
    var seenKeys = {};
    var stats = { approvedEst: 0 };
    var hasBomWorkbook = false;

    if (typeof BOM_COSTING_CONFIG !== 'undefined') {
      var bomId = purchaseTrim_(PropertiesService.getScriptProperties().getProperty(BOM_COSTING_CONFIG.PROP_WORKBOOK_ID));
      if (bomId && (typeof isValidDriveOrSheetId_ !== 'function' || isValidDriveOrSheetId_(bomId))) {
        try {
          var bomSs = SpreadsheetApp.openById(bomId);
          if (bomSs) {
            hasBomWorkbook = true;
            var bomSheetName = (BOM_COSTING_CONFIG.SHEETS && BOM_COSTING_CONFIG.SHEETS.BOM_ITEMS) || 'BOM Items';
            extractBomItemsFromSheetSafe_(bomSs.getSheetByName(bomSheetName), items, seenKeys, stats);
          }
        } catch (eMainBom) {
          Logger.log('PurchaseBills: BOM workbook read skipped: ' + eMainBom.message);
        }
      }
    }

    var sheetOverlayByKey = {};
    items.forEach(function(it) {
      if (it && it.stableKey) sheetOverlayByKey[it.stableKey] = it;
    });

    // Only append authoritative 3283 reference BOM items when a BOM or Portal workbook is configured
    // (preserving Staging 19 fail-closed behavior when workbooks are unconfigured).
    var mouldWb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
    if ((hasBomWorkbook || mouldWb) && typeof getBom3283ReferenceDataset_ === 'function') {
      var refDataset = getBom3283ReferenceDataset_();
      var refMeta = refDataset.meta || {};
      var refItems = refDataset.items || [];
      var outItems = [];
      var usedKeys = {};

      for (var i = 0; i < refItems.length; i++) {
        var src = refItems[i];
        var overlay = sheetOverlayByKey[src.stableKey] || null;
        var useOverlaySrc = Boolean(overlay && overlay.originalOcrText && overlay.originalOcrText.indexOf('UPDATED_FROM_BOM_UPLOAD') === 0);
        var ocrSt = overlay ? purchaseTrim_(overlay.ocrStatus) : 'VERIFIED';
        var appSt = overlay ? purchaseTrim_(overlay.approvalStatus) : 'Pending';
        var extCost = overlay ? purchaseRound2_(overlay.extendedCost || 0) : 0;
        var qNum = useOverlaySrc ? overlay.quantity : ((src.qtyNumeric !== undefined && src.qtyNumeric !== null) ? src.qtyNumeric : null);
        if (appSt === 'Approved' && extCost > 0 && !overlay) stats.approvedEst += extCost;
        usedKeys[src.stableKey] = true;
        outItems.push({
          stableKey: src.stableKey,
          batchId: '3283-REF',
          projectName: (useOverlaySrc && overlay.projectName) || refMeta.partName || 'D5 - SHELL-PAINTED',
          partNumber: (useOverlaySrc && overlay.partNumber) || refMeta.partNumber || 'SPM01040043',
          jobNumber: (useOverlaySrc && overlay.jobNumber) || refMeta.jobNumber || '3283',
          mouldNo: (useOverlaySrc && overlay.mouldNo) || refMeta.jobNumber || '3283',
          section: (useOverlaySrc && overlay.section) || src.section || '',
          itemNo: (useOverlaySrc && overlay.itemNo) || src.pNo || '',
          description: (useOverlaySrc && overlay.description) || src.description || '',
          qtyRaw: useOverlaySrc ? overlay.qtyRaw : (src.qtyRaw || ''),
          quantity: qNum !== null ? purchaseRound2_(qNum) : null,
          finishedSize: useOverlaySrc ? overlay.finishedSize : (src.finishedSize || ''),
          uom: (overlay && overlay.uom) || "No's",
          material: useOverlaySrc ? overlay.material : (src.material || ''),
          condition: useOverlaySrc ? overlay.condition : (src.condition || ''),
          remarks: useOverlaySrc ? overlay.remarks : (src.remarks || ''),
          sourcePage: (useOverlaySrc && overlay.sourcePage) || src.pageLabel || '',
          revisionDate: (useOverlaySrc && overlay.revisionDate) || src.revNote || '',
          uploadedBy: '3283_D5-SHELL_BOM_23MAR26.xlsx',
          ocrStatus: ocrSt,
          isValidatedForPo: Boolean(((useOverlaySrc && overlay.description) || src.description) && ocrSt !== 'REVIEW_REQUIRED' && ocrSt !== 'UNCERTAIN_HEADER'),
          extendedCost: extCost,
          approvalStatus: appSt
        });
      }

      // Preserve any custom/historical sheet BOM items (non-stale) after 3283 items so linked POs never break
      items.forEach(function(it) {
        if (it && it.stableKey && !usedKeys[it.stableKey] && it.stableKey.indexOf('3283-B') !== 0) {
          usedKeys[it.stableKey] = true;
          outItems.push(it);
        }
      });

      if (mouldWb) {
        var fbSheet = mouldWb.getSheetByName('Design_BOM_Items');
        if (fbSheet) {
          var legacyFb = [];
          extractBomItemsFromSheetSafe_(fbSheet, legacyFb, usedKeys, stats);
          legacyFb.forEach(function(it) { outItems.push(it); });
        }
      }
      items = outItems;
    }

    return { items: items, approvedEstimatedTotal: purchaseRound2_(stats.approvedEst) };
  } catch (e) {
    Logger.log('PurchaseBills: BOM reference load skipped: ' + e.message);
    return { items: [], approvedEstimatedTotal: 0 };
  }
}

function loadPurchaseReferenceCatalogs_(bills, prs) {
  bills = Array.isArray(bills) ? bills : loadAllPurchaseBills_();
  prs = Array.isArray(prs) ? prs : loadAllPurchaseRequests_();

  var billedByPoNorm = {};
  var billedBaseByPoNorm = {};
  var approvedVarByPoNorm = {};
  var acceptedExcessByPoNorm = {};
  for (var bi = 0; bi < bills.length; bi++) {
    var b = bills[bi];
    if (!b || !b.poRef || !isBillActiveForTotals_(b)) continue;
    var pNorm = normalizePurchaseMatchKey_(b.poRef);
    billedByPoNorm[pNorm] = purchaseRound2_((billedByPoNorm[pNorm] || 0) + (Number(b.totalAmount) || 0));
    billedBaseByPoNorm[pNorm] = purchaseRound2_((billedBaseByPoNorm[pNorm] || 0) + (Number(b.baseAmount) || 0));
    if (b.varianceApproved && purchaseTrim_(b.varianceReason)) {
      approvedVarByPoNorm[pNorm] = purchaseRound2_((approvedVarByPoNorm[pNorm] || 0) + Math.max(0, Number(b.varianceAmount) || 0));
    }
    if (Number(b.excessQty) > 0 && purchaseTrim_(b.excessQtyRemarks)) {
      acceptedExcessByPoNorm[pNorm] = purchaseRound2_((acceptedExcessByPoNorm[pNorm] || 0) + Math.max(0, Number(b.excessAmount) || 0));
    }
  }

  // Projects (Projects_Master) loaded first so all PO sources inherit linked Project Name & Mold Number
  var projects = [];
  var projectById = {};
  var projectByMouldQuick = {};
  try {
    if (typeof loadAllRawProjects_ === 'function') {
      (loadAllRawProjects_() || []).forEach(function(p) {
        if (!p || !p.projectId) return;
        var pObj = {
          projectId: String(p.projectId),
          projectName: String(p.projectName || p.projectId),
          customer: String(p.customer || ''),
          mouldNumber: String(p.mouldNumber || ''),
          sourcePoRef: String(p.sourcePoRef || ''),
          fullBudget: Math.max(0, parseMouldNum_(p.fullBudget))
        };
        projects.push(pObj);
        projectById[pObj.projectId] = pObj;
        var pmNorm = purchaseTrim_(pObj.mouldNumber).toLowerCase();
        if (pmNorm && !projectByMouldQuick[pmNorm]) projectByMouldQuick[pmNorm] = pObj;
      });
    }
  } catch (eProj) {}

  var poMap = {};
  var poById = {};
  var unapprovedPortalPoByNorm = {};
  var unapprovedPortalPoById = {};
  var missingGsnQrPortalPoByNorm = {};
  var missingGsnQrPortalPoById = {};
  var poList = [];
  var upsertPo = function(rec) {
    var ref = purchaseTrim_(rec.poRef);
    if (!ref) return;
    var norm = normalizePurchaseMatchKey_(ref);
    var recPid = purchaseTrim_(rec.projectId);
    var recMould = purchaseTrim_(rec.mouldNo) || ((recPid && projectById[recPid]) ? purchaseTrim_(projectById[recPid].mouldNumber) : '');
    if (!recPid && recMould && projectByMouldQuick[recMould.toLowerCase()]) {
      recPid = projectByMouldQuick[recMould.toLowerCase()].projectId;
    }
    var projRef = (recPid && projectById[recPid]) ? projectById[recPid] : (recMould ? projectByMouldQuick[recMould.toLowerCase()] : null);
    var recPname = purchaseTrim_(rec.projectName) || (projRef ? projRef.projectName : '');
    var recCust = purchaseTrim_(rec.customerName) || (projRef ? projRef.customer : '');
    if (!poMap[norm]) {
      var isKtplPo = rec.sourceType === 'KTPL_PO';
      var compareBaseBeforeGst = isKtplPo || rec.sourceType === 'SCPS_3' || rec.sourceType === 'PR_PO';
      var billedToDate = compareBaseBeforeGst ? (billedBaseByPoNorm[norm] || 0) : (billedByPoNorm[norm] || 0);
      var approvedVar = approvedVarByPoNorm[norm] || 0;
      var acceptedExcess = acceptedExcessByPoNorm[norm] || 0;
      var poAmt = purchaseRound2_(Math.max(0, Number(rec.poAmount) || 0));
      var rawRecCredit = (rec.creditDays !== undefined && rec.creditDays !== null && String(rec.creditDays).trim() !== '' && isFinite(Number(rec.creditDays)))
        ? Number(rec.creditDays) : null;
      var recCreditMissing = Boolean(rec.creditDaysMissing || rawRecCredit === null);
      poMap[norm] = {
        poId: rec.poId || '',
        poRef: ref,
        poNumber: ref,
        poNorm: norm,
        sourceType: rec.sourceType || 'KTPL_PO',
        status: rec.status || '',
        supplier: purchaseTrim_(rec.supplier),
        supplierName: purchaseTrim_(rec.supplier),
        supplierId: rec.supplierId || '',
        supplierLegalName: rec.supplierLegalName || purchaseTrim_(rec.supplier),
        supplierAddress: rec.supplierAddress || '',
        supplierGstin: rec.supplierGstin || '',
        supplierContact: rec.supplierContact || '',
        department: rec.department || '',
        projectId: recPid,
        projectName: recPname,
        customerName: recCust,
        mouldNo: recMould,
        prId: rec.prId || '',
        poDate: parsePurchaseDateIso_(rec.poDate),
        poAmount: poAmt,
        totalPoQty: rec.totalPoQty || 0,
        totalBilledQty: rec.totalBilledQty || 0,
        remainingPoQty: rec.remainingPoQty !== undefined ? rec.remainingPoQty : (rec.totalPoQty || 0),
        closedAt: rec.closedAt || '',
        priorBills: Array.isArray(rec.priorBills) ? rec.priorBills : [],
        paymentTerms: rec.paymentTerms || '',
        creditDays: rawRecCredit,
        creditDaysMissing: recCreditMissing,
        quotationNo: rec.quotationNo || '',
        quotationDate: rec.quotationDate || '',
        quotationAttachmentFileId: rec.quotationAttachmentFileId || '',
        quotationAttachmentName: rec.quotationAttachmentName || '',
        quotationAttachmentMimeType: rec.quotationAttachmentMimeType || '',
        hasQuotationAttachment: Boolean(rec.quotationAttachmentFileId && rec.quotationAttachmentName),
        updatedAt: rec.updatedAt || '',
        lines: Array.isArray(rec.lines) ? rec.lines : [],
        totalReceivedQty: rec.totalReceivedQty || 0,
        remainingToReceiveQty: rec.remainingToReceiveQty !== undefined ? rec.remainingToReceiveQty : (rec.totalPoQty || 0),
        receiptStatus: rec.receiptStatus || 'NOT_RECEIVED',
        grns: Array.isArray(rec.grns) ? rec.grns : [],
        approvedVarianceTotal: approvedVar,
        acceptedExcessAmountTotal: acceptedExcess,
        description: purchaseTrim_(rec.description),
        billedToDate: billedToDate,
        billedBaseToDate: billedBaseByPoNorm[norm] || 0,
        remainingPoBalance: purchaseRound2_(poAmt - billedToDate)
      };
      if (rec.poId) poById[rec.poId] = poMap[norm];
      if (!rec.excludeFromSelectableList) {
        poList.push(poMap[norm]);
      }
    } else {
      poMap[norm].totalReceivedQty = rec.totalReceivedQty || 0;
      poMap[norm].remainingToReceiveQty = rec.remainingToReceiveQty !== undefined ? rec.remainingToReceiveQty : (rec.totalPoQty || 0);
      poMap[norm].receiptStatus = rec.receiptStatus || 'NOT_RECEIVED';
      poMap[norm].grns = Array.isArray(rec.grns) ? rec.grns : [];
      if (!poMap[norm].projectId && recPid) poMap[norm].projectId = recPid;
      if (!poMap[norm].projectName && recPname) poMap[norm].projectName = recPname;
      if (!poMap[norm].customerName && recCust) poMap[norm].customerName = recCust;
      if (!poMap[norm].mouldNo && recMould) poMap[norm].mouldNo = recMould;
      if (!poMap[norm].supplier && rec.supplier) poMap[norm].supplier = purchaseTrim_(rec.supplier);
      if (!poMap[norm].description && rec.description) poMap[norm].description = purchaseTrim_(rec.description);
      if (Number(rec.poAmount) > poMap[norm].poAmount) {
        poMap[norm].poAmount = purchaseRound2_(rec.poAmount);
        poMap[norm].remainingPoBalance = purchaseRound2_(poMap[norm].poAmount - poMap[norm].billedToDate);
      }
    }
  };

  // 0. Internal Issued / Approved Purchase Orders (authoritative portal POs)
  try {
    if (typeof loadAllPurchaseOrders_ === 'function') {
      var portalPos = loadAllPurchaseOrders_() || [];
      for (var ppi = 0; ppi < portalPos.length; ppi++) {
        var kpo = portalPos[ppi];
        if (!kpo) continue;
        if (String(kpo.poId || '').indexOf('DEMO-') === 0 || String(kpo.poNumber || '').indexOf('DEMO-') === 0) continue;
        if (kpo.status === 'ISSUED' || kpo.status === 'APPROVED' || kpo.status === 'CLOSED') {
          var kpoHasValidGsnQr = Boolean(purchaseTrim_(kpo.gsn) && purchaseTrim_(kpo.verificationToken));
          if (!kpoHasValidGsnQr) {
            if (kpo.poId) missingGsnQrPortalPoById[kpo.poId] = kpo;
            if (kpo.poNumber) missingGsnQrPortalPoByNorm[normalizePurchaseMatchKey_(kpo.poNumber)] = kpo;
          }
          var kpoGrnsAll = (typeof loadAllPurchaseGrns_ === 'function') ? loadAllPurchaseGrns_() : [];
          var kpoGrns = kpoGrnsAll.filter(function(g) { return g && g.poId === kpo.poId; }).map(function(g) {
            return {
              grnId: g.grnId,
              grnNumber: g.grnNumber,
              poId: g.poId,
              poNumber: g.poNumber,
              supplierInvoiceNo: g.supplierInvoiceNo || '',
              supplierInvoiceDate: g.supplierInvoiceDate || '',
              vehicleOrLrNo: g.vehicleOrLrNo || '',
              deliveryRemarks: g.deliveryRemarks || '',
              totalReceivedQty: g.totalReceivedQty || 0,
              receiptCompletionFlag: Boolean(g.receiptCompletionFlag),
              status: g.status || 'APPROVED',
              autoApproved: Boolean(g.autoApproved !== false),
              approvedAt: g.approvedAt || '',
              createdAt: g.createdAt || '',
              sourceQrRef: g.sourceQrRef || '',
              hasAttachment: Boolean(g.hasAttachment || g.attachmentFileId),
              attachmentName: g.attachmentName || '',
              lines: g.lines || []
            };
          });
          var activeForKpo = bills.filter(function(b) {
            return b && isBillActiveForTotals_(b) && isBillLinkedToKtplPo_(b, kpo);
          });
          var kLineStats = (typeof getPoLineBilledStatsMap_ === 'function') ? getPoLineBilledStatsMap_(kpo, activeForKpo) : {};
          var enrichedLines = (kpo.lines || []).map(function(l) {
            var st = kLineStats[l.poLineId] || { billedQty: l.billedQty || 0, receivedQty: l.billedQty || 0, billedAmount: l.billedAmount || 0, excessQty: l.excessQty || 0, excessAmount: l.excessAmount || 0 };
            var usedQty = Math.max(Number(st.billedQty) || 0, Number(st.receivedQty) || 0);
            return {
              poLineId: l.poLineId,
              mouldNo: l.mouldNo,
              description: l.description,
              uom: l.uom,
              poQty: l.poQty,
              unitPrice: l.unitPrice,
              lineAmount: l.lineAmount,
              billedQty: st.billedQty,
              receivedQty: st.receivedQty !== undefined ? st.receivedQty : st.billedQty,
              excessQty: st.excessQty || 0,
              excessAmount: st.excessAmount || 0,
              remainingQty: Math.max(0, purchaseRound2_(l.poQty - usedQty)),
              billedAmount: st.billedAmount,
              remainingAmount: Math.max(0, purchaseRound2_(l.lineAmount - st.billedAmount)),
              bomStableKey: l.bomStableKey || ''
            };
          });
          var kDescParts = [];
          var kDescSeen = {};
          (kpo.lines || []).forEach(function(kl) {
            var dTxt = purchaseTrim_(kl && kl.description);
            if (!dTxt) return;
            var dLow = dTxt.toLowerCase();
            if (!kDescSeen[dLow]) {
              kDescSeen[dLow] = true;
              kDescParts.push(dTxt);
            }
          });
          var priorBillsForKpo = activeForKpo.map(function(ab) {
            var abQty = Array.isArray(ab.lines)
              ? ab.lines.reduce(function(acc, bl) { return acc + (Number(bl && (bl.billedQty || bl.qty)) || 0); }, 0)
              : 0;
            return {
              billId: ab.billId,
              billNumber: ab.billNumber,
              billDate: ab.billDate || ab.purchaseDate || '',
              baseAmount: purchaseRound2_(Number(ab.baseAmount) || 0),
              taxAmount: purchaseRound2_(Number(ab.taxAmount) || 0),
              totalAmount: purchaseRound2_(Number(ab.totalAmount) || 0),
              billedQty: purchaseRound2_(abQty),
              excessQty: purchaseRound2_(Number(ab.excessQty) || 0),
              excessAmount: purchaseRound2_(Number(ab.excessAmount) || 0),
              approvalStatus: ab.approvalStatus || ''
            };
          });
          upsertPo({
            poId: kpo.poId,
            poRef: kpo.poNumber,
            sourceType: 'KTPL_PO',
            status: kpo.status,
            excludeFromSelectableList: kpo.status === 'CLOSED',
            closedAt: kpo.closedAt || '',
            supplier: kpo.supplierName,
            supplierId: kpo.supplierId,
            supplierLegalName: kpo.supplierLegalName,
            supplierAddress: kpo.supplierAddress,
            supplierGstin: kpo.supplierGstin,
            supplierContact: kpo.supplierContact,
            department: kpo.buyerDepartment,
            projectId: kpo.projectId,
            projectName: kpo.projectName,
            mouldNo: kpo.mouldNumbersSummary,
            prId: kpo.prId,
            poDate: kpo.poDate,
            poAmount: kpo.totalPoValue,
            totalPoQty: kpo.totalPoQty,
            totalBilledQty: kpo.totalBilledQty || 0,
            remainingPoQty: kpo.remainingPoQty !== undefined ? kpo.remainingPoQty : (kpo.totalPoQty || 0),
            paymentTerms: kpo.paymentTerms,
            creditDays: kpo.creditDays,
            creditDaysMissing: Boolean(kpo.creditDaysMissing),
            quotationNo: kpo.quotationNo || '',
            quotationDate: kpo.quotationDate || '',
            quotationAttachmentFileId: kpo.quotationAttachmentFileId || '',
            quotationAttachmentName: kpo.quotationAttachmentName || '',
            quotationAttachmentMimeType: kpo.quotationAttachmentMimeType || '',
            hasQuotationAttachment: Boolean(kpo.quotationAttachmentFileId && kpo.quotationAttachmentName),
            hasValidGsnQr: kpoHasValidGsnQr,
            missingGsnOrQr: !kpoHasValidGsnQr,
            updatedAt: kpo.updatedAt || '',
            totalReceivedQty: kpo.totalReceivedQty || 0,
            remainingToReceiveQty: kpo.remainingToReceiveQty !== undefined ? kpo.remainingToReceiveQty : (kpo.totalPoQty || 0),
            receiptStatus: kpo.receiptStatus || 'NOT_RECEIVED',
            grns: kpoGrns,
            lines: enrichedLines,
            priorBills: priorBillsForKpo,
            description: kDescParts.length > 0 ? kDescParts.join(', ') : (kpo.mouldNumbersSummary || kpo.poNumber)
          });
        } else {
          if (kpo.poId) unapprovedPortalPoById[kpo.poId] = kpo;
          if (kpo.poNumber) unapprovedPortalPoByNorm[normalizePurchaseMatchKey_(kpo.poNumber)] = kpo;
        }
      }
    }
  } catch (eKpo) {}

  // Purchase Bill PO Reference selector & linking strictly use real Purchase Orders created
  // in the Purchase Orders module (`APPROVED` / `ISSUED`, non-demo). Sample `SCPS_3_Purchase Orders`
  // (`PI0001..PI0006`), `Projects_Master` Project Cost Control rows (`PRJ-*`), and standalone `PR_PO`
  // placeholders are intentionally excluded so bills only link to authoritative KTPL Purchase Orders.
  for (var pLi = 0; pLi < poList.length; pLi++) {
    if (poList[pLi].projectId && !poList[pLi].projectName && projectById[poList[pLi].projectId]) {
      poList[pLi].projectName = projectById[poList[pLi].projectId].projectName;
    }
  }
  poList.sort(function(a, b) {
    var dCmp = String(b.poDate || '').localeCompare(String(a.poDate || ''));
    if (dCmp !== 0) return dCmp;
    return String(a.poRef || '').localeCompare(String(b.poRef || ''));
  });

  // Suppliers from SCPS_2_Supplier Register + verified KTPL Supplier image catalog + portal Supplier_Profiles overlay (zero duplicate entry)
  var scpsSupplierEntries = [];
  try {
    var sc2 = (typeof readSheetData_ === 'function') ? readSheetData_('SCPS_2_Supplier Register') : null;
    if (sc2 && Array.isArray(sc2.rows)) {
      for (var si = 0; si < sc2.rows.length; si++) {
        var sr = sc2.rows[si];
        var sName = purchaseTrim_(sr.Supplier_Name || sr.Supplier || sr.Vendor || sr.Supplier_ID);
        if (sName) {
          var srDays = parsePurchaseCreditPeriodDays_(sr.Credit_Days || sr.Credit_Period_Days, sr.Payment_Terms || '', 0);
          scpsSupplierEntries.push({
            supplierId: purchaseTrim_(sr.Supplier_ID || ('SUP-' + (si + 1))),
            supplierName: sName,
            legalName: purchaseTrim_(sr.Legal_Name) || sName,
            registeredAddress: purchaseTrim_(sr.Registered_Address || sr.Address || sr.Supplier_Address),
            supplierGstin: purchaseTrim_(sr.GSTIN || sr.GST_No || sr.GST_Number || sr.Supplier_GST_Number || sr.Supplier_GSTIN).toUpperCase(),
            contactPerson: purchaseTrim_(sr.Contact_Person || sr.Contact_Name),
            contactEmail: purchaseTrim_(sr.Contact_Email || sr.Email),
            contactPhone: purchaseTrim_(sr.Contact_Phone || sr.Phone || sr.Mobile),
            paymentTerms: purchaseTrim_(sr.Payment_Terms),
            creditDays: srDays,
            activeStatus: purchaseTrim_(sr.Active_Status || sr.Status || 'ACTIVE'),
            gstCertificateUrl: purchaseTrim_(sr.GST_Certificate_URL),
            msmeCertificateUrl: purchaseTrim_(sr.MSME_Certificate_URL),
            sourceCatalog: 'SCPS_2'
          });
        }
      }
    }
  } catch (eSup) {}
  var catalogSupplierEntries = [];
  if (typeof KTPL_SUPPLIER_CATALOG_NAMES !== 'undefined' && Array.isArray(KTPL_SUPPLIER_CATALOG_NAMES)) {
    for (var ki = 0; ki < KTPL_SUPPLIER_CATALOG_NAMES.length; ki++) {
      var kName = purchaseTrim_(KTPL_SUPPLIER_CATALOG_NAMES[ki]);
      if (kName) {
        catalogSupplierEntries.push({
          supplierId: 'SUP-IMG-' + (ki + 1),
          supplierName: kName,
          legalName: kName,
          supplierGstin: '',
          gstCertificateUrl: '',
          msmeCertificateUrl: '',
          activeStatus: 'ACTIVE',
          sourceCatalog: 'Supplier karthigeya .jpeg'
        });
      }
    }
  }
  if (typeof getKtplMsmeSupplierCatalogEntries_ === 'function') {
    var msmeCatalogList = getKtplMsmeSupplierCatalogEntries_();
    for (var mi = 0; mi < msmeCatalogList.length; mi++) {
      catalogSupplierEntries.push(msmeCatalogList[mi]);
    }
  }
  var suppliers = (typeof resolveUnifiedSupplierList_ === 'function')
    ? resolveUnifiedSupplierList_(scpsSupplierEntries, catalogSupplierEntries)
    : (function() {
        var fallback = [];
        var seen = {};
        scpsSupplierEntries.concat(catalogSupplierEntries).forEach(function(entry) {
          if (entry && entry.supplierName && !seen[entry.supplierName]) {
            seen[entry.supplierName] = true;
            entry.gstNumber = entry.supplierGstin || '';
            fallback.push(entry);
          }
        });
        return fallback;
      })();

  // Enrich PO entries with resolved Supplier Register / Supplier Profile metadata (handles Supplier_ID like SUP-02 on SCPS_3)
  var supByIdNorm = {};
  var supByNameNorm = {};
  for (var esi = 0; esi < suppliers.length; esi++) {
    var supEntry = suppliers[esi];
    if (!supEntry) continue;
    var sIdK = purchaseTrim_(supEntry.supplierId).toLowerCase();
    var sNmK = purchaseTrim_(supEntry.supplierName).toLowerCase();
    var sLegK = purchaseTrim_(supEntry.legalName).toLowerCase();
    if (sIdK && !supByIdNorm[sIdK]) supByIdNorm[sIdK] = supEntry;
    if (sNmK && !supByNameNorm[sNmK]) supByNameNorm[sNmK] = supEntry;
    if (sLegK && !supByNameNorm[sLegK]) supByNameNorm[sLegK] = supEntry;
  }
  for (var epo = 0; epo < poList.length; epo++) {
    var poItem = poList[epo];
    if (!poItem) continue;
    var sKeyId = purchaseTrim_(poItem.supplierId).toLowerCase();
    var sKeyName = purchaseTrim_(poItem.supplier).toLowerCase();
    var matchedSup = (sKeyId && supByIdNorm[sKeyId]) || (sKeyName && (supByNameNorm[sKeyName] || supByIdNorm[sKeyName])) || null;
    if (matchedSup) {
      if (!poItem.supplierId && matchedSup.supplierId) poItem.supplierId = matchedSup.supplierId;
      if ((!poItem.supplier || poItem.supplier.toLowerCase() === sKeyId || poItem.supplier.toLowerCase() === purchaseTrim_(matchedSup.supplierId).toLowerCase()) && matchedSup.supplierName) {
        poItem.supplier = matchedSup.supplierName;
      }
      if (!poItem.supplierLegalName && (matchedSup.legalName || matchedSup.supplierName)) {
        poItem.supplierLegalName = matchedSup.legalName || matchedSup.supplierName;
      }
      if (!poItem.supplierAddress && matchedSup.registeredAddress) poItem.supplierAddress = matchedSup.registeredAddress;
      if (!poItem.supplierGstin && (matchedSup.supplierGstin || matchedSup.gstNumber)) {
        poItem.supplierGstin = matchedSup.supplierGstin || matchedSup.gstNumber;
      }
      if (!poItem.supplierContact && (matchedSup.contactPhone || matchedSup.contactEmail || matchedSup.contactPerson)) {
        poItem.supplierContact = matchedSup.contactPhone || matchedSup.contactEmail || matchedSup.contactPerson;
      }
      if (!poItem.creditDaysMissing && !poItem.paymentTerms && matchedSup.paymentTerms) poItem.paymentTerms = matchedSup.paymentTerms;
      if (poItem.sourceType !== 'KTPL_PO' && !poItem.creditDaysMissing && !(Number(poItem.creditDays) >= 0) && matchedSup.creditDays !== null && matchedSup.creditDays !== undefined) {
        poItem.creditDays = Number(matchedSup.creditDays);
      }
    }
  }

  // Legacy FA_3_Supplier Invoices (read-only reference only)
  var legacyInvoices = [];
  try {
    var fa3 = (typeof readSheetData_ === 'function') ? readSheetData_('FA_3_Supplier Invoices') : null;
    if (fa3 && Array.isArray(fa3.rows)) {
      legacyInvoices = fa3.rows;
    }
  } catch (eFa3) {}

  // Moulds (enriched with Sales Project Tracker registered molds & linked Project Budgets)
  var moulds = [];
  var mouldSeenNorm = {};
  var salesMolds = [];
  var projectByMouldNorm = {};
  projects.forEach(function(p) {
    var mn = purchaseTrim_(p.mouldNumber).toLowerCase();
    if (mn && !projectByMouldNorm[mn]) projectByMouldNorm[mn] = p;
  });

  try {
    if (typeof loadSalesProjectTrackerRowsReadOnly_ === 'function') {
      var sptLoaded = loadSalesProjectTrackerRowsReadOnly_();
      var allEntriesForBudget = (typeof loadAllRawProjectEntries_ === 'function') ? loadAllRawProjectEntries_() : [];
      var opRatio = (typeof MOULD_OPERATIONAL_BUDGET_RATIO === 'number' && MOULD_OPERATIONAL_BUDGET_RATIO > 0) ? MOULD_OPERATIONAL_BUDGET_RATIO : 0.40;
      (sptLoaded && Array.isArray(sptLoaded.rows) ? sptLoaded.rows : []).forEach(function(sr) {
        if (!sr || (!sr.toolNumber && !sr.mouldNumber)) return;
        var toolNo = purchaseTrim_(sr.toolNumber || sr.mouldNumber);
        var mouldNo = purchaseTrim_(sr.mouldNumber || sr.toolNumber);
        var toolNorm = mouldNo.toLowerCase();
        var linkedProj = (sr.linkedProjectId && projectById[sr.linkedProjectId]) ? projectById[sr.linkedProjectId] : (projectByMouldNorm[toolNorm] || projectByMouldNorm[toolNo.toLowerCase()] || null);
        var fullAmt = linkedProj ? Number(linkedProj.fullBudget || 0) : (Number(sr.mouldCost) || 0);
        var opBudget = purchaseRound2_(fullAmt * opRatio);
        var committed = 0;
        if (linkedProj && typeof computeInternalProjectRecord_ === 'function') {
          var compRec = computeInternalProjectRecord_(linkedProj, allEntriesForBudget);
          committed = Number(compRec.poUtilized || 0);
        }
        var remOp = purchaseRound2_(Math.max(0, opBudget - committed));
        var utilPct = opBudget > 0 ? purchaseRound2_((committed / opBudget) * 100) : 0;
        salesMolds.push({
          trackerId: sr.trackerId || '',
          toolNumber: toolNo,
          mouldNo: mouldNo,
          customerName: purchaseTrim_(sr.customerName),
          projectName: purchaseTrim_(sr.projectName),
          projectId: linkedProj ? linkedProj.projectId : '',
          mouldStatus: sr.mouldStatus || '',
          currentStatus: sr.currentStatus || '',
          trialStatus: sr.trialStatus || 'Pending',
          operationalMilestone: sr.operationalMilestone || 'Advance Eligible',
          operationalBudget: opBudget,
          committedBudget: committed,
          remainingOperationalBudget: remOp,
          utilizationPct: utilPct,
          hardStopActive: Boolean(opBudget > 0 && utilPct >= (typeof MOULD_HARD_STOP_THRESHOLD === 'number' ? MOULD_HARD_STOP_THRESHOLD : 95))
        });
        if (!mouldSeenNorm[toolNorm]) {
          mouldSeenNorm[toolNorm] = true;
          moulds.push({
            mouldNo: toolNo,
            mouldName: purchaseTrim_(sr.projectName),
            customer: purchaseTrim_(sr.customerName),
            projectId: linkedProj ? linkedProj.projectId : '',
            source: 'SALES_TRACKER'
          });
        }
      });
      // Safety net: include any Sales-originated project budget in Projects_Master not already listed above
      Object.keys(projectByMouldNorm).forEach(function(mNormKey) {
        var projSrcRec = projectByMouldNorm[mNormKey];
        if (!projSrcRec || String(projSrcRec.sourceSheet || '') !== 'SMCR_6_Sales Project Tracker') return;
        var toolVal = purchaseTrim_(projSrcRec.mouldNumber);
        if (!toolVal) return;
        if (salesMolds.some(function(x) { return String(x.mouldNo || '').trim().toLowerCase() === mNormKey; })) return;
        var fullAmtP = Number(projSrcRec.fullBudget || 0);
        var opBudgetP = purchaseRound2_(fullAmtP * opRatio);
        var compP = (typeof computeInternalProjectRecord_ === 'function')
          ? computeInternalProjectRecord_(projSrcRec, allEntriesForBudget)
          : { poUtilized: 0 };
        var commP = Number(compP.poUtilized || 0);
        var remOpP = purchaseRound2_(Math.max(0, opBudgetP - commP));
        var utilP = opBudgetP > 0 ? purchaseRound2_((commP / opBudgetP) * 100) : 0;
        salesMolds.push({
          trackerId: projSrcRec.linkedTrackerId || '',
          toolNumber: toolVal,
          mouldNo: toolVal,
          customerName: purchaseTrim_(projSrcRec.customer),
          projectName: purchaseTrim_(projSrcRec.projectName),
          projectId: projSrcRec.projectId || '',
          mouldStatus: projSrcRec.status || 'Active',
          currentStatus: projSrcRec.status || 'Active',
          trialStatus: 'Pending',
          operationalMilestone: 'Advance Eligible',
          operationalBudget: opBudgetP,
          committedBudget: commP,
          remainingOperationalBudget: remOpP,
          utilizationPct: utilP,
          hardStopActive: Boolean(opBudgetP > 0 && utilP >= (typeof MOULD_HARD_STOP_THRESHOLD === 'number' ? MOULD_HARD_STOP_THRESHOLD : 95))
        });
      });
    }
  } catch (eSalesMld) {}

  try {
    if (typeof loadBaseMouldRecords_ === 'function') {
      (loadBaseMouldRecords_() || []).forEach(function(m) {
        var mn = String(m.mouldNo || '').trim();
        if (!mn || mouldSeenNorm[mn.toLowerCase()]) return;
        mouldSeenNorm[mn.toLowerCase()] = true;
        var linkedP = projectByMouldNorm[mn.toLowerCase()] || null;
        moulds.push({
          mouldNo: mn,
          mouldName: String(m.mouldName || ''),
          customer: String(m.customer || ''),
          projectId: linkedP ? linkedP.projectId : ''
        });
      });
    }
  } catch (eMld) {}
  try {
    if (typeof loadCustomPoMoulds_ === 'function') {
      (loadCustomPoMoulds_() || []).forEach(function(cm) {
        var cmn = purchaseTrim_(cm && cm.mouldNo);
        if (!cmn || mouldSeenNorm[cmn.toLowerCase()]) return;
        mouldSeenNorm[cmn.toLowerCase()] = true;
        var linkedPm = projectByMouldNorm[cmn.toLowerCase()] || null;
        moulds.push({
          mouldNo: cmn,
          mouldName: purchaseTrim_(cm.mouldName),
          customer: purchaseTrim_(cm.customer),
          projectId: linkedPm ? linkedPm.projectId : '',
          source: 'QUICK_CREATE'
        });
      });
    }
  } catch (eCustomMld) {}

  var customerSet = {};
  var customers = [];
  var addCust = function(c) {
    var s = purchaseTrim_(c);
    if (s && !customerSet[s.toLowerCase()]) { customerSet[s.toLowerCase()] = true; customers.push(s); }
  };
  projects.forEach(function(p) { addCust(p.customer); });
  moulds.forEach(function(m) { addCust(m.customer); });
  bills.forEach(function(b) { if (b) addCust(b.customerName); });
  customers.sort();

  var prById = {};
  prs.forEach(function(prItem) {
    if (prItem && prItem.prId) prById[prItem.prId] = prItem;
  });

  var bomInfo = loadBomReferenceItemsSafe_();
  var bomByKey = {};
  (bomInfo.items || []).forEach(function(bi) {
    if (bi && bi.stableKey) bomByKey[bi.stableKey] = bi;
  });
  for (var piBom = 0; piBom < poList.length; piBom++) {
    var poRecB = poList[piBom];
    if (!poRecB || poRecB.mouldNo || !Array.isArray(poRecB.lines)) continue;
    var bMoulds = [];
    for (var liB = 0; liB < poRecB.lines.length; liB++) {
      var lnB = poRecB.lines[liB];
      var mCand = purchaseTrim_(lnB && lnB.mouldNo);
      if (!mCand && lnB && lnB.bomStableKey && bomByKey[lnB.bomStableKey]) {
        mCand = purchaseTrim_(bomByKey[lnB.bomStableKey].mouldNo || bomByKey[lnB.bomStableKey].jobNumber);
      }
      if (mCand && bMoulds.indexOf(mCand) === -1) bMoulds.push(mCand);
    }
    if (bMoulds.length > 0) {
      poRecB.mouldNo = bMoulds.join(', ');
      if (!poRecB.projectId && projectByMouldQuick[bMoulds[0].toLowerCase()]) {
        poRecB.projectId = projectByMouldQuick[bMoulds[0].toLowerCase()].projectId;
        if (!poRecB.projectName) poRecB.projectName = projectByMouldQuick[bMoulds[0].toLowerCase()].projectName || '';
      }
    }
  }
  if (typeof loadAllPurchaseOrders_ === 'function' && typeof computeBomAllocationsFromOrders_ === 'function') {
    try {
      var poOrdersForBom = loadAllPurchaseOrders_();
      var bomAllocMap = computeBomAllocationsFromOrders_(poOrdersForBom, '');
      (bomInfo.items || []).forEach(function(bi) {
        if (!bi || !bi.stableKey) return;
        var alloc = bomAllocMap[bi.stableKey];
        bi.poAllocatedQty = alloc ? alloc.allocatedQty : 0;
        bi.poRemainingQty = Math.max(0, purchaseRound2_((Number(bi.quantity) || 0) - (bi.poAllocatedQty || 0)));
        bi.linkedPoNumbers = alloc ? alloc.poNumbers.slice() : [];
        if (alloc && alloc.lastUnitPrice > 0) {
          bi.lastUnitPrice = alloc.lastUnitPrice;
        }
      });
      var poPriceByBomKey = {};
      (poOrdersForBom || []).forEach(function(po) {
        if (!po || po.status === 'REJECTED' || po.status === 'CANCELLED') return;
        (po.lines || []).forEach(function(ln) {
          var bk = purchaseTrim_(ln && ln.bomStableKey);
          if (bk && Number(ln.unitPrice) > 0) {
            poPriceByBomKey[bk] = purchaseRound2_(Number(ln.unitPrice));
          }
        });
      });
      (bomInfo.items || []).forEach(function(bi) {
        if (!bi || !bi.stableKey) return;
        if (poPriceByBomKey[bi.stableKey] > 0) {
          bi.poLatestUnitPrice = poPriceByBomKey[bi.stableKey];
          if (!(Number(bi.unitRate) > 0)) bi.unitRate = bi.poLatestUnitPrice;
          if (!(Number(bi.extendedCost) > 0) && Number(bi.quantity) > 0) {
            bi.extendedCost = purchaseRound2_(bi.poLatestUnitPrice * Number(bi.quantity));
          }
        }
      });
    } catch (eBomAlloc) {}
  }

  return {
    poMap: poMap,
    poById: poById,
    unapprovedPortalPoByNorm: unapprovedPortalPoByNorm,
    unapprovedPortalPoById: unapprovedPortalPoById,
    missingGsnQrPortalPoByNorm: missingGsnQrPortalPoByNorm,
    missingGsnQrPortalPoById: missingGsnQrPortalPoById,
    poSources: poList,
    suppliers: suppliers,
    customers: customers,
    legacyInvoices: legacyInvoices,
    projects: projects,
    projectById: projectById,
    projectByMouldNorm: projectByMouldNorm,
    prById: prById,
    moulds: moulds,
    salesMolds: salesMolds,
    bomItems: bomInfo.items,
    bomByKey: bomByKey,
    bomApprovedEstimatedTotal: bomInfo.approvedEstimatedTotal
  };
}

function validateExplicitRecordLinks_(payload, catalogs, opts) {
  opts = opts || {};
  var projectId = purchaseTrim_(payload.projectId);
  var mouldNo = purchaseTrim_(payload.mouldNo);
  var bomStableKey = purchaseTrim_(payload.bomStableKey);

  if (projectId) {
    var hasProj = catalogs.projects.some(function(p) { return p.projectId === projectId; });
    if (!hasProj) {
      return errorResponse_('INVALID_PROJECT_LINK', 'Project ID "' + projectId + '" was not found in Projects_Master. Links must use an existing Project ID.');
    }
  }
  if (mouldNo && !opts.allowCustomMouldNo) {
    var mouldTokens = mouldNo.split(/[,/]+/).map(function(s) { return purchaseTrim_(s); }).filter(Boolean);
    var mouldNormSet = {};
    catalogs.moulds.forEach(function(m) {
      if (m && m.mouldNo) mouldNormSet[String(m.mouldNo).trim().toLowerCase()] = true;
    });
    if (Array.isArray(catalogs.salesMolds)) {
      catalogs.salesMolds.forEach(function(sm) {
        if (sm && (sm.mouldNo || sm.toolNumber)) {
          mouldNormSet[String(sm.mouldNo || sm.toolNumber).trim().toLowerCase()] = true;
        }
      });
    }
    var badToken = '';
    for (var mi = 0; mi < mouldTokens.length; mi++) {
      if (!mouldNormSet[mouldTokens[mi].toLowerCase()]) { badToken = mouldTokens[mi]; break; }
    }
    if (badToken) {
      return errorResponse_('INVALID_MOULD_LINK', 'Mould No. "' + badToken + '" was not found in recognized mould records.');
    }
  }
  if (bomStableKey) {
    var hasBom = catalogs.bomItems.some(function(b) { return b.stableKey === bomStableKey; });
    if (!hasBom) {
      return errorResponse_('INVALID_BOM_LINK', 'BOM Stable Key "' + bomStableKey + '" was not found in BOM Items.');
    }
  }
  return null;
}

// ─── 4. Bill Lifecycle Enrichment, Summary Metrics & Re-Sync Helpers ──────────

/**
 * Extracts Mould Number from an explicit bill value or confident linked sources
 * (PO -> PO Lines / BOM -> direct BOM item -> PR -> Project). Never guesses from unrelated fields.
 */
function extractConfidentBillMouldNo_(bill, catalogs) {
  if (!bill || typeof bill !== 'object') return '';
  var explicit = purchaseTrim_(bill.mouldNo);
  if (explicit) return explicit;
  catalogs = catalogs || {};
  var bomByKey = catalogs.bomByKey || {};
  var poById = catalogs.poById || {};
  var poMap = catalogs.poMap || {};
  var prById = catalogs.prById || {};
  var projectById = catalogs.projectById || {};

  var poMeta = (bill.poId && poById[bill.poId])
    ? poById[bill.poId]
    : (bill.poRef ? poMap[normalizePurchaseMatchKey_(bill.poRef)] : null);
  if (poMeta) {
    if (purchaseTrim_(poMeta.mouldNo)) return purchaseTrim_(poMeta.mouldNo);
    if (Array.isArray(poMeta.lines) && poMeta.lines.length > 0) {
      var poLineMoulds = [];
      for (var pli = 0; pli < poMeta.lines.length; pli++) {
        var pl = poMeta.lines[pli];
        var plM = purchaseTrim_(pl && pl.mouldNo);
        if (!plM && pl && pl.bomStableKey && bomByKey[pl.bomStableKey]) {
          plM = purchaseTrim_(bomByKey[pl.bomStableKey].mouldNo || bomByKey[pl.bomStableKey].jobNumber);
        }
        if (plM && poLineMoulds.indexOf(plM) === -1) poLineMoulds.push(plM);
      }
      if (poLineMoulds.length > 0) return poLineMoulds.join(', ');
    }
  }

  var bomKey = purchaseTrim_(bill.bomStableKey);
  if (bomKey && bomByKey[bomKey]) {
    var bomM = purchaseTrim_(bomByKey[bomKey].mouldNo || bomByKey[bomKey].jobNumber);
    if (bomM) return bomM;
  }

  if (Array.isArray(bill.lines) && bill.lines.length > 0) {
    var bLineMoulds = [];
    for (var bli = 0; bli < bill.lines.length; bli++) {
      var bl = bill.lines[bli];
      var blM = purchaseTrim_(bl && bl.mouldNo);
      if (!blM && bl && bl.bomStableKey && bomByKey[bl.bomStableKey]) {
        blM = purchaseTrim_(bomByKey[bl.bomStableKey].mouldNo || bomByKey[bl.bomStableKey].jobNumber);
      }
      if (blM && bLineMoulds.indexOf(blM) === -1) bLineMoulds.push(blM);
    }
    if (bLineMoulds.length > 0) return bLineMoulds.join(', ');
  }

  var prId = purchaseTrim_(bill.prId);
  if (prId && prById[prId] && purchaseTrim_(prById[prId].mouldNo)) {
    return purchaseTrim_(prById[prId].mouldNo);
  }

  var pid = purchaseTrim_(bill.projectId) || (poMeta ? purchaseTrim_(poMeta.projectId) : '');
  if (pid && projectById[pid] && purchaseTrim_(projectById[pid].mouldNumber)) {
    return purchaseTrim_(projectById[pid].mouldNumber);
  }

  return '';
}

/**
 * Safely backfills Mould_No on stored Purchase Bills only when a confident link
 * provides one and Mould_No is currently blank; existing records with no confident
 * source remain blank for review and populated Mould_No values are preserved.
 */
function backfillPurchaseBillsMouldNoForUser_(userProfile) {
  var authErr = enforcePurchaseFinanceAccess_(userProfile);
  if (authErr) return authErr;

  return withPurchaseBillScriptLock_(function() {
    var bills = loadAllPurchaseBills_();
    var prs = loadAllPurchaseRequests_();
    var catalogs = loadPurchaseReferenceCatalogs_(bills, prs);
    var backfilledCount = 0;
    var preservedCount = 0;
    var blankForReviewCount = 0;

    for (var i = 0; i < bills.length; i++) {
      var b = bills[i];
      if (!b) continue;
      if (purchaseTrim_(b.mouldNo)) {
        preservedCount++;
        continue;
      }
      var extracted = extractConfidentBillMouldNo_(b, catalogs);
      if (extracted) {
        b.mouldNo = extracted;
        var pRes = persistPurchaseBill_(b, bills);
        if (pRes && !pRes.ok) return pRes.error;
        backfilledCount++;
      } else {
        blankForReviewCount++;
      }
    }

    if (backfilledCount > 0) {
      appendPurchaseAuditEvent_(userProfile, 'BILL', 'MOULD_BACKFILL', 'MOULD_NO_BACKFILL',
        'BLANK', 'BACKFILLED', String(backfilledCount), '',
        'Backfilled Mould_No on ' + backfilledCount + ' existing bill(s); left ' + blankForReviewCount + ' blank for review.');
    }

    return {
      ok: true,
      data: {
        scannedCount: bills.length,
        backfilledCount: backfilledCount,
        preservedCount: preservedCount,
        blankForReviewCount: blankForReviewCount
      }
    };
  }, 'Purchase Bill mould backfill lock busy. Please retry.');
}

function enrichBillForView_(bill, poMap, policy, todayIso, projectById, projectByMouldNorm, catalogsOpt) {
  var clone = JSON.parse(JSON.stringify(bill));
  normalizeBillLifecycleFields_(clone);
  if (!purchaseTrim_(clone.mouldNo)) {
    var viewMould = extractConfidentBillMouldNo_(clone, catalogsOpt || { poMap: poMap, projectById: projectById });
    if (viewMould) clone.mouldNo = viewMould;
  }
  if (clone.projectId && projectById && projectById[clone.projectId]) {
    var linkedProjRec = projectById[clone.projectId];
    if (!clone.projectName) clone.projectName = linkedProjRec.projectName || '';
    if (!clone.mouldNo && linkedProjRec.mouldNumber) clone.mouldNo = linkedProjRec.mouldNumber;
    if (!clone.customerName && linkedProjRec.customer) clone.customerName = linkedProjRec.customer;
  }
  if (clone.mouldNo && projectByMouldNorm) {
    var mFirstNorm = purchaseTrim_(String(clone.mouldNo).split(',')[0]).toLowerCase();
    var projByM = mFirstNorm ? projectByMouldNorm[mFirstNorm] : null;
    if (projByM) {
      if (!clone.projectId && projByM.projectId) clone.projectId = projByM.projectId;
      if (!clone.projectName && projByM.projectName) clone.projectName = projByM.projectName;
      if (!clone.customerName && projByM.customer) clone.customerName = projByM.customer;
    }
  }
  var total = clone.totalAmount;
  var paid = clone.paidAmount;
  var balance = clone.balanceDue;

  var activeUnpaid = balance > 0 && isBillActiveForTotals_(clone) && clone.paymentStatus !== 'Paid';

  var computedDue = computeBillCreditDueDate_(clone, policy);
  if (computedDue.dueDate) {
    clone.dueDate = computedDue.dueDate;
    clone.dueDateSource = computedDue.source;
  } else if (clone.poCreditDaysMissing && !parsePurchaseDateIso_(clone.creditDueDate)) {
    clone.dueDateSource = computedDue.source || 'MISSING_BASIS';
  }
  clone.supplierBillStatus = computeSupplierBillStatus_(clone);

  var dueRef = clone.creditDueDate || clone.dueDate || '';
  var daysUntil = dueRef ? diffDaysIso_(todayIso, dueRef) : null;
  clone.daysUntilDue = daysUntil;
  clone.isOverdue = activeUnpaid && daysUntil !== null && daysUntil < 0;
  clone.isDueSoon = activeUnpaid && daysUntil !== null && daysUntil >= 0 && daysUntil <= (policy.dueSoonWindowDays || 7);
  clone.effectiveDueLabel = clone.isOverdue
    ? ('Overdue by ' + Math.abs(daysUntil) + 'd')
    : (daysUntil === 0 && activeUnpaid ? 'Due Today' : (daysUntil !== null && activeUnpaid ? ('Due in ' + daysUntil + 'd') : '—'));

  var sumBillLineQty = 0;
  var lineUoms = [];
  if (Array.isArray(clone.lines) && clone.lines.length > 0) {
    clone.lines.forEach(function(ln) {
      if (!ln) return;
      var qv = Number(ln.billedQty !== undefined ? ln.billedQty : ln.qty);
      if (isFinite(qv) && qv > 0) sumBillLineQty = purchaseRound2_(sumBillLineQty + qv);
      var uv = purchaseTrim_(ln.uom);
      if (uv && lineUoms.indexOf(uv) === -1) lineUoms.push(uv);
    });
  }
  var explicitBillQty = (clone.billedQty !== undefined && clone.billedQty !== null && String(clone.billedQty).trim() !== '' && isFinite(Number(clone.billedQty)))
    ? purchaseRound2_(Number(clone.billedQty))
    : ((clone.quantity !== undefined && clone.quantity !== null && String(clone.quantity).trim() !== '' && isFinite(Number(clone.quantity)))
        ? purchaseRound2_(Number(clone.quantity))
        : 0);
  clone.billedQty = sumBillLineQty > 0 ? sumBillLineQty : explicitBillQty;
  clone.billedUom = lineUoms.length === 1 ? lineUoms[0] : (purchaseTrim_(clone.billedUom) || (lineUoms.length > 1 ? 'Mixed' : ''));

  if (clone.poRef || clone.poId) {
    var poNorm = normalizePurchaseMatchKey_(clone.poRef);
    var poMeta = (poNorm && poMap[poNorm]) ||
      (clone.poId && catalogsOpt && catalogsOpt.poById && catalogsOpt.poById[clone.poId]) ||
      null;
    if (poMeta && !clone.poId && poMeta.poId) clone.poId = poMeta.poId;
    clone.poBilledToDate = poMeta ? poMeta.billedToDate : total;
    clone.poApprovedAmountLive = poMeta ? poMeta.poAmount : (Number(clone.poApprovedAmount) || 0);
    clone.poRemainingBalance = purchaseRound2_(clone.poApprovedAmountLive - clone.poBilledToDate);
    if (poMeta) {
      clone.poQuotationNo = poMeta.quotationNo || '';
      clone.poQuotationDate = poMeta.quotationDate || '';
      clone.poQuotationFileId = poMeta.quotationAttachmentFileId || '';
      clone.poQuotationName = poMeta.quotationAttachmentName || '';
      clone.poQuotationMimeType = poMeta.quotationAttachmentMimeType || '';
      clone.poStatus = poMeta.status || clone.poStatus || '';
      clone.poCreditDaysMissing = Boolean(poMeta.creditDaysMissing);
      clone.poCreditDays = poMeta.creditDaysMissing ? null : poMeta.creditDays;
      clone.poCreditDaysSource = 'KTPL_PO:' + (poMeta.poRef || clone.poRef);
      if (clone.poCreditDaysMissing) {
        clone.creditDays = null;
      } else {
        clone.creditPeriodDays = Number(poMeta.creditDays);
        clone.creditDays = Number(poMeta.creditDays);
        if (!clone.paymentTermLabel && poMeta.paymentTerms) clone.paymentTermLabel = poMeta.paymentTerms;
      }
      if ((!clone.poLines || !clone.poLines.length) && Array.isArray(poMeta.lines) && poMeta.lines.length) {
        clone.poLines = poMeta.lines;
      }
      var poTotQty = Number(poMeta.totalPoQty) || 0;
      var poUsedQty = Number(poMeta.totalBilledQty) || 0;
      var poRemQty = (poMeta.remainingPoQty !== undefined && poMeta.remainingPoQty !== null) ? Number(poMeta.remainingPoQty) : Math.max(0, purchaseRound2_(poTotQty - poUsedQty));
      if (poTotQty <= 0 && Array.isArray(clone.poLines) && clone.poLines.length > 0) {
        poTotQty = purchaseRound2_(clone.poLines.reduce(function(acc, pl) { return acc + (Number(pl && pl.poQty) || 0); }, 0));
        poUsedQty = purchaseRound2_(clone.poLines.reduce(function(acc, pl) { return acc + (Number(pl && pl.billedQty) || 0); }, 0));
        poRemQty = purchaseRound2_(clone.poLines.reduce(function(acc, pl) { return acc + (Number(pl && (pl.remainingQty !== undefined ? pl.remainingQty : pl.poQty)) || 0); }, 0));
      }
      clone.poTotalQty = poTotQty;
      clone.poBilledQtyTotal = poUsedQty;
      clone.poRemainingQty = Math.max(0, poRemQty);
      clone.poReceivedQty = poMeta.totalReceivedQty || 0;
      clone.poRemainingToReceiveQty = poMeta.remainingToReceiveQty !== undefined ? poMeta.remainingToReceiveQty : poTotQty;
      clone.poReceiptStatus = poMeta.receiptStatus || 'NOT_RECEIVED';
      clone.poGrns = Array.isArray(poMeta.grns) ? poMeta.grns : [];
      if (clone.poGrns.length > 0) {
        var matchedGrn = null;
        for (var pgi = 0; pgi < clone.poGrns.length; pgi++) {
          var candG = clone.poGrns[pgi];
          if (!candG) continue;
          if ((clone.grnId && candG.grnId === clone.grnId) ||
              (clone.grnNumber && normalizePurchaseMatchKey_(candG.grnNumber) === normalizePurchaseMatchKey_(clone.grnNumber))) {
            matchedGrn = candG;
            break;
          }
        }
        clone.linkedGrn = matchedGrn;
      } else {
        clone.linkedGrn = null;
      }
      if (!clone.billedUom && Array.isArray(clone.poLines) && clone.poLines.length === 1 && clone.poLines[0] && clone.poLines[0].uom) {
        clone.billedUom = purchaseTrim_(clone.poLines[0].uom);
      }
      if (!(clone.billedQty > 0) && Array.isArray(clone.poLines) && clone.poLines.length === 1 && Number(clone.poLines[0].unitPrice) > 0 && Number(clone.baseAmount) > 0) {
        clone.billedQty = purchaseRound2_(Number(clone.baseAmount) / Number(clone.poLines[0].unitPrice));
      }
    }
  } else {
    clone.poBilledToDate = 0;
    clone.poApprovedAmountLive = 0;
    clone.poRemainingBalance = 0;
    clone.poTotalQty = 0;
    clone.poBilledQtyTotal = 0;
    clone.poRemainingQty = 0;
    clone.poQuotationNo = '';
    clone.poQuotationDate = '';
    clone.poQuotationFileId = '';
    clone.poQuotationName = '';
    clone.poQuotationMimeType = '';
  }

  if (clone.billMode === 'PO_BACKED' || clone.poRef) {
    var hasPoQuot = Boolean(clone.poQuotationFileId && clone.poQuotationName);
    clone.quotationSource = 'PO';
    clone.effectivePoIdForQuotation = clone.poId || '';
    clone.quotationName = hasPoQuot ? clone.poQuotationName : '';
    clone.quotationMimeType = hasPoQuot ? (clone.poQuotationMimeType || '') : '';
    clone.hasQuotation = hasPoQuot;
  } else {
    var hasNonPoQuot = Boolean(clone.quotationFileId || clone.quotationUrl);
    clone.quotationSource = 'BILL';
    clone.effectivePoIdForQuotation = '';
    clone.hasQuotation = hasNonPoQuot;
    if (hasNonPoQuot && !clone.quotationName) {
      clone.quotationName = 'Supplier Quotation';
    }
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
  clone.prStatusNote = purchaseTrim_(clone.prStatusNote) || (clone.prId ? ('LINKED:' + clone.prId) : 'PR_NOT_LINKED_CONFIRMATION_NEEDED');
  clone.poStatusNote = purchaseTrim_(clone.poStatusNote);
  var refreshedDue = computeBillCreditDueDate_(clone, policy);
  if (refreshedDue.dueDate) {
    clone.dueDate = refreshedDue.dueDate;
    clone.dueDateSource = refreshedDue.source;
  } else if (clone.poCreditDaysMissing && !parsePurchaseDateIso_(clone.creditDueDate || clone.dueDate)) {
    clone.dueDateSource = refreshedDue.source || 'MISSING_BASIS';
  }
  var effRefreshedDue = parsePurchaseDateIso_(clone.creditDueDate || clone.dueDate);
  clone.dueDateBasisMissing = Boolean(!effRefreshedDue && (clone.poCreditDaysMissing || clone.poCreditDays > 0));
  if (clone.dueDateBasisMissing && !(clone.creditDueDate || clone.dueDate)) {
    clone.effectiveDueLabel = 'Missing Basis';
  } else {
    var daysUntilRef = effRefreshedDue ? diffDaysIso_(todayIso, effRefreshedDue) : null;
    clone.daysUntilDue = daysUntilRef;
    clone.isOverdue = activeUnpaid && daysUntilRef !== null && daysUntilRef < 0;
    clone.isDueSoon = activeUnpaid && daysUntilRef !== null && daysUntilRef >= 0 && daysUntilRef <= (policy.dueSoonWindowDays || 7);
    clone.effectiveDueLabel = clone.isOverdue
      ? ('Overdue by ' + Math.abs(daysUntilRef) + 'd')
      : (daysUntilRef === 0 && activeUnpaid ? 'Due Today' : (daysUntilRef !== null && activeUnpaid ? ('Due in ' + daysUntilRef + 'd') : '—'));
  }
  clone.reviewStatus = purchaseTrim_(clone.reviewStatus) || 'VERIFIED';
  clone.uncertainFields = Array.isArray(clone.uncertainFields) ? clone.uncertainFields : [];
  clone.lines = Array.isArray(clone.lines) ? clone.lines : [];
  clone.supportingDocs = Array.isArray(clone.supportingDocs) ? clone.supportingDocs : [];
  clone.poLines = Array.isArray(clone.poLines) ? clone.poLines : [];
  clone.sourceFileName = purchaseTrim_(clone.sourceFileName);
  clone.sourcePageCount = Number(clone.sourcePageCount) || 0;
  clone.sourcePageRefs = purchaseTrim_(clone.sourcePageRefs);
  clone.hasOpenOcrUncertainty = clone.uncertainFields.some(function(u) { return u && !u.reviewed; });
  // Auto-heal legacy bills previously flagged solely because Finance Received Date was optional
  if (clone.reviewStatus === 'OCR_REVIEW_REQUIRED' &&
      clone.poStatusNote === 'DUE_DATE_BASIS_MISSING_REVIEW_REQUIRED' &&
      !clone.hasOpenOcrUncertainty &&
      !clone.dueDateBasisMissing) {
    clone.reviewStatus = clone.varianceApproved ? 'PO_VARIANCE_APPROVED' : 'VERIFIED';
    clone.poStatusNote = '';
  }
  clone.approvalBlocker = clone.isDemoRecord
    ? { blocked: true, code: 'DEMO_ISOLATED', message: 'Demo Sample PDF fixture is isolated and cannot be approved.' }
    : billHasUnresolvedReviewBlockers_(clone, poMap);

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
    prAwaitingReviewCount: 0,
    prReturnedCount: 0,
    prTotalEstimatedAmount: 0,
    billsDocReviewCount: 0,
    billsPendingApprovalCount: 0,
    billsPendingPlantHeadCount: 0,
    billsPendingDirectorCount: 0,
    billsApprovedClearedCount: 0,
    billsReturnedOrHoldCount: 0,
    billsRejectedOrReversedCount: 0,
    financeQueueTotalCount: 0,
    poCommittedTotalAmount: 0,
    bomApprovedEstimatedTotal: catalogs.bomApprovedEstimatedTotal || 0,
    byDepartment: {},
    porterCycleDays: policy.porterCycleDays,
    dueSoonWindowDays: policy.dueSoonWindowDays
  };

  for (var i = 0; i < enrichedBills.length; i++) {
    var b = enrichedBills[i];
    var appStatus = getEffectiveBillApprovalStatus_(b);
    if (appStatus === 'REJECTED' || appStatus === 'Rejected' || appStatus === 'Cancelled' || appStatus === 'Reversed' || b.recordState === 'REVERSED') {
      sum.billsRejectedOrReversedCount++;
      continue;
    }
    if (appStatus === 'RETURNED_FOR_CORRECTION' || appStatus === 'Returned for Correction' || appStatus === 'On Hold') {
      sum.billsReturnedOrHoldCount++;
    } else if (appStatus === 'PURCHASE_REVIEW' || appStatus === 'Document Review') {
      sum.billsDocReviewCount++;
    } else if (appStatus === 'PLANT_HEAD_REVIEW' || appStatus === 'Pending Plant Head Approval') {
      sum.billsPendingPlantHeadCount++;
    } else if (appStatus === 'FINANCE_FINAL_REVIEW' || appStatus === 'Pending Finance Approval' || appStatus === 'Pending Directors Approval') {
      sum.billsPendingApprovalCount++;
    } else if (appStatus === 'CLEARED' || appStatus === 'Approved / Cleared') {
      sum.billsApprovedClearedCount++;
    }

    sum.totalBillsCount++;
    sum.totalBilledAmount = purchaseRound2_(sum.totalBilledAmount + b.totalAmount);
    sum.reverseChargeTaxTotal = purchaseRound2_(sum.reverseChargeTaxTotal + (Number(b.reverseChargeTaxAmount) || 0));
    if (appStatus === 'PURCHASE_REVIEW' || appStatus === 'Document Review' ||
        (b.reviewStatus && b.reviewStatus !== 'VERIFIED' && b.reviewStatus !== 'REVIEWED_CORRECTED' && b.reviewStatus !== 'PO_VARIANCE_APPROVED')) {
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
      sum.prAwaitingReviewCount++;
    } else if (pr.status === 'Returned for Correction') {
      sum.prReturnedCount++;
    }
    sum.prTotalEstimatedAmount = purchaseRound2_(sum.prTotalEstimatedAmount + (Number(pr.estimatedTotal) || 0));
  }

  sum.financeQueueTotalCount = sum.prAwaitingReviewCount + sum.billsDocReviewCount +
    sum.billsPendingApprovalCount + sum.billsPendingPlantHeadCount + sum.billsPendingDirectorCount;

  for (var poIdx = 0; poIdx < catalogs.poSources.length; poIdx++) {
    if (catalogs.poSources[poIdx].sourceType === 'PROJECTS_MASTER') continue;
    sum.poCommittedTotalAmount = purchaseRound2_(sum.poCommittedTotalAmount + (Number(catalogs.poSources[poIdx].poAmount) || 0));
  }

  return sum;
}

// ─── 5. Read APIs (Strictly Zero Writes, Zero Emails, Zero Alerts) ──────────

function getPurchaseBillsWorkspaceData_(userProfile, syncOpts) {
  syncOpts = syncOpts || {};
  var authErr = enforcePurchaseBillsDeskAccess_(userProfile);
  if (authErr) return authErr;

  var isPurchaseReviewer = canPurchaseReviewPurchaseBill_(userProfile);
  var isFinanceView = canAccessPurchaseFinance_(userProfile);
  var isFinanceApprover = canApprovePurchaseBillFinalFinance_(userProfile);
  var isPlantHead = canApprovePurchaseBillPlantHead_(userProfile);
  var isDirector = canApprovePurchaseBillDirector_(userProfile);
  var isStageReviewer = isFinanceView || isPlantHead || isDirector;
  var deskDept = isStageReviewer ? '' : getPurchaseDeskDepartmentScope_(userProfile);
  if (!isStageReviewer && !deskDept) {
    return errorResponse_('FORBIDDEN', 'Purchase Desk account requires an assigned department scope.');
  }

  var pbWbRef = (typeof getWorkbookRefVersion_ === 'function') ? getWorkbookRefVersion_(typeof getMouldWorkbookId_ === 'function' ? getMouldWorkbookId_() : '') : '0';
  var scopeKey = isStageReviewer ? (isFinanceView ? 'FIN' : 'REV') : ('DESK:' + deskDept + (isPurchaseReviewer ? ':PRV' : ''));
  var pbSyncTok = (typeof getCompositeSyncToken_ === 'function')
    ? (getCompositeSyncToken_(['PB', 'PR', 'PO', 'BOM', 'PROJ', 'SPT', 'CAT_PB']) + ':' + scopeKey + ':' + pbWbRef)
    : '';
  var catTok = (typeof getCompositeSyncToken_ === 'function')
    ? getCompositeSyncToken_(['CAT_PB', 'BOM', 'SPT'])
    : '';
  var poTok = (typeof getPortalSyncToken_ === 'function') ? String(getPortalSyncToken_('PO')) : '';
  if (!syncOpts.forceRefresh && syncOpts.syncToken && pbSyncTok && String(syncOpts.syncToken) === String(pbSyncTok)) {
    return {
      ok: true,
      notModified: true,
      syncToken: pbSyncTok,
      catalogToken: catTok,
      poToken: poTok,
      serverTime: new Date().toISOString()
    };
  }

  var policy = getPurchasePolicyConfig_();
  var todayIso = purchaseTodayIso_();
  var rawBills = loadAllPurchaseBills_();
  var rawPrs = loadAllPurchaseRequests_();
  var payments = loadAllPurchasePayments_();
  var auditLog = loadAllPurchaseAuditLog_();
  var catalogs = loadPurchaseReferenceCatalogs_(rawBills, rawPrs);

  var enrichedBills = rawBills.map(function(b) {
    return enrichBillForView_(b, catalogs.poMap, policy, todayIso, catalogs.projectById, catalogs.projectByMouldNorm, catalogs);
  });

  var allBillsForView = isStageReviewer
    ? enrichedBills.map(sanitizePurchaseAttachmentFieldsForClient_)
    : [];
  var scopedBills = isStageReviewer
    ? allBillsForView
    : enrichedBills
        .filter(function(b) {
          if (!b) return false;
          if (b.department === deskDept) return true;
          if (isPurchaseReviewer) {
            var st = getEffectiveBillApprovalStatus_(b);
            if (st === 'PURCHASE_REVIEW') return true;
            if (st === 'RETURNED_FOR_CORRECTION' && (!b.returnedToStage || b.returnedToStage === 'PURCHASE_REVIEW')) return true;
          }
          return false;
        })
        .map(sanitizePurchaseBillForDeskUser_);
  var scopedPrs = isStageReviewer
    ? rawPrs.map(sanitizePurchaseAttachmentFieldsForClient_)
    : rawPrs
        .filter(function(pr) { return pr && pr.department === deskDept; })
        .map(function(pr) { return sanitizePrForDepartmentUser_(pr, []); });
  var scopedPayments = isFinanceView ? payments : [];
  var scopedAuditLog = isStageReviewer ? auditLog.slice(0, 300) : [];

  var summary = buildPurchaseDashboardSummary_(scopedBills, scopedPrs, scopedPayments, catalogs, policy);
  if (!isFinanceView && summary) {
    summary.bomApprovedEstimatedTotal = 0;
    summary.paidTotalAmount = 0;
    summary.unpaidAmount = 0;
    summary.paidBillsCount = 0;
    summary.unpaidBillsCount = 0;
    summary.overPoVarianceCount = 0;
    summary.varianceTotalAmount = 0;
  }
  var demoSamples = (typeof loadPurchaseDemoSamplesReadOnly_ === 'function')
    ? loadPurchaseDemoSamplesReadOnly_(policy, todayIso, catalogs)
    : { banner: 'DEMO / NOT POSTED / PENDING REVIEW', bills: [], requests: [], poSources: [], auditLog: [], summary: { totalBillsCount: 0, awaitingReviewCount: 0, reverseChargeTaxTotal: 0, totalBilledAmount: 0 } };
  if (demoSamples) {
    if (!isStageReviewer) {
      var deskDemoBills = (demoSamples.bills || [])
        .filter(function(db) { return db && db.department === deskDept; })
        .map(sanitizePurchaseBillForDeskUser_);
      var deskDemoPrs = (demoSamples.requests || [])
        .filter(function(dp) { return dp && dp.department === deskDept; })
        .map(function(dp) { return sanitizePrForDepartmentUser_(dp, []); });
      demoSamples = {
        banner: demoSamples.banner,
        bills: deskDemoBills,
        requests: deskDemoPrs,
        poSources: [],
        auditLog: [],
        summary: buildPurchaseDashboardSummary_(deskDemoBills, deskDemoPrs, [], catalogs, policy)
      };
      if (demoSamples.summary) {
        demoSamples.summary.bomApprovedEstimatedTotal = 0;
        demoSamples.summary.paidTotalAmount = 0;
        demoSamples.summary.unpaidAmount = 0;
        demoSamples.summary.paidBillsCount = 0;
        demoSamples.summary.unpaidBillsCount = 0;
      }
    } else {
      demoSamples = {
        banner: demoSamples.banner,
        bills: (demoSamples.bills || []).map(sanitizePurchaseAttachmentFieldsForClient_),
        requests: (demoSamples.requests || []).map(sanitizePurchaseAttachmentFieldsForClient_),
        poSources: demoSamples.poSources || [],
        auditLog: demoSamples.auditLog || [],
        summary: demoSamples.summary
      };
    }
  }

  var safePoSources = isFinanceView
    ? catalogs.poSources
    : (catalogs.poSources || []).map(function(po) {
        return {
          poId: po.poId || '',
          poRef: po.poRef,
          poNumber: po.poNumber || po.poRef,
          poDate: po.poDate || '',
          sourceType: po.sourceType,
          status: po.status || '',
          label: po.label,
          description: po.description || '',
          supplierId: po.supplierId || '',
          supplierName: po.supplier || po.supplierName || '',
          supplierLegalName: po.supplierLegalName || po.supplier || '',
          supplierAddress: po.supplierAddress || '',
          supplierGstin: po.supplierGstin || '',
          department: po.department || '',
          category: po.category || '',
          currency: po.currency || 'INR',
          prId: po.prId || '',
          projectId: po.projectId || '',
          projectName: po.projectName || '',
          customerName: po.customerName || '',
          mouldNo: po.mouldNo || '',
          paymentTerms: po.paymentTerms || '',
          creditDays: po.creditDaysMissing ? null : po.creditDays,
          creditDaysMissing: Boolean(po.creditDaysMissing),
          quotationNo: po.quotationNo || '',
          quotationDate: po.quotationDate || '',
          quotationAttachmentFileId: po.quotationAttachmentFileId || '',
          quotationAttachmentName: po.quotationAttachmentName || '',
          quotationAttachmentMimeType: po.quotationAttachmentMimeType || '',
          hasQuotationAttachment: Boolean(po.quotationAttachmentFileId && po.quotationAttachmentName),
          totalPoQty: po.totalPoQty || 0,
          totalBilledQty: po.totalBilledQty || 0,
          remainingPoQty: po.remainingPoQty !== undefined ? po.remainingPoQty : (po.totalPoQty || 0),
          totalReceivedQty: po.totalReceivedQty || 0,
          remainingToReceiveQty: po.remainingToReceiveQty !== undefined ? po.remainingToReceiveQty : (po.totalPoQty || 0),
          receiptStatus: po.receiptStatus || 'NOT_RECEIVED',
          grns: Array.isArray(po.grns) ? po.grns : [],
          priorBills: Array.isArray(po.priorBills) ? po.priorBills.map(function(pb) {
            return {
              billId: pb.billId,
              billNumber: pb.billNumber,
              billDate: pb.billDate || '',
              billedQty: pb.billedQty || 0,
              approvalStatus: pb.approvalStatus || ''
            };
          }) : [],
          lines: Array.isArray(po.lines) ? po.lines.map(function(l) {
            return {
              poLineId: l.poLineId,
              mouldNo: l.mouldNo,
              bomStableKey: l.bomStableKey || '',
              description: l.description,
              uom: l.uom,
              poQty: l.poQty,
              billedQty: l.billedQty,
              remainingQty: l.remainingQty
            };
          }) : [],
          isAmountRedactedForDesk: true
        };
      });

  var safeSuppliers = (catalogs.suppliers || []).map(function(sup) {
    return sanitizePurchaseAttachmentFieldsForClient_(sup);
  });
  var srvNowIso = new Date().toISOString();
  var permsObj = {
    isPurchaseReviewer: isPurchaseReviewer,
    isFinanceApprover: isFinanceApprover,
    isFinanceView: isFinanceView,
    isPlantHead: isPlantHead,
    isDirector: isDirector,
    isPurchaseDesk: !isStageReviewer && Boolean(userProfile && userProfile.isPurchaseDesk),
    departmentScope: deskDept || 'ALL',
    canPurchaseReviewBills: isPurchaseReviewer,
    canVerifyFinanceBills: isFinanceApprover,
    canApproveFinanceFinalBills: isFinanceApprover,
    canApprovePlantHeadBills: isPlantHead,
    canApproveDirectorBills: isDirector,
    canRecordBillPayments: isFinanceView,
    canApproveOrPayBills: isStageReviewer || isPurchaseReviewer,
    canManagePolicy: isFinanceView
  };
  var policyOut = isFinanceView ? policy : { defaultCurrency: policy.defaultCurrency, connectBillsToThresholdAlerts: false };
  var govNote = 'BOM Estimated Cost, PR Estimates, PO Commitments, Supplier Bills, and Actual Payments are tracked as separate measures with zero double-counting. Opening this page triggers no writes, emails, or budget threshold alerts.';

  if (!syncOpts.forceRefresh && syncOpts.sinceUpdatedAt && syncOpts.catalogToken && catTok && String(syncOpts.catalogToken) === String(catTok) && (!syncOpts.poToken || String(syncOpts.poToken) === String(poTok))) {
    var sinceStr = String(syncOpts.sinceUpdatedAt);
    return {
      ok: true,
      incremental: true,
      syncToken: pbSyncTok,
      catalogToken: catTok,
      poToken: poTok,
      serverTime: srvNowIso,
      data: {
        permissions: permsObj,
        bills: scopedBills.filter(function(b) { return b && String(b.updatedAt || b.createdAt || '') >= sinceStr; }),
        billIds: scopedBills.map(function(b) { return b.billId; }),
        requests: scopedPrs.filter(function(pr) { return pr && String(pr.updatedAt || pr.createdAt || '') >= sinceStr; }),
        requestIds: scopedPrs.map(function(r) { return r.prId; }),
        payments: scopedPayments.filter(function(p) { return p && String(p.recordedAt || p.paymentDate || '') >= sinceStr; }),
        auditLog: scopedAuditLog.filter(function(ev) { return ev && String(ev.timestamp || '') >= sinceStr; }),
        summary: summary,
        policy: policyOut,
        financialGovernanceNote: govNote
      }
    };
  }

  return {
    ok: true,
    syncToken: pbSyncTok,
    catalogToken: catTok,
    poToken: poTok,
    serverTime: srvNowIso,
    data: {
      permissions: permsObj,
      bills: scopedBills,
      requests: scopedPrs,
      payments: scopedPayments,
      auditLog: scopedAuditLog,
      summary: summary,
      demoSamples: demoSamples,
      policy: isFinanceView ? policy : { defaultCurrency: policy.defaultCurrency, connectBillsToThresholdAlerts: false },
      catalogs: {
        poSources: safePoSources,
        suppliers: safeSuppliers,
        customers: catalogs.customers,
        projects: catalogs.projects,
        moulds: catalogs.moulds,
        salesMolds: catalogs.salesMolds || [],
        bomItems: isFinanceView
          ? catalogs.bomItems
          : (catalogs.bomItems || []).map(function(bi) {
              return {
                stableKey: bi.stableKey,
                batchId: bi.batchId || '',
                projectName: bi.projectName || '',
                partNumber: bi.partNumber || '',
                jobNumber: bi.jobNumber || '',
                mouldNo: bi.mouldNo || '',
                section: bi.section || '',
                itemNo: bi.itemNo || '',
                description: bi.description || '',
                finishedSize: bi.finishedSize || '',
                quantity: bi.quantity || 0,
                uom: bi.uom || "No's",
                material: bi.material || '',
                remarks: bi.remarks || '',
                uploadedBy: bi.uploadedBy || '',
                extendedCost: 0,
                approvalStatus: bi.approvalStatus || '',
                poAllocatedQty: bi.poAllocatedQty || 0,
                poRemainingQty: bi.poRemainingQty !== undefined ? bi.poRemainingQty : (bi.quantity || 0),
                linkedPoNumbers: bi.linkedPoNumbers || []
              };
            }),
        legacyInvoicesCount: isFinanceApprover ? catalogs.legacyInvoices.length : 0,
        departments: Object.keys(DIVISIONS)
          .filter(function(k) { return isStageReviewer || k === deskDept; })
          .map(function(k) {
            return { key: k, label: DIVISIONS[k].label, code: DIVISIONS[k].code };
          })
      },
      financialGovernanceNote: govNote
    }
  };
}

function getPurchaseBillAutoFillAmountsForUser_(userProfile, payload) {
  var authErr = enforcePurchaseBillsDeskAccess_(userProfile);
  if (authErr) return authErr;

  var isFinanceApprover = canAccessPurchaseFinance_(userProfile);
  var isPlantHead = canApprovePurchaseBillPlantHead_(userProfile);
  var isDirector = canApprovePurchaseBillDirector_(userProfile);
  var isStageReviewer = isFinanceApprover || isPlantHead || isDirector;
  var deskDept = isStageReviewer ? '' : getPurchaseDeskDepartmentScope_(userProfile);
  if (!isStageReviewer && !deskDept) {
    return errorResponse_('FORBIDDEN', 'Purchase Desk account requires an assigned department scope.');
  }

  payload = payload || {};
  var rawBills = loadAllPurchaseBills_();
  var rawPrs = loadAllPurchaseRequests_();
  var catalogs = loadPurchaseReferenceCatalogs_(rawBills, rawPrs);

  var reqSource = purchaseTrim_(payload.source).toUpperCase();
  var reqPoId = purchaseTrim_(payload.poId);
  var reqPoRef = purchaseTrim_(payload.poRef);
  var reqPrId = purchaseTrim_(payload.prId);
  var reqEditBillId = purchaseTrim_(payload.billId);
  var reqMouldNo = purchaseTrim_(payload.mouldNo);
  var reqBomKey = purchaseTrim_(payload.bomStableKey);

  if (reqSource === 'BOM' || (!reqPoId && !reqPoRef && !reqPrId && (payload.mouldNo !== undefined || reqBomKey))) {
    var reqMouldTokens = reqMouldNo.split(/[,/]+/).map(function(s) { return s.trim().toLowerCase(); }).filter(Boolean);
    var reqMouldSet = {};
    reqMouldTokens.forEach(function(t) { reqMouldSet[t] = true; });
    var allBom = Array.isArray(catalogs.bomItems) ? catalogs.bomItems : [];
    var matchedBom = allBom.filter(function(bi) {
      if (!bi) return false;
      if (reqBomKey && bi.stableKey === reqBomKey) return true;
      if (reqMouldTokens.length > 0) {
        var bm = purchaseTrim_(bi.mouldNo || bi.jobNumber).toLowerCase();
        return Boolean(bm && reqMouldSet[bm]);
      }
      return true;
    });
    var canViewBomRates = canAccessPurchaseFinance_(userProfile) ||
      (typeof isAuthorizedRateEditor_ === 'function' && isAuthorizedRateEditor_(userProfile));
    var mappedBom = matchedBom.slice(0, 250).map(function(bi) {
      var q = Number(bi.quantity) || 0;
      var ext = Number(bi.extendedCost) || 0;
      var ur = Number(bi.unitRate) || 0;
      if (!(ur > 0) && ext > 0 && q > 0) ur = purchaseRound2_(ext / q);
      if (!(ur > 0) && Number(bi.poLatestUnitPrice) > 0) ur = purchaseRound2_(Number(bi.poLatestUnitPrice));
      if (!(ext > 0) && ur > 0 && q > 0) ext = purchaseRound2_(ur * q);
      return {
        stableKey: bi.stableKey,
        projectName: bi.projectName || '',
        partNumber: bi.partNumber || '',
        jobNumber: bi.jobNumber || '',
        mouldNo: bi.mouldNo || bi.jobNumber || '',
        section: bi.section || '',
        itemNo: bi.itemNo || '',
        description: bi.description || '',
        finishedSize: bi.finishedSize || '',
        material: bi.material || '',
        uom: bi.uom || "No's",
        quantity: q,
        poAllocatedQty: Number(bi.poAllocatedQty) || 0,
        poRemainingQty: bi.poRemainingQty !== undefined ? Number(bi.poRemainingQty) : q,
        linkedPoNumbers: Array.isArray(bi.linkedPoNumbers) ? bi.linkedPoNumbers : [],
        unitRate: canViewBomRates ? ur : null,
        extendedCost: canViewBomRates ? ext : null,
        poLatestUnitPrice: canViewBomRates ? (Number(bi.poLatestUnitPrice) || 0) : null,
        ratesRedacted: !canViewBomRates,
        approvalStatus: bi.approvalStatus || ''
      };
    });
    return {
      ok: true,
      data: {
        source: 'BOM',
        mouldNo: reqMouldNo,
        items: mappedBom
      }
    };
  }

  if (reqPoId || reqPoRef) {
    var po = (reqPoId && catalogs.poById && catalogs.poById[reqPoId]) || null;
    if (!po && reqPoRef) {
      var poNorm = normalizePurchaseMatchKey_(reqPoRef);
      po = (catalogs.poMap && catalogs.poMap[poNorm]) || null;
    }
    if (!po) {
      return errorResponse_('PO_NOT_FOUND', 'Purchase Order was not found.');
    }
    if (!isStageReviewer && po.department && deskDept && po.department !== deskDept) {
      if (typeof emitRbacDeniedEvent_ === 'function') {
        emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', userProfile, 'PURCHASE_ORDER_AUTOFILL', po.poId || reqPoRef,
          'Blocked cross-department PO auto-fill access from ' + deskDept + ' to ' + po.department + '.', 'WARN');
      }
      return errorResponse_('FORBIDDEN', 'You can only auto-fill Purchase Orders belonging to your assigned department (' + deskDept + ').');
    }

    var activeBillsExclEdit = rawBills.filter(function(b) {
      return b && b.billId !== reqEditBillId && isBillActiveForTotals_(b) &&
        ((po.poId && b.poId === po.poId) || normalizePurchaseMatchKey_(b.poRef) === normalizePurchaseMatchKey_(po.poRef));
    });

    var isBaseCompare = po.sourceType === 'KTPL_PO' || po.sourceType === 'SCPS_3' || po.sourceType === 'PR_PO';
    var billedToDate = reqEditBillId
      ? purchaseRound2_(activeBillsExclEdit.reduce(function(acc, b) {
          return acc + (isBaseCompare ? (Number(b.baseAmount) || 0) : (Number(b.totalAmount) || 0));
        }, 0))
      : purchaseRound2_(Number(po.billedToDate) || 0);
    var poApprovedAmount = purchaseRound2_(Number(po.poAmount) || 0);
    var remainingPoBalance = purchaseRound2_(Math.max(0, poApprovedAmount - billedToDate));

    var lineStats = {};
    if (reqEditBillId && po.sourceType === 'KTPL_PO' && typeof getPoLineBilledStatsMap_ === 'function') {
      var autoFillPriorBills = splitPoBillsChronologicallyForEdit_(rawBills, po, reqEditBillId).prior;
      lineStats = getPoLineBilledStatsMap_(po, autoFillPriorBills);
    }

    var outLines = (Array.isArray(po.lines) ? po.lines : []).map(function(l) {
      var poQty = Number(l.poQty) || 0;
      var unitPrice = purchaseRound2_(Number(l.unitPrice) || 0);
      var lineAmount = purchaseRound2_(Number(l.lineAmount) || (poQty * unitPrice));
      var st = reqEditBillId && lineStats[l.poLineId] ? lineStats[l.poLineId] : null;
      var lBilledQty = st ? Number(st.billedQty) || 0 : (Number(l.billedQty) || 0);
      var lBilledAmt = st ? Number(st.billedAmount) || 0 : (Number(l.billedAmount) || 0);
      var lRemQty = Math.max(0, purchaseRound2_(poQty - lBilledQty));
      var lRemAmt = Math.max(0, purchaseRound2_(lineAmount - lBilledAmt));
      return {
        poLineId: l.poLineId || '',
        mouldNo: l.mouldNo || '',
        bomStableKey: l.bomStableKey || '',
        description: l.description || '',
        uom: l.uom || '',
        poQty: poQty,
        unitPrice: unitPrice,
        lineAmount: lineAmount,
        billedQty: lBilledQty,
        remainingQty: lRemQty,
        billedAmount: lBilledAmt,
        remainingAmount: lRemAmt
      };
    });

    var lineRemSum = purchaseRound2_(outLines.reduce(function(acc, l) {
      return acc + (l.remainingQty > 0 && l.unitPrice > 0 ? purchaseRound2_(l.remainingQty * l.unitPrice) : 0);
    }, 0));
    var suggestedBaseAmount = remainingPoBalance > 0
      ? remainingPoBalance
      : (lineRemSum > 0 ? lineRemSum : (billedToDate > 0 ? 0 : poApprovedAmount));

    return {
      ok: true,
      data: {
        source: 'PO',
        poId: po.poId || '',
        poRef: po.poRef || '',
        status: po.status || '',
        mouldNo: po.mouldNo || '',
        projectId: po.projectId || '',
        projectName: po.projectName || '',
        customerName: po.customerName || '',
        updatedAt: po.updatedAt || '',
        currency: po.currency || 'INR',
        poApprovedAmount: poApprovedAmount,
        billedToDate: billedToDate,
        remainingPoBalance: remainingPoBalance,
        suggestedBaseAmount: suggestedBaseAmount,
        priorBills: Array.isArray(po.priorBills) ? po.priorBills.map(function(pb) {
          if (isFinanceApprover || isStageReviewer) return pb;
          return {
            billId: pb.billId,
            billNumber: pb.billNumber,
            billDate: pb.billDate || '',
            billedQty: pb.billedQty || 0,
            approvalStatus: pb.approvalStatus || ''
          };
        }) : [],
        lines: outLines
      }
    };
  }

  if (reqPrId) {
    var matchedPr = null;
    for (var pri = 0; pri < rawPrs.length; pri++) {
      if (rawPrs[pri] && rawPrs[pri].prId === reqPrId) {
        matchedPr = rawPrs[pri];
        break;
      }
    }
    if (!matchedPr) {
      return errorResponse_('NOT_FOUND', 'Purchase Request "' + reqPrId + '" was not found.');
    }
    if (!isStageReviewer && matchedPr.department !== deskDept) {
      return errorResponse_('FORBIDDEN', 'Purchase Desk users can only auto-fill PRs for their own department.');
    }
    var prSug = Number(matchedPr.estimatedTotal) || 0;
    if (!(prSug > 0) && Array.isArray(matchedPr.items)) {
      prSug = matchedPr.items.reduce(function(acc, it) {
        return acc + ((Number(it && it.quantity) || 0) * (Number(it && it.estimatedUnitPrice) || 0));
      }, 0);
    }
    if (!(prSug > 0)) {
      prSug = (Number(matchedPr.quantity) || 0) * (Number(matchedPr.estimatedUnitPrice) || 0);
    }
    return {
      ok: true,
      data: {
        source: 'PR',
        prId: matchedPr.prId,
        currency: matchedPr.currency || 'INR',
        suggestedBaseAmount: purchaseRound2_(Math.max(0, prSug))
      }
    };
  }

  return errorResponse_('INVALID_INPUT', 'Provide poId, poRef, prId, or mouldNo/BOM key to auto-fill amounts.');
}

function sanitizePrForDepartmentUser_(pr, auditLog) {
  var history = [];
  if (Array.isArray(auditLog)) {
    for (var i = 0; i < auditLog.length; i++) {
      var ev = auditLog[i];
      if (ev && ev.entityType === 'PR' && ev.entityId === pr.prId) {
        history.push({
          timestamp: ev.timestamp,
          action: ev.action,
          fromStatus: ev.fromStatus,
          toStatus: ev.toStatus,
          actorEmail: ev.actorEmail,
          actorRole: ev.actorRole,
          details: ev.details
        });
      }
    }
  }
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
    items: Array.isArray(pr.items) ? pr.items : [],
    itemCount: Array.isArray(pr.items) ? pr.items.length : (pr.itemTitle ? 1 : 0),
    totalQuantity: pr.totalQuantity !== undefined ? pr.totalQuantity : pr.quantity,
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
    attachmentFileId: pr.attachmentFileId || extractDriveFileIdFromRef_('', pr.attachmentUrl) || '',
    attachmentUrl: '',
    attachmentName: pr.attachmentName || '',
    hasAttachment: Boolean(pr.attachmentFileId || pr.attachmentUrl),
    requesterRole: pr.requesterRole || '',
    submittedAt: pr.submittedAt || '',
    financeReviewer: pr.financeReviewer || '',
    financeReviewerName: pr.financeReviewerName || '',
    financeReviewerRole: pr.financeReviewerRole || '',
    financeReviewedAt: pr.financeReviewedAt || '',
    financeReviewNotes: pr.financeReviewNotes || '',
    returnNote: pr.returnNote || '',
    returnedBy: pr.returnedBy || '',
    returnedByName: pr.returnedByName || '',
    returnedRole: pr.returnedRole || '',
    returnedAt: pr.returnedAt || '',
    rejectionReason: pr.rejectionReason || '',
    rejectedBy: pr.rejectedBy || '',
    rejectedByName: pr.rejectedByName || '',
    rejectedRole: pr.rejectedRole || '',
    rejectedAt: pr.rejectedAt || '',
    approvedBy: pr.approvedBy || '',
    approvedByName: pr.approvedByName || '',
    approvedRole: pr.approvedRole || '',
    approvedAt: pr.approvedAt || '',
    approvalHistory: Array.isArray(pr.approvalHistory) ? pr.approvalHistory : [],
    createdBy: pr.createdBy || '',
    createdAt: pr.createdAt || '',
    updatedAt: pr.updatedAt || '',
    formNo: pr.formNo || 'DIN/F/PRD/02',
    revNo: pr.revNo || '00',
    issueNo: pr.issueNo || '00',
    effectiveDate: pr.effectiveDate || '2023-07-01',
    regNo: pr.regNo || '',
    prDate: pr.prDate || '',
    proposedSupplier: pr.proposedSupplier || '',
    purposeMode: pr.purposeMode || (pr.mouldNo ? 'MOULD' : 'GENERAL'),
    quotationNo: pr.quotationNo || '',
    discountPct: Number(pr.discountPct) || 0,
    discountAmount: Number(pr.discountAmount) || 0,
    subtotalBeforeDiscount: Number(pr.subtotalBeforeDiscount !== undefined ? pr.subtotalBeforeDiscount : pr.estimatedTotal) || 0,
    bomComponentKeys: Array.isArray(pr.bomComponentKeys) ? pr.bomComponentKeys : [],
    statusHistory: history
  };
}

function getDepartmentPurchaseRequestsData_(userProfile, requestedDept, syncOpts) {
  syncOpts = syncOpts || {};
  var authErr = (typeof enforcePurchaseRequestsAccess_ === 'function') ? enforcePurchaseRequestsAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  var isFinance = canAccessPurchaseFinance_(userProfile);
  var reqDeptPreview = validatePurchaseDepartmentKey_(requestedDept);
  var userDeptPreview = isFinance ? '' : validatePurchaseDepartmentKey_(userProfile.division);
  if (!isFinance && !userDeptPreview) {
    return errorResponse_('FORBIDDEN', 'Your account has no authorized department for Purchase Requests.');
  }
  if (!isFinance && reqDeptPreview && reqDeptPreview !== userDeptPreview) {
    return errorResponse_('FORBIDDEN', 'You can only view or submit Purchase Requests for your own department (' + userDeptPreview + ').');
  }
  var prSyncTok = (typeof getCompositeSyncToken_ === 'function')
    ? (getCompositeSyncToken_(['PR', 'PO', 'BOM', 'PROJ', 'SPT', 'CAT_PO']) + ':' + (isFinance ? ('FIN:' + (reqDeptPreview || 'ALL')) : ('DEPT:' + userDeptPreview)))
    : '';
  if (!syncOpts.forceRefresh && syncOpts.syncToken && prSyncTok && String(syncOpts.syncToken) === String(prSyncTok)) {
    return {
      ok: true,
      notModified: true,
      syncToken: prSyncTok,
      serverTime: new Date().toISOString()
    };
  }
  var allPrs = loadAllPurchaseRequests_();
  var auditLog = loadAllPurchaseAuditLog_();

  if (isFinance) {
    var deptFilter = reqDeptPreview;
    var filteredFin = deptFilter ? allPrs.filter(function(r) { return r.department === deptFilter; }) : allPrs;
    var catsFin = loadPurchaseReferenceCatalogs_([], allPrs);
    return {
      ok: true,
      syncToken: prSyncTok,
      serverTime: new Date().toISOString(),
      data: {
        isFinance: true,
        department: deptFilter || 'ALL',
        requests: filteredFin.map(sanitizePurchaseAttachmentFieldsForClient_),
        auditLog: auditLog.filter(function(ev) { return ev && ev.entityType === 'PR'; }).slice(0, 150),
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
    return errorResponse_('FORBIDDEN', 'Your account has no authorized department for Purchase Requests.');
  }
  if (requestedDept && validatePurchaseDepartmentKey_(requestedDept) && validatePurchaseDepartmentKey_(requestedDept) !== userDept) {
    return errorResponse_('FORBIDDEN', 'You can only view or submit Purchase Requests for your own department (' + userDept + ').');
  }

  var ownPrs = allPrs
    .filter(function(pr) { return pr.department === userDept; })
    .map(function(pr) { return sanitizePrForDepartmentUser_(pr, auditLog); });

  var projectsSafe = [];
  var mouldsSafe = [];
  try {
    if (typeof loadAllRawProjects_ === 'function') {
      projectsSafe = (loadAllRawProjects_() || []).map(function(p) {
        return { projectId: String(p.projectId), projectName: String(p.projectName || p.projectId) };
      });
    }
    if (typeof loadBaseMouldRecords_ === 'function') {
      mouldsSafe = (loadBaseMouldRecords_() || []).map(function(m) {
        return { mouldNo: String(m.mouldNo), mouldName: String(m.mouldName || '') };
      });
    }
  } catch (eRef) {}

  return {
    ok: true,
    syncToken: prSyncTok,
    serverTime: new Date().toISOString(),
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
    if (!isBillActiveForTotals_(b)) continue;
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
  if (!prId) return { ok: true, skipped: true };
  var prIdx = -1;
  for (var i = 0; i < allPrs.length; i++) {
    if (allPrs[i].prId === prId) { prIdx = i; break; }
  }
  if (prIdx === -1) return { ok: true, skipped: true };

  var pr = JSON.parse(JSON.stringify(allPrs[prIdx]));
  var activeLinked = allBills.filter(function(b) {
    return b.prId === prId && isBillActiveForTotals_(b);
  });

  pr.linkedBillIds = activeLinked.map(function(b) { return b.billId; });
  pr.billedAmountTotal = purchaseRound2_(activeLinked.reduce(function(acc, b) { return acc + (Number(b.totalAmount) || 0); }, 0));
  pr.paidAmountTotal = purchaseRound2_(activeLinked.reduce(function(acc, b) { return acc + (Number(b.paidAmount) || 0); }, 0));

  var oldStatus = pr.status;
  if (activeLinked.length > 0 && pr.status === 'Ordered') {
    pr.status = 'Bill Received';
  } else if (activeLinked.length === 0 && (pr.status === 'Bill Received' || pr.status === 'Partially Paid') && pr.linkedPoRef) {
    pr.status = 'Ordered';
  }
  if (activeLinked.length > 0 && (pr.status === 'Bill Received' || pr.status === 'Partially Paid')) {
    var allPaid = activeLinked.every(function(b) { return getEffectiveBillPaymentStatus_(b) === 'Paid' && b.balanceDue <= 0; });
    if (allPaid && pr.paidAmountTotal > 0) {
      pr.status = 'Paid';
    } else if (pr.paidAmountTotal > 0) {
      pr.status = 'Partially Paid';
    }
  }
  pr.updatedBy = actor ? actor.email : pr.updatedBy;
  pr.updatedAt = purchaseNowIso_();

  var prRes = persistPurchaseRequest_(pr, allPrs);
  if (oldStatus !== pr.status && (!prRes || prRes.ok !== false)) {
    appendPurchaseAuditEvent_(actor, 'PR', pr.prId, 'PR_BILL_PAYMENT_SYNC', oldStatus, pr.status,
      pr.billedAmountTotal, pr.linkedBillIds.join(','), 'Synchronized PR status from linked Purchase Bill/Payment.');
  }
  return prRes || { ok: true };
}

function savePurchaseBillForUser_(userProfile, payload) {
  var authErr = enforcePurchaseBillsDeskAccess_(userProfile);
  if (authErr) return authErr;

  var isFinanceApprover = canAccessPurchaseFinance_(userProfile);
  var deskDept = isFinanceApprover ? '' : getPurchaseDeskDepartmentScope_(userProfile);
  if (!isFinanceApprover && !deskDept) {
    return errorResponse_('FORBIDDEN', 'Purchase Desk account requires an assigned department scope.');
  }
  payload = payload || {};
  var actorEmailLower = purchaseTrim_(userProfile && userProfile.email).toLowerCase();
  if (payload.approvedBy || payload.approvedAt || payload.rejectedBy || payload.rejectedAt ||
      payload.returnedBy || payload.returnedAt || payload.heldBy || payload.heldAt ||
      payload.returnedFromStage || payload.returnedToStage ||
      payload.docReviewCompletedBy || payload.docReviewCompletedAt ||
      payload.purchaseReviewedBy || payload.purchaseReviewedAt ||
      payload.financeVerifiedBy || payload.financeVerifiedAt ||
      payload.financeFinalApprovedBy || payload.financeFinalApprovedAt || payload.financeFinalAction ||
      payload.plantHeadApprovedBy || payload.plantHeadApprovedAt ||
      payload.directorAuthorizedBy || payload.directorAuthorizedAt ||
      payload.varianceApprovedBy || payload.supersedesBillId || payload.reversedById ||
      (payload.paidAmount !== undefined && payload.paidAmount !== '' && Number(payload.paidAmount) !== 0) ||
      payload.settlementStatus === 'SETTLED' || payload.settlementStatus === 'PARTIALLY_SETTLED' ||
      payload.recordState === 'LOCKED_APPROVED' || payload.recordState === 'LOCKED_PAID' || payload.recordState === 'REVERSED' ||
      (payload.createdBy && purchaseTrim_(payload.createdBy).toLowerCase() !== actorEmailLower && !purchaseTrim_(payload.billId)) ||
      (payload.enteredBy && purchaseTrim_(payload.enteredBy).toLowerCase() !== actorEmailLower && !purchaseTrim_(payload.billId))) {
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'RBAC',
        eventType: 'TAMPERING_REJECTED',
        severity: 'HIGH',
        outcome: 'DENIED',
        actor: (userProfile && userProfile.email) || '',
        actorKnown: Boolean(userProfile && userProfile.email),
        actorRole: (userProfile && userProfile.role) || '',
        division: (userProfile && userProfile.division) || '',
        targetEntity: 'PURCHASE_BILL_PAYLOAD',
        resourceId: purchaseTrim_(payload.billId) || 'NEW',
        summary: 'Blocked protected financial/approval/creator field tampering in bill save payload.'
      });
    }
    return errorResponse_('PAYLOAD_TAMPERING_DETECTED', 'Approval, settlement, audit, and locked lifecycle fields cannot be supplied or spoofed by the client.');
  }
  if (!isFinanceApprover && (Boolean(payload.varianceApproved) || purchaseTrim_(payload.reviewStatus) === 'PO_VARIANCE_APPROVED')) {
    return errorResponse_('FORBIDDEN', 'Only Finance or Executive approvers can approve PO variances.');
  }
  var rawEditId = purchaseTrim_(payload.billId);
  if (!rawEditId && Boolean(payload.varianceApproved)) {
    return errorResponse_('SELF_APPROVAL_FORBIDDEN', 'A bill creator cannot self-approve a PO variance on bill creation.');
  }
  if (Boolean(payload.isDemoRecord) || (rawEditId && rawEditId.indexOf('DEMO-') === 0)) {
    return errorResponse_('DEMO_ISOLATED', 'Demo Sample PDF fixtures cannot be posted or modified as live Purchase Bills.');
  }

  return withPurchaseBillScriptLock_(function() {
    var bills = loadAllPurchaseBills_();
    var prs = loadAllPurchaseRequests_();
    var catalogs = loadPurchaseReferenceCatalogs_(bills, prs);
    var policy = getPurchasePolicyConfig_();

    var editBillId = rawEditId;
    var existingBill = null;
    if (editBillId) {
      for (var ei = 0; ei < bills.length; ei++) {
        if (bills[ei].billId === editBillId) { existingBill = bills[ei]; break; }
      }
      if (!existingBill) {
        return errorResponse_('NOT_FOUND', 'Purchase Bill "' + editBillId + '" was not found.');
      }
      var existingApp = getEffectiveBillApprovalStatus_(existingBill);
      var isReturnedToPurchase = (existingApp === 'RETURNED_FOR_CORRECTION' && (!existingBill.returnedToStage || existingBill.returnedToStage === 'PURCHASE_REVIEW') && canPurchaseReviewPurchaseBill_(userProfile));
      if (!isFinanceApprover && !isReturnedToPurchase) {
        if (existingBill.department !== deskDept) {
          return errorResponse_('FORBIDDEN', 'Purchase Desk users can only edit bills for their own department (' + deskDept + ').');
        }
        var billOwner = purchaseTrim_(existingBill.createdBy || existingBill.enteredBy).toLowerCase();
        var billActor = purchaseTrim_(userProfile.email).toLowerCase();
        if (billOwner && billActor && billOwner !== billActor) {
          return errorResponse_('FORBIDDEN', 'Purchase Desk users can only modify unapproved bills that they created.');
        }
      }
      if (Boolean(payload.varianceApproved)) {
        var varSelfErr = enforcePurchaseSelfApprovalCheck_(userProfile, [existingBill.createdBy, existingBill.enteredBy], 'Purchase Bill PO variance');
        if (varSelfErr) return varSelfErr;
      }
      var existingPay = getEffectiveBillPaymentStatus_(existingBill);
      if (existingBill.recordState === 'LOCKED_APPROVED' || existingBill.recordState === 'LOCKED_PAID' ||
          existingBill.recordState === 'REVERSED' || existingApp === 'CLEARED' || existingApp === 'Approved / Cleared' ||
          existingApp === 'Reversed' || existingApp === 'REJECTED' || existingApp === 'Rejected' ||
          existingApp === 'Cancelled' ||
          existingPay === 'Partially Paid' || existingPay === 'Paid' || existingPay === 'Reversed') {
        return errorResponse_('RECORD_LOCKED_CORRECTION_REQUIRED',
          'Cleared, Paid, Rejected, Cancelled, or Reversed bills are protected from silent edits. Use the auditable Reversal / Correction workflow.');
      }
      if (existingApp === 'PLANT_HEAD_REVIEW' || existingApp === 'FINANCE_FINAL_REVIEW') {
        return errorResponse_('INVALID_STATE',
          'Purchase Bills in "' + existingApp + '" cannot be edited directly. Return for correction first.');
      }
      var expectedBillUpdatedAt = purchaseTrim_(payload.expectedUpdatedAt);
      if (expectedBillUpdatedAt && existingBill.updatedAt && String(existingBill.updatedAt) !== expectedBillUpdatedAt) {
        return errorResponse_('CONCURRENT_MODIFICATION', 'Purchase Bill "' + editBillId + '" was updated by another user. Please refresh and retry.');
      }
    }

    var billMode = purchaseTrim_(payload.billMode).toUpperCase();
    if (PURCHASE_CONSTANTS.BILL_MODES.indexOf(billMode) === -1) {
      return errorResponse_('INVALID_INPUT', 'Bill mode must be PO_BACKED or NON_PO.');
    }

    var reqPoIdPre = purchaseTrim_(payload.poId);
    var reqPoRefPre = purchaseTrim_(payload.poRef);
    var reqPoNormPre = reqPoRefPre ? normalizePurchaseMatchKey_(reqPoRefPre) : '';
    var unapprovedPre = (billMode === 'PO_BACKED')
      ? ((reqPoIdPre && catalogs.unapprovedPortalPoById && catalogs.unapprovedPortalPoById[reqPoIdPre]) ||
         (reqPoNormPre && catalogs.unapprovedPortalPoByNorm && catalogs.unapprovedPortalPoByNorm[reqPoNormPre]) || null)
      : null;
    if (unapprovedPre) {
      return errorResponse_('PO_NOT_APPROVED',
        'Purchase Order "' + (unapprovedPre.poNumber || unapprovedPre.poId) + '" has status "' +
        unapprovedPre.status + '" and cannot be billed until approved and issued.');
    }
    var missingGsnQrPre = (billMode === 'PO_BACKED')
      ? ((reqPoIdPre && catalogs.missingGsnQrPortalPoById && catalogs.missingGsnQrPortalPoById[reqPoIdPre]) ||
         (reqPoNormPre && catalogs.missingGsnQrPortalPoByNorm && catalogs.missingGsnQrPortalPoByNorm[reqPoNormPre]) || null)
      : null;
    if (missingGsnQrPre && !(existingBill && isBillLinkedToKtplPo_(existingBill, missingGsnQrPre))) {
      return errorResponse_('PO_GSN_OR_QR_REQUIRED',
        'Purchase Order "' + (missingGsnQrPre.poNumber || missingGsnQrPre.poId) + '" is missing a valid GSN or QR verification record. Authorize and run GSN/QR backfill in Purchase Orders before linking a Purchase Bill.');
    }
    var isPreservingLegacyPoRef = Boolean(
      billMode === 'PO_BACKED' &&
      existingBill &&
      existingBill.billMode === 'PO_BACKED' &&
      existingBill.poSourceType &&
      existingBill.poSourceType !== 'KTPL_PO' &&
      !reqPoIdPre &&
      reqPoNormPre &&
      reqPoNormPre === normalizePurchaseMatchKey_(existingBill.poRef)
    );
    var linkedKtplPo = (billMode === 'PO_BACKED' && !isPreservingLegacyPoRef)
      ? ((reqPoIdPre && catalogs.poById && catalogs.poById[reqPoIdPre]) ||
         (reqPoNormPre && catalogs.poMap && catalogs.poMap[reqPoNormPre]) || null)
      : null;
    if (linkedKtplPo && linkedKtplPo.sourceType !== 'KTPL_PO') {
      linkedKtplPo = null;
    }
    if (billMode === 'PO_BACKED' && !isPreservingLegacyPoRef) {
      if (!reqPoIdPre && !reqPoRefPre) {
        return errorResponse_('PO_REQUIRED', 'PO-backed bills require a real Purchase Order selected from Purchase Orders.');
      }
      if (!linkedKtplPo) {
        if ((reqPoRefPre && catalogs.projectById && catalogs.projectById[reqPoRefPre]) || /^PRJ-/i.test(reqPoRefPre)) {
          return errorResponse_('INVALID_PO_LINK',
            'Reference "' + reqPoRefPre + '" is a Project Cost Control project ID, not a Purchase Order. Select a valid Issued/Approved Purchase Order.');
        }
        if (reqPoRefPre && ((catalogs.bomByKey && catalogs.bomByKey[reqPoRefPre]) || /^DEMO-/i.test(reqPoRefPre))) {
          return errorResponse_('INVALID_PO_LINK',
            'Reference "' + reqPoRefPre + '" is not a valid Purchase Order in Purchase Orders.');
        }
        return errorResponse_('PO_NOT_FOUND',
          'Purchase Order "' + (reqPoRefPre || reqPoIdPre) + '" was not found among Approved/Issued Purchase Orders. Select a real PO from the Purchase Orders module.');
      }
    }
    if (linkedKtplPo) {
      if (linkedKtplPo.status === 'CLOSED' &&
          !(existingBill && isBillLinkedToKtplPo_(existingBill, linkedKtplPo)) &&
          !purchaseTrim_(payload.excessQtyRemarks)) {
        return errorResponse_('PO_CLOSED',
          'Purchase Order "' + linkedKtplPo.poRef + '" is Closed (fully billed across existing bills) and cannot accept new Purchase Bills without documented Excess Quantity Remarks.');
      }
      var expPoUpdatedAt = purchaseTrim_(payload.expectedPoUpdatedAt);
      if (expPoUpdatedAt && linkedKtplPo.updatedAt && String(linkedKtplPo.updatedAt) !== expPoUpdatedAt) {
        return errorResponse_('CONCURRENT_MODIFICATION',
          'Purchase Order "' + linkedKtplPo.poRef + '" remaining balance was updated by another user. Refresh PO balances and retry.');
      }
      var suppliedNameCheck = purchaseTrim_(payload.supplierName);
      if (suppliedNameCheck) {
        var normSupCheck = normalizePurchaseMatchKey_(suppliedNameCheck);
        var normKtplName = normalizePurchaseMatchKey_(linkedKtplPo.supplier);
        var normKtplLegal = normalizePurchaseMatchKey_(linkedKtplPo.supplierLegalName);
        if (normSupCheck !== normKtplName && normSupCheck !== normKtplLegal) {
          return errorResponse_('SUPPLIER_PO_MISMATCH',
            'Supplier "' + suppliedNameCheck + '" does not match PO "' + linkedKtplPo.poRef + '" supplier "' + linkedKtplPo.supplier + '".');
        }
      }
      var suppliedSupIdCheck = purchaseTrim_(payload.supplierId);
      if (suppliedSupIdCheck && linkedKtplPo.supplierId && suppliedSupIdCheck !== linkedKtplPo.supplierId) {
        return errorResponse_('SUPPLIER_PO_MISMATCH',
          'Supplier ID "' + suppliedSupIdCheck + '" does not match PO "' + linkedKtplPo.poRef + '" supplier "' + linkedKtplPo.supplier + '".');
      }
    }

    var category = purchaseTrim_(payload.category).toUpperCase() || (billMode === 'NON_PO' ? 'PORTER_DELIVERY' : (linkedKtplPo && linkedKtplPo.mouldNo ? 'MOULD_PURCHASE' : 'STEEL_RAW_MATERIAL'));
    if (PURCHASE_CONSTANTS.BILL_CATEGORIES.indexOf(category) === -1) {
      return errorResponse_('INVALID_INPUT', 'Invalid bill category "' + category + '".');
    }

    var department = validatePurchaseDepartmentKey_(payload.department || (linkedKtplPo ? linkedKtplPo.department : ''));
    if (!department) {
      return errorResponse_('INVALID_INPUT', 'Valid department is required.');
    }
    if (!isFinanceApprover && department !== deskDept) {
      return errorResponse_('FORBIDDEN', 'Purchase Desk users can only record or edit bills for their own department (' + deskDept + ').');
    }

    var supplierName = linkedKtplPo ? linkedKtplPo.supplier : purchaseTrim_(payload.supplierName);
    if (!supplierName) {
      return errorResponse_('INVALID_INPUT', 'Supplier / service provider name is required.');
    }

    var billNumber = purchaseTrim_(payload.billNumber);
    if (!billNumber) {
      return errorResponse_('INVALID_INPUT', 'Supplier bill / invoice number is required.');
    }
    if (typeof validateFreeTextFields_ === 'function') {
      var billTxtErr = validateFreeTextFields_([
        [supplierName, 'Supplier name', 200, false],
        [billNumber, 'Bill number', 80, false],
        [payload.customerName, 'Customer name', 200, false],
        [payload.poRef, 'PO reference', 80, false],
        [payload.mouldNo, 'Mould number', 60, false],
        [payload.grnNumber, 'GRN Number', 80, false],
        [payload.supplierAddress, 'Supplier Address', 600, true],
        [payload.creditSettlementRef, 'Credit settlement reference', 120, false],
        [payload.creditTransferBankRef, 'Credit transfer bank reference', 120, false],
        [payload.nonPoReason, 'Non-PO reason', 500, true],
        [payload.varianceReason, 'Variance reason', 500, true],
        [payload.excessQtyRemarks, 'Excess quantity remarks', 600, true],
        [payload.notes, 'Bill notes', 1000, true]
      ]);
      if (billTxtErr) return billTxtErr;
    }

    var rawSupplierDate = purchaseTrim_(payload.supplierDate);
    var supplierDate = parsePurchaseDateIso_(rawSupplierDate);
    if (rawSupplierDate && !supplierDate) {
      return errorResponse_('INVALID_INPUT', 'Supplier Date must be a valid date in YYYY-MM-DD format.');
    }
    var purchaseDate = parsePurchaseDateIso_(payload.purchaseDate);
    var invoiceReceivedDate = parsePurchaseDateIso_(payload.invoiceReceivedDate || payload.financeDate);
    var financeDate = parsePurchaseDateIso_(payload.financeDate || payload.invoiceReceivedDate);
    var billDate = parsePurchaseDateIso_(payload.billDate) || purchaseDate || invoiceReceivedDate;
    if (!billDate) {
      return errorResponse_('INVALID_INPUT', 'At least one valid Bill Date (Purchase Date or Invoice Received Date in YYYY-MM-DD) is required.');
    }

    var customerName = purchaseTrim_(payload.customerName);
    var matchedCatalogSup = null;
    if (!linkedKtplPo && supplierName && catalogs && Array.isArray(catalogs.suppliers)) {
      var normBillSup = normalizePurchaseMatchKey_(supplierName);
      for (var msi = 0; msi < catalogs.suppliers.length; msi++) {
        if (normalizePurchaseMatchKey_(catalogs.suppliers[msi].supplierName) === normBillSup) {
          matchedCatalogSup = catalogs.suppliers[msi];
          break;
        }
      }
    }
    var supplierGstNumber = (linkedKtplPo && linkedKtplPo.supplierGstin)
      ? linkedKtplPo.supplierGstin
      : (purchaseTrim_(payload.supplierGstNumber).toUpperCase() || (matchedCatalogSup ? purchaseTrim_(matchedCatalogSup.supplierGstin).toUpperCase() : ''));
    var supplierAddress = (linkedKtplPo && linkedKtplPo.supplierAddress)
      ? linkedKtplPo.supplierAddress
      : (purchaseTrim_(payload.supplierAddress) || (matchedCatalogSup ? purchaseTrim_(matchedCatalogSup.registeredAddress) : ''));
    var paymentTermLabelInput = (linkedKtplPo && linkedKtplPo.paymentTerms)
      ? linkedKtplPo.paymentTerms
      : (purchaseTrim_(payload.paymentTermLabel) || (matchedCatalogSup ? purchaseTrim_(matchedCatalogSup.paymentTerms) : ''));
    var poCreditDaysMissing = Boolean(linkedKtplPo && linkedKtplPo.creditDaysMissing);
    var poCreditDays = (linkedKtplPo && !poCreditDaysMissing && linkedKtplPo.creditDays !== null && linkedKtplPo.creditDays !== undefined)
      ? Number(linkedKtplPo.creditDays)
      : null;
    var poCreditDaysSource = linkedKtplPo ? ('KTPL_PO:' + (linkedKtplPo.poRef || linkedKtplPo.poId)) : '';
    var reqBillCreditInput = (payload.creditDays !== undefined && payload.creditDays !== null && String(payload.creditDays).trim() !== '')
      ? payload.creditDays
      : payload.creditPeriodDays;
    var hasExplicitNonPoCreditInput = (reqBillCreditInput !== undefined && reqBillCreditInput !== null && String(reqBillCreditInput).trim() !== '');
    if (!linkedKtplPo && hasExplicitNonPoCreditInput) {
      var trimmedBillCd = String(reqBillCreditInput).trim();
      if (!/^\d+$/.test(trimmedBillCd) || Number(trimmedBillCd) < 0 || Number(trimmedBillCd) > 3650) {
        return errorResponse_('INVALID_INPUT', 'Credit Days must be a non-negative whole number between 0 and 3650.');
      }
    }
    var creditPeriodDays = linkedKtplPo
      ? (poCreditDays !== null ? poCreditDays : 0)
      : parsePurchaseCreditPeriodDays_(reqBillCreditInput, paymentTermLabelInput, (matchedCatalogSup && matchedCatalogSup.creditDays) ? matchedCatalogSup.creditDays : 0);
    var billCreditDaysConfigured = linkedKtplPo
      ? !poCreditDaysMissing
      : (hasExplicitNonPoCreditInput || creditPeriodDays > 0 || Boolean(matchedCatalogSup && matchedCatalogSup.creditDaysConfigured !== false && matchedCatalogSup.creditDays !== null && matchedCatalogSup.creditDays !== undefined));
    var buyerDepartment = (linkedKtplPo && linkedKtplPo.department)
      ? linkedKtplPo.department
      : (validatePurchaseDepartmentKey_(payload.buyerDepartment) || department);
    var grnNumber = purchaseTrim_(payload.grnNumber);
    var grnId = purchaseTrim_(payload.grnId);
    if ((grnId || grnNumber) && typeof loadAllPurchaseGrns_ === 'function') {
      var allGrnsSave = loadAllPurchaseGrns_();
      for (var gsi = 0; gsi < allGrnsSave.length; gsi++) {
        var gsRec = allGrnsSave[gsi];
        if (!gsRec) continue;
        var matchById = grnId && gsRec.grnId === grnId;
        var matchByNum = !grnId && grnNumber && normalizePurchaseMatchKey_(gsRec.grnNumber) === normalizePurchaseMatchKey_(grnNumber);
        if (matchById || matchByNum) {
          if (linkedKtplPo && gsRec.poId && linkedKtplPo.poId && gsRec.poId !== linkedKtplPo.poId) {
            return errorResponse_('GRN_PO_MISMATCH',
              'GRN "' + (gsRec.grnNumber || gsRec.grnId) + '" belongs to PO "' + gsRec.poNumber + '", not "' + linkedKtplPo.poRef + '".');
          }
          grnId = gsRec.grnId;
          grnNumber = gsRec.grnNumber || grnNumber;
          break;
        }
      }
    }

    var currency = purchaseTrim_(payload.currency).toUpperCase() || policy.defaultCurrency || 'INR';
    if (PURCHASE_CONSTANTS.CURRENCIES.indexOf(currency) === -1) {
      return errorResponse_('INVALID_INPUT', 'Unsupported currency "' + currency + '".');
    }

    var rawBase = Number(payload.baseAmount);
    var rawTax = (payload.taxAmount !== undefined && payload.taxAmount !== '' && payload.taxAmount !== null)
      ? Number(payload.taxAmount) : 0;
    if (payload.baseAmount === undefined || payload.baseAmount === null || String(payload.baseAmount).trim() === '' || !isFinite(rawBase) || rawBase <= 0 || rawBase > 1e12) {
      return errorResponse_('INVALID_INPUT', 'Bill base amount must be a finite positive number (<= 1e12).');
    }
    if (!isFinite(rawTax) || rawTax < 0 || rawTax > 1e12) {
      return errorResponse_('INVALID_INPUT', 'Tax amount must be a finite non-negative number (<= 1e12).');
    }
    var baseAmount = purchaseRound2_(rawBase);
    var taxAmount = purchaseRound2_(rawTax);
    var totalAmount = purchaseRound2_(baseAmount + taxAmount);

    if (payload.totalAmount !== undefined && payload.totalAmount !== '' && payload.totalAmount !== null) {
      var rawClientTotal = Number(payload.totalAmount);
      if (!isFinite(rawClientTotal) || rawClientTotal <= 0 || Math.abs(purchaseRound2_(rawClientTotal) - totalAmount) > 0.05) {
        return errorResponse_('INVALID_INPUT', 'Bill total amount must match Base Amount + Tax Amount (' + totalAmount + ').');
      }
    }

    var parseNonNegTaxSplit = function(rawVal, fieldLabel) {
      if (rawVal === undefined || rawVal === null || String(rawVal).trim() === '') return { ok: true, value: 0 };
      var n = Number(rawVal);
      if (!isFinite(n) || n < 0) {
        return { ok: false, error: errorResponse_('INVALID_INPUT', fieldLabel + ' must be a finite non-negative number.') };
      }
      return { ok: true, value: purchaseRound2_(n) };
    };
    var cgstRes = parseNonNegTaxSplit(payload.cgstAmount, 'CGST Amount');
    if (!cgstRes.ok) return cgstRes.error;
    var sgstRes = parseNonNegTaxSplit(payload.sgstAmount, 'SGST Amount');
    if (!sgstRes.ok) return sgstRes.error;
    var igstRes = parseNonNegTaxSplit(payload.igstAmount, 'IGST Amount');
    if (!igstRes.ok) return igstRes.error;
    var rawTaxRateStr = (payload.taxRate !== undefined && payload.taxRate !== null) ? String(payload.taxRate).trim() : '';
    var cleanTaxRate = '';
    if (rawTaxRateStr !== '') {
      var trNum = Number(rawTaxRateStr);
      if (!isFinite(trNum) || trNum < 0 || trNum > 100) {
        return errorResponse_('INVALID_INPUT', 'Tax rate % must be between 0 and 100.');
      }
      cleanTaxRate = purchaseRound2_(trNum);
    }
    var cleanTaxSplitMode = purchaseTrim_(payload.taxSplitMode || 'MANUAL').toUpperCase();
    if (['MANUAL', 'CGST_SGST', 'IGST'].indexOf(cleanTaxSplitMode) === -1) cleanTaxSplitMode = 'MANUAL';
    var rcmRes = parseNonNegTaxSplit(payload.reverseChargeTaxAmount, 'Reverse Charge Tax Amount');
    if (!rcmRes.ok) return rcmRes.error;
    var rcmCgstRes = parseNonNegTaxSplit(payload.rcmCgstAmount, 'RCM CGST Amount');
    if (!rcmCgstRes.ok) return rcmCgstRes.error;
    var rcmSgstRes = parseNonNegTaxSplit(payload.rcmSgstAmount, 'RCM SGST Amount');
    if (!rcmSgstRes.ok) return rcmSgstRes.error;
    if (cgstRes.value + sgstRes.value + igstRes.value > taxAmount + 0.05) {
      return errorResponse_('INVALID_INPUT', 'CGST + SGST + IGST cannot exceed Tax Amount (' + taxAmount + ').');
    }
    if (rcmRes.value > 0 && (rcmCgstRes.value + rcmSgstRes.value) > rcmRes.value + 0.05) {
      return errorResponse_('INVALID_INPUT', 'RCM CGST + RCM SGST cannot exceed Reverse Charge Tax Amount.');
    }

    var effectiveLinkPayload = linkedKtplPo
      ? {
          projectId: purchaseTrim_(payload.projectId) || linkedKtplPo.projectId,
          mouldNo: purchaseTrim_(payload.mouldNo) || linkedKtplPo.mouldNo,
          bomStableKey: purchaseTrim_(payload.bomStableKey)
        }
      : payload;
    var linkErr = validateExplicitRecordLinks_(effectiveLinkPayload, catalogs, { allowCustomMouldNo: true });
    if (linkErr) return linkErr;

    var prId = purchaseTrim_(payload.prId) || (linkedKtplPo ? purchaseTrim_(linkedKtplPo.prId) : '');
    var prObj = null;
    if (prId) {
      if (prId.indexOf('DEMO-') === 0) {
        return errorResponse_('DEMO_ISOLATED', 'Cannot link a live Purchase Bill to a Demo PR fixture.');
      }
      for (var pi = 0; pi < prs.length; pi++) {
        if (prs[pi].prId === prId) { prObj = prs[pi]; break; }
      }
      if (!prObj) {
        return errorResponse_('INVALID_PR_LINK', 'Purchase Request "' + prId + '" does not exist.');
      }
      if (prObj.status === 'Draft' || prObj.status === 'Rejected' || prObj.status === 'Cancelled') {
        return errorResponse_('INVALID_PR_LINK', 'Cannot link a Purchase Bill to PR "' + prId + '" while its status is "' + prObj.status + '".');
      }
    }

    var attRes = validateAttachmentInput_(payload);
    if (!attRes.ok) return attRes.error;
    var gstCertRes = validateAttachmentInput_({
      attachmentFileId: payload.gstCertificateFileId,
      attachmentUrl: payload.gstCertificateUrl,
      attachmentName: payload.gstCertificateName
    });
    if (!gstCertRes.ok) return gstCertRes.error;
    var msmeCertRes = validateAttachmentInput_({
      attachmentFileId: payload.msmeCertificateFileId,
      attachmentUrl: payload.msmeCertificateUrl,
      attachmentName: payload.msmeCertificateName
    });
    if (!msmeCertRes.ok) return msmeCertRes.error;
    var quotRes = (billMode === 'NON_PO')
      ? validateAttachmentInput_({
          attachmentFileId: payload.quotationFileId,
          attachmentUrl: payload.quotationUrl,
          attachmentName: payload.quotationName
        })
      : { ok: true, attachmentFileId: '', attachmentUrl: '', attachmentName: '' };
    if (!quotRes.ok) return quotRes.error;
    if (billMode === 'NON_PO' && (quotRes.attachmentFileId || quotRes.attachmentUrl) && payload.quotationName) {
      var billQuotNameCheck = purchaseTrim_(payload.quotationName);
      if (billQuotNameCheck && !/\.(pdf|xls|xlsx|csv)$/i.test(billQuotNameCheck)) {
        return errorResponse_('INVALID_ATTACHMENT', 'Quotation file must be PDF (.pdf), Excel (.xls/.xlsx), or CSV (.csv).');
      }
    }
    var existingAttIds = existingBill ? [
      existingBill.attachmentFileId || extractDriveFileIdFromRef_('', existingBill.attachmentUrl),
      existingBill.gstCertificateFileId || extractDriveFileIdFromRef_('', existingBill.gstCertificateUrl),
      existingBill.msmeCertificateFileId || extractDriveFileIdFromRef_('', existingBill.msmeCertificateUrl),
      existingBill.quotationFileId || extractDriveFileIdFromRef_('', existingBill.quotationUrl)
    ].filter(Boolean) : [];
    var attOwnerErr = verifyAttachmentLinkOwnership_(attRes.attachmentFileId, userProfile, department, 'BILL', editBillId, existingAttIds, bills, prs) ||
      verifyAttachmentLinkOwnership_(gstCertRes.attachmentFileId, userProfile, department, 'BILL', editBillId, existingAttIds, bills, prs) ||
      verifyAttachmentLinkOwnership_(msmeCertRes.attachmentFileId, userProfile, department, 'BILL', editBillId, existingAttIds, bills, prs) ||
      verifyAttachmentLinkOwnership_(quotRes.attachmentFileId, userProfile, department, 'BILL', editBillId, existingAttIds, bills, prs);
    if (attOwnerErr) return attOwnerErr;

    var webLinkRes = validateWebLinkUrl_(payload.webLink);
    if (!webLinkRes.ok) return webLinkRes.error;
    var resolvedWebLink = redactDriveAttachmentUrl_(webLinkRes.webLink);

    var poRef = linkedKtplPo ? linkedKtplPo.poRef : purchaseTrim_(payload.poRef);
    var poId = linkedKtplPo ? linkedKtplPo.poId : '';
    var poSourceType = '';
    var poApprovedAmount = 0;
    var varianceApproved = Boolean(payload.varianceApproved);
    var varianceAmount = 0;
    var varianceReason = purchaseTrim_(payload.varianceReason);
    var excessQty = 0;
    var excessUom = '';
    var excessAmount = 0;
    var excessQtyRemarks = purchaseTrim_(payload.excessQtyRemarks);
    var excessQtySummary = '';
    var holdForVarianceReview = Boolean(payload.holdForVarianceReview);
    var hasUnapprovedOverPo = false;
    var reconciledBillLines = Array.isArray(payload.lines)
      ? payload.lines
      : (existingBill && Array.isArray(existingBill.lines) ? existingBill.lines : []);
    var lineMismatchReason = '';

    if (billMode === 'PO_BACKED') {
      if (!poRef) {
        return errorResponse_('PO_REQUIRED', 'PO-backed bills require a Purchase Order (PO) reference.');
      }
      if (linkedKtplPo) {
        poSourceType = 'KTPL_PO';
        poId = linkedKtplPo.poId;
        poRef = linkedKtplPo.poRef;
        poApprovedAmount = linkedKtplPo.poAmount;
      } else if (isPreservingLegacyPoRef && existingBill) {
        poSourceType = existingBill.poSourceType || 'LEGACY_PO';
        poApprovedAmount = Number(existingBill.poApprovedAmount) || purchaseRound2_(Number(payload.poApprovedAmount));
        if (!isFinite(poApprovedAmount) || poApprovedAmount <= 0) {
          return errorResponse_('PO_AMOUNT_REQUIRED', 'Legacy PO "' + poRef + '" requires a positive PO Approved Amount.');
        }
      } else {
        return errorResponse_('PO_NOT_FOUND', 'Purchase Order "' + poRef + '" was not found among Approved/Issued Purchase Orders.');
      }
      if (linkedKtplPo && typeof reconcileBillLinesAgainstKtplPo_ === 'function') {
        var effectiveLinesIn = Array.isArray(payload.lines) ? payload.lines : [];
        if (effectiveLinesIn.length === 0 && Number(payload.billedQty || payload.quantity) > 0 && Array.isArray(linkedKtplPo.lines) && linkedKtplPo.lines.length === 1) {
          effectiveLinesIn = [{
            poLineId: linkedKtplPo.lines[0].poLineId,
            billedQty: Number(payload.billedQty || payload.quantity),
            billedUnitPrice: linkedKtplPo.lines[0].unitPrice
          }];
        }
        if (effectiveLinesIn.length > 0) {
          var activeForRec = editBillId
            ? splitPoBillsChronologicallyForEdit_(bills, linkedKtplPo, editBillId).prior
            : bills.filter(function(bItem) {
                return bItem && bItem.billId !== editBillId && isBillActiveForTotals_(bItem) && isBillLinkedToKtplPo_(bItem, linkedKtplPo);
              });
          var lineRecRes = reconcileBillLinesAgainstKtplPo_(linkedKtplPo, effectiveLinesIn, activeForRec);
          if (!lineRecRes.ok) return lineRecRes.error;
          reconciledBillLines = lineRecRes.lines;
          excessQty = Number(lineRecRes.totalExcessQty) || 0;
          excessUom = purchaseTrim_(lineRecRes.excessUom);
          excessAmount = purchaseRound2_(Number(lineRecRes.totalExcessAmount) || 0);
          excessQtySummary = purchaseTrim_(lineRecRes.excessQtySummary);
          if (lineRecRes.hasQtyExceeded) {
            if (!excessQtyRemarks && !varianceApproved && !holdForVarianceReview) {
              var priorInvTxt = activeForRec.length > 0
                ? (' Prior bills on PO ' + linkedKtplPo.poRef + ': ' + activeForRec.map(function(ab) { return ab.billNumber; }).join(', ') + '.')
                : '';
              return errorResponse_('PO_VARIANCE_APPROVAL_REQUIRED',
                'Quantity blocked — ' + lineRecRes.qtyExceededSummary + '. Enter Excess Quantity Remarks to record accepted excess.' + priorInvTxt);
            }
            if (lineRecRes.hasRateOrNonExcessMismatch) {
              lineMismatchReason = lineRecRes.rateOrNonExcessMismatchSummary || lineRecRes.mismatchSummary;
            } else if (!excessQtyRemarks && lineRecRes.hasMismatch) {
              lineMismatchReason = lineRecRes.mismatchSummary;
            }
          } else if (lineRecRes.hasRateOrNonExcessMismatch || lineRecRes.hasMismatch) {
            lineMismatchReason = lineRecRes.rateOrNonExcessMismatchSummary || lineRecRes.mismatchSummary;
          }
        }
      }
      if (excessQty <= 0) {
        excessQty = 0;
        excessUom = '';
        excessAmount = 0;
        excessQtySummary = '';
      }
    } else {
      poRef = '';
      poId = '';
      poSourceType = '';
      excessQty = 0;
      excessUom = '';
      excessAmount = 0;
      excessQtyRemarks = '';
      excessQtySummary = '';
    }

    // Duplicate Check across supplier + billNumber (+ PO ref)
    var dup = checkDuplicateBill_(bills, editBillId, supplierName, billNumber, poRef);
    if (dup) {
      return errorResponse_('DUPLICATE_BILL',
        'Duplicate bill prevented: Supplier "' + supplierName + '" already has active bill "' +
        billNumber + '" (' + dup.billId + (dup.poRef ? (' on PO ' + dup.poRef) : '') + ').');
    }

    // Partial Billing & Over-PO Variance Gate (KTPL_PO, SCPS_3, PR_PO compare taxable baseAmount before Extra GST; external compares totalAmount)
    if (billMode === 'PO_BACKED' && poApprovedAmount > 0) {
      var compareBaseAgainstPo = Boolean(linkedKtplPo || poSourceType === 'SCPS_3' || poSourceType === 'PR_PO');
      var existingBilled = 0;
      var priorAcceptedExcessAmt = 0;
      for (var bi = 0; bi < bills.length; bi++) {
        var bItem = bills[bi];
        if (!bItem || bItem.billId === editBillId) continue;
        if (!isBillActiveForTotals_(bItem)) continue;
        if (normalizePurchaseMatchKey_(bItem.poRef) === normalizePurchaseMatchKey_(poRef)) {
          existingBilled += (compareBaseAgainstPo ? (Number(bItem.baseAmount) || 0) : (Number(bItem.totalAmount) || 0));
          if (Number(bItem.excessQty) > 0 && purchaseTrim_(bItem.excessQtyRemarks)) {
            priorAcceptedExcessAmt += Math.max(0, Number(bItem.excessAmount) || 0);
          }
        }
      }
      existingBilled = purchaseRound2_(existingBilled);
      var currentBillAcceptedExcessAmt = (excessQty > 0 && excessQtyRemarks) ? excessAmount : 0;
      var poComparisonCeiling = purchaseRound2_(poApprovedAmount + priorAcceptedExcessAmt + currentBillAcceptedExcessAmt);
      var thisBillCompareAmt = compareBaseAgainstPo ? baseAmount : totalAmount;
      var newCumulative = purchaseRound2_(existingBilled + thisBillCompareAmt);
      var exceedsPoCeiling = newCumulative > poComparisonCeiling + 0.01;
      if (exceedsPoCeiling || Boolean(lineMismatchReason)) {
        varianceAmount = exceedsPoCeiling ? purchaseRound2_(newCumulative - poComparisonCeiling) : purchaseRound2_(Math.max(0, newCumulative - poComparisonCeiling));
        if (!varianceApproved || !varianceReason) {
          if (holdForVarianceReview) {
            hasUnapprovedOverPo = true;
            varianceApproved = false;
            if (lineMismatchReason && !varianceReason) {
              varianceReason = lineMismatchReason;
            }
          } else {
            return errorResponse_('PO_VARIANCE_APPROVAL_REQUIRED',
              lineMismatchReason
                ? ('PO quantity/rate mismatch detected (' + lineMismatchReason + '). Approve variance or hold for variance review.')
                : ('Billing ' + thisBillCompareAmt + ' brings PO "' + poRef + '" cumulative billed to ' + newCumulative +
                   ', exceeding PO ceiling ' + poComparisonCeiling + ' (existing billed: ' + existingBilled + '). Approve variance with a documented reason to proceed.'));
          }
        }
      } else {
        varianceApproved = false;
      }
    }

    // Non-PO validation & automatic/editable Due Date calculation (Finance Received Date optional)
    var serviceStart = parsePurchaseDateIso_(payload.servicePeriodStart);
    var serviceEnd = parsePurchaseDateIso_(payload.servicePeriodEnd);
    var rawPayloadDue = parsePurchaseDateIso_(payload.dueDate);
    var rawPayloadCreditDue = parsePurchaseDateIso_(payload.creditDueDate);
    var reqDueSource = purchaseTrim_(payload.dueDateSource).toUpperCase();
    var isAutoDueSource = (
      reqDueSource === 'PURCHASE_DATE_CREDIT' ||
      reqDueSource === 'FINANCE_RECEIPT_CREDIT' ||
      reqDueSource === 'IMMEDIATE_ON_PURCHASE' ||
      reqDueSource === 'IMMEDIATE_ON_RECEIPT' ||
      reqDueSource === 'PORTER_POLICY' ||
      reqDueSource === 'MISSING_BASIS' ||
      reqDueSource === 'NONE'
    );
    var hasExplicitOverrideFlag = (payload.dueDateManualOverride !== undefined && payload.dueDateManualOverride !== null);
    var isManualDueOverride = Boolean(
      (payload.dueDateManualOverride === true || payload.dueDateManualOverride === 'true' ||
       reqDueSource === 'MANUAL_OVERRIDE' || reqDueSource === 'MANUAL' || reqDueSource === 'EXPLICIT') ||
      (rawPayloadDue && payload.dueDateManualOverride !== false && !isAutoDueSource)
    );
    var dueDate = rawPayloadDue;
    var creditDueDate = '';
    var dueDateSource = 'NONE';
    var nonPoReason = purchaseTrim_(payload.nonPoReason);
    var creditSettlementRef = purchaseTrim_(payload.creditSettlementRef);
    var settlementMode = 'STANDARD';
    var porterCycleDaysApplied = 0;

    var dueDateBasisMissing = false;
    var resolvedPoStatusNote = purchaseTrim_(payload.poStatusNote);
    if (resolvedPoStatusNote === 'DUE_DATE_BASIS_MISSING_REVIEW_REQUIRED') {
      resolvedPoStatusNote = '';
    }
    var effectiveDateAnchor = invoiceReceivedDate || purchaseDate || billDate;
    if (billMode === 'NON_PO') {
      if (!nonPoReason) {
        return errorResponse_('REASON_REQUIRED', 'Non-PO bills require an explicit business reason / category explanation.');
      }
      if (category === 'PORTER_DELIVERY') {
        if (!serviceStart && !serviceEnd) {
          return errorResponse_('SERVICE_DATES_REQUIRED', 'Porter delivery bills require service date(s) or billing period.');
        }
        var cycleAnchor = serviceEnd || serviceStart;
        porterCycleDaysApplied = policy.porterCycleDays;
        creditPeriodDays = creditPeriodDays || porterCycleDaysApplied;
        settlementMode = porterCycleDaysApplied + '_DAY_CYCLE';
        if (isManualDueOverride && rawPayloadDue) {
          dueDate = rawPayloadDue;
          creditDueDate = rawPayloadDue;
          dueDateSource = 'MANUAL_OVERRIDE';
        } else if (cycleAnchor) {
          dueDate = addDaysIso_(cycleAnchor, porterCycleDaysApplied);
          dueDateSource = 'PORTER_POLICY';
        }
      } else if (category === 'COURIER_CHARGES') {
        if (!serviceStart && !serviceEnd) {
          return errorResponse_('SERVICE_DATES_REQUIRED', 'Courier bills require the service / billing period start or end date.');
        }
        settlementMode = 'CREDIT_TRANSFER';
        creditDueDate = rawPayloadCreditDue || rawPayloadDue || ((effectiveDateAnchor && billCreditDaysConfigured)
          ? (creditPeriodDays === 0 ? effectiveDateAnchor : addDaysIso_(effectiveDateAnchor, creditPeriodDays))
          : '');
        if (!creditDueDate) {
          return errorResponse_('DUE_DATE_REQUIRED', 'Courier credit-transfer bills require an explicit Credit / Settlement Due Date (or Purchase/Finance Date with Credit Days).');
        }
        if (!creditSettlementRef) {
          return errorResponse_('SETTLEMENT_REF_REQUIRED', 'Courier bills require a credit-transfer settlement or consignment batch reference.');
        }
        dueDate = creditDueDate;
        dueDateSource = 'MANUAL_OVERRIDE';
      } else if (isManualDueOverride && (rawPayloadDue || rawPayloadCreditDue)) {
        dueDate = rawPayloadDue || rawPayloadCreditDue;
        creditDueDate = dueDate;
        dueDateSource = 'MANUAL_OVERRIDE';
      } else if (invoiceReceivedDate && billCreditDaysConfigured) {
        dueDate = creditPeriodDays === 0 ? invoiceReceivedDate : addDaysIso_(invoiceReceivedDate, creditPeriodDays);
        dueDateSource = creditPeriodDays === 0 ? 'IMMEDIATE_ON_RECEIPT' : 'FINANCE_RECEIPT_CREDIT';
      } else if ((purchaseDate || billDate) && billCreditDaysConfigured) {
        var npBaseDt = purchaseDate || billDate;
        dueDate = creditPeriodDays === 0 ? npBaseDt : addDaysIso_(npBaseDt, creditPeriodDays);
        dueDateSource = creditPeriodDays === 0 ? 'IMMEDIATE_ON_PURCHASE' : 'PURCHASE_DATE_CREDIT';
      }
    } else if (linkedKtplPo) {
      if (poCreditDaysMissing) {
        if (isManualDueOverride && (rawPayloadDue || rawPayloadCreditDue)) {
          dueDate = rawPayloadDue || rawPayloadCreditDue;
          creditDueDate = dueDate;
          dueDateSource = 'MANUAL_OVERRIDE';
        } else {
          dueDate = '';
          dueDateSource = 'MISSING_BASIS';
          dueDateBasisMissing = true;
          if (!resolvedPoStatusNote) resolvedPoStatusNote = 'PO_CREDIT_DAYS_MISSING_REVIEW_REQUIRED';
        }
      } else if (isManualDueOverride && (rawPayloadDue || rawPayloadCreditDue)) {
        dueDate = rawPayloadDue || rawPayloadCreditDue;
        creditDueDate = dueDate;
        dueDateSource = 'MANUAL_OVERRIDE';
      } else if (invoiceReceivedDate) {
        dueDate = creditPeriodDays === 0 ? invoiceReceivedDate : addDaysIso_(invoiceReceivedDate, creditPeriodDays);
        dueDateSource = creditPeriodDays === 0 ? 'IMMEDIATE_ON_RECEIPT' : 'FINANCE_RECEIPT_CREDIT';
      } else if (purchaseDate || billDate) {
        var poBaseDt = purchaseDate || billDate;
        dueDate = creditPeriodDays === 0 ? poBaseDt : addDaysIso_(poBaseDt, creditPeriodDays);
        dueDateSource = creditPeriodDays === 0 ? 'IMMEDIATE_ON_PURCHASE' : 'PURCHASE_DATE_CREDIT';
      } else {
        dueDate = '';
        dueDateSource = 'MISSING_BASIS';
        dueDateBasisMissing = true;
      }
    } else if (isManualDueOverride && (rawPayloadDue || rawPayloadCreditDue)) {
      dueDate = rawPayloadDue || rawPayloadCreditDue;
      creditDueDate = dueDate;
      dueDateSource = 'MANUAL_OVERRIDE';
    } else if (invoiceReceivedDate && billCreditDaysConfigured) {
      dueDate = creditPeriodDays === 0 ? invoiceReceivedDate : addDaysIso_(invoiceReceivedDate, creditPeriodDays);
      dueDateSource = creditPeriodDays === 0 ? 'IMMEDIATE_ON_RECEIPT' : 'FINANCE_RECEIPT_CREDIT';
    } else if ((purchaseDate || billDate) && billCreditDaysConfigured) {
      var legBaseDt = purchaseDate || billDate;
      dueDate = creditPeriodDays === 0 ? legBaseDt : addDaysIso_(legBaseDt, creditPeriodDays);
      dueDateSource = creditPeriodDays === 0 ? 'IMMEDIATE_ON_PURCHASE' : 'PURCHASE_DATE_CREDIT';
    }

    var uncertainList = Array.isArray(payload.uncertainFields)
      ? payload.uncertainFields
      : (existingBill && Array.isArray(existingBill.uncertainFields) ? existingBill.uncertainFields : []);
    var hasOpenOcr = uncertainList.some(function(u) { return u && !u.reviewed; });
    var reqReviewStatus = purchaseTrim_(payload.reviewStatus);
    if (reqReviewStatus === 'OCR_REVIEW_REQUIRED' && !hasOpenOcr &&
        existingBill && existingBill.poStatusNote === 'DUE_DATE_BASIS_MISSING_REVIEW_REQUIRED' && !dueDateBasisMissing) {
      reqReviewStatus = '';
    }
    if (!reqReviewStatus || reqReviewStatus === 'VERIFIED') {
      if (hasUnapprovedOverPo) reqReviewStatus = 'PO_VARIANCE_REVIEW';
      else if (poCreditDaysMissing && !dueDate) reqReviewStatus = 'PR_LINK_CONFIRMATION_NEEDED';
      else if (dueDateBasisMissing) reqReviewStatus = 'OCR_REVIEW_REQUIRED';
      else if (hasOpenOcr) reqReviewStatus = 'OCR_REVIEW_REQUIRED';
      else if (varianceApproved) reqReviewStatus = 'PO_VARIANCE_APPROVED';
      else if (!reqReviewStatus) {
        reqReviewStatus = (existingBill && existingBill.reviewStatus && existingBill.reviewStatus !== 'VERIFIED' &&
          !(existingBill.reviewStatus === 'OCR_REVIEW_REQUIRED' && existingBill.poStatusNote === 'DUE_DATE_BASIS_MISSING_REVIEW_REQUIRED'))
          ? existingBill.reviewStatus
          : 'VERIFIED';
      }
    }

    var reqApproval = purchaseTrim_(payload.approvalStatus || payload.paymentStatus);
    if (reqApproval === 'Approved' || reqApproval === 'Approved / Cleared' || reqApproval === 'CLEARED' ||
        reqApproval === 'Partially Paid' || reqApproval === 'Paid' ||
        reqApproval === 'PLANT_HEAD_REVIEW' || reqApproval === 'Pending Plant Head Approval' ||
        reqApproval === 'FINANCE_FINAL_REVIEW' || reqApproval === 'Pending Directors Approval') {
      return errorResponse_('EXPLICIT_APPROVAL_REQUIRED', 'Bills cannot be saved directly into Plant Head, Finance Final, Cleared, or Paid states. Save into Draft or PURCHASE_REVIEW first.');
    }

    var hasReviewBlocker = hasOpenOcr || hasUnapprovedOverPo ||
      reqReviewStatus === 'OCR_REVIEW_REQUIRED' ||
      reqReviewStatus === 'DEPARTMENT_CONFIRMATION_NEEDED' ||
      reqReviewStatus === 'PR_LINK_CONFIRMATION_NEEDED' ||
      (reqReviewStatus === 'PO_VARIANCE_REVIEW' && (!varianceApproved || !varianceReason));

    var initialApprovalStatus = (reqApproval === 'Draft') ? 'Draft' : 'PURCHASE_REVIEW';

    var nowIso = purchaseNowIso_();
    var prevApprovalStatus = existingBill ? getEffectiveBillApprovalStatus_(existingBill) : '';

    var resolvedPoMeta = linkedKtplPo || (poRef ? catalogs.poMap[normalizePurchaseMatchKey_(poRef)] : null);
    var resolvedMouldNo = extractConfidentBillMouldNo_({
      mouldNo: payload.mouldNo,
      poId: poId,
      poRef: poRef,
      bomStableKey: payload.bomStableKey,
      lines: reconciledBillLines,
      prId: prId,
      projectId: payload.projectId
    }, catalogs);
    var resolvedProjectId = purchaseTrim_(payload.projectId) ||
      (resolvedPoMeta ? purchaseTrim_(resolvedPoMeta.projectId) : '') ||
      (prObj ? purchaseTrim_(prObj.projectId) : '');
    if (!resolvedProjectId && resolvedMouldNo && catalogs.projectByMouldNorm) {
      var mFirstToken = purchaseTrim_(String(resolvedMouldNo).split(',')[0]).toLowerCase();
      if (mFirstToken && catalogs.projectByMouldNorm[mFirstToken]) {
        resolvedProjectId = catalogs.projectByMouldNorm[mFirstToken].projectId || '';
      }
    }
    if (!resolvedMouldNo && resolvedProjectId && catalogs.projectById && catalogs.projectById[resolvedProjectId]) {
      resolvedMouldNo = purchaseTrim_(catalogs.projectById[resolvedProjectId].mouldNumber);
    }
    var resolvedProjObj = (resolvedProjectId && catalogs.projectById) ? catalogs.projectById[resolvedProjectId] : null;
    if (!resolvedProjObj && resolvedMouldNo && catalogs.projectByMouldNorm) {
      var mTokProj = purchaseTrim_(String(resolvedMouldNo).split(',')[0]).toLowerCase();
      if (mTokProj && catalogs.projectByMouldNorm[mTokProj]) resolvedProjObj = catalogs.projectByMouldNorm[mTokProj];
    }
    var resolvedProjectName = purchaseTrim_(payload.projectName) ||
      (resolvedPoMeta ? purchaseTrim_(resolvedPoMeta.projectName) : '') ||
      (resolvedProjObj ? purchaseTrim_(resolvedProjObj.projectName) : '');
    if (!customerName) {
      customerName = (resolvedPoMeta && purchaseTrim_(resolvedPoMeta.customerName)) ||
        (resolvedProjObj && purchaseTrim_(resolvedProjObj.customer)) || '';
    }

    var record = {
      billId: existingBill ? existingBill.billId : purchaseGenId_('BILL'),
      billMode: billMode,
      category: category,
      department: department,
      supplierId: (linkedKtplPo && linkedKtplPo.supplierId) ? linkedKtplPo.supplierId : purchaseTrim_(payload.supplierId),
      supplierName: supplierName,
      supplierAddress: supplierAddress,
      buyerDepartment: buyerDepartment,
      poId: poId,
      poRef: poRef,
      poStatus: linkedKtplPo ? (linkedKtplPo.status || '') : (existingBill ? (existingBill.poStatus || '') : ''),
      poSourceType: poSourceType,
      poApprovedAmount: poApprovedAmount,
      poCreditDays: poCreditDays,
      poCreditDaysMissing: poCreditDaysMissing,
      poCreditDaysSource: poCreditDaysSource,
      dueDateBasisMissing: dueDateBasisMissing,
      poLines: linkedKtplPo && Array.isArray(linkedKtplPo.lines) ? linkedKtplPo.lines : [],
      prId: prId,
      projectId: resolvedProjectId,
      projectName: resolvedProjectName,
      jobNumber: purchaseTrim_(payload.jobNumber),
      mouldNo: resolvedMouldNo,
      grnNumber: grnNumber,
      grnId: grnId,
      bomStableKey: purchaseTrim_(payload.bomStableKey),
      billNumber: billNumber,
      customerName: customerName,
      supplierGstNumber: supplierGstNumber,
      gstCertificateFileId: gstCertRes.attachmentFileId,
      gstCertificateUrl: gstCertRes.attachmentUrl,
      gstCertificateName: gstCertRes.attachmentName,
      msmeCertificateFileId: msmeCertRes.attachmentFileId,
      msmeCertificateUrl: msmeCertRes.attachmentUrl,
      msmeCertificateName: msmeCertRes.attachmentName,
      webLink: resolvedWebLink,
      supplierDate: supplierDate,
      purchaseDate: purchaseDate,
      invoiceReceivedDate: invoiceReceivedDate,
      financeDate: financeDate,
      billDate: billDate,
      servicePeriodStart: serviceStart,
      servicePeriodEnd: serviceEnd,
      dueDate: dueDate,
      dueDateSource: dueDateSource,
      creditPeriodDays: poCreditDaysMissing ? 0 : creditPeriodDays,
      creditDays: poCreditDaysMissing ? null : ((billCreditDaysConfigured || porterCycleDaysApplied > 0) ? creditPeriodDays : null),
      creditDaysConfigured: billCreditDaysConfigured,
      porterCycleDaysApplied: porterCycleDaysApplied,
      settlementMode: settlementMode,
      creditSettlementRef: creditSettlementRef,
      creditTransferBankRef: purchaseTrim_(payload.creditTransferBankRef),
      creditDueDate: creditDueDate,
      nonPoReason: nonPoReason,
      currency: currency,
      baseAmount: baseAmount,
      taxAmount: taxAmount,
      taxRate: cleanTaxRate,
      taxSplitMode: cleanTaxSplitMode,
      cgstAmount: cgstRes.value,
      sgstAmount: sgstRes.value,
      igstAmount: igstRes.value,
      reverseChargeTaxAmount: rcmRes.value,
      rcmCgstAmount: rcmCgstRes.value,
      rcmSgstAmount: rcmSgstRes.value,
      totalAmount: totalAmount,
      paidAmount: 0,
      balanceDue: totalAmount,
      approvalStatus: initialApprovalStatus,
      paymentOnlyStatus: 'Unpaid',
      paymentStatus: 'Unpaid',
      supplierBillStatus: 'Open',
      settlementStatus: 'UNSETTLED',
      paymentTermLabel: poCreditDaysMissing
        ? (paymentTermLabelInput || 'PO Credit Days Missing — Review Required')
        : (paymentTermLabelInput || (creditPeriodDays === 0 ? 'Immediate / Against Delivery' : (creditPeriodDays > 0 ? (creditPeriodDays + ' Days from the date of Invoice received') : ''))),
      paymentMethod: purchaseTrim_(payload.paymentMethod) || (settlementMode === 'CREDIT_TRANSFER' ? 'CREDIT_TRANSFER' : 'STANDARD'),
      paymentRunCadence: purchaseTrim_(payload.paymentRunCadence) || (porterCycleDaysApplied ? (porterCycleDaysApplied + '_DAY_PAYMENT_RUN') : ''),
      scheduledPaymentRunDate: parsePurchaseDateIso_(payload.scheduledPaymentRunDate),
      prStatusNote: prId ? ('LINKED:' + prId) : (purchaseTrim_(payload.prStatusNote) || 'PR_NOT_LINKED_CONFIRMATION_NEEDED'),
      poStatusNote: resolvedPoStatusNote,
      reviewStatus: reqReviewStatus,
      uncertainFields: uncertainList,
      lines: reconciledBillLines,
      excessQty: excessQty,
      excessUom: excessUom,
      excessAmount: excessAmount,
      excessQtyRemarks: excessQtyRemarks,
      excessQtySummary: excessQtySummary,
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
      quotationFileId: quotRes.attachmentFileId,
      quotationUrl: quotRes.attachmentUrl,
      quotationName: (quotRes.attachmentFileId || quotRes.attachmentUrl) ? quotRes.attachmentName : '',
      quotationMimeType: (quotRes.attachmentFileId || quotRes.attachmentUrl) ? purchaseTrim_(payload.quotationMimeType).toLowerCase() : '',
      notes: purchaseTrim_(payload.notes),
      approvalNote: '',
      rejectionReason: '',
      rejectedBy: '',
      rejectedAt: '',
      holdReason: '',
      heldBy: '',
      heldAt: '',
      returnNote: (existingBill && existingBill.returnNote) || '',
      returnedBy: (existingBill && existingBill.returnedBy) || '',
      returnedAt: (existingBill && existingBill.returnedAt) || '',
      returnedFromStage: '',
      returnedToStage: '',
      docReviewCompletedBy: '',
      docReviewCompletedAt: '',
      purchaseReviewedBy: '',
      purchaseReviewedAt: '',
      purchaseNote: '',
      createdBy: existingBill ? existingBill.createdBy : userProfile.email,
      createdAt: existingBill ? existingBill.createdAt : nowIso,
      financeVerifiedBy: '',
      financeVerifiedAt: '',
      financeNote: '',
      financeFinalApprovedBy: '',
      financeFinalApprovedAt: '',
      financeFinalAction: '',
      financeFinalNote: '',
      plantHeadApprovedBy: '',
      plantHeadApprovedAt: '',
      plantHeadNote: '',
      directorAuthorizedBy: '',
      directorAuthorizedAt: '',
      directorNote: '',
      approvedBy: '',
      approvedAt: '',
      updatedBy: userProfile.email,
      updatedAt: nowIso
    };

    var billPersistRes = persistPurchaseBill_(record, bills);
    if (billPersistRes && !billPersistRes.ok) {
      return billPersistRes.error;
    }
    var autoBillSupplier = (typeof autoRegisterOrEnrichSupplierFromTransaction_ === 'function' && supplierName)
      ? autoRegisterOrEnrichSupplierFromTransaction_(userProfile, {
          supplierId: record.supplierId,
          supplierName: supplierName,
          legalName: supplierName,
          registeredAddress: supplierAddress,
          supplierGstin: supplierGstNumber,
          creditDays: (creditPeriodDays !== undefined && creditPeriodDays !== null && creditPeriodDays >= 0) ? creditPeriodDays : '',
          paymentTerms: record.paymentTermLabel,
          catalogs: catalogs,
          nowIso: nowIso
        })
      : null;
    bindAttachmentMetaToRecord_(
      [attRes.attachmentFileId, gstCertRes.attachmentFileId, msmeCertRes.attachmentFileId, quotRes.attachmentFileId],
      'BILL', record.billId, record.department);
    var updatedBills = loadAllPurchaseBills_();
    if (editBillId && linkedKtplPo) {
      updatedBills = resyncSubsequentPoBillsExcess_(linkedKtplPo, updatedBills, record.billId);
    }
    var syncWarnings = [];
    if (record.prId) {
      var prSync = (typeof executeCrossWorkbookSyncWithRecovery_ === 'function')
        ? executeCrossWorkbookSyncWithRecovery_(userProfile, 'SYNC_PR_TOTALS', record.prId, record.billId,
            function() { return syncLinkedPrTotals_(record.prId, updatedBills, prs, userProfile); },
            { prId: record.prId, billId: record.billId })
        : { ok: true, res: syncLinkedPrTotals_(record.prId, updatedBills, prs, userProfile) };
      if (prSync && prSync.ok === false && prSync.error) syncWarnings.push(prSync.error);
    }
    var poSyncTargets = [];
    if (existingBill && (existingBill.poId || existingBill.poRef)) {
      poSyncTargets.push(existingBill.poId || existingBill.poRef);
    }
    if (record.poId || record.poRef) {
      var newPoTarget = record.poId || record.poRef;
      if (poSyncTargets.indexOf(newPoTarget) === -1) poSyncTargets.push(newPoTarget);
    }
    for (var psi = 0; psi < poSyncTargets.length; psi++) {
      (function(poTarget) {
        if (typeof executeCrossWorkbookSyncWithRecovery_ === 'function') {
          var poSync = executeCrossWorkbookSyncWithRecovery_(userProfile, 'SYNC_PO_BILLING_TOTALS', poTarget, record.billId,
            function() { return syncPurchaseOrderBillingTotals_(poTarget, updatedBills); },
            { poTarget: poTarget, billId: record.billId });
          if (poSync && poSync.ok === false && poSync.error) syncWarnings.push(poSync.error);
        } else if (typeof syncPurchaseOrderBillingTotals_ === 'function') {
          syncPurchaseOrderBillingTotals_(poTarget, updatedBills);
        }
      })(poSyncTargets[psi]);
    }

    appendPurchaseAuditEvent_(userProfile, 'BILL', record.billId,
      existingBill ? (prevApprovalStatus === 'RETURNED_FOR_CORRECTION' ? 'BILL_CORRECTED_RESUBMITTED' : 'BILL_UPDATED') : 'BILL_CREATED',
      prevApprovalStatus,
      record.approvalStatus,
      record.totalAmount,
      [record.poRef, record.prId, record.projectId, record.mouldNo, record.bomStableKey].filter(Boolean).join(','),
      (record.billMode + ' ' + record.category + ' bill #' + record.billNumber +
        (varianceApproved ? (' (PO variance approved: ' + varianceReason + ')') : '') +
        (hasReviewBlocker ? (' [Review Required: ' + reqReviewStatus + ']') : '')));

    var enrichedOut = enrichBillForView_(record, catalogs.poMap, policy, purchaseTodayIso_(), catalogs.projectById, catalogs.projectByMouldNorm, catalogs);
    return {
      ok: true,
      data: isFinanceApprover ? sanitizePurchaseAttachmentFieldsForClient_(enrichedOut) : sanitizePurchaseBillForDeskUser_(enrichedOut),
      updatedSupplier: autoBillSupplier || null,
      syncWarnings: syncWarnings,
      message: (existingBill ? 'Updated ' : 'Recorded ') + 'Purchase Bill ' + record.billId + ' (' + record.billNumber + ' — ' + record.approvalStatus + ').'
    };
  }, 'Purchase Bill ledger lock busy. Please retry.');
}

function completePurchaseBillDocumentReviewForUser_(userProfile, billId, note) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canPurchaseReviewPurchaseBill_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Purchase Department authorization is strictly required to complete Stage 1 bill review.');
  }

  var cleanId = purchaseTrim_(billId);
  var cleanNote = purchaseTrim_(note);
  if (!cleanId) return errorResponse_('INVALID_INPUT', 'Bill ID is required.');
  if (cleanId.indexOf('DEMO-') === 0) {
    return errorResponse_('DEMO_ISOLATED', 'Demo Sample PDF fixtures cannot enter live Purchase Bill approval queues.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Purchase Bill ledger lock busy. Please retry.');
  }
  try {
    var bills = loadAllPurchaseBills_();
    var target = null;
    for (var i = 0; i < bills.length; i++) {
      if (bills[i].billId === cleanId) { target = bills[i]; break; }
    }
    if (!target) return errorResponse_('NOT_FOUND', 'Purchase Bill "' + cleanId + '" was not found.');

    var fromStatus = getEffectiveBillApprovalStatus_(target);
    var canSubmitReturned = (fromStatus === 'RETURNED_FOR_CORRECTION' && (!target.returnedToStage || target.returnedToStage === 'PURCHASE_REVIEW'));
    if (fromStatus !== 'PURCHASE_REVIEW' && fromStatus !== 'Draft' && !canSubmitReturned) {
      return errorResponse_('INVALID_TRANSITION', 'Only Draft, PURCHASE_REVIEW, or bills returned to Purchase can be submitted to Plant Head (current: ' + fromStatus + ').');
    }

    var catalogs = loadPurchaseReferenceCatalogs_(bills, loadAllPurchaseRequests_());
    var enrichedTarget = enrichBillForView_(target, catalogs.poMap, getPurchasePolicyConfig_(), purchaseTodayIso_(), catalogs.projectById, catalogs.projectByMouldNorm);
    var checkTarget = JSON.parse(JSON.stringify(enrichedTarget));
    if (checkTarget.reviewStatus === 'OCR_REVIEW_REQUIRED' && !checkTarget.hasOpenOcrUncertainty) {
      checkTarget.reviewStatus = checkTarget.varianceApproved ? 'PO_VARIANCE_APPROVED' : 'REVIEWED_CORRECTED';
    }
    var blocker = billHasUnresolvedReviewBlockers_(checkTarget, catalogs.poMap);
    if (blocker.blocked) {
      return errorResponse_(blocker.code, blocker.message);
    }

    var nowIso = purchaseNowIso_();
    var updated = JSON.parse(JSON.stringify(target));
    updated.approvalStatus = 'PLANT_HEAD_REVIEW';
    updated.paymentOnlyStatus = getEffectiveBillPaymentStatus_(updated);
    updated.paymentStatus = updated.paymentOnlyStatus;
    updated.recordState = 'ACTIVE';
    if (!updated.reviewStatus || updated.reviewStatus === 'OCR_REVIEW_REQUIRED') {
      updated.reviewStatus = updated.varianceApproved ? 'PO_VARIANCE_APPROVED' : 'REVIEWED_CORRECTED';
    }
    updated.docReviewCompletedBy = userProfile.email;
    updated.docReviewCompletedAt = nowIso;
    updated.purchaseReviewedBy = userProfile.email;
    updated.purchaseReviewedAt = nowIso;
    updated.purchaseNote = cleanNote;
    updated.returnedFromStage = '';
    updated.returnedToStage = '';
    updated.plantHeadApprovedBy = '';
    updated.plantHeadApprovedAt = '';
    updated.plantHeadNote = '';
    updated.financeFinalApprovedBy = '';
    updated.financeFinalApprovedAt = '';
    updated.financeFinalAction = '';
    updated.financeFinalNote = '';
    if (cleanNote) updated.notes = (updated.notes ? (updated.notes + ' | ') : '') + '[Purchase Review → Plant Head] ' + cleanNote;
    updated.updatedBy = userProfile.email;
    updated.updatedAt = nowIso;

    var decPersistRes = persistPurchaseBill_(updated, bills);
    if (decPersistRes && !decPersistRes.ok) {
      return decPersistRes.error;
    }
    appendPurchaseAuditEvent_(userProfile, 'BILL', updated.billId, 'BILL_PURCHASE_SUBMITTED_TO_PLANT_HEAD',
      fromStatus, 'PLANT_HEAD_REVIEW', updated.totalAmount, updated.poRef || '',
      cleanNote || 'Purchase Department verified bill details/docs and submitted to Plant Head Approval.');

    return {
      ok: true,
      data: updated,
      message: 'Purchase review complete for ' + updated.billId + '. Submitted to Plant Head Approval.'
    };
  } finally {
    lock.releaseLock();
  }
}

function resolvePurchaseBillVarianceForUser_(userProfile, payload) {
  var authErr = enforcePurchaseFinanceAccess_(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var billId = purchaseTrim_(payload.billId);
  var reason = purchaseTrim_(payload.varianceReason || payload.reason);
  if (!billId || !reason) {
    return errorResponse_('REASON_REQUIRED', 'Bill ID and an explicit variance approval reason are required.');
  }
  if (typeof validateFreeTextFields_ === 'function') {
    var varTxtErr = validateFreeTextFields_([
      [billId, 'Bill ID', 60, false],
      [reason, 'Variance reason', 500, true]
    ]);
    if (varTxtErr) return varTxtErr;
  }
  if (billId.indexOf('DEMO-') === 0 || Boolean(payload.isDemoRecord)) {
    return errorResponse_('DEMO_ISOLATED', 'Demo Sample PDF fixtures cannot approve live variances.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Purchase Bill ledger lock busy. Please retry.');
  }
  try {
    var bills = loadAllPurchaseBills_();
    var target = null;
    for (var i = 0; i < bills.length; i++) {
      if (bills[i].billId === billId) { target = bills[i]; break; }
    }
    if (!target) return errorResponse_('NOT_FOUND', 'Purchase Bill "' + billId + '" was not found.');

    var selfVarErr = enforcePurchaseSelfApprovalCheck_(userProfile, [target.createdBy, target.enteredBy], 'Purchase Bill PO variance');
    if (selfVarErr) return selfVarErr;

    var appStatus = getEffectiveBillApprovalStatus_(target);
    if (appStatus === 'CLEARED' || appStatus === 'Approved / Cleared' || appStatus === 'REJECTED' || appStatus === 'Rejected' || appStatus === 'Reversed') {
      return errorResponse_('RECORD_LOCKED', 'Cannot modify variance on a Cleared, Rejected, or Reversed bill.');
    }

    var nowIso = purchaseNowIso_();
    var updated = JSON.parse(JSON.stringify(target));
    var prevRev = updated.reviewStatus || 'PO_VARIANCE_REVIEW';
    updated.varianceApproved = true;
    updated.varianceReason = reason;
    updated.varianceApprovedBy = userProfile.email;
    if (Array.isArray(updated.uncertainFields)) {
      updated.uncertainFields = updated.uncertainFields.map(function(uf) {
        if (uf && (uf.fieldKey === 'qty_mismatch' || uf.fieldKey === 'po_variance')) {
          uf.reviewed = true;
          uf.reviewedValue = 'Variance approved: ' + reason;
          uf.note = reason;
          uf.reviewedBy = userProfile.email;
          uf.reviewedAt = nowIso;
        }
        return uf;
      });
    }
    var hasOpenOcr = (updated.uncertainFields || []).some(function(u) { return u && !u.reviewed; });
    updated.reviewStatus = hasOpenOcr ? 'OCR_REVIEW_REQUIRED' : 'PO_VARIANCE_APPROVED';
    updated.updatedBy = userProfile.email;
    updated.updatedAt = nowIso;

    var decPersistRes = persistPurchaseBill_(updated, bills);
    if (decPersistRes && !decPersistRes.ok) {
      return decPersistRes.error;
    }
    appendPurchaseAuditEvent_(userProfile, 'BILL', updated.billId, 'BILL_VARIANCE_APPROVED',
      prevRev, updated.reviewStatus, updated.varianceAmount || updated.totalAmount, updated.poRef || '',
      'Explicit PO variance approved with reason (clearance still requires Finance Approval): ' + reason);

    return {
      ok: true,
      data: updated,
      message: 'PO variance approved on ' + updated.billId + '. Next step: complete Document Review or Approve Bill in Finance queue.'
    };
  } finally {
    lock.releaseLock();
  }
}

function approveOrRejectPurchaseBillForUser_(userProfile, billId, decision, note, extra) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canViewPurchaseBillsStageQueue_(userProfile)) {
    return enforcePurchaseFinanceAccess_(userProfile);
  }

  var isPurchaseReviewer = canPurchaseReviewPurchaseBill_(userProfile);
  var isPlantHead = canApprovePurchaseBillPlantHead_(userProfile);
  var isFinanceFinal = canApprovePurchaseBillFinalFinance_(userProfile);
  var isFinanceAny = canAccessPurchaseFinance_(userProfile);

  var cleanId = purchaseTrim_(billId);
  var rawDec = purchaseTrim_(decision).toUpperCase();
  var dec = rawDec === 'SUBMIT_TO_PLANT_HEAD' ? 'PURCHASE_SUBMIT' : rawDec;
  var cleanNote = purchaseTrim_(note);
  var allowedDecisions = ['PURCHASE_SUBMIT', 'PLANT_HEAD_APPROVE', 'FINANCE_APPROVE', 'APPROVE', 'REJECT', 'RETURN', 'HOLD', 'RESUME', 'CANCEL'];
  if (!cleanId || allowedDecisions.indexOf(dec) === -1) {
    return errorResponse_('INVALID_INPUT', 'Valid Bill ID and decision are required.');
  }
  if (cleanId.indexOf('DEMO-') === 0) {
    return errorResponse_('DEMO_ISOLATED', 'Demo Sample PDF fixtures are isolated and cannot be approved or modified as live records.');
  }
  if ((dec === 'REJECT' || dec === 'RETURN' || dec === 'HOLD' || dec === 'CANCEL') && !cleanNote) {
    return errorResponse_('REASON_REQUIRED', 'A documented reason / note is mandatory when performing "' + dec + '" on a Purchase Bill.');
  }
  if (typeof validateFreeTextFields_ === 'function') {
    var decTxtErr = validateFreeTextFields_([
      [cleanId, 'Bill ID', 60, false],
      [cleanNote, 'Decision note / reason', 1000, true],
      [extra && extra.varianceReason ? purchaseTrim_(extra.varianceReason) : '', 'Variance reason', 500, true]
    ]);
    if (decTxtErr) return decTxtErr;
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Purchase Bill ledger lock busy. Please retry.');
  }
  try {
    var bills = loadAllPurchaseBills_();
    var target = null;
    for (var i = 0; i < bills.length; i++) {
      if (bills[i].billId === cleanId) { target = bills[i]; break; }
    }
    if (!target) return errorResponse_('NOT_FOUND', 'Purchase Bill "' + cleanId + '" was not found.');
    var expectedDecUpdatedAt = purchaseTrim_(extra && extra.expectedUpdatedAt);
    if (expectedDecUpdatedAt && target.updatedAt && String(target.updatedAt) !== expectedDecUpdatedAt) {
      return errorResponse_('CONCURRENT_MODIFICATION', 'Purchase Bill "' + cleanId + '" was updated by another user. Please refresh and retry.');
    }

    var fromStatus = getEffectiveBillApprovalStatus_(target);
    var updated = JSON.parse(JSON.stringify(target));
    var nowIso = purchaseNowIso_();
    var auditAction = '';

    var loadLinkedPrAndCheckBlockers_ = function(extraCreatorEmails, skipCreatorSelfCheck) {
      var prs = loadAllPurchaseRequests_();
      var linkedPrForBill = null;
      if (target.prId) {
        for (var lpi = 0; lpi < prs.length; lpi++) {
          if (prs[lpi] && prs[lpi].prId === target.prId) { linkedPrForBill = prs[lpi]; break; }
        }
      }
      var creatorList = skipCreatorSelfCheck
        ? [].concat(extraCreatorEmails || [])
        : [
            target.createdBy, target.enteredBy,
            linkedPrForBill && linkedPrForBill.requesterEmail,
            linkedPrForBill && linkedPrForBill.createdBy
          ].concat(extraCreatorEmails || []);
      if (creatorList.length > 0) {
        var selfErr = enforcePurchaseSelfApprovalCheck_(userProfile, creatorList, 'Purchase Bill');
        if (selfErr) return selfErr;
      }

      var catalogs = loadPurchaseReferenceCatalogs_(bills, prs);
      if (extra && extra.varianceApproved && purchaseTrim_(extra.varianceReason)) {
        updated.varianceApproved = true;
        updated.varianceReason = purchaseTrim_(extra.varianceReason);
        updated.varianceApprovedBy = userProfile.email;
      }
      var enrichedCheck = enrichBillForView_(updated, catalogs.poMap, getPurchasePolicyConfig_(), purchaseTodayIso_(), catalogs.projectById, catalogs.projectByMouldNorm);
      var blocker = billHasUnresolvedReviewBlockers_(enrichedCheck, catalogs.poMap);
      if (blocker.blocked) {
        return errorResponse_(blocker.code, blocker.message);
      }
      return null;
    };

    var enforceStageActor_ = function(stageStatus) {
      if (stageStatus === 'PLANT_HEAD_REVIEW') {
        return isPlantHead ? null : errorResponse_('FORBIDDEN', 'Plant Head (COO) authorization is strictly required at Plant Head Approval stage.');
      }
      if (stageStatus === 'FINANCE_FINAL_REVIEW') {
        return isFinanceFinal ? null : errorResponse_('FORBIDDEN', 'Finance Department authorization is strictly required at Final Finance Approval stage.');
      }
      if (stageStatus === 'RETURNED_FOR_CORRECTION') {
        if (target.returnedToStage === 'PLANT_HEAD_REVIEW') {
          return isPlantHead ? null : errorResponse_('FORBIDDEN', 'Plant Head authorization is required for bills returned to Plant Head.');
        }
        return isPurchaseReviewer ? null : errorResponse_('FORBIDDEN', 'Purchase Department authorization is required for bills returned to Purchase.');
      }
      if (stageStatus === 'On Hold') {
        return (isPurchaseReviewer || isFinanceFinal || isPlantHead) ? null : errorResponse_('FORBIDDEN', 'Authorized stage reviewer permission is required.');
      }
      return isPurchaseReviewer ? null : errorResponse_('FORBIDDEN', 'Purchase Department authorization is strictly required at Purchase Review stage.');
    };

    if (dec === 'PURCHASE_SUBMIT') {
      if (!isPurchaseReviewer) {
        return errorResponse_('FORBIDDEN', 'Only Purchase Department can perform Purchase Review and submit bills to Plant Head.');
      }
      var isReturnedForPurchase = (fromStatus === 'RETURNED_FOR_CORRECTION' && (!target.returnedToStage || target.returnedToStage === 'PURCHASE_REVIEW'));
      if (fromStatus !== 'PURCHASE_REVIEW' && fromStatus !== 'Draft' && !isReturnedForPurchase) {
        return errorResponse_('INVALID_TRANSITION', 'Only bills in "PURCHASE_REVIEW", "Draft", or returned to Purchase can be submitted to Plant Head (current: ' + fromStatus + ').');
      }
      var purGateErr = loadLinkedPrAndCheckBlockers_([], true);
      if (purGateErr) return purGateErr;
      if (!updated.reviewStatus || updated.reviewStatus === 'OCR_REVIEW_REQUIRED') {
        updated.reviewStatus = updated.varianceApproved ? 'PO_VARIANCE_APPROVED' : 'REVIEWED_CORRECTED';
      }
      if (updated.poStatusNote === 'DUE_DATE_BASIS_MISSING_REVIEW_REQUIRED') {
        updated.poStatusNote = '';
      }
      updated.purchaseReviewedBy = userProfile.email;
      updated.purchaseReviewedAt = nowIso;
      updated.purchaseNote = cleanNote;
      updated.docReviewCompletedBy = userProfile.email;
      updated.docReviewCompletedAt = nowIso;
      updated.returnedFromStage = '';
      updated.returnedToStage = '';
      updated.plantHeadApprovedBy = '';
      updated.plantHeadApprovedAt = '';
      updated.plantHeadNote = '';
      updated.financeFinalApprovedBy = '';
      updated.financeFinalApprovedAt = '';
      updated.financeFinalAction = '';
      updated.financeFinalNote = '';
      updated.approvalStatus = 'PLANT_HEAD_REVIEW';
      updated.recordState = 'ACTIVE';
      if (cleanNote) updated.notes = (updated.notes ? (updated.notes + ' | ') : '') + '[Purchase Verified → Plant Head] ' + cleanNote;
      auditAction = isReturnedForPurchase ? 'BILL_PURCHASE_RESUBMITTED_TO_PLANT_HEAD' : 'BILL_PURCHASE_SUBMITTED_TO_PLANT_HEAD';
    } else if (dec === 'PLANT_HEAD_APPROVE') {
      if (!isPlantHead) {
        return errorResponse_('FORBIDDEN', 'Plant Head (COO) authorization is strictly required for Stage 2 Plant Head Approval.');
      }
      if (fromStatus !== 'PLANT_HEAD_REVIEW') {
        return errorResponse_('INVALID_TRANSITION', 'Only bills in "PLANT_HEAD_REVIEW" can receive Plant Head approval (current: ' + fromStatus + ').');
      }
      var phGateErr = loadLinkedPrAndCheckBlockers_([target.purchaseReviewedBy], false);
      if (phGateErr) return phGateErr;
      updated.plantHeadApprovedBy = userProfile.email;
      updated.plantHeadApprovedAt = nowIso;
      updated.plantHeadNote = cleanNote;
      updated.returnedFromStage = '';
      updated.returnedToStage = '';
      updated.approvalStatus = 'FINANCE_FINAL_REVIEW';
      updated.recordState = 'ACTIVE';
      if (cleanNote) updated.notes = (updated.notes ? (updated.notes + ' | ') : '') + '[Plant Head Approved → Finance Final] ' + cleanNote;
      auditAction = 'BILL_PLANT_HEAD_APPROVED_TO_FINANCE';
    } else if (dec === 'FINANCE_APPROVE') {
      if (!isFinanceFinal) {
        return errorResponse_('FORBIDDEN', 'Finance Department authorization is strictly required for Final Finance Approval.');
      }
      if (fromStatus !== 'FINANCE_FINAL_REVIEW') {
        return errorResponse_('INVALID_TRANSITION', 'Only bills in "FINANCE_FINAL_REVIEW" can receive Final Finance Approval and be marked Cleared (current: ' + fromStatus + ').');
      }
      var finFinalErr = loadLinkedPrAndCheckBlockers_([target.purchaseReviewedBy, target.plantHeadApprovedBy], false);
      if (finFinalErr) return finFinalErr;
      updated.financeVerifiedBy = userProfile.email;
      updated.financeVerifiedAt = nowIso;
      updated.financeNote = cleanNote;
      updated.financeFinalApprovedBy = userProfile.email;
      updated.financeFinalApprovedAt = nowIso;
      updated.financeFinalAction = 'FINANCE_APPROVE';
      updated.financeFinalNote = cleanNote;
      updated.approvedBy = userProfile.email;
      updated.approvedAt = nowIso;
      updated.approvalNote = cleanNote;
      updated.approvalStatus = 'CLEARED';
      updated.paymentOnlyStatus = getEffectiveBillPaymentStatus_(updated);
      updated.paymentStatus = updated.paymentOnlyStatus;
      updated.recordState = (Number(updated.paidAmount) || 0) > 0 ? 'LOCKED_PAID' : 'LOCKED_APPROVED';
      if (cleanNote) updated.notes = (updated.notes ? (updated.notes + ' | ') : '') + '[Final Finance Approved — Cleared] ' + cleanNote;
      auditAction = 'BILL_FINANCE_FINAL_APPROVED_CLEARED';
    } else if (dec === 'APPROVE') {
      if (fromStatus === 'PLANT_HEAD_REVIEW') {
        if (!isPlantHead) return errorResponse_('FORBIDDEN', 'Plant Head (COO) authorization is required.');
        var apPhErr = loadLinkedPrAndCheckBlockers_([target.purchaseReviewedBy], false);
        if (apPhErr) return apPhErr;
        updated.plantHeadApprovedBy = userProfile.email;
        updated.plantHeadApprovedAt = nowIso;
        updated.plantHeadNote = cleanNote;
        updated.returnedFromStage = '';
        updated.returnedToStage = '';
        updated.approvalStatus = 'FINANCE_FINAL_REVIEW';
        auditAction = 'BILL_PLANT_HEAD_APPROVED_TO_FINANCE';
      } else if (fromStatus === 'FINANCE_FINAL_REVIEW') {
        if (!isFinanceFinal) return errorResponse_('FORBIDDEN', 'Finance Department authorization is required for final clearance.');
        var apFinErr = loadLinkedPrAndCheckBlockers_([target.purchaseReviewedBy, target.plantHeadApprovedBy], false);
        if (apFinErr) return apFinErr;
        updated.financeVerifiedBy = userProfile.email;
        updated.financeVerifiedAt = nowIso;
        updated.financeNote = cleanNote;
        updated.financeFinalApprovedBy = userProfile.email;
        updated.financeFinalApprovedAt = nowIso;
        updated.financeFinalAction = 'FINANCE_APPROVE';
        updated.financeFinalNote = cleanNote;
        updated.approvedBy = userProfile.email;
        updated.approvedAt = nowIso;
        updated.approvalNote = cleanNote;
        updated.approvalStatus = 'CLEARED';
        updated.paymentOnlyStatus = getEffectiveBillPaymentStatus_(updated);
        updated.paymentStatus = updated.paymentOnlyStatus;
        updated.recordState = (Number(updated.paidAmount) || 0) > 0 ? 'LOCKED_PAID' : 'LOCKED_APPROVED';
        if (cleanNote) updated.notes = (updated.notes ? (updated.notes + ' | ') : '') + '[Final Finance Approved — Cleared] ' + cleanNote;
        auditAction = 'BILL_FINANCE_FINAL_APPROVED_CLEARED';
      } else {
        if (!isFinanceFinal && !isPlantHead && !isPurchaseReviewer) {
          return errorResponse_('FORBIDDEN', 'Authorized Purchase Bill reviewer permission is required.');
        }
        return errorResponse_('INVALID_TRANSITION',
          'Bill must progress through Purchase Department Review -> Plant Head Approval -> Final Finance Approval before Clearance (current: ' + fromStatus + ').');
      }
    } else if (dec === 'REJECT') {
      var rejAuth = enforceStageActor_(fromStatus);
      if (rejAuth) return rejAuth;
      if (['Draft', 'PURCHASE_REVIEW', 'PLANT_HEAD_REVIEW', 'FINANCE_FINAL_REVIEW', 'RETURNED_FOR_CORRECTION', 'On Hold'].indexOf(fromStatus) === -1) {
        return errorResponse_('INVALID_TRANSITION', 'Cannot reject a bill in status "' + fromStatus + '". Use Reverse / Correct for cleared bills.');
      }
      if ((Number(updated.paidAmount) || 0) > 0) {
        return errorResponse_('INVALID_TRANSITION', 'Bills with recorded payments cannot be rejected; use Reversal instead.');
      }
      if (fromStatus === 'FINANCE_FINAL_REVIEW') {
        updated.financeFinalApprovedBy = userProfile.email;
        updated.financeFinalApprovedAt = nowIso;
        updated.financeFinalAction = 'REJECT';
        updated.financeFinalNote = cleanNote;
      }
      updated.approvalStatus = 'REJECTED';
      updated.recordState = 'REJECTED';
      updated.rejectionReason = cleanNote;
      updated.rejectedBy = userProfile.email;
      updated.rejectedAt = nowIso;
      updated.notes = (updated.notes ? (updated.notes + ' | ') : '') + '[Rejected] ' + cleanNote;
      auditAction = 'BILL_REJECTED';
    } else if (dec === 'CANCEL') {
      var canAuth = isFinanceAny ? null : enforceStageActor_(fromStatus);
      if (canAuth) return canAuth;
      if (['Draft', 'PURCHASE_REVIEW', 'PLANT_HEAD_REVIEW', 'FINANCE_FINAL_REVIEW', 'RETURNED_FOR_CORRECTION', 'On Hold'].indexOf(fromStatus) === -1) {
        return errorResponse_('INVALID_TRANSITION', 'Cannot cancel a bill in status "' + fromStatus + '". Use Reverse / Correct for cleared bills.');
      }
      if ((Number(updated.paidAmount) || 0) > 0) {
        return errorResponse_('INVALID_TRANSITION', 'Bills with recorded payments cannot be cancelled; use Reversal instead.');
      }
      updated.approvalStatus = 'Cancelled';
      updated.recordState = 'CANCELLED';
      updated.rejectionReason = cleanNote;
      updated.rejectedBy = userProfile.email;
      updated.rejectedAt = nowIso;
      updated.notes = (updated.notes ? (updated.notes + ' | ') : '') + '[Cancelled] ' + cleanNote;
      auditAction = 'BILL_CANCELLED';
    } else if (dec === 'RETURN') {
      var retAuth = enforceStageActor_(fromStatus);
      if (retAuth) return retAuth;
      if (['PURCHASE_REVIEW', 'PLANT_HEAD_REVIEW', 'FINANCE_FINAL_REVIEW', 'On Hold'].indexOf(fromStatus) === -1) {
        return errorResponse_('INVALID_TRANSITION', 'Only bills under review or On Hold can be returned for correction (current: ' + fromStatus + ').');
      }
      updated.returnedFromStage = fromStatus;
      if (fromStatus === 'PLANT_HEAD_REVIEW') {
        updated.returnedToStage = 'PURCHASE_REVIEW';
        updated.plantHeadApprovedBy = '';
        updated.plantHeadApprovedAt = '';
        updated.plantHeadNote = '';
        updated.purchaseReviewedBy = '';
        updated.purchaseReviewedAt = '';
        updated.financeFinalApprovedBy = '';
        updated.financeFinalApprovedAt = '';
        updated.financeFinalAction = '';
        updated.financeFinalNote = '';
        auditAction = 'BILL_RETURNED_TO_PURCHASE';
      } else if (fromStatus === 'FINANCE_FINAL_REVIEW') {
        var retToPurchase = Boolean(extra && extra.returnToStage === 'PURCHASE_REVIEW');
        updated.returnedToStage = retToPurchase ? 'PURCHASE_REVIEW' : 'PLANT_HEAD_REVIEW';
        updated.financeFinalApprovedBy = '';
        updated.financeFinalApprovedAt = '';
        updated.financeFinalAction = '';
        updated.financeFinalNote = '';
        updated.plantHeadApprovedBy = '';
        updated.plantHeadApprovedAt = '';
        updated.plantHeadNote = '';
        if (retToPurchase) {
          updated.purchaseReviewedBy = '';
          updated.purchaseReviewedAt = '';
        }
        auditAction = 'BILL_RETURNED';
      } else {
        updated.returnedToStage = 'CREATOR';
        updated.purchaseReviewedBy = '';
        updated.purchaseReviewedAt = '';
        updated.plantHeadApprovedBy = '';
        updated.plantHeadApprovedAt = '';
        updated.financeFinalApprovedBy = '';
        updated.financeFinalApprovedAt = '';
        auditAction = 'BILL_RETURNED';
      }
      updated.approvalStatus = 'RETURNED_FOR_CORRECTION';
      updated.recordState = 'ACTIVE';
      updated.returnNote = cleanNote;
      updated.returnedBy = userProfile.email;
      updated.returnedAt = nowIso;
      updated.notes = (updated.notes ? (updated.notes + ' | ') : '') + '[Returned from ' + fromStatus + ' → ' + updated.returnedToStage + '] ' + cleanNote;
    } else if (dec === 'HOLD') {
      var holdAuth = enforceStageActor_(fromStatus);
      if (holdAuth) return holdAuth;
      if (['PURCHASE_REVIEW', 'PLANT_HEAD_REVIEW', 'FINANCE_FINAL_REVIEW', 'RETURNED_FOR_CORRECTION'].indexOf(fromStatus) === -1) {
        return errorResponse_('INVALID_TRANSITION', 'Cannot place a bill On Hold from status "' + fromStatus + '".');
      }
      updated.approvalStatus = 'On Hold';
      updated.recordState = 'ON_HOLD';
      updated.holdReason = cleanNote;
      updated.heldBy = userProfile.email;
      updated.heldAt = nowIso;
      updated.notes = (updated.notes ? (updated.notes + ' | ') : '') + '[On Hold] ' + cleanNote;
      auditAction = 'BILL_PLACED_ON_HOLD';
    } else if (dec === 'RESUME') {
      if (['On Hold', 'RETURNED_FOR_CORRECTION', 'Draft'].indexOf(fromStatus) === -1) {
        return errorResponse_('INVALID_TRANSITION', 'Only Draft, On Hold, or Returned bills can be resumed for review (current: ' + fromStatus + ').');
      }
      if (fromStatus === 'RETURNED_FOR_CORRECTION' && target.returnedToStage === 'PLANT_HEAD_REVIEW') {
        if (!isPlantHead) {
          return errorResponse_('FORBIDDEN', 'Plant Head authorization is required to resume a bill returned to Plant Head.');
        }
        updated.approvalStatus = 'PLANT_HEAD_REVIEW';
      } else {
        var billOwnerEmail = purchaseTrim_(target.createdBy || target.enteredBy).toLowerCase();
        var actorLower = purchaseTrim_(userProfile.email).toLowerCase();
        if (!isPurchaseReviewer && !isFinanceFinal && (!billOwnerEmail || billOwnerEmail !== actorLower)) {
          return errorResponse_('FORBIDDEN', 'Purchase Department or bill creator authorization is required to resubmit returned bills to Purchase Review.');
        }
        updated.approvalStatus = 'PURCHASE_REVIEW';
      }
      updated.recordState = 'ACTIVE';
      if (cleanNote) updated.notes = (updated.notes ? (updated.notes + ' | ') : '') + '[Resubmitted to ' + updated.approvalStatus + '] ' + cleanNote;
      auditAction = 'BILL_RESUMED_FOR_REVIEW';
    }

    updated.updatedBy = userProfile.email;
    updated.updatedAt = nowIso;

    var decPersistRes = persistPurchaseBill_(updated, bills);
    if (decPersistRes && !decPersistRes.ok) {
      return decPersistRes.error;
    }
    var updatedBills = loadAllPurchaseBills_();
    var decSyncWarnings = [];
    if (updated.prId) {
      if (typeof executeCrossWorkbookSyncWithRecovery_ === 'function') {
        var prDecSync = executeCrossWorkbookSyncWithRecovery_(userProfile, 'SYNC_PR_TOTALS', updated.prId, updated.billId,
          function() { return syncLinkedPrTotals_(updated.prId, updatedBills, loadAllPurchaseRequests_(), userProfile); },
          { prId: updated.prId, billId: updated.billId });
        if (prDecSync && prDecSync.ok === false && prDecSync.error) decSyncWarnings.push(prDecSync.error);
      } else {
        syncLinkedPrTotals_(updated.prId, updatedBills, loadAllPurchaseRequests_(), userProfile);
      }
    }
    if (updated.poId || updated.poRef) {
      var poTargetDec = updated.poId || updated.poRef;
      if (typeof executeCrossWorkbookSyncWithRecovery_ === 'function') {
        var poDecSync = executeCrossWorkbookSyncWithRecovery_(userProfile, 'SYNC_PO_BILLING_TOTALS', poTargetDec, updated.billId,
          function() { return syncPurchaseOrderBillingTotals_(poTargetDec, updatedBills); },
          { poTarget: poTargetDec, billId: updated.billId });
        if (poDecSync && poDecSync.ok === false && poDecSync.error) decSyncWarnings.push(poDecSync.error);
      } else if (typeof syncPurchaseOrderBillingTotals_ === 'function') {
        syncPurchaseOrderBillingTotals_(poTargetDec, updatedBills);
      }
    }

    appendPurchaseAuditEvent_(userProfile, 'BILL', updated.billId, auditAction,
      fromStatus, updated.approvalStatus, updated.totalAmount, updated.poRef || '',
      cleanNote || ('Bill moved from ' + fromStatus + ' to ' + updated.approvalStatus));

    return {
      ok: true,
      data: updated,
      syncWarnings: decSyncWarnings,
      message: 'Bill ' + updated.billId + ' updated: ' + updated.approvalStatus + ' (Payment: ' + updated.paymentStatus + ').'
    };
  } finally {
    lock.releaseLock();
  }
}

function recordPurchaseBillPaymentForUser_(userProfile, payload) {
  var authErr = enforcePurchaseFinanceAccess_(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var billId = purchaseTrim_(payload.billId);
  var paymentDate = parsePurchaseDateIso_(payload.paymentDate);
  var amount = purchaseRound2_(Number(payload.amount));
  var method = purchaseTrim_(payload.paymentMethod).toUpperCase() || 'CREDIT_TRANSFER';
  var ref = purchaseTrim_(payload.paymentReference);
  var notes = purchaseTrim_(payload.notes);

  if (!billId) return errorResponse_('INVALID_INPUT', 'Bill ID is required.');
  if (billId.indexOf('DEMO-') === 0) return errorResponse_('DEMO_ISOLATED', 'Demo Sample PDF fixtures cannot receive live payments.');
  if (!paymentDate) return errorResponse_('INVALID_INPUT', 'Valid Payment Date (YYYY-MM-DD) is required.');
  if (!isFinite(amount) || amount <= 0 || amount > 1e12) return errorResponse_('INVALID_INPUT', 'Payment amount must be greater than zero (<= 1e12).');
  if (PURCHASE_CONSTANTS.PAYMENT_METHODS.indexOf(method) === -1) {
    return errorResponse_('INVALID_INPUT', 'Unsupported payment method "' + method + '".');
  }
  if (!ref) return errorResponse_('INVALID_INPUT', 'Payment / credit-transfer reference (UTR/Ref #) is required.');
  if (typeof validateFreeTextFields_ === 'function') {
    var payTxtErr = validateFreeTextFields_([
      [billId, 'Bill ID', 60, false],
      [ref, 'Payment reference', 120, false],
      [notes, 'Payment notes', 1000, true]
    ]);
    if (payTxtErr) return payTxtErr;
  }

  var attRes = validateAttachmentInput_(payload);
  if (!attRes.ok) return attRes.error;

  return withPurchaseBillScriptLock_(function() {
    var bills = loadAllPurchaseBills_();
    var target = null;
    for (var i = 0; i < bills.length; i++) {
      if (bills[i].billId === billId) { target = bills[i]; break; }
    }
    if (!target) return errorResponse_('NOT_FOUND', 'Purchase Bill "' + billId + '" not found.');
    var expectedPayUpdatedAt = purchaseTrim_(payload.expectedUpdatedAt);
    if (expectedPayUpdatedAt && target.updatedAt && String(target.updatedAt) !== expectedPayUpdatedAt) {
      return errorResponse_('CONCURRENT_MODIFICATION', 'Purchase Bill "' + billId + '" was updated by another user. Please refresh and retry.');
    }

    var appStatus = getEffectiveBillApprovalStatus_(target);
    var payStatus = getEffectiveBillPaymentStatus_(target);
    if ((appStatus !== 'CLEARED' && appStatus !== 'Approved / Cleared') || target.recordState === 'REVERSED') {
      return errorResponse_('BILL_NOT_APPROVED', 'Only Finance-Cleared Purchase Bills can receive payments (current approval status: ' + appStatus + ').');
    }
    if (payStatus === 'Paid') {
      return errorResponse_('ALREADY_PAID', 'Bill "' + billId + '" is already fully Paid.');
    }

    var currentBalance = Math.max(0, purchaseRound2_(target.totalAmount - (Number(target.paidAmount) || 0)));
    if (amount > currentBalance + 0.01) {
      return errorResponse_('OVERPAYMENT_BLOCKED',
        'Payment amount ' + amount + ' exceeds remaining balance due (' + currentBalance + ') on bill ' + billId + '.');
    }

    if (attRes.attachmentFileId) {
      var payAttErr = verifyAttachmentLinkOwnership_(
        attRes.attachmentFileId, userProfile, target.department || '', 'BILL', target.billId,
        [target.attachmentFileId], bills, loadAllPurchaseRequests_()
      );
      if (payAttErr) return payAttErr;
    }

    var newPaid = purchaseRound2_((Number(target.paidAmount) || 0) + amount);
    var newBalance = Math.max(0, purchaseRound2_(target.totalAmount - newPaid));
    var fromPayStatus = payStatus;
    var toPayStatus = newBalance <= 0.005 ? 'Paid' : 'Partially Paid';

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
      settlementType: target.category === 'COURIER_CHARGES' ? 'CREDIT_TRANSFER_SETTLEMENT' : (toPayStatus === 'Paid' ? 'FULL' : 'PARTIAL'),
      attachmentFileId: attRes.attachmentFileId,
      attachmentUrl: attRes.attachmentUrl,
      attachmentName: attRes.attachmentName,
      notes: notes,
      recordedBy: userProfile.email,
      recordedAt: purchaseNowIso_()
    };

    var prevPaymentsPropBackup = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.PURCHASE_PAYMENTS_STORE);
    var payPersistRes = persistPurchasePayment_(payRecord);
    if (payPersistRes && !payPersistRes.ok) {
      return payPersistRes.error;
    }

    var updatedBill = JSON.parse(JSON.stringify(target));
    updatedBill.approvalStatus = 'CLEARED';
    updatedBill.paidAmount = newPaid;
    updatedBill.balanceDue = newBalance;
    updatedBill.paymentOnlyStatus = toPayStatus;
    updatedBill.paymentStatus = toPayStatus;
    updatedBill.settlementStatus = toPayStatus === 'Paid' ? 'SETTLED' : 'PARTIALLY_SETTLED';
    updatedBill.recordState = 'LOCKED_PAID';
    if (method === 'CREDIT_TRANSFER' || updatedBill.category === 'COURIER_CHARGES') {
      updatedBill.creditTransferBankRef = ref;
    }
    updatedBill.updatedBy = userProfile.email;
    updatedBill.updatedAt = purchaseNowIso_();

    var billAfterPayPersistRes = persistPurchaseBill_(updatedBill, bills);
    if (billAfterPayPersistRes && !billAfterPayPersistRes.ok) {
      try {
        if (prevPaymentsPropBackup !== null && prevPaymentsPropBackup !== undefined) {
          PropertiesService.getScriptProperties().setProperty(PROP_KEYS.PURCHASE_PAYMENTS_STORE, prevPaymentsPropBackup);
        } else {
          PropertiesService.getScriptProperties().deleteProperty(PROP_KEYS.PURCHASE_PAYMENTS_STORE);
        }
      } catch (eRb) {}
      return billAfterPayPersistRes.error;
    }
    if (updatedBill.prId) {
      syncLinkedPrTotals_(updatedBill.prId, loadAllPurchaseBills_(), loadAllPurchaseRequests_(), userProfile);
    }

    appendPurchaseAuditEvent_(userProfile, 'PAYMENT', payRecord.paymentId, 'PAYMENT_RECORDED',
      fromPayStatus, toPayStatus, amount, updatedBill.billId + (updatedBill.poRef ? (',' + updatedBill.poRef) : ''),
      'Paid ' + amount + ' via ' + method + ' (Ref: ' + ref + ')');

    return {
      ok: true,
      data: { payment: payRecord, bill: updatedBill },
      message: 'Payment ' + payRecord.paymentId + ' recorded (' + toPayStatus + ').'
    };
  }, 'Purchase Bill ledger lock busy. Please retry.');
}

function reverseOrCorrectPurchaseBillForUser_(userProfile, payload) {
  var authErr = enforcePurchaseFinanceAccess_(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var billId = purchaseTrim_(payload.billId);
  var reason = purchaseTrim_(payload.correctionReason);
  if (!billId || !reason) {
    return errorResponse_('INVALID_INPUT', 'Bill ID and an explicit correction/reversal reason are required.');
  }
  if (typeof validateFreeTextFields_ === 'function') {
    var revTxtErr = validateFreeTextFields_([
      [billId, 'Bill ID', 60, false],
      [reason, 'Correction / reversal reason', 1000, true]
    ]);
    if (revTxtErr) return revTxtErr;
  }
  if (billId.indexOf('DEMO-') === 0) {
    return errorResponse_('DEMO_ISOLATED', 'Demo Sample PDF fixtures cannot be reversed in the live ledger.');
  }

  return withPurchaseBillScriptLock_(function() {
    var bills = loadAllPurchaseBills_();
    var target = null;
    for (var i = 0; i < bills.length; i++) {
      if (bills[i].billId === billId) { target = bills[i]; break; }
    }
    if (!target) return errorResponse_('NOT_FOUND', 'Purchase Bill "' + billId + '" not found.');
    var expectedPayUpdatedAt = purchaseTrim_(payload.expectedUpdatedAt);
    if (expectedPayUpdatedAt && target.updatedAt && String(target.updatedAt) !== expectedPayUpdatedAt) {
      return errorResponse_('CONCURRENT_MODIFICATION', 'Purchase Bill "' + billId + '" was updated by another user. Please refresh and retry.');
    }
    if (target.recordState === 'REVERSED' || getEffectiveBillApprovalStatus_(target) === 'Reversed') {
      return errorResponse_('ALREADY_REVERSED', 'Bill "' + billId + '" is already reversed.');
    }

    var revBill = JSON.parse(JSON.stringify(target));
    var fromStatus = getEffectiveBillApprovalStatus_(revBill);
    var nowIso = purchaseNowIso_();
    revBill.approvalStatus = 'Reversed';
    revBill.paymentOnlyStatus = 'Reversed';
    revBill.paymentStatus = 'Reversed';
    revBill.recordState = 'REVERSED';
    revBill.notes = (revBill.notes ? (revBill.notes + ' | ') : '') + '[Reversed] ' + reason;
    revBill.updatedBy = userProfile.email;
    revBill.updatedAt = nowIso;

    var prevBillsPropRev = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.PURCHASE_BILLS_STORE);
    var prevPaysPropRev = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.PURCHASE_PAYMENTS_STORE);
    var prevOrdersPropRev = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.PURCHASE_ORDERS_STORE);
    var prevOrderLinesPropRev = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.PURCHASE_ORDER_LINES_STORE);

    // If payments already existed on a reversed bill, record an offsetting negative reversal payment ledger line
    if ((Number(revBill.paidAmount) || 0) > 0) {
      var revPayPersistRes = persistPurchasePayment_({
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
      if (revPayPersistRes && !revPayPersistRes.ok) {
        return revPayPersistRes.error;
      }
    }

    var rollbackRevStores = function() {
      try {
        var sp = PropertiesService.getScriptProperties();
        if (prevBillsPropRev !== null && prevBillsPropRev !== undefined) sp.setProperty(PROP_KEYS.PURCHASE_BILLS_STORE, prevBillsPropRev);
        else sp.deleteProperty(PROP_KEYS.PURCHASE_BILLS_STORE);
        if (prevPaysPropRev !== null && prevPaysPropRev !== undefined) sp.setProperty(PROP_KEYS.PURCHASE_PAYMENTS_STORE, prevPaysPropRev);
        else sp.deleteProperty(PROP_KEYS.PURCHASE_PAYMENTS_STORE);
        if (prevOrdersPropRev !== null && prevOrdersPropRev !== undefined) sp.setProperty(PROP_KEYS.PURCHASE_ORDERS_STORE, prevOrdersPropRev);
        else sp.deleteProperty(PROP_KEYS.PURCHASE_ORDERS_STORE);
        if (prevOrderLinesPropRev !== null && prevOrderLinesPropRev !== undefined) sp.setProperty(PROP_KEYS.PURCHASE_ORDER_LINES_STORE, prevOrderLinesPropRev);
        else sp.deleteProperty(PROP_KEYS.PURCHASE_ORDER_LINES_STORE);
      } catch (eRbRev) {}
    };

    var replacementBill = null;
    if (payload.replacement && typeof payload.replacement === 'object') {
      var repPayload = JSON.parse(JSON.stringify(payload.replacement));
      repPayload.billNumber = purchaseTrim_(repPayload.billNumber) || (target.billNumber + '-CORR');
      var revStep1Res = persistPurchaseBill_(revBill, bills);
      if (revStep1Res && !revStep1Res.ok) {
        rollbackRevStores();
        return revStep1Res.error;
      }
      var saveRep = savePurchaseBillForUser_(userProfile, repPayload);
      if (!saveRep.ok) {
        rollbackRevStores();
        return saveRep;
      }
      replacementBill = saveRep.data;
      replacementBill.supersedesBillId = revBill.billId;
      var latestBills = loadAllPurchaseBills_();
      var repLinkRes = persistPurchaseBill_(replacementBill, latestBills);
      if (repLinkRes && !repLinkRes.ok) {
        rollbackRevStores();
        return repLinkRes.error;
      }
      revBill.reversedById = replacementBill.billId;
      var revLinkRes = persistPurchaseBill_(revBill, loadAllPurchaseBills_());
      if (revLinkRes && !revLinkRes.ok) {
        rollbackRevStores();
        return revLinkRes.error;
      }
    } else {
      var revOnlyRes = persistPurchaseBill_(revBill, bills);
      if (revOnlyRes && !revOnlyRes.ok) {
        rollbackRevStores();
        return revOnlyRes.error;
      }
    }

    var latestBillsRev = loadAllPurchaseBills_();
    var revSyncWarnings = [];
    if (revBill.prId) {
      if (typeof executeCrossWorkbookSyncWithRecovery_ === 'function') {
        var prRevSync = executeCrossWorkbookSyncWithRecovery_(userProfile, 'SYNC_PR_TOTALS', revBill.prId, revBill.billId,
          function() { return syncLinkedPrTotals_(revBill.prId, latestBillsRev, loadAllPurchaseRequests_(), userProfile); },
          { prId: revBill.prId, billId: revBill.billId });
        if (prRevSync && prRevSync.ok === false && prRevSync.error) revSyncWarnings.push(prRevSync.error);
      } else {
        syncLinkedPrTotals_(revBill.prId, latestBillsRev, loadAllPurchaseRequests_(), userProfile);
      }
    }
    var revPoTargets = [];
    if (revBill.poId || revBill.poRef) revPoTargets.push(revBill.poId || revBill.poRef);
    if (replacementBill && (replacementBill.poId || replacementBill.poRef)) {
      var repPoTgt = replacementBill.poId || replacementBill.poRef;
      if (revPoTargets.indexOf(repPoTgt) === -1) revPoTargets.push(repPoTgt);
    }
    for (var rpi = 0; rpi < revPoTargets.length; rpi++) {
      (function(poTarget) {
        if (typeof executeCrossWorkbookSyncWithRecovery_ === 'function') {
          var poRevSync = executeCrossWorkbookSyncWithRecovery_(userProfile, 'SYNC_PO_BILLING_TOTALS', poTarget, revBill.billId,
            function() { return syncPurchaseOrderBillingTotals_(poTarget, latestBillsRev); },
            { poTarget: poTarget, billId: revBill.billId });
          if (poRevSync && poRevSync.ok === false && poRevSync.error) revSyncWarnings.push(poRevSync.error);
        } else if (typeof syncPurchaseOrderBillingTotals_ === 'function') {
          syncPurchaseOrderBillingTotals_(poTarget, latestBillsRev);
        }
      })(revPoTargets[rpi]);
    }

    appendPurchaseAuditEvent_(userProfile, 'CORRECTION', revBill.billId, 'BILL_REVERSED',
      fromStatus, 'Reversed', revBill.totalAmount,
      replacementBill ? ('ReplacedBy:' + replacementBill.billId) : '', reason);

    return {
      ok: true,
      data: { reversedBill: revBill, replacementBill: replacementBill },
      syncWarnings: revSyncWarnings,
      message: 'Reversed bill ' + revBill.billId + (replacementBill ? (' and created replacement ' + replacementBill.billId) : '') + '.'
    };
  }, 'Purchase Bill ledger lock busy. Please retry.');
}

// ─── 7. Purchase Request (PR) Creation, State Machine & PO/Bill Linkage ─────

function savePurchaseRequestForUser_(userProfile, payload) {
  var authErr = (typeof enforcePurchaseRequestsAccess_ === 'function') ? enforcePurchaseRequestsAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var rawEditPrId = purchaseTrim_(payload.prId);
  var prActorLower = purchaseTrim_(userProfile && userProfile.email).toLowerCase();
  var blockedPrStatuses = ['Finance Review', 'Approved', 'Ordered', 'Bill Received', 'Partially Paid', 'Paid', 'Rejected', 'Cancelled', 'Returned for Correction'];
  if (payload.approvedBy || payload.approvedAt || payload.financeReviewer || payload.financeReviewedAt ||
      payload.returnedBy || payload.returnedAt || payload.linkedPoRef ||
      (payload.poCommittedAmount !== undefined && payload.poCommittedAmount !== '' && Number(payload.poCommittedAmount) > 0) ||
      (payload.billedAmountTotal !== undefined && payload.billedAmountTotal !== '' && Number(payload.billedAmountTotal) > 0) ||
      (payload.paidAmountTotal !== undefined && payload.paidAmountTotal !== '' && Number(payload.paidAmountTotal) > 0) ||
      (payload.requesterEmail && !rawEditPrId && purchaseTrim_(payload.requesterEmail).toLowerCase() !== prActorLower) ||
      (payload.createdBy && !rawEditPrId && purchaseTrim_(payload.createdBy).toLowerCase() !== prActorLower) ||
      (payload.status && blockedPrStatuses.indexOf(purchaseTrim_(payload.status)) !== -1)) {
    return errorResponse_('PAYLOAD_TAMPERING_DETECTED', 'PR approval, PO linkage, billing totals, and requester identity fields cannot be injected or spoofed.');
  }
  if (Boolean(payload.isDemoRecord) || (rawEditPrId && rawEditPrId.indexOf('DEMO-') === 0)) {
    return errorResponse_('DEMO_ISOLATED', 'Demo Sample PDF PR fixtures cannot be posted or modified as live Purchase Requests.');
  }

  var isFinance = canAccessPurchaseFinance_(userProfile);
  var requestedDept = validatePurchaseDepartmentKey_(payload.department || userProfile.division);
  if (!requestedDept) {
    return errorResponse_('INVALID_INPUT', 'A valid requesting department is required.');
  }

  if (!isFinance) {
    var userDept = validatePurchaseDepartmentKey_(userProfile.division);
    if (!userDept || requestedDept !== userDept) {
      return errorResponse_('FORBIDDEN', 'Department users can only create or edit Purchase Requests for their own department (' + (userDept || 'Unassigned') + ').');
    }
  }

  var normalizedItems = [];
  if (Array.isArray(payload.items) && payload.items.length > 0) {
    for (var ii = 0; ii < payload.items.length; ii++) {
      var rawIt = payload.items[ii] || {};
      var itName = purchaseTrim_(rawIt.itemName || rawIt.itemTitle);
      var itSpec = purchaseTrim_(rawIt.specification);
      var itUom = purchaseTrim_(rawIt.uom) || 'Nos';
      var rawItQty = Number(rawIt.quantity);
      var itRate = (rawIt.rate !== undefined && rawIt.rate !== '') ? purchaseRound2_(Number(rawIt.rate)) : 0;
      if (!itName) return errorResponse_('INVALID_INPUT', 'Item row ' + (ii + 1) + ': Item name is required.');
      if (typeof validateFreeTextFields_ === 'function') {
        var itTxtErr = validateFreeTextFields_([
          [itName, 'Item row ' + (ii + 1) + ' name', 200, false],
          [itSpec, 'Item row ' + (ii + 1) + ' specification', 500, true],
          [itUom, 'Item row ' + (ii + 1) + ' UOM', 40, false]
        ]);
        if (itTxtErr) return itTxtErr;
      }
      if (!isFinite(rawItQty) || Math.floor(rawItQty) !== rawItQty || rawItQty < 1) {
        return errorResponse_('INVALID_INPUT', 'Item row ' + (ii + 1) + ': Quantity must be a whole number of at least 1.');
      }
      var itQty = Math.round(rawItQty);
      if (!isFinite(itRate) || itRate < 0) return errorResponse_('INVALID_INPUT', 'Item row ' + (ii + 1) + ': Unit Price cannot be negative.');
      var itAmt = purchaseRound2_(itQty * itRate);
      if (rawIt.amount !== undefined && rawIt.amount !== '' && rawIt.amount !== null) {
        var rawRowAmt = Number(rawIt.amount);
        if (!isFinite(rawRowAmt) || Math.abs(purchaseRound2_(rawRowAmt) - itAmt) > 0.05) {
          return errorResponse_('INVALID_INPUT', 'Item row ' + (ii + 1) + ': Line amount does not match Quantity x Unit Price.');
        }
      }
      normalizedItems.push({
        itemName: itName,
        specification: itSpec,
        uom: itUom,
        quantity: itQty,
        rate: itRate,
        amount: itAmt,
        bomStableKey: purchaseTrim_(rawIt.bomStableKey),
        partNumber: purchaseTrim_(rawIt.partNumber),
        mouldNo: purchaseTrim_(rawIt.mouldNo),
        groupLabel: purchaseTrim_(rawIt.groupLabel)
      });
    }
  } else {
    var singleTitle = purchaseTrim_(payload.itemTitle);
    var singleSpec = purchaseTrim_(payload.specification);
    var singleUom = purchaseTrim_(payload.uom) || 'Nos';
    var rawSingleQty = Number(payload.quantity);
    var singleUnit = payload.estimatedUnitPrice !== undefined && payload.estimatedUnitPrice !== ''
      ? purchaseRound2_(Number(payload.estimatedUnitPrice))
      : 0;
    if (!singleTitle) return errorResponse_('INVALID_INPUT', 'At least one complete item row is required.');
    if (typeof validateFreeTextFields_ === 'function') {
      var singleTxtErr = validateFreeTextFields_([
        [singleTitle, 'Item name', 200, false],
        [singleSpec, 'Item specification', 500, true],
        [singleUom, 'Item UOM', 40, false]
      ]);
      if (singleTxtErr) return singleTxtErr;
    }
    if (!isFinite(rawSingleQty) || Math.floor(rawSingleQty) !== rawSingleQty || rawSingleQty < 1) {
      return errorResponse_('INVALID_INPUT', 'Requested quantity must be a whole number of at least 1.');
    }
    var singleQty = Math.round(rawSingleQty);
    if (!isFinite(singleUnit) || singleUnit < 0) return errorResponse_('INVALID_INPUT', 'Estimated unit price cannot be negative.');
    normalizedItems.push({
      itemName: singleTitle,
      specification: singleSpec,
      uom: singleUom,
      quantity: singleQty,
      rate: singleUnit,
      amount: purchaseRound2_(singleQty * singleUnit),
      bomStableKey: purchaseTrim_(payload.bomStableKey),
      partNumber: purchaseTrim_(payload.partNumber),
      mouldNo: purchaseTrim_(payload.mouldNo),
      groupLabel: purchaseTrim_(payload.groupLabel)
    });
  }

  var qty = 0;
  var subtotalBeforeDiscount = 0;
  var collectedBomKeys = [];
  for (var ni = 0; ni < normalizedItems.length; ni++) {
    qty = Math.round(qty + normalizedItems[ni].quantity);
    subtotalBeforeDiscount = purchaseRound2_(subtotalBeforeDiscount + normalizedItems[ni].amount);
    if (normalizedItems[ni].bomStableKey && collectedBomKeys.indexOf(normalizedItems[ni].bomStableKey) === -1) {
      collectedBomKeys.push(normalizedItems[ni].bomStableKey);
    }
  }
  if (purchaseTrim_(payload.bomStableKey) && collectedBomKeys.indexOf(purchaseTrim_(payload.bomStableKey)) === -1) {
    collectedBomKeys.push(purchaseTrim_(payload.bomStableKey));
  }
  var rawPrDiscPct = (payload.discountPct !== undefined && payload.discountPct !== '' && payload.discountPct !== null)
    ? Number(payload.discountPct) : 0;
  if (!isFinite(rawPrDiscPct) || rawPrDiscPct < 0 || rawPrDiscPct > 100) {
    return errorResponse_('INVALID_INPUT', 'PR Discount % must be between 0 and 100.');
  }
  var prDiscPct = purchaseRound2_(rawPrDiscPct);
  var prDiscAmt = 0;
  if (prDiscPct > 0) {
    prDiscAmt = purchaseRound2_(subtotalBeforeDiscount * (prDiscPct / 100));
  } else if (payload.discountAmount !== undefined && payload.discountAmount !== '' && payload.discountAmount !== null) {
    var rawPrDiscAmt = Number(payload.discountAmount);
    if (!isFinite(rawPrDiscAmt) || rawPrDiscAmt < 0 || rawPrDiscAmt > subtotalBeforeDiscount + 0.01) {
      return errorResponse_('INVALID_INPUT', 'PR Discount amount cannot be negative or exceed subtotal.');
    }
    prDiscAmt = purchaseRound2_(rawPrDiscAmt);
  }
  var estTotal = Math.max(0, purchaseRound2_(subtotalBeforeDiscount - prDiscAmt));
  if (payload.estimatedTotal !== undefined && payload.estimatedTotal !== '' && payload.estimatedTotal !== null) {
    var rawPrTotal = Number(payload.estimatedTotal);
    if (!isFinite(rawPrTotal) || rawPrTotal < 0 || (Math.abs(purchaseRound2_(rawPrTotal) - estTotal) > 0.05 && Math.abs(purchaseRound2_(rawPrTotal) - subtotalBeforeDiscount) > 0.05)) {
      return errorResponse_('INVALID_INPUT', 'PR estimated total must match the net item row total (' + estTotal + ').');
    }
  }
  var itemTitle = normalizedItems.length === 1
    ? normalizedItems[0].itemName
    : (normalizedItems[0].itemName + ' (+' + (normalizedItems.length - 1) + ' more)');
  var specification = normalizedItems.map(function(it) {
    return it.itemName + (it.specification ? (' [' + it.specification + ']') : '') + ' × ' + it.quantity + ' ' + it.uom;
  }).join('; ');
  var uomSummary = normalizedItems.length === 1 ? normalizedItems[0].uom : 'Mixed';
  var estUnit = normalizedItems.length === 1 ? normalizedItems[0].rate : (qty > 0 ? purchaseRound2_(estTotal / qty) : 0);
  var reason = purchaseTrim_(payload.reason);
  var neededByDate = parsePurchaseDateIso_(payload.neededByDate);
  var category = purchaseTrim_(payload.category).toUpperCase() || 'OTHER';
  var mouldNo = purchaseTrim_(payload.mouldNo);

  if (PURCHASE_CONSTANTS.PR_CATEGORIES.indexOf(category) === -1) {
    return errorResponse_('INVALID_INPUT', 'Unsupported Purchase Request category "' + category + '".');
  }
  if (category === 'MOULD_COMPONENT' && !mouldNo) {
    return errorResponse_('INVALID_INPUT', 'Mould Number is required when Category is MOULD_COMPONENT.');
  }
  if (!reason) return errorResponse_('INVALID_INPUT', 'Business justification / reason is required.');
  if (typeof validateFreeTextFields_ === 'function') {
    var prTxtErr = validateFreeTextFields_([
      [reason, 'Business justification / reason', 1000, true],
      [payload.requesterName, 'Requester name', 120, false],
      [mouldNo, 'Mould number', 60, false],
      [payload.projectId, 'Project ID', 60, false],
      [payload.jobNumber, 'Job number', 60, false]
    ]);
    if (prTxtErr) return prTxtErr;
  }
  if (!neededByDate) return errorResponse_('INVALID_INPUT', 'Valid Need By Date (YYYY-MM-DD) is required.');
  var todayIso = purchaseTodayIso_();
  if (neededByDate < todayIso) {
    return errorResponse_('INVALID_INPUT', 'Need By Date cannot be in the past. Please select today (' + todayIso + ') or a future date.');
  }

  var attRes = validateAttachmentInput_(payload);
  if (!attRes.ok) return attRes.error;

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Purchase Bill ledger lock busy. Please retry.');
  }
  try {
    var prs = loadAllPurchaseRequests_();
    var catalogs = loadPurchaseReferenceCatalogs_(loadAllPurchaseBills_(), prs);
    var linkErr = validateExplicitRecordLinks_(payload, catalogs, { allowCustomMouldNo: true });
    if (linkErr) return linkErr;

    var editPrId = rawEditPrId;
    var existing = null;
    if (editPrId) {
      for (var i = 0; i < prs.length; i++) {
        if (prs[i].prId === editPrId) { existing = prs[i]; break; }
      }
      if (!existing) return errorResponse_('NOT_FOUND', 'Purchase Request "' + editPrId + '" was not found.');
      if (payload.requesterEmail && purchaseTrim_(payload.requesterEmail).toLowerCase() !== purchaseTrim_(existing.requesterEmail).toLowerCase()) {
        return errorResponse_('PAYLOAD_TAMPERING_DETECTED', 'PR requesterEmail cannot be reassigned during edit.');
      }
      if (!isFinance) {
        if (existing.department !== requestedDept) {
          return errorResponse_('FORBIDDEN', 'You cannot modify another department\'s Purchase Request.');
        }
        var prOwnerReq = purchaseTrim_(existing.requesterEmail).toLowerCase();
        var prOwnerCre = purchaseTrim_(existing.createdBy).toLowerCase();
        var prActor = purchaseTrim_(userProfile.email).toLowerCase();
        if ((prOwnerReq || prOwnerCre) && prActor !== prOwnerReq && prActor !== prOwnerCre) {
          return errorResponse_('FORBIDDEN', 'Department users can only modify their own Purchase Requests.');
        }
      }
      if (existing.status !== 'Draft' && existing.status !== 'Submitted' && existing.status !== 'Returned for Correction') {
        return errorResponse_('RECORD_LOCKED', 'Approved, Ordered, Rejected, Cancelled, or Settled Purchase Requests cannot be silently edited.');
      }
      var expectedPrUpdatedAt = purchaseTrim_(payload.expectedUpdatedAt);
      if (expectedPrUpdatedAt && existing.updatedAt && String(existing.updatedAt) !== expectedPrUpdatedAt) {
        return errorResponse_('CONCURRENT_MODIFICATION', 'Purchase Request "' + editPrId + '" was updated by another user. Please refresh and retry.');
      }
    }

    var prAllowedAttIds = existing ? [existing.attachmentFileId || extractDriveFileIdFromRef_('', existing.attachmentUrl)].filter(Boolean) : [];
    var prAttErr = verifyAttachmentLinkOwnership_(
      attRes.attachmentFileId, userProfile, requestedDept, 'PR', editPrId, prAllowedAttIds, loadAllPurchaseBills_(), prs);
    if (prAttErr) return prAttErr;

    var submitNow = Boolean(payload.submitNow);
    var prevStatus = existing ? existing.status : '';
    var newStatus = submitNow ? 'Submitted' : (existing ? existing.status : 'Draft');
    var nowIso = purchaseNowIso_();
    var reqActorName = purchaseTrim_(payload.requesterName) || (existing ? existing.requesterName : '') || getPrActorDisplayName_(userProfile);
    var reqActorRole = (existing && existing.requesterRole) ? existing.requesterRole : getPrActorRoleTitle_(userProfile, 'REQUESTER');
    var preservedHistory = (existing && Array.isArray(existing.approvalHistory)) ? existing.approvalHistory.slice() : [];

    var prRecord = {
      prId: existing ? existing.prId : purchaseGenId_('PR'),
      department: requestedDept,
      requesterEmail: existing ? existing.requesterEmail : userProfile.email,
      requesterName: reqActorName,
      requesterRole: reqActorRole,
      submittedAt: (submitNow && prevStatus !== 'Submitted') ? nowIso : (existing ? (existing.submittedAt || '') : ''),
      category: category,
      itemTitle: itemTitle,
      specification: specification,
      quantity: qty,
      uom: uomSummary,
      estimatedUnitPrice: estUnit,
      estimatedTotal: estTotal,
      items: normalizedItems,
      itemCount: normalizedItems.length,
      totalQuantity: qty,
      currency: PURCHASE_CONSTANTS.CURRENCIES.indexOf(purchaseTrim_(payload.currency).toUpperCase()) !== -1
        ? purchaseTrim_(payload.currency).toUpperCase() : 'INR',
      reason: reason,
      neededByDate: neededByDate,
      projectId: purchaseTrim_(payload.projectId) || ((mouldNo && catalogs.projectByMouldNorm && catalogs.projectByMouldNorm[mouldNo.toLowerCase()]) ? catalogs.projectByMouldNorm[mouldNo.toLowerCase()].projectId : ''),
      jobNumber: purchaseTrim_(payload.jobNumber),
      mouldNo: mouldNo,
      bomStableKey: purchaseTrim_(payload.bomStableKey) || (collectedBomKeys[0] || ''),
      bomComponentKeys: collectedBomKeys,
      formNo: purchaseTrim_(payload.formNo) || (existing && existing.formNo) || 'DIN/F/PRD/02',
      revNo: purchaseTrim_(payload.revNo) || (existing && existing.revNo) || '00',
      issueNo: purchaseTrim_(payload.issueNo) || (existing && existing.issueNo) || '00',
      effectiveDate: parsePurchaseDateIso_(payload.effectiveDate) || (existing && existing.effectiveDate) || '2023-07-01',
      regNo: purchaseTrim_(payload.regNo) || (existing && existing.regNo) || '',
      prDate: parsePurchaseDateIso_(payload.prDate) || (existing && existing.prDate) || purchaseTodayIso_(),
      proposedSupplier: purchaseTrim_(payload.proposedSupplier) || (existing && existing.proposedSupplier) || '',
      purposeMode: (purchaseTrim_(payload.purposeMode).toUpperCase() === 'GENERAL' ? 'GENERAL' : (mouldNo ? 'MOULD' : (purchaseTrim_(payload.purposeMode).toUpperCase() || 'GENERAL'))),
      quotationNo: purchaseTrim_(payload.quotationNo) || (existing && existing.quotationNo) || '',
      discountPct: prDiscPct,
      discountAmount: prDiscAmt,
      subtotalBeforeDiscount: subtotalBeforeDiscount,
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
      financeReviewer: existing ? (existing.financeReviewer || '') : '',
      financeReviewerName: existing ? (existing.financeReviewerName || '') : '',
      financeReviewerRole: existing ? (existing.financeReviewerRole || '') : '',
      financeReviewedAt: existing ? (existing.financeReviewedAt || '') : '',
      financeReviewNotes: existing ? (existing.financeReviewNotes || '') : '',
      returnNote: (submitNow && prevStatus === 'Returned for Correction') ? '' : (existing ? (existing.returnNote || '') : ''),
      returnedBy: existing ? (existing.returnedBy || '') : '',
      returnedByName: existing ? (existing.returnedByName || '') : '',
      returnedRole: existing ? (existing.returnedRole || '') : '',
      returnedAt: existing ? (existing.returnedAt || '') : '',
      rejectionReason: existing ? (existing.rejectionReason || '') : '',
      rejectedBy: existing ? (existing.rejectedBy || '') : '',
      rejectedByName: existing ? (existing.rejectedByName || '') : '',
      rejectedRole: existing ? (existing.rejectedRole || '') : '',
      rejectedAt: existing ? (existing.rejectedAt || '') : '',
      approvedBy: existing ? (existing.approvedBy || '') : '',
      approvedByName: existing ? (existing.approvedByName || '') : '',
      approvedRole: existing ? (existing.approvedRole || '') : '',
      approvedAt: existing ? (existing.approvedAt || '') : '',
      approvalHistory: preservedHistory,
      createdBy: existing ? existing.createdBy : userProfile.email,
      createdAt: existing ? existing.createdAt : nowIso,
      updatedBy: userProfile.email,
      updatedAt: nowIso
    };
    if (submitNow && (!existing || prevStatus !== 'Submitted')) {
      recordPrApprovalEvent_(
        prRecord,
        'REQUESTED',
        prevStatus === 'Returned for Correction' ? 'Resubmitted' : 'Requested / Submitted',
        'Submitted',
        userProfile.email,
        getPrActorDisplayName_(userProfile) || reqActorName,
        reqActorRole,
        nowIso,
        ''
      );
    }

    var auditAction = existing
      ? ((prevStatus === 'Returned for Correction' && newStatus === 'Submitted') ? 'PR_RESUBMITTED' : (submitNow && prevStatus === 'Draft' ? 'PR_SUBMITTED' : 'PR_UPDATED'))
      : (submitNow ? 'PR_CREATED_SUBMITTED' : 'PR_DRAFT_SAVED');

    var prSavePersistRes = persistPurchaseRequest_(prRecord, prs);
    if (prSavePersistRes && !prSavePersistRes.ok) {
      return prSavePersistRes.error;
    }
    bindAttachmentMetaToRecord_([attRes.attachmentFileId], 'PR', prRecord.prId, prRecord.department);
    appendPurchaseAuditEvent_(userProfile, 'PR', prRecord.prId, auditAction,
      prevStatus, prRecord.status,
      prRecord.estimatedTotal, [prRecord.department, prRecord.projectId, prRecord.mouldNo].filter(Boolean).join(','),
      prRecord.itemTitle + ' (Qty ' + prRecord.quantity + ' ' + prRecord.uom + ')');

    var freshAudit = loadAllPurchaseAuditLog_();
    return {
      ok: true,
      data: isFinance ? sanitizePurchaseAttachmentFieldsForClient_(prRecord) : sanitizePrForDepartmentUser_(prRecord, freshAudit),
      message: 'Purchase Request ' + prRecord.prId + ' saved (' + prRecord.status + ').'
    };
  } finally {
    lock.releaseLock();
  }
}

function transitionPurchaseRequestForUser_(userProfile, payload) {
  var authErr = (typeof enforcePurchaseRequestsAccess_ === 'function') ? enforcePurchaseRequestsAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var prId = purchaseTrim_(payload.prId);
  var targetStatus = purchaseTrim_(payload.targetStatus);
  var prNote = purchaseTrim_(payload.note);
  if (!prId || PURCHASE_CONSTANTS.PR_STATUSES.indexOf(targetStatus) === -1) {
    return errorResponse_('INVALID_INPUT', 'Valid Purchase Request ID and target status are required.');
  }
  if (typeof validateFreeTextFields_ === 'function') {
    var prTxtErr = validateFreeTextFields_([
      [prId, 'Purchase Request ID', 60, false],
      [prNote, 'Transition note', 1000, true]
    ]);
    if (prTxtErr) return prTxtErr;
  }
  if (prId.indexOf('DEMO-') === 0 || Boolean(payload.isDemoRecord)) {
    return errorResponse_('DEMO_ISOLATED', 'Demo Sample PDF PR fixtures are isolated and cannot be transitioned or approved.');
  }

  var isFinance = canAccessPurchaseFinance_(userProfile);
  var userDept = validatePurchaseDepartmentKey_(userProfile.division);

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Purchase Bill ledger lock busy. Please retry.');
  }
  try {
    var prs = loadAllPurchaseRequests_();
    var target = null;
    for (var i = 0; i < prs.length; i++) {
      if (prs[i].prId === prId) { target = prs[i]; break; }
    }
    if (!target) return errorResponse_('NOT_FOUND', 'Purchase Request "' + prId + '" was not found.');
    var expectedTrUpdatedAt = purchaseTrim_(payload.expectedUpdatedAt);
    if (expectedTrUpdatedAt && target.updatedAt && String(target.updatedAt) !== expectedTrUpdatedAt) {
      return errorResponse_('CONCURRENT_MODIFICATION', 'Purchase Request "' + prId + '" was updated by another user. Please refresh and retry.');
    }

    var currentStatus = target.status;
    if (currentStatus === targetStatus) {
      return errorResponse_('INVALID_TRANSITION', 'Purchase Request is already in status "' + currentStatus + '".');
    }

    // Segregation of duties & strict allowed transitions
    var allowedMap = {
      'Draft': ['Submitted', 'Cancelled'],
      'Submitted': ['Finance Review', 'Approved', 'Returned for Correction', 'Rejected', 'Cancelled'],
      'Finance Review': ['Approved', 'Returned for Correction', 'Rejected'],
      'Returned for Correction': ['Submitted', 'Cancelled'],
      'Approved': ['Ordered'],
      'Ordered': ['Bill Received'],
      'Bill Received': ['Partially Paid', 'Paid'],
      'Partially Paid': ['Paid']
    };
    if (!allowedMap[currentStatus] || allowedMap[currentStatus].indexOf(targetStatus) === -1) {
      return errorResponse_('INVALID_TRANSITION', 'Cannot transition PR from "' + currentStatus + '" to "' + targetStatus + '".');
    }

    if (!isFinance) {
      if (!userDept || target.department !== userDept) {
        return errorResponse_('FORBIDDEN', 'You can only manage Purchase Requests for your own department.');
      }
      if (targetStatus !== 'Submitted' && targetStatus !== 'Cancelled') {
        return errorResponse_('FORBIDDEN', 'Only Finance / Executive approvers can move PRs to "' + targetStatus + '".');
      }
    }

    var updated = JSON.parse(JSON.stringify(target));
    normalizePrApprovalFields_(updated);
    var nowIso = purchaseNowIso_();
    var note = purchaseTrim_(payload.note);
    var actorName = getPrActorDisplayName_(userProfile);
    var actorRole = getPrActorRoleTitle_(userProfile, targetStatus);
    var auditAction = 'PR_STATUS_CHANGED';

    if (targetStatus === 'Submitted') {
      updated.submittedAt = nowIso;
      if (!updated.requesterRole) updated.requesterRole = actorRole;
      auditAction = (currentStatus === 'Returned for Correction') ? 'PR_RESUBMITTED' : 'PR_SUBMITTED';
      recordPrApprovalEvent_(
        updated,
        'REQUESTED',
        currentStatus === 'Returned for Correction' ? 'Resubmitted' : 'Requested / Submitted',
        'Submitted',
        userProfile.email,
        actorName || updated.requesterName,
        actorRole,
        nowIso,
        note
      );
    } else if (targetStatus === 'Finance Review') {
      updated.financeReviewer = userProfile.email;
      updated.financeReviewerName = actorName;
      updated.financeReviewerRole = actorRole;
      updated.financeReviewedAt = nowIso;
      if (note) updated.financeReviewNotes = note;
      auditAction = 'PR_SENT_TO_FINANCE_REVIEW';
      recordPrApprovalEvent_(
        updated,
        'FINANCE_REVIEW',
        'Finance Review',
        'Finance Review',
        userProfile.email,
        actorName,
        actorRole,
        nowIso,
        note
      );
    } else if (targetStatus === 'Returned for Correction') {
      var retNote = purchaseTrim_(payload.returnNote || note);
      if (!retNote) {
        return errorResponse_('REASON_REQUIRED', 'A mandatory correction note is required when returning a Purchase Request.');
      }
      updated.returnNote = retNote;
      updated.returnedBy = userProfile.email;
      updated.returnedByName = actorName;
      updated.returnedRole = actorRole;
      updated.returnedAt = nowIso;
      updated.financeReviewNotes = retNote;
      auditAction = 'PR_RETURNED';
      recordPrApprovalEvent_(
        updated,
        'RETURNED',
        'Returned for Correction',
        'Returned for Correction',
        userProfile.email,
        actorName,
        actorRole,
        nowIso,
        retNote
      );
    } else if (targetStatus === 'Approved') {
      var selfPrErr = enforcePurchaseSelfApprovalCheck_(
        userProfile,
        [target.requesterEmail, target.createdBy],
        'Purchase Request'
      );
      if (selfPrErr) return selfPrErr;
      if (!validatePurchaseDepartmentKey_(updated.department) || !purchaseTrim_(updated.itemTitle) ||
          !(Number(updated.quantity) > 0) || !purchaseTrim_(updated.reason) || !parsePurchaseDateIso_(updated.neededByDate)) {
        return errorResponse_('INCOMPLETE_PR', 'Incomplete Purchase Request: department, item title, positive quantity, justification, and need by date are required before approval.');
      }
      updated.approvedBy = userProfile.email;
      updated.approvedByName = actorName;
      updated.approvedRole = actorRole;
      updated.approvedAt = nowIso;
      if (note) updated.financeReviewNotes = note;
      auditAction = 'PR_APPROVED';
      recordPrApprovalEvent_(
        updated,
        'APPROVED',
        'Final Approval',
        'Approved',
        userProfile.email,
        actorName,
        actorRole,
        nowIso,
        note
      );
    } else if (targetStatus === 'Rejected') {
      var rejReason = purchaseTrim_(payload.rejectionReason || note);
      if (!rejReason) {
        return errorResponse_('REASON_REQUIRED', 'A rejection reason is required when rejecting a Purchase Request.');
      }
      updated.rejectionReason = rejReason;
      updated.rejectedBy = userProfile.email;
      updated.rejectedByName = actorName;
      updated.rejectedRole = actorRole;
      updated.rejectedAt = nowIso;
      auditAction = 'PR_REJECTED';
      recordPrApprovalEvent_(
        updated,
        'REJECTED',
        'Rejected',
        'Rejected',
        userProfile.email,
        actorName,
        actorRole,
        nowIso,
        rejReason
      );
    } else if (targetStatus === 'Ordered') {
      var poRef = purchaseTrim_(payload.linkedPoRef);
      var poDate = parsePurchaseDateIso_(payload.poDate) || purchaseTodayIso_();
      var poSup = purchaseTrim_(payload.poSupplier);
      var poCommitted = purchaseRound2_(Number(payload.poCommittedAmount));
      if (!poRef) {
        return errorResponse_('PO_REQUIRED', 'Marking a Purchase Request Ordered requires a PO reference.');
      }
      if (!isFinite(poCommitted) || poCommitted <= 0) {
        return errorResponse_('PO_AMOUNT_REQUIRED', 'Provide a positive committed PO amount when converting an approved PR to Ordered.');
      }
      updated.linkedPoRef = poRef;
      updated.poCommittedAmount = poCommitted;
      updated.poDate = poDate;
      updated.poSupplier = poSup;
      auditAction = 'PR_ORDERED_PO_LINKED';
    } else if (targetStatus === 'Bill Received') {
      var billIdLink = purchaseTrim_(payload.billId);
      var bills = loadAllPurchaseBills_();
      var linked = bills.filter(function(b) {
        return (b.prId === prId || (billIdLink && b.billId === billIdLink)) && isBillActiveForTotals_(b);
      });
      if (linked.length === 0) {
        return errorResponse_('BILL_REQUIRED', 'Link an active Purchase Bill before transitioning PR to "Bill Received".');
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
        return b.prId === prId && isBillActiveForTotals_(b);
      });
      updated.linkedBillIds = refreshedBills.map(function(b) { return b.billId; });
      updated.billedAmountTotal = purchaseRound2_(refreshedBills.reduce(function(a, b) { return a + (Number(b.totalAmount) || 0); }, 0));
      auditAction = 'PR_BILL_LINKED';
    } else if (targetStatus === 'Partially Paid') {
      var partialBills = loadAllPurchaseBills_().filter(function(b) {
        return b.prId === prId && isBillActiveForTotals_(b);
      });
      var partialPaidSum = purchaseRound2_(partialBills.reduce(function(a, b) { return a + (Number(b.paidAmount) || 0); }, 0));
      if (partialBills.length === 0 || partialPaidSum <= 0) {
        return errorResponse_('PAYMENT_REQUIRED', 'PR cannot be marked Partially Paid without a posted partial payment on a linked bill.');
      }
      updated.paidAmountTotal = partialPaidSum;
    } else if (targetStatus === 'Paid') {
      var payBills = loadAllPurchaseBills_().filter(function(b) {
        return b.prId === prId && isBillActiveForTotals_(b);
      });
      if (payBills.length === 0 || !payBills.every(function(b) { return getEffectiveBillPaymentStatus_(b) === 'Paid' && b.balanceDue <= 0; })) {
        return errorResponse_('PAYMENT_REQUIRED', 'PR cannot be marked Paid until all linked active Purchase Bills are fully paid.');
      }
      updated.paidAmountTotal = purchaseRound2_(payBills.reduce(function(a, b) { return a + (Number(b.paidAmount) || 0); }, 0));
    } else if (targetStatus === 'Cancelled') {
      auditAction = 'PR_CANCELLED';
      recordPrApprovalEvent_(
        updated,
        'CANCELLED',
        'Cancelled',
        'Cancelled',
        userProfile.email,
        actorName,
        actorRole,
        nowIso,
        note
      );
    }

    updated.status = targetStatus;
    updated.updatedBy = userProfile.email;
    updated.updatedAt = nowIso;
    var prTransPersistRes = persistPurchaseRequest_(updated, prs);
    if (prTransPersistRes && !prTransPersistRes.ok) {
      return prTransPersistRes.error;
    }

    appendPurchaseAuditEvent_(userProfile, 'PR', updated.prId, auditAction,
      currentStatus, targetStatus, updated.poCommittedAmount || updated.estimatedTotal,
      updated.linkedPoRef || updated.linkedBillIds.join(','),
      note || updated.returnNote || updated.rejectionReason || ('Transition to ' + targetStatus));

    var freshAudit = loadAllPurchaseAuditLog_();
    return {
      ok: true,
      data: isFinance ? updated : sanitizePrForDepartmentUser_(updated, freshAudit),
      message: 'Purchase Request ' + updated.prId + ' moved to "' + targetStatus + '".'
    };
  } finally {
    lock.releaseLock();
  }
}

function deletePurchaseRequestForUser_(userProfile, prId) {
  var authErr = (typeof enforcePurchaseRequestsAccess_ === 'function') ? enforcePurchaseRequestsAccess_(userProfile) : enforceAuth_(userProfile);
  if (authErr) return authErr;

  var cleanId = purchaseTrim_(prId);
  if (!cleanId) return errorResponse_('INVALID_INPUT', 'Purchase Request ID is required.');
  if (cleanId.indexOf('DEMO-') === 0) {
    return errorResponse_('DEMO_ISOLATED', 'Demo Sample PDF PR fixtures cannot be deleted.');
  }

  var isFinance = canAccessPurchaseFinance_(userProfile);
  var userDept = validatePurchaseDepartmentKey_(userProfile.division);

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Purchase Bill ledger lock busy. Please retry.');
  }
  try {
    var prs = loadAllPurchaseRequests_();
    var target = null;
    for (var i = 0; i < prs.length; i++) {
      if (prs[i].prId === cleanId) { target = prs[i]; break; }
    }
    if (!target) return errorResponse_('NOT_FOUND', 'Purchase Request "' + cleanId + '" was not found.');

    if (!isFinance) {
      if (!userDept || target.department !== userDept) {
        return errorResponse_('FORBIDDEN', 'You can only delete Draft Purchase Requests for your own department.');
      }
      var delPrReq = purchaseTrim_(target.requesterEmail).toLowerCase();
      var delPrCre = purchaseTrim_(target.createdBy).toLowerCase();
      var delPrActor = purchaseTrim_(userProfile.email).toLowerCase();
      if ((delPrReq || delPrCre) && delPrActor !== delPrReq && delPrActor !== delPrCre) {
        return errorResponse_('FORBIDDEN', 'You can only delete Draft Purchase Requests that you created.');
      }
    }
    if (target.status !== 'Draft') {
      return errorResponse_('INVALID_STATUS', 'Only Draft Purchase Requests can be deleted.');
    }
    if (target.linkedPoRef || (Array.isArray(target.linkedBillIds) && target.linkedBillIds.length > 0)) {
      return errorResponse_('RECORD_LOCKED', 'Purchase Requests linked to a PO or bill cannot be deleted.');
    }

    var remaining = prs.filter(function(r) { return r && r.prId !== cleanId; });
    savePurchaseJsonProp_(PROP_KEYS.PURCHASE_REQUESTS_STORE, remaining);

    var wb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
    if (wb) {
      try {
        var sh = wb.getSheetByName(PURCHASE_SHEET_NAMES.REQUESTS);
        if (sh && sh.getLastRow() > 1) {
          var actualHeaders = ensureSheetHeadersIdempotent_(sh, PURCHASE_REQUEST_HEADERS);
          var idCol = actualHeaders.indexOf(PURCHASE_REQUEST_HEADERS[0]);
          var colToScan = idCol !== -1 ? (idCol + 1) : 1;
          var ids = sh.getRange(2, colToScan, sh.getLastRow() - 1, 1).getValues();
          for (var r = ids.length - 1; r >= 0; r--) {
            if (purchaseTrim_(ids[r][0]) === cleanId) {
              sh.deleteRow(r + 2);
            }
          }
        }
      } catch (eSheet) {
        Logger.log('PurchaseBills: Sheet row delete skipped for PR "' + cleanId + '" (' + eSheet.message + '); removed from ScriptProperties.');
      }
    }

    appendPurchaseAuditEvent_(userProfile, 'PR', cleanId, 'PR_DELETED',
      'Draft', 'Deleted', target.estimatedTotal || 0, '',
      'Deleted Draft Purchase Request (' + (target.itemTitle || cleanId) + ')');
    if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_(PURCHASE_SHEET_NAMES.REQUESTS);
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['PR', 'PB', 'PO', 'OVERVIEW']);
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'PURCHASE_REQUEST_DELETED',
        severity: 'WARN',
        outcome: 'SUCCESS',
        actor: userProfile.email,
        actorKnown: true,
        actorRole: userProfile.role,
        division: userProfile.division || '',
        targetEntity: 'PURCHASE_REQUEST',
        resourceId: cleanId,
        summary: 'Deleted Draft Purchase Request ' + cleanId + '.'
      });
    }

    return {
      ok: true,
      data: { prId: cleanId },
      message: 'Draft Purchase Request ' + cleanId + ' deleted.'
    };
  } finally {
    lock.releaseLock();
  }
}

// ─── 8. Policy Updates, Google Drive Attachment Upload & Finance Export ──────

function updatePurchasePolicyConfigForUser_(userProfile, payload) {
  var authErr = (typeof enforceFinancePolicyAdminAccess_ === 'function')
    ? enforceFinancePolicyAdminAccess_(userProfile, 'Purchase policy update')
    : enforcePurchaseFinanceAccess_(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var days = parseInt(payload.porterCycleDays, 10);
  var soon = parseInt(payload.dueSoonWindowDays, 10);
  var folderId = purchaseTrim_(payload.attachmentsFolderId);

  if (!isFinite(days) || days < 1 || days > 180) {
    return errorResponse_('INVALID_INPUT', 'Porter payment cycle days must be between 1 and 180.');
  }
  if (!isFinite(soon) || soon < 1 || soon > 60) {
    return errorResponse_('INVALID_INPUT', 'Due-soon window days must be between 1 and 60.');
  }
  if (folderId && !/^[A-Za-z0-9_-]{10,120}$/.test(folderId)) {
    return errorResponse_('INVALID_INPUT', 'Attachments Google Drive folder ID format is invalid.');
  }

  return withPurchaseBillScriptLock_(function() {
    var current = getPurchasePolicyConfig_();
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
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['PB', 'PO', 'CAT_PB']);
    appendPurchaseAuditEvent_(userProfile, 'POLICY', 'PURCHASE_POLICY', 'POLICY_UPDATED',
      String(current.porterCycleDays), String(next.porterCycleDays), next.porterCycleDays, '',
      'Updated Porter cycle to ' + next.porterCycleDays + ' days, Due Soon window to ' + next.dueSoonWindowDays + ' days.');
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'PURCHASE_POLICY_UPDATED',
        severity: 'HIGH',
        outcome: 'SUCCESS',
        actor: userProfile.email,
        actorKnown: true,
        actorRole: userProfile.role,
        division: userProfile.division || '',
        targetEntity: 'PURCHASE_POLICY',
        resourceId: 'PURCHASE_POLICY',
        summary: 'Updated Purchase policy (Porter cycle ' + current.porterCycleDays + '->' + next.porterCycleDays + 'd, Due Soon ' + current.dueSoonWindowDays + '->' + next.dueSoonWindowDays + 'd).',
        meta: {
          beforePorterCycleDays: current.porterCycleDays,
          afterPorterCycleDays: next.porterCycleDays,
          beforeDueSoonDays: current.dueSoonWindowDays,
          afterDueSoonDays: next.dueSoonWindowDays,
          attachmentsFolderConfigured: Boolean(next.attachmentsFolderId)
        }
      });
    }

    return { ok: true, data: next, message: 'Purchase policy settings updated.' };
  }, 'Purchase policy configuration lock busy. Please retry.');
}

function provisionPrivatePurchaseAttachmentsFolderForUser_(userProfile) {
  var authErr = (typeof enforceFinancePolicyAdminAccess_ === 'function')
    ? enforceFinancePolicyAdminAccess_(userProfile, 'provision private Drive attachments folder')
    : enforceDivisionAccess_(userProfile, 'FINANCE');
  if (authErr) return authErr;

  if (typeof DriveApp === 'undefined' || !DriveApp || typeof DriveApp.createFolder !== 'function') {
    return errorResponse_('DRIVE_UNAVAILABLE', 'Google Drive service is unavailable in this environment.');
  }

  var current = getPurchasePolicyConfig_();
  if (current && current.attachmentsFolderId) {
    try {
      var existingFolder = DriveApp.getFolderById(current.attachmentsFolderId);
      if (existingFolder) {
        return {
          ok: true,
          data: {
            attachmentsFolderId: current.attachmentsFolderId,
            folderName: typeof existingFolder.getName === 'function' ? existingFolder.getName() : 'KTPL_Purchase_Attachments_Private',
            alreadyConfigured: true
          },
          message: 'Private Drive attachments folder is already configured.'
        };
      }
    } catch (eExist) {}
  }

  var folderName = 'KTPL_Purchase_Attachments_Private';
  var folder = null;
  try {
    folder = DriveApp.createFolder(folderName);
  } catch (eCreate) {
    return errorResponse_('DRIVE_FOLDER_CREATE_FAILED', 'Unable to create private Drive folder: ' + (eCreate && eCreate.message ? eCreate.message : 'Drive error'));
  }
  if (!folder || typeof folder.getId !== 'function') {
    return errorResponse_('DRIVE_FOLDER_CREATE_FAILED', 'Drive folder creation returned no folder ID.');
  }

  if (typeof folder.setSharing === 'function' && DriveApp.Access && DriveApp.Permission) {
    try {
      folder.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    } catch (eAcl) {
      Logger.log('PurchaseBills: folder setSharing warning: ' + eAcl.message);
    }
  }

  var newFolderId = String(folder.getId() || '').trim();
  var next = {
    porterCycleDays: current.porterCycleDays || 15,
    dueSoonWindowDays: current.dueSoonWindowDays || 7,
    defaultCurrency: current.defaultCurrency || 'INR',
    attachmentsFolderId: newFolderId,
    connectBillsToThresholdAlerts: false,
    updatedBy: userProfile.email,
    updatedAt: purchaseNowIso_()
  };

  savePurchaseJsonProp_(PROP_KEYS.PURCHASE_POLICY_CONFIG, next);
  if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['PB', 'PO', 'CAT_PB']);
  appendPurchaseAuditEvent_(userProfile, 'POLICY', 'PURCHASE_POLICY', 'ATTACHMENTS_FOLDER_PROVISIONED',
    '', newFolderId, 0, '',
    'Provisioned private Drive attachments folder "' + folderName + '".');
  if (typeof recordSecurityEvent_ === 'function') {
    recordSecurityEvent_({
      category: 'ADMIN',
      eventType: 'PURCHASE_POLICY_UPDATED',
      severity: 'HIGH',
      outcome: 'SUCCESS',
      actor: userProfile.email,
      actorKnown: true,
      actorRole: userProfile.role,
      division: userProfile.division || '',
      targetEntity: 'PURCHASE_POLICY',
      resourceId: 'PURCHASE_POLICY',
      summary: 'Provisioned private Drive attachments folder for Purchase & PO uploads.',
      meta: { attachmentsFolderConfigured: true }
    });
  }

  return {
    ok: true,
    data: {
      attachmentsFolderId: newFolderId,
      folderName: folderName,
      alreadyConfigured: false
    },
    message: 'Private Drive folder "' + folderName + '" created and configured. You can now upload quotation files.'
  };
}

function uploadPurchaseAttachmentForUser_(userProfile, payload) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var scope = purchaseTrim_(payload.scope).toUpperCase() || 'BILL';
  var isPoQuotationScope = (scope === 'PO_QUOTATION');
  var isBillQuotationScope = (scope === 'BILL_QUOTATION');
  var isQuotationUpload = (isPoQuotationScope || isBillQuotationScope);
  if (isPoQuotationScope) {
    if (typeof enforcePurchaseOrdersAccess_ === 'function') {
      var poAccessErr = enforcePurchaseOrdersAccess_(userProfile);
      if (poAccessErr) return poAccessErr;
    }
    var poCaps = (typeof getPoRoleCapabilities_ === 'function') ? getPoRoleCapabilities_(userProfile) : {};
    if (!poCaps.canCreatePo && !poCaps.canEditPo && !poCaps.canAmendPo) {
      return errorResponse_('FORBIDDEN', 'Only Purchase Department, Finance Department, or Super Admins can upload PO quotation files.');
    }
  } else if (scope === 'PR' && typeof canAccessPurchaseRequests_ === 'function' && !canAccessPurchaseRequests_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Purchase Requests are not enabled for your account scope.');
  } else if (scope !== 'PR' && !canAccessPurchaseBillsDesk_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Finance, Executive, or authorized Purchase Desk users can upload Purchase Bill attachments.');
  }

  var isFinance = canAccessPurchaseFinance_(userProfile);
  var uploaderDept = isFinance
    ? ''
    : (isPoQuotationScope
        ? (validatePurchaseDepartmentKey_(userProfile.division) || getPurchaseDeskDepartmentScope_(userProfile) || 'SUPPLY_CHAIN')
        : (scope === 'PR' ? validatePurchaseDepartmentKey_(userProfile.division) : getPurchaseDeskDepartmentScope_(userProfile)));
  if (!isFinance && !uploaderDept) {
    return errorResponse_('FORBIDDEN', 'Department upload requires an assigned division / department scope.');
  }

  var fileName = purchaseTrim_(payload.fileName);
  var mimeType = purchaseTrim_(payload.mimeType).toLowerCase();
  var b64 = purchaseTrim_(payload.base64Data);
  if (isQuotationUpload && fileName && (!mimeType || mimeType === 'application/octet-stream')) {
    if (/\.pdf$/i.test(fileName)) mimeType = 'application/pdf';
    else if (/\.xlsx$/i.test(fileName)) mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    else if (/\.xls$/i.test(fileName)) mimeType = 'application/vnd.ms-excel';
    else if (/\.csv$/i.test(fileName)) mimeType = 'text/csv';
  }
  var allowedMimes = isQuotationUpload
    ? ['application/pdf', 'text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel',
       'application/msexcel', 'application/x-msexcel', 'application/x-ms-excel', 'application/xls',
       'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
    : ['application/pdf', 'image/png', 'image/jpeg', 'text/csv',
       'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];
  var allowedKinds = isQuotationUpload ? ['PDF', 'XLS', 'XLSX', 'CSV'] : ['PDF', 'PNG', 'JPEG', 'CSV', 'XLSX'];

  if (!fileName || !b64 || allowedMimes.indexOf(mimeType) === -1) {
    return errorResponse_(
      'INVALID_ATTACHMENT',
      isQuotationUpload
        ? 'Provide a valid PDF (.pdf), Excel (.xls/.xlsx), or CSV (.csv) quotation file.'
        : 'Provide a valid PDF, PNG, JPEG, CSV, or XLSX attachment.'
    );
  }
  var bytes = null;
  var resolvedFileKind = '';
  if (typeof validateUploadedFileContent_ === 'function') {
    var upCheck = validateUploadedFileContent_({
      fileName: fileName,
      mimeType: mimeType,
      base64Data: b64,
      allowedKinds: allowedKinds,
      requireExtension: true,
      requireBase64: true
    });
    if (!upCheck.ok) {
      return upCheck.error;
    }
    bytes = upCheck.bytes;
    resolvedFileKind = upCheck.fileKind || '';
  } else {
    if (b64.length > 7000000) {
      return errorResponse_('FILE_TOO_LARGE', 'Attachment exceeds 5 MB upload limit.');
    }
    bytes = Utilities.base64Decode(b64);
    if (bytes.length > 5 * 1024 * 1024) {
      return errorResponse_('FILE_TOO_LARGE', 'Attachment exceeds 5 MB upload limit.');
    }
  }
  if (isQuotationUpload) {
    if (resolvedFileKind === 'PDF') mimeType = 'application/pdf';
    else if (resolvedFileKind === 'XLSX') mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    else if (resolvedFileKind === 'XLS') mimeType = 'application/vnd.ms-excel';
    else if (resolvedFileKind === 'CSV') mimeType = 'text/csv';
  }

  // Fail closed when the designated private attachments folder is not configured
  var policy = getPurchasePolicyConfig_();
  if (!policy || !policy.attachmentsFolderId) {
    return errorResponse_('ATTACHMENT_FOLDER_NOT_CONFIGURED',
      'Purchase attachment Drive folder (attachmentsFolderId) is not configured. Upload blocked in fail-closed mode.');
  }
  if (typeof DriveApp === 'undefined') {
    return errorResponse_('DRIVE_UNAVAILABLE', 'Google Drive service is unavailable in this environment.');
  }

  var safeName = fileName.replace(/[\\/:*?"<>|]+/g, '_');
  var blob = Utilities.newBlob(bytes, mimeType, safeName);
  var folder = null;
  try {
    folder = DriveApp.getFolderById(policy.attachmentsFolderId);
  } catch (eFolder) {
    return errorResponse_('ATTACHMENT_FOLDER_UNAVAILABLE', 'Configured attachments folder could not be accessed.');
  }
  if (!folder) {
    return errorResponse_('ATTACHMENT_FOLDER_UNAVAILABLE', 'Configured attachments folder was not found.');
  }

  var file = folder.createFile(blob);
  if (!file) {
    return errorResponse_('DRIVE_UNAVAILABLE', 'Unable to create private Drive attachment.');
  }

  // Enforce private sharing (no domain/link sharing) when supported by DriveApp
  if (typeof file.setSharing === 'function' && DriveApp.Access && DriveApp.Permission) {
    try {
      file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    } catch (eAcl) {
      try { if (typeof file.setTrashed === 'function') file.setTrashed(true); } catch (eTrash) {}
      return errorResponse_('ATTACHMENT_ACL_FAILED', 'Failed to enforce private access permissions on uploaded file.');
    }
  }

  var fileId = String(file.getId() || '');
  var nowIso = purchaseNowIso_();
  var metaMap = getPurchaseAttachmentMetaMap_();
  metaMap[fileId] = {
    fileId: fileId,
    fileName: file.getName(),
    mimeType: mimeType,
    folderId: policy.attachmentsFolderId,
    scope: scope,
    departmentScope: uploaderDept,
    uploadedBy: userProfile.email,
    uploadedAt: nowIso,
    sentAt: nowIso,
    entityType: '',
    entityId: ''
  };
  savePurchaseAttachmentMetaMap_(metaMap);

  return {
    ok: true,
    data: {
      attachmentFileId: fileId,
      attachmentUrl: '',
      attachmentName: file.getName(),
      mimeType: mimeType,
      fileKind: resolvedFileKind || '',
      hasAttachment: true,
      privacyMode: 'PRIVATE_AUTHENTICATED'
    }
  };
}

/**
 * Authenticated, record-linked attachment download proxy.
 * Never serves arbitrary caller-supplied Drive fileIds without verifying RBAC,
 * department scope, and linkage to an authorized Bill or Purchase Request.
 */
function getPurchaseAttachmentForUser_(userProfile, payload) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var entityType = purchaseTrim_(payload.entityType).toUpperCase();
  var entityId = purchaseTrim_(payload.entityId || payload.poId || payload.billId || payload.prId);
  var attachmentKind = purchaseTrim_(payload.attachmentKind || payload.kind || entityType).toUpperCase();
  var requestedFileId = purchaseTrim_(payload.fileId || payload.attachmentFileId);

  if ((entityType !== 'BILL' && entityType !== 'PR' && entityType !== 'GRN' && entityType !== 'PO') || !entityId) {
    return errorResponse_('INVALID_INPUT', 'Attachment access requires a valid entityType (BILL, PR, GRN, or PO) and entityId.');
  }
  if (entityId.indexOf('DEMO-') === 0) {
    return errorResponse_('DEMO_ISOLATED', 'Demo Sample fixtures have no downloadable live Drive files.');
  }

  var isFinance = canAccessPurchaseFinance_(userProfile);
  var expectedFileId = '';
  var expectedFileName = '';
  var expectedMimeType = '';
  var poContextMeta = null;

  if (entityType === 'PO') {
    if (typeof enforcePurchaseOrdersAccess_ === 'function') {
      var poReadErr = enforcePurchaseOrdersAccess_(userProfile);
      if (poReadErr) return poReadErr;
    }
    var poOrdersList = (typeof loadAllPurchaseOrders_ === 'function') ? loadAllPurchaseOrders_() : [];
    var targetPo = null;
    for (var poi = 0; poi < poOrdersList.length; poi++) {
      if (poOrdersList[poi] && poOrdersList[poi].poId === entityId) { targetPo = poOrdersList[poi]; break; }
    }
    if (!targetPo) return errorResponse_('NOT_FOUND', 'Purchase Order "' + entityId + '" was not found.');
    if (attachmentKind === 'PO_RECEIVED_QUOTATION' && requestedFileId) {
      var recvList = Array.isArray(targetPo.quotationsReceived) ? targetPo.quotationsReceived : [];
      var recvHit = recvList.filter(function(rq) {
        return rq && (rq.attachmentFileId === requestedFileId || rq.fileId === requestedFileId);
      })[0] || null;
      if (!recvHit) {
        return errorResponse_('ATTACHMENT_NOT_FOUND', 'Requested received quotation file was not found on this Purchase Order.');
      }
      expectedFileId = extractDriveFileIdFromRef_(recvHit.attachmentFileId || recvHit.fileId, '');
      expectedFileName = recvHit.attachmentName || recvHit.fileName || 'received-quotation.pdf';
      expectedMimeType = recvHit.mimeType || recvHit.attachmentMimeType || '';
    } else {
      expectedFileId = extractDriveFileIdFromRef_(targetPo.quotationAttachmentFileId, '');
      expectedFileName = targetPo.quotationAttachmentName || '';
      expectedMimeType = targetPo.quotationAttachmentMimeType || '';
    }
    poContextMeta = {
      poNumber: targetPo.poNumber || targetPo.poId,
      quotationNo: targetPo.quotationNo || '',
      quotationDate: targetPo.quotationDate || '',
      supplierName: targetPo.supplierName || ''
    };
    if (!expectedFileId) {
      return errorResponse_('ATTACHMENT_NOT_FOUND', 'No quotation attached to this Purchase Order.');
    }
  } else if (entityType === 'GRN') {
    var canPoEditor = (typeof isPurchaseOrdersEditorRole_ === 'function') && isPurchaseOrdersEditorRole_(userProfile);
    if (!isFinance && !canPoEditor && !canAccessPurchaseBillsDesk_(userProfile)) {
      return errorResponse_('FORBIDDEN', 'Authenticated Finance or Purchase Desk authorization is required to access GRN supplier invoices.');
    }
    var grnsList = (typeof loadAllPurchaseGrns_ === 'function') ? loadAllPurchaseGrns_() : [];
    var targetGrn = null;
    for (var gi = 0; gi < grnsList.length; gi++) {
      if (grnsList[gi] && grnsList[gi].grnId === entityId) { targetGrn = grnsList[gi]; break; }
    }
    if (!targetGrn) return errorResponse_('NOT_FOUND', 'Goods Receipt Note "' + entityId + '" was not found.');
    var isPlantWideGrnPoEditor = Boolean(canPoEditor && (userProfile.isAdmin === true || userProfile.division === 'SUPPLY_CHAIN'));
    if (!isFinance && !isPlantWideGrnPoEditor) {
      var grnDeskDept = getPurchaseDeskDepartmentScope_(userProfile);
      var grnPoDept = '';
      if (typeof loadAllPurchaseOrders_ === 'function' && targetGrn.poId) {
        var grnOrders = loadAllPurchaseOrders_();
        for (var goi = 0; goi < grnOrders.length; goi++) {
          if (grnOrders[goi] && grnOrders[goi].poId === targetGrn.poId) {
            grnPoDept = grnOrders[goi].buyerDepartment || '';
            break;
          }
        }
      }
      if (!grnDeskDept || !grnPoDept || grnPoDept !== grnDeskDept) {
        return errorResponse_('FORBIDDEN', 'You cannot download GRN supplier invoices outside your department scope.');
      }
    }
    expectedFileId = extractDriveFileIdFromRef_(targetGrn.attachmentFileId, '');
    expectedFileName = targetGrn.attachmentName || ('grn-invoice-' + (targetGrn.grnNumber || targetGrn.grnId) + '.pdf');
  } else if (entityType === 'BILL') {
    var billDeskErr = enforcePurchaseBillsDeskAccess_(userProfile);
    if (billDeskErr) return billDeskErr;
    var isQuotationReq = (attachmentKind === 'QUOTATION' || attachmentKind === 'BILL_QUOTATION');
    var isStageReviewerBill = Boolean(
      isFinance ||
      (typeof canApprovePurchaseBillPlantHead_ === 'function' && canApprovePurchaseBillPlantHead_(userProfile)) ||
      (typeof canApprovePurchaseBillDirector_ === 'function' && canApprovePurchaseBillDirector_(userProfile))
    );
    var deskDept = isStageReviewerBill ? '' : getPurchaseDeskDepartmentScope_(userProfile);
    if (!isStageReviewerBill && !deskDept) {
      return errorResponse_('FORBIDDEN', 'Purchase Desk account requires an assigned department scope.');
    }
    var bills = loadAllPurchaseBills_();
    var targetBill = null;
    for (var bi = 0; bi < bills.length; bi++) {
      if (bills[bi] && bills[bi].billId === entityId) { targetBill = bills[bi]; break; }
    }
    if (!targetBill) return errorResponse_('NOT_FOUND', 'Purchase Bill "' + entityId + '" was not found.');
    var isStage1PurchRev = Boolean(
      isQuotationReq &&
      (userProfile.isAdmin === true || userProfile.division === 'SUPPLY_CHAIN') &&
      typeof canPurchaseReviewPurchaseBill_ === 'function' &&
      canPurchaseReviewPurchaseBill_(userProfile) &&
      (function() {
        var stB = getEffectiveBillApprovalStatus_(targetBill);
        return stB === 'PURCHASE_REVIEW' ||
          (stB === 'RETURNED_FOR_CORRECTION' && (!targetBill.returnedToStage || targetBill.returnedToStage === 'PURCHASE_REVIEW'));
      })()
    );
    if (!isStageReviewerBill && targetBill.department !== deskDept && !isStage1PurchRev) {
      return errorResponse_('FORBIDDEN', 'You cannot download attachments for another department\'s Purchase Bill.');
    }
    if (attachmentKind === 'GST' || attachmentKind === 'GST_CERT') {
      expectedFileId = extractDriveFileIdFromRef_(targetBill.gstCertificateFileId, targetBill.gstCertificateUrl);
      expectedFileName = targetBill.gstCertificateName || 'gst-certificate.pdf';
    } else if (attachmentKind === 'MSME' || attachmentKind === 'MSME_CERT') {
      expectedFileId = extractDriveFileIdFromRef_(targetBill.msmeCertificateFileId, targetBill.msmeCertificateUrl);
      expectedFileName = targetBill.msmeCertificateName || 'msme-certificate.pdf';
    } else if (isQuotationReq) {
      if (targetBill.billMode === 'PO_BACKED' || targetBill.poRef || targetBill.poId) {
        var billOrders = (typeof loadAllPurchaseOrders_ === 'function') ? loadAllPurchaseOrders_() : [];
        var billPoNorm = normalizePurchaseMatchKey_(targetBill.poRef);
        var linkedBillPo = null;
        for (var bpi = 0; bpi < billOrders.length; bpi++) {
          var candPo = billOrders[bpi];
          if (!candPo) continue;
          if ((targetBill.poId && candPo.poId === targetBill.poId) ||
              (billPoNorm && normalizePurchaseMatchKey_(candPo.poNumber || candPo.poRef) === billPoNorm)) {
            linkedBillPo = candPo;
            break;
          }
        }
        if (!linkedBillPo || !linkedBillPo.quotationAttachmentFileId) {
          return errorResponse_('ATTACHMENT_NOT_FOUND', 'No quotation attached to the Purchase Order linked to this bill.');
        }
        expectedFileId = extractDriveFileIdFromRef_(linkedBillPo.quotationAttachmentFileId, '');
        expectedFileName = linkedBillPo.quotationAttachmentName || 'po-quotation';
        expectedMimeType = linkedBillPo.quotationAttachmentMimeType || '';
        poContextMeta = {
          poNumber: linkedBillPo.poNumber || linkedBillPo.poId,
          billNumber: targetBill.billNumber || targetBill.billId,
          quotationNo: linkedBillPo.quotationNo || '',
          quotationDate: linkedBillPo.quotationDate || '',
          supplierName: linkedBillPo.supplierName || targetBill.supplierName || ''
        };
      } else {
        expectedFileId = extractDriveFileIdFromRef_(targetBill.quotationFileId, targetBill.quotationUrl);
        expectedFileName = targetBill.quotationName || 'bill-quotation';
        expectedMimeType = targetBill.quotationMimeType || '';
        poContextMeta = {
          billNumber: targetBill.billNumber || targetBill.billId,
          supplierName: targetBill.supplierName || ''
        };
        if (!expectedFileId) {
          return errorResponse_('ATTACHMENT_NOT_FOUND', 'No quotation attached to this Purchase Bill.');
        }
      }
    } else {
      expectedFileId = extractDriveFileIdFromRef_(targetBill.attachmentFileId, targetBill.attachmentUrl || targetBill.webLink);
      expectedFileName = targetBill.attachmentName || 'bill-attachment.pdf';
    }
  } else {
    var prErr = (typeof enforcePurchaseRequestsAccess_ === 'function')
      ? enforcePurchaseRequestsAccess_(userProfile)
      : enforceAuth_(userProfile);
    if (prErr) return prErr;
    var prDept = isFinance ? '' : validatePurchaseDepartmentKey_(userProfile.division);
    if (!isFinance && !prDept) {
      return errorResponse_('FORBIDDEN', 'Your account has no authorized department for Purchase Requests.');
    }
    var prs = loadAllPurchaseRequests_();
    var targetPr = null;
    for (var pi = 0; pi < prs.length; pi++) {
      if (prs[pi] && prs[pi].prId === entityId) { targetPr = prs[pi]; break; }
    }
    if (!targetPr) return errorResponse_('NOT_FOUND', 'Purchase Request "' + entityId + '" was not found.');
    if (!isFinance && targetPr.department !== prDept) {
      return errorResponse_('FORBIDDEN', 'You cannot download attachments for another department\'s Purchase Request.');
    }
    expectedFileId = extractDriveFileIdFromRef_(targetPr.attachmentFileId, targetPr.attachmentUrl);
    expectedFileName = targetPr.attachmentName || 'pr-attachment.pdf';
  }

  if (!expectedFileId) {
    return errorResponse_('ATTACHMENT_NOT_FOUND', 'No Drive attachment is linked to this ' + entityType + ' record.');
  }
  if (requestedFileId && requestedFileId !== expectedFileId) {
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'RBAC',
        eventType: 'ATTACHMENT_ACCESS_DENIED',
        severity: 'HIGH',
        outcome: 'DENIED',
        actor: userProfile.email,
        actorKnown: true,
        actorRole: userProfile.role,
        division: userProfile.division || '',
        targetEntity: 'PURCHASE_ATTACHMENT',
        resourceId: entityType + ':' + entityId,
        summary: 'Blocked attachment fileId mismatch probe on ' + entityType + ' ' + entityId + '.'
      });
    }
    return errorResponse_('FORBIDDEN', 'Requested file ID does not match the attachment linked to ' + entityId + '.');
  }
  if (typeof DriveApp === 'undefined') {
    return errorResponse_('DRIVE_UNAVAILABLE', 'Google Drive service is unavailable in this environment.');
  }

  var file = null;
  try {
    file = DriveApp.getFileById(expectedFileId);
  } catch (eGet) {
    return errorResponse_('ATTACHMENT_NOT_FOUND', 'Linked Drive attachment could not be retrieved.');
  }
  if (!file) {
    return errorResponse_('ATTACHMENT_NOT_FOUND', 'Linked Drive attachment was not found.');
  }

  var policy = getPurchasePolicyConfig_();
  if (policy && policy.attachmentsFolderId) {
    var inFolder = false;
    if (typeof file.getParents === 'function') {
      var parents = file.getParents();
      while (parents && typeof parents.hasNext === 'function' && parents.hasNext()) {
        var par = parents.next();
        if (par && typeof par.getId === 'function' && String(par.getId()) === String(policy.attachmentsFolderId)) {
          inFolder = true;
          break;
        }
      }
      if (!inFolder) {
        return errorResponse_('FORBIDDEN', 'Attachment is outside the designated Purchase Attachments Drive folder.');
      }
    } else {
      var metaRec = getPurchaseAttachmentMetaMap_()[expectedFileId];
      if (!metaRec || String(metaRec.folderId || '') !== String(policy.attachmentsFolderId)) {
        return errorResponse_('FORBIDDEN', 'Attachment folder provenance could not be verified.');
      }
    }
  }

  var blob = file.getBlob();
  var bytes = blob ? blob.getBytes() : [];
  if (bytes && bytes.length > 10 * 1024 * 1024) {
    return errorResponse_('FILE_TOO_LARGE', 'Attachment exceeds maximum authenticated download size (10 MB).');
  }
  if (typeof recordSecurityEvent_ === 'function') {
    recordSecurityEvent_({
      category: 'DATA_ACCESS',
      eventType: 'ATTACHMENT_ACCESSED',
      severity: 'INFO',
      outcome: 'SUCCESS',
      actor: userProfile.email,
      actorKnown: true,
      actorRole: userProfile.role,
      division: userProfile.division || '',
      targetEntity: 'PURCHASE_ATTACHMENT',
      resourceId: entityType + ':' + entityId + ':' + attachmentKind,
      summary: 'Authenticated download of ' + attachmentKind + ' attachment for ' + entityType + ' ' + entityId + '.'
    });
  }
  var resolvedOutName = (typeof file.getName === 'function' ? file.getName() : '') || expectedFileName || 'attachment.pdf';
  var resolvedOutMime = expectedMimeType || (blob && typeof blob.getContentType === 'function' ? blob.getContentType() : '') || 'application/pdf';
  var outData = {
    entityType: entityType,
    entityId: entityId,
    attachmentKind: attachmentKind,
    fileName: resolvedOutName,
    mimeType: resolvedOutMime,
    base64Data: Utilities.base64Encode(bytes || [])
  };
  if (poContextMeta) {
    if (poContextMeta.poNumber) outData.poNumber = poContextMeta.poNumber;
    if (poContextMeta.billNumber) outData.billNumber = poContextMeta.billNumber;
    if (poContextMeta.quotationNo) outData.quotationNo = poContextMeta.quotationNo;
    if (poContextMeta.quotationDate) outData.quotationDate = poContextMeta.quotationDate;
    if (poContextMeta.supplierName) outData.supplierName = poContextMeta.supplierName;
  }
  return {
    ok: true,
    data: outData
  };
}

function buildPurchaseBillsCsvForUser_(userProfile) {
  var authErr = enforcePurchaseBillsDeskAccess_(userProfile);
  if (authErr) return authErr;

  var isFinanceApprover = canAccessPurchaseFinance_(userProfile);
  var deskDept = isFinanceApprover ? '' : getPurchaseDeskDepartmentScope_(userProfile);
  if (!isFinanceApprover && !deskDept) {
    return errorResponse_('FORBIDDEN', 'Purchase Desk account requires an assigned department scope.');
  }

  var res = getPurchaseBillsWorkspaceData_(userProfile);
  if (!res.ok) return res;

  var esc = function(v) {
    var raw = (typeof sanitizeSpreadsheetCell_ === 'function') ? sanitizeSpreadsheetCell_(v) : String(v === null || v === undefined ? '' : v);
    var s = String(raw);
    if (/^[\s]*[=+\-@\t\r]/.test(s) && s.charAt(0) !== "'") s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };

  var bills = res.data.bills || [];
  if (!isFinanceApprover) {
    // Redacted, department-scoped operational CSV for Purchase Desk:
    // excludes payment/settlement fields, bank references, variance approval internals, audit logs, and other departments.
    var deskBills = bills.filter(function(b) { return b && b.department === deskDept; });
    var deskLines = [[
      'Bill_Number', 'Customer_Name', 'Mode', 'Category', 'Department', 'Supplier_Name',
      'Supplier_GST_Number', 'GST_Certificate_URL', 'MSME_Certificate_URL',
      'PO_Ref', 'Mould_No', 'PR_ID', 'Supplier_Date', 'Purchase_Date', 'Finance_Date', 'Due_Date',
      'Currency', 'Base_Amount', 'Tax_Amount', 'Total_Amount',
      'Credit_Days', 'Approval_Status', 'Review_Status'
    ].map(esc).join(',')];

    for (var di = 0; di < deskBills.length; di++) {
      var db = deskBills[di];
      var dbCredOut = db.poCreditDaysMissing
        ? 'MISSING'
        : ((db.creditDays !== null && db.creditDays !== undefined) ? db.creditDays : (db.creditPeriodDays > 0 ? db.creditPeriodDays : ''));
      deskLines.push([
        db.billNumber, db.customerName || '', db.billMode, db.category, db.department, db.supplierName,
        db.supplierGstNumber || '',
        db.gstCertificateFileId ? ('[Protected Drive File: ' + db.gstCertificateFileId + ']') : '',
        db.msmeCertificateFileId ? ('[Protected Drive File: ' + db.msmeCertificateFileId + ']') : '',
        db.poRef || '', db.mouldNo || '', db.prId || '', db.supplierDate || '', db.purchaseDate || '', db.financeDate || '', db.dueDate || '',
        db.currency || 'INR', db.baseAmount || 0, db.taxAmount || 0, db.totalAmount || 0,
        dbCredOut, db.approvalStatus || '', db.reviewStatus || 'VERIFIED'
      ].map(esc).join(','));
    }

    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'EXPORT',
        eventType: 'FINANCIAL_CSV_EXPORT',
        severity: 'INFO',
        outcome: 'SUCCESS',
        actor: userProfile.email,
        actorKnown: true,
        actorRole: userProfile.role,
        division: userProfile.division || '',
        targetEntity: 'PURCHASE_BILLS_CSV',
        resourceId: deskDept,
        summary: 'Exported department-redacted Purchase Bills CSV for ' + deskDept + ' (' + deskBills.length + ' rows).',
        meta: { exportMode: 'PURCHASE_DESK_OPERATIONAL_REDACTED', departmentScope: deskDept, rowCount: deskBills.length }
      });
    }

    return {
      ok: true,
      data: {
        exportMode: 'PURCHASE_DESK_OPERATIONAL_REDACTED',
        departmentScope: deskDept,
        filename: 'purchase_bills_' + deskDept.toLowerCase() + '_operational_' + purchaseTodayIso_() + '.csv',
        csvContent: deskLines.join('\n')
      }
    };
  }

  var lines = [[
    'Bill_Number', 'Customer_Name', 'Mode', 'Category', 'Department', 'Supplier_Name',
    'Supplier_GST_Number', 'GST_Certificate_URL', 'MSME_Certificate_URL',
    'PO_Ref', 'Mould_No', 'PR_ID', 'Supplier_Date', 'Purchase_Date', 'Finance_Date', 'Due_Date',
    'Currency', 'Base_Amount', 'Tax_Amount', 'Total_Amount', 'Paid_Amount', 'Balance_Due',
    'Approval_Status', 'Payment_Status', 'Supplier_Bill_Status', 'Credit_Period_Days',
    'Review_Status', 'Settlement_Mode', 'Settlement_Ref', 'Variance_Approved'
  ].map(esc).join(',')];

  for (var i = 0; i < bills.length; i++) {
    var b = bills[i];
    lines.push([
      b.billNumber, b.customerName || '', b.billMode, b.category, b.department, b.supplierName,
      b.supplierGstNumber || '',
      b.gstCertificateFileId ? ('[Protected Drive File: ' + b.gstCertificateFileId + ']') : '',
      b.msmeCertificateFileId ? ('[Protected Drive File: ' + b.msmeCertificateFileId + ']') : '',
      b.poRef, b.mouldNo || '', b.prId, b.supplierDate || '', b.purchaseDate || '', b.financeDate || '', b.creditDueDate || b.dueDate || '',
      b.currency, b.baseAmount, b.taxAmount, b.totalAmount, b.paidAmount, b.balanceDue,
      b.approvalStatus, b.paymentStatus, b.supplierBillStatus || 'Open',
      b.poCreditDaysMissing ? 'MISSING' : ((b.creditDays !== null && b.creditDays !== undefined) ? b.creditDays : (b.creditPeriodDays > 0 ? b.creditPeriodDays : '')),
      b.reviewStatus || 'VERIFIED', b.settlementMode, b.creditTransferBankRef || b.creditSettlementRef || '',
      b.varianceApproved ? 'YES' : 'NO'
    ].map(esc).join(','));
  }

  if (typeof recordSecurityEvent_ === 'function') {
    recordSecurityEvent_({
      category: 'EXPORT',
      eventType: 'FINANCIAL_CSV_EXPORT',
      severity: 'HIGH',
      outcome: 'SUCCESS',
      actor: userProfile.email,
      actorKnown: true,
      actorRole: userProfile.role,
      division: userProfile.division || '',
      targetEntity: 'PURCHASE_BILLS_CSV',
      resourceId: 'ALL',
      summary: 'Exported Finance ledger Purchase Bills CSV (' + bills.length + ' rows).',
      meta: { exportMode: 'FINANCE_LEDGER', departmentScope: 'ALL', rowCount: bills.length }
    });
  }

  return {
    ok: true,
    data: {
      exportMode: 'FINANCE_LEDGER',
      departmentScope: 'ALL',
      filename: 'purchase_bills_ledger_' + purchaseTodayIso_() + '.csv',
      csvContent: lines.join('\n')
    }
  };
}

// ─── 9. Finance-Only OCR Uncertainty Review & Audit Corrections ─────────────

function correctPurchaseBillOcrFieldForUser_(userProfile, payload) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!canAccessPurchaseFinance_(userProfile) && !canPurchaseReviewPurchaseBill_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Purchase Department or Finance authorization is required to review OCR fields.');
  }

  payload = payload || {};
  var entityType = purchaseTrim_(payload.entityType).toUpperCase() || 'BILL';
  var entityId = purchaseTrim_(payload.entityId || payload.billId || payload.prId);
  var fieldKey = purchaseTrim_(payload.fieldKey);
  var correctedVal = payload.correctedValue !== undefined ? purchaseTrim_(payload.correctedValue) : '';
  var reviewNote = purchaseTrim_(payload.reviewNote);
  var keepVarianceFlag = Boolean(payload.keepVarianceFlag);

  if (!entityId || !fieldKey || !reviewNote) {
    return errorResponse_('INVALID_INPUT', 'Entity ID, uncertain field key, and Finance audit review note are required.');
  }
  var allowedOcrFields = [
    'billNumber', 'billDate', 'dueDate', 'supplierDate', 'purchaseDate', 'financeDate',
    'supplierName', 'customerName', 'supplierGstNumber', 'department', 'notes',
    'ocr_engine', 'ocr_verification', 'general', 'qty_mismatch', 'po_variance', 'po_number',
    'gst_no', 'multiple_gstins', 'msme_no', 'rcm_tax', 'taxable_amount', 'bill_date',
    'gstCertificateUrl', 'msmeCertificateUrl'
  ];
  if (allowedOcrFields.indexOf(fieldKey) === -1) {
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'RBAC',
        eventType: 'TAMPERING_REJECTED',
        severity: 'HIGH',
        outcome: 'DENIED',
        actor: userProfile.email,
        actorKnown: true,
        actorRole: userProfile.role,
        division: userProfile.division || '',
        targetEntity: 'PURCHASE_OCR_CORRECTION',
        resourceId: entityId,
        summary: 'Blocked OCR field tampering targeting protected field ' + fieldKey + '.'
      });
    }
    return errorResponse_('PAYLOAD_TAMPERING_DETECTED', 'OCR review cannot target protected financial, approval, or system field "' + fieldKey + '".');
  }
  if (typeof validateFreeTextFields_ === 'function') {
    var ocrTxtErr = validateFreeTextFields_([
      [correctedVal, 'Corrected value', 500, true],
      [reviewNote, 'Audit review note', 1000, true]
    ]);
    if (ocrTxtErr) return ocrTxtErr;
  }

  var confirmedDept = '';
  if (fieldKey === 'department' && correctedVal) {
    confirmedDept = validatePurchaseDepartmentKey_(correctedVal);
    if (!confirmedDept) {
      return errorResponse_('INVALID_INPUT', 'Confirmed department "' + correctedVal + '" is not a valid plant division.');
    }
  }

  var isDemo = Boolean(payload.isDemoRecord) || entityId.indexOf('DEMO-') === 0;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Purchase Bill ledger lock busy. Please retry.');
  }
  try {
    var nowIso = purchaseNowIso_();

    // Isolated Demo Sample Review Path — NEVER writes to live ledger stores or live Sheets
    if (isDemo) {
      if (typeof PURCHASE_SAMPLE_DEMO_BUNDLES === 'undefined' || typeof getPurchaseDemoOverridesReadOnly_ !== 'function') {
        return errorResponse_('DEMO_UNAVAILABLE', 'Demo fixtures are unavailable.');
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
        return errorResponse_('NOT_FOUND', 'Demo record "' + entityId + '" not found.');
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
      return errorResponse_('NOT_FOUND', 'Purchase Bill "' + entityId + '" not found.');
    }
    var appStatus = getEffectiveBillApprovalStatus_(target);
    if (appStatus === 'CLEARED' || appStatus === 'Approved / Cleared' || appStatus === 'REJECTED' || appStatus === 'Rejected' || appStatus === 'Reversed' ||
        target.recordState === 'LOCKED_APPROVED' || target.recordState === 'LOCKED_PAID' || target.recordState === 'REVERSED') {
      return errorResponse_('RECORD_LOCKED', 'Cleared, Rejected, or Reversed bills cannot be OCR-edited directly; use Reversal / Correction.');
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
    if (fieldKey === 'billDate' && correctedVal) {
      var parsedDt = parsePurchaseDateIso_(correctedVal);
      if (parsedDt) updated.billDate = parsedDt;
    } else if (fieldKey === 'supplierDate' && correctedVal) {
      var parsedSupDt = parsePurchaseDateIso_(correctedVal);
      if (parsedSupDt) updated.supplierDate = parsedSupDt;
    } else if (fieldKey === 'dueDate' && correctedVal) {
      var parsedDue = parsePurchaseDateIso_(correctedVal);
      if (parsedDue) updated.dueDate = parsedDue;
    } else if (fieldKey === 'billNumber' && correctedVal) {
      updated.billNumber = correctedVal;
    } else if (fieldKey === 'supplierName' && correctedVal) {
      updated.supplierName = correctedVal;
    } else if (fieldKey === 'mouldNo') {
      updated.mouldNo = correctedVal;
    }

    var hasOpen = updated.uncertainFields.some(function(u) { return !u.reviewed; });
    if (!(prevReview === 'PO_VARIANCE_REVIEW' && keepVarianceFlag && !updated.varianceApproved)) {
      updated.reviewStatus = hasOpen ? prevReview : (updated.varianceApproved ? 'PO_VARIANCE_APPROVED' : 'REVIEWED_CORRECTED');
    }
    // IMPORTANT: OCR correction NEVER auto-approves or marks a bill Paid!
    if (appStatus !== 'FINANCE_FINAL_REVIEW' && appStatus !== 'On Hold') {
      updated.approvalStatus = appStatus;
    }
    updated.updatedBy = userProfile.email;
    updated.updatedAt = nowIso;

    var decPersistRes = persistPurchaseBill_(updated, bills);
    if (decPersistRes && !decPersistRes.ok) {
      return decPersistRes.error;
    }
    appendPurchaseAuditEvent_(userProfile, 'BILL', updated.billId, 'OCR_FIELD_REVIEWED',
      prevReview, updated.reviewStatus, updated.totalAmount, fieldKey,
      'Field "' + fieldKey + '" reviewed (' + (confirmedDept || correctedVal || 'confirmed') + '; approval status remains ' + updated.approvalStatus + '): ' + reviewNote);

    return {
      ok: true,
      isDemoRecord: false,
      data: sanitizePurchaseAttachmentFieldsForClient_(updated),
      message: 'Saved OCR review for ' + updated.billId + ' (bill remains ' + updated.approvalStatus + ' until Finance approval).'
    };
  } finally {
    lock.releaseLock();
  }
}

function resetPurchaseDemoOverridesForUser_(userProfile) {
  var authErr = (typeof enforceFinancePolicyAdminAccess_ === 'function')
    ? enforceFinancePolicyAdminAccess_(userProfile, 'demo sample override reset')
    : enforcePurchaseFinanceAccess_(userProfile);
  if (authErr) return authErr;

  return withPurchaseBillScriptLock_(function() {
    PropertiesService.getScriptProperties().deleteProperty(PROP_KEYS.PURCHASE_DEMO_OVERRIDES);
    return {
      ok: true,
      message: 'Reset all Demo Sample PDF review overlays to pristine sample state.'
    };
  }, 'Purchase demo override lock busy. Please retry.');
}

// ─── 10. Excel / CSV / PDF Upload, 15-Attribute Mapping & Confirmed Import ──

var PURCHASE_IMPORT_ALLOWED_TARGETS = [
  'billNumber', 'customerName', 'billMode', 'category', 'department',
  'supplierName', 'supplierGstNumber', 'gstCertificateUrl',
  'msmeCertificateUrl', 'webLink', 'poRef', 'prId', 'nonPoReason', 'poApprovedAmount',
  'mouldNo',
  'supplierDate', 'purchaseDate', 'financeDate', 'dueDate',
  'baseAmount', 'taxAmount', 'totalAmount', 'currency',
  'approvalStatus', 'creditPeriodDays', 'reviewStatus'
];

function attachPurchaseBillCertificateForUser_(userProfile, payload) {
  var authErr = enforcePurchaseBillsDeskAccess_(userProfile);
  if (authErr) return authErr;

  var isFinanceApprover = canAccessPurchaseFinance_(userProfile);
  var deskDept = isFinanceApprover ? '' : getPurchaseDeskDepartmentScope_(userProfile);
  if (!isFinanceApprover && !deskDept) {
    return errorResponse_('FORBIDDEN', 'Purchase Desk account requires an assigned department scope.');
  }

  payload = payload || {};
  var billId = purchaseTrim_(payload.billId);
  var certKind = purchaseTrim_(payload.certKind || payload.kind).toUpperCase();
  if (!billId || (certKind !== 'GST' && certKind !== 'MSME')) {
    return errorResponse_('INVALID_INPUT', 'Valid Bill ID and certificate type (GST or MSME) are required.');
  }
  if (billId.indexOf('DEMO-') === 0 || Boolean(payload.isDemoRecord)) {
    return errorResponse_('DEMO_ISOLATED', 'Demo Sample PDF fixtures cannot be modified.');
  }

  var attRes = validateAttachmentInput_(payload);
  if (!attRes.ok) return attRes.error;
  if (!attRes.attachmentUrl && !attRes.attachmentFileId) {
    return errorResponse_('INVALID_ATTACHMENT', 'A verified Google Drive PDF attachment or URL is required.');
  }

  return withPurchaseBillScriptLock_(function() {
    var bills = loadAllPurchaseBills_();
    var target = null;
    for (var i = 0; i < bills.length; i++) {
      if (bills[i].billId === billId) { target = bills[i]; break; }
    }
    if (!target) return errorResponse_('NOT_FOUND', 'Purchase Bill "' + billId + '" not found.');
    var expectedPayUpdatedAt = purchaseTrim_(payload.expectedUpdatedAt);
    if (expectedPayUpdatedAt && target.updatedAt && String(target.updatedAt) !== expectedPayUpdatedAt) {
      return errorResponse_('CONCURRENT_MODIFICATION', 'Purchase Bill "' + billId + '" was updated by another user. Please refresh and retry.');
    }
    if (!isFinanceApprover) {
      if (target.department !== deskDept) {
        return errorResponse_('FORBIDDEN', 'Purchase Desk users can only attach certificates to bills in their own department (' + deskDept + ').');
      }
      var certBillOwner = purchaseTrim_(target.createdBy || target.enteredBy).toLowerCase();
      var certActor = purchaseTrim_(userProfile.email).toLowerCase();
      if (certBillOwner && certActor && certBillOwner !== certActor) {
        return errorResponse_('FORBIDDEN', 'Purchase Desk users can only attach certificates to bills they created.');
      }
    }
    var appSt = getEffectiveBillApprovalStatus_(target);
    var paySt = getEffectiveBillPaymentStatus_(target);
    if (target.recordState === 'LOCKED_APPROVED' || target.recordState === 'LOCKED_PAID' ||
        target.recordState === 'REVERSED' || appSt === 'CLEARED' || appSt === 'Approved / Cleared' ||
        appSt === 'REJECTED' || appSt === 'Rejected' || appSt === 'Reversed' || paySt === 'Paid' || paySt === 'Partially Paid') {
      return errorResponse_('RECORD_LOCKED_CORRECTION_REQUIRED', 'Cleared/Rejected/Paid bills cannot be silently modified. Use Reversal / Correction.');
    }

    var certAllowedAttIds = [
      target.attachmentFileId || extractDriveFileIdFromRef_('', target.attachmentUrl),
      target.gstCertificateFileId || extractDriveFileIdFromRef_('', target.gstCertificateUrl),
      target.msmeCertificateFileId || extractDriveFileIdFromRef_('', target.msmeCertificateUrl)
    ].filter(Boolean);
    var certAttOwnerErr = verifyAttachmentLinkOwnership_(
      attRes.attachmentFileId, userProfile, target.department, 'BILL', target.billId, certAllowedAttIds, bills, loadAllPurchaseRequests_());
    if (certAttOwnerErr) return certAttOwnerErr;

    var updated = JSON.parse(JSON.stringify(target));
    var nowIso = purchaseNowIso_();
    if (certKind === 'GST') {
      updated.gstCertificateFileId = attRes.attachmentFileId;
      updated.gstCertificateUrl = attRes.attachmentUrl;
      updated.gstCertificateName = attRes.attachmentName;
      if (purchaseTrim_(payload.supplierGstNumber)) {
        updated.supplierGstNumber = purchaseTrim_(payload.supplierGstNumber).toUpperCase();
      }
    } else {
      updated.msmeCertificateFileId = attRes.attachmentFileId;
      updated.msmeCertificateUrl = attRes.attachmentUrl;
      updated.msmeCertificateName = attRes.attachmentName;
    }
    updated.updatedBy = userProfile.email;
    updated.updatedAt = nowIso;

    var decPersistRes = persistPurchaseBill_(updated, bills);
    if (decPersistRes && !decPersistRes.ok) {
      return decPersistRes.error;
    }
    bindAttachmentMetaToRecord_([attRes.attachmentFileId], 'BILL', updated.billId, updated.department);
    appendPurchaseAuditEvent_(userProfile, 'BILL', updated.billId, 'BILL_CERTIFICATE_ATTACHED',
      appSt, appSt, updated.totalAmount, certKind,
      'Attached ' + certKind + ' Certificate PDF (' + (attRes.attachmentName || attRes.attachmentFileId || 'Drive File') + ').');

    return {
      ok: true,
      data: isFinanceApprover ? sanitizePurchaseAttachmentFieldsForClient_(updated) : sanitizePurchaseBillForDeskUser_(updated),
      message: 'Attached ' + certKind + ' Certificate PDF to bill ' + updated.billNumber + '.'
    };
  }, 'Purchase Bill certificate lock busy. Please retry.');
}

function parseCsvToMatrix_(csvText) {
  var rawText = String(csvText === null || csvText === undefined ? '' : csvText);
  if (rawText.length > 2000000) {
    throw new Error('Malformed CSV: text exceeds maximum 2,000,000 character safety limit.');
  }
  if (typeof KTPL_CONTROL_CHARS_RE !== 'undefined' && KTPL_CONTROL_CHARS_RE.test(rawText)) {
    throw new Error('Malformed CSV: contains unsupported binary or NUL control characters.');
  }
  var text = rawText.replace(/^\uFEFF/, '');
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
      if (field.length > 0) {
        throw new Error('Malformed CSV: unexpected quote inside unquoted field.');
      }
      inQuotes = true;
    } else if (ch === ',') {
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
  if (inQuotes) {
    throw new Error('Malformed CSV: unterminated quoted field.');
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.length > 100) {
      throw new Error('Malformed CSV: row exceeds maximum 100 column limit.');
    }
    rows.push(row);
  }
  return rows.filter(function(r) {
    return r.some(function(c) { return purchaseTrim_(c) !== ''; });
  });
}

function excelColLettersToIndex_(colRef) {
  var idx = 0;
  for (var i = 0; i < colRef.length; i++) {
    var code = colRef.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      idx = idx * 26 + (code - 64);
    }
  }
  return Math.max(0, idx - 1);
}

function excelSerialToIso_(serialNum) {
  var n = Number(serialNum);
  if (!isFinite(n) || n < 1) return '';
  var ms = Date.UTC(1899, 11, 30) + Math.round(n) * 86400000;
  var dt = new Date(ms);
  return isNaN(dt.getTime()) ? '' : dt.toISOString().split('T')[0];
}

function collectXmlElementText_(el) {
  if (!el) return '';
  var name = el.getName ? el.getName() : '';
  if (name === 't') return el.getText() || '';
  var out = '';
  var children = el.getChildren ? el.getChildren() : [];
  for (var i = 0; i < children.length; i++) {
    out += collectXmlElementText_(children[i]);
  }
  return out;
}

function parseSafeXlsxXml_(xmlStr, label) {
  var txt = String(xmlStr || '');
  if (txt.length > 10000000) {
    throw new Error('Malformed .xlsx: ' + (label || 'XML part') + ' exceeds safe size limit.');
  }
  if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(txt)) {
    throw new Error('Malformed .xlsx: unsafe DOCTYPE/ENTITY XML declaration rejected.');
  }
  try {
    return XmlService.parse(txt);
  } catch (eXml) {
    throw new Error('Malformed .xlsx: invalid XML in ' + (label || 'workbook') + '.');
  }
}

function parseXlsxBlobToSheetMatrices_(blob) {
  if (!blob) throw new Error('Malformed .xlsx: empty upload blob.');
  if (typeof Utilities === 'undefined' || typeof Utilities.unzip !== 'function' || typeof XmlService === 'undefined') {
    throw new Error('Excel (.xlsx) unzip/XML parser is unavailable in this runtime.');
  }
  var entries;
  try {
    // Google Apps Script Utilities.unzip() requires a ZIP content type; .xlsx uploads arrive as spreadsheetml.
    var zipBlob = (typeof blob.copyBlob === 'function') ? blob.copyBlob() : blob;
    if (typeof zipBlob.setContentType === 'function') {
      zipBlob.setContentType('application/zip');
    }
    entries = Utilities.unzip(zipBlob);
  } catch (eZip) {
    try {
      entries = Utilities.unzip(blob);
    } catch (eZip2) {
      throw new Error('Malformed .xlsx: corrupted ZIP archive.');
    }
  }
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > 1000) {
    throw new Error('Malformed .xlsx: archive entry count invalid.');
  }
  var byName = {};
  var byLowerName = {};
  for (var i = 0; i < entries.length; i++) {
    var entryPath = String(entries[i].getName() || '').replace(/\\/g, '/').replace(/^\/+/, '');
    byName[entryPath] = entries[i];
    byLowerName[entryPath.toLowerCase()] = entries[i];
  }
  var lookupZipEntry = function(relPath) {
    var norm = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    return byName[norm] || byLowerName[norm.toLowerCase()] || null;
  };

  var sharedStrings = [];
  var ssEntry = lookupZipEntry('xl/sharedStrings.xml');
  if (ssEntry) {
    var ssDoc = parseSafeXlsxXml_(ssEntry.getDataAsString('UTF-8'), 'sharedStrings.xml');
    var ssChildren = ssDoc.getRootElement().getChildren();
    for (var sIdx = 0; sIdx < ssChildren.length; sIdx++) {
      sharedStrings.push(collectXmlElementText_(ssChildren[sIdx]));
    }
  }

  var dateStyleSet = {};
  var builtinDateIds = { 14:1, 15:1, 16:1, 17:1, 18:1, 19:1, 20:1, 21:1, 22:1, 27:1, 28:1, 29:1, 30:1, 36:1, 45:1, 46:1, 47:1, 50:1, 57:1 };
  var stylesEntry = lookupZipEntry('xl/styles.xml');
  if (stylesEntry) {
    try {
      var stDoc = parseSafeXlsxXml_(stylesEntry.getDataAsString('UTF-8'), 'styles.xml');
      var stRoot = stDoc.getRootElement();
      var customDateFmts = {};
      var stChildren = stRoot.getChildren();
      var cellXfsEl = null;
      for (var sc = 0; sc < stChildren.length; sc++) {
        var chName = stChildren[sc].getName();
        if (chName === 'numFmts') {
          var nfKids = stChildren[sc].getChildren();
          for (var nk = 0; nk < nfKids.length; nk++) {
            var nfIdAttr = nfKids[nk].getAttribute('numFmtId');
            var fmtAttr = nfKids[nk].getAttribute('formatCode');
            var fmtCode = fmtAttr ? fmtAttr.getValue() : '';
            if (nfIdAttr && /(yy|dd|mm)/i.test(fmtCode) && !/\[h\]/i.test(fmtCode)) {
              customDateFmts[nfIdAttr.getValue()] = true;
            }
          }
        } else if (chName === 'cellXfs') {
          cellXfsEl = stChildren[sc];
        }
      }
      if (cellXfsEl) {
        var xfs = cellXfsEl.getChildren();
        for (var xi = 0; xi < xfs.length; xi++) {
          var nfAttr = xfs[xi].getAttribute('numFmtId');
          var nfId = nfAttr ? nfAttr.getValue() : '';
          if (nfId && (builtinDateIds[nfId] || customDateFmts[nfId])) {
            dateStyleSet[String(xi)] = true;
          }
        }
      }
    } catch (eStyle) {
      // Non-fatal: continue parsing cells without date style inference if styles.xml cannot be parsed safely.
      if (eStyle && String(eStyle.message || '').indexOf('unsafe DOCTYPE/ENTITY') !== -1) throw eStyle;
    }
  }

  var candidateSheets = [];
  var wbEntry = lookupZipEntry('xl/workbook.xml');
  var relsEntry = lookupZipEntry('xl/_rels/workbook.xml.rels');
  if (wbEntry && relsEntry) {
    try {
      var relDoc = parseSafeXlsxXml_(relsEntry.getDataAsString('UTF-8'), 'workbook.xml.rels');
      var ridToPath = {};
      var relKids = relDoc.getRootElement().getChildren();
      for (var rli = 0; rli < relKids.length; rli++) {
        var rIdAttr = relKids[rli].getAttribute('Id');
        var rTgtAttr = relKids[rli].getAttribute('Target');
        if (rIdAttr && rTgtAttr) {
          var rawTgt = String(rTgtAttr.getValue() || '').replace(/\\/g, '/').replace(/^(?:\.\.\/)+/, '').replace(/^\/+/, '');
          ridToPath[rIdAttr.getValue()] = rawTgt.toLowerCase().indexOf('xl/') === 0 ? rawTgt : ('xl/' + rawTgt);
        }
      }
      var wbDoc = parseSafeXlsxXml_(wbEntry.getDataAsString('UTF-8'), 'workbook.xml');
      var wbKids = wbDoc.getRootElement().getChildren();
      for (var wki = 0; wki < wbKids.length; wki++) {
        if (wbKids[wki].getName() === 'sheets') {
          var shKids = wbKids[wki].getChildren();
          for (var ski = 0; ski < shKids.length; ski++) {
            var shAttrs = shKids[ski].getAttributes ? shKids[ski].getAttributes() : [];
            var shRid = '';
            var shName = '';
            for (var ai = 0; ai < shAttrs.length; ai++) {
              if (shAttrs[ai].getName() === 'id') shRid = shAttrs[ai].getValue();
              else if (shAttrs[ai].getName() === 'name') shName = shAttrs[ai].getValue();
            }
            var shPath = shRid ? ridToPath[shRid] : '';
            var shZip = shPath ? lookupZipEntry(shPath) : null;
            if (shZip && !candidateSheets.some(function(c) { return c.entry === shZip; })) {
              candidateSheets.push({ sheetName: shName || ('Sheet ' + (candidateSheets.length + 1)), entry: shZip });
            }
          }
        }
      }
    } catch (eWbMap) {
      if (eWbMap && String(eWbMap.message || '').indexOf('unsafe DOCTYPE/ENTITY') !== -1) throw eWbMap;
    }
  }
  if (candidateSheets.length === 0) {
    var sheet1 = lookupZipEntry('xl/worksheets/sheet1.xml');
    if (sheet1) candidateSheets.push({ sheetName: 'Sheet1', entry: sheet1 });
    var allKeysSorted = Object.keys(byName).sort();
    for (var k = 0; k < allKeysSorted.length; k++) {
      var lowK = allKeysSorted[k].toLowerCase();
      if (lowK.indexOf('xl/worksheets/sheet') === 0 && lowK.slice(-4) === '.xml') {
        var shCandidate = byName[allKeysSorted[k]];
        if (!candidateSheets.some(function(c) { return c.entry === shCandidate; })) {
          candidateSheets.push({ sheetName: 'Sheet ' + (candidateSheets.length + 1), entry: shCandidate });
        }
      }
    }
  }
  if (candidateSheets.length === 0) throw new Error('No worksheet found inside .xlsx workbook.');

  var parseSingleSheetEntry = function(entry) {
    var wsDoc = parseSafeXlsxXml_(entry.getDataAsString('UTF-8'), 'worksheet XML');
    var wsRoot = wsDoc.getRootElement();
    var sheetData = null;
    var wsChildren = wsRoot.getChildren();
    for (var wc = 0; wc < wsChildren.length; wc++) {
      if (wsChildren[wc].getName() === 'sheetData') { sheetData = wsChildren[wc]; break; }
    }
    if (!sheetData) return [];

    var outMat = [];
    var rowEls = sheetData.getChildren();
    if (rowEls.length > 5000) {
      throw new Error('Malformed .xlsx: worksheet exceeds maximum 5,000 row safety limit.');
    }
    for (var ri = 0; ri < rowEls.length; ri++) {
      var rowOut = [];
      var cEls = rowEls[ri].getChildren();
      for (var ci = 0; ci < cEls.length; ci++) {
        var cEl = cEls[ci];
        var refAttr = cEl.getAttribute('r');
        var colIdx = rowOut.length;
        if (refAttr) {
          var mRef = /^([A-Z]{1,3})\d{1,7}$/i.exec(refAttr.getValue());
          if (!mRef) throw new Error('Malformed .xlsx: invalid cell reference coordinate.');
          colIdx = excelColLettersToIndex_(mRef[1].toUpperCase());
        }
        var tAttr = cEl.getAttribute('t');
        var cellType = tAttr ? tAttr.getValue() : '';
        var sAttr = cEl.getAttribute('s');
        var styleIdx = sAttr ? sAttr.getValue() : '';

        var val = '';
        var cKids = cEl.getChildren();
        var vText = '';
        var isText = '';
        for (var ck = 0; ck < cKids.length; ck++) {
          if (cKids[ck].getName() === 'v') vText = cKids[ck].getText() || '';
          else if (cKids[ck].getName() === 'is') isText = collectXmlElementText_(cKids[ck]);
        }
        if (cellType === 's') {
          var sPos = parseInt(vText, 10);
          val = (isFinite(sPos) && sharedStrings[sPos] !== undefined) ? sharedStrings[sPos] : '';
        } else if (cellType === 'inlineStr' || cellType === 'str') {
          val = isText || vText;
        } else if (cellType === 'b') {
          val = vText === '1' ? 'TRUE' : 'FALSE';
        } else if (cellType === 'e') {
          val = '';
        } else if (vText !== '' && styleIdx && dateStyleSet[styleIdx] && /^\d+(\.\d+)?$/.test(vText)) {
          val = excelSerialToIso_(vText) || vText;
        } else {
          val = vText;
        }
        // Real Excel files often save empty styled cells (borders/fills) far out to column XFD; skip empty trailing cells cleanly, reject non-empty OOB columns.
        if (colIdx > 100) {
          if (purchaseTrim_(val) === '') continue;
          throw new Error('Malformed .xlsx: column coordinate exceeds safe 100-column limit.');
        }
        while (rowOut.length <= colIdx) rowOut.push('');
        rowOut[colIdx] = val;
      }
      if (rowOut.some(function(cell) { return purchaseTrim_(cell) !== ''; })) {
        outMat.push(rowOut);
      }
    }
    return outMat;
  };

  var sheetResults = [];
  for (var si = 0; si < candidateSheets.length; si++) {
    var parsedSheet = parseSingleSheetEntry(candidateSheets[si].entry);
    if (parsedSheet.length > 0) {
      sheetResults.push({ sheetName: candidateSheets[si].sheetName, matrix: parsedSheet });
    }
  }
  return sheetResults;
}

function parseXlsxBlobToMatrix_(blob) {
  var sheets = parseXlsxBlobToSheetMatrices_(blob);
  var matrix = [];
  for (var i = 0; i < sheets.length; i++) {
    if (sheets[i].matrix && sheets[i].matrix.length > matrix.length) {
      matrix = sheets[i].matrix;
    }
    if (matrix.length >= 2) break;
  }
  return matrix;
}

function suggestPurchaseImportMapping_(headers) {
  var mapping = {};
  for (var i = 0; i < headers.length; i++) {
    var h = purchaseTrim_(headers[i]);
    if (!h) { mapping[i] = ''; continue; }
    var norm = h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    var target = '';
    if (/^(bill no|bill number|invoice no|invoice number|inv no|inv number|bill id no)$/.test(norm) || (norm.indexOf('bill') !== -1 && norm.indexOf('number') !== -1)) {
      target = 'billNumber';
    } else if (/^(customer|customer name|buyer|buyer name|client|client name)$/.test(norm)) {
      target = 'customerName';
    } else if (/^(mode|bill mode|purchase mode)$/.test(norm)) {
      target = 'billMode';
    } else if (/^(category|bill category|expense category)$/.test(norm)) {
      target = 'category';
    } else if (/^(department|dept|division)$/.test(norm)) {
      target = 'department';
    } else if (/^(supplier|supplier name|vendor|vendor name|service provider)$/.test(norm)) {
      target = 'supplierName';
    } else if (/^(supplier gst|supplier gst number|gst|gstin|gst no|gst number)$/.test(norm)) {
      target = 'supplierGstNumber';
    } else if (/^(gst cert|gst certificate|gst certificate url|gst pdf|gst certificate pdf)$/.test(norm)) {
      target = 'gstCertificateUrl';
    } else if (/^(msme|msme cert|msme certificate|msme certificate url|msme pdf|udyam)$/.test(norm)) {
      target = 'msmeCertificateUrl';
    } else if (/^(mould|mould no|mould number|mold|mold no|mold number|tool|tool no|tool number)$/.test(norm)) {
      target = 'mouldNo';
    } else if (/^(po|po ref|po no|po number|purchase order|po pr link|po link)$/.test(norm)) {
      target = 'poRef';
    } else if (/^(pr|pr id|pr no|pr number|purchase request)$/.test(norm)) {
      target = 'prId';
    } else if (/^(non po reason|reason|purpose|remarks)$/.test(norm)) {
      target = 'nonPoReason';
    } else if (/^(po amount|po approved amount|po value)$/.test(norm)) {
      target = 'poApprovedAmount';
    } else if (/^(supplier date|supplier bill date|supplier invoice date|vendor date|vendor bill date|vendor invoice date)$/.test(norm)) {
      target = 'supplierDate';
    } else if (/^(purchase date|receiving date|received date|goods receipt date|grn date|bill date|invoice date)$/.test(norm)) {
      target = 'purchaseDate';
    } else if (/^(finance date|finance receipt date|desk date|finance received date|doc receipt date)$/.test(norm)) {
      target = 'financeDate';
    } else if (/^(due date|payment due date|credit due date)$/.test(norm)) {
      target = 'dueDate';
    } else if (/^(base amount|taxable|taxable value|taxable amount|subtotal|sub total)$/.test(norm)) {
      target = 'baseAmount';
    } else if (/^(tax|tax amount|gst amount)$/.test(norm)) {
      target = 'taxAmount';
    } else if (/^(total|total amount|grand total|bill total|invoice total|amount)$/.test(norm)) {
      target = 'totalAmount';
    } else if (/^(currency|curr)$/.test(norm)) {
      target = 'currency';
    } else if (/^(approval|approval status|workflow status)$/.test(norm)) {
      target = 'approvalStatus';
    } else if (/^(credit period|credit days|credit period days|credit terms|payment terms|terms)$/.test(norm)) {
      target = 'creditPeriodDays';
    } else if (/^(review status|ocr status|verification status)$/.test(norm)) {
      target = 'reviewStatus';
    }
    mapping[i] = target;
  }
  return mapping;
}

function normalizeImportedBillPayload_(rawObj, catalogs, policy) {
  var out = {};
  for (var k in rawObj) {
    if (rawObj.hasOwnProperty(k)) out[k] = rawObj[k];
  }
  out.billNumber = purchaseTrim_(out.billNumber);
  out.customerName = purchaseTrim_(out.customerName);
  out.supplierName = purchaseTrim_(out.supplierName);
  out.supplierGstNumber = purchaseTrim_(out.supplierGstNumber).toUpperCase();
  out.poRef = purchaseTrim_(out.poRef);
  out.mouldNo = purchaseTrim_(out.mouldNo);
  out.prId = purchaseTrim_(out.prId);
  out.nonPoReason = purchaseTrim_(out.nonPoReason);

  var rawMode = purchaseTrim_(out.billMode).toUpperCase().replace(/[^A-Z]+/g, '_');
  if (rawMode === 'PO' || rawMode === 'PO_BACKED') out.billMode = 'PO_BACKED';
  else if (rawMode === 'NON_PO' || rawMode === 'NONPO') out.billMode = 'NON_PO';
  else out.billMode = out.poRef ? 'PO_BACKED' : 'NON_PO';

  var rawCat = purchaseTrim_(out.category).toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  if (PURCHASE_CONSTANTS.BILL_CATEGORIES.indexOf(rawCat) !== -1) {
    out.category = rawCat;
  } else {
    out.category = out.billMode === 'NON_PO' ? 'OTHER' : 'STEEL_RAW_MATERIAL';
  }

  var deptKey = validatePurchaseDepartmentKey_(out.department);
  out.department = deptKey;

  out.supplierDate = parsePurchaseDateIso_(out.supplierDate);
  out.purchaseDate = parsePurchaseDateIso_(out.purchaseDate);
  out.financeDate = parsePurchaseDateIso_(out.financeDate);
  out.dueDate = parsePurchaseDateIso_(out.dueDate);
  var rawImpCd = (out.creditDays !== undefined && out.creditDays !== null && String(out.creditDays).trim() !== '')
    ? out.creditDays
    : out.creditPeriodDays;
  var hasImpCd = (rawImpCd !== undefined && rawImpCd !== null && String(rawImpCd).trim() !== '' && /^\d+$/.test(String(rawImpCd).trim()));
  out.creditPeriodDays = parsePurchaseCreditPeriodDays_(rawImpCd, rawImpCd, 0);
  out.creditDays = (hasImpCd || out.creditPeriodDays > 0) ? out.creditPeriodDays : null;

  if (!out.dueDate && out.creditPeriodDays > 0 && out.financeDate) {
    out.dueDate = addDaysIso_(out.financeDate, out.creditPeriodDays);
    out.dueDateSource = 'FINANCE_RECEIPT_CREDIT';
  }

  var numClean = function(v) {
    if (v === '' || v === null || v === undefined) return NaN;
    return Number(String(v).replace(/[,\sINR₹]+/gi, ''));
  };
  var baseAmt = numClean(out.baseAmount);
  var taxAmt = numClean(out.taxAmount);
  var totAmt = numClean(out.totalAmount);
  if ((!isFinite(baseAmt) || baseAmt <= 0) && isFinite(totAmt) && totAmt > 0) {
    var cleanTax = isFinite(taxAmt) && taxAmt >= 0 ? taxAmt : 0;
    baseAmt = purchaseRound2_(Math.max(0, totAmt - cleanTax));
    taxAmt = purchaseRound2_(cleanTax);
  }
  out.baseAmount = isFinite(baseAmt) ? purchaseRound2_(baseAmt) : 0;
  out.taxAmount = (isFinite(taxAmt) && taxAmt >= 0) ? purchaseRound2_(taxAmt) : 0;
  out.totalAmount = purchaseRound2_(out.baseAmount + out.taxAmount);
  out.currency = PURCHASE_CONSTANTS.CURRENCIES.indexOf(purchaseTrim_(out.currency).toUpperCase()) !== -1
    ? purchaseTrim_(out.currency).toUpperCase() : (policy.defaultCurrency || 'INR');

  if (catalogs) {
    var poMatch = (out.poRef && catalogs.poMap) ? catalogs.poMap[normalizePurchaseMatchKey_(out.poRef)] : null;
    if (poMatch) {
      out.poId = poMatch.poId || '';
      out.poRef = poMatch.poRef || out.poRef;
      out.poApprovedAmount = poMatch.poAmount;
      if (!out.supplierName && poMatch.supplier) out.supplierName = poMatch.supplier;
      if (!out.supplierGstNumber && poMatch.supplierGstin) out.supplierGstNumber = poMatch.supplierGstin;
      if (!out.department && poMatch.department) out.department = poMatch.department;
      if (poMatch.creditDaysMissing) {
        out.poCreditDaysMissing = true;
      } else if (poMatch.creditDays !== null && poMatch.creditDays !== undefined) {
        out.creditPeriodDays = Number(poMatch.creditDays);
        out.creditDays = Number(poMatch.creditDays);
        if (!out.dueDate && out.creditPeriodDays > 0 && out.financeDate) {
          out.dueDate = addDaysIso_(out.financeDate, out.creditPeriodDays);
          out.dueDateSource = 'FINANCE_RECEIPT_CREDIT';
        } else if (!out.dueDate && out.creditPeriodDays === 0 && out.financeDate) {
          out.dueDate = out.financeDate;
          out.dueDateSource = 'IMMEDIATE_ON_RECEIPT';
        }
      }
    }
    if (!out.mouldNo) {
      out.mouldNo = extractConfidentBillMouldNo_(out, catalogs);
    }
  }
  out.poApprovedAmount = Number(out.poApprovedAmount) || 0;

  var rawApp = purchaseTrim_(out.approvalStatus);
  if (rawApp === 'Draft' || rawApp === 'PURCHASE_REVIEW') {
    out.approvalStatus = rawApp;
  } else {
    out.approvalStatus = 'PURCHASE_REVIEW';
  }
  var rawRev = purchaseTrim_(out.reviewStatus);
  out.reviewStatus = PURCHASE_CONSTANTS.REVIEW_STATUSES.indexOf(rawRev) !== -1 ? rawRev : 'VERIFIED';

  out.supplierBillStatus = 'Open';
  return out;
}

function validateImportRowForPreview_(mapped, bills, batchKeys, catalogs) {
  var errors = [];
  var warnings = [];
  if (!mapped.billNumber) errors.push('Bill Number is required.');
  if (!mapped.supplierName) errors.push('Supplier Name is required.');
  if (!mapped.department) errors.push('Valid Department is required.');
  if (!(mapped.baseAmount > 0)) errors.push('Positive Base / Total Amount is required.');
  if (!mapped.purchaseDate && !mapped.financeDate) {
    errors.push('At least one valid Purchase Date or Finance Date is required.');
  }
  if (mapped.billMode === 'PO_BACKED') {
    var impPoNorm = mapped.poRef ? normalizePurchaseMatchKey_(mapped.poRef) : '';
    var impPoMatch = (impPoNorm && catalogs && catalogs.poMap) ? catalogs.poMap[impPoNorm] : null;
    var impUnapprovedPo = (impPoNorm && catalogs && catalogs.unapprovedPortalPoByNorm) ? catalogs.unapprovedPortalPoByNorm[impPoNorm] : null;
    if (!mapped.poRef) {
      errors.push('PO Ref is required for PO-backed bills.');
    } else if (impUnapprovedPo) {
      errors.push('PO "' + (impUnapprovedPo.poNumber || mapped.poRef) + '" has status "' + impUnapprovedPo.status + '" and cannot be billed until Approved/Issued.');
    } else if ((catalogs && catalogs.projectById && catalogs.projectById[mapped.poRef]) || /^PRJ-/i.test(mapped.poRef)) {
      errors.push('"' + mapped.poRef + '" is a Project Cost Control project ID, not a Purchase Order.');
    } else if (!impPoMatch) {
      errors.push('PO "' + mapped.poRef + '" was not found among Approved/Issued Purchase Orders.');
    } else if (impPoMatch.status === 'CLOSED') {
      errors.push('PO "' + impPoMatch.poRef + '" is already Closed (fully billed) and cannot accept new bills.');
    } else {
      if (mapped.supplierName && impPoMatch.supplier) {
        var impSupN = normalizePurchaseMatchKey_(mapped.supplierName);
        var poSupN = normalizePurchaseMatchKey_(impPoMatch.supplier);
        var poLegN = normalizePurchaseMatchKey_(impPoMatch.supplierLegalName);
        if (impSupN !== poSupN && impSupN !== poLegN) {
          errors.push('Supplier "' + mapped.supplierName + '" does not match PO supplier "' + impPoMatch.supplier + '".');
        }
      }
      if (impPoMatch.creditDaysMissing) {
        warnings.push('Linked PO is missing Credit Days — bill will be held for review.');
      }
    }
  } else if (!mapped.nonPoReason) {
    errors.push('Non-PO Reason is required for Non-PO bills.');
  }
  if (mapped.gstCertificateUrl) {
    var gRes = validateAttachmentInput_({ attachmentUrl: mapped.gstCertificateUrl });
    if (!gRes.ok) errors.push('GST Certificate Link: ' + gRes.error.error.message);
  }
  if (mapped.msmeCertificateUrl) {
    var mRes = validateAttachmentInput_({ attachmentUrl: mapped.msmeCertificateUrl });
    if (!mRes.ok) errors.push('MSME Certificate Link: ' + mRes.error.error.message);
  }
  if (mapped.webLink) {
    var wRes = validateWebLinkUrl_(mapped.webLink);
    if (!wRes.ok) errors.push('Web Link: ' + wRes.error.error.message);
  }
  if (mapped.supplierGstNumber && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(mapped.supplierGstNumber)) {
    warnings.push('Supplier GST Number format differs from standard 15-char GSTIN.');
  }
  if (mapped.creditPeriodDays > 0 && !mapped.financeDate && !mapped.dueDate) {
    warnings.push('Credit period set without Finance Date — Due Date not guessed.');
  }

  var dupExisting = checkDuplicateBill_(bills, '', mapped.supplierName, mapped.billNumber, mapped.poRef);
  var batchKey = normalizePurchaseMatchKey_(mapped.supplierName) + '|' + normalizePurchaseMatchKey_(mapped.billNumber);
  var isBatchDup = Boolean(mapped.supplierName && mapped.billNumber && batchKeys[batchKey]);
  if (mapped.supplierName && mapped.billNumber) batchKeys[batchKey] = true;

  var status = 'READY';
  var duplicateOf = '';
  if (errors.length > 0) {
    status = 'FAILED';
  } else if (dupExisting || isBatchDup) {
    status = 'DUPLICATE';
    duplicateOf = dupExisting ? (dupExisting.billNumber + ' (' + dupExisting.supplierName + ')') : 'Earlier row in same upload';
  }
  return {
    status: status,
    errors: errors,
    warnings: warnings,
    duplicateOf: duplicateOf
  };
}

function extractPurchasePdfTextViaDriveOcr_(pdfFileId) {
  if (!pdfFileId || typeof Drive === 'undefined' || !Drive || !Drive.Files || typeof DocumentApp === 'undefined') {
    return { ok: false, text: '', reason: 'Drive OCR service is unavailable in this environment.' };
  }
  var tempDocId = '';
  try {
    var tempTitle = '__TEMP_PB_OCR_' + purchaseGenId_('TMP');
    var created = null;
    if (typeof Drive.Files.insert === 'function') {
      created = Drive.Files.copy({ title: tempTitle, mimeType: 'application/vnd.google-apps.document' }, pdfFileId, { ocr: true, ocrLanguage: 'en', supportsAllDrives: true });
    } else {
      created = Drive.Files.copy({ name: tempTitle, mimeType: 'application/vnd.google-apps.document' }, pdfFileId, { ocrLanguage: 'en', supportsAllDrives: true });
    }
    tempDocId = created && created.id ? created.id : '';
    if (!tempDocId) return { ok: false, text: '', reason: 'Drive OCR did not create temporary Google Doc.' };
    if (typeof DriveApp !== 'undefined' && DriveApp && typeof DriveApp.getFileById === 'function') {
      try {
        DriveApp.getFileById(tempDocId).setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
      } catch (eShareTmp) {}
    }
    var doc = DocumentApp.openById(tempDocId);
    var fullText = doc && doc.getBody ? doc.getBody().getText() : '';
    return { ok: true, text: String(fullText || ''), reason: '' };
  } catch (e) {
    Logger.log('PurchaseBills: Drive OCR error: ' + (e && e.message ? e.message : e));
    return { ok: false, text: '', reason: 'Drive OCR extraction failed. Review uploaded document manually.' };
  } finally {
    if (tempDocId) {
      var removedTemp = false;
      try {
        if (typeof Drive.Files.remove === 'function') { Drive.Files.remove(tempDocId); removedTemp = true; }
        else if (typeof Drive.Files.delete === 'function') { Drive.Files.delete(tempDocId); removedTemp = true; }
      } catch (eDel) {
        removedTemp = false;
      }
      if (!removedTemp && typeof DriveApp !== 'undefined' && DriveApp && typeof DriveApp.getFileById === 'function') {
        try { DriveApp.getFileById(tempDocId).setTrashed(true); } catch (eTrashTmp) {}
      }
    }
  }
}

function parsePurchasePdfToReviewPayload_(ocrText, fileName, attachmentMeta, pdfRole, existingBills) {
  var text = String(ocrText || '');
  var upper = text.toUpperCase();
  var roleReq = purchaseTrim_(pdfRole).toUpperCase() || 'AUTO';
  var detectedRole = roleReq;
  if (roleReq === 'AUTO' || !roleReq) {
    if (/UDYAM[\s:-]*[A-Z]{2}|MSME\s*CERTIFICATE|UDYAM\s*REGISTRATION/i.test(text) || /msme|udyam/i.test(fileName || '')) {
      detectedRole = 'MSME_CERT';
    } else if (/FORM\s*GST\s*REG|GST\s*REGISTRATION\s*CERTIFICATE/i.test(text) || /gst[\s_-]*cert/i.test(fileName || '')) {
      detectedRole = 'GST_CERT';
    } else {
      detectedRole = 'BILL';
    }
  }

  var gstMatches = text.match(/\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g) || [];
  var uniqueGsts = [];
  gstMatches.forEach(function(g) { if (uniqueGsts.indexOf(g) === -1) uniqueGsts.push(g); });
  var udyamMatch = /\b(UDYAM-[A-Z]{2}-\d{2}-\d{7})\b/i.exec(text);

  var invMatch = /(?:Invoice|Bill|Tax\s*Invoice)\s*(?:No\.?|Number|#)\s*[:\-]?\s*([A-Z0-9\/\-]{2,40})/i.exec(text);
  var poMatch = /(?:PO|Purchase\s*Order)\s*(?:No\.?|Ref\.?|#)?\s*[:\-]?\s*([A-Z0-9\/\-]{3,40})/i.exec(text);
  var prMatch = /\b(PR[-#]?\s*[A-Z0-9\-]{2,30})\b/i.exec(text);
  var mouldMatch = /(?:Mould|Mold)\s*(?:No\.?|Number|#)\s*[:\-]?\s*([A-Za-z0-9\-]{2,30})/i.exec(text);
  var supMatch = /(?:Supplier|Vendor|From|Legal\s*Name|Trade\s*Name|Name\s*of\s*Enterprise)\s*[:\-]\s*([^\r\n]{3,90})/i.exec(text);
  var custMatch = /(?:Customer|Bill\s*To|Buyer|Consignee)\s*[:\-]\s*([^\r\n]{3,90})/i.exec(text);
  var dateMatches = text.match(/\b(\d{4}-\d{2}-\d{2}|\d{2}[.\/-]\d{2}[.\/-]\d{4})\b/g) || [];
  var invDateMatch = /(?:Supplier|Invoice|Bill)\s*Date\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{2}[.\/-]\d{2}[.\/-]\d{4})/i.exec(text);
  var supplierDateIso = invDateMatch ? parsePurchaseDateIso_(invDateMatch[1]) : '';
  var termMatch = /(\d{1,3})\s*(?:days?|d\b)\s*(?:credit|from|net|terms)?/i.exec(text);
  var totMatch = /(?:Grand\s*Total|Total\s*Amount|Invoice\s*Total|Net\s*Payable)\s*[:\-]?\s*(?:Rs\.?|INR|₹)?\s*([0-9,]+\.\d{1,2}|[0-9,]+)/i.exec(text);
  var taxMatch = /(?:Total\s*GST|GST\s*Amount|Tax\s*Amount)\s*[:\-]?\s*(?:Rs\.?|INR|₹)?\s*([0-9,]+\.\d{1,2}|[0-9,]+)/i.exec(text);
  var baseMatch = /(?:Taxable\s*(?:Value|Amount)|Sub\s*Total|Base\s*Amount)\s*[:\-]?\s*(?:Rs\.?|INR|₹)?\s*([0-9,]+\.\d{1,2}|[0-9,]+)/i.exec(text);

  var cleanNum = function(m) {
    if (!m || !m[1]) return '';
    var n = Number(String(m[1]).replace(/,/g, ''));
    return isFinite(n) ? purchaseRound2_(n) : '';
  };

  var firstIso = dateMatches.length ? parsePurchaseDateIso_(dateMatches[0]) : '';
  var totalVal = cleanNum(totMatch);
  var taxVal = cleanNum(taxMatch);
  var baseVal = cleanNum(baseMatch);
  if (!baseVal && totalVal) {
    baseVal = purchaseRound2_(Math.max(0, Number(totalVal) - (Number(taxVal) || 0)));
  }

  var candidate = {
    billNumber: invMatch ? purchaseTrim_(invMatch[1]) : '',
    customerName: custMatch ? purchaseTrim_(custMatch[1]) : '',
    billMode: poMatch ? 'PO_BACKED' : 'NON_PO',
    category: poMatch ? 'STEEL_RAW_MATERIAL' : 'OTHER',
    department: '',
    supplierName: supMatch ? purchaseTrim_(supMatch[1]) : '',
    supplierGstNumber: uniqueGsts.length ? uniqueGsts[0] : '',
    gstCertificateFileId: detectedRole === 'GST_CERT' ? (attachmentMeta.attachmentFileId || '') : '',
    gstCertificateUrl: detectedRole === 'GST_CERT' ? (attachmentMeta.attachmentUrl || '') : '',
    gstCertificateName: detectedRole === 'GST_CERT' ? (attachmentMeta.attachmentName || fileName) : '',
    msmeCertificateFileId: detectedRole === 'MSME_CERT' ? (attachmentMeta.attachmentFileId || '') : '',
    msmeCertificateUrl: detectedRole === 'MSME_CERT' ? (attachmentMeta.attachmentUrl || '') : '',
    msmeCertificateName: detectedRole === 'MSME_CERT' ? (attachmentMeta.attachmentName || fileName) : '',
    webLink: detectedRole === 'BILL' ? (attachmentMeta.attachmentUrl || '') : '',
    attachmentFileId: attachmentMeta.attachmentFileId || '',
    attachmentUrl: attachmentMeta.attachmentUrl || '',
    attachmentName: attachmentMeta.attachmentName || fileName,
    poRef: poMatch ? purchaseTrim_(poMatch[1]) : '',
    prId: prMatch ? purchaseTrim_(prMatch[1]).replace(/\s+/g, '') : '',
    mouldNo: mouldMatch ? purchaseTrim_(mouldMatch[1]) : '',
    nonPoReason: (!poMatch && fileName) ? ('PDF Upload: ' + fileName) : '',
    supplierDate: supplierDateIso,
    purchaseDate: firstIso,
    financeDate: '',
    dueDate: '',
    baseAmount: baseVal || '',
    taxAmount: taxVal || 0,
    totalAmount: totalVal || '',
    currency: 'INR',
    approvalStatus: 'PURCHASE_REVIEW',
    creditPeriodDays: termMatch ? parseInt(termMatch[1], 10) : '',
    supplierBillStatus: 'Open',
    reviewStatus: 'OCR_REVIEW_REQUIRED',
    msmeRegHint: udyamMatch ? udyamMatch[1].toUpperCase() : '',
    sourceFileName: fileName || ''
  };

  var uncertainFields = [];
  if (detectedRole === 'GST_CERT') {
    uncertainFields.push({
      fieldKey: 'supplierGstNumber',
      fieldLabel: 'Extracted GST Number',
      extractedValue: candidate.supplierGstNumber || 'Not detected in PDF text',
      note: 'Verify GSTIN against uploaded GST Certificate PDF before saving to Attribute 6.',
      reviewed: false
    });
    if (uniqueGsts.length > 1) {
      uncertainFields.push({
        fieldKey: 'multiple_gstins',
        fieldLabel: 'Multiple GSTINs Found',
        extractedValue: uniqueGsts.join(', '),
        note: 'Select the supplier GSTIN manually.',
        reviewed: false
      });
    }
  } else if (detectedRole === 'MSME_CERT') {
    uncertainFields.push({
      fieldKey: 'msmeCertificateUrl',
      fieldLabel: 'MSME / Udyam Certificate',
      extractedValue: candidate.msmeRegHint || 'Uploaded MSME PDF',
      note: 'Verify MSME enterprise name and attach to Attribute 7.',
      reviewed: false
    });
  } else {
    uncertainFields.push({
      fieldKey: 'ocr_verification',
      fieldLabel: 'PDF OCR Extracted Bill Fields',
      extractedValue: [candidate.billNumber || 'Bill#?', candidate.supplierName || 'Supplier?', candidate.totalAmount || 'Amount?'].join(' | '),
      note: 'OCR extraction is unverified. Human confirmation is required before saving; saved bill stays in Document Review.',
      reviewed: false
    });
    if (!candidate.purchaseDate) {
      uncertainFields.push({
        fieldKey: 'purchaseDate',
        fieldLabel: 'Purchase Date / Finance Date',
        extractedValue: 'Not detected reliably',
        note: 'Confirm Purchase Date (goods receiving point) and Finance Date (Finance desk) before saving.',
        reviewed: false
      });
    } else {
      uncertainFields.push({
        fieldKey: 'financeDate',
        fieldLabel: 'Dates Verification (Purchase vs Finance Date)',
        extractedValue: 'Detected date: ' + candidate.purchaseDate,
        note: 'Confirm Purchase Date and Finance Date separately; due date is not guessed.',
        reviewed: false
      });
    }
    if (uniqueGsts.length > 1) {
      uncertainFields.push({
        fieldKey: 'supplierGstNumber',
        fieldLabel: 'Multiple GSTINs Detected',
        extractedValue: uniqueGsts.join(', '),
        note: 'Confirm which GSTIN belongs to the supplier (vs customer/KTPL).',
        reviewed: false
      });
    }
  }

  var dupMatch = (candidate.supplierName && candidate.billNumber && Array.isArray(existingBills))
    ? checkDuplicateBill_(existingBills, '', candidate.supplierName, candidate.billNumber, candidate.poRef)
    : null;

  return {
    detectedRole: detectedRole,
    candidate: sanitizePurchaseAttachmentFieldsForClient_(candidate),
    uncertainFields: uncertainFields,
    duplicateBillId: dupMatch ? dupMatch.billId : '',
    duplicateWarning: dupMatch ? ('Potential duplicate of existing bill ' + dupMatch.billNumber + ' (' + dupMatch.supplierName + ').') : '',
    requiresHumanConfirmation: true,
    ocrVerifiedAutomatically: false
  };
}

function previewPurchaseBillImportForUser_(userProfile, payload) {
  var authErr = enforcePurchaseBillsDeskAccess_(userProfile);
  if (authErr) return authErr;

  var isFinanceApprover = canAccessPurchaseFinance_(userProfile);
  var deskDept = isFinanceApprover ? '' : getPurchaseDeskDepartmentScope_(userProfile);
  if (!isFinanceApprover && !deskDept) {
    return errorResponse_('FORBIDDEN', 'Purchase Desk account requires an assigned department scope.');
  }

  payload = payload || {};
  var fileName = purchaseTrim_(payload.fileName);
  var mimeType = purchaseTrim_(payload.mimeType).toLowerCase();
  var fileKind = purchaseTrim_(payload.fileKind).toUpperCase();
  if (!Array.isArray(payload.matrix) && payload.base64Data && typeof validateUploadedFileContent_ === 'function') {
    var impVal = validateUploadedFileContent_({
      fileName: fileName,
      mimeType: mimeType,
      fileKind: fileKind,
      base64Data: payload.base64Data,
      allowedKinds: ['PDF', 'CSV', 'XLSX'],
      requireExtension: Boolean(fileName)
    });
    if (!impVal.ok) {
      return impVal.error;
    }
    fileKind = impVal.fileKind;
  }
  if (!fileKind) {
    if (/\.pdf$/i.test(fileName) || mimeType === 'application/pdf') fileKind = 'PDF';
    else if (/\.csv$/i.test(fileName) || mimeType === 'text/csv') fileKind = 'CSV';
    else if (/\.xlsx$/i.test(fileName) || mimeType.indexOf('spreadsheetml') !== -1) fileKind = 'XLSX';
  }

  var bills = loadAllPurchaseBills_();
  var prs = loadAllPurchaseRequests_();
  var catalogs = loadPurchaseReferenceCatalogs_(bills, prs);
  var policy = getPurchasePolicyConfig_();

  if (fileKind === 'PDF') {
    var attachmentMeta = {
      attachmentFileId: purchaseTrim_(payload.attachmentFileId),
      attachmentUrl: purchaseTrim_(payload.attachmentUrl),
      attachmentName: fileName || 'uploaded.pdf'
    };
    var ocrText = payload.ocrText !== undefined ? String(payload.ocrText) : '';
    var ocrNote = '';

    if (payload.base64Data && !attachmentMeta.attachmentFileId && typeof DriveApp !== 'undefined') {
      var upRes = uploadPurchaseAttachmentForUser_(userProfile, {
        scope: 'BILL',
        fileName: fileName || 'document.pdf',
        mimeType: 'application/pdf',
        base64Data: payload.base64Data
      });
      if (!upRes.ok) return upRes;
      attachmentMeta = upRes.data;
    }

    if (!ocrText && attachmentMeta.attachmentFileId) {
      var attMetaMap = getPurchaseAttachmentMetaMap_();
      var registeredMeta = attMetaMap[attachmentMeta.attachmentFileId];
      var expectedFolderId = (policy && policy.attachmentsFolderId) ? String(policy.attachmentsFolderId) : '';
      var allowedOcr = Boolean(
        registeredMeta &&
        expectedFolderId &&
        String(registeredMeta.folderId || '') === expectedFolderId &&
        (isFinanceApprover || (deskDept && registeredMeta.departmentScope === deskDept))
      );
      if (!allowedOcr) {
        if (typeof emitRbacDeniedEvent_ === 'function') {
          emitRbacDeniedEvent_('ATTACHMENT_ACCESS_DENIED', userProfile, 'PURCHASE_OCR_FILE', attachmentMeta.attachmentFileId,
            'Blocked unauthorized Drive attachment OCR request.', 'HIGH');
        }
        return errorResponse_('FORBIDDEN', 'Attachment reference is unregistered, outside the configured attachments folder, or outside your department scope.');
      }
      var ocrOut = extractPurchasePdfTextViaDriveOcr_(attachmentMeta.attachmentFileId);
      if (ocrOut.ok) ocrText = ocrOut.text;
      else ocrNote = ocrOut.reason;
    }

    var parsedPdf = parsePurchasePdfToReviewPayload_(ocrText, fileName, attachmentMeta, payload.pdfRole || 'AUTO', bills);
    if (ocrNote) {
      parsedPdf.uncertainFields.unshift({
        fieldKey: 'ocr_engine',
        fieldLabel: 'OCR Extraction Notice',
        extractedValue: 'Manual review required',
        note: ocrNote,
        reviewed: false
      });
    }
    return {
      ok: true,
      data: {
        fileKind: 'PDF',
        fileName: fileName,
        pdfPreview: parsedPdf,
        editableBills: bills.filter(function(b) {
          if (!isFinanceApprover) {
            if (b.department !== deskDept) return false;
            var bOwn = purchaseTrim_(b.createdBy || b.enteredBy).toLowerCase();
            var bAct = purchaseTrim_(userProfile.email).toLowerCase();
            if (bOwn && bAct && bOwn !== bAct) return false;
          }
          var appSt = getEffectiveBillApprovalStatus_(b);
          var paySt = getEffectiveBillPaymentStatus_(b);
          return b.recordState !== 'LOCKED_APPROVED' && b.recordState !== 'LOCKED_PAID' &&
            b.recordState !== 'REVERSED' && appSt !== 'CLEARED' && appSt !== 'Approved / Cleared' &&
            appSt !== 'REJECTED' && appSt !== 'Rejected' && appSt !== 'Reversed' && paySt !== 'Paid';
        }).map(function(b) { return { billId: b.billId, billNumber: b.billNumber, supplierName: b.supplierName }; })
      }
    };
  }

  if (fileKind !== 'CSV' && fileKind !== 'XLSX') {
    return errorResponse_('INVALID_INPUT', 'Unsupported upload type. Please upload an Excel (.xlsx), CSV (.csv), or PDF (.pdf) file.');
  }

  var matrix = Array.isArray(payload.matrix) ? payload.matrix : null;
  if (!matrix) {
    try {
      if (payload.csvText !== undefined && payload.csvText !== null && String(payload.csvText) !== '') {
        matrix = parseCsvToMatrix_(payload.csvText);
      } else if (payload.base64Data) {
        var b64Str = String(payload.base64Data);
        if (b64Str.length > 7000000) {
          return errorResponse_('FILE_TOO_LARGE', 'Uploaded file exceeds 5 MB limit.');
        }
        var bytes = Utilities.base64Decode(b64Str);
        if (bytes.length > 5 * 1024 * 1024) {
          return errorResponse_('FILE_TOO_LARGE', 'Uploaded file exceeds 5 MB limit.');
        }
        var blob = Utilities.newBlob(bytes, mimeType || (fileKind === 'CSV' ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), fileName || ('upload.' + fileKind.toLowerCase()));
        matrix = (fileKind === 'CSV') ? parseCsvToMatrix_(blob.getDataAsString('UTF-8')) : parseXlsxBlobToMatrix_(blob);
      }
    } catch (eParse) {
      Logger.log('PurchaseBills: previewPurchaseBillImportForUser parse error: ' + (eParse && eParse.message ? eParse.message : eParse));
      return errorResponse_('MALFORMED_IMPORT_FILE', 'Unable to parse uploaded CSV or Excel file.');
    }
  }

  if (!matrix || matrix.length < 2) {
    return errorResponse_('EMPTY_IMPORT', 'Uploaded file must contain a header row and at least one data row.');
  }

  var headers = matrix[0].map(function(h) { return purchaseTrim_(h); });
  var suggestedMapping = suggestPurchaseImportMapping_(headers);
  var activeMapping = {};
  var customMap = payload.columnMapping || null;
  for (var colI = 0; colI < headers.length; colI++) {
    var reqTarget = customMap && customMap.hasOwnProperty(colI) ? purchaseTrim_(customMap[colI]) : suggestedMapping[colI];
    activeMapping[colI] = PURCHASE_IMPORT_ALLOWED_TARGETS.indexOf(reqTarget) !== -1 ? reqTarget : '';
  }

  var dataRows = matrix.slice(1, 251);
  var batchKeys = {};
  var previewRows = [];
  var counts = { totalRows: dataRows.length, readyCount: 0, duplicateCount: 0, failedCount: 0 };

  for (var rIdx = 0; rIdx < dataRows.length; rIdx++) {
    var rowArr = dataRows[rIdx];
    var mappedRaw = {};
    for (var cIdx = 0; cIdx < headers.length; cIdx++) {
      var targetField = activeMapping[cIdx];
      if (!targetField) continue;
      if (rowArr[cIdx] !== undefined && rowArr[cIdx] !== '') {
        mappedRaw[targetField] = rowArr[cIdx];
      }
    }
    var normalized = normalizeImportedBillPayload_(mappedRaw, catalogs, policy);
    var check = validateImportRowForPreview_(normalized, bills, batchKeys, catalogs);
    if (!isFinanceApprover && normalized.department !== deskDept) {
      check.status = 'FAILED';
      check.errors = (check.errors || []).concat([
        'Purchase Desk users can only import bills for their own department (' + deskDept + ').'
      ]);
    }
    if (check.status === 'READY') counts.readyCount++;
    else if (check.status === 'DUPLICATE') counts.duplicateCount++;
    else counts.failedCount++;

    previewRows.push({
      rowNumber: rIdx + 2,
      include: check.status === 'READY',
      status: check.status,
      errors: check.errors,
      warnings: check.warnings,
      duplicateOf: check.duplicateOf,
      mappedRecord: normalized
    });
  }

  return {
    ok: true,
    data: {
      fileKind: fileKind,
      fileName: fileName,
      headers: headers,
      matrix: matrix.slice(0, 251),
      columnMapping: activeMapping,
      suggestedMapping: suggestedMapping,
      allowedTargets: PURCHASE_IMPORT_ALLOWED_TARGETS,
      previewRows: previewRows,
      counts: counts,
      truncatedNotice: matrix.length > 251 ? ('Preview capped at first 250 data rows out of ' + (matrix.length - 1) + '.') : ''
    }
  };
}

function confirmPurchaseBillImportForUser_(userProfile, payload) {
  var authErr = enforcePurchaseBillsDeskAccess_(userProfile);
  if (authErr) return authErr;

  var isFinanceApprover = canAccessPurchaseFinance_(userProfile);
  var deskDept = isFinanceApprover ? '' : getPurchaseDeskDepartmentScope_(userProfile);
  if (!isFinanceApprover && !deskDept) {
    return errorResponse_('FORBIDDEN', 'Purchase Desk account requires an assigned department scope.');
  }

  payload = payload || {};
  if (payload.confirmImport !== true) {
    return errorResponse_('CONFIRMATION_REQUIRED', 'Human preview confirmation is required before importing Purchase Bills.');
  }

  var rows = Array.isArray(payload.rows) ? payload.rows : [];
  if (rows.length === 0) {
    return errorResponse_('INVALID_INPUT', 'No preview rows were submitted for import.');
  }
  if (rows.length > 500) {
    return errorResponse_('INVALID_INPUT', 'Batch import is limited to at most 500 rows per request.');
  }

  return withPurchaseBillScriptLock_(function() {
    var sourceFileName = purchaseTrim_(payload.sourceFileName) || 'Purchase Import';
    var importedCount = 0;
    var duplicateCount = 0;
    var skippedCount = 0;
    var failedCount = 0;
    var results = [];
    var importedBills = [];

    for (var i = 0; i < rows.length; i++) {
      var entry = rows[i] || {};
      var rowNum = entry.rowNumber || (i + 1);
      if (entry.include === false) {
        skippedCount++;
        results.push({ rowNumber: rowNum, status: 'SKIPPED', message: 'Skipped by user.' });
        continue;
      }

      var rec = entry.data || entry.mappedRecord || entry;
      var billPayload = JSON.parse(JSON.stringify(rec));
      if (!isFinanceApprover) {
        billPayload.varianceApproved = false;
        if (purchaseTrim_(billPayload.reviewStatus) === 'PO_VARIANCE_APPROVED') {
          billPayload.reviewStatus = 'PO_VARIANCE_REVIEW';
        }
      }
      if (Boolean(payload.fromPdfOcr) || Boolean(billPayload.fromPdfOcr)) {
        // Never treat OCR-extracted values as verified automatically
        billPayload.approvalStatus = 'PURCHASE_REVIEW';
        billPayload.reviewStatus = 'OCR_REVIEW_REQUIRED';
        if (!Array.isArray(billPayload.uncertainFields) || billPayload.uncertainFields.length === 0) {
          billPayload.uncertainFields = [{
            fieldKey: 'pdf_ocr_unverified',
            fieldLabel: 'PDF OCR Extracted Bill',
            extractedValue: [billPayload.billNumber || '', billPayload.supplierName || '', billPayload.totalAmount || ''].filter(Boolean).join(' | '),
            note: 'Imported from PDF OCR — requires Purchase & document verification before forwarding.',
            reviewed: false
          }];
        } else {
          billPayload.uncertainFields = billPayload.uncertainFields.map(function(u) {
            u.reviewed = false;
            return u;
          });
        }
      }
      if (!billPayload.sourceFileName) billPayload.sourceFileName = sourceFileName;

      var saveRes = savePurchaseBillForUser_(userProfile, billPayload);
      if (saveRes.ok) {
        importedCount++;
        importedBills.push(saveRes.data);
        results.push({ rowNumber: rowNum, status: 'IMPORTED', billId: saveRes.data.billId, billNumber: saveRes.data.billNumber });
      } else if (saveRes.error && saveRes.error.code === 'DUPLICATE_BILL') {
        duplicateCount++;
        results.push({ rowNumber: rowNum, status: 'DUPLICATE', message: saveRes.error.message });
      } else {
        failedCount++;
        results.push({ rowNumber: rowNum, status: 'FAILED', message: (saveRes.error ? saveRes.error.message : 'Validation failed.') });
      }
    }

    appendPurchaseAuditEvent_(userProfile, 'IMPORT', 'PURCHASE_BILLS', 'BILL_IMPORT_BATCH',
      'PREVIEWED', 'COMPLETED', String(importedCount), sourceFileName,
      'Import summary (' + sourceFileName + '): imported=' + importedCount + ', duplicate=' + duplicateCount +
      ', skipped=' + skippedCount + ', failed=' + failedCount);

    return {
      ok: true,
      data: {
        importedCount: importedCount,
        duplicateCount: duplicateCount,
        skippedCount: skippedCount,
        failedCount: failedCount,
        totalRows: rows.length,
        importedBills: importedBills,
        results: results
      },
      message: 'Import finished: ' + importedCount + ' imported, ' + duplicateCount + ' duplicate, ' + skippedCount + ' skipped, ' + failedCount + ' failed.'
    };
  }, 'Purchase Bill batch import lock busy. Please retry.');
}
