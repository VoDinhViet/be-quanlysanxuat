UPDATE "production_job_operations" AS "operation"
SET "completed_date" = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
FROM "production_jobs" AS "job", "production_job_bom_items" AS "node"
WHERE "job"."id" = "operation"."production_job_id"
	AND "node"."id" = "operation"."production_job_bom_item_id"
	AND "job"."uses_ng_threshold"
	AND "job"."status"::text IN ('IN_PROGRESS', 'SUSPENDED', 'WAITING_QC')
	AND "operation"."completed_date" IS NULL
	AND "operation"."completed_quantity" > 0
	AND "operation"."completed_quantity" >= round("node"."planned_quantity" - round("node"."planned_quantity" * "job"."ng_percent" / 100, 2), 4)
	AND ("node"."item_type" <> 'FG' OR NOT EXISTS (
		SELECT 1 FROM "quality_inspections" AS "inspection" WHERE "inspection"."production_job_id" = "job"."id"
	));
--> statement-breakpoint
WITH "finished_job" AS (
	SELECT "job"."id"
	FROM "production_jobs" AS "job"
	INNER JOIN "production_job_bom_items" AS "node" ON "node"."production_job_id" = "job"."id" AND "node"."item_type" = 'FG'
	INNER JOIN "production_job_operations" AS "operation" ON "operation"."production_job_bom_item_id" = "node"."id"
	WHERE "job"."uses_ng_threshold" AND "job"."status" = 'IN_PROGRESS'
	GROUP BY "job"."id"
	HAVING bool_and("operation"."completed_date" IS NOT NULL)
		AND (array_agg("operation"."completed_quantity" ORDER BY "operation"."sort_order" DESC))[1] > 0
), "waiting_job" AS (
	UPDATE "production_jobs" SET "status" = 'WAITING_QC'
	WHERE "id" IN (SELECT "id" FROM "finished_job")
	RETURNING "id"
)
INSERT INTO "production_job_logs" ("production_job_id", "action", "content", "created_at")
SELECT "id", 'WAITING_QC', 'Hoàn thành toàn bộ công đoạn thành phẩm — chuyển sang Yêu cầu QC', now() AT TIME ZONE 'UTC'
FROM "waiting_job";
--> statement-breakpoint
WITH "extra_quantity" AS (
	SELECT "node"."production_job_id", "node"."item_id",
		round(sum("node"."planned_quantity"), 6) AS "generated_quantity",
		sum(CASE WHEN "node"."supplied_by" IS DISTINCT FROM 'PARTNER'
			THEN greatest("node"."planned_quantity" - "node"."quantity" * coalesce("parent"."planned_quantity", "job"."quantity"), 0)
			ELSE 0 END) AS "quantity"
	FROM "production_job_bom_items" AS "node"
	INNER JOIN "production_jobs" AS "job" ON "job"."id" = "node"."production_job_id"
	LEFT JOIN "production_job_bom_items" AS "parent" ON "parent"."id" = "node"."parent_id"
	WHERE "job"."status" = 'PENDING' AND "job"."uses_ng_threshold" AND "job"."ng_percent" > 0
		AND "node"."item_type" = 'SUPPLY'
	GROUP BY "node"."production_job_id", "node"."item_id"
)
UPDATE "production_job_issues" AS "issue"
SET "required_qty" = greatest(round("issue"."required_qty" - "extra_quantity"."quantity", 6), 0.000001)
FROM "extra_quantity"
WHERE "issue"."production_job_id" = "extra_quantity"."production_job_id" AND "issue"."item_id" = "extra_quantity"."item_id"
	AND "extra_quantity"."quantity" > 0 AND round("issue"."required_qty", 6) = "extra_quantity"."generated_quantity";
--> statement-breakpoint
UPDATE "production_job_bom_items" AS "node"
SET "planned_quantity" = "norm"."quantity"
FROM (
	SELECT "supply"."id", "supply"."quantity" * coalesce("parent"."planned_quantity", "job"."quantity") AS "quantity"
	FROM "production_job_bom_items" AS "supply"
	INNER JOIN "production_jobs" AS "job" ON "job"."id" = "supply"."production_job_id"
	LEFT JOIN "production_job_bom_items" AS "parent" ON "parent"."id" = "supply"."parent_id"
	WHERE "job"."status" = 'PENDING' AND "job"."uses_ng_threshold" AND "job"."ng_percent" > 0
		AND "supply"."item_type" = 'SUPPLY' AND "supply"."supplied_by" IS DISTINCT FROM 'PARTNER'
) AS "norm"
WHERE "node"."id" = "norm"."id" AND "node"."planned_quantity" > "norm"."quantity";
