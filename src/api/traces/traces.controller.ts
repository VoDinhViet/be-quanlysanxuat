import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { ApiAuth } from '../../decorators/http.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import {
  getItemTraceReqSchema,
  type GetItemTraceReq,
} from './schemas/get-item-trace.req.schema.js';
import {
  getOrderTraceReqSchema,
  type GetOrderTraceReq,
} from './schemas/get-order-trace.req.schema.js';
import {
  getPurchaseTraceReqSchema,
  type GetPurchaseTraceReq,
} from './schemas/get-purchase-trace.req.schema.js';
import {
  getSupplierTraceReqSchema,
  type GetSupplierTraceReq,
} from './schemas/get-supplier-trace.req.schema.js';
import { TraceStepResDto } from './dto/trace-step.res.dto.js';
import { TracesService } from './traces.service.js';

// Truy vết đi qua nhiều miền nên mỗi route đòi đủ quyền đọc của mọi miền nó chạm tới
@ApiTags('Traces')
@Controller('traces')
export class TracesController {
  constructor(private readonly tracesService: TracesService) {}

  @Get('order')
  @Permissions(
    'orders:read',
    'production:read',
    'purchasing:read',
    'purchase-requests:read',
    'iqc:read',
    'oqc:read',
    'outsourcing:read',
    'inventory:read',
  )
  @ApiAuth({
    type: TraceStepResDto,
    isArray: true,
    summary:
      'Trace a sales order through production orders, jobs, operations, OQC, purchase requests, purchase orders, receipts, IQC and returns',
  })
  getOrderTrace(
    @Query({ schema: getOrderTraceReqSchema })
    query: GetOrderTraceReq,
  ): Promise<TraceStepResDto[]> {
    return this.tracesService.traceOrder(query.orderCode);
  }

  @Get('purchase')
  @Permissions(
    'purchasing:read',
    'purchase-requests:read',
    'iqc:read',
    'inventory:read',
  )
  @ApiAuth({
    type: TraceStepResDto,
    isArray: true,
    summary:
      'Trace a purchasing document from purchase request to purchase order, receipt, IQC, supplier return and payment',
  })
  getPurchaseTrace(
    @Query({ schema: getPurchaseTraceReqSchema })
    query: GetPurchaseTraceReq,
  ): Promise<TraceStepResDto[]> {
    return this.tracesService.tracePurchase(query.code);
  }

  @Get('supplier')
  @Permissions(
    'suppliers:read',
    'purchasing:read',
    'purchase-requests:read',
    'iqc:read',
    'orders:read',
    'business-partners:read',
    'outsourcing:read',
    'inventory:read',
  )
  @ApiAuth({
    type: TraceStepResDto,
    isArray: true,
    summary:
      'Trace a supplier: open purchase orders, recent IQC failures, pending returns, open outsourcing and the sales orders affected',
  })
  getSupplierTrace(
    @Query({ schema: getSupplierTraceReqSchema })
    query: GetSupplierTraceReq,
  ): Promise<TraceStepResDto[]> {
    return this.tracesService.traceSupplier(query.supplier);
  }

  @Get('item-supply')
  @Permissions(
    'items:read',
    'inventory:read',
    'purchase-requests:read',
    'purchasing:read',
    'suppliers:read',
  )
  @ApiAuth({
    type: TraceStepResDto,
    isArray: true,
    summary:
      'Trace the supply of a material or product: products using it, open purchase requests and open purchase orders',
  })
  getItemSupplyTrace(
    @Query({ schema: getItemTraceReqSchema })
    query: GetItemTraceReq,
  ): Promise<TraceStepResDto[]> {
    return this.tracesService.traceItemSupply(query.itemCode);
  }

  @Get('item-structure')
  @Permissions('items:read', 'inventory:read', 'operations:read')
  @ApiAuth({
    type: TraceStepResDto,
    isArray: true,
    summary: 'Trace the BOM tree and operations of a product',
  })
  getItemStructureTrace(
    @Query({ schema: getItemTraceReqSchema })
    query: GetItemTraceReq,
  ): Promise<TraceStepResDto[]> {
    return this.tracesService.traceItemStructure(query.itemCode);
  }
}
