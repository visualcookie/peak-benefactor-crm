import { CurrentUser } from '@nestjs/authentication';
import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Management } from './auth/management.js';
import type { SessionUser } from './auth/session-user.js';
import { EXCEPTION_REASON_MAX, SALE_STATUSES, type SaleStatus } from './domain/rules.js';
import { SalesService } from './sales.service.js';
import { MaxMoney } from './validation.js';

class SaleDto {
  @IsInt() carId: number;
  @IsOptional() @IsInt() customerId?: number;
  @IsOptional() @IsInt() showroomUnitId?: number;
  @IsString() @IsNotEmpty() @MaxLength(100) customerName: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsString() @MaxLength(20) plate?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsInt() @Min(0) @MaxMoney() salePrice: number;
  @IsIn(SALE_STATUSES) status: SaleStatus;
  @IsOptional() @IsBoolean() businessPrice?: boolean;
  @IsOptional() @IsBoolean() licenceShown?: boolean;
  /** Required when a Nur-Gewerbe car (or panel sale) goes to a private customer: the sale then needs approval. */
  @IsOptional() @IsString() @MaxLength(EXCEPTION_REASON_MAX) exceptionReason?: string;
  /** A van ordered "mit Panel" (cars with panelOption only); Nur Gewerbe. */
  @IsOptional() @IsBoolean() panel?: boolean;
}
class StatusDto {
  @IsIn(SALE_STATUSES) status: SaleStatus;
  /** Needed for "Am Autohaus" unless the sale already has one. */
  @ValidateIf((_, v) => v !== undefined) @IsString() @MaxLength(20) plate?: string;
}
class PriceDto {
  @IsInt() @Min(0) @MaxMoney() salePrice: number;
}
class ApprovalDto {
  @IsIn(['approved', 'rejected']) approval: 'approved' | 'rejected';
}
class ShareDto {
  @IsInt() userId: number;
  @IsInt() @Min(0) @MaxMoney() amount: number;
}
class PayoutDto {
  @IsInt() @MaxMoney() pool: number;
  @IsArray()
  @ArrayMinSize(1, { message: 'Bitte mindestens einen Anteil angeben.' })
  @ValidateNested({ each: true })
  @Type(() => ShareDto)
  shares: ShareDto[];
}

@Controller('api')
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Get('sales')
  list(@CurrentUser() user: SessionUser) {
    return this.sales.list(user);
  }

  @Post('sales')
  create(@CurrentUser() user: SessionUser, @Body() body: SaleDto) {
    return this.sales.create(user, body);
  }

  @Patch('sales/:id/status')
  @HttpCode(204)
  async status(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: StatusDto) {
    await this.sales.setStatus(user, id, body.status, body.plate);
  }

  @Patch('sales/:id/price')
  @HttpCode(204)
  async price(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: PriceDto) {
    await this.sales.reprice(user, id, body.salePrice);
  }

  @Management()
  @Post('sales/:id/extend')
  @HttpCode(204)
  async extend(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    await this.sales.extend(user, id);
  }

  @Management()
  @Patch('sales/:id/approval')
  @HttpCode(204)
  async approval(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: ApprovalDto) {
    await this.sales.decide(user, id, body.approval);
  }

  @Management()
  @Delete('sales/:id')
  @HttpCode(204)
  async remove(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    await this.sales.remove(user, id);
  }

  @Get('provision')
  provision(@CurrentUser() user: SessionUser) {
    return this.sales.provision(user);
  }

  @Management()
  @Post('payouts')
  @HttpCode(204)
  async payout(@CurrentUser() user: SessionUser, @Body() body: PayoutDto) {
    await this.sales.payout(user, body.pool, body.shares);
  }
}
