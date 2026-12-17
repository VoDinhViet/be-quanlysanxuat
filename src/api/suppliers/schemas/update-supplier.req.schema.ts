import { z } from 'zod';

import {
  SupplierStatus,
  SupplierType,
} from '../../../database/schemas/index.js';
import { supplierPaymentReqSchema } from './supplier-payment.req.schema.js';
import { supplierRepresentativeReqSchema } from './supplier-representative.req.schema.js';

export const updateSupplierReqSchema = z.object({
  name: z.string().trim().min(1).max(255).optional().describe('Supplier name'),
  supplierGroupId: z
    .uuid()
    .nullable()
    .optional()
    .describe('Supplier group id (Nhóm NCC)'),
  type: z.enum(SupplierType).optional(),
  taxCode: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .nullable()
    .optional()
    .describe('Tax code (Mã số thuế)'),
  phoneNumber: z
    .string()
    .trim()
    .min(1)
    .max(30)
    .regex(
      /^\+?\d{8,15}$/,
      'Số điện thoại không hợp lệ — chỉ nhận chữ số (có thể có dấu "+" ở đầu), 8-15 chữ số.',
    )
    .nullable()
    .optional()
    .describe('Phone number'),
  address: z.string().trim().min(1).max(500).optional().describe('Address'),
  code: z.string().trim().min(1).max(50).optional().describe('Supplier code'),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email())
    .nullable()
    .optional()
    .describe('Email'),
  note: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .nullable()
    .optional()
    .describe('Note'),
  logoFileId: z
    .uuid()
    .nullable()
    .optional()
    .describe('Logo file id (from POST /files?type=SUPPLIER_LOGO)'),
  countryId: z.uuid().nullable().optional().describe('Country id'),
  payment: supplierPaymentReqSchema.optional(),
  rating: z
    .number()
    .int()
    .min(0)
    .max(5)
    .nullable()
    .optional()
    .describe('Rating (0-5)'),
  status: z.enum(SupplierStatus).optional(),
  internalNote: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .nullable()
    .optional()
    .describe('Internal note (not visible to the supplier)'),
  fileIds: z
    .array(z.uuid())
    .optional()
    .describe('File ids (from POST /files?type=SUPPLIER_DOCUMENT)'),
  representatives: z.array(supplierRepresentativeReqSchema).optional(),
});

export type UpdateSupplierReq = z.infer<typeof updateSupplierReqSchema>;
