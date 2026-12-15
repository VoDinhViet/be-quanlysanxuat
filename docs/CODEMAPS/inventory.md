<!-- Generated: 2026-12-15 | Files scanned: 41 | Token estimate: ~3800 -->
# Inventory codemap

Single warehouse: `inventory_balances.itemId` is UNIQUE, no warehouse column (`src/database/schemas/inventory/inventory-balances.ts`).

## 1. Modules (`src/api/`, wc -l)

| Folder | Main files | Role |
|---|---|---|
| inventory | summary service 64 (`stock-ranking`), service 192, posting.service 133, inventory.query 116, item-stock.query 121, available-quantity.query 84 | Only ledger writer (`InventoryPostingService`) + raw reads; module exports both services |
| inventory-receipts | service 1375, write 189, query 76, summary service 38 (`status-stats`), 2 controllers | PNK receipts, IQC/OQC gates; one service serves `inventory-receipts` (material) and `finished-goods-receipts` (finished goods) |
| inventory-issues | service 607 | PXK issues |
| inventory-requisitions | service 725, lines.service 218, query 237 | MR requisitions (SUPPLY items), reservation maths |
| inventory-adjustments | service 377 | PDC adjustments |
| inventory-products | service 249, product-ledger.query 41 | FG stock list + stock card |
| inventory-supplies | service 107, import.service ~320 | SUPPLY stock list; Excel stock import (actual qty → posted PDC) |
| supplier-returns | service 515, query 38, summary service 77, constant (`SupplierReturnSummaryGroupBy`) | PTNCC returns to supplier |

Split: `*.service` = validation + orchestration. `*.write.ts` / `*.query.ts` = plain functions taking `tx`/`db` (no DI) so IQC/OQC/NCR modules call them without module cycles (`inventory-receipts.write.ts:82`, `supplier-returns.query.ts:15`). Issues, adjustments, requisitions write directly in the service. `inventory-documents.ts` holds only the shared status enum (no table). Codes (PNK, PXK, PDC, MR, PTNCC) come from `generateDocumentCode` with the year of the document date in Vietnam time; PXK is one `DocumentType.INVENTORY_ISSUE` shared by issues, requisitions and outbound orders.

Receipt stock kind: `inventory_receipts.stock_kind` (`ReceiptStockKind` MATERIAL | FINISHED_GOODS, migration 0251). `InventoryReceiptsController` (`inventory:*`) only sees MATERIAL, `FinishedGoodsReceiptsController` (`finished-goods-receipts:read|create|update|delete`) only FINISHED_GOODS; every receipt-id route of the service takes the kind and throws E096 (404) for a receipt of the other kind. The kind is fixed by the controller and passed to `createInventoryReceipt`/`updateInventoryReceipt`; `ensureItemsValid` throws E331 `inventory_receipt.error.item_type_mismatch` when a line item's type (FG vs SUPPLY) does not match it, or when a PRODUCTION receipt is created by hand in a material receipt (PRODUCTION receipts for FG come only from `createProductionReceiptForJob`). `POST /finished-goods-receipts` (`finished-goods-receipts:create`, `CreateFinishedGoodsReceiptReqDto`: date, reason, note, lines) always creates an OTHER receipt without IQC; `PATCH /finished-goods-receipts/:id` (`UpdateFinishedGoodsReceiptReqDto`) edits a DRAFT. The rest of `finished-goods-receipts` mirrors the receipt routes below except related-notes and the IQC/return lanes. `GET /finished-goods-receipts/:receiptId/items` (`getFinishedGoodsReceiptItems`, `PageOptionsDto`, `q` = product code or name, sorted by code) pages the lines of one receipt for the confirm dialog. MCP tools `finished_goods_receipt_list|status_stats|get|item_list`. Pending count: `reports/pending-approvals` returns `inventoryReceiptsToPost` (MATERIAL) and `finishedGoodsReceiptsToPost` (FINISHED_GOODS) separately. `GET /inventory-issues` accepts `excludeIssueType` (the material issue menu passes SALES).

## 2. Routes (47). Perm: R=inventory:read, C=inventory:create, U=inventory:update, D=inventory:delete

Controller file = `<folder>.controller.ts`; "Svc" = service line.

| Route | Perm | Controller.method -> Service.method (Svc) | Writes |
|---|---|---|---|
| GET /inventory/balances | R | getInventoryBalances -> InventoryService.getInventoryBalances (45) | - |
| GET /inventory/transactions | R | getInventoryTransactions -> getInventoryTransactions (98) | - |
| GET /inventory/stock-ranking | R | getStockRanking -> `InventorySummaryService.getStockRanking` (`inventory-summary.service.ts:20`): `inventory_balances` joined to non-deleted `items`, ranked by quantity; `order` highest (default) \| lowest, `inStockOnly`, `belowMinStock` (minStock > 0 and quantity below it, out-of-stock included); `order=lowest` always drops zero-quantity rows; `limit` default 20, max 50; this controller has no `/:id` route | - |
| GET /inventory-receipts | R | getInventoryReceipts -> same (130) | - |
| GET /inventory-receipts/export | R | exportInventoryReceipts: same filters as the list (material only), no paging, Excel; max 10.000 rows, over that `E336` | - |
| GET /inventory-receipts/status-stats | R | getReceiptStatusStats -> `InventoryReceiptsSummaryService.getReceiptStatusStats` (`inventory-receipts-summary.service.ts:16`): receipt count per (`receiptType`, `status`), `startDate`/`endDate` on `receiptDate`; declared before `:receiptId` | - |
| GET /inventory-receipts/:receiptId | R | getInventoryReceipt -> same (323) | - |
| POST /inventory-receipts | C | createInventoryReceipt (426) | receipts, receipt_items |
| PATCH /inventory-receipts/:receiptId | U | updateInventoryReceipt (480), DRAFT only | receipts, receipt_items |
| PATCH /inventory-receipts/:receiptId/files | U | updateInventoryReceiptFiles, body `{fileIds}` is the whole list (max 20), any status except CANCELLED (E098, POSTED allowed), UploadType INVENTORY_RECEIPT_DOCUMENT; removing a file only unlinks it; detail returns `files`, separate from IQC evidence | inventory_receipt_files, files.linked_at |
| DELETE /inventory-receipts/:receiptId | D | deleteInventoryReceipt (549), DRAFT, hard delete | receipts |
| POST .../:receiptId/confirm | U | confirmInventoryReceipt (559) | receipts, quality_inspections |
| POST .../:receiptId/post | U | postInventoryReceipt (642) | receipts, balances, transactions, payment_requests, production_jobs/orders(+logs), ncrs |
| POST .../:receiptId/cancel | U | cancelInventoryReceipt (860) | receipts, quality_inspections |
| GET .../:receiptId/export-pdf | R | exportInventoryReceiptPdf (290): PDF BM 09-01 A4 portrait; signatures = creator, first non-cancelled IQC inspector (`INVENTORY_RECEIPT`), poster; PO / Lý do via `resolvePoOrReason`, PO codes from receipt lines, supplier or customer block | - |
| GET .../:receiptId/related-notes | R | PurchaseNotesService.getChainNotesFromReceipt | - |
| GET /inventory-issues | R | getInventoryIssues (91) | - |
| GET /inventory-issues/export | R | exportInventoryIssues: same filters as the list, no paging, Excel; max 10.000 rows else E336; declared before `:issueId` | - |
| GET /inventory-issues/:issueId | R | getInventoryIssue (249), returns `postNote` + `files` | - |
| GET .../:issueId/export-pdf | R | exportInventoryIssuePdf (295): PDF BM 09-02 A4 portrait; signatures = creator, requisition approver, poster; requisition code, PO / Lý do via `resolvePoOrReason`, requester = requisition creator | - |
| POST /inventory-issues | C | createInventoryIssue (264) | issues, issue_items |
| PATCH /inventory-issues/:issueId | U | updateInventoryIssue (291) | issues, issue_items |
| DELETE /inventory-issues/:issueId | D | deleteInventoryIssue (321) | issues |
| POST .../:issueId/post | U | postInventoryIssue (358), optional body `{note, fileIds}` (UploadType INVENTORY_ISSUE_EVIDENCE, `linkFiles` before the tx) | issues (`post_note`), inventory_issue_files, balances, transactions, requisitions |
| POST .../:issueId/cancel | U | cancelInventoryIssue (403) | issues, requisitions |
| GET /inventory-requisitions | inventory-requisitions:read | getInventoryRequisitions (72); `startDate`/`endDate` filter `requisitionDate` by Vietnam day (`startOfVnDay` / `exclusiveEndOfDay`) | - |
| GET /inventory-requisitions/lines | :read | RequisitionLinesService.getRequisitionPickerLines (lines.service 109); declared before `:requisitionId` | - |
| GET .../:requisitionId | :read | getInventoryRequisition (150) | - |
| GET .../:requisitionId/export-pdf | :read | InventoryRequisitionPdfService.exportInventoryRequisitionPdf (pdf.service 31): PDF BM 09-06 A4 portrait; signatures = creator + approver; PO / Lý do = order `buyerPoNo` for PRODUCTION, `reason` otherwise | - |
| POST /inventory-requisitions | :create | createInventoryRequisition (185); body `requisitionDate` is an ISO instant (UTC; the web form defaults to now and sends the picked Vietnam wall-clock time as UTC), stored in a `timestamp` column; approve copies its Vietnam day to the PXK `issueDate` (`vnDateOf`) | requisitions, requisition_items |
| PATCH .../:requisitionId | :update | updateInventoryRequisition (233); REJECTED reopens to DRAFT | requisitions, requisition_items |
| DELETE .../:requisitionId | :delete | deleteInventoryRequisition (270), DRAFT only | requisitions |
| POST .../:requisitionId/send | :update | sendInventoryRequisition (292) | requisitions |
| POST .../:requisitionId/approve | :approve | approveInventoryRequisition (318) | requisitions, issues, issue_items |
| POST .../:requisitionId/reject | :approve | rejectInventoryRequisition (374) | requisitions |
| POST .../:requisitionId/cancel | :update | cancelInventoryRequisition (455) | requisitions, issues |
| GET /inventory-adjustments | R | getInventoryAdjustments (47) | - |
| GET .../:adjustmentId | R | getInventoryAdjustment (100) | - |
| POST /inventory-adjustments | C | createInventoryAdjustment (122) | adjustments, adjustment_items |
| PATCH .../:adjustmentId | U | updateInventoryAdjustment (147) | adjustments, adjustment_items |
| DELETE .../:adjustmentId | D | deleteInventoryAdjustment (172) | adjustments |
| POST .../:adjustmentId/post | U | postInventoryAdjustment (183) | adjustments, balances, transactions |
| POST .../:adjustmentId/cancel | U | cancelInventoryAdjustment (236) | adjustments, balances, transactions (reversal) |
| GET /inventory-products | R | getInventoryProducts (62), FG ACTIVE | - |
| GET /inventory-products/export | R | exportInventoryProducts, xlsx of the list filters; E336 above 10,000 rows | - |
| GET /inventory-products/:itemId/ledger | R | getProductLedger (138) | - |
| GET /inventory-supplies | R | getInventorySupplies (55), SUPPLY; rows carry `itemCategory` | - |
| GET /inventory-supplies/export | R | exportInventorySupplies: same filters and `asOfDate` as the list, no paging, Excel with onHand / issuable / reserved / BOM / available / status; max 10.000 rows else E336 | - |
| GET /inventory-supplies/:itemId/held-requisitions | R | getHeldRequisitions (133): `APPROVED` requisitions holding the item (`heldRequisitionLinesSubquery`, same `HOLDING_STATUS` as `reserved`), filters `q`/`departmentId`/`type`, returns `totalQuantity` of the whole filtered set; E007 404 when not an active SUPPLY | requisitions, requisition_items, jobs, orders, departments, users |
| GET /inventory-supplies/import-template | inventory:import | InventorySupplyImportService.downloadImportTemplate (67): xlsx prefilled with ACTIVE SUPPLY items + current balance | - |
| POST /inventory-supplies/import | inventory:import | importStock (104): rows parsed by web (actual qty as string), all-or-nothing (E321 with per-row `details`), locks balances FOR UPDATE by itemId, delta = actual − locked balance, up to 2 PDC (INCREASE/DECREASE, STOCKTAKE) via `InventoryAdjustmentsService.createPostedAdjustment` (adjustments.service 252, created POSTED); returns `{documents, unchangedCount}` | adjustments, adjustment_items, balances, transactions |
| GET /supplier-returns | R | getSupplierReturns (51) | - |
| GET /supplier-returns/summary | R | getSupplierReturnSummary -> `SupplierReturnsSummaryService.getSummary` (`supplier-returns-summary.service.ts:20`): `groupBy` status (default, count and `totalQuantity` per status) \| supplier (`limit` default 20, max 50, applies only here); optional `status`, `startDate`/`endDate` on `returnDate`; MCP tool `inventory_supplier_return_summary` (catalog file `purchasing.catalog.ts`); declared before `:supplierReturnId` | - |
| GET /supplier-returns/:supplierReturnId | R | getSupplierReturn (194) | - |
| GET .../:supplierReturnId/export-pdf | R | `SupplierReturnPdfService.exportSupplierReturnPdf` (`supplier-return-pdf.service.ts`): PDF BM 09-08 A4 portrait, one line per document; signatures = QC `createdBy`, confirm `postedBy/At`, approval = IQC `approvedBy/At`; converted qty always `-` (not stored) | - |
| PATCH .../:supplierReturnId | U | updateSupplierReturn (233), DRAFT, note only | supplier_returns, quality_inspections(+_results).dispositionNote |
| POST .../:supplierReturnId/post | U | postSupplierReturn (336) | supplier_returns, supplier_return_files, balances, transactions, outsourcing_orders, production_job_operations, quality_inspections |

No supplier-return create/cancel route (DRAFT is born in `createFromIqcDisposition`, `supplier-returns.service.ts:286`). No requisition "issue" route: the PXK is created at approve.

## 3. State flows

Ledger (`inventory-posting.service.ts`): `postDocument` :47 loops `applyLine` :95: SELECT balance FOR UPDATE -> new qty < 0 throws E106 (:107) -> upsert `inventory_balances` -> INSERT `inventory_transactions` (append-only; referenceType + referenceId polymorphic, no FK). `reverseDocument` :66 re-reads transactions by reference and writes opposite-sign ADJUSTMENT_IN/OUT; used only by adjustment cancel. DB checks: balance qty >= 0; transaction sign must match type. Reference types: INVENTORY_RECEIPT/ISSUE/ADJUSTMENT, SUPPLIER_RETURN, plus legacy OUTSOURCING_ORDER/RECEIPT (outsourcing no longer posts stock).

Status enum (`inventory-documents.ts`): DRAFT, PENDING_IQC, IQC_COMPLETED, PENDING_RECEIPT, POSTED, CANCELLED. Receipt type -> ledger type (`receiptTypeTransactionType`, receipts.service:96): PURCHASE, RETURN, OTHER -> RECEIPT; PRODUCTION -> PRODUCTION_IN. Issue (`issues.service:54`): SALES, RETURN -> ISSUE; PRODUCTION -> PRODUCTION_OUT. Adjustment (`adjustments.service:32`): INCREASE -> ADJUSTMENT_IN, DECREASE -> ADJUSTMENT_OUT. No OUTSOURCING receipt type.

Receipt:
  DRAFT --confirm (559)--> PENDING_RECEIPT, or PENDING_IQC if requiresIqc (creates one IQC per receipt line via IqcService.createInspectionsFromReceipt, each carrying its own purchase_order_id and inventory_receipt_item_id; supplier_returns copy the line id, so returned qty is netted per receipt line in `getReturnedQuantityByReceiptItemId`, PO received qty and the ledger)
  PENDING_IQC <-> IQC_COMPLETED by `syncReceiptIqcStatus` (write.ts:146; called from iqc.service.ts:397/886/987 and iqc.write.ts:63)
  PENDING_RECEIPT | PENDING_IQC | IQC_COMPLETED --post (642)--> POSTED; IQC states need all IQC COMPLETED else E153 (1323). `buildReceiptPostingLines` (824) nets out POSTED supplier returns and drops lines <= 0.
  Not POSTED --cancel (860)--> CANCELLED (`cancelReceiptInspections`, iqc.write.ts:99, same tx: cancels all IQC of the receipt and its DRAFT supplier returns); POSTED = E289 (reverse through supplier return); a POSTED supplier return of this receipt = E290 (iqc.write.ts:114, checked before any cancel write)
  Confirm gates: PO ORDERED (1039); cumulative qty per PO line <= ordered (1118); PRODUCTION: `ensureProductionReceiptOqcCleared` (1182).
  Post side effects: PO linked -> `PaymentRequestsService.createIfOrderCompleted` (691); PRODUCTION with job -> `closeJobIfFullyReceived` (714).

### Production receipt and job closure
  OQC confirm (oqc.service.ts:627, per passed lot) or `closeJobIfQcCovered` (oqc.query.ts:277, job -> WAITING_DELIVERY)
   -> `createProductionReceiptForJob` (write.ts:82): inserts receipt straight at PENDING_RECEIPT for qty = target - confirmed PRODUCTION qty - receipt-shortage qty (`getReceiptShortageQtyByJobId`) (idempotent; no DRAFT, no confirm step)
   -> warehouse `post` (FG controller only, optional body `PostFinishedGoodsReceiptReqDto.lines` `{receiptItemId, actualQuantity, note}`; `applyCountedQuantities` for PRODUCTION receipts: actual > ordered E332 400, short without note E333 400, duplicate `receiptItemId` E100; short line qty is overwritten with the counted qty and `createNcrFromReceiptShortage` opens an NCR, originType RECEIPT, in the same tx) -> `closeJobIfFullyReceived`: job WAITING_DELIVERY and received + NCR-transferred qty (`getNcrTransferredQtyByJobId`, ncrs.query.ts:23) >= job.quantity -> job COMPLETED + job log -> all sibling JOBs COMPLETED -> LSX COMPLETED + log -> if ncrId `closeNcrIfProductionOrdersDone` (ncrs.write.ts:143). UPDATE guarded by `status = WAITING_DELIVERY` to avoid duplicate logs.

Issue: DRAFT --post (346)--> POSTED (PRODUCTION type needs no pending IQC else E203, `hasPendingIqcForItems` iqc.query.ts:23 (IQC CANCELLED by a cancelled source receipt does not count); sets linked requisition ISSUED); DRAFT --cancel (403)--> CANCELLED (cancels linked requisition). POSTED immutable. SALES issues linked to a DO (`outboundOrderId`) are created DRAFT by `OutboundOrdersService.approveOutboundOrder`; posting one (`postInventoryIssue`:378) delivers the DO and runs `closeOrdersIfFullyDelivered`, cancelling it (`cancelInventoryIssue`:487, needs `outbound:update` too) cancels the DO, and update/delete are blocked (E319).

Requisition (own enum, SUPPLY items only):
  DRAFT --send (292)--> PENDING_APPROVAL --approve (318)--> APPROVED --PXK post--> ISSUED
  approve: locks balances (`getInventoryBalancesForUpdate`, item-stock.query.ts:15), revalidates, creates DRAFT PXK (`createIssueForRequisition` 406, PRODUCTION type), no ledger write
  PENDING_APPROVAL --reject (374)--> REJECTED --send or edit--> PENDING_APPROVAL/DRAFT
  cancel (455) from DRAFT/PENDING/APPROVED/REJECTED, also cancels the PXK. Only APPROVED holds stock (`HOLDING_STATUS`, requisitions.query.ts:16).

Adjustment: DRAFT --post (183)--> POSTED; DRAFT|POSTED --cancel (236)--> CANCELLED (POSTED -> `reverseDocument`).

Supplier return: IQC confirm with SORT/RETURN disposition (iqc.service.ts:840) -> DRAFT; IQC line waits IN_PROGRESS (`IqcStatus.WAITING_RETURN` in service code, label "Chờ trả NCC" in the export). `postSupplierReturn` (336) -> POSTED:
  1. `shouldPostStock` (460): ledger ISSUE (negative) unless origin is OS-IN or the source receipt is not yet POSTED.
  2. OS-IN origin: `recomputeAffectedOutsourcing` (413) -> `recomputeOutsourcingOrderStatus` (outsourcing-orders.query.ts:190) + `recomputeOutsourcedOperationProgress` (production-jobs.query.ts:106): returned qty is deducted from OS-IN received qty/quota, so OS-OUT status and operation completedQuantity can regress (COMPLETED -> PARTIAL/SENT).
  3. `completeIqcAfterSupplierReturn` (iqc.write.ts:32): IQC IN_PROGRESS -> COMPLETED, `syncReceiptIqcStatus`, `closeJobIfQcCovered`.
  Receipt side: `getReturnedQuantityByReceiptItemId` (supplier-returns.query.ts:15) sums POSTED returns to net the receipt post.

## 4. Key rules and errors (`src/constants/error-code.constant.ts`)

- Generic: E096 not found (receipts 342/1348, issues 247/569), E098 bad status transition (receipts 570/657/868/1370; issues 351/408/602), E100 item not found, E107 invalid reference (receipts 972/1203; issues 504/554), E106 insufficient stock, E137 supplier return not found (service 214/242/496).
- Receipt: E151 no lines (585); E152 IQC source unresolved (1318; OTHER exempt); E153 IQC not completed (1330); E154 over PO line qty (1161); E179 PRODUCTION needs productionJobId (1035); E196 OQC/IQC not cleared or qty > passed OQC (1219/1232/1235); E197 > job.quantity (1239); E209 final-assembly OQC missing (1223); E253 supplier xor customer (1023); E289 POSTED not cancellable (873); E290 cancel blocked by a POSTED supplier return of the receipt (`cancelReceiptInspections`, iqc.write.ts:114); E293 OTHER needs reason, E294 OTHER forbids supplier/customer/job/PO line; E334 lines of POs from different suppliers; E336 Excel export of a list over 10.000 rows (suppliers, receipts, issues, supplies; `ensureExportWithinLimit`); E335 `receiptDate` outside today-7..today in VN time (`ensureReceiptDateAllowed`, `MAX_RECEIPT_BACKDATE_DAYS = 7`; create always, update only when the date changes; auto-created PRODUCTION receipts and confirm/post are not checked); E315 PO line with quotation unit needs quotationQuantity (1107); E121/E123/E145 PO or PO line not found / not ORDERED. `reason` saved only for OTHER and RETURN (`effectiveReason` 977).
- Issue: E203 pending IQC (363); E234 manual PRODUCTION issue (590); E235 deleting a PXK generated by a requisition (330).
- Requisition: E223 not found; E224 not editable/cancellable; E225 not PENDING_APPROVAL (332/389); E227 no lines (341); E228 duplicate item; E229 item not SUPPLY; E230 item not in job BOM; E231 qty > on-hand minus held (615); E232 qty > remaining BOM (624); E233 PRODUCTION needs job (522); E087 job PENDING (575); E007 item not found. All line checks in `validateRequisitionLines` (535), run at create/update/approve.
- Adjustment: E261 duplicate item (308); E151 empty at post (202).
- Stock import: E321 rows invalid (422, `details` "Dòng N": unknown code, ambiguous/unknown revision, not SUPPLY, INACTIVE, duplicate item, quantity not `^\d{1,12}([.,]\d{1,3})?$`) or > 1000 rows (no details). Permission `inventory:import` (super admin only until granted).
- Stock: available = onHand - held - remaining BOM demand (`stockSqlFragments`, available-quantity.query.ts:14); filter `StockStatus` NORMAL/WARNING/SHORTAGE (`inventory.constant.ts`). FG list reserved = outbound-order held qty (inventory-products.service.ts:62). Stock card `balanceAfter` = window sum over full history, date filter applied after (`product-ledger.query.ts:10`).
- Concurrency: post/cancel lock the document row FOR UPDATE (`getInventoryReceiptForUpdate` 1337 and siblings).

## 5. Cross-domain links

- Receipt responses expose `purchaseOrders[]` (derived from lines); the detail line DTO also carries `purchaseOrder` (the line's PO). There is no header PO.
- purchase-orders: receipts need PO ORDERED; received qty = POSTED receipt lines (`getReceivedQuantityByPurchaseOrderItemId`, purchase-orders.query.ts:130); PO cancel cancels DRAFT receipts (`cancelLinkedDocuments`, purchase-orders.service.ts:773); payment-requests.service.ts:631 on post.
- iqc/oqc: IQC created at confirm; `getJobQcCoverage` (oqc.query.ts:213) and `getPassedOqcQuantityByJobId` (:173) gate PRODUCTION receipts. `IqcModule` imports `SupplierReturnsModule`; IQC/OQC avoid importing `InventoryReceiptsModule` (hence plain functions).
- production-jobs/orders/ncrs: `production_job_issues` = BOM demand for requisitions; receipt post closes JOB, LSX, NCR.
- outsourcing: supplier returns from OS-IN change OS-OUT status and operation progress; see outsourcing codemap (`outsourcing-*` schemas).
- outbound-orders: DO approval creates a DRAFT SALES issue (`inventory_issues.outboundOrderId`) that the warehouse posts; `outboundHeldQuantityByItemSubquery` feeds FG reserved; see outbound codemap.
