import { Module } from '@nestjs/common';
import { InstallCodeGuard } from './install-code.guard.js';
import { InstallController } from './install.controller.js';
import { InstallImport } from './install-import.service.js';
import { InstallState } from './install-state.service.js';

/** First-start setup: the install state (also read by the gate in configureApp) and the /api/install routes. */
@Module({
  controllers: [InstallController],
  providers: [InstallState, InstallCodeGuard, InstallImport],
  exports: [InstallState],
})
export class InstallModule {}
