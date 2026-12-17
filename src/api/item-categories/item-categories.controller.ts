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

import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import {
  createItemCategoryReqSchema,
  type CreateItemCategoryReq,
} from './schemas/create-item-category.req.schema.js';
import {
  getItemCategoriesReqSchema,
  type GetItemCategoriesReq,
} from './schemas/get-item-categories.req.schema.js';
import { ItemCategoryResDto } from './dto/item-category.res.dto.js';
import {
  updateItemCategoryReqSchema,
  type UpdateItemCategoryReq,
} from './schemas/update-item-category.req.schema.js';
import { ItemCategoriesService } from './item-categories.service.js';

@ApiTags('Item categories')
@Controller('item-categories')
export class ItemCategoriesController {
  constructor(private readonly itemCategoriesService: ItemCategoriesService) {}

  @Get()
  @ApiAuth({
    type: ItemCategoryResDto,
    summary: 'List item categories (nhóm vật tư)',
    isArray: true,
  })
  getItemCategories(
    @Query({ schema: getItemCategoriesReqSchema }) query: GetItemCategoriesReq,
  ): Promise<ItemCategoryResDto[]> {
    return this.itemCategoriesService.getItemCategories(query);
  }

  @Get(':itemCategoryId')
  @ApiAuth({
    type: ItemCategoryResDto,
    summary: 'Get item category detail',
  })
  getItemCategory(
    @UUIDParam('itemCategoryId') itemCategoryId: string,
  ): Promise<ItemCategoryResDto> {
    return this.itemCategoriesService.getItemCategory(itemCategoryId);
  }

  @Post()
  @Permissions('items:create')
  @ApiAuth({
    summary: 'Create an item category',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createItemCategory(
    @Body({ schema: createItemCategoryReqSchema }) body: CreateItemCategoryReq,
  ): Promise<void> {
    return this.itemCategoriesService.createItemCategory(body);
  }

  @Patch(':itemCategoryId')
  @Permissions('items:update')
  @ApiAuth({
    summary: 'Update an item category',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateItemCategory(
    @UUIDParam('itemCategoryId') itemCategoryId: string,
    @Body({ schema: updateItemCategoryReqSchema }) body: UpdateItemCategoryReq,
  ): Promise<void> {
    return this.itemCategoriesService.updateItemCategory(itemCategoryId, body);
  }

  @Delete(':itemCategoryId')
  @Permissions('items:update')
  @ApiAuth({
    summary:
      'Delete an item category (hard delete; blocked if any item uses it)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteItemCategory(
    @UUIDParam('itemCategoryId') itemCategoryId: string,
  ): Promise<void> {
    return this.itemCategoriesService.deleteItemCategory(itemCategoryId);
  }
}
