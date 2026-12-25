import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { IsEmail, IsString } from 'class-validator';
import type { Request, Response } from 'express';
import { AuthService, SESSION_MS, SessionUser } from './auth.service.js';
import { CurrentUser, Public, readCookie, SESSION_COOKIE } from './guard.js';

class LinkDto {
  @IsEmail() email: string;
}
class RedeemDto {
  @IsString() token: string;
}

@Controller('api/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('link')
  @HttpCode(204)
  async link(@Body() body: LinkDto) {
    await this.auth.requestLink(body.email);
  }

  @Public()
  @Post('redeem')
  @HttpCode(204)
  async redeem(@Body() body: RedeemDto, @Res({ passthrough: true }) res: Response) {
    const session = await this.auth.redeem(body.token);
    res.cookie(SESSION_COOKIE, session, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: SESSION_MS,
    });
  }

  @Get('me')
  me(@CurrentUser() user: SessionUser) {
    return user;
  }

  /** Public, so a stale cookie is cleared too. */
  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(readCookie(req.headers.cookie, SESSION_COOKIE));
    res.clearCookie(SESSION_COOKIE);
  }
}
