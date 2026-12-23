import { FileKind, UploadType } from '../../database/schemas/index.js';

const IMAGE_FILE_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const DOCUMENT_FILE_TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/rtf': 'rtf',
  'application/epub+zip': 'epub',

  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    'docx',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.template':
    'dotx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.template':
    'xltx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation':
    'pptx',
  'application/vnd.openxmlformats-officedocument.presentationml.slideshow':
    'ppsx',
  'application/vnd.openxmlformats-officedocument.presentationml.template':
    'potx',

  'application/vnd.oasis.opendocument.text': 'odt',
  'application/vnd.oasis.opendocument.text-template': 'ott',
  'application/vnd.oasis.opendocument.spreadsheet': 'ods',
  'application/vnd.oasis.opendocument.spreadsheet-template': 'ots',
  'application/vnd.oasis.opendocument.presentation': 'odp',
  'application/vnd.oasis.opendocument.presentation-template': 'otp',
  'application/vnd.oasis.opendocument.graphics': 'odg',

  'image/vnd.dwg': 'dwg',
  'application/vnd.visio': 'vsdx',

  'application/vnd.apple.pages': 'pages',
  'application/vnd.apple.numbers': 'numbers',
  'application/vnd.apple.keynote': 'key',

  'application/zip': 'zip',
  'application/x-rar-compressed': 'rar',
  'application/x-7z-compressed': '7z',
  'application/x-tar': 'tar',
  'application/gzip': 'gz',
  'application/x-bzip2': 'bz2',

  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
};

export const FILE_TYPES_BY_KIND: Record<FileKind, Record<string, string>> = {
  [FileKind.IMAGE]: IMAGE_FILE_TYPES,
  [FileKind.DOCUMENT]: DOCUMENT_FILE_TYPES,
  [FileKind.EVIDENCE]: { ...IMAGE_FILE_TYPES, ...DOCUMENT_FILE_TYPES },
};

type UploadPolicy = {
  kind: FileKind;
};

export const uploadPolicies: Record<UploadType, UploadPolicy> = {
  [UploadType.USER_AVATAR]: { kind: FileKind.IMAGE },
  [UploadType.SUPPLY_IMAGE]: { kind: FileKind.IMAGE },
  [UploadType.SUPPLY_DOCUMENT]: { kind: FileKind.DOCUMENT },
  [UploadType.PRODUCT_IMAGE]: { kind: FileKind.IMAGE },
  [UploadType.PRODUCT_DOCUMENT]: { kind: FileKind.DOCUMENT },
  [UploadType.SUPPLIER_LOGO]: { kind: FileKind.IMAGE },
  [UploadType.SUPPLIER_DOCUMENT]: { kind: FileKind.DOCUMENT },
  [UploadType.BOM_ITEM_DRAWING]: { kind: FileKind.DOCUMENT },
  [UploadType.ORDER_DOCUMENT]: { kind: FileKind.EVIDENCE },
  [UploadType.IQC_EVIDENCE]: { kind: FileKind.EVIDENCE },
  [UploadType.IQC_DISPOSITION_EVIDENCE]: { kind: FileKind.EVIDENCE },
  [UploadType.OQC_EVIDENCE]: { kind: FileKind.EVIDENCE },
  [UploadType.OQC_DISPOSITION_EVIDENCE]: { kind: FileKind.EVIDENCE },
  [UploadType.PRODUCTION_OPERATION_EVIDENCE]: { kind: FileKind.IMAGE },
  [UploadType.SUPPLIER_RETURN_EVIDENCE]: { kind: FileKind.EVIDENCE },
  [UploadType.ITEM_DOCUMENT]: { kind: FileKind.DOCUMENT },
  [UploadType.BOM_ITEM_IMAGE]: { kind: FileKind.IMAGE },
  [UploadType.PRODUCTION_ORDER_SIGNED_DOCUMENT]: { kind: FileKind.EVIDENCE },
  [UploadType.QUOTATION_SUPPLIER_EVIDENCE]: { kind: FileKind.EVIDENCE },
  [UploadType.INVENTORY_ISSUE_EVIDENCE]: { kind: FileKind.EVIDENCE },
  [UploadType.PAYMENT_REQUEST_DOCUMENT]: { kind: FileKind.EVIDENCE },
  [UploadType.INVENTORY_RECEIPT_DOCUMENT]: { kind: FileKind.EVIDENCE },
  [UploadType.NCR_EVIDENCE]: { kind: FileKind.EVIDENCE },
};
