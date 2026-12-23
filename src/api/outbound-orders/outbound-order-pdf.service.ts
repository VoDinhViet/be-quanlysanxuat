import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { format } from 'date-fns';
import { asc, eq } from 'drizzle-orm';

import { vnZone } from '../../common/utils/time.js';
import { formatDecimal } from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database } from '../../database/database.type.js';
import {
  items,
  orderItems,
  orders,
  outboundOrderItems,
  units,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import {
  FormTemplateType,
  buildFormPdfFileName,
} from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';

@Injectable()
export class OutboundOrderPdfService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly pdfRendererService: PdfRendererService,
  ) {}

  async exportOutboundOrderPdf(
    outboundOrderId: string,
  ): Promise<StreamableFile> {
    const [outboundOrder, deliveryLines] = await Promise.all([
      this.db.query.outboundOrders.findFirst({
        where: { id: outboundOrderId },
        with: { partner: true, creatorBy: true, approverBy: true },
      }),
      this.db
        .select({
          buyerPoNo: orders.buyerPoNo,
          consigneeAddress: orders.consigneeAddress,
          itemName: items.name,
          unitName: units.name,
          quantity: outboundOrderItems.quantity,
          ngQuantity: outboundOrderItems.ngQuantity,
          note: outboundOrderItems.note,
        })
        .from(outboundOrderItems)
        .innerJoin(items, eq(items.id, outboundOrderItems.itemId))
        .innerJoin(units, eq(units.id, items.unitId))
        .innerJoin(
          orderItems,
          eq(orderItems.id, outboundOrderItems.orderItemId),
        )
        .innerJoin(orders, eq(orders.id, orderItems.orderId))
        .where(eq(outboundOrderItems.outboundOrderId, outboundOrderId))
        .orderBy(asc(outboundOrderItems.sortOrder)),
    ]);

    if (!outboundOrder) {
      throw new AppException(ErrorCode.E195, HttpStatus.NOT_FOUND);
    }

    const { partner } = outboundOrder;

    const context = {
      code: outboundOrder.code,
      fulfillment_date: format(outboundOrder.fulfillmentDate, 'dd/MM/yyyy', {
        in: vnZone,
      }),
      partner_name: partner.name,
      delivery_address:
        (outboundOrder.deliveryAddress || deliveryLines[0]?.consigneeAddress) ??
        '',
      partner_tax_code: partner.taxCode ?? '',
      partner_phone: partner.phoneNumber ?? outboundOrder.receiverPhone ?? '',
      receiver_name: outboundOrder.receiverName ?? '',
      partner_email: partner.email ?? '',
      delivery_items: deliveryLines.map((line, index) => ({
        stt: index + 1,
        buyer_po_no: line.buyerPoNo ?? '',
        item_name: line.itemName,
        unit_name: line.unitName,
        quantity: formatDecimal(line.quantity),
        ng_quantity: formatDecimal(line.ngQuantity),
        note: line.note ?? '',
      })),
      note: outboundOrder.note ?? '',
      creator_name: outboundOrder.creatorBy?.fullName ?? '',
      creator_date: format(outboundOrder.createdAt, 'dd/MM/yyyy', {
        in: vnZone,
      }),
      approver_name: outboundOrder.approverBy?.fullName ?? '',
      approver_date: outboundOrder.approvedAt
        ? format(outboundOrder.approvedAt, 'dd/MM/yyyy', { in: vnZone })
        : '',
    };

    const buffer = await this.pdfRendererService.render(
      FormTemplateType.DELIVERY_NOTE,
      context,
    );

    const fileName = buildFormPdfFileName(
      FormTemplateType.DELIVERY_NOTE,
      outboundOrder.code,
    );
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
    });
  }
}
