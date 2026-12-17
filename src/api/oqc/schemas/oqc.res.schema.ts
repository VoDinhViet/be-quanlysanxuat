import { z } from 'zod';

import {
  IqcResult,
  OqcDisposition,
  QualityInspectionStatus,
} from '../../../database/schemas/index.js';
import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';
import { qcFileResSchema } from '../../iqc/schemas/qc-file.res.schema.js';
import { productionJobOperationRefResSchema } from '../../production-jobs/schemas/production-job-operation-ref.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { ncrRefResSchema } from '../../ncrs/schemas/ncr-trace.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const oqcBomItemResSchema = z.object({
  code: z.string(),
  name: z.string(),
});

export type OqcBomItemRes = z.infer<typeof oqcBomItemResSchema>;

export const oqcBaseResSchema = z.object({
  id: z.string(),
  ncr: ncrRefResSchema.nullable(),
  spawnedNcrs: z.array(ncrRefResSchema),
  code: z.string(),
  productionJob: productionJobRefResSchema,
  orderCode: z.string().nullable(),
  buyerPoNo: z.string().nullable(),
  operation: productionJobOperationRefResSchema,
  bomItem: oqcBomItemResSchema,
  item: itemRefResSchema,
  imageFile: optionalFileResSchema,
  revision: z.string().optional(),
  unit: unitRefResSchema,
  quantity: z.coerce.number(),
  inspectionDate: z.coerce.date(),
  result: z.enum(IqcResult).nullable(),
  status: z.enum(QualityInspectionStatus),
  resultNote: z.string().nullable(),
  disposition: z.enum(OqcDisposition).nullable(),
  dispositionNote: z.string().nullable(),
  sortOkQty: z.coerce.number().nullable(),
  sortNgQty: z.coerce.number().nullable(),
  files: z.array(qcFileResSchema),
  confirmerBy: userRefResSchema.nullable(),
  confirmedAt: z.coerce.date().nullable(),
  resolverBy: userRefResSchema.nullable(),
  resolvedAt: z.coerce.date().nullable(),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
});

export const oqcResSchema = oqcBaseResSchema.transform(
  renameFileRelation('image'),
);

export type OqcRes = z.infer<typeof oqcResSchema>;
