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
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { and, eq } from 'drizzle-orm';
import { ActivityService } from './activity/activity.service.js';
import { SessionUser } from './auth/auth.service.js';
import { CurrentUser, Management } from './auth/guard.js';
import { isUniqueViolation } from './db/errors.js';
import { CatalogService, listed, sellableBySalesman } from './catalog.service.js';
import { Database } from './db/database.js';
import { cars, sales, showroomUnits, weeklyCars } from './db/schema.js';
import { percentText, TUNINGS, unitOnly, WEEKLY_QUOTA, weekStart, type Tuning } from './domain/rules.js';
import { SalesService } from './sales.service.js';
import { SettingsService } from './settings.service.js';

class CarDto {
  @IsString() @IsNotEmpty() name: string;
  @IsString() maker: string;
  @IsString() klass: string;
  @IsIn(['core', 'upscale', 'top', 'none', 'special', 'exchange']) category:
    | 'core'
    | 'upscale'
    | 'top'
    | 'none'
    | 'special'
    | 'exchange';
  @IsInt() @Min(0) costPrice: number;
  /** Tenths of a percent: 22.5 % = 225. */
  @IsInt() @Min(0) @Max(10_000) margin: number;
  @ValidateIf((_, v) => v !== undefined && v !== null) @IsInt() @Min(0) businessPrice?: number | null;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  /** The name to spawn the car with in the game. */
  @ValidateIf((_, v) => v !== undefined) @IsString() @MaxLength(50) spawnName?: string;
}
/** Only the margin, for editing it in the car list. */
class MarginDto {
  /** Tenths of a percent, like CarDto.margin. */
  @IsInt() @Min(0) @Max(10_000) margin: number;
}
class SettingsDto {
  @IsInt() @Min(0) @Max(10_000) catalogMarkup: number;
}

/** Drizzle wraps the driver error; the SQLite code sits somewhere in the cause chain. */
const carValues = (body: CarDto) => ({
  name: body.name.trim(),
  maker: body.maker,
  klass: body.klass,
  category: body.category,
  costPrice: body.costPrice,
  margin: body.margin,
  businessPrice: body.businessPrice ?? null,
  note: body.note ?? '',
  ...(body.spawnName !== undefined && { spawnName: body.spawnName.trim() }),
});
class WeeklyDto {
  @IsOptional() @IsInt() @Min(0) quota?: number;
}
class UnitDto {
  @IsInt() carId: number;
  @IsInt() @Min(0) costPrice: number;
  @IsString() plate: string;
  @IsIn(TUNINGS) tuning: Tuning;
  /** Tenths of a percent; the unit's own margin, required for Börse cars. */
  @ValidateIf((_, v) => v !== undefined && v !== null) @IsInt() @Min(0) @Max(10_000) margin?: number | null;
  @ValidateIf((_, v) => v !== undefined) @IsBoolean() usedPurchase?: boolean;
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
      .select({ id: cars.id, removedAt: cars.removedAt })
      .from(cars)
      .where(eq(cars.name, values.name));
    if (existing && existing.removedAt === null) throw new ConflictException('Fahrzeug existiert schon.');
    if (existing) {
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
    let row: { id: number; name: string } | undefined;
    try {
      [row] = await this.db
        .update(cars)
        .set(carValues(body))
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
    return { catalogMarkup: await this.settings.catalogMarkup() };
  }

  @Management()
  @Put('settings')
  @HttpCode(204)
  async putSettings(@CurrentUser() user: SessionUser, @Body() body: SettingsDto) {
    await this.settings.setCatalogMarkup(body.catalogMarkup);
    await this.activity.log(this.db, user.id, 'settings', 'Einstellungen geändert');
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
    // Sondermodelle and Börse cars are never ordered: in the week only while one of them is here.
    if (unitOnly(car.category) && !(await this.catalog.freeUnits()).some((u) => u.carId === carId)) {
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
      .select({ id: cars.id, name: cars.name, category: cars.category })
      .from(cars)
      .where(and(eq(cars.id, body.carId), listed));
    if (!car) throw new BadRequestException('Fahrzeug nicht gefunden.');
    const plate = body.plate.trim().toUpperCase();
    if (plate.length < 1 || plate.length > 12)
      throw new BadRequestException('Bitte ein Kennzeichen mit 1 bis 12 Zeichen angeben.');
    const exchange = car.category === 'exchange';
    if (exchange && body.margin == null) throw new BadRequestException('Bitte eine Marge angeben.');
    await this.db.insert(showroomUnits).values({
      carId: body.carId,
      costPrice: body.costPrice,
      plate,
      tuning: body.tuning,
      margin: exchange ? body.margin : null,
      usedPurchase: body.usedPurchase ?? false,
      boughtAt: new Date().toISOString(),
    });
    const tag = body.usedPurchase ? ' (Ankauf)' : exchange ? ' (Ersteigert)' : '';
    await this.activity.log(this.db, user.id, 'unit.add', `Aussteller ${car.name} ${plate}${tag}`, '/fahrzeuge');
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
    const [used] = await this.db.select({ id: sales.id }).from(sales).where(eq(sales.showroomUnitId, id)).limit(1);
    if (used) throw new ConflictException('Aussteller gehört zu einem Verkauf.');
    await this.db.delete(showroomUnits).where(eq(showroomUnits.id, id));
    await this.activity.log(
      this.db,
      user.id,
      'unit.remove',
      `Aussteller ${unit.plate || `#${id}`} entfernt`,
      '/fahrzeuge',
    );
  }
}
