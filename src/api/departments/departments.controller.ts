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
import { DepartmentsService } from './departments.service.js';
import { CreateDepartmentReqDto } from './dto/create-department.req.dto.js';
import { DepartmentWithCountsResDto } from './dto/department-with-counts.res.dto.js';
import { GetDepartmentsReqDto } from './dto/get-departments.req.dto.js';
import { UpdateDepartmentReqDto } from './dto/update-department.req.dto.js';

@ApiTags('Departments')
@Controller('departments')
export class DepartmentsController {
  constructor(private readonly departmentsService: DepartmentsService) {}

  @Get()
  @ApiAuth({
    type: DepartmentWithCountsResDto,
    summary: 'List departments',
    isPaginated: true,
  })
  getDepartments(
    @Query() reqDto: GetDepartmentsReqDto,
  ): Promise<OffsetPaginatedDto<DepartmentWithCountsResDto>> {
    return this.departmentsService.getDepartments(reqDto);
  }

  @Get(':departmentId')
  @ApiAuth({
    type: DepartmentWithCountsResDto,
    summary: 'Get department detail',
  })
  getDepartment(
    @UUIDParam('departmentId') departmentId: string,
  ): Promise<DepartmentWithCountsResDto> {
    return this.departmentsService.getDepartment(departmentId);
  }

  @Post()
  @Permissions('departments:create')
  @ApiAuth({
    summary: 'Create department',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createDepartment(@Body() reqDto: CreateDepartmentReqDto): Promise<void> {
    return this.departmentsService.createDepartment(reqDto);
  }

  @Patch(':departmentId')
  @Permissions('departments:update')
  @ApiAuth({
    summary: 'Update department',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateDepartment(
    @UUIDParam('departmentId') departmentId: string,
    @Body() reqDto: UpdateDepartmentReqDto,
  ): Promise<void> {
    return this.departmentsService.updateDepartment(departmentId, reqDto);
  }

  @Delete(':departmentId')
  @Permissions('departments:delete')
  @ApiAuth({
    summary: 'Delete department',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteDepartment(
    @UUIDParam('departmentId') departmentId: string,
  ): Promise<void> {
    return this.departmentsService.deleteDepartment(departmentId);
  }
}
