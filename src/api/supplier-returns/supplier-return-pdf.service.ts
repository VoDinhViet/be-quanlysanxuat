import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { format } from 'date-fns';

import { vnZone } from '../../common/utils/time.js';
import { formatDecimal } from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database } from '../../database/database.type.js';
import { AppException } from '../../exceptions/app.exception.js';
import {
  FormTemplateType,
  buildFormPdfFileName,
} from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';

@Injectable()
export class SupplierReturnPdfService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly pdfRendererService: PdfRendererService,
  ) {}

  async exportSupplierReturnPdf(
    supplierReturnId: string,
  ): Promise<StreamableFile> {
    const supplierReturn = await this.db.query.supplierReturns.findFirst({
      where: { id: supplierReturnId },
      with: {
        item: { with: { unit: true } },
        supplier: true,
        qualityInspection: { with: { approverBy: true } },
        qualityInspectionResult: true,
        creatorBy: true,
        posterBy: true,
        outsourcingReceiptItem: {
          with: { outsourcingOrderItem: { columns: { unitId: true } } },
        },
      },
    });

    if (!supplierReturn) {
      throw new AppException(ErrorCode.E137, HttpStatus.NOT_FOUND);
    }

    const { item, supplier, qualityInspection } = supplierReturn;

    const componentUnitId =
      supplierReturn.outsourcingReceiptItem?.outsourcingOrderItem.unitId;
    const componentUnit =
      !item && componentUnitId
        ? await this.db.query.units.findFirst({
            where: { id: componentUnitId },
          })
        : undefined;

    const context = {
      supplier_name: supplier.name,
      supplier_address: supplier.address,
      supplier_tax_code: supplier.taxCode ?? '',
      return_reason:
        supplierReturn.note ??
        supplierReturn.qualityInspectionResult?.dispositionNote ??
        '',
      code: supplierReturn.code,
      iqc_code: qualityInspection?.inspectionNo ?? '',
      return_date: format(supplierReturn.returnDate, 'dd/MM/yyyy', {
        in: vnZone,
      }),
      note: supplierReturn.postNote ?? '',
      return_items: [
        {
          stt: 1,
          item_code: item?.code ?? supplierReturn.itemCode ?? '',
          item_name: item?.name ?? supplierReturn.itemName ?? '',
          unit_name: item?.unit.name ?? componentUnit?.name ?? '',
          quantity: formatDecimal(supplierReturn.quantity),
          converted_quantity: '-',
          note: '',
        },
      ],
      qc_name: supplierReturn.creatorBy?.fullName ?? '',
      qc_date: format(supplierReturn.createdAt, 'dd/MM/yyyy', { in: vnZone }),
      poster_name: supplierReturn.posterBy?.fullName ?? '',
      poster_date: supplierReturn.postedAt
        ? format(supplierReturn.postedAt, 'dd/MM/yyyy', { in: vnZone })
        : '',
      approver_name: qualityInspection?.approverBy?.fullName ?? '',
      approver_date: qualityInspection?.approvedAt
        ? format(qualityInspection.approvedAt, 'dd/MM/yyyy', { in: vnZone })
        : '',
    };

    const buffer = await this.pdfRendererService.render(
      FormTemplateType.SUPPLIER_RETURN_SLIP,
      context,
    );

    const fileName = buildFormPdfFileName(
      FormTemplateType.SUPPLIER_RETURN_SLIP,
      supplierReturn.code,
    );
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
    });
  }
}
