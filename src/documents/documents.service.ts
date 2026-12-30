import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { ActivityService } from '../activity/activity.service.js';
import type { SessionUser } from '../auth/session-user.js';
import { Database } from '../db/database.js';
import { documentApprovals, documents, users } from '../db/schema.js';
import { fillPlaceholders, IT_FIRM_NAME } from '../domain/rules.js';

export interface DocumentInput {
  title: string;
  body: string;
  requiresApproval: boolean;
}

/** On saving a document that requires approval with a changed text: Korrektur (false) or Neue Fassung (true). */
export interface DocumentChanges extends DocumentInput {
  newVersion?: boolean;
  /** `updatedAt` of the document the editor started from: a save on top of another one is refused (409). */
  baseUpdatedAt: string;
}

export const TITLE_MAX = 200;
export const BODY_MAX = 100_000;
export const STALE_VERSION = 'Das Dokument wurde inzwischen geändert. Bitte lies die neue Fassung.';
export const EDITED_MEANWHILE = 'Das Dokument wurde inzwischen geändert. Bitte neu laden.';
export const CHOOSE_VERSION = 'Bitte „Korrektur“ oder „Neue Fassung“ wählen.';
const NOT_FOUND = 'Dokument nicht gefunden.';
/** The stand-in account for former sellers of the import never signs in. */
const isStandIn = (email: string) => email.endsWith('@benefactor.invalid');

/** Approved the current version: the approval's version equals the document's. */
const currentApproval = (userId: number) =>
  and(
    eq(documentApprovals.documentId, documents.id),
    eq(documentApprovals.userId, userId),
    eq(documentApprovals.version, documents.version),
  );

@Injectable()
export class DocumentsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly activity: ActivityService,
  ) {}

  /** For the approval gate: does any document wait for this member's approval of its current version? */
  async hasOpenApprovals(userId: number): Promise<boolean> {
    const [row] = await this.db
      .select({ id: documents.id })
      .from(documents)
      .leftJoin(documentApprovals, currentApproval(userId))
      .where(and(eq(documents.requiresApproval, true), sql`${documentApprovals.id} is null`))
      .limit(1);
    return row !== undefined;
  }

  /** Every document, with the member's own latest approval and whether the current version waits for it. */
  async list(me: SessionUser) {
    const rows = await this.db
      .select({
        id: documents.id,
        title: documents.title,
        requiresApproval: documents.requiresApproval,
        version: documents.version,
        updatedAt: documents.updatedAt,
      })
      .from(documents)
      .orderBy(asc(documents.title), asc(documents.id));
    const mine = await this.latestApprovals(me.id);
    return rows.map((d) => {
      const approval = mine.get(d.id) ?? null;
      return { ...d, myApproval: approval, open: d.requiresApproval && approval?.version !== d.version };
    });
  }

  /** One document, its text with the reader's name filled in. Management also gets the raw text (`source`). */
  async get(me: SessionUser, id: number) {
    const [doc] = await this.db
      .select({
        id: documents.id,
        title: documents.title,
        body: documents.body,
        requiresApproval: documents.requiresApproval,
        version: documents.version,
        createdAt: documents.createdAt,
        updatedAt: documents.updatedAt,
        updatedByName: users.name,
        updatedByFirm: users.itFirm,
      })
      .from(documents)
      .leftJoin(users, eq(users.id, documents.updatedBy))
      .where(eq(documents.id, id));
    if (!doc) throw new NotFoundException(NOT_FOUND);
    const approval = (await this.latestApprovals(me.id, id)).get(id) ?? null;
    const { updatedByFirm, ...rest } = doc;
    return {
      ...rest,
      // The external IT firm's members are never named; their edits show the firm.
      updatedByName: updatedByFirm ? IT_FIRM_NAME : doc.updatedByName,
      body: fillPlaceholders(doc.body, me.name),
      ...(me.role === 'management' ? { source: doc.body } : {}),
      myApproval: approval,
      open: doc.requiresApproval && approval?.version !== doc.version,
    };
  }

  /** The documents waiting for the member's approval, with their text, for the approval screen. */
  async open(me: SessionUser) {
    const rows = await this.db
      .select({ id: documents.id, title: documents.title, body: documents.body, version: documents.version })
      .from(documents)
      .leftJoin(documentApprovals, currentApproval(me.id))
      .where(and(eq(documents.requiresApproval, true), sql`${documentApprovals.id} is null`))
      .orderBy(asc(documents.id));
    return rows.map((d) => ({ ...d, body: fillPlaceholders(d.body, me.name) }));
  }

  async create(me: SessionUser, input: DocumentInput) {
    const values = checked(input);
    const now = new Date().toISOString();
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(documents)
        .values({ ...values, version: 1, createdAt: now, updatedAt: now, updatedBy: me.id })
        .returning({ id: documents.id });
      await this.activity.log(tx, me.id, 'document.create', `Dokument angelegt: ${values.title}`, link(row.id));
      return { id: row.id };
    });
  }

  /**
   * Saves a document. Requiring approval, a changed text needs the choice: Korrektur keeps the version (the
   * approvals stay valid), Neue Fassung raises it (everyone approves again). Turning approval on asks everyone to
   * approve the current version: if some approved it while approval was required before, the version rises.
   */
  async update(me: SessionUser, id: number, input: DocumentChanges) {
    const values = checked(input);
    return this.db.transaction(async (tx) => {
      const [old] = await tx.select().from(documents).where(eq(documents.id, id));
      if (!old) throw new NotFoundException(NOT_FOUND);
      // Every save sets a new updatedAt (ms): also a Korrektur on top of another Korrektur is detected.
      if (input.baseUpdatedAt !== old.updatedAt) throw new ConflictException(EDITED_MEANWHILE);
      const bodyChanged = values.body !== old.body;
      const switchedOn = values.requiresApproval && !old.requiresApproval;
      let bump = false;
      if (values.requiresApproval) {
        if (switchedOn) {
          const [earlier] = await tx
            .select({ id: documentApprovals.id })
            .from(documentApprovals)
            .where(and(eq(documentApprovals.documentId, id), eq(documentApprovals.version, old.version)))
            .limit(1);
          bump = input.newVersion === true || earlier !== undefined;
        } else {
          if (bodyChanged && input.newVersion === undefined) throw new BadRequestException(CHOOSE_VERSION);
          bump = input.newVersion === true;
        }
      }
      const changed =
        bump || bodyChanged || values.title !== old.title || values.requiresApproval !== old.requiresApproval;
      if (!changed) return { version: old.version, updatedAt: old.updatedAt };
      const [row] = await tx
        .update(documents)
        .set({
          ...values,
          version: bump ? sql`${documents.version} + 1` : old.version,
          updatedAt: new Date().toISOString(),
          updatedBy: me.id,
        })
        .where(and(eq(documents.id, id), eq(documents.updatedAt, old.updatedAt)))
        .returning({ version: documents.version, updatedAt: documents.updatedAt });
      if (!row) throw new ConflictException(EDITED_MEANWHILE);
      const notes: string[] = [];
      if (bump) notes.push(`neue Fassung ${row.version}`);
      if (switchedOn) notes.push('Zustimmung erforderlich');
      if (!values.requiresApproval && old.requiresApproval) notes.push('Zustimmung nicht mehr erforderlich');
      const text = `Dokument geändert: ${values.title}${notes.length ? ` (${notes.join(', ')})` : ''}`;
      await this.activity.log(tx, me.id, 'document.update', text, link(id));
      return { version: row.version, updatedAt: row.updatedAt };
    });
  }

  /** Deletes the document and its approvals (libSQL does not enforce cascades). */
  async remove(me: SessionUser, id: number) {
    await this.db.transaction(async (tx) => {
      const [doc] = await tx.select({ title: documents.title }).from(documents).where(eq(documents.id, id));
      if (!doc) throw new NotFoundException(NOT_FOUND);
      await tx.delete(documentApprovals).where(eq(documentApprovals.documentId, id));
      await tx.delete(documents).where(eq(documents.id, id));
      await this.activity.log(tx, me.id, 'document.delete', `Dokument gelöscht: ${doc.title}`);
    });
  }

  /** The member approves the version they read; a newer one in the meantime is refused (409). */
  async approve(me: SessionUser, id: number, version: number) {
    await this.db.transaction(async (tx) => {
      const [doc] = await tx
        .select({ title: documents.title, version: documents.version, requiresApproval: documents.requiresApproval })
        .from(documents)
        .where(eq(documents.id, id));
      if (!doc) throw new NotFoundException(NOT_FOUND);
      if (!doc.requiresApproval) throw new ConflictException('Dieses Dokument braucht keine Zustimmung.');
      if (version !== doc.version) throw new ConflictException(STALE_VERSION);
      const inserted = await tx
        .insert(documentApprovals)
        .values({ documentId: id, userId: me.id, version, approvedAt: new Date().toISOString() })
        .onConflictDoNothing()
        .returning({ id: documentApprovals.id });
      // Approving twice is no new approval.
      if (inserted.length) {
        await this.activity.log(
          tx,
          me.id,
          'document.approve',
          `${doc.title} zugestimmt (Fassung ${version})`,
          link(id),
        );
      }
    });
  }

  /** Management: every active member with their latest approval of the document; the open ones first. */
  async approvals(id: number) {
    const [doc] = await this.db
      .select({
        id: documents.id,
        title: documents.title,
        version: documents.version,
        requiresApproval: documents.requiresApproval,
      })
      .from(documents)
      .where(eq(documents.id, id));
    if (!doc) throw new NotFoundException(NOT_FOUND);
    const members = await this.db
      .select({ id: users.id, name: users.name, email: users.email, role: users.role })
      .from(users)
      .where(eq(users.active, true))
      .orderBy(asc(users.name));
    const rows = await this.db
      .select({
        userId: documentApprovals.userId,
        version: documentApprovals.version,
        approvedAt: documentApprovals.approvedAt,
      })
      .from(documentApprovals)
      .where(eq(documentApprovals.documentId, id))
      .orderBy(desc(documentApprovals.version), desc(documentApprovals.id));
    const latest = new Map<number, { version: number; approvedAt: string }>();
    for (const r of rows) if (!latest.has(r.userId)) latest.set(r.userId, r);
    const list = members
      .filter((m) => !isStandIn(m.email))
      .map((m) => {
        const approval = latest.get(m.id);
        return {
          userId: m.id,
          name: m.name,
          role: m.role,
          version: approval?.version ?? null,
          approvedAt: approval?.approvedAt ?? null,
          // With the switch off, approvals are history only.
          current: doc.requiresApproval && approval?.version === doc.version,
        };
      });
    list.sort((a, b) => Number(a.current) - Number(b.current));
    return { document: doc, members: list };
  }

  /** The member's latest approval per document (optionally of one document). */
  private async latestApprovals(userId: number, documentId?: number) {
    const rows = await this.db
      .select({
        documentId: documentApprovals.documentId,
        version: documentApprovals.version,
        approvedAt: documentApprovals.approvedAt,
      })
      .from(documentApprovals)
      .where(
        and(
          eq(documentApprovals.userId, userId),
          documentId === undefined ? undefined : eq(documentApprovals.documentId, documentId),
        ),
      )
      .orderBy(desc(documentApprovals.version), desc(documentApprovals.id));
    const map = new Map<number, { version: number; approvedAt: string }>();
    for (const r of rows) {
      if (!map.has(r.documentId)) map.set(r.documentId, { version: r.version, approvedAt: r.approvedAt });
    }
    return map;
  }
}

const link = (id: number) => `/dokumente/${id}`;

/** Title 1 to 200 characters (trimmed), text up to 100,000. */
function checked(input: DocumentInput): DocumentInput {
  const title = input.title.trim();
  if (title.length < 1 || title.length > TITLE_MAX) {
    throw new BadRequestException(`Bitte einen Titel mit 1 bis ${TITLE_MAX} Zeichen angeben.`);
  }
  if (!input.body.trim()) throw new BadRequestException('Bitte einen Text angeben.');
  if (input.body.length > BODY_MAX) throw new BadRequestException('Der Text ist zu lang.');
  // Line ends as a textarea sends them, so the editor and the server agree on whether the text changed.
  return { title, body: input.body.replace(/\r\n?/g, '\n'), requiresApproval: input.requiresApproval };
}
