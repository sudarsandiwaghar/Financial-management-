'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..');

const RULES = [
  {
    id: 'PRIVATE_KEY_BLOCK',
    description: 'PEM private key header detected',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/g
  },
  {
    id: 'GOOGLE_OAUTH_CLIENT_SECRET',
    description: 'Google OAuth client secret token detected',
    regex: /\bGOCSPX-[A-Za-z0-9_-]{12,}\b/g
  },
  {
    id: 'GOOGLE_API_KEY',
    description: 'Google API key literal detected',
    regex: /\bAIza[0-9A-Za-z\-_]{35}\b/g
  },
  {
    id: 'AWS_ACCESS_KEY_ID',
    description: 'AWS access key ID detected',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g
  },
  {
    id: 'GITHUB_TOKEN',
    description: 'GitHub personal/OAuth access token detected',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b|github_pat_[A-Za-z0-9_]{20,}/g
  },
  {
    id: 'SLACK_TOKEN',
    description: 'Slack API/webhook token detected',
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b|https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/g
  },
  {
    id: 'CLASP_RC_OR_SERVICE_ACCOUNT',
    description: 'Service account private_key or clasprc refresh_token payload detected',
    regex: /"private_key"\s*:\s*"[^"]+"|"refresh_token"\s*:\s*"1\/\/[^"]+"/g
  },
  {
    id: 'JWT_BEARER_LITERAL',
    description: 'Hardcoded Bearer JWT token literal detected',
    regex: /Authorization['"]?\s*[:=]\s*['"]Bearer\s+[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}['"]/gi
  }
];

const FORBIDDEN_SECRET_FILES = [
  /^\.env($|\.)/i,
  /^\.clasprc\.json$/i,
  /^client_secret.*\.json$/i,
  /^service[-_]?account.*\.json$/i,
  /\.pem$/i,
  /\.p12$/i,
  /\.key$/i
];

function getTrackedFiles() {
  const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024
  });
  return out.split('\0').filter(Boolean);
}

function isProbablyBinary(buf) {
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function scanTextBuffer(buf, displayPath) {
  const findings = [];
  if (!buf || isProbablyBinary(buf)) return findings;
  const baseName = path.basename(displayPath);
  const text = buf.toString('utf8');
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    if (baseName === 'Tests.gs' && /MOCK_SECRET|DUMMY_SECRET|EXAMPLE_ONLY/i.test(lineText)) {
      continue;
    }
    for (const rule of RULES) {
      rule.regex.lastIndex = 0;
      if (rule.regex.test(lineText)) {
        // Record ONLY file, line, ruleId, and description — never secret contents.
        findings.push({
          file: displayPath,
          line: i + 1,
          ruleId: rule.id,
          description: rule.description
        });
      }
    }
  }
  return findings;
}

function scanRepositorySecrets() {
  const files = getTrackedFiles();
  const findings = [];

  for (const relPath of files) {
    const baseName = path.basename(relPath);
    if (FORBIDDEN_SECRET_FILES.some((re) => re.test(baseName) || re.test(relPath))) {
      findings.push({
        file: relPath,
        line: 0,
        ruleId: 'FORBIDDEN_SECRET_FILE',
        description: 'Sensitive credential/environment file is tracked in git'
      });
      continue;
    }

    const absPath = path.join(repoRoot, relPath);
    if (!fs.existsSync(absPath)) continue;
    const buf = fs.readFileSync(absPath);
    findings.push(...scanTextBuffer(buf, relPath));
  }

  return {
    scannedFileCount: files.length,
    findings
  };
}

function scanGitHistorySecrets() {
  const revOut = execFileSync('git', ['rev-list', '--all', '--date-order', '--format=%H|%cs'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024
  });
  const commits = [];
  for (const ln of revOut.split(/\r?\n/)) {
    if (!ln || ln.startsWith('commit ')) continue;
    const parts = ln.split('|');
    if (parts.length >= 2) commits.push({ sha: parts[0], shortSha: parts[0].slice(0, 7), date: parts[1] });
  }

  const blobCache = new Map();
  const seenKey = new Set();
  const findings = [];

  for (const c of commits) {
    const treeOut = execFileSync('git', ['ls-tree', '-r', '-z', c.sha], {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024
    });
    for (const entry of treeOut.split('\0').filter(Boolean)) {
      const tabIdx = entry.indexOf('\t');
      if (tabIdx === -1) continue;
      const blobSha = entry.slice(0, tabIdx).split(' ')[2];
      const filePath = entry.slice(tabIdx + 1);
      const baseName = path.basename(filePath);

      if (FORBIDDEN_SECRET_FILES.some((re) => re.test(baseName) || re.test(filePath))) {
        const fk = `FORBIDDEN_SECRET_FILE::${filePath}::0`;
        if (!seenKey.has(fk)) {
          seenKey.add(fk);
          findings.push({
            commit: c.shortSha,
            file: filePath,
            line: 0,
            ruleId: 'FORBIDDEN_SECRET_FILE',
            description: 'Sensitive credential/environment file in git history'
          });
        }
        continue;
      }

      let cached = blobCache.get(blobSha);
      if (!cached) {
        try {
          const buf = execFileSync('git', ['cat-file', 'blob', blobSha], {
            cwd: repoRoot,
            maxBuffer: 20 * 1024 * 1024
          });
          cached = scanTextBuffer(buf, filePath);
        } catch (e) {
          cached = [];
        }
        blobCache.set(blobSha, cached);
      }

      for (const m of cached) {
        const key = `${m.ruleId}::${filePath}::${m.line}`;
        if (!seenKey.has(key)) {
          seenKey.add(key);
          findings.push({
            commit: c.shortSha,
            file: filePath,
            line: m.line,
            ruleId: m.ruleId,
            description: m.description
          });
        }
      }
    }
  }

  return {
    scannedCommitsCount: commits.length,
    uniqueBlobsScanned: blobCache.size,
    findings
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const runHistory = args.indexOf('--history') !== -1;
  const res = runHistory ? scanGitHistorySecrets() : scanRepositorySecrets();
  if (res.findings.length > 0) {
    console.error(`SECRET_SCAN_FAILED: ${res.findings.length} potential secret exposure(s):`);
    for (const f of res.findings) {
      const prefix = f.commit ? `${f.commit} ` : '';
      console.error(`  - ${prefix}${f.file}:${f.line} [${f.ruleId}] ${f.description}`);
    }
    process.exit(1);
  }
  if (runHistory) {
    console.log(`SECRET_HISTORY_SCAN_PASS: Scanned ${res.scannedCommitsCount} commit(s) (${res.uniqueBlobsScanned} unique blobs); 0 exposed secrets found.`);
  } else {
    console.log(`SECRET_SCAN_PASS: Scanned ${res.scannedFileCount} tracked file(s); 0 exposed secrets found.`);
  }
}

module.exports = { scanRepositorySecrets, scanGitHistorySecrets, scanTextBuffer };
