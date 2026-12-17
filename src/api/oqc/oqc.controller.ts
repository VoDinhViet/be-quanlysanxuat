import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { XLSX_MIME } from '../../common/utils/excel.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import {
  confirmOqcReqSchema,
  type ConfirmOqcReq,
} from './schemas/confirm-oqc.req.schema.js';
import {
  exportOqcReqSchema,
  type ExportOqcReq,
} from './schemas/export-oqc.req.schema.js';
import {
  getOqcsReqSchema,
  type GetOqcsReq,
} from './schemas/get-oqcs.req.schema.js';
import { OqcResDto } from './dto/oqc.res.dto.js';
import { PageOqcResDto } from './dto/page-oqc.res.dto.js';
import { OqcService } from './oqc.service.js';

@ApiTags('OQC')
@Controller('oqc')
export class OqcController {
  constructor(private readonly oqcService: OqcService) {}

  @Get()
  @Permissions('oqc:read')
  @ApiAuth({
    type: PageOqcResDto,
    summary: 'List phiếu OQC (kiểm chất lượng lô thành phẩm)',
    isPaginated: true,
  })
  getOqcs(
    @Query({ schema: getOqcsReqSchema }) query: GetOqcsReq,
  ): Promise<OffsetPaginatedDto<PageOqcResDto>> {
    return this.oqcService.getOqcs(query);
  }

  // Khai trước ':oqcId' để 'export' không bị bắt nhầm thành id — cùng khuôn `iqc.controller.ts`.
  @Get('export')
  @Permissions('oqc:read')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách OQC — cùng bộ lọc GET /oqc, không phân trang',
    fileType: XLSX_MIME,
  })
  exportOqc(
    @Query({ schema: exportOqcReqSchema }) query: ExportOqcReq,
  ): Promise<StreamableFile> {
    return this.oqcService.exportOqc(query);
  }

  @Get(':oqcId')
  @Permissions('oqc:read')
  @ApiAuth({
    type: OqcResDto,
    summary: 'Chi tiết phiếu OQC',
  })
  getOqc(@UUIDParam('oqcId') oqcId: string): Promise<OqcResDto> {
    return this.oqcService.getOqc(oqcId);
  }

  @Post(':oqcId/confirm')
  @Permissions('oqc:update')
  @ApiAuth({
    summary:
      'Lưu kết quả kiểm QC — ghi đè toàn bộ mỗi lần gọi, gọi lại được nhiều lần trừ khi đã COMPLETED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  confirmOqc(
    @UUIDParam('oqcId') oqcId: string,
    @Body({ schema: confirmOqcReqSchema }) body: ConfirmOqcReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.oqcService.confirmOqc(oqcId, body, payload.userId);
  }

  @Delete(':oqcId')
  @Permissions('oqc:delete')
  @ApiAuth({
    summary: 'Xoá phiếu OQC — chỉ khi còn NOT_INSPECTED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteOqc(@UUIDParam('oqcId') oqcId: string): Promise<void> {
    return this.oqcService.deleteOqc(oqcId);
  }
}
