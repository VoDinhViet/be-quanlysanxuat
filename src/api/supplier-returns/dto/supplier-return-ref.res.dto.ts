import { Exclude, Expose } from 'class-transformer';

import { InventoryDocumentStatus } from '../../../database/schemas/index.js';

// Không dùng `PickType(SupplierReturnBaseResDto, ...)` — DTO đó import `IqcRefResDto`, sẽ tạo
// vòng import với `iqc.res.dto.ts` (nơi field `supplierReturn` này được dùng). Khai riêng, chỉ 3
// field, không phụ thuộc gì bên `iqc/`.
@Exclude()
export class SupplierReturnRefResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  status!: InventoryDocumentStatus;
}
