import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { IsBoolean, IsInt, IsOptional, IsString, Min } from 'class-validator';
import { Management } from '../auth/management.js';
import type { SessionUser } from '../auth/session-user.js';
import { AllowedBeforeApproval } from './approval-gate.guard.js';
import { DocumentsService } from './documents.service.js';

class DocumentDto {
  @IsString() title: string;
  @IsString() body: string;
  @IsBoolean() requiresApproval: boolean;
}

class DocumentChangesDto extends DocumentDto {
  /** Korrektur (false) or Neue Fassung (true); needed when the text of a document requiring approval changes. */
  @IsOptional() @IsBoolean() newVersion?: boolean;
  /** The document's updatedAt when the editor loaded it. */
  @IsString() baseUpdatedAt: string;
}

class ApproveDto {
  /** The version the member read. */
  @IsInt() @Min(1) version: number;
}

@Controller('api/documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get()
  list(@CurrentUser() me: SessionUser) {
    return this.documents.list(me);
  }

  /** Before `:id`. The documents waiting for my approval, for the approval screen. */
  @AllowedBeforeApproval()
  @Get('open')
  open(@CurrentUser() me: SessionUser) {
    return this.documents.open(me);
  }

  /** Documents are for everyone to read, also before the approvals are done. */
  @AllowedBeforeApproval()
  @Get(':id')
  get(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.documents.get(me, id);
  }

  @Management()
  @Post()
  create(@CurrentUser() me: SessionUser, @Body() body: DocumentDto) {
    return this.documents.create(me, body);
  }

  @Management()
  @Put(':id')
  update(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: DocumentChangesDto) {
    return this.documents.update(me, id, body);
  }

  @Management()
  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number) {
    await this.documents.remove(me, id);
  }

  @AllowedBeforeApproval()
  @Post(':id/approve')
  @HttpCode(204)
  async approve(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: ApproveDto) {
    await this.documents.approve(me, id, body.version);
  }

  @Management()
  @Get(':id/approvals')
  approvals(@Param('id', ParseIntPipe) id: number) {
    return this.documents.approvals(id);
  }
}
