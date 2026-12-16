import { FileKind, UploadType } from '../../database/schemas/index.js';
import { uploadPolicies } from './upload-policy.js';

describe('uploadPolicies', () => {
  it('has a policy for every upload type and nothing else', () => {
    expect(Object.keys(uploadPolicies).sort()).toEqual(
      Object.values(UploadType).sort(),
    );
  });

  it('gives each policy only a kind, with no permission gate', () => {
    for (const policy of Object.values(uploadPolicies)) {
      expect(Object.keys(policy)).toEqual(['kind']);
      expect(Object.values(FileKind)).toContain(policy.kind);
    }
  });

  it.each([
    [UploadType.USER_AVATAR, FileKind.IMAGE],
    [UploadType.SUPPLY_IMAGE, FileKind.IMAGE],
    [UploadType.SUPPLY_DOCUMENT, FileKind.DOCUMENT],
    [UploadType.PRODUCT_IMAGE, FileKind.IMAGE],
    [UploadType.PRODUCT_DOCUMENT, FileKind.DOCUMENT],
    [UploadType.SUPPLIER_LOGO, FileKind.IMAGE],
    [UploadType.SUPPLIER_DOCUMENT, FileKind.DOCUMENT],
    [UploadType.BOM_ITEM_DRAWING, FileKind.DOCUMENT],
    [UploadType.ORDER_DOCUMENT, FileKind.EVIDENCE],
    [UploadType.IQC_EVIDENCE, FileKind.EVIDENCE],
    [UploadType.IQC_DISPOSITION_EVIDENCE, FileKind.EVIDENCE],
    [UploadType.OQC_EVIDENCE, FileKind.EVIDENCE],
    [UploadType.OQC_DISPOSITION_EVIDENCE, FileKind.EVIDENCE],
    [UploadType.PRODUCTION_OPERATION_EVIDENCE, FileKind.IMAGE],
    [UploadType.SUPPLIER_RETURN_EVIDENCE, FileKind.EVIDENCE],
    [UploadType.ITEM_DOCUMENT, FileKind.DOCUMENT],
    [UploadType.BOM_ITEM_IMAGE, FileKind.IMAGE],
    [UploadType.PRODUCTION_ORDER_SIGNED_DOCUMENT, FileKind.EVIDENCE],
    [UploadType.QUOTATION_SUPPLIER_EVIDENCE, FileKind.EVIDENCE],
    [UploadType.INVENTORY_ISSUE_EVIDENCE, FileKind.EVIDENCE],
    [UploadType.PAYMENT_REQUEST_DOCUMENT, FileKind.EVIDENCE],
    [UploadType.INVENTORY_RECEIPT_DOCUMENT, FileKind.EVIDENCE],
    [UploadType.NCR_EVIDENCE, FileKind.EVIDENCE],
  ] as const)('maps %s to the %s kind', (type, kind) => {
    expect(uploadPolicies[type].kind).toBe(kind);
  });
});
