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

import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import { RoutingsService } from './routings.service.js';
import {
  createRoutingOperationReqSchema,
  type CreateRoutingOperationReq,
} from './schemas/create-routing-operation.req.schema.js';
import {
  getRoutingOperationsReqSchema,
  type GetRoutingOperationsReq,
} from './schemas/get-routing-operations.req.schema.js';
import {
  updateRoutingOperationReqSchema,
  type UpdateRoutingOperationReq,
} from './schemas/update-routing-operation.req.schema.js';
import type { RoutingOperationRes } from './schemas/routing-operation.res.schema.js';

@Controller('items/:itemId/operations')
export class RoutingsController {
  constructor(private readonly routingsService: RoutingsService) {}

  @Get()
  @Permissions('items:read')
  @ApiAuth({
    summary:
      "List an item's own routing (as-used, Công đoạn Cấp 0), in run order",
  })
  getRoutingOperations(
    @UUIDParam('itemId') itemId: string,
    @Query({ schema: getRoutingOperationsReqSchema })
    query: GetRoutingOperationsReq,
  ): Promise<OffsetPaginatedDto<RoutingOperationRes>> {
    return this.routingsService.getRoutingOperations(itemId, query);
  }

  @Post()
  @Permissions('items:bom-manage')
  @ApiAuth({
    summary: 'Create a routing step ("[+]") for Cấp 0 of this item',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createRoutingOperation(
    @UUIDParam('itemId') itemId: string,
    @Body({ schema: createRoutingOperationReqSchema })
    body: CreateRoutingOperationReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.routingsService.createRoutingOperation(
      itemId,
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
  updateRoutingOperation(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('stepId') stepId: string,
    @Body({ schema: updateRoutingOperationReqSchema })
    body: UpdateRoutingOperationReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.routingsService.updateRoutingOperation(
      itemId,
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
