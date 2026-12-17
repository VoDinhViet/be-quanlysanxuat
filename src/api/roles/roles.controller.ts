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
import { RoleResDto } from './dto/role.res.dto.js';
import { PermissionResourceResDto } from './dto/permission-catalogue.res.dto.js';
import { RolesService } from './roles.service.js';
import {
  type CreateRoleReq,
  createRoleReqSchema,
} from './schemas/create-role.req.schema.js';
import {
  type GetRolesReq,
  getRolesReqSchema,
} from './schemas/get-roles.req.schema.js';
import {
  type UpdateRoleReq,
  updateRoleReqSchema,
} from './schemas/update-role.req.schema.js';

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
  getRoles(
    @Query({ schema: getRolesReqSchema }) query: GetRolesReq,
  ): Promise<RoleResDto[]> {
    return this.rolesService.getRoles(query);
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
    @Body({ schema: createRoleReqSchema }) body: CreateRoleReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.rolesService.createRole(body, payload.sub);
  }

  @Patch(':roleId')
  @Permissions('roles:update')
  @ApiAuth({
    summary: 'Update role',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateRole(
    @UUIDParam('roleId') roleId: string,
    @Body({ schema: updateRoleReqSchema }) body: UpdateRoleReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.rolesService.updateRole(roleId, body, payload.sub);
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
