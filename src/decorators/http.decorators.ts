import { HttpCode, HttpStatus, applyDecorators } from '@nestjs/common';
import { Public } from './public.decorator.js';

interface IApiOptions {
  /** Mô tả ngắn route làm gì, cho người đọc code. */
  summary?: string;
  /** Mã trả về khi thành công; mặc định 200. */
  statusCode?: HttpStatus;
}

/** Route không cần JWT (`@Public()`), đặt mã thành công theo `statusCode`. */
export const ApiPublic = (options: IApiOptions = {}): MethodDecorator =>
  applyDecorators(Public(), HttpCode(options.statusCode ?? HttpStatus.OK));

/** Route cần JWT (guard toàn cục), đặt mã thành công theo `statusCode`. */
export const ApiAuth = (options: IApiOptions = {}): MethodDecorator =>
  applyDecorators(HttpCode(options.statusCode ?? HttpStatus.OK));
