import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { IsInt, IsNotEmpty, IsString, MaxLength, ValidateIf } from 'class-validator';
import type { SessionUser } from '../auth/session-user.js';
import { CurrentUser } from '@nestjs/authentication';
import { Management } from '../auth/management.js';
import { SalesService } from '../sales.service.js';
import { WishesService } from '../wishes/wishes.service.js';
import { CustomersService } from './customers.service.js';

const given = (_: unknown, v: unknown) => v !== undefined;
class CustomerDto {
  @ValidateIf(given) @IsString() @IsNotEmpty() @MaxLength(100) name?: string;
  @ValidateIf(given) @IsString() @MaxLength(30) phone?: string;
  @ValidateIf(given) @IsString() @MaxLength(500) note?: string;
}

class MergeDto {
  @IsInt() intoId: number;
}

/** Customers for everyone: salesmen see the same as management, to judge a loyal customer. */
@Controller('api/customers')
export class CustomersController {
  constructor(
    private readonly customers: CustomersService,
    private readonly sales: SalesService,
    private readonly wishes: WishesService,
  ) {}

  @Get()
  list() {
    return this.customers.list();
  }

  @Get(':id')
  async get(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    const customer = await this.customers.get(id);
    return {
      ...customer,
      sales: await this.sales.list(user, { customerId: id }),
      wish: await this.wishes.forCustomer(id),
    };
  }

  /** Management only: it cannot be undone (the sales stay). */
  @Management()
  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    await this.customers.remove(user.id, id);
  }

  /** Management only: merges this client into `intoId` and deletes it. */
  @Management()
  @Post(':id/merge')
  @HttpCode(204)
  async merge(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: MergeDto) {
    await this.customers.merge(user.id, id, body.intoId);
  }

  @Patch(':id')
  @HttpCode(204)
  async update(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: CustomerDto) {
    await this.customers.update(user.id, id, body);
  }
}
