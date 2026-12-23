import { HttpStatus, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNull, notExists, or, sql } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  isPermissionCode,
  PERMISSION_CATALOGUE_RESOURCES,
  SUPER_PERMISSION,
} from '../../constants/permission.constant.js';
import type { PermissionCode } from '../../constants/permission.constant.js';
import type { Database } from '../../database/database.type.js';
import { credentials, roles } from '../../database/schemas/index.js';
import type { RoleSelect } from '../../database/schemas/identity-access/roles.js';
import { AppException } from '../../exceptions/app.exception.js';
import { PermissionsService } from '../auth/permissions.service.js';
import type { CreateRoleReq } from './schemas/create-role.req.schema.js';
import type { GetRolesReq } from './schemas/get-roles.req.schema.js';
import type { UpdateRoleReq } from './schemas/update-role.req.schema.js';
import { z } from 'zod';
import {
  permissionResourceResSchema,
  type PermissionResourceRes,
} from './schemas/permission-catalogue.res.schema.js';
import { roleResSchema, type RoleRes } from './schemas/role.res.schema.js';

@Injectable()
export class RolesService implements OnModuleInit {
  private readonly logger = new Logger(RolesService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly permissionsService: PermissionsService,
  ) {}

  async onModuleInit(): Promise<void> {
    const allRoles = await this.db.query.roles.findMany({
      columns: { code: true, permissions: true },
    });

    for (const role of allRoles) {
      const unknownPermissionCodes = role.permissions.filter(
        (code) => !isPermissionCode(code),
      );

      if (unknownPermissionCodes.length > 0) {
        this.logger.warn(
          `Role "${role.code}" holds unknown permission code(s): ${unknownPermissionCodes.join(', ')}`,
        );
      }
    }
  }

  getPermissionCatalogue(): PermissionResourceRes[] {
    return z
      .array(permissionResourceResSchema)
      .parse(PERMISSION_CATALOGUE_RESOURCES);
  }

  async getRoles(query: GetRolesReq): Promise<RoleRes[]> {
    const keyword = query.q ? containsPattern(query.q) : undefined;

    const visibleRoles = await this.db.query.roles.findMany({
      where: {
        deletedAt: { isNull: true },
        isProtected: false,
        RAW: (table) =>
          keyword
            ? (or(
                unaccentILike(table.code, keyword),
                unaccentILike(table.name, keyword),
              ) ?? EmptyFilter)
            : EmptyFilter,
      },
      orderBy: { createdAt: 'desc' },
    });

    return z.array(roleResSchema).parse(visibleRoles);
  }

  async getRole(roleId: string): Promise<RoleRes> {
    const role = await this.ensureRoleExists(roleId);

    return roleResSchema.parse(role);
  }

  async createRole(
    body: CreateRoleReq,
    actorCredentialId: string,
  ): Promise<void> {
    const { permissions } = body;

    await this.validateRoleCodeUniqueness(body.code);
    this.validatePermissionCodes(permissions);
    await this.ensureActorMayGrantPermissions(permissions, actorCredentialId);

    await this.db.insert(roles).values({ ...body, permissions });
  }

  async updateRole(
    roleId: string,
    body: UpdateRoleReq,
    actorCredentialId: string,
  ): Promise<void> {
    const role = await this.ensureRoleExists(roleId);
    this.ensureRoleNotSystem(role);

    if (body.code) {
      await this.validateRoleCodeUniqueness(body.code, roleId);
    }
    const { permissions } = body;

    if (permissions) {
      this.validatePermissionCodes(permissions);
      await this.ensureActorMayGrantPermissions(permissions, actorCredentialId);
    }

    await this.db
      .update(roles)
      .set({ ...body, permissions })
      .where(eq(roles.id, roleId));
  }

  async deleteRole(roleId: string): Promise<void> {
    const role = await this.ensureRoleExists(roleId);
    this.ensureRoleNotSystem(role);
    await this.ensureRoleNotInUse(roleId);

    const deleted = await this.db
      .update(roles)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(roles.id, roleId),
          isNull(roles.deletedAt),
          notExists(
            this.db
              .select({ one: sql`1` })
              .from(credentials)
              .where(eq(credentials.roleId, roles.id)),
          ),
        ),
      )
      .returning({ id: roles.id });
    if (!deleted.length) {
      await this.ensureRoleExists(roleId);
      await this.ensureRoleNotInUse(roleId);
      throw new AppException(ErrorCode.E029, HttpStatus.CONFLICT);
    }
  }

  private async ensureRoleExists(roleId: string): Promise<RoleSelect> {
    const existing = await this.db.query.roles.findFirst({
      where: { id: roleId, deletedAt: { isNull: true } },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E027, HttpStatus.NOT_FOUND);
    }

    return existing;
  }

  private ensureRoleNotSystem(role: Pick<RoleSelect, 'isSystem'>): void {
    if (role.isSystem) {
      throw new AppException(ErrorCode.E030, HttpStatus.FORBIDDEN);
    }
  }

  private async ensureRoleNotInUse(roleId: string): Promise<void> {
    const assignedCredential = await this.db.query.credentials.findFirst({
      columns: { id: true },
      where: { roleId },
    });

    if (assignedCredential) {
      throw new AppException(ErrorCode.E029, HttpStatus.CONFLICT);
    }
  }

  private async validateRoleCodeUniqueness(
    code: string,
    ignoredRoleId?: string,
  ): Promise<void> {
    const roleWithSameCode = await this.db.query.roles.findFirst({
      columns: { id: true },
      where: {
        code,
        id: ignoredRoleId ? { ne: ignoredRoleId } : EmptyFilter,
      },
    });

    if (roleWithSameCode) {
      throw new AppException(ErrorCode.E028, HttpStatus.CONFLICT);
    }
  }

  private validatePermissionCodes(
    permissions: string[],
  ): asserts permissions is PermissionCode[] {
    const unknownPermissionCodes = permissions.filter(
      (code) => !isPermissionCode(code),
    );

    if (unknownPermissionCodes.length > 0) {
      throw new AppException(ErrorCode.E031, HttpStatus.BAD_REQUEST);
    }
  }

  private async ensureActorMayGrantPermissions(
    permissions: PermissionCode[],
    actorCredentialId: string,
  ): Promise<void> {
    if (!permissions.includes(SUPER_PERMISSION)) {
      return;
    }

    const actorPermissions =
      await this.permissionsService.getPermissionCodes(actorCredentialId);

    if (!actorPermissions.includes(SUPER_PERMISSION)) {
      throw new AppException(ErrorCode.E034, HttpStatus.FORBIDDEN);
    }
  }
}
