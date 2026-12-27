import { Global, Module } from '@nestjs/common';
import { MailQuota } from './mail-quota.js';

/** One daily mail count for the whole app (the login mails and the install wizard's test mail share it). */
@Global()
@Module({ providers: [MailQuota], exports: [MailQuota] })
export class MailQuotaModule {}
