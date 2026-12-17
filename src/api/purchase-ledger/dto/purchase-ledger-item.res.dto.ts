import { Exclude, Expose, Type } from 'class-transformer';

import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { ProductionOrderRefResDto } from '../../production-orders/dto/production-order-ref.res.dto.js';
import { PurchaseRequestRefResDto } from '../../purchase-requests/dto/purchase-request-ref.res.dto.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';
import { PurchaseLedgerStatus } from '../purchase-ledger.constant.js';

@Exclude()
export class PurchaseLedgerItemResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => PurchaseRequestRefResDto)
  purchaseRequest!: PurchaseRequestRefResDto;

  @Expose()
  @Type(() => ItemRefResDto)
  item!: ItemRefResDto;

  @Expose()
  @FileField('imageFile')
  image!: FileResDto | null;

  @Expose()
  @Type(() => UnitRefResDto)
  unit!: UnitRefResDto;

  @Expose()
  @Type(() => ProductionOrderRefResDto)
  productionOrder!: ProductionOrderRefResDto | null;

  @Expose()
  note!: string | null;

  @Expose()
  buyerPoNo!: string | null;

  @Expose()
  requestNote!: string | null;

  @Expose()
  @Type(() => SupplierRefResDto)
  supplier!: SupplierRefResDto | null;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => Number)
  quotedQuantity!: number;

  @Expose()
  @Type(() => Number)
  orderedQuantity!: number;

  @Expose()
  @Type(() => Number)
  receivedQuantity!: number;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  neededDate!: Date;

  @Expose()
  status!: PurchaseLedgerStatus;
}
