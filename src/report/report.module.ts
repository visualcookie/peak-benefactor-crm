import { Module } from '@nestjs/common';
import { CatalogService } from '../catalog.service.js';
import { SettingsService } from '../settings.service.js';
import { ReportController } from './report.controller.js';
import { ReportService } from './report.service.js';

/** The Auswertung: the result per KW or month (management only). */
@Module({
  controllers: [ReportController],
  providers: [ReportService, CatalogService, SettingsService],
})
export class ReportModule {}
