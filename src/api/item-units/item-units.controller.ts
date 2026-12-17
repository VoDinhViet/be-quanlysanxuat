import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import {
  createItemUnitReqSchema,
  type CreateItemUnitReq,
} from './schemas/create-item-unit.req.schema.js';
import { ItemUnitResDto } from './dto/item-unit.res.dto.js';
import {
  updateItemUnitReqSchema,
  type UpdateItemUnitReq,
} from './schemas/update-item-unit.req.schema.js';
import { ItemUnitsService } from './item-units.service.js';

@ApiTags('Items')
@Controller('items/:itemId/units')
export class ItemUnitsController {
  constructor(private readonly itemUnitsService: ItemUnitsService) {}

  @Get()
  @Permissions('items:read')
  @ApiAuth({
    type: ItemUnitResDto,
    summary: "List an item's secondary units and their conversion factors",
    isArray: true,
  })
  getItemUnits(@UUIDParam('itemId') itemId: string): Promise<ItemUnitResDto[]> {
    return this.itemUnitsService.getItemUnits(itemId);
  }

  @Post()
  @Permissions('items:update')
  @ApiAuth({
    summary: 'Add a secondary unit + conversion factor for this item',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createItemUnit(
    @UUIDParam('itemId') itemId: string,
    @Body({ schema: createItemUnitReqSchema }) body: CreateItemUnitReq,
  ): Promise<void> {
    return this.itemUnitsService.createItemUnit(itemId, body);
  }

  @Patch(':unitId')
  @Permissions('items:update')
  @ApiAuth({
    summary: 'Update the conversion factor of a secondary unit',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateItemUnit(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('unitId') unitId: string,
    @Body({ schema: updateItemUnitReqSchema }) body: UpdateItemUnitReq,
  ): Promise<void> {
    return this.itemUnitsService.updateItemUnit(itemId, unitId, body);
  }

  @Delete(':unitId')
  @Permissions('items:update')
  @ApiAuth({
    summary: 'Remove a secondary unit from this item',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteItemUnit(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('unitId') unitId: string,
  ): Promise<void> {
    return this.itemUnitsService.deleteItemUnit(itemId, unitId);
  }
}
