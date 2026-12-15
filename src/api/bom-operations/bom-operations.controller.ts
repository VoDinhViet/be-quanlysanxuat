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
import { CreateBomOperationReqDto } from './dto/create-bom-operation.req.dto.js';
import { GetBomOperationsReqDto } from './dto/get-bom-operations.req.dto.js';
import { UpdateBomOperationReqDto } from './dto/update-bom-operation.req.dto.js';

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
    @Query() reqDto: GetBomOperationsReqDto,
  ): Promise<OffsetPaginatedDto<BomOperationResDto>> {
    return this.bomOperationsService.getBomOperations(
      itemId,
      bomItemId,
      reqDto,
    );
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
    @Body() reqDto: CreateBomOperationReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.bomOperationsService.createBomOperation(
      itemId,
      bomItemId,
      reqDto,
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
    @Body() reqDto: UpdateBomOperationReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.bomOperationsService.updateBomOperation(
      itemId,
      bomItemId,
      stepId,
      reqDto,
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
