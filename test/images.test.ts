import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { deleteCarImage, detectImageType, imagesDir, writeCarImage } from '../src/images/storage.ts';

const root = mkdtempSync(join(tmpdir(), 'benefactor-images-'));
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const WEBP = new Uint8Array([...Buffer.from('RIFF'), 0x24, 0, 0, 0, ...Buffer.from('WEBP')]);

before(() => {
  process.env.IMAGES_DIR = join(root, 'not-there-yet');
});
after(() => {
  try {
    rmSync(root, { recursive: true, force: true });
  } catch {}
});

test('the image type comes from the bytes', () => {
  assert.equal(WEBP.length, 12);
  assert.equal(detectImageType(WEBP), 'webp');
  assert.equal(detectImageType(JPEG), 'jpg');
  assert.equal(detectImageType(PNG), 'png');
  assert.equal(detectImageType(Buffer.from('hello')), null);
  assert.equal(detectImageType(new Uint8Array()), null);
  assert.equal(detectImageType(Buffer.from('RIFF1234WAVE')), null);
});

test('imagesDir is read when called', () => {
  assert.equal(imagesDir(), join(root, 'not-there-yet'));
});

test('writing creates the folder and names the file by car and content', async () => {
  const file = await writeCarImage(7, PNG);
  assert.match(file, /^7-[0-9a-f]{10}\.png$/);
  assert.ok(existsSync(join(imagesDir(), 'cars', file)));
  assert.equal(await writeCarImage(7, PNG), file);
  assert.notEqual(await writeCarImage(7, JPEG), file);
  assert.match(await writeCarImage(7, WEBP), /^7-[0-9a-f]{10}\.webp$/);
});

test('unknown bytes are refused', async () => {
  await assert.rejects(writeCarImage(7, Buffer.from('hello')), /Bild ungültig\./);
});

test('deleting removes the file, ignores a missing one and refuses paths', async () => {
  const file = await writeCarImage(8, PNG);
  await deleteCarImage(file);
  assert.equal(existsSync(join(imagesDir(), 'cars', file)), false);
  await deleteCarImage(file);
  await deleteCarImage(null);
  await assert.rejects(deleteCarImage('../x'));
  await assert.rejects(deleteCarImage('a/b.png'));
  await assert.rejects(deleteCarImage('a\\b.png'));
});
