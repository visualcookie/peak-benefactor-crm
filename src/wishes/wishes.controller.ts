import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import type { SessionUser } from '../auth/session-user.js';
import { CurrentUser } from '@nestjs/authentication';
import { Management } from '../auth/management.js';
import {
  CONTACT_CHANNELS,
  CONTACT_OUTCOMES,
  WISH_STATUSES,
  type ContactChannel,
  type ContactOutcome,
  type WishStatus,
} from '../domain/rules.js';
import { MaxMoney } from '../validation.js';
import { WishesService } from './wishes.service.js';

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const given = (_: unknown, v: unknown) => v !== undefined;
/** null clears the field (or means none). */
const set = (_: unknown, v: unknown) => v !== undefined && v !== null;
const carIdOf = (c: unknown) => (c as WishCarDto | null)?.carId;

class WishCarDto {
  @IsInt() carId: number;
  @ValidateIf(set) @IsInt() @Min(0) @MaxMoney() budget?: number | null;
}

class NewWishDto {
  @ValidateIf(given) @IsInt() customerId?: number;
  @IsString() @IsNotEmpty() @MaxLength(100) customerName: string;
  @ValidateIf(given) @IsString() @MaxLength(30) phone?: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique(carIdOf)
  @ValidateNested({ each: true })
  @Type(() => WishCarDto)
  cars: WishCarDto[];
  @ValidateIf(given) @IsString() @MaxLength(500) note?: string;
}

class WishChangesDto {
  @ValidateIf(given)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique(carIdOf)
  @ValidateNested({ each: true })
  @Type(() => WishCarDto)
  cars?: WishCarDto[];
  @ValidateIf(given) @IsString() @MaxLength(500) note?: string;
}

class WishCarChangesDto {
  @ValidateIf(given) @IsIn(WISH_STATUSES) status?: WishStatus;
  @ValidateIf(set) @IsInt() @Min(0) @MaxMoney() budget?: number | null;
  @ValidateIf(set) @Matches(DAY) callbackOn?: string | null;
}

class NewContactDto {
  @IsIn(CONTACT_CHANNELS) channel: ContactChannel;
  @IsIn(CONTACT_OUTCOMES) outcome: ContactOutcome;
  @ValidateIf(set) @Matches(DAY) callbackOn?: string | null;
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

  @Patch(':id')
  @HttpCode(204)
  async update(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: WishChangesDto) {
    await this.wishes.update(user, id, body);
  }

  @Patch(':id/cars/:carId')
  @HttpCode(204)
  async updateCar(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('carId', ParseIntPipe) carId: number,
    @Body() body: WishCarChangesDto,
  ) {
    await this.wishes.updateCar(user, id, carId, body);
  }

  @Post(':id/cars/:carId/contacts')
  addContact(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('carId', ParseIntPipe) carId: number,
    @Body() body: NewContactDto,
  ) {
    return this.wishes.addContact(user, id, carId, body);
  }

  /** Everyone: takes a cancelled or sold car off the entry. */
  @Delete(':id/cars/:carId')
  removeCar(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('carId', ParseIntPipe) carId: number,
  ) {
    return this.wishes.removeCar(user, id, carId);
  }

  @Management()
  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    await this.wishes.remove(user, id);
  }
}
