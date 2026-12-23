import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNull } from 'drizzle-orm';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { SUPER_PERMISSION } from '../../constants/permission.constant.js';
import type { Database } from '../../database/database.type.js';
import {
  operationAssignments,
  operations,
  OperationStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { PermissionsService } from '../auth/permissions.service.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';

@Injectable()
export class OperationAccessService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly permissionsService: PermissionsService,
  ) {}

  async getAllowedOperationIds(
    payload: JwtPayloadType,
  ): Promise<string[] | null> {
    const granted = await this.permissionsService.getPermissionCodes(
      payload.sub,
    );

    if (
      granted.includes(SUPER_PERMISSION) ||
      granted.includes('production-execution:read-all')
    ) {
      return null;
    }

    const assigned = await this.db
      .select({ operationId: operationAssignments.operationId })
      .from(operationAssignments)
      .innerJoin(
        operations,
        and(
          eq(operations.id, operationAssignments.operationId),
          isNull(operations.deletedAt),
          eq(operations.status, OperationStatus.ACTIVE),
        ),
      )
      .where(eq(operationAssignments.userId, payload.userId));

    return assigned.map((row) => row.operationId);
  }

  async assertCanAccess(
    payload: JwtPayloadType,
    operationId: string | null,
  ): Promise<void> {
    this.assertOperationAllowed(
      await this.getAllowedOperationIds(payload),
      operationId,
    );
  }

  assertOperationAllowed(
    allowedOperationIds: string[] | null,
    operationId: string | null,
  ): void {
    if (
      allowedOperationIds &&
      (!operationId || !allowedOperationIds.includes(operationId))
    ) {
      throw new AppException(ErrorCode.E279, HttpStatus.FORBIDDEN);
    }
  }
}
