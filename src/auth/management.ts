import {
  applyDecorators,
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { SessionUser } from './session-user.js';

/**
 * 403 unless the signed-in user is management. A route guard, so it runs after the global authentication guard,
 * which has put the user (loaded fresh from the users table) on the request.
 */
@Injectable()
export class ManagementGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const user: SessionUser | null | undefined = ctx.switchToHttp().getRequest().user;
    if (!user) throw new UnauthorizedException();
    if (user.role !== 'management') throw new ForbiddenException();
    return true;
  }
}

/** Management-only route or controller. */
export const Management = () => applyDecorators(UseGuards(ManagementGuard));
