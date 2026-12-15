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

import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import { CreateRoleReqDto } from './dto/create-role.req.dto.js';
import { GetRolesReqDto } from './dto/get-roles.req.dto.js';
import { RoleResDto } from './dto/role.res.dto.js';
import { PermissionResourceResDto } from './dto/permission-catalogue.res.dto.js';
import { UpdateRoleReqDto } from './dto/update-role.req.dto.js';
import { RolesService } from './roles.service.js';

@ApiTags('Roles')
@Controller('roles')
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  @Get()
  @Permissions('roles:read')
  @ApiAuth({
    type: RoleResDto,
    summary: 'List roles',
    isArray: true,
  })
  getRoles(@Query() reqDto: GetRolesReqDto): Promise<RoleResDto[]> {
    return this.rolesService.getRoles(reqDto);
  }

  @Get('permissions')
  @Permissions('roles:read')
  @ApiAuth({
    type: PermissionResourceResDto,
    summary: 'Get permission catalogue for role configuration matrix',
    isArray: true,
  })
  getPermissionCatalogue(): PermissionResourceResDto[] {
    return this.rolesService.getPermissionCatalogue();
  }

  @Get(':roleId')
  @Permissions('roles:read')
  @ApiAuth({
    type: RoleResDto,
    summary: 'Get role detail',
  })
  getRole(@UUIDParam('roleId') roleId: string): Promise<RoleResDto> {
    return this.rolesService.getRole(roleId);
  }

  @Post()
  @Permissions('roles:create')
  @ApiAuth({
    summary: 'Create role',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createRole(
    @Body() reqDto: CreateRoleReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.rolesService.createRole(reqDto, payload.sub);
  }

  @Patch(':roleId')
  @Permissions('roles:update')
  @ApiAuth({
    summary: 'Update role',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateRole(
    @UUIDParam('roleId') roleId: string,
    @Body() reqDto: UpdateRoleReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.rolesService.updateRole(roleId, reqDto, payload.sub);
  }

  @Delete(':roleId')
  @Permissions('roles:delete')
  @ApiAuth({
    summary: 'Delete role (soft delete)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteRole(@UUIDParam('roleId') roleId: string): Promise<void> {
    return this.rolesService.deleteRole(roleId);
  }
}
