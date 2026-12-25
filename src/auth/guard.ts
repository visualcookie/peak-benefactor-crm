import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthService, SessionUser } from './auth.service.js';

export const Public = () => SetMetadata('public', true);
export const Management = () => SetMetadata('management', true);
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): SessionUser => ctx.switchToHttp().getRequest().user,
);

export const SESSION_COOKIE = 'session';

export function readCookie(header: string | undefined, name: string): string | undefined {
  return header
    ?.split(';')
    .map((p) => p.trim().split('='))
    .find(([k]) => k === name)?.[1];
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>('public', targets)) return true;

    const req = ctx.switchToHttp().getRequest();
    const user = await this.auth.userForSession(readCookie(req.headers.cookie, SESSION_COOKIE));
    if (!user) throw new UnauthorizedException();
    req.user = user;

    if (this.reflector.getAllAndOverride<boolean>('management', targets) && user.role !== 'management') {
      throw new ForbiddenException();
    }
    return true;
  }
}
