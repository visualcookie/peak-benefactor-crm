-- The NDA, approval required: every active member approves it on next sign-in. replace() drops any CR that a
-- Windows checkout (core.autocrlf) put into the text.
INSERT INTO `documents` (`title`, `body`, `requires_approval`, `version`, `created_at`, `updated_at`, `updated_by`)
VALUES ('Geheimhaltungsvereinbarung (NDA)', replace('Diese Geheimhaltungsvereinbarung (die „Vereinbarung“) wird geschlossen zwischen:
**Benefactor** mit Sitz in Los Santos, San Andreas (im Folgenden „offenlegende Partei“ genannt) und
**{{name}}**, Staatsbürger:in von San Andreas (im Folgenden „empfangende Partei“ genannt).

## Präambel

Die offenlegende Partei möchte vertrauliche Informationen (die „vertraulichen Informationen“) an die empfangende Partei weitergeben, und die empfangende Partei erklärt sich bereit, diese Informationen gemäß den Bestimmungen dieser Vereinbarung zu schützen.

## 1. Definition vertraulicher Informationen

Vertrauliche Informationen umfassen alle von der offenlegenden Partei an die empfangende Partei weitergegebenen Informationen, die als vertraulich gekennzeichnet sind oder aufgrund ihrer Natur vertraulich sein müssen. Dazu gehören u. a. Geschäftsstrategien, Finanzdaten (Kontostände sowie -bewegungen, Einkaufspreise, Margen), technische Informationen zu internen Prozessen, Produktentwicklungen und -angebote, Kundenlisten sowie -daten und Marketingpläne.

## 2. Verpflichtungen der empfangenden Partei

Die empfangende Partei verpflichtet sich, die vertraulichen Informationen:

- ausschließlich zu dem Zweck zu verwenden, für den sie offengelegt wurden;
- nicht an Dritte weiterzugeben, es sei denn, dies ist ausdrücklich in dieser Vereinbarung gestattet, durch die Geschäftsführung gestattet oder gesetzlich erforderlich;
- mit der gleichen Sorgfalt zu behandeln, mit der sie ihre eigenen vertraulichen Informationen schützt, jedoch mindestens mit der Sorgfalt eines vernünftigen Geschäftsmanns.

## 3. Ausnahmen von der Geheimhaltungspflicht

Die Verpflichtungen zur Geheimhaltung gelten nicht für Informationen, die:

- bereits vor der Offenlegung allgemein bekannt oder öffentlich zugänglich waren oder nach der Offenlegung allgemein bekannt oder öffentlich zugänglich werden, ohne dass dies durch ein Verschulden der empfangenden Partei erfolgt;
- der empfangenden Partei von einem Dritten ohne Verletzung einer Geheimhaltungsverpflichtung zur Verfügung gestellt wurden;
- von der empfangenden Partei ohne Bezug auf die vertraulichen Informationen entwickelt wurden;
- aufgrund einer gerichtlichen oder behördlichen Anordnung offengelegt werden müssen.

## 4. Rückgabe oder Vernichtung

Auf Aufforderung wird die empfangende Partei alle vertraulichen Informationen und Kopien an die offenlegende Partei zurückgeben oder vernichten.

## 5. Keine Lizenz oder Rechte

Die empfangende Partei erhält keine Rechte an den vertraulichen Informationen, außer für die in dieser Vereinbarung festgelegten Zwecke.

## 6. Dauer der Geheimhaltungspflicht

Die Geheimhaltungspflicht gilt auf unbestimmte Zeit nach Offenlegung, sofern nicht anders vereinbart. Bei Zuwiderhandlung behält sich Benefactor vor, zivilrechtliche Schritte einzuleiten.

## 7. Geltendes Recht und Gerichtsstand

Diese Vereinbarung unterliegt dem Recht des Staates San Andreas. Zuständig ist das Gericht in Los Santos.

## 8. Sonstiges

Änderungen dieser Vereinbarung bedürfen der Schriftform.

Sollte eine Bestimmung dieser Vereinbarung ungültig oder nicht durchsetzbar sein, bleibt der Rest der Vereinbarung in Kraft.

## Zustimmung

Die empfangende Partei stimmt dieser Vereinbarung im Benefactor CRM zu. Die Zustimmung wird mit Datum gespeichert.
', char(13), ''), 1, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL);
