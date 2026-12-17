import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { StoredUpload } from '@nestjs/storage';

import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth, ApiPublic } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Public } from '../../decorators/public.decorator.js';
import { multerOptions } from './multer.config.js';
import { FilesService } from './files.service.js';
import {
  draftFilesReqSchema,
  type DraftFilesReq,
} from './schemas/draft-files.req.schema.js';
import {
  uploadFileReqSchema,
  type UploadFileReq,
} from './schemas/upload-file.req.schema.js';
import { UploadTicketGuard } from './upload-ticket.guard.js';
import type { FileRes } from './schemas/file.res.schema.js';
import type { HoldDraftFilesRes } from './schemas/hold-draft-files.res.schema.js';
import type { UploadTicketRes } from './schemas/upload-ticket.res.schema.js';

@Controller('files')
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Post('upload-tickets')
  @ApiAuth({
    summary:
      'Get a short-lived ticket that lets the browser upload files of one type',
    statusCode: HttpStatus.CREATED,
  })
  createUploadTicket(
    @Body({ schema: uploadFileReqSchema }) body: UploadFileReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<UploadTicketRes> {
    return this.filesService.createUploadTicket(body.type, payload);
  }

  // `@Public()` chỉ bỏ qua JWT: `UploadTicketGuard` xác thực route này.
  @Post()
  @Public()
  @UseGuards(UploadTicketGuard)
  @UseInterceptors(FileInterceptor('file', multerOptions))
  @ApiPublic({
    summary:
      'Upload a file with an upload ticket (registered in the `files` registry, not linked yet)',
    statusCode: HttpStatus.CREATED,
  })
  uploadFile(
    @UploadedFile() file: StoredUpload | undefined,
    @Query({ schema: uploadFileReqSchema }) query: UploadFileReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<FileRes> {
    return this.filesService.upload(file, {
      type: query.type,
      uploadedBy: payload.userId,
    });
  }

  @Post('drafts/hold')
  @ApiAuth({
    summary:
      'Hold the files of a saved form draft so the orphan sweep keeps them (own uploads only)',
    statusCode: HttpStatus.OK,
  })
  holdDraftFiles(
    @Body({ schema: draftFilesReqSchema }) body: DraftFilesReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<HoldDraftFilesRes> {
    return this.filesService.holdDraftFiles(body.fileIds, payload.userId);
  }

  @Post('drafts/release')
  @ApiAuth({
    summary:
      'Release held draft files after the draft is deleted or the file leaves it (own uploads only)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  releaseDraftFiles(
    @Body({ schema: draftFilesReqSchema }) body: DraftFilesReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.filesService.releaseDraftFiles(body.fileIds, payload.userId);
  }

  @Get(':fileId')
  @ApiAuth({ summary: 'Get file metadata' })
  getFile(@UUIDParam('fileId') fileId: string): Promise<FileRes> {
    return this.filesService.getFileById(fileId);
  }

  @Delete(':fileId')
  @ApiAuth({
    summary:
      'Delete a file (uploader or system:manage only; removes registry row and bytes)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteFile(
    @UUIDParam('fileId') fileId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.filesService.deleteFile(fileId, payload.userId, payload.sub);
  }
}
