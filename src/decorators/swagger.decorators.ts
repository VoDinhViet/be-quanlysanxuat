import { type Type, applyDecorators } from '@nestjs/common';
import { ApiExtraModels, ApiOkResponse, getSchemaPath } from '@nestjs/swagger';
import { OffsetPaginatedDto } from '../common/dto/offset-pagination/paginated.dto.js';

export const ApiPaginatedResponse = <T extends Type<any>>(options: {
  type: T;
  description?: string;
}): MethodDecorator => {
  if (!options.type) {
    throw new Error(
      'ApiPaginatedResponse requires a `type` option. Did you forget to pass it in @ApiAuth / @ApiPublic?',
    );
  }
  return applyDecorators(
    ApiExtraModels(OffsetPaginatedDto, options.type),
    ApiOkResponse({
      description:
        options.description || `Paginated list of ${options.type.name}`,
      schema: {
        title: `PaginatedResponseOf${options.type.name}`,
        allOf: [
          {
            $ref: getSchemaPath(OffsetPaginatedDto),
          },
          {
            properties: {
              data: {
                type: 'array',
                items: { $ref: getSchemaPath(options.type) },
              },
            },
          },
        ],
      },
    }),
  );
};
