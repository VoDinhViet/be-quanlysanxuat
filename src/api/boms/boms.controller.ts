import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Patch,
  Post,
} from '@nestjs/common';

import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import { BomsService } from './boms.service.js';
import type { BomLineRes } from './schemas/bom-line.res.schema.js';
import {
  createBomLineReqSchema,
  type CreateBomLineReq,
} from './schemas/create-bom-line.req.schema.js';
import type { ProductUsingItemRes } from './schemas/product-using-item.res.schema.js';
import {
  updateBomLineReqSchema,
  type UpdateBomLineReq,
} from './schemas/update-bom-line.req.schema.js';

@Controller('items/:itemId')
export class BomsController {
  constructor(private readonly bomsService: BomsService) {}

  @Get('bom')
  @Permissions('items:read')
  @ApiAuth({
    summary: "List a product's BOM lines (supplies and sub-products)",
  })
  getBomLines(@UUIDParam('itemId') itemId: string): Promise<BomLineRes[]> {
    return this.bomsService.getBomLines(itemId);
  }

  @Get('used-in')
  @Permissions('items:read')
  @ApiAuth({ summary: 'List the products whose BOM directly uses the item' })
  getProductsUsingItem(
    @UUIDParam('itemId') itemId: string,
  ): Promise<ProductUsingItemRes[]> {
    return this.bomsService.getProductsUsingItem(itemId);
  }

  @Post('bom/lines')
  @Permissions('items:bom-manage')
  @ApiAuth({
    summary: 'Add a supply or a sub-product to the BOM',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createBomLine(
    @UUIDParam('itemId') itemId: string,
    @Body({ schema: createBomLineReqSchema }) body: CreateBomLineReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.bomsService.createBomLine(itemId, body, payload.userId);
  }

  @Post('bom/confirm')
  @Permissions('items:bom-manage')
  @ApiAuth({
    summary: 'Mark a converted BOM as reviewed so its orders can be approved',
    statusCode: HttpStatus.NO_CONTENT,
  })
  confirmBom(@UUIDParam('itemId') itemId: string): Promise<void> {
    return this.bomsService.confirmBom(itemId);
  }

  @Patch('bom/lines/:bomLineId')
  @Permissions('items:bom-manage')
  @ApiAuth({
    summary: 'Update the quantity, operation, order or note of a BOM line',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateBomLine(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('bomLineId') bomLineId: string,
    @Body({ schema: updateBomLineReqSchema }) body: UpdateBomLineReq,
  ): Promise<void> {
    return this.bomsService.updateBomLine(itemId, bomLineId, body);
  }

  @Delete('bom/lines/:bomLineId')
  @Permissions('items:bom-manage')
  @ApiAuth({
    summary: 'Delete a BOM line',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteBomLine(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('bomLineId') bomLineId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.bomsService.deleteBomLine(itemId, bomLineId, payload.userId);
  }
}
