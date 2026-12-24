import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service.js';
import type { GetReceivablePurchaseOrdersReq } from './schemas/get-receivable-purchase-orders.req.schema.js';
import {
  pageReceivablePurchaseOrderResSchema,
  receivablePurchaseOrderResSchema,
  type PageReceivablePurchaseOrderRes,
  type ReceivablePurchaseOrderRes,
} from './schemas/receivable-purchase-order.res.schema.js';

@Injectable()
export class ReceivablePurchaseOrdersService {
  constructor(private readonly purchaseOrdersService: PurchaseOrdersService) {}

  async getReceivablePurchaseOrders(
    query: GetReceivablePurchaseOrdersReq,
  ): Promise<OffsetPaginatedDto<PageReceivablePurchaseOrderRes>> {
    const orderPage = await this.purchaseOrdersService.getPurchaseOrders({
      ...query,
      hasRemainingReceipt: true,
    });
    return new OffsetPaginatedDto(
      z.array(pageReceivablePurchaseOrderResSchema).parse(orderPage.data),
      orderPage.pagination,
    );
  }

  async getReceivablePurchaseOrder(
    purchaseOrderId: string,
  ): Promise<ReceivablePurchaseOrderRes> {
    return receivablePurchaseOrderResSchema.parse(
      await this.purchaseOrdersService.getPurchaseOrder(purchaseOrderId),
    );
  }
}
