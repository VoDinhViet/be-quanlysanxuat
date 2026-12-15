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
import { RoutingsService } from './routings.service.js';
import { CreateRoutingOperationReqDto } from './dto/create-routing-operation.req.dto.js';
import { GetRoutingOperationsReqDto } from './dto/get-routing-operations.req.dto.js';
import { RoutingOperationResDto } from './dto/routing-operation.res.dto.js';
import { UpdateRoutingOperationReqDto } from './dto/update-routing-operation.req.dto.js';

@ApiTags('Boms')
@Controller('items/:itemId/operations')
export class RoutingsController {
  constructor(private readonly routingsService: RoutingsService) {}

  @Get()
  @Permissions('items:read')
  @ApiAuth({
    type: RoutingOperationResDto,
    summary:
      "List an item's own routing (as-used, Công đoạn Cấp 0), in run order",
    isPaginated: true,
  })
  getRoutingOperations(
    @UUIDParam('itemId') itemId: string,
    @Query() reqDto: GetRoutingOperationsReqDto,
  ): Promise<OffsetPaginatedDto<RoutingOperationResDto>> {
    return this.routingsService.getRoutingOperations(itemId, reqDto);
  }

  @Post()
  @Permissions('items:bom-manage')
  @ApiAuth({
    summary: 'Create a routing step ("[+]") for Cấp 0 of this item',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createRoutingOperation(
    @UUIDParam('itemId') itemId: string,
    @Body() reqDto: CreateRoutingOperationReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.routingsService.createRoutingOperation(
      itemId,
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
  updateRoutingOperation(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('stepId') stepId: string,
    @Body() reqDto: UpdateRoutingOperationReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.routingsService.updateRoutingOperation(
      itemId,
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
  deleteRoutingOperation(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('stepId') stepId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.routingsService.deleteRoutingOperation(
      itemId,
      stepId,
      payload.userId,
    );
  }
}
