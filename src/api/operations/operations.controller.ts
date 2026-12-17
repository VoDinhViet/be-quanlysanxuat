import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';

import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import {
  createOperationReqSchema,
  type CreateOperationReq,
} from './schemas/create-operation.req.schema.js';
import {
  getOperationAssignmentsReqSchema,
  type GetOperationAssignmentsReq,
} from './schemas/get-operation-assignments.req.schema.js';
import {
  getOperationOptionsReqSchema,
  type GetOperationOptionsReq,
} from './schemas/get-operation-options.req.schema.js';
import {
  getOperationsReqSchema,
  type GetOperationsReq,
} from './schemas/get-operations.req.schema.js';
import {
  updateOperationAssignmentsReqSchema,
  type UpdateOperationAssignmentsReq,
} from './schemas/update-operation-assignments.req.schema.js';
import {
  updateOperationReqSchema,
  type UpdateOperationReq,
} from './schemas/update-operation.req.schema.js';
import { OperationsService } from './operations.service.js';
import type { PageUserRes } from '../users/schemas/page-user.res.schema.js';
import type { OperationRefRes } from './schemas/operation-ref.res.schema.js';
import type { OperationRes } from './schemas/operation.res.schema.js';

@Controller('operations')
export class OperationsController {
  constructor(private readonly operationsService: OperationsService) {}

  @Get()
  @Permissions('operations:read')
  @ApiAuth({
    summary: 'List operations (công đoạn) — phân trang, tìm theo tên',
  })
  getOperations(
    @Query({ schema: getOperationsReqSchema }) query: GetOperationsReq,
  ): Promise<OffsetPaginatedDto<OperationRes>> {
    return this.operationsService.getOperations(query);
  }

  // Declared before `:operationId` so "options" isn't parsed as an id.
  @Get('options')
  @Permissions('operations:read')
  @ApiAuth({
    summary: 'Operation options for dropdowns/pickers (unpaginated, capped)',
  })
  getOperationOptions(
    @Query({ schema: getOperationOptionsReqSchema })
    query: GetOperationOptionsReq,
  ): Promise<OperationRefRes[]> {
    return this.operationsService.getOperationOptions(query);
  }

  @Get(':operationId')
  @Permissions('operations:read')
  @ApiAuth({ summary: 'Get operation detail' })
  getOperation(
    @UUIDParam('operationId') operationId: string,
  ): Promise<OperationRes> {
    return this.operationsService.getOperation(operationId);
  }

  @Get(':operationId/assignments')
  @Permissions('operations:read')
  @ApiAuth({
    summary:
      'Nhân sự được phân công vào công đoạn — phân trang, tìm theo mã/họ tên (công đoạn = tổ sản xuất)',
  })
  getOperationAssignments(
    @UUIDParam('operationId') operationId: string,
    @Query({ schema: getOperationAssignmentsReqSchema })
    query: GetOperationAssignmentsReq,
  ): Promise<OffsetPaginatedDto<PageUserRes>> {
    return this.operationsService.getOperationAssignments(operationId, query);
  }

  @Get(':operationId/assignments/ids')
  @Permissions('operations:read')
  @ApiAuth({
    summary:
      'Toàn bộ id nhân sự đang được phân công (không phân trang) — lựa chọn ban đầu của hộp thoại phân công hàng loạt',
  })
  getOperationAssignmentIds(
    @UUIDParam('operationId') operationId: string,
  ): Promise<string[]> {
    return this.operationsService.getOperationAssignmentIds(operationId);
  }

  @Post()
  @Permissions('operations:create')
  @ApiAuth({
    summary: 'Create an operation (công đoạn)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createOperation(
    @Body({ schema: createOperationReqSchema }) body: CreateOperationReq,
    @CurrentUser() user: JwtPayloadType,
  ): Promise<void> {
    return this.operationsService.createOperation(body, user.userId);
  }

  @Patch(':operationId')
  @Permissions('operations:update')
  @ApiAuth({
    summary: 'Update an operation (công đoạn)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateOperation(
    @UUIDParam('operationId') operationId: string,
    @Body({ schema: updateOperationReqSchema }) body: UpdateOperationReq,
  ): Promise<void> {
    return this.operationsService.updateOperation(operationId, body);
  }

  @Put(':operationId/assignments')
  @Permissions('operations:update')
  @ApiAuth({
    summary:
      'Đặt lại toàn bộ nhân sự được phân công vào công đoạn (một người có thể thuộc nhiều công đoạn)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  setOperationAssignments(
    @UUIDParam('operationId') operationId: string,
    @Body({ schema: updateOperationAssignmentsReqSchema })
    body: UpdateOperationAssignmentsReq,
  ): Promise<void> {
    return this.operationsService.setOperationAssignments(operationId, body);
  }

  @Delete(':operationId')
  @Permissions('operations:delete')
  @ApiAuth({
    summary:
      'Delete an operation (soft delete; blocked if it has any routing/BOM step)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteOperation(
    @UUIDParam('operationId') operationId: string,
  ): Promise<void> {
    return this.operationsService.deleteOperation(operationId);
  }
}
