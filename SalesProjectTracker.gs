/**
 * ============================================================================
 * SalesProjectTracker.gs — Sales Division Project Tracker (15 Attributes)
 * Role-Based Manufacturing Reporting Website
 * ============================================================================
 *
 * Strictly scoped to the SALES division (`enforceDivisionAccess(user, 'SALES')`).
 * Manages the 15 visible Sales Project Tracker attributes modeled on sales.pdf,
 * persisting to Script Properties (`SALES_PROJECT_TRACKER_STORE`) and syncing
 * to the `SMCR_6_Sales Project Tracker` worksheet when a live workbook is connected.
 */

var SALES_PROJECT_TRACKER_SHEET_NAME = 'SMCR_6_Sales Project Tracker';

var SALES_PROJECT_TRACKER_HEADERS = [
  'Customer Name',
  'Tool Number',
  'Project Name / Description',
  'Quantity',
  'Mould Cost',
  'Mould Status',
  'Received Cost',
  'Pending Cost',
  'Advance Payment Progress',
  'Current Status',
  'Received in Advance %',
  'Balance %',
  'Period',
  'Remark'
];

var SALES_TRACKER_PERCENT_OPTIONS = [
  '10%', '20%', '30%', '40%', '50%', '60%', '70%', '80%', '90%', '100%'
];

var SALES_TRACKER_STAGE_PERCENT_OPTIONS = [
  '0%', '10%', '20%', '30%', '40%', '50%', '60%', '70%', '80%', '90%', '100%'
];

var SALES_TRACKER_REMARK_PRESETS = [
  { key: '40_30_20_10', label: '40% / 30% / 20% / 10% (Default)', advancePct: '40%', trialPct: '30%', beforeDispatchPct: '20%', sopPct: '10%' },
  { key: '30_40_20_10', label: '30% / 40% / 20% / 10%', advancePct: '30%', trialPct: '40%', beforeDispatchPct: '20%', sopPct: '10%' },
  { key: '30_30_30_10', label: '30% / 30% / 30% / 10%', advancePct: '30%', trialPct: '30%', beforeDispatchPct: '30%', sopPct: '10%' },
  { key: '40_20_20_20', label: '40% / 20% / 20% / 20%', advancePct: '40%', trialPct: '20%', beforeDispatchPct: '20%', sopPct: '20%' },
  { key: '60_10_10_20', label: '60% / 10% / 10% / 20%', advancePct: '60%', trialPct: '10%', beforeDispatchPct: '10%', sopPct: '20%' }
];

var SALES_TRACKER_MOULD_STATUS_OPTIONS = [
  'TRAIL',
  'Hold',
  'Design',
  'Manufacturing'
];

var SALES_TRACKER_MOULD_STATUS_ALIAS_MAP = {
  TRAIL: 'TRAIL',
  TRIAL: 'TRAIL',
  HOLD: 'Hold',
  DESIGN: 'Design',
  MANUFACTURING: 'Manufacturing'
};

function normalizeSalesTrackerMouldStatus_(val, fallback) {
  var raw = String(val === null || val === undefined ? '' : val).trim();
  if (!raw) return fallback !== undefined ? fallback : 'TRAIL';
  var mapped = SALES_TRACKER_MOULD_STATUS_ALIAS_MAP[raw.toUpperCase()];
  if (mapped) return mapped;
  return fallback !== undefined ? fallback : raw;
}

var SALES_TRACKER_ADVANCE_PROGRESS_OPTIONS = [
  'Not Paid',
  'First Advance Paid',
  'Second Advance Paid',
  'Further Advance Paid',
  'Fully Paid'
];

var SALES_TRACKER_CURRENT_STATUS_OPTIONS = [
  'Active',
  'In Progress',
  'Hold',
  'Completed',
  'Closed'
];

/**
 * Initial 8 reference rows from C:\Users\sudar\Downloads\sales.pdf (read-only seed fallback).
 * PDF `Adv2` + `Trial` milestone percentages are consolidated into `Advance Trial` and
 * `Advance Payment Progress` per application schema requirements.
 */
var SALES_PROJECT_TRACKER_PDF_SEED = [
  {
    trackerId: 'SPT-SEED-3166',
    customerName: 'PREMIER',
    toolNumber: '3166',
    projectName: 'Cap Console Box',
    quantity: 1,
    mouldCost: 1700000,
    mouldStatus: 'TRAIL',
    receivedCost: 510000,
    pendingCost: 1190000,
    advancePct: '30%',
    trialPct: '40%',
    beforeDispatchPct: '20%',
    sopPct: '10%',
    advancePaymentProgress: 'First Advance Paid',
    currentStatus: 'Active'
  },
  {
    trackerId: 'SPT-SEED-3200',
    customerName: 'PREMIER',
    toolNumber: '3200',
    projectName: 'TOOLING FOR COVER HOOD LOCK MEMBER 72371-74Q00 (YFG)',
    quantity: 1,
    mouldCost: 4060000,
    mouldStatus: 'Hold',
    receivedCost: 0,
    pendingCost: 4060000,
    advancePct: '30%',
    trialPct: '40%',
    beforeDispatchPct: '20%',
    sopPct: '10%',
    advancePaymentProgress: 'Not Paid',
    currentStatus: 'Hold'
  },
  {
    trackerId: 'SPT-SEED-3211',
    customerName: 'SUNVACCUM',
    toolNumber: '3211',
    projectName: 'Mould & Fixture Trim Comp Front Pillar',
    quantity: 1,
    mouldCost: 3600000,
    mouldStatus: 'TRAIL',
    receivedCost: 2160000,
    pendingCost: 1440000,
    advancePct: '30%',
    trialPct: '30%',
    beforeDispatchPct: '30%',
    sopPct: '10%',
    advancePaymentProgress: 'Second Advance Paid',
    currentStatus: 'Active'
  },
  {
    trackerId: 'SPT-SEED-3212',
    customerName: 'SUNVACCUM',
    toolNumber: '3212',
    projectName: 'Mould And Fixture Trim Comp CTR Pillar',
    quantity: 1,
    mouldCost: 2700000,
    mouldStatus: 'TRAIL',
    receivedCost: 1620000,
    pendingCost: 1080000,
    advancePct: '30%',
    trialPct: '30%',
    beforeDispatchPct: '30%',
    sopPct: '10%',
    advancePaymentProgress: 'Second Advance Paid',
    currentStatus: 'Active'
  },
  {
    trackerId: 'SPT-SEED-3213',
    customerName: 'SUNVACCUM',
    toolNumber: '3213',
    projectName: 'Mould And Fixture Trim Comp Quarter Upper',
    quantity: 1,
    mouldCost: 6800000,
    mouldStatus: 'TRAIL',
    receivedCost: 4080000,
    pendingCost: 2720000,
    advancePct: '30%',
    trialPct: '30%',
    beforeDispatchPct: '30%',
    sopPct: '10%',
    advancePaymentProgress: 'Second Advance Paid',
    currentStatus: 'Active'
  },
  {
    trackerId: 'SPT-SEED-3221',
    customerName: 'TGSIN',
    toolNumber: '3221',
    projectName: '840D_MD-PANEL INSTRUMENT LWR NO.1/2',
    quantity: 1,
    mouldCost: 2600000,
    mouldStatus: 'TRAIL',
    receivedCost: 1820000,
    pendingCost: 780000,
    advancePct: '40%',
    trialPct: '30%',
    beforeDispatchPct: '20%',
    sopPct: '10%',
    advancePaymentProgress: 'Second Advance Paid',
    currentStatus: 'Active'
  },
  {
    trackerId: 'SPT-SEED-3222',
    customerName: 'TGSIN',
    toolNumber: '3222',
    projectName: '840D_MD-PANEL INSTR PNL FIN END RH/LH',
    quantity: 1,
    mouldCost: 3600000,
    mouldStatus: 'TRAIL',
    receivedCost: 2520000,
    pendingCost: 1080000,
    advancePct: '40%',
    trialPct: '30%',
    beforeDispatchPct: '20%',
    sopPct: '10%',
    advancePaymentProgress: 'Second Advance Paid',
    currentStatus: 'Active'
  },
  {
    trackerId: 'SPT-SEED-3223',
    customerName: 'TGSIN',
    toolNumber: '3223',
    projectName: '840D_MD-RETAINER CONSOLE BOX',
    quantity: 1,
    mouldCost: 2500000,
    mouldStatus: 'TRAIL',
    receivedCost: 1750000,
    pendingCost: 750000,
    advancePct: '40%',
    trialPct: '30%',
    beforeDispatchPct: '20%',
    sopPct: '10%',
    advancePaymentProgress: 'Second Advance Paid',
    currentStatus: 'Active'
  }
];

function parseSalesTrackerNumber_(val) {
  if (typeof val === 'number') {
    return isFinite(val) ? val : NaN;
  }
  if (val === null || val === undefined) return NaN;
  var raw = String(val).replace(/[\s,₹]/g, '').trim();
  if (!raw) return NaN;
  var n = Number(raw);
  return isFinite(n) ? n : NaN;
}

function salesTrackerRound2_(num) {
  if (!isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function formatSalesTrackerPct_(pctValue) {
  if (!isFinite(pctValue)) return '0%';
  var rounded = salesTrackerRound2_(pctValue);
  var text = (rounded % 1 === 0) ? String(Math.round(rounded)) : String(rounded);
  return text + '%';
}

function computeSalesTrackerPercentages_(mouldCost, receivedCost, pendingCost) {
  var mc = parseSalesTrackerNumber_(mouldCost);
  var rc = parseSalesTrackerNumber_(receivedCost);
  var pc = parseSalesTrackerNumber_(pendingCost);
  if (!isFinite(mc) || mc <= 0) {
    return {
      receivedInAdvancePctNum: 0,
      balancePctNum: 0,
      receivedInAdvancePct: '0%',
      balancePct: '0%'
    };
  }
  var recPct = salesTrackerRound2_((isFinite(rc) ? rc : 0) / mc * 100);
  var balPct = salesTrackerRound2_((isFinite(pc) ? pc : 0) / mc * 100);
  return {
    receivedInAdvancePctNum: recPct,
    balancePctNum: balPct,
    receivedInAdvancePct: formatSalesTrackerPct_(recPct),
    balancePct: formatSalesTrackerPct_(balPct)
  };
}

function normalizeSalesTrackerStagePctOption_(val, fallback) {
  var s = String(val === null || val === undefined ? '' : val).trim();
  if (!s) return fallback !== undefined ? fallback : '';
  if (/^\d+$/.test(s)) s = s + '%';
  if (SALES_TRACKER_STAGE_PERCENT_OPTIONS.indexOf(s) !== -1) return s;
  return fallback !== undefined ? fallback : '';
}

function normalizeSalesTrackerPctOption_(val, fallback) {
  var s = String(val === null || val === undefined ? '' : val).trim();
  if (!s) return fallback || '10%';
  if (/^\d+$/.test(s)) s = s + '%';
  if (SALES_TRACKER_PERCENT_OPTIONS.indexOf(s) !== -1) return s;
  return fallback || '10%';
}

function findSalesTrackerRemarkPresetByKey_(key) {
  var k = String(key || '').trim();
  for (var i = 0; i < SALES_TRACKER_REMARK_PRESETS.length; i++) {
    if (SALES_TRACKER_REMARK_PRESETS[i].key === k) return SALES_TRACKER_REMARK_PRESETS[i];
  }
  return null;
}

function findSalesTrackerRemarkPresetKey_(adv, tri, bd, sop) {
  for (var i = 0; i < SALES_TRACKER_REMARK_PRESETS.length; i++) {
    var p = SALES_TRACKER_REMARK_PRESETS[i];
    if (p.advancePct === adv && p.trialPct === tri && p.beforeDispatchPct === bd && p.sopPct === sop) {
      return p.key;
    }
  }
  return 'CUSTOM';
}

function formatSalesTrackerRemark_(adv, tri, bd, sop) {
  return 'Advance: ' + adv + ' | Trial: ' + tri + ' | Before Dispatch: ' + bd + ' | SOP: ' + sop;
}

function parseSalesTrackerRemarkString_(text) {
  var s = String(text === null || text === undefined ? '' : text).trim();
  if (!s) return null;
  var labeledRe = /advance\s*:\s*(\d+%?)\D+trial\s*:\s*(\d+%?)\D+before\s*dispatch\s*:\s*(\d+%?)\D+sop\s*:\s*(\d+%?)/i;
  var m = labeledRe.exec(s);
  if (!m) {
    var slashRe = /^(\d+%?)\s*\/\s*(\d+%?)\s*\/\s*(\d+%?)\s*\/\s*(\d+%?)$/;
    m = slashRe.exec(s);
  }
  if (!m) return null;
  var adv = normalizeSalesTrackerStagePctOption_(m[1], '');
  var tri = normalizeSalesTrackerStagePctOption_(m[2], '');
  var bd = normalizeSalesTrackerStagePctOption_(m[3], '');
  var sop = normalizeSalesTrackerStagePctOption_(m[4], '');
  if (!adv || !tri || !bd || !sop) return null;
  var sum = parseInt(adv, 10) + parseInt(tri, 10) + parseInt(bd, 10) + parseInt(sop, 10);
  if (sum !== 100) return null;
  return { advancePct: adv, trialPct: tri, beforeDispatchPct: bd, sopPct: sop };
}

var SALES_TRACKER_MONTH_NAMES_ = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

var SALES_TRACKER_MONTH_INDEX_MAP_ = {
  JAN: 1, JANUARY: 1,
  FEB: 2, FEBRUARY: 2,
  MAR: 3, MARCH: 3,
  APR: 4, APRIL: 4,
  MAY: 5,
  JUN: 6, JUNE: 6,
  JUL: 7, JULY: 7,
  AUG: 8, AUGUST: 8,
  SEP: 9, SEPT: 9, SEPTEMBER: 9,
  OCT: 10, OCTOBER: 10,
  NOV: 11, NOVEMBER: 11,
  DEC: 12, DECEMBER: 12
};

function getSalesTrackerTodayIso_() {
  try {
    if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.formatDate === 'function') {
      return Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
    }
  } catch (eDt) {}
  var now = new Date();
  var y = now.getFullYear();
  var m = String(now.getMonth() + 1);
  var d = String(now.getDate());
  return y + '-' + (m.length === 1 ? '0' + m : m) + '-' + (d.length === 1 ? '0' + d : d);
}

function buildSalesTrackerIsoDate_(yearNum, monthNum, dayNum) {
  var y = parseInt(yearNum, 10);
  var m = parseInt(monthNum, 10);
  var d = parseInt(dayNum, 10);
  if (!isFinite(y) || !isFinite(m) || !isFinite(d) || y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) {
    return '';
  }
  var dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== (m - 1) || dt.getDate() !== d) {
    return '';
  }
  var mm = String(m);
  var dd = String(d);
  return String(y) + '-' + (mm.length === 1 ? '0' + mm : mm) + '-' + (dd.length === 1 ? '0' + dd : dd);
}

function parseSalesTrackerDateValue_(val) {
  if (val === null || val === undefined || val === '') return '';
  if (Object.prototype.toString.call(val) === '[object Date]' || (typeof val === 'object' && typeof val.getFullYear === 'function')) {
    if (isNaN(val.getTime())) return '';
    try {
      if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.formatDate === 'function') {
        return Utilities.formatDate(val, 'Asia/Kolkata', 'yyyy-MM-dd');
      }
    } catch (eU) {}
    return buildSalesTrackerIsoDate_(val.getFullYear(), val.getMonth() + 1, val.getDate());
  }
  if (typeof val === 'number' && isFinite(val) && val > 20000 && val < 90000) {
    var excelEpochMs = Date.UTC(1899, 11, 30) + Math.floor(val) * 86400000;
    var exDt = new Date(excelEpochMs);
    return buildSalesTrackerIsoDate_(exDt.getUTCFullYear(), exDt.getUTCMonth() + 1, exDt.getUTCDate());
  }
  var s = String(val).trim();
  if (!s) return '';
  var isoMatch = /^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (isoMatch) {
    return buildSalesTrackerIsoDate_(isoMatch[1], isoMatch[2], isoMatch[3]);
  }
  var dmyMatch = /^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})$/.exec(s);
  if (dmyMatch) {
    return buildSalesTrackerIsoDate_(dmyMatch[3], dmyMatch[2], dmyMatch[1]);
  }
  var dayMonYearMatch = /(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/.exec(s);
  if (dayMonYearMatch) {
    var mIdx = SALES_TRACKER_MONTH_INDEX_MAP_[dayMonYearMatch[2].toUpperCase()];
    if (mIdx) return buildSalesTrackerIsoDate_(dayMonYearMatch[3], mIdx, dayMonYearMatch[1]);
  }
  var monYearMatch = /^([A-Za-z]{3,9})[-\s]+(\d{4})(?:\s*\(.*\))?$/.exec(s);
  if (monYearMatch) {
    var mIdx2 = SALES_TRACKER_MONTH_INDEX_MAP_[monYearMatch[1].toUpperCase()];
    if (mIdx2) return buildSalesTrackerIsoDate_(monYearMatch[2], mIdx2, 1);
  }
  var fyMatch = /^FY\s*(\d{4})\s*[-–]\s*(\d{2,4})$/i.exec(s);
  if (fyMatch) {
    return buildSalesTrackerIsoDate_(fyMatch[1], 4, 1);
  }
  return '';
}

function getSalesTrackerFinancialYearLabel_(isoDate) {
  var iso = parseSalesTrackerDateValue_(isoDate);
  if (!iso) return '';
  var parts = iso.split('-');
  var y = parseInt(parts[0], 10);
  var m = parseInt(parts[1], 10);
  var fyStart = (m >= 4) ? y : (y - 1);
  var fyEnd = fyStart + 1;
  return 'FY ' + fyStart + '–' + String(fyEnd).slice(-2);
}

function formatSalesTrackerPeriodLabel_(isoDate) {
  var iso = parseSalesTrackerDateValue_(isoDate);
  if (!iso) return '';
  var parts = iso.split('-');
  var y = parts[0];
  var m = parseInt(parts[1], 10);
  var d = parts[2];
  var monName = SALES_TRACKER_MONTH_NAMES_[m - 1] || 'Jan';
  var fy = getSalesTrackerFinancialYearLabel_(iso);
  return d + ' ' + monName + ' ' + y + ' (' + fy + ')';
}

function resolveSalesTrackerPeriodFields_(raw, fallbackIso) {
  raw = raw || {};
  var parsed = parseSalesTrackerDateValue_(raw.projectDate) ||
    parseSalesTrackerDateValue_(raw.period) ||
    parseSalesTrackerDateValue_(raw.createdAt) ||
    parseSalesTrackerDateValue_(fallbackIso) ||
    getSalesTrackerTodayIso_();
  var parts = parsed.split('-');
  var monthIdx = parseInt(parts[1], 10) || 1;
  var monthLabel = (SALES_TRACKER_MONTH_NAMES_[monthIdx - 1] || 'Jan') + ' ' + parts[0];
  return {
    projectDate: parsed,
    financialYear: getSalesTrackerFinancialYearLabel_(parsed),
    monthKey: parts[0] + '-' + parts[1],
    monthLabel: monthLabel,
    period: formatSalesTrackerPeriodLabel_(parsed)
  };
}

function resolveSalesTrackerRemarkFields_(raw) {
  raw = raw || {};
  var def = SALES_TRACKER_REMARK_PRESETS[0];
  var adv = normalizeSalesTrackerStagePctOption_(raw.advancePct, '');
  var tri = normalizeSalesTrackerStagePctOption_(raw.trialPct !== undefined ? raw.trialPct : raw.advanceTrial, '');
  var bd = normalizeSalesTrackerStagePctOption_(raw.beforeDispatchPct !== undefined ? raw.beforeDispatchPct : raw.beforeDispatch, '');
  var sop = normalizeSalesTrackerStagePctOption_(raw.sopPct !== undefined ? raw.sopPct : raw.sop, '');

  if (adv && tri && bd && sop) {
    var sumDirect = parseInt(adv, 10) + parseInt(tri, 10) + parseInt(bd, 10) + parseInt(sop, 10);
    if (sumDirect === 100) {
      return {
        advancePct: adv,
        trialPct: tri,
        beforeDispatchPct: bd,
        sopPct: sop,
        remarkPreset: findSalesTrackerRemarkPresetKey_(adv, tri, bd, sop),
        remark: formatSalesTrackerRemark_(adv, tri, bd, sop)
      };
    }
  }

  var parsedRemark = parseSalesTrackerRemarkString_(raw.remark);
  if (parsedRemark) {
    return {
      advancePct: parsedRemark.advancePct,
      trialPct: parsedRemark.trialPct,
      beforeDispatchPct: parsedRemark.beforeDispatchPct,
      sopPct: parsedRemark.sopPct,
      remarkPreset: findSalesTrackerRemarkPresetKey_(parsedRemark.advancePct, parsedRemark.trialPct, parsedRemark.beforeDispatchPct, parsedRemark.sopPct),
      remark: formatSalesTrackerRemark_(parsedRemark.advancePct, parsedRemark.trialPct, parsedRemark.beforeDispatchPct, parsedRemark.sopPct)
    };
  }

  var presetObj = findSalesTrackerRemarkPresetByKey_(raw.remarkPreset);
  if (presetObj) {
    return {
      advancePct: presetObj.advancePct,
      trialPct: presetObj.trialPct,
      beforeDispatchPct: presetObj.beforeDispatchPct,
      sopPct: presetObj.sopPct,
      remarkPreset: presetObj.key,
      remark: formatSalesTrackerRemark_(presetObj.advancePct, presetObj.trialPct, presetObj.beforeDispatchPct, presetObj.sopPct)
    };
  }

  if (tri && bd && sop) {
    var rem = 100 - (parseInt(tri, 10) + parseInt(bd, 10) + parseInt(sop, 10));
    var derivedAdv = normalizeSalesTrackerStagePctOption_(rem + '%', '');
    if (derivedAdv) {
      return {
        advancePct: derivedAdv,
        trialPct: tri,
        beforeDispatchPct: bd,
        sopPct: sop,
        remarkPreset: findSalesTrackerRemarkPresetKey_(derivedAdv, tri, bd, sop),
        remark: formatSalesTrackerRemark_(derivedAdv, tri, bd, sop)
      };
    }
  }

  return {
    advancePct: def.advancePct,
    trialPct: def.trialPct,
    beforeDispatchPct: def.beforeDispatchPct,
    sopPct: def.sopPct,
    remarkPreset: def.key,
    remark: formatSalesTrackerRemark_(def.advancePct, def.trialPct, def.beforeDispatchPct, def.sopPct)
  };
}

function normalizeSalesTrackerRow_(raw, idx) {
  raw = raw || {};
  var mouldCostNum = parseSalesTrackerNumber_(raw.mouldCost);
  var receivedCostNum = parseSalesTrackerNumber_(raw.receivedCost);
  var pendingCostNum = parseSalesTrackerNumber_(raw.pendingCost);
  var qtyNum = parseSalesTrackerNumber_(raw.quantity);

  var mouldCost = isFinite(mouldCostNum) ? mouldCostNum : 0;
  var receivedCost = isFinite(receivedCostNum) ? receivedCostNum : 0;
  var pendingCost = isFinite(pendingCostNum) ? pendingCostNum : 0;
  var quantity = (isFinite(qtyNum) && qtyNum > 0) ? qtyNum : 1;

  var calc = computeSalesTrackerPercentages_(mouldCost, receivedCost, pendingCost);
  var mStatus = normalizeSalesTrackerMouldStatus_(raw.mouldStatus, 'TRAIL');
  if (SALES_TRACKER_MOULD_STATUS_OPTIONS.indexOf(mStatus) === -1) mStatus = 'TRAIL';

  var advProg = String(raw.advancePaymentProgress || 'Not Paid').trim();
  if (SALES_TRACKER_ADVANCE_PROGRESS_OPTIONS.indexOf(advProg) === -1) advProg = 'Not Paid';

  var curStatus = String(raw.currentStatus || 'Active').trim();
  if (SALES_TRACKER_CURRENT_STATUS_OPTIONS.indexOf(curStatus) === -1) curStatus = 'Active';

  var remarkInfo = resolveSalesTrackerRemarkFields_(raw);
  var periodInfo = resolveSalesTrackerPeriodFields_(raw);

  return {
    trackerId: String(raw.trackerId || ('SPT-' + (idx + 1))).trim(),
    customerName: String(raw.customerName || '').trim(),
    toolNumber: String(raw.toolNumber || '').trim(),
    projectName: String(raw.projectName || '').trim(),
    quantity: quantity,
    mouldCost: mouldCost,
    mouldStatus: mStatus,
    receivedCost: receivedCost,
    pendingCost: pendingCost,
    advancePct: remarkInfo.advancePct,
    trialPct: remarkInfo.trialPct,
    beforeDispatchPct: remarkInfo.beforeDispatchPct,
    sopPct: remarkInfo.sopPct,
    remarkPreset: remarkInfo.remarkPreset,
    remark: remarkInfo.remark,
    projectDate: periodInfo.projectDate,
    financialYear: periodInfo.financialYear,
    monthKey: periodInfo.monthKey,
    monthLabel: periodInfo.monthLabel,
    period: periodInfo.period,
    advancePaymentProgress: advProg,
    currentStatus: curStatus,
    receivedInAdvancePct: calc.receivedInAdvancePct,
    balancePct: calc.balancePct,
    createdAt: raw.createdAt || '',
    updatedAt: raw.updatedAt || '',
    updatedBy: raw.updatedBy || ''
  };
}

function salesTrackerRowToSheetValues_(row) {
  var safe = (typeof sanitizeSpreadsheetCell_ === 'function') ? sanitizeSpreadsheetCell_ : function(v) { return v; };
  var remarkText = row.remark || formatSalesTrackerRemark_(row.advancePct || '40%', row.trialPct || '30%', row.beforeDispatchPct || '20%', row.sopPct || '10%');
  var periodInfo = resolveSalesTrackerPeriodFields_(row);
  return [
    safe(row.customerName),
    safe(row.toolNumber),
    safe(row.projectName),
    row.quantity,
    row.mouldCost,
    safe(row.mouldStatus),
    row.receivedCost,
    row.pendingCost,
    safe(row.advancePaymentProgress),
    safe(row.currentStatus),
    safe(row.receivedInAdvancePct),
    safe(row.balancePct),
    safe(periodInfo.period),
    safe(remarkText)
  ];
}

function readSalesTrackerFromWorksheetOnly_() {
  var wb = (typeof openWorkbook === 'function') ? openWorkbook() : null;
  if (!wb) return null;
  var sheet = wb.getSheetByName(SALES_PROJECT_TRACKER_SHEET_NAME);
  if (!sheet) return null;

  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow <= 1 || lastCol < 12) return [];

  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) {
    return String(h || '').trim();
  });
  var values = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var idxOf = function(name) { return headers.indexOf(name); };

  var out = [];
  for (var r = 0; r < values.length; r++) {
    var cells = values[r];
    var isBlank = cells.every(function(c) { return c === '' || c === null || c === undefined; });
    if (isBlank) continue;
    var getVal = function(colName, fallbackIdx) {
      var ci = idxOf(colName);
      if (ci === -1) ci = fallbackIdx;
      return (ci >= 0 && ci < cells.length) ? cells[ci] : '';
    };
    var hasRemarkCol = idxOf('Remark') !== -1;
    var hasPeriodCol = idxOf('Period') !== -1;
    out.push(normalizeSalesTrackerRow_({
      trackerId: 'SPT-ROW-' + (r + 2),
      customerName: getVal('Customer Name', 0),
      toolNumber: getVal('Tool Number', 1),
      projectName: getVal('Project Name / Description', 2),
      quantity: getVal('Quantity', 3),
      mouldCost: getVal('Mould Cost', 4),
      mouldStatus: getVal('Mould Status', 5),
      receivedCost: getVal('Received Cost', 6),
      pendingCost: getVal('Pending Cost', 7),
      advanceTrial: idxOf('Advance Trial') !== -1 ? getVal('Advance Trial', -1) : '',
      beforeDispatch: idxOf('Before Dispatch') !== -1 ? getVal('Before Dispatch', -1) : '',
      sop: idxOf('SOP') !== -1 ? getVal('SOP', -1) : '',
      period: hasPeriodCol ? getVal('Period', 12) : '',
      remark: hasRemarkCol ? getVal('Remark', hasPeriodCol ? 13 : 12) : '',
      advancePaymentProgress: getVal('Advance Payment Progress', hasRemarkCol ? 8 : 11),
      currentStatus: getVal('Current Status', hasRemarkCol ? 9 : 12)
    }, r));
  }
  return out;
}

function loadSalesProjectTrackerRowsReadOnly_() {
  var propKey = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.SALES_PROJECT_TRACKER_STORE)
    ? PROP_KEYS.SALES_PROJECT_TRACKER_STORE
    : 'SALES_PROJECT_TRACKER_STORE';
  var stored = (typeof getJsonProp === 'function') ? getJsonProp(propKey, null) : null;
  if (Array.isArray(stored) && stored.length > 0) {
    return {
      source: 'ScriptProperties + ' + SALES_PROJECT_TRACKER_SHEET_NAME,
      rows: stored.map(function(r, idx) { return normalizeSalesTrackerRow_(r, idx); })
    };
  }

  var fromSheet = readSalesTrackerFromWorksheetOnly_();
  if (Array.isArray(fromSheet) && fromSheet.length > 0) {
    return {
      source: SALES_PROJECT_TRACKER_SHEET_NAME,
      rows: fromSheet
    };
  }

  return {
    source: SALES_PROJECT_TRACKER_SHEET_NAME + ' (PDF reference seed)',
    rows: SALES_PROJECT_TRACKER_PDF_SEED.map(function(r, idx) { return normalizeSalesTrackerRow_(r, idx); })
  };
}

function syncSalesTrackerToWorksheet_(rows) {
  var wb = (typeof openWorkbook === 'function') ? openWorkbook() : null;
  if (!wb) return false;

  try {
    var sheet = wb.getSheetByName(SALES_PROJECT_TRACKER_SHEET_NAME);
    var created = false;
    if (!sheet && typeof wb.insertSheet === 'function') {
      sheet = wb.insertSheet(SALES_PROJECT_TRACKER_SHEET_NAME);
      created = true;
    }
    if (!sheet) return false;

    var matrix = [SALES_PROJECT_TRACKER_HEADERS.slice()];
    for (var i = 0; i < rows.length; i++) {
      matrix.push(salesTrackerRowToSheetValues_(rows[i]));
    }
    if (typeof sheet.clearContents === 'function') {
      sheet.clearContents();
    }
    sheet.getRange(1, 1, matrix.length, SALES_PROJECT_TRACKER_HEADERS.length).setValues(matrix);

    try {
      if (typeof CacheService !== 'undefined') {
        var cache = CacheService.getScriptCache();
        if (cache) {
          if (created) cache.remove('mfg_all_sheet_names');
          cache.remove('mfg_headers_' + SALES_PROJECT_TRACKER_SHEET_NAME);
        }
      }
    } catch (eCache) {}

    return true;
  } catch (eSync) {
    Logger.log('SalesProjectTracker: Worksheet sync failed (' + eSync.message + ').');
    return false;
  }
}

function getSalesProjectTrackerSampleRowsForSheet_() {
  return SALES_PROJECT_TRACKER_PDF_SEED.map(function(raw, idx) {
    var norm = normalizeSalesTrackerRow_(raw, idx);
    var rec = {};
    var vals = salesTrackerRowToSheetValues_(norm);
    for (var i = 0; i < SALES_PROJECT_TRACKER_HEADERS.length; i++) {
      rec[SALES_PROJECT_TRACKER_HEADERS[i]] = vals[i];
    }
    return rec;
  });
}

function getSalesProjectTrackerForUser(userProfile) {
  var authErr = enforceDivisionAccess(userProfile, 'SALES');
  if (authErr) return authErr;

  var loaded = loadSalesProjectTrackerRowsReadOnly_();
  return {
    ok: true,
    data: {
      worksheetName: SALES_PROJECT_TRACKER_SHEET_NAME,
      dataSource: loaded.source,
      headers: SALES_PROJECT_TRACKER_HEADERS.slice(),
      rows: loaded.rows,
      options: {
        percentOptions: SALES_TRACKER_PERCENT_OPTIONS.slice(),
        stagePercentOptions: SALES_TRACKER_STAGE_PERCENT_OPTIONS.slice(),
        remarkPresets: SALES_TRACKER_REMARK_PRESETS.slice(),
        mouldStatusOptions: SALES_TRACKER_MOULD_STATUS_OPTIONS.slice(),
        advanceProgressOptions: SALES_TRACKER_ADVANCE_PROGRESS_OPTIONS.slice(),
        currentStatusOptions: SALES_TRACKER_CURRENT_STATUS_OPTIONS.slice()
      }
    }
  };
}

function validateAndBuildSalesTrackerRow_(payload, existingRow, actorEmail, nowIso) {
  payload = payload || {};
  var customerName = String(payload.customerName || '').trim();
  var toolNumber = String(payload.toolNumber || '').trim();
  var projectName = String(payload.projectName || '').trim();

  if (!customerName) return { ok: false, error: errorResponse('INVALID_INPUT', 'Customer Name is required.') };
  if (!toolNumber) return { ok: false, error: errorResponse('INVALID_INPUT', 'Tool Number is required.') };
  if (!projectName) return { ok: false, error: errorResponse('INVALID_INPUT', 'Project Name / Description is required.') };
  if (typeof validateFreeTextFields_ === 'function') {
    var sptTxtErr = validateFreeTextFields_([
      [customerName, 'Customer Name', 200, false],
      [toolNumber, 'Tool Number', 80, false],
      [projectName, 'Project Name / Description', 200, false],
      [payload.remark, 'Remark', 200, false]
    ]);
    if (sptTxtErr) return { ok: false, error: sptTxtErr };
  }

  var quantity = parseSalesTrackerNumber_(payload.quantity);
  if (!isFinite(quantity) || quantity <= 0 || quantity > 100000000) {
    return { ok: false, error: errorResponse('INVALID_INPUT', 'Quantity must be between 1 and 100,000,000.') };
  }

  var mouldCostRaw = parseSalesTrackerNumber_(payload.mouldCost);
  if (!isFinite(mouldCostRaw) || mouldCostRaw < 0 || mouldCostRaw > 1e12) {
    return { ok: false, error: errorResponse('INVALID_INPUT', 'Mould Cost must be a finite number between 0 and 1e12.') };
  }
  var mouldCost = salesTrackerRound2_(mouldCostRaw);

  var hasAddedReceived = (payload.addedReceivedCost !== undefined && payload.addedReceivedCost !== null && String(payload.addedReceivedCost).trim() !== '');
  var addedReceivedCost = 0;
  if (hasAddedReceived) {
    var addedReceivedRaw = parseSalesTrackerNumber_(payload.addedReceivedCost);
    if (!isFinite(addedReceivedRaw) || addedReceivedRaw < 0 || addedReceivedRaw > 1e12) {
      return { ok: false, error: errorResponse('INVALID_INPUT', 'Added Payment Received must be a finite number zero or greater.') };
    }
    addedReceivedCost = salesTrackerRound2_(addedReceivedRaw);
  }

  var receivedCost = 0;
  if (existingRow && addedReceivedCost > 0) {
    receivedCost = salesTrackerRound2_(salesTrackerRound2_(existingRow.receivedCost || 0) + addedReceivedCost);
  } else {
    var receivedCostRaw = (payload.receivedCost === '' || payload.receivedCost === null || payload.receivedCost === undefined)
      ? 0
      : parseSalesTrackerNumber_(payload.receivedCost);
    if (!isFinite(receivedCostRaw) || receivedCostRaw < 0 || receivedCostRaw > 1e12) {
      return { ok: false, error: errorResponse('INVALID_INPUT', 'Received Cost must be a finite number zero or greater.') };
    }
    receivedCost = salesTrackerRound2_(receivedCostRaw);
  }

  var pendingCost = 0;
  if (payload.pendingCost === '' || payload.pendingCost === null || payload.pendingCost === undefined) {
    pendingCost = salesTrackerRound2_(Math.max(0, mouldCost - receivedCost));
  } else {
    var pendingCostRaw = parseSalesTrackerNumber_(payload.pendingCost);
    if (!isFinite(pendingCostRaw) || pendingCostRaw < 0 || pendingCostRaw > 1e12) {
      return { ok: false, error: errorResponse('INVALID_INPUT', 'Pending Cost must be a finite number zero or greater.') };
    }
    pendingCost = salesTrackerRound2_(pendingCostRaw);
    if (existingRow && addedReceivedCost > 0) {
      var prevPending = salesTrackerRound2_(Math.max(0, mouldCost - salesTrackerRound2_(existingRow.receivedCost || 0)));
      if (Math.abs(pendingCost - prevPending) <= 0.05) {
        pendingCost = salesTrackerRound2_(Math.max(0, mouldCost - receivedCost));
      }
    }
  }

  if (receivedCost > mouldCost + 0.05 || pendingCost > mouldCost + 0.05 || (receivedCost + pendingCost) > mouldCost + 0.05) {
    return { ok: false, error: errorResponse('INVALID_INPUT', 'Received Cost + Pending Cost cannot exceed total Mould Cost (' + mouldCost + ').') };
  }

  var mouldStatus = normalizeSalesTrackerMouldStatus_(payload.mouldStatus, '');
  if (SALES_TRACKER_MOULD_STATUS_OPTIONS.indexOf(mouldStatus) === -1) {
    return { ok: false, error: errorResponse('INVALID_INPUT', 'Invalid Mould Status "' + mouldStatus + '".') };
  }

  var hasExplicitStages = (payload.advancePct !== undefined && payload.advancePct !== '') ||
    (payload.trialPct !== undefined && payload.trialPct !== '') ||
    (payload.beforeDispatchPct !== undefined && payload.beforeDispatchPct !== '') ||
    (payload.sopPct !== undefined && payload.sopPct !== '');

  var advancePct = '';
  var trialPct = '';
  var beforeDispatchPct = '';
  var sopPct = '';

  if (hasExplicitStages) {
    advancePct = normalizeSalesTrackerStagePctOption_(payload.advancePct, '');
    trialPct = normalizeSalesTrackerStagePctOption_(payload.trialPct, '');
    beforeDispatchPct = normalizeSalesTrackerStagePctOption_(payload.beforeDispatchPct, '');
    sopPct = normalizeSalesTrackerStagePctOption_(payload.sopPct, '');
    if (!advancePct || !trialPct || !beforeDispatchPct || !sopPct) {
      return { ok: false, error: errorResponse('INVALID_INPUT', 'Advance, Trial, Before Dispatch, and SOP must each be between 0% and 100% in 10% steps.') };
    }
  } else if (payload.remarkPreset && findSalesTrackerRemarkPresetByKey_(payload.remarkPreset)) {
    var presetSel = findSalesTrackerRemarkPresetByKey_(payload.remarkPreset);
    advancePct = presetSel.advancePct;
    trialPct = presetSel.trialPct;
    beforeDispatchPct = presetSel.beforeDispatchPct;
    sopPct = presetSel.sopPct;
  } else if (payload.remark && parseSalesTrackerRemarkString_(payload.remark)) {
    var parsedRem = parseSalesTrackerRemarkString_(payload.remark);
    advancePct = parsedRem.advancePct;
    trialPct = parsedRem.trialPct;
    beforeDispatchPct = parsedRem.beforeDispatchPct;
    sopPct = parsedRem.sopPct;
  } else if (payload.advanceTrial !== undefined || payload.beforeDispatch !== undefined || payload.sop !== undefined) {
    trialPct = normalizeSalesTrackerStagePctOption_(payload.advanceTrial, '');
    beforeDispatchPct = normalizeSalesTrackerStagePctOption_(payload.beforeDispatch, '');
    sopPct = normalizeSalesTrackerStagePctOption_(payload.sop, '');
    if (!trialPct || !beforeDispatchPct || !sopPct) {
      return { ok: false, error: errorResponse('INVALID_INPUT', 'Trial, Before Dispatch, and SOP must be between 0% and 100% in 10% steps.') };
    }
    var legRem = 100 - (parseInt(trialPct, 10) + parseInt(beforeDispatchPct, 10) + parseInt(sopPct, 10));
    advancePct = normalizeSalesTrackerStagePctOption_(legRem + '%', '');
    if (!advancePct) {
      return { ok: false, error: errorResponse('INVALID_INPUT', 'Remark payment split (Advance + Trial + Before Dispatch + SOP) must total 100%.') };
    }
  } else {
    return { ok: false, error: errorResponse('INVALID_INPUT', 'Remark payment split (Advance, Trial, Before Dispatch, SOP) is required.') };
  }

  var stageSum = parseInt(advancePct, 10) + parseInt(trialPct, 10) + parseInt(beforeDispatchPct, 10) + parseInt(sopPct, 10);
  if (stageSum !== 100) {
    return { ok: false, error: errorResponse('INVALID_INPUT', 'Remark payment split (Advance + Trial + Before Dispatch + SOP) must total 100% (currently ' + stageSum + '%).') };
  }
  var remarkPresetKey = findSalesTrackerRemarkPresetKey_(advancePct, trialPct, beforeDispatchPct, sopPct);
  var remarkText = formatSalesTrackerRemark_(advancePct, trialPct, beforeDispatchPct, sopPct);

  var advancePaymentProgress = String(payload.advancePaymentProgress || '').trim();
  if (SALES_TRACKER_ADVANCE_PROGRESS_OPTIONS.indexOf(advancePaymentProgress) === -1) {
    return { ok: false, error: errorResponse('INVALID_INPUT', 'Invalid Advance Payment Progress stage.') };
  }

  var currentStatus = String(payload.currentStatus || '').trim();
  if (SALES_TRACKER_CURRENT_STATUS_OPTIONS.indexOf(currentStatus) === -1) {
    return { ok: false, error: errorResponse('INVALID_INPUT', 'Invalid Current Status "' + currentStatus + '".') };
  }

  var hasExplicitDate = (payload.projectDate !== undefined && payload.projectDate !== null && String(payload.projectDate).trim() !== '');
  var hasExplicitPeriod = (payload.period !== undefined && payload.period !== null && String(payload.period).trim() !== '');
  if (hasExplicitDate && !parseSalesTrackerDateValue_(payload.projectDate)) {
    return { ok: false, error: errorResponse('INVALID_INPUT', 'Project Date must be a valid calendar date (YYYY-MM-DD).') };
  }
  if (!hasExplicitDate && hasExplicitPeriod && !parseSalesTrackerDateValue_(payload.period)) {
    return { ok: false, error: errorResponse('INVALID_INPUT', 'Period must contain a valid date or financial period.') };
  }
  var periodInfo = resolveSalesTrackerPeriodFields_({
    projectDate: hasExplicitDate ? payload.projectDate : (existingRow ? existingRow.projectDate : ''),
    period: hasExplicitPeriod ? payload.period : (existingRow ? existingRow.period : ''),
    createdAt: existingRow ? existingRow.createdAt : nowIso
  }, nowIso);

  var calc = computeSalesTrackerPercentages_(mouldCost, receivedCost, pendingCost);
  return {
    ok: true,
    row: {
      trackerId: existingRow ? existingRow.trackerId : ('SPT-' + new Date().getTime() + '-' + Math.floor(Math.random() * 10000)),
      customerName: customerName,
      toolNumber: toolNumber,
      projectName: projectName,
      quantity: quantity,
      mouldCost: mouldCost,
      mouldStatus: mouldStatus,
      receivedCost: receivedCost,
      pendingCost: pendingCost,
      advancePct: advancePct,
      trialPct: trialPct,
      beforeDispatchPct: beforeDispatchPct,
      sopPct: sopPct,
      remarkPreset: remarkPresetKey,
      remark: remarkText,
      projectDate: periodInfo.projectDate,
      financialYear: periodInfo.financialYear,
      monthKey: periodInfo.monthKey,
      monthLabel: periodInfo.monthLabel,
      period: periodInfo.period,
      advancePaymentProgress: advancePaymentProgress,
      currentStatus: currentStatus,
      receivedInAdvancePct: calc.receivedInAdvancePct,
      balancePct: calc.balancePct,
      createdAt: existingRow ? (existingRow.createdAt || nowIso) : nowIso,
      updatedAt: nowIso,
      updatedBy: actorEmail
    }
  };
}

function persistSalesTrackerRows_(rows) {
  var propKey = (typeof PROP_KEYS !== 'undefined' && PROP_KEYS.SALES_PROJECT_TRACKER_STORE)
    ? PROP_KEYS.SALES_PROJECT_TRACKER_STORE
    : 'SALES_PROJECT_TRACKER_STORE';
  var json = JSON.stringify(rows || []);
  var propSaved = false;
  var overflowed = false;
  if (json.length > 8500) {
    overflowed = true;
    Logger.log('SalesProjectTracker: SALES_PROJECT_TRACKER_STORE exceeded 8500-byte property safety limit (' + json.length + ' bytes).');
  } else {
    try {
      PropertiesService.getScriptProperties().setProperty(propKey, json);
      propSaved = true;
    } catch (eProp) {
      Logger.log('SalesProjectTracker: Script Property persist failed (' + eProp.message + ').');
    }
  }
  var syncedToSheet = syncSalesTrackerToWorksheet_(rows);
  if (!propSaved && !syncedToSheet) {
    return {
      ok: false,
      propSaved: false,
      syncedToSheet: false,
      error: errorResponse(
        'PERSISTENCE_FAILED',
        overflowed
          ? 'Sales Project Tracker exceeded the 8500-byte Script Property limit and worksheet sync is unavailable.'
          : 'Unable to persist Sales Project Tracker to Script Properties or worksheet.'
      )
    };
  }
  return {
    ok: true,
    propSaved: propSaved,
    syncedToSheet: syncedToSheet
  };
}

function saveSalesProjectTrackerRowForUser(userProfile, payload) {
  var authErr = enforceDivisionAccess(userProfile, 'SALES');
  if (authErr) return authErr;

  payload = payload || {};
  var lock = LockService.getScriptLock();
  var locked = false;
  try {
    locked = Boolean(lock && lock.tryLock(10000));
  } catch (eLock) {
    locked = false;
  }
  if (!locked) {
    return errorResponse('CONCURRENT_LOCKED', 'Another Sales Project Tracker update is currently processing. Please retry.');
  }
  try {
    var loaded = loadSalesProjectTrackerRowsReadOnly_();
    var rows = loaded.rows.slice();
    var editId = String(payload.trackerId || '').trim();
    var nowIso = new Date().toISOString();

    var existingIdx = -1;
    if (editId) {
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].trackerId === editId) {
          existingIdx = i;
          break;
        }
      }
      if (existingIdx === -1) {
        return errorResponse('NOT_FOUND', 'Sales Project Tracker row "' + editId + '" was not found.');
      }
      var expectedUpdatedAt = payload.expectedUpdatedAt ? String(payload.expectedUpdatedAt).trim() : '';
      if (expectedUpdatedAt && rows[existingIdx].updatedAt && String(rows[existingIdx].updatedAt) !== expectedUpdatedAt) {
        return errorResponse('CONCURRENT_MODIFICATION', 'Sales Project Tracker row "' + editId + '" was updated by another user. Please refresh and retry.');
      }
    }

    var built = validateAndBuildSalesTrackerRow_(payload, existingIdx !== -1 ? rows[existingIdx] : null, userProfile.email, nowIso);
    if (!built.ok) return built.error;

    if (existingIdx === -1 && !payload.allowDuplicateTool) {
      var normTool = String(built.row.toolNumber || '').toLowerCase().trim();
      var normProj = String(built.row.projectName || '').toLowerCase().trim();
      for (var di = 0; di < rows.length; di++) {
        if (String(rows[di].toolNumber || '').toLowerCase().trim() === normTool &&
            String(rows[di].projectName || '').toLowerCase().trim() === normProj) {
          return errorResponse('DUPLICATE_TRACKER_ROW',
            'Sales Project Tracker row "' + rows[di].trackerId + '" already exists for Tool "' + built.row.toolNumber + '" and Project "' + built.row.projectName + '".');
        }
      }
    }

    if (existingIdx !== -1) {
      rows[existingIdx] = built.row;
    } else {
      rows.push(built.row);
    }

    var persistRes = persistSalesTrackerRows_(rows);
    if (!persistRes || !persistRes.ok) {
      return (persistRes && persistRes.error) || errorResponse('PERSISTENCE_FAILED', 'Unable to save Sales Project Tracker row.');
    }
    return {
      ok: true,
      data: {
        row: built.row,
        rows: rows,
        worksheetName: SALES_PROJECT_TRACKER_SHEET_NAME,
        syncedToSheet: Boolean(persistRes.syncedToSheet)
      },
      message: (existingIdx !== -1 ? 'Updated ' : 'Added ') + 'Sales Project Tracker row for Tool ' + built.row.toolNumber + '.'
    };
  } finally {
    try { lock.releaseLock(); } catch (eRel) {}
  }
}

// ─── Sales Project Tracker Upload (Excel .xlsx / CSV / PDF) ──────────────

var SALES_TRACKER_IMPORT_ALLOWED_TARGETS = [
  'customerName',
  'toolNumber',
  'projectName',
  'quantity',
  'mouldCost',
  'mouldStatus',
  'receivedCost',
  'pendingCost',
  'projectDate',
  'advancePct',
  'trialPct',
  'beforeDispatchPct',
  'sopPct',
  'remark',
  'advancePaymentProgress',
  'currentStatus'
];

function suggestSalesTrackerImportMapping_(headers) {
  var mapping = {};
  for (var i = 0; i < headers.length; i++) {
    var h = String(headers[i] || '').trim();
    if (!h) { mapping[i] = ''; continue; }
    var norm = h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    var target = '';
    if (/^(customer|customer name|client|oem)$/.test(norm)) target = 'customerName';
    else if (/^(tool no|tool number|tool|mould no|mould number)$/.test(norm)) target = 'toolNumber';
    else if (/^(project name|project name description|project description|description|part name|tooling)$/.test(norm) || (norm.indexOf('project') !== -1 && norm.indexOf('name') !== -1)) target = 'projectName';
    else if (/^(qty|quantity)$/.test(norm)) target = 'quantity';
    else if (/^(mould cost|mold cost|cost|total cost)$/.test(norm)) target = 'mouldCost';
    else if (/^(mould status|mold status)$/.test(norm)) target = 'mouldStatus';
    else if (/^(received|received cost|received amount)$/.test(norm)) target = 'receivedCost';
    else if (/^(pending|pending cost|pending amount|balance)$/.test(norm)) target = 'pendingCost';
    else if (/^(period|project date|date|po date|order date|financial year|fy|month)$/.test(norm)) target = 'projectDate';
    else if (/^(advance|advance pct|advance percent|first advance)$/.test(norm)) target = 'advancePct';
    else if (/^(advance trial|trial|adv trial|trial pct)$/.test(norm)) target = 'trialPct';
    else if (/^(before dispatch|dispatch|before dispatch pct)$/.test(norm)) target = 'beforeDispatchPct';
    else if (/^(sop|sop pct)$/.test(norm)) target = 'sopPct';
    else if (/^(remark|remarks|payment terms)$/.test(norm)) target = 'remark';
    else if (/^(advance payment progress|payment progress|payment stage|advance stage)$/.test(norm)) target = 'advancePaymentProgress';
    else if (/^(current status|status|project status)$/.test(norm)) target = 'currentStatus';
    mapping[i] = target;
  }
  return mapping;
}

function normalizeSalesTrackerImportedRecord_(rawObj, defaultDateIso) {
  rawObj = rawObj || {};
  var qtyRaw = parseSalesTrackerNumber_(rawObj.quantity);
  var mcRaw = parseSalesTrackerNumber_(rawObj.mouldCost);
  var rcRaw = (rawObj.receivedCost === '' || rawObj.receivedCost === null || rawObj.receivedCost === undefined)
    ? 0 : parseSalesTrackerNumber_(rawObj.receivedCost);
  var hasPc = !(rawObj.pendingCost === '' || rawObj.pendingCost === null || rawObj.pendingCost === undefined);
  var pcRaw = hasPc ? parseSalesTrackerNumber_(rawObj.pendingCost) : NaN;

  var mouldCost = isFinite(mcRaw) ? mcRaw : '';
  var receivedCost = isFinite(rcRaw) ? rcRaw : 0;
  var pendingCost = hasPc ? (isFinite(pcRaw) ? pcRaw : 0) : (isFinite(mcRaw) && mcRaw >= 0 ? salesTrackerRound2_(Math.max(0, mcRaw - receivedCost)) : 0);
  var calc = computeSalesTrackerPercentages_(isFinite(mcRaw) ? mcRaw : 0, receivedCost, pendingCost);

  var mouldStatus = normalizeSalesTrackerMouldStatus_(rawObj.mouldStatus || 'TRAIL');

  var rawProg = String(rawObj.advancePaymentProgress || '').trim();
  if (!rawProg) {
    if (isFinite(mcRaw) && mcRaw > 0 && calc.receivedInAdvancePctNum >= 100) rawProg = 'Fully Paid';
    else if (receivedCost > 0) rawProg = 'First Advance Paid';
    else rawProg = 'Not Paid';
  }

  var rawCur = String(rawObj.currentStatus || '').trim();
  if (!rawCur) {
    rawCur = mouldStatus === 'Hold' ? 'Hold' : 'Active';
  }

  var remarkInfo = resolveSalesTrackerRemarkFields_({
    advancePct: rawObj.advancePct,
    trialPct: rawObj.trialPct !== undefined ? rawObj.trialPct : rawObj.advanceTrial,
    beforeDispatchPct: rawObj.beforeDispatchPct !== undefined ? rawObj.beforeDispatchPct : rawObj.beforeDispatch,
    sopPct: rawObj.sopPct !== undefined ? rawObj.sopPct : rawObj.sop,
    remarkPreset: rawObj.remarkPreset,
    remark: rawObj.remark
  });

  var periodInfo = resolveSalesTrackerPeriodFields_({
    projectDate: rawObj.projectDate,
    period: rawObj.period
  }, defaultDateIso);

  return {
    customerName: String(rawObj.customerName || '').trim(),
    toolNumber: String(rawObj.toolNumber || '').trim(),
    projectName: String(rawObj.projectName || '').trim(),
    quantity: (isFinite(qtyRaw) && qtyRaw > 0) ? qtyRaw : (rawObj.quantity === undefined || rawObj.quantity === '' ? 1 : rawObj.quantity),
    mouldCost: mouldCost,
    mouldStatus: mouldStatus,
    receivedCost: receivedCost,
    pendingCost: pendingCost,
    projectDate: periodInfo.projectDate,
    financialYear: periodInfo.financialYear,
    monthKey: periodInfo.monthKey,
    monthLabel: periodInfo.monthLabel,
    period: periodInfo.period,
    advancePct: remarkInfo.advancePct,
    trialPct: remarkInfo.trialPct,
    beforeDispatchPct: remarkInfo.beforeDispatchPct,
    sopPct: remarkInfo.sopPct,
    remarkPreset: remarkInfo.remarkPreset,
    remark: remarkInfo.remark,
    advancePaymentProgress: rawProg,
    currentStatus: rawCur,
    receivedInAdvancePct: calc.receivedInAdvancePct,
    balancePct: calc.balancePct
  };
}

function validateSalesTrackerImportRow_(mapped, existingRows, batchTools) {
  var errors = [];
  var warnings = [];
  if (!mapped.customerName) errors.push('Customer Name is required.');
  if (!mapped.toolNumber) errors.push('Tool Number is required.');
  if (!mapped.projectName) errors.push('Project Name / Description is required.');

  var q = parseSalesTrackerNumber_(mapped.quantity);
  if (!isFinite(q) || q <= 0) errors.push('Quantity must be greater than zero.');
  var mc = parseSalesTrackerNumber_(mapped.mouldCost);
  if (!isFinite(mc) || mc < 0) errors.push('Mould Cost must be zero or greater.');
  var rc = parseSalesTrackerNumber_(mapped.receivedCost);
  if (!isFinite(rc) || rc < 0) errors.push('Received Cost must be zero or greater.');
  var pc = parseSalesTrackerNumber_(mapped.pendingCost);
  if (!isFinite(pc) || pc < 0) errors.push('Pending Cost must be zero or greater.');
  if (isFinite(mc) && isFinite(rc) && isFinite(pc) && (rc > mc + 0.05 || pc > mc + 0.05 || (rc + pc) > mc + 0.05)) {
    errors.push('Received Cost + Pending Cost cannot exceed Mould Cost.');
  }

  if (SALES_TRACKER_MOULD_STATUS_OPTIONS.indexOf(mapped.mouldStatus) === -1) {
    errors.push('Mould Status must be TRAIL, Hold, Design, or Manufacturing.');
  }
  var impAdv = normalizeSalesTrackerStagePctOption_(mapped.advancePct, '');
  var impTri = normalizeSalesTrackerStagePctOption_(mapped.trialPct, '');
  var impBd = normalizeSalesTrackerStagePctOption_(mapped.beforeDispatchPct, '');
  var impSop = normalizeSalesTrackerStagePctOption_(mapped.sopPct, '');
  if (!impAdv || !impTri || !impBd || !impSop) {
    errors.push('Remark payment stages (Advance, Trial, Before Dispatch, SOP) must be 0%..100% in 10% steps.');
  } else {
    var impSum = parseInt(impAdv, 10) + parseInt(impTri, 10) + parseInt(impBd, 10) + parseInt(impSop, 10);
    if (impSum !== 100) {
      errors.push('Remark payment split must total 100% (currently ' + impSum + '%).');
    }
  }
  if (SALES_TRACKER_ADVANCE_PROGRESS_OPTIONS.indexOf(mapped.advancePaymentProgress) === -1) {
    errors.push('Invalid Advance Payment Progress stage.');
  }
  if (SALES_TRACKER_CURRENT_STATUS_OPTIONS.indexOf(mapped.currentStatus) === -1) {
    errors.push('Invalid Current Status.');
  }

  var tKey = String(mapped.toolNumber || '').toLowerCase().trim();
  var dupMatch = null;
  if (tKey) {
    if (batchTools[tKey]) warnings.push('Duplicate Tool Number within upload batch.');
    batchTools[tKey] = true;
    for (var i = 0; i < existingRows.length; i++) {
      if (String(existingRows[i].toolNumber || '').toLowerCase().trim() === tKey) {
        dupMatch = existingRows[i];
        warnings.push('Tool ' + mapped.toolNumber + ' already exists (will update if kept checked).');
        break;
      }
    }
  }

  return {
    status: errors.length > 0 ? 'ERROR' : (dupMatch ? 'EXISTING_TOOL' : 'READY'),
    errors: errors,
    warnings: warnings,
    matchingTrackerId: dupMatch ? dupMatch.trackerId : ''
  };
}

function parseSalesTrackerPdfText_(ocrText, defaultDateIso) {
  var lines = String(ocrText || '').split(/\r?\n/).map(function(l) { return l.trim(); }).filter(Boolean);
  var out = [];
  var lineRe = /^([A-Za-z][A-Za-z0-9 &._-]{1,40}?)\s+(\d{3,6}[A-Za-z0-9-]*)\s+(.+?)\s+(\d+)\s+(TRAIL|TRIAL|Hold|Design|Manufacturing)\s+([0-9,]+)\s+(?:([0-9,]+)\s+)?([0-9,]+)\s+(\d+%)\s+(\d+%)\s+(\d+%)\s+(\d+%)(?:\s+\d+%\s+\d+%)?$/i;
  for (var i = 0; i < lines.length; i++) {
    var m = lineRe.exec(lines[i]);
    if (!m) continue;
    var recCost = m[7] ? parseSalesTrackerNumber_(m[7]) : 0;
    var mouldCost = parseSalesTrackerNumber_(m[6]);
    var adv2Pct = m[9];
    var trialPct = m[10];
    var stage = 'Not Paid';
    if (mouldCost > 0 && recCost >= mouldCost) stage = 'Fully Paid';
    else if (recCost > 0) {
      var recPct = Math.round((recCost / mouldCost) * 100);
      var a2Num = parseInt(adv2Pct, 10) || 0;
      stage = (a2Num > 0 && recPct > a2Num) ? 'Second Advance Paid' : 'First Advance Paid';
    }
    var ms = normalizeSalesTrackerMouldStatus_(m[5], 'TRAIL');
    out.push(normalizeSalesTrackerImportedRecord_({
      customerName: m[1],
      toolNumber: m[2],
      projectName: m[3],
      quantity: m[4],
      mouldCost: m[6],
      mouldStatus: ms,
      receivedCost: recCost,
      pendingCost: m[8],
      advancePct: adv2Pct,
      trialPct: trialPct,
      beforeDispatchPct: m[11],
      sopPct: m[12],
      advancePaymentProgress: stage,
      currentStatus: ms === 'Hold' ? 'Hold' : 'Active'
    }, defaultDateIso));
  }
  return out;
}

function extractSalesTrackerPdfTextViaDrive_(base64Data, fileName) {
  if (typeof DriveApp === 'undefined' || typeof extractPurchasePdfTextViaDriveOcr_ !== 'function') {
    return { ok: false, text: '', reason: 'PDF OCR service is unavailable in this environment.' };
  }
  var tempPdfId = '';
  try {
    var bytes = Utilities.base64Decode(String(base64Data));
    var safeName = String(fileName || 'sales_upload.pdf').replace(/[\\/:*?"<>|]+/g, '_');
    var blob = Utilities.newBlob(bytes, 'application/pdf', '__TEMP_SPT_' + safeName);
    var tempFile = DriveApp.createFile(blob);
    tempPdfId = tempFile.getId();
    return extractPurchasePdfTextViaDriveOcr_(tempPdfId);
  } catch (e) {
    return { ok: false, text: '', reason: e && e.message ? e.message : 'PDF upload OCR error.' };
  } finally {
    if (tempPdfId) {
      try { DriveApp.getFileById(tempPdfId).setTrashed(true); } catch (eDel) {}
    }
  }
}

function previewSalesTrackerImportForUser(userProfile, payload) {
  var authErr = enforceDivisionAccess(userProfile, 'SALES');
  if (authErr) return authErr;

  payload = payload || {};
  var fileName = String(payload.fileName || '').trim();
  var mimeType = String(payload.mimeType || '').trim().toLowerCase();
  var fileKind = String(payload.fileKind || '').trim().toUpperCase();
  if (!fileKind) {
    if (/\.pdf$/i.test(fileName) || mimeType === 'application/pdf') fileKind = 'PDF';
    else if (/\.csv$/i.test(fileName) || mimeType === 'text/csv') fileKind = 'CSV';
    else if (/\.xlsx$/i.test(fileName) || mimeType.indexOf('spreadsheetml') !== -1) fileKind = 'XLSX';
  }

  var existingRows = loadSalesProjectTrackerRowsReadOnly_().rows;
  var batchTools = {};
  var defaultDateIso = parseSalesTrackerDateValue_(payload.defaultProjectDate) || getSalesTrackerTodayIso_();

  if (fileKind === 'PDF') {
    var ocrText = payload.ocrText !== undefined ? String(payload.ocrText) : '';
    var ocrNotice = '';
    if (!ocrText && payload.base64Data) {
      var ocrRes = extractSalesTrackerPdfTextViaDrive_(payload.base64Data, fileName);
      if (ocrRes.ok) ocrText = ocrRes.text;
      else ocrNotice = ocrRes.reason;
    }
    var parsedRows = parseSalesTrackerPdfText_(ocrText, defaultDateIso);
    var pdfPreviewRows = [];
    var pdfCounts = { totalRows: parsedRows.length, readyCount: 0, existingCount: 0, failedCount: 0 };
    for (var pi = 0; pi < parsedRows.length; pi++) {
      var pChk = validateSalesTrackerImportRow_(parsedRows[pi], existingRows, batchTools);
      if (pChk.status === 'READY') pdfCounts.readyCount++;
      else if (pChk.status === 'EXISTING_TOOL') pdfCounts.existingCount++;
      else pdfCounts.failedCount++;
      pdfPreviewRows.push({
        rowNumber: pi + 1,
        include: pChk.status !== 'ERROR',
        status: pChk.status,
        errors: pChk.errors,
        warnings: pChk.warnings,
        matchingTrackerId: pChk.matchingTrackerId,
        mappedRecord: parsedRows[pi]
      });
    }
    if (pdfPreviewRows.length === 0) {
      var emptyCandidate = normalizeSalesTrackerImportedRecord_({}, defaultDateIso);
      pdfPreviewRows.push({
        rowNumber: 1,
        include: false,
        status: 'ERROR',
        errors: ['Could not extract structured Sales Project Tracker rows from PDF text. Enter or edit values manually below or use CSV/Excel.'],
        warnings: ocrNotice ? [ocrNotice] : [],
        matchingTrackerId: '',
        mappedRecord: emptyCandidate
      });
      pdfCounts = { totalRows: 1, readyCount: 0, existingCount: 0, failedCount: 1 };
    }
    return {
      ok: true,
      data: {
        fileKind: 'PDF',
        fileName: fileName,
        headers: SALES_PROJECT_TRACKER_HEADERS.slice(),
        columnMapping: {},
        allowedTargets: SALES_TRACKER_IMPORT_ALLOWED_TARGETS.slice(),
        previewRows: pdfPreviewRows,
        counts: pdfCounts,
        ocrNotice: ocrNotice
      }
    };
  }

  if (fileKind !== 'CSV' && fileKind !== 'XLSX') {
    return errorResponse('INVALID_INPUT', 'Unsupported upload format. Upload Excel (.xlsx), CSV (.csv), or PDF (.pdf).');
  }

  var matrix = Array.isArray(payload.matrix) ? payload.matrix : null;
  if (!matrix) {
    try {
      if (payload.csvText !== undefined && payload.csvText !== null && String(payload.csvText) !== '') {
        matrix = parseCsvToMatrix_(payload.csvText);
      } else if (payload.base64Data) {
        var b64Str = String(payload.base64Data);
        if (b64Str.length > 7000000) {
          return errorResponse('FILE_TOO_LARGE', 'Uploaded file exceeds 5 MB limit.');
        }
        var bytes = Utilities.base64Decode(b64Str);
        if (bytes.length > 5 * 1024 * 1024) {
          return errorResponse('FILE_TOO_LARGE', 'Uploaded file exceeds 5 MB limit.');
        }
        var blob = Utilities.newBlob(bytes, mimeType || (fileKind === 'CSV' ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), fileName || ('sales_upload.' + fileKind.toLowerCase()));
        matrix = (fileKind === 'CSV') ? parseCsvToMatrix_(blob.getDataAsString('UTF-8')) : parseXlsxBlobToMatrix_(blob);
      }
    } catch (eSptParse) {
      return errorResponse('MALFORMED_IMPORT_FILE', (eSptParse && eSptParse.message) ? eSptParse.message : 'Unable to parse uploaded CSV or Excel file.');
    }
  }

  if (!matrix || matrix.length < 2) {
    return errorResponse('EMPTY_IMPORT', 'Uploaded file must contain a header row and at least one data row.');
  }

  var headers = matrix[0].map(function(h) { return String(h || '').trim(); });
  var suggested = suggestSalesTrackerImportMapping_(headers);
  var activeMap = {};
  var customMap = payload.columnMapping || null;
  for (var ci = 0; ci < headers.length; ci++) {
    var reqT = customMap && customMap.hasOwnProperty(ci) ? String(customMap[ci] || '').trim() : suggested[ci];
    activeMap[ci] = SALES_TRACKER_IMPORT_ALLOWED_TARGETS.indexOf(reqT) !== -1 ? reqT : '';
  }

  var dataRows = matrix.slice(1, 251);
  var previewRows = [];
  var counts = { totalRows: dataRows.length, readyCount: 0, existingCount: 0, failedCount: 0 };
  for (var ri = 0; ri < dataRows.length; ri++) {
    var rowArr = dataRows[ri];
    var rawRec = {};
    for (var cj = 0; cj < headers.length; cj++) {
      var targetField = activeMap[cj];
      if (!targetField) continue;
      if (rowArr[cj] !== undefined && rowArr[cj] !== '') {
        rawRec[targetField] = rowArr[cj];
      }
    }
    var normalized = normalizeSalesTrackerImportedRecord_(rawRec, defaultDateIso);
    var chk = validateSalesTrackerImportRow_(normalized, existingRows, batchTools);
    if (chk.status === 'READY') counts.readyCount++;
    else if (chk.status === 'EXISTING_TOOL') counts.existingCount++;
    else counts.failedCount++;

    previewRows.push({
      rowNumber: ri + 2,
      include: chk.status !== 'ERROR',
      status: chk.status,
      errors: chk.errors,
      warnings: chk.warnings,
      matchingTrackerId: chk.matchingTrackerId,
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
      columnMapping: activeMap,
      allowedTargets: SALES_TRACKER_IMPORT_ALLOWED_TARGETS.slice(),
      previewRows: previewRows,
      counts: counts
    }
  };
}

function confirmSalesTrackerImportForUser(userProfile, payload) {
  var authErr = enforceDivisionAccess(userProfile, 'SALES');
  if (authErr) return authErr;

  payload = payload || {};
  if (payload.confirmImport !== true) {
    return errorResponse('CONFIRMATION_REQUIRED', 'Preview confirmation is required before importing Sales Project Tracker rows.');
  }

  var incoming = Array.isArray(payload.rows) ? payload.rows : [];
  if (incoming.length === 0) {
    return errorResponse('INVALID_INPUT', 'No rows were submitted for import.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var rows = loadSalesProjectTrackerRowsReadOnly_().rows.slice();
    var nowIso = new Date().toISOString();
    var importedCount = 0;
    var updatedCount = 0;
    var skippedCount = 0;
    var failedCount = 0;
    var results = [];

    for (var i = 0; i < incoming.length; i++) {
      var entry = incoming[i] || {};
      var rowNum = entry.rowNumber || (i + 1);
      if (entry.include === false) {
        skippedCount++;
        results.push({ rowNumber: rowNum, status: 'SKIPPED', message: 'Skipped by user.' });
        continue;
      }

      var rec = entry.data || entry.mappedRecord || entry;
      var matchIdx = -1;
      var matchId = String(entry.matchingTrackerId || rec.trackerId || '').trim();
      var tKey = String(rec.toolNumber || '').toLowerCase().trim();
      for (var j = 0; j < rows.length; j++) {
        if ((matchId && rows[j].trackerId === matchId) || (tKey && String(rows[j].toolNumber || '').toLowerCase().trim() === tKey)) {
          matchIdx = j;
          break;
        }
      }

      var built = validateAndBuildSalesTrackerRow_(rec, matchIdx !== -1 ? rows[matchIdx] : null, userProfile.email, nowIso);
      if (!built.ok) {
        failedCount++;
        results.push({ rowNumber: rowNum, status: 'FAILED', message: (built.error && built.error.error) ? built.error.error.message : 'Validation failed.' });
        continue;
      }

      if (matchIdx !== -1) {
        rows[matchIdx] = built.row;
        updatedCount++;
        results.push({ rowNumber: rowNum, status: 'UPDATED', toolNumber: built.row.toolNumber });
      } else {
        rows.push(built.row);
        importedCount++;
        results.push({ rowNumber: rowNum, status: 'IMPORTED', toolNumber: built.row.toolNumber });
      }
    }

    var syncedToSheet = false;
    if (importedCount > 0 || updatedCount > 0) {
      var impPersistRes = persistSalesTrackerRows_(rows);
      if (!impPersistRes || !impPersistRes.ok) {
        return (impPersistRes && impPersistRes.error) || errorResponse('PERSISTENCE_FAILED', 'Unable to persist imported Sales Project Tracker rows.');
      }
      syncedToSheet = Boolean(impPersistRes.syncedToSheet);
    }

    return {
      ok: true,
      data: {
        rows: rows,
        importedCount: importedCount,
        updatedCount: updatedCount,
        skippedCount: skippedCount,
        failedCount: failedCount,
        worksheetName: SALES_PROJECT_TRACKER_SHEET_NAME,
        syncedToSheet: syncedToSheet,
        results: results
      },
      message: 'Sales import complete: ' + importedCount + ' added, ' + updatedCount + ' updated, ' + skippedCount + ' skipped, ' + failedCount + ' failed.'
    };
  } finally {
    lock.releaseLock();
  }
}
