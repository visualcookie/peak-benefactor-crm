import { CurrentUser } from '@nestjs/authentication';
import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import {
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { Management } from '../auth/management.js';
import type { SessionUser } from '../auth/session-user.js';
import { ExpensesService } from './expenses.service.js';

const given = (_: unknown, v: unknown) => v !== undefined;

class ExpenseDto {
  @IsString() day: string;
  @IsString() category: string;
  @IsString() description: string;
  @IsInt() amount: number;
  /** null = Firmenkasse (management only); a seller may only name themselves. */
  @IsOptional() @IsInt() paidBy?: number | null;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

class ExpenseChangesDto {
  @ValidateIf(given) @IsString() day?: string;
  @ValidateIf(given) @IsString() category?: string;
  @ValidateIf(given) @IsString() description?: string;
  @ValidateIf(given) @IsInt() amount?: number;
  @IsOptional() @IsInt() paidBy?: number | null;
  @ValidateIf(given) @IsString() @MaxLength(500) note?: string;
}

class ReimburseDto {
  @IsArray() @ArrayNotEmpty() @IsInt({ each: true }) ids: number[];
}

class RejectDto {
  @IsString() @IsNotEmpty() @MaxLength(200) reason: string;
}

@Controller('api/expenses')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get()
  list(@CurrentUser() me: SessionUser) {
    return this.expenses.list(me);
  }

  @Post()
  create(@CurrentUser() me: SessionUser, @Body() body: ExpenseDto) {
    return this.expenses.create(me, body);
  }

  /** Before `:id` routes. */
  @Management()
  @Post('reimburse')
  @HttpCode(204)
  async reimburse(@CurrentUser() me: SessionUser, @Body() body: ReimburseDto) {
    await this.expenses.reimburse(me, body.ids);
  }

  @Patch(':id')
  @HttpCode(204)
  async update(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: ExpenseChangesDto) {
    await this.expenses.update(me, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number) {
    await this.expenses.remove(me, id);
  }

  @Management()
  @Patch(':id/reject')
  @HttpCode(204)
  async reject(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: RejectDto) {
    await this.expenses.reject(me, id, body.reason);
  }

  @Management()
  @Post(':id/reopen')
  @HttpCode(204)
  async reopen(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number) {
    await this.expenses.reopen(me, id);
  }
}
