import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import {
  createInventoryAdjustmentReqSchema,
  type CreateInventoryAdjustmentReq,
} from './schemas/create-inventory-adjustment.req.schema.js';
import {
  getInventoryAdjustmentsReqSchema,
  type GetInventoryAdjustmentsReq,
} from './schemas/get-inventory-adjustments.req.schema.js';
import { InventoryAdjustmentResDto } from './dto/inventory-adjustment.res.dto.js';
import { PageInventoryAdjustmentResDto } from './dto/page-inventory-adjustment.res.dto.js';
import {
  updateInventoryAdjustmentReqSchema,
  type UpdateInventoryAdjustmentReq,
} from './schemas/update-inventory-adjustment.req.schema.js';
import { InventoryAdjustmentsService } from './inventory-adjustments.service.js';

@ApiTags('Inventory Adjustments')
@Controller('inventory-adjustments')
export class InventoryAdjustmentsController {
  constructor(
    private readonly inventoryAdjustmentsService: InventoryAdjustmentsService,
  ) {}

  @Get()
  @Permissions('inventory:read')
  @ApiAuth({
    type: PageInventoryAdjustmentResDto,
    summary:
      'List inventory adjustments (phiếu điều chỉnh tồn — kiểm kê/hao hụt)',
    isPaginated: true,
  })
  getInventoryAdjustments(
    @Query({ schema: getInventoryAdjustmentsReqSchema })
    query: GetInventoryAdjustmentsReq,
  ): Promise<OffsetPaginatedDto<PageInventoryAdjustmentResDto>> {
    return this.inventoryAdjustmentsService.getInventoryAdjustments(query);
  }

  @Get(':adjustmentId')
  @Permissions('inventory:read')
  @ApiAuth({
    type: InventoryAdjustmentResDto,
    summary: 'Get inventory adjustment detail',
  })
  getInventoryAdjustment(
    @UUIDParam('adjustmentId') adjustmentId: string,
  ): Promise<InventoryAdjustmentResDto> {
    return this.inventoryAdjustmentsService.getInventoryAdjustment(
      adjustmentId,
    );
  }

  @Post()
  @Permissions('inventory:create')
  @ApiAuth({
    summary:
      'Create an inventory adjustment — always DRAFT, does not touch stock',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createInventoryAdjustment(
    @Body({ schema: createInventoryAdjustmentReqSchema })
    body: CreateInventoryAdjustmentReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.inventoryAdjustmentsService.createInventoryAdjustment(
      body,
      payload.userId,
    );
  }

  @Patch(':adjustmentId')
  @Permissions('inventory:update')
  @ApiAuth({
    summary: 'Update an inventory adjustment — only while DRAFT',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateInventoryAdjustment(
    @UUIDParam('adjustmentId') adjustmentId: string,
    @Body({ schema: updateInventoryAdjustmentReqSchema })
    body: UpdateInventoryAdjustmentReq,
  ): Promise<void> {
    return this.inventoryAdjustmentsService.updateInventoryAdjustment(
      adjustmentId,
      body,
    );
  }

  @Delete(':adjustmentId')
  @Permissions('inventory:delete')
  @ApiAuth({
    summary: 'Delete an inventory adjustment — only while DRAFT',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteInventoryAdjustment(
    @UUIDParam('adjustmentId') adjustmentId: string,
  ): Promise<void> {
    return this.inventoryAdjustmentsService.deleteInventoryAdjustment(
      adjustmentId,
    );
  }

  @Post(':adjustmentId/post')
  @Permissions('inventory:update')
  @ApiAuth({
    summary:
      'Post a DRAFT adjustment — sinh bút toán + cộng/trừ tồn, sau đó phiếu bất biến',
    statusCode: HttpStatus.NO_CONTENT,
  })
  postInventoryAdjustment(
    @UUIDParam('adjustmentId') adjustmentId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.inventoryAdjustmentsService.postInventoryAdjustment(
      adjustmentId,
      payload.userId,
    );
  }

  @Post(':adjustmentId/cancel')
  @Permissions('inventory:update')
  @ApiAuth({
    summary:
      'Cancel an adjustment — from DRAFT just voids it; from POSTED reverses its transactions first',
    statusCode: HttpStatus.NO_CONTENT,
  })
  cancelInventoryAdjustment(
    @UUIDParam('adjustmentId') adjustmentId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.inventoryAdjustmentsService.cancelInventoryAdjustment(
      adjustmentId,
      payload.userId,
    );
  }
}
