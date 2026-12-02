import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto';
import { XLSX_MIME } from '../../common/utils/excel';
import { CurrentUser } from '../../decorators/current-user.decorator';
import { ApiAuth } from '../../decorators/http.decorators';
import { UUIDParam } from '../../decorators/param.decorators';
import { Permissions } from '../../decorators/permissions.decorator';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type';
import { ExportInventorySuppliesReqDto } from './dto/export-inventory-supplies.req.dto';
import { GetHeldRequisitionsReqDto } from './dto/get-held-requisitions.req.dto';
import { GetInventorySuppliesReqDto } from './dto/get-inventory-supplies.req.dto';
import { HeldRequisitionsResDto } from './dto/held-requisitions.res.dto';
import { ImportInventorySupplyReqDto } from './dto/import-inventory-supply.req.dto';
import { InventorySupplyImportResDto } from './dto/inventory-supply-import.res.dto';
import { InventorySupplyResDto } from './dto/inventory-supply.res.dto';
import { InventorySupplyImportService } from './inventory-supply-import.service';
import { InventorySuppliesService } from './inventory-supplies.service';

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
    @Query() reqDto: GetInventorySuppliesReqDto,
  ): Promise<OffsetPaginatedDto<InventorySupplyResDto>> {
    return this.inventorySuppliesService.getInventorySupplies(reqDto);
  }

  @Get('export')
  @Permissions('inventory:read')
  @ApiAuth({
    summary:
      'Xuất Excel tồn kho vật tư — cùng bộ lọc GET /inventory-supplies, không phân trang (tối đa 10.000 dòng, quá thì E336)',
    fileType: XLSX_MIME,
  })
  exportInventorySupplies(
    @Query() reqDto: ExportInventorySuppliesReqDto,
  ): Promise<StreamableFile> {
    return this.inventorySuppliesService.exportInventorySupplies(reqDto);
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
    @Query() reqDto: GetHeldRequisitionsReqDto,
  ): Promise<HeldRequisitionsResDto> {
    return this.inventorySuppliesService.getHeldRequisitions(itemId, reqDto);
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
    @Body() reqDto: ImportInventorySupplyReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<InventorySupplyImportResDto> {
    return this.inventorySupplyImportService.importStock(
      reqDto,
      payload.userId,
    );
  }
}
