import { Module } from '@nestjs/common';
import { ActivityModule } from '../activity/activity.module.js';
import { SettingsService } from '../settings.service.js';
import { PayoutsController } from './payouts.controller.js';
import { PayoutsService } from './payouts.service.js';

/** The weekly payout: Grundgehalt, Provision from the pool, Bonus. */
@Module({
  imports: [ActivityModule],
  controllers: [PayoutsController],
  providers: [PayoutsService, SettingsService],
})
export class PayoutsModule {}
