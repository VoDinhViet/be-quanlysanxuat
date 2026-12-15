/* eslint-disable @typescript-eslint/no-unused-vars -- tham số handler chỉ để decorator của Nest ghi metadata */
import 'reflect-metadata';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Query,
  Req,
} from '@nestjs/common';
import { CurrentUser } from '../../../decorators/current-user.decorator.js';
import { UUIDParam } from '../../../decorators/param.decorators.js';
import { StringFieldOptional } from '../../../decorators/field.decorators.js';
import { readHandlerArgs } from './handler-args.js';

class SearchQueryDto {
  @StringFieldOptional()
  readonly q?: string;
}

@Controller('samples')
class SampleController {
  @Get()
  list(@Query() _query: SearchQueryDto) {}

  @Get(':sampleId')
  detail(@UUIDParam('sampleId') _sampleId: string) {}

  @Get(':sampleId/lines')
  lines(
    @Query() _query: SearchQueryDto,
    @UUIDParam('sampleId') _sampleId: string,
  ) {}

  @Get('mine')
  mine(@Query() _query: SearchQueryDto, @CurrentUser() _user: object) {}

  @Get('reversed')
  reversed(
    @UUIDParam('sampleId') _sampleId: string,
    @Query() _query: SearchQueryDto,
  ) {}

  @Get('plain')
  plain() {}

  @Get('named-query')
  namedQuery(@Query('q') _keyword: string) {}

  @Get('raw-param/:sampleId')
  rawParam(@Param('sampleId') _sampleId: string) {}

  @Get('other-pipe/:sampleId')
  otherPipe(@Param('sampleId', ParseIntPipe) _sampleId: string) {}

  @Get('two-pipes/:sampleId')
  twoPipes(@Param('sampleId', ParseUUIDPipe, ParseIntPipe) _sampleId: string) {}

  @Get('uuid-class/:sampleId')
  uuidClass(@Param('sampleId', ParseUUIDPipe) _sampleId: string) {}

  @Get('whole-params')
  wholeParams(@Param() _params: Record<string, string>) {}

  @Get('with-body')
  withBody(@Body() _body: object) {}

  @Get('with-request')
  withRequest(@Req() _request: object) {}
}

describe('readHandlerArgs', () => {
  it('returns no argument for a handler without parameters', () => {
    expect(readHandlerArgs(SampleController, 'plain')).toEqual([]);
  });

  it('reads a whole @Query() as the DTO class from the parameter type', () => {
    expect(readHandlerArgs(SampleController, 'list')).toEqual([
      { kind: 'query-dto', index: 0, dto: SearchQueryDto },
    ]);
  });

  it('reads a UUIDParam as a path param named after the route param', () => {
    expect(readHandlerArgs(SampleController, 'detail')).toEqual([
      { kind: 'path-param', index: 0, name: 'sampleId' },
    ]);
  });

  it('keeps the argument position of each parameter, whatever order Nest stored them in', () => {
    expect(readHandlerArgs(SampleController, 'lines')).toEqual([
      { kind: 'query-dto', index: 0, dto: SearchQueryDto },
      { kind: 'path-param', index: 1, name: 'sampleId' },
    ]);
    expect(
      readHandlerArgs(SampleController, 'reversed').map(
        (handlerArg) => handlerArg.index,
      ),
    ).toEqual([0, 1]);
  });

  it('reads @CurrentUser() as a custom argument with its factory', () => {
    const handlerArgs = readHandlerArgs(SampleController, 'mine');

    expect(handlerArgs.map((handlerArg) => handlerArg.kind)).toEqual([
      'query-dto',
      'custom',
    ]);
    expect(handlerArgs[1]).toMatchObject({
      index: 1,
      data: undefined,
      factory: expect.any(Function) as unknown,
    });
  });

  it('accepts the ParseUUIDPipe class as well as an instance', () => {
    expect(readHandlerArgs(SampleController, 'uuidClass')).toEqual([
      { kind: 'path-param', index: 0, name: 'sampleId' },
    ]);
  });

  it.each([
    ['a named @Query(key)', 'namedQuery'],
    ['a @Param without ParseUUIDPipe', 'rawParam'],
    ['a @Param with a pipe other than ParseUUIDPipe', 'otherPipe'],
    ['a @Param with more than one pipe', 'twoPipes'],
    ['a whole @Param()', 'wholeParams'],
    ['a @Body()', 'withBody'],
    ['a @Req()', 'withRequest'],
  ])('refuses %s with mcp_unsupported_handler_arg', (_label, method) => {
    expect(() => readHandlerArgs(SampleController, method)).toThrow(
      `mcp_unsupported_handler_arg SampleController.${method}`,
    );
  });
});
