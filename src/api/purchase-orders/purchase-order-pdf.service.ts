import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { format } from 'date-fns';
import { asc, desc, eq, getTableColumns } from 'drizzle-orm';

import { vnZone } from '../../common/utils/time.js';
import { formatDecimal } from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { PAYMENT_TERM_LABELS } from '../../constants/payment-term.constant.js';
import type { Database } from '../../database/database.type.js';
import {
  Currency,
  items,
  purchaseOrderItems,
  purchaseOrders,
  purchaseRequestItems,
  purchaseRequests,
  supplierRepresentatives,
  units,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import {
  FormTemplateType,
  buildFormPdfFileName,
} from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { calculatePurchaseOrderAmounts } from './purchase-orders.query.js';

/** Chỉ đọc PO và in biểu mẫu BM 05-04. */
@Injectable()
export class PurchaseOrderPdfService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly pdfRendererService: PdfRendererService,
  ) {}

  /** Ô "Người lập" và "Phê duyệt" lấy người và ngày tạo/duyệt của báo giá gốc (`quotation`); để trống khi
   * đơn không còn báo giá. Ô nhà cung cấp để trống cho ký tay. Thành tiền dòng và các tổng dùng chung
   * công thức với màn chi tiết (`calculatePurchaseOrderAmounts`). */
  async exportPurchaseOrderPdf(
    purchaseOrderId: string,
  ): Promise<StreamableFile> {
    const [purchaseOrder, orderLines, [primaryRepresentative]] =
      await Promise.all([
        this.db.query.purchaseOrders.findFirst({
          where: { id: purchaseOrderId },
          with: {
            supplier: true,
            quotation: { with: { creatorBy: true, approverBy: true } },
          },
        }),
        this.db
          .select({
            item: getTableColumns(items),
            unit: getTableColumns(units),
            quantity: purchaseOrderItems.quantity,
            unitPrice: purchaseOrderItems.unitPrice,
            vatPercent: purchaseOrderItems.vatPercent,
            quotationUnit: purchaseOrderItems.quotationUnit,
            quotationQuantity: purchaseOrderItems.quotationQuantity,
            purchaseRequestCode: purchaseRequests.code,
          })
          .from(purchaseOrderItems)
          .innerJoin(
            purchaseRequestItems,
            eq(
              purchaseRequestItems.id,
              purchaseOrderItems.purchaseRequestItemId,
            ),
          )
          .innerJoin(
            purchaseRequests,
            eq(purchaseRequests.id, purchaseRequestItems.purchaseRequestId),
          )
          .innerJoin(items, eq(items.id, purchaseRequestItems.itemId))
          .innerJoin(units, eq(units.id, items.unitId))
          .where(eq(purchaseOrderItems.purchaseOrderId, purchaseOrderId))
          .orderBy(asc(items.code)),
        this.db
          .select({ name: supplierRepresentatives.name })
          .from(supplierRepresentatives)
          .innerJoin(
            purchaseOrders,
            eq(purchaseOrders.supplierId, supplierRepresentatives.supplierId),
          )
          .where(eq(purchaseOrders.id, purchaseOrderId))
          .orderBy(
            desc(supplierRepresentatives.isPrimary),
            asc(supplierRepresentatives.createdAt),
          )
          .limit(1),
      ]);

    if (!purchaseOrder) {
      throw new AppException(ErrorCode.E121, HttpStatus.NOT_FOUND);
    }

    const amounts = calculatePurchaseOrderAmounts({
      ...purchaseOrder,
      items: orderLines,
    });
    const { supplier, quotation } = purchaseOrder;

    const context = {
      code: purchaseOrder.code,
      order_date: format(purchaseOrder.orderDate, 'dd/MM/yyyy', { in: vnZone }),
      expected_date: purchaseOrder.expectedDate
        ? format(purchaseOrder.expectedDate, 'dd/MM/yyyy', { in: vnZone })
        : '',
      supplier_name: supplier.name,
      supplier_address: supplier.address,
      supplier_tax_code: supplier.taxCode ?? '',
      supplier_phone: supplier.phoneNumber ?? '',
      supplier_email: supplier.email ?? '',
      supplier_contact: primaryRepresentative?.name ?? '',
      payment_term: purchaseOrder.paymentTerm
        ? PAYMENT_TERM_LABELS[purchaseOrder.paymentTerm]
        : '',
      source_purchase_request_codes: [
        ...new Set(orderLines.map((line) => line.purchaseRequestCode)),
      ]
        .sort()
        .join(', '),
      note: purchaseOrder.note ?? '',
      currency_unit:
        purchaseOrder.currency === Currency.VND
          ? 'VNĐ'
          : purchaseOrder.currency,
      exchange_rate:
        purchaseOrder.currency === Currency.VND
          ? ''
          : formatDecimal(purchaseOrder.exchangeRate, 6),
      order_items: amounts.items.map((line, index) => ({
        stt: index + 1,
        item_code: line.item.code,
        item_name: line.item.name,
        quantity: formatDecimal(line.quantity),
        unit_name: line.unit.name,
        converted_quantity:
          line.quotationQuantity !== null
            ? `${formatDecimal(line.quotationQuantity)} ${line.quotationUnit ?? ''}`.trim()
            : '-',
        unit_price:
          line.unitPrice !== null ? formatDecimal(line.unitPrice) : '',
        line_total:
          line.unitPrice !== null ? formatDecimal(line.lineTotal) : '',
        line_vat_percent: formatDecimal(line.vatPercent),
        line_vat_amount:
          line.unitPrice !== null ? formatDecimal(line.vatAmount) : '',
        line_amount_with_vat:
          line.unitPrice !== null ? formatDecimal(line.amountWithVat) : '',
      })),
      subtotal: formatDecimal(amounts.subtotal),
      vat_amount: formatDecimal(amounts.vatAmount),
      vat_rates: amounts.vatByRate
        .map(
          (rate) =>
            `${formatDecimal(rate.vatPercent)}%: ${formatDecimal(rate.vatAmount)}`,
        )
        .join(' · '),
      other_cost: formatDecimal(purchaseOrder.otherCost),
      grand_total: formatDecimal(amounts.totalAmount),
      advance_payment: formatDecimal(purchaseOrder.advancePaymentAmount),
      balance_due: formatDecimal(amounts.balanceDue),
      creator_name: quotation?.creatorBy?.fullName ?? '',
      creator_date: quotation?.createdAt
        ? format(quotation.createdAt, 'dd/MM/yyyy', { in: vnZone })
        : '',
      approver_name: quotation?.approverBy?.fullName ?? '',
      approver_date: quotation?.approvedAt
        ? format(quotation.approvedAt, 'dd/MM/yyyy', { in: vnZone })
        : '',
    };

    const buffer = await this.pdfRendererService.render(
      FormTemplateType.PURCHASE_ORDER,
      context,
    );

    const fileName = buildFormPdfFileName(
      FormTemplateType.PURCHASE_ORDER,
      purchaseOrder.code,
    );
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
    });
  }
}
