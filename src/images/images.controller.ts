import {
  BadRequestException,
  Controller,
  Delete,
  HttpCode,
  NotFoundException,
  Param,
  ParseIntPipe,
  Put,
  Req,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import type { Request } from 'express';
import { ActivityService } from '../activity/activity.service.js';
import type { SessionUser } from '../auth/session-user.js';
import { CurrentUser } from '@nestjs/authentication';
import { Management } from '../auth/management.js';
import { imageUrl, listed } from '../catalog.service.js';
import { Database } from '../db/database.js';
import { cars } from '../db/schema.js';
import { deleteCarImage, detectImageType, writeCarImage } from './storage.js';

/** Car pictures. The raw body parser and the size limit are set up in setup.ts. */
@Controller('api/cars/:id/image')
export class ImagesController {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly activity: ActivityService,
  ) {}

  private async car(id: number) {
    const [car] = await this.db
      .select({ id: cars.id, name: cars.name, image: cars.image })
      .from(cars)
      .where(and(eq(cars.id, id), listed));
    if (!car) throw new NotFoundException('Fahrzeug nicht gefunden.');
    return car;
  }

  /** Raw body: image/webp, image/jpeg or image/png, max. 8 MB. The type is checked from the bytes. */
  @Management()
  @Put()
  @HttpCode(200)
  async upload(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Req() req: Request) {
    const car = await this.car(id);
    const bytes: unknown = req.body;
    if (!Buffer.isBuffer(bytes) || !detectImageType(bytes)) throw new BadRequestException('Bild ungültig.');
    const file = await writeCarImage(id, bytes);
    await this.db.update(cars).set({ image: file }).where(eq(cars.id, id));
    if (car.image !== file) await deleteCarImage(car.image);
    await this.activity.log(this.db, user.id, 'car.image', `Fahrzeug ${car.name} Bild geändert`, `/fahrzeuge/${id}`);
    return { imageUrl: imageUrl(file) };
  }

  @Management()
  @Delete()
  @HttpCode(204)
  async remove(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    const car = await this.car(id);
    if (!car.image) return;
    await this.db.update(cars).set({ image: null }).where(eq(cars.id, id));
    await deleteCarImage(car.image);
    await this.activity.log(this.db, user.id, 'car.image', `Fahrzeug ${car.name} Bild entfernt`, `/fahrzeuge/${id}`);
  }
}
