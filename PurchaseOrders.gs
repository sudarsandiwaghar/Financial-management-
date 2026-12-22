/**
 * ============================================================================
 * PurchaseOrders.gs — Unified Supplier Profiles, Purchase Order (PO) Workflow
 *                     & Purchase Bill Integration Helpers
 * ============================================================================
 *
 * Reuses PurchaseBills.gs persistence, LockService guards, sanitization,
 * attachment proxy checks, and audit trail without creating duplicate ledgers.
 */

var PO_SHEET_NAMES = {
  SUPPLIER_PROFILES: 'Supplier_Profiles',
  ORDERS: 'Purchase_Orders',
  ORDER_LINES: 'Purchase_Order_Lines',
  GRNS: 'Goods_Receipt_Notes',
  CUSTOM_UOMS: 'PO_Custom_UOMs',
  CUSTOM_MOULDS: 'PO_Custom_Moulds',
  CUSTOM_DESCRIPTIONS: 'PO_Custom_Descriptions'
};

var PO_CUSTOM_UOM_HEADERS = ['UOM_Name', 'Source', 'Created_By', 'Created_At'];
var PO_CUSTOM_MOULD_HEADERS = ['Mould_No', 'Mould_Name', 'Customer_Name', 'Default_Description', 'Source', 'Created_By', 'Created_At'];
var PO_CUSTOM_DESCRIPTION_HEADERS = ['Description', 'Default_UOM', 'Material', 'Source', 'Created_By', 'Created_At'];

var SUPPLIER_PROFILE_HEADERS = [
  'Supplier_ID', 'Supplier_Name', 'Legal_Name', 'Registered_Address', 'Supplier_GSTIN',
  'Contact_Person', 'Contact_Email', 'Contact_Phone', 'Payment_Terms', 'Credit_Days',
  'Active_Status', 'GST_Certificate_File_ID', 'GST_Certificate_Name',
  'MSME_Certificate_File_ID', 'MSME_Certificate_Name', 'Source_Catalog',
  'Created_By', 'Created_At', 'Updated_By', 'Updated_At',
  'State', 'Country'
];

var PO_STATUS_LIST = [
  'DRAFT',
  'SUBMITTED',
  'FINANCE_REVIEW',
  'FINANCE_APPROVED',
  'PLANT_HEAD_REVIEW',
  'PLANT_HEAD_APPROVED',
  'DIRECTOR_REVIEW',
  'APPROVED',
  'ISSUED',
  'CLOSED',
  'REJECTED',
  'CANCELLED',
  'SUPERSEDED'
];

function isValidIndianGstinFormat_(gstin) {
  var clean = purchaseTrim_(gstin).toUpperCase();
  if (!clean) return true;
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(clean);
}

function isValidIndianPanFormat_(pan) {
  var clean = purchaseTrim_(pan).toUpperCase();
  if (!clean) return true;
  return /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(clean);
}

function isValidSupplierEmailFormat_(email) {
  var clean = purchaseTrim_(email);
  if (!clean) return true;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}

function parseStrictNonNegativeWholeCreditDays_(rawVal) {
  if (rawVal === undefined || rawVal === null) {
    return { provided: false, valid: true, value: null };
  }
  var trimmed = String(rawVal).trim();
  if (!trimmed) {
    return { provided: false, valid: true, value: null };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { provided: true, valid: false, value: null };
  }
  var parsed = parseInt(trimmed, 10);
  if (!isFinite(parsed) || parsed < 0 || parsed > 3650) {
    return { provided: true, valid: false, value: null };
  }
  return { provided: true, valid: true, value: parsed };
}

function formatSupplierPaymentTermsLabel_(creditDays, explicitLabel) {
  var lbl = purchaseTrim_(explicitLabel);
  if (lbl) return lbl;
  if (creditDays === undefined || creditDays === null || String(creditDays).trim() === '') {
    return '';
  }
  var days = parseInt(creditDays, 10);
  if (isFinite(days) && days > 0) {
    return days + ' Days from the date of Invoice received';
  }
  if (days === 0) {
    return 'Immediate / Against Delivery';
  }
  return '';
}

function formatSupplierContactSummary_(person, email, phone) {
  return [purchaseTrim_(person), purchaseTrim_(phone), purchaseTrim_(email)]
    .filter(Boolean)
    .join(' | ');
}

function extractPanFromGstin_(gstin) {
  var clean = purchaseTrim_(gstin).toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (!clean) return '';
  if (/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(clean)) {
    return clean.slice(2, 12);
  }
  return '';
}

function normalizeSupplierProfileRecord_(raw) {
  raw = raw || {};
  var supplierName = purchaseTrim_(raw.supplierName || raw.Supplier_Name);
  var gstin = purchaseTrim_(raw.supplierGstin || raw.gstNumber || raw.Supplier_GSTIN || raw.GSTIN).toUpperCase();
  var rawSupCredit = raw.creditDays !== undefined ? raw.creditDays : raw.Credit_Days;
  var rawSupTerms = raw.paymentTerms || raw.Payment_Terms || '';
  var parsedSupCredit = parseStrictNonNegativeWholeCreditDays_(rawSupCredit);
  var hasTermPattern = Boolean(purchaseTrim_(rawSupTerms) && /(\d{1,3})\s*(?:days?|d\b)|immediate|advance|cod|against\s+delivery/i.test(purchaseTrim_(rawSupTerms)));
  var creditDaysConfigured = (parsedSupCredit.provided && parsedSupCredit.valid) || hasTermPattern;
  var creditDays = (parsedSupCredit.provided && parsedSupCredit.valid)
    ? parsedSupCredit.value
    : (hasTermPattern ? parsePurchaseCreditPeriodDays_('', rawSupTerms, 0) : null);
  var activeRaw = purchaseTrim_(raw.activeStatus || raw.Active_Status || 'ACTIVE').toUpperCase();
  var activeStatus = (activeRaw === 'INACTIVE' || activeRaw === 'DISABLED') ? 'INACTIVE' : 'ACTIVE';
  var contactPerson = purchaseTrim_(raw.contactPerson || raw.Contact_Person);
  var contactEmail = purchaseTrim_(raw.contactEmail || raw.Contact_Email);
  var contactPhone = purchaseTrim_(raw.contactPhone || raw.Contact_Phone);
  return {
    supplierId: purchaseTrim_(raw.supplierId || raw.Supplier_ID),
    supplierName: supplierName,
    legalName: purchaseTrim_(raw.legalName || raw.Legal_Name) || supplierName,
    registeredAddress: purchaseTrim_(raw.registeredAddress || raw.Registered_Address),
    state: purchaseTrim_(raw.state || raw.supplierState || raw.State || raw.Supplier_State),
    country: purchaseTrim_(raw.country || raw.supplierCountry || raw.Country || raw.Supplier_Country),
    supplierGstin: gstin,
    gstNumber: gstin,
    panNumber: purchaseTrim_(raw.panNumber || raw.PAN || extractPanFromGstin_(gstin)).toUpperCase(),
    contactPerson: contactPerson,
    contactEmail: contactEmail,
    contactPhone: contactPhone,
    contactInfo: formatSupplierContactSummary_(contactPerson, contactEmail, contactPhone),
    creditDays: creditDays,
    creditDaysConfigured: creditDaysConfigured,
    paymentTerms: formatSupplierPaymentTermsLabel_(creditDays, rawSupTerms),
    activeStatus: activeStatus,
    gstCertificateFileId: purchaseTrim_(raw.gstCertificateFileId || raw.GST_Certificate_File_ID),
    gstCertificateName: purchaseTrim_(raw.gstCertificateName || raw.GST_Certificate_Name),
    gstCertificateUrl: purchaseTrim_(raw.gstCertificateUrl || ''),
    msmeCertificateFileId: purchaseTrim_(raw.msmeCertificateFileId || raw.MSME_Certificate_File_ID),
    msmeCertificateName: purchaseTrim_(raw.msmeCertificateName || raw.MSME_Certificate_Name),
    msmeCertificateUrl: purchaseTrim_(raw.msmeCertificateUrl || ''),
    sourceCatalog: purchaseTrim_(raw.sourceCatalog || raw.Source_Catalog || raw.source || 'PORTAL'),
    createdBy: purchaseTrim_(raw.createdBy || raw.Created_By),
    createdAt: purchaseTrim_(raw.createdAt || raw.Created_At),
    updatedBy: purchaseTrim_(raw.updatedBy || raw.Updated_By),
    updatedAt: purchaseTrim_(raw.updatedAt || raw.Updated_At)
  };
}

function supplierProfileToSheetRow_(p) {
  var n = normalizeSupplierProfileRecord_(p);
  return [
    n.supplierId,
    n.supplierName,
    n.legalName,
    n.registeredAddress,
    n.supplierGstin,
    n.contactPerson,
    n.contactEmail,
    n.contactPhone,
    n.paymentTerms,
    (n.creditDays === null || n.creditDays === undefined) ? '' : n.creditDays,
    n.activeStatus,
    n.gstCertificateFileId,
    n.gstCertificateName,
    n.msmeCertificateFileId,
    n.msmeCertificateName,
    n.sourceCatalog,
    n.createdBy,
    n.createdAt,
    n.updatedBy,
    n.updatedAt,
    n.state,
    n.country
  ];
}

function loadAllSupplierProfiles_() {
  var propList = getPurchaseJsonArrayProp_(PROP_KEYS.SUPPLIER_PROFILES_STORE);
  var wb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
  var sheetRows = readSheetObjectsSafe_(wb, PO_SHEET_NAMES.SUPPLIER_PROFILES);
  return mergeByImmutableId_(propList, sheetRows, 'supplierId', function(r) {
    return normalizeSupplierProfileRecord_(r);
  }).map(normalizeSupplierProfileRecord_);
}

function persistSupplierProfile_(profile, allProfiles) {
  var norm = normalizeSupplierProfileRecord_(profile);
  var list = Array.isArray(allProfiles) ? allProfiles.slice() : loadAllSupplierProfiles_();
  var filtered = list.filter(function(item) { return item && item.supplierId !== norm.supplierId; });
  filtered.push(norm);
  return persistPurchaseEntityWithSheetFallback_(
    PROP_KEYS.SUPPLIER_PROFILES_STORE,
    filtered,
    PO_SHEET_NAMES.SUPPLIER_PROFILES,
    SUPPLIER_PROFILE_HEADERS,
    norm.supplierId,
    supplierProfileToSheetRow_(norm),
    'Unable to persist Supplier Profile to Script Properties or worksheet.'
  );
}

function resolveUnifiedSupplierList_(scpsSuppliers, catalogNames) {
  var byNorm = {};
  var ordered = [];

  var mergeEntry = function(raw, overwriteFields) {
    var rec = normalizeSupplierProfileRecord_(raw);
    if (!rec.supplierName) return;
    var normKey = normalizePurchaseMatchKey_(rec.supplierName);
    if (!normKey) return;
    if (!byNorm[normKey]) {
      byNorm[normKey] = rec;
      ordered.push(normKey);
      return;
    }
    var cur = byNorm[normKey];
    var fields = [
      'supplierId', 'legalName', 'registeredAddress', 'state', 'country',
      'supplierGstin', 'gstNumber', 'panNumber',
      'contactPerson', 'contactEmail', 'contactPhone', 'paymentTerms',
      'gstCertificateFileId', 'gstCertificateName', 'gstCertificateUrl',
      'msmeCertificateFileId', 'msmeCertificateName', 'msmeCertificateUrl',
      'createdBy', 'createdAt', 'updatedBy', 'updatedAt'
    ];
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      if (overwriteFields) {
        if (rec[f] !== '' && rec[f] !== undefined && rec[f] !== null) {
          cur[f] = rec[f];
        }
      } else if (!cur[f] && rec[f]) {
        cur[f] = rec[f];
      }
    }
    if (overwriteFields) {
      if (rec.creditDaysConfigured) {
        cur.creditDays = rec.creditDays;
        cur.creditDaysConfigured = true;
        cur.paymentTerms = formatSupplierPaymentTermsLabel_(cur.creditDays, raw.paymentTerms || raw.Payment_Terms || cur.paymentTerms);
      }
      if (raw.activeStatus) {
        cur.activeStatus = rec.activeStatus;
      }
      cur.sourceCatalog = cur.sourceCatalog || rec.sourceCatalog;
    } else {
      if (!cur.creditDaysConfigured && rec.creditDaysConfigured) {
        cur.creditDays = rec.creditDays;
        cur.creditDaysConfigured = true;
        cur.paymentTerms = formatSupplierPaymentTermsLabel_(cur.creditDays, cur.paymentTerms);
      }
    }
    cur.gstNumber = cur.supplierGstin;
    cur.contactInfo = formatSupplierContactSummary_(cur.contactPerson, cur.contactEmail, cur.contactPhone);
  };

  (scpsSuppliers || []).forEach(function(s) { mergeEntry(s, false); });
  (catalogNames || []).forEach(function(s) { mergeEntry(s, false); });

  var overrides = loadAllSupplierProfiles_();
  overrides.forEach(function(ov) { mergeEntry(ov, true); });

  return ordered.map(function(k) { return byNorm[k]; });
}

function autoRegisterOrEnrichSupplierFromTransaction_(userProfile, opts) {
  opts = opts || {};
  var supplierName = purchaseTrim_(opts.supplierName);
  if (!supplierName) return null;
  var cleanGstin = purchaseTrim_(opts.supplierGstin).toUpperCase();
  var cleanPan = purchaseTrim_(opts.supplierPan || extractPanFromGstin_(cleanGstin)).toUpperCase();
  var cleanAddr = purchaseTrim_(opts.registeredAddress || opts.supplierAddress);
  var cleanState = purchaseTrim_(opts.state || opts.supplierState);
  var cleanCountry = purchaseTrim_(opts.country || opts.supplierCountry);
  var rawCredit = opts.creditDays;
  var hasCredit = rawCredit !== undefined && rawCredit !== null && String(rawCredit).trim() !== '' && isFinite(Number(rawCredit)) && Number(rawCredit) >= 0;
  var reqId = purchaseTrim_(opts.supplierId);
  var normTarget = normalizePurchaseMatchKey_(supplierName);

  if (cleanGstin && !isValidIndianGstinFormat_(cleanGstin)) return null;
  if (cleanPan && !isValidIndianPanFormat_(cleanPan)) return null;

  var existingProfiles = loadAllSupplierProfiles_();
  var catalogs = opts.catalogs || loadPurchaseReferenceCatalogs_();
  var catSuppliers = (catalogs && Array.isArray(catalogs.suppliers)) ? catalogs.suppliers : [];

  var matchedOverride = null;
  for (var i = 0; i < existingProfiles.length; i++) {
    var p = existingProfiles[i];
    if (p && ((reqId && p.supplierId === reqId && (!normTarget || normalizePurchaseMatchKey_(p.supplierName) === normTarget)) ||
              (normTarget && normalizePurchaseMatchKey_(p.supplierName) === normTarget))) {
      matchedOverride = p;
      break;
    }
  }
  var matchedCatalog = null;
  for (var ci = 0; ci < catSuppliers.length; ci++) {
    var cs = catSuppliers[ci];
    if (cs && ((reqId && cs.supplierId === reqId && (!normTarget || normalizePurchaseMatchKey_(cs.supplierName) === normTarget)) ||
               (normTarget && normalizePurchaseMatchKey_(cs.supplierName) === normTarget))) {
      matchedCatalog = cs;
      break;
    }
  }

  var curSup = matchedOverride || matchedCatalog || null;
  var isNewSupplier = !curSup;
  var needsCredit = curSup && curSup.creditDaysConfigured === false && hasCredit;
  var needsGstin = curSup && !purchaseTrim_(curSup.supplierGstin) && Boolean(cleanGstin);
  var needsPan = curSup && !purchaseTrim_(curSup.panNumber) && Boolean(cleanPan);
  var needsAddr = curSup && !purchaseTrim_(curSup.registeredAddress) && Boolean(cleanAddr);
  var needsState = curSup && !purchaseTrim_(curSup.state) && Boolean(cleanState);
  var needsCountry = curSup && !purchaseTrim_(curSup.country) && Boolean(cleanCountry);
  if (!isNewSupplier && !needsCredit && !needsGstin && !needsPan && !needsAddr && !needsState && !needsCountry) {
    return null;
  }

  var resolvedCreditDays = hasCredit
    ? Math.floor(Number(rawCredit))
    : ((curSup && curSup.creditDaysConfigured !== false && curSup.creditDays !== null && curSup.creditDays !== undefined && isFinite(Number(curSup.creditDays))) ? Number(curSup.creditDays) : '');
  var resolvedId = (matchedOverride && matchedOverride.supplierId) || (matchedCatalog && matchedCatalog.supplierId) || reqId || purchaseGenId_('SUP');
  var supRecord = normalizeSupplierProfileRecord_({
    supplierId: resolvedId,
    supplierName: (curSup && curSup.supplierName) || supplierName,
    legalName: (matchedOverride && matchedOverride.legalName) || (curSup && curSup.legalName) || opts.legalName || supplierName,
    registeredAddress: (matchedOverride && matchedOverride.registeredAddress) || (curSup && curSup.registeredAddress) || cleanAddr || '',
    state: (matchedOverride && matchedOverride.state) || (curSup && curSup.state) || cleanState || '',
    country: (matchedOverride && matchedOverride.country) || (curSup && curSup.country) || cleanCountry || '',
    supplierGstin: (matchedOverride && matchedOverride.supplierGstin) || (curSup && curSup.supplierGstin) || cleanGstin || '',
    panNumber: (matchedOverride && matchedOverride.panNumber) || (curSup && curSup.panNumber) || cleanPan || '',
    contactPerson: (matchedOverride && matchedOverride.contactPerson) || (curSup && curSup.contactPerson) || '',
    contactEmail: (matchedOverride && matchedOverride.contactEmail) || (curSup && curSup.contactEmail) || '',
    contactPhone: (matchedOverride && matchedOverride.contactPhone) || (curSup && curSup.contactPhone) || '',
    creditDays: resolvedCreditDays,
    paymentTerms: formatSupplierPaymentTermsLabel_(resolvedCreditDays, opts.paymentTerms || (curSup && curSup.paymentTerms)),
    activeStatus: (matchedOverride && matchedOverride.activeStatus) || (curSup && curSup.activeStatus) || 'ACTIVE',
    gstCertificateFileId: (matchedOverride && matchedOverride.gstCertificateFileId) || (curSup && curSup.gstCertificateFileId) || '',
    gstCertificateName: (matchedOverride && matchedOverride.gstCertificateName) || (curSup && curSup.gstCertificateName) || '',
    msmeCertificateFileId: (matchedOverride && matchedOverride.msmeCertificateFileId) || (curSup && curSup.msmeCertificateFileId) || '',
    msmeCertificateName: (matchedOverride && matchedOverride.msmeCertificateName) || (curSup && curSup.msmeCertificateName) || '',
    sourceCatalog: (matchedOverride && matchedOverride.sourceCatalog) || (curSup && curSup.sourceCatalog) || 'PORTAL_AUTO',
    createdBy: (matchedOverride && matchedOverride.createdBy) || (userProfile && userProfile.email) || '',
    createdAt: (matchedOverride && matchedOverride.createdAt) || opts.nowIso || purchaseNowIso_(),
    updatedBy: (userProfile && userProfile.email) || '',
    updatedAt: opts.nowIso || purchaseNowIso_()
  });

  var persistRes = persistSupplierProfile_(supRecord, existingProfiles);
  if (!persistRes || !persistRes.ok) return null;

  appendPurchaseAuditEvent_(
    userProfile,
    'SUPPLIER',
    supRecord.supplierId,
    isNewSupplier ? 'SUPPLIER_AUTO_REGISTERED' : (needsCredit ? 'SUPPLIER_CREDIT_TERMS_AUTO_SAVED' : 'SUPPLIER_DETAILS_AUTO_SAVED'),
    '',
    supRecord.activeStatus,
    supRecord.creditDays,
    supRecord.supplierName,
    (isNewSupplier ? 'Auto-registered new Supplier "' : 'Auto-updated Supplier "') + supRecord.supplierName + '" (Credit: ' + supRecord.creditDays + 'd, GSTIN: ' + (supRecord.supplierGstin || 'UNSET') + ')'
  );
  return sanitizePurchaseAttachmentFieldsForClient_(supRecord);
}

function autoPersistMissingSupplierCreditTermsFromPo_(userProfile, matchedSupplier, creditDays, paymentTerms, supplierGstin, supplierAddress, nowIso, supplierPan, supplierState, supplierCountry) {
  if (!matchedSupplier) return null;
  return autoRegisterOrEnrichSupplierFromTransaction_(userProfile, {
    supplierId: matchedSupplier.supplierId,
    supplierName: matchedSupplier.supplierName,
    legalName: matchedSupplier.legalName,
    registeredAddress: supplierAddress,
    state: supplierState,
    country: supplierCountry,
    supplierGstin: supplierGstin,
    supplierPan: supplierPan,
    creditDays: creditDays,
    paymentTerms: paymentTerms,
    nowIso: nowIso
  });
}

function saveSupplierProfileForUser_(userProfile, payload) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  if (!isPurchaseOrdersEditorRole_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Purchase Department, Finance Department, or Super Admins can edit Supplier Master profiles.');
  }

  payload = payload || {};
  var supplierName = purchaseTrim_(payload.supplierName);
  if (!supplierName) {
    return errorResponse_('INVALID_INPUT', 'Supplier Name is required.');
  }

  var legalName = purchaseTrim_(payload.legalName) || supplierName;
  var registeredAddress = purchaseTrim_(payload.registeredAddress);
  var stateVal = purchaseTrim_(payload.state || payload.supplierState);
  var countryVal = purchaseTrim_(payload.country || payload.supplierCountry);
  var supplierGstin = purchaseTrim_(payload.supplierGstin || payload.gstNumber).toUpperCase();
  var supplierPan = purchaseTrim_(payload.panNumber || payload.supplierPan || extractPanFromGstin_(supplierGstin)).toUpperCase();
  if (!isValidIndianPanFormat_(supplierPan)) {
    return errorResponse_('INVALID_PAN', 'Invalid Indian PAN format. Expected 10 characters (e.g. AAKCK3187F).');
  }
  var contactPerson = purchaseTrim_(payload.contactPerson);
  var contactEmail = purchaseTrim_(payload.contactEmail);
  var contactPhone = purchaseTrim_(payload.contactPhone);
  var rawCredit = payload.creditDays;
  var creditDays = '';
  var parsedSupCredit = parseStrictNonNegativeWholeCreditDays_(rawCredit);
  if (parsedSupCredit.provided) {
    if (!parsedSupCredit.valid) {
      return errorResponse_('INVALID_INPUT', 'Credit Days must be a whole number between 0 and 3650.');
    }
    creditDays = parsedSupCredit.value;
  } else if (purchaseTrim_(payload.paymentTerms)) {
    creditDays = parsePurchaseCreditPeriodDays_('', payload.paymentTerms, 0);
  }
  var paymentTerms = formatSupplierPaymentTermsLabel_(creditDays, payload.paymentTerms);
  var activeRaw = purchaseTrim_(payload.activeStatus || 'ACTIVE').toUpperCase();
  if (activeRaw !== 'ACTIVE' && activeRaw !== 'INACTIVE') {
    return errorResponse_('INVALID_INPUT', 'Active Status must be ACTIVE or INACTIVE.');
  }

  if (typeof validateFreeTextFields_ === 'function') {
    var txtErr = validateFreeTextFields_([
      [supplierName, 'Supplier Name', 200, false],
      [legalName, 'Legal Name', 200, false],
      [registeredAddress, 'Registered Address', 600, true],
      [stateVal, 'State', 100, false],
      [countryVal, 'Country', 100, false],
      [supplierGstin, 'Supplier GSTIN', 20, false],
      [contactPerson, 'Contact Person', 120, false],
      [contactEmail, 'Contact Email', 254, false],
      [contactPhone, 'Contact Phone', 60, false],
      [paymentTerms, 'Payment Terms', 200, false]
    ]);
    if (txtErr) return txtErr;
  }

  if (!isValidIndianGstinFormat_(supplierGstin)) {
    return errorResponse_('INVALID_GSTIN', 'Invalid Indian GSTIN format. Expected 15 characters (e.g. 33AABCP6448D1ZN).');
  }
  if (!isValidSupplierEmailFormat_(contactEmail)) {
    return errorResponse_('INVALID_INPUT', 'Invalid supplier contact email format.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Supplier update lock busy. Please retry.');
  }
  try {
    var existingProfiles = loadAllSupplierProfiles_();
    var catalogs = loadPurchaseReferenceCatalogs_();
    var reqId = purchaseTrim_(payload.supplierId);
    var normTarget = normalizePurchaseMatchKey_(supplierName);

    var matchedOverride = null;
    for (var i = 0; i < existingProfiles.length; i++) {
      var p = existingProfiles[i];
      if ((reqId && p.supplierId === reqId && (!normTarget || normalizePurchaseMatchKey_(p.supplierName) === normTarget)) ||
          (!reqId && normalizePurchaseMatchKey_(p.supplierName) === normTarget) ||
          (reqId && !matchedOverride && normalizePurchaseMatchKey_(p.supplierName) === normTarget)) {
        matchedOverride = p;
        if (reqId && p.supplierId === reqId) break;
      }
    }

    var matchedCatalog = null;
    var catSuppliers = (catalogs && Array.isArray(catalogs.suppliers)) ? catalogs.suppliers : [];
    for (var ci = 0; ci < catSuppliers.length; ci++) {
      var cs = catSuppliers[ci];
      if ((reqId && cs.supplierId === reqId && (!normTarget || normalizePurchaseMatchKey_(cs.supplierName) === normTarget)) ||
          (!reqId && normalizePurchaseMatchKey_(cs.supplierName) === normTarget) ||
          (reqId && !matchedCatalog && normalizePurchaseMatchKey_(cs.supplierName) === normTarget)) {
        matchedCatalog = cs;
        if (reqId && cs.supplierId === reqId) break;
      }
    }

    var expectedUpdatedAt = purchaseTrim_(payload.expectedUpdatedAt);
    if (expectedUpdatedAt && matchedOverride && matchedOverride.updatedAt && matchedOverride.updatedAt !== expectedUpdatedAt) {
      return errorResponse_('CONCURRENT_MODIFICATION', 'Supplier profile was updated by another user. Refresh and retry.');
    }

    var nowIso = purchaseNowIso_();
    var resolvedId = (matchedOverride && matchedOverride.supplierId) ||
      (matchedCatalog && matchedCatalog.supplierId) ||
      reqId ||
      purchaseGenId_('SUP');

    var record = normalizeSupplierProfileRecord_({
      supplierId: resolvedId,
      supplierName: matchedCatalog ? matchedCatalog.supplierName : supplierName,
      legalName: legalName,
      registeredAddress: registeredAddress,
      state: stateVal || (matchedOverride && matchedOverride.state) || (matchedCatalog && matchedCatalog.state) || '',
      country: countryVal || (matchedOverride && matchedOverride.country) || (matchedCatalog && matchedCatalog.country) || '',
      supplierGstin: supplierGstin,
      panNumber: supplierPan,
      contactPerson: contactPerson,
      contactEmail: contactEmail,
      contactPhone: contactPhone,
      paymentTerms: paymentTerms,
      creditDays: creditDays,
      activeStatus: activeRaw,
      gstCertificateFileId: purchaseTrim_(payload.gstCertificateFileId) || (matchedOverride && matchedOverride.gstCertificateFileId) || (matchedCatalog && matchedCatalog.gstCertificateFileId) || '',
      gstCertificateName: purchaseTrim_(payload.gstCertificateName) || (matchedOverride && matchedOverride.gstCertificateName) || (matchedCatalog && matchedCatalog.gstCertificateName) || '',
      msmeCertificateFileId: purchaseTrim_(payload.msmeCertificateFileId) || (matchedOverride && matchedOverride.msmeCertificateFileId) || (matchedCatalog && matchedCatalog.msmeCertificateFileId) || '',
      msmeCertificateName: purchaseTrim_(payload.msmeCertificateName) || (matchedOverride && matchedOverride.msmeCertificateName) || (matchedCatalog && matchedCatalog.msmeCertificateName) || '',
      sourceCatalog: (matchedCatalog && matchedCatalog.sourceCatalog) || (matchedOverride && matchedOverride.sourceCatalog) || 'PORTAL',
      createdBy: (matchedOverride && matchedOverride.createdBy) || userProfile.email,
      createdAt: (matchedOverride && matchedOverride.createdAt) || nowIso,
      updatedBy: userProfile.email,
      updatedAt: nowIso
    });

    var persistRes = persistSupplierProfile_(record, existingProfiles);
    if (persistRes && !persistRes.ok) {
      return persistRes.error;
    }

    appendPurchaseAuditEvent_(
      userProfile,
      'SUPPLIER',
      record.supplierId,
      matchedOverride ? 'SUPPLIER_PROFILE_UPDATED' : 'SUPPLIER_PROFILE_CREATED',
      matchedOverride ? matchedOverride.activeStatus : '',
      record.activeStatus,
      record.creditDays,
      record.supplierName,
      'Supplier ' + record.supplierName + ' (Credit: ' + record.creditDays + 'd, GSTIN: ' + (record.supplierGstin || 'UNSET') + ')'
    );

    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'SUPPLIER_PROFILE_SAVED',
        severity: 'INFO',
        outcome: 'SUCCESS',
        actor: userProfile.email,
        actorRole: userProfile.role,
        division: userProfile.division || '',
        targetEntity: 'SUPPLIER_PROFILE',
        resourceId: record.supplierId,
        summary: 'Saved supplier master details for ' + record.supplierName + '.',
        meta: { activeStatus: record.activeStatus, creditDays: record.creditDays, hasGstin: Boolean(record.supplierGstin) }
      });
    }

    return {
      ok: true,
      data: sanitizePurchaseAttachmentFieldsForClient_(record),
      message: 'Supplier profile saved for "' + record.supplierName + '".'
    };
  } finally {
    lock.releaseLock();
  }
}

// ─── Module 3: Purchase Order Engine, KTPL Numbering & Multi-Stage Approval ─

var PURCHASE_ORDER_HEADERS = [
  'PO_ID', 'PO_Number', 'PO_Date', 'Fiscal_Year', 'Sequence_No',
  'Source_Type', 'PR_ID', 'BOM_Batch_ID', 'Project_ID', 'Project_Name',
  'Buyer_Department', 'Mould_Numbers_Summary', 'Supplier_ID', 'Supplier_Name',
  'Supplier_Legal_Name', 'Supplier_Address', 'Supplier_GSTIN', 'Supplier_Contact',
  'Quotation_No', 'Quotation_Date', 'Expected_Delivery_Type', 'Expected_Delivery_Date',
  'Currency', 'Subtotal_Amount', 'Tax_Note', 'Total_PO_Value', 'Amount_In_Words',
  'Ship_To', 'Packing_Forwarding', 'Payment_Terms', 'Credit_Days', 'Terms_JSON',
  'Duplicate_BOM_Override_Reason', 'Line_Count', 'Total_PO_Qty', 'Status',
  'Prepared_By', 'Prepared_Name', 'Prepared_At',
  'Finance_Checked_By', 'Finance_Checked_Name', 'Finance_Checked_At', 'Finance_Remarks',
  'Plant_Head_Approved_By', 'Plant_Head_Approved_Name', 'Plant_Head_Approved_At', 'Plant_Head_Remarks',
  'Director_Authorized_By', 'Director_Authorized_Name', 'Director_Authorized_At', 'Director_Remarks',
  'Rejected_By', 'Rejected_At', 'Rejected_Stage', 'Rejection_Reason',
  'Issued_By', 'Issued_At', 'Cancelled_By', 'Cancelled_At', 'Cancel_Reason',
  'Total_Billed_Amount', 'Remaining_PO_Amount', 'Total_Billed_Qty', 'Remaining_PO_Qty',
  'Bill_Count', 'Linked_Bill_IDs', 'Linked_GRN_IDs', 'Approval_History_JSON',
  'Created_By', 'Created_At', 'Updated_By', 'Updated_At',
  'GST_Mode', 'GST_Amount', 'Additional_Charges', 'Additional_Charges_Note',
  'Final_Payable_Amount', 'Revision_No', 'Last_Amendment_Reason',
  'Last_Amended_By', 'Last_Amended_At', 'Amendment_History_JSON', 'GSN',
  'Verification_Token', 'Supersedes_PO_ID', 'Superseded_By_PO_ID', 'Superseded_By_PO_Number', 'Superseded_By_GSN',
  'Prepared_Role', 'Finance_Checked_Role', 'Plant_Head_Approved_Role', 'Director_Authorized_Role',
  'Supplier_State', 'Supplier_Country',
  'Email_Status', 'Email_Recipient', 'Email_CC', 'Email_Sent_At', 'Email_Sent_By',
  'Email_Revision_No', 'Email_Last_Error', 'Email_History_JSON', 'Supplier_Email',
  'Quotation_Attachment_File_ID', 'Quotation_Attachment_Name', 'Quotation_Attachment_Mime_Type',
  'PR_IDs_JSON', 'Discount_Pct', 'Discount_Amount', 'Subtotal_Before_Discount',
  'Annexure_Pricing_Mode', 'Finalized_Quotation_ID', 'Quotation_Finalized_By',
  'Quotation_Finalized_At', 'Delivery_Terms', 'Freight_Terms',
  'Quotations_Received_JSON', 'Budget_Validation_JSON'
];

var PURCHASE_ORDER_LINE_HEADERS = [
  'PO_Line_ID', 'PO_ID', 'PO_Number', 'Line_No',
  'BOM_Stable_Key', 'BOM_Batch_ID', 'PR_ID',
  'Mould_No', 'Part_Number', 'Description', 'BOM_Section',
  'BOM_Original_Qty', 'PO_Qty', 'UOM', 'Unit_Price', 'Line_Amount',
  'Billed_Qty', 'Remaining_Qty', 'Billed_Amount', 'Remaining_Amount',
  'Received_Qty', 'Remaining_To_Receive_Qty', 'Duplicate_Override_Reason', 'Remarks',
  'BOM_Item_No', 'Finished_Size', 'Material', 'Condition',
  'Is_Grouped_Set', 'Group_Type', 'Annexure_Code', 'Annexure_Title',
  'Combined_Set_Price', 'Discount_Pct', 'Discount_Amount', 'Subtotal_Before_Discount',
  'BOM_Revision_Code', 'Components_JSON',
  'Pricing_Method', 'Annexure_Pricing_Mode', 'Show_Component_Pricing'
];

var PURCHASE_GRN_HEADERS = [
  'GRN_ID', 'GRN_Number', 'PO_ID', 'PO_Number', 'GSN',
  'Revision_No', 'Supplier_ID', 'Supplier_Name',
  'Supplier_Invoice_No', 'Supplier_Invoice_Date', 'Vehicle_Or_LR_No', 'Delivery_Remarks',
  'Lines_JSON', 'Total_Received_Qty', 'Receipt_Completion_Flag',
  'Status', 'Auto_Approved', 'Approved_At',
  'Submission_Source', 'Source_QR_Ref', 'Submission_Idempotency_Key',
  'Attachment_File_ID', 'Attachment_Name', 'Attachment_Mime_Type',
  'Created_At', 'Updated_At'
];

function formatNumberToIndianWords_(num) {
  var n = Math.floor(Math.max(0, Number(num) || 0));
  if (n === 0) return 'Zero';
  var ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  var tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  function twoDigits(v) {
    if (v <= 0) return '';
    if (v < 20) return ones[v];
    return tens[Math.floor(v / 10)] + (v % 10 ? ' ' + ones[v % 10] : '');
  }
  function threeDigits(v) {
    if (v <= 0) return '';
    var h = Math.floor(v / 100);
    var rem = v % 100;
    return (h ? ones[h] + ' Hundred' + (rem ? ' ' : '') : '') + twoDigits(rem);
  }
  var parts = [];
  var crore = Math.floor(n / 10000000);
  n = n % 10000000;
  var lakh = Math.floor(n / 100000);
  n = n % 100000;
  var thousand = Math.floor(n / 1000);
  n = n % 1000;
  if (crore > 0) parts.push(formatNumberToIndianWords_(crore) + (crore === 1 ? ' Crore' : ' Crores'));
  if (lakh > 0) parts.push(twoDigits(lakh) + (lakh === 1 ? ' Lakh' : ' Lakhs'));
  if (thousand > 0) parts.push(twoDigits(thousand) + ' Thousand');
  if (n > 0) parts.push(threeDigits(n));
  return parts.join(' ').trim();
}

function formatAmountInWordsInr_(amount) {
  var rounded = purchaseRound2_(Math.max(0, Number(amount) || 0));
  var rupees = Math.floor(rounded);
  var paise = Math.round((rounded - rupees) * 100);
  var txt = 'Rupees ' + formatNumberToIndianWords_(rupees);
  if (paise > 0) {
    txt += ' and Paise ' + formatNumberToIndianWords_(paise);
  }
  return txt + ' Only';
}

function computeIndianFiscalYearCode_(isoDate) {
  var clean = parsePurchaseDateIso_(isoDate) || purchaseTodayIso_();
  var yr = parseInt(clean.slice(0, 4), 10);
  var mo = parseInt(clean.slice(5, 7), 10);
  if (!isFinite(yr) || !isFinite(mo)) {
    var now = new Date();
    yr = now.getFullYear();
    mo = now.getMonth() + 1;
  }
  var fyStart = (mo >= 4) ? yr : (yr - 1);
  var s2 = String(fyStart).slice(-2);
  var e2 = String(fyStart + 1).slice(-2);
  return s2 + '-' + e2;
}

function getPoActorDisplayName_(userProfile) {
  if (!userProfile) return '';
  var explicitName = purchaseTrim_(userProfile.displayName) || purchaseTrim_(userProfile.name);
  if (explicitName && explicitName.indexOf('@') === -1) return explicitName;
  var sourceForName = explicitName || purchaseTrim_(userProfile.email);
  if (!sourceForName) return '';
  var local = sourceForName.split('@')[0] || sourceForName;
  return local.split(/[._-]+/).filter(Boolean).map(function(w) {
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join(' ');
}

/**
 * Resolves the human-readable signer role strictly from the authenticated userProfile
 * and the approval stage/action being executed (never from email strings or hardcoded names).
 */
function getPoActorRoleTitle_(userProfile, stageOpt) {
  if (!userProfile || !userProfile.authenticated) return '';
  var role = purchaseTrim_(userProfile.role).toUpperCase();
  var div = purchaseTrim_(userProfile.division).toUpperCase();
  var stage = purchaseTrim_(stageOpt).toUpperCase();
  var isPurch = Boolean(userProfile.isPurchaseDesk === true);
  if (role === 'BOARD') return 'Director';
  if (role === 'CEO') return (stage === 'DIRECTORS') ? 'Director' : 'Director / CEO';
  if (role === 'COO') return 'Plant Head';
  if (role === 'DEPARTMENT_HEAD') {
    if (div === 'FINANCE') return 'Finance Head';
    if (isPurch || div === 'SUPPLY_CHAIN') return 'Purchase Head';
    if (div && typeof DIVISIONS !== 'undefined' && DIVISIONS[div] && DIVISIONS[div].label) {
      var cleanDivLabel = String(DIVISIONS[div].label).replace(/^\s*\d+\.\s*/, '').trim();
      return cleanDivLabel + ' Head';
    }
    return 'Department Head';
  }
  return purchaseTrim_(userProfile.roleLabel) || role || '';
}

function isSafePublicKtplWebAppUrl_(url) {
  var u = purchaseTrim_(url);
  if (!u || u.indexOf('https://') !== 0) return false;
  var lower = u.toLowerCase();
  if (lower.indexOf('googleusercontent.com') !== -1 ||
      lower.indexOf('drive.google.com') !== -1 ||
      lower.indexOf('docs.google.com') !== -1 ||
      lower.indexOf('localhost') !== -1 ||
      lower.indexOf('127.0.0.1') !== -1) {
    return false;
  }
  if (lower.indexOf('script.google.com') !== -1 &&
      (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec(?:\?|#|$)/i.test(u) ||
       /\/macros\/u\/\d+\//i.test(u))) {
    return false;
  }
  return true;
}

function resolvePublicKtplWebAppUrl_() {
  var isStaging = (typeof isStagingSafeMode_ === 'function') && isStagingSafeMode_();
  var prodDefaultUrl = (typeof KTPL_COMPANY_PROFILE !== 'undefined' && KTPL_COMPANY_PROFILE && KTPL_COMPANY_PROFILE.webAppUrl)
    ? String(KTPL_COMPANY_PROFILE.webAppUrl).split('?')[0].split('#')[0]
    : 'https://script.google.com/macros/s/AKfycbx-Ce4gxb9OQ8Cp65esVXv335OyJjQyJUTWC9iOKVRKnqgNZtyDl_95pi-IVAgAlImcvA/exec';
  var stagingDefaultUrl = (typeof STAGING_WEB_APP_PUBLIC_URL !== 'undefined' && STAGING_WEB_APP_PUBLIC_URL)
    ? String(STAGING_WEB_APP_PUBLIC_URL).split('?')[0].split('#')[0]
    : 'https://script.google.com/macros/s/AKfycbygkWuFr0fPjStOsItjk1DuH5bzLz3w-VoGgHX2i1nDuc_nnaz896gd4zQ_y9_8RQodbg/exec';

  var candidates = [];
  try {
    var propUrl = PropertiesService.getScriptProperties().getProperty(
      (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.WEB_APP_PUBLIC_URL) ? PROP_KEYS.WEB_APP_PUBLIC_URL : 'WEB_APP_PUBLIC_URL'
    );
    if (propUrl) candidates.push(String(propUrl).split('?')[0].split('#')[0]);
  } catch (ePropUrl) {}
  try {
    if (typeof ScriptApp !== 'undefined' && ScriptApp && typeof ScriptApp.getService === 'function') {
      var svc = purchaseTrim_(ScriptApp.getService().getUrl() || '');
      if (svc) candidates.push(svc.split('?')[0].split('#')[0]);
    }
  } catch (eSvc) {}
  if (isStaging) {
    candidates.push(stagingDefaultUrl);
  } else {
    candidates.push(prodDefaultUrl);
  }
  for (var i = 0; i < candidates.length; i++) {
    var cUrl = purchaseTrim_(candidates[i]);
    if (!cUrl) continue;
    if (isStaging && cUrl === prodDefaultUrl) continue;
    if (isSafePublicKtplWebAppUrl_(cUrl)) return cUrl;
  }
  return isStaging ? stagingDefaultUrl : prodDefaultUrl;
}

function allocateNextKtplPoNumber_(fiscalYear, existingOrders) {
  var fy = purchaseTrim_(fiscalYear) || computeIndianFiscalYearCode_(purchaseTodayIso_());
  var counterMap = (typeof getJsonProp_ === 'function') ? getJsonProp_(PROP_KEYS.PURCHASE_ORDER_COUNTER, {}) : {};
  if (!counterMap || typeof counterMap !== 'object') counterMap = {};
  var maxSeq = parseInt(counterMap[fy], 10);
  if (!isFinite(maxSeq) || maxSeq < 0) {
    maxSeq = 0;
  }

  var re = new RegExp('^KTPL\\/PUR\\/(\\d+)\\/' + fy.replace('-', '\\-') + '$', 'i');
  var inspectRef = function(ref) {
    var m = re.exec(purchaseTrim_(ref));
    if (m && m[1]) {
      var val = parseInt(m[1], 10);
      if (isFinite(val) && val > maxSeq) maxSeq = val;
    }
  };

  (existingOrders || []).forEach(function(o) { if (o) inspectRef(o.poNumber); });
  try {
    (loadAllPurchaseRequests_() || []).forEach(function(pr) { if (pr) inspectRef(pr.linkedPoRef); });
    (loadAllPurchaseBills_() || []).forEach(function(b) { if (b) inspectRef(b.poRef); });
    if (typeof readSheetData_ === 'function') {
      var scps3 = readSheetData_('SCPS_3_Purchase Orders');
      if (scps3 && Array.isArray(scps3.rows)) {
        scps3.rows.forEach(function(r3) { if (r3) inspectRef(r3.PO_ID || r3.PO_No); });
      }
    }
    if (typeof loadAllRawProjectEntries_ === 'function') {
      (loadAllRawProjectEntries_() || []).forEach(function(pe) { if (pe) inspectRef(pe.poNumber); });
    }
    if (typeof loadMouldPortalTransactions_ === 'function') {
      (loadMouldPortalTransactions_() || []).forEach(function(mt) { if (mt) inspectRef(mt.poNumber); });
    }
    if (typeof loadAllRawProjects_ === 'function') {
      (loadAllRawProjects_() || []).forEach(function(pj) {
        if (pj && pj.sourcePoRef) {
          String(pj.sourcePoRef).split(',').forEach(function(sp) { inspectRef(sp); });
        }
      });
    }
  } catch (eScan) {}

  var nextSeq = maxSeq + 1;
  counterMap[fy] = nextSeq;
  try {
    PropertiesService.getScriptProperties().setProperty(PROP_KEYS.PURCHASE_ORDER_COUNTER, JSON.stringify(counterMap));
  } catch (eCnt) {}

  var seqStr = nextSeq < 100 ? ('000' + nextSeq).slice(-3) : String(nextSeq);
  return {
    fiscalYear: fy,
    sequenceNo: nextSeq,
    poNumber: 'KTPL/PUR/' + seqStr + '/' + fy
  };
}

/**
 * Generates a unique, non-GSTIN/non-GRN/non-PO-number GSN (Global Serial Number)
 * for PO tracking inside ScriptLock, verifying zero collisions against all
 * existing POs, supplier GSTINs, and sheet rows.
 */
function allocateUniquePoGsn_(existingOrders, poDateIso) {
  var used = {};
  var forbiddenIds = {};
  (existingOrders || []).forEach(function(o) {
    if (!o) return;
    if (o.gsn) used[String(o.gsn).trim().toUpperCase()] = true;
    if (o.poNumber) forbiddenIds[String(o.poNumber).trim().toUpperCase()] = true;
    if (o.poId) forbiddenIds[String(o.poId).trim().toUpperCase()] = true;
    if (o.supplierGstin) forbiddenIds[String(o.supplierGstin).trim().toUpperCase()] = true;
  });

  var counterKey = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.PO_GSN_COUNTER) ? PROP_KEYS.PO_GSN_COUNTER : 'PO_GSN_COUNTER';
  var sp = PropertiesService.getScriptProperties();
  var seq = 0;
  try {
    seq = parseInt(sp.getProperty(counterKey), 10);
    if (!isFinite(seq) || seq < 0) seq = 0;
  } catch (eReadGsn) {
    seq = 0;
  }

  (existingOrders || []).forEach(function(o) {
    var m = /^GSN-[0-9]{8}-([0-9]+)/i.exec(purchaseTrim_(o && o.gsn));
    if (m && m[1]) {
      var n = parseInt(m[1], 10);
      if (isFinite(n) && n > seq) seq = n;
    }
  });

  var cleanDate = (parsePurchaseDateIso_(poDateIso) || purchaseTodayIso_()).replace(/-/g, '').slice(0, 8);
  var candidate = '';
  for (var attempt = 0; attempt < 100; attempt++) {
    seq += 1;
    var seqPart = ('0000' + seq).slice(-4);
    if (typeof Utilities === 'undefined' || !Utilities || typeof Utilities.getUuid !== 'function') {
      Logger.log('PurchaseOrders: Secure UUID generator unavailable during GSN allocation.');
      var errGsn = new Error('Secure PO GSN generator service is unavailable.');
      errGsn.code = 'SECURITY_SERVICE_UNAVAILABLE';
      throw errGsn;
    }
    var suffix = Utilities.getUuid().replace(/-/g, '').slice(0, 4).toUpperCase();
    candidate = 'GSN-' + cleanDate + '-' + seqPart + '-' + suffix;
    if (!used[candidate] && !forbiddenIds[candidate]) break;
  }

  try {
    sp.setProperty(counterKey, String(seq));
  } catch (eSaveGsn) {}

  return candidate;
}

function getOrInitPoVerificationHmacSecret_() {
  var secretKey = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.PO_VERIFICATION_HMAC_SECRET)
    ? PROP_KEYS.PO_VERIFICATION_HMAC_SECRET
    : 'PO_VERIFICATION_HMAC_SECRET';
  var sp = null;
  try {
    sp = (typeof PropertiesService !== 'undefined' && PropertiesService && typeof PropertiesService.getScriptProperties === 'function')
      ? PropertiesService.getScriptProperties()
      : null;
  } catch (eSp) {
    sp = null;
  }
  if (!sp) {
    Logger.log('PurchaseOrders: ScriptProperties unavailable during PO verification key lookup.');
    var errSp = new Error('Secure PO verification key storage is unavailable.');
    errSp.code = 'SECURITY_SERVICE_UNAVAILABLE';
    throw errSp;
  }

  var existing = '';
  try {
    existing = purchaseTrim_(sp.getProperty(secretKey));
  } catch (eReadSec) {
    existing = '';
  }
  if (existing && /^[A-Fa-f0-9]{32,128}$/.test(existing)) return existing;

  if (typeof Utilities === 'undefined' || !Utilities ||
      typeof Utilities.getUuid !== 'function' ||
      typeof Utilities.computeDigest !== 'function' ||
      !Utilities.DigestAlgorithm || !Utilities.Charset) {
    Logger.log('PurchaseOrders: Cryptographic Utilities unavailable for PO verification secret initialization.');
    var errUtil = new Error('Secure PO verification key generator is unavailable.');
    errUtil.code = 'SECURITY_SERVICE_UNAVAILABLE';
    throw errUtil;
  }

  var rawSeed = [
    'KTPL-PO-VERIFY-HMAC',
    Utilities.getUuid(),
    Utilities.getUuid(),
    String(new Date().getTime())
  ].join('|');
  var derived = '';
  try {
    var dig = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, rawSeed, Utilities.Charset.UTF_8);
    derived = dig.map(function(b) {
      var v = b < 0 ? b + 256 : b;
      return ('0' + v.toString(16)).slice(-2);
    }).join('');
  } catch (eDig) {
    Logger.log('PurchaseOrders: Failed to derive PO verification HMAC secret.');
    var errDig = new Error('Secure PO verification key derivation failed.');
    errDig.code = 'SECURITY_SERVICE_UNAVAILABLE';
    throw errDig;
  }
  if (!derived || derived.length < 32) {
    Logger.log('PurchaseOrders: Derived PO verification HMAC secret did not meet minimum length.');
    var errLen = new Error('Secure PO verification key generation failed.');
    errLen.code = 'SECURITY_SERVICE_UNAVAILABLE';
    throw errLen;
  }
  try {
    sp.setProperty(secretKey, derived);
  } catch (eSaveSec) {
    Logger.log('PurchaseOrders: Unable to persist PO verification HMAC secret.');
    var errPersist = new Error('Unable to persist PO verification key safely.');
    errPersist.code = 'SECURITY_SERVICE_UNAVAILABLE';
    throw errPersist;
  }
  return derived;
}

/**
 * Generates an unpredictable, tamper-resistant 24-char URL-safe verification token
 * bound via HMAC-SHA256 to a CSPRNG UUID seed + server-only secret.
 * Fails closed cleanly if crypto/storage primitives are unavailable.
 */
function allocatePoVerificationToken_(poId, gsn) {
  var secret = getOrInitPoVerificationHmacSecret_();
  if (typeof Utilities === 'undefined' || !Utilities ||
      typeof Utilities.getUuid !== 'function' ||
      typeof Utilities.computeHmacSha256Signature !== 'function' ||
      typeof Utilities.base64EncodeWebSafe !== 'function') {
    Logger.log('PurchaseOrders: Secure QR HMAC utilities unavailable.');
    var errCrypto = new Error('Secure PO QR verification token service is unavailable.');
    errCrypto.code = 'SECURITY_SERVICE_UNAVAILABLE';
    throw errCrypto;
  }

  try {
    var entropy = Utilities.getUuid() + '-' + Utilities.getUuid();
    var msg = [purchaseTrim_(poId), purchaseTrim_(gsn).toUpperCase(), entropy, String(new Date().getTime())].join('|');
    var sigBytes = Utilities.computeHmacSha256Signature(msg, secret);
    var encoded = String(Utilities.base64EncodeWebSafe(sigBytes) || '').replace(/=+$/, '').slice(0, 24);
    if (!encoded || encoded.length < 16 || !/^[A-Za-z0-9_-]{16,64}$/.test(encoded)) {
      throw new Error('Invalid HMAC verification token output');
    }
    return encoded;
  } catch (eHmac) {
    Logger.log('PurchaseOrders: Secure QR token generation failed (' + (eHmac && eHmac.message ? 'crypto_error' : 'unknown') + ').');
    var errTok = new Error('Unable to generate secure PO QR verification token.');
    errTok.code = 'SECURITY_SERVICE_UNAVAILABLE';
    throw errTok;
  }
}

function constantTimeEqualStrings_(a, b) {
  var sA = String(a === null || a === undefined ? '' : a);
  var sB = String(b === null || b === undefined ? '' : b);
  var maxLen = Math.max(sA.length, sB.length, 24);
  var diff = sA.length ^ sB.length;
  for (var i = 0; i < maxLen; i++) {
    var ca = i < sA.length ? sA.charCodeAt(i) : 0;
    var cb = i < sB.length ? sB.charCodeAt(i) : 0;
    diff |= (ca ^ cb);
  }
  return diff === 0;
}

function normalizePoGroupComponentRecord_(raw, parentMouldNo, parentPrId, idx) {
  raw = raw || {};
  var qty = Number(raw.poQty !== undefined ? raw.poQty : (raw.quantity !== undefined ? raw.quantity : raw.qty));
  if (!isFinite(qty) || qty < 0) qty = 0;
  var hasUnitPrice = (raw.unitPrice !== undefined && raw.unitPrice !== null && String(raw.unitPrice).trim() !== '' && isFinite(Number(raw.unitPrice)) && Number(raw.unitPrice) > 0);
  var unitPrice = hasUnitPrice ? purchaseRound2_(Number(raw.unitPrice)) : 0;
  var lineAmount = hasUnitPrice ? purchaseRound2_(qty * unitPrice) : (raw.lineAmount !== undefined && isFinite(Number(raw.lineAmount)) ? purchaseRound2_(Math.max(0, Number(raw.lineAmount))) : 0);
  return {
    componentNo: parseInt(raw.componentNo, 10) || ((idx || 0) + 1),
    bomStableKey: purchaseTrim_(raw.bomStableKey),
    prId: purchaseTrim_(raw.prId || parentPrId),
    mouldNo: purchaseTrim_(raw.mouldNo || parentMouldNo),
    partNumber: purchaseTrim_(raw.partNumber),
    bomItemNo: purchaseTrim_(raw.bomItemNo || raw.itemNo),
    bomSection: purchaseTrim_(raw.bomSection || raw.section),
    bomRevisionCode: purchaseTrim_(raw.bomRevisionCode),
    description: purchaseTrim_(raw.description),
    poQty: purchaseRound2_(qty),
    qty: purchaseRound2_(qty),
    uom: purchaseTrim_(raw.uom) || "No's",
    unitPrice: unitPrice,
    hasUnitPrice: hasUnitPrice,
    lineAmount: lineAmount,
    finishedSize: purchaseTrim_(raw.finishedSize),
    material: purchaseTrim_(raw.material),
    condition: purchaseTrim_(raw.condition),
    remarks: purchaseTrim_(raw.remarks)
  };
}

function normalizePurchaseOrderLineRecord_(raw, poId, poNumber, idx) {
  raw = raw || {};
  var lineNo = parseInt(raw.lineNo !== undefined ? raw.lineNo : raw.Line_No, 10);
  if (!isFinite(lineNo) || lineNo <= 0) lineNo = (idx || 0) + 1;
  var resolvedPoId = purchaseTrim_(raw.poId || raw.PO_ID || poId);
  var resolvedMould = purchaseTrim_(raw.mouldNo || raw.Mould_No);
  var resolvedPrId = purchaseTrim_(raw.prId || raw.PR_ID);
  var rawComps = parseJsonArraySafe_(raw.components !== undefined ? raw.components : raw.Components_JSON);
  var components = rawComps.map(function(c, cIdx) {
    return normalizePoGroupComponentRecord_(c, resolvedMould, resolvedPrId, cIdx);
  });
  var isGroupedSet = Boolean(raw.isGroupedSet === true || String(raw.Is_Grouped_Set || '').toUpperCase() === 'YES' || components.length > 0);
  var poQty = Number(raw.poQty !== undefined ? raw.poQty : (raw.PO_Qty !== undefined ? raw.PO_Qty : raw.quantity));
  if (!isFinite(poQty) || poQty < 0) poQty = 0;
  var rawDiscPct = Number(raw.discountPct !== undefined ? raw.discountPct : raw.Discount_Pct);
  var discountPct = (isFinite(rawDiscPct) && rawDiscPct > 0 && rawDiscPct <= 100) ? purchaseRound2_(rawDiscPct) : 0;
  var combinedSetPrice = purchaseRound2_(Math.max(0, Number(raw.combinedSetPrice !== undefined ? raw.combinedSetPrice : raw.Combined_Set_Price) || 0));
  var unitPrice = purchaseRound2_(Math.max(0, Number(raw.unitPrice !== undefined ? raw.unitPrice : raw.Unit_Price) || 0));
  var rawPricingMethod = purchaseTrim_(raw.pricingMethod || raw.Pricing_Method).toUpperCase();
  var pricingMethod = '';
  if (isGroupedSet) {
    if (rawPricingMethod === 'COMBINED_SET_PRICE' || rawPricingMethod === 'INDIVIDUAL_COMPONENT_PRICES') {
      pricingMethod = rawPricingMethod;
    } else {
      pricingMethod = (combinedSetPrice > 0) ? 'COMBINED_SET_PRICE' : 'INDIVIDUAL_COMPONENT_PRICES';
    }
  }
  var lineAnnexModeRaw = purchaseTrim_(raw.annexurePricingMode || raw.Annexure_Pricing_Mode).toUpperCase();
  var lineAnnexMode = (lineAnnexModeRaw === 'WITH_COST' || lineAnnexModeRaw === 'WITHOUT_COST') ? lineAnnexModeRaw : '';
  var rawShowComp = raw.showComponentPricing !== undefined ? raw.showComponentPricing : raw.Show_Component_Pricing;
  var compSumAmt = 0;
  var compPricedCount = 0;
  var compQtySum = 0;
  if (isGroupedSet && components.length > 0) {
    components.forEach(function(c) {
      compQtySum = purchaseRound2_(compQtySum + (Number(c.poQty) || 0));
      if (c.hasUnitPrice || c.lineAmount > 0) {
        compPricedCount++;
        compSumAmt = purchaseRound2_(compSumAmt + (Number(c.lineAmount) || 0));
      }
    });
    if (!(poQty > 0)) {
      poQty = (pricingMethod === 'COMBINED_SET_PRICE') ? 1 : (compPricedCount > 0 ? compQtySum : 1);
    }
  }
  var showComponentPricing = true;
  if (isGroupedSet) {
    if (rawShowComp !== undefined && rawShowComp !== '') {
      showComponentPricing = (rawShowComp === true || String(rawShowComp).toLowerCase() === 'true' || String(rawShowComp).toUpperCase() === 'YES');
    } else if (lineAnnexMode === 'WITHOUT_COST' || (pricingMethod === 'COMBINED_SET_PRICE' && compPricedCount === 0)) {
      showComponentPricing = false;
    }
  }
  var subtotalBeforeDiscount = 0;
  if (isGroupedSet) {
    if (pricingMethod === 'COMBINED_SET_PRICE') {
      if (combinedSetPrice > 0) {
        if (poQty > 0 && unitPrice > 0 && Math.abs(unitPrice - combinedSetPrice) < 0.01) {
          subtotalBeforeDiscount = purchaseRound2_(poQty * combinedSetPrice);
        } else {
          subtotalBeforeDiscount = combinedSetPrice;
          if (unitPrice <= 0 && poQty === 1) unitPrice = combinedSetPrice;
        }
      } else {
        subtotalBeforeDiscount = purchaseRound2_(poQty * unitPrice);
      }
    } else if (compSumAmt > 0) {
      subtotalBeforeDiscount = (poQty > 0 && unitPrice > 0 && Math.abs(unitPrice - compSumAmt) < 0.01)
        ? purchaseRound2_(poQty * compSumAmt)
        : compSumAmt;
      if (unitPrice <= 0 && poQty === 1) unitPrice = compSumAmt;
    } else {
      subtotalBeforeDiscount = purchaseRound2_(poQty * unitPrice);
    }
  } else {
    subtotalBeforeDiscount = purchaseRound2_(poQty * unitPrice);
  }
  var discountAmount = 0;
  if (discountPct > 0) {
    discountAmount = purchaseRound2_(subtotalBeforeDiscount * (discountPct / 100));
  } else {
    var rawDiscAmt = Number(raw.discountAmount !== undefined ? raw.discountAmount : raw.Discount_Amount);
    if (isFinite(rawDiscAmt) && rawDiscAmt > 0) {
      discountAmount = purchaseRound2_(Math.min(subtotalBeforeDiscount, rawDiscAmt));
    }
  }
  var lineAmount = Math.max(0, purchaseRound2_(subtotalBeforeDiscount - discountAmount));
  var billedQty = Math.max(0, Number(raw.billedQty !== undefined ? raw.billedQty : raw.Billed_Qty) || 0);
  var billedAmount = purchaseRound2_(Math.max(0, Number(raw.billedAmount !== undefined ? raw.billedAmount : raw.Billed_Amount) || 0));
  var receivedQty = Math.max(0, purchaseRound2_(Number(raw.receivedQty !== undefined ? raw.receivedQty : raw.Received_Qty) || 0));
  var remToReceive = Math.max(0, purchaseRound2_(poQty - receivedQty));
  return {
    poLineId: purchaseTrim_(raw.poLineId || raw.PO_Line_ID) || ('POL-' + resolvedPoId + '-' + lineNo),
    poId: resolvedPoId,
    poNumber: purchaseTrim_(raw.poNumber || raw.PO_Number || poNumber),
    lineNo: lineNo,
    bomStableKey: purchaseTrim_(raw.bomStableKey || raw.BOM_Stable_Key),
    bomBatchId: purchaseTrim_(raw.bomBatchId || raw.BOM_Batch_ID),
    bomRevisionCode: purchaseTrim_(raw.bomRevisionCode || raw.BOM_Revision_Code),
    prId: resolvedPrId,
    mouldNo: resolvedMould,
    partNumber: purchaseTrim_(raw.partNumber || raw.Part_Number),
    description: purchaseTrim_(raw.description || raw.Description),
    bomSection: purchaseTrim_(raw.bomSection || raw.BOM_Section),
    bomOriginalQty: Number(raw.bomOriginalQty !== undefined ? raw.bomOriginalQty : raw.BOM_Original_Qty) || poQty,
    poQty: poQty,
    uom: purchaseTrim_(raw.uom || raw.UOM) || "No's",
    unitPrice: unitPrice,
    subtotalBeforeDiscount: subtotalBeforeDiscount,
    discountPct: discountPct,
    discountAmount: discountAmount,
    lineAmount: lineAmount,
    billedQty: billedQty,
    remainingQty: Math.max(0, purchaseRound2_(poQty - billedQty)),
    billedAmount: billedAmount,
    remainingAmount: Math.max(0, purchaseRound2_(lineAmount - billedAmount)),
    receivedQty: receivedQty,
    remainingToReceiveQty: remToReceive,
    duplicateOverrideReason: purchaseTrim_(raw.duplicateOverrideReason || raw.Duplicate_Override_Reason),
    remarks: purchaseTrim_(raw.remarks || raw.Remarks),
    bomItemNo: purchaseTrim_(raw.bomItemNo || raw.BOM_Item_No),
    finishedSize: purchaseTrim_(raw.finishedSize || raw.Finished_Size),
    material: purchaseTrim_(raw.material || raw.Material),
    condition: purchaseTrim_(raw.condition || raw.Condition),
    isGroupedSet: isGroupedSet,
    groupType: purchaseTrim_(raw.groupType || raw.Group_Type),
    annexureCode: purchaseTrim_(raw.annexureCode || raw.Annexure_Code).toUpperCase(),
    annexureTitle: purchaseTrim_(raw.annexureTitle || raw.Annexure_Title),
    combinedSetPrice: combinedSetPrice,
    pricingMethod: pricingMethod,
    annexurePricingMode: lineAnnexMode,
    showComponentPricing: showComponentPricing,
    componentReferenceTotal: compSumAmt,
    hasMultiComponentRates: Boolean(isGroupedSet && (combinedSetPrice > 0 || compPricedCount > 0)),
    componentCount: components.length,
    components: components
  };
}

function purchaseOrderLineToSheetRow_(l) {
  return [
    l.poLineId, l.poId, l.poNumber, l.lineNo,
    l.bomStableKey, l.bomBatchId, l.prId,
    l.mouldNo, l.partNumber, l.description, l.bomSection,
    l.bomOriginalQty, l.poQty, l.uom, l.unitPrice, l.lineAmount,
    l.billedQty, l.remainingQty, l.billedAmount, l.remainingAmount,
    l.receivedQty, l.remainingToReceiveQty, l.duplicateOverrideReason, l.remarks,
    l.bomItemNo || '', l.finishedSize || '', l.material || '', l.condition || '',
    l.isGroupedSet ? 'YES' : 'NO', l.groupType || '', l.annexureCode || '', l.annexureTitle || '',
    l.combinedSetPrice || 0, l.discountPct || 0, l.discountAmount || 0,
    l.subtotalBeforeDiscount !== undefined ? l.subtotalBeforeDiscount : (l.lineAmount || 0),
    l.bomRevisionCode || '', JSON.stringify(Array.isArray(l.components) ? l.components : []),
    l.pricingMethod || '', l.annexurePricingMode || '', l.showComponentPricing === false ? 'NO' : 'YES'
  ];
}

function parseJsonArraySafe_(raw) {
  if (Array.isArray(raw)) return raw;
  var txt = purchaseTrim_(raw);
  if (!txt) return [];
  try {
    var parsed = JSON.parse(txt);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function extractPoNotesFromTermsJson_(termsJsonStr) {
  var s = purchaseTrim_(termsJsonStr);
  if (!s || s.charAt(0) !== '{') return '';
  try {
    var parsed = JSON.parse(s);
    if (parsed && typeof parsed === 'object') {
      return purchaseTrim_(parsed.poNotes || parsed.notes || '');
    }
  } catch (e) {}
  return '';
}

function mergePoNotesIntoTermsJson_(termsJsonStr, poNotes) {
  var cleanNotes = purchaseTrim_(poNotes);
  var s = purchaseTrim_(termsJsonStr);
  var obj = {};
  if (s && s.charAt(0) === '{') {
    try {
      var parsed = JSON.parse(s);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) obj = parsed;
    } catch (e) {}
  }
  if (cleanNotes) {
    obj.poNotes = cleanNotes;
  } else if (Object.prototype.hasOwnProperty.call(obj, 'poNotes')) {
    delete obj.poNotes;
  }
  return Object.keys(obj).length > 0 ? JSON.stringify(obj) : (s && s.charAt(0) !== '{' ? s : '');
}

function normalizePurchaseOrderRecord_(raw, externalLinesByPoId) {
  raw = raw || {};
  var poId = purchaseTrim_(raw.poId || raw.PO_ID);
  var poNumber = purchaseTrim_(raw.poNumber || raw.PO_Number);
  var rawLines = Array.isArray(raw.lines)
    ? raw.lines
    : ((externalLinesByPoId && externalLinesByPoId[poId]) ? externalLinesByPoId[poId] : []);
  var lines = rawLines.map(function(l, idx) {
    return normalizePurchaseOrderLineRecord_(l, poId, poNumber, idx);
  });
  var subtotal = purchaseRound2_(lines.reduce(function(acc, l) { return acc + (Number(l.lineAmount) || 0); }, 0));
  var rawSub = Number(raw.subtotalAmount !== undefined ? raw.subtotalAmount : raw.Subtotal_Amount);
  var effSubtotal = lines.length > 0 ? subtotal : purchaseRound2_(isFinite(rawSub) && rawSub > 0 ? rawSub : (Number(raw.totalPoValue !== undefined ? raw.totalPoValue : raw.Total_PO_Value) || 0));
  var totalQty = purchaseRound2_(lines.reduce(function(acc, l) { return acc + (Number(l.poQty) || 0); }, 0));
  var gstMode = purchaseTrim_(raw.gstMode || raw.GST_Mode || 'EXTRA_AT_ACTUALS').toUpperCase() || 'EXTRA_AT_ACTUALS';
  if (gstMode !== 'EXTRA_AT_ACTUALS') gstMode = 'EXTRA_AT_ACTUALS';
  var gstAmount = 0; // Enforced per KTPL commercial term: GST Extra at Actuals on actual tax invoice
  var rawAddChg = Number(raw.additionalCharges !== undefined ? raw.additionalCharges : raw.Additional_Charges);
  var additionalCharges = (isFinite(rawAddChg) && rawAddChg > 0) ? purchaseRound2_(rawAddChg) : 0;
  var additionalChargesNote = purchaseTrim_(raw.additionalChargesNote || raw.Additional_Charges_Note);
  var rawPoDiscPct = Number(raw.discountPct !== undefined ? raw.discountPct : raw.Discount_Pct);
  var poDiscountPct = (isFinite(rawPoDiscPct) && rawPoDiscPct > 0 && rawPoDiscPct <= 100) ? purchaseRound2_(rawPoDiscPct) : 0;
  var lineDiscountsSum = purchaseRound2_(lines.reduce(function(acc, l) { return acc + (Number(l.discountAmount) || 0); }, 0));
  var headerDiscountAmount = 0;
  var subtotalBeforeDiscount = purchaseRound2_(lines.reduce(function(acc, l) {
    return acc + (Number(l.subtotalBeforeDiscount !== undefined ? l.subtotalBeforeDiscount : l.lineAmount) || 0);
  }, 0));
  if (!(lines.length > 0)) subtotalBeforeDiscount = effSubtotal;
  // Prevent double discounting: only apply header discount when line-level discounts are zero
  if (lineDiscountsSum <= 0 && poDiscountPct > 0) {
    headerDiscountAmount = purchaseRound2_(effSubtotal * (poDiscountPct / 100));
  } else if (lineDiscountsSum <= 0) {
    var rawHeaderDiscAmt = Number(raw.discountAmount !== undefined ? raw.discountAmount : raw.Discount_Amount);
    if (isFinite(rawHeaderDiscAmt) && rawHeaderDiscAmt > 0) {
      headerDiscountAmount = purchaseRound2_(Math.min(effSubtotal, rawHeaderDiscAmt));
    }
  }
  var effDiscountTotal = lineDiscountsSum > 0 ? lineDiscountsSum : headerDiscountAmount;
  var netSubtotalAfterDiscount = Math.max(0, purchaseRound2_(effSubtotal - headerDiscountAmount));
  var computedFinalPayable = purchaseRound2_(netSubtotalAfterDiscount + additionalCharges + gstAmount);
  var totalVal = computedFinalPayable;
  var rawPoCredit = raw.creditDays !== undefined ? raw.creditDays : raw.Credit_Days;
  var rawPoTerms = raw.paymentTerms || raw.Payment_Terms;
  var parsedPoCredit = parseStrictNonNegativeWholeCreditDays_(rawPoCredit);
  var hasPoCredit = parsedPoCredit.provided && parsedPoCredit.valid;
  var creditDays = hasPoCredit ? parsedPoCredit.value : null;
  var creditDaysMissing = !hasPoCredit;
  var status = purchaseTrim_(raw.status || raw.Status || 'DRAFT').toUpperCase();
  if (PO_STATUS_LIST.indexOf(status) === -1) status = 'DRAFT';

  var billedAmt = purchaseRound2_(Number(raw.totalBilledAmount !== undefined ? raw.totalBilledAmount : raw.Total_Billed_Amount) || 0);
  var billedQty = purchaseRound2_(Number(raw.totalBilledQty !== undefined ? raw.totalBilledQty : raw.Total_Billed_Qty) || 0);
  var linkedBillsRaw = raw.linkedBillIds !== undefined ? raw.linkedBillIds : raw.Linked_Bill_IDs;
  var linkedBillIds = Array.isArray(linkedBillsRaw)
    ? linkedBillsRaw.filter(Boolean)
    : purchaseTrim_(linkedBillsRaw).split(',').map(purchaseTrim_).filter(Boolean);

  var mouldList = [];
  var seenM = {};
  lines.forEach(function(l) {
    if (l.mouldNo && !seenM[l.mouldNo]) { seenM[l.mouldNo] = true; mouldList.push(l.mouldNo); }
  });
  var mouldSummary = purchaseTrim_(raw.mouldNumbersSummary || raw.Mould_Numbers_Summary) || mouldList.join('/');
  var rawTermsJson = purchaseTrim_(raw.termsJson || raw.Terms_JSON);
  var resolvedPoNotes = purchaseTrim_(
    raw.poNotes !== undefined ? raw.poNotes
      : (raw.PO_Notes !== undefined ? raw.PO_Notes
        : (raw.notes !== undefined ? raw.notes : extractPoNotesFromTermsJson_(rawTermsJson)))
  );
  var mergedTermsJson = mergePoNotesIntoTermsJson_(rawTermsJson, resolvedPoNotes);

  var receivedQtyTotal = purchaseRound2_(lines.reduce(function(acc, l) { return acc + (Number(l.receivedQty) || 0); }, 0));
  var remainingReceiveTotal = purchaseRound2_(lines.reduce(function(acc, l) {
    return acc + (Number(l.remainingToReceiveQty !== undefined ? l.remainingToReceiveQty : l.poQty) || 0);
  }, 0));
  var parsedGrnIds = parseJsonArraySafe_(raw.linkedGrnIds !== undefined ? raw.linkedGrnIds : raw.Linked_GRN_IDs);
  var allLinesReceived = lines.length > 0 && lines.every(function(l) {
    return (Number(l.remainingToReceiveQty) || 0) <= 0.0001;
  });
  var computedReceiptStatus = 'NOT_RECEIVED';
  if (allLinesReceived && totalQty > 0 && receivedQtyTotal >= totalQty - 0.0001) {
    computedReceiptStatus = 'FULLY_RECEIVED';
  } else if (receivedQtyTotal > 0.0001 || parsedGrnIds.length > 0) {
    computedReceiptStatus = 'PARTIALLY_RECEIVED';
  }
  var parsedPrIds = parseJsonArraySafe_(raw.prIds !== undefined ? raw.prIds : raw.PR_IDs_JSON)
    .map(purchaseTrim_).filter(Boolean);
  var scalarPrId = purchaseTrim_(raw.prId || raw.PR_ID);
  if (scalarPrId) {
    scalarPrId.split(/[,/]+/).map(purchaseTrim_).filter(Boolean).forEach(function(token) {
      if (parsedPrIds.indexOf(token) === -1) parsedPrIds.push(token);
    });
  }
  lines.forEach(function(l) {
    if (l.prId) {
      String(l.prId).split(/[,/]+/).map(purchaseTrim_).filter(Boolean).forEach(function(token) {
        if (parsedPrIds.indexOf(token) === -1) parsedPrIds.push(token);
      });
    }
  });
  var prSummaryStr = scalarPrId || parsedPrIds.join('/');
  var poOut = {
    poId: poId,
    gsn: purchaseTrim_(raw.gsn || raw.GSN).toUpperCase(),
    verificationToken: purchaseTrim_(raw.verificationToken || raw.Verification_Token),
    supersedesPoId: purchaseTrim_(raw.supersedesPoId || raw.Supersedes_PO_ID),
    supersededByPoId: purchaseTrim_(raw.supersededByPoId || raw.Superseded_By_PO_ID),
    supersededByPoNumber: purchaseTrim_(raw.supersededByPoNumber || raw.Superseded_By_PO_Number),
    supersededByGsn: purchaseTrim_(raw.supersededByGsn || raw.Superseded_By_GSN).toUpperCase(),
    poNumber: poNumber,
    poDate: parsePurchaseDateIso_(raw.poDate || raw.PO_Date) || purchaseTodayIso_(),
    fiscalYear: purchaseTrim_(raw.fiscalYear || raw.Fiscal_Year) || computeIndianFiscalYearCode_(raw.poDate || raw.PO_Date),
    sequenceNo: parseInt(raw.sequenceNo !== undefined ? raw.sequenceNo : raw.Sequence_No, 10) || 0,
    sourceType: purchaseTrim_(raw.sourceType || raw.Source_Type || 'BOM'),
    prId: prSummaryStr,
    prIds: parsedPrIds,
    bomBatchId: purchaseTrim_(raw.bomBatchId || raw.BOM_Batch_ID),
    projectId: purchaseTrim_(raw.projectId || raw.Project_ID),
    projectName: purchaseTrim_(raw.projectName || raw.Project_Name),
    buyerDepartment: validatePurchaseDepartmentKey_(raw.buyerDepartment || raw.Buyer_Department) || 'SUPPLY_CHAIN',
    mouldNumbersSummary: mouldSummary,
    supplierId: purchaseTrim_(raw.supplierId || raw.Supplier_ID),
    supplierName: purchaseTrim_(raw.supplierName || raw.Supplier_Name),
    supplierLegalName: purchaseTrim_(raw.supplierLegalName || raw.Supplier_Legal_Name) || purchaseTrim_(raw.supplierName || raw.Supplier_Name),
    supplierAddress: purchaseTrim_(raw.supplierAddress || raw.Supplier_Address),
    supplierGstin: purchaseTrim_(raw.supplierGstin || raw.Supplier_GSTIN).toUpperCase(),
    supplierContact: purchaseTrim_(raw.supplierContact || raw.Supplier_Contact),
    quotationNo: purchaseTrim_(raw.quotationNo || raw.Quotation_No),
    quotationDate: parsePurchaseDateIso_(raw.quotationDate || raw.Quotation_Date),
    expectedDeliveryType: purchaseTrim_(raw.expectedDeliveryType || raw.Expected_Delivery_Type || 'IMMEDIATE').toUpperCase() === 'DATE' ? 'DATE' : 'IMMEDIATE',
    expectedDeliveryDate: parsePurchaseDateIso_(raw.expectedDeliveryDate || raw.Expected_Delivery_Date),
    deliveryTerms: purchaseTrim_(raw.deliveryTerms || raw.Delivery_Terms),
    freightTerms: purchaseTrim_(raw.freightTerms || raw.Freight_Terms),
    currency: purchaseTrim_(raw.currency || raw.Currency) || 'INR',
    subtotalBeforeDiscount: subtotalBeforeDiscount,
    discountPct: poDiscountPct,
    discountAmount: effDiscountTotal,
    subtotalAmount: netSubtotalAfterDiscount,
    annexurePricingMode: (purchaseTrim_(raw.annexurePricingMode || raw.Annexure_Pricing_Mode || 'WITH_COST').toUpperCase() === 'WITHOUT_COST' ? 'WITHOUT_COST' : 'WITH_COST'),
    finalizedQuotationId: purchaseTrim_(raw.finalizedQuotationId || raw.Finalized_Quotation_ID),
    quotationFinalizedBy: purchaseTrim_(raw.quotationFinalizedBy || raw.Quotation_Finalized_By),
    quotationFinalizedAt: purchaseTrim_(raw.quotationFinalizedAt || raw.Quotation_Finalized_At),
    quotationsReceived: parseJsonArraySafe_(raw.quotationsReceived !== undefined ? raw.quotationsReceived : raw.Quotations_Received_JSON),
    budgetValidation: (function() {
      var bvRaw = raw.budgetValidation !== undefined ? raw.budgetValidation : raw.Budget_Validation_JSON;
      if (bvRaw && typeof bvRaw === 'object') return bvRaw;
      try { return bvRaw ? JSON.parse(String(bvRaw)) : null; } catch (eBv) { return null; }
    })(),
    gstMode: gstMode,
    gstAmount: gstAmount,
    additionalCharges: additionalCharges,
    additionalChargesNote: additionalChargesNote,
    finalPayableAmount: totalVal,
    taxNote: purchaseTrim_(raw.taxNote || raw.Tax_Note) || 'Extra at Actuals',
    totalPoValue: totalVal,
    amountInWords: formatAmountInWordsInr_(totalVal),
    revisionNo: Math.max(0, parseInt(raw.revisionNo !== undefined ? raw.revisionNo : raw.Revision_No, 10) || 0),
    lastAmendmentReason: purchaseTrim_(raw.lastAmendmentReason || raw.Last_Amendment_Reason),
    lastAmendedBy: purchaseTrim_(raw.lastAmendedBy || raw.Last_Amended_By),
    lastAmendedAt: purchaseTrim_(raw.lastAmendedAt || raw.Last_Amended_At),
    amendmentHistory: parseJsonArraySafe_(raw.amendmentHistory !== undefined ? raw.amendmentHistory : raw.Amendment_History_JSON),
    shipTo: purchaseTrim_(raw.shipTo || raw.Ship_To) || ((typeof KTPL_COMPANY_PROFILE !== 'undefined') ? KTPL_COMPANY_PROFILE.shipTo : 'Karthigeya Tool Room'),
    packingForwarding: purchaseTrim_(raw.packingForwarding || raw.Packing_Forwarding) || 'Supplier Scope',
    paymentTerms: creditDaysMissing
      ? (purchaseTrim_(rawPoTerms) || 'Credit Days Missing — Action Required')
      : formatSupplierPaymentTermsLabel_(creditDays, rawPoTerms),
    creditDays: creditDays,
    creditDaysMissing: creditDaysMissing,
    poNotes: resolvedPoNotes,
    termsJson: mergedTermsJson,
    duplicateBomOverrideReason: purchaseTrim_(raw.duplicateBomOverrideReason || raw.Duplicate_BOM_Override_Reason),
    lineCount: lines.length,
    totalPoQty: totalQty,
    lines: lines,
    status: status,
    preparedBy: purchaseTrim_(raw.preparedBy || raw.Prepared_By),
    preparedName: purchaseTrim_(raw.preparedName || raw.Prepared_Name),
    preparedRole: purchaseTrim_(raw.preparedRole || raw.Prepared_Role),
    preparedAt: purchaseTrim_(raw.preparedAt || raw.Prepared_At),
    financeCheckedBy: purchaseTrim_(raw.financeCheckedBy || raw.Finance_Checked_By),
    financeCheckedName: purchaseTrim_(raw.financeCheckedName || raw.Finance_Checked_Name),
    financeCheckedRole: purchaseTrim_(raw.financeCheckedRole || raw.Finance_Checked_Role),
    financeCheckedAt: purchaseTrim_(raw.financeCheckedAt || raw.Finance_Checked_At),
    financeRemarks: purchaseTrim_(raw.financeRemarks || raw.Finance_Remarks),
    plantHeadApprovedBy: purchaseTrim_(raw.plantHeadApprovedBy || raw.Plant_Head_Approved_By),
    plantHeadApprovedName: purchaseTrim_(raw.plantHeadApprovedName || raw.Plant_Head_Approved_Name),
    plantHeadApprovedRole: purchaseTrim_(raw.plantHeadApprovedRole || raw.Plant_Head_Approved_Role),
    plantHeadApprovedAt: purchaseTrim_(raw.plantHeadApprovedAt || raw.Plant_Head_Approved_At),
    plantHeadRemarks: purchaseTrim_(raw.plantHeadRemarks || raw.Plant_Head_Remarks),
    directorAuthorizedBy: purchaseTrim_(raw.directorAuthorizedBy || raw.Director_Authorized_By),
    directorAuthorizedName: purchaseTrim_(raw.directorAuthorizedName || raw.Director_Authorized_Name),
    directorAuthorizedRole: purchaseTrim_(raw.directorAuthorizedRole || raw.Director_Authorized_Role),
    directorAuthorizedAt: purchaseTrim_(raw.directorAuthorizedAt || raw.Director_Authorized_At),
    directorRemarks: purchaseTrim_(raw.directorRemarks || raw.Director_Remarks),
    rejectedBy: purchaseTrim_(raw.rejectedBy || raw.Rejected_By),
    rejectedAt: purchaseTrim_(raw.rejectedAt || raw.Rejected_At),
    rejectedStage: purchaseTrim_(raw.rejectedStage || raw.Rejected_Stage),
    rejectionReason: purchaseTrim_(raw.rejectionReason || raw.Rejection_Reason),
    issuedBy: purchaseTrim_(raw.issuedBy || raw.Issued_By),
    issuedAt: purchaseTrim_(raw.issuedAt || raw.Issued_At),
    cancelledBy: purchaseTrim_(raw.cancelledBy || raw.Cancelled_By),
    cancelledAt: purchaseTrim_(raw.cancelledAt || raw.Cancelled_At),
    cancelReason: purchaseTrim_(raw.cancelReason || raw.Cancel_Reason),
    totalBilledAmount: billedAmt,
    remainingPoAmount: Math.max(0, purchaseRound2_(totalVal - billedAmt)),
    totalBilledQty: billedQty,
    remainingPoQty: Math.max(0, purchaseRound2_(totalQty - billedQty)),
    billCount: parseInt(raw.billCount !== undefined ? raw.billCount : raw.Bill_Count, 10) || linkedBillIds.length,
    linkedBillIds: linkedBillIds,
    linkedGrnIds: parsedGrnIds,
    totalReceivedQty: receivedQtyTotal,
    remainingToReceiveQty: remainingReceiveTotal,
    receiptStatus: computedReceiptStatus,
    isFullyReceived: Boolean(computedReceiptStatus === 'FULLY_RECEIVED'),
    receiptCompletedAt: purchaseTrim_(raw.receiptCompletedAt || raw.Receipt_Completed_At),
    approvalHistory: parseJsonArraySafe_(raw.approvalHistory !== undefined ? raw.approvalHistory : raw.Approval_History_JSON),
    createdBy: purchaseTrim_(raw.createdBy || raw.Created_By),
    createdAt: purchaseTrim_(raw.createdAt || raw.Created_At),
    updatedBy: purchaseTrim_(raw.updatedBy || raw.Updated_By),
    updatedAt: purchaseTrim_(raw.updatedAt || raw.Updated_At)
  };
  var supEmailVal = purchaseTrim_(raw.supplierEmail || raw.Supplier_Email).toLowerCase();
  if (supEmailVal) poOut.supplierEmail = supEmailVal;
  var poEmailStatusVal = purchaseTrim_(raw.poEmailStatus !== undefined ? raw.poEmailStatus : raw.Email_Status).toUpperCase();
  if (poEmailStatusVal) poOut.poEmailStatus = poEmailStatusVal;
  var poEmailRecipientVal = purchaseTrim_(raw.poEmailRecipient !== undefined ? raw.poEmailRecipient : raw.Email_Recipient);
  if (poEmailRecipientVal) poOut.poEmailRecipient = poEmailRecipientVal;
  else if (poEmailStatusVal && supEmailVal) poOut.poEmailRecipient = supEmailVal;
  var poEmailCcVal = purchaseTrim_(raw.poEmailCc !== undefined ? raw.poEmailCc : raw.Email_CC);
  if (poEmailCcVal) poOut.poEmailCc = poEmailCcVal;
  var poEmailSentAtVal = purchaseTrim_(raw.poEmailSentAt !== undefined ? raw.poEmailSentAt : raw.Email_Sent_At);
  if (poEmailSentAtVal) poOut.poEmailSentAt = poEmailSentAtVal;
  var poEmailSentByVal = purchaseTrim_(raw.poEmailSentBy !== undefined ? raw.poEmailSentBy : raw.Email_Sent_By);
  if (poEmailSentByVal) poOut.poEmailSentBy = poEmailSentByVal;
  else if (poEmailStatusVal === 'SENT' && poOut.directorAuthorizedBy) poOut.poEmailSentBy = poOut.directorAuthorizedBy;
  var rawEmailRev = raw.poEmailRevisionNo !== undefined ? raw.poEmailRevisionNo : raw.Email_Revision_No;
  if (rawEmailRev !== '' && rawEmailRev !== null && rawEmailRev !== undefined) {
    var parsedEmailRev = parseInt(rawEmailRev, 10);
    if (isFinite(parsedEmailRev) && parsedEmailRev >= 0) poOut.poEmailRevisionNo = parsedEmailRev;
  } else if (poEmailStatusVal === 'SENT') {
    poOut.poEmailRevisionNo = poOut.revisionNo;
  }
  var poEmailLastErrVal = purchaseTrim_(raw.poEmailLastError !== undefined ? raw.poEmailLastError : raw.Email_Last_Error);
  if (poEmailLastErrVal) poOut.poEmailLastError = poEmailLastErrVal;
  var poEmailHistoryVal = parseJsonArraySafe_(raw.poEmailHistory !== undefined ? raw.poEmailHistory : raw.Email_History_JSON);
  if (poEmailHistoryVal.length > 0) poOut.poEmailHistory = poEmailHistoryVal;
  var closedAtVal = purchaseTrim_(raw.closedAt || raw.Closed_At);
  if (closedAtVal) poOut.closedAt = closedAtVal;
  var priorPreCloseVal = purchaseTrim_(raw.priorPreCloseStatus || '');
  if (priorPreCloseVal) poOut.priorPreCloseStatus = priorPreCloseVal;
  var explicitPanVal = purchaseTrim_(raw.supplierPan || raw.Supplier_PAN).toUpperCase();
  if (explicitPanVal && explicitPanVal !== extractPanFromGstin_(poOut.supplierGstin)) poOut.supplierPan = explicitPanVal;
  var supStateVal = purchaseTrim_(raw.supplierState || raw.Supplier_State);
  if (supStateVal) poOut.supplierState = supStateVal;
  var supCountryVal = purchaseTrim_(raw.supplierCountry || raw.Supplier_Country);
  if (supCountryVal) poOut.supplierCountry = supCountryVal;
  var quotAttId = purchaseTrim_(raw.quotationAttachmentFileId || raw.Quotation_Attachment_File_ID);
  var quotAttName = purchaseTrim_(raw.quotationAttachmentName || raw.Quotation_Attachment_Name);
  var quotAttMime = purchaseTrim_(raw.quotationAttachmentMimeType || raw.Quotation_Attachment_Mime_Type).toLowerCase();
  if (quotAttId) {
    poOut.quotationAttachmentFileId = quotAttId;
    if (quotAttName) poOut.quotationAttachmentName = quotAttName;
    if (quotAttMime) poOut.quotationAttachmentMimeType = quotAttMime;
    poOut.hasQuotationAttachment = true;
  }
  return poOut;
}

function purchaseOrderToSheetRow_(po) {
  return [
    po.poId, po.poNumber, po.poDate, po.fiscalYear, po.sequenceNo,
    po.sourceType, po.prId, po.bomBatchId, po.projectId, po.projectName,
    po.buyerDepartment, po.mouldNumbersSummary, po.supplierId, po.supplierName,
    po.supplierLegalName, po.supplierAddress, po.supplierGstin, po.supplierContact,
    po.quotationNo, po.quotationDate, po.expectedDeliveryType, po.expectedDeliveryDate,
    po.currency, po.subtotalAmount, po.taxNote, po.totalPoValue, po.amountInWords,
    po.shipTo, po.packingForwarding, po.paymentTerms, (po.creditDaysMissing || po.creditDays === null || po.creditDays === undefined) ? '' : po.creditDays, po.termsJson,
    po.duplicateBomOverrideReason, po.lineCount, po.totalPoQty, po.status,
    po.preparedBy, po.preparedName, po.preparedAt,
    po.financeCheckedBy, po.financeCheckedName, po.financeCheckedAt, po.financeRemarks,
    po.plantHeadApprovedBy, po.plantHeadApprovedName, po.plantHeadApprovedAt, po.plantHeadRemarks,
    po.directorAuthorizedBy, po.directorAuthorizedName, po.directorAuthorizedAt, po.directorRemarks,
    po.rejectedBy, po.rejectedAt, po.rejectedStage, po.rejectionReason,
    po.issuedBy, po.issuedAt, po.cancelledBy, po.cancelledAt, po.cancelReason,
    po.totalBilledAmount, po.remainingPoAmount, po.totalBilledQty, po.remainingPoQty,
    po.billCount, (po.linkedBillIds || []).join(','), JSON.stringify(po.linkedGrnIds || []),
    JSON.stringify(po.approvalHistory || []),
    po.createdBy, po.createdAt, po.updatedBy, po.updatedAt,
    po.gstMode || 'EXTRA_AT_ACTUALS', po.gstAmount || 0,
    po.additionalCharges || 0, po.additionalChargesNote || '',
    po.finalPayableAmount || po.totalPoValue || 0,
    po.revisionNo || 0, po.lastAmendmentReason || '',
    po.lastAmendedBy || '', po.lastAmendedAt || '',
    JSON.stringify(po.amendmentHistory || []),
    po.gsn || '',
    po.verificationToken || '',
    po.supersedesPoId || '',
    po.supersededByPoId || '',
    po.supersededByPoNumber || '',
    po.supersededByGsn || '',
    po.preparedRole || '',
    po.financeCheckedRole || '',
    po.plantHeadApprovedRole || '',
    po.directorAuthorizedRole || '',
    po.supplierState || '',
    po.supplierCountry || '',
    po.poEmailStatus || '',
    po.poEmailRecipient || '',
    po.poEmailCc || '',
    po.poEmailSentAt || '',
    po.poEmailSentBy || '',
    (po.poEmailRevisionNo === null || po.poEmailRevisionNo === undefined) ? '' : po.poEmailRevisionNo,
    po.poEmailLastError || '',
    JSON.stringify(po.poEmailHistory || []),
    po.supplierEmail || '',
    po.quotationAttachmentFileId || '',
    po.quotationAttachmentName || '',
    po.quotationAttachmentMimeType || '',
    JSON.stringify(Array.isArray(po.prIds) ? po.prIds : []),
    po.discountPct || 0,
    po.discountAmount || 0,
    po.subtotalBeforeDiscount !== undefined ? po.subtotalBeforeDiscount : (po.subtotalAmount || 0),
    po.annexurePricingMode || 'WITH_COST',
    po.finalizedQuotationId || '',
    po.quotationFinalizedBy || '',
    po.quotationFinalizedAt || '',
    po.deliveryTerms || '',
    po.freightTerms || '',
    JSON.stringify(Array.isArray(po.quotationsReceived) ? po.quotationsReceived : []),
    po.budgetValidation ? JSON.stringify(po.budgetValidation) : ''
  ];
}

function loadAllPurchaseOrderLines_() {
  var propList = getPurchaseJsonArrayProp_(PROP_KEYS.PURCHASE_ORDER_LINES_STORE);
  var wb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
  var sheetRows = readSheetObjectsSafe_(wb, PO_SHEET_NAMES.ORDER_LINES);
  return mergeByImmutableId_(propList, sheetRows, 'poLineId', function(r) {
    return normalizePurchaseOrderLineRecord_(r);
  }).map(function(l, idx) {
    return normalizePurchaseOrderLineRecord_(l, l.poId, l.poNumber, idx);
  });
}

function loadAllPurchaseOrders_() {
  var allLines = loadAllPurchaseOrderLines_();
  var linesByPoId = {};
  allLines.forEach(function(l) {
    if (!l || !l.poId) return;
    if (!linesByPoId[l.poId]) linesByPoId[l.poId] = [];
    linesByPoId[l.poId].push(l);
  });
  Object.keys(linesByPoId).forEach(function(id) {
    linesByPoId[id].sort(function(a, b) { return a.lineNo - b.lineNo; });
  });

  var propList = getPurchaseJsonArrayProp_(PROP_KEYS.PURCHASE_ORDERS_STORE);
  var wb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
  var sheetRows = readSheetObjectsSafe_(wb, PO_SHEET_NAMES.ORDERS);
  return mergeByImmutableId_(propList, sheetRows, 'poId', function(r) {
    return normalizePurchaseOrderRecord_(r, linesByPoId);
  }).map(function(o) {
    if ((!o.lines || o.lines.length === 0) && linesByPoId[o.poId]) {
      o.lines = linesByPoId[o.poId];
    }
    return normalizePurchaseOrderRecord_(o, linesByPoId);
  });
}

function compactPoForPropertyStore_(po) {
  if (!po || typeof po !== 'object') return po;
  var copy = {};
  Object.keys(po).forEach(function(k) { copy[k] = po[k]; });
  if (!copy.totalReceivedQty) delete copy.totalReceivedQty;
  if (copy.remainingToReceiveQty === copy.totalPoQty) delete copy.remainingToReceiveQty;
  if (copy.receiptStatus === 'NOT_RECEIVED') delete copy.receiptStatus;
  if (!copy.isFullyReceived) delete copy.isFullyReceived;
  if (!copy.receiptCompletedAt) delete copy.receiptCompletedAt;
  delete copy.lines;
  delete copy.poEmailHistory;
  delete copy.hasQuotationAttachment;
  delete copy.budgetValidation;
  if (!Array.isArray(copy.prIds) || copy.prIds.length <= 1) delete copy.prIds;
  if (!copy.finalizedQuotationId) delete copy.finalizedQuotationId;
  if (!copy.discountPct) delete copy.discountPct;
  if (!copy.discountAmount) delete copy.discountAmount;
  if (!copy.bomRevisionCode) delete copy.bomRevisionCode;
  if (!copy.freightTerms) delete copy.freightTerms;
  if (copy.annexurePricingMode === 'WITH_COST') delete copy.annexurePricingMode;
  if (copy.subtotalBeforeDiscount === copy.subtotalAmount) delete copy.subtotalBeforeDiscount;
  if (copy.poEmailRecipient && copy.poEmailRecipient === copy.supplierEmail) delete copy.poEmailRecipient;
  if (copy.poEmailStatus === 'SENT' && copy.poEmailSentBy && copy.poEmailSentBy === copy.directorAuthorizedBy) delete copy.poEmailSentBy;
  if (copy.poEmailStatus === 'SENT' && copy.poEmailRevisionNo === copy.revisionNo) delete copy.poEmailRevisionNo;
  if (Array.isArray(copy.approvalHistory) && copy.approvalHistory.length > 0) {
    copy.approvalHistory = copy.approvalHistory.filter(function(h) {
      return h && h.stage !== 'EMAIL_DISPATCH';
    });
  }
  return copy;
}

function persistPurchaseOrderWithLines_(po, existingOrders) {
  var normPo = normalizePurchaseOrderRecord_(po);
  var props = PropertiesService.getScriptProperties();
  var prevLinesProp = null;
  var prevOrdersProp = null;
  try {
    prevLinesProp = props.getProperty(PROP_KEYS.PURCHASE_ORDER_LINES_STORE);
    prevOrdersProp = props.getProperty(PROP_KEYS.PURCHASE_ORDERS_STORE);
  } catch (eSnap) {}

  var restorePrimaryProps = function() {
    try {
      if (prevLinesProp !== null && prevLinesProp !== undefined) props.setProperty(PROP_KEYS.PURCHASE_ORDER_LINES_STORE, prevLinesProp);
      else props.deleteProperty(PROP_KEYS.PURCHASE_ORDER_LINES_STORE);
      if (prevOrdersProp !== null && prevOrdersProp !== undefined) props.setProperty(PROP_KEYS.PURCHASE_ORDERS_STORE, prevOrdersProp);
      else props.deleteProperty(PROP_KEYS.PURCHASE_ORDERS_STORE);
    } catch (eRb) {}
  };

  try {
    var existingAllLines = loadAllPurchaseOrderLines_().filter(function(l) {
      return l && l.poId !== normPo.poId;
    });
    var nextLines = existingAllLines.concat(normPo.lines);

    // Persist line items first (sheet is authoritative, property store keeps bounded cache)
    var propLinesRes = savePurchaseJsonProp_(PROP_KEYS.PURCHASE_ORDER_LINES_STORE, nextLines);
    var anyLineSynced = true;
    for (var li = 0; li < normPo.lines.length; li++) {
      var l = normPo.lines[li];
      var lr = upsertSheetRowById_(
        PO_SHEET_NAMES.ORDER_LINES,
        PURCHASE_ORDER_LINE_HEADERS,
        1,
        l.poLineId,
        purchaseOrderLineToSheetRow_(l)
      );
      if (!lr.synced) anyLineSynced = false;
    }
    if (!propLinesRes.ok && !anyLineSynced) {
      restorePrimaryProps();
      return {
        ok: false,
        error: errorResponse_('PERSISTENCE_FAILED', 'Unable to persist Purchase Order line items cleanly.')
      };
    }
    if (!propLinesRes.ok && anyLineSynced && nextLines.length > 1) {
      var cachedLines = nextLines.slice();
      while (cachedLines.length > 1 && JSON.stringify(cachedLines).length > 8500) {
        cachedLines.shift();
      }
      savePurchaseJsonProp_(PROP_KEYS.PURCHASE_ORDER_LINES_STORE, cachedLines);
    }

    // Persist PO header
    var list = Array.isArray(existingOrders) ? existingOrders.slice() : loadAllPurchaseOrders_();
    var filtered = list.filter(function(item) { return item && item.poId !== normPo.poId; });
    filtered.push(normPo);
    var compactFiltered = filtered.map(compactPoForPropertyStore_);
    var res = persistPurchaseEntityWithSheetFallback_(
      PROP_KEYS.PURCHASE_ORDERS_STORE,
      compactFiltered,
      PO_SHEET_NAMES.ORDERS,
      PURCHASE_ORDER_HEADERS,
      normPo.poId,
      purchaseOrderToSheetRow_(normPo),
      'Unable to persist Purchase Order to Script Properties or worksheet.'
    );
    if (!res.ok) {
      restorePrimaryProps();
      return res;
    }
    if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_(PO_SHEET_NAMES.ORDER_LINES);
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['PO', 'PB', 'PROJ', 'OVERVIEW']);
    return { ok: true, data: normPo };
  } catch (ePersist) {
    Logger.log('PurchaseOrders: persistPurchaseOrderWithLines_ error: ' + (ePersist && ePersist.message ? ePersist.message : ePersist));
    restorePrimaryProps();
    return {
      ok: false,
      error: errorResponse_('PERSISTENCE_FAILED', 'Purchase Order write rolled back cleanly due to a persistence failure.')
    };
  }
}

function getAuthorizedDirectorEmails_() {
  try {
    var raw = (typeof getScriptProp_ === 'function')
      ? getScriptProp_(PROP_KEYS.AUTHORIZED_DIRECTOR_EMAILS)
      : PropertiesService.getScriptProperties().getProperty(PROP_KEYS.AUTHORIZED_DIRECTOR_EMAILS);
    if (!raw || typeof raw !== 'string') return [];
    return raw.split(',').map(function(s) { return purchaseTrim_(s).toLowerCase(); }).filter(Boolean);
  } catch (e) {
    return [];
  }
}

function isPurchaseOrdersEditorRole_(userProfile) {
  if (!userProfile || !userProfile.authenticated || !userProfile.role || !ROLES[userProfile.role]) {
    return false;
  }
  if (userProfile.isAdmin === true) return true;
  if (userProfile.isPurchaseDesk === true) return true;
  if (userProfile.division === 'SUPPLY_CHAIN' || userProfile.division === 'FINANCE') return true;
  if (userProfile.role !== 'BOARD' && userProfile.role !== 'CEO' && userProfile.role !== 'COO' &&
      typeof canAccessDivision_ === 'function' &&
      (canAccessDivision_(userProfile, 'FINANCE') || canAccessDivision_(userProfile, 'SUPPLY_CHAIN'))) {
    return true;
  }
  return false;
}

function getPoRoleCapabilities_(userProfile) {
  var authenticated = Boolean(userProfile && userProfile.authenticated);
  var role = userProfile && userProfile.role;
  var emailLower = purchaseTrim_(userProfile && userProfile.email).toLowerCase();
  var isAdmin = Boolean(userProfile && userProfile.isAdmin === true);
  var isFinance = Boolean(authenticated && (canAccessPurchaseFinance_(userProfile)));
  var isPurchaseDesk = Boolean(authenticated && (userProfile.isPurchaseDesk === true || userProfile.division === 'SUPPLY_CHAIN'));
  var isPlantHead = Boolean(authenticated && (role === 'COO' || isAdmin));
  var hasDirectorRole = Boolean(authenticated && (role === 'BOARD' || role === 'CEO'));
  var explicitDirectors = getAuthorizedDirectorEmails_();
  var isDirector = hasDirectorRole && (explicitDirectors.length === 0 || (emailLower && explicitDirectors.indexOf(emailLower) !== -1));
  var canEditPo = Boolean(authenticated && isPurchaseOrdersEditorRole_(userProfile));
  return {
    isAdmin: isAdmin,
    isPurchase: isPurchaseDesk,
    canCreatePo: canEditPo,
    canEditPo: canEditPo,
    canAmendPo: canEditPo,
    canCancelPo: canEditPo,
    canCompleteCreditDays: canEditPo,
    canEditSuppliers: canEditPo,
    canVerifyFinance: isFinance,
    canApprovePlantHead: isPlantHead,
    canApproveDirector: isDirector,
    canCancelIssuedPo: Boolean(authenticated && (isFinance || isPlantHead || isDirector || isAdmin))
  };
}

function checkPoProtectedPayloadTampering_(payload, userProfile, options) {
  payload = payload || {};
  options = options || {};
  var actorLower = purchaseTrim_(userProfile && userProfile.email).toLowerCase();
  var tampered = Boolean(
    payload.approvalHistory ||
    payload.amendmentHistory ||
    payload.financeCheckedBy ||
    payload.financeCheckedAt ||
    payload.plantHeadApprovedBy ||
    payload.plantHeadApprovedAt ||
    payload.directorAuthorizedBy ||
    payload.directorAuthorizedAt ||
    payload.issuedBy ||
    payload.issuedAt ||
    (payload.sequenceNo !== undefined && payload.sequenceNo !== '' && Number(payload.sequenceNo) > 0) ||
    (payload.revisionNo !== undefined && payload.revisionNo !== '' && Number(payload.revisionNo) >= 0) ||
    (!options.allowPoNumberField && payload.poNumber) ||
    (!purchaseTrim_(payload.poId) && purchaseTrim_(payload.gsn)) ||
    (!purchaseTrim_(payload.poId) && purchaseTrim_(payload.verificationToken)) ||
    Boolean(payload.supersededByPoId || payload.supersededByPoNumber || payload.supersededByGsn) ||
    Boolean(payload.financeCheckedRole || payload.plantHeadApprovedRole || payload.directorAuthorizedRole) ||
    Boolean(payload.poEmailStatus || payload.poEmailRecipient || payload.poEmailCc || payload.poEmailSentAt || payload.poEmailSentBy || payload.poEmailHistory) ||
    (payload.status && ['DRAFT', 'SUBMITTED'].indexOf(String(payload.status).toUpperCase()) === -1) ||
    (payload.createdBy && purchaseTrim_(payload.createdBy).toLowerCase() !== actorLower && !purchaseTrim_(payload.poId))
  );
  if (tampered) {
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
        targetEntity: 'PURCHASE_ORDER_PAYLOAD',
        resourceId: purchaseTrim_(payload.poId) || 'NEW',
        summary: 'Blocked protected approval, sequence, revision, or issuance audit tampering in PO payload.'
      });
    }
    return errorResponse_('PAYLOAD_TAMPERING_DETECTED', 'Protected PO approval, numbering, revision, and issuance audit fields cannot be supplied by the client.');
  }
  return null;
}

function buildImmutablePoHistoryEntry_(opts) {
  opts = opts || {};
  var actor = opts.userProfile || {};
  return {
    historyId: (typeof purchaseGenId_ === 'function') ? purchaseGenId_('POH') : ('POH-' + new Date().getTime()),
    revisionNo: Math.max(0, Number(opts.revisionNo) || 0),
    poNumberSnapshot: purchaseTrim_(opts.poNumberSnapshot),
    totalPayableSnapshot: purchaseRound2_(Number(opts.totalPayableSnapshot) || 0),
    action: purchaseTrim_(opts.action),
    fromStatus: purchaseTrim_(opts.fromStatus),
    toStatus: purchaseTrim_(opts.toStatus),
    stage: purchaseTrim_(opts.stage),
    actorEmail: purchaseTrim_(actor.email),
    actorName: purchaseTrim_(opts.actorName || getPoActorDisplayName_(actor)),
    actorRole: purchaseTrim_(actor.role),
    timestamp: purchaseTrim_(opts.timestamp || purchaseNowIso_()),
    remarks: purchaseTrim_(opts.remarks)
  };
}

function computeBomAllocationsFromOrders_(orders, excludePoId) {
  var byKey = {};
  (orders || []).forEach(function(po) {
    if (!po || po.poId === excludePoId) return;
    if (po.status === 'REJECTED' || po.status === 'CANCELLED' || po.status === 'SUPERSEDED') return;
    var poLabel = po.poNumber || po.poId;
    var recordBomKeyAlloc = function(bomKey, qty, rate) {
      if (!bomKey) return;
      if (!byKey[bomKey]) {
        byKey[bomKey] = {
          allocatedQty: 0,
          allocatedAmount: 0,
          poNumbers: [],
          lastUnitPrice: 0
        };
      }
      var bucket = byKey[bomKey];
      var q = Number(qty) || 0;
      var r = Number(rate) || 0;
      bucket.allocatedQty = purchaseRound2_(bucket.allocatedQty + q);
      if (r > 0 && q > 0) {
        bucket.allocatedAmount = purchaseRound2_(bucket.allocatedAmount + purchaseRound2_(q * r));
        bucket.lastUnitPrice = r;
      }
      if (bucket.poNumbers.indexOf(poLabel) === -1) {
        bucket.poNumbers.push(poLabel);
      }
    };
    (po.lines || []).forEach(function(line) {
      if (!line) return;
      if (line.bomStableKey) {
        recordBomKeyAlloc(line.bomStableKey, line.poQty, line.unitPrice);
      }
      if (Array.isArray(line.components)) {
        line.components.forEach(function(comp) {
          if (comp && comp.bomStableKey) {
            recordBomKeyAlloc(comp.bomStableKey, comp.poQty, comp.hasUnitPrice ? comp.unitPrice : 0);
          }
        });
      }
    });
  });
  return byKey;
}

function collectBomKeysFromPoLines_(lines) {
  var out = [];
  var seen = {};
  (lines || []).forEach(function(l) {
    if (!l) return;
    var k1 = purchaseTrim_(l.bomStableKey);
    if (k1 && !seen[k1]) { seen[k1] = true; out.push(k1); }
    if (Array.isArray(l.components)) {
      l.components.forEach(function(c) {
        var k2 = purchaseTrim_(c && c.bomStableKey);
        if (k2 && !seen[k2]) { seen[k2] = true; out.push(k2); }
      });
    }
  });
  return out;
}

function evaluatePoBudgetUtilization_(poCandidate, catalogs, existingOrders, excludePoId) {
  poCandidate = poCandidate || {};
  catalogs = catalogs || {};
  existingOrders = Array.isArray(existingOrders) ? existingOrders : [];
  var policy = (typeof getBudgetThresholdPolicy_ === 'function')
    ? getBudgetThresholdPolicy_()
    : { alertThresholds: [20, 40, 60, 80, 90, 95], financeStopThresholdPct: 95, approvedBudgetBlockPct: 100 };

  var proposedAmount = purchaseRound2_(Math.max(0, Number(poCandidate.finalPayableAmount !== undefined ? poCandidate.finalPayableAmount : poCandidate.totalPoValue) || 0));
  var projectId = purchaseTrim_(poCandidate.projectId);
  var poMoulds = purchaseTrim_(poCandidate.mouldNumbersSummary || poCandidate.mouldNo)
    .split(/[,/]+/).map(purchaseTrim_).filter(Boolean);
  var firstMouldNorm = poMoulds.length ? poMoulds[0].toLowerCase() : '';
  var candidateLines = Array.isArray(poCandidate.lines) ? poCandidate.lines : [];
  var candidateBomKeys = collectBomKeysFromPoLines_(candidateLines);

  var approvedBomBudget = 0;
  var bomBudgetScopeLabel = '';
  var relevantMouldSet = {};
  poMoulds.forEach(function(m) { relevantMouldSet[m.toLowerCase()] = true; });
  candidateLines.forEach(function(ln) {
    if (ln && ln.mouldNo) relevantMouldSet[String(ln.mouldNo).trim().toLowerCase()] = true;
    if (Array.isArray(ln && ln.components)) {
      ln.components.forEach(function(c) {
        if (c && c.mouldNo) relevantMouldSet[String(c.mouldNo).trim().toLowerCase()] = true;
      });
    }
  });
  var relevantKeysSet = {};
  candidateBomKeys.forEach(function(k) { relevantKeysSet[k] = true; });

  var bomItemsList = Array.isArray(catalogs.bomItems) ? catalogs.bomItems : [];
  if (candidateBomKeys.length > 0 && bomItemsList.length > 0) {
    var bomCostByKey = {};
    bomItemsList.forEach(function(bi) {
      if (bi && bi.stableKey) bomCostByKey[bi.stableKey] = bi;
    });
    var sumSelectedApproved = 0;
    var allCandKeysApprovedCosted = candidateBomKeys.every(function(k) {
      var bRow = bomCostByKey[k];
      var ext = bRow ? (Number(bRow.extendedCost) || 0) : 0;
      if (bRow && bRow.approvalStatus && String(bRow.approvalStatus).toUpperCase() === 'APPROVED' && ext > 0) {
        sumSelectedApproved = purchaseRound2_(sumSelectedApproved + ext);
        return true;
      }
      return false;
    });
    var allLinesHaveBomRefs = candidateLines.length > 0 && candidateLines.every(function(ln) {
      if (!ln) return false;
      if (purchaseTrim_(ln.bomStableKey)) return true;
      return Array.isArray(ln.components) && ln.components.length > 0 &&
        ln.components.every(function(c) { return Boolean(c && purchaseTrim_(c.bomStableKey)); });
    });
    if (allCandKeysApprovedCosted && allLinesHaveBomRefs && sumSelectedApproved > 0) {
      approvedBomBudget = sumSelectedApproved;
      bomBudgetScopeLabel = 'Approved BOM Costing Budget (' + candidateBomKeys.length + ' items)';
    }
  }

  var operationalBudget = 0;
  var projectFullBudget = 0;
  var opCommittedBefore = 0;
  var opHardStopPct = Number(policy.financeStopThresholdPct) || (typeof MOULD_HARD_STOP_THRESHOLD === 'number' ? MOULD_HARD_STOP_THRESHOLD : 95);
  if (!firstMouldNorm) {
    var relMouldKeys = Object.keys(relevantMouldSet);
    if (relMouldKeys.length > 0) firstMouldNorm = relMouldKeys[0];
  }
  var projectNameLabel = projectId;
  var targetProjRaw = (projectId && catalogs.projectById && catalogs.projectById[projectId]) ? catalogs.projectById[projectId] : null;
  if (!targetProjRaw && firstMouldNorm && catalogs.projectByMouldNorm && catalogs.projectByMouldNorm[firstMouldNorm]) {
    targetProjRaw = catalogs.projectByMouldNorm[firstMouldNorm];
  }
  if (!targetProjRaw && firstMouldNorm && typeof loadAllRawProjects_ === 'function') {
    var rawAllProjs = loadAllRawProjects_() || [];
    for (var rpi = 0; rpi < rawAllProjs.length; rpi++) {
      if (rawAllProjs[rpi] && purchaseTrim_(rawAllProjs[rpi].mouldNumber).toLowerCase() === firstMouldNorm) {
        targetProjRaw = rawAllProjs[rpi];
        break;
      }
    }
  }
  if (targetProjRaw && typeof computeInternalProjectRecord_ === 'function') {
    var resolvedProjId = targetProjRaw.projectId || projectId;
    projectNameLabel = targetProjRaw.projectName || resolvedProjId;
    var allEntriesProj = (typeof loadAllRawProjectEntries_ === 'function') ? loadAllRawProjectEntries_() : [];
    var computedProj = computeInternalProjectRecord_(targetProjRaw, allEntriesProj);
    operationalBudget = Number(computedProj.operationalBudget || 0);
    projectFullBudget = Number(computedProj._fullAmount || computedProj.fullBudget || targetProjRaw.fullBudget || 0);
    var countedEntryRefs = {};
    allEntriesProj.forEach(function(e) {
      if (e && e.projectId === resolvedProjId && e.poNumber && String(e.status || '').toUpperCase() !== 'CANCELLED') {
        countedEntryRefs[normalizePurchaseMatchKey_(e.poNumber)] = true;
      }
    });
    var pendingOrdersTotal = 0;
    var activeOpStatuses = ['SUBMITTED', 'FINANCE_REVIEW', 'FINANCE_APPROVED', 'PLANT_HEAD_REVIEW', 'PLANT_HEAD_APPROVED', 'DIRECTOR_REVIEW', 'APPROVED', 'ISSUED', 'CLOSED'];
    existingOrders.forEach(function(eo) {
      if (!eo || eo.poId === excludePoId) return;
      var eoMatchProj = (eo.projectId && resolvedProjId && eo.projectId === resolvedProjId) ||
        (firstMouldNorm && purchaseTrim_(eo.mouldNumbersSummary).toLowerCase().indexOf(firstMouldNorm) !== -1);
      if (!eoMatchProj) return;
      if (activeOpStatuses.indexOf(eo.status) === -1) return;
      if (eo.poNumber && countedEntryRefs[normalizePurchaseMatchKey_(eo.poNumber)]) return;
      pendingOrdersTotal += (Number(eo.finalPayableAmount || eo.totalPoValue) || 0);
    });
    opCommittedBefore = purchaseRound2_(Number(computedProj.poUtilized || 0) + pendingOrdersTotal);
  }

  var bomCommittedBefore = 0;
  var countedOrderIds = {};
  var activeCommitStatuses = ['SUBMITTED', 'FINANCE_REVIEW', 'FINANCE_APPROVED', 'PLANT_HEAD_REVIEW', 'PLANT_HEAD_APPROVED', 'DIRECTOR_REVIEW', 'APPROVED', 'ISSUED', 'CLOSED'];
  existingOrders.forEach(function(eo) {
    if (!eo || eo.poId === excludePoId || countedOrderIds[eo.poId]) return;
    if (activeCommitStatuses.indexOf(eo.status) === -1) return;
    var eoKeys = collectBomKeysFromPoLines_(eo.lines || []);
    var eoMoulds = purchaseTrim_(eo.mouldNumbersSummary).split(/[,/]+/).map(function(x) { return purchaseTrim_(x).toLowerCase(); }).filter(Boolean);
    var sharesScope = false;
    for (var eki = 0; eki < eoKeys.length; eki++) {
      if (relevantKeysSet[eoKeys[eki]]) { sharesScope = true; break; }
    }
    if (!sharesScope) {
      for (var emi = 0; emi < eoMoulds.length; emi++) {
        if (relevantMouldSet[eoMoulds[emi]]) { sharesScope = true; break; }
      }
    }
    if (sharesScope) {
      countedOrderIds[eo.poId] = true;
      bomCommittedBefore = purchaseRound2_(bomCommittedBefore + (Number(eo.finalPayableAmount || eo.totalPoValue) || 0));
    }
  });

  var effApprovedBudget = projectFullBudget > 0 ? projectFullBudget : approvedBomBudget;
  var effCommittedBefore = projectFullBudget > 0 ? opCommittedBefore : bomCommittedBefore;
  var effScopeLabel = projectFullBudget > 0 ? ('Project Approved Budget (' + projectNameLabel + ')') : (approvedBomBudget > 0 ? bomBudgetScopeLabel : 'Unbudgeted Scope');

  var availableBudget = Math.max(0, purchaseRound2_(effApprovedBudget - effCommittedBefore));
  var projectedTotal = purchaseRound2_(effCommittedBefore + proposedAmount);
  var projectedPct = effApprovedBudget > 0 ? Number(((projectedTotal / effApprovedBudget) * 100).toFixed(2)) : 0;
  var opProjectedTotal = purchaseRound2_(opCommittedBefore + proposedAmount);
  var opProjectedPct = operationalBudget > 0 ? Number(((opProjectedTotal / operationalBudget) * 100).toFixed(2)) : 0;

  var crossed = (policy.alertThresholds || [20, 40, 60, 80, 90, 95]).filter(function(t) {
    return (effApprovedBudget > 0 && projectedPct >= t) || (operationalBudget > 0 && opProjectedPct >= t);
  });
  var highestThreshold = crossed.length > 0 ? crossed[crossed.length - 1] : null;
  var opHardStopBlocked = Boolean(operationalBudget > 0 && opProjectedPct >= opHardStopPct);
  var approvedBlockPct = Number(policy.approvedBudgetBlockPct) || 100;
  var approvedOverAmount = effApprovedBudget > 0 ? purchaseRound2_(Math.max(0, projectedTotal - effApprovedBudget)) : 0;
  var approvedBudgetBlocked = Boolean(effApprovedBudget > 0 && (projectedPct > approvedBlockPct + 0.001 || approvedOverAmount > 0.01));

  return {
    scopeLabel: effScopeLabel,
    approvedBudget: effApprovedBudget,
    existingCommittedAmount: effCommittedBefore,
    availableBudget: availableBudget,
    proposedPoAmount: proposedAmount,
    projectedTotal: projectedTotal,
    utilizationPct: projectedPct,
    operationalBudget: operationalBudget,
    operationalCommittedBefore: opCommittedBefore,
    operationalProjectedTotal: opProjectedTotal,
    operationalUtilizationPct: opProjectedPct,
    crossedThresholds: crossed,
    highestThreshold: highestThreshold,
    financeStopActive: Boolean((effApprovedBudget > 0 && projectedPct >= opHardStopPct) || opHardStopBlocked),
    opHardStopBlocked: opHardStopBlocked,
    approvedBudgetBlocked: approvedBudgetBlocked,
    excessAmount: approvedOverAmount,
    projectNameLabel: projectNameLabel,
    firstMould: firstMouldNorm
  };
}

function recordPoBudgetAlertEventSafe_(userProfile, poId, poRef, budgetEval) {
  if (!budgetEval || !budgetEval.highestThreshold) return;
  try {
    var logKey = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.PO_BUDGET_ALERTS_LOG) ? PROP_KEYS.PO_BUDGET_ALERTS_LOG : 'PO_BUDGET_ALERTS_LOG';
    var list = (typeof getPurchaseJsonArrayProp_ === 'function') ? getPurchaseJsonArrayProp_(logKey) : [];
    var alertKey = (poId || poRef || 'PO') + ':' + budgetEval.highestThreshold + ':' + (budgetEval.approvedBudgetBlocked ? 'OVER' : 'OK');
    var dup = list.some(function(item) { return item && item.alertKey === alertKey; });
    if (dup) return;
    list.push({
      alertKey: alertKey,
      poId: poId || '',
      poRef: poRef || '',
      scopeLabel: budgetEval.scopeLabel || '',
      highestThreshold: budgetEval.highestThreshold,
      utilizationPct: budgetEval.utilizationPct,
      operationalUtilizationPct: budgetEval.operationalUtilizationPct,
      financeStopActive: Boolean(budgetEval.financeStopActive),
      approvedBudgetBlocked: Boolean(budgetEval.approvedBudgetBlocked),
      actor: (userProfile && userProfile.email) || '',
      timestamp: purchaseNowIso_()
    });
    if (list.length > 100) list = list.slice(-100);
    if (typeof savePurchaseJsonProp_ === 'function') savePurchaseJsonProp_(logKey, list);
  } catch (eLog) {}
}

function savePurchaseOrderForUser_(userProfile, payload) {
  var authErr = enforcePurchaseOrdersAccess_(userProfile);
  if (authErr) return authErr;

  var caps = getPoRoleCapabilities_(userProfile);
  if (!caps.canCreatePo || !caps.canEditPo) {
    return errorResponse_('FORBIDDEN', 'Only Purchase Department, Finance Department, or Super Admins can create or edit Purchase Orders.');
  }

  payload = payload || {};
  var tamperErr = checkPoProtectedPayloadTampering_(payload, userProfile, { allowPoNumberField: false });
  if (tamperErr) return tamperErr;

  return saveOrAmendPurchaseOrderInternal_(userProfile, payload, { isAmendment: false });
}

function amendPurchaseOrderForUser_(userProfile, payload) {
  var authErr = enforcePurchaseOrdersAccess_(userProfile);
  if (authErr) return authErr;

  var caps = getPoRoleCapabilities_(userProfile);
  if (!caps.canAmendPo) {
    return errorResponse_('FORBIDDEN', 'Only Purchase Department, Finance Department, or Super Admins can initiate a PO amendment.');
  }

  payload = payload || {};
  var tamperErr = checkPoProtectedPayloadTampering_(payload, userProfile, { allowPoNumberField: true });
  if (tamperErr) return tamperErr;

  var poId = purchaseTrim_(payload.poId);
  var amendmentReason = purchaseTrim_(payload.amendmentReason || payload.remarks);
  if (!poId) {
    return errorResponse_('INVALID_INPUT', 'Purchase Order ID (poId) is required to initiate an amendment.');
  }
  if (!amendmentReason) {
    return errorResponse_('REASON_REQUIRED', 'An explicit amendment reason is required to revise an issued Purchase Order.');
  }
  if (typeof validateFreeTextFields_ === 'function') {
    var amTxtErr = validateFreeTextFields_([[amendmentReason, 'PO Amendment Reason', 500, true]]);
    if (amTxtErr) return amTxtErr;
  }

  payload.submitNow = true;
  payload.amendmentReason = amendmentReason;
  return saveOrAmendPurchaseOrderInternal_(userProfile, payload, { isAmendment: true });
}

function saveOrAmendPurchaseOrderInternal_(userProfile, payload, opts) {
  opts = opts || {};
  var isAmendment = Boolean(opts.isAmendment);
  payload = payload || {};
  var editPoId = purchaseTrim_(payload.poId);
  var poDate = parsePurchaseDateIso_(payload.poDate) || purchaseTodayIso_();
  var buyerDepartment = validatePurchaseDepartmentKey_(payload.buyerDepartment || payload.department || (userProfile && userProfile.division)) || 'SUPPLY_CHAIN';
  var supplierQuery = purchaseTrim_(payload.supplierName);
  var supplierIdReq = purchaseTrim_(payload.supplierId);
  var rawSupplierEmail = (typeof payload.supplierEmail === 'string') ? payload.supplierEmail.trim() : '';
  var quotationNo = purchaseTrim_(payload.quotationNo);
  var quotationDate = parsePurchaseDateIso_(payload.quotationDate);
  var deliveryType = purchaseTrim_(payload.expectedDeliveryType || 'IMMEDIATE').toUpperCase() === 'DATE' ? 'DATE' : 'IMMEDIATE';
  var expectedDeliveryDate = deliveryType === 'DATE' ? parsePurchaseDateIso_(payload.expectedDeliveryDate) : '';
  var packingForwarding = purchaseTrim_(payload.packingForwarding) || 'Supplier Scope';
  var shipTo = purchaseTrim_(payload.shipTo) || ((typeof KTPL_COMPANY_PROFILE !== 'undefined') ? KTPL_COMPANY_PROFILE.shipTo : 'Karthigeya Tool Room');
  var duplicateReason = purchaseTrim_(payload.duplicateBomOverrideReason);
  var poNotes = purchaseTrim_(payload.poNotes !== undefined ? payload.poNotes : (payload.notes !== undefined ? payload.notes : ''));
  var amendmentReason = purchaseTrim_(payload.amendmentReason);
  var reqPrIds = parseJsonArraySafe_(payload.prIds).map(purchaseTrim_).filter(Boolean);
  var prId = purchaseTrim_(payload.prId);
  if (prId) {
    prId.split(/[,/]+/).map(purchaseTrim_).filter(Boolean).forEach(function(token) {
      if (reqPrIds.indexOf(token) === -1) reqPrIds.push(token);
    });
  }
  if (!prId && reqPrIds.length > 0) prId = reqPrIds.join('/');
  var poDiscountPct = (payload.discountPct !== undefined && payload.discountPct !== '' && payload.discountPct !== null)
    ? Number(payload.discountPct) : 0;
  var poDiscountAmount = (payload.discountAmount !== undefined && payload.discountAmount !== '' && payload.discountAmount !== null)
    ? Number(payload.discountAmount) : 0;
  if (!isFinite(poDiscountPct) || poDiscountPct < 0 || poDiscountPct > 100) {
    return errorResponse_('INVALID_INPUT', 'PO Discount percentage must be between 0 and 100.');
  }
  poDiscountPct = purchaseRound2_(poDiscountPct);
  var annexurePricingMode = purchaseTrim_(payload.annexurePricingMode || 'WITH_COST').toUpperCase() === 'WITHOUT_COST'
    ? 'WITHOUT_COST' : 'WITH_COST';
  var finalizedQuotationId = purchaseTrim_(payload.finalizedQuotationId);
  var deliveryTerms = purchaseTrim_(payload.deliveryTerms);
  var freightTerms = purchaseTrim_(payload.freightTerms);
  var projectId = purchaseTrim_(payload.projectId);
  var bomBatchId = purchaseTrim_(payload.bomBatchId);
  var submitNow = isAmendment ? true : Boolean(payload.submitNow);

  var reqGstMode = purchaseTrim_(payload.gstMode || 'EXTRA_AT_ACTUALS').toUpperCase();
  var reqGstAmount = (payload.gstAmount !== undefined && payload.gstAmount !== '' && payload.gstAmount !== null) ? Number(payload.gstAmount) : 0;
  if (reqGstMode !== 'EXTRA_AT_ACTUALS' || (isFinite(reqGstAmount) && reqGstAmount > 0)) {
    return errorResponse_('GST_EXTRA_AT_ACTUALS_ENFORCED', 'PO GST follows "Extra at Actuals" terms; GST amounts are billed at actuals on Supplier Invoices rather than fixed on the PO.');
  }
  var additionalCharges = (payload.additionalCharges !== undefined && payload.additionalCharges !== '' && payload.additionalCharges !== null)
    ? Number(payload.additionalCharges) : 0;
  var additionalChargesNote = purchaseTrim_(payload.additionalChargesNote);
  if (!isFinite(additionalCharges) || additionalCharges < 0 || additionalCharges > 1e12) {
    return errorResponse_('INVALID_INPUT', 'Additional charges must be a non-negative finite number (<= 1e12).');
  }
  additionalCharges = purchaseRound2_(additionalCharges);

  if (deliveryType === 'DATE' && !expectedDeliveryDate) {
    return errorResponse_('INVALID_INPUT', 'Expected Delivery Date is required when delivery type is DATE.');
  }
  if (!Array.isArray(payload.lines) || payload.lines.length === 0) {
    return errorResponse_('INVALID_INPUT', 'At least one PO line item is required.');
  }
  if (payload.lines.length > 100) {
    return errorResponse_('INVALID_INPUT', 'Maximum 100 line items per Purchase Order.');
  }
  if (typeof validateFreeTextFields_ === 'function') {
    var txtErr = validateFreeTextFields_([
      [quotationNo, 'Quotation Number', 120, false],
      [packingForwarding, 'Packing & Forwarding', 120, false],
      [additionalChargesNote, 'Additional Charges Note', 300, true],
      [shipTo, 'Ship To', 250, false],
      [duplicateReason, 'Duplicate BOM override reason', 400, true],
      [poNotes, 'PO Notes', 1000, true]
    ]);
    if (txtErr) return txtErr;
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Purchase Order lock busy. Please retry.');
  }
  try {
    var existingOrders = loadAllPurchaseOrders_();
    var clientNonce = purchaseTrim_(payload.clientSubmitNonce).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    if (clientNonce) {
      try {
        var nonceCacheKey = 'po_nonce_' + purchaseTrim_(userProfile && userProfile.email).toLowerCase().slice(0, 40) + '_' + clientNonce;
        var priorPoId = CacheService.getScriptCache().get(nonceCacheKey);
        if (priorPoId) {
          var dupSaved = existingOrders.filter(function(o) { return o && o.poId === priorPoId; })[0];
          if (dupSaved) {
            return {
              ok: true,
              deduplicated: true,
              data: dupSaved,
              message: 'Purchase Order ' + dupSaved.poNumber + ' was already submitted.'
            };
          }
        }
      } catch (eNonceRead) {}
    }

    var existingPo = null;
    if (editPoId) {
      for (var i = 0; i < existingOrders.length; i++) {
        if (existingOrders[i].poId === editPoId) { existingPo = existingOrders[i]; break; }
      }
      if (!existingPo) {
        return errorResponse_('NOT_FOUND', 'Purchase Order "' + editPoId + '" was not found.');
      }
      if (isAmendment) {
        if (existingPo.status !== 'ISSUED' && existingPo.status !== 'APPROVED') {
          return errorResponse_('PO_NOT_ISSUED_FOR_AMENDMENT', 'Only ISSUED or APPROVED Purchase Orders can be amended via the PO Amendment process (current: ' + existingPo.status + ').');
        }
        if (!supplierQuery && !supplierIdReq) {
          supplierQuery = existingPo.supplierName;
          supplierIdReq = existingPo.supplierId;
        }
        if (!quotationNo) quotationNo = existingPo.quotationNo;
        if (!quotationDate) quotationDate = existingPo.quotationDate;
      } else if (existingPo.status === 'ISSUED' || existingPo.status === 'APPROVED' || existingPo.status === 'CLOSED' || existingPo.status === 'CANCELLED') {
        return errorResponse_('PO_LOCKED_EDIT_FORBIDDEN', 'Issued, Approved, Closed, or Cancelled Purchase Orders cannot be silently edited (current: ' + existingPo.status + '). Use an authorized PO Amendment or Cancellation.');
      }
      var expUpdated = purchaseTrim_(payload.expectedUpdatedAt);
      if (expUpdated && existingPo.updatedAt && existingPo.updatedAt !== expUpdated) {
        return errorResponse_('CONCURRENT_MODIFICATION', 'Purchase Order "' + (existingPo.poNumber || existingPo.poId) + '" was modified by another user.');
      }
      var reqGsn = purchaseTrim_(payload.gsn).toUpperCase();
      if (reqGsn && reqGsn !== purchaseTrim_(existingPo.gsn).toUpperCase()) {
        return errorResponse_('PAYLOAD_TAMPERING_DETECTED', 'PO GSN is server-assigned and immutable.');
      }
      var reqVt = purchaseTrim_(payload.verificationToken);
      if (reqVt && existingPo.verificationToken && !constantTimeEqualStrings_(reqVt, existingPo.verificationToken)) {
        return errorResponse_('PAYLOAD_TAMPERING_DETECTED', 'PO verification token is server-assigned and immutable.');
      }
    } else if (isAmendment) {
      return errorResponse_('NOT_FOUND', 'Existing PO ID is required for amendment.');
    }
    if (!supplierQuery && !supplierIdReq) {
      return errorResponse_('SUPPLIER_REQUIRED', 'Please select a Supplier Name.');
    }
    var effectiveSupplierEmail = rawSupplierEmail;
    if (!effectiveSupplierEmail && isAmendment && existingPo && existingPo.supplierEmail) {
      effectiveSupplierEmail = String(existingPo.supplierEmail).trim();
    }
    if (!effectiveSupplierEmail) {
      return errorResponse_('SUPPLIER_EMAIL_REQUIRED', 'Supplier Email is required. Enter the supplier email address manually for this PO.');
    }
    var isSupEmailValid = (typeof isValidStrictEmailAddress_ === 'function')
      ? isValidStrictEmailAddress_(effectiveSupplierEmail)
      : /^[^\s@,;<>\\"'()]+@[^\s@,;<>\\"'()]+\.[^\s@,;<>\\"'()]+$/.test(effectiveSupplierEmail);
    if (!isSupEmailValid) {
      return errorResponse_('INVALID_SUPPLIER_EMAIL', 'Invalid Supplier Email format. Enter a single valid email address (for example: orders@supplier.com).');
    }
    effectiveSupplierEmail = effectiveSupplierEmail.toLowerCase();

    var qMetaMapGlobal = (typeof getPurchaseAttachmentMetaMap_ === 'function') ? getPurchaseAttachmentMetaMap_() : {};
    var qPolicyGlobal = (typeof getPurchasePolicyConfig_ === 'function') ? getPurchasePolicyConfig_() : null;
    var qExpectedFolderGlobal = (qPolicyGlobal && qPolicyGlobal.attachmentsFolderId) ? String(qPolicyGlobal.attachmentsFolderId) : '';

    var verifiedReceivedQuots = [];
    if (Array.isArray(payload.quotationsReceived)) {
      var existingRecvById = {};
      ((existingPo && Array.isArray(existingPo.quotationsReceived)) ? existingPo.quotationsReceived : []).forEach(function(erq) {
        var ek = erq && purchaseTrim_(erq.attachmentFileId || erq.fileId);
        if (ek) existingRecvById[ek] = erq;
      });
      for (var rqi = 0; rqi < payload.quotationsReceived.length; rqi++) {
        var rq = payload.quotationsReceived[rqi];
        if (!rq || typeof rq !== 'object') continue;
        var rqFileId = purchaseTrim_(rq.attachmentFileId || rq.fileId);
        if (rqFileId) {
          var prevRq = existingRecvById[rqFileId];
          var rqName = '';
          var rqMime = '';
          if (prevRq) {
            rqName = purchaseTrim_(rq.attachmentName || rq.fileName || prevRq.attachmentName || prevRq.fileName);
            rqMime = purchaseTrim_(rq.mimeType || rq.attachmentMimeType || prevRq.mimeType || prevRq.attachmentMimeType).toLowerCase();
          } else {
            var rqMeta = qMetaMapGlobal[rqFileId];
            if (!rqMeta || rqMeta.scope !== 'PO_QUOTATION' || (qExpectedFolderGlobal && String(rqMeta.folderId || '') !== qExpectedFolderGlobal)) {
              return errorResponse_('INVALID_ATTACHMENT', 'Uploaded received quotation file could not be verified. Please re-upload a PDF, Excel (.xls/.xlsx), or CSV file.');
            }
            if (rqMeta.entityId && (!existingPo || rqMeta.entityId !== existingPo.poId)) {
              return errorResponse_('FORBIDDEN', 'A received quotation file is already bound to another Purchase Order.');
            }
            rqName = purchaseTrim_(rqMeta.fileName || rq.attachmentName || rq.fileName);
            rqMime = purchaseTrim_(rqMeta.mimeType || rq.mimeType || rq.attachmentMimeType).toLowerCase();
          }
          if (!rqName || !/\.(pdf|xlsx|xls|csv)$/i.test(rqName)) {
            return errorResponse_('INVALID_ATTACHMENT', 'Received quotation files must be PDF (.pdf), Excel (.xls/.xlsx), or CSV (.csv) documents.');
          }
          verifiedReceivedQuots.push({
            attachmentFileId: rqFileId,
            attachmentName: rqName,
            mimeType: rqMime,
            fileKind: purchaseTrim_(rq.fileKind).toUpperCase(),
            uploadedBy: purchaseTrim_(rq.uploadedBy) || userProfile.email,
            uploadedAt: purchaseTrim_(rq.uploadedAt) || purchaseNowIso_()
          });
        } else {
          verifiedReceivedQuots.push(rq);
        }
      }
    } else if (existingPo && Array.isArray(existingPo.quotationsReceived)) {
      verifiedReceivedQuots = existingPo.quotationsReceived;
    }

    var clearQuotAtt = Boolean(payload.clearQuotationAttachment);
    var reqQuotAttId = clearQuotAtt ? '' : purchaseTrim_(payload.quotationAttachmentFileId);
    var reqQuotAttName = clearQuotAtt ? '' : purchaseTrim_(payload.quotationAttachmentName);
    var reqQuotAttMime = clearQuotAtt ? '' : purchaseTrim_(payload.quotationAttachmentMimeType).toLowerCase();
    var finalQuotAttId = '';
    var finalQuotAttName = '';
    var finalQuotAttMime = '';
    if (!clearQuotAtt) {
      if (reqQuotAttId) {
        var existingMatchesQuot = Boolean(existingPo && existingPo.quotationAttachmentFileId && existingPo.quotationAttachmentFileId === reqQuotAttId);
        if (existingMatchesQuot) {
          finalQuotAttId = existingPo.quotationAttachmentFileId;
          finalQuotAttName = reqQuotAttName || existingPo.quotationAttachmentName || '';
          finalQuotAttMime = reqQuotAttMime || existingPo.quotationAttachmentMimeType || '';
        } else {
          var qMeta = qMetaMapGlobal[reqQuotAttId];
          if (!qMeta || qMeta.scope !== 'PO_QUOTATION' || (qExpectedFolderGlobal && String(qMeta.folderId || '') !== qExpectedFolderGlobal)) {
            return errorResponse_('INVALID_ATTACHMENT', 'Uploaded quotation file could not be verified. Please re-upload a PDF, Excel (.xls/.xlsx), or CSV file.');
          }
          if (qMeta.entityId && (!existingPo || qMeta.entityId !== existingPo.poId)) {
            return errorResponse_('FORBIDDEN', 'This quotation file is already bound to another Purchase Order.');
          }
          finalQuotAttId = reqQuotAttId;
          finalQuotAttName = purchaseTrim_(qMeta.fileName || reqQuotAttName);
          finalQuotAttMime = purchaseTrim_(qMeta.mimeType || reqQuotAttMime).toLowerCase();
        }
        if (!finalQuotAttName || !/\.(pdf|xlsx|xls|csv)$/i.test(finalQuotAttName)) {
          return errorResponse_('INVALID_ATTACHMENT', 'Quotation file must be a PDF (.pdf), Excel (.xls/.xlsx), or CSV (.csv) document.');
        }
      } else if (existingPo && existingPo.quotationAttachmentFileId) {
        finalQuotAttId = existingPo.quotationAttachmentFileId;
        finalQuotAttName = existingPo.quotationAttachmentName || '';
        finalQuotAttMime = existingPo.quotationAttachmentMimeType || '';
      }
    }

    var catalogs = loadPurchaseReferenceCatalogs_();
    var matchedSupplier = null;
    var supList = (catalogs && Array.isArray(catalogs.suppliers)) ? catalogs.suppliers : [];
    var normSup = normalizePurchaseMatchKey_(supplierQuery);
    var reqGstinUp = purchaseTrim_(payload.supplierGstin).toUpperCase();
    var reqStateNorm = normalizePurchaseMatchKey_(payload.supplierState);
    if (supplierIdReq) {
      for (var siId = 0; siId < supList.length; siId++) {
        var sById = supList[siId];
        if (sById && sById.supplierId === supplierIdReq) {
          if (!normSup || normalizePurchaseMatchKey_(sById.supplierName) === normSup || normalizePurchaseMatchKey_(sById.legalName) === normSup) {
            matchedSupplier = sById;
            break;
          }
        }
      }
    }
    if (!matchedSupplier && normSup) {
      var nameMatches = supList.filter(function(s) {
        return s && (normalizePurchaseMatchKey_(s.supplierName) === normSup || (s.legalName && normalizePurchaseMatchKey_(s.legalName) === normSup));
      });
      if (nameMatches.length === 1) {
        matchedSupplier = nameMatches[0];
      } else if (nameMatches.length > 1) {
        var disambig = nameMatches.filter(function(s) {
          var gOk = !reqGstinUp || purchaseTrim_(s.supplierGstin).toUpperCase() === reqGstinUp;
          var stOk = !reqStateNorm || normalizePurchaseMatchKey_(s.state) === reqStateNorm;
          return gOk && stOk;
        });
        if (disambig.length === 1) {
          matchedSupplier = disambig[0];
        } else {
          return errorResponse_('AMBIGUOUS_SUPPLIER',
            'Multiple supplier records match "' + supplierQuery + '". Select the exact supplier (verify GSTIN, State, and Address) from the Supplier dropdown.');
        }
      }
    }
    var isAutoCreatedNewSupplier = false;
    if (!matchedSupplier) {
      if (!supplierQuery) {
        return errorResponse_('SUPPLIER_NOT_FOUND', 'Selected supplier "' + supplierIdReq + '" is not in the registered Supplier list.');
      }
      var newSupGstin = purchaseTrim_(payload.supplierGstin).toUpperCase();
      var newSupPan = purchaseTrim_(payload.supplierPan || payload.panNumber || extractPanFromGstin_(newSupGstin)).toUpperCase();
      var newSupState = purchaseTrim_(payload.supplierState || payload.state);
      var newSupCountry = purchaseTrim_(payload.supplierCountry || payload.country);
      if (!isValidIndianGstinFormat_(newSupGstin)) {
        return errorResponse_('INVALID_GSTIN', 'Supplier GSTIN format is invalid.');
      }
      if (!isValidIndianPanFormat_(newSupPan)) {
        return errorResponse_('INVALID_PAN', 'Supplier PAN format is invalid. Expected 10 characters (e.g. AAKCK3187F).');
      }
      var newSupCredit = parseStrictNonNegativeWholeCreditDays_(payload.creditDays);
      if (!newSupCredit.provided) {
        return errorResponse_('CREDIT_DAYS_REQUIRED',
          'Credit Days is required for new supplier "' + supplierQuery + '" before saving.');
      }
      if (!newSupCredit.valid) {
        return errorResponse_('INVALID_CREDIT_DAYS', 'Credit Days must be a non-negative whole number between 0 and 3650.');
      }
      var autoCreated = autoRegisterOrEnrichSupplierFromTransaction_(userProfile, {
        supplierName: supplierQuery,
        legalName: supplierQuery,
        registeredAddress: purchaseTrim_(payload.supplierAddress),
        state: newSupState,
        country: newSupCountry,
        supplierGstin: newSupGstin,
        supplierPan: newSupPan,
        creditDays: newSupCredit.value,
        paymentTerms: payload.paymentTerms,
        catalogs: catalogs,
        nowIso: purchaseNowIso_()
      });
      if (!autoCreated) {
        return errorResponse_('PERSISTENCE_FAILED', 'Unable to save new supplier "' + supplierQuery + '" to Supplier Master.');
      }
      matchedSupplier = autoCreated;
      isAutoCreatedNewSupplier = true;
    }
    if (matchedSupplier.activeStatus === 'INACTIVE') {
      return errorResponse_('SUPPLIER_INACTIVE', 'Supplier "' + matchedSupplier.supplierName + '" is marked INACTIVE and cannot receive new Purchase Orders.');
    }

    var bomMap = {};
    ((catalogs && catalogs.bomItems) || []).forEach(function(bi) {
      if (bi && bi.stableKey) bomMap[bi.stableKey] = bi;
    });

    var prObj = null;
    var linkedPrObjs = [];
    if (reqPrIds.length > 0) {
      var allPrs = loadAllPurchaseRequests_();
      var existingPoPrIds = (existingPo && Array.isArray(existingPo.prIds)) ? existingPo.prIds : (existingPo && existingPo.prId ? [existingPo.prId] : []);
      var activePrPosMap = {};
      existingOrders.forEach(function(eo) {
        if (!eo || eo.poId === editPoId || eo.status === 'REJECTED' || eo.status === 'CANCELLED' || eo.status === 'SUPERSEDED') return;
        var eoPrs = Array.isArray(eo.prIds) ? eo.prIds : (eo.prId ? [eo.prId] : []);
        eoPrs.forEach(function(pidTok) {
          if (!activePrPosMap[pidTok]) activePrPosMap[pidTok] = [];
          activePrPosMap[pidTok].push(eo.poNumber || eo.poId);
        });
      });
      for (var rpi = 0; rpi < reqPrIds.length; rpi++) {
        var onePrId = reqPrIds[rpi];
        var matchedPr = null;
        for (var pi = 0; pi < allPrs.length; pi++) {
          if (allPrs[pi] && allPrs[pi].prId === onePrId) { matchedPr = allPrs[pi]; break; }
        }
        if (!matchedPr) {
          return errorResponse_('PR_NOT_FOUND', 'Linked Purchase Request "' + onePrId + '" was not found.');
        }
        var alreadyOnThisPo = existingPoPrIds.indexOf(onePrId) !== -1;
        if (matchedPr.status !== 'Approved' && !alreadyOnThisPo) {
          return errorResponse_('PR_NOT_APPROVED', 'Purchase Order can only link to an Approved Purchase Request (' + onePrId + ' is currently ' + matchedPr.status + ').');
        }
        if (activePrPosMap[onePrId] && activePrPosMap[onePrId].length > 0 && !duplicateReason && !alreadyOnThisPo) {
          return errorResponse_('DUPLICATE_PR_PO_BLOCKED',
            'Purchase Request "' + onePrId + '" is already linked to active PO ' + activePrPosMap[onePrId].join(', ') + '. Provide an override reason to reuse this PR.');
        }
        linkedPrObjs.push(matchedPr);
        if (!projectId && matchedPr.projectId) projectId = matchedPr.projectId;
      }
      prObj = linkedPrObjs[0] || null;
      prId = reqPrIds.join('/');
    }

    var allocMap = computeBomAllocationsFromOrders_(existingOrders, editPoId);
    var nowIso = purchaseNowIso_();
    var poId = existingPo ? existingPo.poId : purchaseGenId_('PO');
    var poGsn = '';
    var poVerifyToken = '';
    try {
      poGsn = (existingPo && existingPo.gsn)
        ? existingPo.gsn
        : allocateUniquePoGsn_(existingOrders, poDate);
      poVerifyToken = (existingPo && existingPo.verificationToken)
        ? existingPo.verificationToken
        : allocatePoVerificationToken_(poId, poGsn);
    } catch (eSecTok) {
      return errorResponse_(
        (eSecTok && eSecTok.code) ? eSecTok.code : 'SECURITY_SERVICE_UNAVAILABLE',
        'Secure Purchase Order verification service is unavailable. PO was not saved.'
      );
    }
    var supersedesPoId = !existingPo ? purchaseTrim_(payload.supersedesPoId) : (existingPo.supersedesPoId || '');
    var supersedesPoObj = null;
    if (!existingPo && supersedesPoId) {
      for (var spi = 0; spi < existingOrders.length; spi++) {
        if (existingOrders[spi] && existingOrders[spi].poId === supersedesPoId) {
          supersedesPoObj = existingOrders[spi];
          break;
        }
      }
      if (!supersedesPoObj) {
        return errorResponse_('NOT_FOUND', 'Target PO "' + supersedesPoId + '" to supersede was not found.');
      }
      if (supersedesPoObj.status === 'ISSUED' || supersedesPoObj.status === 'APPROVED') {
        var supActiveBills = loadAllPurchaseBills_().filter(function(b) {
          return b && isBillActiveForTotals_(b) && isBillLinkedToKtplPo_(b, supersedesPoObj);
        });
        if (supActiveBills.length > 0) {
          return errorResponse_('PO_HAS_ACTIVE_BILLS', 'Cannot supersede PO "' + supersedesPoObj.poNumber + '" because active Purchase Bills are already linked.');
        }
      }
    }
    var poNumber = existingPo ? existingPo.poNumber : ((submitNow ? 'SUB-' : 'DRAFT-') + poId);
    if (submitNow && (!poNumber || poNumber.indexOf('DRAFT-') === 0)) {
      poNumber = 'SUB-' + poId;
    }

    var builtLines = [];
    var usedDuplicateOverride = false;
    var salesMoldsList = (catalogs && Array.isArray(catalogs.salesMolds)) ? catalogs.salesMolds : [];
    var registeredMouldSet = {};
    var salesMouldByNorm = {};
    salesMoldsList.forEach(function(sm) {
      var k = purchaseTrim_(sm.mouldNo).toLowerCase();
      if (k) { registeredMouldSet[k] = true; salesMouldByNorm[k] = sm; }
    });
    ((catalogs && catalogs.moulds) || []).forEach(function(m) {
      var k = purchaseTrim_(m.mouldNo).toLowerCase();
      if (k) registeredMouldSet[k] = true;
    });
    ((catalogs && catalogs.projects) || []).forEach(function(p) {
      var k = purchaseTrim_(p.mouldNumber).toLowerCase();
      if (k) registeredMouldSet[k] = true;
    });
    ((catalogs && catalogs.bomItems) || []).forEach(function(bi) {
      var k = purchaseTrim_(bi.mouldNo).toLowerCase();
      if (k) registeredMouldSet[k] = true;
    });
    loadCustomPoMoulds_().forEach(function(cm) {
      var k = purchaseTrim_(cm.mouldNo).toLowerCase();
      if (k) registeredMouldSet[k] = true;
    });
    var hasMouldRegistry = Object.keys(registeredMouldSet).length > 0;
    var matchedSalesCustomer = purchaseTrim_(payload.customerName);
    var firstResolvedMould = purchaseTrim_(payload.mouldNo);
    var activeBomRevs = (typeof getBomRevisionsSummaryByMould_ === 'function')
      ? getBomRevisionsSummaryByMould_().activeByMould
      : {};
    var seenBomKeysInThisPo = {};

    for (var li = 0; li < payload.lines.length; li++) {
      var rawLine = payload.lines[li] || {};
      var bomKey = purchaseTrim_(rawLine.bomStableKey);
      var bomItem = bomKey ? bomMap[bomKey] : null;
      if (bomKey && !bomItem) {
        return errorResponse_('BOM_ITEM_NOT_FOUND', 'BOM item "' + bomKey + '" was not found in BOM Items.');
      }
      if (bomItem && bomItem.isValidatedForPo === false) {
        return errorResponse_('BOM_ITEM_NOT_VALIDATED', 'BOM item "' + bomKey + '" failed OCR/Design validation (' + (bomItem.ocrStatus || 'REVIEW_REQUIRED') + ') and cannot be used for PO creation yet.');
      }

      var lineOverrideReason = purchaseTrim_(rawLine.duplicateOverrideReason || duplicateReason);
      if (bomKey) {
        if (seenBomKeysInThisPo[bomKey]) {
          return errorResponse_('DUPLICATE_BOM_COMPONENT_IN_PO',
            'Duplicate inclusion prevented: BOM component "' + bomKey + '" is already included in this PO.');
        }
        seenBomKeysInThisPo[bomKey] = true;
      }
      if (bomKey && allocMap[bomKey] && allocMap[bomKey].allocatedQty > 0) {
        if (!lineOverrideReason) {
          return errorResponse_('DUPLICATE_BOM_PO_BLOCKED',
            'BOM item "' + bomKey + '" (' + (bomItem.description || '') + ') is already ordered on PO ' +
            allocMap[bomKey].poNumbers.join(', ') + '. Provide an explicit permitted reason to create another PO.');
        }
        usedDuplicateOverride = true;
      }

      var rawCompsIn = Array.isArray(rawLine.components) ? rawLine.components : [];
      var isGroupedLine = Boolean(rawLine.isGroupedSet === true || rawCompsIn.length > 0);
      var normGroupComps = [];
      var firstCompMould = '';
      for (var ci = 0; ci < rawCompsIn.length; ci++) {
        var rc = rawCompsIn[ci] || {};
        var cBomKey = purchaseTrim_(rc.bomStableKey);
        var cBomItem = cBomKey ? bomMap[cBomKey] : null;
        if (cBomKey && !cBomItem) {
          return errorResponse_('BOM_ITEM_NOT_FOUND', 'Grouped component BOM item "' + cBomKey + '" was not found in BOM Items.');
        }
        if (cBomItem && cBomItem.isValidatedForPo === false) {
          return errorResponse_('BOM_ITEM_NOT_VALIDATED', 'Grouped component "' + cBomKey + '" is unvalidated and cannot be ordered.');
        }
        if (cBomKey) {
          if (seenBomKeysInThisPo[cBomKey]) {
            return errorResponse_('DUPLICATE_BOM_COMPONENT_IN_PO',
              'Duplicate inclusion prevented: BOM component "' + cBomKey + '" is already included inside this Purchase Order.');
          }
          seenBomKeysInThisPo[cBomKey] = true;
          if (allocMap[cBomKey] && allocMap[cBomKey].allocatedQty > 0 && !lineOverrideReason) {
            return errorResponse_('DUPLICATE_BOM_PO_BLOCKED',
              'Grouped BOM component "' + cBomKey + '" (' + (cBomItem.description || '') + ') is already ordered on PO ' +
              allocMap[cBomKey].poNumbers.join(', ') + '. Provide an explicit override reason to proceed.');
          }
          if (allocMap[cBomKey] && allocMap[cBomKey].allocatedQty > 0) usedDuplicateOverride = true;
        }
        var cMould = purchaseTrim_(rc.mouldNo) || (cBomItem ? cBomItem.mouldNo : '') || purchaseTrim_(rawLine.mouldNo) || firstResolvedMould;
        if (cMould && !firstCompMould) firstCompMould = cMould;
        var rawCompQty = rc.poQty !== undefined ? rc.poQty : (rc.qty !== undefined ? rc.qty : (rc.quantity !== undefined ? rc.quantity : (cBomItem ? cBomItem.quantity : 1)));
        var cQty = Number(rawCompQty);
        if (!isFinite(cQty) || cQty <= 0) cQty = 1;
        var cHasPrice = (rc.unitPrice !== undefined && rc.unitPrice !== null && String(rc.unitPrice).trim() !== '' && isFinite(Number(rc.unitPrice)) && Number(rc.unitPrice) > 0);
        var cRate = cHasPrice ? purchaseRound2_(Number(rc.unitPrice)) : 0;
        var cRevCode = cMould && activeBomRevs[cMould.toUpperCase()] ? activeBomRevs[cMould.toUpperCase()].revisionCode : '';
        normGroupComps.push({
          componentNo: ci + 1,
          bomStableKey: cBomKey,
          prId: purchaseTrim_(rc.prId || rawLine.prId || prId),
          mouldNo: cMould,
          partNumber: purchaseTrim_(rc.partNumber) || (cBomItem ? cBomItem.partNumber : ''),
          bomItemNo: purchaseTrim_(rc.bomItemNo || rc.itemNo) || (cBomItem ? cBomItem.itemNo : ''),
          bomSection: purchaseTrim_(rc.bomSection || rc.section) || (cBomItem ? cBomItem.section : ''),
          bomRevisionCode: cRevCode,
          description: purchaseTrim_(rc.description) || (cBomItem ? cBomItem.description : ('Component ' + (ci + 1))),
          poQty: purchaseRound2_(cQty),
          uom: purchaseTrim_(rc.uom) || (cBomItem ? cBomItem.uom : '') || "No's",
          unitPrice: cRate,
          hasUnitPrice: cHasPrice,
          lineAmount: cHasPrice ? purchaseRound2_(cQty * cRate) : 0,
          finishedSize: purchaseTrim_(rc.finishedSize) || (cBomItem ? cBomItem.finishedSize : ''),
          material: purchaseTrim_(rc.material) || (cBomItem ? cBomItem.material : ''),
          condition: purchaseTrim_(rc.condition) || (cBomItem ? cBomItem.condition : ''),
          remarks: purchaseTrim_(rc.remarks)
        });
      }

      var mouldNo = purchaseTrim_(rawLine.mouldNo) || (bomItem ? bomItem.mouldNo : '') || firstCompMould || (prObj ? prObj.mouldNo : '') || firstResolvedMould;
      if (mouldNo && !bomItem && !isGroupedLine && hasMouldRegistry && payload.allowCustomMouldNo !== true && !registeredMouldSet[mouldNo.toLowerCase()]) {
        if (typeof emitRbacDeniedEvent_ === 'function') {
          emitRbacDeniedEvent_('UNREGISTERED_MOULD_PO_BLOCKED', userProfile, 'PURCHASE_ORDER', mouldNo,
            'Blocked Purchase Order using unregistered Mold Number "' + mouldNo + '" instead of Sales-registered Mold.', 'WARN');
        }
        return errorResponse_('UNREGISTERED_MOULD_NUMBER',
          'Mold Number "' + mouldNo + '" is not registered by Sales or BOM. Please select an existing Sales-registered Mold Number (no duplicate manual mold IDs).');
      }
      if (mouldNo && !firstResolvedMould) firstResolvedMould = mouldNo;
      if (mouldNo && salesMouldByNorm[mouldNo.toLowerCase()]) {
        var smHit = salesMouldByNorm[mouldNo.toLowerCase()];
        if (!projectId && smHit.projectId) projectId = smHit.projectId;
        if (!matchedSalesCustomer && smHit.customerName) matchedSalesCustomer = smHit.customerName;
      } else if (mouldNo && catalogs.projectByMouldNorm && catalogs.projectByMouldNorm[mouldNo.toLowerCase()]) {
        var pmHit = catalogs.projectByMouldNorm[mouldNo.toLowerCase()];
        if (!projectId && pmHit.projectId) projectId = pmHit.projectId;
        if (!matchedSalesCustomer && pmHit.customer) matchedSalesCustomer = pmHit.customer;
      }
      var desc = purchaseTrim_(rawLine.description) || (bomItem ? bomItem.description : '') || (prObj ? prObj.itemTitle : '');
      var uom = purchaseTrim_(rawLine.uom) || (bomItem ? bomItem.uom : '') || (prObj ? prObj.uom : '') || (isGroupedLine ? 'Set' : "No's");
      var compQtyTotal = normGroupComps.reduce(function(acc, c) { return purchaseRound2_(acc + (Number(c.poQty) || 0)); }, 0);
      var compPricedAmtTotal = purchaseRound2_(normGroupComps.reduce(function(acc, c) { return acc + (Number(c.lineAmount) || 0); }, 0));
      var qty = Number(rawLine.poQty !== undefined ? rawLine.poQty : (rawLine.quantity !== undefined ? rawLine.quantity : (bomItem ? bomItem.quantity : (isGroupedLine ? (compQtyTotal || 1) : 0))));
      var combinedSetPrice = Number(rawLine.combinedSetPrice || 0);
      var unitPrice = Number(rawLine.unitPrice || 0);
      var lineDiscPct = (rawLine.discountPct !== undefined && rawLine.discountPct !== '' && rawLine.discountPct !== null)
        ? Number(rawLine.discountPct) : 0;
      if (!isFinite(lineDiscPct) || lineDiscPct < 0 || lineDiscPct > 100) {
        return errorResponse_('INVALID_INPUT', 'Line ' + (li + 1) + ': Discount % must be between 0 and 100.');
      }

      if (!desc) {
        return errorResponse_('INVALID_INPUT', 'Line ' + (li + 1) + ': Description is required.');
      }
      if (!isFinite(qty) || qty <= 0 || qty > 1e9) {
        return errorResponse_('INVALID_INPUT', 'Line ' + (li + 1) + ': Quantity must be a positive number.');
      }
      var rawLineMethod = purchaseTrim_(rawLine.pricingMethod).toUpperCase();
      var rawLineAnnexMode = purchaseTrim_(rawLine.annexurePricingMode).toUpperCase();
      var hasValidGroupPrice = isGroupedLine && (
        rawLineMethod === 'INDIVIDUAL_COMPONENT_PRICES'
          ? (compPricedAmtTotal > 0 || combinedSetPrice > 0 || unitPrice > 0)
          : (combinedSetPrice > 0 || unitPrice > 0 || compPricedAmtTotal > 0)
      );
      if ((!isGroupedLine && (!isFinite(unitPrice) || unitPrice <= 0 || unitPrice > 1e12)) || (isGroupedLine && !hasValidGroupPrice)) {
        return errorResponse_('INVALID_INPUT', 'Line ' + (li + 1) + (isGroupedLine ? ': Grouped set requires a Combined Set Price or component unit prices.' : ': Unit Price must be greater than 0.'));
      }
      if (typeof validateFreeTextFields_ === 'function') {
        var lineTxtErr = validateFreeTextFields_([
          [mouldNo, 'Line Mould No', 60, false],
          [desc, 'Line Description', 500, true],
          [uom, 'Line UOM', 40, false],
          [rawLine.remarks, 'Line Remarks', 400, true]
        ]);
        if (lineTxtErr) return lineTxtErr;
      }

      if (!bomBatchId && bomItem && bomItem.batchId) bomBatchId = bomItem.batchId;
      var lineBomRev = purchaseTrim_(rawLine.bomRevisionCode) || (mouldNo && activeBomRevs[mouldNo.toUpperCase()] ? activeBomRevs[mouldNo.toUpperCase()].revisionCode : '');
      var defaultAnnCode = isGroupedLine ? (purchaseTrim_(rawLine.annexureCode).toUpperCase() || String.fromCharCode(65 + (builtLines.filter(function(bl) { return bl.isGroupedSet; }).length % 26))) : '';

      builtLines.push(normalizePurchaseOrderLineRecord_({
        poLineId: 'POL-' + poId + '-' + (li + 1),
        poId: poId,
        poNumber: poNumber,
        lineNo: li + 1,
        bomStableKey: bomKey,
        bomBatchId: (bomItem && bomItem.batchId) || bomBatchId,
        bomRevisionCode: lineBomRev,
        prId: purchaseTrim_(rawLine.prId) || prId,
        mouldNo: mouldNo,
        partNumber: purchaseTrim_(rawLine.partNumber) || (bomItem ? bomItem.partNumber : ''),
        description: desc,
        bomSection: purchaseTrim_(rawLine.bomSection) || (bomItem ? bomItem.section : ''),
        bomOriginalQty: bomItem ? bomItem.quantity : qty,
        poQty: qty,
        uom: uom,
        unitPrice: purchaseRound2_(unitPrice),
        combinedSetPrice: purchaseRound2_(combinedSetPrice),
        pricingMethod: rawLineMethod,
        annexurePricingMode: (rawLineAnnexMode === 'WITH_COST' || rawLineAnnexMode === 'WITHOUT_COST') ? rawLineAnnexMode : '',
        showComponentPricing: rawLine.showComponentPricing,
        discountPct: purchaseRound2_(lineDiscPct),
        discountAmount: purchaseRound2_(Number(rawLine.discountAmount) || 0),
        isGroupedSet: isGroupedLine,
        groupType: purchaseTrim_(rawLine.groupType),
        annexureCode: defaultAnnCode,
        annexureTitle: purchaseTrim_(rawLine.annexureTitle || desc),
        components: normGroupComps,
        duplicateOverrideReason: lineOverrideReason,
        remarks: purchaseTrim_(rawLine.remarks),
        bomItemNo: purchaseTrim_(rawLine.bomItemNo) || (bomItem ? purchaseTrim_(bomItem.itemNo) : ''),
        finishedSize: purchaseTrim_(rawLine.finishedSize) || (bomItem ? purchaseTrim_(bomItem.finishedSize) : ''),
        material: purchaseTrim_(rawLine.material) || (bomItem ? purchaseTrim_(bomItem.material) : ''),
        condition: purchaseTrim_(rawLine.condition) || (bomItem ? purchaseTrim_(bomItem.condition) : '')
      }, poId, poNumber, li));
    }

    var creditDays = null;
    var parsedPayloadCredit = parseStrictNonNegativeWholeCreditDays_(payload.creditDays);
    if (parsedPayloadCredit.provided) {
      if (!parsedPayloadCredit.valid) {
        return errorResponse_('INVALID_CREDIT_DAYS', 'Credit Days must be a non-negative whole number between 0 and 3650.');
      }
      creditDays = parsedPayloadCredit.value;
    } else if (matchedSupplier && matchedSupplier.creditDaysConfigured !== false && matchedSupplier.creditDays !== null && matchedSupplier.creditDays !== undefined) {
      var parsedSupFallback = parseStrictNonNegativeWholeCreditDays_(matchedSupplier.creditDays);
      if (parsedSupFallback.provided && parsedSupFallback.valid) {
        creditDays = parsedSupFallback.value;
      }
    }
    if (creditDays === null) {
      return errorResponse_('CREDIT_DAYS_REQUIRED',
        'Credit Days is required (non-negative whole number). Supplier "' + matchedSupplier.supplierName + '" has no agreed Credit Days configured — enter Credit Days before saving.');
    }
    var explicitPoPayTerms = purchaseTrim_(payload.paymentTerms);
    if (/^Credit Days Missing/i.test(explicitPoPayTerms)) explicitPoPayTerms = '';
    var paymentTerms = formatSupplierPaymentTermsLabel_(creditDays, explicitPoPayTerms || matchedSupplier.paymentTerms);
    var supplierGstin = purchaseTrim_(payload.supplierGstin || matchedSupplier.supplierGstin).toUpperCase();
    var supplierPan = purchaseTrim_(payload.supplierPan || payload.panNumber || extractPanFromGstin_(supplierGstin) || matchedSupplier.panNumber).toUpperCase();
    var supplierAddress = purchaseTrim_(payload.supplierAddress !== undefined && payload.supplierAddress !== '' ? payload.supplierAddress : matchedSupplier.registeredAddress);
    var supplierState = purchaseTrim_(payload.supplierState || payload.state || matchedSupplier.state);
    var supplierCountry = purchaseTrim_(payload.supplierCountry || payload.country || matchedSupplier.country);
    if (typeof validateFreeTextFields_ === 'function') {
      var supMetaErr = validateFreeTextFields_([
        [supplierState, 'Supplier State', 100, false],
        [supplierCountry, 'Supplier Country', 100, false]
      ]);
      if (supMetaErr) return supMetaErr;
    }
    if (!isValidIndianGstinFormat_(supplierGstin)) {
      return errorResponse_('INVALID_GSTIN', 'Supplier GSTIN format is invalid.');
    }
    if (!isValidIndianPanFormat_(supplierPan)) {
      return errorResponse_('INVALID_PAN', 'Supplier PAN format is invalid. Expected 10 characters (e.g. AAKCK3187F).');
    }

    if (submitNow) {
      if (!supplierAddress) {
        return errorResponse_('SUPPLIER_ADDRESS_REQUIRED', 'Supplier Registered Address is required before submitting a PO.');
      }
      if (!quotationNo || !quotationDate) {
        return errorResponse_('QUOTATION_REQUIRED', 'Quotation Number and Quotation Date are required before submitting a PO.');
      }
    }

    if (isAmendment && existingPo) {
      var billedQtyMap = {};
      var activeBillsCheck = loadAllPurchaseBills_().filter(function(b) {
        return b && isBillActiveForTotals_(b) && isBillLinkedToKtplPo_(b, existingPo);
      });
      var existingLineStats = getPoLineBilledStatsMap_(existingPo, activeBillsCheck);
      Object.keys(existingLineStats).forEach(function(k) { billedQtyMap[k] = existingLineStats[k]; });
      for (var biCheck = 0; biCheck < builtLines.length; biCheck++) {
        var bLineNew = builtLines[biCheck];
        var oldLineMatch = (existingPo.lines || []).filter(function(ol) {
          return (ol.bomStableKey && bLineNew.bomStableKey && ol.bomStableKey === bLineNew.bomStableKey) || ol.lineNo === bLineNew.lineNo;
        })[0];
        if (oldLineMatch) {
          bLineNew.poLineId = oldLineMatch.poLineId;
          var lineStat = billedQtyMap[oldLineMatch.poLineId];
          if (lineStat && bLineNew.poQty + 0.001 < lineStat.billedQty) {
            return errorResponse_('AMENDMENT_BELOW_BILLED_QTY',
              'Cannot amend line "' + bLineNew.description + '" quantity to ' + bLineNew.poQty +
              ' because ' + lineStat.billedQty + ' has already been billed.');
          }
        }
      }
    }

    var newLinesSum = purchaseRound2_(builtLines.reduce(function(acc, l) { return acc + (Number(l.lineAmount) || 0); }, 0));
    var newLineDiscounts = purchaseRound2_(builtLines.reduce(function(acc, l) { return acc + (Number(l.discountAmount) || 0); }, 0));
    var newHeaderDiscAmt = 0;
    if (newLineDiscounts <= 0 && poDiscountPct > 0) {
      newHeaderDiscAmt = purchaseRound2_(newLinesSum * (poDiscountPct / 100));
    } else if (newLineDiscounts <= 0 && isFinite(poDiscountAmount) && poDiscountAmount > 0) {
      newHeaderDiscAmt = purchaseRound2_(Math.min(newLinesSum, poDiscountAmount));
    }
    var newSubtotalCheck = Math.max(0, purchaseRound2_(newLinesSum - newHeaderDiscAmt));
    var newFinalPayableCheck = purchaseRound2_(newSubtotalCheck + additionalCharges);
    if (isAmendment && existingPo && (Number(existingPo.totalBilledAmount) || 0) > newFinalPayableCheck + 0.01) {
      return errorResponse_('AMENDMENT_BELOW_BILLED_AMOUNT',
        'Cannot amend PO payable amount to ' + newFinalPayableCheck + ' because active bills already total ' + existingPo.totalBilledAmount + '.');
    }

    var budgetEvalSave = evaluatePoBudgetUtilization_({
      poId: poId,
      projectId: projectId,
      mouldNumbersSummary: firstResolvedMould,
      lines: builtLines,
      finalPayableAmount: newFinalPayableCheck,
      totalPoValue: newFinalPayableCheck
    }, catalogs, existingOrders, editPoId);
    var increasedOverPrev = !existingPo || (newFinalPayableCheck > (Number(existingPo.finalPayableAmount || existingPo.totalPoValue) || 0) + 0.01);
    if (budgetEvalSave.approvedBudgetBlocked && submitNow) {
      if (typeof emitRbacDeniedEvent_ === 'function') {
        emitRbacDeniedEvent_('PO_APPROVED_BUDGET_BLOCKED', userProfile, 'PURCHASE_ORDER', projectId || firstResolvedMould,
          'PO BLOCKED — Approved budget exceeded by ₹' + budgetEvalSave.excessAmount + '.', 'HIGH');
      }
      return errorResponse_('PO_BUDGET_EXCEEDED',
        'PO BLOCKED — Approved budget exceeded by ₹' + budgetEvalSave.excessAmount.toLocaleString('en-IN') +
        ' (' + budgetEvalSave.scopeLabel + ': Approved ₹' + budgetEvalSave.approvedBudget.toLocaleString('en-IN') +
        ', Existing Committed ₹' + budgetEvalSave.existingCommittedAmount.toLocaleString('en-IN') +
        ', Proposed ₹' + newFinalPayableCheck.toLocaleString('en-IN') +
        ', Projected ' + budgetEvalSave.utilizationPct.toFixed(1) + '%).');
    }
    if (budgetEvalSave.opHardStopBlocked && increasedOverPrev) {
      if (typeof emitRbacDeniedEvent_ === 'function') {
        emitRbacDeniedEvent_('PO_BUDGET_HARD_STOP_BLOCKED', userProfile, 'PURCHASE_ORDER', projectId,
          'Blocked PO pushing Project "' + projectId + '" to ' + budgetEvalSave.operationalUtilizationPct.toFixed(1) + '% of allocated departmental budget.', 'HIGH');
      }
      return errorResponse_('BUDGET_HARD_STOP_REACHED',
        'PO value (₹' + newFinalPayableCheck.toLocaleString('en-IN') + ') pushes Project "' + budgetEvalSave.projectNameLabel +
        '" (Mold ' + (firstResolvedMould || budgetEvalSave.firstMould || '-') + ') to ' + budgetEvalSave.operationalUtilizationPct.toFixed(1) +
        '% of its allocated 40% departmental working budget (₹' + budgetEvalSave.operationalBudget.toLocaleString('en-IN') + '), reaching the ' +
        ((typeof MOULD_HARD_STOP_THRESHOLD === 'number') ? MOULD_HARD_STOP_THRESHOLD : 95) + '% hard-stop limit.');
    }

    var history = (existingPo && Array.isArray(existingPo.approvalHistory)) ? existingPo.approvalHistory.slice() : [];
    var amendmentHistory = (existingPo && Array.isArray(existingPo.amendmentHistory)) ? existingPo.amendmentHistory.slice() : [];
    var nextRevisionNo = existingPo ? (Number(existingPo.revisionNo) || 0) : 0;
    if (isAmendment && existingPo) {
      amendmentHistory.push({
        revisionNo: nextRevisionNo,
        amendedBy: userProfile.email,
        amendedAt: nowIso,
        amendmentReason: amendmentReason,
        previousPoNumber: existingPo.poNumber,
        previousSubtotalAmount: existingPo.subtotalAmount,
        previousAdditionalCharges: existingPo.additionalCharges || 0,
        previousFinalPayableAmount: existingPo.finalPayableAmount || existingPo.totalPoValue,
        previousDirectorAuthorizedBy: existingPo.directorAuthorizedBy || '',
        previousIssuedAt: existingPo.issuedAt || '',
        previousTokenHash: existingPo.verificationToken ? computePoTokenDigest_(existingPo.verificationToken) : ''
      });
      nextRevisionNo += 1;
    }

    var actorName = getPoActorDisplayName_(userProfile);
    var actorRoleTitle = getPoActorRoleTitle_(userProfile, isAmendment ? 'AMENDMENT' : 'PREPARED');
    history.push(buildImmutablePoHistoryEntry_({
      revisionNo: nextRevisionNo,
      poNumberSnapshot: poNumber,
      totalPayableSnapshot: newFinalPayableCheck,
      action: isAmendment
        ? 'PO_AMENDED_FOR_REAPPROVAL'
        : (existingPo ? (submitNow ? 'PO_RESUBMITTED' : 'PO_UPDATED_DRAFT') : (submitNow ? 'PO_CREATED_AND_SUBMITTED' : 'PO_DRAFT_CREATED')),
      fromStatus: existingPo ? existingPo.status : '',
      toStatus: submitNow ? 'SUBMITTED' : 'DRAFT',
      stage: isAmendment ? 'AMENDMENT' : 'PREPARED',
      userProfile: userProfile,
      actorName: actorName,
      timestamp: nowIso,
      remarks: isAmendment ? amendmentReason : purchaseTrim_(payload.remarks || duplicateReason || '')
    }));

    var projName = purchaseTrim_(payload.projectName);
    if (!projName && projectId && catalogs.projectById && catalogs.projectById[projectId]) {
      projName = catalogs.projectById[projectId].projectName;
    }
    if (!matchedSalesCustomer && projectId && catalogs.projectById && catalogs.projectById[projectId]) {
      matchedSalesCustomer = catalogs.projectById[projectId].customer || '';
    }
    var sourceType = (prId && builtLines.some(function(l) { return Boolean(l.bomStableKey); })) ? 'BOM_AND_PR'
      : (prId ? 'PR' : (builtLines.some(function(l) { return Boolean(l.bomStableKey); }) ? 'BOM' : 'MANUAL'));

    var record = normalizePurchaseOrderRecord_({
      poId: poId,
      gsn: poGsn,
      verificationToken: poVerifyToken,
      supersedesPoId: supersedesPoId,
      supersededByPoId: existingPo ? existingPo.supersededByPoId : '',
      supersededByPoNumber: existingPo ? existingPo.supersededByPoNumber : '',
      supersededByGsn: existingPo ? existingPo.supersededByGsn : '',
      poNumber: poNumber,
      poDate: poDate,
      fiscalYear: (existingPo && existingPo.fiscalYear) ? existingPo.fiscalYear : computeIndianFiscalYearCode_(poDate),
      sequenceNo: existingPo ? existingPo.sequenceNo : 0,
      sourceType: sourceType,
      prId: prId,
      prIds: reqPrIds,
      bomBatchId: bomBatchId,
      projectId: projectId,
      projectName: projName,
      customerName: matchedSalesCustomer,
      buyerDepartment: buyerDepartment,
      supplierId: matchedSupplier.supplierId,
      supplierName: matchedSupplier.supplierName,
      supplierLegalName: matchedSupplier.legalName || matchedSupplier.supplierName,
      supplierAddress: supplierAddress,
      supplierState: supplierState,
      supplierCountry: supplierCountry,
      supplierGstin: supplierGstin,
      supplierPan: supplierPan,
      supplierEmail: effectiveSupplierEmail,
      supplierContact: matchedSupplier.contactInfo || '',
      quotationNo: quotationNo,
      quotationDate: quotationDate,
      quotationAttachmentFileId: finalQuotAttId,
      quotationAttachmentName: finalQuotAttName,
      quotationAttachmentMimeType: finalQuotAttMime,
      expectedDeliveryType: deliveryType,
      expectedDeliveryDate: expectedDeliveryDate,
      deliveryTerms: deliveryTerms,
      freightTerms: freightTerms,
      currency: 'INR',
      subtotalBeforeDiscount: newLinesSum,
      discountPct: poDiscountPct,
      discountAmount: newLineDiscounts > 0 ? newLineDiscounts : newHeaderDiscAmt,
      subtotalAmount: newSubtotalCheck,
      gstMode: 'EXTRA_AT_ACTUALS',
      gstAmount: 0,
      additionalCharges: additionalCharges,
      additionalChargesNote: additionalChargesNote,
      finalPayableAmount: newFinalPayableCheck,
      taxNote: 'Extra at Actuals',
      annexurePricingMode: annexurePricingMode,
      finalizedQuotationId: finalizedQuotationId || (existingPo ? existingPo.finalizedQuotationId : ''),
      quotationFinalizedBy: finalizedQuotationId ? (existingPo && existingPo.quotationFinalizedBy ? existingPo.quotationFinalizedBy : userProfile.email) : (existingPo ? existingPo.quotationFinalizedBy : ''),
      quotationFinalizedAt: finalizedQuotationId ? (existingPo && existingPo.quotationFinalizedAt ? existingPo.quotationFinalizedAt : nowIso) : (existingPo ? existingPo.quotationFinalizedAt : ''),
      quotationsReceived: verifiedReceivedQuots,
      budgetValidation: budgetEvalSave,
      shipTo: shipTo,
      packingForwarding: packingForwarding,
      paymentTerms: paymentTerms,
      creditDays: creditDays,
      poNotes: (payload.poNotes !== undefined || payload.notes !== undefined) ? poNotes : (existingPo ? existingPo.poNotes : ''),
      termsJson: mergePoNotesIntoTermsJson_(existingPo ? existingPo.termsJson : '', (payload.poNotes !== undefined || payload.notes !== undefined) ? poNotes : (existingPo ? existingPo.poNotes : '')),
      duplicateBomOverrideReason: duplicateReason,
      revisionNo: nextRevisionNo,
      lastAmendmentReason: isAmendment ? amendmentReason : (existingPo ? existingPo.lastAmendmentReason : ''),
      lastAmendedBy: isAmendment ? userProfile.email : (existingPo ? existingPo.lastAmendedBy : ''),
      lastAmendedAt: isAmendment ? nowIso : (existingPo ? existingPo.lastAmendedAt : ''),
      amendmentHistory: amendmentHistory,
      totalBilledAmount: existingPo ? existingPo.totalBilledAmount : 0,
      totalBilledQty: existingPo ? existingPo.totalBilledQty : 0,
      linkedBillIds: existingPo ? existingPo.linkedBillIds : [],
      billCount: existingPo ? existingPo.billCount : 0,
      lines: builtLines,
      status: submitNow ? 'SUBMITTED' : 'DRAFT',
      preparedBy: userProfile.email,
      preparedName: actorName,
      preparedRole: actorRoleTitle,
      preparedAt: nowIso,
      // Reset higher approvals when creating, re-saving after rejection, or re-approving an amended PO
      financeCheckedBy: '',
      financeCheckedName: '',
      financeCheckedRole: '',
      financeCheckedAt: '',
      financeRemarks: '',
      plantHeadApprovedBy: '',
      plantHeadApprovedName: '',
      plantHeadApprovedRole: '',
      plantHeadApprovedAt: '',
      plantHeadRemarks: '',
      directorAuthorizedBy: '',
      directorAuthorizedName: '',
      directorAuthorizedRole: '',
      directorAuthorizedAt: '',
      directorRemarks: '',
      poEmailStatus: isAmendment ? '' : (existingPo ? existingPo.poEmailStatus : ''),
      poEmailRecipient: isAmendment ? '' : (existingPo ? existingPo.poEmailRecipient : ''),
      poEmailCc: isAmendment ? '' : (existingPo ? existingPo.poEmailCc : ''),
      poEmailSentAt: isAmendment ? '' : (existingPo ? existingPo.poEmailSentAt : ''),
      poEmailSentBy: isAmendment ? '' : (existingPo ? existingPo.poEmailSentBy : ''),
      poEmailRevisionNo: isAmendment ? null : (existingPo ? existingPo.poEmailRevisionNo : null),
      poEmailLastError: isAmendment ? '' : (existingPo ? existingPo.poEmailLastError : ''),
      poEmailHistory: existingPo && Array.isArray(existingPo.poEmailHistory) ? existingPo.poEmailHistory : [],
      approvalHistory: history,
      createdBy: existingPo ? existingPo.createdBy : userProfile.email,
      createdAt: existingPo ? existingPo.createdAt : nowIso,
      updatedBy: userProfile.email,
      updatedAt: nowIso
    });

    var persistRes = persistPurchaseOrderWithLines_(record, existingOrders);
    if (!persistRes.ok) return persistRes.error;
    recordPoBudgetAlertEventSafe_(userProfile, record.poId, record.poNumber, budgetEvalSave);

    var quotIdsToBind = [];
    if (finalQuotAttId) quotIdsToBind.push(finalQuotAttId);
    verifiedReceivedQuots.forEach(function(rqb) {
      if (rqb && rqb.attachmentFileId && quotIdsToBind.indexOf(rqb.attachmentFileId) === -1) {
        quotIdsToBind.push(rqb.attachmentFileId);
      }
    });
    if (quotIdsToBind.length > 0 && typeof getPurchaseAttachmentMetaMap_ === 'function' && typeof savePurchaseAttachmentMetaMap_ === 'function') {
      try {
        var bindMetaMap = getPurchaseAttachmentMetaMap_();
        var boundAny = false;
        quotIdsToBind.forEach(function(qidBind) {
          if (bindMetaMap[qidBind]) {
            bindMetaMap[qidBind].entityType = 'PO';
            bindMetaMap[qidBind].entityId = poId;
            boundAny = true;
          }
        });
        if (boundAny) savePurchaseAttachmentMetaMap_(bindMetaMap);
      } catch (eBindQuot) {}
    }

    var autoSavedSupplier = isAutoCreatedNewSupplier
      ? sanitizePurchaseAttachmentFieldsForClient_(matchedSupplier)
      : autoPersistMissingSupplierCreditTermsFromPo_(
          userProfile, matchedSupplier, creditDays, paymentTerms, supplierGstin, supplierAddress, nowIso, supplierPan, supplierState, supplierCountry
        );

    if (!existingPo && supersedesPoObj) {
      supersedesPoObj.status = 'SUPERSEDED';
      supersedesPoObj.supersededByPoId = record.poId;
      supersedesPoObj.supersededByPoNumber = record.poNumber;
      supersedesPoObj.supersededByGsn = record.gsn;
      supersedesPoObj.updatedBy = userProfile.email;
      supersedesPoObj.updatedAt = nowIso;
      persistPurchaseOrderWithLines_(supersedesPoObj, existingOrders.concat([persistRes.data]));
    }

    if (clientNonce) {
      try {
        var nonceStoreKey = 'po_nonce_' + purchaseTrim_(userProfile && userProfile.email).toLowerCase().slice(0, 40) + '_' + clientNonce;
        CacheService.getScriptCache().put(nonceStoreKey, record.poId, 60);
      } catch (eNonceWrite) {}
    }

    if (isAmendment && (existingPo.totalBilledAmount > 0 || existingPo.billCount > 0)) {
      executeCrossWorkbookSyncWithRecovery_(
        userProfile, 'SYNC_PO_BILLING_TOTALS', record.poId, record.poNumber,
        function() { return syncPurchaseOrderBillingTotals_(record.poId); },
        { poId: record.poId, poNumber: record.poNumber }
      );
    }

    appendPurchaseAuditEvent_(userProfile, 'PO', record.poId,
      isAmendment ? 'PO_AMENDED_FOR_REAPPROVAL' : (submitNow ? 'PO_SUBMITTED' : 'PO_DRAFT_SAVED'),
      existingPo ? existingPo.status : '', record.status,
      record.finalPayableAmount, record.mouldNumbersSummary || record.prId,
      (isAmendment ? ('Rev ' + nextRevisionNo + ' amendment (' + amendmentReason + ') ') : '') +
      'PO ' + record.poNumber + ' for ' + record.supplierName + ' (' + record.lineCount + ' lines)');

    if (isAmendment && typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'PO_AMENDMENT_INITIATED',
        severity: 'INFO',
        outcome: 'ALLOWED',
        actor: userProfile.email,
        actorRole: userProfile.role,
        division: buyerDepartment,
        targetEntity: 'PURCHASE_ORDER',
        resourceId: record.poId,
        summary: 'Issued PO ' + record.poNumber + ' amended to Rev ' + nextRevisionNo + ' (' + amendmentReason + ').'
      });
    }

    if (usedDuplicateOverride && typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'DUPLICATE_BOM_PO_OVERRIDE',
        severity: 'WARN',
        outcome: 'ALLOWED',
        actor: userProfile.email,
        actorRole: userProfile.role,
        division: buyerDepartment,
        targetEntity: 'PURCHASE_ORDER',
        resourceId: record.poId,
        summary: 'Explicit duplicate BOM item PO override recorded (' + duplicateReason + ').'
      });
    }

    return {
      ok: true,
      data: persistRes.data,
      updatedSupplier: autoSavedSupplier || null,
      message: isAmendment
        ? ('Amendment Rev ' + nextRevisionNo + ' created for ' + record.poNumber + ' and submitted for Finance -> Plant Head -> Directors re-approval.')
        : (submitNow
            ? ('Purchase Order ' + record.poNumber + ' submitted for Finance Verification.')
            : ('Purchase Order draft ' + record.poNumber + ' saved.' + (autoSavedSupplier ? (' Credit Days (' + autoSavedSupplier.creditDays + 'd) auto-saved to Supplier Master.') : '')))
    };
  } finally {
    lock.releaseLock();
  }
}

function transitionPurchaseOrderForUser_(userProfile, payload) {
  var authErr = enforcePurchaseOrdersAccess_(userProfile);
  if (authErr) return authErr;

  payload = payload || {};
  var poId = purchaseTrim_(payload.poId);
  var targetStatus = purchaseTrim_(payload.targetStatus).toUpperCase();
  var remarks = purchaseTrim_(payload.remarks || payload.note);

  if (!poId || PO_STATUS_LIST.indexOf(targetStatus) === -1) {
    return errorResponse_('INVALID_INPUT', 'Valid PO ID and target PO status are required.');
  }
  if (typeof validateFreeTextFields_ === 'function') {
    var txtErr = validateFreeTextFields_([
      [poId, 'PO ID', 80, false],
      [remarks, 'Approval remarks', 1000, true]
    ]);
    if (txtErr) return txtErr;
  }

  var caps = getPoRoleCapabilities_(userProfile);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Purchase Order lock busy. Please retry.');
  }
  try {
    var existingOrders = loadAllPurchaseOrders_();
    var target = null;
    for (var i = 0; i < existingOrders.length; i++) {
      if (existingOrders[i].poId === poId) { target = existingOrders[i]; break; }
    }
    if (!target) {
      return errorResponse_('NOT_FOUND', 'Purchase Order "' + poId + '" was not found.');
    }
    var expUpdated = purchaseTrim_(payload.expectedUpdatedAt);
    if (expUpdated && target.updatedAt && target.updatedAt !== expUpdated) {
      return errorResponse_('CONCURRENT_MODIFICATION', 'Purchase Order "' + (target.poNumber || target.poId) + '" was updated by another user. Refresh and retry.');
    }

    var curStatus = target.status;
    if (curStatus === targetStatus) {
      return errorResponse_('INVALID_TRANSITION', 'Purchase Order is already in status "' + curStatus + '".');
    }

    var allowedMap = {
      'DRAFT': ['SUBMITTED', 'CANCELLED'],
      'REJECTED': ['SUBMITTED', 'CANCELLED'],
      'SUBMITTED': ['FINANCE_REVIEW', 'FINANCE_APPROVED', 'REJECTED', 'CANCELLED'],
      'FINANCE_REVIEW': ['FINANCE_APPROVED', 'REJECTED', 'CANCELLED'],
      'FINANCE_APPROVED': ['PLANT_HEAD_REVIEW', 'PLANT_HEAD_APPROVED', 'REJECTED', 'CANCELLED'],
      'PLANT_HEAD_REVIEW': ['PLANT_HEAD_APPROVED', 'REJECTED', 'CANCELLED'],
      'PLANT_HEAD_APPROVED': ['DIRECTOR_REVIEW', 'APPROVED', 'ISSUED', 'REJECTED', 'CANCELLED'],
      'DIRECTOR_REVIEW': ['APPROVED', 'ISSUED', 'REJECTED', 'CANCELLED'],
      'APPROVED': ['ISSUED', 'CANCELLED'],
      'ISSUED': ['CANCELLED']
    };
    if (!allowedMap[curStatus] || allowedMap[curStatus].indexOf(targetStatus) === -1) {
      return errorResponse_('INVALID_TRANSITION', 'Cannot transition PO from "' + curStatus + '" to "' + targetStatus + '".');
    }

    var updated = JSON.parse(JSON.stringify(target));
    var nowIso = purchaseNowIso_();
    var actorName = getPoActorDisplayName_(userProfile);
    var stageLabel = '';
    var auditAction = 'PO_STATUS_CHANGED';
    var prevCounterProp = null;
    var allocatedNewSeq = false;
    try {
      prevCounterProp = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.PURCHASE_ORDER_COUNTER);
    } catch (ePrevC) {}

    if (targetStatus !== 'CANCELLED' && targetStatus !== 'REJECTED' && target.creditDaysMissing) {
      return errorResponse_('CREDIT_DAYS_REQUIRED',
        'Purchase Order "' + (target.poNumber || target.poId) + '" has missing Credit Days. Complete Credit Days before submitting or approving.');
    }
    if (['SUBMITTED', 'FINANCE_APPROVED', 'PLANT_HEAD_APPROVED', 'APPROVED', 'ISSUED'].indexOf(targetStatus) !== -1) {
      var trCatalogs = loadPurchaseReferenceCatalogs_();
      var budgetEvalTrans = evaluatePoBudgetUtilization_(target, trCatalogs, existingOrders, target.poId);
      updated.budgetValidation = budgetEvalTrans;
      if (budgetEvalTrans.opHardStopBlocked || budgetEvalTrans.approvedBudgetBlocked) {
        return errorResponse_(
          budgetEvalTrans.approvedBudgetBlocked ? 'PO_BUDGET_EXCEEDED' : 'BUDGET_HARD_STOP_REACHED',
          budgetEvalTrans.approvedBudgetBlocked
            ? ('PO BLOCKED — Approved budget exceeded by ₹' + budgetEvalTrans.excessAmount.toLocaleString('en-IN') + ' (' + budgetEvalTrans.scopeLabel + ').')
            : ('95% Hard Stop enforced: projected utilization ' + budgetEvalTrans.operationalUtilizationPct.toFixed(1) + '% exceeds operational budget limit.')
        );
      }
      recordPoBudgetAlertEventSafe_(userProfile, target.poId, target.poNumber, budgetEvalTrans);
    }

    if (targetStatus === 'SUBMITTED') {
      if (!caps.canCreatePo) {
        return errorResponse_('FORBIDDEN', 'Only Purchase Desk, Finance, or Executives can submit Purchase Orders.');
      }
      if (!updated.supplierAddress) {
        return errorResponse_('SUPPLIER_ADDRESS_REQUIRED', 'Supplier Registered Address is required before submitting a PO.');
      }
      if (!updated.quotationNo || !updated.quotationDate) {
        return errorResponse_('QUOTATION_REQUIRED', 'Quotation Number and Quotation Date are required before submitting a PO.');
      }
      if (!Array.isArray(updated.lines) || updated.lines.length === 0 || !(updated.totalPoValue > 0)) {
        return errorResponse_('INVALID_INPUT', 'PO must contain priced line items before submission.');
      }
      updated.preparedBy = userProfile.email;
      updated.preparedName = actorName;
      updated.preparedRole = getPoActorRoleTitle_(userProfile, 'PREPARED');
      updated.preparedAt = nowIso;
      if (!updated.poNumber || updated.poNumber.indexOf('DRAFT-') === 0) {
        updated.poNumber = 'SUB-' + updated.poId;
        (updated.lines || []).forEach(function(l) { l.poNumber = updated.poNumber; });
      }
      updated.financeCheckedBy = '';
      updated.financeCheckedName = '';
      updated.financeCheckedRole = '';
      updated.financeCheckedAt = '';
      updated.financeRemarks = '';
      updated.plantHeadApprovedBy = '';
      updated.plantHeadApprovedName = '';
      updated.plantHeadApprovedRole = '';
      updated.plantHeadApprovedAt = '';
      updated.plantHeadRemarks = '';
      updated.directorAuthorizedBy = '';
      updated.directorAuthorizedName = '';
      updated.directorAuthorizedRole = '';
      updated.directorAuthorizedAt = '';
      updated.directorRemarks = '';
      stageLabel = 'PREPARED';
      auditAction = (curStatus === 'REJECTED') ? 'PO_RESUBMITTED' : 'PO_SUBMITTED';
    } else if (targetStatus === 'FINANCE_REVIEW' || targetStatus === 'FINANCE_APPROVED') {
      if (!caps.canVerifyFinance) {
        return errorResponse_('FORBIDDEN', 'Finance Verification role is strictly required.');
      }
      var selfFinErr = enforcePurchaseSelfApprovalCheck_(userProfile, [updated.preparedBy, updated.createdBy], 'Purchase Order Finance Verification');
      if (selfFinErr) return selfFinErr;
      if (targetStatus === 'FINANCE_APPROVED') {
        updated.financeCheckedBy = userProfile.email;
        updated.financeCheckedName = actorName;
        updated.financeCheckedRole = getPoActorRoleTitle_(userProfile, 'FINANCE');
        updated.financeCheckedAt = nowIso;
      }
      if (remarks) updated.financeRemarks = remarks;
      stageLabel = 'FINANCE';
      auditAction = (targetStatus === 'FINANCE_APPROVED') ? 'PO_FINANCE_APPROVED' : 'PO_FINANCE_REVIEW';
    } else if (targetStatus === 'PLANT_HEAD_REVIEW' || targetStatus === 'PLANT_HEAD_APPROVED') {
      if (!caps.canApprovePlantHead) {
        return errorResponse_('FORBIDDEN', 'Plant Head (COO) authorization is strictly required for Stage 2 approval.');
      }
      var selfPhErr = enforcePurchaseSelfApprovalCheck_(userProfile, [updated.preparedBy, updated.createdBy, updated.financeCheckedBy], 'Purchase Order Plant Head Approval');
      if (selfPhErr) return selfPhErr;
      if (targetStatus === 'PLANT_HEAD_APPROVED') {
        updated.plantHeadApprovedBy = userProfile.email;
        updated.plantHeadApprovedName = actorName;
        updated.plantHeadApprovedRole = getPoActorRoleTitle_(userProfile, 'PLANT_HEAD');
        updated.plantHeadApprovedAt = nowIso;
      }
      if (remarks) updated.plantHeadRemarks = remarks;
      stageLabel = 'PLANT_HEAD';
      auditAction = (targetStatus === 'PLANT_HEAD_APPROVED') ? 'PO_PLANT_HEAD_APPROVED' : 'PO_PLANT_HEAD_REVIEW';
    } else if (targetStatus === 'DIRECTOR_REVIEW' || targetStatus === 'APPROVED' || targetStatus === 'ISSUED') {
      if (!caps.canApproveDirector) {
        return errorResponse_('FORBIDDEN', 'Final approval is strictly restricted to explicitly authorized Directors (BOARD / CEO).');
      }
      var selfDirErr = enforcePurchaseSelfApprovalCheck_(
        userProfile,
        [updated.preparedBy, updated.createdBy, updated.financeCheckedBy, updated.plantHeadApprovedBy],
        'Purchase Order Directors Approval'
      );
      if (selfDirErr) return selfDirErr;

      if (targetStatus === 'APPROVED' || targetStatus === 'ISSUED') {
        // Directors' final approval grants AUTHORIZED signature & moves straight to ISSUED with official KTPL/PUR numbering
        updated.directorAuthorizedBy = userProfile.email;
        updated.directorAuthorizedName = actorName;
        updated.directorAuthorizedRole = getPoActorRoleTitle_(userProfile, 'DIRECTORS');
        updated.directorAuthorizedAt = nowIso;
        if (remarks) updated.directorRemarks = remarks;

        if (!updated.poNumber || updated.poNumber.indexOf('DRAFT-') === 0 || updated.poNumber.indexOf('SUB-') === 0) {
          var alloc = allocateNextKtplPoNumber_(updated.fiscalYear || computeIndianFiscalYearCode_(updated.poDate), existingOrders);
          allocatedNewSeq = true;
          updated.poNumber = alloc.poNumber;
          updated.fiscalYear = alloc.fiscalYear;
          updated.sequenceNo = alloc.sequenceNo;
          (updated.lines || []).forEach(function(l) { l.poNumber = alloc.poNumber; });
        }
        targetStatus = 'ISSUED';
        updated.issuedBy = userProfile.email;
        updated.issuedAt = nowIso;
        auditAction = 'PO_APPROVED_AND_ISSUED';
      } else {
        if (remarks) updated.directorRemarks = remarks;
        auditAction = 'PO_DIRECTOR_REVIEW';
      }
      stageLabel = 'DIRECTORS';
    } else if (targetStatus === 'REJECTED') {
      if (curStatus === 'SUBMITTED' || curStatus === 'FINANCE_REVIEW') {
        if (!caps.canVerifyFinance) return errorResponse_('FORBIDDEN', 'Finance role required to reject at Finance Verification.');
        stageLabel = 'FINANCE';
      } else if (curStatus === 'FINANCE_APPROVED' || curStatus === 'PLANT_HEAD_REVIEW') {
        if (!caps.canApprovePlantHead) return errorResponse_('FORBIDDEN', 'Plant Head (COO) role required to reject at Plant Head stage.');
        stageLabel = 'PLANT_HEAD';
      } else {
        if (!caps.canApproveDirector) return errorResponse_('FORBIDDEN', 'Directors (BOARD/CEO) role required to reject at Directors stage.');
        stageLabel = 'DIRECTORS';
      }
      if (!remarks) {
        return errorResponse_('REASON_REQUIRED', 'Mandatory rejection remarks are required when rejecting a Purchase Order.');
      }
      updated.rejectedBy = userProfile.email;
      updated.rejectedAt = nowIso;
      updated.rejectedStage = stageLabel;
      updated.rejectionReason = remarks;
      auditAction = 'PO_REJECTED';
    } else if (targetStatus === 'CANCELLED') {
      if (!caps.canCancelPo) {
        return errorResponse_('FORBIDDEN', 'Unauthorized account attempted PO cancellation.');
      }
      if ((curStatus === 'ISSUED' || curStatus === 'APPROVED') && !caps.canCancelIssuedPo) {
        return errorResponse_('FORBIDDEN', 'Only Finance, Plant Head, or Directors can cancel an issued Purchase Order.');
      }
      if (!remarks) {
        return errorResponse_('REASON_REQUIRED', 'A mandatory reason is required to cancel a Purchase Order.');
      }
      var linkedActiveBills = loadAllPurchaseBills_().filter(function(b) {
        return b && isBillActiveForTotals_(b) &&
          (b.poId === updated.poId || (updated.poNumber && normalizePurchaseMatchKey_(b.poRef) === normalizePurchaseMatchKey_(updated.poNumber)));
      });
      if (linkedActiveBills.length > 0) {
        return errorResponse_('PO_HAS_ACTIVE_BILLS', 'Cannot cancel PO "' + updated.poNumber + '" because active Purchase Bills are already linked.');
      }
      updated.cancelledBy = userProfile.email;
      updated.cancelledAt = nowIso;
      updated.cancelReason = remarks;
      stageLabel = 'CANCEL';
      auditAction = 'PO_CANCELLED';
    }

    updated.status = targetStatus;
    updated.updatedBy = userProfile.email;
    updated.updatedAt = nowIso;
    updated.approvalHistory = Array.isArray(updated.approvalHistory) ? updated.approvalHistory.slice() : [];
    updated.approvalHistory.push(buildImmutablePoHistoryEntry_({
      revisionNo: updated.revisionNo || 0,
      poNumberSnapshot: updated.poNumber,
      totalPayableSnapshot: updated.finalPayableAmount || updated.totalPoValue,
      action: auditAction,
      fromStatus: curStatus,
      toStatus: targetStatus,
      stage: stageLabel,
      userProfile: userProfile,
      actorName: actorName,
      timestamp: nowIso,
      remarks: remarks || ''
    }));

    var persistRes = persistPurchaseOrderWithLines_(updated, existingOrders);
    if (!persistRes.ok) {
      if (allocatedNewSeq) {
        try {
          var spC = PropertiesService.getScriptProperties();
          if (prevCounterProp !== null && prevCounterProp !== undefined) spC.setProperty(PROP_KEYS.PURCHASE_ORDER_COUNTER, prevCounterProp);
          else spC.deleteProperty(PROP_KEYS.PURCHASE_ORDER_COUNTER);
        } catch (eRbCnt) {}
      }
      return persistRes.error;
    }

    if (allocatedNewSeq && updated.supersedesPoId) {
      for (var siOld = 0; siOld < existingOrders.length; siOld++) {
        if (existingOrders[siOld] && existingOrders[siOld].poId === updated.supersedesPoId) {
          existingOrders[siOld].supersededByPoId = updated.poId;
          existingOrders[siOld].supersededByPoNumber = updated.poNumber;
          existingOrders[siOld].supersededByGsn = updated.gsn;
          persistPurchaseOrderWithLines_(existingOrders[siOld], existingOrders);
          break;
        }
      }
    }

    var syncWarnings = [];
    // Cross-workbook sync on PO Issuance or Issued-PO Cancellation (with persistent recovery queue)
    if (targetStatus === 'ISSUED' && updated.prId) {
      var prIssueSync = executeCrossWorkbookSyncWithRecovery_(
        userProfile,
        'SYNC_PR_ORDERED',
        updated.prId,
        updated.poNumber,
        function() { return syncPrOrderedStatusForPo_(updated, userProfile, nowIso); },
        {
          prId: updated.prId,
          poId: updated.poId,
          poNumber: updated.poNumber,
          totalPoValue: updated.totalPoValue,
          poDate: updated.poDate,
          supplierName: updated.supplierName
        }
      );
      if (!prIssueSync.ok) syncWarnings.push(prIssueSync.error);
    } else if (targetStatus === 'CANCELLED' && updated.prId) {
      var prRevSync = executeCrossWorkbookSyncWithRecovery_(
        userProfile,
        'SYNC_PR_REVERT_APPROVED',
        updated.prId,
        updated.poNumber,
        function() { return revertPrOrderedStatusOnPoCancel_(updated, userProfile, nowIso); },
        { prId: updated.prId, poId: updated.poId, poNumber: updated.poNumber }
      );
      if (!prRevSync.ok) syncWarnings.push(prRevSync.error);
    }

    appendPurchaseAuditEvent_(userProfile, 'PO', updated.poId, auditAction, curStatus, targetStatus,
      updated.finalPayableAmount || updated.totalPoValue, updated.poNumber, remarks || ('PO moved to ' + targetStatus));

    var finalPoOutput = persistRes.data;
    var emailDelivery = null;
    if (targetStatus === 'ISSUED') {
      var ordersWithIssued = existingOrders.filter(function(o) { return o && o.poId !== updated.poId; });
      ordersWithIssued.push(persistRes.data);
      var autoEmailRes = dispatchIssuedPurchaseOrderEmailLocked_(userProfile, persistRes.data, ordersWithIssued, {
        triggerSource: 'AUTO_ON_ISSUE'
      });
      if (autoEmailRes && autoEmailRes.data) {
        finalPoOutput = autoEmailRes.data;
      }
      emailDelivery = {
        ok: Boolean(autoEmailRes && autoEmailRes.ok),
        status: (autoEmailRes && autoEmailRes.ok) ? 'SENT' : 'FAILED',
        recipient: (autoEmailRes && autoEmailRes.emailLog && autoEmailRes.emailLog.recipient) || (finalPoOutput && finalPoOutput.supplierEmail) || '',
        timestamp: (autoEmailRes && autoEmailRes.ok && autoEmailRes.emailLog && autoEmailRes.emailLog.timestamp) || (finalPoOutput && finalPoOutput.poEmailSentAt) || '',
        attachmentName: (autoEmailRes && autoEmailRes.emailLog && autoEmailRes.emailLog.attachmentName) || '',
        errorCode: (autoEmailRes && !autoEmailRes.ok && autoEmailRes.error) ? (autoEmailRes.error.code || 'EMAIL_SEND_FAILED') : '',
        errorMessage: (autoEmailRes && !autoEmailRes.ok && autoEmailRes.error) ? (autoEmailRes.error.message || 'Automatic supplier email failed.') : ''
      };
    }

    var finalMsg = 'Purchase Order ' + updated.poNumber + ' moved to "' + targetStatus + '"';
    if (emailDelivery) {
      if (emailDelivery.ok) {
        finalMsg = 'Purchase Order ' + updated.poNumber + ' issued and emailed to ' + emailDelivery.recipient + '.';
      } else {
        finalMsg = 'Purchase Order ' + updated.poNumber + ' issued, but automatic email failed: ' + (emailDelivery.errorMessage || 'Email delivery failed.') + ' You can retry from the PO table.';
      }
    } else if (syncWarnings.length) {
      finalMsg += ' (cross-workbook sync queued for recovery).';
    } else {
      finalMsg += '.';
    }

    return {
      ok: true,
      data: finalPoOutput,
      syncWarnings: syncWarnings,
      emailDelivery: emailDelivery,
      message: finalMsg
    };
  } finally {
    lock.releaseLock();
  }
}

var DEFAULT_PO_UOMS = ['Nos', 'Sets', 'Kgs', 'Meters'];

function normalizePoUomDisplay_(rawUom) {
  var s = purchaseTrim_(rawUom);
  if (!s) return 'Nos';
  var low = s.toLowerCase();
  if (low === "no's" || low === 'no' || low === 'nos' || low === 'no.' || low === 'ea') return 'Nos';
  if (low === 'set' || low === 'sets') return 'Sets';
  if (low === 'kg' || low === 'kgs' || low === 'kilogram' || low === 'kilograms') return 'Kgs';
  if (low === 'm' || low === 'mtr' || low === 'mtrs' || low === 'meter' || low === 'meters' || low === 'metre' || low === 'metres') return 'Meters';
  return s;
}

function loadCustomPoUoms_() {
  var propList = getPurchaseJsonArrayProp_(PROP_KEYS.PO_CUSTOM_UOMS_STORE);
  var wb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
  var sheetRows = readSheetObjectsSafe_(wb, PO_SHEET_NAMES.CUSTOM_UOMS);
  var out = [];
  var seen = {};
  (propList || []).concat(sheetRows || []).forEach(function(item) {
    var val = purchaseTrim_(typeof item === 'string' ? item : (item && (item.UOM_Name || item.uom || item.name)));
    if (!val) return;
    var norm = val.toLowerCase();
    if (seen[norm]) return;
    seen[norm] = true;
    out.push(val);
  });
  return out;
}

function getUnifiedPoUoms_() {
  var out = DEFAULT_PO_UOMS.slice();
  var seen = {};
  out.forEach(function(u) { seen[u.toLowerCase()] = true; });
  loadCustomPoUoms_().forEach(function(u) {
    var low = u.toLowerCase();
    if (!seen[low]) {
      seen[low] = true;
      out.push(u);
    }
  });
  return out;
}

function addCustomPoUomForUser_(userProfile, payload) {
  var authErr = enforcePurchaseOrdersAccess_(userProfile);
  if (authErr) return authErr;
  if (!isPurchaseOrdersEditorRole_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Purchase Department, Finance Department, or Super Admins can add PO units.');
  }

  payload = payload || {};
  var rawUom = purchaseTrim_(payload.uom || payload.unit || payload.name);
  if (!rawUom) {
    return errorResponse_('INVALID_INPUT', 'Unit name is required.');
  }
  if (typeof validateFreeTextFields_ === 'function') {
    var txtErr = validateFreeTextFields_([[rawUom, 'Unit (UOM)', 40, false]]);
    if (txtErr) return txtErr;
  }
  var cleanUom = normalizePoUomDisplay_(rawUom);
  if (!cleanUom || cleanUom.length > 40) {
    return errorResponse_('INVALID_INPUT', 'Unit name must be between 1 and 40 characters.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Unit save lock busy. Please retry.');
  }
  try {
    var unified = getUnifiedPoUoms_();
    var existingMatch = null;
    for (var i = 0; i < unified.length; i++) {
      if (unified[i].toLowerCase() === cleanUom.toLowerCase()) {
        existingMatch = unified[i];
        break;
      }
    }
    if (!existingMatch) {
      var customList = loadCustomPoUoms_();
      customList.push(cleanUom);
      var saveRes = persistPurchaseEntityWithSheetFallback_(
        PROP_KEYS.PO_CUSTOM_UOMS_STORE,
        customList,
        PO_SHEET_NAMES.CUSTOM_UOMS,
        PO_CUSTOM_UOM_HEADERS,
        cleanUom,
        [cleanUom, 'QUICK_CREATE', userProfile.email, purchaseNowIso_()],
        'Unable to save custom PO unit.'
      );
      if (saveRes && !saveRes.ok) {
        return saveRes.error || errorResponse_('PERSISTENCE_FAILED', 'Unable to save custom PO unit.');
      }
      unified = getUnifiedPoUoms_();
      existingMatch = cleanUom;
      if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
      if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['CAT_PO', 'CAT_PB', 'PO', 'PB', 'PR', 'BOM', 'OVERVIEW']);
    }
    return {
      ok: true,
      data: { uom: existingMatch, uoms: unified },
      message: 'Unit "' + existingMatch + '" is available in PO Units and saved to workbook.'
    };
  } finally {
    lock.releaseLock();
  }
}

function loadCustomPoMoulds_() {
  var propList = getPurchaseJsonArrayProp_(PROP_KEYS.PO_CUSTOM_MOULDS_STORE);
  var wb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
  var sheetRows = readSheetObjectsSafe_(wb, PO_SHEET_NAMES.CUSTOM_MOULDS);
  var out = [];
  var seen = {};
  (propList || []).concat(sheetRows || []).forEach(function(item) {
    if (!item) return;
    var mouldNo = purchaseTrim_(typeof item === 'string' ? item : (item.mouldNo || item.Mould_No || item.toolNumber || item.mouldNumber));
    if (!mouldNo) return;
    var low = mouldNo.toLowerCase();
    if (seen[low]) return;
    seen[low] = true;
    out.push({
      mouldNo: mouldNo,
      mouldName: purchaseTrim_(item.mouldName || item.Mould_Name || item.projectName),
      customer: purchaseTrim_(item.customer || item.Customer_Name || item.customerName),
      defaultDescription: purchaseTrim_(item.defaultDescription || item.Default_Description || item.description),
      source: purchaseTrim_(item.source || item.Source) || 'QUICK_CREATE',
      createdBy: purchaseTrim_(item.createdBy || item.Created_By),
      createdAt: purchaseTrim_(item.createdAt || item.Created_At)
    });
  });
  return out;
}

function getUnifiedPoMoulds_(baseMoulds) {
  var out = [];
  var seen = {};
  (baseMoulds || []).concat(loadCustomPoMoulds_()).forEach(function(m) {
    if (!m) return;
    var mNo = purchaseTrim_(m.mouldNo);
    if (!mNo) return;
    var low = mNo.toLowerCase();
    if (seen[low]) return;
    seen[low] = true;
    out.push(m);
  });
  return out;
}

function addCustomPoMouldForUser_(userProfile, payload) {
  var authErr = enforcePurchaseOrdersAccess_(userProfile);
  if (authErr) return authErr;
  if (!isPurchaseOrdersEditorRole_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Purchase Department, Finance Department, or Super Admins can quick-create Mould numbers.');
  }

  payload = payload || {};
  var mouldNo = purchaseTrim_(payload.mouldNo || payload.mouldNumber);
  var mouldName = purchaseTrim_(payload.mouldName || payload.projectName);
  var customer = purchaseTrim_(payload.customer || payload.customerName);
  var defaultDescription = purchaseTrim_(payload.defaultDescription || payload.description);
  if (!mouldNo) {
    return errorResponse_('INVALID_INPUT', 'Mould Number is required.');
  }
  if (typeof validateFreeTextFields_ === 'function') {
    var txtErr = validateFreeTextFields_([
      [mouldNo, 'Mould Number', 60, false],
      [mouldName, 'Mould / Project Name', 200, true],
      [customer, 'Customer Name', 200, true],
      [defaultDescription, 'Default Item Description', 300, true]
    ]);
    if (txtErr) return txtErr;
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Mould save lock busy. Please retry.');
  }
  try {
    var catalogs = loadPurchaseReferenceCatalogs_();
    var existingList = loadCustomPoMoulds_();
    var allExisting = getUnifiedPoMoulds_(catalogs && catalogs.moulds);
    var low = mouldNo.toLowerCase();
    var matched = null;
    for (var i = 0; i < allExisting.length; i++) {
      if (purchaseTrim_(allExisting[i].mouldNo).toLowerCase() === low) {
        matched = allExisting[i];
        break;
      }
    }
    if (!matched) {
      matched = {
        mouldNo: mouldNo,
        mouldName: mouldName,
        customer: customer,
        defaultDescription: defaultDescription,
        source: 'QUICK_CREATE',
        createdBy: userProfile.email,
        createdAt: purchaseNowIso_()
      };
      existingList.push(matched);
      var saveRes = persistPurchaseEntityWithSheetFallback_(
        PROP_KEYS.PO_CUSTOM_MOULDS_STORE,
        existingList,
        PO_SHEET_NAMES.CUSTOM_MOULDS,
        PO_CUSTOM_MOULD_HEADERS,
        matched.mouldNo,
        [matched.mouldNo, matched.mouldName, matched.customer, matched.defaultDescription || '', matched.source, matched.createdBy, matched.createdAt],
        'Unable to save quick-create Mould.'
      );
      if (saveRes && !saveRes.ok) {
        return saveRes.error || errorResponse_('PERSISTENCE_FAILED', 'Unable to save quick-create Mould.');
      }
      if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
      if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['CAT_PO', 'CAT_PB', 'MOULD', 'PO', 'PB', 'PR', 'BOM', 'PROJ', 'OVERVIEW']);
      appendPurchaseAuditEvent_(userProfile, 'MOULD', mouldNo, 'PO_QUICK_MOULD_CREATED', '', 'ACTIVE', 0, mouldName, 'Quick-created Mould "' + mouldNo + '" and saved to workbook.');
    }
    return {
      ok: true,
      data: {
        record: matched,
        moulds: getUnifiedPoMoulds_(catalogs && catalogs.moulds)
      },
      message: 'Mould "' + matched.mouldNo + '" saved to workbook & ready for future POs and Bills.'
    };
  } finally {
    lock.releaseLock();
  }
}

function loadCustomPoDescriptions_() {
  var propList = getPurchaseJsonArrayProp_(PROP_KEYS.PO_CUSTOM_DESCRIPTIONS_STORE);
  var wb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
  var sheetRows = readSheetObjectsSafe_(wb, PO_SHEET_NAMES.CUSTOM_DESCRIPTIONS);
  var out = [];
  var seen = {};
  (propList || []).concat(sheetRows || []).forEach(function(item) {
    if (!item) return;
    var desc = purchaseTrim_(typeof item === 'string' ? item : (item.description || item.Description));
    if (!desc) return;
    var low = desc.toLowerCase();
    if (seen[low]) return;
    seen[low] = true;
    out.push({
      description: desc,
      defaultUom: purchaseTrim_(item.defaultUom || item.Default_UOM || item.uom || 'Nos'),
      material: purchaseTrim_(item.material || item.Material || ''),
      source: purchaseTrim_(item.source || item.Source) || 'QUICK_CREATE',
      createdBy: purchaseTrim_(item.createdBy || item.Created_By),
      createdAt: purchaseTrim_(item.createdAt || item.Created_At)
    });
  });
  return out;
}

function getUnifiedPoDescriptions_(bomItems, orders) {
  var out = [];
  var seen = {};
  var pushDesc = function(desc, uom, mat) {
    var clean = purchaseTrim_(desc);
    if (!clean) return;
    var low = clean.toLowerCase();
    if (seen[low]) return;
    seen[low] = true;
    out.push({
      description: clean,
      defaultUom: purchaseTrim_(uom || 'Nos'),
      material: purchaseTrim_(mat || '')
    });
  };
  loadCustomPoDescriptions_().forEach(function(d) { pushDesc(d.description, d.defaultUom, d.material); });
  (bomItems || []).forEach(function(b) { if (b) pushDesc(b.description, b.uom, b.material); });
  (orders || []).forEach(function(o) {
    if (!o || !Array.isArray(o.lines)) return;
    o.lines.forEach(function(l) { if (l) pushDesc(l.description, l.uom, l.material); });
  });
  return out.slice(0, 500);
}

function addCustomPoDescriptionForUser_(userProfile, payload) {
  var authErr = enforcePurchaseOrdersAccess_(userProfile);
  if (authErr) return authErr;
  if (!isPurchaseOrdersEditorRole_(userProfile)) {
    return errorResponse_('FORBIDDEN', 'Only Purchase Department, Finance Department, or Super Admins can quick-create PO descriptions.');
  }

  payload = payload || {};
  var description = purchaseTrim_(payload.description);
  var defaultUom = normalizePoUomDisplay_(payload.defaultUom || payload.uom || 'Nos');
  var material = purchaseTrim_(payload.material);
  if (!description) {
    return errorResponse_('INVALID_INPUT', 'Item Description is required.');
  }
  if (typeof validateFreeTextFields_ === 'function') {
    var txtErr = validateFreeTextFields_([
      [description, 'Item Description', 500, true],
      [defaultUom, 'Default Unit', 40, false],
      [material, 'Material / Spec', 120, true]
    ]);
    if (txtErr) return txtErr;
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Description save lock busy. Please retry.');
  }
  try {
    var list = loadCustomPoDescriptions_();
    var low = description.toLowerCase();
    var matched = null;
    for (var i = 0; i < list.length; i++) {
      if (purchaseTrim_(list[i].description).toLowerCase() === low) {
        matched = list[i];
        break;
      }
    }
    if (!matched) {
      matched = {
        description: description,
        defaultUom: defaultUom || 'Nos',
        material: material,
        source: 'QUICK_CREATE',
        createdBy: userProfile.email,
        createdAt: purchaseNowIso_()
      };
      list.unshift(matched);
      var saveRes = persistPurchaseEntityWithSheetFallback_(
        PROP_KEYS.PO_CUSTOM_DESCRIPTIONS_STORE,
        list.slice(0, 250),
        PO_SHEET_NAMES.CUSTOM_DESCRIPTIONS,
        PO_CUSTOM_DESCRIPTION_HEADERS,
        matched.description,
        [matched.description, matched.defaultUom, matched.material, matched.source, matched.createdBy, matched.createdAt],
        'Unable to save quick-create Description.'
      );
      if (saveRes && !saveRes.ok) {
        return saveRes.error || errorResponse_('PERSISTENCE_FAILED', 'Unable to save quick-create Description.');
      }
      if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
      if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['CAT_PO', 'CAT_PB', 'PO', 'PB', 'PR', 'BOM', 'OVERVIEW']);
    }
    return {
      ok: true,
      data: { record: matched },
      message: 'Description saved to workbook & quick-select catalog.'
    };
  } finally {
    lock.releaseLock();
  }
}

function getPurchaseOrdersWorkspaceData_(userProfile, syncOpts) {
  syncOpts = syncOpts || {};
  var authErr = enforcePurchaseOrdersAccess_(userProfile);
  if (authErr) return authErr;

  var canSeeFinRateCheck = Boolean(typeof isAuthorizedRateEditor_ === 'function' ? isAuthorizedRateEditor_(userProfile) : canAccessPurchaseFinance_(userProfile));
  var poWbRef = (typeof getWorkbookRefVersion_ === 'function') ? getWorkbookRefVersion_(typeof getMouldWorkbookId_ === 'function' ? getMouldWorkbookId_() : '') : '0';
  var poSyncTok = (typeof getCompositeSyncToken_ === 'function')
    ? (getCompositeSyncToken_(['PO', 'PB', 'PR', 'BOM', 'PROJ', 'SPT', 'CAT_PO']) + ':' + (canSeeFinRateCheck ? 'FIN' : 'STD') + ':' + poWbRef)
    : '';
  var catTok = (typeof getCompositeSyncToken_ === 'function')
    ? getCompositeSyncToken_(['CAT_PO', 'BOM', 'SPT', 'PR'])
    : '';
  if (!syncOpts.forceRefresh && syncOpts.syncToken && poSyncTok && String(syncOpts.syncToken) === String(poSyncTok)) {
    return {
      ok: true,
      notModified: true,
      syncToken: poSyncTok,
      catalogToken: catTok,
      serverTime: new Date().toISOString()
    };
  }

  var orders = loadAllPurchaseOrders_();
  var allGrns = (typeof loadAllPurchaseGrns_ === 'function') ? loadAllPurchaseGrns_() : [];
  var grnsByPoId = {};
  allGrns.forEach(function(g) {
    if (!g || !g.poId) return;
    if (!grnsByPoId[g.poId]) grnsByPoId[g.poId] = [];
    grnsByPoId[g.poId].push({
      grnId: g.grnId,
      grnNumber: g.grnNumber,
      poId: g.poId,
      poNumber: g.poNumber,
      gsn: g.gsn,
      revisionNo: g.revisionNo || 0,
      supplierInvoiceNo: g.supplierInvoiceNo || '',
      supplierInvoiceDate: g.supplierInvoiceDate || '',
      vehicleOrLrNo: g.vehicleOrLrNo || '',
      deliveryRemarks: g.deliveryRemarks || '',
      lines: g.lines || [],
      totalReceivedQty: g.totalReceivedQty || 0,
      receiptCompletionFlag: Boolean(g.receiptCompletionFlag),
      status: g.status || 'APPROVED',
      autoApproved: Boolean(g.autoApproved !== false),
      approvedAt: g.approvedAt || '',
      createdAt: g.createdAt || '',
      sourceQrRef: g.sourceQrRef || '',
      hasAttachment: Boolean(g.attachmentFileId),
      attachmentName: g.attachmentName || ''
    });
  });
  orders.forEach(function(o) {
    if (!o) return;
    o.grns = grnsByPoId[o.poId] || [];
  });
  var bills = loadAllPurchaseBills_();
  var prs = loadAllPurchaseRequests_();
  var catalogs = loadPurchaseReferenceCatalogs_(bills, prs);
  var caps = getPoRoleCapabilities_(userProfile);
  var isFinOrExec = Boolean(canAccessPurchaseFinance_(userProfile) || (userProfile && (userProfile.role === 'COO' || userProfile.isAdmin)));

  orders.sort(function(a, b) {
    return String(b.updatedAt || b.poDate || '').localeCompare(String(a.updatedAt || a.poDate || ''));
  });

  var pendingRecoveryQueue = loadPurchaseSyncRecoveryQueue_().filter(function(q) {
    return q && (q.status === 'PENDING_RECOVERY' || q.status === 'FAILED_MANUAL_INTERVENTION');
  });

  var dashboard = {
    totalPos: orders.length,
    draftPos: 0,
    pendingFinanceVerification: 0,
    pendingPlantHeadApproval: 0,
    pendingDirectorApproval: 0,
    approvedPos: 0,
    issuedPos: 0,
    closedPos: 0,
    rejectedPos: 0,
    cancelledPos: 0,
    missingGsnCount: 0,
    missingCreditDaysCount: 0,
    totalIssuedValue: 0,
    pendingRecoveryCount: pendingRecoveryQueue.length
  };
  orders.forEach(function(po) {
    if (!po.gsn || !po.verificationToken) dashboard.missingGsnCount++;
    if (po.creditDaysMissing) dashboard.missingCreditDaysCount++;
    if (po.status === 'DRAFT') dashboard.draftPos++;
    else if (po.status === 'SUBMITTED' || po.status === 'FINANCE_REVIEW') dashboard.pendingFinanceVerification++;
    else if (po.status === 'FINANCE_APPROVED' || po.status === 'PLANT_HEAD_REVIEW') dashboard.pendingPlantHeadApproval++;
    else if (po.status === 'PLANT_HEAD_APPROVED' || po.status === 'DIRECTOR_REVIEW') dashboard.pendingDirectorApproval++;
    else if (po.status === 'APPROVED') dashboard.approvedPos++;
    else if (po.status === 'ISSUED') {
      dashboard.issuedPos++;
      dashboard.totalIssuedValue = purchaseRound2_(dashboard.totalIssuedValue + (Number(po.totalPoValue) || 0));
    } else if (po.status === 'CLOSED') {
      dashboard.closedPos++;
      dashboard.totalIssuedValue = purchaseRound2_(dashboard.totalIssuedValue + (Number(po.totalPoValue) || 0));
    } else if (po.status === 'REJECTED') dashboard.rejectedPos++;
    else if (po.status === 'CANCELLED') dashboard.cancelledPos++;
  });

  var canSeeFinRate = Boolean(typeof isAuthorizedRateEditor_ === 'function' ? isAuthorizedRateEditor_(userProfile) : canAccessPurchaseFinance_(userProfile));
  var safeBomItems = (catalogs.bomItems || []).map(function(bi) {
    var copy = JSON.parse(JSON.stringify(bi));
    if (!canSeeFinRate) {
      copy.extendedCost = 0;
      delete copy.unitRate;
      delete copy.financeRate;
      delete copy.targetPrice;
    }
    return copy;
  });

  var approvedPrs = prs.filter(function(pr) {
    return pr && pr.status === 'Approved' && !pr.linkedPoRef;
  }).map(function(pr) {
    return {
      prId: pr.prId,
      regNo: pr.regNo || '',
      prDate: pr.prDate || pr.createdAt || '',
      department: pr.department,
      proposedSupplier: pr.proposedSupplier || '',
      purposeMode: pr.purposeMode || 'MOULD',
      quotationNo: pr.quotationNo || '',
      discountPct: Number(pr.discountPct) || 0,
      discountAmount: Number(pr.discountAmount) || 0,
      subtotalBeforeDiscount: Number(pr.subtotalBeforeDiscount) || 0,
      estimatedTotal: Number(pr.estimatedTotal) || 0,
      itemTitle: pr.itemTitle,
      specification: pr.specification || '',
      quantity: pr.quantity || 1,
      uom: pr.uom || "No's",
      mouldNo: pr.mouldNo || '',
      projectId: pr.projectId || '',
      bomStableKey: pr.bomStableKey || '',
      bomComponentKeys: Array.isArray(pr.bomComponentKeys) ? pr.bomComponentKeys : [],
      items: pr.items || []
    };
  });

  var allQuotations = loadAllPoQuotations_();
  var bomRevisions = getPurchaseJsonArrayProp_(PROP_KEYS.BOM_REVISIONS_STORE);
  var budgetAlerts = getPurchaseJsonArrayProp_(PROP_KEYS.PO_BUDGET_ALERTS_LOG);
  var budgetPolicy = (typeof getBudgetThresholdPolicy_ === 'function')
    ? getBudgetThresholdPolicy_()
    : { alertThresholds: [20, 40, 50, 60, 80, 90, 95, 100], alertThresholdsPct: [20, 40, 50, 60, 80, 90, 95, 100], financeStopThresholdPct: 95, approvedBudgetBlockPct: 100 };
  var legacyMissingGsnQrCount = orders.filter(function(po) {
    return po && (po.status === 'APPROVED' || po.status === 'ISSUED' || po.status === 'CLOSED') && (!po.gsn || !po.verificationToken);
  }).length;

  var svcUrl = resolvePublicKtplWebAppUrl_();
  var srvNowIso = new Date().toISOString();
  var baseProf = (typeof KTPL_COMPANY_PROFILE !== 'undefined') ? KTPL_COMPANY_PROFILE : {};
  var companyProfOut = {};
  Object.keys(baseProf).forEach(function(pk) { companyProfOut[pk] = baseProf[pk]; });
  companyProfOut.webAppUrl = svcUrl;

  if (!syncOpts.forceRefresh && syncOpts.sinceUpdatedAt && syncOpts.catalogToken && catTok && String(syncOpts.catalogToken) === String(catTok)) {
    var sinceStr = String(syncOpts.sinceUpdatedAt);
    var deltaOrders = orders.filter(function(o) {
      return o && String(o.updatedAt || o.poDate || '') >= sinceStr;
    });
    return {
      ok: true,
      incremental: true,
      syncToken: poSyncTok,
      catalogToken: catTok,
      serverTime: srvNowIso,
      data: {
        orders: deltaOrders,
        grns: allGrns.filter(function(g) { return g && String(g.updatedAt || g.createdAt || '') >= sinceStr; }),
        orderIds: orders.map(function(o) { return o.poId; }),
        dashboard: dashboard,
        permissions: caps,
        webAppUrl: svcUrl,
        companyProfile: companyProfOut
      }
    };
  }

  return {
    ok: true,
    syncToken: poSyncTok,
    catalogToken: catTok,
    serverTime: srvNowIso,
    data: {
      orders: orders,
      grns: allGrns.map(function(g) {
        return {
          grnId: g.grnId,
          grnNumber: g.grnNumber,
          poId: g.poId,
          poNumber: g.poNumber,
          gsn: g.gsn,
          revisionNo: g.revisionNo || 0,
          supplierName: g.supplierName || '',
          supplierInvoiceNo: g.supplierInvoiceNo || '',
          supplierInvoiceDate: g.supplierInvoiceDate || '',
          vehicleOrLrNo: g.vehicleOrLrNo || '',
          deliveryRemarks: g.deliveryRemarks || '',
          lines: g.lines || [],
          totalReceivedQty: g.totalReceivedQty || 0,
          receiptCompletionFlag: Boolean(g.receiptCompletionFlag),
          status: g.status || 'APPROVED',
          autoApproved: Boolean(g.autoApproved !== false),
          approvedAt: g.approvedAt || '',
          createdAt: g.createdAt || '',
          sourceQrRef: g.sourceQrRef || '',
          hasAttachment: Boolean(g.attachmentFileId),
          attachmentName: g.attachmentName || ''
        };
      }),
      dashboard: dashboard,
      permissions: caps,
      webAppUrl: svcUrl,
      companyProfile: companyProfOut,
      quotations: allQuotations,
      bomRevisions: bomRevisions,
      budgetPolicy: budgetPolicy,
      budgetAlerts: budgetAlerts,
      legacyMissingGsnQrCount: legacyMissingGsnQrCount,
      catalogs: {
        suppliers: (catalogs.suppliers || []).map(sanitizePurchaseAttachmentFieldsForClient_),
        bomItems: safeBomItems,
        approvedPrs: approvedPrs,
        uoms: getUnifiedPoUoms_(),
        descriptions: getUnifiedPoDescriptions_(safeBomItems, orders),
        projects: catalogs.projects || [],
        moulds: getUnifiedPoMoulds_(catalogs.moulds || []),
        salesMolds: catalogs.salesMolds || [],
        departments: Object.keys(DIVISIONS).map(function(k) {
          return { key: k, label: DIVISIONS[k].label, code: DIVISIONS[k].code };
        })
      }
    }
  };
}

// ─── Module 4: Purchase Bill <-> PO Reconciliation & Sync Helpers ───────────

function isBillLinkedToKtplPo_(bill, po) {
  if (!bill || !po) return false;
  if (bill.poId && po.poId && bill.poId === po.poId) return true;
  if (bill.poRef && po.poNumber && normalizePurchaseMatchKey_(bill.poRef) === normalizePurchaseMatchKey_(po.poNumber)) {
    return true;
  }
  return false;
}

function formatPurchaseQtyNum_(n) {
  var num = purchaseRound2_(Math.max(0, Number(n) || 0));
  return String(Number(num.toFixed(2)));
}

function buildExcessQtySummary_(excessByUom) {
  var parts = [];
  var keys = Object.keys(excessByUom || {});
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    var qtyVal = purchaseRound2_(Math.max(0, Number(excessByUom[k]) || 0));
    if (qtyVal <= 0.0001) continue;
    var uomLabel = purchaseTrim_(k);
    parts.push(formatPurchaseQtyNum_(qtyVal) + (uomLabel ? (' ' + uomLabel) : ''));
  }
  return parts.join(' + ');
}

function getPoLineBilledStatsMap_(ktplPo, activeBillsForPo) {
  var stats = {};
  (ktplPo.lines || []).forEach(function(l) {
    stats[l.poLineId] = { billedQty: 0, receivedQty: 0, billedAmount: 0, excessQty: 0, excessAmount: 0 };
  });
  (activeBillsForPo || []).forEach(function(b) {
    if (!b || !Array.isArray(b.lines) || b.lines.length === 0) return;
    b.lines.forEach(function(bl) {
      if (!bl || !bl.poLineId || !stats[bl.poLineId]) return;
      var lineBilledQ = Number(bl.billedQty !== undefined ? bl.billedQty : bl.qty) || 0;
      var lineRecQ = (bl.receivedQty !== undefined && bl.receivedQty !== null && bl.receivedQty !== '' && isFinite(Number(bl.receivedQty)))
        ? Number(bl.receivedQty)
        : lineBilledQ;
      stats[bl.poLineId].billedQty = purchaseRound2_(stats[bl.poLineId].billedQty + lineBilledQ);
      stats[bl.poLineId].receivedQty = purchaseRound2_(stats[bl.poLineId].receivedQty + lineRecQ);
      stats[bl.poLineId].billedAmount = purchaseRound2_(stats[bl.poLineId].billedAmount + (Number(bl.billedAmount || bl.taxableAmount || bl.baseAmount) || 0));
      stats[bl.poLineId].excessQty = purchaseRound2_(stats[bl.poLineId].excessQty + Math.max(0, Number(bl.excessQty) || 0));
      stats[bl.poLineId].excessAmount = purchaseRound2_(stats[bl.poLineId].excessAmount + Math.max(0, Number(bl.excessAmount) || 0));
    });
  });
  return stats;
}

function reconcileBillLinesAgainstKtplPo_(ktplPo, rawPayloadLines, activeBillsForPo) {
  var priorStats = getPoLineBilledStatsMap_(ktplPo, activeBillsForPo);
  var runningStats = {};
  Object.keys(priorStats).forEach(function(k) {
    runningStats[k] = {
      billedQty: priorStats[k].billedQty,
      receivedQty: priorStats[k].receivedQty,
      billedAmount: priorStats[k].billedAmount,
      excessQty: priorStats[k].excessQty,
      excessAmount: priorStats[k].excessAmount
    };
  });
  var poLineById = {};
  (ktplPo.lines || []).forEach(function(l) { poLineById[l.poLineId] = l; });

  var resultLines = [];
  var totalBilledQty = 0;
  var totalBilledBase = 0;
  var totalExcessQty = 0;
  var totalExcessAmount = 0;
  var excessByUom = {};
  var excessUomsSeen = [];
  var mismatches = [];
  var qtyExceededList = [];
  var nonExcessMismatches = [];

  if (!Array.isArray(rawPayloadLines) || rawPayloadLines.length === 0) {
    return {
      ok: true,
      lines: [],
      totalBilledQty: 0,
      totalBilledBase: 0,
      totalExcessQty: 0,
      excessUom: '',
      excessQtySummary: '',
      totalExcessAmount: 0,
      hasQtyExceeded: false,
      qtyExceededSummary: '',
      hasRateOrNonExcessMismatch: false,
      rateOrNonExcessMismatchSummary: '',
      hasMismatch: false,
      mismatchSummary: ''
    };
  }

  for (var i = 0; i < rawPayloadLines.length; i++) {
    var rl = rawPayloadLines[i] || {};
    var poLineId = purchaseTrim_(rl.poLineId);
    var poLine = poLineId ? poLineById[poLineId] : null;
    if (poLineId && !poLine) {
      return {
        ok: false,
        error: errorResponse_('INVALID_PO_LINE', 'PO Line "' + poLineId + '" does not belong to Purchase Order "' + ktplPo.poNumber + '".')
      };
    }

    var bQty = Number(rl.billedQty !== undefined ? rl.billedQty : rl.qty);
    if (!isFinite(bQty) || bQty <= 0) {
      return {
        ok: false,
        error: errorResponse_('INVALID_INPUT', 'Billed quantity on line ' + (i + 1) + ' must be greater than 0.')
      };
    }
    var hasSeparateRec = (rl.receivedQty !== undefined && rl.receivedQty !== null && String(rl.receivedQty).trim() !== '' && isFinite(Number(rl.receivedQty)));
    var rQty = hasSeparateRec ? purchaseRound2_(Math.max(0, Number(rl.receivedQty))) : purchaseRound2_(bQty);
    var effLineQty = purchaseRound2_(Math.max(bQty, rQty));

    var bRate = (rl.billedUnitPrice !== undefined && rl.billedUnitPrice !== '' && rl.billedUnitPrice !== null)
      ? Number(rl.billedUnitPrice)
      : (rl.unitRate !== undefined && rl.unitRate !== '' && rl.unitRate !== null ? Number(rl.unitRate) : (poLine ? poLine.unitPrice : 0));
    if (!isFinite(bRate) || bRate < 0) {
      return {
        ok: false,
        error: errorResponse_('INVALID_INPUT', 'Billed unit price on line ' + (i + 1) + ' must be non-negative.')
      };
    }
    var bAmt = (rl.billedAmount !== undefined && rl.billedAmount !== '' && rl.billedAmount !== null)
      ? purchaseRound2_(Number(rl.billedAmount))
      : purchaseRound2_(bQty * bRate);

    var lineExcessQty = 0;
    var lineExcessAmount = 0;
    var lineUom = poLine ? (purchaseTrim_(poLine.uom) || "No's") : (purchaseTrim_(rl.uom) || "No's");

    if (poLine) {
      var prev = runningStats[poLine.poLineId] || { billedQty: 0, receivedQty: 0, billedAmount: 0, excessQty: 0, excessAmount: 0 };
      var prevCumQty = purchaseRound2_(Math.max(Number(prev.billedQty) || 0, Number(prev.receivedQty) || 0));
      var remQty = Math.max(0, purchaseRound2_(poLine.poQty - prevCumQty));
      var remAmt = Math.max(0, purchaseRound2_(poLine.lineAmount - prev.billedAmount));
      var priorCumExcess = purchaseRound2_(Math.max(0, prevCumQty - poLine.poQty));
      var newCumQty = purchaseRound2_(prevCumQty + effLineQty);
      var newCumExcess = purchaseRound2_(Math.max(0, newCumQty - poLine.poQty));
      lineExcessQty = purchaseRound2_(Math.max(0, newCumExcess - priorCumExcess));
      var excessRate = bRate > 0 ? bRate : (Number(poLine.unitPrice) || 0);
      lineExcessAmount = purchaseRound2_(lineExcessQty * excessRate);

      runningStats[poLine.poLineId] = {
        billedQty: purchaseRound2_((prev.billedQty || 0) + bQty),
        receivedQty: purchaseRound2_((prev.receivedQty || 0) + rQty),
        billedAmount: purchaseRound2_((prev.billedAmount || 0) + bAmt),
        excessQty: purchaseRound2_((prev.excessQty || 0) + lineExcessQty),
        excessAmount: purchaseRound2_((prev.excessAmount || 0) + lineExcessAmount)
      };

      if (lineExcessQty > 0.001 || effLineQty > remQty + 0.001) {
        var lineLabel = poLine.description || poLine.mouldNo || poLine.poLineId;
        var qMsg = 'PO limit is ' + formatPurchaseQtyNum_(poLine.poQty) + ' ' + lineUom + ' (' + lineLabel + '): ' +
          formatPurchaseQtyNum_(prevCumQty) + ' already used, and ' + formatPurchaseQtyNum_(effLineQty) + ' crosses the remaining limit (' +
          formatPurchaseQtyNum_(remQty) + ') by ' + formatPurchaseQtyNum_(lineExcessQty) + ' ' + lineUom;
        mismatches.push(qMsg);
        qtyExceededList.push(qMsg);
      }
      var nonExcessAmt = purchaseRound2_(Math.max(0, bAmt - lineExcessAmount));
      if (nonExcessAmt > remAmt + 0.01) {
        var aMsg = poLine.mouldNo + ' amount ' + nonExcessAmt + ' exceeds remaining ' + remAmt;
        mismatches.push(aMsg);
        nonExcessMismatches.push(aMsg);
      }
      if (Math.abs(bRate - poLine.unitPrice) > 0.01) {
        var rMsg = poLine.mouldNo + ' rate ' + bRate + ' differs from PO rate ' + poLine.unitPrice;
        mismatches.push(rMsg);
        nonExcessMismatches.push(rMsg);
      }
    }

    totalBilledQty = purchaseRound2_(totalBilledQty + bQty);
    totalBilledBase = purchaseRound2_(totalBilledBase + bAmt);
    if (lineExcessQty > 0.0001) {
      totalExcessQty = purchaseRound2_(totalExcessQty + lineExcessQty);
      totalExcessAmount = purchaseRound2_(totalExcessAmount + lineExcessAmount);
      excessByUom[lineUom] = purchaseRound2_((excessByUom[lineUom] || 0) + lineExcessQty);
      if (lineUom && excessUomsSeen.indexOf(lineUom) === -1) excessUomsSeen.push(lineUom);
    }

    resultLines.push({
      lineId: purchaseTrim_(rl.lineId) || ('BL-' + (i + 1)),
      lineNo: i + 1,
      poLineId: poLine ? poLine.poLineId : '',
      bomStableKey: poLine ? (poLine.bomStableKey || '') : purchaseTrim_(rl.bomStableKey),
      bomSection: poLine ? (poLine.bomSection || '') : purchaseTrim_(rl.bomSection),
      prId: poLine ? (poLine.prId || ktplPo.prId || '') : purchaseTrim_(rl.prId || ktplPo.prId),
      mouldNo: poLine ? poLine.mouldNo : purchaseTrim_(rl.mouldNo),
      description: poLine ? poLine.description : purchaseTrim_(rl.description),
      uom: lineUom,
      poQty: poLine ? poLine.poQty : 0,
      poUnitPrice: poLine ? poLine.unitPrice : 0,
      poLineAmount: poLine ? poLine.lineAmount : 0,
      qty: purchaseRound2_(bQty),
      billedQty: purchaseRound2_(bQty),
      receivedQty: rQty,
      excessQty: lineExcessQty,
      excessAmount: lineExcessAmount,
      unitRate: purchaseRound2_(bRate),
      billedUnitPrice: purchaseRound2_(bRate),
      taxableAmount: bAmt,
      billedAmount: bAmt
    });
  }

  var excessQtySummary = buildExcessQtySummary_(excessByUom);
  var excessUom = excessUomsSeen.length === 1 ? excessUomsSeen[0] : (excessUomsSeen.length > 1 ? 'MULTI' : '');

  return {
    ok: true,
    lines: resultLines,
    totalBilledQty: totalBilledQty,
    totalBilledBase: totalBilledBase,
    totalExcessQty: totalExcessQty,
    excessUom: excessUom,
    excessQtySummary: excessQtySummary,
    totalExcessAmount: totalExcessAmount,
    hasQtyExceeded: qtyExceededList.length > 0,
    qtyExceededSummary: qtyExceededList.join('; '),
    hasRateOrNonExcessMismatch: nonExcessMismatches.length > 0,
    rateOrNonExcessMismatchSummary: nonExcessMismatches.join('; '),
    hasMismatch: mismatches.length > 0,
    mismatchSummary: mismatches.join('; ')
  };
}

function syncPurchaseOrderBillingTotals_(poIdOrRef, allBills) {
  var key = purchaseTrim_(poIdOrRef);
  if (!key) return { ok: true, skipped: true };
  var orders = loadAllPurchaseOrders_();
  var targetIdx = -1;
  var normKey = normalizePurchaseMatchKey_(key);
  for (var i = 0; i < orders.length; i++) {
    if (orders[i] && (orders[i].poId === key || (orders[i].poNumber && normalizePurchaseMatchKey_(orders[i].poNumber) === normKey))) {
      targetIdx = i;
      break;
    }
  }
  if (targetIdx === -1) return { ok: true, skipped: true };

  var po = JSON.parse(JSON.stringify(orders[targetIdx]));
  var bills = Array.isArray(allBills) ? allBills : loadAllPurchaseBills_();
  var linkedActive = bills.filter(function(b) {
    return b && isBillActiveForTotals_(b) && isBillLinkedToKtplPo_(b, po);
  });

  // Keep original PO line poQty, unitPrice, and lineAmount untouched; sync billed/excess tracking counters only.
  var lineStats = getPoLineBilledStatsMap_(po, linkedActive);
  var totalBilledQty = 0;
  var totalExcessQty = 0;
  var totalExcessAmount = 0;
  (po.lines || []).forEach(function(l) {
    var st = lineStats[l.poLineId] || { billedQty: 0, billedAmount: 0, excessQty: 0, excessAmount: 0 };
    l.billedQty = st.billedQty;
    l.remainingQty = Math.max(0, purchaseRound2_(l.poQty - l.billedQty));
    l.billedAmount = st.billedAmount;
    l.remainingAmount = Math.max(0, purchaseRound2_(l.lineAmount - l.billedAmount));
    l.excessQty = st.excessQty || 0;
    l.excessAmount = st.excessAmount || 0;
    totalBilledQty = purchaseRound2_(totalBilledQty + l.billedQty);
    totalExcessQty = purchaseRound2_(totalExcessQty + l.excessQty);
    totalExcessAmount = purchaseRound2_(totalExcessAmount + l.excessAmount);
  });

  // For bills created without explicit poLineId breakdown on single-line POs, allocate qty proportionally
  if (totalBilledQty === 0 && linkedActive.length > 0 && po.lines && po.lines.length === 1) {
    var sumBaseSingle = purchaseRound2_(linkedActive.reduce(function(a, b) { return a + (Number(b.baseAmount) || 0); }, 0));
    var l0 = po.lines[0];
    if (l0.unitPrice > 0) {
      var impliedQty = Math.min(l0.poQty, purchaseRound2_(sumBaseSingle / l0.unitPrice));
      l0.billedQty = impliedQty;
      l0.remainingQty = Math.max(0, purchaseRound2_(l0.poQty - impliedQty));
      l0.billedAmount = sumBaseSingle;
      l0.remainingAmount = Math.max(0, purchaseRound2_(l0.lineAmount - sumBaseSingle));
      totalBilledQty = impliedQty;
    }
  }

  var sumBaseAmt = purchaseRound2_(linkedActive.reduce(function(a, b) { return a + (Number(b.baseAmount) || 0); }, 0));
  var sumAcceptedExcessAmt = purchaseRound2_(linkedActive.reduce(function(a, b) {
    return a + ((Number(b.excessQty) > 0 && purchaseTrim_(b.excessQtyRemarks)) ? (Number(b.excessAmount) || 0) : 0);
  }, 0));
  po.totalBilledAmount = sumBaseAmt;
  po.remainingPoAmount = Math.max(0, purchaseRound2_(po.totalPoValue - sumBaseAmt));
  po.totalBilledQty = totalBilledQty;
  po.remainingPoQty = Math.max(0, purchaseRound2_(po.totalPoQty - totalBilledQty));
  po.acceptedExcessQtyTotal = totalExcessQty;
  po.acceptedExcessAmountTotal = Math.max(totalExcessAmount, sumAcceptedExcessAmt);
  po.linkedBillIds = linkedActive.map(function(b) { return b.billId; });
  po.billCount = linkedActive.length;
  var allLinesZeroRem = (po.lines && po.lines.length > 0)
    ? po.lines.every(function(l) { return (Number(l.remainingQty) || 0) <= 0.0001; })
    : true;
  var isFullyBilled = linkedActive.length > 0 && po.totalPoQty > 0 && po.remainingPoQty <= 0.0001 && allLinesZeroRem;
  if (isFullyBilled && (po.status === 'ISSUED' || po.status === 'APPROVED')) {
    po.priorPreCloseStatus = po.status;
    po.status = 'CLOSED';
    po.closedAt = po.closedAt || purchaseNowIso_();
  } else if (!isFullyBilled && po.status === 'CLOSED') {
    po.status = (po.priorPreCloseStatus === 'APPROVED' ? 'APPROVED' : 'ISSUED');
    po.closedAt = '';
  }
  po.updatedAt = purchaseNowIso_();

  return persistPurchaseOrderWithLines_(po, orders);
}

// ─── Cross-Workbook Sync & Persistent Recovery Handling ─────────────────────

function syncPrOrderedStatusForPo_(po, userProfile, timestampIso) {
  if (!po) return { ok: true, skipped: true };
  var prIdsList = (Array.isArray(po.prIds) && po.prIds.length > 0) ? po.prIds.slice() : [];
  if (po.prId) {
    String(po.prId).split(/[,/]+/).map(purchaseTrim_).filter(Boolean).forEach(function(idTok) {
      if (prIdsList.indexOf(idTok) === -1) prIdsList.push(idTok);
    });
  }
  if (prIdsList.length === 0) return { ok: true, skipped: true };

  var allPrs = loadAllPurchaseRequests_();
  var syncedCount = 0;
  for (var idx = 0; idx < prIdsList.length; idx++) {
    var targetPrId = prIdsList[idx];
    for (var pri = 0; pri < allPrs.length; pri++) {
      if (allPrs[pri] && allPrs[pri].prId === targetPrId) {
        if (allPrs[pri].status === 'Ordered' && allPrs[pri].linkedPoRef === po.poNumber) {
          break;
        }
        if (allPrs[pri].status === 'Approved' || allPrs[pri].status === 'Ordered') {
          var modPr = JSON.parse(JSON.stringify(allPrs[pri]));
          modPr.status = 'Ordered';
          modPr.linkedPoRef = po.poNumber;
          modPr.poCommittedAmount = po.finalPayableAmount || po.totalPoValue;
          modPr.poDate = po.poDate;
          modPr.poSupplier = po.supplierName;
          modPr.updatedBy = (userProfile && userProfile.email) || po.issuedBy || '';
          modPr.updatedAt = timestampIso || purchaseNowIso_();
          var prRes = persistPurchaseRequest_(modPr, allPrs);
          if (prRes && !prRes.ok) {
            return { ok: false, error: (prRes.error && prRes.error.message) || ('Failed to persist Ordered status to PR ' + targetPrId + '.') };
          }
          allPrs = loadAllPurchaseRequests_();
          syncedCount++;
        }
        break;
      }
    }
  }
  return syncedCount > 0 ? { ok: true, syncedCount: syncedCount } : { ok: true, skipped: true };
}

function revertPrOrderedStatusOnPoCancel_(po, userProfile, timestampIso) {
  if (!po) return { ok: true, skipped: true };
  var prIdsList = (Array.isArray(po.prIds) && po.prIds.length > 0) ? po.prIds.slice() : [];
  if (po.prId) {
    String(po.prId).split(/[,/]+/).map(purchaseTrim_).filter(Boolean).forEach(function(idTok) {
      if (prIdsList.indexOf(idTok) === -1) prIdsList.push(idTok);
    });
  }
  if (prIdsList.length === 0) return { ok: true, skipped: true };

  var allOrders = loadAllPurchaseOrders_();
  var allPrs = loadAllPurchaseRequests_();
  var revertedCount = 0;
  for (var idx = 0; idx < prIdsList.length; idx++) {
    var targetPrId = prIdsList[idx];
    var otherActiveOnPr = allOrders.some(function(o) {
      if (!o || o.poId === po.poId || o.status !== 'ISSUED') return false;
      var oPrs = (Array.isArray(o.prIds) && o.prIds.length > 0) ? o.prIds : (o.prId ? String(o.prId).split(/[,/]+/).map(purchaseTrim_) : []);
      return oPrs.indexOf(targetPrId) !== -1;
    });
    if (otherActiveOnPr) continue;

    for (var pri = 0; pri < allPrs.length; pri++) {
      if (allPrs[pri] && allPrs[pri].prId === targetPrId && allPrs[pri].status === 'Ordered' &&
          (!allPrs[pri].linkedPoRef || allPrs[pri].linkedPoRef === po.poNumber)) {
        var modPr = JSON.parse(JSON.stringify(allPrs[pri]));
        modPr.status = 'Approved';
        modPr.linkedPoRef = '';
        modPr.poCommittedAmount = 0;
        modPr.poDate = '';
        modPr.poSupplier = '';
        modPr.updatedBy = (userProfile && userProfile.email) || po.cancelledBy || '';
        modPr.updatedAt = timestampIso || purchaseNowIso_();
        var prRes = persistPurchaseRequest_(modPr, allPrs);
        if (prRes && !prRes.ok) {
          return { ok: false, error: (prRes.error && prRes.error.message) || ('Failed to revert PR status on PO cancel for ' + targetPrId + '.') };
        }
        allPrs = loadAllPurchaseRequests_();
        revertedCount++;
        break;
      }
    }
  }
  return revertedCount > 0 ? { ok: true, revertedCount: revertedCount } : { ok: true, skipped: true };
}

function loadPurchaseSyncRecoveryQueue_() {
  if (typeof getPurchaseJsonArrayProp_ === 'function') {
    return getPurchaseJsonArrayProp_(PROP_KEYS.PURCHASE_SYNC_RECOVERY_QUEUE);
  }
  return [];
}

function savePurchaseSyncRecoveryQueue_(queue) {
  var trimmed = Array.isArray(queue) ? queue.slice(-50) : [];
  if (typeof savePurchaseJsonProp_ === 'function') {
    return savePurchaseJsonProp_(PROP_KEYS.PURCHASE_SYNC_RECOVERY_QUEUE, trimmed);
  }
  return { ok: false, message: 'savePurchaseJsonProp_ unavailable.' };
}

function executeCrossWorkbookSyncWithRecovery_(userProfile, syncType, targetEntityId, secondaryRef, syncFn, payloadObj) {
  var errMsg = '';
  try {
    var res = syncFn();
    if (res === undefined || res === null || res === true || (typeof res === 'object' && res.ok !== false)) {
      return { ok: true };
    }
    errMsg = (res.error && res.error.message) || res.error || res.message || 'Downstream workbook sync failed.';
  } catch (eSync) {
    Logger.log('PurchaseOrders: executeCrossWorkbookSyncWithRecovery error [' + syncType + ']: ' + ((eSync && eSync.message) ? eSync.message : eSync));
    errMsg = 'Downstream workbook sync deferred due to transient workbook error.';
  }

  var nowIso = purchaseNowIso_();
  var queue = loadPurchaseSyncRecoveryQueue_();
  var existingIdx = -1;
  for (var qi = 0; qi < queue.length; qi++) {
    if (queue[qi] && queue[qi].syncType === syncType && queue[qi].targetEntityId === targetEntityId &&
        queue[qi].status === 'PENDING_RECOVERY') {
      existingIdx = qi;
      break;
    }
  }
  var task;
  if (existingIdx !== -1) {
    task = queue[existingIdx];
    task.secondaryRef = secondaryRef || task.secondaryRef;
    task.payload = payloadObj || task.payload || {};
    task.lastError = errMsg;
    task.updatedAt = nowIso;
  } else {
    task = {
      syncId: purchaseGenId_('SYNC'),
      syncType: syncType,
      targetEntityId: purchaseTrim_(targetEntityId),
      secondaryRef: purchaseTrim_(secondaryRef),
      payload: payloadObj || {},
      attempts: 1,
      maxAttempts: 5,
      status: 'PENDING_RECOVERY',
      lastError: errMsg,
      actorEmail: purchaseTrim_(userProfile && userProfile.email),
      createdAt: nowIso,
      updatedAt: nowIso
    };
    queue.push(task);
  }
  savePurchaseSyncRecoveryQueue_(queue);

  if (typeof appendPurchaseAuditEvent_ === 'function') {
    appendPurchaseAuditEvent_(userProfile, 'SYNC_RECOVERY', task.syncId, 'CROSS_WORKBOOK_SYNC_RECOVERY_QUEUED',
      'SYNC_ATTEMPTED', 'PENDING_RECOVERY', 0, [syncType, targetEntityId, secondaryRef].filter(Boolean).join(','), errMsg);
  }
  if (typeof recordSecurityEvent_ === 'function') {
    recordSecurityEvent_({
      category: 'INTEGRITY',
      eventType: 'CROSS_WORKBOOK_SYNC_RECOVERY_QUEUED',
      severity: 'HIGH',
      outcome: 'DEFERRED',
      actor: purchaseTrim_(userProfile && userProfile.email),
      actorRole: purchaseTrim_(userProfile && userProfile.role),
      targetEntity: syncType,
      resourceId: targetEntityId,
      summary: 'Downstream workbook sync failed and was queued for recovery (' + errMsg + ').'
    });
  }
  return { ok: false, queued: true, syncId: task.syncId, error: errMsg };
}

function reconcilePendingCrossWorkbookSyncs_(userProfile) {
  var authErr = enforcePurchaseOrdersAccess_(userProfile);
  if (authErr && typeof enforcePurchaseFinanceAccess_ === 'function') {
    authErr = enforcePurchaseFinanceAccess_(userProfile);
  }
  if (authErr) return authErr;

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Cross-workbook recovery lock busy. Please retry.');
  }
  try {
    var queue = loadPurchaseSyncRecoveryQueue_();
    var processed = 0;
    var recovered = 0;
    var failedRemaining = 0;
    var nowIso = purchaseNowIso_();
    var nextQueue = [];

    for (var qi = 0; qi < queue.length; qi++) {
      var task = queue[qi];
      if (!task || (task.status !== 'PENDING_RECOVERY' && task.status !== 'FAILED_MANUAL_INTERVENTION')) {
        continue;
      }
      processed++;
      var replayErr = '';
      var replayOk = false;
      try {
        var rRes = null;
        if (task.syncType === 'SYNC_PR_ORDERED') {
          var poMatch = loadAllPurchaseOrders_().filter(function(o) { return o && o.poId === (task.payload && task.payload.poId); })[0];
          rRes = poMatch ? syncPrOrderedStatusForPo_(poMatch, userProfile, nowIso) : { ok: true, skipped: true };
        } else if (task.syncType === 'SYNC_PR_REVERT_APPROVED') {
          var poRevMatch = loadAllPurchaseOrders_().filter(function(o) { return o && o.poId === (task.payload && task.payload.poId); })[0] || task.payload;
          rRes = revertPrOrderedStatusOnPoCancel_(poRevMatch, userProfile, nowIso);
        } else if (task.syncType === 'SYNC_PR_TOTALS' && typeof syncLinkedPrTotals_ === 'function') {
          rRes = syncLinkedPrTotals_(task.targetEntityId, loadAllPurchaseBills_(), loadAllPurchaseRequests_(), userProfile);
        } else if (task.syncType === 'SYNC_PO_BILLING_TOTALS') {
          rRes = syncPurchaseOrderBillingTotals_(task.targetEntityId, loadAllPurchaseBills_());
        } else {
          rRes = { ok: false, error: 'Unsupported syncType: ' + task.syncType };
        }
        replayOk = (rRes === undefined || rRes === null || rRes === true || (typeof rRes === 'object' && rRes.ok !== false));
        if (!replayOk) {
          replayErr = (rRes && rRes.error && rRes.error.message) || (rRes && rRes.error) || 'Recovery replay returned failure.';
        }
      } catch (eReplay) {
        replayOk = false;
        replayErr = (eReplay && eReplay.message) ? eReplay.message : String(eReplay);
      }

      if (replayOk) {
        recovered++;
        appendPurchaseAuditEvent_(userProfile, 'SYNC_RECOVERY', task.syncId, 'CROSS_WORKBOOK_SYNC_RECOVERED',
          task.status, 'RESOLVED', 0, [task.syncType, task.targetEntityId].join(','),
          'Recovered downstream sync on attempt ' + ((task.attempts || 1) + 1));
      } else {
        task.attempts = (Number(task.attempts) || 1) + 1;
        task.status = task.attempts >= (task.maxAttempts || 5) ? 'FAILED_MANUAL_INTERVENTION' : 'PENDING_RECOVERY';
        task.lastError = replayErr;
        task.updatedAt = nowIso;
        nextQueue.push(task);
        failedRemaining++;
      }
    }

    savePurchaseSyncRecoveryQueue_(nextQueue);
    return {
      ok: failedRemaining === 0,
      data: {
        processed: processed,
        recovered: recovered,
        failedRemaining: failedRemaining,
        pendingQueue: nextQueue
      },
      message: 'Reconciled ' + processed + ' queued cross-workbook sync(s): ' + recovered + ' recovered, ' + failedRemaining + ' remaining.'
    };
  } finally {
    lock.releaseLock();
  }
}

function getPoVerificationRecordForUser_(userProfile, poRef) {
  var authErr = enforcePurchaseOrdersAccess_(userProfile);
  if (authErr) return authErr;

  var cleanRef = purchaseTrim_(poRef);
  if (cleanRef.toUpperCase().indexOf('KTPL-PO-GSN:') === 0) {
    cleanRef = purchaseTrim_(cleanRef.slice('KTPL-PO-GSN:'.length));
  } else if (cleanRef.toUpperCase().indexOf('KTPL-PO-VERIFY:') === 0) {
    cleanRef = purchaseTrim_(cleanRef.slice('KTPL-PO-VERIFY:'.length));
  }
  if (!cleanRef) {
    return errorResponse_('INVALID_INPUT', 'A valid PO GSN or PO Number is required for verification.');
  }
  if (!/^[A-Za-z0-9/_-]{3,80}$/.test(cleanRef)) {
    return errorResponse_('INVALID_INPUT', 'Invalid PO/GSN reference format "' + cleanRef + '". Allowed characters: letters, digits, -, _, /.');
  }

  var refUpper = cleanRef.toUpperCase();
  var orders = loadAllPurchaseOrders_();
  var gsnMatches = [];
  var poMatches = [];
  for (var i = 0; i < orders.length; i++) {
    var o = orders[i];
    if (!o) continue;
    if (String(o.gsn || '').trim().toUpperCase() === refUpper) {
      gsnMatches.push(o);
    } else if (String(o.poId || '').trim().toUpperCase() === refUpper ||
               String(o.poNumber || '').trim().toUpperCase() === refUpper) {
      poMatches.push(o);
    }
  }
  if (gsnMatches.length > 1) {
    return errorResponse_('DUPLICATE_GSN_DETECTED', 'Multiple PO records share GSN "' + cleanRef + '". Contact Finance/Admin to reconcile before trusting this PO.');
  }
  var matched = gsnMatches.length === 1 ? gsnMatches[0] : (poMatches.length > 0 ? poMatches[0] : null);
  if (!matched) {
    return errorResponse_('NOT_FOUND', 'No KTPL Purchase Order record was found for GSN or PO reference "' + cleanRef + '".');
  }

  var cleanGstin = purchaseTrim_(matched.supplierGstin).toUpperCase();
  var hasGstin = Boolean(cleanGstin);
  var gstinFormatValid = hasGstin && isValidIndianGstinFormat_(cleanGstin);
  var isCancelled = matched.status === 'CANCELLED';
  var isSuperseded = Boolean(matched.status === 'SUPERSEDED' || matched.supersededByPoId || matched.supersededByPoNumber);
  var internalResult = isSuperseded ? 'Superseded' : (isCancelled ? 'Cancelled' : ((matched.status === 'ISSUED' || matched.status === 'APPROVED' || matched.status === 'CLOSED') ? 'Valid' : 'Pending Approval'));

  return {
    ok: true,
    data: {
      gsn: matched.gsn || '',
      verificationToken: matched.verificationToken || '',
      verificationResult: internalResult,
      supersededByPoNumber: matched.supersededByPoNumber || '',
      supersededByGsn: matched.supersededByGsn || '',
      poId: matched.poId,
      poNumber: matched.poNumber,
      poDate: matched.poDate,
      status: matched.status,
      isCancelled: isCancelled,
      cancelReason: matched.cancelReason || '',
      cancelledAt: matched.cancelledAt || '',
      cancelledBy: matched.cancelledBy || '',
      verificationBanner: isCancelled
        ? ('CANCELLED PO — Cancelled on ' + ((matched.cancelledAt || '').slice(0, 10) || 'record') + (matched.cancelReason ? (' (' + matched.cancelReason + ')') : '') + '. Do not fulfill or bill.')
        : ('Verified against KTPL Portal PO & GSN records (' + matched.status + ').'),
      revisionNo: Number(matched.revisionNo) || 0,
      buyerDepartment: matched.buyerDepartment,
      mouldNumbersSummary: matched.mouldNumbersSummary || '',
      supplierName: matched.supplierName,
      supplierLegalName: matched.supplierLegalName || matched.supplierName,
      supplierGstin: cleanGstin,
      hasGstin: hasGstin,
      gstinFormatValid: gstinFormatValid,
      gstinDisclaimer: 'PO GSN & record verified against internal KTPL portal records only; supplier GSTIN is not verified against government GST portal.',
      subtotalAmount: matched.subtotalAmount || 0,
      additionalCharges: matched.additionalCharges || 0,
      taxNote: matched.taxNote || 'Extra at Actuals',
      finalPayableAmount: matched.finalPayableAmount || matched.totalPoValue || 0,
      totalPoValue: matched.totalPoValue || 0,
      amountInWords: matched.amountInWords || '',
      lineCount: matched.lineCount || (matched.lines ? matched.lines.length : 0),
      totalPoQty: matched.totalPoQty || 0,
      preparedName: matched.preparedName || '',
      preparedAt: matched.preparedAt || '',
      financeCheckedName: matched.financeCheckedName || '',
      financeCheckedAt: matched.financeCheckedAt || '',
      plantHeadApprovedName: matched.plantHeadApprovedName || '',
      plantHeadApprovedAt: matched.plantHeadApprovedAt || '',
      directorAuthorizedName: matched.directorAuthorizedName || '',
      directorAuthorizedAt: matched.directorAuthorizedAt || '',
      issuedAt: matched.issuedAt || ''
    }
  };
}

function computePoTokenDigest_(tokenStr) {
  var clean = purchaseTrim_(tokenStr);
  if (!clean || typeof computeSha256Hex_ !== 'function') return '';
  return computeSha256Hex_(clean);
}

function matchPoVerificationToken_(matchedPo, cleanVt) {
  var storedVt = purchaseTrim_(matchedPo && matchedPo.verificationToken);
  if (storedVt && constantTimeEqualStrings_(cleanVt, storedVt)) {
    return { matched: true, tokenType: 'CURRENT', boundRev: null };
  }
  var amHist = (matchedPo && Array.isArray(matchedPo.amendmentHistory)) ? matchedPo.amendmentHistory : [];
  var candidateHash = computePoTokenDigest_(cleanVt);
  if (candidateHash) {
    for (var ai = amHist.length - 1; ai >= 0; ai--) {
      var entry = amHist[ai];
      if (entry && entry.previousTokenHash && constantTimeEqualStrings_(candidateHash, String(entry.previousTokenHash))) {
        return { matched: true, tokenType: 'SUPERSEDED_REVISION', boundRev: Math.max(0, Number(entry.revisionNo) || 0) };
      }
    }
  }
  return { matched: false, tokenType: 'NONE', boundRev: null };
}

function checkPublicPoVerifyRateLimit_(refKey) {
  var WINDOW_SEC = 60;
  var MAX_GLOBAL_PER_MIN = 120;
  var MAX_PER_REF_PER_MIN = 15;
  var cache = null;
  try {
    cache = (typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function')
      ? CacheService.getScriptCache()
      : null;
  } catch (eCache) {
    cache = null;
  }
  if (!cache || typeof cache.get !== 'function' || typeof cache.put !== 'function') {
    Logger.log('PurchaseOrders: Public QR rate-limit CacheService unavailable; failing closed.');
    return { allowed: false, code: 'RATE_LIMIT_UNAVAILABLE' };
  }

  if (typeof computeSha256Hex_ !== 'function') {
    Logger.log('PurchaseOrders: Public QR rate-limit hash helper unavailable; failing closed.');
    return { allowed: false, code: 'RATE_LIMIT_UNAVAILABLE' };
  }

  if (typeof LockService === 'undefined' || !LockService || typeof LockService.getScriptLock !== 'function') {
    Logger.log('PurchaseOrders: Public QR rate-limit LockService unavailable; failing closed.');
    return { allowed: false, code: 'RATE_LIMIT_UNAVAILABLE' };
  }

  var lock = null;
  try {
    lock = LockService.getScriptLock();
  } catch (eLockObj) {
    Logger.log('PurchaseOrders: Failed to obtain ScriptLock for public QR rate limiting.');
    return { allowed: false, code: 'RATE_LIMIT_UNAVAILABLE' };
  }
  if (!lock || typeof lock.tryLock !== 'function') {
    Logger.log('PurchaseOrders: Invalid ScriptLock for public QR rate limiting.');
    return { allowed: false, code: 'RATE_LIMIT_UNAVAILABLE' };
  }
  var acquired = false;
  try {
    acquired = Boolean(lock.tryLock(3000));
  } catch (eTryLock) {
    Logger.log('PurchaseOrders: Public QR rate-limit lock check failed.');
    return { allowed: false, code: 'RATE_LIMIT_UNAVAILABLE' };
  }
  if (!acquired) {
    return { allowed: false, code: 'RATE_LIMITED' };
  }
  try {
    var bumpKey = function(key, maxLimit) {
      var raw = cache.get(key);
      var count = raw ? parseInt(raw, 10) : 0;
      if (!isFinite(count) || count < 0) count = 0;
      if (count >= maxLimit) return { ok: true, hit: true };
      cache.put(key, String(count + 1), WINDOW_SEC);
      return { ok: true, hit: false };
    };
    var gRes = bumpKey('pub_po_rl_global_v1', MAX_GLOBAL_PER_MIN);
    if (gRes.hit) return { allowed: false, code: 'RATE_LIMITED' };
    var refHash = computeSha256Hex_(String(refKey || 'MISSING').toUpperCase()).slice(0, 24);
    var rRes = bumpKey('pub_po_rl_ref_' + refHash, MAX_PER_REF_PER_MIN);
    if (rRes.hit) return { allowed: false, code: 'RATE_LIMITED' };
    return { allowed: true };
  } catch (eRlStorage) {
    Logger.log('PurchaseOrders: Public QR rate-limit cache operation failed; failing closed.');
    return { allowed: false, code: 'RATE_LIMIT_UNAVAILABLE' };
  } finally {
    try { lock.releaseLock(); } catch (eRelRl) {}
  }
}

function buildPublicPoInvalidResponse_() {
  return {
    ok: true,
    data: {
      verificationResult: 'Invalid',
      verified: false,
      gsn: '',
      poNumber: '',
      supplierName: '',
      supplierGstin: '',
      poDate: '',
      deliveryDestination: '',
      currentStatus: 'INVALID_OR_NOT_FOUND',
      revisionNo: 0,
      isCurrentValidRevision: false,
      revisionLabel: '',
      isAmended: false,
      items: [],
      supersededByPoNumber: '',
      supersededByGsn: '',
      message: 'Record not found or invalid verification link. Confirm the printed GSN and QR code directly with KTPL Purchase Desk.',
      disclaimer: 'KTPL Internal PO-Record Verification — confirms only Purchase Order records issued by Karthigeya Toolroom Pvt. Ltd. (KTPL). This check does not verify supplier GSTIN with any government service.'
    }
  };
}

/**
 * Anonymous, single-purpose read-only public QR verification endpoint.
 * Never reveals PO monetary values, line items, GST documents, employee names,
 * internal remarks, or unrelated records. Returns identical response for
 * missing/malformed/tampered references to prevent enumeration.
 */
function emitPublicQrSecurityEvent_(eventType, severity, summary, metaObj) {
  try {
    if (typeof recordSecurityEvent_ !== 'function') return;
    recordSecurityEvent_({
      category: 'PROCUREMENT',
      eventType: eventType || 'PUBLIC_QR_EVENT',
      severity: severity || 'WARN',
      outcome: 'DENIED',
      actor: 'PUBLIC_SECURITY_DESK_QR',
      actorKnown: false,
      actorRole: 'ANONYMOUS_QR',
      targetEntity: 'PURCHASE_ORDER_QR',
      resourceId: (metaObj && metaObj.gsnPrefix) ? String(metaObj.gsnPrefix) : '',
      summary: summary || 'Public PO QR security event.',
      meta: metaObj || {}
    });
  } catch (eAudPub) {}
}

function rotatePoVerificationTokenForUser_(userProfile, payload) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  var poReadErr = enforcePurchaseOrdersAccess_(userProfile);
  if (poReadErr) return poReadErr;

  var canRotate = Boolean(
    userProfile.isAdmin === true ||
    (typeof isPurchaseOrdersEditorRole_ === 'function' && isPurchaseOrdersEditorRole_(userProfile))
  );
  if (!canRotate) {
    if (typeof emitRbacDeniedEvent_ === 'function') {
      emitRbacDeniedEvent_('SCOPE_ACCESS_DENIED', userProfile, 'PO_QR_TOKEN_ROTATE',
        purchaseTrim_(payload && payload.poId),
        'Unauthorized account attempted to revoke/rotate PO QR verification token.', 'HIGH');
    }
    return errorResponse_('FORBIDDEN', 'Only Purchase Desk, Finance Department, or Super Admins can revoke or rotate a PO QR verification token.');
  }

  payload = payload || {};
  var poId = purchaseTrim_(payload.poId);
  var reason = purchaseTrim_(payload.reason || payload.remarks);
  if (!poId) {
    return errorResponse_('INVALID_INPUT', 'Purchase Order ID is required to rotate QR verification token.');
  }
  if (!reason || reason.length < 5) {
    return errorResponse_('REASON_REQUIRED', 'Please enter a brief audit reason (at least 5 characters) before revoking the existing PO QR token.');
  }
  if (typeof validateFreeTextFields_ === 'function') {
    var rotTxtErr = validateFreeTextFields_([[reason, 'Rotation Reason', 240, false]]);
    if (rotTxtErr) return rotTxtErr;
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Another Purchase Order update is in progress. Please retry.');
  }
  try {
    var allOrders = loadAllPurchaseOrders_();
    var target = null;
    for (var i = 0; i < allOrders.length; i++) {
      if (allOrders[i] && allOrders[i].poId === poId) {
        target = allOrders[i];
        break;
      }
    }
    if (!target) {
      return errorResponse_('NOT_FOUND', 'Purchase Order "' + poId + '" was not found.');
    }
    if (target.status === 'CANCELLED' || target.status === 'REJECTED' || target.status === 'SUPERSEDED' || target.supersededByPoId) {
      return errorResponse_('PO_ROTATION_NOT_ALLOWED', 'Cannot rotate QR token for a ' + target.status + ' Purchase Order.');
    }
    if (!target.gsn) {
      return errorResponse_('INVALID_STATE', 'Purchase Order does not have an assigned GSN yet.');
    }

    var newToken = '';
    try {
      for (var attempt = 0; attempt < 4; attempt++) {
        var candidate = allocatePoVerificationToken_(target.poId, target.gsn);
        if (candidate && candidate !== target.verificationToken) {
          newToken = candidate;
          break;
        }
      }
      if (!newToken) throw new Error('Token rotation did not produce a distinct token');
    } catch (eTokRot) {
      return errorResponse_((eTokRot && eTokRot.code) ? eTokRot.code : 'SECURITY_SERVICE_UNAVAILABLE',
        'Secure PO QR token rotation service is unavailable right now.');
    }

    var nowIso = purchaseNowIso_();
    var updatedPo = JSON.parse(JSON.stringify(target));
    updatedPo.verificationToken = newToken;
    updatedPo.updatedBy = userProfile.email;
    updatedPo.updatedAt = nowIso;
    if (Array.isArray(updatedPo.amendmentHistory)) {
      updatedPo.amendmentHistory = updatedPo.amendmentHistory.map(function(ah) {
        if (!ah || typeof ah !== 'object') return ah;
        var copyAh = JSON.parse(JSON.stringify(ah));
        delete copyAh.previousTokenHash;
        return copyAh;
      });
    }
    if (!Array.isArray(updatedPo.approvalHistory)) updatedPo.approvalHistory = [];
    updatedPo.approvalHistory.push({
      historyId: purchaseGenId_('POH'),
      revisionNo: updatedPo.revisionNo || 0,
      poNumberSnapshot: updatedPo.poNumber || updatedPo.poId,
      totalPayableSnapshot: updatedPo.totalPoValue || 0,
      action: 'PO_QR_TOKEN_ROTATED',
      fromStatus: updatedPo.status,
      toStatus: updatedPo.status,
      stage: 'QR_CAPABILITY',
      actorEmail: userProfile.email,
      actorName: userProfile.displayName || userProfile.email,
      actorRole: (typeof resolvePoSignerRoleLabel_ === 'function') ? resolvePoSignerRoleLabel_(userProfile, 'QR_ROTATE') : (userProfile.roleLabel || userProfile.role),
      timestamp: nowIso,
      remarks: 'Previous PO QR token revoked & rotated: ' + reason
    });

    var persistRes = persistPurchaseOrderWithLines_(updatedPo, allOrders);
    if (!persistRes || !persistRes.ok) {
      return (persistRes && persistRes.error) || errorResponse_('PERSISTENCE_FAILED', 'Failed to rotate PO verification token.');
    }
    patchPurchaseOrderVerificationFieldsInSheetOnly_(updatedPo.poId, updatedPo.gsn, newToken);

    if (typeof appendPurchaseAuditEvent_ === 'function') {
      appendPurchaseAuditEvent_(userProfile, 'PO', updatedPo.poId, 'PO_QR_TOKEN_ROTATED',
        updatedPo.status, updatedPo.status, updatedPo.totalPoValue || 0,
        (updatedPo.poNumber || '') + ',' + (updatedPo.gsn || ''),
        'Revoked prior QR token and issued fresh verification token. Reason: ' + reason);
    }
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'PROCUREMENT',
        eventType: 'PO_QR_TOKEN_ROTATED',
        severity: 'HIGH',
        outcome: 'SUCCESS',
        actor: userProfile.email,
        actorKnown: true,
        actorRole: userProfile.role,
        division: userProfile.division || '',
        targetEntity: 'PURCHASE_ORDER_QR',
        resourceId: updatedPo.poId,
        summary: 'Revoked and rotated PO QR verification token for ' + (updatedPo.poNumber || updatedPo.poId) + '.',
        meta: { poNumber: updatedPo.poNumber || '', gsn: updatedPo.gsn || '', revisionNo: updatedPo.revisionNo || 0 }
      });
    }
    if (typeof invalidateWorkbookReadCache_ === 'function') invalidateWorkbookReadCache_();
    if (typeof bumpPortalSyncToken_ === 'function') bumpPortalSyncToken_(['PO', 'PB']);

    return {
      ok: true,
      data: persistRes.data || updatedPo,
      message: 'Previous QR verification link revoked immediately and replaced with a new token for ' + (updatedPo.poNumber || updatedPo.poId) + '. Re-print or share the updated PO PDF.'
    };
  } finally {
    lock.releaseLock();
  }
}

function verifyPublicPurchaseOrderQr_(gsnInput, tokenInput, revInput) {
  var cleanGsn = purchaseTrim_(gsnInput).toUpperCase();
  var cleanVt = purchaseTrim_(tokenInput);
  var rawRevStr = (revInput !== undefined && revInput !== null) ? purchaseTrim_(revInput) : '';

  var rl = checkPublicPoVerifyRateLimit_(cleanGsn || 'EMPTY');
  if (!rl.allowed) {
    emitPublicQrSecurityEvent_(
      rl.code === 'RATE_LIMIT_UNAVAILABLE' ? 'RATE_LIMIT_UNAVAILABLE' : 'PUBLIC_QR_RATE_LIMITED',
      'WARN',
      'Blocked public PO QR verification lookup (' + (rl.code || 'RATE_LIMITED') + ').',
      { gsnPrefix: cleanGsn ? cleanGsn.slice(0, 18) : 'EMPTY', reason: rl.code || 'RATE_LIMITED' }
    );
    if (rl.code === 'RATE_LIMIT_UNAVAILABLE') {
      return errorResponse_('RATE_LIMIT_UNAVAILABLE', 'Verification rate-limiting service is temporarily unavailable. Please try again shortly.');
    }
    return errorResponse_('RATE_LIMITED', 'Too many verification requests. Please wait a minute and try again.');
  }

  if (!/^GSN-[0-9]{8}-[0-9]{4,}-[A-Z0-9]{4}$/.test(cleanGsn)) {
    return buildPublicPoInvalidResponse_();
  }
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(cleanVt)) {
    return buildPublicPoInvalidResponse_();
  }
  var hasRev = Boolean(rawRevStr !== '');
  if (hasRev && !/^[0-9]{1,4}$/.test(rawRevStr)) {
    return buildPublicPoInvalidResponse_();
  }
  var scannedRev = hasRev ? parseInt(rawRevStr, 10) : null;

  var orders = loadAllPurchaseOrders_();
  var matches = [];
  for (var i = 0; i < orders.length; i++) {
    var o = orders[i];
    if (o && String(o.gsn || '').trim().toUpperCase() === cleanGsn) {
      matches.push(o);
    }
  }
  if (matches.length !== 1) {
    return buildPublicPoInvalidResponse_();
  }

  var matched = matches[0];
  var tokMatch = matchPoVerificationToken_(matched, cleanVt);
  if (!tokMatch.matched) {
    emitPublicQrSecurityEvent_('PUBLIC_QR_TOKEN_REJECTED', 'WARN',
      'Rejected public PO QR verification due to invalid or revoked verification token.',
      { gsnPrefix: cleanGsn.slice(0, 18) });
    return buildPublicPoInvalidResponse_();
  }

  var curRev = Math.max(0, Number(matched.revisionNo) || 0);
  if (scannedRev !== null && scannedRev > curRev) {
    return buildPublicPoInvalidResponse_();
  }
  if (tokMatch.tokenType === 'SUPERSEDED_REVISION') {
    scannedRev = tokMatch.boundRev;
  } else if (curRev > 0 && scannedRev === null) {
    // Once a PO has been amended (curRev > 0), omitting ?rev= cannot pose as the latest active revision.
    scannedRev = 0;
  }

  var verResult = 'Invalid';
  var msg = '';
  var supByNo = '';
  var supByGsn = '';
  var isAmended = curRev > 0;

  if (matched.status === 'SUPERSEDED' || matched.supersededByPoId || matched.supersededByPoNumber) {
    verResult = 'Superseded';
    supByNo = matched.supersededByPoNumber || '';
    supByGsn = matched.supersededByGsn || '';
    msg = 'This Purchase Order record has been SUPERSEDED' +
      (supByNo ? (' by PO ' + supByNo + (supByGsn ? (' (GSN: ' + supByGsn + ')') : '')) : '') +
      '. Confirm you are using the replacement PO.';
  } else if (matched.status === 'CANCELLED') {
    verResult = 'Cancelled';
    msg = 'This Purchase Order was CANCELLED by KTPL and is not valid for supply or billing.';
  } else if (matched.status === 'REJECTED') {
    verResult = 'Invalid';
    msg = 'This Purchase Order record is not authorized or valid for supply or billing.';
  } else if (scannedRev !== null && scannedRev < curRev) {
    verResult = 'Superseded';
    supByNo = matched.poNumber || '';
    supByGsn = matched.gsn || '';
    msg = 'Printed Revision ' + scannedRev + ' has been superseded by Revision ' + curRev + ' of PO ' + (matched.poNumber || '') +
      ((matched.status === 'ISSUED' || matched.status === 'APPROVED' || matched.status === 'CLOSED')
        ? '.'
        : (' (Revision ' + curRev + ' pending final issuance).'));
  } else if (matched.status === 'ISSUED' || matched.status === 'APPROVED' || matched.status === 'CLOSED') {
    verResult = 'Valid';
    msg = matched.status === 'CLOSED'
      ? 'Genuine KTPL Purchase Order (Closed — Fully Billed).'
      : (isAmended
          ? ('Genuine KTPL Purchase Order (Amended — Current Valid Revision ' + curRev + ').')
          : 'Genuine KTPL Purchase Order issued by Karthigeya Toolroom Pvt. Ltd.');
  } else {
    // Draft or intermediate approval stages must not leak supplier/destination/item/internal stage details anonymously
    var nonIssuedResp = buildPublicPoInvalidResponse_();
    nonIssuedResp.data.message = 'This Purchase Order record is not finalized or valid for external verification.';
    return nonIssuedResp;
  }

  // Strictly block anonymous data disclosure for Rejected POs too
  if (verResult === 'Invalid') {
    var rejectedResp = buildPublicPoInvalidResponse_();
    rejectedResp.data.message = msg;
    return rejectedResp;
  }

  var isCurrentValidRev = Boolean(
    verResult === 'Valid' &&
    (matched.status === 'ISSUED' || matched.status === 'APPROVED' || matched.status === 'CLOSED') &&
    (scannedRev === null || scannedRev === curRev)
  );
  var revLabel = 'Rev ' + curRev + (
    isCurrentValidRev ? ' (Current Valid Revision)'
      : (verResult === 'Superseded' ? (' (Superseded' + (scannedRev !== null && scannedRev < curRev ? (': Scanned Rev ' + scannedRev + ', Current Rev ' + curRev) : '') + ')')
        : (verResult === 'Cancelled' ? ' (Cancelled)' : ' (Not Active / Finalized)'))
  );
  // Expose supplier GSTIN, delivery destination, and receipt items ONLY for currently valid active POs
  var includeReceiptDetails = Boolean(isCurrentValidRev);
  var publicItems = includeReceiptDetails
    ? (matched.lines || []).map(function(l, idx) {
        var comps = Array.isArray(l.components) ? l.components.map(function(c, ci) {
          return {
            componentNo: c.componentNo || (ci + 1),
            partNumber: c.partNumber || c.bomItemNo || '',
            description: c.description || '',
            quantity: Number(c.qty || c.quantity) || 0,
            uom: c.uom || l.uom || "No's",
            finishedSize: c.finishedSize || '',
            material: c.material || '',
            condition: c.condition || '',
            remarks: c.remarks || ''
          };
        }) : [];
        var baseItem = {
          lineNo: l.lineNo || (idx + 1),
          description: l.description || '',
          quantity: Number(l.poQty) || 0,
          uom: l.uom || "No's"
        };
        if (l.isGroupedSet || comps.length > 0) {
          baseItem.isGroupedSet = Boolean(l.isGroupedSet);
          baseItem.groupType = l.groupType || '';
          baseItem.annexureCode = l.annexureCode || '';
          baseItem.annexureTitle = l.annexureTitle || '';
          baseItem.bomRevisionCode = l.bomRevisionCode || '';
          baseItem.componentCount = comps.length;
          baseItem.components = comps;
        }
        return baseItem;
      })
    : [];

  return {
    ok: true,
    data: {
      verificationResult: verResult,
      verified: verResult === 'Valid',
      gsn: matched.gsn || '',
      poNumber: matched.poNumber || '',
      supplierName: matched.supplierLegalName || matched.supplierName || '',
      supplierGstin: includeReceiptDetails ? purchaseTrim_(matched.supplierGstin).toUpperCase() : '',
      poDate: matched.poDate || '',
      deliveryDestination: includeReceiptDetails
        ? (matched.shipTo || ((typeof KTPL_COMPANY_PROFILE !== 'undefined' && KTPL_COMPANY_PROFILE.shipTo) ? KTPL_COMPANY_PROFILE.shipTo : 'Karthigeya Tool Room'))
        : '',
      currentStatus: matched.status || '',
      revisionNo: curRev,
      isCurrentValidRevision: isCurrentValidRev,
      revisionLabel: revLabel,
      isAmended: isAmended,
      items: publicItems,
      supersededByPoNumber: supByNo,
      supersededByGsn: supByGsn,
      message: msg,
      disclaimer: 'KTPL Internal PO-Record Verification — confirms only Purchase Order records issued by Karthigeya Toolroom Pvt. Ltd. (KTPL). This check does not verify supplier GSTIN with any government service.'
    }
  };
}

function patchPurchaseOrderVerificationFieldsInSheetOnly_(poId, gsnValue, vtValue) {
  try {
    var wb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
    if (!wb) return { synced: false, reason: 'NO_WORKBOOK' };
    var sh = wb.getSheetByName(PO_SHEET_NAMES.ORDERS);
    if (!sh || sh.getLastRow() <= 1 || sh.getLastColumn() <= 0) return { synced: false, reason: 'NO_SHEET' };
    var lastCol = sh.getLastColumn();
    var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) { return purchaseTrim_(h); });
    var idCol = headers.indexOf('PO_ID') + 1;
    var gsnCol = headers.indexOf('GSN') + 1;
    var vtCol = headers.indexOf('Verification_Token') + 1;
    if (idCol <= 0) return { synced: false, reason: 'NO_PO_ID_COL' };
    if (gsnCol <= 0) {
      lastCol += 1;
      gsnCol = lastCol;
      sh.getRange(1, gsnCol).setValue('GSN');
    }
    if (vtCol <= 0) {
      lastCol += 1;
      vtCol = lastCol;
      sh.getRange(1, vtCol).setValue('Verification_Token');
    }
    var lastRow = sh.getLastRow();
    var idVals = sh.getRange(2, idCol, lastRow - 1, 1).getValues();
    for (var r = 0; r < idVals.length; r++) {
      if (purchaseTrim_(idVals[r][0]) === poId) {
        if (gsnValue) {
          var rngG = sh.getRange(r + 2, gsnCol);
          rngG.setNumberFormat('@');
          rngG.setValue(gsnValue);
        }
        if (vtValue) {
          var rngV = sh.getRange(r + 2, vtCol);
          rngV.setNumberFormat('@');
          rngV.setValue(vtValue);
        }
        return { synced: true };
      }
    }
    return { synced: false, reason: 'ROW_NOT_FOUND' };
  } catch (ePatch) {
    return { synced: false, reason: ePatch.message };
  }
}

/**
 * Safely assigns a unique GSN to existing POs that have a blank GSN without
 * overwriting PO numbers, amounts, supplier data, approval history, or line items.
 * Checks for existing duplicate GSNs first and refuses blind overwrites.
 */
function migratePurchaseOrderGsnsForUser_(userProfile, options) {
  var authErr = enforceAuth_(userProfile);
  if (authErr) return authErr;
  var caps = getPoRoleCapabilities_(userProfile);
  var allowed = Boolean(canAccessPurchaseFinance_(userProfile) || caps.canApprovePlantHead || caps.canApproveDirector || (userProfile && userProfile.isAdmin === true));
  if (!allowed) {
    return errorResponse_('FORBIDDEN', 'Only Purchase, Finance, Plant Head, Director, or Admin users can run the PO GSN/QR backfill.');
  }

  options = options || {};
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Another PO update is in progress. Please retry.');
  }
  try {
    var allOrders = loadAllPurchaseOrders_();
    var gsnOwnerMap = {};
    var duplicatesFound = [];
    for (var i = 0; i < allOrders.length; i++) {
      var po = allOrders[i];
      if (!po || !po.poId || !po.gsn) continue;
      var gk = String(po.gsn).trim().toUpperCase();
      if (gsnOwnerMap[gk] && gsnOwnerMap[gk] !== po.poId) {
        duplicatesFound.push({ gsn: gk, poIds: [gsnOwnerMap[gk], po.poId] });
      } else {
        gsnOwnerMap[gk] = po.poId;
      }
    }
    if (duplicatesFound.length > 0 && options.ignoreExistingDuplicates !== true) {
      return errorResponse_('DUPLICATE_GSN_DETECTED', 'Found duplicate GSN(s) across existing POs (' + duplicatesFound.map(function(d) { return d.gsn; }).join(', ') + '); aborting migration without overwriting records.');
    }

    var propOrders = getPurchaseJsonArrayProp_(PROP_KEYS.PURCHASE_ORDERS_STORE);
    var propById = {};
    propOrders.forEach(function(po) {
      if (po && po.poId) propById[po.poId] = po;
    });

    var migratedCount = 0;
    var skippedCount = 0;
    var sheetSyncedCount = 0;
    var updatedList = [];

    for (var j = 0; j < allOrders.length; j++) {
      var cur = allOrders[j];
      if (!cur || !cur.poId) continue;
      var hadGsn = Boolean(cur.gsn);
      var hadVt = Boolean(cur.verificationToken);
      if (hadGsn && hadVt) {
        skippedCount++;
        updatedList.push(cur);
        continue;
      }
      var newGsn = '';
      var newVt = '';
      try {
        newGsn = hadGsn ? cur.gsn : allocateUniquePoGsn_(allOrders, cur.poDate);
        newVt = hadVt ? cur.verificationToken : allocatePoVerificationToken_(cur.poId, newGsn);
      } catch (eMigSec) {
        return errorResponse_(
          (eMigSec && eMigSec.code) ? eMigSec.code : 'SECURITY_SERVICE_UNAVAILABLE',
          'Secure PO verification key/token service is unavailable; GSN migration halted safely.'
        );
      }
      cur.gsn = newGsn;
      cur.verificationToken = newVt;
      if (propById[cur.poId]) {
        propById[cur.poId].gsn = newGsn;
        propById[cur.poId].verificationToken = newVt;
      }
      var patchRes = patchPurchaseOrderVerificationFieldsInSheetOnly_(cur.poId, newGsn, newVt);
      if (patchRes.synced) sheetSyncedCount++;
      updatedList.push(cur);
      migratedCount++;
    }

    if (migratedCount > 0 && propOrders.length > 0) {
      var propSave = savePurchaseJsonProp_(PROP_KEYS.PURCHASE_ORDERS_STORE, propOrders);
      if (!propSave.ok && sheetSyncedCount === 0) {
        return errorResponse_('PERSISTENCE_FAILED', 'Failed to persist migrated GSNs cleanly.');
      }
    }

    appendPurchaseAuditEvent_(userProfile, 'PO_MIGRATION', 'PO-GSN', 'PO_GSN_MIGRATED', '', 'COMPLETED', 0, '',
      'Assigned unique GSN to ' + migratedCount + ' existing PO(s) (' + skippedCount + ' already had GSN; zero PO fields overwritten).');

    return {
      ok: true,
      data: {
        totalPos: allOrders.length,
        migratedCount: migratedCount,
        skippedAlreadyAssignedCount: skippedCount,
        sheetSyncedCount: sheetSyncedCount,
        duplicateCount: duplicatesFound.length
      },
      message: migratedCount > 0
        ? ('Safely assigned unique GSNs to ' + migratedCount + ' existing PO(s) without overwriting existing PO fields.')
        : ('All ' + skippedCount + ' existing PO(s) already have unique GSNs.')
    };
  } finally {
    lock.releaseLock();
  }
}

function completeMissingPoCreditDaysForUser_(userProfile, payload) {
  var authErr = enforcePurchaseOrdersAccess_(userProfile);
  if (authErr) return authErr;

  var caps = getPoRoleCapabilities_(userProfile);
  if (!caps.canCompleteCreditDays) {
    return errorResponse_('FORBIDDEN', 'Only Purchase Department, Finance Department, or Super Admins can complete missing PO Credit Days.');
  }

  payload = payload || {};
  var poId = purchaseTrim_(payload.poId);
  if (!poId) {
    return errorResponse_('INVALID_INPUT', 'PO ID is required.');
  }
  var parsedCredit = parseStrictNonNegativeWholeCreditDays_(payload.creditDays);
  if (!parsedCredit.provided || !parsedCredit.valid) {
    return errorResponse_('INVALID_CREDIT_DAYS', 'Credit Days must be a non-negative whole number between 0 and 3650.');
  }
  var explicitPayTerms = purchaseTrim_(payload.paymentTerms);
  if (/^Credit Days Missing|^As Agreed$/i.test(explicitPayTerms)) {
    explicitPayTerms = '';
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Another PO update is in progress. Please retry.');
  }
  try {
    var existingOrders = loadAllPurchaseOrders_();
    var target = null;
    for (var i = 0; i < existingOrders.length; i++) {
      if (existingOrders[i] && existingOrders[i].poId === poId) {
        target = existingOrders[i];
        break;
      }
    }
    if (!target) {
      return errorResponse_('NOT_FOUND', 'Purchase Order "' + poId + '" was not found.');
    }
    var expUpdated = purchaseTrim_(payload.expectedUpdatedAt);
    if (expUpdated && target.updatedAt && target.updatedAt !== expUpdated) {
      return errorResponse_('CONCURRENT_MODIFICATION', 'Purchase Order "' + (target.poNumber || target.poId) + '" was updated by another user. Refresh and retry.');
    }
    if (!target.creditDaysMissing) {
      return errorResponse_('CREDIT_DAYS_ALREADY_SET',
        'Purchase Order "' + (target.poNumber || target.poId) + '" already has Credit Days (' + target.creditDays + 'd). Use PO Amendment to modify approved terms.');
    }

    var updated = JSON.parse(JSON.stringify(target));
    var nowIso = purchaseNowIso_();
    var existingTermsClean = (/^Credit Days Missing|^As Agreed$/i.test(purchaseTrim_(updated.paymentTerms)))
      ? ''
      : purchaseTrim_(updated.paymentTerms);
    updated.creditDays = parsedCredit.value;
    updated.creditDaysMissing = false;
    updated.paymentTerms = formatSupplierPaymentTermsLabel_(parsedCredit.value, explicitPayTerms || existingTermsClean);
    updated.updatedBy = userProfile.email;
    updated.updatedAt = nowIso;
    updated.approvalHistory = Array.isArray(updated.approvalHistory) ? updated.approvalHistory.slice() : [];
    updated.approvalHistory.push(buildImmutablePoHistoryEntry_({
      revisionNo: updated.revisionNo || 0,
      poNumberSnapshot: updated.poNumber || updated.poId,
      totalPayableSnapshot: updated.finalPayableAmount || updated.totalPoValue || 0,
      action: 'PO_CREDIT_DAYS_COMPLETED',
      fromStatus: updated.status,
      toStatus: updated.status,
      stage: 'CREDIT_TERMS_COMPLETION',
      userProfile: userProfile,
      actorName: getPoActorDisplayName_(userProfile),
      timestamp: nowIso,
      remarks: 'Completed missing Credit Days: ' + parsedCredit.value + ' days (' + updated.paymentTerms + ')'
    }));

    var normalizedUpdated = normalizePurchaseOrderRecord_(updated, {});
    normalizedUpdated.lines = Array.isArray(target.lines) ? target.lines : [];
    var persistRes = persistPurchaseOrderWithLines_(normalizedUpdated, existingOrders);
    if (!persistRes.ok) {
      return persistRes;
    }

    appendPurchaseAuditEvent_(userProfile, 'PO', normalizedUpdated.poId, 'PO_CREDIT_DAYS_COMPLETED',
      target.status, normalizedUpdated.status, normalizedUpdated.finalPayableAmount || 0, normalizedUpdated.mouldNumbersSummary || '',
      'Completed missing Credit Days for ' + (normalizedUpdated.poNumber || normalizedUpdated.poId) + ': ' + parsedCredit.value + ' days');

    return {
      ok: true,
      data: persistRes.data,
      message: 'Credit Days (' + parsedCredit.value + ' days) saved for ' + (normalizedUpdated.poNumber || normalizedUpdated.poId) + ' without overwriting other PO data.'
    };
  } finally {
    lock.releaseLock();
  }
}

function escapePoCsvCell_(val) {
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

function buildPurchaseOrdersCsvForUser_(userProfile, filtersOpt) {
  var authErr = enforcePurchaseOrdersAccess_(userProfile);
  if (authErr) return authErr;

  var flt = filtersOpt || {};
  var orders = loadAllPurchaseOrders_().filter(function(po) {
    if (!po) return false;
    if (flt.gsn && String(po.gsn || '').toLowerCase().indexOf(String(flt.gsn).toLowerCase()) === -1) return false;
    if (flt.poNumber) {
      var qNum = String(flt.poNumber).toLowerCase();
      var numMatch = String(po.poNumber || '').toLowerCase().indexOf(qNum) !== -1 ||
        String(po.gsn || '').toLowerCase().indexOf(qNum) !== -1 ||
        String(po.poId || '').toLowerCase().indexOf(qNum) !== -1;
      if (!numMatch) return false;
    }
    if (flt.supplierName && String(po.supplierName || '').toLowerCase().indexOf(String(flt.supplierName).toLowerCase()) === -1) return false;
    if (flt.supplierGstin && String(po.supplierGstin || '').toLowerCase().indexOf(String(flt.supplierGstin).toLowerCase()) === -1) return false;
    if (flt.mouldNo && String(po.mouldNumbersSummary || '').toLowerCase().indexOf(String(flt.mouldNo).toLowerCase()) === -1) return false;
    if (flt.department && flt.department !== 'ALL' && po.buyerDepartment !== flt.department) return false;
    if (flt.status && flt.status !== 'ALL' && po.status !== flt.status) return false;
    if (flt.dateFrom && po.poDate && po.poDate < flt.dateFrom) return false;
    if (flt.dateTo && po.poDate && po.poDate > flt.dateTo) return false;
    return true;
  });

  var header = [
    'PO Number', 'PO ID', 'GSN', 'PO Date', 'Status', 'Revision', 'Department',
    'Supplier Name', 'Supplier GSTIN', 'Quotation No', 'Quotation Date',
    'Mould Numbers', 'Credit Days', 'Subtotal (INR)', 'Additional Charges (INR)',
    'GST Terms', 'Final Payable (INR)', 'Billed Amount (INR)', 'Remaining Amount (INR)'
  ];
  var lines = [header.map(escapePoCsvCell_).join(',')];
  orders.forEach(function(po) {
    lines.push([
      po.poNumber || '',
      po.poId || '',
      po.gsn || '',
      po.poDate || '',
      po.status || '',
      po.revisionNo || 0,
      po.buyerDepartment || '',
      po.supplierName || '',
      po.supplierGstin || '',
      po.quotationNo || '',
      po.quotationDate || '',
      po.mouldNumbersSummary || '',
      (po.creditDaysMissing || po.creditDays === null || po.creditDays === undefined) ? 'MISSING' : po.creditDays,
      po.subtotalAmount || 0,
      po.additionalCharges || 0,
      po.taxNote || 'Extra at Actuals',
      po.finalPayableAmount || po.totalPoValue || 0,
      po.totalBilledAmount || 0,
      po.remainingPoAmount !== undefined ? po.remainingPoAmount : (po.totalPoValue || 0)
    ].map(escapePoCsvCell_).join(','));
  });

  var stamp = (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.formatDate === 'function')
    ? Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyyMMdd_HHmm')
    : String(new Date().getTime());
  return {
    ok: true,
    data: {
      filename: 'ktpl_purchase_orders_register_' + stamp + '.csv',
      rowCount: orders.length,
      csvText: lines.join('\r\n')
    }
  };
}

// ─── Module 3b: Security-Desk QR Goods Receipt Notes (No-Login GRN) ────────

function normalizeGrnRecord_(raw) {
  raw = raw || {};
  var parsedLines = parseJsonArraySafe_(raw.lines !== undefined ? raw.lines : raw.Lines_JSON).map(function(ln, idx) {
    ln = ln || {};
    var lineNo = parseInt(ln.lineNo, 10);
    if (!isFinite(lineNo) || lineNo <= 0) lineNo = idx + 1;
    return {
      poLineId: purchaseTrim_(ln.poLineId),
      lineNo: lineNo,
      description: purchaseTrim_(ln.description),
      uom: purchaseTrim_(ln.uom) || "No's",
      orderedQty: purchaseRound2_(Math.max(0, Number(ln.orderedQty) || 0)),
      previouslyReceivedQty: purchaseRound2_(Math.max(0, Number(ln.previouslyReceivedQty) || 0)),
      receivedQty: purchaseRound2_(Math.max(0, Number(ln.receivedQty) || 0)),
      outstandingAfterQty: purchaseRound2_(Math.max(0, Number(ln.outstandingAfterQty) || 0))
    };
  });
  var totQty = purchaseRound2_(Number(raw.totalReceivedQty !== undefined ? raw.totalReceivedQty : raw.Total_Received_Qty) || 0);
  if (totQty <= 0 && parsedLines.length > 0) {
    totQty = purchaseRound2_(parsedLines.reduce(function(acc, l) { return acc + (Number(l.receivedQty) || 0); }, 0));
  }
  var autoAppRaw = raw.autoApproved !== undefined ? raw.autoApproved : raw.Auto_Approved;
  var isAutoApp = !(autoAppRaw === false || String(autoAppRaw).toLowerCase() === 'false');
  var statusVal = purchaseTrim_(raw.status || raw.Status || 'APPROVED').toUpperCase();
  if (!statusVal) statusVal = 'APPROVED';
  var attFileId = purchaseTrim_(raw.attachmentFileId || raw.Attachment_File_ID);
  var attName = purchaseTrim_(raw.attachmentName || raw.Attachment_Name);
  var attMime = purchaseTrim_(raw.attachmentMimeType || raw.Attachment_Mime_Type);
  return {
    grnId: purchaseTrim_(raw.grnId || raw.GRN_ID),
    grnNumber: purchaseTrim_(raw.grnNumber || raw.GRN_Number),
    poId: purchaseTrim_(raw.poId || raw.PO_ID),
    poNumber: purchaseTrim_(raw.poNumber || raw.PO_Number),
    gsn: purchaseTrim_(raw.gsn || raw.GSN).toUpperCase(),
    revisionNo: Math.max(0, parseInt(raw.revisionNo !== undefined ? raw.revisionNo : raw.Revision_No, 10) || 0),
    supplierId: purchaseTrim_(raw.supplierId || raw.Supplier_ID),
    supplierName: purchaseTrim_(raw.supplierName || raw.Supplier_Name),
    supplierInvoiceNo: purchaseTrim_(raw.supplierInvoiceNo || raw.Supplier_Invoice_No),
    supplierInvoiceDate: parsePurchaseDateIso_(raw.supplierInvoiceDate || raw.Supplier_Invoice_Date),
    vehicleOrLrNo: purchaseTrim_(raw.vehicleOrLrNo || raw.Vehicle_Or_LR_No),
    deliveryRemarks: purchaseTrim_(raw.deliveryRemarks || raw.Delivery_Remarks),
    lines: parsedLines,
    totalReceivedQty: totQty,
    receiptCompletionFlag: Boolean(raw.receiptCompletionFlag === true || raw.Receipt_Completion_Flag === true || String(raw.Receipt_Completion_Flag).toLowerCase() === 'true'),
    status: statusVal,
    autoApproved: isAutoApp,
    approvedAt: purchaseTrim_(raw.approvedAt || raw.Approved_At),
    approvalMode: 'AUTO_APPROVED_NO_LOGIN',
    submissionSource: purchaseTrim_(raw.submissionSource || raw.Submission_Source) || 'SECURITY_DESK_QR',
    sourceQrRef: purchaseTrim_(raw.sourceQrRef || raw.Source_QR_Ref),
    submissionIdempotencyKey: purchaseTrim_(raw.submissionIdempotencyKey || raw.Submission_Idempotency_Key),
    attachmentFileId: attFileId,
    attachmentName: attName,
    attachmentMimeType: attMime,
    hasAttachment: Boolean(attFileId),
    createdBy: '',
    approvedBy: '',
    createdAt: purchaseTrim_(raw.createdAt || raw.Created_At),
    updatedAt: purchaseTrim_(raw.updatedAt || raw.Updated_At)
  };
}

function grnRecordToSheetRow_(g) {
  return [
    g.grnId || '',
    g.grnNumber || '',
    g.poId || '',
    g.poNumber || '',
    g.gsn || '',
    g.revisionNo || 0,
    g.supplierId || '',
    g.supplierName || '',
    g.supplierInvoiceNo || '',
    g.supplierInvoiceDate || '',
    g.vehicleOrLrNo || '',
    g.deliveryRemarks || '',
    JSON.stringify(g.lines || []),
    g.totalReceivedQty || 0,
    Boolean(g.receiptCompletionFlag),
    g.status || 'APPROVED',
    Boolean(g.autoApproved !== false),
    g.approvedAt || '',
    g.submissionSource || 'SECURITY_DESK_QR',
    g.sourceQrRef || '',
    g.submissionIdempotencyKey || '',
    g.attachmentFileId || '',
    g.attachmentName || '',
    g.attachmentMimeType || '',
    g.createdAt || '',
    g.updatedAt || ''
  ];
}

function loadAllPurchaseGrns_() {
  var propKey = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.PURCHASE_GRNS_STORE)
    ? PROP_KEYS.PURCHASE_GRNS_STORE
    : 'PURCHASE_GRNS_STORE';
  var propList = getPurchaseJsonArrayProp_(propKey);
  var wb = (typeof openMouldWorkbook_ === 'function') ? openMouldWorkbook_() : null;
  var sheetRows = readSheetObjectsSafe_(wb, PO_SHEET_NAMES.GRNS);
  return mergeByImmutableId_(propList, sheetRows, 'grnId', normalizeGrnRecord_)
    .map(normalizeGrnRecord_)
    .sort(function(a, b) {
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
}

function persistPurchaseGrn_(grn, existingGrns) {
  var normGrn = normalizeGrnRecord_(grn);
  var propKey = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.PURCHASE_GRNS_STORE)
    ? PROP_KEYS.PURCHASE_GRNS_STORE
    : 'PURCHASE_GRNS_STORE';
  var list = Array.isArray(existingGrns) ? existingGrns.slice() : loadAllPurchaseGrns_();
  var filtered = list.filter(function(item) { return item && item.grnId !== normGrn.grnId; });
  filtered.push(normGrn);
  return persistPurchaseEntityWithSheetFallback_(
    propKey,
    filtered,
    PO_SHEET_NAMES.GRNS,
    PURCHASE_GRN_HEADERS,
    normGrn.grnId,
    grnRecordToSheetRow_(normGrn),
    'Unable to persist Goods Receipt Note to Script Properties or worksheet.'
  );
}

function allocateUniqueGrnIdentity_(existingGrns, refDateIso) {
  if (typeof Utilities === 'undefined' || !Utilities || typeof Utilities.getUuid !== 'function') {
    var errSec = new Error('Secure UUID generator service is unavailable for GRN numbering.');
    errSec.code = 'SECURITY_SERVICE_UNAVAILABLE';
    throw errSec;
  }
  var cleanDate = parsePurchaseDateIso_(refDateIso) || purchaseTodayIso_();
  var fy = computeIndianFiscalYearCode_(cleanDate);
  var counterKey = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.PURCHASE_GRN_COUNTER)
    ? PROP_KEYS.PURCHASE_GRN_COUNTER
    : 'PURCHASE_GRN_COUNTER';
  var sp = PropertiesService.getScriptProperties();
  var counterMap = {};
  try {
    var rawMap = sp.getProperty(counterKey);
    if (rawMap) {
      var parsedMap = JSON.parse(rawMap);
      if (parsedMap && typeof parsedMap === 'object' && !Array.isArray(parsedMap)) counterMap = parsedMap;
    }
  } catch (eReadCnt) {
    counterMap = {};
  }

  var maxSeq = Math.max(0, parseInt(counterMap[fy], 10) || 0);
  var usedNumbers = {};
  var usedIds = {};
  (existingGrns || []).forEach(function(g) {
    if (!g) return;
    if (g.grnId) usedIds[String(g.grnId).trim().toUpperCase()] = true;
    if (g.grnNumber) {
      var numUpper = String(g.grnNumber).trim().toUpperCase();
      usedNumbers[numUpper] = true;
      var m = /^KTPL\/GRN\/(\d+)\/([0-9]{2}-[0-9]{2})$/.exec(numUpper);
      if (m && m[2] === fy) {
        var n = parseInt(m[1], 10);
        if (isFinite(n) && n > maxSeq) maxSeq = n;
      }
    }
  });

  var nextSeq = maxSeq;
  var grnNumber = '';
  for (var attempt = 0; attempt < 200; attempt++) {
    nextSeq += 1;
    var seqStr = nextSeq < 10000 ? ('0000' + nextSeq).slice(-4) : String(nextSeq);
    var candNum = 'KTPL/GRN/' + seqStr + '/' + fy;
    if (!usedNumbers[candNum.toUpperCase()]) {
      grnNumber = candNum;
      break;
    }
  }
  if (!grnNumber) {
    var errCol = new Error('Unable to allocate a unique GRN number.');
    errCol.code = 'INTERNAL_ERROR';
    throw errCol;
  }

  var stamp = cleanDate.replace(/-/g, '').slice(0, 8);
  var grnId = '';
  for (var ui = 0; ui < 20; ui++) {
    var candId = 'GRN-' + stamp + '-' + Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase();
    if (!usedIds[candId]) {
      grnId = candId;
      break;
    }
  }
  if (!grnId) {
    grnId = 'GRN-' + stamp + '-' + String(new Date().getTime());
  }

  counterMap[fy] = nextSeq;
  try {
    sp.setProperty(counterKey, JSON.stringify(counterMap));
  } catch (eSaveCnt) {}

  return {
    grnId: grnId,
    grnNumber: grnNumber,
    sequenceNo: nextSeq,
    fiscalYear: fy
  };
}

function deleteGrnSheetRowById_(grnId) {
  if (!grnId || typeof getPoWorkbookSafe_ !== 'function') return;
  try {
    var wb = getPoWorkbookSafe_();
    if (!wb) return;
    var sh = wb.getSheetByName(PO_SHEET_NAMES.GRNS);
    if (!sh || sh.getLastRow() <= 1) return;
    var vals = sh.getDataRange().getValues();
    for (var r = vals.length - 1; r >= 1; r--) {
      if (String(vals[r][0] || '').trim() === String(grnId).trim()) {
        sh.deleteRow(r + 1);
      }
    }
  } catch (eDelGrn) {}
}

function checkPublicPoGrnRateLimit_(refKey) {
  var WINDOW_SEC = 60;
  var MAX_GLOBAL_PER_MIN = 60;
  var MAX_PER_REF_PER_MIN = 10;
  var cache = null;
  try {
    cache = (typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function')
      ? CacheService.getScriptCache()
      : null;
  } catch (eCache) {
    cache = null;
  }
  if (!cache || typeof cache.get !== 'function' || typeof cache.put !== 'function') {
    Logger.log('PurchaseOrders: Public GRN rate-limit CacheService unavailable; failing closed.');
    return { allowed: false, code: 'RATE_LIMIT_UNAVAILABLE' };
  }
  if (typeof computeSha256Hex_ !== 'function') {
    Logger.log('PurchaseOrders: Public GRN rate-limit hash helper unavailable; failing closed.');
    return { allowed: false, code: 'RATE_LIMIT_UNAVAILABLE' };
  }
  if (typeof LockService === 'undefined' || !LockService || typeof LockService.getScriptLock !== 'function') {
    Logger.log('PurchaseOrders: Public GRN rate-limit LockService unavailable; failing closed.');
    return { allowed: false, code: 'RATE_LIMIT_UNAVAILABLE' };
  }
  var lock = null;
  try {
    lock = LockService.getScriptLock();
  } catch (eLockObj) {
    return { allowed: false, code: 'RATE_LIMIT_UNAVAILABLE' };
  }
  if (!lock || typeof lock.tryLock !== 'function') {
    return { allowed: false, code: 'RATE_LIMIT_UNAVAILABLE' };
  }
  var acquired = false;
  try {
    acquired = Boolean(lock.tryLock(3000));
  } catch (eTry) {
    return { allowed: false, code: 'RATE_LIMIT_UNAVAILABLE' };
  }
  if (!acquired) {
    return { allowed: false, code: 'RATE_LIMITED' };
  }
  try {
    var bumpKey = function(key, maxLimit) {
      var raw = cache.get(key);
      var count = raw ? parseInt(raw, 10) : 0;
      if (!isFinite(count) || count < 0) count = 0;
      if (count >= maxLimit) return { ok: true, hit: true };
      cache.put(key, String(count + 1), WINDOW_SEC);
      return { ok: true, hit: false };
    };
    var gRes = bumpKey('pub_grn_rl_global_v1', MAX_GLOBAL_PER_MIN);
    if (gRes.hit) return { allowed: false, code: 'RATE_LIMITED' };
    var refHash = computeSha256Hex_(String(refKey || 'MISSING').toUpperCase()).slice(0, 24);
    var rRes = bumpKey('pub_grn_rl_ref_' + refHash, MAX_PER_REF_PER_MIN);
    if (rRes.hit) return { allowed: false, code: 'RATE_LIMITED' };
    return { allowed: true };
  } catch (eCacheOp) {
    Logger.log('PurchaseOrders: Public GRN rate-limit cache operation failed; failing closed.');
    return { allowed: false, code: 'RATE_LIMIT_UNAVAILABLE' };
  } finally {
    try { lock.releaseLock(); } catch (eRel) {}
  }
}

function resolveValidatedPublicPoForGrn_(gsnInput, tokenInput, revInput, ordersOpt, grnsOpt) {
  var cleanGsn = purchaseTrim_(gsnInput).toUpperCase();
  var cleanVt = purchaseTrim_(tokenInput);
  var rawRevStr = (revInput !== undefined && revInput !== null) ? purchaseTrim_(revInput) : '';
  if (!/^GSN-[0-9]{8}-[0-9]{4,}-[A-Z0-9]{4}$/.test(cleanGsn) ||
      !/^[A-Za-z0-9_-]{16,64}$/.test(cleanVt) ||
      (rawRevStr !== '' && !/^[0-9]{1,4}$/.test(rawRevStr))) {
    return { validToken: false, grnEligible: false, reasonCode: 'INVALID_REFERENCE', message: 'Record not found or invalid verification link.' };
  }
  var scannedRev = rawRevStr !== '' ? parseInt(rawRevStr, 10) : null;
  var orders = Array.isArray(ordersOpt) ? ordersOpt : loadAllPurchaseOrders_();
  var matches = [];
  for (var i = 0; i < orders.length; i++) {
    var o = orders[i];
    if (o && String(o.gsn || '').trim().toUpperCase() === cleanGsn) matches.push(o);
  }
  if (matches.length !== 1) {
    return { validToken: false, grnEligible: false, reasonCode: 'INVALID_REFERENCE', message: 'Record not found or invalid verification link.' };
  }
  var matched = matches[0];
  var tokMatchGrn = matchPoVerificationToken_(matched, cleanVt);
  if (!tokMatchGrn.matched) {
    return { validToken: false, grnEligible: false, reasonCode: 'INVALID_REFERENCE', message: 'Record not found or invalid verification link.' };
  }
  var curRev = Math.max(0, Number(matched.revisionNo) || 0);
  if (scannedRev !== null && scannedRev > curRev) {
    return { validToken: false, grnEligible: false, reasonCode: 'INVALID_REFERENCE', message: 'Record not found or invalid verification link.' };
  }
  if (tokMatchGrn.tokenType === 'SUPERSEDED_REVISION') {
    scannedRev = tokMatchGrn.boundRev;
  } else if (curRev > 0 && scannedRev === null) {
    // Require explicit current revision parameter once amended so stripped ?rev= links stay blocked.
    scannedRev = 0;
  }
  if (matched.status === 'REJECTED') {
    return { validToken: false, grnEligible: false, reasonCode: 'PO_REJECTED', message: 'This Purchase Order record is not authorized or valid for goods receipt.' };
  }
  if (matched.status === 'SUPERSEDED' || matched.supersededByPoId || matched.supersededByPoNumber) {
    return {
      validToken: true,
      matched: matched,
      curRev: curRev,
      scannedRev: scannedRev,
      grnEligible: false,
      reasonCode: 'PO_SUPERSEDED',
      verificationResult: 'Superseded',
      message: 'Goods receipt is disabled because this PO has been SUPERSEDED.'
    };
  }
  if (matched.status === 'CANCELLED') {
    return {
      validToken: true,
      matched: matched,
      curRev: curRev,
      scannedRev: scannedRev,
      grnEligible: false,
      reasonCode: 'PO_CANCELLED',
      verificationResult: 'Cancelled',
      message: 'Goods receipt is disabled because this PO was CANCELLED by KTPL.'
    };
  }
  if (scannedRev !== null && scannedRev < curRev) {
    return {
      validToken: true,
      matched: matched,
      curRev: curRev,
      scannedRev: scannedRev,
      grnEligible: false,
      reasonCode: 'STALE_REVISION',
      verificationResult: 'Superseded',
      message: 'Goods receipt is disabled on superseded revision Rev ' + scannedRev + '; scan current Rev ' + curRev + '.'
    };
  }
  if (matched.status !== 'ISSUED' && matched.status !== 'APPROVED' && matched.status !== 'CLOSED') {
    return {
      validToken: false,
      grnEligible: false,
      reasonCode: 'PO_NOT_ISSUED',
      message: 'This Purchase Order record is not finalized or valid for goods receipt.'
    };
  }

  var allGrns = Array.isArray(grnsOpt) ? grnsOpt : loadAllPurchaseGrns_();
  var poGrns = allGrns.filter(function(g) {
    return g && g.poId === matched.poId && g.status !== 'CANCELLED' && g.status !== 'VOID';
  });
  var grnRecMapByLineId = {};
  var grnRecMapByLineNo = {};
  poGrns.forEach(function(g) {
    (g.lines || []).forEach(function(gl) {
      if (!gl) return;
      var q = Math.max(0, Number(gl.receivedQty) || 0);
      if (gl.poLineId) grnRecMapByLineId[gl.poLineId] = purchaseRound2_((grnRecMapByLineId[gl.poLineId] || 0) + q);
      if (gl.lineNo) grnRecMapByLineNo[String(gl.lineNo)] = purchaseRound2_((grnRecMapByLineNo[String(gl.lineNo)] || 0) + q);
    });
  });

  var lineStatuses = (matched.lines || []).map(function(l, idx) {
    var lineNo = l.lineNo || (idx + 1);
    var orderedQty = purchaseRound2_(Math.max(0, Number(l.poQty) || 0));
    var fromLine = purchaseRound2_(Math.max(0, Number(l.receivedQty) || 0));
    var fromGrns = l.poLineId && grnRecMapByLineId[l.poLineId] !== undefined
      ? grnRecMapByLineId[l.poLineId]
      : (grnRecMapByLineNo[String(lineNo)] || 0);
    var receivedQty = Math.min(orderedQty, Math.max(fromLine, fromGrns));
    var outstandingQty = Math.max(0, purchaseRound2_(orderedQty - receivedQty));
    return {
      poLineId: l.poLineId || ('POL-' + matched.poId + '-' + lineNo),
      lineNo: lineNo,
      description: l.description || '',
      uom: l.uom || "No's",
      orderedQty: orderedQty,
      receivedQty: receivedQty,
      outstandingQty: outstandingQty
    };
  });

  var totalOrderedQty = purchaseRound2_(lineStatuses.reduce(function(acc, x) { return acc + x.orderedQty; }, 0));
  var totalReceivedQty = purchaseRound2_(lineStatuses.reduce(function(acc, x) { return acc + x.receivedQty; }, 0));
  var totalRemainingQty = purchaseRound2_(lineStatuses.reduce(function(acc, x) { return acc + x.outstandingQty; }, 0));
  var allDone = lineStatuses.length > 0 && lineStatuses.every(function(x) { return x.outstandingQty <= 0.0001; });
  var receiptStatus = (allDone && totalOrderedQty > 0)
    ? 'FULLY_RECEIVED'
    : ((totalReceivedQty > 0.0001 || poGrns.length > 0) ? 'PARTIALLY_RECEIVED' : 'NOT_RECEIVED');

  var grnEligible = Boolean(lineStatuses.length > 0 && totalRemainingQty > 0.0001 && !allDone);
  return {
    validToken: true,
    matched: matched,
    cleanGsn: cleanGsn,
    cleanVt: cleanVt,
    curRev: curRev,
    scannedRev: scannedRev,
    grnEligible: grnEligible,
    reasonCode: grnEligible ? 'ELIGIBLE' : (lineStatuses.length === 0 ? 'NO_PO_LINES' : 'PO_FULLY_RECEIVED'),
    verificationResult: 'Valid',
    message: grnEligible
      ? 'Purchase Order is verified and eligible for security-desk Goods Receipt.'
      : (lineStatuses.length === 0
          ? 'Purchase Order has no receivable line items.'
          : 'All ordered quantities have already been received for this Purchase Order.'),
    lineStatuses: lineStatuses,
    poGrns: poGrns,
    totalOrderedQty: totalOrderedQty,
    totalReceivedQty: totalReceivedQty,
    totalRemainingToReceiveQty: totalRemainingQty,
    receiptStatus: receiptStatus
  };
}

function buildPublicPoGrnSummaryList_(poGrns) {
  return (poGrns || []).map(function(g) {
    return {
      grnNumber: g.grnNumber || '',
      createdAt: g.createdAt || '',
      approvedAt: g.approvedAt || '',
      supplierInvoiceNo: g.supplierInvoiceNo || '',
      supplierInvoiceDate: g.supplierInvoiceDate || '',
      vehicleOrLrNo: g.vehicleOrLrNo || '',
      totalReceivedQty: g.totalReceivedQty || 0,
      status: g.status || 'APPROVED',
      autoApproved: Boolean(g.autoApproved !== false),
      receiptCompletedPo: Boolean(g.receiptCompletionFlag),
      hasInvoiceAttachment: Boolean(g.hasAttachment || g.attachmentFileId),
      lines: (g.lines || []).map(function(gl) {
        return {
          lineNo: gl.lineNo,
          description: gl.description || '',
          receivedQty: gl.receivedQty || 0,
          uom: gl.uom || "No's"
        };
      })
    };
  });
}

function getPublicPoGrnContext_(gsnInput, tokenInput, revInput) {
  var cleanGsn = purchaseTrim_(gsnInput).toUpperCase();
  var rl = checkPublicPoVerifyRateLimit_(cleanGsn || 'EMPTY');
  if (!rl.allowed) {
    if (rl.code === 'RATE_LIMIT_UNAVAILABLE') {
      return errorResponse_('RATE_LIMIT_UNAVAILABLE', 'Verification rate-limiting service is temporarily unavailable. Please try again shortly.');
    }
    return errorResponse_('RATE_LIMITED', 'Too many requests. Please wait a minute and try again.');
  }

  var resolved = resolveValidatedPublicPoForGrn_(gsnInput, tokenInput, revInput);
  if (!resolved.validToken || !resolved.matched) {
    return {
      ok: true,
      data: {
        grnEligible: false,
        reasonCode: resolved.reasonCode || 'INVALID_REFERENCE',
        grnDisabledReason: resolved.message || 'Record not found or invalid verification link.',
        gsn: '',
        poNumber: '',
        poDate: '',
        supplierName: '',
        deliveryDestination: '',
        currentStatus: 'INVALID_OR_NOT_FOUND',
        revisionNo: 0,
        isCurrentValidRevision: false,
        receiptStatus: 'NOT_ELIGIBLE',
        totalOrderedQty: 0,
        totalReceivedQty: 0,
        totalRemainingToReceiveQty: 0,
        items: [],
        priorGrns: []
      }
    };
  }

  var matched = resolved.matched;
  var allowDetails = Boolean(resolved.verificationResult === 'Valid');
  return {
    ok: true,
    data: {
      grnEligible: Boolean(resolved.grnEligible),
      reasonCode: resolved.reasonCode || 'ELIGIBLE',
      grnDisabledReason: resolved.grnEligible ? '' : (resolved.message || 'Goods receipt is currently disabled for this PO.'),
      gsn: matched.gsn || '',
      poNumber: matched.poNumber || '',
      poDate: matched.poDate || '',
      supplierName: matched.supplierLegalName || matched.supplierName || '',
      deliveryDestination: allowDetails
        ? (matched.shipTo || ((typeof KTPL_COMPANY_PROFILE !== 'undefined' && KTPL_COMPANY_PROFILE.shipTo) ? KTPL_COMPANY_PROFILE.shipTo : 'Karthigeya Tool Room'))
        : '',
      currentStatus: matched.status || '',
      revisionNo: resolved.curRev || 0,
      isCurrentValidRevision: allowDetails && (resolved.scannedRev === null || resolved.scannedRev === resolved.curRev),
      receiptStatus: resolved.receiptStatus || (allowDetails ? 'NOT_RECEIVED' : 'NOT_ELIGIBLE'),
      totalOrderedQty: allowDetails ? (resolved.totalOrderedQty || 0) : 0,
      totalReceivedQty: allowDetails ? (resolved.totalReceivedQty || 0) : 0,
      totalRemainingToReceiveQty: allowDetails ? (resolved.totalRemainingToReceiveQty || 0) : 0,
      items: allowDetails ? (resolved.lineStatuses || []).map(function(ln) {
        return {
          poLineId: ln.poLineId,
          lineNo: ln.lineNo,
          description: ln.description,
          uom: ln.uom,
          orderedQty: ln.orderedQty,
          receivedQty: ln.receivedQty,
          outstandingQty: ln.outstandingQty
        };
      }) : [],
      priorGrns: allowDetails ? buildPublicPoGrnSummaryList_(resolved.poGrns || []) : []
    }
  };
}

function savePublicGrnInvoiceAttachment_(attPayload, gsn, poNumber) {
  attPayload = attPayload || {};
  var fileName = purchaseTrim_(attPayload.fileName);
  var mimeType = purchaseTrim_(attPayload.mimeType).toLowerCase();
  var b64 = purchaseTrim_(attPayload.base64Data);
  if (!fileName && !b64) return { ok: true, skipped: true, attachmentFileId: '', attachmentName: '', attachmentMimeType: '' };

  var allowedMimes = ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg'];
  if (!fileName || !b64 || allowedMimes.indexOf(mimeType) === -1) {
    return { ok: false, error: errorResponse_('INVALID_ATTACHMENT', 'Supplier invoice copy must be a valid PDF, PNG, or JPEG file.') };
  }
  if (typeof validateUploadedFileContent_ === 'function') {
    var chk = validateUploadedFileContent_({
      fileName: fileName,
      mimeType: mimeType,
      base64Data: b64,
      allowedKinds: ['PDF', 'PNG', 'JPEG'],
      requireExtension: true,
      requireBase64: true
    });
    if (!chk.ok) return { ok: false, error: chk.error };
    var bytes = chk.bytes;
  } else {
    return { ok: false, error: errorResponse_('SECURITY_SERVICE_UNAVAILABLE', 'Upload validation service is unavailable.') };
  }

  var policy = (typeof getPurchasePolicyConfig_ === 'function') ? getPurchasePolicyConfig_() : null;
  if (!policy || !policy.attachmentsFolderId) {
    return {
      ok: false,
      error: errorResponse_('ATTACHMENT_FOLDER_NOT_CONFIGURED',
        'Private attachment Drive folder is not configured; cannot store supplier invoice attachment securely.')
    };
  }
  if (typeof DriveApp === 'undefined' || !DriveApp || typeof DriveApp.getFolderById !== 'function') {
    return {
      ok: false,
      error: errorResponse_('DRIVE_UNAVAILABLE', 'Google Drive service is unavailable in this environment.')
    };
  }

  var folder = null;
  try {
    folder = DriveApp.getFolderById(policy.attachmentsFolderId);
  } catch (eFol) {
    return { ok: false, error: errorResponse_('ATTACHMENT_FOLDER_UNAVAILABLE', 'Configured private attachments folder could not be accessed.') };
  }
  if (!folder) {
    return { ok: false, error: errorResponse_('ATTACHMENT_FOLDER_UNAVAILABLE', 'Configured private attachments folder was not found.') };
  }

  var safeName = ('GRN_' + purchaseTrim_(poNumber || gsn).replace(/[^A-Za-z0-9._-]+/g, '_') + '_' + fileName.replace(/[\\/:*?"<>|]+/g, '_')).slice(0, 140);
  var blob = Utilities.newBlob(bytes, mimeType === 'image/jpg' ? 'image/jpeg' : mimeType, safeName);
  var file = folder.createFile(blob);
  if (!file) {
    return { ok: false, error: errorResponse_('DRIVE_UNAVAILABLE', 'Unable to store supplier invoice attachment securely.') };
  }

  if (typeof file.setSharing === 'function' && DriveApp.Access && DriveApp.Permission) {
    try {
      file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    } catch (eAcl) {
      try { if (typeof file.setTrashed === 'function') file.setTrashed(true); } catch (eTr) {}
      return { ok: false, error: errorResponse_('ATTACHMENT_ACL_FAILED', 'Failed to enforce private Drive access controls on uploaded supplier invoice.') };
    }
  }

  var fileId = String(file.getId() || '');
  var nowIso = purchaseNowIso_();
  var metaMap = (typeof getPurchaseAttachmentMetaMap_ === 'function') ? getPurchaseAttachmentMetaMap_() : {};
  metaMap[fileId] = {
    fileId: fileId,
    fileName: (typeof file.getName === 'function' ? file.getName() : '') || safeName,
    mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
    folderId: policy.attachmentsFolderId,
    scope: 'GRN',
    uploadedBy: 'SECURITY_DESK_QR',
    uploadedVia: 'SECURITY_DESK_QR',
    uploadedAt: nowIso,
    entityType: 'GRN',
    entityId: ''
  };
  if (typeof savePurchaseAttachmentMetaMap_ === 'function') {
    savePurchaseAttachmentMetaMap_(metaMap);
  }

  return {
    ok: true,
    fileRef: file,
    attachmentFileId: fileId,
    attachmentName: (typeof file.getName === 'function' ? file.getName() : '') || safeName,
    attachmentMimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType
  };
}

function submitPublicPoGrn_(payload) {
  payload = payload || {};
  var cleanGsn = purchaseTrim_(payload.gsn).toUpperCase();
  var cleanVt = purchaseTrim_(payload.verificationToken);
  var rawRevStr = (payload.revisionNo !== undefined && payload.revisionNo !== null)
    ? purchaseTrim_(payload.revisionNo)
    : ((payload.rev !== undefined && payload.rev !== null) ? purchaseTrim_(payload.rev) : '');

  var rl = checkPublicPoGrnRateLimit_(cleanGsn || 'EMPTY');
  if (!rl.allowed) {
    emitPublicQrSecurityEvent_(
      rl.code === 'RATE_LIMIT_UNAVAILABLE' ? 'RATE_LIMIT_UNAVAILABLE' : 'PUBLIC_QR_GRN_RATE_LIMITED',
      'WARN',
      'Blocked anonymous GRN submission (' + (rl.code || 'RATE_LIMITED') + ').',
      { gsnPrefix: cleanGsn ? cleanGsn.slice(0, 18) : 'EMPTY', reason: rl.code || 'RATE_LIMITED' }
    );
    if (rl.code === 'RATE_LIMIT_UNAVAILABLE') {
      return errorResponse_('RATE_LIMIT_UNAVAILABLE', 'GRN rate-limiting service is temporarily unavailable. Please retry shortly.');
    }
    return errorResponse_('RATE_LIMITED', 'Too many GRN submissions. Please wait a minute and retry.');
  }

  if (payload.confirmSubmission !== true) {
    return errorResponse_('CONFIRMATION_REQUIRED', 'Please review the quantities entered and confirm submission before generating a GRN.');
  }

  var idemKey = purchaseTrim_(payload.idempotencyKey || payload.clientSubmissionId);
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(idemKey)) {
    return errorResponse_('INVALID_INPUT', 'A valid submission reference key (idempotencyKey) is required.');
  }

  var supplierInvoiceNo = purchaseTrim_(payload.supplierInvoiceNo || payload.invoiceNo);
  var rawInvDate = purchaseTrim_(payload.supplierInvoiceDate || payload.invoiceDate);
  var supplierInvoiceDate = parsePurchaseDateIso_(rawInvDate);
  if (rawInvDate && !supplierInvoiceDate) {
    return errorResponse_('INVALID_INPUT', 'Supplier Invoice Date must be in YYYY-MM-DD format.');
  }
  var vehicleOrLrNo = purchaseTrim_(payload.vehicleOrLrNo || payload.vehicleNo);
  var deliveryRemarks = purchaseTrim_(payload.deliveryRemarks || payload.remarks);
  if (typeof validateFreeTextFields_ === 'function') {
    var grnTxtErr = validateFreeTextFields_([
      [supplierInvoiceNo, 'Supplier Invoice No', 80, false],
      [vehicleOrLrNo, 'Vehicle / LR No', 60, false],
      [deliveryRemarks, 'Receiving Remarks', 500, true]
    ]);
    if (grnTxtErr) return grnTxtErr;
  }

  var rawAtt = payload.supplierInvoiceAttachment;
  if (rawAtt && (rawAtt.base64Data || rawAtt.fileName)) {
    if (typeof validateUploadedFileContent_ !== 'function') {
      return errorResponse_('SECURITY_SERVICE_UNAVAILABLE', 'Upload validation service is unavailable.');
    }
    var preAttChk = validateUploadedFileContent_({
      fileName: purchaseTrim_(rawAtt.fileName),
      mimeType: purchaseTrim_(rawAtt.mimeType).toLowerCase(),
      base64Data: purchaseTrim_(rawAtt.base64Data),
      allowedKinds: ['PDF', 'PNG', 'JPEG'],
      requireExtension: true,
      requireBase64: true
    });
    if (!preAttChk.ok) {
      emitPublicQrSecurityEvent_('PUBLIC_QR_GRN_ATTACHMENT_REJECTED', 'WARN',
        'Blocked invalid supplier invoice upload on anonymous GRN submission.',
        { gsnPrefix: cleanGsn ? cleanGsn.slice(0, 18) : 'EMPTY', errorCode: (preAttChk.error && preAttChk.error.error && preAttChk.error.error.code) || 'INVALID_UPLOAD' });
      return preAttChk.error;
    }
  }

  var reqLines = Array.isArray(payload.lines) ? payload.lines : [];
  if (reqLines.length === 0) {
    return errorResponse_('INVALID_INPUT', 'At least one PO line quantity must be submitted.');
  }
  if (reqLines.length > 200) {
    return errorResponse_('INVALID_INPUT', 'At most 200 GRN lines can be submitted per receipt.');
  }

  var seenReqKeys = {};
  var parsedEntries = [];
  var positiveCount = 0;
  for (var ri = 0; ri < reqLines.length; ri++) {
    var rlItem = reqLines[ri] || {};
    var reqLineId = purchaseTrim_(rlItem.poLineId);
    var reqLineNo = (rlItem.lineNo !== undefined && rlItem.lineNo !== null && String(rlItem.lineNo).trim() !== '')
      ? parseInt(String(rlItem.lineNo).trim(), 10)
      : NaN;
    if (!reqLineId && (!isFinite(reqLineNo) || reqLineNo <= 0)) {
      return errorResponse_('INVALID_INPUT', 'Each submitted GRN item must specify a valid PO line identifier.');
    }
    var dupKey = reqLineId ? ('ID:' + reqLineId) : ('NO:' + reqLineNo);
    if (seenReqKeys[dupKey]) {
      return errorResponse_('INVALID_INPUT', 'Duplicate line entry "' + dupKey + '" in GRN submission.');
    }
    seenReqKeys[dupKey] = true;

    var rawQty = rlItem.receiveQty !== undefined ? rlItem.receiveQty : rlItem.receivedQty;
    var qtyStr = (rawQty === null || rawQty === undefined) ? '' : String(rawQty).trim();
    if (qtyStr === '' || !/^-?\d+(?:\.\d{1,4})?$/.test(qtyStr)) {
      return errorResponse_('INVALID_QUANTITY', 'Received quantity for line ' + (isFinite(reqLineNo) ? ('#' + reqLineNo) : reqLineId) + ' must be a valid non-negative number.');
    }
    var qtyNum = Number(qtyStr);
    if (!isFinite(qtyNum) || qtyNum < 0 || qtyNum > 100000000) {
      return errorResponse_('INVALID_QUANTITY', 'Received quantity must be zero or greater.');
    }
    var cleanQty = purchaseRound2_(qtyNum);
    if (cleanQty > 0) positiveCount++;
    parsedEntries.push({
      poLineId: reqLineId,
      lineNo: isFinite(reqLineNo) ? reqLineNo : 0,
      receiveQty: cleanQty
    });
  }
  if (positiveCount === 0) {
    return errorResponse_('INVALID_QUANTITY', 'Enter a received quantity greater than 0 for at least one line item.');
  }

  var lock = null;
  var acquired = false;
  try {
    lock = (typeof LockService !== 'undefined' && LockService && typeof LockService.getScriptLock === 'function')
      ? LockService.getScriptLock()
      : null;
    acquired = Boolean(lock && typeof lock.tryLock === 'function' && lock.tryLock(10000));
  } catch (eLock) {
    acquired = false;
  }
  if (!acquired) {
    return errorResponse_('CONCURRENT_LOCKED', 'Another receipt submission is in progress for KTPL POs. Please retry shortly.');
  }

  try {
    var allOrders = loadAllPurchaseOrders_();
    var allGrns = loadAllPurchaseGrns_();
    var resolved = resolveValidatedPublicPoForGrn_(cleanGsn, cleanVt, rawRevStr, allOrders, allGrns);
    if (!resolved.validToken || !resolved.matched) {
      emitPublicQrSecurityEvent_('PUBLIC_QR_GRN_TOKEN_REJECTED', 'WARN',
        'Rejected anonymous GRN submission due to invalid or revoked PO QR token.',
        { gsnPrefix: cleanGsn ? cleanGsn.slice(0, 18) : 'EMPTY', reasonCode: resolved.reasonCode || 'INVALID_REFERENCE' });
      return errorResponse_('INVALID_REFERENCE', resolved.message || 'Record not found or invalid verification link.');
    }

    var matched = resolved.matched;
    for (var di = 0; di < allGrns.length; di++) {
      var eg = allGrns[di];
      if (eg && eg.poId === matched.poId && eg.submissionIdempotencyKey && eg.submissionIdempotencyKey === idemKey) {
        var dupErr = errorResponse_('DUPLICATE_SUBMISSION',
          'Duplicate GRN submission ignored. Receipt was already recorded as GRN "' + eg.grnNumber + '".');
        dupErr.error.existingGrnNumber = eg.grnNumber;
        dupErr.error.existingStatus = eg.status;
        return dupErr;
      }
    }

    if (!resolved.grnEligible) {
      return errorResponse_(resolved.reasonCode || 'PO_NOT_ELIGIBLE',
        resolved.message || 'This Purchase Order is not eligible for goods receipt.');
    }

    var statusById = {};
    var statusByNo = {};
    (resolved.lineStatuses || []).forEach(function(ls) {
      if (ls.poLineId) statusById[ls.poLineId] = ls;
      if (ls.lineNo) statusByNo[String(ls.lineNo)] = ls;
    });

    var resolvedEntriesByLineId = {};
    for (var pe = 0; pe < parsedEntries.length; pe++) {
      var ent = parsedEntries[pe];
      var lsMatch = (ent.poLineId && statusById[ent.poLineId]) || (ent.lineNo && statusByNo[String(ent.lineNo)]) || null;
      if (!lsMatch) {
        return errorResponse_('INVALID_LINE', 'Submitted PO line does not belong to Purchase Order "' + (matched.poNumber || matched.gsn) + '".');
      }
      if (resolvedEntriesByLineId[lsMatch.poLineId] !== undefined) {
        return errorResponse_('INVALID_INPUT', 'Duplicate line entry for PO line #' + lsMatch.lineNo + '.');
      }
      if (ent.receiveQty > lsMatch.outstandingQty + 0.0001) {
        emitPublicQrSecurityEvent_('PUBLIC_QR_GRN_OVER_RECEIPT_BLOCKED', 'WARN',
          'Blocked anonymous GRN submission exceeding remaining PO quantity.',
          { gsnPrefix: cleanGsn ? cleanGsn.slice(0, 18) : 'EMPTY', poId: matched.poId, lineNo: lsMatch.lineNo });
        return errorResponse_('QTY_EXCEEDS_OUTSTANDING',
          'Quantity ' + ent.receiveQty + ' for "' + lsMatch.description + '" exceeds outstanding quantity (' + lsMatch.outstandingQty + ' ' + lsMatch.uom + '). Over-receipts are not allowed.');
      }
      resolvedEntriesByLineId[lsMatch.poLineId] = ent.receiveQty;
    }

    var nowIso = purchaseNowIso_();
    var updatedPo = JSON.parse(JSON.stringify(matched));
    var grnLinesOut = [];
    var totalGrnReceivedNow = 0;

    (updatedPo.lines || []).forEach(function(poLn, idx) {
      var lnId = poLn.poLineId || ('POL-' + updatedPo.poId + '-' + (poLn.lineNo || (idx + 1)));
      var lsInfo = statusById[lnId] || statusByNo[String(poLn.lineNo || (idx + 1))] || { orderedQty: Number(poLn.poQty) || 0, receivedQty: Number(poLn.receivedQty) || 0 };
      var recvNow = resolvedEntriesByLineId[lnId] || 0;
      var newLineRec = Math.min(lsInfo.orderedQty, purchaseRound2_(lsInfo.receivedQty + recvNow));
      var newLineOut = Math.max(0, purchaseRound2_(lsInfo.orderedQty - newLineRec));
      poLn.receivedQty = newLineRec;
      poLn.remainingToReceiveQty = newLineOut;
      if (recvNow > 0) {
        totalGrnReceivedNow = purchaseRound2_(totalGrnReceivedNow + recvNow);
        grnLinesOut.push({
          poLineId: lnId,
          lineNo: poLn.lineNo || (idx + 1),
          description: poLn.description || '',
          uom: poLn.uom || "No's",
          orderedQty: lsInfo.orderedQty,
          previouslyReceivedQty: lsInfo.receivedQty,
          receivedQty: recvNow,
          outstandingAfterQty: newLineOut
        });
      }
    });

    if (grnLinesOut.length === 0 || totalGrnReceivedNow <= 0) {
      return errorResponse_('INVALID_QUANTITY', 'At least one PO line must have a positive received quantity.');
    }

    var attSaveRes = (rawAtt && (rawAtt.base64Data || rawAtt.fileName))
      ? savePublicGrnInvoiceAttachment_(rawAtt, cleanGsn, matched.poNumber || matched.poId)
      : { ok: true, skipped: true, attachmentFileId: '', attachmentName: '', attachmentMimeType: '' };
    if (!attSaveRes.ok) {
      return attSaveRes.error;
    }

    var cleanupUploadedAttachment = function() {
      if (attSaveRes.attachmentFileId && typeof unregisterPurchaseAttachmentMeta_ === 'function') {
        try { unregisterPurchaseAttachmentMeta_(attSaveRes.attachmentFileId); } catch (eUnreg) {}
      }
      if (attSaveRes.fileRef && typeof attSaveRes.fileRef.setTrashed === 'function') {
        try { attSaveRes.fileRef.setTrashed(true); } catch (eTrAtt) {}
      }
    };

    var props = PropertiesService.getScriptProperties();
    var counterKeyGrn = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.PURCHASE_GRN_COUNTER)
      ? PROP_KEYS.PURCHASE_GRN_COUNTER
      : 'PURCHASE_GRN_COUNTER';
    var prevGrnCounter = null;
    try { prevGrnCounter = props.getProperty(counterKeyGrn); } catch (eSnapCnt) {}

    var idAlloc = null;
    try {
      idAlloc = allocateUniqueGrnIdentity_(allGrns, supplierInvoiceDate || purchaseTodayIso_());
    } catch (eAlloc) {
      cleanupUploadedAttachment();
      return errorResponse_((eAlloc && eAlloc.code) ? eAlloc.code : 'SECURITY_SERVICE_UNAVAILABLE',
        'Unable to allocate a unique GRN number securely.');
    }

    var allLinesCompleteNow = (updatedPo.lines || []).length > 0 && (updatedPo.lines || []).every(function(l) {
      return (Number(l.remainingToReceiveQty) || 0) <= 0.0001;
    });
    if (!Array.isArray(updatedPo.linkedGrnIds)) updatedPo.linkedGrnIds = [];
    if (updatedPo.linkedGrnIds.indexOf(idAlloc.grnId) === -1) updatedPo.linkedGrnIds.push(idAlloc.grnId);
    updatedPo.receiptCompletedAt = allLinesCompleteNow ? (updatedPo.receiptCompletedAt || nowIso) : '';
    updatedPo.updatedAt = nowIso;
    // Note: Keep updatedPo.status intact (e.g. ISSUED / APPROVED) so pending billing and Finance clearance remain unblocked.

    var newGrn = normalizeGrnRecord_({
      grnId: idAlloc.grnId,
      grnNumber: idAlloc.grnNumber,
      poId: updatedPo.poId,
      poNumber: updatedPo.poNumber,
      gsn: cleanGsn,
      revisionNo: resolved.curRev || 0,
      supplierId: updatedPo.supplierId || '',
      supplierName: updatedPo.supplierLegalName || updatedPo.supplierName || '',
      supplierInvoiceNo: supplierInvoiceNo,
      supplierInvoiceDate: supplierInvoiceDate,
      vehicleOrLrNo: vehicleOrLrNo,
      deliveryRemarks: deliveryRemarks,
      lines: grnLinesOut,
      totalReceivedQty: totalGrnReceivedNow,
      receiptCompletionFlag: allLinesCompleteNow,
      status: 'APPROVED',
      autoApproved: true,
      approvedAt: nowIso,
      submissionSource: 'SECURITY_DESK_QR',
      sourceQrRef: cleanGsn + '@rev' + String(resolved.curRev || 0),
      submissionIdempotencyKey: idemKey,
      attachmentFileId: attSaveRes.attachmentFileId || '',
      attachmentName: attSaveRes.attachmentName || '',
      attachmentMimeType: attSaveRes.attachmentMimeType || '',
      createdAt: nowIso,
      updatedAt: nowIso
    });

    var propKeyGrn = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.PURCHASE_GRNS_STORE)
      ? PROP_KEYS.PURCHASE_GRNS_STORE
      : 'PURCHASE_GRNS_STORE';
    var prevGrnsProp = null;
    try { prevGrnsProp = props.getProperty(propKeyGrn); } catch (eSnapG) {}

    var rollbackGrnCounter = function() {
      try {
        if (prevGrnCounter !== null && prevGrnCounter !== undefined) props.setProperty(counterKeyGrn, prevGrnCounter);
        else props.deleteProperty(counterKeyGrn);
      } catch (eRbCnt) {}
    };

    var grnPersistRes = persistPurchaseGrn_(newGrn, allGrns);
    if (!grnPersistRes || !grnPersistRes.ok) {
      rollbackGrnCounter();
      cleanupUploadedAttachment();
      return (grnPersistRes && grnPersistRes.error) || errorResponse_('PERSISTENCE_FAILED', 'Unable to save Goods Receipt Note.');
    }

    var poPersistRes = persistPurchaseOrderWithLines_(updatedPo, allOrders);
    if (!poPersistRes || !poPersistRes.ok) {
      try {
        if (prevGrnsProp !== null && prevGrnsProp !== undefined) props.setProperty(propKeyGrn, prevGrnsProp);
        else props.deleteProperty(propKeyGrn);
      } catch (eRbGrn) {}
      deleteGrnSheetRowById_(newGrn.grnId);
      rollbackGrnCounter();
      cleanupUploadedAttachment();
      return (poPersistRes && poPersistRes.error) || errorResponse_('PERSISTENCE_FAILED', 'Unable to update PO received quantities cleanly.');
    }

    if (attSaveRes.attachmentFileId && typeof bindAttachmentMetaToRecord_ === 'function') {
      bindAttachmentMetaToRecord_([attSaveRes.attachmentFileId], 'GRN', newGrn.grnId, updatedPo.buyerDepartment || '');
    }

    var savedPo = poPersistRes.data || normalizePurchaseOrderRecord_(updatedPo);
    try {
      appendPurchaseAuditEvent_(
        { email: 'PUBLIC_SECURITY_DESK_QR', role: 'ANONYMOUS_QR' },
        'GRN',
        newGrn.grnId,
        'GRN_AUTO_APPROVED_QR',
        'RECEIVING',
        'APPROVED',
        totalGrnReceivedNow,
        updatedPo.poId + ',' + (updatedPo.poNumber || '') + ',' + newGrn.grnNumber,
        'Security-desk QR GRN ' + newGrn.grnNumber + ' auto-approved for PO ' + (updatedPo.poNumber || updatedPo.poId) +
          ' (total qty ' + totalGrnReceivedNow + ', source QR ' + newGrn.sourceQrRef + ', no login required).'
      );
      if (typeof recordSecurityEvent_ === 'function') {
        recordSecurityEvent_({
          category: 'PROCUREMENT',
          eventType: 'PUBLIC_QR_GRN_CREATED',
          severity: 'INFO',
          outcome: 'SUCCESS',
          actor: 'PUBLIC_SECURITY_DESK_QR',
          actorKnown: false,
          actorRole: 'ANONYMOUS_QR',
          targetEntity: 'GRN',
          resourceId: newGrn.grnId,
          summary: 'Auto-approved security-desk GRN ' + newGrn.grnNumber + ' for PO ' + (updatedPo.poNumber || updatedPo.poId) + '.',
          meta: { poId: updatedPo.poId, totalReceivedQty: totalGrnReceivedNow, receiptStatus: savedPo.receiptStatus }
        });
      }
    } catch (eAud) {}

    return {
      ok: true,
      data: {
        grnNumber: newGrn.grnNumber,
        poNumber: updatedPo.poNumber || '',
        gsn: cleanGsn,
        status: newGrn.status,
        autoApproved: true,
        approvedAt: newGrn.approvedAt,
        createdAt: newGrn.createdAt,
        sourceQrRef: newGrn.sourceQrRef,
        supplierInvoiceNo: newGrn.supplierInvoiceNo,
        supplierInvoiceDate: newGrn.supplierInvoiceDate,
        vehicleOrLrNo: newGrn.vehicleOrLrNo,
        hasInvoiceAttachment: Boolean(newGrn.attachmentFileId),
        totalReceivedQty: newGrn.totalReceivedQty,
        receiptCompletedPo: allLinesCompleteNow,
        lines: grnLinesOut,
        updatedPoSummary: {
          totalOrderedQty: savedPo.totalPoQty || 0,
          totalReceivedQty: savedPo.totalReceivedQty || 0,
          totalRemainingToReceiveQty: savedPo.remainingToReceiveQty || 0,
          receiptStatus: savedPo.receiptStatus || (allLinesCompleteNow ? 'FULLY_RECEIVED' : 'PARTIALLY_RECEIVED'),
          grnEligible: !allLinesCompleteNow
        }
      },
      message: 'GRN ' + newGrn.grnNumber + ' created and automatically approved.'
    };
  } finally {
    try { lock.releaseLock(); } catch (eRelMain) {}
  }
}

// ─── Module 5: Issued Purchase Order PDF Generation & Supplier Email Dispatch ─

var PO_ISSUANCE_EMAIL_BODY_ = [
  'Dear Sir/Madam,',
  '',
  'Please find the attached purchase document for your reference.',
  '',
  'This is an auto-generated mail. Please do not reply.',
  '',
  'Disclaimer: The information contained and transmitted by this EMAIL is proprietary to KTPL and is intended for use only by the individual or entity to which it is addressed, and may contain information that is privileged, confidential or exempt from disclosure under applicable law. If this is a forwarded message, the content of this E-MAIL may not have been sent with the authority of the Company. If you are not the intended recipient, an agent of the intended recipient or a person responsible for delivering the information to the named recipient, you are notified that any use, distribution, transmission, printing, copying or dissemination of this information in any way or manner is strictly prohibited. If you have received this communication in error, please delete this mail.'
].join('\n');

function escapePoPdfHtml_(val) {
  return String(val === null || val === undefined ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatPoPdfInr_(val) {
  var num = Number(val);
  if (!isFinite(num)) num = 0;
  try {
    return num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  } catch (eFmt) {
    return num.toFixed(2);
  }
}

function formatPoPdfSignerNameNoEmail_(raw) {
  var s = purchaseTrim_(raw);
  if (!s) return '';
  if (s.indexOf('@') === -1) return s;
  var local = s.split('@')[0] || '';
  return local.split(/[._-]+/).filter(Boolean).map(function(w) {
    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  }).join(' ');
}

function resolveServerPoSignatureStageDisplay_(po, stageKey) {
  po = po || {};
  if (stageKey === 'PREPARED') {
    var completedP = Boolean(po.preparedAt || (po.poId && po.preparedName));
    var nameP = formatPoPdfSignerNameNoEmail_(po.preparedName || po.preparedBy);
    var roleP = purchaseTrim_(po.preparedRole);
    if (!completedP && !nameP) return { completed: false, header: 'Prepared By', name: '', actionRole: '', date: '' };
    return {
      completed: true,
      header: 'Prepared By',
      name: nameP || 'Authorized Preparer',
      actionRole: roleP ? ('Prepared by \u2014 ' + roleP) : 'Prepared',
      date: po.preparedAt ? String(po.preparedAt).slice(0, 10) : ''
    };
  }
  if (stageKey === 'CHECKED') {
    var completedC = Boolean(po.financeCheckedAt && (po.financeCheckedName || po.financeCheckedBy));
    if (!completedC) return { completed: false, header: 'Checked By', name: '', actionRole: '', date: '' };
    return {
      completed: true,
      header: 'Checked By',
      name: formatPoPdfSignerNameNoEmail_(po.financeCheckedName || po.financeCheckedBy),
      actionRole: 'Checked by \u2014 ' + (purchaseTrim_(po.financeCheckedRole) || 'Finance Head'),
      date: String(po.financeCheckedAt).slice(0, 10)
    };
  }
  if (stageKey === 'PLANT_HEAD') {
    var completedPh = Boolean(po.plantHeadApprovedAt && (po.plantHeadApprovedName || po.plantHeadApprovedBy));
    if (!completedPh) return { completed: false, header: 'Approved By (Plant Head)', name: '', actionRole: '', date: '' };
    return {
      completed: true,
      header: 'Approved By (Plant Head)',
      name: formatPoPdfSignerNameNoEmail_(po.plantHeadApprovedName || po.plantHeadApprovedBy),
      actionRole: 'Approved by \u2014 ' + (purchaseTrim_(po.plantHeadApprovedRole) || 'Plant Head'),
      date: String(po.plantHeadApprovedAt).slice(0, 10)
    };
  }
  var completedD = Boolean(po.directorAuthorizedAt && (po.directorAuthorizedName || po.directorAuthorizedBy));
  if (!completedD) return { completed: false, header: 'Approved By (Director)', name: '', actionRole: '', date: '' };
  return {
    completed: true,
    header: 'Approved By (Director)',
    name: formatPoPdfSignerNameNoEmail_(po.directorAuthorizedName || po.directorAuthorizedBy),
    actionRole: 'Approved by \u2014 ' + (purchaseTrim_(po.directorAuthorizedRole) || 'Director'),
    date: String(po.directorAuthorizedAt).slice(0, 10)
  };
}

function generateServerPoQrMatrix_(text) {
  var bytes = [];
  var s = String(text || '');
  for (var i = 0; i < s.length; i++) {
    var code = s.charCodeAt(i);
    if (code < 128) bytes.push(code);
    else if (code < 2048) { bytes.push(192 | (code >> 6)); bytes.push(128 | (code & 63)); }
    else { bytes.push(224 | (code >> 12)); bytes.push(128 | ((code >> 6) & 63)); bytes.push(128 | (code & 63)); }
  }
  var VERSIONS = [
    null,
    [19, 7, 1, 19, 0, 0, []],
    [34, 10, 1, 34, 0, 0, [6, 18]],
    [55, 15, 1, 55, 0, 0, [6, 22]],
    [80, 20, 1, 80, 0, 0, [6, 26]],
    [108, 26, 1, 108, 0, 0, [6, 30]],
    [136, 18, 2, 68, 0, 0, [6, 34]],
    [156, 20, 2, 78, 0, 0, [6, 22, 38]],
    [194, 24, 2, 97, 0, 0, [6, 24, 42]],
    [232, 30, 2, 116, 0, 0, [6, 26, 46]],
    [274, 18, 2, 68, 2, 69, [6, 28, 50]]
  ];
  var ver = 1;
  for (; ver <= 10; ver++) {
    var capBits = VERSIONS[ver][0] * 8;
    var hdrBits = ver < 10 ? 12 : 20;
    if (bytes.length * 8 + hdrBits <= capBits) break;
  }
  if (ver > 10) ver = 10;
  var spec = VERSIONS[ver];
  var totalDataBytes = spec[0];
  var eccLen = spec[1];

  var GF_EXP = new Array(512);
  var GF_LOG = new Array(256);
  var x = 1;
  for (var gi = 0; gi < 255; gi++) {
    GF_EXP[gi] = x;
    GF_EXP[gi + 255] = x;
    GF_LOG[x] = gi;
    x <<= 1;
    if (x & 256) x ^= 0x11D;
  }
  function gfMul(a, b) { return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]; }
  function rsGenPoly(deg) {
    var g = [1];
    for (var r1 = 0; r1 < deg; r1++) {
      var next = [];
      for (var z = 0; z < g.length + 1; z++) next.push(0);
      for (var j1 = 0; j1 < g.length; j1++) {
        next[j1] ^= g[j1];
        next[j1 + 1] ^= gfMul(g[j1], GF_EXP[r1]);
      }
      g = next;
    }
    return g;
  }
  function rsEncode(data, nEcc) {
    var gen = rsGenPoly(nEcc);
    var res = [];
    for (var z2 = 0; z2 < nEcc; z2++) res.push(0);
    for (var i2 = 0; i2 < data.length; i2++) {
      var factor = data[i2] ^ res[0];
      res.shift();
      res.push(0);
      if (factor !== 0) {
        for (var j2 = 0; j2 < nEcc; j2++) res[j2] ^= gfMul(gen[j2 + 1], factor);
      }
    }
    return res;
  }

  var bits = [];
  function pushBits(val, count) {
    for (var b = count - 1; b >= 0; b--) bits.push((val >> b) & 1);
  }
  pushBits(4, 4);
  pushBits(bytes.length, ver < 10 ? 8 : 16);
  for (var bi = 0; bi < bytes.length && bits.length < totalDataBytes * 8; bi++) pushBits(bytes[bi], 8);
  var maxBits = totalDataBytes * 8;
  for (var t = 0; t < 4 && bits.length < maxBits; t++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  var padBytes = [0xEC, 0x11];
  var pIdx = 0;
  while (bits.length < maxBits) { pushBits(padBytes[pIdx % 2], 8); pIdx++; }

  var codewords = [];
  for (var ci = 0; ci < bits.length; ci += 8) {
    var cVal = 0;
    for (var b2 = 0; b2 < 8; b2++) cVal = (cVal << 1) | bits[ci + b2];
    codewords.push(cVal);
  }
  var blocks = [];
  var eccBlocks = [];
  var offset = 0;
  for (var b1 = 0; b1 < spec[2]; b1++) {
    var blk = codewords.slice(offset, offset + spec[3]);
    blocks.push(blk);
    eccBlocks.push(rsEncode(blk, eccLen));
    offset += spec[3];
  }
  for (var b3 = 0; b3 < spec[4]; b3++) {
    var blk2 = codewords.slice(offset, offset + spec[5]);
    blocks.push(blk2);
    eccBlocks.push(rsEncode(blk2, eccLen));
    offset += spec[5];
  }
  var finalStream = [];
  var maxDataLen = Math.max(spec[3], spec[5]);
  for (var k = 0; k < maxDataLen; k++) {
    for (var bl = 0; bl < blocks.length; bl++) { if (k < blocks[bl].length) finalStream.push(blocks[bl][k]); }
  }
  for (var ek = 0; ek < eccLen; ek++) {
    for (var bl2 = 0; bl2 < eccBlocks.length; bl2++) finalStream.push(eccBlocks[bl2][ek]);
  }

  var size = ver * 4 + 17;
  var mod = [];
  var isFunc = [];
  for (var r = 0; r < size; r++) {
    var mr = [], fr = [];
    for (var c = 0; c < size; c++) { mr.push(0); fr.push(false); }
    mod.push(mr);
    isFunc.push(fr);
  }
  function setFunc(rr, cc, v) {
    if (rr >= 0 && rr < size && cc >= 0 && cc < size) { mod[rr][cc] = v ? 1 : 0; isFunc[rr][cc] = true; }
  }
  function drawFinder(top, left) {
    for (var dr = -1; dr <= 7; dr++) {
      for (var dc = -1; dc <= 7; dc++) {
        var rr = top + dr, cc = left + dc;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        var inSep = (dr === -1 || dr === 7 || dc === -1 || dc === 7);
        var inOuter = (dr === 0 || dr === 6 || dc === 0 || dc === 6);
        var inCenter = (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
        setFunc(rr, cc, !inSep && (inOuter || inCenter));
      }
    }
  }
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);
  for (var tp = 8; tp < size - 8; tp++) { setFunc(6, tp, tp % 2 === 0); setFunc(tp, 6, tp % 2 === 0); }
  var align = spec[6];
  for (var ai = 0; ai < align.length; ai++) {
    for (var aj = 0; aj < align.length; aj++) {
      var ar = align[ai], ac = align[aj];
      if ((ar <= 8 && ac <= 8) || (ar <= 8 && ac >= size - 9) || (ar >= size - 9 && ac <= 8)) continue;
      for (var dr2 = -2; dr2 <= 2; dr2++) {
        for (var dc2 = -2; dc2 <= 2; dc2++) {
          setFunc(ar + dr2, ac + dc2, Math.max(Math.abs(dr2), Math.abs(dc2)) === 2 || (dr2 === 0 && dc2 === 0));
        }
      }
    }
  }
  setFunc(4 * ver + 9, 8, true);
  for (var fi = 0; fi <= 8; fi++) { if (fi !== 6) { isFunc[8][fi] = true; isFunc[fi][8] = true; } }
  for (var fi2 = 0; fi2 < 8; fi2++) { isFunc[8][size - 1 - fi2] = true; isFunc[size - 1 - fi2][8] = true; }
  if (ver >= 7) {
    var vRem = ver;
    for (var vb = 0; vb < 12; vb++) vRem = (vRem << 1) ^ ((vRem >> 11) * 0x1F25);
    var vCode = (ver << 12) | vRem;
    for (var vi = 0; vi < 18; vi++) {
      var bit = (vCode >> vi) & 1;
      var va = Math.floor(vi / 3), vc = vi % 3;
      setFunc(va, size - 11 + vc, bit);
      setFunc(size - 11 + vc, va, bit);
    }
  }

  var bitIdx = 0;
  var totalStreamBits = finalStream.length * 8;
  var col = size - 1;
  var dir = -1;
  while (col > 0) {
    if (col === 6) col--;
    for (var step = 0; step < size; step++) {
      var rPos = (dir === -1) ? (size - 1 - step) : step;
      for (var dc3 = 0; dc3 < 2; dc3++) {
        var cPos = col - dc3;
        if (!isFunc[rPos][cPos]) {
          var bVal = 0;
          if (bitIdx < totalStreamBits) { bVal = (finalStream[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1; bitIdx++; }
          mod[rPos][cPos] = bVal;
        }
      }
    }
    dir = -dir;
    col -= 2;
  }

  function applyFormat(mGrid, maskId) {
    var fmtData = (1 << 3) | maskId;
    var rem = fmtData;
    for (var b = 0; b < 10; b++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    var fmt = ((fmtData << 10) | rem) ^ 0x5412;
    for (var i3 = 0; i3 <= 5; i3++) {
      mGrid[8][i3] = (fmt >> (14 - i3)) & 1;
      mGrid[size - 1 - i3][8] = (fmt >> (14 - i3)) & 1;
    }
    mGrid[8][7] = (fmt >> 8) & 1;
    mGrid[size - 7][8] = (fmt >> 8) & 1;
    mGrid[8][8] = (fmt >> 7) & 1;
    mGrid[7][8] = (fmt >> 6) & 1;
    for (var j3 = 0; j3 < 6; j3++) mGrid[5 - j3][8] = (fmt >> (5 - j3)) & 1;
    for (var k2 = 0; k2 < 8; k2++) mGrid[8][size - 8 + k2] = (fmt >> (7 - k2)) & 1;
  }
  function maskBit(maskId, r, c) {
    if (maskId === 0) return (r + c) % 2 === 0;
    if (maskId === 1) return r % 2 === 0;
    if (maskId === 2) return c % 3 === 0;
    if (maskId === 3) return (r + c) % 3 === 0;
    if (maskId === 4) return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    if (maskId === 5) return ((r * c) % 2 + (r * c) % 3) === 0;
    if (maskId === 6) return (((r * c) % 2 + (r * c) % 3) % 2) === 0;
    return (((r + c) % 2 + (r * c) % 3) % 2) === 0;
  }
  function penaltyScore(g) {
    var pen = 0;
    for (var r = 0; r < size; r++) {
      var run = 1;
      for (var c = 1; c < size; c++) {
        if (g[r][c] === g[r][c - 1]) { run++; if (run === 5) pen += 3; else if (run > 5) pen += 1; } else run = 1;
      }
    }
    for (var c = 0; c < size; c++) {
      var run2 = 1;
      for (var r = 1; r < size; r++) {
        if (g[r][c] === g[r - 1][c]) { run2++; if (run2 === 5) pen += 3; else if (run2 > 5) pen += 1; } else run2 = 1;
      }
    }
    return pen;
  }

  var bestGrid = null;
  var bestScore = 1e9;
  for (var mId = 0; mId < 8; mId++) {
    var cand = mod.map(function(row, rr) {
      return row.map(function(v, cc) { return isFunc[rr][cc] ? v : (v ^ (maskBit(mId, rr, cc) ? 1 : 0)); });
    });
    applyFormat(cand, mId);
    var sc = penaltyScore(cand);
    if (sc < bestScore) { bestScore = sc; bestGrid = cand; }
  }
  return { version: ver, size: size, modules: bestGrid };
}

/**
 * Encodes a QR module matrix as a grayscale PNG (uncompressed/stored deflate) and returns raw bytes.
 * A real image survives Apps Script's HTML->PDF conversion, unlike thousands of tiny coloured table cells.
 */
function encodeServerQrPng_(modules, size) {
  var scale = 4, quiet = 4;
  var dim = (size + quiet * 2) * scale;
  var raw = [];
  for (var y = 0; y < dim; y++) {
    raw.push(0);
    var my = Math.floor(y / scale) - quiet;
    for (var x = 0; x < dim; x++) {
      var mx = Math.floor(x / scale) - quiet;
      var dark = my >= 0 && my < size && mx >= 0 && mx < size && modules[my][mx];
      raw.push(dark ? 0 : 255);
    }
  }
  var crcTable = [];
  for (var n = 0; n < 256; n++) {
    var cc = n;
    for (var k = 0; k < 8; k++) cc = (cc & 1) ? (0xEDB88320 ^ (cc >>> 1)) : (cc >>> 1);
    crcTable[n] = cc >>> 0;
  }
  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function be32(v) { return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]; }
  var a = 1, b = 0;
  for (var ai = 0; ai < raw.length; ai++) { a = (a + raw[ai]) % 65521; b = (b + a) % 65521; }
  var z = [0x78, 0x01];
  for (var pos = 0; pos < raw.length; pos += 65535) {
    var len = Math.min(65535, raw.length - pos);
    var last = (pos + len >= raw.length) ? 1 : 0;
    z.push(last, len & 255, (len >>> 8) & 255, (~len) & 255, ((~len) >>> 8) & 255);
    for (var zi = 0; zi < len; zi++) z.push(raw[pos + zi]);
  }
  z = z.concat(be32(((b << 16) | a) >>> 0));
  function chunk(type, data) {
    var t = [type.charCodeAt(0), type.charCodeAt(1), type.charCodeAt(2), type.charCodeAt(3)];
    var body = t.concat(data);
    return be32(data.length).concat(body, be32(crc32(body)));
  }
  var png = [137, 80, 78, 71, 13, 10, 26, 10]
    .concat(chunk('IHDR', be32(dim).concat(be32(dim), [8, 0, 0, 0, 0])))
    .concat(chunk('IDAT', z))
    .concat(chunk('IEND', []));
  return png.map(function(v) { return v > 127 ? v - 256 : v; });
}

function renderServerPoQrImageHtml_(url) {
  if (!url) return '';
  try {
    var qr = generateServerPoQrMatrix_(url);
    var bytes = encodeServerQrPng_(qr.modules, qr.size);
    var b64 = Utilities.base64Encode(bytes);
    return '<img src="data:image/png;base64,' + b64 + '" width="84" height="84" alt="PO QR" style="width:84px;height:84px;" />';
  } catch (eImg) {
    Logger.log('PurchaseOrders: QR PNG render failed: ' + (eImg && eImg.message ? eImg.message : 'unknown'));
    return '';
  }
}

function renderServerPoQrTableHtml_(url) {
  if (!url) return '';
  try {
    var qr = generateServerPoQrMatrix_(url);
    var s = qr.size;
    var cellPx = s > 41 ? 1.5 : 1.8;
    var out = '<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;background:#ffffff;border:3px solid #ffffff;outline:1px solid #cbd5e1;">';
    for (var r = 0; r < s; r++) {
      out += '<tr>';
      for (var c = 0; c < s; c++) {
        var bg = qr.modules[r][c] ? '#0f172a' : '#ffffff';
        out += '<td style="width:' + cellPx + 'px;height:' + cellPx + 'px;background:' + bg + ';padding:0;margin:0;border:0;font-size:1px;line-height:1px;"></td>';
      }
      out += '</tr>';
    }
    out += '</table>';
    return out;
  } catch (eQr) {
    return '';
  }
}

function buildServerPoVerificationUrl_(po) {
  if (!po || !po.poId || !po.gsn || !po.verificationToken) return '';
  var baseUrl = resolvePublicKtplWebAppUrl_();
  var rev = Math.max(0, Number(po.revisionNo) || 0);
  var sep = baseUrl.indexOf('?') !== -1 ? '&' : '?';
  return baseUrl + sep + 'verify=po&gsn=' + encodeURIComponent(po.gsn) +
    '&vt=' + encodeURIComponent(po.verificationToken) +
    '&rev=' + encodeURIComponent(String(rev));
}

function buildServerPoQuotationUrl_(po) {
  if (!po || !po.poId || !po.quotationAttachmentFileId) return '';
  var baseUrl = resolvePublicKtplWebAppUrl_();
  var sep = baseUrl.indexOf('?') !== -1 ? '&' : '?';
  return baseUrl + sep + 'view=po-quotation&poId=' + encodeURIComponent(po.poId);
}

/**
 * Generates the official A4 HTML representation of a final ISSUED KTPL Purchase Order
 * from the authoritative persisted PO record (never from client-supplied HTML/PDF).
 */
function buildPoLineBomDetailsText_(line) {
  var l = line || {};
  var parts = [];
  var bomKey = purchaseTrim_(l.bomStableKey);
  var partNo = purchaseTrim_(l.bomItemNo || l.partNumber);
  var section = purchaseTrim_(l.bomSection);
  var size = purchaseTrim_(l.finishedSize);
  var material = purchaseTrim_(l.material);
  if (bomKey) parts.push('BOM: ' + bomKey);
  if (partNo) parts.push('P No. ' + partNo);
  if (section) parts.push('Section: ' + section);
  if (size) parts.push('Size: ' + size);
  if (material) parts.push('Material: ' + material);
  return parts.join(' \u00b7 ');
}

/**
 * Resolves how the quotation stored for a PO can be reached by an EXTERNAL recipient (supplier).
 * - publicUrl: direct Drive link, only when the file is already shared as anyone / anyone-with-link.
 *   (Sharing is never changed automatically; the private attachments folder stays private.)
 * - blob: the real uploaded file, to be attached to the email when no public link exists.
 * Never throws; returns { hasFile:false } when the PO has no quotation or Drive cannot open it.
 */
function resolveServerPoQuotationAccess_(po) {
  var out = { hasFile: false, name: '', publicUrl: '', blob: null, tooLarge: false, error: '' };
  if (!po || !po.quotationAttachmentFileId) return out;
  out.name = purchaseTrim_(po.quotationAttachmentName) || 'Quotation';
  if (typeof DriveApp === 'undefined' || !DriveApp || typeof DriveApp.getFileById !== 'function') {
    out.error = 'DriveApp unavailable';
    return out;
  }
  try {
    var file = DriveApp.getFileById(po.quotationAttachmentFileId);
    out.hasFile = true;
    try {
      var acc = file.getSharingAccess();
      var accStr = String(acc);
      if (accStr === 'ANYONE' || accStr === 'ANYONE_WITH_LINK') {
        out.publicUrl = 'https://drive.google.com/file/d/' + encodeURIComponent(po.quotationAttachmentFileId) + '/view';
      }
    } catch (eShare) {}
    var size = 0;
    try { size = Number(file.getSize()) || 0; } catch (eSize) {}
    if (size > 18 * 1024 * 1024) {
      out.tooLarge = true;
    } else {
      var blob = file.getBlob();
      if (blob && typeof blob.setName === 'function') blob.setName(out.name);
      out.blob = blob;
    }
  } catch (eDrive) {
    out.error = (eDrive && eDrive.message) ? String(eDrive.message).slice(0, 160) : 'Drive access failed';
    out.hasFile = false;
  }
  return out;
}

function buildIssuedPoPdfHtml_(po, quotCtx, pdfOptions) {
  quotCtx = quotCtx || resolveServerPoQuotationAccess_(po);
  pdfOptions = pdfOptions || {};
  var annexurePricingMode = (purchaseTrim_(pdfOptions.annexurePricingMode || po.annexurePricingMode).toUpperCase() === 'WITHOUT_COST')
    ? 'WITHOUT_COST'
    : 'WITH_COST';
  var includeAnnexure = pdfOptions.includeAnnexure !== false;
  var singleAnnexureCode = purchaseTrim_(pdfOptions.annexureCode).toUpperCase();
  var co = (typeof KTPL_COMPANY_PROFILE !== 'undefined' && KTPL_COMPANY_PROFILE) ? KTPL_COMPANY_PROFILE : {
    legalName: 'KARTHIGEYA TOOLROOM PVT.LTD.',
    address: 'Plot No - 45 A & 46 Sidco Industrial Estate, Thirumudivakkam, Chennai - 600 044',
    email: 'purchase@karthigeya.com',
    phone: '8939990805',
    gstin: '33AAKCK3187F1ZH',
    shipTo: 'Karthigeya Tool Room'
  };
  var logoSrc = (typeof getKtplLogoDataUri === 'function') ? getKtplLogoDataUri() : '';
  var delText = po.deliveryTerms
    ? po.deliveryTerms
    : ((po.expectedDeliveryType === 'DATE' && po.expectedDeliveryDate)
      ? ('On or Before ' + po.expectedDeliveryDate)
      : 'Immediate');
  var vendorLocationLine = [po.supplierState, po.supplierCountry].filter(Boolean).join(', ');
  var supPan = po.supplierPan || extractPanFromGstin_(po.supplierGstin || '');
  var lines = Array.isArray(po.lines) ? po.lines : [];
  var totalQty = purchaseRound2_(lines.reduce(function(acc, l) { return acc + (Number(l && l.poQty) || 0); }, 0));
  var subBeforeDisc = Number(po.subtotalBeforeDiscount !== undefined ? po.subtotalBeforeDiscount : po.subtotalAmount) || 0;
  var discPct = Number(po.discountPct) || 0;
  var discAmt = Number(po.discountAmount) || 0;
  var subAmt = Number(po.subtotalAmount !== undefined ? po.subtotalAmount : po.totalPoValue) || 0;
  var addChg = Number(po.additionalCharges) || 0;
  var finalAmt = Number(po.finalPayableAmount !== undefined ? po.finalPayableAmount : po.totalPoValue) || 0;
  var prSummaryList = (Array.isArray(po.prIds) && po.prIds.length > 0)
    ? po.prIds.join(' / ')
    : (po.prId || '\u2014');
  var poPayTermsText = (po.creditDaysMissing || po.creditDays === null || po.creditDays === undefined)
    ? 'Credit Days Missing'
    : (po.creditDays + ' Days' + (po.paymentTerms ? (' \u2014 ' + po.paymentTerms) : ''));
  var qrUrl = buildServerPoVerificationUrl_(po);
  var qrTableHtml = qrUrl ? (renderServerPoQrImageHtml_(qrUrl) || renderServerPoQrTableHtml_(qrUrl)) : '';

  var sigs = [
    resolveServerPoSignatureStageDisplay_(po, 'PREPARED'),
    resolveServerPoSignatureStageDisplay_(po, 'CHECKED'),
    resolveServerPoSignatureStageDisplay_(po, 'PLANT_HEAD'),
    resolveServerPoSignatureStageDisplay_(po, 'DIRECTOR')
  ];

  var h = '<!DOCTYPE html><html><head><meta charset="UTF-8"><style>';
  h += '@page { size: A4 portrait; margin: 12mm 12mm 15mm 12mm; @bottom-right { content: "Page " counter(page) " of " counter(pages); font-family: Helvetica, Arial, sans-serif; font-size: 8px; color: #475569; } @bottom-left { content: "PO: ' + escapePoPdfHtml_(po.poNumber || po.poId || '') + '"; font-family: Helvetica, Arial, sans-serif; font-size: 8px; color: #475569; } }';
  h += 'body { font-family: Helvetica, Arial, sans-serif; color: #0f172a; font-size: 9.5px; line-height: 1.38; margin: 0; padding: 0; }';
  h += '.header-tbl { width: 100%; border-collapse: collapse; border-bottom: 1.5px solid #1e293b; padding-bottom: 8px; margin-bottom: 8px; }';
  h += '.company-name { font-size: 15px; font-weight: 700; color: #0f172a; margin: 0 0 2px 0; letter-spacing: 0.3px; }';
  h += '.company-meta { font-size: 8.8px; color: #334155; margin: 1px 0; }';
  h += '.po-title { text-align: center; font-size: 13px; font-weight: 700; letter-spacing: 1px; margin: 8px 0 8px 0; color: #0f172a; }';
  h += '.meta-tbl { width: 100%; border-collapse: collapse; margin-bottom: 10px; }';
  h += '.meta-tbl td { border: 1px solid #334155; vertical-align: top; padding: 6px 8px; }';
  h += '.info-row { margin: 1.5px 0; }';
  h += '.info-lbl { display: inline-block; width: 96px; font-weight: 700; }';
  h += '.items-tbl { width: 100%; border-collapse: collapse; margin-bottom: 10px; }';
  h += '.items-tbl thead { display: table-header-group; }';
  h += '.items-tbl tr { page-break-inside: avoid; }';
  h += '.items-tbl th, .items-tbl td { border: 1px solid #334155; padding: 4.5px 5px; font-size: 8.8px; }';
  h += '.items-tbl th { background: #f1f5f9; font-weight: 700; text-align: center; }';
  h += '.box { border: 1px solid #334155; padding: 6px 8px; margin-bottom: 8px; }';
  h += '.sig-tbl { width: 100%; border-collapse: collapse; margin-top: 14px; page-break-inside: avoid; }';
  h += '.sig-tbl td { width: 25%; text-align: center; vertical-align: bottom; padding: 6px 6px 2px 6px; }';
  h += '.sig-line { border-top: 1px solid #334155; margin-top: 8px; padding-top: 4px; font-weight: 700; font-size: 8.5px; }';
  h += '.annexure-page { page-break-before: always; }';
  h += '</style></head><body>';

  var buildHeaderBanner_ = function() {
    var bh = '<table class="header-tbl"><tr>';
    if (logoSrc && logoSrc.indexOf('data:image/') === 0) {
      bh += '<td style="width:60px;vertical-align:middle;padding-bottom:6px;"><img src="' + logoSrc + '" style="width:52px;height:52px;object-fit:contain;" alt="KTPL"></td>';
    }
    bh += '<td style="text-align:center;vertical-align:middle;padding-bottom:6px;">';
    bh += '  <div class="company-name">' + escapePoPdfHtml_(co.legalName) + '</div>';
    bh += '  <div class="company-meta">' + escapePoPdfHtml_(co.address) + '</div>';
    bh += '  <div class="company-meta">Email : ' + escapePoPdfHtml_(co.email) + ' / Phone No : ' + escapePoPdfHtml_(co.phone) + '</div>';
    bh += '  <div class="company-meta"><strong>GST : ' + escapePoPdfHtml_(co.gstin) + '</strong></div>';
    bh += '</td>';
    if (logoSrc && logoSrc.indexOf('data:image/') === 0) {
      bh += '<td style="width:60px;"></td>';
    }
    bh += '</tr></table>';
    return bh;
  };

  h += buildHeaderBanner_();
  h += '<div class="po-title">PURCHASE ORDER</div>';

  h += '<table class="meta-tbl"><tr>';
  h += '<td style="width:50%;">';
  h += '  <div style="font-weight:700;margin-bottom:3px;">VENDOR NAME</div>';
  h += '  <div style="font-weight:700;margin-bottom:2px;">' + escapePoPdfHtml_(po.supplierLegalName || po.supplierName || '\u2014') + '</div>';
  h += '  <div style="white-space:pre-line;">' + escapePoPdfHtml_(po.supplierAddress || '\u2014') + '</div>';
  if (vendorLocationLine) {
    h += '  <div style="margin-top:2px;color:#334155;">' + escapePoPdfHtml_(vendorLocationLine) + '</div>';
  }
  h += '  <div style="margin-top:5px;"><strong>Supplier GSTIN:</strong> ' + escapePoPdfHtml_(po.supplierGstin || '\u2014') +
    (supPan ? (' &nbsp;|&nbsp; <strong>PAN:</strong> ' + escapePoPdfHtml_(supPan)) : '') + '</div>';
  h += '</td>';
  h += '<td style="width:50%;">';
  h += '  <div class="info-row"><span class="info-lbl">PO NUMBER</span>: <strong>' + escapePoPdfHtml_((po.poNumber || '') + (po.revisionNo > 0 ? (' (Rev ' + po.revisionNo + ')') : '')) + '</strong></div>';
  h += '  <div class="info-row"><span class="info-lbl">GSN</span>: ' + escapePoPdfHtml_(po.gsn || '\u2014') + '</div>';
  h += '  <div class="info-row"><span class="info-lbl">PO DATE</span>: ' + escapePoPdfHtml_(po.poDate || '\u2014') + '</div>';
  h += '  <div class="info-row"><span class="info-lbl">BUYER (Dept)</span>: ' + escapePoPdfHtml_(po.buyerDepartment || 'Purchase') + '</div>';
  h += '  <div class="info-row"><span class="info-lbl">PR NO</span>: ' + escapePoPdfHtml_(prSummaryList) + '</div>';
  var quotationFileHtml;
  if (!po.quotationAttachmentFileId || !po.quotationAttachmentName) {
    quotationFileHtml = '<span style="color:#64748b;font-style:italic;">No quotation attached</span>';
  } else if (quotCtx.publicUrl) {
    quotationFileHtml = '<a href="' + escapePoPdfHtml_(quotCtx.publicUrl) + '" style="color:#0369a1;text-decoration:underline;font-weight:600;">' + escapePoPdfHtml_(po.quotationAttachmentName) + '</a>';
  } else if (quotCtx.blob) {
    quotationFileHtml = '<span style="font-weight:600;">' + escapePoPdfHtml_(po.quotationAttachmentName) + '</span> <span style="color:#475569;">(attached to this email)</span>';
  } else {
    quotationFileHtml = '<span style="font-weight:600;">' + escapePoPdfHtml_(po.quotationAttachmentName) + '</span> <span style="color:#475569;">(finalized quote copy at KTPL Purchase)</span>';
  }
  h += '  <div class="info-row"><span class="info-lbl">QUOTATION NO</span>: ' + escapePoPdfHtml_(po.quotationNo || '\u2014') + '</div>';
  h += '  <div class="info-row"><span class="info-lbl">QUOTATION DATE</span>: ' + escapePoPdfHtml_(po.quotationDate || '\u2014') + '</div>';
  h += '  <div class="info-row"><span class="info-lbl">QUOTATION FILE</span>: ' + quotationFileHtml + '</div>';
  h += '  <div class="info-row"><span class="info-lbl">MOULD NO</span>: ' + escapePoPdfHtml_(po.mouldNumbersSummary || '\u2014') + '</div>';
  h += '</td></tr></table>';

  h += '<table class="items-tbl"><thead><tr>';
  h += '<th style="width:6%;">SI.NO</th><th style="width:12%;">MOULD NO</th><th style="width:36%;">DESCRIPTION</th>';
  h += '<th style="width:8%;">QTY</th><th style="width:8%;">UOM</th><th style="width:14%;">UNIT PRICE (Rs)</th><th style="width:16%;">AMOUNT (Rs)</th>';
  h += '</tr></thead><tbody>';
  for (var li = 0; li < lines.length; li++) {
    var l = lines[li] || {};
    var bomDetails = buildPoLineBomDetailsText_(l);
    var isGrp = Boolean(l.isGroupedSet || (Array.isArray(l.components) && l.components.length > 0));
    var annexLbl = l.annexureCode ? ('Annexure ' + l.annexureCode) : 'Annexure Below';
    var hasAnnexInDesc = /as per annexure/i.test(String(l.description || ''));
    var grpBadgeTxt = isGrp
      ? (hasAnnexInDesc
          ? (Array.isArray(l.components) && l.components.length ? ('(' + l.components.length + ' components)') : '')
          : ('(As per ' + annexLbl + (Array.isArray(l.components) && l.components.length ? (' \u00b7 ' + l.components.length + ' components') : '') + ')'))
      : '';
    var mainUnitRate = isGrp ? (Number(l.unitPrice || l.combinedSetPrice) || 0) : (Number(l.unitPrice) || 0);
    h += '<tr>';
    h += '<td style="text-align:center;">' + escapePoPdfHtml_(String(l.lineNo || (li + 1))) + '</td>';
    h += '<td style="text-align:center;">' + escapePoPdfHtml_(l.mouldNo || '\u2014') + '</td>';
    h += '<td style="word-break:break-word;overflow-wrap:anywhere;">' + escapePoPdfHtml_(l.description || '') +
      (grpBadgeTxt ? (' <span style="color:#0369a1;font-weight:700;">' + escapePoPdfHtml_(grpBadgeTxt) + '</span>') : '') +
      (bomDetails ? ('<div style="font-size:7.6px;line-height:1.35;color:#1d4ed8;margin-top:2px;word-break:break-word;overflow-wrap:anywhere;">' + escapePoPdfHtml_(bomDetails) + '</div>') : '') + '</td>';
    h += '<td style="text-align:center;">' + escapePoPdfHtml_(String(l.poQty || 0)) + '</td>';
    h += '<td style="text-align:center;">' + escapePoPdfHtml_(l.uom || "No's") + '</td>';
    h += '<td style="text-align:right;">' + (mainUnitRate > 0 ? escapePoPdfHtml_(formatPoPdfInr_(mainUnitRate)) : '-') + '</td>';
    h += '<td style="text-align:right;font-weight:700;">' + escapePoPdfHtml_(formatPoPdfInr_(l.lineAmount || 0)) + '</td>';
    h += '</tr>';
  }
  h += '<tr style="background:#f8fafc;">';
  h += '<td colspan="3" style="text-align:right;font-weight:700;">TOTAL QTY</td>';
  h += '<td style="text-align:center;font-weight:700;">' + escapePoPdfHtml_(String(totalQty)) + '</td>';
  h += '<td></td>';
  h += '<td style="text-align:right;font-weight:700;">' + (discAmt > 0 ? 'BASIC TOTAL' : 'SUBTOTAL (BASIC)') + '</td>';
  h += '<td style="text-align:right;font-weight:700;">INR ' + escapePoPdfHtml_(formatPoPdfInr_(discAmt > 0 ? subBeforeDisc : subAmt)) + '</td>';
  h += '</tr>';
  if (discAmt > 0 || discPct > 0) {
    h += '<tr><td colspan="5"></td><td style="text-align:right;font-weight:700;">DISCOUNT (' + escapePoPdfHtml_(String(discPct)) + '%)</td><td style="text-align:right;color:#b91c1c;">- INR ' + escapePoPdfHtml_(formatPoPdfInr_(discAmt)) + '</td></tr>';
    h += '<tr style="background:#f8fafc;"><td colspan="5"></td><td style="text-align:right;font-weight:700;">SUBTOTAL AFTER DISCOUNT</td><td style="text-align:right;font-weight:700;">INR ' + escapePoPdfHtml_(formatPoPdfInr_(subAmt)) + '</td></tr>';
  }
  h += '<tr><td colspan="5"></td><td style="text-align:right;font-weight:700;">GST (TERMS)</td><td style="text-align:right;">Extra at Actuals</td></tr>';
  if (addChg > 0) {
    h += '<tr><td colspan="5"></td><td style="text-align:right;font-weight:700;">ADDITIONAL CHARGES' +
      (po.additionalChargesNote ? (' (' + escapePoPdfHtml_(po.additionalChargesNote) + ')') : '') +
      '</td><td style="text-align:right;">INR ' + escapePoPdfHtml_(formatPoPdfInr_(addChg)) + '</td></tr>';
  }
  h += '<tr style="background:#f8fafc;"><td colspan="5"></td><td style="text-align:right;font-weight:700;">FINAL PAYABLE (Pre-GST)</td><td style="text-align:right;font-weight:700;">INR ' + escapePoPdfHtml_(formatPoPdfInr_(finalAmt)) + '</td></tr>';
  h += '</tbody></table>';

  h += '<div class="box"><strong>Amount In Words:</strong> ' + escapePoPdfHtml_(po.amountInWords || formatAmountInWordsInr_(finalAmt)) + '</div>';

  h += '<table style="width:100%;border-collapse:collapse;margin-bottom:8px;"><tr>';
  h += '<td style="border:1px solid #334155;padding:6px 8px;vertical-align:top;' + (qrTableHtml ? 'width:76%;' : 'width:100%;') + '">';
  h += '  <div style="font-weight:700;text-decoration:underline;margin-bottom:3px;">TERMS &amp; CONDITIONS</div>';
  h += '  <div>1. GST : Extra at Actuals</div>';
  h += '  <div>2. Ship To : ' + escapePoPdfHtml_(po.shipTo || co.shipTo) + '</div>';
  h += '  <div>3. Packing &amp; Forwarding : ' + escapePoPdfHtml_(po.packingForwarding || 'Supplier Scope') + '</div>';
  h += '  <div>4. Expected Delivery Date : ' + escapePoPdfHtml_(delText) + '</div>';
  h += '  <div>5. Payment Terms &amp; Credit Days : ' + escapePoPdfHtml_(poPayTermsText) + '</div>';
  if (purchaseTrim_(po.freightTerms)) {
    h += '  <div>6. Freight Terms : ' + escapePoPdfHtml_(purchaseTrim_(po.freightTerms)) + '</div>';
  }
  if (purchaseTrim_(po.poNotes)) {
    h += '  <div style="margin-top:3px;white-space:pre-line;"><strong>' + (purchaseTrim_(po.freightTerms) ? '7' : '6') + '. Notes / Special Instructions :</strong> ' + escapePoPdfHtml_(purchaseTrim_(po.poNotes)) + '</div>';
  }
  h += '</td>';
  if (qrTableHtml) {
    h += '<td style="border:1px solid #334155;border-left:none;padding:6px;text-align:center;vertical-align:middle;width:24%;">';
    h += '  <div style="display:inline-block;">' + qrTableHtml + '</div>';
    h += '  <div style="font-size:7.2px;font-weight:700;margin-top:3px;">PO QR Verify (KTPL)</div>';
    h += '  <div style="font-size:6.8px;color:#334155;word-break:break-all;">' + escapePoPdfHtml_(po.gsn || '') + '</div>';
    h += '</td>';
  }
  h += '</tr></table>';

  // Signatures strictly on the final Main PO page (before Annexure pages)
  h += '<table class="sig-tbl"><tr>';
  for (var si = 0; si < sigs.length; si++) {
    var st = sigs[si];
    h += '<td>';
    if (st.completed) {
      h += '<div style="font-weight:700;color:#0f5132;font-size:9px;">' + escapePoPdfHtml_(st.name) + '</div>';
      h += '<div style="font-size:7.8px;color:#1e293b;">' + escapePoPdfHtml_(st.actionRole) + '</div>';
      h += '<div style="font-size:7.6px;color:#475569;">' + escapePoPdfHtml_(st.date) + '</div>';
    } else {
      h += '<div style="color:#64748b;font-size:8.5px;">Pending</div>';
    }
    h += '<div class="sig-line">' + escapePoPdfHtml_(st.header) + '</div>';
    h += '</td>';
  }
  h += '</tr></table>';

  // Annexure pages (Detailed breakdown for Grouped Sets / Multi-component lines; no competing quotes)
  if (includeAnnexure) {
    var groupedLines = lines.filter(function(gl) {
      if (!gl || !Array.isArray(gl.components) || gl.components.length === 0) return false;
      if (singleAnnexureCode) {
        return purchaseTrim_(gl.annexureCode).toUpperCase() === singleAnnexureCode;
      }
      return true;
    });
    for (var ai = 0; ai < groupedLines.length; ai++) {
      var gl = groupedLines[ai];
      var codeLbl = gl.annexureCode || String.fromCharCode(65 + ai);
      var titleLbl = gl.annexureTitle || ('ANNEXURE ' + codeLbl + ' \u2014 ' + (gl.description || 'COMPONENT SCHEDULE'));
      var explicitPdfMode = purchaseTrim_(pdfOptions.annexurePricingMode).toUpperCase();
      var glMode = purchaseTrim_(gl.annexurePricingMode).toUpperCase();
      var effGlMode = explicitPdfMode || glMode || annexurePricingMode;
      var showCostCols = (effGlMode !== 'WITHOUT_COST') && (gl.showComponentPricing !== false || explicitPdfMode === 'WITH_COST');
      h += '<div class="annexure-page">';
      h += buildHeaderBanner_();
      h += '<div class="po-title" style="margin-bottom:4px;">' + escapePoPdfHtml_(titleLbl) + '</div>';
      h += '<div style="text-align:center;font-size:8.5px;color:#334155;margin-bottom:6px;">' +
        'PO No: <strong>' + escapePoPdfHtml_(po.poNumber || '') + '</strong>' +
        ' &nbsp;|&nbsp; Mould No: <strong>' + escapePoPdfHtml_(gl.mouldNo || po.mouldNumbersSummary || '\u2014') + '</strong>' +
        (gl.bomRevisionCode ? (' &nbsp;|&nbsp; BOM Rev: <strong>' + escapePoPdfHtml_(gl.bomRevisionCode) + '</strong>') : '') +
        (gl.groupType ? (' &nbsp;|&nbsp; Set Type: <strong>' + escapePoPdfHtml_(gl.groupType) + '</strong>') : '') +
        ' &nbsp;|&nbsp; Mode: <strong>' + (showCostCols ? 'WITH COST' : 'WITHOUT COST (Technical)') + '</strong>' +
        '</div>';
      h += '<table class="items-tbl"><thead><tr>';
      h += '<th style="width:5%;">S.NO</th><th style="width:9%;">MOULD NO</th><th style="width:12%;">PART NO / BOM</th><th style="width:26%;">DESCRIPTION</th>';
      h += '<th style="width:12%;">SIZE / MATERIAL</th><th style="width:6%;">QTY</th><th style="width:6%;">UOM</th>';
      if (showCostCols) {
        h += '<th style="width:12%;">UNIT PRICE (Rs)</th><th style="width:12%;">AMOUNT (Rs)</th>';
      } else {
        h += '<th style="width:24%;">CONDITION / REMARKS</th>';
      }
      h += '</tr></thead><tbody>';
      var compSum = 0;
      var compQty = 0;
      for (var ci = 0; ci < gl.components.length; ci++) {
        var c = gl.components[ci] || {};
        var cq = Number(c.qty || c.quantity) || 0;
        var hasPriceC = Boolean(c.hasUnitPrice || Number(c.unitPrice) > 0);
        var cr = hasPriceC ? (Number(c.unitPrice) || 0) : 0;
        var ct = hasPriceC ? (Number(c.lineAmount || (cq * cr)) || 0) : 0;
        compQty = purchaseRound2_(compQty + cq);
        compSum = purchaseRound2_(compSum + ct);
        h += '<tr>';
        h += '<td style="text-align:center;">' + escapePoPdfHtml_(String(c.componentNo || (ci + 1))) + '</td>';
        h += '<td style="text-align:center;">' + escapePoPdfHtml_(c.mouldNo || gl.mouldNo || '\u2014') + '</td>';
        h += '<td>' + escapePoPdfHtml_(c.partNumber || c.bomItemNo || c.bomStableKey || '\u2014') + '</td>';
        h += '<td style="word-break:break-word;">' + escapePoPdfHtml_(c.description || '') + '</td>';
        h += '<td>' + escapePoPdfHtml_([c.finishedSize, c.material].filter(Boolean).join(' \u00b7 ') || '\u2014') + '</td>';
        h += '<td style="text-align:center;">' + escapePoPdfHtml_(String(cq)) + '</td>';
        h += '<td style="text-align:center;">' + escapePoPdfHtml_(c.uom || gl.uom || "No's") + '</td>';
        if (showCostCols) {
          h += '<td style="text-align:right;">' + (hasPriceC ? escapePoPdfHtml_(formatPoPdfInr_(cr)) : '\u2014') + '</td>';
          h += '<td style="text-align:right;font-weight:700;">' + (hasPriceC ? escapePoPdfHtml_(formatPoPdfInr_(ct)) : '\u2014') + '</td>';
        } else {
          h += '<td>' + escapePoPdfHtml_([c.condition, c.remarks].filter(Boolean).join(' \u00b7 ') || '\u2014') + '</td>';
        }
        h += '</tr>';
      }
      if (showCostCols) {
        var grpDiscPct = Number(gl.discountPct) || 0;
        var grpDiscAmt = Number(gl.discountAmount) || 0;
        var grpFinal = Number(gl.lineAmount || gl.combinedSetPrice || (compSum - grpDiscAmt)) || 0;
        h += '<tr style="background:#f8fafc;"><td colspan="5" style="text-align:right;font-weight:700;">ANNEXURE QTY</td><td style="text-align:center;font-weight:700;">' + escapePoPdfHtml_(String(compQty)) + '</td><td></td><td style="text-align:right;font-weight:700;">' + (gl.pricingMethod === 'COMBINED_SET_PRICE' ? 'COMPONENT SUM' : 'SUBTOTAL') + '</td><td style="text-align:right;font-weight:700;">' + escapePoPdfHtml_(formatPoPdfInr_(compSum)) + '</td></tr>';
        if (grpDiscAmt > 0 || grpDiscPct > 0) {
          h += '<tr><td colspan="7"></td><td style="text-align:right;font-weight:700;">DISCOUNT (' + escapePoPdfHtml_(String(grpDiscPct)) + '%)</td><td style="text-align:right;color:#b91c1c;">- ' + escapePoPdfHtml_(formatPoPdfInr_(grpDiscAmt)) + '</td></tr>';
        }
        h += '<tr style="background:#f8fafc;"><td colspan="7"></td><td style="text-align:right;font-weight:700;">GRAND TOTAL</td><td style="text-align:right;font-weight:700;">INR ' + escapePoPdfHtml_(formatPoPdfInr_(grpFinal)) + '</td></tr>';
      } else {
        h += '<tr style="background:#f8fafc;"><td colspan="5" style="text-align:right;font-weight:700;">TOTAL ANNEXURE COMPONENTS</td><td style="text-align:center;font-weight:700;">' + escapePoPdfHtml_(String(compQty)) + '</td><td colspan="2" style="text-align:right;font-weight:700;">TECHNICAL SCHEDULE ONLY (NO RATES)</td></tr>';
      }
      h += '</tbody></table>';
      h += '</div>';
    }
  }
  h += '</body></html>';
  return h;
}

function buildIssuedPoPdfBlob_(po, quotCtx) {
  var safeBase = String(po.poNumber || po.poId || 'KTPL_PO').replace(/[^A-Za-z0-9_-]/g, '_');
  var pdfFileName = safeBase + '.pdf';
  var html = buildIssuedPoPdfHtml_(po, quotCtx);
  if (typeof Utilities === 'undefined' || !Utilities || typeof Utilities.newBlob !== 'function') {
    throw new Error('Google Apps Script Utilities.newBlob is unavailable.');
  }
  var htmlBlob = Utilities.newBlob(html, 'text/html', safeBase + '.html');
  if (!htmlBlob || typeof htmlBlob.getAs !== 'function') {
    throw new Error('PDF conversion service (Blob.getAs) is unavailable.');
  }
  var pdfBlob = htmlBlob.getAs('application/pdf');
  if (typeof pdfBlob.setName === 'function') {
    pdfBlob.setName(pdfFileName);
  }
  return {
    blob: pdfBlob,
    fileName: pdfFileName
  };
}

/**
 * Core locked dispatcher that emails a final Director-approved and ISSUED Purchase Order PDF
 * solely to the PO's manually entered supplier email address (no CC recipients).
 *
 * Called automatically when a PO reaches ISSUED status in transitionPurchaseOrderForUser_(),
 * and also used by sendIssuedPurchaseOrderEmailForUser_() for safe Director retries.
 */
function dispatchIssuedPurchaseOrderEmailLocked_(userProfile, target, existingOrders, opts) {
  opts = opts || {};
  if (!target) {
    return errorResponse_('NOT_FOUND', 'Purchase Order record was not found.');
  }

  var isFinalIssued = Boolean(
    target.status === 'ISSUED' &&
    target.directorAuthorizedAt &&
    target.directorAuthorizedBy &&
    target.issuedAt &&
    target.poNumber &&
    target.poNumber.indexOf('DRAFT-') !== 0 &&
    target.poNumber.indexOf('SUB-') !== 0
  );
  if (!isFinalIssued) {
    return errorResponse_('PO_NOT_ISSUED',
      'Emails can only be sent after Director final approval and PO issuance (current status: ' + (target.status || 'UNKNOWN') + ').');
  }

  var currentRev = Math.max(0, Number(target.revisionNo) || 0);
  var alreadySentPersisted = Boolean(
    target.poEmailStatus === 'SENT' &&
    target.poEmailRevisionNo !== null &&
    target.poEmailRevisionNo !== undefined &&
    Number(target.poEmailRevisionNo) === currentRev
  );
  var cacheKey = 'po_email_sent_' + target.poId + '_r' + currentRev;
  var alreadySentCache = false;
  try {
    var cache = CacheService.getScriptCache();
    if (cache && cache.get(cacheKey)) alreadySentCache = true;
  } catch (eCacheRead) {}

  if (!opts.isResend && (alreadySentPersisted || alreadySentCache)) {
    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: 'PO_EMAIL_DUPLICATE_BLOCKED',
        severity: 'WARN',
        outcome: 'DENIED',
        actor: userProfile.email,
        actorRole: userProfile.role,
        division: userProfile.division || '',
        targetEntity: 'PURCHASE_ORDER_EMAIL',
        resourceId: target.poId,
        summary: 'Prevented duplicate email send for issued PO ' + target.poNumber + ' (Rev ' + currentRev + ').',
        meta: { poNumber: target.poNumber, revisionNo: currentRev, priorRecipient: target.poEmailRecipient || '' }
      });
    }
    return errorResponse_('PO_EMAIL_ALREADY_SENT',
      'Purchase Order ' + target.poNumber + (currentRev > 0 ? (' (Rev ' + currentRev + ')') : '') +
      ' was already emailed to ' + (target.poEmailRecipient || 'the supplier') +
      (target.poEmailSentAt ? (' at ' + target.poEmailSentAt) : '') +
      '. Duplicate sends are blocked.');
  }

  var rawTargetEmail = purchaseTrim_(target.supplierEmail);
  if (opts.isResend) {
    // Explicit Edit Email & Resend: always use the corrected address entered by the Director.
    rawTargetEmail = purchaseTrim_(opts.fallbackSupplierEmail);
  } else if (!rawTargetEmail && opts.fallbackSupplierEmail) {
    rawTargetEmail = purchaseTrim_(opts.fallbackSupplierEmail);
  }
  var previousRecipientForResend = purchaseTrim_(target.poEmailRecipient || target.supplierEmail).toLowerCase();

  var nowIso = purchaseNowIso_();
  var actorName = getPoActorDisplayName_(userProfile);
  var attachmentFileName = String(target.poNumber || target.poId).replace(/[^A-Za-z0-9_-]/g, '_') + '.pdf';
  var isStaging = (typeof isStagingSafeMode_ === 'function' && isStagingSafeMode_());

  var quotationMeta = { attached: false, name: '', mode: '' };
  var persistEmailAttempt_ = function(isSuccess, errCode, errMsg, usedRecipient, usedAttachmentName) {
    var updated = JSON.parse(JSON.stringify(target));
    var resultLabel = isSuccess ? 'SENT' : 'FAILED';
    var recEmail = purchaseTrim_(usedRecipient).toLowerCase();
    if (recEmail && (!updated.supplierEmail || (opts.isResend && isSuccess))) {
      updated.supplierEmail = recEmail;
    }
    var logEntry = {
      eventId: purchaseGenId_('POEM'),
      result: resultLabel,
      poNumber: updated.poNumber,
      revisionNo: currentRev,
      recipient: recEmail,
      timestamp: nowIso,
      actorEmail: userProfile.email,
      actorName: actorName,
      triggerSource: opts.triggerSource || 'MANUAL_RETRY',
      isResend: Boolean(opts.isResend),
      previousRecipient: opts.isResend ? previousRecipientForResend : '',
      cc: '',
      quotationAttached: quotationMeta.attached,
      quotationAttachmentName: quotationMeta.name,
      quotationMode: quotationMeta.mode,
      attachmentName: usedAttachmentName || attachmentFileName,
      errorCode: isSuccess ? '' : (errCode || 'EMAIL_SEND_FAILED'),
      errorMessage: isSuccess ? '' : (errMsg || 'Email delivery failed.')
    };

    var keepPriorSentState = Boolean(opts.isResend && !isSuccess && alreadySentPersisted);
    if (!keepPriorSentState) {
      updated.poEmailStatus = resultLabel;
      updated.poEmailRecipient = recEmail;
      updated.poEmailSentBy = userProfile.email;
      updated.poEmailRevisionNo = isSuccess ? currentRev : updated.poEmailRevisionNo;
    }
    updated.poEmailCc = '';
    if (isSuccess) {
      updated.poEmailSentAt = nowIso;
      updated.poEmailLastError = '';
    } else {
      updated.poEmailLastError = (errCode ? (errCode + ': ') : '') + (errMsg || 'Email delivery failed.');
    }
    updated.poEmailHistory = Array.isArray(updated.poEmailHistory) ? updated.poEmailHistory.slice() : [];
    updated.poEmailHistory.push(logEntry);
    if (updated.poEmailHistory.length > 25) {
      updated.poEmailHistory = updated.poEmailHistory.slice(-25);
    }

    var auditDetails = 'Result: ' + resultLabel +
      ' | PO: ' + updated.poNumber +
      (currentRev > 0 ? (' (Rev ' + currentRev + ')') : '') +
      ' | To: ' + (recEmail || 'MISSING') +
      ' | Timestamp: ' + nowIso +
      ' | Attachment: ' + (usedAttachmentName || attachmentFileName) +
      (quotationMeta.attached ? (' + quotation: ' + quotationMeta.name) : '') +
      (isSuccess ? '' : (' | Error: ' + (errCode || 'EMAIL_SEND_FAILED') + ' - ' + (errMsg || 'Email send failed.')));

    updated.approvalHistory = Array.isArray(updated.approvalHistory) ? updated.approvalHistory.slice() : [];
    updated.approvalHistory.push(buildImmutablePoHistoryEntry_({
      revisionNo: currentRev,
      poNumberSnapshot: updated.poNumber,
      totalPayableSnapshot: updated.finalPayableAmount || updated.totalPoValue || 0,
      action: isSuccess ? 'PO_EMAIL_SENT' : 'PO_EMAIL_FAILED',
      fromStatus: updated.status,
      toStatus: updated.status,
      stage: 'EMAIL_DISPATCH',
      userProfile: userProfile,
      actorName: actorName,
      timestamp: nowIso,
      remarks: auditDetails
    }));
    updated.updatedBy = userProfile.email;
    updated.updatedAt = nowIso;

    var saveRes = persistPurchaseOrderWithLines_(updated, existingOrders);
    var finalPoData = (saveRes && saveRes.ok && saveRes.data) ? saveRes.data : updated;

    appendPurchaseAuditEvent_(
      userProfile,
      'PO',
      updated.poId,
      isSuccess ? 'PO_EMAIL_SENT' : 'PO_EMAIL_FAILED',
      updated.status,
      isSuccess ? 'EMAIL_SENT' : 'EMAIL_FAILED',
      updated.finalPayableAmount || updated.totalPoValue || 0,
      updated.poNumber,
      auditDetails
    );

    if (typeof recordSecurityEvent_ === 'function') {
      recordSecurityEvent_({
        category: 'ADMIN',
        eventType: isSuccess ? 'PO_EMAIL_SENT' : 'PO_EMAIL_FAILED',
        severity: isSuccess ? 'INFO' : 'WARN',
        outcome: isSuccess ? 'SUCCESS' : 'FAILED',
        actor: userProfile.email,
        actorRole: userProfile.role,
        division: userProfile.division || '',
        targetEntity: 'PURCHASE_ORDER_EMAIL',
        resourceId: updated.poId,
        summary: auditDetails,
        meta: {
          result: resultLabel,
          poNumber: updated.poNumber,
          revisionNo: currentRev,
          recipient: recEmail,
          timestamp: nowIso,
          attachmentName: usedAttachmentName || attachmentFileName,
          errorCode: isSuccess ? '' : (errCode || 'EMAIL_SEND_FAILED')
        }
      });
    }

    return { po: finalPoData, logEntry: logEntry };
  };

  if (!rawTargetEmail) {
    var missRes = persistEmailAttempt_(false, 'SUPPLIER_EMAIL_REQUIRED',
      'Supplier email address is missing on this Purchase Order.', '', attachmentFileName);
    return {
      ok: false,
      error: {
        code: 'SUPPLIER_EMAIL_REQUIRED',
        message: 'Supplier email address is missing on this Purchase Order. Enter a valid supplier email to retry.'
      },
      data: missRes.po,
      emailLog: missRes.logEntry
    };
  }

  var isStrictValid = (typeof isValidStrictEmailAddress_ === 'function')
    ? isValidStrictEmailAddress_(rawTargetEmail)
    : /^[^\s@,;<>\\"'()]+@[^\s@,;<>\\"'()]+\.[^\s@,;<>\\"'()]+$/.test(rawTargetEmail);
  if (!isStrictValid) {
    var badRes = persistEmailAttempt_(false, 'INVALID_SUPPLIER_EMAIL',
      'Invalid supplier email address format on this Purchase Order.', rawTargetEmail, attachmentFileName);
    return {
      ok: false,
      error: {
        code: 'INVALID_SUPPLIER_EMAIL',
        message: 'Invalid supplier email address. Enter a single valid email address (for example: sales@supplier.com).'
      },
      data: badRes.po,
      emailLog: badRes.logEntry
    };
  }
  var recipientEmail = rawTargetEmail.toLowerCase();

  // Environment safety checks (respect DISABLE_EXTERNAL_EMAILS & STAGING_SAFE_MODE)
  if (typeof isExternalEmailsDisabled_ === 'function' && isExternalEmailsDisabled_()) {
    var disRes = persistEmailAttempt_(false, 'EXTERNAL_EMAILS_DISABLED',
      'External email sending is disabled in this environment (DISABLE_EXTERNAL_EMAILS=true).', recipientEmail, attachmentFileName);
    return {
      ok: false,
      error: {
        code: 'EXTERNAL_EMAILS_DISABLED',
        message: 'Email not sent: external emails are disabled in this environment (DISABLE_EXTERNAL_EMAILS=true). The PO remains issued.'
      },
      data: disRes.po,
      emailLog: disRes.logEntry
    };
  }

  if (typeof filterNotificationRecipients_ === 'function') {
    var allowlist = (typeof getAllowedNotificationEmails_ === 'function') ? getAllowedNotificationEmails_() : [];
    if (isStaging || allowlist.length > 0) {
      var allowedTo = filterNotificationRecipients_([recipientEmail]);
      if (allowedTo.length === 0) {
        var stgToRes = persistEmailAttempt_(false, 'EMAIL_BLOCKED_BY_STAGING_POLICY',
          'Recipient "' + recipientEmail + '" is not in ALLOWED_NOTIFICATION_EMAILS for this staging/restricted environment.', recipientEmail, attachmentFileName);
        return {
          ok: false,
          error: {
            code: 'EMAIL_BLOCKED_BY_STAGING_POLICY',
            message: 'Email blocked by staging/environment allowlist policy for recipient "' + recipientEmail + '". The PO remains issued.'
          },
          data: stgToRes.po,
          emailLog: stgToRes.logEntry
        };
      }
    }
  }

  if (typeof MailApp === 'undefined' || !MailApp || typeof MailApp.sendEmail !== 'function') {
    var unavailRes = persistEmailAttempt_(false, 'MAILAPP_UNAVAILABLE',
      'Google Apps Script MailApp service is unavailable or not authorized.', recipientEmail, attachmentFileName);
    return {
      ok: false,
      error: {
        code: 'MAILAPP_UNAVAILABLE',
        message: 'Unable to send email: Apps Script MailApp service is unavailable. Verify script authorization and deployment.'
      },
      data: unavailRes.po,
      emailLog: unavailRes.logEntry
    };
  }

  var quotaLeft = 1;
  try {
    if (typeof MailApp.getRemainingDailyQuota === 'function') {
      quotaLeft = MailApp.getRemainingDailyQuota();
    }
  } catch (eQuota) {
    var quotaErrDetail = (eQuota && eQuota.message) ? String(eQuota.message).slice(0, 220) : String(eQuota);
    var qErrRes = persistEmailAttempt_(false, 'MAIL_AUTHORIZATION_REQUIRED',
      'MailApp authorization check failed: ' + quotaErrDetail, recipientEmail, attachmentFileName);
    return {
      ok: false,
      error: {
        code: 'MAIL_AUTHORIZATION_REQUIRED',
        message: 'Email sending requires Google Apps Script mail authorization (' + quotaErrDetail + '). Run authorizeMailAppPermissions in Apps Script, approve permissions, and retry.'
      },
      data: qErrRes.po,
      emailLog: qErrRes.logEntry
    };
  }
  if (quotaLeft <= 0) {
    var noQuotaRes = persistEmailAttempt_(false, 'EMAIL_QUOTA_EXCEEDED',
      'Google Apps Script daily MailApp email quota has been exhausted (remaining: 0).', recipientEmail, attachmentFileName);
    return {
      ok: false,
      error: {
        code: 'EMAIL_QUOTA_EXCEEDED',
        message: 'Daily Google Apps Script email quota is exhausted. The PO remains issued; please retry later or download and send the PDF manually.'
      },
      data: noQuotaRes.po,
      emailLog: noQuotaRes.logEntry
    };
  }

  var quotCtx = resolveServerPoQuotationAccess_(target);
  var quotationAttachBlob = (quotCtx.blob && !quotCtx.publicUrl) ? quotCtx.blob : null;
  quotationMeta.attached = Boolean(quotationAttachBlob);
  quotationMeta.name = quotationAttachBlob ? quotCtx.name : '';
  quotationMeta.mode = quotCtx.publicUrl ? 'LINK' : (quotationAttachBlob ? 'ATTACHED' : (target.quotationAttachmentFileId ? 'UNAVAILABLE' : 'NONE'));

  // Generate the authoritative final issued PO PDF attachment
  var pdfResult;
  try {
    pdfResult = buildIssuedPoPdfBlob_(target, quotCtx);
    attachmentFileName = pdfResult.fileName || attachmentFileName;
  } catch (ePdf) {
    var pdfErrMsg = (ePdf && ePdf.message) ? ePdf.message : 'Unable to generate issued PO PDF attachment.';
    var pdfFailRes = persistEmailAttempt_(false, 'PDF_GENERATION_FAILED', pdfErrMsg, recipientEmail, attachmentFileName);
    return {
      ok: false,
      error: {
        code: 'PDF_GENERATION_FAILED',
        message: 'Failed to generate the issued PO PDF attachment: ' + pdfErrMsg + ' The PO remains issued.'
      },
      data: pdfFailRes.po,
      emailLog: pdfFailRes.logEntry
    };
  }

  var companyName = (typeof KTPL_COMPANY_PROFILE !== 'undefined' && KTPL_COMPANY_PROFILE && KTPL_COMPANY_PROFILE.legalName)
    ? KTPL_COMPANY_PROFILE.legalName
    : 'KARTHIGEYA TOOLROOM PVT.LTD.';
  var envPrefix = isStaging ? '[STAGING] ' : '';
  var subject = envPrefix + 'Purchase Order ' + target.poNumber +
    (currentRev > 0 ? (' (Rev ' + currentRev + ')') : '') + ' - ' + companyName;

  try {
    MailApp.sendEmail({
      to: recipientEmail,
      subject: subject,
      body: PO_ISSUANCE_EMAIL_BODY_,
      name: companyName,
      attachments: quotationAttachBlob ? [pdfResult.blob, quotationAttachBlob] : [pdfResult.blob]
    });
  } catch (eSend) {
    var sendErrMsg = (eSend && eSend.message) ? eSend.message : String(eSend);
    Logger.log('PurchaseOrders: dispatchIssuedPurchaseOrderEmailLocked_ MailApp error for ' + target.poNumber + ': ' + sendErrMsg);
    var sendFailRes = persistEmailAttempt_(false, 'MAIL_SEND_FAILED', sendErrMsg, recipientEmail, attachmentFileName);
    return {
      ok: false,
      error: {
        code: 'MAIL_SEND_FAILED',
        message: 'Failed to send email via Google Apps Script: ' + sendErrMsg + ' The PO remains issued.'
      },
      data: sendFailRes.po,
      emailLog: sendFailRes.logEntry
    };
  }

  try {
    var cacheWrite = CacheService.getScriptCache();
    if (cacheWrite) cacheWrite.put(cacheKey, nowIso, 3600);
  } catch (eCacheWrite) {}

  var okRes = persistEmailAttempt_(true, '', '', recipientEmail, attachmentFileName);
  return {
    ok: true,
    data: okRes.po,
    emailLog: okRes.logEntry,
    message: 'Purchase Order ' + target.poNumber + ' PDF (' + attachmentFileName + ') emailed successfully to ' + recipientEmail + '.'
  };
}

/**
 * Safe retry endpoint for authorized Directors to retry emailing an ISSUED Purchase Order
 * whose automatic email failed (or a legacy issued PO). Never sends duplicates and sends
 * solely to the PO's manually entered supplier email address (no CC recipients).
 */
function sendIssuedPurchaseOrderEmailForUser_(userProfile, payload) {
  var authErr = enforcePurchaseOrdersAccess_(userProfile);
  if (authErr) return authErr;

  var caps = getPoRoleCapabilities_(userProfile);
  if (!caps.canApproveDirector) {
    if (typeof emitRbacDeniedEvent_ === 'function') {
      emitRbacDeniedEvent_('PO_EMAIL_FORBIDDEN', userProfile, 'PURCHASE_ORDER_EMAIL', purchaseTrim_(payload && payload.poId) || 'UNKNOWN',
        'Non-Director user attempted to retry emailing an issued Purchase Order.', 'HIGH');
    }
    return errorResponse_('FORBIDDEN', 'Only authorized Directors (BOARD / CEO) can email issued Purchase Orders to suppliers.');
  }

  payload = payload || {};
  var poId = purchaseTrim_(payload.poId);
  var rawOverrideEmail = (typeof payload.supplierEmail === 'string') ? payload.supplierEmail.trim() : '';
  var isResendRequest = payload.resend === true;
  if (!poId) {
    return errorResponse_('INVALID_INPUT', 'Purchase Order ID (poId) is required.');
  }
  if (isResendRequest && !rawOverrideEmail) {
    return errorResponse_('SUPPLIER_EMAIL_REQUIRED', 'Enter the supplier email address to resend this Purchase Order.');
  }
  if (rawOverrideEmail) {
    var isStrictValid = (typeof isValidStrictEmailAddress_ === 'function')
      ? isValidStrictEmailAddress_(rawOverrideEmail)
      : /^[^\s@,;<>\\"'()]+@[^\s@,;<>\\"'()]+\.[^\s@,;<>\\"'()]+$/.test(rawOverrideEmail);
    if (!isStrictValid) {
      return errorResponse_('INVALID_SUPPLIER_EMAIL', 'Invalid supplier email address. Enter a single valid email address (for example: sales@supplier.com).');
    }
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Another Purchase Order email or update is in progress. Please wait a moment and retry.');
  }
  try {
    var existingOrders = loadAllPurchaseOrders_();
    var target = null;
    for (var i = 0; i < existingOrders.length; i++) {
      if (existingOrders[i] && existingOrders[i].poId === poId) {
        target = existingOrders[i];
        break;
      }
    }
    if (!target) {
      return errorResponse_('NOT_FOUND', 'Purchase Order "' + poId + '" was not found.');
    }

    return dispatchIssuedPurchaseOrderEmailLocked_(userProfile, target, existingOrders, {
      triggerSource: isResendRequest ? 'MANUAL_RESEND' : 'MANUAL_RETRY',
      isResend: isResendRequest,
      fallbackSupplierEmail: rawOverrideEmail || ''
    });
  } finally {
    lock.releaseLock();
  }
}

/**
 * Safe read-only IDE helper to trigger Google's OAuth "Send email as you" consent
 * prompt for MailApp and print the active deploying sender email and remaining daily
 * MailApp quota in the Apps Script Execution Log.
 * Fails closed if called outside the Apps Script IDE owner / local test context.
 */
function authorizeMailAppPermissions() {
  if (typeof isIdeOwnerOrLocalTest_ !== 'function' || !isIdeOwnerOrLocalTest_()) {
    return errorResponse_('FORBIDDEN', 'authorizeMailAppPermissions can only be run from the Apps Script Editor by the script owner.');
  }
  var senderEmail = '';
  try {
    senderEmail = Session.getEffectiveUser().getEmail() || '';
  } catch (eUsr) {}
  var quota = MailApp.getRemainingDailyQuota();
  var externalDisabled = (typeof isExternalEmailsDisabled_ === 'function') ? isExternalEmailsDisabled_() : false;
  var stagingMode = (typeof isStagingSafeMode_ === 'function') ? isStagingSafeMode_() : false;
  var summary = {
    ok: true,
    status: 'AUTHORIZED_AND_READY',
    senderEmail: senderEmail,
    remainingDailyQuota: quota,
    externalEmailsDisabled: externalDisabled,
    stagingSafeMode: stagingMode
  };
  Logger.log('=== KTPL PO EMAIL AUTHORIZATION & DEPLOYMENT CHECK === ' + JSON.stringify(summary));
  return summary;
}

// ─── Quotations Received, Finalization, Legacy Backfill & Budget Preview ─────

function normalizeQuotationRecord_(raw) {
  var q = raw && typeof raw === 'object' ? raw : {};
  var gross = purchaseRound2_(Math.max(0, Number(q.grossAmount || q.subtotalBeforeDiscount || q.quotedAmount) || 0));
  var discPct = purchaseRound2_(Math.max(0, Math.min(100, Number(q.discountPct) || 0)));
  var discAmt = purchaseRound2_(Math.max(0, Number(q.discountAmount) || (gross > 0 && discPct > 0 ? gross * discPct / 100 : 0)));
  var netAmt = purchaseRound2_(Math.max(0, Number(q.netAmount || q.finalAmount) || (gross - discAmt)));
  return {
    quotationId: purchaseTrim_(q.quotationId) || purchaseGenId_('QUOT'),
    poId: purchaseTrim_(q.poId),
    prIds: Array.isArray(q.prIds) ? q.prIds.map(purchaseTrim_).filter(Boolean) : [],
    mouldNo: purchaseTrim_(q.mouldNo),
    supplierId: purchaseTrim_(q.supplierId),
    supplierName: purchaseTrim_(q.supplierName),
    quotationNo: purchaseTrim_(q.quotationNo),
    quotationDate: purchaseTrim_(q.quotationDate),
    grossAmount: gross,
    discountPct: discPct,
    discountAmount: discAmt,
    netAmount: netAmt,
    creditDays: q.creditDays !== undefined && q.creditDays !== null && q.creditDays !== '' ? Number(q.creditDays) : null,
    paymentTerms: purchaseTrim_(q.paymentTerms),
    deliveryTerms: purchaseTrim_(q.deliveryTerms),
    freightTerms: purchaseTrim_(q.freightTerms),
    attachmentFileId: purchaseTrim_(q.attachmentFileId),
    attachmentName: purchaseTrim_(q.attachmentName),
    attachmentMimeType: purchaseTrim_(q.attachmentMimeType),
    isFinalized: Boolean(q.isFinalized),
    finalizedBy: purchaseTrim_(q.finalizedBy),
    finalizedAt: purchaseTrim_(q.finalizedAt),
    remarks: purchaseTrim_(q.remarks),
    createdBy: purchaseTrim_(q.createdBy),
    createdAt: purchaseTrim_(q.createdAt) || purchaseNowIso_(),
    updatedBy: purchaseTrim_(q.updatedBy),
    updatedAt: purchaseTrim_(q.updatedAt) || purchaseNowIso_()
  };
}

function loadAllPoQuotations_() {
  return getPurchaseJsonArrayProp_(PROP_KEYS.PO_QUOTATIONS_STORE).map(normalizeQuotationRecord_);
}

function savePoQuotationsStore_(list) {
  return savePurchaseJsonProp_(PROP_KEYS.PO_QUOTATIONS_STORE, (list || []).map(normalizeQuotationRecord_));
}

function saveReceivedQuotationForUser_(userProfile, payload) {
  var authErr = enforcePurchaseOrdersAccess_(userProfile);
  if (authErr) return authErr;
  var caps = getPoRoleCapabilities_(userProfile);
  if (!caps.canCreatePo && !caps.canEditPo && !caps.canVerifyFinance) {
    return errorResponse_('FORBIDDEN', 'Only Purchase, Finance, or Admin users can save supplier quotations.');
  }
  payload = payload || {};
  if (!purchaseTrim_(payload.quotationNo)) {
    return errorResponse_('QUOTATION_NO_REQUIRED', 'Quotation Number is required.');
  }
  if (!purchaseTrim_(payload.supplierName) && !purchaseTrim_(payload.supplierId)) {
    return errorResponse_('SUPPLIER_REQUIRED', 'Supplier is required for a received quotation.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Another quotation update is in progress.');
  }
  try {
    var list = loadAllPoQuotations_();
    var nowIso = purchaseNowIso_();
    var existingIdx = -1;
    var targetId = purchaseTrim_(payload.quotationId);
    if (targetId) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].quotationId === targetId) { existingIdx = i; break; }
      }
    }
    var prev = existingIdx >= 0 ? list[existingIdx] : {};
    var normalized = normalizeQuotationRecord_({
      quotationId: targetId || prev.quotationId || purchaseGenId_('QUOT'),
      poId: payload.poId !== undefined ? payload.poId : prev.poId,
      prIds: payload.prIds !== undefined ? payload.prIds : prev.prIds,
      mouldNo: payload.mouldNo !== undefined ? payload.mouldNo : prev.mouldNo,
      supplierId: payload.supplierId !== undefined ? payload.supplierId : prev.supplierId,
      supplierName: payload.supplierName !== undefined ? payload.supplierName : prev.supplierName,
      quotationNo: payload.quotationNo,
      quotationDate: payload.quotationDate !== undefined ? payload.quotationDate : prev.quotationDate,
      grossAmount: payload.grossAmount !== undefined ? payload.grossAmount : prev.grossAmount,
      discountPct: payload.discountPct !== undefined ? payload.discountPct : prev.discountPct,
      discountAmount: payload.discountAmount,
      netAmount: payload.netAmount,
      creditDays: payload.creditDays !== undefined ? payload.creditDays : prev.creditDays,
      paymentTerms: payload.paymentTerms !== undefined ? payload.paymentTerms : prev.paymentTerms,
      deliveryTerms: payload.deliveryTerms !== undefined ? payload.deliveryTerms : prev.deliveryTerms,
      freightTerms: payload.freightTerms !== undefined ? payload.freightTerms : prev.freightTerms,
      attachmentFileId: payload.attachmentFileId !== undefined ? payload.attachmentFileId : prev.attachmentFileId,
      attachmentName: payload.attachmentName !== undefined ? payload.attachmentName : prev.attachmentName,
      attachmentMimeType: payload.attachmentMimeType !== undefined ? payload.attachmentMimeType : prev.attachmentMimeType,
      isFinalized: Boolean(prev.isFinalized),
      finalizedBy: prev.finalizedBy || '',
      finalizedAt: prev.finalizedAt || '',
      remarks: payload.remarks !== undefined ? payload.remarks : prev.remarks,
      createdBy: prev.createdBy || userProfile.email,
      createdAt: prev.createdAt || nowIso,
      updatedBy: userProfile.email,
      updatedAt: nowIso
    });
    if (existingIdx >= 0) list[existingIdx] = normalized;
    else list.unshift(normalized);
    savePoQuotationsStore_(list);

    appendPurchaseAuditEvent_(userProfile, 'PO_QUOTATION', normalized.quotationId, 'QUOTATION_RECEIVED_SAVED', '', 'RECEIVED', normalized.netAmount, normalized.quotationNo,
      'Saved quotation ' + normalized.quotationNo + ' from ' + normalized.supplierName + ' (Net: INR ' + normalized.netAmount + ')');
    return { ok: true, data: normalized, quotations: list, message: 'Quotation "' + normalized.quotationNo + '" recorded.' };
  } finally {
    lock.releaseLock();
  }
}

function finalizeSupplierQuotationForUser_(userProfile, payload) {
  var authErr = enforcePurchaseOrdersAccess_(userProfile);
  if (authErr) return authErr;
  var caps = getPoRoleCapabilities_(userProfile);
  if (!caps.canCreatePo && !caps.canEditPo && !caps.canVerifyFinance && !caps.canApproveDirector) {
    return errorResponse_('FORBIDDEN', 'You do not have permission to finalize a supplier quotation.');
  }
  payload = payload || {};
  var quotationId = purchaseTrim_(payload.quotationId);
  if (!quotationId) return errorResponse_('INVALID_INPUT', 'Quotation ID is required.');

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return errorResponse_('CONCURRENT_LOCKED', 'Another quotation finalization is in progress.');
  }
  try {
    var list = loadAllPoQuotations_();
    var target = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].quotationId === quotationId) { target = list[i]; break; }
    }
    if (!target) return errorResponse_('NOT_FOUND', 'Quotation "' + quotationId + '" was not found.');

    var nowIso = purchaseNowIso_();
    var scopePoId = purchaseTrim_(payload.poId || target.poId);
    var scopePrKey = (Array.isArray(payload.prIds) && payload.prIds.length > 0 ? payload.prIds : target.prIds).join('|');
    list.forEach(function(q) {
      var sameScope = (scopePoId && q.poId && q.poId === scopePoId) ||
        (scopePrKey && q.prIds && q.prIds.join('|') === scopePrKey) ||
        (!scopePoId && !scopePrKey && q.mouldNo && target.mouldNo && q.mouldNo === target.mouldNo);
      if (sameScope && q.quotationId !== quotationId) {
        q.isFinalized = false;
      }
    });
    target.isFinalized = true;
    target.poId = scopePoId || target.poId;
    target.finalizedBy = userProfile.email;
    target.finalizedAt = nowIso;
    target.updatedBy = userProfile.email;
    target.updatedAt = nowIso;
    savePoQuotationsStore_(list);

    appendPurchaseAuditEvent_(userProfile, 'PO_QUOTATION', target.quotationId, 'QUOTATION_FINALIZED', 'RECEIVED', 'FINALIZED', target.netAmount, target.quotationNo,
      'Finalized supplier quotation ' + target.quotationNo + ' (' + target.supplierName + ') for PO preparation.');
    return {
      ok: true,
      data: target,
      quotations: list,
      message: 'Quotation "' + target.quotationNo + '" finalized. Competing quotations remain archived internally and are excluded from supplier PO printouts.'
    };
  } finally {
    lock.releaseLock();
  }
}

function listQuotationsReceivedForUser_(userProfile, filter) {
  var authErr = enforcePurchaseOrdersAccess_(userProfile);
  if (authErr) return authErr;
  filter = filter || {};
  var list = loadAllPoQuotations_();
  var mouldF = purchaseTrim_(filter.mouldNo).toUpperCase();
  var poIdF = purchaseTrim_(filter.poId);
  var prIdF = purchaseTrim_(filter.prId);
  var filtered = list.filter(function(q) {
    if (poIdF && q.poId && q.poId !== poIdF) return false;
    if (mouldF && q.mouldNo && q.mouldNo.toUpperCase() !== mouldF) return false;
    if (prIdF && q.prIds.indexOf(prIdF) === -1) return false;
    return true;
  });
  return { ok: true, data: filtered };
}

function backfillLegacyApprovedPoGsnAndQrForUser_(userProfile, options) {
  var migRes = migratePurchaseOrderGsnsForUser_(userProfile, options || {});
  if (!migRes || !migRes.ok) return migRes;
  appendPurchaseAuditEvent_(userProfile, 'PO_MIGRATION', 'LEGACY-GSN-QR', 'LEGACY_PO_GSN_QR_BACKFILLED', '', 'COMPLETED', 0, '',
    'Authorized GSN + QR token backfill completed: ' + migRes.data.migratedCount + ' backfilled, ' + migRes.data.skippedAlreadyAssignedCount + ' already valid.');
  return migRes;
}

function evaluatePoBudgetPreviewForUser_(userProfile, payload) {
  var authErr = enforcePurchaseOrdersAccess_(userProfile);
  if (authErr) return authErr;
  payload = payload || {};
  var existingOrders = loadAllPurchaseOrders_();
  var catalogs = (typeof loadPurchaseReferenceCatalogs_ === 'function') ? loadPurchaseReferenceCatalogs_() : {};
  var lines = Array.isArray(payload.lines) ? payload.lines : [];
  var additionalCharges = purchaseRound2_(Math.max(0, Number(payload.additionalCharges) || 0));
  var discountPct = purchaseRound2_(Math.max(0, Math.min(100, Number(payload.discountPct) || 0)));
  var sumLines = purchaseRound2_(lines.reduce(function(acc, l) {
    if (!l) return acc;
    var amt = (l.lineAmount !== undefined && l.lineAmount !== null && l.lineAmount !== '')
      ? Number(l.lineAmount)
      : ((Number(l.poQty !== undefined ? l.poQty : l.qty) || 0) * (Number(l.unitPrice) || 0));
    return acc + (Number(amt) || 0);
  }, 0));
  var discAmt = purchaseRound2_(Math.max(0, Number(payload.discountAmount) || (discountPct > 0 ? sumLines * discountPct / 100 : 0)));
  var finalPay = purchaseRound2_(Math.max(0, sumLines - discAmt) + additionalCharges);
  var poCandidate = {
    poId: purchaseTrim_(payload.poId),
    projectId: purchaseTrim_(payload.projectId),
    mouldNumbersSummary: purchaseTrim_(payload.mouldNumbersSummary || payload.mouldNo),
    lines: lines,
    finalPayableAmount: finalPay,
    totalPoValue: finalPay
  };
  var evalRes = evaluatePoBudgetUtilization_(poCandidate, catalogs, existingOrders, purchaseTrim_(payload.poId));
  return { ok: true, data: evalRes };
}