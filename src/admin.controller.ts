import { CurrentUser } from '@nestjs/authentication';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { and, eq, notExists } from 'drizzle-orm';
import { ActivityService } from './activity/activity.service.js';
import { Management } from './auth/management.js';
import type { SessionUser } from './auth/session-user.js';
import { CatalogService, listed, sellableBySalesman, unsoldUnit } from './catalog.service.js';
import { Database } from './db/database.js';
import { isUniqueViolation } from './db/errors.js';
import { cars, sales, showroomUnits, weeklyCars } from './db/schema.js';
import { isoWeek } from './domain/report.js';
import {
  type Category,
  DEFAULT_PROVISION_RATE,
  moneyText,
  orderOnly,
  percentText,
  RANK_LABEL,
  RANKS,
  type Rank,
  SALE_TO,
  type SaleTo,
  TUNING_LABEL,
  TUNINGS,
  type Tuning,
  unitOnly,
  VAN_NO_UNIT,
  WEEKLY_QUOTA,
  weekStart,
} from './domain/rules.js';
import { SalesService } from './sales.service.js';
import { PROVISION_RATE_MAX, SALARY_MAX, SettingsService } from './settings.service.js';
import { MaxMoney } from './validation.js';

const given = (_: unknown, v: unknown) => v !== undefined;

/** The categories a car can be given; `none` is only for old placeholder cars from the import. */
const CAR_CATEGORIES: Exclude<Category, 'none'>[] = ['core', 'upscale', 'top', 'special', 'exchange'];

class CarDto {
  @IsString() @IsNotEmpty() name: string;
  @IsString() maker: string;
  @IsString() klass: string;
  /** `none` stays in the database for removed placeholder cars, but is no longer a choice. */
  @IsIn(CAR_CATEGORIES, { message: 'Bitte eine Kategorie wählen.' }) category: Exclude<Category, 'none'>;
  @IsInt() @Min(0) @MaxMoney() costPrice: number;
  /** Tenths of a percent: 22.5 % = 225. */
  @IsInt() @Min(0) @Max(10_000) margin: number;
  @ValidateIf((_, v) => v !== undefined && v !== null) @IsInt() @Min(0) @MaxMoney() businessPrice?: number | null;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  /** The name to spawn the car with in the game. */
  @ValidateIf((_, v) => v !== undefined) @IsString() @MaxLength(50) spawnName?: string;
  /** A Benefactor van (own display group for sellers); false when not sent. */
  @ValidateIf((_, v) => v !== undefined) @IsBoolean() van?: boolean;
  /** Verkauf an: Privat + Gewerbe ('all') or Nur Gewerbe ('business'); kept when not sent. */
  @ValidateIf((_, v) => v !== undefined) @IsIn(SALE_TO) saleTo?: SaleTo;
  /** Vans: can be ordered "mit Panel" (a panel sale is Nur Gewerbe); kept when not sent, false for a non-van. */
  @ValidateIf((_, v) => v !== undefined) @IsBoolean() panelOption?: boolean;
}
/** Only the margin, for editing it in the car list. */
class MarginDto {
  /** Tenths of a percent, like CarDto.margin. */
  @IsInt() @Min(0) @Max(10_000) margin: number;
}
class SettingsDto {
  @ValidateIf(given) @IsInt() @Min(0) @Max(10_000) catalogMarkup?: number;
  /** The weekly Grundgehalt per rank (a rank left out keeps its rate); checked in the handler. */
  @ValidateIf(given) @IsObject() salaryRates?: Record<string, unknown>;
  /** Provision rate in tenths of a percent; always for the running KW (and the later ones), never a past one. */
  @ValidateIf(given) @IsInt() @Min(0) @Max(PROVISION_RATE_MAX) provisionRate?: number;
}

type CarKind = { category: Category; van: boolean };
/**
 * Sondermodell and Börse are chosen when a car is created: an existing (or restored) car never becomes one, neither
 * by its category nor by unticking "Van" on a Sondermodell van.
 */
const becomesUnitOnly = (old: CarKind, next: CarKind) =>
  (next.category !== old.category && (next.category === 'special' || next.category === 'exchange')) ||
  (unitOnly(next.category, next.van) && !unitOnly(old.category, old.van));

/** Drizzle wraps the driver error; the SQLite code sits somewhere in the cause chain. */
const carValues = (body: CarDto) => {
  if (body.category === 'exchange' && body.saleTo === 'business') {
    throw new BadRequestException('Börsenfahrzeuge haben keinen Gewerbepreis: „Nur Gewerbe“ geht nicht.');
  }
  return {
    name: body.name.trim(),
    maker: body.maker,
    klass: body.klass,
    category: body.category,
    costPrice: body.costPrice,
    margin: body.margin,
    businessPrice: body.businessPrice ?? null,
    note: body.note ?? '',
    // Kept when not sent (a new car gets the column default, false).
    ...(body.van !== undefined && { van: body.van }),
    // Only a van comes "mit Panel".
    ...(body.panelOption !== undefined && { panelOption: body.panelOption }),
    ...((body.van === false || body.category === 'exchange') && { panelOption: false }),
    // A Börse car has no Gewerbepreis, so it is always Privat + Gewerbe ('business' is refused above).
    ...(body.category === 'exchange'
      ? { saleTo: 'all' as const }
      : body.saleTo !== undefined && { saleTo: body.saleTo }),
    ...(body.spawnName !== undefined && { spawnName: body.spawnName.trim() }),
  };
};
class WeeklyDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000, { message: 'Das Kontingent ist zu hoch (höchstens 1.000).' })
  quota?: number;
}
class UnitDto {
  @IsInt() carId: number;
  @IsInt() @Min(0) @MaxMoney() costPrice: number;
  @IsString() plate: string;
  @IsIn(TUNINGS) tuning: Tuning;
  /** Tenths of a percent; the unit's own margin, required for Börse cars. */
  @ValidateIf((_, v) => v !== undefined && v !== null) @IsInt() @Min(0) @Max(10_000) margin?: number | null;
  @ValidateIf((_, v) => v !== undefined) @IsBoolean() usedPurchase?: boolean;
  /** Kept by management, not to be sold. */
  @ValidateIf((_, v) => v !== undefined) @IsBoolean() notForSale?: boolean;
}
/** Changes to a free showroom unit; only the fields sent change. */
class UnitEditDto {
  @ValidateIf((_, v) => v !== undefined) @IsString() plate?: string;
  @ValidateIf((_, v) => v !== undefined) @IsIn(TUNINGS) tuning?: Tuning;
  @ValidateIf((_, v) => v !== undefined) @IsInt() @Min(0) @MaxMoney() costPrice?: number;
  /** Tenths of a percent; Börse units only, where it cannot be null. */
  @ValidateIf((_, v) => v !== undefined && v !== null) @IsInt() @Min(0) @Max(10_000) margin?: number | null;
  @ValidateIf((_, v) => v !== undefined) @IsBoolean() usedPurchase?: boolean;
  /** Kept by management, not to be sold. */
  @ValidateIf((_, v) => v !== undefined) @IsBoolean() notForSale?: boolean;
}

/** The Kennzeichen as stored: trimmed, upper case, 1 to 12 characters. */
function unitPlate(plate: string): string {
  const value = plate.trim().toUpperCase();
  if (value.length < 1 || value.length > 12)
    throw new BadRequestException('Bitte ein Kennzeichen mit 1 bis 12 Zeichen angeben.');
  return value;
}

@Controller('api')
export class AdminController {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly catalog: CatalogService,
    private readonly settings: SettingsService,
    private readonly sales: SalesService,
    private readonly activity: ActivityService,
  ) {}

  /**
   * The cars in the list with this week's state. Salesmen see EK like management (they must not tell
   * customers), but only cars they can sell, unless `all=1` asks for the whole list (the Fahrzeuge page).
   */
  @Get('catalog')
  async list(@CurrentUser() user: SessionUser, @Query('all') all?: string) {
    const entries = await this.catalog.entries();
    return user.role === 'management' || all === '1' ? entries : entries.filter(sellableBySalesman);
  }

  /** All Börse cars with their free units, for everyone: salesmen see what is available even without a unit. */
  @Get('boerse')
  async exchange() {
    return (await this.catalog.entries()).filter((c) => c.category === 'exchange');
  }

  /** A new car. A removed car with the same name is restored with the new values (its sales stay with it). */
  @Management()
  @Post('cars')
  async addCar(@CurrentUser() user: SessionUser, @Body() body: CarDto) {
    const values = carValues(body);
    const log = (id: number) =>
      this.activity.log(this.db, user.id, 'car.create', `Fahrzeug ${values.name} angelegt`, `/fahrzeuge/${id}`);
    const [existing] = await this.db
      .select({ id: cars.id, removedAt: cars.removedAt, category: cars.category, van: cars.van })
      .from(cars)
      .where(eq(cars.name, values.name));
    if (existing && existing.removedAt === null) throw new ConflictException('Fahrzeug existiert schon.');
    if (existing) {
      // The restored car keeps its sales: it does not come back as a Sondermodell or Börse car it was not before.
      const van = values.van ?? existing.van;
      if (becomesUnitOnly(existing, { category: values.category, van })) {
        throw new ConflictException(
          'Ein gelöschtes Fahrzeug kann nicht als Sondermodell oder Börsenfahrzeug zurückkommen. Bitte einen neuen Namen wählen.',
        );
      }
      // Like editCar: vans are never a showroom unit, also not one left over from an old sale.
      if (
        orderOnly(values.category, van) &&
        !orderOnly(existing.category, existing.van) &&
        (await unsoldUnit(this.db, existing.id))
      ) {
        throw new ConflictException('Das Fahrzeug hat noch Aussteller. Vans werden nur bestellt.');
      }
      await this.db
        .update(cars)
        .set({ ...values, removedAt: null })
        .where(eq(cars.id, existing.id));
      await log(existing.id);
      return { id: existing.id, restored: true };
    }
    const [row] = await this.db.insert(cars).values(values).onConflictDoNothing().returning({ id: cars.id });
    if (!row) throw new ConflictException('Fahrzeug existiert schon.');
    await log(row.id);
    return { id: row.id, restored: false };
  }

  @Management()
  @Put('cars/:id')
  @HttpCode(204)
  async editCar(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: CarDto) {
    const values = carValues(body);
    const [old] = await this.db
      .select({ category: cars.category, van: cars.van })
      .from(cars)
      .where(and(eq(cars.id, id), listed));
    if (!old) throw new NotFoundException('Fahrzeug nicht gefunden.');
    const van = values.van ?? old.van;
    // Vans are never a showroom unit: not while the car still has one that is not sold.
    if (orderOnly(values.category, van) && !orderOnly(old.category, old.van) && (await unsoldUnit(this.db, id))) {
      throw new ConflictException('Das Fahrzeug hat noch Aussteller. Vans werden nur bestellt.');
    }
    if (becomesUnitOnly(old, { category: values.category, van })) {
      throw new ConflictException(
        'Ein Fahrzeug kann nicht nachträglich zum Sondermodell oder Börsenfahrzeug werden. Bitte als neues Fahrzeug mit eigenem Namen anlegen.',
      );
    }
    let row: { id: number; name: string } | undefined;
    try {
      [row] = await this.db
        .update(cars)
        .set(values)
        .where(and(eq(cars.id, id), listed))
        .returning({ id: cars.id, name: cars.name });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      const [other] = await this.db
        .select({ removedAt: cars.removedAt })
        .from(cars)
        .where(eq(cars.name, body.name.trim()));
      throw new ConflictException(
        other?.removedAt
          ? 'Ein entferntes Fahrzeug heißt so. Lege es als neues Fahrzeug an, um es wiederherzustellen.'
          : 'Ein Fahrzeug mit diesem Namen gibt es schon.',
      );
    }
    if (!row) throw new NotFoundException('Fahrzeug nicht gefunden.');
    await this.activity.log(this.db, user.id, 'car.update', `Fahrzeug ${row.name} bearbeitet`, `/fahrzeuge/${id}`);
  }

  /** Changes only the margin (from the car list); the prices follow from it. */
  @Management()
  @Patch('cars/:id')
  @HttpCode(204)
  async setMargin(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: MarginDto) {
    const [row] = await this.db
      .update(cars)
      .set({ margin: body.margin })
      .where(and(eq(cars.id, id), listed))
      .returning({ id: cars.id, name: cars.name });
    if (!row) throw new NotFoundException('Fahrzeug nicht gefunden.');
    await this.activity.log(
      this.db,
      user.id,
      'car.update',
      `Fahrzeug ${row.name} bearbeitet: Marge ${percentText(body.margin)}`,
      `/fahrzeuge/${id}`,
    );
  }

  /** Removes a car from the list; its sales keep it. See SalesService.removeCar. */
  @Management()
  @Delete('cars/:id')
  @HttpCode(204)
  async removeCar(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    await this.sales.removeCar(user, id);
  }

  @Management()
  @Get('settings')
  async getSettings() {
    return {
      catalogMarkup: await this.settings.catalogMarkup(),
      salaryRates: await this.settings.salaryRates(),
      provisionRate: await this.provisionRateNow(),
    };
  }

  /** The rate of the running KW and the Monday of the change it comes from (null: the default, never changed). */
  private async provisionRateNow() {
    const week = weekStart();
    const change = (await this.settings.provisionRates()).filter((r) => r.weekStart <= week).at(-1);
    return { rate: change?.rate ?? DEFAULT_PROVISION_RATE, from: change?.weekStart ?? null };
  }

  @Management()
  @Put('settings')
  @HttpCode(204)
  async putSettings(@CurrentUser() user: SessionUser, @Body() body: SettingsDto) {
    const rates = Object.entries(body.salaryRates ?? {});
    for (const [rank, value] of rates) {
      if (!(RANKS as readonly string[]).includes(rank)) throw new BadRequestException(`Unbekannter Rang: ${rank}.`);
      if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > SALARY_MAX) {
        throw new BadRequestException(`Gehalt für ${RANK_LABEL[rank as Rank]}: ganze Zahl von 0 bis 1.000.000.`);
      }
    }
    if (body.catalogMarkup === undefined && !rates.length && body.provisionRate === undefined)
      throw new BadRequestException('Keine Einstellung angegeben.');
    await this.db.transaction(async (tx) => {
      if (body.catalogMarkup !== undefined) await this.settings.setCatalogMarkup(body.catalogMarkup, tx);
      for (const [rank, value] of rates) await this.settings.setSalaryRate(rank as Rank, value as number, tx);
      // One log line per save; a Provision rate change names the rate and the KW it holds from.
      const texts = body.catalogMarkup !== undefined || rates.length ? ['Einstellungen geändert'] : [];
      if (body.provisionRate !== undefined) {
        const week = weekStart();
        await this.settings.setProvisionRate(week, body.provisionRate, tx);
        texts.push(`Provisionssatz ${percentText(body.provisionRate)} ab ${isoWeek(week).label}`);
      }
      await this.activity.log(tx, user.id, 'settings', texts.join(', '));
    });
  }

  /** Adds a car to this week's catalogue, or changes its quota. The restock price follows from the category. */
  @Management()
  @Put('weekly/:carId')
  @HttpCode(204)
  async setWeekly(
    @CurrentUser() user: SessionUser,
    @Param('carId', ParseIntPipe) carId: number,
    @Body() body: WeeklyDto,
  ) {
    const [car] = await this.db
      .select()
      .from(cars)
      .where(and(eq(cars.id, carId), listed));
    if (!car) throw new BadRequestException('Fahrzeug nicht gefunden.');
    if (car.category === 'exchange') throw new BadRequestException('Börsenfahrzeuge kommen nicht ins Wochensortiment.');
    // Sondermodelle are never ordered: in the week only while one of them is here.
    if (unitOnly(car.category, car.van) && !(await this.catalog.freeUnits()).some((u) => u.carId === carId)) {
      throw new BadRequestException('Kein freies Fahrzeug vorhanden.');
    }
    const values = { quota: body.quota ?? WEEKLY_QUOTA[car.category] };
    await this.db
      .insert(weeklyCars)
      .values({ weekStart: weekStart(), carId, ...values })
      .onConflictDoUpdate({ target: [weeklyCars.weekStart, weeklyCars.carId], set: values });
    await this.activity.log(
      this.db,
      user.id,
      'week.set',
      `Wochensortiment: ${car.name}, Kontingent ${values.quota}`,
      '/wochensortiment',
    );
  }

  @Management()
  @Delete('weekly/:carId')
  @HttpCode(204)
  async removeWeekly(@CurrentUser() user: SessionUser, @Param('carId', ParseIntPipe) carId: number) {
    const [row] = await this.db
      .delete(weeklyCars)
      .where(and(eq(weeklyCars.weekStart, weekStart()), eq(weeklyCars.carId, carId)))
      .returning({ carId: weeklyCars.carId });
    // Nothing to take out: nothing happened, nothing to log.
    if (!row) return;
    const [car] = await this.db.select({ name: cars.name }).from(cars).where(eq(cars.id, carId));
    await this.activity.log(
      this.db,
      user.id,
      'week.remove',
      `Wochensortiment: ${car?.name ?? '?'} entfernt`,
      '/wochensortiment',
    );
  }

  @Management()
  @Post('showroom')
  @HttpCode(204)
  async addUnit(@CurrentUser() user: SessionUser, @Body() body: UnitDto) {
    const [car] = await this.db
      .select({ id: cars.id, name: cars.name, category: cars.category, van: cars.van })
      .from(cars)
      .where(and(eq(cars.id, body.carId), listed));
    if (!car) throw new BadRequestException('Fahrzeug nicht gefunden.');
    // Vans are only ever ordered.
    if (orderOnly(car.category, car.van)) throw new BadRequestException(VAN_NO_UNIT);
    const plate = unitPlate(body.plate);
    const exchange = car.category === 'exchange';
    if (exchange && body.margin == null) throw new BadRequestException('Bitte eine Marge angeben.');
    await this.db.insert(showroomUnits).values({
      carId: body.carId,
      costPrice: body.costPrice,
      plate,
      tuning: body.tuning,
      margin: exchange ? body.margin : null,
      usedPurchase: body.usedPurchase ?? false,
      notForSale: body.notForSale ?? false,
      boughtAt: new Date().toISOString(),
    });
    const tag = body.usedPurchase ? ' (Ankauf)' : exchange ? ' (Ersteigert)' : '';
    const kept = body.notForSale ? ', nicht zum Verkauf' : '';
    await this.activity.log(this.db, user.id, 'unit.add', `Aussteller ${car.name} ${plate}${tag}${kept}`, '/fahrzeuge');
  }

  /**
   * Edits a free showroom unit (Kennzeichen, Tuningstand, EK, Börse margin, Ankauf, not for sale), with the rules of
   * addUnit. A unit a sale refers to (also a rejected one) keeps what the sale was made with.
   */
  @Management()
  @Patch('showroom/:id')
  @HttpCode(204)
  async editUnit(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: UnitEditDto) {
    const [unit] = await this.db
      .select({ unit: showroomUnits, category: cars.category })
      .from(showroomUnits)
      .innerJoin(cars, eq(cars.id, showroomUnits.carId))
      .where(eq(showroomUnits.id, id));
    if (!unit) throw new NotFoundException('Aussteller nicht gefunden.');
    const [used] = await this.db.select({ id: sales.id }).from(sales).where(eq(sales.showroomUnitId, id)).limit(1);
    if (used) throw new ConflictException('Aussteller gehört zu einem Verkauf.');

    const old = unit.unit;
    const exchange = unit.category === 'exchange';
    if (exchange && body.margin === null) throw new BadRequestException('Bitte eine Marge angeben.');
    const plate = body.plate === undefined ? old.plate : unitPlate(body.plate);
    const next = {
      plate,
      tuning: body.tuning ?? old.tuning,
      costPrice: body.costPrice ?? old.costPrice,
      // Other units sell from the model's margin; theirs stays null.
      margin: exchange ? (body.margin ?? old.margin) : null,
      usedPurchase: body.usedPurchase ?? old.usedPurchase,
      notForSale: body.notForSale ?? old.notForSale,
    };
    const changes = [
      next.plate !== old.plate && `Kennzeichen ${next.plate}`,
      next.tuning !== old.tuning && TUNING_LABEL[next.tuning],
      next.costPrice !== old.costPrice && `EK ${moneyText(next.costPrice)}`,
      next.margin !== old.margin && next.margin !== null && `Marge ${percentText(next.margin)}`,
      next.usedPurchase !== old.usedPurchase && (next.usedPurchase ? 'Ankauf' : 'kein Ankauf'),
      next.notForSale !== old.notForSale && (next.notForSale ? 'nicht zum Verkauf' : 'zum Verkauf'),
    ].filter((c): c is string => typeof c === 'string');
    // Nothing changed: nothing to save or log.
    if (changes.length === 0) return;
    // Checked again in the write: a sale may have taken the unit in between.
    const [saved] = await this.db
      .update(showroomUnits)
      .set(next)
      .where(and(eq(showroomUnits.id, id), notExists(this.db.select().from(sales).where(eq(sales.showroomUnitId, id)))))
      .returning({ id: showroomUnits.id });
    if (!saved) throw new ConflictException('Aussteller gehört zu einem Verkauf.');
    await this.activity.log(
      this.db,
      user.id,
      'unit.update',
      `Aussteller ${old.plate || `#${id}`} bearbeitet: ${changes.join(', ')}`,
      '/fahrzeuge',
    );
  }

  /** Removes a showroom unit that no sale refers to (also not a rejected one: the sale keeps its history). */
  @Management()
  @Delete('showroom/:id')
  @HttpCode(204)
  async removeUnit(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    const [unit] = await this.db
      .select({ id: showroomUnits.id, plate: showroomUnits.plate })
      .from(showroomUnits)
      .where(eq(showroomUnits.id, id));
    if (!unit) throw new NotFoundException('Aussteller nicht gefunden.');
    // Checked in the delete itself: no sale may refer to the unit.
    const [removed] = await this.db
      .delete(showroomUnits)
      .where(and(eq(showroomUnits.id, id), notExists(this.db.select().from(sales).where(eq(sales.showroomUnitId, id)))))
      .returning({ id: showroomUnits.id });
    if (!removed) throw new ConflictException('Aussteller gehört zu einem Verkauf.');
    await this.activity.log(
      this.db,
      user.id,
      'unit.remove',
      `Aussteller ${unit.plate || `#${id}`} entfernt`,
      '/fahrzeuge',
    );
  }
}
