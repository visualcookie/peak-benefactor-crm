import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CODE_KEY,
  fileSize,
  fileState,
  filesReady,
  INSTALL_REQUIRED,
  type InstallFile,
  isInstallRequired,
  mismatchText,
} from '../web/src/lib/install.ts';

test('isInstallRequired: only a 503 with the install code', () => {
  assert.equal(INSTALL_REQUIRED, 'install_required');
  assert.equal(isInstallRequired(503, 'install_required'), true);
  assert.equal(isInstallRequired(503), false);
  assert.equal(isInstallRequired(403, 'install_required'), false);
  assert.equal(isInstallRequired(403, 'approval_required'), false);
});

test('the code is kept under its own sessionStorage key', () => {
  assert.equal(CODE_KEY, 'benefactor:install-code');
});

const file = (o: Partial<InstallFile>): InstallFile => ({
  name: 'x.csv',
  label: 'X',
  optional: false,
  present: false,
  size: 0,
  ...o,
});

test('filesReady: every non-optional file is present', () => {
  assert.equal(filesReady([]), false);
  assert.equal(filesReady([file({ present: true }), file({ optional: true })]), true);
  assert.equal(filesReady([file({ present: true }), file({})]), false);
});

test('fileState, fileSize and mismatchText read as German', () => {
  assert.equal(fileState(file({ present: true, optional: true })), 'vorhanden');
  assert.equal(fileState(file({ optional: true })), 'optional');
  assert.equal(fileState(file({})), 'fehlt');
  assert.equal(fileSize(12), '12 B');
  assert.equal(fileSize(640 * 1024), '640 KB');
  assert.equal(fileSize(1.25 * 1024 * 1024), '1,3 MB');
  assert.equal(mismatchText(0), 'Keine Abweichungen');
  assert.equal(mismatchText(1), '1 Abweichung');
  assert.equal(mismatchText(3), '3 Abweichungen');
});
