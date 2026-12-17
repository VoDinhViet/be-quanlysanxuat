import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Patch,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { XLSX_MIME } from '../../common/utils/excel.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import { CurrentPermissionsResDto } from './dto/current-permissions.res.dto.js';
import { CurrentUserResDto } from './dto/current-user.res.dto.js';
import { PageUserResDto } from './dto/page-user.res.dto.js';
import { UserRefResDto } from './dto/user-ref.res.dto.js';
import { UserResDto } from './dto/user.res.dto.js';
import {
  type AssignRoleReq,
  assignRoleReqSchema,
} from './schemas/assign-role.req.schema.js';
import {
  type CreateUserReq,
  createUserReqSchema,
} from './schemas/create-user.req.schema.js';
import {
  type ExportUsersReq,
  exportUsersReqSchema,
} from './schemas/export-users.req.schema.js';
import {
  type GetUserOptionsReq,
  getUserOptionsReqSchema,
} from './schemas/get-user-options.req.schema.js';
import {
  type GetUsersReq,
  getUsersReqSchema,
} from './schemas/get-users.req.schema.js';
import {
  type UpdateUserReq,
  updateUserReqSchema,
} from './schemas/update-user.req.schema.js';
import { UsersService } from './users.service.js';

@ApiTags('Users')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @ApiAuth({
    type: CurrentUserResDto,
    summary: 'Get my profile',
  })
  getCurrentUser(
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<CurrentUserResDto> {
    return this.usersService.getCurrentUser(payload.sub);
  }

  // Split out from `GET /users/me` so a permission-only read (the sidebar, route guards) never
  // pays for the profile join (users/credentials/files) it doesn't need.
  @Get('me/permissions')
  @ApiAuth({
    type: CurrentPermissionsResDto,
    summary: 'Get my effective permissions',
  })
  getCurrentPermissions(
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<CurrentPermissionsResDto> {
    return this.usersService.getCurrentPermissions(payload.sub);
  }

  @Get()
  @Permissions('users:update')
  @ApiAuth({
    type: PageUserResDto,
    summary: 'List users',
    isPaginated: true,
  })
  getUsers(
    @Query({ schema: getUsersReqSchema }) query: GetUsersReq,
  ): Promise<OffsetPaginatedDto<PageUserResDto>> {
    return this.usersService.getUsers(query);
  }

  @Get('options')
  @ApiAuth({
    type: UserRefResDto,
    summary:
      'List users for dropdown (max 100, đang làm việc, search theo code/tên) — không đòi permission quản lý nhân sự, chỉ cần đăng nhập, để nhân viên các phòng ban khác chọn được đồng nghiệp (vd. người phụ trách một đơn mua hàng)',
    isArray: true,
  })
  getUserOptions(
    @Query({ schema: getUserOptionsReqSchema }) query: GetUserOptionsReq,
  ): Promise<UserRefResDto[]> {
    return this.usersService.getUserOptions(query);
  }

  @Get('export')
  @Permissions('users:update')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách nhân sự — cùng bộ lọc GET /users, không phân trang',
    fileType: XLSX_MIME,
  })
  exportUsers(
    @Query({ schema: exportUsersReqSchema }) query: ExportUsersReq,
  ): Promise<StreamableFile> {
    return this.usersService.exportUsers(query);
  }

  @Get(':userId')
  @Permissions('users:update')
  @ApiAuth({
    type: UserResDto,
    summary: 'Get user detail',
  })
  getUser(@UUIDParam('userId') userId: string): Promise<UserResDto> {
    return this.usersService.getUser(userId);
  }

  @Post()
  @Permissions('users:create')
  @ApiAuth({
    summary: 'Create user (user + optional ERP credential, with optional role)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createUser(
    @Body({ schema: createUserReqSchema }) body: CreateUserReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.usersService.createUser(body, payload.sub, payload.userId);
  }

  @Patch(':userId')
  @Permissions('users:update')
  @ApiAuth({
    summary: 'Update user profile (and optionally their role)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateUser(
    @UUIDParam('userId') userId: string,
    @Body({ schema: updateUserReqSchema }) body: UpdateUserReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.usersService.updateUser(userId, body, payload.sub);
  }

  @Patch(':userId/role')
  @Permissions('roles:update')
  @ApiAuth({
    summary: 'Assign a role to a user',
    statusCode: HttpStatus.NO_CONTENT,
  })
  assignRole(
    @UUIDParam('userId') userId: string,
    @Body({ schema: assignRoleReqSchema }) body: AssignRoleReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.usersService.assignRole(userId, body, payload.sub);
  }

  // `POST /users/:userId/avatar` was removed on 2026-07-20: it duplicated `POST /files` and was
  // the only unprotected mutation on this controller. Set the avatar by uploading through
  // `POST /files?type=USER_AVATAR` and sending the returned id as `avatarFileId` on PATCH above.
}
