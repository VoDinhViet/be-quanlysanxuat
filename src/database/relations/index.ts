import { defineRelations } from 'drizzle-orm';

import * as schema from '../schemas';
import { customersRelations } from './customers.relations';
import { coreRelations } from './core.relations';
import { identityAccessRelations } from './identity-access.relations';
import { inventoryRelations } from './inventory.relations';
import { itemsRelations } from './items.relations';
import { ordersRelations } from './orders.relations';
import { productionRelations } from './production.relations';
import { purchaseRequestsRelations } from './purchase-requests.relations';
import { purchasingRelations } from './purchasing.relations';
import { qualityRelations } from './quality.relations';
import { suppliersRelations } from './suppliers.relations';

/**
 * Mỗi bảng chỉ khai báo quan hệ trong đúng một phần; `defineRelations(schema)` đứng đầu để bảng không có
 * quan hệ vẫn có mặt, các phần đứng sau ghi đè theo bảng.
 */
export const relations = {
  ...defineRelations(schema),
  ...customersRelations,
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
