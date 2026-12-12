/**
 * ============================================================================
 * Filters.gs — Data Filtering, Sorting, and Pagination
 * Role-Based Manufacturing Reporting Website
 * ============================================================================
 *
 * Validates all client-side query parameters against actual workbook metadata
 * to prevent unauthorized column probing or denial-of-service queries.
 */

function errorResponse_(code, message) {
  return {
    ok: false,
    error: {
      code: code,
      message: message
    }
  };
}

function validateColumnName_(requestedCol, validHeaders) {
  if (!requestedCol || typeof requestedCol !== 'string') return null;
  var lowerReq = requestedCol.trim().toLowerCase();

  for (var i = 0; i < validHeaders.length; i++) {
    if (validHeaders[i].toLowerCase() === lowerReq) {
      return validHeaders[i];
    }
  }
  return null;
}

function querySheetData_(sheetName, params) {
  params = params || {};

  var dataResult = readSheetData_(sheetName);
  var headers = dataResult.headers;
  var unfilteredRows = dataResult.rows;
  var unfilteredTotalRows = unfilteredRows.length;

  if (headers.length === 0) {
    return {
      ok: true,
      data: {
        headers: [],
        rows: [],
        page: 1,
        pageSize: PAGINATION.DEFAULT_PAGE_SIZE,
        totalRows: 0,
        totalPages: 0,
        unfilteredTotalRows: 0,
        availableFilterOptions: {},
        detectedDateColumn: null
      },
      meta: {
        sheetName: sheetName,
        isSampleData: dataResult.isSampleData,
        filtersApplied: false,
        activeFiltersCount: 0
      }
    };
  }

  // Detect primary date column for the sheet
  var dateCandidates = ['date', 'order_date', 'dispatch_date', 'scheduled_date', 'completed_date', 'eta_date', 'received_date', 'start_date', 'request_date'];
  var detectedDateColumn = null;
  for (var dIdx = 0; dIdx < dateCandidates.length; dIdx++) {
    var dCol = validateColumnName_(dateCandidates[dIdx], headers);
    if (dCol) {
      detectedDateColumn = dCol;
      break;
    }
  }

  // Detect key categorical columns and collect their unique options from the unfiltered dataset
  var categoryCandidates = [
    'status', 'po_status', 'dispatch_status', 'delivery_status', 'review_status', 'order_status', 'active_status',
    'product', 'customer_id', 'customer_name', 'supplier_id', 'supplier_name', 'transporter', 'carrier',
    'machine_id', 'machine_type', 'line', 'shift', 'department', 'disposition', 'severity', 'priority', 'resolution_status', 'stage', 'category'
  ];
  var availableFilterOptions = {};

  for (var cIdx = 0; cIdx < categoryCandidates.length; cIdx++) {
    var cCol = validateColumnName_(categoryCandidates[cIdx], headers);
    if (cCol && !availableFilterOptions[cCol]) {
      var seenVals = {};
      var uniqueVals = [];
      for (var rIdx = 0; rIdx < unfilteredRows.length; rIdx++) {
        var rawVal = unfilteredRows[rIdx][cCol];
        if (rawVal !== null && rawVal !== undefined && String(rawVal).trim().length > 0) {
          var valStr = String(rawVal).trim();
          if (!seenVals[valStr]) {
            seenVals[valStr] = true;
            uniqueVals.push(valStr);
          }
        }
      }
      if (uniqueVals.length > 0 && uniqueVals.length <= 100) {
        uniqueVals.sort();
        availableFilterOptions[cCol] = uniqueVals;
      }
    }
  }

  var rows = unfilteredRows.slice();
  var filtersApplied = false;

  // 1. Text Search across all columns
  if (params.search && typeof params.search === 'string') {
    var searchLower = params.search.trim().toLowerCase();
    if (searchLower.length > 0) {
      rows = rows.filter(function(row) {
        for (var c = 0; c < headers.length; c++) {
          var val = row[headers[c]];
          if (val !== null && val !== undefined && String(val).toLowerCase().indexOf(searchLower) !== -1) {
            return true;
          }
        }
        return false;
      });
      filtersApplied = true;
    }
  }

  // 2. Exact-match column filters
  if (params.filters && typeof params.filters === 'object') {
    var filterKeys = Object.keys(params.filters);
    for (var f = 0; f < filterKeys.length; f++) {
      var canonicalCol = validateColumnName_(filterKeys[f], headers);
      if (!canonicalCol) {
        return errorResponse_('INVALID_FILTER_COLUMN', 'Filter column "' + filterKeys[f] + '" does not exist.');
      }

      var targetVal = String(params.filters[filterKeys[f]]).trim().toLowerCase();
      if (targetVal.length > 0) {
        rows = rows.filter(function(row) {
          var cellVal = row[canonicalCol];
          return cellVal !== null && cellVal !== undefined && String(cellVal).trim().toLowerCase() === targetVal;
        });
        filtersApplied = true;
      }
    }
  }

  // 3. Date range filters
  if (params.dateColumn && (params.dateFrom || params.dateTo)) {
    var canonicalDateCol = validateColumnName_(params.dateColumn, headers);
    if (!canonicalDateCol) {
      return errorResponse_('INVALID_DATE_COLUMN', 'Date filter column "' + params.dateColumn + '" does not exist.');
    }

    var fromStr = params.dateFrom ? String(params.dateFrom).trim() : null;
    var toStr = params.dateTo ? String(params.dateTo).trim() : null;

    rows = rows.filter(function(row) {
      var cellVal = row[canonicalDateCol];
      if (!cellVal) return false;
      var cellStr = String(cellVal);
      if (fromStr && cellStr < fromStr) return false;
      if (toStr && cellStr > toStr) return false;
      return true;
    });
    filtersApplied = true;
  }

  // 4. Sorting
  var sortBy = null;
  if (params.sortBy) {
    sortBy = validateColumnName_(params.sortBy, headers);
    if (!sortBy) {
      return errorResponse_('INVALID_SORT_COLUMN', 'Sort column "' + params.sortBy + '" does not exist.');
    }

    var sortDir = (params.sortDir === 'desc') ? -1 : 1;
    rows.sort(function(a, b) {
      var valA = a[sortBy];
      var valB = b[sortBy];

      if (valA === valB) return 0;
      if (valA === null || valA === undefined || valA === '') return 1;
      if (valB === null || valB === undefined || valB === '') return -1;

      if (typeof valA === 'number' && typeof valB === 'number') {
        return (valA - valB) * sortDir;
      }
      return String(valA).localeCompare(String(valB)) * sortDir;
    });
  }

  // 5. Pagination
  var totalRows = rows.length;
  var pageSize = parseInt(params.pageSize, 10) || PAGINATION.DEFAULT_PAGE_SIZE;
  pageSize = Math.max(PAGINATION.MIN_PAGE_SIZE, Math.min(pageSize, PAGINATION.MAX_PAGE_SIZE));

  var totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  var page = parseInt(params.page, 10) || 1;
  page = Math.max(1, Math.min(page, totalPages));

  var startIndex = (page - 1) * pageSize;
  var pagedRows = rows.slice(startIndex, startIndex + pageSize);

  var activeFiltersCount = 0;
  if (params.search && String(params.search).trim().length > 0) activeFiltersCount++;
  if (params.filters && typeof params.filters === 'object') {
    var fKeys = Object.keys(params.filters);
    for (var k = 0; k < fKeys.length; k++) {
      if (params.filters[fKeys[k]] && String(params.filters[fKeys[k]]).trim().length > 0) activeFiltersCount++;
    }
  }
  if (params.dateFrom || params.dateTo) activeFiltersCount++;

  return {
    ok: true,
    data: {
      headers: headers,
      rows: pagedRows,
      page: page,
      pageSize: pageSize,
      totalRows: totalRows,
      totalPages: totalPages,
      unfilteredTotalRows: unfilteredTotalRows,
      availableFilterOptions: availableFilterOptions,
      detectedDateColumn: detectedDateColumn
    },
    meta: {
      sheetName: sheetName,
      isSampleData: dataResult.isSampleData,
      filtersApplied: filtersApplied,
      activeFiltersCount: activeFiltersCount,
      sortBy: sortBy,
      sortDir: params.sortDir || 'asc'
    }
  };
}
