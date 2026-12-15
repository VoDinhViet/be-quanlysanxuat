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
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { memoryStorage } from 'multer';

import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { XLSX_MIME } from '../../common/utils/excel.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import { CopyItemReqDto } from './dto/copy-item.req.dto.js';
import { CreateItemReqDto } from './dto/create-item.req.dto.js';
import { ExportItemsReqDto } from './dto/export-items.req.dto.js';
import { GetItemIssuesReqDto } from './dto/get-item-issues.req.dto.js';
import { GetItemOptionsReqDto } from './dto/get-item-options.req.dto.js';
import { GetItemsReqDto } from './dto/get-items.req.dto.js';
import { ItemIssueResDto } from './dto/item-issue.res.dto.js';
import { ItemOptionResDto } from './dto/item-option.res.dto.js';
import { ItemResDto } from './dto/item.res.dto.js';
import { PageItemResDto } from './dto/page-item.res.dto.js';
import { UpdateItemReqDto } from './dto/update-item.req.dto.js';
import { ITEM_IMPORT_MAX_FILE_SIZE } from './items.import.js';
import { ItemsService } from './items.service.js';

@ApiTags('Items')
@Controller('items')
export class ItemsController {
  constructor(private readonly itemsService: ItemsService) {}

  @Get()
  @Permissions('items:read')
  @ApiAuth({
    type: PageItemResDto,
    summary: 'List items (FG/SUPPLY)',
    isPaginated: true,
  })
  getItems(
    @Query() reqDto: GetItemsReqDto,
  ): Promise<OffsetPaginatedDto<PageItemResDto>> {
    return this.itemsService.getItems(reqDto);
  }

  @Get('options')
  @Permissions('items:read')
  @ApiAuth({
    type: ItemOptionResDto,
    summary: 'List items for dropdown (max 100, ACTIVE only)',
    isArray: true,
  })
  getItemOptions(
    @Query() reqDto: GetItemOptionsReqDto,
  ): Promise<ItemOptionResDto[]> {
    return this.itemsService.getItemOptions(reqDto);
  }

  @Get('export')
  @Permissions('items:read')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách hàng hoá — cùng bộ lọc GET /items, không phân trang',
    fileType: XLSX_MIME,
  })
  exportItems(@Query() reqDto: ExportItemsReqDto): Promise<StreamableFile> {
    return this.itemsService.exportItems(reqDto);
  }

  @Get('import-template')
  @Permissions('items:create')
  @ApiAuth({
    summary: 'Tải file Excel mẫu để nhập vật tư',
    fileType: XLSX_MIME,
  })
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
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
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
  @ApiAuth({
    type: ItemResDto,
    summary: 'Get item detail',
  })
  getItem(@UUIDParam('itemId') itemId: string): Promise<ItemResDto> {
    return this.itemsService.getItem(itemId);
  }

  @Post()
  @Permissions('items:create')
  @ApiAuth({
    summary: 'Create item',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createItem(
    @Body() reqDto: CreateItemReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.itemsService.createItem(reqDto, payload.userId);
  }

  @Patch(':itemId')
  @Permissions('items:update')
  @ApiAuth({
    summary: 'Update item',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateItem(
    @UUIDParam('itemId') itemId: string,
    @Body() reqDto: UpdateItemReqDto,
  ): Promise<void> {
    return this.itemsService.updateItem(itemId, reqDto);
  }

  @Get(':itemId/issues')
  @Permissions('items:read')
  @ApiAuth({
    type: ItemIssueResDto,
    summary:
      "Get an item's exploded supply demand per SUPPLY, gộp theo cây (Thành phần vật tư)",
    isPaginated: true,
  })
  getItemIssues(
    @UUIDParam('itemId') itemId: string,
    @Query() reqDto: GetItemIssuesReqDto,
  ): Promise<OffsetPaginatedDto<ItemIssueResDto>> {
    return this.itemsService.getItemIssues(itemId, reqDto);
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
    @Body() reqDto: CopyItemReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.itemsService.copyItem(itemId, reqDto, payload.userId);
  }
}
