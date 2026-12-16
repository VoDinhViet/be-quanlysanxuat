import { defineRelations } from 'drizzle-orm';

import * as schema from '../schemas/index.js';
import { businessPartnersRelations } from './business-partners.relations.js';
import { coreRelations } from './core.relations.js';
import { identityAccessRelations } from './identity-access.relations.js';
import { inventoryRelations } from './inventory.relations.js';
import { itemsRelations } from './items.relations.js';
import { ordersRelations } from './orders.relations.js';
import { productionRelations } from './production.relations.js';
import { purchaseRequestsRelations } from './purchase-requests.relations.js';
import { purchasingRelations } from './purchasing.relations.js';
import { qualityRelations } from './quality.relations.js';
import { suppliersRelations } from './suppliers.relations.js';

/**
 * Mỗi bảng chỉ khai báo quan hệ trong đúng một phần; `defineRelations(schema)` đứng đầu để bảng không có
 * quan hệ vẫn có mặt, các phần đứng sau ghi đè theo bảng.
 */
export const relations = {
  ...defineRelations(schema),
  ...businessPartnersRelations,
  ...coreRelations,
  ...identityAccessRelations,
  ...inventoryRelations,
  ...itemsRelations,
  ...ordersRelations,
  ...productionRelations,
  ...purchaseRequestsRelations,
  ...purchasingRelations,
  ...qualityRelations,
  ...suppliersRelations,
};
