import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';

import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import {
  type CopyItemReq,
  copyItemReqSchema,
} from './schemas/copy-item.req.schema.js';
import {
  type CreateItemReq,
  createItemReqSchema,
} from './schemas/create-item.req.schema.js';
import {
  type ExportItemsReq,
  exportItemsReqSchema,
} from './schemas/export-items.req.schema.js';
import {
  type GetItemIssuesReq,
  getItemIssuesReqSchema,
} from './schemas/get-item-issues.req.schema.js';
import {
  type GetItemOptionsReq,
  getItemOptionsReqSchema,
} from './schemas/get-item-options.req.schema.js';
import {
  type GetItemsReq,
  getItemsReqSchema,
} from './schemas/get-items.req.schema.js';
import {
  type UpdateItemReq,
  updateItemReqSchema,
} from './schemas/update-item.req.schema.js';
import { ITEM_IMPORT_MAX_FILE_SIZE } from './items.import.js';
import { ItemsService } from './items.service.js';
import type { ItemDeleteBlockersRes } from './schemas/item-delete-blockers.res.schema.js';
import type { ItemIssueRes } from './schemas/item-issue.res.schema.js';
import type { ItemOptionRes } from './schemas/item-option.res.schema.js';
import type { ItemRes } from './schemas/item.res.schema.js';
import type { PageItemRes } from './schemas/page-item.res.schema.js';

@Controller('items')
export class ItemsController {
  constructor(private readonly itemsService: ItemsService) {}

  @Get()
  @Permissions('items:read')
  @ApiAuth({ summary: 'List items (FG/SUPPLY)' })
  getItems(
    @Query({ schema: getItemsReqSchema })
    query: GetItemsReq,
  ): Promise<OffsetPaginatedDto<PageItemRes>> {
    return this.itemsService.getItems(query);
  }

  @Get('options')
  @Permissions('items:read')
  @ApiAuth({ summary: 'List items for dropdown (max 100, ACTIVE only)' })
  getItemOptions(
    @Query({ schema: getItemOptionsReqSchema })
    query: GetItemOptionsReq,
  ): Promise<ItemOptionRes[]> {
    return this.itemsService.getItemOptions(query);
  }

  @Get('export')
  @Permissions('items:read')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách hàng hoá — cùng bộ lọc GET /items, không phân trang',
  })
  exportItems(
    @Query({ schema: exportItemsReqSchema })
    query: ExportItemsReq,
  ): Promise<StreamableFile> {
    return this.itemsService.exportItems(query);
  }

  @Get('import-template')
  @Permissions('items:create')
  @ApiAuth({ summary: 'Tải file Excel mẫu để nhập vật tư' })
  downloadImportTemplate(): Promise<StreamableFile> {
    return this.itemsService.downloadImportTemplate();
  }

  @Post('import')
  @Permissions('items:create')
  @ApiAuth({
    summary:
      'Nhập vật tư (SUPPLY) từ Excel — tất cả hoặc không; lỗi trả về theo từng dòng',
    statusCode: HttpStatus.NO_CONTENT,
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: ITEM_IMPORT_MAX_FILE_SIZE },
    }),
  )
  importItems(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.itemsService.importItems(file, payload.userId);
  }

  @Get(':itemId')
  @Permissions('items:read')
  @ApiAuth({ summary: 'Get item detail' })
  getItem(@UUIDParam('itemId') itemId: string): Promise<ItemRes> {
    return this.itemsService.getItem(itemId);
  }

  @Post()
  @Permissions('items:create')
  @ApiAuth({ summary: 'Create item', statusCode: HttpStatus.NO_CONTENT })
  createItem(
    @Body({ schema: createItemReqSchema })
    body: CreateItemReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.itemsService.createItem(body, payload.userId);
  }

  @Patch(':itemId')
  @Permissions('items:update')
  @ApiAuth({ summary: 'Update item', statusCode: HttpStatus.NO_CONTENT })
  updateItem(
    @UUIDParam('itemId') itemId: string,
    @Body({ schema: updateItemReqSchema })
    body: UpdateItemReq,
  ): Promise<void> {
    return this.itemsService.updateItem(itemId, body);
  }

  @Get(':itemId/issues')
  @Permissions('items:read')
  @ApiAuth({
    summary:
      "Get an item's exploded supply demand per SUPPLY, gộp theo cây (Thành phần vật tư)",
  })
  getItemIssues(
    @UUIDParam('itemId') itemId: string,
    @Query({ schema: getItemIssuesReqSchema })
    query: GetItemIssuesReq,
  ): Promise<OffsetPaginatedDto<ItemIssueRes>> {
    return this.itemsService.getItemIssues(itemId, query);
  }

  @Get(':itemId/delete-blockers')
  @Permissions('items:delete')
  @ApiAuth({
    summary:
      'Get the documents that block deleting an item (BOM, SO, LSX, Job)',
  })
  getDeleteBlockers(
    @UUIDParam('itemId') itemId: string,
  ): Promise<ItemDeleteBlockersRes> {
    return this.itemsService.getDeleteBlockers(itemId);
  }

  @Delete(':itemId')
  @Permissions('items:delete')
  @ApiAuth({
    summary: 'Delete item (soft delete)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteItem(@UUIDParam('itemId') itemId: string): Promise<void> {
    return this.itemsService.deleteItem(itemId);
  }

  @Post(':itemId/copy')
  @Permissions('items:copy')
  @ApiAuth({
    summary:
      'Copy (clone) an item (Nhân bản): FG keeps its code and takes a new revision; SUPPLY takes a new code',
    statusCode: HttpStatus.CREATED,
  })
  copyItem(
    @UUIDParam('itemId') itemId: string,
    @Body({ schema: copyItemReqSchema })
    body: CopyItemReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.itemsService.copyItem(itemId, body, payload.userId);
  }
}
