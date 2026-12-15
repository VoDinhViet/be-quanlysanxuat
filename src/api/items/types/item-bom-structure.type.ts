import type { BomItemSelect } from '../../../database/schemas/index.js';

export type ItemBomStructure = {
  bom: { id: string };
  bomItems: BomItemSelect[];
};
