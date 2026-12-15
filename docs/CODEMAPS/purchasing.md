<!-- Generated: 2026-12-15 | Files scanned: 57 | Token estimate: ~3300 -->
# Purchasing codemap

Paths relative to `src/api/` unless starting `src/`. Abbreviations: PRS=`purchase-requests/purchase-requests.service.ts`, PQS=`purchase-quotations/purchase-quotations.service.ts`, POS=`purchase-orders/purchase-orders.service.ts`, PYS=`payment-requests/payment-requests.service.ts`, PLS=`purchase-ledger/purchase-ledger.service.ts`, PNS=`purchase-notes/purchase-notes.service.ts`, SUS=`suppliers/suppliers.service.ts`. Purchase-requests, purchase-quotations, purchase-orders, payment-requests (and supplier-returns, see `inventory.md`) each have a `*-summary.service.ts` with read-only queries for the summary routes (section 2); they run on the global `DRIZZLE` db, return plain arrays (no paging, `limit` max 50, default 20) and are MCP tools (`mcp.md`). "Today" is Asia/Ho_Chi_Minh; shared helpers are in `src/common/summary/`.

## 1. Modules (wc -l)

| Folder | Main files | Role |
|---|---|---|
| purchase-requests | service 803, controller 305, summary service 73 | Purchase request (ĐXMH) header + lines; exported to production-jobs |
| purchase-quotations | service 1056, controller 240, query 54, summary service 36 | RFQ: items, suppliers, allocations to request lines |
| purchase-orders | service 1205, controller 235, query 339, constant 13, summary service 141 | DMH; imports PaymentRequests; exported to quotations |
| purchase-notes | service 458, no controller | Reads notes along the chain; routes sit on 4 other controllers |
| purchase-ledger | service 365, controller 44, query 168 | Read-only per-request-line ledger + xlsx |
| payment-requests | service 1044, controller 290, summary service 94 | YCTT, 1:1 with DMH; exported to purchase-orders, inventory-receipts |
| suppliers / supplier-groups | 400+103 / 49+26 | Supplier master; group list |

Schemas `src/database/schemas/`: `purchase-requests/*` (2 tables), `purchasing/*` (quotations, items, item-suppliers, allocations, supplier-files, purchase-orders, purchase-order-items, payment-requests, payment-request-logs), `suppliers/*` (suppliers, supplier-payment-info, files, representatives, groups).

## 2. Routes (prefix `/api`; permission `purchasing:<x>` unless noted; writes mostly return void)

purchase-requests (16), `PurchaseRequestsController` -> PRS; perm `purchase-requests:<x>`:
- GET /stuck read: `getStuckPurchaseRequests` (ctrl:68) -> `PurchaseRequestsSummaryService.getStuckPurchaseRequests` (`purchase-requests-summary.service.ts:24`): APPROVED requests with lines not cancelled and not on any DMH line; one row per request with `unorderedLineCount`, `unorderedQuantity`, `daysOverdue` (negative before `neededDate`); `limit`. Declared before `/:id`.
- GET / read: getPurchaseRequests :91. GET /:id read: getPurchaseRequest :181 (lines :227).
- POST / create: createPurchaseRequest :687 [purchase_requests, purchase_request_items]. DELETE /:id delete: deletePurchaseRequest :494.
- POST /:id/send update :537; /approve approve :553; /reject approve :571 [purchase_requests].
- POST /:id/items update: createPurchaseRequestItems :275; PATCH /:id/items/:itemId update :308; DELETE same path update :339 [purchase_request_items].
- PATCH /:id/items/:itemId/purchasable update :376 [purchase_request_items.cancelledAt]. PATCH /:id/note :502; /needed-date :523 (update).
- GET /:id/related-notes read: PNS.getChainNotesFromRequest :37.
- GET /:id/export-pdf read: exportPurchaseRequestPdf :234 (PDF BM 09-03, A4 portrait, `FormTemplateType.PURCHASE_REQUEST`; skips cancelled lines; signatures = requester + approver).

purchase-quotations (13) -> PQS:
- GET /status-stats purchasing:read: `getQuotationStatusStats` (ctrl:81) -> `PurchaseQuotationsSummaryService.getStatusStats` (`purchase-quotations-summary.service.ts:16`): RFQ count per status, `startDate`/`endDate` on `createdAt`; declared before `/:id`.
- GET / read :79; GET /last-purchases read :300 (`purchase-quotations.query.ts:15`); GET /:id read :215; GET /:id/comparison read :235; GET /:id/related-notes read: PNS :60.
- POST / create :411; PATCH /:id update :433 (DRAFT or REJECTED; deletes and recreates items; REJECTED goes back to DRAFT); DELETE /:id delete :481 [quotations, items, allocations, item_suppliers, item_supplier_files].
- POST /:id/send update :492; /approve approve :550 [item_suppliers.selected*, quotations, purchase_orders, purchase_order_items]; /reject approve :693; /cancel approve :716 [purchase_orders delete, quotations].

purchase-orders (12) -> POS:
- GET /supplier-value-summary read: `getPurchaseOrderSupplierValueSummary` (ctrl:70) -> `PurchaseOrdersSummaryService.getSupplierValueSummary` (`purchase-orders-summary.service.ts:31`): per supplier `totalValue` (sum of `coalesce(quotationQuantity, quantity) * unitPrice`) and `orderCount`; `status` default ORDERED, date range on `orderDate`, `limit`.
- GET /overdue read: `getOverduePurchaseOrders` (ctrl:84) -> `getOverduePurchaseOrders` (summary svc:63): ORDERED, not closed, `expectedDate` before today and received < ordered; received = POSTED receipt lines, supplier returns are not netted out (differs from `resolveOrderProgress`). `limit`.
- GET / read :99; GET /:id read :403; GET /:id/related-notes read: PNS :83.
- GET /:id/export-pdf read: `purchase-orders/purchase-order-pdf.service.ts` exportPurchaseOrderPdf (PDF BM 05-04, A4 portrait, `FormTemplateType.PURCHASE_ORDER`; totals via `calculatePurchaseOrderAmounts`, contact = primary supplier representative, "Người lập" / "Phê duyệt" = creator / approver of the source RFQ with `created_at` / `approved_at`, supplier box left blank).
- PATCH /:id update :582; PATCH /:id/items/:itemId update :667 (both PENDING_CONFIRMATION only).
- PATCH /:id/advance-payment update :603 [purchase_orders, payment_requests, logs].
- POST /:id/confirm update :702; /cancel approve :743 [purchase_orders, payment_requests+logs, inventory_receipts, purchase_quotations]; /close approve :913 [purchase_order_items, purchase_orders, payment_requests].

purchase-ledger (2) -> PLS, read: GET / :63; GET /export :196 (xlsx, silently capped 10,000 rows). Both take `supplierId`; each line carries `supplier`, the latest awarded one (`awardedSupplierSubquery`, by allocation `selectedAt`, REJECTED/CANCELLED RFQs skipped), or the filtered one when `supplierId` is set. List and export share `buildLedgerFilters`.

payment-requests (15) -> PYS:
- GET /overdue read: `getOverduePaymentRequests` (ctrl:84) -> `PaymentRequestsSummaryService.getOverduePaymentRequests` (`payment-requests-summary.service.ts:36`): DRAFT, PENDING or REJECTED with `dueDate` before today, oldest first; `limit`.
- GET /value-summary read: `getPaymentRequestValueSummary` (ctrl:98) -> `getValueSummary` (summary svc:63): count and `requestedAmount` total per status; optional `status`, date range on `createdAt`. Both are declared before `/:id`.
- GET / read :127; GET /export read :213 (cap 10,000); GET /:id read :292; GET /:id/logs read :600.
- POST /:id/mark-paid approve :377; /send update :422; /reject approve :454; /cancel approve :406; /recreate approve `recreatePaymentRequest` :746 (CANCELLED -> DRAFT, 204) [payment_requests, payment_request_logs].
- PATCH /:id/invoice update :551; /note update :568; /urgency update :585 [payment_requests]; /extra-cost update :508 (negative = deduction, E328 when requestedAmount < 0) [+logs].
- PATCH /:id/files update `updatePaymentRequestFiles` [payment_request_files, files.linked_at]: body `{fileIds}` is the whole list (max 20), any status except CANCELLED (E158), UploadType PAYMENT_REQUEST_DOCUMENT; removing a file only unlinks it. Detail returns `files`.
- No create route and no separate approve route: `mark-paid` is the accountant confirmation.

supplier-returns summary: `GET /supplier-returns/summary` (inventory:read, tool `inventory_supplier_return_summary`) is documented in `inventory.md`; its service `supplier-returns-summary.service.ts` is one of the five summary services of this chain.

suppliers (8) -> SUS, perm `suppliers:<x>`: GET / read; GET /options read (`getSupplierOptions`: id/code/name, search `q`, by name, limit 100, dropdown only, declared before `/:id`); GET /export read (`exportSuppliers`, list filters, no paging, Excel, max 10.000 rows else `E336`, declared before `/:id`); GET /stats read; GET /:id read; POST / create and PATCH /:id update (both 204; write suppliers, supplier_payment_info, supplier_files, supplier_representatives); DELETE /:id delete (soft, 204).
supplier-groups (1): GET / -> `supplier-groups/supplier-groups.service.ts:18`; `@ApiAuth` without `@Permissions`: any signed-in user.

## 3. State flows

Purchase request (`PurchaseRequestStatus`, `src/database/schemas/purchase-requests/purchase-requests.ts:18`):
  DRAFT --send PRS:537--> PENDING_APPROVAL --approve :553--> APPROVED
  PENDING_APPROVAL --reject :571--> REJECTED --send :537--> PENDING_APPROVAL
  REJECTED --edit/delete line or needed-date (ensurePurchaseRequestEditable :614)--> DRAFT
  Sources: hand-made :687 (DRAFT, no LSX/JOB); `createShortageRequest` :761, called by `production-jobs/production-jobs.service.ts:860` (startJob), carries LSX/JOB ids; `note` stays empty, the customer PO is read from the SO through the LSX.

RFQ -> DMH (`PurchaseQuotationStatus` `purchasing/purchase-quotations.ts:14`, `PurchaseOrderStatus` `purchasing/purchase-orders.ts:20`):
  RFQ DRAFT|REJECTED --send PQS:492 (clears the rejection reason)--> PENDING_APPROVAL --approve PQS:550--> APPROVED
       approve -> POS.createPendingOrdersFromQuotation :548: one DMH PENDING_CONFIRMATION per supplier (expectedDate = orderDate + max leadTime :1157)
  PENDING_APPROVAL --reject PQS:693--> REJECTED --edit updateQuotation :433--> DRAFT (reason kept until the next send)
  APPROVED --cancelQuotation PQS:716--> CANCELLED (deletes pending DMH; blocked by any ORDERED DMH)
  APPROVED --revertQuotationToDraft POS:862 (cancel DMH with reopenQuotation)--> DRAFT
  DMH PENDING_CONFIRMATION --confirm POS:702--> ORDERED; either --cancel POS:743--> CANCELLED
  ORDERED + `closedAt` via closePurchaseOrder POS:913 (status stays ORDERED, lines cut to received qty, then `PYS.createIfOrderCompleted` POS:953)
  Receipt: create requires DMH ORDERED (`inventory-receipts/inventory-receipts.service.ts:1039`); post :642 -> PYS.createIfOrderCompleted.
  Derived, not stored: DMH progress `resolveOrderProgress` POS:346 (PENDING_CONFIRMATION, ORDERED, RECEIVING, COMPLETED, CANCELLED); ledger status `buildLedgerStatus` PLS:343 (WAITING_TO_PURCHASE, QUOTING, ORDERED, RECEIVING, COMPLETED).

Payment request (`PaymentRequestStatus` `purchasing/payment-requests.ts:20`; log actions `purchasing/payment-request-logs.ts:16`):
  auto-create: receipt POSTED (or `closePurchaseOrder` POS:953) and DMH ORDERED, paymentTerm set, ordered qty > 0, received >= ordered --createIfOrderCompleted PYS:631--> DRAFT (dueDate = orderDate + term days, PYS:68; unique 23505 swallowed :792; CANCELLED row revived to DRAFT :735)
  DRAFT|REJECTED --send PYS:422--> PENDING --mark-paid :377--> PAID
  PENDING --reject :454--> REJECTED (reason kept; buyer edits, resends)
  DRAFT|PENDING|REJECTED --cancel :406, cancelForOrder :930--> CANCELLED
  CANCELLED --recreate :746 (manual: PO must be ORDERED, paymentTerm set, fully received, else E329; same code, extraCost reset to 0, CREATED log with performer)--> DRAFT; auto path createIfOrderCompleted :701 shares `reviveCancelledPaymentRequest` and locks the row
  Gates: extra-cost :508 only DRAFT/REJECTED (requestedAmount = balanceDue + extraCost, may be a negative extraCost but never < 0, E328, also checked in `applyAdvancePayment`; PH-131, PH-211); urgency :585 on non-final states (PH-133); invoice :551 and note :568 on any state except CANCELLED (PH-130, PH-132); all transitions via `transitionStatus` :981 (conditional UPDATE, loser gets E158).
  Amount `calculateSettledAmounts` :801: posted received qty (net of supplier returns; quotation-unit lines use billed quotation qty) x unitPrice + VAT + otherCost - advance (PH-135). Advance (PH-128): POS:603 -> `applyAdvancePayment` PYS:874.
  Ledger link: no FK; ledger and payment request both derive from purchase_order_items + posted receipts (`purchase-orders/purchase-orders.query.ts:74` vs `purchase-ledger/purchase-ledger.query.ts:41`).

Notes chain (PNS, read-only): purchase_requests - purchase_request_items - purchase_quotation_item_allocations - purchase_quotation_items - purchase_quotations; purchase_request_items - purchase_order_items - purchase_orders (quotationId); inventory_receipts (purchaseRequestId; PO via receipt lines -> purchase_order_items) via `linkReceiptsAndRequestsOrOrders` :309; merged by `selectNotesByIds` :396. Entry :37/:60/:83/:103; receipt route is mounted in `inventory-receipts/inventory-receipts.controller.ts:176`.

## 4. Key rules and errors (`src/constants/error-code.constant.ts`)

- PR: line edits only DRAFT/REJECTED else E114 (PRS:614); approve/reject need PENDING_APPROVAL E116 (:668); last line E115 (:339); empty E146, duplicate E147, non-SUPPLY item E148 (:729); line exists E287 (:275). Not-purchasable needs APPROVED E298, blocked by open DMH E125, by DRAFT/PENDING RFQ E299 (:376).
- RFQ: not found E117, wrong status E118 (PQS:1057). Allocations (:963): none E150, duplicate request line E128, line not APPROVED or cancelled E125, item mismatch E149, qty <= 0 E265. Supplier conflict E129 (:933; also fires when the same supplier has a different quoted unit/qty), supplier missing E019. Quoted unit (ĐVBG) and quoted qty must come as a pair with qty > 0, else 422 E314 (`validateQuotationUnits`); both fields are exposed by `QuotationItemSupplierResDto` so the comparison/detail payload and the update form keep them (the update re-inserts all supplier rows). Send: no items E131, item without supplier E130, unit price missing E120. Approve needs one winner per item E132 (:783; DB partial unique index on selected_at). Cancel blocked by ORDERED DMH E133. Quotation qty split by allocation ratio :1032.
- DMH: not found E121; not PENDING_CONFIRMATION, double cancel, close on non-ORDERED/closed E122 (POS:1079, :1098, :962); line E123; confirm needs expectedDate E134, paymentTerm E156, all unitPrice E135 (:702); assignee E136; cancel with POSTED receipt E124; reopen blocked E133; close with unposted receipts E285, nothing to close E286; advance on CANCELLED E313, over total E312, PENDING request E317, PAID request E284; quotationQuantity without unit E316.
- Payment request: not found E157, status mismatch E158, PAID blocks cancelForOrder/advance E284. Lines are read from purchase_order_items, no own item table.
- Receipt side: every DMH of the receipt lines must be ORDERED E145 and of one supplier E334; POSTED receipt cannot be cancelled E289, so `cancelForOrder` runs only from DMH cancel (POS:773).
- Ledger: only APPROVED requests, lines with cancelledAt null; ordered counts ORDERED DMH only (`purchase-ledger.query.ts:20`); quoted skips REJECTED/CANCELLED RFQs and uses live DMH qty for APPROVED RFQs (:108). Comment at `purchase-ledger.service.ts:54` says PO `DRAFT` (stale; enum is PENDING_CONFIRMATION). E126 retired.
- Suppliers: code E020, tax code E022, group E021, country E023; delete blocked E247 when referenced by purchase_orders, quotation item_suppliers, outsourcing orders/receipts or supplier_returns (SUS:253). Files linked before the transaction (:281).
- Codes PR-, RFQ-, DMH-, YCTT- via `generateDocumentCode` (`src/common/utils/document-sequence`).

## 5. Cross-domain links

- inventory-receipts: nullable FK purchaseRequestId, no PO column (PO of a receipt = PO of its lines, `getPurchaseOrderIdsByReceiptIds`); post calls PYS.createIfOrderCompleted once per PO of the receipt; DMH cancel deletes only that DMH's lines from DRAFT receipts and sets a receipt CANCELLED when no line remains (`cancelLinkedDocuments`); DMH close deletes unreceived lines (receipt FK set null); open receipts = DRAFT, PENDING_RECEIPT, PENDING_IQC, IQC_COMPLETED (`findUnpostedReceipts` POS:1059).
- iqc: `quality_inspections.supplierId/purchaseOrderId` (`iqc/iqc.service.ts:82`); POSTED `supplier_returns` reduce received qty in DMH, ledger and payment amounts.
- items/units: request lines join items (SUPPLY only), units, files, stock via `inventory/item-stock.query` and `inventory/available-quantity.query` (PRS:227).
- production: purchase_requests.productionOrderId/productionJobId; ledger joins production_orders and orders.buyerPoNo.
- suppliers: purchase_orders.supplierId and item_suppliers.supplierId are restrict FKs; `PaymentTerm` enum in `src/database/schemas/suppliers/supplier-payment-info.ts:24` also types purchase_orders.paymentTerm (supplier-to-DMH term copy: unverified).

Unverified: `drizzle/` migrations, DTO fields, Swagger status codes; receipts and iqc only grepped for purchasing touchpoints.
