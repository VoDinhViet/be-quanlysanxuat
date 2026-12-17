import { Exclude, Expose, Type } from 'class-transformer';

import { Currency } from '../../../database/schemas/index.js';
import { ItemImageRefResDto } from '../../items/dto/item-image-ref.res.dto.js';
import { PurchaseOrderRefResDto } from '../../purchase-orders/dto/purchase-order-ref.res.dto.js';
import { PurchaseOrderItemRefResDto } from '../../purchase-orders/dto/purchase-order-item-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

@Exclude()
export class InventoryReceiptItemResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => ItemImageRefResDto)
  item!: ItemImageRefResDto;

  @Expose()
  @Type(() => UnitRefResDto)
  unit!: UnitRefResDto;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => Number)
  unitPrice!: number | null;

  @Expose()
  currency!: Currency | null;

  @Expose()
  @Type(() => UnitRefResDto)
  quotationUnit!: UnitRefResDto | null;

  @Expose()
  @Type(() => Number)
  quotationQuantity!: number | null;

  @Expose()
  @Type(() => Number)
  orderedQuotationQuantity!: number | null;

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => PurchaseOrderItemRefResDto)
  purchaseOrderItem!: PurchaseOrderItemRefResDto | null;

  @Expose()
  @Type(() => PurchaseOrderRefResDto)
  purchaseOrder!: PurchaseOrderRefResDto | null;

  @Expose()
  @Type(() => Number)
  onHand!: number;

  @Expose()
  @Type(() => Number)
  bomDemand!: number;

  @Expose()
  @Type(() => Number)
  available!: number;

  @Expose()
  @Type(() => Number)
  fromStock!: number;

  @Expose()
  @Type(() => Number)
  returnedQuantity?: number;

  @Expose()
  @Type(() => Number)
  actualQuantity?: number;
}
