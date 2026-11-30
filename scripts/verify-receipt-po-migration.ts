/**
 * Đối chiếu số liệu nhập kho theo từng dòng PO trước và sau migration `0253`.
 *
 * Dùng: `ts-node scripts/verify-receipt-po-migration.ts snapshot <file.json>` trước khi migrate, rồi
 * `ts-node scripts/verify-receipt-po-migration.ts compare <file.json>` sau khi migrate. Chỉ đọc DB
 * ở `DATABASE_URL`; câu lệnh chỉ dùng cột có ở cả hai phía của migration.
 */
import { readFileSync, writeFileSync } from 'fs';

import * as dotenv from 'dotenv';
import postgres from 'postgres';

dotenv.config();

interface ReceiptPurchaseOrderSnapshot {
  receivedByPurchaseOrderItemId: Record<string, string>;
  returnedByPurchaseOrderId: Record<string, string>;
  receiptCount: number;
  receiptLineCount: number;
  inspectionCount: number;
  supplierReturnCount: number;
}

async function takeSnapshot(
  sql: postgres.Sql,
): Promise<ReceiptPurchaseOrderSnapshot> {
  const receivedPurchaseOrderItems = await sql<
    { purchase_order_item_id: string; qty: string }[]
  >`
    SELECT i.purchase_order_item_id, sum(i.quantity)::text AS qty
    FROM inventory_receipt_items i
    JOIN inventory_receipts r ON r.id = i.receipt_id
    WHERE i.purchase_order_item_id IS NOT NULL
      AND r.status IN ('PENDING_IQC', 'IQC_COMPLETED', 'PENDING_RECEIPT', 'POSTED')
    GROUP BY i.purchase_order_item_id`;
  const returnedPurchaseOrders = await sql<
    { purchase_order_id: string; qty: string }[]
  >`
    SELECT purchase_order_id, sum(quantity)::text AS qty
    FROM supplier_returns
    WHERE status = 'POSTED' AND purchase_order_id IS NOT NULL
    GROUP BY purchase_order_id`;
  const [counts] = await sql<
    {
      receipts: string;
      lines: string;
      inspections: string;
      returns: string;
    }[]
  >`
    SELECT
      (SELECT count(*) FROM inventory_receipts)::text AS receipts,
      (SELECT count(*) FROM inventory_receipt_items)::text AS lines,
      (SELECT count(*) FROM quality_inspections WHERE origin_type = 'INVENTORY_RECEIPT')::text AS inspections,
      (SELECT count(*) FROM supplier_returns WHERE inventory_receipt_id IS NOT NULL)::text AS returns`;

  const receivedByPurchaseOrderItemId: Record<string, string> = {};
  for (const line of receivedPurchaseOrderItems) {
    receivedByPurchaseOrderItemId[line.purchase_order_item_id] = line.qty;
  }
  const returnedByPurchaseOrderId: Record<string, string> = {};
  for (const supplierReturn of returnedPurchaseOrders) {
    returnedByPurchaseOrderId[supplierReturn.purchase_order_id] =
      supplierReturn.qty;
  }
  return {
    receivedByPurchaseOrderItemId,
    returnedByPurchaseOrderId,
    receiptCount: Number(counts.receipts),
    receiptLineCount: Number(counts.lines),
    inspectionCount: Number(counts.inspections),
    supplierReturnCount: Number(counts.returns),
  };
}

function differences(
  label: string,
  before: Record<string, string>,
  after: Record<string, string>,
): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys]
    .filter((key) => Number(before[key] ?? 0) !== Number(after[key] ?? 0))
    .map((key) => `${label} ${key}: ${before[key] ?? 0} -> ${after[key] ?? 0}`);
}

async function main(): Promise<void> {
  const [mode, filePath] = process.argv.slice(2);
  if ((mode !== 'snapshot' && mode !== 'compare') || !filePath) {
    throw new Error(
      'Usage: verify-receipt-po-migration <snapshot|compare> <file.json>',
    );
  }
  const sql = postgres(process.env.DATABASE_URL ?? '', { max: 1 });
  try {
    const current = await takeSnapshot(sql);
    if (mode === 'snapshot') {
      writeFileSync(filePath, JSON.stringify(current, null, 2));
      console.log(
        `Saved ${Object.keys(current.receivedByPurchaseOrderItemId).length} received PO lines to ${filePath}`,
      );
      return;
    }
    const before = JSON.parse(
      readFileSync(filePath, 'utf8'),
    ) as ReceiptPurchaseOrderSnapshot;
    const problems = [
      ...differences(
        'received PO line',
        before.receivedByPurchaseOrderItemId,
        current.receivedByPurchaseOrderItemId,
      ),
      ...differences(
        'returned PO',
        before.returnedByPurchaseOrderId,
        current.returnedByPurchaseOrderId,
      ),
      ...(
        [
          'receiptCount',
          'receiptLineCount',
          'inspectionCount',
          'supplierReturnCount',
        ] as const
      )
        .filter((counter) => before[counter] !== current[counter])
        .map(
          (counter) => `${counter}: ${before[counter]} -> ${current[counter]}`,
        ),
    ];
    const [unlinked] = await sql<{ inspections: string; returns: string }[]>`
      SELECT
        (SELECT count(*) FROM quality_inspections WHERE origin_type = 'INVENTORY_RECEIPT' AND inventory_receipt_item_id IS NULL)::text AS inspections,
        (SELECT count(*) FROM supplier_returns WHERE inventory_receipt_id IS NOT NULL AND inventory_receipt_item_id IS NULL)::text AS returns`;
    if (Number(unlinked.inspections) + Number(unlinked.returns) > 0) {
      problems.push(
        `not linked to a receipt line: ${unlinked.inspections} inspections, ${unlinked.returns} supplier returns`,
      );
    }
    if (problems.length > 0) {
      console.error(problems.join('\n'));
      process.exitCode = 1;
      return;
    }
    console.log('OK: received, returned and document counts are unchanged');
  } finally {
    await sql.end();
  }
}

void main();
