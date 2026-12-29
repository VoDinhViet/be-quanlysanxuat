SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TYPE "receipt_stock_kind" RENAME VALUE 'MATERIAL' TO 'SUPPLY';--> statement-breakpoint
ALTER TYPE "receipt_stock_kind" RENAME VALUE 'FINISHED_GOODS' TO 'PRODUCT';
