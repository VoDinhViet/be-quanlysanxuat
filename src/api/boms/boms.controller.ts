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

import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import { BomItemResDto } from './dto/bom-item.res.dto.js';
import {
  createBomItemReqSchema,
  type CreateBomItemReq,
} from './schemas/create-bom-item.req.schema.js';
import {
  updateBomItemReqSchema,
  type UpdateBomItemReq,
} from './schemas/update-bom-item.req.schema.js';
import { BomsService } from './boms.service.js';

@ApiTags('Boms')
@Controller('items/:itemId/bom')
export class BomsController {
  constructor(private readonly bomsService: BomsService) {}

  @Get()
  @Permissions('items:read')
  @ApiAuth({
    type: BomItemResDto,
    summary: "Get an item's BOM structure tree (Cấu trúc sản phẩm)",
    isArray: true,
  })
  getBomItems(@UUIDParam('itemId') itemId: string): Promise<BomItemResDto[]> {
    return this.bomsService.getBomItems(itemId);
  }

  @Post('items')
  @Permissions('items:bom-manage')
  @ApiAuth({
    summary:
      'Create a BOM node ("[+]") as a child of parentId, or top-level if omitted',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createBomItem(
    @UUIDParam('itemId') itemId: string,
    @Body({ schema: createBomItemReqSchema }) body: CreateBomItemReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.bomsService.createBomItem(itemId, body, payload.userId);
  }

  @Patch('items/:bomItemId')
  @Permissions('items:bom-manage')
  @ApiAuth({
    summary: 'Update a BOM node (inline SL/note/order)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateBomItem(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('bomItemId') bomItemId: string,
    @Body({ schema: updateBomItemReqSchema }) body: UpdateBomItemReq,
  ): Promise<void> {
    return this.bomsService.updateBomItem(itemId, bomItemId, body);
  }

  @Delete('items/:bomItemId')
  @Permissions('items:bom-manage')
  @ApiAuth({
    summary: 'Delete a BOM node ("[X]") and its subtree',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteBomItem(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('bomItemId') bomItemId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.bomsService.deleteBomItem(itemId, bomItemId, payload.userId);
  }
}
