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
import {
  createDepartmentReqSchema,
  type CreateDepartmentReq,
} from './schemas/create-department.req.schema.js';
import { DepartmentWithCountsResDto } from './dto/department-with-counts.res.dto.js';
import {
  getDepartmentsReqSchema,
  type GetDepartmentsReq,
} from './schemas/get-departments.req.schema.js';
import {
  updateDepartmentReqSchema,
  type UpdateDepartmentReq,
} from './schemas/update-department.req.schema.js';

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
    @Query({ schema: getDepartmentsReqSchema }) query: GetDepartmentsReq,
  ): Promise<OffsetPaginatedDto<DepartmentWithCountsResDto>> {
    return this.departmentsService.getDepartments(query);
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
  createDepartment(
    @Body({ schema: createDepartmentReqSchema }) body: CreateDepartmentReq,
  ): Promise<void> {
    return this.departmentsService.createDepartment(body);
  }

  @Patch(':departmentId')
  @Permissions('departments:update')
  @ApiAuth({
    summary: 'Update department',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateDepartment(
    @UUIDParam('departmentId') departmentId: string,
    @Body({ schema: updateDepartmentReqSchema }) body: UpdateDepartmentReq,
  ): Promise<void> {
    return this.departmentsService.updateDepartment(departmentId, body);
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
