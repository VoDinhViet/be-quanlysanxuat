import {
  MCP_DEFAULT_PAGE_LIMIT,
  MCP_DOMAINS,
  MCP_MAX_PAGE_LIMIT,
  MCP_TOOL_ACTIONS,
  MCP_TOOL_NAME_PATTERN,
} from './mcp.constant.js';

describe('MCP constants', () => {
  it('pins the domains the ?domains= filter and the tool names accept', () => {
    expect([...MCP_DOMAINS]).toEqual([
      'sales',
      'purchasing',
      'inventory',
      'product',
      'production',
      'quality',
      'report',
      'org',
    ]);
    expect([...MCP_TOOL_ACTIONS]).toEqual(['list', 'get', 'stats', 'summary']);
  });

  it('caps the page size at 50 with a default of 20', () => {
    expect(MCP_DEFAULT_PAGE_LIMIT).toBe(20);
    expect(MCP_MAX_PAGE_LIMIT).toBe(50);
  });

  describe('tool name pattern', () => {
    it.each([
      'order_list',
      'purchasing_order_get',
      'purchasing_order_overdue_list',
      'inventory_supplier_return_summary',
      'production_order_status_stats',
      'order_trace_get',
      'item2_list',
    ])('accepts %s', (name) => {
      expect(name).toMatch(MCP_TOOL_NAME_PATTERN);
    });

    it.each([
      'list',
      '_list',
      'order__list',
      'order_list_',
      'Order_list',
      'order-list',
      'order list',
      'order_fetch',
      'order_list_extra',
      'đơn_list',
      '',
    ])('rejects %j', (name) => {
      expect(name).not.toMatch(MCP_TOOL_NAME_PATTERN);
    });
  });
});
