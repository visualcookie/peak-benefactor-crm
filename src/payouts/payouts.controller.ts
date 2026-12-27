import { CurrentUser } from '@nestjs/authentication';
import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Management } from '../auth/management.js';
import type { SessionUser } from '../auth/session-user.js';
import { PAYOUT_LINE_KINDS, type PayoutLineKind } from '../domain/rules.js';
import { MaxMoney } from '../validation.js';
import { PayoutsService } from './payouts.service.js';

class PayoutLineDto {
  @IsInt() userId: number;
  @IsIn(PAYOUT_LINE_KINDS) kind: PayoutLineKind;
  /** The KW a Grundgehalt line pays for. */
  @IsOptional() @IsString() weekStart?: string;
  @IsInt() @Min(0) @MaxMoney() amount: number;
  @IsOptional() @IsString() @MaxLength(200) note?: string;
}

class PayoutDto {
  @IsString() weekStart: string;
  @IsBoolean() payPool: boolean;
  /** The pool the client saw; only checked (and stored) when the pool is paid out. */
  @IsInt() @Min(0) @MaxMoney() pool: number;
  @IsArray()
  @ArrayMinSize(1, { message: 'Bitte mindestens eine Zeile angeben.' })
  @ValidateNested({ each: true })
  @Type(() => PayoutLineDto)
  lines: PayoutLineDto[];
}

@Controller('api')
export class PayoutsController {
  constructor(private readonly payouts: PayoutsService) {}

  /** Everyone: the pool and their share. Management: also the sellers, members with Grundgehalt due up to `week`, history. */
  @Get('provision')
  provision(@CurrentUser() user: SessionUser, @Query('week') week?: string) {
    return this.payouts.provision(user, week);
  }

  @Management()
  @Post('payouts')
  create(@CurrentUser() user: SessionUser, @Body() body: PayoutDto) {
    return this.payouts.payout(user, body);
  }
}
