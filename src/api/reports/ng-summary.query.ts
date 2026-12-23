import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';

import { roundDecimal } from '../../common/utils/decimal.js';
import {
  ensureExportWithinLimit,
  EXPORT_ROW_LIMIT,
} from '../../common/utils/excel.js';
import type { Database } from '../../database/database.type.js';
import type {
  GetNgSummaryReq,
  NgSummaryGroupBy,
} from './schemas/get-ng-summary.req.schema.js';
import {
  ngSummaryGroupResSchema,
  type NgSummaryRes,
} from './schemas/ng-summary.res.schema.js';

const NG_FACTS = sql`
  select r.completed_date as ng_date, 'OPERATION' as source, jo.production_job_id as job_id,
    r.rejected_quantity_delta as operation_ng, 0::numeric as oqc_ng, 0::numeric as ncr_ng
  from production_job_operation_reports r
  join production_job_operations jo on jo.id = r.production_job_operation_id
  where r.rejected_quantity_delta > 0
  union all
  select (qi.requested_at at time zone 'UTC' at time zone 'Asia/Ho_Chi_Minh')::date, 'OQC',
    qi.production_job_id, 0, qi.ng_qty, 0
  from quality_inspections qi
  where qi.inspection_type = 'OQC' and qi.status = 'COMPLETED' and qi.ncr_id is null
    and qi.ng_qty > 0 and qi.production_job_id is not null
  union all
  select (n.created_at at time zone 'UTC' at time zone 'Asia/Ho_Chi_Minh')::date,
    n.origin_type::text, n.production_job_id, 0, 0, n.ng_qty
  from ncrs n
  where n.origin_type in ('OPERATION', 'OQC') and n.parent_ncr_id is null
    and n.production_job_id is not null
`;

type GroupExpression = { key: SQL; label: SQL; order: SQL };

const GROUP_EXPRESSIONS: Record<NgSummaryGroupBy, GroupExpression> = {
  PRODUCTION_ORDER: {
    key: sql`po.id::text`,
    label: sql`coalesce(po.code, 'Chưa có mã')`,
    order: sql`"totalNgQty" desc, label`,
  },
  PRODUCTION_JOB: {
    key: sql`j.id::text`,
    label: sql`j.code`,
    order: sql`"totalNgQty" desc, label`,
  },
  CUSTOMER: {
    key: sql`coalesce(bp.id::text, '')`,
    label: sql`coalesce(bp.name, 'Không có khách')`,
    order: sql`"totalNgQty" desc, label`,
  },
  MONTH: {
    key: sql`to_char(f.ng_date, 'YYYY-MM')`,
    label: sql`to_char(f.ng_date, 'MM/YYYY')`,
    order: sql`key desc`,
  },
  DEFECT_SOURCE: {
    key: sql`f.source`,
    label: sql`case f.source when 'OPERATION' then 'Công đoạn' else 'OQC' end`,
    order: sql`key`,
  },
};

function buildFilters(query: GetNgSummaryReq): SQL {
  const conditions = [
    sql`(po.source_type = 'ORDER' or (po.source_type = 'NCR' and po.ncr_action = 'REMAKE'))`,
  ];

  if (query.startDate) {
    conditions.push(
      sql`f.ng_date >= ${query.startDate.toISOString().slice(0, 10)}::date`,
    );
  }

  if (query.endDate) {
    conditions.push(
      sql`f.ng_date <= ${query.endDate.toISOString().slice(0, 10)}::date`,
    );
  }

  if (query.customerId) {
    conditions.push(sql`o.partner_id = ${query.customerId}::uuid`);
  }

  if (query.productionOrderId) {
    conditions.push(sql`po.id = ${query.productionOrderId}::uuid`);
  }

  if (query.productionJobId) {
    conditions.push(sql`j.id = ${query.productionJobId}::uuid`);
  }

  return sql.join(conditions, sql` and `);
}

export async function getNgSummary(
  db: Database,
  query: GetNgSummaryReq,
): Promise<NgSummaryRes> {
  const { key, label, order } = GROUP_EXPRESSIONS[query.groupBy];

  const groupRecords = await db.execute<Record<string, unknown>>(sql`
    with ng_facts as (${NG_FACTS})
    select ${key} as key, ${label} as label,
      coalesce(sum(f.operation_ng), 0) as "operationNgQty",
      coalesce(sum(f.oqc_ng), 0) as "oqcNgQty",
      coalesce(sum(f.operation_ng + f.oqc_ng), 0) as "totalNgQty",
      coalesce(sum(f.ncr_ng), 0) as "ncrNgQty"
    from ng_facts f
    join production_jobs j on j.id = f.job_id
    join production_orders po on po.id = j.production_order_id
    join orders o on o.id = po.order_id
    left join business_partners bp on bp.id = o.partner_id
    where ${buildFilters(query)}
    group by 1, 2
    having sum(f.operation_ng + f.oqc_ng + f.ncr_ng) > 0
    order by ${order}
    limit ${EXPORT_ROW_LIMIT + 1}
  `);

  const groups = z
    .array(ngSummaryGroupResSchema)
    .parse(Array.from(groupRecords));

  ensureExportWithinLimit(groups.length);

  return {
    groups,
    totals: {
      operationNgQty: sumOf(groups, 'operationNgQty'),
      oqcNgQty: sumOf(groups, 'oqcNgQty'),
      totalNgQty: sumOf(groups, 'totalNgQty'),
      ncrNgQty: sumOf(groups, 'ncrNgQty'),
    },
  };
}

function sumOf(
  groups: NgSummaryRes['groups'],
  field: keyof NgSummaryRes['totals'],
): number {
  return roundDecimal(groups.reduce((total, group) => total + group[field], 0));
}
