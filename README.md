# Automotive Mould Manufacturing Reporting Portal
**Enterprise Role-Based Reporting Portal for Four-Wheeler Vehicle Mould Supply**  
*Built with Google Apps Script (Server) & Modern Responsive HTML5 / CSS3 / JavaScript (Client)*

---

## 1. Project Overview & Manufacturing Context

This application is an enterprise-grade, browser-based **Role-Based Manufacturing Reporting Website** custom-tailored for an **Automotive Mould Supplier** manufacturing precision tools and moulds for four-wheeler vehicles (OEMs).

The portal connects directly to a verified Google Sheets workbook in Google Drive (the single source of truth, 56 sheets across 11 manufacturing plant divisions). It provides executive and divisional dashboards, real-time KPI aggregations, domain-specific tooling performance tracking, and granular sheet inspection with client-side search, multi-column sorting, and pagination.

```
                    Browser (HTML / CSS / JavaScript)
                                    │
                                    │ google.script.run (async RPC)
                                    ▼
                    Google Apps Script Cloud Backend (V8)
      ┌─────────────────────────────────────────────────────────────┐
      │  Api.gs              ── Routes & doGet() entry point        │
      │  Auth.gs             ── Fail-closed Google OAuth identity   │
      │  Authorization.gs    ── Server-side RBAC & sheet validator  │
      │  Reports.gs          ── Automotive Mould KPI Aggregations   │
      │  Filters.gs          ── Secure query engine (page, sort)    │
      │  WorkbookRepository  ── Read-only Google Sheets data layer  │
      │  Tests.gs            ── Automated policy verification       │
      └─────────────────────────────────────────────────────────────┘
                                    │
                                    │ SpreadsheetApp.openById(WORKBOOK_ID)
                                    ▼
            Google Drive: Automotive Mould Workbook (56 Sheets)
```

---

## 2. Clean Project File Structure

| File | Type | Purpose |
| :--- | :--- | :--- |
| `appsscript.json` | Manifest | Declares Apps Script runtime (V8), time zone (`Asia/Kolkata`), web app mode, and full OAuth scope (`https://www.googleapis.com/auth/spreadsheets`). |
| `Config.gs` | Configuration | Defines the 11 division keys, prefixes (`PM_`, `QAQC_`, etc.), 4 roles, and helper functions. Includes `setupInitialScriptProperties()` for one-click setup. |
| `Auth.gs` | Identity Gate | Resolves user identity via `Session.getActiveUser().getEmail()`. **Fails closed** if Google does not return an email. **Never falls back to effective user** to prevent privilege escalation. |
| `Authorization.gs` | Access Control | Gatekeeper for every endpoint. Enforces role and division boundaries on the server before returning data. |
| `WorkbookRepository.gs` | Data Layer | Read-only connection to Google Sheets. Reads headers, data rows, handles dates safely, strips blanks, and computes summary statistics. |
| `Filters.gs` | Query Engine | Validates and applies search keywords, exact-match filters, date ranges, column sorting, and pagination (max 500 rows). |
| `Reports.gs` | Metrics Aggregator | Generates executive overview statistics and per-division metric cards. |
| `Api.gs` | Router | Serves `Index.html` via `doGet()` and exposes all `api_*` functions to `google.script.run`. |
| `Tests.gs` | Audit Suite | 22 automated test assertions covering all 4 roles and 11 divisions, plus `verifyLiveWorkbookConnection()`. |
| `Index.html` | Client Layout | CoreStrat enterprise UI/UX layout with hero banner, orbital KPI visual, proof counter band, division capability cards, and data table. |
| `Stylesheet.html` | Design System | Enterprise Navy, Red, and White design tokens, typography, glassmorphism, responsive navigation, and animations. |
| `JavaScript.html` | Controller | SPA client controller managing views, sorting, debounced search, pagination, and policy audit modal. |
| `.clasp.json` | Clasp Config | Tracks project and manages automated cloud deployments. |
| `.claspignore` | Ignore Rules | Ensures only source code files are deployed to Google Apps Script. |

---

## 3. Supported Roles & Access Matrix

| Role | Role Key | Permitted Division Scope |
| :--- | :--- | :--- |
| **Board of Directors / Owner** | `BOARD` | Full access to all 11 plant divisions. |
| **CEO / Managing Director** | `CEO` | Full access to all 11 plant divisions. |
| **COO / Plant Head / General Manager** | `COO` | Full access to all divisions by default; optionally restricted via `COO_RESTRICTED_DIVISIONS`. |
| **Department Director / Head** | `DEPARTMENT_HEAD` | Access **ONLY** to the single division mapped to their email address in `USER_DIVISION_MAP`. |

### 3.1 In-App Budget Alert Simulation Authorization Policy
- **Simulation Control Location**: Controls (**"Run Alert Simulation"** and **"Reset Simulation"**) are rendered **strictly on the Finance Dashboard**. No other division dashboard displays simulation controls.
- **Authorized Execution & Reset**:
  - **Finance Department Head** (`<finance-head@example.com>`): Permitted to run and reset budget alert simulations.
  - **CEO / Managing Director** (`<ceo@example.com>`): Permitted under executive plant-wide oversight to run and reset simulations when viewing the Finance dashboard.
- **Strict Server-Side Boundary**:
  - All **10 non-Finance Department Heads** (`PRODUCTION`, `QAQC`, `MAINTENANCE`, `SUPPLY_CHAIN`, `RND`, `HSE`, `HR`, `LOGISTICS`, `SALES`, `IT`) are **strictly blocked** server-side (`FORBIDDEN`) from executing (`api_runFinanceUtilizationCheck`) or resetting (`api_clearSimulatedAlertsRecord`) simulations.
  - Division users are strictly isolated to reading alerts for their own assigned division (`ACCESS_DENIED` on cross-division reads).
- **Threshold Ordering & Deduplication**:
  - Evaluated in ascending order: `20% -> 40% -> 60% -> 80% -> 90% -> 95%`.
  - Deduplication prevents duplicate alerts for the same order reference, threshold, and budget period.
- **95% Financial Stop**: Server-side guard strictly halts further financial actions on any order with >= 95% utilization.

---

## 4. The 11 Manufacturing Divisions & Sheet Prefixes

Every sheet in the workbook belongs to a specific division identified by its sheet name prefix:

| Division Key | Sheet Prefix | Manufacturing Division Name | Sample Sheets |
| :--- | :--- | :--- | :--- |
| `PRODUCTION` | `PM_` | Production / Manufacturing | `PM_1_Production Plan`, `PM_2_Daily Output` |
| `QAQC` | `QAQC_` | Quality Assurance and Quality Control (QA/QC) | `QAQC_1_Incoming Inspectio`, `QAQC_2_In-Process Inspect` |
| `MAINTENANCE` | `ME_` | Maintenance and Engineering | `ME_1_Preventive Mainten`, `ME_2_Breakdown Log` |
| `SUPPLY_CHAIN` | `SCPS_` | Supply Chain, Procurement and Stores | `SCPS_1_Purchase Requisiti`, `SCPS_4_Inventory Stock` |
| `RND` | `RDPD_` | Research and Development / Product Design | `RDPD_1_R&D Projects`, `RDPD_2_Prototype Testing` |
| `HSE` | `HSE_` | Health, Safety and Environment (HSE) | `HSE_1_Safety Inspections`, `HSE_2_Incident Register` |
| `FINANCE` | `FA_` | Finance and Accounts | `FA_1_Department Budget`, `FA_4_Costing Register` |
| `HR` | `HRA_` | Human Resources and Administration | `HRA_1_Employee Master`, `HRA_2_Attendance Registe` |
| `LOGISTICS` | `LDD_` | Logistics, Dispatch and Distribution | `LDD_1_Dispatch Register`, `LDD_2_Shipment Tracking` |
| `SALES` | `SMCR_` | Sales, Marketing and Customer Relations | `SMCR_1_Sales Orders`, `SMCR_3_Sales Pipeline` |
| `IT` | `ITA_` | Information Technology and Automation | `ITA_1_IT Asset Register`, `ITA_2_IT Support Tickets` |

---

## 5. Automotive Four-Wheeler Mould Operations Tracking

The portal is custom-tailored for four-wheeler vehicle mould suppliers, tracking key metrics strictly derived from actual workbook sheets:

### A. Operational Tracking Areas & Source Workbook Fields
1. **Mould / Tool Identification, Model/Program, Customer:**
   - Tracked in `PM_1_Production Plan` (`Plan_ID`, `Product`, `Line`, `Supervisor`), `PM_2_Daily Output` (`Product`, `Line`), `QAQC_2_In-Process Inspect` (`Product`, `Batch_ID`), `QAQC_3_Final Inspection` (`Product`, `Batch_ID`), `LDD_1_Dispatch Register` (`Product`, `Customer_ID`, `Sales_Order_ID`), and `SMCR_1_Sales Orders` (`Order_ID`, `Customer_ID`, `Product`).
2. **Production Progress, Planned vs. Actual Output, Delivery Milestones:**
   - Tracked in `PM_1_Production Plan` (`Planned_Units`, `Actual_Units`, `Status` -> 94% achievement) and `PM_2_Daily Output` (`Units_Produced`, `Target_Units`, `Reject_Units` -> 3.2% daily rejection).
3. **Quality Inspections, Defects, Rework, Non-Conformances:**
   - Tracked in `QAQC_1_Incoming Inspectio` (`Accepted_Units`, `Rejected_Units` -> 97% raw material pass rate), `QAQC_2_In-Process Inspect` (`Checks_Performed`, `Defects_Found`), `QAQC_3_Final Inspection` (`Units_Inspected`, `Units_Passed`, `Units_Failed`, `Disposition` -> 98% tryout pass rate), and `QAQC_4_Nonconformance Reg` (`NCR_ID`, `Issue_Category`, `Severity`, `Corrective_Action`, `Status`).
4. **Mould Maintenance, Breakdowns, Downtime:**
   - Tracked in `ME_1_Preventive Mainten` (`Machine_ID`, `Machine_Type`, `Scheduled_Date`, `Completed_Date`, `Status`), `ME_2_Breakdown Log` (`Breakdown_ID`, `Machine_ID`, `Failure_Mode`, `Repair_Minutes`, `Root_Cause` -> 14 breakdown incidents, 67.5 hrs downtime), and `PM_5_Production Downtim` (`Downtime_Minutes`, `Reason`).
5. **Material Procurement, Inventory, Supplier Status:**
   - Tracked in `SCPS_2_Supplier Register` (`Supplier_Name`, `Category`, `Quality_Score`, `Lead_Time_Days`, `Active_Status` -> 15 active tooling suppliers), `SCPS_3_Purchase Orders` (`PO_ID`, `Item_Code`, `Quantity`, `Unit_Price_INR`, `PO_Status`), and `SCPS_4_Inventory Stock` (`Item_Code`, `Description`, `Opening_Stock`, `Closing_Stock` -> 18 active stock items).
6. **Dispatch & Delivery Status:**
   - Tracked in `LDD_1_Dispatch Register` (`Dispatch_ID`, `Dispatch_Date`, `Customer_ID`, `Product`, `Quantity`, `Transporter`, `Dispatch_Status` -> 3,750 mould units dispatched) and `LDD_2_Shipment Tracking` (`Carrier`, `Tracking_Number`, `ETA_Date`, `Delivery_Status` -> 12 active shipments).
7. **Costs and Budget Utilization by Department or Project:**
   - Tracked in `FA_1_Department Budget` (`Department`, `Budget_INR`, `Actual_Spend_INR`, `Variance_INR` -> ₹1.5 Cr spend, 93% budget utilization) and `FA_4_Costing Register` (`Cost_ID`, `Product`, `Material_Cost_INR`, `Labour_Cost_INR`, `Overhead_INR`, `Total_Cost_INR`, `Selling_Price_INR`, `Margin_Pct` -> 29% average gross mould margin).

### B. Identified Missing Data Fields (Explicitly Omitted from Metrics)
Per the governance policy, no fields or records were invented. The following 3 metrics are omitted until corresponding columns are added to your workbook:
1. **Tool Cavity Shot Life & Wear Counter**:
   - *Omitted Metric:* Real-time cycle shot counter vs. rated tool warranty life.
   - *Missing Columns:* `Current_Shot_Count` and `Rated_Life_Shots` in `ME_` / `PM_`.
2. **Tooling Tryout Milestones (T0 / T1 / T2 Trial Dates)**:
   - *Omitted Metric:* Off-tool trial progression timestamps (T0 initial shot, T1 dimensional corrections, T2 pilot production approval).
   - *Missing Columns:* Dedicated trial milestone date columns in `PM_1` / `QAQC_3`.
3. **Vehicle Program / OEM Platform Code**:
   - *Omitted Metric:* Aggregation by automotive vehicle program (e.g., EV Platform, SUV Model Code).
   - *Missing Columns:* The workbook lists individual component names in `Product`, but lacks a separate `Vehicle_Platform` or `OEM_Program_Code` column in `SMCR_1` / `PM_1`.

---

## 6. Live Setup & Configuration

### Connected Live Workbook
- **Google Sheets URL:** `https://docs.google.com/spreadsheets/d/<WORKBOOK_ID>/edit`
- **Spreadsheet ID:** `<WORKBOOK_ID>`

### Script Properties
| Property Key | Value | Description |
| :--- | :--- | :--- |
| `WORKBOOK_ID` | `<WORKBOOK_ID>` | Converted Google Sheets workbook ID (set in Apps Script Properties, never committed). |
| `USER_ROLE_MAP` | `{"<ceo@example.com>":"CEO"}` | JSON mapping user emails to role keys. |
| `USER_DIVISION_MAP` | `{"<prod-head@example.com>":"PRODUCTION"}` | JSON mapping Dept Head emails to their single assigned division. |
| `COO_RESTRICTED_DIVISIONS` | `FINANCE,HR` | *(Optional)* Comma-separated division keys restricted for COO. |
| `ADMIN_EMAILS` | `<admin@example.com>` | Administrator email address. |
| `USER_PASSWORD_MAP` | `<JSON stored only in Script Properties>` | Optional salted PBKDF2 credential hashes (`DEFAULT_PBKDF2_ITERATIONS = 10000`, transitional until staged benchmark; Google OAuth PKCE recommended). |
| `OAUTH_CLIENT_ID` | `<GOOGLE_OAUTH_CLIENT_ID>` | Required for OAuth 2.0 PKCE / JWKS ID token audience validation. |
| `OAUTH_CLIENT_SECRET` | `<GOOGLE_OAUTH_CLIENT_SECRET>` | Required server-side secret for Apps Script `/usercallback` code exchange (Script Properties only). |
| `ALLOWED_GOOGLE_HD` | `<karthigeya.com>` | *(Optional)* Restricts Google Sign-In to Workspace `hd` domains unless also allowlisted in `ALLOWED_GOOGLE_EMAILS`. Leave unset if authorized users sign in with Gmail accounts. |
| `ALLOWED_GOOGLE_EMAILS` | `<user@gmail.com,...>` | *(Optional)* Explicit allowlist permitting authorized personal Gmail accounts alongside or without Workspace `hd`. |

### Explicit Setup & Legacy Password Migration Plan
1. **Bootstrap:** Call `setupInitialScriptProperties(bootstrapConfig)` with explicit `adminEmails`, `workbookId`, `roleMap`, and `oauthClientId` (no hardcoded default admins, roles, or passwords exist in source).
2. **Legacy SHA-256 Retirement:** Unsalted SHA-256 password hashes are strictly rejected (`PASSWORD_RESET_REQUIRED`). Run `inspectStoredPasswordFormats()` / `migrateDefaultUserAssignments()` in Apps Script to list accounts needing migration, then either direct users to **Sign in with Google** (OAuth 2.0 PKCE) or rotate passwords via `saveUserAssignmentConfig(email, division, role, status, newPassword)`.

---

## 6. Verification and Audit

### A. Run Role & Boundary Audit (`Tests.gs`)
1. Select `runAllAccessPolicyTests` from the dropdown and click **Run**.
2. All **22 test assertions pass** within Google's cloud runtime.
3. You can also click **🧪 Audit RBAC** in the website header to view live results in the browser.

### B. Verify Live Workbook Connection
1. Select `verifyLiveWorkbookConnection` from the dropdown and click **Run**.
2. Confirms that `SpreadsheetApp.openById()` successfully opens the live spreadsheet and validates all 56 sheets.

---

## 7. Web App Deployment & Access Guide

### A. Web App URLs & Deployment Settings
- **Primary Web App URL:** `https://script.google.com/macros/s/<PRIMARY_DEPLOYMENT_ID>/exec`
  - **Script ID:** `<PRIMARY_SCRIPT_ID>` (stored locally in `.clasp.json`, never in docs)
  - **Deployment ID:** `<PRIMARY_DEPLOYMENT_ID>`
- **Execution Mode & Access Policy:** Review `appsscript.json` (`executeAs` and `access`) in Google Apps Script deployment settings so live deployments do not expose anonymous public endpoints unintentionally.

### B. Required One-Time Authorization (Google Apps Script Security Requirement)
If you see *"You need access"* or *"Script error"* when opening a deployment URL, the authorized script owner (`<script-owner@example.com>`) must authorize project scopes once in the online editor:

1. Open the Apps Script Editor:
   `https://script.google.com/d/<SCRIPT_ID>/edit`
2. At the top toolbar, select `verifyLiveWorkbookConnection` (or `setupInitialScriptProperties`) from the function dropdown.
3. Click **Run**.
4. When Google displays the **"Authorization required"** dialog:
   - Click **Review permissions**.
   - Select your authorized Google account (`<script-owner@example.com>`).
   - Click **Advanced** (at the bottom-left of the warning popup).
   - Click **Go to Management-website (unsafe)**.
   - Click **Allow**.
5. Once authorized, the execution log will print:
   `Live workbook connection verified! Found 56 sheets.`
6. Return to your web app URL and refresh — the portal will open immediately!

### C. Local UI Preview
To preview the interface locally, install Node.js and run this from the project folder:

```powershell
node local-preview-server.js
```

Open `http://127.0.0.1:4173` in your browser. The preview server renders the Apps Script HTML templates and serves the embedded styles, scripts, and brand images without installing dependencies. It is UI-only: sign-in, Google Sheets access, and server-backed features require the deployed Google Apps Script app.
