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
import { ProductOperationsService } from './product-operations.service.js';
import {
  createProductOperationReqSchema,
  type CreateProductOperationReq,
} from './schemas/create-product-operation.req.schema.js';
import {
  getProductOperationsReqSchema,
  type GetProductOperationsReq,
} from './schemas/get-product-operations.req.schema.js';
import type { ProductOperationRes } from './schemas/product-operation.res.schema.js';
import {
  updateProductOperationReqSchema,
  type UpdateProductOperationReq,
} from './schemas/update-product-operation.req.schema.js';

@Controller('items/:itemId/operations')
export class ProductOperationsController {
  constructor(
    private readonly productOperationsService: ProductOperationsService,
  ) {}

  @Get()
  @Permissions('items:read')
  @ApiAuth({ summary: "List a product's operations in run order" })
  getProductOperations(
    @UUIDParam('itemId') itemId: string,
    @Query({ schema: getProductOperationsReqSchema })
    query: GetProductOperationsReq,
  ): Promise<OffsetPaginatedDto<ProductOperationRes>> {
    return this.productOperationsService.getProductOperations(itemId, query);
  }

  @Post()
  @Permissions('items:bom-manage')
  @ApiAuth({
    summary: 'Add an operation to the product',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createProductOperation(
    @UUIDParam('itemId') itemId: string,
    @Body({ schema: createProductOperationReqSchema })
    body: CreateProductOperationReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productOperationsService.createProductOperation(
      itemId,
      body,
      payload.userId,
    );
  }

  @Patch(':productOperationId')
  @Permissions('items:bom-manage')
  @ApiAuth({
    summary: 'Update the type, order or note of a product operation',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateProductOperation(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('productOperationId') productOperationId: string,
    @Body({ schema: updateProductOperationReqSchema })
    body: UpdateProductOperationReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productOperationsService.updateProductOperation(
      itemId,
      productOperationId,
      body,
      payload.userId,
    );
  }

  @Delete(':productOperationId')
  @Permissions('items:bom-manage')
  @ApiAuth({
    summary: 'Delete a product operation that no BOM line uses',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteProductOperation(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('productOperationId') productOperationId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productOperationsService.deleteProductOperation(
      itemId,
      productOperationId,
      payload.userId,
    );
  }
}
