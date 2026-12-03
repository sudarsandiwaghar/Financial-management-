const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const projectDirectory = __dirname;
const indexPath = path.join(projectDirectory, 'Index.html');
const stylesheetPath = path.join(projectDirectory, 'Stylesheet.html');
const javascriptPath = path.join(projectDirectory, 'JavaScript.html');

function readFile(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function unwrapPartial(content, tagName) {
  const openingTag = new RegExp('^<' + tagName + '>\\s*');
  const closingTag = new RegExp('\\s*</' + tagName + '>\\s*$');
  return content.replace(openingTag, '').replace(closingTag, '');
}

function replaceTemplate(html, expression, value) {
  if (!html.includes(expression)) {
    throw new Error('Expected Apps Script template expression was not found: ' + expression);
  }
  return html.split(expression).join(value);
}

const googleScriptShim = `<script>
(function() {
  if (typeof window.google === 'undefined') window.google = {};
  if (!window.google.script) window.google.script = {};
  function createRunner(successHandler, failureHandler) {
    return new Proxy({}, {
      get: function(_target, prop) {
        if (prop === 'withSuccessHandler') {
          return function(fn) { return createRunner(fn, failureHandler); };
        }
        if (prop === 'withFailureHandler') {
          return function(fn) { return createRunner(successHandler, fn); };
        }
        return function() {
          var args = Array.prototype.slice.call(arguments);
          fetch('/__api', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fn: String(prop), args: args })
          })
          .then(function(res) { return res.json(); })
          .then(function(data) {
            if (typeof successHandler === 'function') successHandler(data);
          })
          .catch(function(err) {
            if (typeof failureHandler === 'function') failureHandler(err);
          });
        };
      }
    });
  }
  window.google.script.run = createRunner(null, null);
})();
</script>`;

const brandAssetsPath = path.join(projectDirectory, 'BrandAssets.gs');
const brandAssets = readFile(brandAssetsPath);
const logoMatch = brandAssets.match(/var KTPL_LOGO_DATA_URI = '([^']+)';/);

let page = readFile(indexPath);
page = replaceTemplate(page, "<?!= include('Stylesheet'); ?>", '<link rel="stylesheet" href="/preview.css">');
page = replaceTemplate(page, "<?!= include('JavaScript'); ?>", googleScriptShim + '<script src="/preview.js"></script>');
if (logoMatch && page.includes('<?!= getKtplLogoDataUri(); ?>')) {
  page = replaceTemplate(page, '<?!= getKtplLogoDataUri(); ?>', logoMatch[1]);
}
for (let index = 1; index <= 6; index += 1) {
  const step = 'step' + index;
  const escapedStep = step.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const imageMatch = brandAssets.match(new RegExp("['\"]?" + escapedStep + "['\"]?\\s*:\\s*[\"']([^\"']*)[\"']"));
  const expr = "<?!= getFinanceProcessImageDataUri('" + step + "'); ?>";
  if (imageMatch && page.includes(expr)) {
    page = replaceTemplate(page, expr, imageMatch[1]);
  }
}

const previewNotice = '<aside role="status" style="position:sticky;top:0;z-index:100000;padding:10px 16px;background:#d1e7dd;color:#0f5132;text-align:center;font:600 14px/1.4 Arial,sans-serif;border-bottom:1px solid #badbcc;">Local preview mode — running with a simulated local backend (Google Sheets &amp; OAuth are mocked).</aside>';
page = page.replace('<body>', '<body>' + previewNotice);

const routes = {
  '/': { content: page, type: 'text/html; charset=utf-8' },
  '/index.html': { content: page, type: 'text/html; charset=utf-8' },
  '/preview.css': {
    content: unwrapPartial(readFile(stylesheetPath), 'style'),
    type: 'text/css; charset=utf-8'
  },
  '/preview.js': {
    content: unwrapPartial(readFile(javascriptPath), 'script'),
    type: 'text/javascript; charset=utf-8'
  }
};

const mockUser = {
  email: 'admin@ktpl.local',
  name: 'Local Admin',
  role: 'ADMIN',
  roleLabel: 'ADMIN',
  isAdmin: true,
  authenticated: true,
  division: 'FINANCE',
  divisions: ['ALL'],
  allowedDivisions: ['ALL'],
  accessibleDivisions: ['PRODUCTION', 'QAQC', 'MAINTENANCE', 'SUPPLY_CHAIN', 'RND', 'HSE', 'FINANCE', 'HR', 'LOGISTICS', 'SALES', 'IT'],
  allowedTabs: ['OVERVIEW', 'MOULD_COSTING', 'PROJECT_COSTING', 'BOM_COSTING', 'PURCHASE_BILLS', 'ADMIN']
};

const mockProjects = [
  {
    projectId: 'PRJ-001',
    projectName: 'Control Panel — OI0001',
    customer: 'CI0001',
    mouldNumber: 'MLD-001',
    fullAmount: 24158484,
    budgetAmount: 9663393.6,
    cap95: 9180223.92,
    cumulativePoCost: 0,
    remainingBudget: 9663393.6,
    remainingHardStopCapacity: 9180223.92,
    utilizationPct: 0,
    crossedThresholds: [],
    hardStopActive: false,
    totalActualCost: 0,
    sourcePoRef: 'OI0001',
    status: 'Active',
    entryCount: 0,
    notes: '',
    ecnDetails: ''
  }
];

const mockPurchaseRequests = [];
let mockPrSeq = 1;

const mockPurchaseCatalogs = {
  poSources: [],
  suppliers: [],
  projects: mockProjects.map((p) => ({ projectId: p.projectId, projectName: p.projectName })),
  moulds: [{ mouldNo: 'MLD-001', mouldName: 'Control Panel Mould', customer: 'CI0001' }],
  bomItems: [
    { stableKey: 'BOM-001', jobNumber: 'JOB-101', section: 'Tool Steel', itemNo: '1', description: 'P20 Tool Steel Block', material: 'P20', extendedCost: 280, approvalStatus: 'Approved' },
    { stableKey: 'BOM-002', jobNumber: 'JOB-101', section: 'Hot Runner', itemNo: '2', description: 'Hot Runner Manifold System', material: 'H13', extendedCost: 48000, approvalStatus: 'Approved' }
  ],
  departments: [
    { key: 'PRODUCTION', label: 'Production / Manufacturing', code: 'PM' },
    { key: 'QAQC', label: 'Quality Assurance & QC (QA/QC)', code: 'QAQC' },
    { key: 'MAINTENANCE', label: 'Maintenance & Engineering', code: 'ME' },
    { key: 'SUPPLY_CHAIN', label: 'Supply Chain, Procurement & Stores', code: 'SCPS' },
    { key: 'RND', label: 'R&D / Mould Design', code: 'RDPD' },
    { key: 'HSE', label: 'Health, Safety & Environment (HSE)', code: 'HSE' },
    { key: 'FINANCE', label: 'Finance & Accounts', code: 'FA' },
    { key: 'HR', label: 'Human Resources (HR) & Admin', code: 'HRA' },
    { key: 'LOGISTICS', label: 'Logistics, Dispatch & Distribution', code: 'LDD' },
    { key: 'SALES', label: 'Sales, Marketing & Customer Relations', code: 'SMCR' },
    { key: 'IT', label: 'IT & Automation', code: 'ITA' }
  ]
};

function buildProjectsDashboardResponse(filters) {
  const f = filters || {};
  const search = String(f.search || '').trim().toLowerCase();
  const statusFilter = String(f.status || 'ALL').toUpperCase();
  const mouldFilter = String(f.mouldNumber || '').trim().toLowerCase();
  const projectIdFilter = String(f.projectId || '').trim().toLowerCase();
  const customerFilter = String(f.customer || '').trim().toLowerCase();
  const projectStatusFilter = String(f.projectStatus || '').trim().toLowerCase();

  let filtered = mockProjects.slice();
  if (search) {
    filtered = filtered.filter((p) =>
      String(p.projectId).toLowerCase().includes(search) ||
      String(p.projectName).toLowerCase().includes(search) ||
      String(p.customer).toLowerCase().includes(search) ||
      String(p.mouldNumber || '').toLowerCase().includes(search)
    );
  }
  if (mouldFilter) {
    filtered = filtered.filter((p) =>
      String(p.mouldNumber || '').trim().toLowerCase() === mouldFilter
    );
  }
  if (projectIdFilter) {
    filtered = filtered.filter((p) =>
      String(p.projectId || '').trim().toLowerCase().includes(projectIdFilter)
    );
  }
  if (customerFilter) {
    filtered = filtered.filter((p) =>
      String(p.customer || '').trim().toLowerCase().includes(customerFilter)
    );
  }
  if (projectStatusFilter) {
    filtered = filtered.filter((p) =>
      String(p.status || '').trim().toLowerCase() === projectStatusFilter
    );
  }
  if (statusFilter === 'NORMAL') {
    filtered = filtered.filter((p) => p.utilizationPct < 20);
  } else if (statusFilter === 'ALERT_ACTIVE') {
    filtered = filtered.filter((p) => p.utilizationPct >= 20 && p.utilizationPct < 95);
  } else if (statusFilter === 'HARD_STOP') {
    filtered = filtered.filter((p) => p.hardStopActive || p.utilizationPct >= 95);
  } else if (statusFilter === 'HAS_ECN') {
    filtered = filtered.filter((p) => Boolean(p.ecnDetails || p.notes));
  }

  const availableMouldNumbers = Array.from(new Set(
    mockProjects.map((p) => String(p.mouldNumber || '').trim()).filter(Boolean)
  )).sort();
  const availableProjectIds = Array.from(new Set(
    mockProjects.map((p) => String(p.projectId || '').trim()).filter(Boolean)
  )).sort();
  const availableCustomers = Array.from(new Set(
    mockProjects.map((p) => String(p.customer || '').trim()).filter(Boolean)
  )).sort();
  const availableStatuses = Array.from(new Set(
    mockProjects.map((p) => String(p.status || '').trim()).filter(Boolean)
  )).sort();

  const summary = {
    canViewFullAmount: true,
    totalProjects: mockProjects.length,
    filteredCount: filtered.length,
    normalCount: mockProjects.filter((p) => p.utilizationPct < 20).length,
    alertActiveCount: mockProjects.filter((p) => p.utilizationPct >= 20 && p.utilizationPct < 95).length,
    hardStoppedCount: mockProjects.filter((p) => p.hardStopActive || p.utilizationPct >= 95).length,
    hasEcnCount: mockProjects.filter((p) => Boolean(p.ecnDetails || p.notes)).length,
    availableMouldNumbers,
    availableProjectIds,
    availableCustomers,
    availableStatuses,
    fullBudgetTotal: mockProjects.reduce((acc, p) => acc + (p.fullAmount || 0), 0),
    budgetTotal: mockProjects.reduce((acc, p) => acc + (p.budgetAmount || 0), 0),
    cumulativePoCostTotal: mockProjects.reduce((acc, p) => acc + (p.cumulativePoCost || 0), 0),
    remainingOperationalTotal: mockProjects.reduce((acc, p) => acc + (p.remainingBudget || 0), 0),
    totalActualCost: mockProjects.reduce((acc, p) => acc + (p.totalActualCost || 0), 0)
  };

  return { ok: true, data: { projects: filtered, allProjects: mockProjects.slice(), summary, alerts: [] } };
}

function generateUniqueProjectId() {
  let maxNum = 0;
  for (const p of mockProjects) {
    const match = String(p.projectId || '').match(/^PRJ-(\d+)$/i);
    if (match) {
      const n = Number(match[1]);
      if (n > maxNum) maxNum = n;
    }
  }
  let nextNum = maxNum + 1;
  let candidate = 'PRJ-' + String(nextNum).padStart(3, '0');
  const existingIds = new Set(mockProjects.map((p) => String(p.projectId).toUpperCase()));
  while (existingIds.has(candidate.toUpperCase())) {
    nextNum += 1;
    candidate = 'PRJ-' + String(nextNum).padStart(3, '0');
  }
  return candidate;
}

function handleMockApi(fnName, args) {
  switch (fnName) {
    case 'api_getAuthConfiguration':
      return { ok: true, clientId: '', isConfigured: false };
    case 'api_getAuthChallenge':
      return { ok: true, nonce: 'local-nonce-' + Date.now() };
    case 'api_login': {
      const email = (args[0] && String(args[0]).trim()) || mockUser.email;
      return {
        ok: true,
        sessionToken: 'local-demo-token',
        data: { ...mockUser, email }
      };
    }
    case 'api_getUserProfile':
      return { ok: true, data: mockUser };
    case 'api_healthCheck':
      return { ok: true, data: { status: 'ok', mode: 'local-mock' } };
    case 'api_getSheetMetadata':
      return { ok: true, data: { sheets: [], divisions: [] } };
    case 'api_getOverviewDashboard':
      return {
        ok: true,
        data: {
          accessibleDivisionCount: 11,
          totalDivisions: 11,
          totalSheets: 55,
          totalRecords: 1375,
          mouldSupplierKpis: {
            production: { totalPlannedUnits: 1000, outputAchievementPct: 76, dailyProducedUnits: 980, totalRejects: 22, rejectionRatePct: 2.2 },
            quality: { finalInspectedUnits: 500, finalPassRatePct: 100, incomingInspectedUnits: 400, incomingPassRatePct: 49 },
            finance: { totalBudgetINR: 1000000, budgetUtilizationPct: 87, costingRowsCount: 12, avgMouldMarginPct: 77 },
            missingFields: []
          },
          projectCostSummary: {
            totalProjects: mockProjects.length
          },
          divisions: [
            { divisionKey: 'PRODUCTION', divisionLabel: '1. Production / Manufacturing', code: 'PM', sheetCount: 5, recordCount: 185 },
            { divisionKey: 'QAQC', divisionLabel: '2. Quality Assurance and Quality Control (QA/QC)', code: 'QAQC', sheetCount: 5, recordCount: 142 },
            { divisionKey: 'MAINTENANCE', divisionLabel: '3. Maintenance and Engineering', code: 'ME', sheetCount: 5, recordCount: 118 },
            { divisionKey: 'SUPPLY_CHAIN', divisionLabel: '4. Supply Chain, Procurement and Stores', code: 'SCPS', sheetCount: 5, recordCount: 164 },
            { divisionKey: 'RND', divisionLabel: '5. Research and Development (R&D) / Product Design', code: 'RDPD', sheetCount: 5, recordCount: 96 },
            { divisionKey: 'HSE', divisionLabel: '6. Health, Safety and Environment (HSE)', code: 'HSE', sheetCount: 5, recordCount: 84 },
            { divisionKey: 'FINANCE', divisionLabel: '7. Finance and Accounts', code: 'FA', sheetCount: 5, recordCount: 210 },
            { divisionKey: 'HR', divisionLabel: '8. Human Resources (HR) and Administration', code: 'HRA', sheetCount: 5, recordCount: 92 },
            { divisionKey: 'LOGISTICS', divisionLabel: '9. Logistics, Dispatch and Distribution', code: 'LDD', sheetCount: 5, recordCount: 112 },
            { divisionKey: 'SALES', divisionLabel: '10. Sales, Marketing and Customer Relations', code: 'SMCR', sheetCount: 5, recordCount: 104 },
            { divisionKey: 'IT', divisionLabel: '11. Information Technology (IT) and Automation', code: 'ITA', sheetCount: 5, recordCount: 68 }
          ],
          alerts: []
        }
      };
    case 'api_getMouldCostDashboard':
      return { ok: true, data: { moulds: [], summary: {}, alerts: [] } };
    case 'api_getProjectsDashboard':
      return buildProjectsDashboardResponse(args[1]);
    case 'api_getProjectDetail': {
      const targetId = String(args[0] || '').trim();
      const found = mockProjects.find((p) => String(p.projectId) === targetId);
      if (!found) {
        return { ok: false, error: { code: 'PROJECT_NOT_FOUND', message: 'Project not found.' } };
      }
      return { ok: true, data: found };
    }
    case 'api_syncProjectsFromPoSheet':
      return { ok: true, message: 'Local preview synced (' + mockProjects.length + ' project(s)).' };
    case 'api_exportProjectCostCsv': {
      const headers = ['Project ID', 'Project Name', 'Customer Name', 'Mould Number', 'Full Amount', 'Operational Budget (40%)', 'Cumulative PO Cost', 'Remaining Budget', 'PO Utilization %', 'Hard Stop', 'Actual Cost', 'Status'];
      const lines = [headers.join(',')];
      for (const p of mockProjects) {
        lines.push([
          p.projectId, p.projectName, p.customer, p.mouldNumber, p.fullAmount, p.budgetAmount,
          p.cumulativePoCost, p.remainingBudget, p.utilizationPct, p.hardStopActive ? 'STOP' : 'Open',
          p.totalActualCost, p.status
        ].map((v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"').join(','));
      }
      return { ok: true, data: { csv: lines.join('\n'), filename: 'project-cost-control.csv' } };
    }
    case 'api_saveProject': {
      const payload = args[0] || {};
      const fullAmount = Number(payload.fullBudget || payload.fullAmount) || 0;
      if (!String(payload.projectName || '').trim()) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'Project name is required.' } };
      }
      if (!String(payload.customer || '').trim()) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'Customer name or ID is required.' } };
      }
      if (!isFinite(fullAmount) || fullAmount <= 0) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'Full project amount must be greater than zero.' } };
      }

      const operationalBudget = Math.round(fullAmount * 0.40 * 100) / 100;
      const cap95 = Math.round(operationalBudget * 0.95 * 100) / 100;
      const requestedId = String(payload.projectId || '').trim();

      if (requestedId) {
        const idx = mockProjects.findIndex((p) => p.projectId === requestedId);
        if (idx >= 0) {
          const existing = mockProjects[idx];
          const poCost = existing.cumulativePoCost || 0;
          const utilPct = operationalBudget > 0 ? Math.round((poCost / operationalBudget) * 1000) / 10 : 0;
          mockProjects[idx] = {
            ...existing,
            projectName: String(payload.projectName).trim(),
            customer: String(payload.customer).trim(),
            mouldNumber: String(payload.mouldNumber !== undefined ? payload.mouldNumber : (existing.mouldNumber || '')).trim(),
            fullAmount,
            budgetAmount: operationalBudget,
            cap95,
            remainingBudget: Math.max(0, Math.round((operationalBudget - poCost) * 100) / 100),
            remainingHardStopCapacity: Math.max(0, Math.round((cap95 - poCost) * 100) / 100),
            utilizationPct: utilPct,
            status: payload.status || 'Active',
            notes: payload.notes || '',
            ecnDetails: payload.ecnDetails || payload.notes || ''
          };
          return { ok: true, data: mockProjects[idx], message: 'Project ' + requestedId + ' updated.' };
        }
      }

      const newId = requestedId || generateUniqueProjectId();
      const created = {
        projectId: newId,
        projectName: String(payload.projectName).trim(),
        customer: String(payload.customer).trim(),
        mouldNumber: String(payload.mouldNumber || '').trim(),
        fullAmount,
        budgetAmount: operationalBudget,
        cap95,
        cumulativePoCost: 0,
        remainingBudget: operationalBudget,
        remainingHardStopCapacity: cap95,
        utilizationPct: 0,
        crossedThresholds: [],
        hardStopActive: false,
        totalActualCost: 0,
        sourcePoRef: String(payload.sourcePoRef || '').trim(),
        status: payload.status || 'Active',
        entryCount: 0,
        notes: String(payload.notes || '').trim(),
        ecnDetails: String(payload.ecnDetails || '').trim()
      };
      mockProjects.push(created);
      return { ok: true, data: created, message: 'Project ' + newId + ' created successfully.' };
    }
    case 'api_deleteProject': {
      const targetId = String(args[0] || '').trim();
      const idx = mockProjects.findIndex((p) => p.projectId === targetId);
      if (idx >= 0) {
        mockProjects.splice(idx, 1);
        return { ok: true, message: 'Project ' + targetId + ' deleted.' };
      }
      return { ok: false, error: { code: 'NOT_FOUND', message: 'Project not found.' } };
    }
    case 'api_getBomCostingData':
      return { ok: true, data: { items: [], validationOptions: {}, mappings: [] } };
    case 'api_getPurchaseBillsWorkspace':
      return {
        ok: true,
        data: {
          bills: [],
          requests: mockPurchaseRequests.slice(),
          payments: [],
          auditLog: [],
          policy: { porterCycleDays: 15, dueSoonWindowDays: 7, attachmentsFolderId: '' },
          summary: {
            totalBillsCount: 0,
            awaitingReviewCount: 0,
            totalBilledAmount: 0,
            totalPaidAmount: 0,
            totalRequestsCount: mockPurchaseRequests.length,
            pendingPrCount: mockPurchaseRequests.filter((r) => r.status === 'Submitted' || r.status === 'Finance Review').length
          },
          catalogs: mockPurchaseCatalogs
        }
      };
    case 'api_getDepartmentPurchaseRequests':
      return {
        ok: true,
        data: {
          isFinance: true,
          department: 'ALL',
          departmentLabel: 'Finance & Admin Scope',
          requests: mockPurchaseRequests.slice(),
          auditLog: [],
          catalogs: mockPurchaseCatalogs
        }
      };
    case 'api_savePurchaseRequest': {
      const payload = args[0] || {};
      const itemsIn = Array.isArray(payload.items) && payload.items.length > 0
        ? payload.items
        : (payload.itemTitle ? [{
            itemName: String(payload.itemTitle).trim(),
            specification: String(payload.specification || '').trim(),
            uom: String(payload.uom || 'Nos').trim() || 'Nos',
            quantity: Number(payload.quantity) || 0,
            rate: Number(payload.estimatedUnitPrice) || 0
          }] : []);
      if (itemsIn.length === 0) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'At least one complete item row is required.' } };
      }
      const normalizedItems = [];
      let totalQty = 0;
      let estTotal = 0;
      for (let i = 0; i < itemsIn.length; i++) {
        const it = itemsIn[i];
        const name = String(it.itemName || '').trim();
        const rawQ = Number(it.quantity);
        const r = Math.round((Number(it.rate) || 0) * 100) / 100;
        if (!name) return { ok: false, error: { code: 'INVALID_INPUT', message: 'Item row ' + (i + 1) + ': Item name is required.' } };
        if (!isFinite(rawQ) || Math.floor(rawQ) !== rawQ || rawQ < 1) {
          return { ok: false, error: { code: 'INVALID_INPUT', message: 'Item row ' + (i + 1) + ': Quantity must be a whole number of at least 1.' } };
        }
        const q = Math.round(rawQ);
        if (!isFinite(r) || r < 0) return { ok: false, error: { code: 'INVALID_INPUT', message: 'Item row ' + (i + 1) + ': Unit Price cannot be negative.' } };
        const amt = Math.round(q * r * 100) / 100;
        totalQty += q;
        estTotal = Math.round((estTotal + amt) * 100) / 100;
        normalizedItems.push({
          itemName: name,
          specification: String(it.specification || '').trim(),
          uom: String(it.uom || 'Nos').trim() || 'Nos',
          quantity: q,
          rate: r,
          amount: amt
        });
      }
      if (!String(payload.reason || '').trim()) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'Business justification / reason is required.' } };
      }
      const rawNeedBy = String(payload.neededByDate || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawNeedBy)) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'Valid Need By Date (YYYY-MM-DD) is required.' } };
      }
      const nowLocal = new Date();
      const todayLocalIso = nowLocal.getFullYear() + '-' + String(nowLocal.getMonth() + 1).padStart(2, '0') + '-' + String(nowLocal.getDate()).padStart(2, '0');
      if (rawNeedBy < todayLocalIso) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'Need By Date cannot be in the past. Please select today (' + todayLocalIso + ') or a future date.' } };
      }
      const existingIdx = payload.prId ? mockPurchaseRequests.findIndex((r) => r.prId === payload.prId) : -1;
      const existing = existingIdx >= 0 ? mockPurchaseRequests[existingIdx] : null;
      const prId = existing ? existing.prId : ('PR-' + String(mockPrSeq++).padStart(4, '0'));
      const submitNow = Boolean(payload.submitNow);
      const status = submitNow ? 'Submitted' : (existing ? existing.status : 'Draft');
      const nowIso = new Date().toISOString();
      const summaryTitle = normalizedItems.length === 1
        ? normalizedItems[0].itemName
        : (normalizedItems[0].itemName + ' (+' + (normalizedItems.length - 1) + ' more)');
      const record = {
        prId,
        department: payload.department || 'FINANCE',
        requesterEmail: mockUser.email,
        requesterName: mockUser.name,
        category: payload.category || 'OTHER',
        itemTitle: summaryTitle,
        specification: normalizedItems.map((x) => x.itemName + ' × ' + x.quantity + ' ' + x.uom).join('; '),
        quantity: totalQty,
        uom: normalizedItems.length === 1 ? normalizedItems[0].uom : 'Mixed',
        estimatedUnitPrice: normalizedItems.length === 1 ? normalizedItems[0].rate : (totalQty > 0 ? Math.round((estTotal / totalQty) * 100) / 100 : 0),
        estimatedTotal: estTotal,
        items: normalizedItems,
        itemCount: normalizedItems.length,
        totalQuantity: totalQty,
        currency: 'INR',
        reason: String(payload.reason || '').trim(),
        neededByDate: String(payload.neededByDate || '').trim(),
        status,
        attachmentFileId: payload.attachmentFileId || '',
        attachmentUrl: payload.attachmentUrl || '',
        attachmentName: payload.attachmentName || '',
        createdAt: existing ? existing.createdAt : nowIso,
        updatedAt: nowIso,
        statusHistory: existing ? existing.statusHistory : []
      };
      if (existingIdx >= 0) mockPurchaseRequests[existingIdx] = record;
      else mockPurchaseRequests.unshift(record);
      return { ok: true, data: record, message: 'Purchase Request ' + prId + ' (' + status + ') saved.' };
    }
    case 'api_transitionPurchaseRequest': {
      const payload = args[0] || {};
      const pr = mockPurchaseRequests.find((r) => r.prId === payload.prId);
      if (!pr) return { ok: false, error: { code: 'NOT_FOUND', message: 'Purchase Request not found.' } };
      pr.status = payload.targetStatus || 'Submitted';
      pr.updatedAt = new Date().toISOString();
      return { ok: true, data: pr, message: 'Purchase Request ' + pr.prId + ' updated to ' + pr.status + '.' };
    }
    case 'api_deletePurchaseRequest': {
      const prId = String(args[0] || '').trim();
      const idx = mockPurchaseRequests.findIndex((r) => r.prId === prId);
      if (idx === -1) return { ok: false, error: { code: 'NOT_FOUND', message: 'Purchase Request not found.' } };
      const pr = mockPurchaseRequests[idx];
      if (pr.status !== 'Draft') {
        return { ok: false, error: { code: 'INVALID_STATUS', message: 'Only Draft Purchase Requests can be deleted.' } };
      }
      mockPurchaseRequests.splice(idx, 1);
      return { ok: true, data: { prId }, message: 'Draft Purchase Request ' + prId + ' deleted.' };
    }
    case 'api_uploadPurchaseAttachment': {
      const payload = args[0] || {};
      const fileName = String(payload.fileName || 'attachment.pdf').trim();
      const fileId = 'local-file-' + Date.now();
      return {
        ok: true,
        data: {
          attachmentFileId: fileId,
          attachmentName: fileName,
          attachmentUrl: 'local-attachment://' + encodeURIComponent(fileName)
        }
      };
    }
    case 'api_getFinanceUtilizationAlerts':
    case 'api_getDivisionAlerts':
      return { ok: true, data: { alerts: [] } };
    case 'api_getUserAssignments':
      return { ok: true, data: [mockUser] };
    default:
      return { ok: true, data: {}, message: 'Simulated local response for ' + fnName };
  }
}

const host = '127.0.0.1';
const port = Number(process.env.PORT) || 4173;
const server = http.createServer((request, response) => {
  const pathname = new URL(request.url, 'http://' + host).pathname;

  if (request.method === 'POST' && pathname === '/__api') {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      try {
        const payload = JSON.parse(body || '{}');
        const result = handleMockApi(payload.fn, Array.isArray(payload.args) ? payload.args : []);
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify(result));
      } catch (err) {
        response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }

  if (request.method !== 'GET') {
    response.writeHead(405, { Allow: 'GET, POST' });
    response.end('Method not allowed');
    return;
  }

  const route = routes[pathname];
  if (!route) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found');
    return;
  }

  response.writeHead(200, {
    'Content-Type': route.type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(route.content);
});

server.on('error', (error) => {
  console.error('Local preview server failed:', error.message);
  process.exitCode = 1;
});

server.listen(port, host, () => {
  console.log('Local UI preview: http://' + host + ':' + port);
  console.log('Backend and Google Apps Script features are not available in this preview.');
});
