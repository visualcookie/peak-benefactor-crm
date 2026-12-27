import {
  BadGatewayException,
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { Mailer } from '@nestjs/mail';
import { and, asc, eq, ne } from 'drizzle-orm';
import { IsEmail, IsInt, IsOptional, IsUrl, MaxLength } from 'class-validator';
import type { Request } from 'express';
import { MailQuota } from '../mail/mail-quota.js';
import { Database } from '../db/database.js';
import { settings, users } from '../db/schema.js';
import { assertAllowedEmail } from '../users/users.service.js';
import { clearInstallDir, listFiles, saveFile } from './install-files.js';
import { InstallImport } from './install-import.service.js';
import { InstallTestMail } from './install-mails.js';
import { MagicLinkService, Public } from '@nestjs/authentication';
import { minutes, Throttle } from '@nestjs/throttler';
import { InstallCodeGuard } from './install-code.guard.js';
import { INSTALL_DONE } from './install-flag.js';
import { InstallState } from './install-state.service.js';

class TestMailDto {
  @IsEmail()
  @MaxLength(200)
  to!: string;
}

class ImportDto {
  /** The graphics app to copy the car pictures from (optional). */
  @IsOptional()
  @IsUrl({ require_tld: false })
  imagesUrl?: string;
}

class FinishDto {
  @IsInt()
  userId!: number;

  /** The real address of the chosen member: the imported accounts only have placeholders. */
  @IsEmail()
  @MaxLength(200)
  email!: string;
}

/** The install wizard (/einrichtung). Public: nobody can sign in before setup; the code guards the steps. */
@Controller('api/install')
@Throttle({ default: { limit: 60, ttl: minutes(15) } })
export class InstallController {
  constructor(
    private readonly state: InstallState,
    private readonly mailer: Mailer,
    private readonly quota: MailQuota,
    private readonly imports: InstallImport,
    private readonly magicLinks: MagicLinkService,
    @InjectDrizzle() private readonly db: Database,
  ) {}

  private readonly logger = new Logger('Einrichtung');

  /** Also after setup: the web asks whether to open the wizard. */
  @Public()
  @Get()
  status() {
    return { done: this.state.done };
  }

  /** Checks the code the person typed (the wizard's first step). */
  @Public()
  @UseGuards(InstallCodeGuard)
  @Post('code')
  @HttpCode(204)
  checkCode() {}

  /** Sends a test mail, so wrong mail settings show before the first login link depends on them. */
  @Public()
  @UseGuards(InstallCodeGuard)
  @Post('test-mail')
  @HttpCode(204)
  async testMail(@Body() { to }: TestMailDto) {
    if (!this.quota.take('install test mail')) throw new ServiceUnavailableException('Tageslimit für Mails erreicht.');
    try {
      // One attempt: wrong settings should show at once, not after the retries' backoff.
      await this.mailer.send(InstallTestMail, { to, data: { appUrl: process.env.APP_URL ?? '' }, retry: false });
    } catch (e) {
      throw new BadGatewayException(`Die Testmail konnte nicht gesendet werden: ${(e as Error).message}`);
    }
  }

  @Public()
  @UseGuards(InstallCodeGuard)
  @Get('files')
  files() {
    return listFiles();
  }

  /** Raw body text/csv, max. 16 MB (parser and limit: setup.ts). */
  @Public()
  @UseGuards(InstallCodeGuard)
  @Put('files/:name')
  @HttpCode(204)
  upload(@Param('name') name: string, @Req() req: Request) {
    const body: unknown = req.body;
    saveFile(name, Buffer.isBuffer(body) ? body : undefined);
    this.imports.invalidateTrial();
  }

  /** Imports the files into a throwaway database and returns the comparison with the sheet. */
  @Public()
  @UseGuards(InstallCodeGuard)
  @Post('trial')
  @HttpCode(200)
  trial() {
    return this.imports.trial();
  }

  /** The real import, after a successful trial run; then the pictures, if a graphics app is given. */
  @Public()
  @UseGuards(InstallCodeGuard)
  @Post('import')
  @HttpCode(200)
  import(@Body() { imagesUrl }: ImportDto) {
    return this.imports.run(imagesUrl);
  }

  /** Who can sign in first: the active members of the Leitung. */
  @Public()
  @UseGuards(InstallCodeGuard)
  @Get('managers')
  managers() {
    return this.db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(and(eq(users.role, 'management'), eq(users.active, true)))
      .orderBy(asc(users.name));
  }

  /**
   * Stores the chosen member's real address, ends the setup and sends the first login link (it works in this
   * browser). The setup is done once the transaction has committed: a failing mail or cleanup does not undo it.
   */
  @Public()
  @UseGuards(InstallCodeGuard)
  @Post('finish')
  @HttpCode(204)
  async finish(@Body() { userId, email: typed }: FinishDto) {
    const email = typed.toLowerCase();
    assertAllowedEmail(email);
    await this.db.transaction(async (tx) => {
      // A second finish that passed the gate at the same time: only the first sets an address and sends a link.
      const [done] = await tx.select({ key: settings.key }).from(settings).where(eq(settings.key, INSTALL_DONE));
      if (done) throw new NotFoundException();
      const [user] = await tx.select().from(users).where(eq(users.id, userId));
      if (user?.role !== 'management' || !user.active)
        throw new BadRequestException('Bitte ein aktives Mitglied der Leitung wählen.');
      const [other] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.email, email), ne(users.id, userId)));
      if (other) throw new ConflictException('Diese E-Mail-Adresse hat schon ein anderes Konto.');
      await tx.update(users).set({ email }).where(eq(users.id, userId));
      await this.state.saveDone(tx);
    });
    this.state.setDone();
    try {
      clearInstallDir();
    } catch (e) {
      this.logger.error(`Installationsordner nicht gelöscht: ${(e as Error).message}`);
    }
    try {
      await this.magicLinks.create(email);
    } catch (e) {
      this.logger.error(`Anmeldelink nicht erstellt: ${(e as Error).message}`);
    }
  }
}
