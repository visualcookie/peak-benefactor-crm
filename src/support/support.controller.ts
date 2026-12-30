import { CurrentUser } from '@nestjs/authentication';
import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import { Management } from '../auth/management.js';
import type { SessionUser } from '../auth/session-user.js';
import {
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  TICKET_TYPES,
  type TicketPriority,
  type TicketStatus,
  type TicketType,
} from '../domain/rules.js';
import { SupportService } from './support.service.js';

const given = (_: unknown, v: unknown) => v !== undefined;

class TicketDto {
  @IsIn(TICKET_TYPES) type: TicketType;
  @IsString() title: string;
  @IsString() body: string;
}

class TicketChangesDto {
  @ValidateIf(given) @IsIn(TICKET_TYPES) type?: TicketType;
  @ValidateIf(given) @IsString() title?: string;
  @ValidateIf(given) @IsString() body?: string;
}

class StatusDto {
  @IsIn(TICKET_STATUSES) status: TicketStatus;
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
}

class PriorityDto {
  @IsIn(TICKET_PRIORITIES) priority: TicketPriority;
}

class CommentDto {
  @IsString() body: string;
}

/** The support board: tickets for the external IT firm. Management works the board. */
@Controller('api/support')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  board(@CurrentUser() me: SessionUser) {
    return this.support.board(me);
  }

  @Post()
  create(@CurrentUser() me: SessionUser, @Body() body: TicketDto) {
    return this.support.create(me, body);
  }

  /** Before the `:id` routes. */
  @Patch('comments/:commentId')
  @HttpCode(204)
  async editComment(
    @CurrentUser() me: SessionUser,
    @Param('commentId', ParseIntPipe) commentId: number,
    @Body() body: CommentDto,
  ) {
    await this.support.editComment(me, commentId, body.body);
  }

  @Delete('comments/:commentId')
  @HttpCode(204)
  async deleteComment(@CurrentUser() me: SessionUser, @Param('commentId', ParseIntPipe) commentId: number) {
    await this.support.deleteComment(me, commentId);
  }

  @Get(':id')
  detail(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.support.detail(me, id);
  }

  @Patch(':id')
  @HttpCode(204)
  async update(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: TicketChangesDto) {
    await this.support.update(me, id, body);
  }

  @Management()
  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number) {
    await this.support.remove(me, id);
  }

  @Management()
  @Post(':id/status')
  @HttpCode(204)
  async status(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: StatusDto) {
    await this.support.setStatus(me, id, body.status, body.reason);
  }

  @Management()
  @Post(':id/priority')
  @HttpCode(204)
  async priority(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: PriorityDto) {
    await this.support.setPriority(me, id, body.priority);
  }

  @Post(':id/comments')
  comment(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: CommentDto) {
    return this.support.comment(me, id, body.body);
  }
}
