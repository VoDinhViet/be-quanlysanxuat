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
import { ApiBody, ApiConsumes, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { StoredUpload } from '@nestjs/storage';

import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth, ApiPublic } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Public } from '../../decorators/public.decorator.js';
import { multerOptions } from './multer.config.js';
import { FileResDto } from './dto/file.res.dto.js';
import { HoldDraftFilesResDto } from './dto/hold-draft-files.res.dto.js';
import { UploadTicketResDto } from './dto/upload-ticket.res.dto.js';
import { FilesService } from './files.service.js';
import {
  draftFilesReqSchema,
  type DraftFilesReq,
} from './schemas/draft-files.req.schema.js';
import {
  uploadFileReqSchema,
  type UploadFileReq,
} from './schemas/upload-file.req.schema.js';
import {
  UPLOAD_TICKET_HEADER,
  UploadTicketGuard,
} from './upload-ticket.guard.js';

@ApiTags('Files')
@Controller('files')
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Post('upload-tickets')
  @ApiAuth({
    type: UploadTicketResDto,
    summary:
      'Get a short-lived ticket that lets the browser upload files of one type',
    statusCode: HttpStatus.CREATED,
  })
  createUploadTicket(
    @Body({ schema: uploadFileReqSchema }) body: UploadFileReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<UploadTicketResDto> {
    return this.filesService.createUploadTicket(body.type, payload);
  }

  // `@Public()` chỉ bỏ qua JWT: `UploadTicketGuard` xác thực route này.
  @Post()
  @Public()
  @UseGuards(UploadTicketGuard)
  @ApiHeader({ name: UPLOAD_TICKET_HEADER, required: true })
  @UseInterceptors(FileInterceptor('file', multerOptions))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiPublic({
    type: FileResDto,
    summary:
      'Upload a file with an upload ticket (registered in the `files` registry, not linked yet)',
    statusCode: HttpStatus.CREATED,
  })
  uploadFile(
    @UploadedFile() file: StoredUpload | undefined,
    @Query({ schema: uploadFileReqSchema }) query: UploadFileReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<FileResDto> {
    return this.filesService.upload(file, {
      type: query.type,
      uploadedBy: payload.userId,
    });
  }

  @Post('drafts/hold')
  @ApiAuth({
    type: HoldDraftFilesResDto,
    summary:
      'Hold the files of a saved form draft so the orphan sweep keeps them (own uploads only)',
    statusCode: HttpStatus.OK,
  })
  holdDraftFiles(
    @Body({ schema: draftFilesReqSchema }) body: DraftFilesReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<HoldDraftFilesResDto> {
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
  @ApiAuth({
    type: FileResDto,
    summary: 'Get file metadata',
  })
  getFile(@UUIDParam('fileId') fileId: string): Promise<FileResDto> {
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
