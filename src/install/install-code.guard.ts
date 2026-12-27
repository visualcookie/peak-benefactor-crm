import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Request } from 'express';
import { InstallState } from './install-state.service.js';

/** The install routes: gone (404) once set up, and until then only with the code in `x-install-code`. */
@Injectable()
export class InstallCodeGuard implements CanActivate {
  constructor(private readonly state: InstallState) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (this.state.done) throw new NotFoundException();
    const header = ctx.switchToHttp().getRequest<Request>().headers['x-install-code'];
    if (!this.state.matches(typeof header === 'string' ? header : undefined)) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'install_code_invalid',
        message: 'Der Einrichtungscode stimmt nicht.',
      });
    }
    return true;
  }
}
