import { z } from 'zod';

import {
  NcrOriginType,
  NcrStatus,
  NcrType,
} from '../../../database/schemas/index.js';
import { businessPartnerRefResSchema } from '../../business-partners/schemas/business-partner-ref.res.schema.js';
import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const ncrDepartmentResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
});

export type NcrDepartmentRes = z.infer<typeof ncrDepartmentResSchema>;

const ncrJobOperationResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
});

export const ncrOrderResSchema = z.object({
  id: z.string(),
  code: z.string(),
});

export type NcrOrderRes = z.infer<typeof ncrOrderResSchema>;

export const ncrResSchema = z.object({
  id: z.string(),
  code: z.string(),
  type: z.enum(NcrType),
  originType: z.enum(NcrOriginType),
  status: z.enum(NcrStatus),
  item: itemRefResSchema,
  partner: businessPartnerRefResSchema.nullable(),
  order: ncrOrderResSchema.nullable(),
  productionJob: productionJobRefResSchema.nullable(),
  productionJobOperation: ncrJobOperationResSchema.nullable(),
  department: ncrDepartmentResSchema.nullable(),
  ngQty: z.coerce.number(),
  reworkQty: z.coerce.number(),
  remakeQty: z.coerce.number(),
  specialAcceptQty: z.coerce.number(),
  // Làm mới cụm (NCR công đoạn): SL Job phụ đã trả về Job gốc.
  returnedQty: z.coerce.number(),
  defectDescription: z.string().nullable(),
  rootCause: z.string().nullable(),
  correctiveAction: z.string().nullable(),
  preventiveAction: z.string().nullable(),
  rejectionReason: z.string().nullable(),
  approvedAt: z.coerce.date().nullable(),
  approverBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
});

export type NcrRes = z.infer<typeof ncrResSchema>;
