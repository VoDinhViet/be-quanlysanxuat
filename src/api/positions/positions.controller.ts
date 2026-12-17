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

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import {
  createPositionReqSchema,
  type CreatePositionReq,
} from './schemas/create-position.req.schema.js';
import {
  getPositionsReqSchema,
  type GetPositionsReq,
} from './schemas/get-positions.req.schema.js';
import { PositionResDto } from './dto/position.res.dto.js';
import {
  updatePositionReqSchema,
  type UpdatePositionReq,
} from './schemas/update-position.req.schema.js';
import { PositionsService } from './positions.service.js';

@ApiTags('Positions')
@Controller('positions')
export class PositionsController {
  constructor(private readonly positionsService: PositionsService) {}

  @Get()
  @ApiAuth({
    type: PositionResDto,
    summary: 'List positions',
    isPaginated: true,
  })
  getPositions(
    @Query({ schema: getPositionsReqSchema }) query: GetPositionsReq,
  ): Promise<OffsetPaginatedDto<PositionResDto>> {
    return this.positionsService.getPositions(query);
  }

  @Post()
  @Permissions('positions:create')
  @ApiAuth({
    summary: 'Create position',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createPosition(
    @Body({ schema: createPositionReqSchema }) body: CreatePositionReq,
  ): Promise<void> {
    return this.positionsService.createPosition(body);
  }

  @Patch(':positionId')
  @Permissions('positions:update')
  @ApiAuth({
    summary: 'Update position',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updatePosition(
    @UUIDParam('positionId') positionId: string,
    @Body({ schema: updatePositionReqSchema }) body: UpdatePositionReq,
  ): Promise<void> {
    return this.positionsService.updatePosition(positionId, body);
  }

  @Delete(':positionId')
  @Permissions('positions:delete')
  @ApiAuth({
    summary: 'Delete position',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deletePosition(@UUIDParam('positionId') positionId: string): Promise<void> {
    return this.positionsService.deletePosition(positionId);
  }
}
