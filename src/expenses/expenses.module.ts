import { Module } from '@nestjs/common';
import { ActivityModule } from '../activity/activity.module.js';
import { ExpensesController } from './expenses.controller.js';
import { ExpensesService } from './expenses.service.js';

/** Spesen (running costs) and their reimbursement. */
@Module({
  imports: [ActivityModule],
  controllers: [ExpensesController],
  providers: [ExpensesService],
})
export class ExpensesModule {}
