/**
 * ============================================================================
 * WorkbookRepository.gs — Read-Only Data Access Layer for Google Sheets
 * Role-Based Manufacturing Reporting Website
 * ============================================================================
 *
 * Connects to the converted Google Sheets workbook in Google Drive.
 * All operations are strictly READ-ONLY.
 */

var _ktplExecWorkbookMap = {};
var _ktplExecSheetDataMap = {};
var _ktplExecMouldWbMap = {};
var _ktplExecBomWbMap = {};
var _ktplExecAllSheetsMap = {};
var _ktplExecHeadersMap = {};

function clearAllExecutionReadCaches_() {
  _ktplExecWorkbookMap = {};
  _ktplExecSheetDataMap = {};
  _ktplExecMouldWbMap = {};
  _ktplExecBomWbMap = {};
  _ktplExecAllSheetsMap = {};
  _ktplExecHeadersMap = {};
}

function getWorkbookRefVersion_(wbId) {
  var id = String(wbId || '').trim();
  if (!id) return '0';
  var cacheKey = 'ktpl_wb_ref_ver_' + id;
  try {
    var cache = CacheService.getScriptCache();
    if (cache) {
      var cv = cache.get(cacheKey);
      if (cv) return String(cv);
    }
  } catch (eC) {}
  try {
    var pv = PropertiesService.getScriptProperties().getProperty(cacheKey);
    if (pv) {
      try {
        var cachePut = CacheService.getScriptCache();
        if (cachePut) cachePut.put(cacheKey, String(pv), 300);
      } catch (eCp) {}
      return String(pv);
    }
  } catch (eP) {}
  return '1';
}

function invalidateWorkbookReadCache_(sheetNameOpt, wbIdOpt) {
  clearAllExecutionReadCaches_();
  var id = wbIdOpt ? String(wbIdOpt).trim() : (typeof getWorkbookId_ === 'function' ? String(getWorkbookId_() || '').trim() : '');
  var mouldId = (typeof getMouldWorkbookId_ === 'function') ? String(getMouldWorkbookId_() || '').trim() : '';
  var ids = [];
  if (id) ids.push(id);
  if (mouldId && ids.indexOf(mouldId) === -1) ids.push(mouldId);

  var newVer = String(new Date().getTime()) + '_' + Math.floor(Math.random() * 1000);
  var cache = null;
  try { cache = CacheService.getScriptCache(); } catch (eC) {}
  var props = null;
  try { props = PropertiesService.getScriptProperties(); } catch (eP) {}

  for (var i = 0; i < ids.length; i++) {
    var verKey = 'ktpl_wb_ref_ver_' + ids[i];
    if (sheetNameOpt) {
      var curVer = getWorkbookRefVersion_(ids[i]);
      if (cache) {
        try { cache.remove('mfg_sdata_' + ids[i] + '_' + curVer + '_' + sheetNameOpt); } catch (eRmSd) {}
        try { cache.remove('mfg_headers_' + ids[i] + '_' + sheetNameOpt); } catch (eRmHdr) {}
      }
    } else {
      if (props) {
        try { props.setProperty(verKey, newVer); } catch (ePv) {}
      }
      if (cache) {
        try { cache.put(verKey, newVer, 300); } catch (eCv) {}
        try { cache.remove('mfg_all_sheet_names_' + ids[i]); } catch (eRmAll) {}
      }
    }
  }
}

function getPortalSyncToken_(domainKey) {
  var dk = String(domainKey || 'GLOBAL').toUpperCase().trim();
  var cacheKey = 'ktpl_sync_tok_' + dk;
  try {
    var cache = CacheService.getScriptCache();
    if (cache) {
      var cached = cache.get(cacheKey);
      if (cached) return String(cached);
    }
  } catch (eC) {}
  try {
    var stored = PropertiesService.getScriptProperties().getProperty(cacheKey);
    if (stored) {
      try {
        var c2 = CacheService.getScriptCache();
        if (c2) c2.put(cacheKey, String(stored), 300);
      } catch (eCp) {}
      return String(stored);
    }
  } catch (eP) {}
  return '1';
}

function getCompositeSyncToken_(domains) {
  var list = Array.isArray(domains) ? domains : [domains || 'GLOBAL'];
  var cleanDomains = [];
  var keys = [];
  for (var i = 0; i < list.length; i++) {
    var dk = String(list[i] || '').toUpperCase().trim();
    if (!dk) continue;
    cleanDomains.push(dk);
    keys.push('ktpl_sync_tok_' + dk);
  }
  if (keys.length === 0) return '';
  var cache = null;
  var cachedMap = null;
  try {
    cache = CacheService.getScriptCache();
    if (cache && typeof cache.getAll === 'function') {
      cachedMap = cache.getAll(keys) || {};
    }
  } catch (eCa) {}
  if (cachedMap) {
    var props = null;
    var parts = [];
    for (var j = 0; j < cleanDomains.length; j++) {
      var k = keys[j];
      var v = cachedMap[k];
      if (!v) {
        if (!props) {
          try { props = PropertiesService.getScriptProperties(); } catch (eP) {}
        }
        v = props ? props.getProperty(k) : '';
        if (v && cache) {
          try { cache.put(k, String(v), 300); } catch (eCp) {}
        }
      }
      parts.push(cleanDomains[j] + ':' + (v ? String(v) : '1'));
    }
    return parts.join('|');
  }
  return cleanDomains.map(function(d) { return d + ':' + getPortalSyncToken_(d); }).join('|');
}

function bumpPortalSyncToken_(domains) {
  clearAllExecutionReadCaches_();
  var list = Array.isArray(domains) ? domains : [domains || 'GLOBAL'];
  var nextTok = String(new Date().getTime()) + '_' + Math.floor(Math.random() * 10000);
  var cache = null;
  try { cache = CacheService.getScriptCache(); } catch (eC) {}
  var props = null;
  try { props = PropertiesService.getScriptProperties(); } catch (eP) {}
  for (var i = 0; i < list.length; i++) {
    var dk = String(list[i] || '').toUpperCase().trim();
    if (!dk) continue;
    var cacheKey = 'ktpl_sync_tok_' + dk;
    if (props) {
      try { props.setProperty(cacheKey, nextTok); } catch (ePs) {}
    }
    if (cache) {
      try { cache.put(cacheKey, nextTok, 300); } catch (eCs) {}
    }
  }
  return nextTok;
}

function isWorkbookConfigured_() {
  var id = getWorkbookId_();
  return !!(id && id.trim().length > 0);
}

function openWorkbook_(opts) {
  opts = opts || {};
  var id = getWorkbookId_();
  if (!id) {
    return null;
  }
  var cleanId = id.trim();
  if (!opts.forceRefresh && _ktplExecWorkbookMap[cleanId] && (new Date().getTime() - _ktplExecWorkbookMap[cleanId].ts) < 30000) {
    return _ktplExecWorkbookMap[cleanId].wb;
  }
  try {
    var wb = SpreadsheetApp.openById(cleanId);
    _ktplExecWorkbookMap[cleanId] = { wb: wb, ts: new Date().getTime() };
    return wb;
  } catch (e) {
    Logger.log('WorkbookRepository: Error opening workbook ID "' + id + '": ' + e.message);
    return null;
  }
}

function getAllSheetNames_() {
  var wbId = getWorkbookId_();
  if (!wbId) {
    Logger.log('WorkbookRepository: WORKBOOK_ID missing/invalid in getAllSheetNames() (fail-closed).');
    return [];
  }
  var cleanWbId = String(wbId).trim();
  if (_ktplExecAllSheetsMap[cleanWbId]) {
    return _ktplExecAllSheetsMap[cleanWbId];
  }

  var cache = CacheService.getScriptCache();
  var cacheKey = 'mfg_all_sheet_names_' + cleanWbId;

  if (cache) {
    var cached = cache.get(cacheKey);
    if (cached) {
      try {
        var parsedNames = JSON.parse(cached);
        if (Array.isArray(parsedNames)) {
          _ktplExecAllSheetsMap[cleanWbId] = parsedNames;
          return parsedNames;
        }
      } catch (e) {}
    }
  }

  var wb = openWorkbook_();
  if (!wb) {
    Logger.log('WorkbookRepository: Workbook unavailable in getAllSheetNames() (fail-closed).');
    return [];
  }

  var names = [];
  var sheets = wb.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    names.push(sheets[i].getName());
  }

  _ktplExecAllSheetsMap[cleanWbId] = names;
  if (cache && names.length > 0) {
    try {
      cache.put(cacheKey, JSON.stringify(names), CACHE_TTL.SHEET_METADATA);
    } catch (e) {}
  }

  return names;
}

function getDivisionSheetNames_(divisionKey) {
  if (!DIVISIONS[divisionKey]) return [];
  var prefix = DIVISIONS[divisionKey].prefix;
  var allSheets = getAllSheetNames_();

  return allSheets.filter(function(name) {
    return name.indexOf(prefix) === 0;
  });
}

function getAccessibleSheetMetadata_(userProfile) {
  var result = [];
  var accessibleDivisions = userProfile.accessibleDivisions || [];

  for (var i = 0; i < accessibleDivisions.length; i++) {
    var dk = accessibleDivisions[i];
    var div = DIVISIONS[dk];
    if (!div) continue;

    var sheetNames = getDivisionSheetNames_(dk);
    result.push({
      divisionKey: dk,
      divisionLabel: div.label,
      prefix: div.prefix,
      code: div.code,
      icon: div.icon,
      sheets: sheetNames.map(function(sName) {
        return { name: sName };
      })
    });
  }

  return result;
}

function getSheetHeaders_(sheetName) {
  if (!sheetName || typeof sheetName !== 'string') return [];
  var wbId = getWorkbookId_();
  if (!wbId) {
    Logger.log('WorkbookRepository: WORKBOOK_ID missing/invalid in getSheetHeaders() (fail-closed).');
    return [];
  }
  var execHdrKey = String(wbId).trim() + '::' + sheetName;
  if (_ktplExecHeadersMap[execHdrKey]) {
    return _ktplExecHeadersMap[execHdrKey];
  }
  if (_ktplExecSheetDataMap[execHdrKey] && _ktplExecSheetDataMap[execHdrKey].val && Array.isArray(_ktplExecSheetDataMap[execHdrKey].val.headers)) {
    _ktplExecHeadersMap[execHdrKey] = _ktplExecSheetDataMap[execHdrKey].val.headers;
    return _ktplExecSheetDataMap[execHdrKey].val.headers;
  }

  var cache = CacheService.getScriptCache();
  var cacheKey = 'mfg_headers_' + wbId + '_' + sheetName;

  if (cache) {
    var cached = cache.get(cacheKey);
    if (cached) {
      try {
        var parsedHdr = JSON.parse(cached);
        if (Array.isArray(parsedHdr)) {
          _ktplExecHeadersMap[execHdrKey] = parsedHdr;
          return parsedHdr;
        }
      } catch (e) {}
    }
  }

  var wb = openWorkbook_();
  if (!wb) {
    Logger.log('WorkbookRepository: Workbook unavailable in getSheetHeaders("' + sheetName + '") (fail-closed).');
    return [];
  }

  var headers = [];
  var sheet = wb.getSheetByName(sheetName);
  if (sheet) {
    var lastCol = sheet.getLastColumn();
    if (lastCol > 0) {
      var values = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
      headers = values.map(function(h) {
        return (h !== null && h !== undefined) ? String(h).trim() : '';
      });
      while (headers.length > 0 && headers[headers.length - 1] === '') {
        headers.pop();
      }
    }
  }

  _ktplExecHeadersMap[execHdrKey] = headers;
  if (cache && headers.length > 0) {
    try {
      cache.put(cacheKey, JSON.stringify(headers), CACHE_TTL.SHEET_METADATA);
    } catch (e) {}
  }

  return headers;
}

function readSheetData_(sheetName, opts) {
  opts = opts || {};
  if (!sheetName || typeof sheetName !== 'string') {
    return { headers: [], rows: [], totalRows: 0, isSampleData: false, workbookMissing: false };
  }
  var wbId = (typeof getWorkbookId_ === 'function') ? String(getWorkbookId_() || '').trim() : '';
  var forceRefresh = Boolean(opts.forceRefresh);
  var nowMs = new Date().getTime();
  var execKey = wbId + '::' + sheetName;
  if (!forceRefresh && _ktplExecSheetDataMap[execKey] && (nowMs - _ktplExecSheetDataMap[execKey].ts) < 30000) {
    return _ktplExecSheetDataMap[execKey].val;
  }

  var refVer = wbId ? getWorkbookRefVersion_(wbId) : '0';
  var cache = null;
  var cacheKey = 'mfg_sdata_' + wbId + '_' + refVer + '_' + sheetName;
  try { cache = CacheService.getScriptCache(); } catch (eC) {}
  if (!forceRefresh && cache && wbId) {
    try {
      var cachedRaw = cache.get(cacheKey);
      if (cachedRaw) {
        var parsed = JSON.parse(cachedRaw);
        if (parsed && Array.isArray(parsed.rows)) {
          _ktplExecSheetDataMap[execKey] = { ts: nowMs, val: parsed };
          if (Array.isArray(parsed.headers)) _ktplExecHeadersMap[execKey] = parsed.headers;
          return parsed;
        }
      }
    } catch (eParse) {}
  }

  var wb = openWorkbook_({ forceRefresh: forceRefresh });
  if (!wb) {
    Logger.log('WorkbookRepository: Workbook unavailable in readSheetData("' + sheetName + '") (fail-closed, sample data disabled).');
    return {
      headers: [],
      rows: [],
      totalRows: 0,
      isSampleData: false,
      workbookMissing: true
    };
  }

  var sheet = wb.getSheetByName(sheetName);
  if (!sheet) {
    var missingRes = { headers: [], rows: [], totalRows: 0, isSampleData: false };
    _ktplExecSheetDataMap[execKey] = { ts: nowMs, val: missingRes };
    return missingRes;
  }

  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow <= 0 || lastCol <= 0) {
    var emptyHdrRes = { headers: [], rows: [], totalRows: 0, isSampleData: false };
    _ktplExecHeadersMap[execKey] = [];
    _ktplExecSheetDataMap[execKey] = { ts: nowMs, val: emptyHdrRes };
    return emptyHdrRes;
  }

  // Single batch read of headers + data rows to halve Google Sheets RPC calls on cold loads
  var allValues = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  var headers = (allValues[0] || []).map(function(h) {
    return (h !== null && h !== undefined) ? String(h).trim() : '';
  });
  while (headers.length > 0 && headers[headers.length - 1] === '') {
    headers.pop();
  }
  _ktplExecHeadersMap[execKey] = headers;
  if (cache && headers.length > 0) {
    try {
      cache.put('mfg_headers_' + wbId + '_' + sheetName, JSON.stringify(headers), CACHE_TTL.SHEET_METADATA);
    } catch (eHdrPut) {}
  }
  if (headers.length === 0) {
    var emptyResNoHdr = { headers: [], rows: [], totalRows: 0, isSampleData: false };
    _ktplExecSheetDataMap[execKey] = { ts: nowMs, val: emptyResNoHdr };
    return emptyResNoHdr;
  }

  var totalDataRows = Math.max(0, lastRow - 1);
  if (totalDataRows === 0) {
    var emptyRes = { headers: headers, rows: [], totalRows: 0, isSampleData: false };
    _ktplExecSheetDataMap[execKey] = { ts: nowMs, val: emptyRes };
    return emptyRes;
  }

  var records = [];

  for (var r = 1; r < allValues.length; r++) {
    var row = allValues[r];
    var isBlank = true;
    for (var bc = 0; bc < headers.length; bc++) {
      var cell = row[bc];
      if (cell !== '' && cell !== null && cell !== undefined) {
        isBlank = false;
        break;
      }
    }
    if (isBlank) continue;

    var record = {};
    for (var c = 0; c < headers.length; c++) {
      var val = row[c];
      if (val instanceof Date) {
        record[headers[c]] = val.toISOString().split('T')[0];
      } else {
        record[headers[c]] = (val !== null && val !== undefined) ? val : '';
      }
    }
    record['__rowIndex'] = r + 1;
    records.push(record);
  }

  var out = {
    headers: headers,
    rows: records,
    totalRows: records.length,
    isSampleData: false
  };
  _ktplExecSheetDataMap[execKey] = { ts: nowMs, val: out };
  if (cache && wbId) {
    try {
      var serialized = JSON.stringify(out);
      if (serialized.length <= 90000) {
        cache.put(cacheKey, serialized, 300);
      }
    } catch (ePut) {}
  }
  return out;
}

function getSheetSummary_(sheetName) {
  var dataResult = readSheetData_(sheetName);
  var headers = dataResult.headers;
  var rows = dataResult.rows;

  if (rows.length === 0) {
    return {
      sheetName: sheetName,
      rowCount: 0,
      columns: {},
      isEmpty: true,
      isSampleData: false,
      workbookMissing: Boolean(dataResult.workbookMissing)
    };
  }

  var columnSummaries = {};

  for (var h = 0; h < headers.length; h++) {
    var header = headers[h];
    var numericVals = [];
    var dateVals = [];
    var uniqueSet = {};

    for (var r = 0; r < rows.length; r++) {
      var val = rows[r][header];
      if (val === '' || val === null || val === undefined) continue;

      if (typeof val === 'number' && !isNaN(val)) {
        numericVals.push(val);
      } else if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) {
        dateVals.push(val);
      }

      var sVal = String(val);
      if (Object.keys(uniqueSet).length < 50) {
        uniqueSet[sVal] = (uniqueSet[sVal] || 0) + 1;
      }
    }

    var summary = {
      header: header,
      uniqueCount: Object.keys(uniqueSet).length
    };

    if (numericVals.length > 0) {
      summary.type = 'numeric';
      summary.sum = numericVals.reduce(function(a, b) { return a + b; }, 0);
      summary.avg = Math.round((summary.sum / numericVals.length) * 100) / 100;
      summary.min = Math.min.apply(null, numericVals);
      summary.max = Math.max.apply(null, numericVals);
    } else if (dateVals.length > 0) {
      summary.type = 'date';
      dateVals.sort();
      summary.earliest = dateVals[0];
      summary.latest = dateVals[dateVals.length - 1];
    } else {
      summary.type = 'text';
    }

    columnSummaries[header] = summary;
  }

  return {
    sheetName: sheetName,
    rowCount: rows.length,
    columns: columnSummaries,
    isEmpty: false,
    isSampleData: dataResult.isSampleData
  };
}

// ─── Stage 1 Realistic Sample Data Fallback ─────────────────────────────────

function getSampleSheetNames_() {
  return [
    'PM_1_Production Plan', 'PM_2_Daily Output', 'PM_3_Machine Utilizatio', 'PM_4_Workforce Allocati', 'PM_5_Production Downtim',
    'QAQC_1_Incoming Inspectio', 'QAQC_2_In-Process Inspect', 'QAQC_3_Final Inspection', 'QAQC_4_Nonconformance Reg', 'QAQC_5_Calibration Regist',
    'ME_1_Preventive Mainten', 'ME_2_Breakdown Log', 'ME_3_Spare Parts Usage', 'ME_4_Work Orders', 'ME_5_Energy Monitoring',
    'SCPS_1_Purchase Requisiti', 'SCPS_2_Supplier Register', 'SCPS_3_Purchase Orders', 'SCPS_4_Inventory Stock', 'SCPS_5_Goods Receipt',
    'RDPD_1_R&D Projects', 'RDPD_2_Prototype Testing', 'RDPD_3_Design Change Requ', 'RDPD_4_Product Requiremen', 'RDPD_5_Innovation Pipelin',
    'HSE_1_Safety Inspections', 'HSE_2_Incident Register', 'HSE_3_Training Register', 'HSE_4_PPE Distribution', 'HSE_5_Environmental Moni',
    'FA_1_Department Budget', 'FA_2_Expense Claims', 'FA_3_Supplier Invoices', 'FA_4_Costing Register', 'FA_5_Capital Expenditur',
    'HRA_1_Employee Master', 'HRA_2_Attendance Registe', 'HRA_3_Training and Devel', 'HRA_4_Recruitment Tracke', 'HRA_5_Performance Review',
    'LDD_1_Dispatch Register', 'LDD_2_Shipment Tracking', 'LDD_3_Fleet Register', 'LDD_4_Freight Cost', 'LDD_5_Finished Goods',
    'SMCR_1_Sales Orders', 'SMCR_2_Customer Register', 'SMCR_3_Sales Pipeline', 'SMCR_4_Customer Complaint', 'SMCR_5_Marketing Campaign', 'SMCR_6_Sales Project Tracker',
    'ITA_1_IT Asset Register', 'ITA_2_IT Support Tickets', 'ITA_3_System Access Regi', 'ITA_4_Automation Equipme', 'ITA_5_Cybersecurity Even'
  ];
}

function getSampleHeaders_(sheetName) {
  if (sheetName.indexOf('PM_1') === 0) return ['Plan_ID', 'Product', 'Line', 'Planned_Units', 'Actual_Units', 'Shift', 'Supervisor', 'Status'];
  if (sheetName.indexOf('QAQC_1') === 0) return ['Inspection_ID', 'Date', 'Supplier', 'Material_Code', 'Lot_Number', 'Sample_Size', 'Accepted_Units', 'Rejected_Units'];
  if (sheetName.indexOf('ME_1') === 0) return ['PM_ID', 'Machine_ID', 'Machine_Type', 'Department', 'Scheduled_Date', 'Completed_Date', 'Technician', 'Status'];
  if (sheetName.indexOf('FA_1') === 0) return ['Budget_ID', 'Financial_Year', 'Department', 'Budget_INR', 'Actual_Spend_INR', 'Variance_INR', 'Budget_Owner', 'Review_Status'];
  if (sheetName.indexOf('FA_3') === 0) return ['Invoice_ID', 'Invoice_Date', 'Supplier_ID', 'PO_ID', 'Invoice_Amount_INR', 'Due_Date', 'Payment_Date', 'Payment_Status'];
  if (sheetName.indexOf('SCPS_1') === 0) return ['PR_ID', 'Request_Date', 'Department', 'Item_Code', 'Description', 'Quantity', 'Required_Date', 'Approval_Status'];
  if (sheetName.indexOf('SCPS_3') === 0) return ['PO_ID', 'Order_Date', 'Supplier_ID', 'Item_Code', 'Quantity', 'Unit_Price_INR', 'Expected_Date', 'PO_Status'];
  if (sheetName.indexOf('HRA_1') === 0) return ['Employee_ID', 'Employee_Name', 'Department', 'Designation', 'Joining_Date', 'Employment_Type', 'Manager_ID', 'Employment_Status'];
  if (sheetName.indexOf('SMCR_1') === 0) return ['Order_ID', 'Order_Date', 'Customer_ID', 'Product', 'Quantity', 'Unit_Price_INR', 'Order_Value_INR', 'Order_Status'];
  if (sheetName.indexOf('SMCR_6') === 0) {
    return (typeof SALES_PROJECT_TRACKER_HEADERS !== 'undefined')
      ? SALES_PROJECT_TRACKER_HEADERS.slice()
      : ['Customer Name', 'Mold Number', 'Project Name / Description', 'Quantity', 'Mould Cost', 'Mould Status', 'Received Cost', 'Pending Cost', 'Advance Payment Progress', 'Current Status', 'Received in Advance %', 'Balance %', 'Period', 'Remark'];
  }
  return ['Record_ID', 'Date', 'Department', 'Item_Name', 'Quantity', 'Status', 'Supervisor'];
}

function getSampleRows_(sheetName) {
  var headers = getSampleHeaders_(sheetName);
  var rows = [];

  if (sheetName.indexOf('PM_1') === 0) {
    rows = [
      { Plan_ID: 'PP-101', Product: 'Circuit Box Pro', Line: 'Line A', Planned_Units: 1200, Actual_Units: 1180, Shift: 'Shift 1', Supervisor: 'R. Sharma', Status: 'Completed' },
      { Plan_ID: 'PP-102', Product: 'Junction Enclosure 4X', Line: 'Line B', Planned_Units: 850, Actual_Units: 860, Shift: 'Shift 2', Supervisor: 'V. Patel', Status: 'Completed' },
      { Plan_ID: 'PP-103', Product: 'Thermal Relay Housing', Line: 'Line A', Planned_Units: 1500, Actual_Units: 1420, Shift: 'Shift 1', Supervisor: 'A. Singh', Status: 'In Progress' },
      { Plan_ID: 'PP-104', Product: 'Industrial Multi-Connector', Line: 'Line C', Planned_Units: 600, Actual_Units: 590, Shift: 'Shift 3', Supervisor: 'K. Nair', Status: 'Completed' },
      { Plan_ID: 'PP-105', Product: 'High-Voltage Insulator', Line: 'Line B', Planned_Units: 950, Actual_Units: 910, Shift: 'Shift 2', Supervisor: 'P. Joshi', Status: 'Planned' }
    ];
  } else if (sheetName.indexOf('QAQC_1') === 0) {
    rows = [
      { Inspection_ID: 'QC-801', Date: '2026-10-10', Supplier: 'Apex Polymers Ltd', Material_Code: 'POLY-55', Lot_Number: 'LOT-901', Sample_Size: 50, Accepted_Units: 49, Rejected_Units: 1 },
      { Inspection_ID: 'QC-802', Date: '2026-10-11', Supplier: 'Precision Copper Works', Material_Code: 'COP-102', Lot_Number: 'LOT-902', Sample_Size: 80, Accepted_Units: 80, Rejected_Units: 0 },
      { Inspection_ID: 'QC-803', Date: '2026-10-12', Supplier: 'Standard Fasteners', Material_Code: 'FAS-004', Lot_Number: 'LOT-903', Sample_Size: 100, Accepted_Units: 98, Rejected_Units: 2 },
      { Inspection_ID: 'QC-804', Date: '2026-10-13', Supplier: 'Silicone Seals India', Material_Code: 'SIL-77', Lot_Number: 'LOT-904', Sample_Size: 60, Accepted_Units: 60, Rejected_Units: 0 }
    ];
  } else if (sheetName.indexOf('FA_1') === 0) {
    rows = [
      { Budget_ID: 'B-2026-PM', Financial_Year: 'FY2026-27', Department: 'Production', Budget_INR: 45000000, Actual_Spend_INR: 42100000, Variance_INR: 2900000, Budget_Owner: 'R. Verma', Review_Status: 'Approved' },
      { Budget_ID: 'B-2026-ME', Financial_Year: 'FY2026-27', Department: 'Maintenance', Budget_INR: 18000000, Actual_Spend_INR: 17200000, Variance_INR: 800000, Budget_Owner: 'M. Deshmukh', Review_Status: 'Approved' },
      { Budget_ID: 'B-2026-QA', Financial_Year: 'FY2026-27', Department: 'QA/QC', Budget_INR: 12000000, Actual_Spend_INR: 11400000, Variance_INR: 600000, Budget_Owner: 'S. Kulkarni', Review_Status: 'Under Review' },
      { Budget_ID: 'B-2026-SC', Financial_Year: 'FY2026-27', Department: 'Supply Chain', Budget_INR: 22000000, Actual_Spend_INR: 21800000, Variance_INR: 200000, Budget_Owner: 'N. Rao', Review_Status: 'Approved' }
    ];
  } else if (sheetName.indexOf('SCPS_3') === 0) {
    rows = [
      { PO_ID: 'PI0001', Order_Date: '2026-05-10', Supplier_ID: 'SUP-01', Item_Code: 'STL-M2', Quantity: 20, Unit_Price_INR: 225000, Expected_Date: '2026-06-01', PO_Status: 'Open' },       // Approved: 4,500,000
      { PO_ID: 'PI0002', Order_Date: '2026-05-12', Supplier_ID: 'SUP-02', Item_Code: 'CMM-PRB', Quantity: 10, Unit_Price_INR: 200000, Expected_Date: '2026-06-05', PO_Status: 'Open' },     // Approved: 2,000,000
      { PO_ID: 'PI0003', Order_Date: '2026-05-15', Supplier_ID: 'SUP-03', Item_Code: 'CNC-SPN', Quantity: 7, Unit_Price_INR: 500000, Expected_Date: '2026-06-10', PO_Status: 'Open' },      // Approved: 3,500,000
      { PO_ID: 'PI0004', Order_Date: '2026-05-18', Supplier_ID: 'SUP-04', Item_Code: 'HOT-RN4', Quantity: 12, Unit_Price_INR: 500000, Expected_Date: '2026-06-15', PO_Status: 'Open' },     // Approved: 6,000,000
      { PO_ID: 'PI0005', Order_Date: '2026-05-20', Supplier_ID: 'SUP-05', Item_Code: 'PRT-SIM', Quantity: 5, Unit_Price_INR: 1000000, Expected_Date: '2026-06-20', PO_Status: 'Open' },     // Approved: 5,000,000
      { PO_ID: 'PI0006', Order_Date: '2026-05-22', Supplier_ID: 'SUP-06', Item_Code: 'BMP-MBS', Quantity: 8, Unit_Price_INR: 1000000, Expected_Date: '2026-06-25', PO_Status: 'Open' }      // Approved: 8,000,000
    ];
  } else if (sheetName.indexOf('SCPS_1') === 0) {
    rows = [
      { PR_ID: 'PI0001', Request_Date: '2026-05-01', Department: 'Production', Item_Code: 'STL-M2', Description: 'Core Cavity Hardening Steel Blocks', Quantity: 20, Required_Date: '2026-06-01', Approval_Status: 'Approved' },
      { PR_ID: 'PI0002', Request_Date: '2026-05-02', Department: 'Quality', Item_Code: 'CMM-PRB', Description: 'Optical Mould CMM Calibration Probes', Quantity: 10, Required_Date: '2026-06-05', Approval_Status: 'Approved' },
      { PR_ID: 'PI0003', Request_Date: '2026-05-03', Department: 'Maintenance', Item_Code: 'CNC-SPN', Description: 'CNC Milling Spindle Replacement Spares', Quantity: 7, Required_Date: '2026-06-10', Approval_Status: 'Approved' },
      { PR_ID: 'PI0004', Request_Date: '2026-05-04', Department: 'Stores', Item_Code: 'HOT-RN4', Description: 'Hot Runner Manifold Systems Batch 4', Quantity: 12, Required_Date: '2026-06-15', Approval_Status: 'Approved' },
      { PR_ID: 'PI0005', Request_Date: '2026-05-05', Department: 'R&D', Item_Code: 'PRT-SIM', Description: 'Rapid Prototype Tooling & Flow Simulation', Quantity: 5, Required_Date: '2026-06-20', Approval_Status: 'Approved' },
      { PR_ID: 'PI0006', Request_Date: '2026-05-06', Department: 'Production', Item_Code: 'BMP-MBS', Description: 'Bumper Fascia Injection Mould Base Set', Quantity: 8, Required_Date: '2026-06-25', Approval_Status: 'Approved' }
    ];
  } else if (sheetName.indexOf('FA_3') === 0) {
    rows = [
      { Invoice_ID: 'INV-101', Invoice_Date: '2026-05-25', Supplier_ID: 'SUP-01', PO_ID: 'PI0001', Invoice_Amount_INR: 1000000, Due_Date: '2026-06-25', Payment_Date: '2026-06-20', Payment_Status: 'Paid' },    // 1M / 4.5M = 22.2% (reaches 20%)
      { Invoice_ID: 'INV-102', Invoice_Date: '2026-05-26', Supplier_ID: 'SUP-02', PO_ID: 'PI0002', Invoice_Amount_INR: 850000, Due_Date: '2026-06-26', Payment_Date: '2026-06-21', Payment_Status: 'Paid' },     // 850k / 2M = 42.5% (reaches 20%, 40%)
      { Invoice_ID: 'INV-103', Invoice_Date: '2026-05-27', Supplier_ID: 'SUP-03', PO_ID: 'PI0003', Invoice_Amount_INR: 2200000, Due_Date: '2026-06-27', Payment_Date: '2026-06-22', Payment_Status: 'Paid' },    // 2.2M / 3.5M = 62.86% (reaches 20%, 40%, 60%)
      { Invoice_ID: 'INV-104', Invoice_Date: '2026-05-28', Supplier_ID: 'SUP-04', PO_ID: 'PI0004', Invoice_Amount_INR: 5100000, Due_Date: '2026-06-28', Payment_Date: '2026-06-23', Payment_Status: 'Paid' },    // 5.1M / 6M = 85.0% (reaches 20%, 40%, 60%, 80%)
      { Invoice_ID: 'INV-105', Invoice_Date: '2026-05-29', Supplier_ID: 'SUP-05', PO_ID: 'PI0005', Invoice_Amount_INR: 4600000, Due_Date: '2026-06-29', Payment_Date: '2026-06-24', Payment_Status: 'Paid' },    // 4.6M / 5M = 92.0% (reaches 20%, 40%, 60%, 80%, 90%)
      { Invoice_ID: 'INV-106', Invoice_Date: '2026-05-30', Supplier_ID: 'SUP-06', PO_ID: 'PI0006', Invoice_Amount_INR: 7750000, Due_Date: '2026-06-30', Payment_Date: '2026-06-25', Payment_Status: 'Paid' }     // 7.75M / 8M = 96.88% (reaches 20,40,60,80,90,95% -> STOP)
    ];
  } else if (sheetName.indexOf('SMCR_6') === 0) {
    rows = (typeof getSalesProjectTrackerSampleRowsForSheet_ === 'function')
      ? getSalesProjectTrackerSampleRowsForSheet_()
      : [];
  } else {
    rows = [
      { Record_ID: 'REC-001', Date: '2026-10-01', Department: 'Manufacturing', Item_Name: 'Item Alpha', Quantity: 120, Status: 'Active', Supervisor: 'M. Officer' },
      { Record_ID: 'REC-002', Date: '2026-10-02', Department: 'Operations', Item_Name: 'Item Beta', Quantity: 95, Status: 'Completed', Supervisor: 'A. Engineer' },
      { Record_ID: 'REC-003', Date: '2026-10-03', Department: 'Quality', Item_Name: 'Item Gamma', Quantity: 240, Status: 'Active', Supervisor: 'S. Inspector' },
      { Record_ID: 'REC-004', Date: '2026-10-04', Department: 'Logistics', Item_Name: 'Item Delta', Quantity: 310, Status: 'Pending', Supervisor: 'D. Controller' }
    ];
  }

  return { headers: headers, rows: rows };
}
