import { Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { format } from 'date-fns';

import { formatDecimal } from '../../common/utils/decimal.js';
import { vnZone } from '../../common/utils/time.js';
import { amountToWords } from '../../common/utils/amount-to-words.js';
import type { Database } from '../../database/database.type.js';
import { Currency } from '../../database/schemas/index.js';
import {
  FormTemplateType,
  buildFormPdfFileName,
} from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { PaymentRequestsService } from './payment-requests.service.js';

function formatDate(date: Date): string {
  return format(date, 'dd/MM/yyyy', { in: vnZone });
}

/** In phiếu đề nghị thanh toán, cùng khung với đơn đặt hàng NCC. */
@Injectable()
export class PaymentRequestPdfService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly paymentRequestsService: PaymentRequestsService,
    private readonly pdfRendererService: PdfRendererService,
  ) {}

  /** Số liệu lấy nguyên từ chi tiết yêu cầu (`getPaymentRequest`) nên phiếu in luôn khớp màn hình;
   * mã số thuế và tài khoản ngân hàng của NCC đọc thêm vì chi tiết yêu cầu không trả.
   * Ô "Người lập phiếu" ghi người tạo yêu cầu; các ô còn lại để trống cho ký tay. */
  async exportPaymentRequestPdf(
    paymentRequestId: string,
  ): Promise<StreamableFile> {
    const paymentRequest =
      await this.paymentRequestsService.getPaymentRequest(paymentRequestId);
    const { supplier, purchaseOrders, createdBy, currency } = paymentRequest;
    const supplierAccount = await this.db.query.suppliers.findFirst({
      columns: { taxCode: true },
      with: {
        payment: {
          columns: {
            bankName: true,
            bankBranch: true,
            bankAccountNumber: true,
            bankAccountHolder: true,
          },
        },
      },
      where: { id: supplier.id },
    });
    const isVnd = currency === Currency.VND;
    const currencyUnit = isVnd ? 'VNĐ' : currency;

    const context = {
      code: paymentRequest.code,
      created_date: formatDate(paymentRequest.createdAt),
      due_date: formatDate(paymentRequest.dueDate),
      purchase_order_code: purchaseOrders.map((order) => order.code).join(', '),
      purchase_order_date: purchaseOrders
        .map((order) => formatDate(order.orderDate))
        .join(', '),
      supplier_invoice_no: paymentRequest.supplierInvoiceNo ?? '',
      is_urgent: paymentRequest.isUrgent,
      supplier_name: supplier.name,
      supplier_code: supplier.code,
      supplier_address: supplier.address,
      supplier_phone: supplier.phoneNumber ?? '',
      supplier_email: supplier.email ?? '',
      supplier_tax_code: supplierAccount?.taxCode ?? '',
      bank_account_number: supplierAccount?.payment?.bankAccountNumber ?? '',
      bank_account_holder: supplierAccount?.payment?.bankAccountHolder ?? '',
      bank_name: [
        supplierAccount?.payment?.bankName,
        supplierAccount?.payment?.bankBranch,
      ]
        .filter(Boolean)
        .join(' - '),
      currency_unit: currencyUnit,
      exchange_rate_label: isVnd
        ? ''
        : `${formatDecimal(paymentRequest.exchangeRate, 6)} VNĐ/${currencyUnit}`,
      note: paymentRequest.note ?? paymentRequest.purchaseOrderNote ?? '',
      // Chi phí khác và tạm ứng in ở chân bảng, không phải dòng hàng.
      request_items: paymentRequest.items
        .filter((item) => item.inventoryReceiptItemId !== null)
        .map((item, index) => ({
          stt: index + 1,
          item_code: item.supplyCode,
          item_name: item.supplyName,
          ordered_quantity: formatDecimal(item.orderedQty ?? 0),
          received_quantity: formatDecimal(item.receivedQty ?? 0),
          unit_name: item.unit,
          converted_quantity:
            `${formatDecimal(item.billedQuantity ?? 0)} ${item.quotationUnit ?? item.unit ?? ''}`.trim(),
          unit_price: formatDecimal(item.unitPrice ?? 0),
          line_total: formatDecimal(item.lineTotal),
          line_vat_percent: formatDecimal(item.vatPercent ?? 0),
          line_vat_amount: formatDecimal(item.vatAmount),
          line_amount_with_vat: formatDecimal(item.amountWithVat),
        })),
      subtotal: formatDecimal(paymentRequest.subtotal),
      vat_amount: formatDecimal(paymentRequest.vatAmount),
      vat_rates: paymentRequest.vatByRate
        .map(
          (rate) =>
            `${formatDecimal(rate.vatPercent)}%: ${formatDecimal(rate.vatAmount)}`,
        )
        .join(' · '),
      other_cost: formatDecimal(paymentRequest.otherCost),
      other_cost_note: paymentRequest.otherCostNote ?? '',
      purchase_order_total: formatDecimal(
        paymentRequest.purchaseOrderTotalAmount,
      ),
      advance_payment: formatDecimal(paymentRequest.advancePaymentAmount),
      advance_payment_note: paymentRequest.advancePaymentNote ?? '',
      extra_cost: formatDecimal(paymentRequest.extraCost),
      extra_cost_note: paymentRequest.extraCostNote ?? '',
      requested_amount: formatDecimal(paymentRequest.requestedAmount),
      amount_in_words: amountToWords(paymentRequest.requestedAmount, currency),
      creator_name: createdBy?.fullName ?? '',
      creator_date: formatDate(paymentRequest.createdAt),
    };

    const buffer = await this.pdfRendererService.render(
      FormTemplateType.PAYMENT_REQUEST,
      context,
    );

    const fileName = buildFormPdfFileName(
      FormTemplateType.PAYMENT_REQUEST,
      paymentRequest.code,
    );
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
    });
  }
}
