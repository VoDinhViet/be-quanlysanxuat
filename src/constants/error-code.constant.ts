export enum ErrorCode {
  // Common Validation
  V000 = 'common.validation.error',

  // Validation
  V001 = 'user.validation.is_empty',
  V002 = 'user.validation.is_invalid',

  // Error
  E001 = 'credential.error.username_or_email_exists',
  E002 = 'credential.error.not_found',
  E003 = 'credential.error.email_exists',
  E004 = 'credential.error.invalid_credentials',
  E005 = 'user.error.code_exists',
  // Chưa từng có nơi ném — dự phòng ở thiết kế `products` cũ, không sống lại ở `items`.
  //
  E006 = 'item.error.locked',
  E007 = 'item.error.not_found',
  // Trùng cặp `(code, revision)`, không phải `code` riêng lẻ — cùng `code` được phép ở nhiều
  // `revision` khác nhau (`docs/CODEMAPS/product-structure.md`).
  E008 = 'item.error.code_exists',
  E009 = 'business_partner.error.not_found',
  // E010 (product_group.error.not_found) stays reserved — nhóm hàng hoá (product_groups/
  // material_groups) bị bỏ hẳn khi gộp `items`; `type` là thứ
  // duy nhất phân loại.
  E011 = 'unit.error.not_found',
  E012 = 'user.error.not_found',
  E013 = 'user.error.id_number_exists',
  E014 = 'department.error.not_found',
  E015 = 'position.error.not_found',
  E016 = 'upload.error.invalid_file',
  E017 = 'upload.error.file_too_large',
  E018 = 'user.error.resigned',
  // Suppliers domain. Retired when the module was removed earlier on 2026-07-20, then restored
  // with their original meanings when it was rolled back the same day — so no client ever saw
  // these codes point at anything else.
  E019 = 'supplier.error.not_found',
  E020 = 'supplier.error.code_exists',
  E021 = 'supplier_group.error.not_found',
  E022 = 'supplier.error.tax_code_exists',
  // Only throw site is SuppliersService (country ref on a supplier).
  E023 = 'country.error.not_found',
  E024 = 'business_partner.error.code_exists',
  E025 = 'business_partner.error.tax_code_exists',
  E026 = 'partner_group.error.not_found',
  E027 = 'role.error.not_found',
  E028 = 'role.error.code_exists',
  E029 = 'role.error.in_use',
  E030 = 'role.error.system_readonly',
  E031 = 'role.error.invalid_permission',
  E032 = 'user.error.no_credential',
  E033 = 'auth.error.forbidden',
  E034 = 'role.error.elevation_forbidden',
  // E035 (material.error.not_found) and E036 (material.error.code_exists) stay reserved —
  // `materials` merged into `items`; `E007`/`E008` cover the same cases now.
  //
  // E037 (material_group.error.not_found) stays reserved — nhóm hàng hoá bỏ hẳn, cùng lý do E010.
  // E038/E039 (material_group.error.code_exists/in_use) stay reserved with their original
  // meanings — the resource they'd guard no longer exists.
  // E040 (material.error.partner_required) stays reserved — `MaterialType` (INTERNAL/PARTNER) bị bỏ
  // khi gộp `items`; `partnerId` giờ là field tự do, không còn ràng buộc theo `type`.
  // E041 (material.has_transactions) stays reserved — xoá item giờ luôn là soft delete
  // (`deletedAt`), không còn kiểm "đang được dùng" trước khi xoá, cùng khuôn `businessPartners`/`orders`/
  // `suppliers`.
  E042 = 'file.error.not_found',
  // E043 (unit.error.scope_mismatch) stays reserved — `unit_scopes` bị bỏ, đơn vị tính giờ dùng
  // được cho mọi item.
  // Nghỉ hưu — download URL không còn ký/hết hạn (public link vĩnh viễn), không còn throw site
  // nào. Giữ comment, không tái sử dụng số.
  E044 = 'file.error.invalid_signature',
  E045 = 'file.error.url_expired',
  E046 = 'operation.error.not_found',
  E047 = 'operation.error.code_exists',
  // E048/E049 (product_revision not_found/number_exists) stay reserved — the product-revisions
  // module was removed in favor of whole-item copy/clone (`POST /items/:id/copy`); no current
  // throw site uses them.
  // Mã `bom_item.*`/`bom_operation.*` còn dùng giữ tên cũ để web khỏi đổi bản dịch.
  // Dòng BOM (`bom_lines`) không tồn tại.
  E050 = 'bom_item.error.not_found',
  // E051–E054 và E056: nghỉ hưu ở VĐ05 cùng cây `bom_items` (Part); không tái sử dụng số.
  E051 = 'bom_item.error.parent_not_found',
  E052 = 'bom_item.error.parent_is_leaf',
  E053 = 'bom_item.error.item_not_wip',
  E054 = 'bom_item.error.cycle_detected',
  // Sản phẩm con phải có định mức nguyên; vật tư được lẻ.
  E055 = 'bom_item.error.quantity_not_integer',
  E056 = 'routing_operation.error.not_found',
  E057 = 'order.error.not_found',
  // Nghỉ hưu — `orders.code` không còn nhận giá trị tay từ client, luôn sinh qua
  // `generateDocumentCode` (`docs/CODEMAPS/architecture.md`). Giữ comment, không tái sử dụng số.
  E058 = 'order.error.code_exists',
  // BusinessPartner/staff/item refs on an order. Retired when the module was pared down to a header-only
  // table on 2026-07-27, restored with their original meanings the same day when the module was
  // re-expanded — so no client ever saw these codes point at anything else.
  E059 = 'order.error.partner_not_found',
  E060 = 'order.error.staff_not_found',
  E061 = 'order.error.item_not_found',
  // E062 (routing_operation.error.bom_item_not_found) stays reserved. E063: nghỉ hưu ở VĐ05.
  E063 = 'bom_operation.error.leaf_node',
  // `positionId` on a user create/update exists (E015 already passed) but doesn't belong to the
  // effective `departmentId` (the one sent, or the user's current one when only one of the pair
  // is being changed).
  E064 = 'position.error.department_mismatch',
  // A write (PATCH/DELETE) on an order that has reached a terminal state — `COMPLETED` or
  // `CANCELLED`. Every other status (`CONFIRMED`, `IN_PROGRESS`) stays editable.
  E065 = 'order.error.not_editable',
  // Gửi duyệt hoặc duyệt đơn không có dòng `NORMAL` nào (đơn rỗng sinh LSX `COMPLETED` không Job).
  E066 = 'order.error.no_items',
  // E067-E073 (stock_receipt.error.*: not_found, code_exists, product_not_found,
  // product_not_finished_good, insufficient_stock, invalid_order_item, reason_type_mismatch) stay
  // reserved — the whole `stock_receipts`/`stock_receipt_items` design (single-table receipt with
  // a `subject`+`type`+`reason` triple) was replaced 2026-08-04 by `inventory_receipts`/
  // `inventory_issues` + a posted ledger. No
  // current throw site uses them; the successor codes are E096-E100/E106-E107.
  // `POST /orders/:orderId/approve` or `/reject` called on an order whose status isn't
  // PENDING_CONFIRMATION — only an order actually submitted for approval can be approved/rejected.
  E074 = 'order.error.invalid_approval_state',
  // Client tried to set `status: AWAITING_PRODUCTION`/`REJECTED` directly via `POST orders`/
  // `PATCH /orders/:orderId` — both are only reachable through `OrdersService.approveOrder`/
  // `rejectOrder` (director-level `orders:approve` permission), never a plain create/update.
  E075 = 'order.error.status_not_settable_directly',
  // `POST /production-orders/:productionOrdersId/approve` gọi trên một LSX mà PO gốc không còn
  // `AWAITING_PRODUCTION`. Trước 2026-07-30 (bản `PATCH`/`issue` cũ) cùng ý nghĩa nhưng không có
  // nhánh throw nào — sống lại cùng luồng duyệt LSX mới.
  E076 = 'production_order.error.order_not_approved',
  // Dự phòng — gắn với "Tạo LSX" (`issueProductionOrders`) đã bỏ 2026-07-30. Luồng thay thế
  // (`approveProductionOrder`) dùng `E083` cho ca tương đương, không tái dùng mã này.
  E077 = 'production_order.error.already_issued',
  // `PATCH /production-orders/:productionOrdersId` gửi `orderItemId` không thuộc chính LSX đó.
  // Trước 2026-07-30 gắn với `PATCH` "Lưu lại" cũ (đã bỏ), không có nhánh throw — sống lại cùng
  // route `updateProductionOrder` mới (khác khoá tra cứu + semantics partial, xem
  // `docs/CODEMAPS/production.md`).
  E078 = 'production_order.error.invalid_order_item',
  // Dự phòng — gắn với `POST /production-orders/:orderId/issue` đã bỏ 2026-07-30.
  E079 = 'production_order.error.no_items',
  // `PATCH /orders/:orderId` cố replace `items` trên một đơn mà LSX (`production_orders`, header)
  // đã tồn tại (kể cả `PENDING` hay `APPROVED`) — một khi đã sinh LSX, cơ cấu mặt hàng đã chốt
  // làm đầu vào sản xuất, sửa `order_items` sẽ làm mồ côi hoặc sai lệch kế hoạch sản xuất.
  E080 = 'order.error.items_locked_by_production',
  // Header `production_orders` không tồn tại cho một PO đang trong phạm vi LSX — về lý thuyết
  // không xảy ra vì `OrdersService.approveOrder` luôn seed header cùng lúc duyệt PO; giữ như một
  // chốt chặn dữ liệu bất nhất, không phải luồng nghiệp vụ bình thường.
  E081 = 'production_order.error.not_found',
  // `GET /production-jobs/:jobId` với id không tồn tại.
  E082 = 'production_job.error.not_found',
  // `POST /production-orders/:productionOrdersId/approve` gọi trên một LSX không còn `PENDING`
  // (đã `APPROVED` từ trước) — duyệt chỉ hợp lệ một lần.
  E083 = 'production_order.error.invalid_approval_state',
  // `PATCH /production-orders/:productionOrdersId` gọi trên một LSX không còn `PENDING` (đã
  // `APPROVED`) — sửa số lượng sản xuất chỉ hợp lệ trước khi chốt LSX.
  E084 = 'production_order.error.not_editable',
  // E085/E086 (stock_receipt.error.material_not_found/line_target_mismatch) stay reserved —
  // retired with E067-E073, same reason.
  // `start` gọi trên một Job đang không ở trạng thái hợp lệ cho hành động đó (xem sơ đồ chuyển
  // trạng thái ở `docs/CODEMAPS/production.md`, mục Lifecycle).
  E087 = 'production_job.error.invalid_status_transition',
  // Nghỉ hưu 2026-08-25 — thay bằng `E252` (so cả `completedQuantity + rejectedQuantity`, bao luôn
  // trường hợp cũ vì `rejectedQuantity >= 0`) khi thêm SL NG cho `updateProductionJobOperation`.
  // Giữ comment, không tái sử dụng số.
  E088 = 'production_job_operation.error.completed_exceeds_planned',
  // E089 (production_job.error.empty_report) vẫn để trống — không còn nơi ném, dự phòng nếu sau
  // này hồi sinh báo sản lượng ở mức Job.
  // `PATCH /orders/:orderId` gọi trên một đơn đang `PENDING_CONFIRMATION` — đơn đang chờ Giám đốc
  // duyệt/từ chối, khoá để tránh đổi dữ liệu ngay trong lúc chờ duyệt. Khác `E074` (ném ở route
  // approve/reject khi đơn *không* ở trạng thái này).
  E090 = 'order.error.locked_pending_confirmation',
  // `jobOperationId` trên `POST /production-execution/operations/:jobOperationId/reports` không
  // tồn tại.
  E091 = 'production_job_operation.error.not_found',
  // E092 (warehouse.error.not_found) stays reserved — bảng `warehouses` bỏ hẳn, hệ thống chỉ 1 kho
  // vật lý duy nhất.
  // E093 (warehouse.error.code_exists) stays reserved — cùng lý do E092.
  // E094 (warehouse.error.inactive) stays reserved — warehouses.status (ACTIVE/INACTIVE) bỏ hẳn
  // trước cả khi bỏ bảng, kho hoạt động 24/7 nên không có khái niệm đóng/mở; check nó từng bảo vệ
  // không còn tồn tại.
  // E095 (warehouse.error.in_use) stays reserved — cùng lý do E092.
  // Dùng chung cho `inventory_receipts`/`inventory_issues`/`inventory_adjustments` — phiếu không
  // tồn tại.
  E096 = 'inventory_document.error.not_found',
  // Nghỉ hưu — `code` không còn cho client tự truyền trên `create`, luôn server tự sinh qua
  // `generateDocumentCode`. Giữ số, không tái sử dụng.
  E097 = 'inventory_document.error.code_exists',
  // `PATCH`/`DELETE`/`post` gọi trên phiếu không còn `DRAFT`, hoặc `cancel` gọi trên phiếu đã
  // `CANCELLED` — dùng chung cho `inventory_receipts`/`inventory_issues`/`inventory_adjustments`.
  E098 = 'inventory_document.error.invalid_status_transition',
  // E099 (inventory_document.error.item_target_mismatch) stays reserved — dòng phiếu giờ chỉ có
  // một `itemId` (không còn cặp `productId`/`materialId` + `itemType`), nên "sai target" bất khả
  // thi.
  // `itemId` trên dòng phiếu không tồn tại.
  E100 = 'inventory_document.error.item_not_found',
  E101 = 'class.error.teacher_not_found',
  E102 = 'class.error.invalid_teacher_assignment',
  E103 = 'class.error.forbidden',
  E104 = 'class.error.unique_code_generation_failed',
  E105 = 'class.error.not_found',
  // `post` (nhập hoặc xuất) sẽ làm `inventory_balances.quantity` của một mặt hàng xuống dưới 0 —
  // đánh số tiếp sau E100, nhảy qua khối E101-E105 (dead code của sản phẩm khác) để không tái
  // dùng số đã cấp phát.
  E106 = 'inventory_document.error.insufficient_stock',
  // Tham chiếu tuỳ chọn trên phiếu (`supplierId`/`purchaseRequestId`/`productionOrderId`/
  // `productionJobId`/`departmentId`/`requestedBy`/`orderItemId`) không tồn tại.
  E107 = 'inventory_document.error.invalid_reference',
  // E108 (bom_material.error.not_found) stays reserved.
  // Công đoạn sản phẩm (`product_operations`) không tồn tại hoặc không thuộc sản phẩm.
  E109 = 'bom_operation.error.not_found',
  // Retired: `POST /items/:itemId/copy` từng chặn SUPPLY; nay copy vật tư được phép — không tái dùng số.
  E110 = 'item.error.cannot_copy_supply',
  // Vật tư không có BOM hay công đoạn; chỉ sản phẩm (FG) mới có.
  E111 = 'item.error.supply_not_allowed',
  E112 = 'purchase_request.error.not_found',
  E113 = 'purchase_request_item.error.not_found',
  E114 = 'purchase_request.error.not_editable',
  E115 = 'purchase_request_item.error.last_item',
  E116 = 'purchase_request.error.invalid_approval_state',
  E117 = 'purchase_quotation.error.not_found',
  E118 = 'purchase_quotation.error.invalid_status_transition',
  E119 = 'purchase_quotation_item.error.not_found',
  E120 = 'purchase_quotation.error.missing_unit_price',
  E121 = 'purchase_order.error.not_found',
  E122 = 'purchase_order.error.invalid_status_transition',
  E123 = 'purchase_order_item.error.not_found',
  E124 = 'purchase_order.error.has_posted_receipts',
  E125 = 'purchase_ledger.error.line_not_purchasable',
  // Nghỉ hưu — dành cho `POST /purchase-ledger/:id/cancel` thuộc thiết kế 7-trạng-thái ban đầu,
  // chưa từng triển khai (`purchase-ledger` chỉ có `GET`, `docs/CODEMAPS/purchasing.md`). Giữ
  // comment, không tái sử dụng số.
  E126 = 'purchase_ledger.error.line_already_ordered',
  // Hai dòng cùng `purchaseRequestItemId` trong một payload tạo báo giá/đơn mua.
  E128 = 'purchase_quotation.error.duplicate_request_item',
  // Khác `E128`: E128 là trùng dòng ĐXMH giữa các dòng của một báo giá; E129 là trùng NCC giữa các
  // mục con (nhiều NCC chào giá) của cùng một dòng vật tư.
  E129 = 'purchase_quotation.error.duplicate_item_supplier',
  // Gửi duyệt khi một dòng vật tư chưa có NCC nào.
  E130 = 'purchase_quotation.error.item_without_supplier',
  // Gửi duyệt khi báo giá không có dòng vật tư nào.
  E131 = 'purchase_quotation.error.no_items',
  // Duyệt khi còn dòng vật tư chưa chọn đúng một NCC thắng thầu.
  E132 = 'purchase_quotation.error.supplier_not_selected',
  // Huỷ báo giá đã duyệt khi PO do nó sinh ra đã chuyển `ORDERED`.
  E133 = 'purchase_quotation.error.order_already_placed',
  // Xác nhận đặt hàng khi PO chưa có ngày giao dự kiến.
  E134 = 'purchase_order.error.missing_expected_date',
  // Xác nhận đặt hàng khi còn dòng chưa có đơn giá. Khác `E120` (cùng nghĩa nhưng ở báo giá).
  E135 = 'purchase_order.error.missing_unit_price',
  E136 = 'purchase_order.error.assigned_user_not_found',
  E137 = 'supplier_return.error.not_found',
  E138 = 'iqc_inspection.error.not_found',
  // `result = PASS` không được kèm `disposition` trên `POST /iqc` (tạo tay) và
  // `POST /iqc/:iqcId/confirm` — DB còn giữ `chk_qc_requests_disposition_requires_fail` làm chốt
  // chặn cuối.
  E139 = 'iqc_inspection.error.disposition_not_allowed_for_pass',
  // Nghỉ hưu — cùng lý do `E097`: `code` không còn cho client tự truyền trên `create`.
  E140 = 'iqc_inspection.error.code_exists',
  // Nghỉ hưu — `confirm` giờ lưu lại được nhiều lần (không còn dùng-một-lần), điều kiện chặn duy
  // nhất chuyển sang `E159`. Giữ comment, không tái sử dụng số.
  E141 = 'iqc_inspection.error.already_inspected',
  // Nghỉ hưu — bảng AQL nay chỉ là gợi ý hiển thị (Ac/Re tham khảo), tra hụt không còn được phép
  // chặn `confirm` nữa (QC tự chọn PASS/FAIL). Giữ comment, không tái sử dụng số.
  E142 = 'iqc_inspection.error.invalid_aql_combination',
  // Nghỉ hưu — `POST /iqc/:iqcId/resolve` đã gộp vào `confirm`, không còn transition riêng nào để
  // chặn ở trạng thái `PENDING`. Giữ comment, không tái sử dụng số.
  E143 = 'iqc_inspection.error.not_pending',
  // `PATCH /iqc/:iqcId` (sửa lại thông tin ngữ cảnh sau confirm) khi `status` còn `NOT_INSPECTED`
  // — dòng phải confirm qua AQL sampling trước đã mới có gì để sửa.
  E144 = 'iqc_inspection.error.not_yet_confirmed',
  // Nhập kho gắn `purchaseOrderId` khi PO chưa `ORDERED` (còn `DRAFT` hoặc đã `CANCELLED`).
  E145 = 'purchase_order.error.not_ordered',
  // Lập ĐXMH tay không kèm dòng nào. Khác `E131` (cùng nghĩa nhưng ở báo giá).
  E146 = 'purchase_request.error.no_items',
  // Hai dòng cùng `itemId` trong một ĐXMH. Khác `E128`: E128 là trùng dòng ĐXMH giữa các dòng
  // của một báo giá.
  E147 = 'purchase_request_item.error.duplicate_item',
  // Dòng ĐXMH trỏ vật tư không phải SUPPLY. Nghịch đảo của `E111`, nơi SUPPLY mới là loại
  // bị cấm.
  E148 = 'purchase_request_item.error.item_not_supply',
  // Dòng ĐXMH phân bổ vào một vật tư nhưng itemId của nó khác itemId của dòng báo giá chứa nó.
  E149 = 'purchase_quotation_item.error.allocation_item_mismatch',
  // Một dòng vật tư trong payload tạo/sửa báo giá không có phân bổ nào về dòng ĐXMH nguồn.
  E150 = 'purchase_quotation_item.error.no_allocations',
  // Xác nhận phiếu nhập không có dòng nào (`confirm`, `items: []` lọt qua ValidationPipe nên phải
  // chặn ở đây, không phải lúc tạo). Phiếu điều chỉnh dùng lại mã này ở `post` — không có bước
  // `confirm` riêng.
  E151 = 'inventory_document.error.no_items',
  // Phiếu nhập yêu cầu IQC nhưng không suy ra được NCC (cả `supplierId` lẫn NCC của PO đều trống) —
  // `chk_qc_requests_incoming_supplier` đòi `supplier_id` khác null cho dòng `kind = INCOMING`.
  E152 = 'inventory_receipt.error.missing_supplier_for_iqc',
  // `post` phiếu đang `PENDING_IQC` khi còn phiếu IQC chưa `COMPLETED`.
  E153 = 'inventory_receipt.error.iqc_not_completed',
  // SL nhận (cộng dồn mọi phiếu đã xác nhận) vượt SL đặt của dòng đơn mua.
  E154 = 'purchase_order_item.error.received_quantity_exceeded',
  // E155 (purchase_order.error.missing_receipt_warehouse) stays reserved — `receiptWarehouseId` bỏ
  // hẳn cùng đợt bỏ khái niệm kho.
  // Xác nhận đặt hàng khi chưa chọn điều khoản thanh toán — cần có để tính `dueDate` lúc PO đạt
  // COMPLETED và tự sinh yêu cầu thanh toán.
  E156 = 'purchase_order.error.missing_payment_term',
  E157 = 'payment_request.error.not_found',
  // `mark-paid`/`cancel` khi yêu cầu thanh toán không còn `PENDING`.
  E158 = 'payment_request.error.invalid_status_transition',
  // Lưu lại kết quả/quyết định QC (`POST /iqc/:iqcId/confirm`) khi dòng đã `WAITING_RETURN` —
  // đường trả NCC đã chốt (đã sinh `supplier_returns`), không cho đổi kết quả nữa.
  E159 = 'iqc_inspection.error.locked_for_return',
  // Chọn `disposition = SORT` nhưng `okQty + ngQty` không khớp `quantity` của dòng IQC.
  E160 = 'iqc_inspection.error.sort_quantity_mismatch',
  // Gửi `okQty`/`ngQty` khi `disposition` không phải `SORT`.
  E161 = 'iqc_inspection.error.sort_quantity_not_allowed',
  // `disposition = SORT` nhưng thiếu `okQty`/`ngQty`.
  E162 = 'iqc_inspection.error.sort_quantity_required',
  // E163 (iqc_inspection.error.missing_warehouse_for_return) stays reserved — `supplier_returns`
  // không còn cột kho để suy, `disposition = SORT`/`RETURN` giờ luôn sinh được phiếu trả.
  //
  // Hoàn tất phiếu IQC sau khi phiếu trả NCC liên kết được `post` (`SupplierReturnsService.
  // postSupplierReturn`) khi dòng IQC không còn `WAITING_RETURN`.
  E164 = 'iqc_inspection.error.not_waiting_return',
  E165 = 'outsourcing_order.error.not_found',
  // E166 (outsourcing_order.error.operation_not_outsource) dự phòng — 2026-10-26 phiếu thủ công
  // nhận mọi công đoạn đang hoạt động, không còn buộc `type = OUTSOURCE`; công đoạn ngừng dùng ném E322.
  // E167 (outsourcing_order.error.job_not_in_progress) dự phòng — cùng lý do bỏ như E166; trước
  // ném khi Job của công đoạn chưa/không còn `IN_PROGRESS`.
  E167 = 'outsourcing_order.error.job_not_in_progress',
  // E168 (outsourcing_order.error.item_not_resolvable) dự phòng — cùng lý do bỏ như E166; trước
  // ném khi node BOM snapshot mất `itemId`.
  E168 = 'outsourcing_order.error.item_not_resolvable',
  // Huỷ OS-OUT đã `POSTED` khi còn `outsourcing_receipts` nào chưa `CANCELLED` trỏ vào.
  E169 = 'outsourcing_order.error.has_receipts',
  E170 = 'outsourcing_receipt.error.not_found',
  // Tạo OS-IN khi dòng OS-OUT nguồn đã `CANCELLED`.
  E171 = 'outsourcing_receipt.error.order_not_posted',
  // SL nhận (cộng dồn mọi dòng OS-IN cùng `outsourcingOrderItemId`) vượt SL gửi của dòng OS-OUT đó
  // — khác `E154` (vượt SL đặt của dòng PO).
  E172 = 'outsourcing_receipt.error.quantity_exceeded',
  // Huỷ OS-IN đã `POSTED` khi đã sinh `qc_requests` (`kind = INCOMING`) trỏ vào — cùng lý
  // do `supplier_returns` chưa có `cancel`.
  E173 = 'outsourcing_receipt.error.locked_by_iqc',
  E174 = 'oqc_inspection.error.not_found',
  // Tạo OQC cho một Job chưa/không còn `IN_PROGRESS` — khác `E167` (ném từ `outsourcing_orders`,
  // cùng khái niệm khác domain).
  E175 = 'oqc_inspection.error.job_not_in_progress',
  // Σ SL đã xin QC của cả node BOM (mọi công đoạn as-used, trừ dòng SCRAP), cộng lô mới, vượt
  // `production_job_bom_items.plannedQuantity` (đã đóng băng lúc duyệt LSX) — không phải
  // `production_jobs.quantity`, dù cùng giá trị ở node FG.
  E176 = 'oqc_inspection.error.lot_size_exceeded',
  // Lưu lại kết quả (`confirm`) khi đã `COMPLETED` — khoá cứng, khác IQC (chỉ `WAITING_RETURN`
  // khoá).
  E177 = 'oqc_inspection.error.already_completed',
  // Xoá phiếu OQC khi không còn `NOT_INSPECTED`.
  E178 = 'oqc_inspection.error.not_deletable',
  E179 = 'inventory_receipt.error.production_job_required',
  // E180 (inventory_receipt.error.oqc_pass_quantity_exceeded) dự phòng — OQC đổi từ gắn theo Job
  // sang gắn theo công đoạn, SL OQC giờ ở đơn vị node, so
  // trực tiếp với SL nhập kho (đơn vị FG) là sai đơn vị. Thay bằng `E196`/`E197`.
  E180 = 'inventory_receipt.error.oqc_pass_quantity_exceeded',
  // Nghỉ hưu — cùng lý do `E097`: `code` không còn cho client tự truyền trên `create`.
  E181 = 'oqc_inspection.error.code_exists',
  E182 = 'outsourcing_order.error.items_required',
  // Hai dòng trong cùng payload OS-OUT trỏ cùng một `productionJobOperationId` (phiếu thủ công:
  // cùng `itemCode`) — mỗi công đoạn/mã chỉ được xuất hiện một lần trên một phiếu.
  E183 = 'outsourcing_order.error.duplicate_operation',
  // Σ SL gửi (cộng dồn theo `productionJobOperationId`, mọi phiếu chưa huỷ) vượt `plannedQuantity`
  // của node BOM; ném ở `OutsourcingOrdersService.assertWithinPlannedQuantity`.
  E184 = 'outsourcing_order.error.planned_quantity_exceeded',
  E185 = 'outsourcing_receipt.error.items_required',
  // Hai dòng trong cùng payload OS-IN trỏ cùng một `outsourcingOrderItemId`.
  E186 = 'outsourcing_receipt.error.duplicate_order_item',
  // Dòng trỏ tới một `outsourcingOrderItemId` mà NCC của OS-OUT chứa nó khác `supplierId` của
  // header OS-IN — bất biến "1 phiếu OS-IN = 1 NCC".
  E187 = 'outsourcing_receipt.error.supplier_mismatch',
  // E188 (outbound_order.error.items_required) dự phòng — trước ném khi `items[]` rỗng;
  // `createOutboundOrder` không còn tự resolve dòng phía server (client gửi `productionJobId`).
  E188 = 'outbound_order.error.items_required',
  // E189 (outbound_order.error.duplicate_order_item) dự phòng — trước ném khi 2 dòng cùng payload
  // trỏ cùng một `orderItemId`; giao một dòng PO nhiều lần là hợp lệ theo thiết kế
  // (`outbound_order_items`, doc-comment của bảng).
  E189 = 'outbound_order.error.duplicate_order_item',
  // Dòng giao trỏ tới một `orderItemId` không còn tồn tại (đơn vừa bị sửa dòng).
  E190 = 'outbound_order.error.order_item_not_found',
  // Dòng giao trỏ tới dòng đơn đã huỷ (`order_items.status = CANCELLED`), đơn đã xoá mềm, hoặc đơn
  // không ở `AWAITING_PRODUCTION`/`IN_PROGRESS`. Chặn từ lúc tạo để đơn chưa duyệt không có DO:
  // sửa dòng đơn (`replaceOrderItems`) xoá-chèn lại nên vướng FK của dòng DO (500).
  E191 = 'outbound_order.error.order_not_approved',
  // Dòng giao trỏ tới dòng đơn của khách khác `partnerId` trên header DO.
  E192 = 'outbound_order.error.partner_mismatch',
  // Σ SL giao của một dòng đơn vượt SL còn phải giao (SL đặt − đã xuất − DO khác đang giữ chỗ).
  E193 = 'outbound_order.error.quantity_exceeds_ordered',
  // `POST /outbound-orders/:id/send` (chốt thật) và `.../approve` (kiểm lại) khi Σ SL cùng vật tư
  // của phiếu vượt `Có thể giao = Tồn kho FG − Đã giữ của DO khác PENDING_APPROVAL/PENDING_DELIVERY`
  // — cùng khuôn `E231` (phiếu lãnh vật tư). Xem `docs/CODEMAPS/inventory.md`.
  E194 = 'outbound_order.error.quantity_exceeds_deliverable',
  E195 = 'outbound_order.error.not_found',
  // Nhập kho thành phẩm (`receiptType = PRODUCTION`) khi Job chưa có phiếu OQC nào (dòng
  // `disposition = SCRAP` không tính), hoặc còn phiếu OQC nào chưa `COMPLETED`
  // (`NOT_INSPECTED`/`PENDING`/`REWORK`) — thay `E180` cũ (so SL, giờ đổi sang so trạng thái vì đơn
  // vị OQC không còn khớp đơn vị FG).
  E196 = 'inventory_receipt.error.oqc_not_completed',
  // SL các dòng phiếu nhập `PRODUCTION` (cộng dồn mọi phiếu khác đã `confirm` cùng Job, trừ chính
  // phiếu này) vượt `production_jobs.quantity` (SL kế hoạch) — khác `E154` (vượt SL đặt dòng PO) và
  // `E172` (vượt SL gửi OS-OUT).
  E197 = 'inventory_receipt.error.job_planned_quantity_exceeded',
  // SL lô OQC yêu cầu ≤ 0 hoặc vượt phần đã hoàn thành ở công đoạn của node FG mà chưa xin kiểm
  // (trừ lô `SCRAP`) — OQC theo lô một phần (PH-111).
  E198 = 'oqc_inspection.error.operation_completed_quantity_insufficient',
  // Node BOM chứa công đoạn đã mất `itemId` (item gốc bị xoá, `set null`) — không có gì để
  // snapshot vào `qc_requests.itemId` (NOT NULL) khi tạo OQC.
  E199 = 'oqc_inspection.error.item_not_resolvable',
  // Nghỉ hưu — toàn bộ tính năng AQL đã bị xoá, `result` trên OQC
  // nay bắt buộc ở tầng DTO, không còn nhánh "thiếu cả result lẫn resultAuto". Giữ comment, không
  // tái sử dụng số.
  E200 = 'oqc_inspection.error.aql_plan_not_found',
  // Nghỉ hưu — `confirmOqc` không còn bắt buộc `resultNote` khi `result` lệch `resultAuto`; AQL chỉ
  // là gợi ý hiển thị, QC toàn quyền quyết định `result`. Giữ comment, không tái sử dụng số.
  E201 = 'oqc_inspection.error.result_override_reason_required',
  // Nghỉ hưu — `confirmOqc` không còn chặn `result = PASS` kèm `disposition`; server tự bỏ qua
  // `disposition` khi PASS trước khi ghi, DB CHECK (`chk_qc_requests_disposition_requires_fail`)
  // vẫn là chốt chặn cuối. Giữ comment, không tái sử dụng số.
  E202 = 'oqc_inspection.error.disposition_not_allowed_for_pass',
  // `postInventoryIssue` (`issueType = PRODUCTION`) khi còn ≥1 phiếu IQC chưa `COMPLETED` của cùng
  // `itemId` — vật tư chưa qua IQC (hoặc IQC còn FAIL chưa xử lý) không được xuất cho sản xuất.
  //
  E203 = 'inventory_issue.error.iqc_pending',
  // `DELETE /iqc/:iqcId` khi đã từng `confirm` (`confirmedAt` khác null) — chỉ xoá được phiếu chưa
  // ai đụng vào, khuôn `E178` (OQC) nhưng mint riêng vì hai domain khác nhau.
  E206 = 'iqc_inspection.error.not_deletable',
  // Nghỉ hưu — từng dùng cho `POST /outbound-orders/:id/confirm` (`DRAFT → PENDING_DELIVERY` thẳng,
  // không qua duyệt). Route đã bỏ khi thêm luồng gửi duyệt/duyệt (`E239`/`E240`), giữ comment để số
  // này không bị cấp lại cho lỗi khác.
  E204 = 'outbound_order.error.not_confirmable',
  // Còn ≥1 Job (suy từ `outbound_order_items.productionJobId`, bỏ qua dòng `null`) chưa qua hết
  // QC (`getJobQcCoverage`, tái dùng `E196`, cùng loại trừ dòng `disposition = SCRAP`) — hàng
  // lỗi/chưa kiểm/đã loại bỏ chưa được giao cho khách.
  E205 = 'outbound_order.error.oqc_not_completed',
  // `PATCH /users/:userId` gửi `credential` cho user chưa có tài khoản đăng nhập nhưng thiếu
  // `password` — tạo credential mới thì mật khẩu là bắt buộc (sửa credential sẵn có thì không).
  E207 = 'credential.error.password_required',
  // `POST /orders/:orderId/payments` với `amount = 0` — DB CHECK
  // `chk_order_payments_amount_nonzero` là chốt chặn thật, mã này chỉ để trả lỗi rõ ràng.
  E208 = 'order_payment.error.amount_zero',
  // `POST /inventory-receipts/:receiptId/confirm` (`receiptType = PRODUCTION`) khi Job có node
  // FG mà chưa có phiếu OQC nào `COMPLETED` (trừ `disposition =
  // SCRAP`) gắn với công đoạn của node đó — tách riêng khỏi `E196` (còn phiếu OQC dở dang) vì đây là
  // lý do khác: chưa từng QC thành phẩm.
  E209 = 'inventory_receipt.error.final_oqc_missing',
  // `POST /production-execution/operations/:jobOperationId/reports` khi công đoạn thuộc node FG
  // (`itemType = 'FG'`, bước Lắp ráp) mà còn công đoạn của node khác trong cùng Job chưa
  // `completedDate` — "A, B, C đều ✔ mới mở Assembly".
  E210 = 'production_job_operation.error.assembly_not_ready',
  // Nghỉ hưu — từ khi tạo OQC chuyển sang cấp Job (`POST /production-jobs/:jobId/qc`), OQC luôn
  // neo vào công đoạn cuối của node FG do `OqcService.createOqcForJob` tự chọn (kể cả
  // `OUTSOURCE`, vì IQC ở OS-IN là tuỳ chọn), không còn đường nào để mã này tự nó được ném ra nữa.
  // Giữ số, không tái sử dụng.
  E211 = 'oqc_inspection.error.outsourced_operation',
  // Nghỉ hưu — chưa từng phát hành: điều kiện của nó ("Job có công đoạn OUTSOURCE mà chưa có IQC
  // nào từ OS-IN") hoá ra là tập con của `E196` sau khi `getJobQcCoverage` hợp nhất IQC/OQC theo
  // công đoạn — công đoạn OS-IN chưa `requiresIqc` đóng góp
  // `(0, 0)` vào tổng, không tự nó chặn được gì; `E196` đã bắt đúng ca "đã yêu cầu IQC mà chưa
  // xong". Giữ số, không tái sử dụng.
  E212 = 'inventory_receipt.error.outsourcing_iqc_missing',
  // `POST /production-jobs/:jobId/qc` khi Job không có node FG (sản phẩm không có công đoạn).
  E213 = 'production_job.error.no_final_assembly',
  // Nghỉ hưu — `confirmOqc` không còn bắt buộc `dispositionNote` khi `disposition ∈ {ACCEPT, SCRAP}`;
  // QC toàn quyền quyết định phương án xử lý. Giữ comment, không tái sử dụng số.
  E215 = 'oqc_inspection.error.disposition_reason_required',
  // Nghỉ hưu — module `qc-aql` (master data phương án lấy mẫu AQL) đã bị xoá hoàn toàn cùng toàn
  // bộ tính năng AQL. Giữ comment, không tái sử dụng số.
  E216 = 'qc_aql_plan.error.not_found',
  // Nghỉ hưu — cùng đợt E216.
  E217 = 'qc_aql_plan.error.code_exists',
  // Nghỉ hưu — cùng đợt E216.
  E218 = 'qc_aql_rule.error.lot_size_overlap',
  // Nghỉ hưu — cùng đợt E216.
  E219 = 'iqc_inspection.error.aql_plan_not_found',
  E220 = 'file.error.linked_to_qc_evidence',
  // Nghỉ hưu — cùng đợt E216.
  E221 = 'qc_aql_plan.error.level_aql_exists',
  // Nghỉ hưu — cùng đợt E216.
  E222 = 'qc_aql_rule.error.rejection_not_greater_than_acceptance',
  E223 = 'inventory_requisition.error.not_found',
  E224 = 'inventory_requisition.error.not_editable',
  E225 = 'inventory_requisition.error.invalid_approval_state',
  // E226 (inventory_requisition.error.not_issuable) stays reserved — route riêng
  // `POST /inventory-requisitions/:id/issue` đã bỏ, `approve` giờ tự sinh PXK `DRAFT` luôn (không
  // còn bước `issue` để ném lỗi "chưa APPROVED" này).
  // Phiếu lãnh 0 dòng — ném ở `approve` (nơi giờ sinh dòng PXK), trước đây ném ở `issue` đã bỏ.
  E227 = 'inventory_requisition.error.no_items',
  E228 = 'inventory_requisition_item.error.duplicate_item',
  E229 = 'inventory_requisition_item.error.item_not_supply',
  E230 = 'inventory_requisition_item.error.not_in_job_bom',
  E231 = 'inventory_requisition_item.error.quantity_exceeds_issuable',
  E232 = 'inventory_requisition_item.error.quantity_exceeds_bom_remaining',
  E233 = 'inventory_requisition.error.production_job_required',
  // `POST`/`PATCH /inventory-issues` với `issueType = PRODUCTION` — đường lãnh vật tư cho sản xuất
  // chỉ còn một nguồn: `POST /inventory-requisitions/:id/approve` (tự sinh PXK `DRAFT`).
  E234 = 'inventory_issue.error.production_requires_requisition',
  // `DELETE /inventory-issues/:id` trên một phiếu do phiếu lãnh vật tư sinh ra — huỷ nó thì huỷ
  // qua `POST /inventory-requisitions/:id/cancel`, không hard-delete.
  E235 = 'inventory_issue.error.generated_from_requisition',
  // `PATCH /orders/:orderId` với `status: CANCELLED` trên đơn có LSX (`production_orders`) đã
  // `APPROVED` — duyệt LSX là chốt kế hoạch một chiều (cùng lý do `E080`), huỷ lúc này sẽ để LSX/Job
  // mồ côi hoặc đụng ràng buộc OQC restrict nếu cascade-xoá. LSX còn `PENDING` không ném lỗi này —
  // xem `OrdersService.ensureProductionOrderNotApproved`.
  E236 = 'order.error.has_approved_production_order',
  // Ghi sổ phiếu xuất kho sinh từ DO (`POST /inventory-issues/:id/post`) khi DO không ở `PENDING_DELIVERY`.
  E237 = 'outbound_order.error.not_deliverable',
  // E238 (outbound_order.error.fg_warehouse_ambiguous) stays reserved — giao hàng không còn cần
  // resolve kho, hệ thống chỉ 1 kho vật lý.
  // `POST /outbound-orders/:id/send` khi phiếu không ở `DRAFT`/`REJECTED`.
  E239 = 'outbound_order.error.not_sendable',
  // `POST /outbound-orders/:id/approve` hoặc `.../reject` khi phiếu không ở `PENDING_APPROVAL`.
  E240 = 'outbound_order.error.invalid_approval_state',
  E241 = 'unit.error.code_exists',
  E242 = 'unit.error.in_use',
  // E243 (unit.error.scopes_required) và E244 (unit.error.scope_in_use) stay reserved — cùng lý do
  // với E043, `unit_scopes` bị bỏ.
  // Trùng item trong cùng một công đoạn của sản phẩm (`uq_bom_lines_product_item_*`).
  E245 = 'bom_item.error.duplicate',
  // `DELETE /business-partners/:id` khi còn `orders`/`outbound_orders` trỏ tới.
  E246 = 'business_partner.error.in_use',
  // `DELETE /suppliers/:id` khi còn chứng từ mua hàng/gia công trỏ tới.
  E247 = 'supplier.error.in_use',
  // `DELETE /operations/:id` khi còn `product_operations` trỏ tới.
  E248 = 'operation.error.in_use',
  // `POST /purchase-orders` khi cùng một `purchaseRequestItemId` xuất hiện ở ≥ 2 dòng trong payload.
  E249 = 'purchase_order.error.duplicate_request_item',
  // Nghỉ hưu 2026-09-03 — bỏ hẳn bước duyệt công đoạn riêng (`POST .../approve-operations` đã
  // xoá); Job vào `IN_PROGRESS` (qua `POST .../start`) là báo tiến độ từng công đoạn được ngay.
  // Giữ comment, không tái sử dụng số.
  E250 = 'production_job.error.operations_not_approved',
  // Nghỉ hưu 2026-09-03 — cùng lý do E250 ở trên (route `approve-operations` đã xoá). Giữ
  // comment, không tái sử dụng số.
  E251 = 'production_job.error.operations_already_approved',
  // Nghỉ hưu 2026-08-27 — thay bằng `E256`. Trần "đạt + NG ≤ plannedQuantity" làm công đoạn kẹt
  // vĩnh viễn khi NG chiếm hết chỗ trước khi SL đạt kịp chạm đủ kế hoạch (không còn cách hợp lệ nào
  // báo thêm để đạt `completedDate`, kéo theo cả Job kẹt qua gate `E210`, BUG-035 phát hiện
  // 2026-08-27). Giữ comment, không tái sử dụng số.
  E252 = 'production_job_operation.error.completed_plus_rejected_exceeds_planned',
  // `POST`/`PATCH inventory-receipts` khi cả `supplierId` lẫn `partnerId` cùng có giá trị — hai
  // nguồn loại trừ lẫn nhau (BUG-038).
  E253 = 'inventory_receipt.error.supplier_partner_exclusive',
  // `POST .../confirm` (IQC) chọn `disposition = SORT`/`RETURN` cho dòng IQC sinh từ phiếu nhập
  // RETURN gắn khách hàng (không có `supplierId`) — không có phiếu trả-lại-khách để tự sinh, QC
  // chỉ được chọn `CONCESSION` (BUG-065).
  E254 = 'iqc_inspection.error.disposition_requires_supplier',
  // `DELETE /items/:itemId` khi item còn gắn `order_items`, `production_order_items`, hoặc
  // `production_jobs` (BUG-039).
  E255 = 'item.error.in_use',
  // Riêng `completedQuantity` (SL đạt) vượt `plannedQuantity` của node BOM cha — thay `E252` (nghỉ
  // hưu). `rejectedQuantity` (SL NG) không còn bị giới hạn theo `plannedQuantity`: cho phép báo bù
  // thêm khi có hàng lỗi, tới khi SL đạt chạm đủ kế hoạch (BUG-035, 2026-08-27).
  E256 = 'production_job_operation.error.completed_quantity_exceeds_planned',
  // `POST /outbound-orders/:id/cancel` khi DO không còn DRAFT/PENDING_APPROVAL/PENDING_DELIVERY
  // (BUG-090).
  E257 = 'outbound_order.error.not_cancellable',
  // `DELETE /outbound-orders/:id` khi DO không còn DRAFT (BUG-090).
  E258 = 'outbound_order.error.not_deletable',
  // `PATCH /outbound-orders/:id` khi DO không còn DRAFT (BUG-090).
  E259 = 'outbound_order.error.not_editable',
  // `POST .../reports` trên công đoạn `OUTSOURCE` — completedQuantity/completedDate chỉ do OS-IN
  // ghi (`recomputeOutsourcedOperationProgress`), không cho nhập tay.
  //
  E260 = 'production_job_operation.error.outsource_not_editable',
  // Trùng `itemId` trong cùng payload lập/sửa phiếu điều chỉnh tồn — cùng khuôn `E228` (phiếu
  // lãnh), mint riêng vì khác resource.
  E261 = 'inventory_adjustment_item.error.duplicate_item',
  // `PATCH /items/:itemId/units/:unitId`/`DELETE` khi dòng `item_units` không tồn tại đúng item đó
  // — khác `E011` (unit gốc không tồn tại trong danh mục `units`).
  E262 = 'item_unit.error.not_found',
  // `POST /items/:itemId/units` khi `(itemId, unitId)` đã có dòng — mỗi cặp chỉ 1 hệ số quy đổi.
  // Xoá một dòng `item_units` không cần mã lỗi "in_use" riêng — `unitId` của dòng phiếu kho FK
  // thẳng `units`, không FK `item_units`.
  E263 = 'item_unit.error.duplicate_unit',
  // `DELETE /orders/:orderId` khi status khác `DRAFT`/`REJECTED` — cùng khuôn `E258`
  // (outbound_order), mint riêng vì khác resource.
  E264 = 'order.error.not_deletable',
  // SL báo giá phân bổ cho một dòng ĐXMH vượt quá SL cần mua còn lại.
  E265 = 'purchase_quotation_item.error.quantity_exceeded',
  // `POST /departments`/`PATCH /departments/:id` khi `code` đã tồn tại ở phòng ban khác.
  E266 = 'department.error.code_exists',
  // `DELETE /departments/:id` khi còn `positions`/`users` trỏ tới.
  E267 = 'department.error.in_use',
  // `POST /positions`/`PATCH /positions/:id` khi `code` đã tồn tại ở chức vụ khác.
  E268 = 'position.error.code_exists',
  // `DELETE /positions/:id` khi còn `users` trỏ tới.
  E269 = 'position.error.in_use',
  // E270, E271, E273: nghỉ hưu ở VĐ05 cùng cây `bom_items` (Part); không tái sử dụng số.
  E270 = 'bom_item.error.item_not_supply',
  E271 = 'bom_item.error.invalid_node_payload',
  E273 = 'bom_item.error.parent_not_leaf',
  // Puppeteer render PDF lỗi cả sau khi thử khởi động lại browser 1 lần — Chromium crash liên tục.
  E274 = 'purchase_order.error.pdf_render_failed',
  // `partnerPersonId` trên đơn hàng không tồn tại hoặc không thuộc khách hàng của đơn.
  E275 = 'order.error.partner_person_invalid',
  // `POST /items` với `type=SUPPLY` mà thiếu `code` — mã vật tư do người dùng tự đặt, không tự sinh.
  E276 = 'item.error.supply_code_required',
  // `POST /items/:itemId/copy` trên FG mà thiếu `revision` — FG giữ nguyên mã nên revision là thứ duy nhất phân biệt.
  E277 = 'item.error.copy_revision_required',
  // Người dùng không tồn tại hoặc đã nghỉ việc khi phân công vào công đoạn.
  E278 = 'operation.error.assignment_invalid',
  // Người dùng báo cáo/xem công đoạn mà mình chưa được phân công (`operation_assignments`).
  E279 = 'production_execution.error.operation_not_assigned',
  // Các dòng trong cùng payload OS-OUT thuộc nhiều công đoạn khác nhau — một phiếu chỉ gửi gia công
  // đúng một công đoạn.
  E280 = 'outsourcing_order.error.mixed_operations',
  // Thêm vật tư vào Job đã có dòng vật tư đó — muốn đổi số lượng thì sửa dòng hiện có.
  E281 = 'production_job_issue.error.duplicate_item',
  // Dòng vật tư của Job không tồn tại (hoặc không thuộc Job này).
  E282 = 'production_job_issue.error.not_found',
  // Vật tư thêm vào Job phải là SUPPLY (không phải FG).
  E283 = 'production_job_issue.error.item_not_supply',
  // Huỷ phiếu nhập/đơn mua khi yêu cầu thanh toán của PO đã `PAID` — tiền đã chi, không tự đảo.
  E284 = 'payment_request.error.already_paid',
  // Đóng sớm PO khi còn phiếu nhập chưa ghi sổ (DRAFT/PENDING_RECEIPT/PENDING_IQC/IQC_COMPLETED).
  E285 = 'purchase_order.error.has_unposted_receipts',
  // Đóng sớm PO không có gì để đóng: chưa nhận gì (dùng Huỷ) hoặc đã nhận đủ mọi dòng.
  E286 = 'purchase_order.error.nothing_to_close',
  // Thao tác (xác nhận/sửa) trên phiếu IQC đã huỷ — phiếu nhập nguồn đã bị huỷ.
  E288 = 'iqc.error.cancelled',
  // Huỷ phiếu nhập đã ghi sổ (`POSTED`) — phiếu bất biến sau ghi sổ, muốn đảo thì dùng phiếu trả NCC.
  E289 = 'inventory_receipt.error.posted_not_cancellable',
  // Huỷ phiếu nhập khi một phiếu trả NCC sinh từ phiếu này đã `POSTED`.
  E290 = 'inventory_receipt.error.has_posted_supplier_returns',
  // Thêm vật tư vào đề xuất mua hàng đã có dòng vật tư đó — muốn đổi số lượng thì sửa dòng hiện có.
  E287 = 'purchase_request.error.item_already_in_request',
  // `POST /items/import`: file không đọc được, sai header so với file mẫu, không có dòng dữ liệu hoặc quá số dòng cho phép.
  E291 = 'item.error.import_file_invalid',
  // `POST /items/import`: có dòng dữ liệu không hợp lệ — `details` liệt kê từng lỗi theo số dòng, không ghi gì vào DB.
  E292 = 'item.error.import_rows_invalid',
  // Phiếu nhập `OTHER` ("Nhập từ khác") thiếu `reason` — lý do nhập là bắt buộc vì không có PO/NCC/khách để truy nguồn.
  E293 = 'inventory_receipt.error.other_reason_required',
  // Phiếu nhập `OTHER` không được gắn PO, NCC, khách hàng, dòng PO hay Job — đó là nhập từ đối tác, thuộc loại khác.
  E294 = 'inventory_receipt.error.other_no_partner',
  // Tạo sản phẩm (FG) mà không chọn khách hàng — vật tư (SUPPLY) dùng chung bảng nên không bị ràng buộc này.
  E295 = 'item.error.partner_required',
  // Đánh dấu mua/không mua một dòng đề xuất khi đề xuất chưa `APPROVED` — chỉ chọn được sau khi duyệt.
  E298 = 'purchase_request.error.not_approved',
  // Đánh dấu không mua một dòng đề xuất đang nằm trong báo giá nháp/chờ duyệt — huỷ hoặc sửa RFQ trước.
  E299 = 'purchase_request_item.error.in_active_quotation',
  // NCR không tồn tại.
  E300 = 'ncr.error.not_found',
  // Thao tác NCR không hợp lệ với trạng thái hiện tại (sửa/gửi duyệt/duyệt/đóng…).
  E301 = 'ncr.error.invalid_status',
  // Gửi duyệt NCR khi chưa chọn bộ phận phát sinh.
  E302 = 'ncr.error.department_required',
  // `reworkQty + remakeQty` vượt `ngQty` của NCR.
  E303 = 'ncr.error.quantity_exceeds_ng',
  // NCR khách hàng (NCR-KH) thiếu khách hàng.
  E304 = 'ncr.error.partner_required',
  // Tạo LSX phụ từ NCR không có đơn hàng liên quan (NCR-KH phải chọn SO).
  E305 = 'ncr.error.order_required',
  // NCR đã có LSX phụ cho hướng xử lý này.
  E306 = 'ncr.error.production_order_exists',
  // Hướng xử lý có SL = 0 nên không tạo LSX / OQC lại được.
  E307 = 'ncr.error.no_processing_quantity',
  // SL OQC lại vượt SL sửa chữa + làm mới của NCR.
  E308 = 'ncr.error.oqc_quantity_exceeds',
  // Gửi duyệt NCR khi chưa nhập nguyên nhân / biện pháp.
  E309 = 'ncr.error.analysis_required',
  // NCR sửa chữa (rework) chưa chọn công đoạn cần sửa.
  E310 = 'ncr.error.rework_operations_required',
  // NCR không gắn Job nên không yêu cầu OQC lại được.
  E311 = 'ncr.error.job_required',
  // Tạm ứng của PO lớn hơn tổng tiền PO hiện tại.
  E312 = 'purchase_order.error.advance_payment_exceeds_total',
  // Sửa tạm ứng khi PO đã huỷ (YCTT đã chi thì dùng E284).
  E313 = 'purchase_order.error.advance_payment_locked',
  // NCC báo giá có ĐVBG mà thiếu SL báo giá (hoặc ngược lại), hoặc ĐVBG không tồn tại.
  E314 = 'purchase_quotation.error.quotation_unit_invalid',
  // Dòng nhập kho của dòng PO có ĐVBG nhưng chưa nhập SL thực tế theo ĐVBG.
  E315 = 'inventory_receipt.error.quotation_quantity_required',
  // Sửa SL báo giá trên dòng PO không có ĐVBG.
  E316 = 'purchase_order.error.quotation_unit_missing',
  // Sửa tạm ứng của PO khi YCTT đã gửi kế toán (PENDING) — kế toán đang duyệt trên số cố định.
  E317 = 'payment_request.error.pending_approval',
  // Sửa phiếu OS-OUT bằng route của nguồn gốc khác (phiếu thủ công sửa qua route theo Job và ngược lại).
  E318 = 'outsourcing_order.error.origin_mismatch',
  // Sửa/xoá phiếu xuất kho sinh từ DO (`inventory_issues.outboundOrderId`): dòng phiếu chốt theo DO đã duyệt.
  E319 = 'inventory_issue.error.generated_from_outbound_order',
  // Nhập hóa đơn cho DO chưa ở `DELIVERED`.
  E320 = 'outbound_order.error.invoice_requires_delivered',
  // File nhập tồn kho có dòng lỗi (mã không có, trùng dòng, số sai…) — `details` liệt kê theo dòng.
  E321 = 'inventory_supply_import.error.rows_invalid',
  // Công đoạn chọn cho phiếu gia công ngoài thủ công đã ngừng hoạt động.
  E322 = 'operation.error.inactive',
  // Nhóm vật tư (`item_categories`) không tồn tại.
  E323 = 'item_category.error.not_found',
  E324 = 'item_category.error.code_exists',
  // Xoá nhóm vật tư còn vật tư (kể cả đã xoá mềm) đang gắn.
  E325 = 'item_category.error.in_use',
  // Xoá file đang đính kèm trên một chứng từ (bảng nối dùng `restrict`).
  E326 = 'file.error.in_use',
  // Chiết khấu đơn (% > 100 hoặc số tiền) lớn hơn tạm tính — tổng thanh toán sẽ âm.
  E327 = 'order.error.discount_exceeds_subtotal',
  // Số đề nghị thanh toán (tiền hàng còn phải trả + chi phí phát sinh) thành âm — phiếu ghi `request_value >= 0`.
  E328 = 'payment_request.error.requested_amount_negative',
  // Xuất Excel/PDF danh sách đơn hàng vượt trần số dòng/số đơn — người dùng phải thu hẹp bộ lọc.
  E330 = 'order.error.export_too_many',
  // Phiếu nhập vật tư chứa thành phẩm (hoặc loại `PRODUCTION`), hoặc phiếu thành phẩm chứa vật tư.
  E331 = 'inventory_receipt.error.item_type_mismatch',
  E332 = 'inventory_receipt.error.actual_quantity_exceeds',
  E333 = 'inventory_receipt.error.shortage_note_required',
  E334 = 'inventory_receipt.error.purchase_orders_supplier_mismatch',
  E335 = 'inventory_receipt.error.receipt_date_out_of_range',
  // Xuất Excel vượt `EXPORT_ROW_LIMIT` — người dùng phải thu hẹp bộ lọc.
  E336 = 'export.error.too_many_rows',
  // `PATCH /positions/:id` đổi `departmentId` khi còn `users` giữ chức vụ — phòng ban của họ sẽ lệch
  // với chức vụ.
  E337 = 'position.error.department_change_blocked',
  // Ngày kế hoạch/hạn (hạn công đoạn Job, hạn giao dự kiến PO, ngày giao DO) rơi vào quá khứ theo giờ VN.
  E338 = 'common.error.date_in_past',
  // Ngày kết thúc (hạn giao SO, hẹn về OS-OUT, ngày nhận OS-IN) trước ngày bắt đầu của cùng chứng từ.
  E339 = 'common.error.date_before_start',
  // Nghỉ hưu ở VĐ05 cùng cây `bom_items` (Part); không tái sử dụng số.
  E340 = 'bom_item.error.has_supply_materials',
  // Dòng đơn hàng trỏ tới vật tư không phải thành phẩm (`items.type != FG`).
  E341 = 'order.error.item_not_finished_good',
  // Phiếu nhập kho có dòng thuộc đơn mua của NCC khác `supplierId` của phiếu.
  E342 = 'inventory_receipt.error.supplier_mismatch',
  // Dòng phiếu nhập trỏ dòng đơn mua nhưng `itemId` khác vật tư của dòng đơn mua đó.
  E343 = 'inventory_receipt.error.item_mismatch',
  // OS-OUT từ Job có dòng trỏ công đoạn không phải `OUTSOURCE`.
  E344 = 'outsourcing_order.error.operation_not_outsourced',
  // `reworkOperationIds` của NCR chứa công đoạn không nằm trong `GET /ncrs/:id/operations`.
  E345 = 'ncr.error.rework_operation_invalid',
  // Báo cáo công đoạn có cả `completedQuantityDelta` và `rejectedQuantityDelta` bằng 0.
  E346 = 'production_job_operation.error.quantity_required',
  // OQC tách OK/NG (`SORT`, `ACCEPT`): `okQty + ngQty` khác SL kiểm.
  E347 = 'oqc_inspection.error.ok_ng_split_mismatch',
  // OQC tách OK/NG (`SORT`, `ACCEPT`) thiếu `okQty` hoặc `ngQty`.
  E348 = 'oqc_inspection.error.ok_ng_split_required',
  // `PATCH /ncrs/:id` đổi `ngQty` của NCR không phải `MANUAL` (tự sinh từ OQC/nhập kho) — chỉ NCR
  // tạo tay mới sửa được SL hàng lỗi.
  E349 = 'ncr.error.auto_generated_not_editable',
  // Upload: loại file nhận diện từ nội dung không thuộc danh sách cho phép của `type`.
  E350 = 'upload.error.file_type_not_allowed',
  // Upload: file 0 byte.
  E351 = 'upload.error.file_empty',
  // Upload: không nhận diện được loại file từ nội dung (magic bytes), vd. file chữ đổi đuôi `.png`.
  E352 = 'upload.error.file_content_mismatch',
  // OQC kết quả FAIL có `okQty`/`ngQty` nhưng `disposition` không phải `SORT` hay `ACCEPT`.
  E353 = 'oqc_inspection.error.ok_ng_split_not_allowed',
  // `POST /iqc/:iqcId/confirm` trên phiếu đã `COMPLETED` — kết quả khoá cứng khi phiếu đã hoàn tất
  // (`PATCH` sửa ngày kiểm vẫn được).
  E354 = 'iqc_inspection.error.already_completed',
  // `PATCH /business-partners/:partnerId` bỏ người liên hệ đang được đơn hàng trỏ tới.
  E355 = 'business_partner.error.person_in_use',
  // `POST /files`: phiếu tải file thiếu, sai, hết hạn, khác `?type=` đã xin, hoặc phiên đã đóng.
  E356 = 'upload.error.ticket_invalid',
  // Lưu báo giá có giá USD mà không gửi tỷ giá.
  E357 = 'purchase_quotation.error.exchange_rate_required',
  // Đổi đơn đặt hàng NCC sang USD mà không gửi tỷ giá.
  E358 = 'purchase_order.error.exchange_rate_required',
  E359 = 'purchase_order.error.currency_locked_by_advance',
  // Đề xuất mua hàng đã lưu trữ: không sửa, gửi duyệt, xoá được, phải bỏ lưu trữ trước; cũng là lỗi
  // khi lưu trữ lại một phiếu đã lưu trữ.
  E360 = 'purchase_request.error.archived',
  // Chỉ đề xuất Nháp, Từ chối hoặc Đã duyệt mới lưu trữ được (không phải Chờ duyệt).
  E361 = 'purchase_request.error.archive_status_invalid',
  // Đề xuất đã duyệt còn dòng trong báo giá Nháp/Chờ duyệt hoặc đơn đặt hàng NCC chưa huỷ, chưa đóng sớm.
  E362 = 'purchase_request.error.in_open_documents',
  // `unarchive` một đề xuất chưa lưu trữ.
  E363 = 'purchase_request.error.not_archived',
  // Báo cáo sản lượng vào công đoạn đã đóng tay: mở lại công đoạn trước khi báo thêm.
  E364 = 'production_execution.error.operation_closed_manually',
  // Đóng tay công đoạn đã có ngày hoàn thành (đủ SL hoặc đã đóng tay).
  E365 = 'production_execution.error.operation_already_completed',
  // Mở lại công đoạn chưa đóng tay.
  E366 = 'production_execution.error.operation_not_closed_manually',
  // Mở lại công đoạn mà công đoạn sau đã có báo cáo kể từ lúc đóng tay.
  E367 = 'production_execution.error.successor_already_reported',
  // Hoàn thành đơn tay khi đơn không ở trạng thái Đang thực hiện.
  E368 = 'order.error.complete_status_invalid',
  // Mức NG cho phép của LSX: nhập cả % lẫn SL, hoặc giá trị âm / % ngoài 0–100.
  E369 = 'production_order.error.invalid_ng_allowance',
  // Sửa mức NG cho phép của LSX đã Hoàn thành.
  E370 = 'production_order.error.completed',
  // Gắn sản phẩm con làm sản phẩm chứa chính nó, trực tiếp hay qua sản phẩm con khác.
  E371 = 'bom_line.error.product_cycle',
  // Xoá công đoạn sản phẩm khi còn dòng BOM gắn vào nó.
  E372 = 'product_operation.error.in_use',
  // Duyệt LSX khi sản phẩm hoặc sản phẩm lồng trong BOM chưa được xác nhận BOM; `details` nêu các mã.
  E373 = 'production_order.error.bom_not_confirmed',
  // Phiếu lãnh gắn công đoạn không thuộc Job của phiếu, hoặc phiếu không lãnh cho Job.
  E374 = 'inventory_requisition.error.operation_not_in_job',
  // Xác nhận kế hoạch Job khi bản chụp có sản phẩm chưa có công đoạn hoặc dòng BOM chưa gán công
  // đoạn; `details` nêu các mã.
  E375 = 'production_job.error.product_without_operations',
  // Job theo luật ngưỡng NG: báo cáo làm OK + NG của công đoạn vượt mức đầu vào (SL đạt của bước
  // đứng trước, hoặc SL kế hoạch cộng NG% với công đoạn đầu).
  E376 = 'production_execution.error.report_exceeds_input',
  // Job theo luật ngưỡng NG: đóng tay khi SL đạt chưa chạm mức yêu cầu (đủ SL trừ NG cho phép).
  E377 = 'production_execution.error.manual_close_not_allowed',
  // Job theo luật ngưỡng NG đang treo: NG vượt mức hoặc NCR công đoạn chưa quyết, chặn báo cáo và
  // đóng / mở lại công đoạn.
  E378 = 'production_execution.error.job_suspended',
  // NCR công đoạn: SL NG của phiếu vượt phần NG của công đoạn chưa được NCR nào phủ.
  E379 = 'ncr.error.rejected_quantity_exceeds_uncovered',
  // NCR công đoạn chưa cho sửa chữa (SL sửa chữa phải bằng 0); làm mới cụm đã có.
  E380 = 'ncr.error.operation_ncr_rework_not_supported',
  // NCR công đoạn: cụm có vật tư khách cấp (kể cả trộn hai nguồn) không làm mới, chỉ chấp nhận đặc
  // biệt hoặc ghi nhận.
  E381 = 'ncr.error.remake_partner_supplied',
  // NCR công đoạn không làm mới được: Job gốc không biết bước BOM của công đoạn NG (Job cũ), BOM cụm
  // không còn bước đó, hoặc bước cuối của cụm là gia công ngoài.
  E382 = 'ncr.error.remake_step_not_found',
  // Điều chỉnh tồn ngăn NG chỉ dành cho thành phẩm; vật tư chỉ có ngăn OK.
  E383 = 'inventory_adjustment_item.error.ng_requires_finished_good',
  // Dòng phiếu nhập đưa vào YCTT thuộc NCC khác.
  E384 = 'payment_request.error.supplier_mismatch',
  // Một YCTT chỉ có một loại tiền.
  E385 = 'payment_request.error.currency_mismatch',
  // SL đề nghị vượt SL chưa đề nghị của dòng phiếu (gồm cả dòng phiếu chưa ghi sổ).
  E386 = 'payment_request.error.quantity_exceeds_unbilled',
  // Ghi sổ phiếu trả NCC khi phần phải trừ đang nằm trong YCTT chờ duyệt.
  E387 = 'supplier_return.error.receipt_line_pending_payment',
  // Nhập hàng vào PO đã đóng sớm.
  E388 = 'inventory_receipt.error.purchase_order_closed',
  // Điều chỉnh SL nhập: chỉ phiếu mua đã ghi sổ, dòng gắn PO còn hiệu lực.
  E389 = 'inventory_receipt.error.correction_not_allowed',
  // SL điều chỉnh nhỏ hơn SL đã trả NCC hoặc làm PO nhận vượt SL đặt.
  E390 = 'inventory_receipt.error.corrected_quantity_out_of_range',
  // Dòng đã vào YCTT chờ duyệt hoặc đã thanh toán.
  E391 = 'inventory_receipt.error.receipt_line_payment_locked',
  // Báo cáo công đoạn / gửi gia công khi chưa lãnh đủ vật tư; `details` liệt kê vật tư thiếu.
  E392 = 'production_execution.error.supply_not_issued',
  V003 = 'common.error.too_many_requests',
  // `GlobalExceptionFilter` bắt chuỗi "No values to set" của drizzle-orm — mọi `PATCH` khi
  // `ValidationPipe` whitelist đã loại sạch field lạ, còn lại payload rỗng cho `.set()`. Trước đây
  // lọt xuống lỗi 500 kèm stack trace (`BUG-076`).
  V004 = 'common.error.empty_update_payload',
}
