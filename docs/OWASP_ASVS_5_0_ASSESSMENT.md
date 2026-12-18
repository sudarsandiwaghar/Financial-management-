# KTPL Financial Management Portal — OWASP ASVS 5.0 Security Assessment

> [!IMPORTANT]
> **Disclosure & Scoring Scope:** This document records a **custom, limited-scope internal engineering score (`96.75 / 100`)** over `46` selected controls from **OWASP ASVS 5.0** (prioritizing applicable Level 1 and Level 2 controls for financial/supplier workflows). It is **not** a full-site OWASP rating, official OWASP certification, or third-party penetration test attestation. Requirements marked **Not Verified** contribute `0` points and remain excluded from passing totals.

---

## 1. Architecture, Execution Model & Password Performance Constraint

- **Platform & Runtime:** Google Apps Script V8 Web App ([appsscript.json](file:///c:/Users/sudar/Documents/Management-website/appsscript.json)): `executeAs: "USER_DEPLOYING"`, Production `access: "ANYONE_ANONYMOUS"` (required solely for public read-only `?verify=po&gsn=...&vt=...` QR verification), Staging `access: "MYSELF"` (isolated project `10NrCda6SRnyQ8g4UFwVJigvEuL9IjPVFbO1farz9XUHG07nkOwrc_UGs` pushed from `.staging-push/`).
- **Password Performance Constraint (Live Staging GAS V8 Benchmark vs. OWASP 600K):**
  - Live Staging benchmark (`runStagingPbkdf2IterationBenchmark`): `100,000` PBKDF2-HMAC-SHA256 iterations measured `539 ms` median hash (`567 ms` worst) and `546 ms` valid / `565 ms` invalid verify median (`598 ms` worst). `300,000`–`600,000` iterations required `1.6–4.0 s` per operation (`~5.8–7.1 s` during login upgrade), risking synchronous Apps Script login timeouts and CPU DoS.
  - **Decision:** Keep `DEFAULT_PBKDF2_ITERATIONS = 100000` (`MAX_PBKDF2_ITERATIONS = 100000`, explicitly tracked as `TRANSITIONAL_BELOW_OWASP_600K`).
  - **Long-Term Authentication Strategy for Apps Script:**
    1. **Primary (Recommended for KTPL staff):** Google OAuth 2.0 Authorization Code + PKCE (`beginGoogleOAuthTransaction` / `authOAuthCallback` / `claimGoogleOAuthSession`) backed by Google Workspace (`ALLOWED_GOOGLE_HD`) with Workspace MFA/passkeys enforced by Google Cloud Identity. Zero password-hashing CPU cost inside GAS V8.
    2. **External Identity Bridge (Only if non-Google external vendors/auditors are later added):** Delegate password verification to Google Cloud Identity Platform (Firebase Auth / OIDC) or Cloud Run (`argon2id`) via signed OIDC ID tokens verified in GAS `verifyGoogleIdTokenCore_` instead of computing high-cost KDF loops inside GAS V8.
    3. **Legacy Safeguard:** `LEGACY_UNSALTED_SHA256` stays permanently disabled (`isLegacySha256LoginAllowed_` returns `false`), and password login carries strict bounds (`8..128` chars), per-account lockouts, and transparent `10k -> 100k` upgrades on valid sign-in.

---

## 2. Transparent Scoring Methodology

### Category Weights (`Total = 100 Points`)

| Domain ID | OWASP ASVS 5.0 Chapters Covered | Weight |
| :---: | :--- | :---: |
| **D1** | V6 — Authentication & Factor Lifecycle | `20` |
| **D2** | V7, V10 — Session Management & OAuth/OIDC | `15` |
| **D3** | V8, V2 — Authorization & Business Logic | `20` |
| **D4** | V1, V5 — Encoding, Sanitization & File Handling | `15` |
| **D5** | V3, V4 — Web Frontend & API Service | `10` |
| **D6** | V11, V14 — Cryptography & Data Protection | `10` |
| **D7** | V13, V15 — Configuration, Dependencies & CI | `5` |
| **D8** | V16 — Security Logging, Alerting & Error Handling | `5` |

### Scoring Formula

$$\text{Score} = \sum_{d \in \{D1..D8\}} \text{Weight}_d \times \frac{\text{Passed}_d}{\text{Applicable}_d}$$

- **Denominator rule:** Every applicable requirement in the domain (`Pass + Fail + Not Verified`) sits in the denominator. Both `Fail` and `Not Verified` contribute `0` points.
- **Not Applicable chapters:** `V9` (Self-Contained Tokens issued by the app — KTPL issues opaque random session tokens stored server-side under `V7` and verifies Google's OIDC ID tokens under `V10`) and `V17` (WebRTC — unused).
- **Evidence Coverage %:** `(Pass + Fail) / Total Applicable × 100%`.

---

## 3. Phase 1 Baseline Score Summary (Pre-Remediation on `14fff4a`)

| Domain | Applicable | Pass | Fail | Not Verified | Baseline Score |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **D1: Authentication (`V6`)** | 7 | 4 | 3 | 0 | `11.43 / 20.00` |
| **D2: Sessions & OAuth (`V7`, `V10`)** | 7 | 6 | 1 | 0 | `12.86 / 15.00` |
| **D3: Authorization & Logic (`V8`, `V2`)** | 7 | 4 | 3 | 0 | `11.43 / 20.00` |
| **D4: Encoding & File Uploads (`V1`, `V5`)** | 6 | 2 | 4 | 0 | `5.00 / 15.00` |
| **D5: Web Frontend & API (`V3`, `V4`)** | 5 | 4 | 0 | 1 | `8.00 / 10.00` |
| **D6: Cryptography & Data (`V11`, `V14`)** | 5 | 5 | 0 | 0 | `10.00 / 10.00` |
| **D7: Config, Dependencies & CI (`V13`, `V15`)** | 5 | 4 | 1 | 0 | `4.00 / 5.00` |
| **D8: Logging & Error Handling (`V16`)** | 4 | 0 | 3 | 1 | `0.00 / 5.00` |
| **TOTAL (Baseline Pre-Fix)** | **46** | **29** | **15** | **2** | **`62.71 / 100`** |

- **Baseline Verified Coverage:** `44 / 46` = **`95.65%`** (`2` `Not Verified` controls excluded from passes).
- **Baseline Verified-Only Pass Rate:** `29 / 44` = **`65.91%`**.

---

## 4. Requirement-by-Requirement Baseline Assessment (`46` Applicable Controls)

| ASVS 5.0 ID | Lvl | Domain | Requirement Summary | Baseline Status | Evidence (Files / Functions) | Risk & Planned Phase 2 Fix |
| :--- | :---: | :---: | :--- | :---: | :--- | :--- |
| `v5.0.0-6.2.1` | L1 | D1 | Passwords >= 8 chars | **Pass** | `Config.gs:saveUserAssignmentConfig` | Enforce min length `>= 8` on password set. |
| `v5.0.0-6.2.7` | L1 | D1 | Allow paste & password managers | **Pass** | `Index.html:356,370`, `Tests.gs:3940` | Verified no paste blocking. |
| `v5.0.0-6.2.8` | L1 | D1 | Verify password without `.trim()` mutation | **Fail** | `Auth.gs:1892,1965`, `Config.gs:1669` | Silent `.trim()` alters whitespace passphrases. **Fix:** Verify & hash exact string without trimming whitespace. |
| `v5.0.0-6.2.9` | L1 | D1 | Support >= 64 chars without truncation or DoS | **Fail** | `Auth.gs:1858`, `Config.gs:504,1668` | Unbounded password string allows pure-V8 PBKDF2 CPU DoS. **Fix:** Reject passwords `> 128` chars safely (`64..128` supported cleanly). |
| `v5.0.0-6.3.1` | L1 | D1 | Brute-force lockout & fail-closed rate limit | **Pass** | `Auth.gs:checkLoginRateLimit_`, `recordLoginFailure_` | Progressive delays + 5-attempt lockout + spray detection. |
| `v5.0.0-6.3.2` | L2 | D1 | Salted PBKDF2 hashing & legacy disablement | **Pass** | `Config.gs:hashPassword`, `Auth.gs:loginWithPassword` | `100,000` PBKDF2-SHA256 + `LEGACY_UNSALTED_SHA256` disabled (transitional below 600K documented). |
| `v5.0.0-6.4.1` | L1/L2 | D1 | Credential lifecycle, admin reset & audit | **Fail** | `Config.gs:saveUserAssignmentConfig`, `Auth.gs:1867` | Password rotation does not invalidate active sessions; malformed login email not audited. **Fix:** Bump per-user session epoch on password update & log invalid login attempts safely. |
| `v5.0.0-7.2.1` | L1 | D2 | Backend session verification per request | **Pass** | `Auth.gs:resolveCurrentUser` | Validates token format, cache record, active status & role. |
| `v5.0.0-7.2.2` | L1 | D2 | High-entropy opaque session tokens | **Pass** | `Auth.gs:issueServerSession_` | UUIDv4-backed ~154-bit opaque token in `CacheService`. |
| `v5.0.0-7.3.1` | L1 | D2 | Enforced session expiration TTL | **Pass** | `Auth.gs:15,430` (`SESSION_TTL_SECONDS = 1800`) | 30-min cache + timestamp check. |
| `v5.0.0-7.4.1` | L1 | D2 | Session invalidation on logout/status/pwd change | **Fail** | `Auth.gs:revokeSessionToken`, `Config.gs:1674` | Active sessions survive password updates until TTL expiry. **Fix:** Enforce per-user `sessionEpoch` stamp checked by `resolveCurrentUser`. |
| `v5.0.0-10.2.1` | L1/L2 | D2 | Server-side OAuth secret & PKCE S256 verifier | **Pass** | `Auth.gs:beginGoogleOAuthTransaction` | Secret + `code_verifier` never leave server. |
| `v5.0.0-10.2.2` | L1/L2 | D2 | Signed `state`, single-use `nonce`, `postMessage` bind | **Pass** | `Auth.gs:1166-1678`, `JavaScript.html:1692` | `ScriptApp.newStateToken()` + atomic nonce + claimSecret. |
| `v5.0.0-10.3.1` | L2 | D2 | OIDC ID token RS256 JWKS & claim validation | **Pass** | `Auth.gs:verifyGoogleIdTokenCore_` | Verifies RS256 signature, `iss`, `aud`, `azp`, `exp`, `hd`. |
| `v5.0.0-8.1.1` | L1 | D3 | Default-deny centralized RBAC engine | **Pass** | `Authorization.gs`, `Tests.gs:runAllAccessPolicyTests` | Explicit division/role allowlists & deny-by-default checks. |
| `v5.0.0-8.2.1` | L1 | D3 | Function-level auth on every RPC entrypoint | **Fail** | `Api.gs:890,1299`, `BomCostingWorkbook.gs:7143`, `SalesProjectTracker.gs:2083,2239`, global non-`_` `.gs` functions | **CRITICAL:** `api_getBomCostingData` trusts `syncOpts.userProfile`; unauthenticated non-`_` `.gs` globals callable via `google.script.run`; weak RBAC on `api_syncSalesProjectsToBudget`, `SalesProjectTracker` imports & Finance alert admin/COO checks. **Fix:** Strip/reject untrusted `userProfile`, privatize (`*_`) internal `.gs` helpers & enforce server checks. |
| `v5.0.0-8.2.2` | L1/L2 | D3 | Cross-tenant / object-level IDOR prevention | **Fail** | `PurchaseBills.gs:3162-3171, 7364` | **HIGH:** Purchase Desk PO auto-fill missing `po.department !== deskDept` isolation; `previewPurchaseBillImportForUser` OCRs arbitrary `attachmentFileId`. **Fix:** Enforce dept & `attachmentsFolderId`/ownership containment. |
| `v5.0.0-8.2.3` | L2 | D3 | Segregation of duties & stage boundaries | **Pass** | `PurchaseOrders.gs`, `PurchaseBills.gs`, `BomCostingWorkbook.gs` | Self-approval blocked across Finance/COO/Director; design vs rate split enforced. |
| `v5.0.0-2.2.1` | L1 | D3 | Positive server-side business input validation | **Pass** | `PurchaseOrders.gs`, `PurchaseBills.gs`, `Filters.gs` | Validates tax bounds, GSTIN, credit days, line reconciliation, pagination. |
| `v5.0.0-2.3.1` | L2 | D3 | Workflow integrity, concurrency locks & row locks | **Fail** | `SalesProjectTracker.gs:2253,2283` | `confirmSalesTrackerImportForUser` uses `waitLock` and skips `mouldCostLocked`/`termsLocked` & capability validation. **Fix:** Enforce `caps`, row lock rules, and `tryLock`. |
| `v5.0.0-2.4.1` | L1/L2 | D3 | Anti-automation & fail-closed rate limiting | **Pass** | `PurchaseOrders.gs:3430`, `Auth.gs:170,1258` | Cache + LockService rate limiting fails closed on unavailability. |
| `v5.0.0-1.2.1` | L1 | D4 | Context-aware HTML/JS escaping & `doGet` validation | **Pass** | `JavaScript.html:escapeHtml`, `Api.gs:12-30` | Zero `eval`/`insertAdjacentHTML`/inline `on*` handlers; regex-validated `doGet`. |
| `v5.0.0-1.2.4` | L1/L2 | D4 | CSV & spreadsheet formula neutralization | **Fail** | `Config.gs:872,922`, `BomCostingWorkbook.gs:9729` | `confirmBomImportForUser` writes raw `payload.fileName` to `Import_Log`. **Fix:** Wrap with `asLiteralSheetText_`. |
| `v5.0.0-1.5.1` | L1 | D4 | Safe XML/ZIP parsing (no XXE / ZIP bombs) | **Pass** | `PurchaseBills.gs:parseSafeXlsxXml_`, `parseXlsxBlobToMatrix_` | Blocks `<!DOCTYPE`/`<!ENTITY`, caps 100 ZIP entries / 2.5 MB XML. |
| `v5.0.0-5.2.1` | L1 | D4 | Pre-decode upload size limits | **Fail** | `PurchaseBills.gs:5908`, `SalesProjectTracker.gs:2067` | `uploadPurchaseAttachmentForUser` decodes base64 before size check; `extractSalesTrackerPdfTextViaDrive_` has zero limit. **Fix:** Enforce 7M base64 char + 5 MB binary limit pre-decode everywhere. |
| `v5.0.0-5.2.2` | L1/L2 | D4 | Extension, MIME pairing & magic-byte validation | **Fail** | `PurchaseBills.gs:5900,7333,7420`, `SalesProjectTracker.gs:2091,2172`, `BomCostingWorkbook.gs:9212` | Mismatched ext/MIME via `||`, no `%PDF-`/PNG/JPEG/`PK\x03\x04`/UTF-8 magic-byte validation. **Fix:** Shared strict validator matching ext + MIME + content signature. |
| `v5.0.0-5.3.1` | L1/L2 | D4 | Private Drive upload storage & temp OCR deletion | **Fail** | `PurchaseBills.gs:5943`, `SalesProjectTracker.gs:2070,2077` | `extractSalesTrackerPdfTextViaDrive_` writes PDF to Drive root without `Access.PRIVATE` and leaves trashed. **Fix:** Enforce `Access.PRIVATE` + permanent `Drive.Files.remove`/`delete` fallback. |
| `v5.0.0-3.2.1` | L1 | D5 | Safe external link handling | **Pass** | `JavaScript.html:safeExternalUrl` | Blocks `javascript:`/`data:` links, adds `noopener noreferrer`. |
| `v5.0.0-3.4.1` | L1 | D5 | Live HSTS & TLS HTTP response headers | **Not Verified** | Outer `/exec` returns `Alt-Svc: h3=":443"`, `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `Referrer-Policy: origin`, **`HSTS` absent on outer response** | Inner `*.googleusercontent.com` frame headers & HSTS behavior require live Chrome DevTools inspection; keep `Not Verified`. |
| `v5.0.0-3.4.3` | L1/L2 | D5 | CSP & framing headers (`XFrameOptionsMode`) | **Pass** | `Index.html:8`, `Api.gs:29` | Strict `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `XFrameOptionsMode.DEFAULT`. |
| `v5.0.0-3.5.1` | L2 | D5 | Cross-window `postMessage` origin validation | **Pass** | `JavaScript.html:1692`, `Auth.gs:1197` | Enforces `.googleusercontent.com` origin regex + `event.source` + `txId`. |
| `v5.0.0-4.1.1` | L1/L2 | D5 | Schema validation, allowlisted columns & bounds | **Pass** | `Api.gs`, `Filters.gs:validateColumnName` | Header allowlisting, pagination caps, JSON error structure. |
| `v5.0.0-11.2.1` | L2 | D6 | Approved cryptography (PBKDF2-SHA256, RS256) | **Pass** | `Config.gs:derivePbkdf2Sha256BytesRaw_`, `Auth.gs:verifyRs256SignatureWithJwk_` | Standards-compliant RFC 2898 & RSA verification; no ECB/weak hashes in new flows. |
| `v5.0.0-11.4.1` | L1/L2 | D6 | CSPRNG & fail-closed HMAC QR tokens | **Pass** | `PurchaseOrders.gs:allocatePoVerificationToken_` | Uses `Utilities.getUuid()` + `computeHmacSha256Signature`; fails closed if unavailable. |
| `v5.0.0-14.1.1` | L2 | D6 | Data minimization in public QR & internal APIs | **Pass** | `PurchaseOrders.gs:verifyPublicPurchaseOrderQr`, `PurchaseBills.gs`, `ProjectCosting.gs` | Anonymous QR exposes only guard receipt fields on active POs (own-dept Bill auto-fill noted separately in Section 5). |
| `v5.0.0-14.2.1` | L1 | D6 | No credentials or session tokens in URLs | **Pass** | `Api.gs:12-30`, `PurchaseOrders.gs:3533` | Public QR URL holds opaque `gsn` + `vt` only; session tokens stay out of URLs. |
| `v5.0.0-14.3.1` | L2 | D6 | Client storage cleared on logout/expiry | **Pass** | `JavaScript.html:1357,2337` | Clears `sessionStorage.automould_session_token`; no sensitive `localStorage`. |
| `v5.0.0-13.2.1` | L1/L2 | D7 | Least-privilege deployment & RPC boundary | **Fail** | `appsscript.json`, `.claspignore`, non-`_` `.gs` globals | `USER_DEPLOYING` + `ANYONE_ANONYMOUS` exposes ~220 non-`_` internal functions via `google.script.run`. **Fix:** Rename internal helpers to trailing `_` and enforce CI allowlist on global `.gs` exports. |
| `v5.0.0-13.2.2` | L2 | D7 | Staging/Production config separation & checks | **Pass** | `Config.gs:getInfrastructureSecurityStatusForUser_`, `.staging-push/.clasp.json` | Strict staging flags, audit-workbook collision checks, separate `scriptId`. |
| `v5.0.0-13.3.1` | L1 | D7 | Secrets excluded from repo, logs & client HTML | **Pass** | `.gitignore`, `.claspignore`, `scripts/scan-secrets.js` | `PropertiesService` only; full history scan `0` secrets across `75` commits. |
| `v5.0.0-13.4.1` | L1 | D7 | Automated PR CI checks & secret scanning | **Pass** | `.github/workflows/pr-security-checks.yml`, `scripts/run-ci-checks.js` | Runs tracked + history secret scan & `16` test suites on PRs to `main`. |
| `v5.0.0-15.2.1` | L1/L2 | D7 | External third-party script integrity (SRI) | **Pass** | `JavaScript.html:9805-9834` | Enforces `sha384-...` SRI hashes + origin prefix allowlist on all CDN scripts/workers. |
| `v5.0.0-16.2.1` | L1 | D8 | Structured security logging & secret scrubbing | **Fail** | `SecurityAudit.gs`, `Auth.gs:571,1867` | Missing `LOGOUT` audit event & malformed login email audit event; `getSecurityAuditLogForUser` reads only 30-item buffer. **Fix:** Emit `LOGOUT` & malformed-email `LOGIN_FAILED` events cleanly. |
| `v5.0.0-16.3.1` | L2 | D8 | Security alerting on destructive admin actions & Sheet lock | **Fail** | `SecurityAudit.gs:158-205,277-390` | Missing alert triggers for `PROJECT_DELETED`, `PURCHASE_REQUEST_DELETED`, `MOULD_EMAIL_RECIPIENTS_UPDATED`, `BOM_WORKBOOK_MIGRATED_3283`, `ALERT_HISTORY_CLEARED`; missing `LockService` in `appendSecurityEventToDedicatedSheet_`. **Fix:** Add lock + alert triggers. |
| `v5.0.0-16.3.2` | L2 | D8 | Immutable external audit sink / Cloud Logging | **Not Verified** | External GCP project Cloud Logging configuration | Apps Script logs `KTPL_SEC_AUDIT` to Stackdriver, but immutable GCP sink retention/IAM was not externally verified. |
| `v5.0.0-16.5.1` | L1 | D8 | Fail-closed generic client errors (no internal leaks) | **Fail** | `BomCostingWorkbook.gs`, `FinanceAlerts.gs`, `PurchaseOrders.gs`, `PurchaseBills.gs`, `SalesProjectTracker.gs`, `MouldCosting.gs` | Multiple handlers return raw `err.message` to browser clients. **Fix:** Log details server-side, scrub/genericize client messages. |

---

## 5. Preserved Workflow Boundaries (Requires Explicit Approval Before Any Change)

- **Own-Department Purchase Bill Auto-Fill (`PurchaseBills.gs:3083-3253`, `JavaScript.html:14930-15035`):** Cross-department Purchase Desk access to `PO` amounts is a verified BOLA defect and **is fixed** in Phase 2 (`po.department !== deskDept` -> `FORBIDDEN`). However, own-department Bill auto-fill intentionally returns `poApprovedAmount`, `suggestedBaseAmount`, and `unitRate` so a Purchase Bill creator's `#pbf-base` and line totals auto-populate per commit `741dd73` / `14fff4a`. Removing own-department pricing auto-fill would alter the active Purchase Bill UI flow and requires product sign-off first.
- **Purchase Order Workspace Tokens (`PurchaseOrders.gs:2869`):** `verificationToken` is returned to authenticated PO workspace users so client-side PO PDF generation builds the QR URL. Stripping it requires moving QR URL assembly strictly into server-side PDF/preview generation.

---

## 6. Operations: Backup / Recovery & Incident Response Checklists

### Backup & Recovery Guidance
1. **Google Spreadsheets (Main Costing, BOM Costing, Security Audit):** Maintain scheduled Drive version snapshots / weekly `.xlsx` exports via `exportBomCostingWorkbookToExcel_` restricted to `Access.PRIVATE`; verify `SECURITY_AUDIT_SPREADSHEET_ID` is distinct from `WORKBOOK_ID` (`AUDIT_WORKBOOK_COLLISION` check).
2. **Script Properties Snapshot:** Before any production change, super-admins inspect `getInfrastructureSecurityStatus` and keep encrypted offline recovery records of non-secret configuration (`WORKBOOK_ID`, `MOULD_WORKBOOK_ID`, `ALLOWED_GOOGLE_HD`, `USER_ROLE_MAP`, `USER_DIVISION_MAP`, `ADMIN_EMAILS`). Never commit exported Script Properties into Git.
3. **Cryptographic Secrets (`OAUTH_CLIENT_SECRET`, `PO_VERIFICATION_HMAC_SECRET`):** If `PO_VERIFICATION_HMAC_SECRET` must rotate, use a dual-secret or planned re-issuance window because issued printed POs embed HMAC tokens derived from `PO_VERIFICATION_HMAC_SECRET`.
4. **Drive Attachments Folder:** Verify `PURCHASE_POLICY_CONFIG.attachmentsFolderId` has inherited sharing disabled (`PRIVATE`) and Drive Trash reviewed quarterly.

### Incident Response Checklist
1. **Detect & Triage:** Inspect `api_getSecurityAlerts`, `api_getSecurityAuditLog`, and GCP Cloud Logging (`KTPL_SEC_AUDIT` filter) for `PASSWORD_SPRAY_BURST`, `ACCOUNT_LOCKED`, `TAMPERING_REJECTED`, or unexpected `USER_ASSIGNMENT_SAVED`.
2. **Contain:** Set offending account `status = 'INACTIVE'` via `api_saveUserAssignment` (immediately blocks both OAuth and password sessions on next `resolveCurrentUser_` call) and revoke active sessions / bump `sessionEpoch` on credential reset.
3. **Eradicate & Rotate:** If OAuth credentials, `.clasprc.json`, or `PO_VERIFICATION_HMAC_SECRET` are suspected exposed, rotate OAuth Client Secret in Google Cloud Console + Script Properties, force password resets for affected accounts (bumps session epoch), and verify `scan-secrets.js --history`.
4. **Verify & Recover:** Confirm clean `api_getInfrastructureSecurityStatus`, audit recent `PO_ORDERS` / `PURCHASE_BILLS` / `Security_Audit_Log` changes in the dedicated Sheets, and run `node scripts/run-ci-checks.js` before deploying remediation.


---

## 7. Phase 2–3 Post-Remediation Score & Evidence Summary

All **15** verified `Fail` items from Section 3–4 were remediated on branch `security-phase-2a-auth-hardening` and covered by regression tests (`Tests.gs:runOwaspAsvsSecurityTests` + `scripts/run-ci-checks.js:verifyGlobalRpcSurfaceAllowlist`), while keeping the `2` platform/external items honestly marked **`Not Verified`** (`0` points).

| Domain | Applicable | Post-Fix Pass | Fail | Not Verified | Target Score |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **D1: Authentication (`V6`)** | 7 | 7 | 0 | 0 | `20.00 / 20.00` |
| **D2: Sessions & OAuth (`V7`, `V10`)** | 7 | 7 | 0 | 0 | `15.00 / 15.00` |
| **D3: Authorization & Logic (`V8`, `V2`)** | 7 | 7 | 0 | 0 | `20.00 / 20.00` |
| **D4: Encoding & File Uploads (`V1`, `V5`)** | 6 | 6 | 0 | 0 | `15.00 / 15.00` |
| **D5: Web Frontend & API (`V3`, `V4`)** | 5 | 4 | 0 | 1 | `8.00 / 10.00` |
| **D6: Cryptography & Data (`V11`, `V14`)** | 5 | 5 | 0 | 0 | `10.00 / 10.00` |
| **D7: Config, Dependencies & CI (`V13`, `V15`)** | 5 | 5 | 0 | 0 | `5.00 / 5.00` |
| **D8: Logging & Error Handling (`V16`)** | 4 | 3 | 0 | 1 | `3.75 / 5.00` |
| **TOTAL (Post-Remediation)** | **46** | **44** | **0** | **2** | **`96.75 / 100`** |

- **Post-Fix Verified Coverage:** `44 / 46` = **`95.65%`** (`v5.0.0-3.4.1` HSTS/inner-frame header probe and `v5.0.0-16.3.2` external GCP Cloud Logging sink retention remain `Not Verified`).
- **Post-Fix Verified-Only Pass Rate:** `44 / 44` = **`100.00%`** across the tested `44` requirements (**`96.75 / 100` is a custom, limited-scope internal score—not a full-site OWASP rating—calculated over `46` applicable controls without counting either `Not Verified` item**).

### Remaining Residual Risks
1. **Shared Deployment Privilege (`USER_DEPLOYING` + `ANYONE_ANONYMOUS`):** Production keeps `ANYONE_ANONYMOUS` solely for public `?verify=po` QR verification until public verification is isolated into a dedicated read-only web app.
2. **Transitional PBKDF2 (`100,000` < OWASP `600,000`):** Interactive GAS V8 logins remain practical at `100,000`; Google OAuth 2.0 PKCE remains the primary authentication path.
3. **Volatile Rate-Limit Cache (`CacheService`):** Apps Script cache eviction could reset transient rate-limit windows under extreme memory pressure.
4. **Own-Department Purchase Bill Auto-Fill & Workspace PO Tokens:** Preserved deliberately per Section 5 until product sign-off.
5. **External GCP Sink (`v5.0.0-16.3.2`) & Platform Headers (`v5.0.0-3.4.1`):** Outside repository code; verify directly in GCP Cloud Logging / Chrome DevTools Network capture.

---

## 8. Branch Reconciliation, UI Check Investigation & Latest Verification Status

- **Git Base Reconciliation (`f01db97` -> `14fff4a` -> `3b16111`):**
  - `f01db97` (`Merge pull request #1`) is a direct ancestor of `14fff4a` and `3b16111` (`Integrate MSME supplier workbook with PO Section 2 and separate BOM selection`) on `origin/main`.
  - Branch `security-phase-2a-auth-hardening` was fast-forwarded cleanly onto `origin/main` (`3b16111`), conflicts in `PurchaseBills.gs` and `PurchaseOrders.gs` were resolved preserving all newer `main` MSME/PO/PB workflows, and `MsmeSupplierCatalog.gs` was audited (`0` unallowlisted `google.script.run` exports).
- **Read-Only Production `@90` Verification Snapshot (`2026-12-12 07:41–07:53 UTC`):**
  - Production deployment `@90` (`AKfycbx-Ce4gxb9OQ8Cp65esVXv335OyJjQyJUTWC9iOKVRKnqgNZtyDl_95pi-IVAgAlImcvA`, `ANYONE_ANONYMOUS`, `USER_DEPLOYING`) matches `14fff4a` (`24/24` files) and serves `?verify=po` anonymously (`HTTP 200`, `0` secret hits), **before** the post-`14fff4a` ASVS hardening in this branch (`api_getBomCostingData` allowlist, `google.script.run` `_` privatization, `USER_SESSION_EPOCH_MAP`, cross-dept PO isolation, upload magic-byte validator).
  - Live browser login/RBAC/console checks, inner iframe headers (`v5.0.0-3.4.1`), and `clasp logs` (`GCP project ID is not set`, `v5.0.0-16.3.2`) remain **`Not Verified`** due to Chrome DevTools being unreachable (`DevToolsActivePort` missing) and unlinked GCP Project ID on Apps Script.
- **UI Verification Script Failures Investigated & Resolved (Zero App Bugs Found):**
  1. `verify_pb_mould_split.js`: Caused by `14fff4a` auto-closing 100%-billed POs (`excludeFromSelectableList: kpo.status === 'CLOSED'`); updated scratch test bill `PB-UI-101` to partial `qty: 1`.
  2. `verify_po_modal_qr.js`: Updated stale scratch assertions to match `17c7090` (`Valid Format` + `PAN` + `Format check only`) and `27713f6` (`#po-bom-table-tbody` + `Blank Material (1)` multi-select BOM table).
- **Production Untouched:** Root `.clasp.json` (`1_TDE0h_eITR2mtgm09cvNRp9t7rUfHiivPekFUm7DTCy7w87KJ2gFN6S`), Production `@90`, live Sheets, and Script Properties remain untouched; Production deployment stays separate from GitHub merge.

---

## 9. Delta Gap Assessment on Latest `main` (`79006db` — Dec 17, 2026)

### Release & Environment State Inspected
- **Git `main` (`79006db`):** Includes merged security phases plus PWA mobile support (`manifest.webmanifest`, `sw.js`, `icons/*`), Business Development PO linking & Customer/Project fields (`SalesProjectTracker.gs`), Purchase Bills Excel `.xlsx` export (`JavaScript.html`), and no-login security-desk GRN creation (`PurchaseOrders.gs`, `Api.gs`, `PurchaseBills.gs`).
- **Apps Script Projects & Active Deployments:**
  - **Production (`.clasp.json`):** `scriptId` `1_TDE0h_eITR2mtgm09cvNRp9t7rUfHiivPekFUm7DTCy7w87KJ2gFN6S`; active web app deployment `AKfycbx-Ce4gxb9OQ8Cp65esVXv335OyJjQyJUTWC9iOKVRKnqgNZtyDl_95pi-IVAgAlImcvA` at `@115` (`executeAs: "USER_DEPLOYING"`, `access: "ANYONE_ANONYMOUS"`). Left completely untouched during this review.
  - **Staging (`.staging-push/.clasp.json` + `appsscript.staging.json`):** Isolated `scriptId` `10NrCda6SRnyQ8g4UFwVJigvEuL9IjPVFbO1farz9XUHG07nkOwrc_UGs`; deployment `AKfycbygkWuFr0fPjStOsItjk1DuH5bzLz3w-VoGgHX2i1nDuc_nnaz896gd4zQ_y9_8RQodbg` at `@21` (`executeAs: "USER_DEPLOYING"`, `access: "MYSELF"`).
- **Pre-Fix CI & Secret Scan Baseline on `79006db`:**
  - `node scripts/scan-secrets.js`: **Pass** (`85` tracked files, `0` secrets).
  - `node scripts/scan-secrets.js --history`: **Pass** (`102` commits, `493` unique blobs, `0` secrets).
  - `node scripts/run-ci-checks.js`: **Pass** (`21` server suites + syntax + RPC allowlist + PWA offline security + public QR rendering checks).

### Delta ASVS 5.0 Control Audit (New Surface Since Section 7 Assessment)

| ASVS 5.0 ID | Priority | Scope Audited | Baseline Status (`79006db`) | Evidence & Confirmed Finding |
| :--- | :---: | :--- | :---: | :--- |
| `v5.0.0-6.4.1` / `v5.0.0-11.4.1` | P2 | Public PO QR capability revocation & rotation (`PurchaseOrders.gs`, `Api.gs`) | **Fail** | **Confirmed Gap:** Issued PO QR links act as bearer capabilities allowing anonymous GRN submission, but no authorized API/UI exists to revoke & rotate a compromised `verificationToken` without cancelling the PO. |
| `v5.0.0-14.2.1` / `v5.0.0-3.4.3` | P3 | QR token exposure in DOM `<meta>`, URL query string & browser `Referer` (`Index.html`, `JavaScript.html`) | **Fail** | **Confirmed Gap:** `Index.html` lacks `<meta name="referrer" content="no-referrer">`; `meta[name="ktpl-verify-token"]` remains populated in DOM and `?vt=...` stays in `window.location.search` / browser history after startup reads it. |
| `v5.0.0-16.2.1` / `v5.0.0-16.3.1` | P5/P2 | Public GRN abuse, over-receipt & rate-limit security telemetry (`PurchaseOrders.gs`, `SecurityAudit.gs`) | **Fail** | **Confirmed Gap:** `submitPublicPoGrn_` logs `PUBLIC_QR_GRN_CREATED` on success, but `RATE_LIMITED`, invalid token probes, and `QTY_EXCEEDS_OUTSTANDING` tampering rejections do not emit `recordSecurityEvent_` alerts. |
| `v5.0.0-3.4.3` / `v5.0.0-15.2.1` / `v5.0.0-13.4.1` | P4/P5 | HTTP security headers (`local-preview-server.js`) & automated CDN/dependency SRI scan (`scripts/run-ci-checks.js`) | **Fail** | **Confirmed Gap:** `local-preview-server.js` sends `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Cache-Control: no-store` on APIs, but omits `Content-Security-Policy` & `Permissions-Policy`; CI does not run an explicit automated dependency/SRI integrity pass over all external URLs. |
| `v5.0.0-6.3.1` / `v5.0.0-7.2.1` | P1 | Auth, sessions, MFA stance, lockout & `sessionStorage` vs `localStorage` | **Pass** | `Auth.gs` uses `CacheService` 30-min TTL + `sessionEpoch` + per-account lockouts; `JavaScript.html`/`sw.js` use zero `localStorage`/`indexedDB`; Google Workspace MFA supported via OAuth 2.0 PKCE without risky custom MFA. |
| `v5.0.0-2.3.1` | P2 | No-login GRN confirm gate, idempotency, ScriptLock & PO billing preservation | **Pass** | GET routes read-only; submit requires `confirmSubmission: true`, valid `idempotencyKey`, `ScriptLock`, remaining-qty checks, and keeps PO `ISSUED` for pending Finance billing; `CANCELLED`/`REJECTED`/`SUPERSEDED`/`FULLY_RECEIVED`/stale revisions block GRNs. |
| `v5.0.0-5.2.1` / `v5.0.0-5.2.2` / `v5.0.0-5.3.1` | P3 | GRN & tracker file uploads & formula injection (`Config.gs`, `PurchaseOrders.gs`, `PurchaseBills.gs`, `JavaScript.html`) | **Pass** | `validateUploadedFileContent_` validates size pre-decode (`<= 5 MB`), extension/MIME match, and `%PDF-`/PNG/JPEG/ZIP signatures; GRN Drive files enforce `PRIVATE`/`NONE`; XLSX/CSV/Sheet writers call `sanitizeSpreadsheetCell_` / `sanitizePbExcelText_` / `sanitizeSalesTrackerExportCell`. |
| `v5.0.0-8.2.1` / `v5.0.0-14.1.1` | P1/P2/P3 | Business Development PO linking, Customer PO separation & GRN attachment download RBAC | **Pass** | BD PO choices exclude pricing/payment terms (`SalesProjectTracker.gs:getSalesTrackerPoChoicesForUser_`); Employee milestone edits remain strictly field-allowlisted; `getPurchaseAttachmentForUser_` enforces authenticated Finance/PO/dept checks on `entityType: 'GRN'`. |
| `v5.0.0-14.3.1` | P1/P3 | PWA Service Worker static shell cache boundaries (`sw.js`, `manifest.webmanifest`) | **Pass** | `sw.js` caches only `STATIC_SHELL_ALLOWLIST`, blocks `/__api`, `/__drive/`, `/__workbook/`, `?verify=`, `?vt=`, `Set-Cookie`, `private`/`no-store`, and fails closed offline (`503`). |
| `v5.0.0-3.4.1` / `v5.0.0-16.3.2` / Script ACL | P4/P5 | Production live HSTS/inner-iframe headers, GCP Cloud Logging sink IAM & Drive/Script collaborator list | **Not Verified** | Outer Apps Script frame headers, external GCP Cloud Logging sink retention, Drive folder ACLs, and Google Workspace Admin MFA/collaborator membership require interactive cloud console / Chrome DevTools verification outside Git. |

*Note:* The `4` delta **Fail** findings above are targeted on branch `security/asvs-5-qr-grn-hardening`, followed by CI and isolated Staging verification before updating Section 10 with post-remediation results.

---

## 10. Post-Remediation Status on Branch `security/asvs-5-qr-grn-hardening`

### Confirmed Fixes Implemented
1. **QR Capability Revocation & Token Rotation (`PurchaseOrders.gs`, `Api.gs`, `JavaScript.html`):** Added `rotatePoVerificationTokenForUser_` (`api_rotatePoVerificationToken`) restricted to Finance, Purchase PO editors, and Super Admins under `ScriptLock` with mandatory audit reason (`REASON_REQUIRED`), immediately invalidating prior printed QR URLs (`Invalid` on verify and GRN submit), logging `PO_QR_TOKEN_ROTATED` in approval history + `KTPL_SEC_AUDIT`, and preserving existing GSNs and prior GRNs. Exposed the **Revoke & Rotate QR Token** action inside `openPoDetailModal`.
2. **QR Token Referrer, DOM & URL History Scrubbing (`Index.html`, `JavaScript.html`):** Added `<meta name="referrer" content="no-referrer">` to `Index.html`. Fixed `initPortalStartup_()` execution order (moved bootstrap trigger to end of `JavaScript.html` so `PurchaseOrdersState` / `PublicPoVerifyState` exist before startup parses QR links), cleared `<meta name="ktpl-verify-token">` `content` in the DOM once captured in memory, and scrubbed `vt=` from `window.location.search` via `history.replaceState` on direct hosts.
3. **Public QR / GRN Security Telemetry (`PurchaseOrders.gs`, `Tests.gs`):** Added sanitized `recordSecurityEvent_` emissions (`emitPublicQrSecurityEvent_`) for `PUBLIC_QR_RATE_LIMITED`, `PUBLIC_QR_GRN_RATE_LIMITED`, `RATE_LIMIT_UNAVAILABLE`, `PUBLIC_QR_TOKEN_REJECTED`, `PUBLIC_QR_GRN_TOKEN_REJECTED`, `PUBLIC_QR_GRN_OVER_RECEIPT_BLOCKED`, and `PUBLIC_QR_GRN_ATTACHMENT_REJECTED` without logging tokens, passwords, or commercial figures.
4. **Preview HTTP Headers & Dependency/SRI CI Check (`local-preview-server.js`, `scripts/run-ci-checks.js`):** Added HTTP `Content-Security-Policy` (`frame-ancestors 'self'; object-src 'none'`) and `Permissions-Policy` headers in `local-preview-server.js`, and added `verifyExternalDependenciesAndSri()` in `scripts/run-ci-checks.js` validating HTTPS-only URLs, `<meta name="referrer" content="no-referrer">`, zero `npm` dependency footprint (`package.json` absent), and `sha384-` SRI pins across all external CDN libraries.
5. **Operational & Recovery Documentation ([SECURITY_REVIEW_AND_MIGRATION_PLAN.md](file:///c:/Users/sudar/Documents/Management-website/docs/SECURITY_REVIEW_AND_MIGRATION_PLAN.md)):** Documented Workspace MFA stance (vs custom MFA), anonymous QR bearer-capability non-attribution policy, Sheet/Drive/Script Properties backup & quarterly Staging restore test plan, incident response checklist, and `clasp deploy` rollback procedure.

### Staging & Live Environment Verification Blockers (`Not Verified`)
- **Code Synced to Isolated Staging Only:** Pushed `26` files to isolated Staging (`10NrCda6SRnyQ8g4UFwVJigvEuL9IjPVFbO1farz9XUHG07nkOwrc_UGs`) and deployed `@22` (`AKfycbygkWuFr0fPjStOsItjk1DuH5bzLz3w-VoGgHX2i1nDuc_nnaz896gd4zQ_y9_8RQodbg`, `access: "MYSELF"` preserved).
- **Live Browser & Staging IDE Execution Blocked:** Attempting to connect to Chrome DevTools failed (`DevToolsActivePort` missing at `C:\Users\sudar\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`, `ENOENT`), so live Chrome headless mobile/PWA execution (`verify_pwa_mobile.js`), live Staging IDE test functions (`inspectOrCleanQrHardeningTestStagingRows`, `runStagingLiveVerificationSuite`), live Staging `@22` browser header inspection (`v5.0.0-3.4.1`), and external GCP Cloud Logging sink verification (`v5.0.0-16.3.2`) remain **`Not Verified`**.
- **Scope & Score Note:** Across the `10` Section 9 delta control groups on `main` (`79006db`), `9` pass automated Node/VM checks (`4` remediated + `5` already passing) and `1` external/live platform group (`v5.0.0-3.4.1` / `v5.0.0-16.3.2` / Script & Drive ACLs) stays **`Not Verified`**. Combined with Section 7's `46`-control baseline (`44 Pass`, `2 Not Verified`), **`53 / 56` (`94.64%`)** applicable selected controls pass in automated verification and **`3` external/cloud controls (`5.36%`) remain `Not Verified`** and are **excluded** from passing counts. This is a custom internal engineering checklist metric, not an official OWASP score or certification.

### Required Manual Steps Before Any Production Release
1. Review and merge branch `security/asvs-5-qr-grn-hardening` into `main` only after PR checks pass.
2. On a workstation with Chrome remote debugging enabled (`chrome://inspect/#remote-debugging`), run live Staging `@22` checks: `inspectOrCleanQrHardeningTestStagingRows({ applyDelete: false })`, `runStagingLiveVerificationSuite`, a synthetic issued-PO QR scan + rotation test in Staging, and a follow-up dry run confirming `0` leftover synthetic rows.
3. Verify Google Drive collaborator ACLs (`PRIVATE` on attachments folder & workbooks), Script editor collaborators, and Workspace 2-Step Verification enforcement in Google Admin Console.
4. Only after user approval, push `main` and update Production (`1_TDE0h_eITR2mtgm09cvNRp9t7rUfHiivPekFUm7DTCy7w87KJ2gFN6S`) cleanly with `clasp deploy` (keeping `@115` / known-good version number recorded for instant rollback).

---

## 11. Phase 4 Deep ASVS Audit & In-Scope Hardening (Current Branch — No MFA / No New GCP Project)

Following an independent three-stream ASVS 5.0 L1/L2 source audit across authentication, RBAC/IDOR, public PO QR/GRN, backend concurrency, error sanitization, local HTTP preview, and frontend XSS/CSP surfaces, the following **Apps Script-compatible** high-priority gaps were fixed locally on `security/asvs-5-qr-grn-hardening` (preserving all business workflows, public QR/GRN flows, and role boundaries):

### Remediated Gaps
1. **Login Brute-Force TOCTOU & Enumeration Oracles (`Auth.gs`, `Config.gs`):**
   - Added atomic pre-KDF login reservation (`reserveLoginAttempt_`) under `ScriptLock` before PBKDF2 execution so parallel requests cannot race past `AUTH_RATE_LIMIT_MAX_ATTEMPTS`.
   - Added constant-work dummy PBKDF2 equalization on unknown/legacy-format emails inside `loginWithPassword_`, gated `PASSWORD_RESET_REQUIRED` so wrong guesses on legacy accounts return uniform `INVALID_CREDENTIALS`, and rate-limited malformed-email audit emissions in `CacheService`.
   - Restricted `validateClientParentOrigin_` strictly to `-script.googleusercontent.com`, added global cap (`OAUTH_TX_MAX_GLOBAL = 60`) alongside per-origin isolation in `checkAndRecordOAuthTxRateLimit_`, failed closed when `LockService` is unavailable, and surfaced masked post-signature actor identities on OAuth rejections.
2. **Audit Lock Integrity, Workbook Collision Guard & Log Scrubbing (`SecurityAudit.gs`, `Authorization.gs`):**
   - Eliminated premature outer `ScriptLock` release when `recordSecurityEvent_` executes inside `withConfigScriptLock_`, `withOAuthTxLock_`, `withPurchaseBillScriptLock_`, `withMouldScriptLock_`, or `withProjectCostingLock_` (`withSecurityAuditScriptLock_`).
   - Serialized `SECURITY_AUDIT_FEED`, `SECURITY_ALERT_FEED`, and `sec_probe_cnt` updates; added `PASSWORD_RESET_BY_ADMIN` to high-severity alert triggers; enforced `AUDIT_WORKBOOK_COLLISION` fail-closed inside `getSecurityAuditSpreadsheetId_()`; scrubbed raw UUID+8 bearer tokens and `GOCSPX-` literals in `scrubSecurityString_` and logs in `Authorization.gs`.
3. **RPC Entrypoint & RBAC Hardening (`Api.gs`, `Tests.gs`, `Config.gs`):**
   - Removed caller-controlled `options.serverAuthorized === true` bypass from public `runAllAccessPolicyTests(options)` (`api_runAccessTests` calls internal `runAllAccessPolicyTestsInternal_()` after `enforceSuperAdmin_`).
   - Allowlisted `include(filename)` (`['Stylesheet', 'JavaScript']`), switched `api_previewBomImport` / `api_confirmBomImport` / `api_saveBomTechnicalItem` / `api_saveBomActualPrice` / `api_exportBomCsv` to `enforceAuth_`, added `emitRbacDeniedEvent_` across alert/mould denial paths, audited `api_clearSimulatedAlertsRecord` & `api_runAccessTests`, barred `isStrictPurchaseOnlyScope_` users from full mould budget visibility (`canViewFullMouldAmount_`), and validated emails before deleting user assignments cleanly.
4. **Confidential BOM Rate Disclosure, OCR Crash/BOLA, Overview Cache Scope & Locking (`PurchaseBills.gs`, `Reports.gs`):**
   - Redacted BOM `unitRate`, `extendedCost`, and `poLatestUnitPrice` (`null`, `ratesRedacted: true`) in `getPurchaseBillAutoFillAmountsForUser_` for callers lacking Finance/Rate-Editor authority.
   - Removed undeclared `isStageReviewer` `ReferenceError` and unscoped `!registeredMeta.departmentScope` OCR bypass in `previewPurchaseBillImportForUser_`; tightened scoped Purchase Desk GRN invoice downloads (`!isPlantWideGrnPoEditor` fails closed when PO department is absent or mismatched); verified attachment ownership in `recordPurchaseBillPaymentForUser_`; added re-entrant `withPurchaseBillScriptLock_` across nested `savePurchaseBillForUser_` / `reverseOrCorrectPurchaseBillForUser_` / `confirmPurchaseBillImportForUser_` / policy & audit writes; hardened OCR temporary Docs (`Access.PRIVATE` + `setTrashed` fallback).
   - Added `isStrictPurchaseOnlyScope_` and `canAccessMouldCosting_` to `Reports.gs:getOverviewDashboard_` `ovScopeKey` so cached dashboard data never crosses strict-purchase boundaries.
5. **Public PO QR Revision Guard, Atomic GRN Rollback, Error Scrubbing & CSV Hygiene (`PurchaseOrders.gs`, `BomCostingWorkbook.gs`, `SalesProjectTracker.gs`):**
   - Enforced explicit `?rev=` matching when `curRev > 0` (`verifyPublicPurchaseOrderQr_` and `resolveValidatedPublicPoForGrn_`), blocking stripped-`?rev=` bypasses against amended POs while preserving `verificationToken` stability across normal revisions and immediate revocation via `api_rotatePoVerificationToken`.
   - Validated GRN line entries/counts (`<= 200`) before uploading attachments in `submitPublicPoGrn_`, and added complete rollback (`PURCHASE_GRN_COUNTER`, `deleteGrnSheetRowById_`, `unregisterPurchaseAttachmentMeta_`) on PO persistence failure.
   - Scrubbed raw `err.message` / Drive HTTP error strings in `BomCostingWorkbook.gs` and `PurchaseOrders.gs` (`ASVS 16.5.1`), added missing `catch` blocks + `Access.PRIVATE` exports + `ScriptLock` around `exportBomCostingWorkbookToExcel_` & `syncApprovedMilestonesFromWorkbookForUser_`, updated `escapePoCsvCell_` to `/^[\s]*[=+\-@\t\r]/`, and wrapped `seed3283BomIntoSheet_` log cells with `asLiteralSheetText_`.
6. **Local Preview HTTP IDOR, SW Cache & Client Escaping (`local-preview-server.js`, `sw.js`, `JavaScript.html`, `scripts/run-ci-checks.js`):**
   - Closed the `GET /__drive/` authenticated cross-role IDOR by enforcing attachment ownership/department/role RBAC (`authorizePreviewDriveFileDownload_`); removed URL `?token=` acceptance on `/__drive/` and `/__workbook/`; wrapped `new URL` and `decodeURIComponent` cleanly; added 8 MB body cap and clean `400`/`413` responses on `POST /__api`; suppressed plaintext seeded credential dumps in stdout.
   - Restricted `sw.js` static-shell runtime caching strictly to `urlObj.search === ''`; extended `JavaScript.html` `vt=` scrubbing to URL hash and escaped modal numeric/data-URI attributes cleanly; added `runPhase4SecurityHardeningTests` + `verifyLocalPreviewHttpSecurity` in `scripts/run-ci-checks.js`.

### Architectural Boundaries Still Excluded / Remaining `Not Verified`
- **No MFA / No New GCP Project Implemented:** Custom TOTP MFA stays inactive (`mfaActive: false`) per documented architectural stop condition (`GCP project ID is not set` in Staging, no Secret Manager, no HTTP client IP headers in Apps Script).
- **Platform Controls Still `Not Verified`:** Live Apps Script inner-frame CSP/HSTS headers (`v5.0.0-3.4.1`), external GCP Cloud Logging sink IAM/retention (`v5.0.0-16.3.2`), Google Workspace Admin 2SV/collaborator lists, and live Chrome/mobile execution against deployed Staging remain **`Not Verified`** outside local Node VM / HTTP simulation and are excluded from any internal score claims.
- **Residual Accepted Platform Risk:** Apps Script still uses `'unsafe-inline'` in `Index.html`, `sessionStorage` in client RPC state, and volatile `CacheService` rate-limit buckets until externalized behind Cloud Run/Identity Platform.

### Manual Staging Verification Needed Before Future Approval
1. Push only reviewed tracked files to isolated Staging (`10NrCda6SRnyQ8g4UFwVJigvEuL9IjPVFbO1farz9XUHG07nkOwrc_UGs`) when authorized, keeping Production untouched.
2. Run existing Stage-safe IDE checks (`inspectOrCleanQrHardeningTestStagingRows`, `runStagingLiveVerificationSuite`) and confirm zero leftover synthetic rows.
3. Manually test in Staging browser with Chrome DevTools: (a) password login with right/wrong credentials, (b) PO amendment (`Rev 0` vs `Rev 1` QR scan with stripped `?rev=`), (c) anonymous GRN submission + attachment retrieval by Finance vs cross-department user, and (d) `SERVICE_UNAVAILABLE` / audit event logging in `KTPL_SEC_AUDIT`.
