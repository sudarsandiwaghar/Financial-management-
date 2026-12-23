'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..');

function checkSyntax() {
  const jsHtml = fs.readFileSync(path.join(repoRoot, 'JavaScript.html'), 'utf8');
  const cssHtml = fs.readFileSync(path.join(repoRoot, 'Stylesheet.html'), 'utf8');
  let indexHtml = fs.readFileSync(path.join(repoRoot, 'Index.html'), 'utf8');

  if (!jsHtml.trim().startsWith('<script>') || !jsHtml.trim().endsWith('</script>')) {
    throw new Error('JavaScript.html must remain wrapped cleanly in <script>...</script>');
  }

  const innerJs = jsHtml.replace(/^\s*<script>\r?\n?/, '').replace(/\r?\n?<\/script>\s*$/, '');
  if (innerJs.toLowerCase().indexOf('</script') !== -1) {
    throw new Error('Disallowed </script sequence inside JavaScript.html body');
  }

  indexHtml = indexHtml
    .replace("<?!= include('Stylesheet'); ?>", () => cssHtml)
    .replace("<?!= include('JavaScript'); ?>", () => jsHtml)
    .replace('<?!= getKtplLogoDataUri(); ?>', () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=')
    .split('<?!= getKtplFaviconDataUri(); ?>').join('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=')
    .replace(/<\?\s*var signInVisualSrc[\s\S]*?<\?\s*\}\s*\?>/, () => '<img id="auth-visual-photo" class="auth-visual-photo" src="data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/" alt="KTPL — Karthigeya Toolroom Private Limited facility building">')
    .replace('<?!= getKtplSignInBuildingDataUri(); ?>', () => 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/')
    .replace('<?!= getKtplWatermarkDataUri(); ?>', () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=')
    .replace('<?!= getKtplTeamDataUri(); ?>', () => 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/')
    .replace('<?!= getKtplQualityTeamDataUri(); ?>', () => 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/');

  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  let scriptCount = 0;
  while ((match = scriptRe.exec(indexHtml)) !== null) {
    if (match[1].trim()) {
      new vm.Script(match[1], { filename: `rendered-script-${scriptCount}.js` });
      scriptCount += 1;
    }
  }
  if (scriptCount === 0) {
    throw new Error('No <script> block compiled in rendered Index.html');
  }

  const gsFiles = fs.readdirSync(repoRoot).filter((f) => f.endsWith('.gs')).sort();
  for (const gsFile of gsFiles) {
    const code = fs.readFileSync(path.join(repoRoot, gsFile), 'utf8');
    new vm.Script(code, { filename: gsFile });
  }

  return { gsCount: gsFiles.length, scriptCount, clientScriptBytes: innerJs.length };
}

function verifyGlobalRpcSurfaceAllowlist() {
  const exactAllow = new Set([
    'doGet', 'include', 'authOAuthCallback',
    'getKtplLogoDataUri', 'getKtplFaviconDataUri', 'getFinanceProcessImageDataUri', 'getKtplBuildingDataUri', 'getKtplWatermarkDataUri',
    'getKtplTeamDataUri', 'getKtplQualityTeamDataUri',
    'reportStagingPasswordFormatAndPbkdf2Summary', 'runStagingPbkdf2IterationBenchmark',
    'runAllAccessPolicyTests', 'runFullIntegrationTestSuiteForHarness', 'verifyLiveWorkbookConnection',
    'runPhase2ASecurityTestSuite', 'runStagingLiveVerificationSuite', 'runProjectCostingConcurrencyTests',
    'runPhase2APasswordReportingTests', 'runPhase2BRbacTests', 'runPhase2CFinancialProtectionTests',
    'runPhase2DFrontendSecurityTests', 'runPhase2EDataIntegrityTests', 'runPhase2FSecurityAuditTests',
    'runPhase2GInfrastructureConfigTests', 'runPhase3Module1SupplierTests', 'runPhase3Module2DesignBomTests',
    'runPhase3Module3PoWorkflowTests', 'runPhase3Module4BillIntegrationTests', 'runPurchaseOrderEndToEndTests',
    'runAutoSyncAndCachingTests', 'runQrHardeningAndPasswordMigrationTests', 'runOwaspAsvsSecurityTests',
    'runPhase4SecurityHardeningTests',
    'runEmployeeMilestoneReadOnlyTests', 'runBusinessDevelopmentPoLinkTests', 'runBusinessDevelopmentCustomerProjectFieldsTests', 'runPublicQrGrnFlowTests', 'runSalesProformaAndPoEmailTests', 'runSalesPiApprovalAndCustomerMasterTests', 'getKtplSealDataUri', 'getKtplSignInBuildingDataUri',
    'runPoIssuanceEmailTests', 'runPoQuotationAttachmentTests', 'runFinanceBusinessDevelopmentAccessTests', 'runPoBomPdfAndPrAutofillTests', 'runBomUploadAliasSectionDupAndRbacTests', 'runBomRevisionStripAndBillQuotationTests', 'runBomBulkCostingUploadTests', 'runPoAnnexureAndMouldSetTests', 'runDirectorPeerSyncTests', 'runErpAnnexureWorkflowIntegrationTests', 'authorizeMailAppPermissions',
    'inspectOrCleanQrHardeningTestStagingRows', 'cleanExplicitStagingManualTestPo', 'runManualPoCleanupDryRun',
    'inspectLivePresentationCleanup', 'runLivePresentationCleanup', 'verifyLivePresentationState', 'restoreLivePresentationBackup'
  ]);
  const gsFiles = fs.readdirSync(repoRoot).filter((f) => f.endsWith('.gs')).sort();
  const unexpected = [];
  for (const gsFile of gsFiles) {
    const code = fs.readFileSync(path.join(repoRoot, gsFile), 'utf8');
    for (const m of code.matchAll(/^function\s+([A-Za-z0-9_]+)\s*\(/gm)) {
      const fn = m[1];
      if (!fn.endsWith('_') && !fn.startsWith('api_') && !exactAllow.has(fn)) {
        unexpected.push(`${gsFile}:${fn}`);
      }
    }
  }
  if (unexpected.length > 0) {
    throw new Error('Unexpected non-underscore GAS global function(s) exposed to google.script.run: ' + unexpected.join(', '));
  }
  return { ok: true, gsCount: gsFiles.length, unallowlistedCount: 0 };
}

function runSuites() {
  const tmpDb = path.join(os.tmpdir(), `ktpl-ci-${Date.now()}-${process.pid}.json`);
  process.env.KTPL_LOCAL_DB_PATH = tmpDb;
  let srv;
  try {
    srv = require(path.join(repoRoot, 'local-preview-server.js'));
    const gas = srv.gas;
    const cssHtml = fs.readFileSync(path.join(repoRoot, 'Stylesheet.html'), 'utf8');
    const jsHtml = fs.readFileSync(path.join(repoRoot, 'JavaScript.html'), 'utf8');
    const signInVisualUri = typeof gas.getKtplSignInBuildingDataUri === 'function' ? gas.getKtplSignInBuildingDataUri() : '';
    const renderedHtml = fs.readFileSync(path.join(repoRoot, 'Index.html'), 'utf8')
      .replace("<?!= include('Stylesheet'); ?>", () => `<style>\n${cssHtml}\n</style>`)
      .replace("<?!= include('JavaScript'); ?>", () => `<script>\n${jsHtml}\n</script>`)
      .replace('<?!= getKtplLogoDataUri(); ?>', () => gas.getKtplLogoDataUri())
      .split('<?!= getKtplFaviconDataUri(); ?>').join(gas.getKtplFaviconDataUri())
      .replace(/<\?\s*var signInVisualSrc[\s\S]*?<\?\s*\}\s*\?>/, () => (signInVisualUri ? `<img id="auth-visual-photo" class="auth-visual-photo" src="${signInVisualUri}" alt="KTPL — Karthigeya Toolroom Private Limited facility building">` : ''))
      .replace('<?!= getKtplSignInBuildingDataUri(); ?>', () => signInVisualUri)
      .replace('<?!= getKtplTeamDataUri(); ?>', () => gas.getKtplTeamDataUri())
      .replace('<?!= getKtplQualityTeamDataUri(); ?>', () => gas.getKtplQualityTeamDataUri());
    const manifestJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'appsscript.json'), 'utf8'));
    const claspJson = JSON.parse(fs.readFileSync(path.join(repoRoot, '.clasp.json'), 'utf8'));
    const claspStagingExampleJson = JSON.parse(fs.readFileSync(path.join(repoRoot, '.clasp.staging.example.json'), 'utf8'));
    const gitignoreText = fs.readFileSync(path.join(repoRoot, '.gitignore'), 'utf8');
    const claspignoreText = fs.readFileSync(path.join(repoRoot, '.claspignore'), 'utf8');
    const suites = [
      ['runAllAccessPolicyTests', () => gas.runAllAccessPolicyTests()],
      ['runPhase2APasswordReportingTests', () => gas.runPhase2APasswordReportingTests({ isIsolatedSandbox: true })],
      ['runProjectCostingConcurrencyTests', () => gas.runProjectCostingConcurrencyTests({ isIsolatedSandbox: true })],
      ['runPhase2BRbacTests', () => gas.runPhase2BRbacTests({ isIsolatedSandbox: true })],
      ['runPhase2CFinancialProtectionTests', () => gas.runPhase2CFinancialProtectionTests({ isIsolatedSandbox: true })],
      ['runPhase2DFrontendSecurityTests', () => gas.runPhase2DFrontendSecurityTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runPhase2EDataIntegrityTests', () => gas.runPhase2EDataIntegrityTests({ isIsolatedSandbox: true })],
      ['runPhase2FSecurityAuditTests', () => gas.runPhase2FSecurityAuditTests({ isIsolatedSandbox: true })],
      ['runPhase2GInfrastructureConfigTests', () => gas.runPhase2GInfrastructureConfigTests({
        isIsolatedSandbox: true,
        manifestJson,
        claspJson,
        claspStagingExampleJson,
        gitignoreText,
        claspignoreText
      })],
      ['runPhase3Module1SupplierTests', () => gas.runPhase3Module1SupplierTests({ isIsolatedSandbox: true })],
      ['runPhase3Module2DesignBomTests', () => gas.runPhase3Module2DesignBomTests({ isIsolatedSandbox: true })],
      ['runPhase3Module3PoWorkflowTests', () => gas.runPhase3Module3PoWorkflowTests({ isIsolatedSandbox: true })],
      ['runPhase3Module4BillIntegrationTests', () => gas.runPhase3Module4BillIntegrationTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runPurchaseOrderEndToEndTests', () => gas.runPurchaseOrderEndToEndTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runAutoSyncAndCachingTests', () => gas.runAutoSyncAndCachingTests({ isIsolatedSandbox: true })],
      ['runQrHardeningAndPasswordMigrationTests', () => gas.runQrHardeningAndPasswordMigrationTests({ isIsolatedSandbox: true })],
      ['runOwaspAsvsSecurityTests', () => gas.runOwaspAsvsSecurityTests({ isIsolatedSandbox: true })],
      ['runEmployeeMilestoneReadOnlyTests', () => gas.runEmployeeMilestoneReadOnlyTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runBusinessDevelopmentPoLinkTests', () => gas.runBusinessDevelopmentPoLinkTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runBusinessDevelopmentCustomerProjectFieldsTests', () => gas.runBusinessDevelopmentCustomerProjectFieldsTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runPublicQrGrnFlowTests', () => gas.runPublicQrGrnFlowTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runSalesProformaAndPoEmailTests', () => gas.runSalesProformaAndPoEmailTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runSalesPiApprovalAndCustomerMasterTests', () => gas.runSalesPiApprovalAndCustomerMasterTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runPoIssuanceEmailTests', () => gas.runPoIssuanceEmailTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runPoQuotationAttachmentTests', () => gas.runPoQuotationAttachmentTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runFinanceBusinessDevelopmentAccessTests', () => gas.runFinanceBusinessDevelopmentAccessTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runPoBomPdfAndPrAutofillTests', () => gas.runPoBomPdfAndPrAutofillTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runBomUploadAliasSectionDupAndRbacTests', () => gas.runBomUploadAliasSectionDupAndRbacTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runBomRevisionStripAndBillQuotationTests', () => gas.runBomRevisionStripAndBillQuotationTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runBomBulkCostingUploadTests', () => gas.runBomBulkCostingUploadTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runPoAnnexureAndMouldSetTests', () => gas.runPoAnnexureAndMouldSetTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runDirectorPeerSyncTests', () => gas.runDirectorPeerSyncTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runErpAnnexureWorkflowIntegrationTests', () => gas.runErpAnnexureWorkflowIntegrationTests({ isIsolatedSandbox: true, renderedHtml })]
    ];

    const results = [];
    let failedCount = 0;
    for (const [name, fn] of suites) {
      const res = fn();
      const ok = Boolean(res && res.ok);
      const data = (res && res.data) || {};
      const entry = {
        suite: name,
        ok,
        total: data.total || 0,
        passed: data.passed || 0,
        failed: data.failed || (ok ? 0 : 1)
      };
      if (!ok) {
        failedCount += 1;
        entry.failedItems = Array.isArray(data.results)
          ? data.results.filter((r) => !r.passed).map((r) => `${r.testName || r.name}: ${r.details || r.detail}`)
          : [(res && res.error && res.error.message) || 'Unknown suite failure'];
      }
      results.push(entry);
    }
    return { ok: failedCount === 0, failedCount, results };
  } finally {
    try { if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb); } catch (e) { }
  }
}

function verifySecretScannerSafety() {
  const { scanTextBuffer } = require('./scan-secrets');
  const synthSecret = ['GOCSPX', '-CiTestSynthetic9876543210'].join('');
  const synthPrivateHdr = ['-----BEGIN ', 'EC PRIVATE KEY-----'].join('');
  const sample = [
    'const sampleOAuth = "' + synthSecret + '";',
    'const sampleKey = "' + synthPrivateHdr + '\\nabc\\n-----END EC PRIVATE KEY-----";'
  ].join('\n');
  const findings = scanTextBuffer(Buffer.from(sample, 'utf8'), 'synthetic-ci-probe.gs');
  if (findings.length !== 2) {
    throw new Error(`Expected 2 synthetic findings from scanTextBuffer, got ${findings.length}`);
  }
  const serialized = JSON.stringify(findings);
  if (serialized.indexOf(synthSecret) !== -1 || serialized.indexOf(synthPrivateHdr) !== -1) {
    throw new Error('Secret scanner output leaked raw secret value in finding metadata');
  }
  return { ok: true, verifiedRules: findings.map((f) => f.ruleId), secretValueLeaked: false };
}

function verifyPublicQrClientRendering() {
  const jsHtml = fs.readFileSync(path.join(repoRoot, 'JavaScript.html'), 'utf8');
  const innerJs = jsHtml.replace(/^\s*<script>\r?\n?/, '').replace(/\r?\n?<\/script>\s*$/, '');
  const sandbox = {
    window: { addEventListener: function () { }, location: { search: '' } },
    document: { addEventListener: function () { }, getElementById: function () { return null; } },
    google: { script: { run: null } },
    console,
    Date,
    Math,
    JSON,
    String,
    Number,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    setTimeout: function () { return 0; },
    clearTimeout: function () { }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(innerJs, sandbox, { filename: 'JavaScript.html' });

  const renderFn = sandbox.renderPublicPoVerifyPageHtml_;
  if (typeof renderFn !== 'function') {
    throw new Error('renderPublicPoVerifyPageHtml_ not found in JavaScript.html');
  }

  const validHtml = renderFn({
    loading: false,
    errorMsg: '',
    data: {
      verificationResult: 'Valid',
      verified: true,
      gsn: 'KTPL-GSN-CI-901',
      poNumber: 'PO-CI-901',
      supplierName: 'Precision Toolings Pvt Ltd',
      supplierGstin: '29AABCU9603R1ZM',
      poDate: '2026-12-01',
      deliveryDestination: 'KTPL Plant 1, Hosur',
      currentStatus: 'ISSUED',
      revisionNo: 0,
      isCurrentValidRevision: true,
      items: [{ lineNo: 1, description: 'CAVITY BOLSTER', quantity: 12, uom: "No's" }],
      message: 'Verified authentic KTPL Purchase Order.',
      disclaimer: 'KTPL Internal PO-Record Verification — confirms only Purchase Order records issued by KTPL.'
    }
  });
  if (validHtml.indexOf('Verification Result: Valid') === -1 ||
    validHtml.indexOf('CAVITY BOLSTER') === -1 ||
    validHtml.indexOf('public-po-verify-items-table') === -1) {
    throw new Error('Public QR valid state HTML failed to render expected verification fields');
  }

  const blockedStates = [
    { verificationResult: 'Cancelled', verified: false, gsn: 'KTPL-GSN-CI-902', poNumber: 'PO-CI-902', supplierName: 'Precision Toolings Pvt Ltd', supplierGstin: '', poDate: '2026-12-01', deliveryDestination: '', currentStatus: 'CANCELLED', revisionNo: 0, isCurrentValidRevision: false, items: [], message: 'PO cancelled.' },
    { verificationResult: 'Superseded', verified: false, gsn: 'KTPL-GSN-CI-903', poNumber: 'PO-CI-903', supplierName: 'Precision Toolings Pvt Ltd', supplierGstin: '', poDate: '2026-12-01', deliveryDestination: '', currentStatus: 'SUPERSEDED', revisionNo: 1, isCurrentValidRevision: false, supersededByPoNumber: 'PO-CI-903-R2', supersededByGsn: 'KTPL-GSN-CI-904', items: [], message: 'PO superseded.' },
    { verificationResult: 'Invalid', verified: false, gsn: '', poNumber: '', supplierName: '', supplierGstin: '', poDate: '', deliveryDestination: '', currentStatus: 'INVALID_OR_NOT_FOUND', revisionNo: 0, isCurrentValidRevision: false, items: [], message: 'Record not found or invalid.' }
  ];
  for (const st of blockedStates) {
    const html = renderFn({ loading: false, errorMsg: '', data: st });
    if (html.indexOf('public-po-verify-items-table') !== -1 || html.indexOf('Supplier GSTIN') !== -1) {
      throw new Error(`Public QR ${st.verificationResult} state leaked item table or GSTIN block`);
    }
  }
  return { ok: true, checkedStates: 4 };
}

function readPngDims_(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return null;
  if (buf.readUInt32BE(0) !== 0x89504e47) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function verifyPwaAndOfflineSecurity() {
  const manifestPath = path.join(repoRoot, 'manifest.webmanifest');
  const swPath = path.join(repoRoot, 'sw.js');
  if (!fs.existsSync(manifestPath)) throw new Error('Missing manifest.webmanifest');
  if (!fs.existsSync(swPath)) throw new Error('Missing sw.js');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!manifest.name || !manifest.short_name || manifest.start_url !== '/' || manifest.display !== 'standalone') {
    throw new Error('manifest.webmanifest missing required standalone fields');
  }
  if (!/^#[0-9a-fA-F]{6}$/.test(String(manifest.theme_color || '')) || !/^#[0-9a-fA-F]{6}$/.test(String(manifest.background_color || ''))) {
    throw new Error('manifest.webmanifest theme_color/background_color invalid');
  }
  const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
  const has192 = icons.some((ic) => ic.sizes === '192x192' && ic.type === 'image/png');
  const has512Any = icons.some((ic) => ic.sizes === '512x512' && ic.type === 'image/png' && String(ic.purpose || 'any').includes('any'));
  const has512Mask = icons.some((ic) => ic.sizes === '512x512' && ic.type === 'image/png' && String(ic.purpose || '').includes('maskable'));
  if (!has192 || !has512Any || !has512Mask) {
    throw new Error('manifest.webmanifest must declare 192x192 any, 512x512 any, and 512x512 maskable PNG icons');
  }
  for (const ic of icons) {
    const rel = String(ic.src || '').replace(/^\//, '');
    const p = path.join(repoRoot, rel);
    if (!fs.existsSync(p)) throw new Error('Missing manifest icon: ' + rel);
    const dims = readPngDims_(fs.readFileSync(p));
    const expected = parseInt(String(ic.sizes || '').split('x')[0], 10);
    if (!dims || dims.width !== expected || dims.height !== expected) {
      throw new Error(`Icon ${rel} dimensions mismatch: got ${dims ? dims.width + 'x' + dims.height : 'invalid'}`);
    }
  }
  const appleIconBuf = fs.readFileSync(path.join(repoRoot, 'icons', 'apple-touch-icon.png'));
  const appleDims = readPngDims_(appleIconBuf);
  if (!appleDims || appleDims.width !== 180 || appleDims.height !== 180) {
    throw new Error('icons/apple-touch-icon.png must be 180x180 PNG');
  }

  const swCode = fs.readFileSync(swPath, 'utf8');
  new vm.Script(swCode, { filename: 'sw.js' });
  const jsCode = fs.readFileSync(path.join(repoRoot, 'JavaScript.html'), 'utf8');
  if (/\blocalStorage\b|\bindexedDB\b/.test(swCode) || /\blocalStorage\b|\bindexedDB\b/.test(jsCode)) {
    throw new Error('Security policy violation: localStorage or indexedDB reference found in client/SW code');
  }

  // Simulate Service Worker route, cache-exclusion, and offline fail-closed guarantees
  const cacheBuckets = new Map();
  const swListeners = {};
  let skipWaitingCalled = false;
  let claimedClients = false;
  const makeResp = (body, init = {}) => {
    const hdrMap = new Map();
    Object.entries(init.headers || {}).forEach(([k, v]) => hdrMap.set(k.toLowerCase(), String(v)));
    return {
      ok: (init.status || 200) >= 200 && (init.status || 200) < 300,
      status: init.status || 200,
      statusText: init.statusText || 'OK',
      type: init.type || 'basic',
      body: String(body || ''),
      headers: { get: (k) => hdrMap.get(String(k || '').toLowerCase()) || null },
      clone() { return makeResp(this.body, { status: this.status, statusText: this.statusText, type: this.type, headers: Object.fromEntries(hdrMap.entries()) }); },
      json() { return Promise.resolve(JSON.parse(this.body)); },
      text() { return Promise.resolve(this.body); }
    };
  };
  let onlineFlag = true;
  const swSandbox = {
    URL,
    Promise,
    Date,
    Math,
    JSON,
    String,
    Array,
    Object,
    Request: function (u, opts) { this.url = u; this.method = (opts && opts.method) || 'GET'; this.mode = (opts && opts.mode) || 'cors'; },
    Response: function (b, opts) { return makeResp(b, opts); },
    caches: {
      open: (name) => {
        if (!cacheBuckets.has(name)) cacheBuckets.set(name, new Map());
        const b = cacheBuckets.get(name);
        return Promise.resolve({
          put: (k, v) => { b.set(typeof k === 'string' ? k : k.url, v); return Promise.resolve(); },
          match: (k) => Promise.resolve(b.get(typeof k === 'string' ? k : k.url) || undefined)
        });
      },
      keys: () => Promise.resolve(Array.from(cacheBuckets.keys())),
      delete: (k) => Promise.resolve(cacheBuckets.delete(k))
    },
    fetch: (req) => {
      if (!onlineFlag) return Promise.reject(new Error('Network offline'));
      const rawUrl = typeof req === 'string' ? req : req.url;
      const u = new URL(rawUrl, 'https://portal.ktpl.test');
      if (u.pathname.startsWith('/__api')) {
        return Promise.resolve(makeResp('{"ok":true,"secretData":"PO-SECRET-1"}', { status: 200, headers: { 'Cache-Control': 'no-store' } }));
      }
      if (u.searchParams.get('verify') === 'po') {
        return Promise.resolve(makeResp('<html>PO VERIFY SECRET</html>', { status: 200, headers: { 'Cache-Control': 'no-store' } }));
      }
      return Promise.resolve(makeResp('STATIC_ASSET:' + u.pathname, { status: 200, headers: { 'Cache-Control': 'no-cache' } }));
    },
    self: {
      location: { origin: 'https://portal.ktpl.test' },
      addEventListener: (ev, fn) => { swListeners[ev] = fn; },
      skipWaiting: () => { skipWaitingCalled = true; return Promise.resolve(); },
      clients: { claim: () => { claimedClients = true; return Promise.resolve(); } }
    }
  };
  vm.runInNewContext(swCode, swSandbox, { filename: 'sw.js' });

  // Run install + activate with stale cache present
  cacheBuckets.set('ktpl-shell-v0-stale', new Map([['/', makeResp('OLD')]]));
  let waitProm = Promise.resolve();
  swListeners.install({ waitUntil: (p) => { waitProm = p; } });
  return waitProm.then(() => {
    let actProm = Promise.resolve();
    swListeners.activate({ waitUntil: (p) => { actProm = p; } });
    return actProm;
  }).then(async () => {
    if (cacheBuckets.has('ktpl-shell-v0-stale')) throw new Error('Stale SW cache was not purged on activate');
    if (!claimedClients) throw new Error('SW did not claim clients on activate');
    swListeners.message({ data: { type: 'SKIP_WAITING' } });
    if (!skipWaitingCalled) throw new Error('SW SKIP_WAITING message handler failed');

    const activeCache = cacheBuckets.get('ktpl-shell-v1');
    if (!activeCache || !activeCache.has('/') || !activeCache.has('/preview.js')) {
      throw new Error('SW install did not cache static shell assets');
    }

    // Attempt sensitive fetches while online & verify zero caching
    const runFetch = (req) => new Promise((resolve) => {
      let respProm = null;
      swListeners.fetch({ request: req, respondWith: (p) => { respProm = p; } });
      if (!respProm) resolve(null);
      else respProm.then(resolve);
    });
    await runFetch({ method: 'POST', url: 'https://portal.ktpl.test/__api', mode: 'cors' });
    await runFetch({ method: 'GET', url: 'https://portal.ktpl.test/__drive/FILE-1', mode: 'cors' });
    await runFetch({ method: 'GET', url: 'https://portal.ktpl.test/?verify=po&gsn=GSN1&vt=TOK1', mode: 'navigate' });
    for (const k of activeCache.keys()) {
      if (k.includes('__api') || k.includes('__drive') || k.includes('verify=')) {
        throw new Error('Sensitive route entered SW cache: ' + k);
      }
    }

    // Go offline: API fails closed with 503 ok=false/offline=true; QR verification fails closed; static shell '/' serves offline shell
    onlineFlag = false;
    const offlineApi = await runFetch({ method: 'POST', url: 'https://portal.ktpl.test/__api', mode: 'cors' });
    const offlineApiJson = await offlineApi.json();
    if (offlineApi.status !== 503 || offlineApiJson.ok !== false || offlineApiJson.offline !== true || offlineApiJson.error.code !== 'OFFLINE') {
      throw new Error('Offline /__api must fail closed with 503 {ok:false, offline:true}');
    }
    const offlineQr = await runFetch({ method: 'GET', url: 'https://portal.ktpl.test/?verify=po&gsn=GSN1&vt=TOK1', mode: 'navigate' });
    if (offlineQr.status !== 503) throw new Error('Offline QR verify must fail closed with 503, got ' + offlineQr.status);
    const offlineShell = await runFetch({ method: 'GET', url: 'https://portal.ktpl.test/', mode: 'navigate' });
    if (offlineShell.status !== 200) throw new Error('Offline cached static shell / failed with ' + offlineShell.status);

    // Verify rendered Node shell includes manifest & no unresolved <?= tags
    const srv = require(path.join(repoRoot, 'local-preview-server.js'));
    const html = srv.buildRenderedIndexHtml();
    if (html.indexOf('/manifest.webmanifest') === -1 || html.indexOf('/icons/apple-touch-icon.png') === -1 || html.indexOf('<?=') !== -1) {
      throw new Error('buildRenderedIndexHtml missing PWA links or contains unresolved template tags');
    }

    // Verify origin security helpers inside JavaScript.html
    const innerJs = jsCode.replace(/^\s*<script>\r?\n?/, '').replace(/\r?\n?<\/script>\s*$/, '');
    const jsSandbox = {
      window: { addEventListener: () => { }, location: { protocol: 'http:', hostname: 'portal.example.com' } },
      document: { addEventListener: () => { }, getElementById: () => null, head: null, body: null, querySelectorAll: () => [] },
      navigator: { onLine: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' },
      google: { script: { run: null } },
      console, Date, Math, JSON, String, Number, Boolean, Array, Object, RegExp, Error,
      setTimeout: () => 0, clearTimeout: () => { }
    };
    jsSandbox.self = jsSandbox;
    vm.runInNewContext(innerJs, jsSandbox, { filename: 'JavaScript.html' });
    if (!jsSandbox.isSupportedPwaOrigin_({ protocol: 'https:', hostname: 'portal.ktpl.com' })) {
      throw new Error('HTTPS origin should be supported for PWA');
    }
    if (!jsSandbox.isSupportedPwaOrigin_({ protocol: 'http:', hostname: 'localhost' })) {
      throw new Error('localhost origin should be supported for local PWA testing');
    }
    if (jsSandbox.isSupportedPwaOrigin_({ protocol: 'http:', hostname: 'portal.ktpl.com' }) || !jsSandbox.isUnsupportedInsecureOrigin_({ protocol: 'http:', hostname: 'portal.ktpl.com' })) {
      throw new Error('Non-localhost HTTP origin must be rejected as insecure');
    }
    if (jsSandbox.isSupportedPwaOrigin_({ protocol: 'https:', hostname: 'n-abc-script.googleusercontent.com' })) {
      throw new Error('Apps Script iframe origin must not register relative /sw.js');
    }
    if (!jsSandbox.isIosSafariDevice_()) {
      throw new Error('iPhone userAgent detection failed');
    }

    // Verify dynamic Excess Quantity column rendering & Excel export behavior on Purchase Bills
    const normalRow = {
      billId: 'BILL-NORM-1',
      billNumber: 'INV-N-1',
      supplierName: 'Steel Co',
      billMode: 'PO_BACKED',
      category: 'STEEL_RAW_MATERIAL',
      department: 'SUPPLY_CHAIN',
      poRef: 'PO-1',
      totalAmount: 50000,
      balanceDue: 50000,
      approvalStatus: 'PURCHASE_REVIEW',
      paymentStatus: 'Unpaid',
      creditDays: 30,
      billedQty: 1000,
      billedUom: 'kg',
      excessQty: 0
    };
    const excessRow = {
      billId: 'BILL-EX-1',
      billNumber: 'INV-E-1',
      supplierName: 'Steel Co',
      billMode: 'PO_BACKED',
      category: 'STEEL_RAW_MATERIAL',
      department: 'SUPPLY_CHAIN',
      poRef: 'PO-1',
      totalAmount: 64900,
      balanceDue: 64900,
      approvalStatus: 'PURCHASE_REVIEW',
      paymentStatus: 'Unpaid',
      creditDays: 30,
      billedQty: 1100,
      billedUom: 'kg',
      excessQty: 100,
      excessUom: 'kg',
      excessQtySummary: '100 kg',
      excessAmount: 5000,
      excessQtyRemarks: 'Mill weight tolerance overrun'
    };
    const tableNoExcessHtml = jsSandbox.renderPurchaseBillsTableHtml_([normalRow], {});
    const tableWithExcessHtml = jsSandbox.renderPurchaseBillsTableHtml_([normalRow, excessRow], {});
    const matrixNoExcess = jsSandbox.buildPurchaseBillsExportMatrix_([normalRow], {});
    const matrixWithExcess = jsSandbox.buildPurchaseBillsExportMatrix_([normalRow, excessRow], {});
    if (tableNoExcessHtml.indexOf('<th>Excess Quantity</th>') !== -1 || tableNoExcessHtml.indexOf('Excess Quantity</th>') !== -1) {
      throw new Error('Excess Quantity column must remain hidden when 0 displayed rows have excess quantity');
    }
    if (tableWithExcessHtml.indexOf('Excess Quantity</th>') === -1 || tableWithExcessHtml.indexOf('100 kg') === -1) {
      throw new Error('Excess Quantity column (and 100 kg value) must render when a displayed row has excess quantity');
    }
    if (matrixNoExcess[0].indexOf('Excess Quantity') !== -1) {
      throw new Error('Excel export must hide Excess Quantity column when no exported rows have excess quantity');
    }
    if (matrixWithExcess[0].indexOf('Excess Quantity') !== matrixWithExcess[0].indexOf('Quantity') + 1) {
      throw new Error('Excel export must insert Excess Quantity right after Quantity when excess rows exist');
    }

    // Customer Payment Receipt PDF download regression check (On-Account without linked PI + PI-linked receipt)
    const savedReceiptFiles = [];
    jsSandbox.window.jspdf = {
      jsPDF: function() {
        return {
          internal: { pageSize: { getWidth: () => 595, getHeight: () => 842 } },
          addImage: () => {},
          setFont: () => {},
          setFontSize: () => {},
          setTextColor: () => {},
          setDrawColor: () => {},
          line: () => {},
          rect: () => {},
          addPage: () => {},
          splitTextToSize: (txt) => [String(txt || '')],
          text: () => {},
          save: (fn) => savedReceiptFiles.push(fn)
        };
      }
    };
    jsSandbox.showToast = () => {};
    jsSandbox.SalesProformaState.piById = {
      'PI-LINKED-1': {
        piId: 'PI-LINKED-1',
        piNumber: 'KTPL/PI/2026-27/99',
        customerName: 'M/s. Premier Tooling Ltd',
        customerAddress: 'Plot 5, Oragadam',
        customerGstin: '33AAACP1111B1Z2'
      }
    };
    jsSandbox.SalesProformaState.receiptById = {
      'RCPT-ONACC': {
        receiptId: 'RCPT-ONACC',
        receiptNumber: 'KTPL/RCPT/2026-27/10',
        trackerId: 'TRK-1',
        mouldNumber: '3384',
        customerName: 'PREMIER',
        piId: '',
        piNumber: '',
        paymentStage: 'Advance',
        receivedAmount: 123,
        receivedDate: '2026-12-23',
        paymentReference: 'utr-01111',
        remainingProjectBalanceSnapshot: 50000,
        remarks: '',
        createdBy: 'finance.ktpl@karthigeya.com'
      },
      'RCPT-PI': {
        receiptId: 'RCPT-PI',
        receiptNumber: 'KTPL/RCPT/2026-27/11',
        trackerId: 'TRK-1',
        mouldNumber: '3384',
        customerName: 'PREMIER',
        piId: 'PI-LINKED-1',
        piNumber: 'KTPL/PI/2026-27/99',
        paymentStage: 'Trial',
        receivedAmount: 300000,
        receivedDate: '2026-12-23',
        paymentReference: 'UTR-011',
        remainingProjectBalanceSnapshot: 0,
        remarks: 'Cleared against PI',
        createdBy: 'finance.ktpl@karthigeya.com'
      }
    };
    await jsSandbox.downloadCustomerReceiptPdf_('RCPT-ONACC');
    await jsSandbox.downloadCustomerReceiptPdf_('RCPT-PI');
    if (savedReceiptFiles[0] !== 'KTPL_RCPT_2026-27_10.pdf' || savedReceiptFiles[1] !== 'KTPL_RCPT_2026-27_11.pdf') {
      throw new Error('Customer Receipt PDF download failed: ' + JSON.stringify(savedReceiptFiles));
    }

    // Sales Payment & Proforma Save Changes regression check (fixes ReferenceError canManageSalesProforma + optional Tally No while Not Invoiced)
    const savedEditPayloads = [];
    const editErrors = [];
    const prevDocGetEl = jsSandbox.document.getElementById;
    const prevGoogleRun = jsSandbox.google.script.run;
    const mockEls = {
      'spi-tg-gst': { value: '18' },
      'spi-tg-inv-no': { value: '' },
      'spi-tg-inv-status': { value: 'Not Invoiced' },
      'spi-wip-stage-sel': { value: 'Design' }
    };
    jsSandbox.document.getElementById = (id) => mockEls[id] || prevDocGetEl(id);
    jsSandbox.showToast = (msg, kind) => { if (kind === 'error') editErrors.push(msg); };
    jsSandbox.closeMouldModal = () => {};
    jsSandbox.AppState.user = { authenticated: true, email: 'finance.ktpl@karthigeya.com', role: 'DEPARTMENT_HEAD', division: 'FINANCE', canManageSalesProforma: true };
    jsSandbox.SalesProformaState.editState = { trackerId: 'TRK-SAVE-1', activeSection: 'GST_SALES' };
    jsSandbox.SalesProformaState.ledgerById = {
      'TRK-SAVE-1': { trackerId: 'TRK-SAVE-1', viewStage: 'ACTIVE_WIP', gstRatePct: '', tallyInvoiceNo: '', tallyInvoiceStatus: 'Not Invoiced', wipStage: 'Design' }
    };
    jsSandbox.google = {
      script: {
        run: {
          withSuccessHandler(fn) { this._ok = fn; return this; },
          withFailureHandler(fn) { this._fail = fn; return this; },
          api_updateSalesFinanceGstAndTally(payload) {
            savedEditPayloads.push(payload);
            if (typeof this._ok === 'function') this._ok({ ok: true, data: {}, message: 'Saved' });
          }
        }
      }
    };
    jsSandbox.submitUnifiedSalesEditSave_();
    if (savedEditPayloads.length !== 1 || savedEditPayloads[0].gstRatePct !== '18') {
      throw new Error('Save Changes failed for Not Invoiced GST save: ' + JSON.stringify({ savedEditPayloads, editErrors }));
    }
    mockEls['spi-tg-inv-status'].value = 'GST Tax Invoice Issued';
    jsSandbox.SalesProformaState.editState.trackerId = 'TRK-SAVE-1';
    jsSandbox.submitUnifiedSalesEditSave_();
    if (savedEditPayloads.length !== 1 || editErrors.length !== 1) {
      throw new Error('Save Changes must block blank Tally No when GST Tax Invoice Issued: ' + JSON.stringify({ savedEditPayloads, editErrors }));
    }
    jsSandbox.document.getElementById = prevDocGetEl;
    jsSandbox.google.script.run = prevGoogleRun;

    return { ok: true, cacheName: 'ktpl-shell-v1', cachedAssets: activeCache.size, offlineFailClosed: true, insecureHttpRejected: true, excessQtyDynamicColumn: true, customerReceiptPdfDownload: savedReceiptFiles, unifiedSalesEditSaveVerified: true };
  });
}

function verifyIndexTemplateRendering() {
  const indexRaw = fs.readFileSync(path.join(repoRoot, 'Index.html'), 'utf8');
  const brandCode = fs.readFileSync(path.join(repoRoot, 'BrandAssets.gs'), 'utf8');
  const apiCode = fs.readFileSync(path.join(repoRoot, 'Api.gs'), 'utf8');
  const styles = fs.readFileSync(path.join(repoRoot, 'Stylesheet.html'), 'utf8');
  const js = fs.readFileSync(path.join(repoRoot, 'JavaScript.html'), 'utf8');

  const evaluateGasTemplate = (ctx) => {
    const context = vm.createContext(ctx);
    const out = [];
    const tokenRe = /<\?(!=|=)?([\s\S]*?)\?>/g;
    let lastIdx = 0;
    let m;
    const scriptChunks = [];
    while ((m = tokenRe.exec(indexRaw)) !== null) {
      const lit = indexRaw.slice(lastIdx, m.index);
      if (lit) scriptChunks.push('__out.push(' + JSON.stringify(lit) + ');');
      const mode = m[1];
      const expr = m[2];
      if (mode === '!=') {
        scriptChunks.push('__out.push(String((' + expr.trim().replace(/;+$/, '') + ') ?? ""));');
      } else if (mode === '=') {
        scriptChunks.push('__out.push(String((' + expr.trim().replace(/;+$/, '') + ') ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"));');
      } else {
        scriptChunks.push(expr);
      }
      lastIdx = m.index + m[0].length;
    }
    const tail = indexRaw.slice(lastIdx);
    if (tail) scriptChunks.push('__out.push(' + JSON.stringify(tail) + ');');
    context.__out = out;
    vm.runInContext(scriptChunks.join('\n'), context, { filename: 'Index.html.gas-template' });
    return out.join('');
  };

  // 1. Evaluate with real BrandAssets.gs + Api.gs helpers
  const normalCtx = {
    initialPoVerifyMode: '',
    initialPoVerifyRef: '',
    initialPoVerifyToken: '',
    initialPoVerifyRev: '',
    initialStagingMode: 'false',
    initialPoQuotationId: '',
    include: (name) => (name === 'Stylesheet' ? styles : (name === 'JavaScript' ? js : '')),
    Logger: { log: () => {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) }
  };
  const fullCtx = vm.createContext(normalCtx);
  vm.runInContext(brandCode + '\n' + apiCode, fullCtx, { filename: 'BrandAssets+Api.gs' });
  const signInUri = fullCtx.getKtplSignInBuildingDataUri();
  if (!signInUri || !signInUri.startsWith('data:image/')) {
    throw new Error('getKtplSignInBuildingDataUri() must return a valid data:image URI');
  }
  const normalHtml = evaluateGasTemplate(fullCtx);
  if (normalHtml.indexOf('id="auth-visual-photo"') === -1 || normalHtml.indexOf(signInUri.slice(0, 64)) === -1) {
    throw new Error('Sign-In page failed to render its KTPL branding image');
  }

  // 2. Evaluate cleanly even if getKtplSignInBuildingDataUri is missing AND getKtplBuildingDataUri returns ''
  const emptyCtx = {
    initialPoVerifyMode: '',
    initialPoVerifyRef: '',
    initialPoVerifyToken: '',
    initialPoVerifyRev: '',
    initialStagingMode: 'false',
    initialPoQuotationId: '',
    include: (name) => (name === 'Stylesheet' ? styles : (name === 'JavaScript' ? js : '')),
    getKtplFaviconDataUri: () => '',
    getKtplLogoDataUri: () => '',
    getKtplTeamDataUri: () => '',
    getKtplQualityTeamDataUri: () => '',
    getFinanceProcessImageDataUri: () => '',
    getKtplWatermarkDataUri: () => '',
    getKtplBuildingDataUri: () => ''
  };
  const fallbackHtml = evaluateGasTemplate(emptyCtx);
  if (fallbackHtml.indexOf('id="auth-visual-photo"') !== -1 || fallbackHtml.indexOf('id="signin-typing-form"') === -1) {
    throw new Error('Sign-In page must render cleanly without an <img> when branding image is unavailable');
  }

  return { ok: true, hasSignInImage: true, gracefulFallbackWhenMissing: true };
}

if (require.main === module) {
  const syn = checkSyntax();
  const rpcSurfaceCheck = verifyGlobalRpcSurfaceAllowlist();
  const scannerSafety = verifySecretScannerSafety();
  const qrRenderCheck = verifyPublicQrClientRendering();
  const templateCheck = verifyIndexTemplateRendering();
  const suiteSummary = runSuites();
  verifyPwaAndOfflineSecurity().then((pwaCheck) => {
    console.log('SYNTAX_CHECK_PASS', JSON.stringify(syn));
    console.log('RPC_SURFACE_CHECK_PASS', JSON.stringify(rpcSurfaceCheck));
    console.log('SECRET_SCANNER_SAFETY_PASS', JSON.stringify(scannerSafety));
    console.log('PUBLIC_QR_CLIENT_RENDER_PASS', JSON.stringify(qrRenderCheck));
    console.log('TEMPLATE_RENDER_CHECK_PASS', JSON.stringify(templateCheck));
    console.log('PWA_OFFLINE_SECURITY_PASS', JSON.stringify(pwaCheck));
    console.log('CI_SUITE_RESULTS', JSON.stringify(suiteSummary.results));
    if (!suiteSummary.ok) {
      console.error(`CI_CHECKS_FAILED: ${suiteSummary.failedCount} suite(s) failed.`);
      process.exit(1);
    }
    console.log(`CI_CHECKS_PASS: ${suiteSummary.results.length} security & RBAC suites passed.`);
  }).catch((err) => {
    console.error('PWA_OFFLINE_SECURITY_FAILED:', err && err.stack ? err.stack : err);
    process.exit(1);
  });
}

module.exports = { checkSyntax, verifyGlobalRpcSurfaceAllowlist, verifySecretScannerSafety, verifyPublicQrClientRendering, verifyIndexTemplateRendering, verifyPwaAndOfflineSecurity, runSuites };
