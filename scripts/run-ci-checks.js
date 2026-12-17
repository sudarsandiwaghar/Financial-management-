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
    'runEmployeeMilestoneReadOnlyTests', 'runBusinessDevelopmentPoLinkTests',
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
    const renderedHtml = fs.readFileSync(path.join(repoRoot, 'Index.html'), 'utf8')
      .replace("<?!= include('Stylesheet'); ?>", () => `<style>\n${cssHtml}\n</style>`)
      .replace("<?!= include('JavaScript'); ?>", () => `<script>\n${jsHtml}\n</script>`)
      .replace('<?!= getKtplLogoDataUri(); ?>', () => gas.getKtplLogoDataUri())
      .split('<?!= getKtplFaviconDataUri(); ?>').join(gas.getKtplFaviconDataUri())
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
      ['runPhase3Module4BillIntegrationTests', () => gas.runPhase3Module4BillIntegrationTests({ isIsolatedSandbox: true })],
      ['runPurchaseOrderEndToEndTests', () => gas.runPurchaseOrderEndToEndTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runAutoSyncAndCachingTests', () => gas.runAutoSyncAndCachingTests({ isIsolatedSandbox: true })],
      ['runQrHardeningAndPasswordMigrationTests', () => gas.runQrHardeningAndPasswordMigrationTests({ isIsolatedSandbox: true })],
      ['runOwaspAsvsSecurityTests', () => gas.runOwaspAsvsSecurityTests({ isIsolatedSandbox: true })],
      ['runEmployeeMilestoneReadOnlyTests', () => gas.runEmployeeMilestoneReadOnlyTests({ isIsolatedSandbox: true, renderedHtml })],
      ['runBusinessDevelopmentPoLinkTests', () => gas.runBusinessDevelopmentPoLinkTests({ isIsolatedSandbox: true, renderedHtml })]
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
    try { if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb); } catch (e) {}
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
    window: { addEventListener: function() {}, location: { search: '' } },
    document: { addEventListener: function() {}, getElementById: function() { return null; } },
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
    setTimeout: function() { return 0; },
    clearTimeout: function() {}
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

if (require.main === module) {
  const syn = checkSyntax();
  const rpcSurfaceCheck = verifyGlobalRpcSurfaceAllowlist();
  const scannerSafety = verifySecretScannerSafety();
  const qrRenderCheck = verifyPublicQrClientRendering();
  const suiteSummary = runSuites();
  console.log('SYNTAX_CHECK_PASS', JSON.stringify(syn));
  console.log('RPC_SURFACE_CHECK_PASS', JSON.stringify(rpcSurfaceCheck));
  console.log('SECRET_SCANNER_SAFETY_PASS', JSON.stringify(scannerSafety));
  console.log('PUBLIC_QR_CLIENT_RENDER_PASS', JSON.stringify(qrRenderCheck));
  console.log('CI_SUITE_RESULTS', JSON.stringify(suiteSummary.results));
  if (!suiteSummary.ok) {
    console.error(`CI_CHECKS_FAILED: ${suiteSummary.failedCount} suite(s) failed.`);
    process.exit(1);
  }
  console.log(`CI_CHECKS_PASS: ${suiteSummary.results.length} security & RBAC suites passed.`);
}

module.exports = { checkSyntax, verifyGlobalRpcSurfaceAllowlist, verifySecretScannerSafety, verifyPublicQrClientRendering, runSuites };
