import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ActivityModule } from '../activity/activity.module.js';
import { ApprovalGateGuard } from './approval-gate.guard.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';

/**
 * Documents (NDA, Code of Conduct, …) and their approvals. Import it after AuthenticationModule: its global
 * guard, the approval gate, needs the signed-in user (see ApprovalGateGuard).
 */
@Module({
  imports: [ActivityModule],
  controllers: [DocumentsController],
  providers: [DocumentsService, { provide: APP_GUARD, useClass: ApprovalGateGuard }],
})
export class DocumentsModule {}
