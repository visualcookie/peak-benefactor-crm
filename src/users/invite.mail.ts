import { Injectable } from '@nestjs/common';
import type { Mailable } from '@nestjs/mail';

/** The invitation carries no link: the member requests one on the login page with this address. */
@Injectable()
export class InviteMail implements Mailable<void> {
  render() {
    return {
      subject: 'Einladung zum Benefactor CRM',
      template: 'invite',
      context: { url: `${new URL(process.env.APP_URL ?? 'http://localhost:5173').origin}/anmelden` },
    };
  }
}
