/**
 * ============================================================================
 * PurchaseSampleFixtures.gs — Isolated Demo Fixtures for 7 Sample PDF Bundles
 * ============================================================================
 *
 * Strictly non-production sample records derived from the 7 scanned PDF bundles.
 * NEVER auto-written into live Purchase_Bills, Purchase_Requests, or ledger sheets.
 * Opening the Purchase Bills workspace reads this fixture read-only (plus any
 * Finance review notes stored separately in PURCHASE_DEMO_OVERRIDES).
 */

var PURCHASE_SAMPLE_DEMO_BUNDLES = {
  banner: 'DEMO / NOT POSTED / PENDING REVIEW — Sample PDFs Isolated from Live Finance Ledger',
  requests: [
    {
      prId: 'DEMO-PR-492',
      isDemoRecord: true,
      demoLabel: 'DEMO / NOT POSTED / PENDING REVIEW',
      prNumberDisplay: '#492',
      department: '',
      departmentConfirmed: false,
      departmentOcrCandidate: 'NPD',
      requesterEmail: 'npd.requester@demo.local',
      requesterName: 'Shopfloor / NPD (Handwritten — Unconfirmed)',
      category: 'CONSUMABLES',
      itemTitle: 'Hydraulic Products Bundle (7 Product Lines — PR #492)',
      specification: 'Hydraulic hex nipple, hose lengths, and hydraulic male tee joints (7 line items from scan)',
      quantity: 7,
      uom: 'Lines',
      estimatedUnitPrice: 0,
      estimatedTotal: 0,
      currency: 'INR',
      reason: 'Hydraulic fittings & hose replacement (handwritten "NPD" dept & "verbal order")',
      neededByDate: '',
      supplier: 'JK Hydro Products',
      projectId: '',
      mouldNo: '',
      bomStableKey: '',
      status: 'Bill Received',
      linkedPoRef: '',
      poStatusNote: 'No formal PO shown ("verbal order")',
      poCommittedAmount: 0,
      linkedBillIds: ['DEMO-BILL-05'],
      billedAmountTotal: 8546,
      paidAmountTotal: 0,
      settlementStatus: 'UNSETTLED',
      reviewStatus: 'DEPARTMENT_CONFIRMATION_NEEDED',
      sourceFileName: 'products (hydro).pdf',
      sourcePageCount: 3,
      sourcePageRefs: 'Pages 1–3',
      uncertainFields: [
        {
          fieldKey: 'department',
          fieldLabel: 'Requesting Department',
          extractedValue: 'NPD (handwritten)',
          conflictingValue: 'No exact plant code ("RND" vs "PRODUCTION")',
          pageRef: 'products (hydro).pdf P1',
          note: 'Handwritten department looks like "NPD"; require Finance confirmation before assigning department.',
          reviewed: false
        },
        {
          fieldKey: 'line_estimates',
          fieldLabel: 'Per-line PR Estimated Prices',
          extractedValue: 'Blank / Scanned',
          conflictingValue: 'Invoice total Rs.8,546 across 7 lines',
          pageRef: 'products (hydro).pdf P1–P3',
          note: 'Per-line pricing not assumed from invoice total; confirm individual PR estimates if needed.',
          reviewed: false
        }
      ],
      lines: [
        { lineNo: 1, description: 'Hydraulic Hex Nipple (Line 1 — OCR review)', qty: null, uom: 'Nos', unitRate: null, ocrUncertain: true },
        { lineNo: 2, description: 'Hydraulic Hose Length (Line 2 — OCR review)', qty: null, uom: 'Mtr/Len', unitRate: null, ocrUncertain: true },
        { lineNo: 3, description: 'Hydraulic Hose Length (Line 3 — OCR review)', qty: null, uom: 'Mtr/Len', unitRate: null, ocrUncertain: true },
        { lineNo: 4, description: 'Hydraulic Male Tee Joint (Line 4 — OCR review)', qty: null, uom: 'Nos', unitRate: null, ocrUncertain: true },
        { lineNo: 5, description: 'Hydraulic Male Tee Joint (Line 5 — OCR review)', qty: null, uom: 'Nos', unitRate: null, ocrUncertain: true },
        { lineNo: 6, description: 'Hydraulic Fitting / Connector (Line 6 — OCR review)', qty: null, uom: 'Nos', unitRate: null, ocrUncertain: true },
        { lineNo: 7, description: 'Hydraulic Fitting / Hose Accessory (Line 7 — OCR review)', qty: null, uom: 'Nos', unitRate: null, ocrUncertain: true }
      ],
      supportingDocs: [
        { docId: 'DOC-PR492-1', docType: 'PURCHASE_REQUEST', title: 'Scanned Purchase Request #492', docRefNo: 'PR #492', docDate: '2026-11-19', sourceFileName: 'products (hydro).pdf', pageRefs: 'Page 1' }
      ],
      createdBy: 'OCR Bundle Fixture',
      createdAt: '2026-11-19T00:00:00Z'
    }
  ],
  poSources: [
    {
      poRef: 'KTPL/PUR/657/26-27',
      altPoRef: 'KTPL/657/26-27',
      sourceType: 'DEMO_PDF_PO',
      supplier: 'PCK Buderus (India) Special Steels Pvt Ltd.',
      department: 'PRODUCTION',
      poAmount: 58824,
      poQtyDisplay: '206.4 kg (before tax)',
      description: 'Alloy Steel Bars — PO shows 206.4 kg / Rs.58,824 before tax',
      isDemoRecord: true
    },
    {
      poRef: 'KTPL/PUR/599/26-27',
      sourceType: 'DEMO_PDF_PO',
      supplier: 'Imosys Engineering Company Pvt Ltd.',
      department: 'PRODUCTION',
      poAmount: 700000,
      paymentTermLabel: '120 days from invoice receipt',
      description: 'Mould 3262 (Rs.5,90,000) + Mould 3281 (Rs.1,10,000) before tax',
      poLines: [
        { poLineRef: 'LINE-1', mouldNo: '3262', description: 'Mould Base — Mould 3262', amountBeforeTax: 590000, status: 'BILLED_IN_DEMO' },
        { poLineRef: 'LINE-2', mouldNo: '3281', description: 'Mould Base — Mould 3281', amountBeforeTax: 110000, status: 'OPEN_UNBILLED' }
      ],
      isDemoRecord: true
    },
    {
      poRef: 'KTPL/PUR/544/26-27',
      sourceType: 'DEMO_PDF_PO',
      supplier: 'Fluid Power Hydraulic Systems.',
      department: 'PRODUCTION',
      mouldNo: '3219',
      poAmount: 40000,
      paymentTermLabel: '60 days from invoice receipt',
      description: 'Two telescopic cylinders (bore 80 mm, Mould 3219)',
      isDemoRecord: true
    }
  ],
  bills: [
    {
      billId: 'DEMO-BILL-01',
      isDemoRecord: true,
      demoLabel: 'DEMO / NOT POSTED / PENDING REVIEW',
      billMode: 'PO_BACKED',
      category: 'STEEL_RAW_MATERIAL',
      department: 'PRODUCTION',
      supplierName: 'PCK Buderus (India) Special Steels Pvt Ltd.',
      poRef: 'KTPL/PUR/657/26-27',
      poAltRef: 'KTPL/657/26-27',
      poSourceType: 'DEMO_PDF_PO',
      poApprovedAmount: 58824,
      prId: '',
      prStatusNote: 'PR_NOT_LINKED_CONFIRMATION_NEEDED',
      poStatusNote: 'PO qty/amount conflict with Invoice & Internal Voucher (requires variance review)',
      projectId: '',
      mouldNo: '',
      bomStableKey: '',
      billNumber: 'PCK-657-DEMO',
      billDate: '',
      dueDate: '',
      paymentTermLabel: 'Pending PO variance & scan date confirmation',
      paymentMethod: 'STANDARD',
      settlementMode: 'STANDARD',
      settlementStatus: 'UNSETTLED',
      currency: 'INR',
      baseAmount: 64980,
      taxAmount: 11696,
      cgstAmount: 0,
      sgstAmount: 0,
      reverseChargeTaxAmount: 0,
      totalAmount: 76676,
      paidAmount: 0,
      balanceDue: 76676,
      approvalStatus: 'Document Review',
      paymentOnlyStatus: 'Unpaid',
      paymentStatus: 'Unpaid',
      recordState: 'DEMO_PENDING_REVIEW',
      reviewStatus: 'PO_VARIANCE_REVIEW',
      varianceApproved: false,
      varianceAmount: 6156,
      varianceReason: 'Invoice taxable value Rs.64,980 (228 kg) vs PO before-tax Rs.58,824 (206.4 kg) vs Voucher narrative 288 kg — DO NOT auto-reconcile.',
      sourceFileName: 'steel and raw material.pdf',
      sourcePageCount: 6,
      sourcePageRefs: 'Pages 1–6',
      uncertainFields: [
        {
          fieldKey: 'qty_mismatch',
          fieldLabel: 'Steel Weight / Quantity Discrepancy',
          extractedValue: 'Invoice: 228 kg x Rs.285/kg = Rs.64,980',
          conflictingValue: 'PO KTPL/PUR/657/26-27: 206.4 kg (Rs.58,824) | Internal Voucher narrative: 288 kg',
          pageRef: 'steel and raw material.pdf P1–P6',
          note: 'Source documents disagree (228 kg vs 206.4 kg vs 288 kg). Preserved unadjusted as PO_VARIANCE_REVIEW.',
          reviewed: false
        }
      ],
      lines: [
        { lineId: 'DL-01-1', lineNo: 1, description: 'Alloy Steel Bars (Invoice 228 kg x Rs.285/kg; PO shows 206.4 kg; Voucher says 288 kg)', qty: 228, uom: 'kg', unitRate: 285, taxableAmount: 64980, gstAmount: 11696, lineTotal: 76676, poRef: 'KTPL/PUR/657/26-27', ocrUncertain: true, reviewNote: 'PO_VARIANCE_REVIEW: 228 vs 206.4 vs 288 kg' }
      ],
      supportingDocs: [
        { docId: 'DD-01-1', docType: 'SUPPLIER_INVOICE', title: 'Supplier Tax Invoice (Alloy Steel Bars)', sourceFileName: 'steel and raw material.pdf', pageRefs: 'Pages 1–2' },
        { docId: 'DD-01-2', docType: 'PURCHASE_ORDER', title: 'PO KTPL/PUR/657/26-27 (KTPL/657/26-27 — 206.4 kg / Rs.58,824)', docRefNo: 'KTPL/PUR/657/26-27', sourceFileName: 'steel and raw material.pdf', pageRefs: 'Pages 3–4' },
        { docId: 'DD-01-3', docType: 'INTERNAL_VOUCHER', title: 'Internal Purchase / Journal Voucher (mentions 288 kg)', sourceFileName: 'steel and raw material.pdf', pageRefs: 'Page 5' },
        { docId: 'DD-01-4', docType: 'DELIVERY_CHALLAN', title: 'Duplicate Invoice / E-Way / Challan Support', sourceFileName: 'steel and raw material.pdf', pageRefs: 'Page 6' }
      ],
      notes: 'DEMO SAMPLE — Quantities do not agree across Invoice (228 kg), PO (206.4 kg), and Voucher (288 kg). Preserved without auto-adjustment.'
    },
    {
      billId: 'DEMO-BILL-02',
      isDemoRecord: true,
      demoLabel: 'DEMO / NOT POSTED / PENDING REVIEW',
      billMode: 'PO_BACKED',
      category: 'MOULD_PURCHASE',
      department: 'PRODUCTION',
      supplierName: 'Imosys Engineering Company Pvt Ltd.',
      poRef: 'KTPL/PUR/599/26-27',
      poSourceType: 'DEMO_PDF_PO',
      poApprovedAmount: 700000,
      prId: '',
      prStatusNote: 'PR_NOT_LINKED_CONFIRMATION_NEEDED',
      poStatusNote: 'Partial PO billing: Mould 3262 billed (Rs.5,90,000); Mould 3281 remains open (Rs.1,10,000)',
      projectId: '',
      mouldNo: '3262',
      bomStableKey: '',
      billNumber: 'IMOSYS-599-DEMO',
      billDate: '',
      dueDate: '',
      paymentTermLabel: '120 days from invoice receipt',
      paymentMethod: 'STANDARD',
      settlementMode: 'STANDARD',
      settlementStatus: 'UNSETTLED',
      currency: 'INR',
      baseAmount: 590000,
      taxAmount: 106200,
      cgstAmount: 53100,
      sgstAmount: 53100,
      reverseChargeTaxAmount: 0,
      totalAmount: 696200,
      paidAmount: 0,
      balanceDue: 696200,
      approvalStatus: 'Document Review',
      paymentOnlyStatus: 'Unpaid',
      paymentStatus: 'Unpaid',
      recordState: 'DEMO_PENDING_REVIEW',
      reviewStatus: 'OCR_REVIEW_REQUIRED',
      sourceFileName: 'mould base.pdf',
      sourcePageCount: 5,
      sourcePageRefs: 'Pages 1–5',
      poLines: [
        { poLineRef: 'LINE-1', mouldNo: '3262', description: 'Mould 3262', poAmountBeforeTax: 590000, status: 'BILLED_THIS_INVOICE' },
        { poLineRef: 'LINE-2', mouldNo: '3281', description: 'Mould 3281', poAmountBeforeTax: 110000, status: 'OPEN_REMAINING' }
      ],
      uncertainFields: [
        {
          fieldKey: 'invoice_qty',
          fieldLabel: 'Invoice Line Quantity (Mould 3262)',
          extractedValue: 'Ambiguous OCR quantity',
          conflictingValue: 'Value evidences Rs.5,90,000 + 18% GST = Rs.6,96,200',
          pageRef: 'mould base.pdf P1–P2',
          note: 'Ambiguous invoice quantity marked for Finance review; Mould 3281 (Rs.1,10,000) left open on PO.',
          reviewed: false
        }
      ],
      lines: [
        { lineId: 'DL-02-1', lineNo: 1, description: 'Mould Base for Mould 3262 (Quantity ambiguous in OCR)', qty: null, uom: 'Set', unitRate: 590000, taxableAmount: 590000, gstAmount: 106200, lineTotal: 696200, poRef: 'KTPL/PUR/599/26-27', poLineRef: 'LINE-1', mouldNo: '3262', ocrUncertain: true, reviewNote: 'Quantity ambiguous; Mould 3281 stays OPEN' }
      ],
      supportingDocs: [
        { docId: 'DD-02-1', docType: 'SUPPLIER_INVOICE', title: 'Imosys Invoice (Mould 3262 — Rs.6,96,200 incl. 18% GST)', sourceFileName: 'mould base.pdf', pageRefs: 'Pages 1–2' },
        { docId: 'DD-02-2', docType: 'PURCHASE_ORDER', title: 'PO KTPL/PUR/599/26-27 (3262 Rs.5,90,000 + 3281 Rs.1,10,000 = Rs.7,00,000; 120d terms)', docRefNo: 'KTPL/PUR/599/26-27', sourceFileName: 'mould base.pdf', pageRefs: 'Pages 3–4' },
        { docId: 'DD-02-3', docType: 'INTERNAL_VOUCHER', title: 'Supporting Voucher / Challan Copy', sourceFileName: 'mould base.pdf', pageRefs: 'Page 5' }
      ],
      notes: 'DEMO SAMPLE — Partial PO billing: only Mould 3262 linked; Mould 3281 (Rs.1,10,000 before tax) remains open on PO KTPL/PUR/599/26-27.'
    },
    {
      billId: 'DEMO-BILL-03',
      isDemoRecord: true,
      demoLabel: 'DEMO / NOT POSTED / PENDING REVIEW',
      billMode: 'PO_BACKED',
      category: 'COMPONENT_SERVICE',
      department: 'PRODUCTION',
      supplierName: 'Fluid Power Hydraulic Systems.',
      poRef: 'KTPL/PUR/544/26-27',
      poSourceType: 'DEMO_PDF_PO',
      poApprovedAmount: 40000,
      prId: '',
      prStatusNote: 'PR_NOT_LINKED_CONFIRMATION_NEEDED',
      poStatusNote: 'Matched to PO KTPL/PUR/544/26-27 (60 days from invoice receipt)',
      projectId: '',
      mouldNo: '3219',
      bomStableKey: '',
      billNumber: '254',
      billDate: '',
      dueDate: '',
      paymentTermLabel: '60 days from invoice receipt',
      paymentMethod: 'STANDARD',
      settlementMode: 'STANDARD',
      settlementStatus: 'UNSETTLED',
      currency: 'INR',
      baseAmount: 40000,
      taxAmount: 7200,
      cgstAmount: 3600,
      sgstAmount: 3600,
      reverseChargeTaxAmount: 0,
      totalAmount: 47200,
      paidAmount: 0,
      balanceDue: 47200,
      approvalStatus: 'Document Review',
      paymentOnlyStatus: 'Unpaid',
      paymentStatus: 'Unpaid',
      recordState: 'DEMO_PENDING_REVIEW',
      reviewStatus: 'OCR_REVIEW_REQUIRED',
      sourceFileName: 'supplier.pdf',
      sourcePageCount: 4,
      sourcePageRefs: 'Pages 1–4',
      uncertainFields: [
        {
          fieldKey: 'invoice_receipt_date',
          fieldLabel: 'Invoice Date / Receipt Date',
          extractedValue: 'Requires scan check',
          conflictingValue: 'Payment term: 60 days from invoice receipt',
          pageRef: 'supplier.pdf P1',
          note: 'Confirm invoice receipt date to lock exact 60-day due date.',
          reviewed: false
        }
      ],
      lines: [
        { lineId: 'DL-03-1', lineNo: 1, description: 'Telescopic Cylinders, Bore 80 mm (Mould 3219)', qty: 2, uom: 'Nos', unitRate: 20000, taxableAmount: 40000, gstAmount: 7200, lineTotal: 47200, poRef: 'KTPL/PUR/544/26-27', mouldNo: '3219', ocrUncertain: false }
      ],
      supportingDocs: [
        { docId: 'DD-03-1', docType: 'SUPPLIER_INVOICE', title: 'Invoice #254 (Fluid Power Hydraulic Systems)', docRefNo: '254', sourceFileName: 'supplier.pdf', pageRefs: 'Pages 1–2' },
        { docId: 'DD-03-2', docType: 'PURCHASE_ORDER', title: 'PO KTPL/PUR/544/26-27 (60 days terms)', docRefNo: 'KTPL/PUR/544/26-27', sourceFileName: 'supplier.pdf', pageRefs: 'Pages 3–4' }
      ],
      notes: 'DEMO SAMPLE — Telescopic cylinder supplier (Mould 3219), 60 days from invoice receipt.'
    },
    {
      billId: 'DEMO-BILL-04',
      isDemoRecord: true,
      demoLabel: 'DEMO / NOT POSTED / PENDING REVIEW',
      billMode: 'NON_PO',
      category: 'IT_EQUIPMENT',
      department: 'IT',
      supplierName: 'M M Computronics.',
      poRef: '',
      poApprovedAmount: 0,
      prId: '',
      prStatusNote: 'PR_NOT_LINKED_CONFIRMATION_NEEDED',
      poStatusNote: 'PO / PR not supplied in PDF bundle — pending confirmation (no PR fabricated)',
      nonPoReason: 'IT peripherals, SSD, and toner invoice without attached PO/PR form (pending confirmation)',
      projectId: '',
      mouldNo: '',
      bomStableKey: '',
      billNumber: 'MCM/26-27/12504',
      billDate: '2026-11-04',
      dueDate: '',
      paymentTermLabel: 'Pending confirmation',
      paymentMethod: 'STANDARD',
      settlementMode: 'STANDARD',
      settlementStatus: 'UNSETTLED',
      currency: 'INR',
      baseAmount: 13950,
      taxAmount: 0,
      cgstAmount: 0,
      sgstAmount: 0,
      reverseChargeTaxAmount: 0,
      totalAmount: 13950,
      paidAmount: 0,
      balanceDue: 13950,
      approvalStatus: 'Document Review',
      paymentOnlyStatus: 'Unpaid',
      paymentStatus: 'Unpaid',
      recordState: 'DEMO_PENDING_REVIEW',
      reviewStatus: 'PR_LINK_CONFIRMATION_NEEDED',
      sourceFileName: 'it.pdf',
      sourcePageCount: 2,
      sourcePageRefs: 'Pages 1–2',
      uncertainFields: [
        {
          fieldKey: 'line_ocr_tax_split',
          fieldLabel: 'IT Line Details & Taxable / Tax Split',
          extractedValue: 'SSD, computer peripherals, toner | Total Rs.13,950',
          conflictingValue: 'OCR uncertain on individual line quantities/rates & GST split',
          pageRef: 'it.pdf P1',
          note: 'Confirm line-by-line taxable/GST split and link to approved IT PR/PO if raised separately.',
          reviewed: false
        }
      ],
      lines: [
        { lineId: 'DL-04-1', lineNo: 1, description: 'SSD Drive (OCR uncertain qty/rate)', qty: null, uom: 'Nos', unitRate: null, ocrUncertain: true, reviewNote: 'Verify unit rate/tax from scan' },
        { lineId: 'DL-04-2', lineNo: 2, description: 'Computer Peripherals (OCR uncertain qty/rate)', qty: null, uom: 'Nos', unitRate: null, ocrUncertain: true },
        { lineId: 'DL-04-3', lineNo: 3, description: 'Printer Toner (OCR uncertain qty/rate)', qty: null, uom: 'Nos', unitRate: null, ocrUncertain: true }
      ],
      supportingDocs: [
        { docId: 'DD-04-1', docType: 'SUPPLIER_INVOICE', title: 'M M Computronics Invoice MCM/26-27/12504', docRefNo: 'MCM/26-27/12504', docDate: '2026-11-04', sourceFileName: 'it.pdf', pageRefs: 'Page 1' },
        { docId: 'DD-04-2', docType: 'INTERNAL_VOUCHER', title: 'Internal Journal Voucher (Supporting doc — not a second bill)', docDate: '2026-11-07', sourceFileName: 'it.pdf', pageRefs: 'Page 2' }
      ],
      notes: 'DEMO SAMPLE — Internal journal voucher (7-Nov-2026) kept as supporting document under single invoice MCM/26-27/12504 (4-Nov-2026).'
    },
    {
      billId: 'DEMO-BILL-05',
      isDemoRecord: true,
      demoLabel: 'DEMO / NOT POSTED / PENDING REVIEW',
      billMode: 'NON_PO',
      category: 'CONSUMABLES',
      department: '',
      departmentOcrCandidate: 'NPD',
      supplierName: 'JK Hydro Products.',
      poRef: '',
      poApprovedAmount: 0,
      prId: 'DEMO-PR-492',
      prStatusNote: 'LINKED:PR #492 (2026-11-19)',
      poStatusNote: 'No formal PO shown ("verbal order")',
      nonPoReason: 'PR #492 hydraulic consumables ("verbal order" on invoice; department "NPD" unconfirmed)',
      projectId: '',
      mouldNo: '',
      bomStableKey: '',
      billNumber: 'JK-3224/26-27',
      billDate: '2026-11-19',
      dueDate: '',
      paymentTermLabel: 'Pending confirmation',
      paymentMethod: 'STANDARD',
      settlementMode: 'STANDARD',
      settlementStatus: 'UNSETTLED',
      currency: 'INR',
      baseAmount: 8546,
      taxAmount: 0,
      cgstAmount: 0,
      sgstAmount: 0,
      reverseChargeTaxAmount: 0,
      totalAmount: 8546,
      paidAmount: 0,
      balanceDue: 8546,
      approvalStatus: 'Document Review',
      paymentOnlyStatus: 'Unpaid',
      paymentStatus: 'Unpaid',
      recordState: 'DEMO_PENDING_REVIEW',
      reviewStatus: 'DEPARTMENT_CONFIRMATION_NEEDED',
      sourceFileName: 'products (hydro).pdf',
      sourcePageCount: 3,
      sourcePageRefs: 'Pages 1–3',
      uncertainFields: [
        {
          fieldKey: 'department',
          fieldLabel: 'Department Code (PR #492)',
          extractedValue: 'NPD (handwritten — uncertain)',
          conflictingValue: 'Requires Finance confirmation before mapping to division',
          pageRef: 'products (hydro).pdf P1',
          note: 'Do not auto-map "NPD"; Finance must confirm department.',
          reviewed: false
        },
        {
          fieldKey: 'formal_po',
          fieldLabel: 'PO Status',
          extractedValue: '"verbal order"',
          conflictingValue: 'No formal PO document shown',
          pageRef: 'products (hydro).pdf P2',
          note: 'Marked as no formal PO shown.',
          reviewed: false
        }
      ],
      lines: [
        { lineId: 'DL-05-1', lineNo: 1, description: 'Hydraulic Hex Nipple (PR #492 Line 1)', qty: null, uom: 'Nos', unitRate: null, ocrUncertain: true },
        { lineId: 'DL-05-2', lineNo: 2, description: 'Hydraulic Hose Length (PR #492 Line 2)', qty: null, uom: 'Len', unitRate: null, ocrUncertain: true },
        { lineId: 'DL-05-3', lineNo: 3, description: 'Hydraulic Hose Length (PR #492 Line 3)', qty: null, uom: 'Len', unitRate: null, ocrUncertain: true },
        { lineId: 'DL-05-4', lineNo: 4, description: 'Hydraulic Male Tee Joint (PR #492 Line 4)', qty: null, uom: 'Nos', unitRate: null, ocrUncertain: true },
        { lineId: 'DL-05-5', lineNo: 5, description: 'Hydraulic Male Tee Joint (PR #492 Line 5)', qty: null, uom: 'Nos', unitRate: null, ocrUncertain: true },
        { lineId: 'DL-05-6', lineNo: 6, description: 'Hydraulic Fitting Item 6 (PR #492 Line 6)', qty: null, uom: 'Nos', unitRate: null, ocrUncertain: true },
        { lineId: 'DL-05-7', lineNo: 7, description: 'Hydraulic Fitting Item 7 (PR #492 Line 7)', qty: null, uom: 'Nos', unitRate: null, ocrUncertain: true }
      ],
      supportingDocs: [
        { docId: 'DD-05-1', docType: 'PURCHASE_REQUEST', title: 'Purchase Request #492 (Handwritten "NPD" — 7 lines)', docRefNo: 'PR #492', docDate: '2026-11-19', sourceFileName: 'products (hydro).pdf', pageRefs: 'Page 1' },
        { docId: 'DD-05-2', docType: 'SUPPLIER_INVOICE', title: 'JK Hydro Invoice JK-3224/26-27 ("verbal order")', docRefNo: 'JK-3224/26-27', docDate: '2026-11-19', sourceFileName: 'products (hydro).pdf', pageRefs: 'Pages 2–3' }
      ],
      notes: 'DEMO SAMPLE — Linked to PR #492; invoice notes "verbal order" with no formal PO.'
    },
    {
      billId: 'DEMO-BILL-06',
      isDemoRecord: true,
      demoLabel: 'DEMO / NOT POSTED / PENDING REVIEW',
      billMode: 'NON_PO',
      category: 'COURIER_CHARGES',
      department: 'LOGISTICS',
      supplierName: 'Shree Maruti Integrated Logistics Ltd.',
      poRef: '',
      poApprovedAmount: 0,
      prId: '',
      prStatusNote: 'PR_NOT_LINKED_CONFIRMATION_NEEDED',
      poStatusNote: 'Monthly Non-PO Courier Bill (consolidated with shipment annexure)',
      nonPoReason: 'October 2026 consolidated monthly courier & consignment charges',
      projectId: '',
      mouldNo: '',
      bomStableKey: '',
      billNumber: 'SMIL-OCT2026-DEMO',
      billDate: '2026-10-31',
      servicePeriodStart: '2026-10-01',
      servicePeriodEnd: '2026-10-31',
      dueDate: '2026-11-15',
      creditDueDate: '2026-11-15',
      paymentTermLabel: 'Within 15 days of bill date',
      paymentMethod: 'CREDIT_TRANSFER',
      settlementMode: 'CREDIT_TRANSFER',
      creditSettlementRef: 'OCT2026-CREDIT-TRANSFER-POLICY',
      paymentRunCadence: 'CREDIT_TRANSFER_POLICY',
      settlementStatus: 'UNSETTLED',
      currency: 'INR',
      baseAmount: 107828.61,
      taxAmount: 19409.14,
      cgstAmount: 9704.57,
      sgstAmount: 9704.57,
      reverseChargeTaxAmount: 0,
      totalAmount: 127237.75,
      paidAmount: 0,
      balanceDue: 127237.75,
      approvalStatus: 'Document Review',
      paymentOnlyStatus: 'Unpaid',
      paymentStatus: 'Unpaid',
      recordState: 'DEMO_PENDING_REVIEW',
      reviewStatus: 'OCR_REVIEW_REQUIRED',
      sourceFileName: 'courier.pdf',
      sourcePageCount: 6,
      sourcePageRefs: 'Pages 1–6',
      uncertainFields: [
        {
          fieldKey: 'bill_date_due_check',
          fieldLabel: 'Exact Invoice Date vs Voucher Date (10-Nov-2026)',
          extractedValue: 'October 2026 monthly invoice; Internal voucher 2026-11-10',
          conflictingValue: '15-day due term depends on exact printed invoice date',
          pageRef: 'courier.pdf P1',
          note: 'Verify exact printed invoice date; payment method = Credit Transfer, UNSETTLED until paid.',
          reviewed: false
        }
      ],
      lines: [
        { lineId: 'DL-06-1', lineNo: 1, description: 'October 2026 Consolidated Courier Services (CGST Rs.9,704.57 + SGST Rs.9,704.57; Shipment Annexure attached)', qty: 1, uom: 'Month', unitRate: 107828.61, taxableAmount: 107828.61, gstAmount: 19409.14, lineTotal: 127237.75, ocrUncertain: false }
      ],
      supportingDocs: [
        { docId: 'DD-06-1', docType: 'SUPPLIER_INVOICE', title: 'October 2026 Consolidated Monthly Courier Invoice', sourceFileName: 'courier.pdf', pageRefs: 'Page 1' },
        { docId: 'DD-06-2', docType: 'INTERNAL_VOUCHER', title: 'Internal Voucher (10-Nov-2026)', docDate: '2026-11-10', sourceFileName: 'courier.pdf', pageRefs: 'Page 2' },
        { docId: 'DD-06-3', docType: 'ANNEXURE', title: 'Shipment Consignment Annexure & Supporting Pages (attached to this 1 monthly bill)', sourceFileName: 'courier.pdf', pageRefs: 'Pages 3–6' }
      ],
      notes: 'DEMO SAMPLE — Single consolidated monthly courier bill (not 1 bill per consignment). Payment Method: Credit Transfer; Due Term: 15 days of bill date; NOT paid.'
    },
    {
      billId: 'DEMO-BILL-07',
      isDemoRecord: true,
      demoLabel: 'DEMO / NOT POSTED / PENDING REVIEW',
      billMode: 'NON_PO',
      category: 'PORTER_DELIVERY',
      department: 'LOGISTICS',
      supplierName: 'Porter / SmartShift Logistics Solutions Pvt Ltd.',
      poRef: '',
      poApprovedAmount: 0,
      prId: '',
      prStatusNote: 'PR_NOT_LINKED_CONFIRMATION_NEEDED',
      poStatusNote: 'Non-PO Service-Period Logistics Bill (Chennai)',
      nonPoReason: 'Transportation service in Chennai for period 16–31 October 2026',
      projectId: '',
      mouldNo: '',
      bomStableKey: '',
      billNumber: 'PORTER-16TO31OCT2026-DEMO',
      billDate: '2026-10-31',
      servicePeriodStart: '2026-10-16',
      servicePeriodEnd: '2026-10-31',
      dueDate: '2026-11-15',
      porterCycleDaysApplied: 15,
      paymentTermLabel: 'Within 15 days of bill date',
      paymentMethod: 'CREDIT_TRANSFER',
      settlementMode: '15_DAY_CYCLE',
      paymentRunCadence: '15_DAY_PAYMENT_RUN',
      scheduledPaymentRunDate: '2026-11-15',
      settlementStatus: 'UNSETTLED',
      currency: 'INR',
      baseAmount: 10453,
      taxAmount: 0,
      cgstAmount: 0,
      sgstAmount: 0,
      reverseChargeTaxAmount: 522.64,
      rcmCgstAmount: 261.32,
      rcmSgstAmount: 261.32,
      totalAmount: 10453,
      paidAmount: 0,
      balanceDue: 10453,
      approvalStatus: 'Document Review',
      paymentOnlyStatus: 'Unpaid',
      paymentStatus: 'Unpaid',
      recordState: 'DEMO_PENDING_REVIEW',
      reviewStatus: 'OCR_REVIEW_REQUIRED',
      sourceFileName: 'porter.pdf',
      sourcePageCount: 7,
      sourcePageRefs: 'Pages 1–7',
      uncertainFields: [
        {
          fieldKey: 'porter_rcm_and_date',
          fieldLabel: 'Reverse Charge GST (RCM Rs.522.64) & Invoice Date',
          extractedValue: 'Invoice payable Rs.10,453 | RCM GST CGST Rs.261.32 + SGST Rs.261.32 = Rs.522.64',
          conflictingValue: 'RCM tax payable by KTPL directly, kept separate from supplier invoice payable',
          pageRef: 'porter.pdf P1',
          note: 'Confirm invoice date & scheduled 15-day payment-run date. Bill is NOT assumed paid.',
          reviewed: false
        }
      ],
      lines: [
        { lineId: 'DL-07-1', lineNo: 1, description: 'Chennai Transportation Service (16–31 Oct 2026) — RCM GST Rs.522.64 tracked separately for recipient filing', qty: 1, uom: 'Period', unitRate: 10453, taxableAmount: 10453, gstAmount: 0, lineTotal: 10453, ocrUncertain: false }
      ],
      supportingDocs: [
        { docId: 'DD-07-1', docType: 'SUPPLIER_INVOICE', title: 'Porter Tax Invoice (16–31 Oct 2026, RCM Rs.522.64 noted)', sourceFileName: 'porter.pdf', pageRefs: 'Page 1' },
        { docId: 'DD-07-2', docType: 'DELIVERY_CHALLAN', title: 'Shipment Details & Delivery Challans (attached to this 1 bill)', sourceFileName: 'porter.pdf', pageRefs: 'Pages 2–7' }
      ],
      notes: 'DEMO SAMPLE — RCM tax Rs.522.64 (CGST Rs.261.32 + SGST Rs.261.32) kept separate from supplier payable Rs.10,453. Invoice term 15d & 15-day payment-run cadence tracked separately; UNSETTLED.'
    }
  ]
};

function getPurchaseDemoOverridesReadOnly_() {
  var raw = (typeof getJsonProp === 'function') ? getJsonProp(PROP_KEYS.PURCHASE_DEMO_OVERRIDES, null) : null;
  if (!raw || typeof raw !== 'object') {
    return { billOverrides: {}, prOverrides: {}, auditLog: [] };
  }
  return {
    billOverrides: raw.billOverrides || {},
    prOverrides: raw.prOverrides || {},
    auditLog: Array.isArray(raw.auditLog) ? raw.auditLog : []
  };
}

function applyUncertainReviewOverlay_(entity, overrideMap) {
  if (!overrideMap || !entity) return entity;
  var clone = JSON.parse(JSON.stringify(entity));
  if (overrideMap.department !== undefined && overrideMap.department !== '') {
    clone.department = overrideMap.department;
    clone.departmentConfirmed = true;
  }
  if (overrideMap.reviewStatus) {
    clone.reviewStatus = overrideMap.reviewStatus;
  }
  if (overrideMap.fieldUpdates && Array.isArray(clone.uncertainFields)) {
    clone.uncertainFields = clone.uncertainFields.map(function(uf) {
      var upd = overrideMap.fieldUpdates[uf.fieldKey];
      if (!upd) return uf;
      var nextUf = JSON.parse(JSON.stringify(uf));
      nextUf.reviewed = true;
      nextUf.reviewedValue = upd.reviewedValue !== undefined ? upd.reviewedValue : uf.extractedValue;
      nextUf.note = upd.reviewNote || uf.note;
      nextUf.reviewedBy = upd.reviewedBy || '';
      nextUf.reviewedAt = upd.reviewedAt || '';
      return nextUf;
    });
  }
  return clone;
}

function loadPurchaseDemoSamplesReadOnly_(policy, todayIso) {
  var overrides = getPurchaseDemoOverridesReadOnly_();
  var demoPoMap = {};
  (PURCHASE_SAMPLE_DEMO_BUNDLES.poSources || []).forEach(function(po) {
    if (po && po.poRef && typeof normalizePurchaseMatchKey_ === 'function') {
      demoPoMap[normalizePurchaseMatchKey_(po.poRef)] = {
        poRef: po.poRef,
        poAmount: po.poAmount,
        billedToDate: 0
      };
    }
  });

  var demoBills = (PURCHASE_SAMPLE_DEMO_BUNDLES.bills || []).map(function(rawB) {
    var b = applyUncertainReviewOverlay_(rawB, overrides.billOverrides[rawB.billId]);
    if (b.poRef && typeof normalizePurchaseMatchKey_ === 'function') {
      var k = normalizePurchaseMatchKey_(b.poRef);
      if (demoPoMap[k]) {
        demoPoMap[k].billedToDate = purchaseRound2_(demoPoMap[k].billedToDate + (Number(b.totalAmount) || 0));
      }
    }
    return b;
  }).map(function(b) {
    return (typeof enrichBillForView_ === 'function') ? enrichBillForView_(b, demoPoMap, policy, todayIso) : b;
  });

  var demoPrs = (PURCHASE_SAMPLE_DEMO_BUNDLES.requests || []).map(function(rawP) {
    return applyUncertainReviewOverlay_(rawP, overrides.prOverrides[rawP.prId]);
  });

  var demoSum = (typeof buildPurchaseDashboardSummary_ === 'function')
    ? buildPurchaseDashboardSummary_(demoBills, demoPrs, [], { poSources: PURCHASE_SAMPLE_DEMO_BUNDLES.poSources, bomApprovedEstimatedTotal: 0 }, policy)
    : { totalBillsCount: demoBills.length };

  return {
    banner: PURCHASE_SAMPLE_DEMO_BUNDLES.banner,
    bills: demoBills,
    requests: demoPrs,
    poSources: PURCHASE_SAMPLE_DEMO_BUNDLES.poSources,
    summary: demoSum,
    auditLog: overrides.auditLog
  };
}
