import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';

import type { Database } from '../../database/database.type.js';
import { findSessionIdentity } from './session-identity.query.js';
import type { JwtPayloadType } from './types/jwt-payload.type.js';

@Injectable()
export class JwtAuthProvider extends JwtBearerProvider<JwtPayloadType> {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    registry: AuthenticationRegistry,
  ) {
    super({ realm: 'qlsx' });
    registry.registerProvider(this);
  }

  protected async validate({
    sub,
    sid,
  }: JwtClaims): Promise<JwtPayloadType | null> {
    if (typeof sub !== 'string' || typeof sid !== 'string') {
      return null;
    }

    return findSessionIdentity(this.db, sub, sid);
  }
}
