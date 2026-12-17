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

import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import { BomOperationsService } from './bom-operations.service.js';
import { BomOperationResDto } from './dto/bom-operation.res.dto.js';
import {
  createBomOperationReqSchema,
  type CreateBomOperationReq,
} from './schemas/create-bom-operation.req.schema.js';
import {
  getBomOperationsReqSchema,
  type GetBomOperationsReq,
} from './schemas/get-bom-operations.req.schema.js';
import {
  updateBomOperationReqSchema,
  type UpdateBomOperationReq,
} from './schemas/update-bom-operation.req.schema.js';

@ApiTags('Boms')
@Controller('items/:itemId/bom/items/:bomItemId/operations')
export class BomOperationsController {
  constructor(private readonly bomOperationsService: BomOperationsService) {}

  @Get()
  @Permissions('items:read')
  @ApiAuth({
    type: BomOperationResDto,
    summary:
      "List one BOM node's own routing (as-used, Công đoạn), in run order",
    isPaginated: true,
  })
  getBomOperations(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('bomItemId') bomItemId: string,
    @Query({ schema: getBomOperationsReqSchema }) query: GetBomOperationsReq,
  ): Promise<OffsetPaginatedDto<BomOperationResDto>> {
    return this.bomOperationsService.getBomOperations(itemId, bomItemId, query);
  }

  @Post()
  @Permissions('items:bom-manage')
  @ApiAuth({
    summary: 'Create a routing step ("[+]") for this BOM node',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createBomOperation(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('bomItemId') bomItemId: string,
    @Body({ schema: createBomOperationReqSchema }) body: CreateBomOperationReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.bomOperationsService.createBomOperation(
      itemId,
      bomItemId,
      body,
      payload.userId,
    );
  }

  @Patch(':stepId')
  @Permissions('items:bom-manage')
  @ApiAuth({
    summary: 'Update a routing step (STT chạy/note)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateBomOperation(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('bomItemId') bomItemId: string,
    @UUIDParam('stepId') stepId: string,
    @Body({ schema: updateBomOperationReqSchema }) body: UpdateBomOperationReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.bomOperationsService.updateBomOperation(
      itemId,
      bomItemId,
      stepId,
      body,
      payload.userId,
    );
  }

  @Delete(':stepId')
  @Permissions('items:bom-manage')
  @ApiAuth({
    summary: 'Delete a routing step ("[X]")',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteBomOperation(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('bomItemId') bomItemId: string,
    @UUIDParam('stepId') stepId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.bomOperationsService.deleteBomOperation(
      itemId,
      bomItemId,
      stepId,
      payload.userId,
    );
  }
}
