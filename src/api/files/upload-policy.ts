import { FileKind, UploadType } from '../../database/schemas/index.js';

/** Định dạng được nhận: MIME → đuôi file (không có dấu chấm) dùng cho khoá lưu. `ServeStaticModule`
 * dựa vào đuôi để gửi `Content-Type`, nên ảnh và PDF phải giữ đúng đuôi. */
const IMAGE_FILE_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

// Cho phép các định dạng tài liệu văn phòng, trình chiếu, bản vẽ kỹ thuật, biểu mẫu và file nén
// phổ biến có magic-bytes được `file-type` nhận diện an toàn.
// Cố ý loại định dạng Office nhị phân cũ (.doc, .xls, .ppt OLE2/CFB) vì không phân biệt được với file
// giả mạo, và loại bỏ các file macro (.docm, .xlsm, .pptm) nhằm ngăn chặn mã độc / script.
const DOCUMENT_FILE_TYPES: Record<string, string> = {
  // PDF & Văn bản
  'application/pdf': 'pdf',
  'application/rtf': 'rtf',
  'application/epub+zip': 'epub',

  // Microsoft Office OOXML (Word, Excel, PowerPoint & Templates)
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

  // OpenDocument (LibreOffice / OpenOffice)
  'application/vnd.oasis.opendocument.text': 'odt',
  'application/vnd.oasis.opendocument.text-template': 'ott',
  'application/vnd.oasis.opendocument.spreadsheet': 'ods',
  'application/vnd.oasis.opendocument.spreadsheet-template': 'ots',
  'application/vnd.oasis.opendocument.presentation': 'odp',
  'application/vnd.oasis.opendocument.presentation-template': 'otp',
  'application/vnd.oasis.opendocument.graphics': 'odg',

  // Bản vẽ kỹ thuật & Sơ đồ (AutoCAD, Visio)
  'image/vnd.dwg': 'dwg',
  'application/vnd.visio': 'vsdx',

  // Apple iWork (Pages, Numbers, Keynote)
  'application/vnd.apple.pages': 'pages',
  'application/vnd.apple.numbers': 'numbers',
  'application/vnd.apple.keynote': 'key',

  // Tệp nén / Lưu trữ (Archives)
  'application/zip': 'zip',
  'application/x-rar-compressed': 'rar',
  'application/x-7z-compressed': '7z',
  'application/x-tar': 'tar',
  'application/gzip': 'gz',
  'application/x-bzip2': 'bz2',

  // Video (MP4, MOV, WebM) — trình duyệt phát trực tiếp từ link tệp; cùng mức dung lượng với tài liệu.
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
};

/** `EVIDENCE` = ảnh ∪ tài liệu — bằng chứng IQC vừa có ảnh chụp thực tế vừa có tài liệu đo
 * lường, không thuộc gọn về 1 trong 2 loại còn lại. */
export const FILE_TYPES_BY_KIND: Record<FileKind, Record<string, string>> = {
  [FileKind.IMAGE]: IMAGE_FILE_TYPES,
  [FileKind.DOCUMENT]: DOCUMENT_FILE_TYPES,
  [FileKind.EVIDENCE]: { ...IMAGE_FILE_TYPES, ...DOCUMENT_FILE_TYPES },
};

/**
 * Per-`UploadType` rules applied by `FilesService.upload`.
 *
 * `kind` is what makes this worth having today: it is what picks the allowed MIME allowlist and the
 * size cap, and it is derived here rather than sent by the client — a caller asking for
 * `USER_AVATAR` cannot smuggle a PDF through by also claiming `kind: DOCUMENT`.
 */
type UploadPolicy = {
  kind: FileKind;
};

/**
 * NOTE — uploads are currently **not** permission-checked: any authenticated user may upload any
 * type. That is a deliberate choice to keep the flow simple, not an oversight.
 *
 * Rules:
 * - There is intentionally no empty `permissions` field here. A registry that *looks* like it
 *   gates access while gating nothing is worse than one that plainly doesn't — the next reader
 *   would assume they are protected.
 * - To turn enforcement on: add the field, add a guard reading `?type=`, and use OR semantics.
 */
export const uploadPolicies: Record<UploadType, UploadPolicy> = {
  [UploadType.USER_AVATAR]: { kind: FileKind.IMAGE },
  [UploadType.SUPPLY_IMAGE]: { kind: FileKind.IMAGE },
  [UploadType.SUPPLY_DOCUMENT]: { kind: FileKind.DOCUMENT },
  [UploadType.PRODUCT_IMAGE]: { kind: FileKind.IMAGE },
  [UploadType.PRODUCT_DOCUMENT]: { kind: FileKind.DOCUMENT },
  [UploadType.SUPPLIER_LOGO]: { kind: FileKind.IMAGE },
  [UploadType.SUPPLIER_DOCUMENT]: { kind: FileKind.DOCUMENT },
  [UploadType.BOM_ITEM_DRAWING]: { kind: FileKind.DOCUMENT },
  // Ảnh + tài liệu — đơn hàng đính kèm cả ảnh chụp PO/hàng mẫu lẫn file PO của khách.
  [UploadType.ORDER_DOCUMENT]: { kind: FileKind.EVIDENCE },
  [UploadType.IQC_EVIDENCE]: { kind: FileKind.EVIDENCE },
  [UploadType.IQC_DISPOSITION_EVIDENCE]: { kind: FileKind.EVIDENCE },
  [UploadType.OQC_EVIDENCE]: { kind: FileKind.EVIDENCE },
  [UploadType.OQC_DISPOSITION_EVIDENCE]: { kind: FileKind.EVIDENCE },
  // Chỉ nhận ảnh (khác OQC_EVIDENCE nhận cả tài liệu) — form "Thực hiện sản xuất" chỉ có dropzone
  // ảnh, không có ô tài liệu.
  [UploadType.PRODUCTION_OPERATION_EVIDENCE]: { kind: FileKind.IMAGE },
  // Ảnh + tài liệu — "xuất trả" gần với bàn giao chứng từ vật lý hơn ảnh báo cáo xưởng, cùng lý do
  // OQC_EVIDENCE/IQC_DISPOSITION_EVIDENCE nhận cả hai.
  [UploadType.SUPPLIER_RETURN_EVIDENCE]: { kind: FileKind.EVIDENCE },
  [UploadType.ITEM_DOCUMENT]: { kind: FileKind.DOCUMENT },
  [UploadType.BOM_ITEM_IMAGE]: { kind: FileKind.IMAGE },
  [UploadType.PRODUCTION_ORDER_SIGNED_DOCUMENT]: { kind: FileKind.EVIDENCE },
  // Ảnh + tài liệu đính kèm dòng NCC trong báo giá (catalogue, chứng chỉ, bảng giá PDF, ảnh mẫu).
  [UploadType.QUOTATION_SUPPLIER_EVIDENCE]: { kind: FileKind.EVIDENCE },
  // Ảnh + tài liệu, cùng lý do SUPPLIER_RETURN_EVIDENCE: ngoài ảnh chụp còn có phiếu ký nhận scan.
  [UploadType.INVENTORY_ISSUE_EVIDENCE]: { kind: FileKind.EVIDENCE },
  // Ảnh + tài liệu — chứng từ của phiếu vừa có ảnh chụp vừa có hoá đơn, biên bản PDF.
  [UploadType.PAYMENT_REQUEST_DOCUMENT]: { kind: FileKind.EVIDENCE },
  [UploadType.INVENTORY_RECEIPT_DOCUMENT]: { kind: FileKind.EVIDENCE },
  [UploadType.NCR_EVIDENCE]: { kind: FileKind.EVIDENCE },
};
