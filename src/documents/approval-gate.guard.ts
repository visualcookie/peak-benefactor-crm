import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { SessionUser } from '../auth/session-user.js';
import { DocumentsService } from './documents.service.js';

const ALLOWED_BEFORE_APPROVAL = 'allowedBeforeApproval';
/** Where @nestjs/authentication's @Public() records itself (a registered symbol: the package does not export it). */
const PUBLIC = Symbol.for('@nestjs/authentication:public');

/** A route a member may use while documents still wait for their approval (sign-in state, the documents). */
export const AllowedBeforeApproval = () => SetMetadata(ALLOWED_BEFORE_APPROVAL, true);

export const APPROVAL_REQUIRED = 'approval_required';
export const APPROVAL_REQUIRED_MESSAGE = 'Bitte stimme zuerst den offenen Dokumenten zu.';

/**
 * 403 `{ code: 'approval_required' }` on every route while the signed-in member has not approved the current
 * version of every document that requires it. Global, and registered in DocumentsModule, which AppModule imports
 * after AuthenticationModule: Nest runs global guards in module order, so the user is on the request here.
 * Public routes pass; any other route without a user fails (500), so a changed module order cannot open the gate.
 */
@Injectable()
export class ApprovalGateGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly documents: DocumentsService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const targets = [ctx.getHandler(), ctx.getClass()];
    // @Public() routes (sign-in, health) have no user.
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;
    const user: SessionUser | null | undefined = ctx.switchToHttp().getRequest().user;
    // Fails closed: without a user here, the authentication guard has not run yet (module order, see above).
    if (user === undefined) {
      throw new InternalServerErrorException('ApprovalGateGuard ran before the authentication guard.');
    }
    // null: an @Authenticate({ optional: true }) route without sign-in (none so far): nobody to gate.
    if (user === null) return true;
    const allowed = this.reflector.getAllAndOverride<boolean>(ALLOWED_BEFORE_APPROVAL, targets);
    if (allowed) return true;
    if (await this.documents.hasOpenApprovals(user.id)) {
      throw new ForbiddenException({ statusCode: 403, message: APPROVAL_REQUIRED_MESSAGE, code: APPROVAL_REQUIRED });
    }
    return true;
  }
}
