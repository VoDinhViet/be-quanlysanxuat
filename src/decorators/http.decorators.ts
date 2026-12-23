import { HttpCode, HttpStatus, applyDecorators } from '@nestjs/common';
import { Public } from './public.decorator.js';

interface IApiOptions {
  summary?: string;
  statusCode?: HttpStatus;
}

export const ApiPublic = (options: IApiOptions = {}): MethodDecorator =>
  applyDecorators(Public(), HttpCode(options.statusCode ?? HttpStatus.OK));

export const ApiAuth = (options: IApiOptions = {}): MethodDecorator =>
  applyDecorators(HttpCode(options.statusCode ?? HttpStatus.OK));
