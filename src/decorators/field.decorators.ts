import { applyDecorators } from '@nestjs/common';
import { Constructor } from '../common/types/types.js';
import { ApiProperty, type ApiPropertyOptions } from '@nestjs/swagger';
import { Type } from 'class-transformer';

/**
 * Field decorators của response DTO: mô tả Swagger (`ApiProperty`) và kiểu cho class-transformer
 * (`Type`). Không validate gì — request đi qua schema zod (xem `api-conventions.md`).
 */
interface IFieldOptions {
  each?: boolean;
  swagger?: boolean;
  nullable?: boolean;
  groups?: string[];
}

interface INumberFieldOptions extends IFieldOptions {
  int?: boolean;
}

interface IStringFieldOptions extends IFieldOptions {
  minLength?: number;
  maxLength?: number;
}

interface IEnumFieldOptions extends IFieldOptions {
  enumName?: string;
}

type IBooleanFieldOptions = IFieldOptions;

interface IClassFieldOptions extends IFieldOptions {
  minItems?: number;
}

export function NumberField(
  options: Omit<ApiPropertyOptions, 'type'> & INumberFieldOptions = {},
): PropertyDecorator {
  const decorators = [Type(() => Number)];

  if (options.swagger !== false) {
    const { required = true, ...restOptions } = options;
    decorators.push(
      ApiProperty({ type: Number, required: !!required, ...restOptions }),
    );
  }

  return applyDecorators(...decorators);
}

export function NumberFieldOptional(
  options: Omit<ApiPropertyOptions, 'type' | 'required'> &
    INumberFieldOptions = {},
): PropertyDecorator {
  return NumberField({ required: false, ...options });
}

export function StringField(
  options: Omit<ApiPropertyOptions, 'type'> & IStringFieldOptions = {},
): PropertyDecorator {
  const decorators = [Type(() => String)];

  if (options.swagger !== false) {
    const { required = true, ...restOptions } = options;
    decorators.push(
      ApiProperty({
        type: String,
        required: !!required,
        ...restOptions,
        isArray: options.each,
      }),
    );
  }

  return applyDecorators(...decorators);
}

export function StringFieldOptional(
  options: Omit<ApiPropertyOptions, 'type' | 'required'> &
    IStringFieldOptions = {},
): PropertyDecorator {
  return StringField({ required: false, ...options });
}

export function BooleanField(
  options: Omit<ApiPropertyOptions, 'type'> & IBooleanFieldOptions = {},
): PropertyDecorator {
  if (options.swagger === false) {
    return applyDecorators();
  }

  const { required = true, ...restOptions } = options;
  return ApiProperty({ type: Boolean, required: !!required, ...restOptions });
}

export function EmailField(
  options: Omit<ApiPropertyOptions, 'type'> & IStringFieldOptions = {},
): PropertyDecorator {
  const decorators = [StringField(options)];

  if (options.swagger !== false) {
    const { required = true, ...restOptions } = options;
    decorators.push(
      ApiProperty({ type: String, required: !!required, ...restOptions }),
    );
  }

  return applyDecorators(...decorators);
}

export function EmailFieldOptional(
  options: Omit<ApiPropertyOptions, 'type'> & IStringFieldOptions = {},
): PropertyDecorator {
  return EmailField({ required: false, ...options });
}

export function UUIDField(
  options: Omit<ApiPropertyOptions, 'type' | 'format' | 'isArray'> &
    IFieldOptions = {},
): PropertyDecorator {
  const decorators = [Type(() => String)];

  if (options.swagger !== false) {
    const { required = true, ...restOptions } = options;
    decorators.push(
      ApiProperty({
        type: options.each ? [String] : String,
        format: 'uuid',
        isArray: options.each,
        required: !!required,
        ...restOptions,
      }),
    );
  }

  return applyDecorators(...decorators);
}

export function UUIDFieldOptional(
  options: Omit<ApiPropertyOptions, 'type' | 'required' | 'isArray'> &
    IFieldOptions = {},
): PropertyDecorator {
  return UUIDField({ required: false, ...options });
}

export function DateField(
  options: Omit<ApiPropertyOptions, 'type'> & IFieldOptions = {},
): PropertyDecorator {
  const decorators = [Type(() => Date)];

  if (options.swagger !== false) {
    const { required = true, ...restOptions } = options;
    decorators.push(
      ApiProperty({ type: Date, required: !!required, ...restOptions }),
    );
  }

  return applyDecorators(...decorators);
}

export function DateFieldOptional(
  options: Omit<ApiPropertyOptions, 'type' | 'required'> & IFieldOptions = {},
): PropertyDecorator {
  return DateField({ ...options, required: false });
}

export function EnumField<TEnum extends object>(
  getEnum: () => TEnum,
  options: Omit<ApiPropertyOptions, 'type' | 'enum' | 'isArray'> &
    IEnumFieldOptions = {},
): PropertyDecorator {
  if (options.swagger === false) {
    return applyDecorators();
  }

  const { required = true, ...restOptions } = options;
  return ApiProperty({
    enum: getEnum(),
    enumName: options.enumName || getVariableName(getEnum),
    isArray: options.each,
    required: !!required,
    ...restOptions,
  });
}

export function EnumFieldOptional<TEnum extends object>(
  getEnum: () => TEnum,
  options: Omit<ApiPropertyOptions, 'type' | 'required' | 'enum'> &
    IEnumFieldOptions = {},
): PropertyDecorator {
  return EnumField(getEnum, { required: false, ...options });
}

export function ClassField<TClass extends Constructor>(
  getClass: () => TClass,
  options: Omit<ApiPropertyOptions, 'type'> & IClassFieldOptions = {},
): PropertyDecorator {
  const decorators = [Type(() => getClass())];

  if (options.swagger !== false) {
    const { required = true, ...restOptions } = options;
    decorators.push(
      ApiProperty({
        type: () => getClass(),
        required: !!required,
        ...restOptions,
      }),
    );
  }

  return applyDecorators(...decorators);
}

export function ClassFieldOptional<TClass extends Constructor>(
  getClass: () => TClass,
  options: Omit<ApiPropertyOptions, 'type' | 'required'> &
    IClassFieldOptions = {},
): PropertyDecorator {
  return ClassField(getClass, { required: false, ...options });
}

function getVariableName(variableFunction: () => any) {
  return variableFunction.toString().split('.').pop();
}
