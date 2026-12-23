import { asc, eq, inArray, type SQLWrapper } from 'drizzle-orm';

import type { DbTransaction } from '../../database/database.type.js';
import { purchaseOrders } from '../../database/schemas/index.js';

export async function lockPurchaseOrders(
  tx: DbTransaction,
  purchaseOrderIds: string[] | SQLWrapper,
  strength: 'update' | 'no key update' = 'update',
): Promise<string[]> {
  const lockedOrders = await tx
    .select({ id: purchaseOrders.id })
    .from(purchaseOrders)
    .where(inArray(purchaseOrders.id, purchaseOrderIds))
    .orderBy(asc(purchaseOrders.id))
    .for(strength);

  return lockedOrders.map((order) => order.id);
}

export async function lockSupplierPurchaseOrders(
  tx: DbTransaction,
  supplierId: string,
): Promise<void> {
  await tx
    .select({ id: purchaseOrders.id })
    .from(purchaseOrders)
    .where(eq(purchaseOrders.supplierId, supplierId))
    .orderBy(asc(purchaseOrders.id))
    .for('update');
}
