export type PurchaseRequestShortageItem = {
  itemId: string;
  quantity: number;
  fromStockQty: number;
};

export type CreateShortageRequestInput = {
  departmentId: string;
  productionOrderId: string;
  productionJobId: string;
  createdBy: string;
  items: PurchaseRequestShortageItem[];
};
