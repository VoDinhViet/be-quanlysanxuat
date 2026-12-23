import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNull } from 'drizzle-orm';

import type { PermissionCode } from '../../constants/permission.constant.js';
import type { Database } from '../../database/database.type.js';
import { credentials, roles } from '../../database/schemas/index.js';

@Injectable()
export class PermissionsService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getPermissionCodes(credentialId: string): Promise<PermissionCode[]> {
    const [assignedRole] = await this.db
      .select({ permissions: roles.permissions })
      .from(credentials)
      .innerJoin(
        roles,
        and(eq(roles.id, credentials.roleId), isNull(roles.deletedAt)),
      )
      .where(eq(credentials.id, credentialId))
      .limit(1);

    return assignedRole?.permissions ?? [];
  }
}
