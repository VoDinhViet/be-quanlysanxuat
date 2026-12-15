import 'reflect-metadata';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { z } from 'zod';
import { vi, type Mock } from 'vitest';

import type { McpDomain } from './mcp.constant.js';
import { McpServerFactory } from './mcp-server.factory.js';
import type { McpToolInvoker } from './registry/mcp-tool-invoker.js';
import type { McpTool } from './registry/mcp-tool.type.js';
import type { McpToolsRegistry } from './registry/mcp-tools.registry.js';

// Token `McpToolsRegistry` kéo theo cả catalog, tức mọi controller và `PdfRendererService`
// (puppeteer chỉ có bản ESM)
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

const toolOf = (
  name: string,
  domain: McpDomain,
  shape: z.ZodRawShape = {},
): McpTool => ({
  name,
  title: `Tiêu đề ${name}`,
  description: `Mô tả ${name}`,
  domain,
  inputSchema: z.object(shape).strict(),
  controller: class {},
  method: 'handler',
  handlerArgs: [],
});

const salesTool = toolOf('order_list', 'sales', {
  q: z.string().optional(),
  limit: z.coerce.number().int().default(20),
});
const qualityTool = toolOf('quality_iqc_list', 'quality');
const inventoryTool = toolOf('inventory_balance_list', 'inventory');

describe('McpServerFactory', () => {
  const registeredTools = [salesTool, qualityTool, inventoryTool];
  let invoke: Mock;
  let factory: McpServerFactory;
  let client: Client;

  beforeEach(() => {
    invoke = vi.fn().mockResolvedValue({
      content: [{ type: 'text', text: '{"ok":true}' }],
    });
    const registry = {
      listTools: (domains?: McpDomain[]) =>
        registeredTools.filter(
          (tool) => !domains || domains.includes(tool.domain),
        ),
    } as unknown as McpToolsRegistry;
    factory = new McpServerFactory(registry, {
      invoke,
    } as unknown as McpToolInvoker);
    client = new Client({ name: 'test-client', version: '1.0.0' });
  });

  afterEach(async () => {
    await client.close();
  });

  async function connect(domains?: McpDomain[]) {
    const server = factory.create(domains);
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    return server;
  }

  it('announces the server name and the read-only instructions to the client', async () => {
    await connect();

    expect(client.getServerVersion()).toMatchObject({ name: 'qlsx-mcp' });
    const instructions = client.getInstructions() ?? '';
    expect(instructions).toContain('Read-only');
    expect(instructions).toContain('maximum 50 rows');
  });

  it('lists every tool of the registry with its title, description and read-only annotations', async () => {
    await connect();

    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name)).toEqual([
      'order_list',
      'quality_iqc_list',
      'inventory_balance_list',
    ]);
    expect(tools[0]).toMatchObject({
      title: 'Tiêu đề order_list',
      description: 'Mô tả order_list',
      annotations: { readOnlyHint: true, openWorldHint: false },
    });
  });

  it('publishes the zod input as a strict JSON schema', async () => {
    await connect();

    const { tools } = await client.listTools();

    expect(tools[0].inputSchema).toMatchObject({
      type: 'object',
      properties: { q: { type: 'string' } },
      additionalProperties: false,
    });
  });

  it('lists only the tools of the requested domains', async () => {
    await connect(['quality', 'inventory']);

    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name)).toEqual([
      'quality_iqc_list',
      'inventory_balance_list',
    ]);
  });

  it('answers an empty list, not an error, when the domain filter matches no tool', async () => {
    await connect(['report']);

    const { tools } = await client.listTools();

    expect(tools).toEqual([]);
  });

  it('does not expose the placeholder tool used to keep tools/list alive', async () => {
    await connect(['report']);

    await expect(
      client.callTool({ name: 'placeholder', arguments: {} }),
    ).resolves.toMatchObject({ isError: true });
    expect(invoke).not.toHaveBeenCalled();
  });

  describe('calling a tool', () => {
    it('hands the validated arguments, with schema defaults applied, to the invoker with the matching tool', async () => {
      await connect();

      const callResult = await client.callTool({
        name: 'order_list',
        arguments: { q: 'SO0010', limit: '5' },
      });

      expect(invoke).toHaveBeenCalledWith(salesTool, { q: 'SO0010', limit: 5 });
      expect(callResult.content).toEqual([
        { type: 'text', text: '{"ok":true}' },
      ]);
    });

    it('fills the schema default before the invoker sees the arguments', async () => {
      await connect();

      await client.callTool({ name: 'order_list', arguments: {} });

      expect(invoke).toHaveBeenCalledWith(salesTool, { limit: 20 });
    });

    it('rejects an unknown argument as an input validation error without calling the invoker', async () => {
      await connect();

      const callResult = await client.callTool({
        name: 'order_list',
        arguments: { unknownArgument: 1 },
      });

      expect(callResult.isError).toBe(true);
      expect(JSON.stringify(callResult.content)).toContain(
        'Input validation error',
      );
      expect(invoke).not.toHaveBeenCalled();
    });

    it('rejects a tool of a domain the request did not select, as an unknown tool', async () => {
      await connect(['quality']);

      const callResult = await client.callTool({
        name: 'order_list',
        arguments: {},
      });

      expect(callResult.isError).toBe(true);
      expect(JSON.stringify(callResult.content)).toContain('not found');
      expect(invoke).not.toHaveBeenCalled();
    });

    it('returns the invoker error result as is', async () => {
      invoke.mockResolvedValue({
        isError: true,
        content: [{ type: 'text', text: '{"error":{"status":404}}' }],
      });
      await connect();

      const callResult = await client.callTool({
        name: 'quality_iqc_list',
        arguments: {},
      });

      expect(callResult).toMatchObject({
        isError: true,
        content: [{ type: 'text', text: '{"error":{"status":404}}' }],
      });
    });
  });

  it('builds an independent server on every call', () => {
    expect(factory.create()).not.toBe(factory.create());
  });
});
