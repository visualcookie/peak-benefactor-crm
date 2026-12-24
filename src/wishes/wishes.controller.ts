import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsIn, IsInt, IsNotEmpty, IsString, Matches, MaxLength, Min, ValidateIf,
} from 'class-validator';
import { SessionUser } from '../auth/auth.service.js';
import { CurrentUser, Management } from '../auth/guard.js';
import { WISH_STATUSES, type WishStatus } from '../domain/rules.js';
import { WishesService } from './wishes.service.js';

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const given = (_: unknown, v: unknown) => v !== undefined;
/** On PATCH null clears the field. */
const set = (_: unknown, v: unknown) => v !== undefined && v !== null;

class NewWishDto {
  @ValidateIf(given) @IsInt() customerId?: number;
  @IsString() @IsNotEmpty() @MaxLength(100) customerName: string;
  @ValidateIf(given) @IsString() @MaxLength(30) phone?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(3) @ArrayUnique() @IsInt({ each: true }) carIds: number[];
  @ValidateIf(given) @IsInt() @Min(0) budget?: number;
  @ValidateIf(given) @Matches(DAY) callbackOn?: string;
  @ValidateIf(given) @IsString() @MaxLength(500) note?: string;
}

class WishChangesDto {
  @ValidateIf(given) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(3) @ArrayUnique() @IsInt({ each: true }) carIds?: number[];
  @ValidateIf(set) @IsInt() @Min(0) budget?: number | null;
  @ValidateIf(given) @IsIn(WISH_STATUSES) status?: WishStatus;
  @ValidateIf(set) @Matches(DAY) callbackOn?: string | null;
  @ValidateIf(given) @IsString() @MaxLength(500) note?: string;
}

/** The Merkliste for everyone; only deleting an entry is management. */
@Controller('api/merkliste')
export class WishesController {
  constructor(private readonly wishes: WishesService) {}

  @Get()
  list() {
    return this.wishes.list();
  }

  @Post()
  create(@CurrentUser() user: SessionUser, @Body() body: NewWishDto) {
    return this.wishes.create(user, body);
  }

  @Patch(':id') @HttpCode(204)
  async update(@Param('id', ParseIntPipe) id: number, @Body() body: WishChangesDto) {
    await this.wishes.update(id, body);
  }

  @Management() @Delete(':id') @HttpCode(204)
  async remove(@Param('id', ParseIntPipe) id: number) {
    await this.wishes.remove(id);
  }
}
