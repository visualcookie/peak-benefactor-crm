import { Body, Controller, Get, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { CurrentUser, MagicLinkError, MagicLinkService, Public, SignInService } from '@nestjs/authentication';
import { minutes, Throttle } from '@nestjs/throttler';
import { IsEmail, IsString } from 'class-validator';
import { AllowedBeforeApproval } from '../documents/approval-gate.guard.js';
import type { SessionUser } from './session-user.js';

class EmailDto {
  @IsEmail() email: string;
}
class TokenDto {
  @IsString() token: string;
}

export const NOT_THIS_BROWSER = 'Bitte öffne den Link im selben Browser, in dem du ihn angefordert hast.';
export const INVALID_LINK = 'Der Link ist ungültig oder abgelaufen. Bitte fordere einen neuen an.';

@Controller('api/auth')
export class AuthController {
  constructor(
    private readonly magicLinks: MagicLinkService,
    private readonly signIn: SignInService,
  ) {}

  /** Same answer for unknown or locked addresses. Per IP and per address and IP (see app.module.ts). */
  @Public()
  @Throttle({ default: { limit: 10, ttl: minutes(15) }, account: { limit: 3, ttl: minutes(15) } })
  @Post('magic-link')
  @HttpCode(202)
  async requestLink(@Body() body: EmailDto) {
    await this.magicLinks.create(body.email);
  }

  /** The login page POSTs the token from its URL after a click, so mail scanners cannot use it up. */
  @Public()
  @Post('magic-link/consume')
  @HttpCode(204)
  async consume(@Body() body: TokenDto) {
    let result: Awaited<ReturnType<MagicLinkService['consume']>>;
    try {
      result = await this.magicLinks.consume(body.token);
    } catch (e) {
      if (e instanceof MagicLinkError) throw new UnauthorizedException({ message: NOT_THIS_BROWSER, error: e.code });
      throw e;
    }
    if (!result) throw new UnauthorizedException(INVALID_LINK);
  }

  /** Also while documents wait for approval: the web needs the user to show the approval screen. */
  @AllowedBeforeApproval()
  @Get('me')
  me(@CurrentUser() user: SessionUser) {
    return user;
  }

  /** Public, so a stale cookie is cleared too (signOut() clears any session cookie it is sent). */
  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout() {
    await this.signIn.signOut();
  }
}
