import 'reflect-metadata';
import { z } from 'zod';
import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import {
  BooleanFieldOptional,
  DateFieldOptional,
  EnumField,
  EnumFieldOptional,
  NumberField,
  NumberFieldOptional,
  StringField,
  StringFieldOptional,
  UUIDField,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';
import {
  MCP_DEFAULT_PAGE_LIMIT,
  MCP_MAX_ARGUMENT_ITEMS,
  MCP_MAX_ARGUMENT_LENGTH,
  MCP_MAX_PAGE_LIMIT,
} from '../mcp.constant.js';
import { buildDtoShape } from './dto-zod-schema.js';

enum SampleStatus {
  Draft = 'DRAFT',
  Done = 'DONE',
}

enum SampleLevel {
  Low = 1,
  High = 2,
}

class AllKindsQueryDto {
  @StringField()
  readonly requiredText!: string;

  @StringFieldOptional({ maxLength: 10, minLength: 2 })
  readonly shortText?: string;

  @StringFieldOptional({ maxLength: 5000 })
  readonly longText?: string;

  @NumberFieldOptional({ int: true, min: 1, max: 12 })
  readonly month?: number;

  @NumberFieldOptional({ min: 0.5 })
  readonly ratio?: number;

  @NumberFieldOptional({ int: true, default: 7 })
  readonly days: number = 7;

  @BooleanFieldOptional()
  readonly isActive?: boolean;

  @UUIDFieldOptional()
  readonly supplierId?: string;

  @UUIDFieldOptional({ each: true })
  readonly supplierIds?: string[];

  @DateFieldOptional()
  readonly fromDate?: Date;

  @EnumFieldOptional(() => SampleStatus)
  readonly status?: SampleStatus;

  @EnumFieldOptional(() => SampleStatus, { each: true })
  readonly statuses?: SampleStatus[];

  @EnumFieldOptional(() => SampleLevel)
  readonly level?: SampleLevel;

  @StringFieldOptional({ each: true })
  readonly tags?: string[];

  @StringFieldOptional({ description: 'Keyword to look for' })
  readonly keyword?: string;

  @StringFieldOptional({ swagger: false })
  readonly hiddenFromSwagger?: string;
}

class RequiredEnumAndUuidQueryDto {
  @EnumField(() => SampleStatus)
  readonly status!: SampleStatus;

  @UUIDField()
  readonly orderId!: string;

  @NumberField({ int: true })
  readonly year!: number;
}

class PagedQueryDto extends PageOptionsDto {
  @StringFieldOptional()
  readonly customerId?: string;
}

class SummaryQueryDto {
  @NumberFieldOptional({ int: true, min: 1, max: 10, default: 5 })
  readonly limit: number = 5;
}

const schemaOf = (dto: new () => object) =>
  z.object(buildDtoShape(dto)).strict();
// Field tuỳ chọn được bọc thêm một lớp `preprocess` (null và "" thành vắng mặt), mô tả nằm ở lớp trong
const descriptionOf = (schema: z.ZodTypeAny): string | undefined =>
  schema instanceof z.ZodEffects
    ? (schema.innerType() as z.ZodTypeAny).description
    : schema.description;

const validUuid = '3f2b1a9e-8c4d-4e6f-9a1b-2c3d4e5f6a7b';

describe('buildDtoShape', () => {
  const allKinds = schemaOf(AllKindsQueryDto);

  it('leaves out a field declared with swagger: false because it has no metadata', () => {
    expect(Object.keys(buildDtoShape(AllKindsQueryDto))).not.toContain(
      'hiddenFromSwagger',
    );
    expect(
      allKinds.safeParse({ requiredText: 'a', hiddenFromSwagger: 'x' }).success,
    ).toBe(false);
  });

  it('includes the fields inherited from the base DTO', () => {
    expect(Object.keys(buildDtoShape(PagedQueryDto)).sort()).toEqual(
      ['customerId', 'limit', 'order', 'page', 'q'].sort(),
    );
  });

  describe('required and optional', () => {
    it('requires a field the DTO marks as required', () => {
      expect(allKinds.safeParse({}).success).toBe(false);
      expect(allKinds.safeParse({ requiredText: 'x' }).success).toBe(true);
    });

    it.each([null, ''])(
      'treats %j on an optional field as not sent',
      (empty) => {
        const parsed = allKinds.parse({
          requiredText: 'x',
          shortText: empty,
          month: empty,
          status: empty,
          fromDate: empty,
          supplierId: empty,
        });

        expect(parsed.shortText).toBeUndefined();
        expect(parsed.month).toBeUndefined();
        expect(parsed.status).toBeUndefined();
        expect(parsed.fromDate).toBeUndefined();
        expect(parsed.supplierId).toBeUndefined();
      },
    );

    it('does not turn null or "" on a required field into "not sent"', () => {
      expect(allKinds.safeParse({ requiredText: null }).success).toBe(false);
      // chuỗi rỗng vẫn qua zod; MinLength(1) của DTO chặn ở invoker
      expect(allKinds.safeParse({ requiredText: '' }).success).toBe(true);
    });

    it('fills the DTO default when an optional field is missing, null or empty', () => {
      expect(allKinds.parse({ requiredText: 'x' }).days).toBe(7);
      expect(allKinds.parse({ requiredText: 'x', days: null }).days).toBe(7);
      expect(allKinds.parse({ requiredText: 'x', days: '' }).days).toBe(7);
      expect(allKinds.parse({ requiredText: 'x', days: 30 }).days).toBe(30);
    });
  });

  describe('string', () => {
    it('honours the DTO minLength and maxLength', () => {
      const parse = (shortText: string) =>
        allKinds.safeParse({ requiredText: 'x', shortText }).success;

      expect(parse('a')).toBe(false);
      expect(parse('ab')).toBe(true);
      expect(parse('a'.repeat(10))).toBe(true);
      expect(parse('a'.repeat(11))).toBe(false);
    });

    it('caps a string at the MCP argument length even when the DTO allows more', () => {
      const parse = (length: number) =>
        allKinds.safeParse({ requiredText: 'x', longText: 'a'.repeat(length) })
          .success;

      expect(parse(MCP_MAX_ARGUMENT_LENGTH)).toBe(true);
      expect(parse(MCP_MAX_ARGUMENT_LENGTH + 1)).toBe(false);
    });

    it('caps a string with no maxLength at the MCP argument length', () => {
      const parse = (length: number) =>
        allKinds.safeParse({ requiredText: 'a'.repeat(length) }).success;

      expect(parse(MCP_MAX_ARGUMENT_LENGTH)).toBe(true);
      expect(parse(MCP_MAX_ARGUMENT_LENGTH + 1)).toBe(false);
    });

    it('rejects a number sent for a string', () => {
      expect(allKinds.safeParse({ requiredText: 5 }).success).toBe(false);
    });
  });

  describe('number', () => {
    it('coerces a numeric string, since agents send "3"', () => {
      expect(allKinds.parse({ requiredText: 'x', month: '3' }).month).toBe(3);
    });

    it('enforces int, min and max from the DTO', () => {
      const parse = (month: unknown) =>
        allKinds.safeParse({ requiredText: 'x', month }).success;

      expect(parse(1)).toBe(true);
      expect(parse(12)).toBe(true);
      expect(parse(0)).toBe(false);
      expect(parse(13)).toBe(false);
      expect(parse(1.5)).toBe(false);
      expect(parse('abc')).toBe(false);
    });

    it('allows a decimal when the DTO does not ask for int and applies min', () => {
      const parse = (ratio: unknown) =>
        allKinds.safeParse({ requiredText: 'x', ratio }).success;

      expect(parse(0.75)).toBe(true);
      expect(parse(0.4)).toBe(false);
    });
  });

  describe('boolean', () => {
    it('accepts a real boolean and rejects a string', () => {
      const parse = (isActive: unknown) =>
        allKinds.safeParse({ requiredText: 'x', isActive }).success;

      expect(parse(true)).toBe(true);
      expect(parse(false)).toBe(true);
      expect(parse('true')).toBe(false);
    });
  });

  describe('uuid', () => {
    it('accepts a uuid and rejects anything else', () => {
      const parse = (supplierId: unknown) =>
        allKinds.safeParse({ requiredText: 'x', supplierId }).success;

      expect(parse(validUuid)).toBe(true);
      expect(parse('SUP-0001')).toBe(false);
      expect(parse(123)).toBe(false);
    });

    it('validates every element of a uuid array', () => {
      const parse = (supplierIds: unknown) =>
        allKinds.safeParse({ requiredText: 'x', supplierIds }).success;

      expect(parse([validUuid, validUuid])).toBe(true);
      expect(parse([validUuid, 'nope'])).toBe(false);
      expect(parse(validUuid)).toBe(false);
    });
  });

  describe('date', () => {
    it('accepts YYYY-MM-DD only and rejects an impossible calendar date', () => {
      const parse = (fromDate: unknown) =>
        allKinds.safeParse({ requiredText: 'x', fromDate }).success;

      expect(parse('2026-11-04')).toBe(true);
      expect(parse('2026-02-30')).toBe(false);
      expect(parse('04/11/2026')).toBe(false);
      expect(parse('2026-11-04T10:00:00Z')).toBe(false);
    });

    it('keeps the date as text, never a Date', () => {
      expect(
        allKinds.parse({ requiredText: 'x', fromDate: '2026-11-04' }).fromDate,
      ).toBe('2026-11-04');
    });

    it('tells the agent the format in the description', () => {
      expect(descriptionOf(buildDtoShape(AllKindsQueryDto).fromDate)).toContain(
        'ISO 8601',
      );
    });
  });

  describe('enum', () => {
    it('accepts only the values of a string enum', () => {
      const parse = (status: unknown) =>
        allKinds.safeParse({ requiredText: 'x', status }).success;

      expect(parse('DRAFT')).toBe(true);
      expect(parse('DONE')).toBe(true);
      expect(parse('draft')).toBe(false);
      expect(parse('OTHER')).toBe(false);
    });

    it('accepts only the values of a numeric enum, not its reverse keys', () => {
      const parse = (level: unknown) =>
        allKinds.safeParse({ requiredText: 'x', level }).success;

      expect(parse(1)).toBe(true);
      expect(parse(2)).toBe(true);
      expect(parse(3)).toBe(false);
      expect(parse('Low')).toBe(false);
    });

    it('validates every element of an enum array', () => {
      const parse = (statuses: unknown) =>
        allKinds.safeParse({ requiredText: 'x', statuses }).success;

      expect(parse(['DRAFT', 'DONE'])).toBe(true);
      expect(parse(['DRAFT', 'OTHER'])).toBe(false);
      expect(parse('DRAFT')).toBe(false);
    });

    it('requires a required enum, uuid and number together', () => {
      const required = schemaOf(RequiredEnumAndUuidQueryDto);

      expect(required.safeParse({}).success).toBe(false);
      expect(
        required.safeParse({ status: 'DONE', orderId: validUuid, year: '2026' })
          .success,
      ).toBe(true);
      expect(
        required.safeParse({ status: 'DONE', orderId: validUuid }).success,
      ).toBe(false);
    });
  });

  describe('array', () => {
    it('limits an array to the MCP maximum number of items', () => {
      const parse = (count: number) =>
        allKinds.safeParse({
          requiredText: 'x',
          tags: Array.from({ length: count }, () => 'a'),
        }).success;

      expect(parse(MCP_MAX_ARGUMENT_ITEMS)).toBe(true);
      expect(parse(MCP_MAX_ARGUMENT_ITEMS + 1)).toBe(false);
    });

    it('applies the string length cap to each element', () => {
      expect(
        allKinds.safeParse({
          requiredText: 'x',
          tags: ['a'.repeat(MCP_MAX_ARGUMENT_LENGTH + 1)],
        }).success,
      ).toBe(false);
    });
  });

  describe('description', () => {
    it('carries the DTO description into the tool schema', () => {
      expect(descriptionOf(buildDtoShape(AllKindsQueryDto).keyword)).toBe(
        'Keyword to look for',
      );
    });
  });

  describe('page size of a paginated DTO', () => {
    const paged = schemaOf(PagedQueryDto);

    it('defaults to 20 when missing, null or empty', () => {
      expect(paged.parse({}).limit).toBe(MCP_DEFAULT_PAGE_LIMIT);
      expect(paged.parse({ limit: null }).limit).toBe(MCP_DEFAULT_PAGE_LIMIT);
      expect(paged.parse({ limit: '' }).limit).toBe(MCP_DEFAULT_PAGE_LIMIT);
    });

    it('cuts a larger page size down to 50 instead of failing', () => {
      expect(paged.parse({ limit: 51 }).limit).toBe(MCP_MAX_PAGE_LIMIT);
      expect(paged.parse({ limit: 100000 }).limit).toBe(MCP_MAX_PAGE_LIMIT);
      expect(paged.parse({ limit: '1000' }).limit).toBe(MCP_MAX_PAGE_LIMIT);
    });

    it('keeps a page size within the cap as sent', () => {
      expect(paged.parse({ limit: 1 }).limit).toBe(1);
      expect(paged.parse({ limit: MCP_MAX_PAGE_LIMIT }).limit).toBe(
        MCP_MAX_PAGE_LIMIT,
      );
    });

    it.each([0, -5, 2.5, 'abc'])('rejects the page size %j', (limit) => {
      expect(paged.safeParse({ limit }).success).toBe(false);
    });

    it('still validates page, order and q like any other field', () => {
      expect(paged.parse({ page: '3' }).page).toBe(3);
      expect(paged.safeParse({ page: 0 }).success).toBe(false);
      expect(paged.safeParse({ order: 'SIDEWAYS' }).success).toBe(false);
      expect(paged.parse({ q: 'SO0010' }).q).toBe('SO0010');
    });

    it('describes the cap to the agent', () => {
      expect(descriptionOf(buildDtoShape(PagedQueryDto).limit)).toContain(
        `capped at ${MCP_MAX_PAGE_LIMIT}`,
      );
    });
  });

  describe('limit of a summary DTO without page', () => {
    const summary = schemaOf(SummaryQueryDto);

    it('keeps the limit the DTO declares, not the paging cap', () => {
      expect(summary.parse({}).limit).toBe(5);
      expect(summary.parse({ limit: 10 }).limit).toBe(10);
      expect(summary.safeParse({ limit: 11 }).success).toBe(false);
      expect(summary.safeParse({ limit: 0 }).success).toBe(false);
    });
  });

  it('gives an empty shape to a DTO with no declared field', () => {
    class EmptyDto {}

    expect(buildDtoShape(EmptyDto)).toEqual({});
  });
});
