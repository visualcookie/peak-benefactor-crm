import { Module } from '@nestjs/common';
import { ActivityModule } from '../activity/activity.module.js';
import { SupportController } from './support.controller.js';
import { SupportService } from './support.service.js';

/** The support board: bug reports, change requests and ideas for the external IT firm. */
@Module({
  imports: [ActivityModule],
  controllers: [SupportController],
  providers: [SupportService],
})
export class SupportModule {}
