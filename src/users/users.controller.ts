import { CurrentUser } from '@nestjs/authentication';
import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { Management } from '../auth/management.js';
import type { SessionUser } from '../auth/session-user.js';
import { RANKS, type Rank } from '../domain/rules.js';
import { type Role, UsersService } from './users.service.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const given = (_: unknown, v: unknown) => v !== undefined;

class UserDto {
  @IsEmail() email: string;
  @IsString() @IsNotEmpty() name: string;
  @IsIn(['sales', 'management']) role: Role;
}

/** Management's changes to a member; every field is optional. */
class UserChangesDto {
  @ValidateIf(given) @IsBoolean() active?: boolean;
  @ValidateIf(given) @IsString() @MaxLength(200) name?: string;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @ValidateIf(given)
  @IsEmail()
  @MaxLength(200)
  email?: string;
  @ValidateIf(given) @IsIn(['sales', 'management']) role?: Role;
  @ValidateIf(given) @IsString() @MaxLength(30) phone?: string;
  @ValidateIf(given) @IsString() @MaxLength(30) iban?: string;
  @ValidateIf(given) @IsIn(RANKS) rank?: Rank;
  /** An account of the external IT firm (support board voice; not staff). */
  @ValidateIf(given) @IsBoolean() itFirm?: boolean;
  /** YYYY-MM-DD, or null to clear; real days are checked by the service. */
  @IsOptional() @Matches(DAY, { message: 'Bitte ein gültiges Datum angeben.' }) employedFrom?: string | null;
  @IsOptional() @Matches(DAY, { message: 'Bitte ein gültiges Datum angeben.' }) employedUntil?: string | null;
}

/** What a member may change on their own profile. Other fields are stripped by the whitelist. */
class ProfileDto {
  @ValidateIf(given) @IsString() @MaxLength(30) phone?: string;
  @ValidateIf(given) @IsString() @MaxLength(30) iban?: string;
}

@Controller('api')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('users')
  list(@CurrentUser() me: SessionUser) {
    return this.users.list(me);
  }

  @Management()
  @Post('users')
  @HttpCode(204)
  async invite(@CurrentUser() me: SessionUser, @Body() body: UserDto) {
    await this.users.invite(me, body);
  }

  @Management()
  @Patch('users/:id')
  @HttpCode(204)
  async update(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: UserChangesDto) {
    await this.users.update(me, id, body);
  }

  /** Only a locked member; their sales stay (see UsersService.remove). */
  @Management()
  @Delete('users/:id')
  @HttpCode(204)
  async remove(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number) {
    await this.users.remove(me, id);
  }

  @Get('profile')
  ownProfile(@CurrentUser() me: SessionUser) {
    return this.users.ownProfile(me);
  }

  @Patch('profile')
  @HttpCode(204)
  async updateOwn(@CurrentUser() me: SessionUser, @Body() body: ProfileDto) {
    await this.users.updateOwn(me, body);
  }

  @Get('users/:id/profile')
  profile(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.users.profile(me, id);
  }

  @Get('users/:id/activities')
  activities(
    @CurrentUser() me: SessionUser,
    @Param('id', ParseIntPipe) id: number,
    @Query('before') before?: string,
    @Query('area') area?: string,
  ) {
    return this.users.activities(me, id, before, area);
  }
}
