import type { McpCatalogEntry } from './define-mcp-tool.js';
import { INVENTORY_TOOLS } from './inventory.catalog.js';
import { ORG_TOOLS } from './org.catalog.js';
import { PRODUCT_TOOLS } from './product.catalog.js';
import { PRODUCTION_TOOLS } from './production.catalog.js';
import { PURCHASING_TOOLS } from './purchasing.catalog.js';
import { QUALITY_TOOLS } from './quality.catalog.js';
import { REPORT_TOOLS } from './report.catalog.js';
import { SALES_TOOLS } from './sales.catalog.js';
import { TRACE_TOOLS } from './trace.catalog.js';

export const MCP_CATALOG: McpCatalogEntry[] = [
  ...SALES_TOOLS,
  ...PURCHASING_TOOLS,
  ...INVENTORY_TOOLS,
  ...PRODUCT_TOOLS,
  ...PRODUCTION_TOOLS,
  ...QUALITY_TOOLS,
  ...TRACE_TOOLS,
  ...REPORT_TOOLS,
  ...ORG_TOOLS,
];
