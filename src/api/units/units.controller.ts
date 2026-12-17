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
  createUnitReqSchema,
  type CreateUnitReq,
} from './schemas/create-unit.req.schema.js';
import {
  getUnitsReqSchema,
  type GetUnitsReq,
} from './schemas/get-units.req.schema.js';
import { UnitResDto } from './dto/unit.res.dto.js';
import {
  updateUnitReqSchema,
  type UpdateUnitReq,
} from './schemas/update-unit.req.schema.js';
import { UnitsService } from './units.service.js';

@ApiTags('Units')
@Controller('units')
export class UnitsController {
  constructor(private readonly unitsService: UnitsService) {}

  @Get()
  @ApiAuth({
    type: UnitResDto,
    summary: 'List units',
    isArray: true,
  })
  getUnits(
    @Query({ schema: getUnitsReqSchema }) query: GetUnitsReq,
  ): Promise<UnitResDto[]> {
    return this.unitsService.getUnits(query);
  }

  @Get(':unitId')
  @ApiAuth({
    type: UnitResDto,
    summary: 'Get unit detail',
  })
  getUnit(@UUIDParam('unitId') unitId: string): Promise<UnitResDto> {
    return this.unitsService.getUnit(unitId);
  }

  @Post()
  @Permissions('items:create')
  @ApiAuth({
    summary: 'Create a unit',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createUnit(
    @Body({ schema: createUnitReqSchema }) body: CreateUnitReq,
  ): Promise<void> {
    return this.unitsService.createUnit(body);
  }

  @Patch(':unitId')
  @Permissions('items:update')
  @ApiAuth({
    summary: 'Update a unit',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateUnit(
    @UUIDParam('unitId') unitId: string,
    @Body({ schema: updateUnitReqSchema }) body: UpdateUnitReq,
  ): Promise<void> {
    return this.unitsService.updateUnit(unitId, body);
  }

  @Delete(':unitId')
  @Permissions('items:update')
  @ApiAuth({
    summary:
      'Delete a unit (hard delete; blocked if it has any item/production job snapshot)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteUnit(@UUIDParam('unitId') unitId: string): Promise<void> {
    return this.unitsService.deleteUnit(unitId);
  }
}
