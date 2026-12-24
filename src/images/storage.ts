// Car pictures as files on the data volume. No Nest imports, so the tests run it without a build.
import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export type ImageType = 'webp' | 'jpg' | 'png';

/** Read on every call, so tests and scripts can set IMAGES_DIR before use. */
export function imagesDir(): string {
  return process.env.IMAGES_DIR ?? join(process.cwd(), 'data', 'images');
}

export const carImagesDir = () => join(imagesDir(), 'cars');

const startsWith = (bytes: Uint8Array, sig: number[], at = 0) =>
  bytes.length >= at + sig.length && sig.every((b, i) => bytes[at + i] === b);

/** The type from the magic bytes, not from what the client claims. */
export function detectImageType(bytes: Uint8Array): ImageType | null {
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'webp';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  return null;
}

/** Stores the picture as cars/<carId>-<hash>.<ext> and returns the file name. Same bytes, same name. */
export async function writeCarImage(carId: number, bytes: Uint8Array): Promise<string> {
  const type = detectImageType(bytes);
  if (!type) throw new Error('Bild ungültig.');
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 10);
  const file = `${carId}-${hash}.${type}`;
  await mkdir(carImagesDir(), { recursive: true });
  await writeFile(join(carImagesDir(), file), bytes);
  return file;
}

/** Deletes a stored picture; a missing file is fine. Refuses anything that looks like a path. */
export async function deleteCarImage(file: string | null): Promise<void> {
  if (!file) return;
  if (/[\\/]/.test(file) || file.includes('..')) throw new Error(`Ungültiger Dateiname: ${file}`);
  await rm(join(carImagesDir(), file), { force: true });
}
