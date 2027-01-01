import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { CatalogService } from '../catalog.service.js';
import { Database } from '../db/database.js';
import { expenses, payoutLines, payouts, sales, users } from '../db/schema.js';
import { buildReport, type Report, type ReportMember } from '../domain/report.js';
import { berlinDay } from '../domain/rules.js';
import { systemStart } from '../domain/system-start.js';
import { SettingsService } from '../settings.service.js';
import { isStandIn } from '../users/users.service.js';

/** The members whose Grundgehalt counts: neither the former sellers' stand-in nor the external IT firm earns one. */
export function reportMembers(people: (typeof users.$inferSelect)[]): ReportMember[] {
  return people
    .filter((p) => !p.itFirm && !(p.deletedAt === null && isStandIn(p.email)))
    .map((p) => ({
      rank: p.rank,
      employedFrom: p.employedFrom,
      employedUntil: p.employedUntil,
      deleted: Boolean(p.deletedAt),
    }));
}

@Injectable()
export class ReportService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly settings: SettingsService,
    private readonly catalog: CatalogService,
  ) {}

  async build(by: 'week' | 'month'): Promise<Report> {
    const [saleRows, payoutRows, lineRows, expenseRows, people, rates, provisionRates, free] = await Promise.all([
      this.db.select().from(sales),
      this.db.select().from(payouts),
      this.db.select().from(payoutLines),
      this.db.select().from(expenses),
      this.db.select().from(users),
      this.settings.salaryRates(),
      this.settings.provisionRates(),
      this.catalog.freeUnits(),
    ]);
    const names = new Map(people.map((p) => [p.id, p.name]));
    return buildReport(
      {
        sales: saleRows.map((s) => ({
          id: s.id,
          payoutId: s.payoutId,
          salePrice: s.salePrice,
          costPrice: s.costPrice,
          status: s.status,
          approval: s.approval,
          paidAt: s.paidAt,
          createdAt: s.createdAt,
          seller: s.sellerName || names.get(s.sellerId) || '?',
        })),
        payouts: payoutRows.map((p) => ({
          id: p.id,
          weekStart: p.weekStart,
          lines: lineRows
            .filter((l) => l.payoutId === p.id)
            .map((l) => ({ kind: l.kind, weekStart: l.weekStart, amount: l.amount, userId: l.userId })),
        })),
        expenses: expenseRows.map((e) => ({ day: e.day, category: e.category, amount: e.amount, status: e.status })),
        members: reportMembers(people),
        rates,
        provisionRates,
        from: systemStart(),
        freeUnits: free.map((u) => ({ costPrice: u.costPrice })),
      },
      by,
      berlinDay(),
    );
  }
}
