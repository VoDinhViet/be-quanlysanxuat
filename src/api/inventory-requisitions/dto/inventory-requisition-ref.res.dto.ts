import { Exclude, Expose } from 'class-transformer';

@Exclude()
export class InventoryRequisitionRefResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;
}
