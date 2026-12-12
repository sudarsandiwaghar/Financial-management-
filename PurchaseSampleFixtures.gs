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
      mouldNo: '3246',
      bomStableKey: '',
      status: 'Bill Received',
      linkedPoRef: '',
      poStatusNote: 'No formal PO shown ("VERBAL ORDER")',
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
          pageRef: 'products (hydro).pdf P3',
          note: 'Handwritten department looks like "NPD" (Req Sign 19/11/26, Mould 3246); require Finance confirmation before assigning department.',
          reviewed: false
        },
        {
          fieldKey: 'line_estimates',
          fieldLabel: 'Per-line PR Tax Split vs Printed Rates',
          extractedValue: '7 lines totaling Rs.7,242 + 18% GST Rs.1,303.56 + 0.44 round-off = Rs.8,546',
          conflictingValue: 'PR #492 lists pre-tax line rates alongside Rs.8,546 total',
          pageRef: 'products (hydro).pdf P2–P3',
          note: 'Verify PR #492 handwritten pre-tax vs tax-inclusive line totals before final booking.',
          reviewed: false
        }
      ],
      lines: [
        { lineNo: 1, description: 'Hydraulic Hex Nipple 3/8"', qty: 20, uom: 'Nos', unitRate: 45, lineTotal: 900, ocrUncertain: false },
        { lineNo: 2, description: 'Hydraulic Hose 3/8" - 500mm (ST x 90)', qty: 2, uom: 'Nos', unitRate: 356, lineTotal: 712, ocrUncertain: false },
        { lineNo: 3, description: 'Hydraulic Hose 3/8" - 450mm (ST x 90)', qty: 2, uom: 'Nos', unitRate: 345, lineTotal: 690, ocrUncertain: false },
        { lineNo: 4, description: 'Hydraulic Hose 3/8" - 300mm (ST x 90)', qty: 2, uom: 'Nos', unitRate: 300, lineTotal: 600, ocrUncertain: false },
        { lineNo: 5, description: 'Hydraulic Hose 3/8" - 250mm (ST x 90)', qty: 2, uom: 'Nos', unitRate: 290, lineTotal: 580, ocrUncertain: false },
        { lineNo: 6, description: 'Hydraulic Hose 3/8" - 1100mm (ST x 90)', qty: 4, uom: 'Nos', unitRate: 500, lineTotal: 2000, ocrUncertain: false },
        { lineNo: 7, description: 'Hydraulic Male Tee Joint 3/8"', qty: 8, uom: 'Nos', unitRate: 220, lineTotal: 1760, ocrUncertain: false }
      ],
      supportingDocs: [
        { docId: 'DOC-PR492-1', docType: 'PURCHASE_REQUEST', title: 'Scanned Purchase Request #492 (Dept: NPD handwritten, Mould 3246)', docRefNo: 'PR #492', docDate: '2026-11-19', sourceFileName: 'products (hydro).pdf', pageRefs: 'Page 3' }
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
      customerName: 'Karthigeya Toolroom Pvt Ltd',
      customerNameSourceRef: 'steel and raw material.pdf, P3',
      supplierGstNumber: '33AABCP6448D1ZN',
      supplierGstSourceRef: 'steel and raw material.pdf, P3 (P5 e-Way)',
      poRef: 'KTPL/PUR/657/26-27',
      poAltRef: 'KTPL/657/26-27',
      poSourceType: 'DEMO_PDF_PO',
      poApprovedAmount: 58824,
      prId: '',
      prStatusNote: 'PR_NOT_LINKED_CONFIRMATION_NEEDED',
      poStatusNote: 'PO qty/amount conflict with Invoice & Internal Voucher (requires variance review); Buyer GSTIN 33AAKCK3187F1ZH retained in review info',
      projectId: '',
      mouldNo: '3244',
      bomStableKey: '',
      billNumber: 'ST/2627/0002632',
      billDate: '2026-10-28',
      purchaseDate: '',
      financeDate: '',
      dueDate: '',
      creditPeriodDays: 90,
      paymentTermLabel: '90 Days from the date of Invoice received',
      paymentMethod: 'STANDARD',
      settlementMode: 'STANDARD',
      settlementStatus: 'UNSETTLED',
      currency: 'INR',
      baseAmount: 64980,
      taxAmount: 11696,
      cgstAmount: 5848,
      sgstAmount: 5848,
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
        },
        {
          fieldKey: 'invoice_annexure_no_mismatch',
          fieldLabel: 'Invoice Number Discrepancy (P3 vs P4 Annexure)',
          extractedValue: 'ST/2627/0002632 (P3 Invoice & P5 e-Way Bill)',
          conflictingValue: 'ST/2526/0002632 (P4 Annexure header)',
          pageRef: 'steel and raw material.pdf P3–P4',
          note: 'Confirm typo on P4 Annexure vs P3 Tax Invoice ST/2627/0002632. Customer GSTIN 33AAKCK3187F1ZH verified as Buyer only.',
          reviewed: false
        },
        {
          fieldKey: 'bill_dates_receipt',
          fieldLabel: 'Purchase Date & Finance Date (90-day credit rule)',
          extractedValue: 'Invoice: 2026-10-28 (P3) | e-Way Bill & Voucher: 2026-11-17 (P1, P2, P5)',
          conflictingValue: '90 Days from the date of Invoice received (PO P6)',
          pageRef: 'steel and raw material.pdf P1–P6',
          note: 'Purchase Date and Finance receipt date are not stamped; due date is left blank instead of guessing.',
          reviewed: false
        }
      ],
      lines: [
        { lineId: 'DL-01-1', lineNo: 1, description: 'Alloy Steel Bars Buderus 2738 ISO-BM (Mould 3244; Inv 228 kg vs PO 206.4 kg vs Voucher 288 kg)', qty: 228, uom: 'kg', unitRate: 285, taxableAmount: 64980, gstAmount: 11696, lineTotal: 76676, poRef: 'KTPL/PUR/657/26-27', mouldNo: '3244', ocrUncertain: true, reviewNote: 'PO_VARIANCE_REVIEW: 228 vs 206.4 vs 288 kg' }
      ],
      supportingDocs: [
        { docId: 'DD-01-1', docType: 'SUPPLIER_INVOICE', title: 'Tax Invoice ST/2627/0002632 (Seller GSTIN: 33AABCP6448D1ZN; Buyer GSTIN: 33AAKCK3187F1ZH)', docRefNo: 'ST/2627/0002632', docDate: '2026-10-28', sourceFileName: 'steel and raw material.pdf', pageRefs: 'Page 3' },
        { docId: 'DD-01-2', docType: 'ANNEXURE', title: 'Sizes & Qty Annexure (prints ST/2526/0002632, Mould 3244, 14 Nos / 228 Kgs)', docRefNo: 'ST/2526/0002632', docDate: '2026-10-28', sourceFileName: 'steel and raw material.pdf', pageRefs: 'Page 4' },
        { docId: 'DD-01-3', docType: 'INTERNAL_VOUCHER', title: 'KTPL Purchase Voucher (17-Nov-26; narrative says 288 kg)', docDate: '2026-11-17', sourceFileName: 'steel and raw material.pdf', pageRefs: 'Pages 1–2' },
        { docId: 'DD-01-4', docType: 'EWAY_AND_PO', title: 'e-Way Bill 5821 0744 9242 (17-Nov-26) & PO KTPL/PUR/657/26-27 (14-Oct-26; 90d terms)', docRefNo: 'KTPL/PUR/657/26-27', sourceFileName: 'steel and raw material.pdf', pageRefs: 'Pages 5–6' }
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
      customerName: 'Karthigeya Toolroom Private Limited',
      customerNameSourceRef: 'mould base.pdf, P2–P3',
      supplierGstNumber: '29AACCI4116L1ZG',
      supplierGstSourceRef: 'mould base.pdf, P2–P3',
      poRef: 'KTPL/PUR/599/26-27',
      poSourceType: 'DEMO_PDF_PO',
      poApprovedAmount: 700000,
      prId: '',
      prStatusNote: 'PR_NOT_LINKED_CONFIRMATION_NEEDED',
      poStatusNote: 'Partial PO billing: Mould 3262 billed (Rs.5,90,000); Mould 3281 remains open (Rs.1,10,000); Buyer GSTIN 33AAKCK3187F1ZH retained in review info',
      projectId: '',
      mouldNo: '3262',
      bomStableKey: '',
      billNumber: 'IM0750',
      billDate: '2026-10-31',
      purchaseDate: '',
      financeDate: '',
      dueDate: '',
      creditPeriodDays: 120,
      paymentTermLabel: '120 days from invoice receipt',
      paymentMethod: 'STANDARD',
      settlementMode: 'STANDARD',
      settlementStatus: 'UNSETTLED',
      currency: 'INR',
      baseAmount: 590000,
      taxAmount: 106200,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 106200,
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
          extractedValue: '2.00 No (1.00 Set) — Packed in 2 Box (P2–P3)',
          conflictingValue: 'Value evidences Rs.5,90,000 + 18% IGST Rs.1,06,200 = Rs.6,96,200',
          pageRef: 'mould base.pdf P2–P3',
          note: 'Confirm 2.00 No (1.00 Set) unit expression & IGST 18%. Mould 3281 (Rs.1,10,000) left open on PO. Customer GSTIN 33AAKCK3187F1ZH verified as Buyer.',
          reviewed: false
        },
        {
          fieldKey: 'bill_dates_receipt',
          fieldLabel: 'Purchase Date & Finance Date (120-day credit rule)',
          extractedValue: 'Invoice: 2026-10-31 (P2–P3) | e-Inv Ack: 2026-11-07 (P2) | Outward/e-Way: 2026-11-12 (P4) | Voucher: 2026-11-14 (P1)',
          conflictingValue: '120 Days from the date of Invoice Received (PO P5)',
          pageRef: 'mould base.pdf P1–P5',
          note: 'Purchase Date and Finance receipt date not explicitly stamped; due date not guessed.',
          reviewed: false
        }
      ],
      lines: [
        { lineId: 'DL-02-1', lineNo: 1, description: 'MOULD BASE (Packed in 2 Box) — Mould 3262', qty: 2, uom: 'No (1 Set)', unitRate: 590000, taxableAmount: 590000, gstAmount: 106200, lineTotal: 696200, poRef: 'KTPL/PUR/599/26-27', poLineRef: 'LINE-1', mouldNo: '3262', ocrUncertain: true, reviewNote: '2.00 No (1.00 Set); Mould 3281 stays OPEN' }
      ],
      supportingDocs: [
        { docId: 'DD-02-1', docType: 'SUPPLIER_INVOICE', title: 'Imosys e-Invoice IM0750 (Seller GSTIN: 29AACCI4116L1ZG; Buyer GSTIN: 33AAKCK3187F1ZH; IGST 18%)', docRefNo: 'IM0750', docDate: '2026-10-31', sourceFileName: 'mould base.pdf', pageRefs: 'Pages 2–3' },
        { docId: 'DD-02-2', docType: 'PURCHASE_ORDER', title: 'PO KTPL/PUR/599/26-27 (3262 Rs.5,90,000 + 3281 Rs.1,10,000 = Rs.7,00,000; 120d terms)', docRefNo: 'KTPL/PUR/599/26-27', docDate: '2026-09-23', sourceFileName: 'mould base.pdf', pageRefs: 'Page 5' },
        { docId: 'DD-02-3', docType: 'VOUCHER_AND_EWAY', title: 'KTPL Purchase Voucher (14-Nov-26, P1) & e-Way Bill 102611404203 / Security Outward 448 (12-Nov-26, P4)', docRefNo: '1026 1140 4203', sourceFileName: 'mould base.pdf', pageRefs: 'Pages 1, 4' }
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
      customerName: 'Karthigeya Toolroom Pvt.Ltd.',
      customerNameSourceRef: 'supplier.pdf, P2–P3',
      supplierGstNumber: '33DEZPS5171C1Z2',
      supplierGstSourceRef: 'supplier.pdf, P2–P3',
      poRef: 'KTPL/PUR/544/26-27',
      poSourceType: 'DEMO_PDF_PO',
      poApprovedAmount: 40000,
      prId: '',
      prStatusNote: 'PR_NOT_LINKED_CONFIRMATION_NEEDED',
      poStatusNote: 'Matched to PO KTPL/PUR/544/26-27 (60 days from invoice receipt); Buyer GSTIN 33AAKCK3187F1ZH retained in review info',
      projectId: '',
      mouldNo: '3219',
      bomStableKey: '',
      billNumber: '254',
      billDate: '2026-11-19',
      purchaseDate: '',
      financeDate: '',
      dueDate: '',
      creditPeriodDays: 60,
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
          fieldLabel: 'Purchase Date & Finance Receipt Date (60-day rule)',
          extractedValue: 'Invoice Dated: 2026-11-19 (P2–P3) | PO Dated: 2026-09-10 (P4)',
          conflictingValue: 'Payment term: 60 days from date of Invoice received',
          pageRef: 'supplier.pdf P2–P4',
          note: 'Confirm Purchase Date & Finance receipt date to calculate 60-day due date; do not guess. Customer GSTIN 33AAKCK3187F1ZH verified as Buyer only.',
          reviewed: false
        },
        {
          fieldKey: 'mismatched_page1_voucher',
          fieldLabel: 'Unrelated Page 1 Journal Voucher (Standex Engraving)',
          extractedValue: 'Standex Engraving India Pvt.Ltd (Chennai) | Inv 752231209 Dt 13/11/26 | Gross Rs.2,12,400 / Cr Rs.2,08,800 (Moulds 3224, 3227)',
          conflictingValue: 'Pages 2–4 belong to Fluid Power Hydraulic Systems Inv #254 (Rs.47,200, Mould 3219)',
          pageRef: 'supplier.pdf P1 vs P2–P4',
          note: 'Bundle Page 1 voucher does not match Pages 2–4 invoice/PO and has no attached Standex supplier invoice. Review Standex JV separately.',
          reviewed: false
        }
      ],
      lines: [
        { lineId: 'DL-03-1', lineNo: 1, description: 'Telescopic Cylinders, Bore 80 mm (Mould 3219)', qty: 2, uom: 'Nos', unitRate: 20000, taxableAmount: 40000, gstAmount: 7200, lineTotal: 47200, poRef: 'KTPL/PUR/544/26-27', mouldNo: '3219', ocrUncertain: false }
      ],
      supportingDocs: [
        { docId: 'DD-03-1', docType: 'SUPPLIER_INVOICE', title: 'Invoice #254 (Fluid Power Hydraulic Systems; Seller GSTIN: 33DEZPS5171C1Z2; Buyer GSTIN: 33AAKCK3187F1ZH)', docRefNo: '254', docDate: '2026-11-19', sourceFileName: 'supplier.pdf', pageRefs: 'Pages 2–3' },
        { docId: 'DD-03-2', docType: 'PURCHASE_ORDER', title: 'PO KTPL/PUR/544/26-27 (10-Sep-2026, 60 days from invoice receipt)', docRefNo: 'KTPL/PUR/544/26-27', docDate: '2026-09-10', sourceFileName: 'supplier.pdf', pageRefs: 'Page 4' },
        { docId: 'DD-03-3', docType: 'MISMATCHED_VOUCHER', title: 'Unrelated Page 1 JV: Standex Engraving India Pvt.Ltd (Inv 752231209 Dt 13/11/26, Rs.2,08,800 Cr + TDS 3,600)', docRefNo: '752231209', docDate: '2026-11-20', sourceFileName: 'supplier.pdf', pageRefs: 'Page 1' }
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
      customerName: 'Karthigeya Toolroom Private Limited',
      customerNameSourceRef: 'it.pdf, P2',
      supplierGstNumber: '33BXIPM3049R1ZW',
      supplierGstSourceRef: 'it.pdf, P2',
      poRef: '',
      poApprovedAmount: 0,
      prId: '',
      prStatusNote: 'PR_NOT_LINKED_CONFIRMATION_NEEDED',
      poStatusNote: 'Voucher has handwritten "IT PR", Invoice Order No. blank — pending PR/PO confirmation; Buyer GSTIN 33AAKCK3187F1ZH retained in review info',
      nonPoReason: 'IT peripherals, SSD, and toner invoice without attached PO/PR form (pending confirmation)',
      projectId: '',
      mouldNo: '',
      bomStableKey: '',
      billNumber: 'MMC/26-27/12504',
      billDate: '2026-11-04',
      purchaseDate: '',
      financeDate: '',
      dueDate: '',
      creditPeriodDays: 0,
      paymentTermLabel: 'Pending confirmation (blank on invoice)',
      paymentMethod: 'STANDARD',
      settlementMode: 'STANDARD',
      settlementStatus: 'UNSETTLED',
      currency: 'INR',
      baseAmount: 11822.04,
      taxAmount: 2127.96,
      cgstAmount: 1063.98,
      sgstAmount: 1063.98,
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
          fieldLabel: 'Header Crop & HSN Summary Discrepancy',
          extractedValue: 'Taxable Rs.11,822.01 + CGST Rs.1,063.98 + SGST Rs.1,063.98 + Round Off 0.03 = Rs.13,950',
          conflictingValue: 'P2 top-left supplier address slightly cropped ("...TRONICS"); bottom HSN summary rows omit line 4 Rs.2,542.38',
          pageRef: 'it.pdf P2',
          note: 'Supplier name M M COMPUTRONICS confirmed via bottom signature stamp & PAN BXIPM3049R; Customer GSTIN 33AAKCK3187F1ZH verified as Buyer. Link IT PR if raised.',
          reviewed: false
        },
        {
          fieldKey: 'bill_dates_receipt',
          fieldLabel: 'Purchase Date, Finance Date & Credit Terms',
          extractedValue: 'Invoice: 2026-11-04 (P2) | KTPL Voucher: 2026-11-07 (P1)',
          conflictingValue: 'Mode/Terms of Payment blank on invoice',
          pageRef: 'it.pdf P1–P2',
          note: 'Purchase Date, Finance receipt date, and credit terms are not specified on scan; due date not guessed.',
          reviewed: false
        }
      ],
      lines: [
        { lineId: 'DL-04-1', lineNo: 1, description: '128GB SSD (Dell Laptop Speker)', qty: 1, uom: 'Nos', unitRate: 1271.19, taxableAmount: 1271.19, gstAmount: 228.82, lineTotal: 1500.01, ocrUncertain: false },
        { lineId: 'DL-04-2', lineNo: 2, description: 'computers peripherals (Lapcare 88a Toner)', qty: 6, uom: 'Nos', unitRate: 932.20, taxableAmount: 5593.20, ocrUncertain: false },
        { lineId: 'DL-04-3', lineNo: 3, description: 'Toner (Lapacre 12a)', qty: 3, uom: 'Nos', unitRate: 805.08, taxableAmount: 2415.24, gstAmount: 434.74, lineTotal: 2849.98, ocrUncertain: false },
        { lineId: 'DL-04-4', lineNo: 4, description: 'computers peripherals (Lapacre 78a Toner)', qty: 3, uom: 'Nos', unitRate: 847.46, taxableAmount: 2542.38, ocrUncertain: false }
      ],
      supportingDocs: [
        { docId: 'DD-04-1', docType: 'SUPPLIER_INVOICE', title: 'M M Computronics GST Invoice MMC/26-27/12504 (Seller GSTIN: 33BXIPM3049R1ZW; Buyer GSTIN: 33AAKCK3187F1ZH)', docRefNo: 'MMC/26-27/12504', docDate: '2026-11-04', sourceFileName: 'it.pdf', pageRefs: 'Page 2' },
        { docId: 'DD-04-2', docType: 'INTERNAL_VOUCHER', title: 'KTPL Journal Voucher (7-Nov-2026, handwritten "IT PR" — supporting doc)', docDate: '2026-11-07', sourceFileName: 'it.pdf', pageRefs: 'Page 1' }
      ],
      notes: 'DEMO SAMPLE — Internal journal voucher (7-Nov-2026) kept as supporting document under single invoice MMC/26-27/12504 (4-Nov-2026).'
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
      customerName: 'Karthigeya Toolroom Pvt Ltd',
      customerNameSourceRef: 'products (hydro).pdf, P2',
      supplierGstNumber: '33AGBPV4852G1ZC',
      supplierGstSourceRef: 'products (hydro).pdf, P2',
      poRef: '',
      poApprovedAmount: 0,
      prId: 'DEMO-PR-492',
      prStatusNote: 'LINKED:PR #492 (2026-11-19)',
      poStatusNote: 'No formal PO shown ("VERBAL ORDER")',
      nonPoReason: 'PR #492 hydraulic consumables ("VERBAL ORDER" on invoice; department "NPD" unconfirmed; Mould 3246)',
      projectId: '',
      mouldNo: '3246',
      bomStableKey: '',
      billNumber: 'JK-3224/26-27',
      billDate: '2026-11-19',
      purchaseDate: '',
      financeDate: '',
      dueDate: '',
      creditPeriodDays: 0,
      paymentTermLabel: 'CREDIT (Days not specified on invoice)',
      paymentMethod: 'STANDARD',
      settlementMode: 'STANDARD',
      settlementStatus: 'UNSETTLED',
      currency: 'INR',
      baseAmount: 7242.44,
      taxAmount: 1303.56,
      cgstAmount: 651.78,
      sgstAmount: 651.78,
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
          extractedValue: 'NPD (handwritten on P3)',
          conflictingValue: 'Requires Finance confirmation before mapping to division',
          pageRef: 'products (hydro).pdf P3',
          note: 'Do not auto-map "NPD"; Finance must confirm department. Customer GSTIN 33AAKCK3187F1ZH verified as Buyer.',
          reviewed: false
        },
        {
          fieldKey: 'formal_po',
          fieldLabel: 'PO Status & Credit Days',
          extractedValue: 'PO/PR No: "VERBAL ORDER" | Ref: "CREDIT" (days blank)',
          conflictingValue: 'Invoice: 2026-11-19 (P2) | KTPL Voucher: 2026-11-23 (P1)',
          pageRef: 'products (hydro).pdf P1–P2',
          note: 'Marked as no formal PO shown; Purchase Date, Finance receipt date, and credit days left unguessed.',
          reviewed: false
        }
      ],
      lines: [
        { lineId: 'DL-05-1', lineNo: 1, description: 'HYDRAULIC HEX NIPPLE 3/8"', qty: 20, uom: 'Nos', unitRate: 45, taxableAmount: 900, gstAmount: 162, lineTotal: 1062, ocrUncertain: false },
        { lineId: 'DL-05-2', lineNo: 2, description: 'HYD HOSE 3/8 - 500MM LONG ST X 90', qty: 2, uom: 'Nos', unitRate: 356, taxableAmount: 712, ocrUncertain: false },
        { lineId: 'DL-05-3', lineNo: 3, description: 'HYD HOSE 3/8" - 450MM LONG ST X 90*', qty: 2, uom: 'Nos', unitRate: 345, taxableAmount: 690, ocrUncertain: false },
        { lineId: 'DL-05-4', lineNo: 4, description: 'HYD HOSE 3/8" - 300MM LONG ST X 90*', qty: 2, uom: 'Nos', unitRate: 300, taxableAmount: 600, ocrUncertain: false },
        { lineId: 'DL-05-5', lineNo: 5, description: 'HYD HOSE 3/8" - 250MM LONG ST X 90*', qty: 2, uom: 'Nos', unitRate: 290, taxableAmount: 580, ocrUncertain: false },
        { lineId: 'DL-05-6', lineNo: 6, description: 'HYD HOSE 3/8" - 1100MM LONG ST X 90*', qty: 4, uom: 'Nos', unitRate: 500, taxableAmount: 2000, ocrUncertain: false },
        { lineId: 'DL-05-7', lineNo: 7, description: 'HYDRAULIC MALE TEE JOINT 3/8"', qty: 8, uom: 'Nos', unitRate: 220, taxableAmount: 1760, ocrUncertain: false }
      ],
      supportingDocs: [
        { docId: 'DD-05-1', docType: 'PURCHASE_REQUEST', title: 'Purchase Request #492 (Handwritten "NPD", Mould 3246 — 7 lines)', docRefNo: 'PR #492', docDate: '2026-11-19', sourceFileName: 'products (hydro).pdf', pageRefs: 'Page 3' },
        { docId: 'DD-05-2', docType: 'SUPPLIER_INVOICE', title: 'JK Hydro GST Invoice JK-3224/26-27 (Seller GSTIN: 33AGBPV4852G1ZC; Buyer GSTIN: 33AAKCK3187F1ZH; "VERBAL ORDER")', docRefNo: 'JK-3224/26-27', docDate: '2026-11-19', sourceFileName: 'products (hydro).pdf', pageRefs: 'Page 2' },
        { docId: 'DD-05-3', docType: 'INTERNAL_VOUCHER', title: 'KTPL Purchase Voucher (23-Nov-26, Mould 3246)', docDate: '2026-11-23', sourceFileName: 'products (hydro).pdf', pageRefs: 'Page 1' }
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
      customerName: 'Karthigeya Toolroom Private Limited',
      customerNameSourceRef: 'courier.pdf, P3',
      supplierGstNumber: '33AABCM9407D1ZT',
      supplierGstSourceRef: 'courier.pdf, P3',
      poRef: '',
      poApprovedAmount: 0,
      prId: '',
      prStatusNote: 'PR_NOT_LINKED_CONFIRMATION_NEEDED',
      poStatusNote: 'Monthly Non-PO Courier Bill (consolidated with 47-row Annexure-A); Buyer GSTIN 33AAKCK3187F1ZH retained in review info',
      nonPoReason: 'October 2026 consolidated monthly courier & consignment charges (01/10/2026 to 31/10/2026)',
      projectId: '',
      mouldNo: '',
      bomStableKey: '',
      billNumber: '2627/331372/1243',
      billDate: '2026-10-31',
      purchaseDate: '',
      financeDate: '',
      servicePeriodStart: '2026-10-01',
      servicePeriodEnd: '2026-10-31',
      dueDate: '2026-11-15',
      creditDueDate: '2026-11-15',
      creditPeriodDays: 15,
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
          fieldLabel: 'Rounding Difference (Rs.0.25) & Receipt Dates',
          extractedValue: 'Inv 2627/331372/1243 Dt 31-Oct-2026 prints Net Value Rs.1,27,238 (Round Off 0.25)',
          conflictingValue: 'KTPL Voucher (10-Nov-2026, ref 26*27/331372-1243) books exact Rs.1,27,237.75 | Buyer GSTIN 33AAKCK3187F1ZH',
          pageRef: 'courier.pdf P1–P3',
          note: 'Confirm Purchase/Finance receipt dates & Rs.0.25 rounding. Due Date 2026-11-15 is 15 days from Bill Date as printed on P3; payment method = Credit Transfer, UNSETTLED.',
          reviewed: false
        }
      ],
      lines: [
        { lineId: 'DL-06-1', lineNo: 1, description: 'October 2026 Consolidated Courier Services (CGST Rs.9,704.57 + SGST Rs.9,704.57; 47 consignments in Annexure-A)', qty: 1, uom: 'Month', unitRate: 107828.61, taxableAmount: 107828.61, gstAmount: 19409.14, lineTotal: 127237.75, ocrUncertain: false }
      ],
      supportingDocs: [
        { docId: 'DD-06-1', docType: 'SUPPLIER_INVOICE', title: 'Shree Maruti Tax Invoice 2627/331372/1243 (Seller GSTIN: 33AABCM9407D1ZT; Buyer GSTIN: 33AAKCK3187F1ZH)', docRefNo: '2627/331372/1243', docDate: '2026-10-31', sourceFileName: 'courier.pdf', pageRefs: 'Page 3' },
        { docId: 'DD-06-2', docType: 'INTERNAL_VOUCHER', title: 'KTPL Journal Voucher (10-Nov-2026, handwritten "Courier - No PO - Credit")', docDate: '2026-11-10', sourceFileName: 'courier.pdf', pageRefs: 'Pages 1–2' },
        { docId: 'DD-06-3', docType: 'ANNEXURE', title: 'Annexure-A (47 rows, Oct 1–31 2026) & Consignment Note 26017250081220', docRefNo: '26017250081220', sourceFileName: 'courier.pdf', pageRefs: 'Pages 4–6' }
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
      customerName: 'Karthigeya Toolroom Private Limited',
      customerNameSourceRef: 'porter.pdf, P1',
      supplierGstNumber: '33AAGCR8772D1Z9',
      supplierGstSourceRef: 'porter.pdf, P1–P2',
      poRef: '',
      poApprovedAmount: 0,
      prId: '',
      prStatusNote: 'PR_NOT_LINKED_CONFIRMATION_NEEDED',
      poStatusNote: 'Non-PO Service-Period Logistics Bill (Chennai, No PO / Separate); Buyer GSTIN 33AAKCK3187F1ZH retained in review info',
      nonPoReason: 'Transportation Services - Chennai (16 Oct 2026 to 31 Oct 2026)',
      projectId: '',
      mouldNo: '',
      bomStableKey: '',
      billNumber: '335827A0457283',
      billDate: '2026-10-31',
      purchaseDate: '',
      financeDate: '',
      servicePeriodStart: '2026-10-16',
      servicePeriodEnd: '2026-10-31',
      dueDate: '2026-11-15',
      creditPeriodDays: 15,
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
          fieldLabel: 'Reverse Charge GST (RCM Rs.522.64), Dates & Cropped P7 Edge',
          extractedValue: 'Inv 335827A0457283 Dt 31-Oct-2026 payable Rs.10,453 | RCM CGST 261.32 + SGST 261.32 = Rs.522.64',
          conflictingValue: 'RCM tax payable by KTPL directly (Buyer GSTIN 33AAKCK3187F1ZH); P7 top-left DC header partially cropped ("...Tech Engineering")',
          pageRef: 'porter.pdf P1–P7',
          note: 'Confirm Purchase/Finance receipt dates & handwritten P1 signature date (31.10/11.26). Bill is NOT assumed paid.',
          reviewed: false
        }
      ],
      lines: [
        { lineId: 'DL-07-1', lineNo: 1, description: 'Transportation Services - Chennai (16–31 Oct 2026; HSN/SAC 996511; RCM GST Rs.522.64 separate)', qty: 1, uom: 'Period', unitRate: 10453, taxableAmount: 10453, gstAmount: 0, lineTotal: 10453, ocrUncertain: false }
      ],
      supportingDocs: [
        { docId: 'DD-07-1', docType: 'SUPPLIER_INVOICE', title: 'Porter Tax Invoice 335827A0457283 (Seller GSTIN: 33AAGCR8772D1Z9; Buyer GSTIN: 33AAKCK3187F1ZH; RCM Rs.522.64)', docRefNo: '335827A0457283', docDate: '2026-10-31', sourceFileName: 'porter.pdf', pageRefs: 'Pages 1–2' },
        { docId: 'DD-07-2', docType: 'DELIVERY_CHALLAN', title: 'Trip Log (P3) & Delivery Challans: KTPL DC 260 (P4), KTPL DC 580 (P5), Maghilini Tech DC 214 (P6), R-Tech DC 2379 (P7)', docRefNo: 'DC 260/580/214/2379', sourceFileName: 'porter.pdf', pageRefs: 'Pages 3–7' }
      ],
      notes: 'DEMO SAMPLE — RCM tax Rs.522.64 (CGST Rs.261.32 + SGST Rs.261.32) kept separate from supplier payable Rs.10,453. Invoice term 15d & 15-day payment-run cadence tracked separately; UNSETTLED.'
    }
  ]
};

function getPurchaseDemoOverridesReadOnly_() {
  var raw = (typeof getJsonProp_ === 'function') ? getJsonProp_(PROP_KEYS.PURCHASE_DEMO_OVERRIDES, null) : null;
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
