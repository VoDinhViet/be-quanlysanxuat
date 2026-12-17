import {
  Body,
  Controller,
  Get,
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
  exportInventorySuppliesReqSchema,
  type ExportInventorySuppliesReq,
} from './schemas/export-inventory-supplies.req.schema.js';
import {
  getHeldRequisitionsReqSchema,
  type GetHeldRequisitionsReq,
} from './schemas/get-held-requisitions.req.schema.js';
import {
  getInventorySuppliesReqSchema,
  type GetInventorySuppliesReq,
} from './schemas/get-inventory-supplies.req.schema.js';
import { HeldRequisitionsResDto } from './dto/held-requisitions.res.dto.js';
import {
  importInventorySupplyReqSchema,
  type ImportInventorySupplyReq,
} from './schemas/import-inventory-supply.req.schema.js';
import { InventorySupplyImportResDto } from './dto/inventory-supply-import.res.dto.js';
import { InventorySupplyResDto } from './dto/inventory-supply.res.dto.js';
import { InventorySupplyImportService } from './inventory-supply-import.service.js';
import { InventorySuppliesService } from './inventory-supplies.service.js';

@ApiTags('Inventory Supplies')
@Controller('inventory-supplies')
export class InventorySuppliesController {
  constructor(
    private readonly inventorySuppliesService: InventorySuppliesService,
    private readonly inventorySupplyImportService: InventorySupplyImportService,
  ) {}

  @Get()
  @Permissions('inventory:read')
  @ApiAuth({
    type: InventorySupplyResDto,
    summary: 'Tồn kho vật tư (onHand/reserved/bomDemand/available/status)',
    isPaginated: true,
  })
  getInventorySupplies(
    @Query({ schema: getInventorySuppliesReqSchema })
    query: GetInventorySuppliesReq,
  ): Promise<OffsetPaginatedDto<InventorySupplyResDto>> {
    return this.inventorySuppliesService.getInventorySupplies(query);
  }

  @Get('export')
  @Permissions('inventory:read')
  @ApiAuth({
    summary:
      'Xuất Excel tồn kho vật tư — cùng bộ lọc GET /inventory-supplies, không phân trang (tối đa 10.000 dòng, quá thì E336)',
    fileType: XLSX_MIME,
  })
  exportInventorySupplies(
    @Query({ schema: exportInventorySuppliesReqSchema })
    query: ExportInventorySuppliesReq,
  ): Promise<StreamableFile> {
    return this.inventorySuppliesService.exportInventorySupplies(query);
  }

  @Get(':itemId/held-requisitions')
  @Permissions('inventory:read')
  @ApiAuth({
    type: HeldRequisitionsResDto,
    summary:
      'Các phiếu lãnh APPROVED đang giữ chỗ một vật tư (chi tiết số "Đã giữ"), kèm tổng số lượng giữ',
  })
  getHeldRequisitions(
    @UUIDParam('itemId') itemId: string,
    @Query({ schema: getHeldRequisitionsReqSchema })
    query: GetHeldRequisitionsReq,
  ): Promise<HeldRequisitionsResDto> {
    return this.inventorySuppliesService.getHeldRequisitions(itemId, query);
  }

  @Get('import-template')
  @Permissions('inventory:import')
  @ApiAuth({
    summary: 'Tải file Excel mẫu nhập tồn kho, điền sẵn vật tư và tồn hiện tại',
    fileType: XLSX_MIME,
  })
  downloadImportTemplate(): Promise<StreamableFile> {
    return this.inventorySupplyImportService.downloadImportTemplate();
  }

  @Post('import')
  @Permissions('inventory:import')
  @ApiAuth({
    type: InventorySupplyImportResDto,
    summary:
      'Nhập tồn thực tế từ Excel — sinh phiếu điều chỉnh kiểm kê và ghi sổ ngay; tất cả hoặc không',
  })
  importStock(
    @Body({ schema: importInventorySupplyReqSchema })
    body: ImportInventorySupplyReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<InventorySupplyImportResDto> {
    return this.inventorySupplyImportService.importStock(body, payload.userId);
  }
}
