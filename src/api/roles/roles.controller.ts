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

import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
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
import type { PermissionResourceRes } from './schemas/permission-catalogue.res.schema.js';
import type { RoleRes } from './schemas/role.res.schema.js';

@Controller('roles')
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  @Get()
  @Permissions('roles:read')
  @ApiAuth({ summary: 'List roles' })
  getRoles(
    @Query({ schema: getRolesReqSchema }) query: GetRolesReq,
  ): Promise<RoleRes[]> {
    return this.rolesService.getRoles(query);
  }

  @Get('permissions')
  @Permissions('roles:read')
  @ApiAuth({
    summary: 'Get permission catalogue for role configuration matrix',
  })
  getPermissionCatalogue(): PermissionResourceRes[] {
    return this.rolesService.getPermissionCatalogue();
  }

  @Get(':roleId')
  @Permissions('roles:read')
  @ApiAuth({ summary: 'Get role detail' })
  getRole(@UUIDParam('roleId') roleId: string): Promise<RoleRes> {
    return this.rolesService.getRole(roleId);
  }

  @Post()
  @Permissions('roles:create')
  @ApiAuth({ summary: 'Create role', statusCode: HttpStatus.NO_CONTENT })
  createRole(
    @Body({ schema: createRoleReqSchema }) body: CreateRoleReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.rolesService.createRole(body, payload.sub);
  }

  @Patch(':roleId')
  @Permissions('roles:update')
  @ApiAuth({ summary: 'Update role', statusCode: HttpStatus.NO_CONTENT })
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
