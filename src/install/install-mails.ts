import { Injectable } from '@nestjs/common';
import type { Mailable } from '@nestjs/mail';

/** The wizard's test mail: shows the mail settings work before anyone depends on them. */
@Injectable()
export class InstallTestMail implements Mailable<{ appUrl: string }> {
  render({ appUrl }: { appUrl: string }) {
    return { subject: 'Testmail der Einrichtung', template: 'install-test', context: { appUrl } };
  }
}
