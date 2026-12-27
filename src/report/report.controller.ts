import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { Management } from '../auth/management.js';
import { ReportService } from './report.service.js';

@Controller('api/report')
export class ReportController {
  constructor(private readonly report: ReportService) {}

  /** `by=week` (default) or `by=month`. */
  @Management()
  @Get()
  get(@Query('by') by: string = 'week') {
    if (by !== 'week' && by !== 'month') throw new BadRequestException('by: week oder month.');
    return this.report.build(by);
  }
}
