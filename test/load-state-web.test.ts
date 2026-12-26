import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadError, view } from '../web/src/lib/loadState.ts';

test('nothing loaded yet is loading', () => {
  assert.deepEqual(view(undefined, 'customers/1'), {
    data: undefined,
    error: '',
    errorStatus: undefined,
    errorCode: undefined,
    loading: true,
  });
});

test('a null path loads nothing and shows nothing', () => {
  const v = view({ path: 'documents/1', data: { id: 1 } }, null);
  assert.equal(v.data, undefined);
  assert.equal(v.loading, false);
  assert.equal(v.error, '');
});

test('the result of the current path is shown', () => {
  const v = view({ path: 'customers/1', data: { id: 1 } }, 'customers/1');
  assert.deepEqual(v.data, { id: 1 });
  assert.equal(v.loading, false);
});

test('data of another path counts as missing: loading, not the previous record', () => {
  const v = view({ path: 'customers/1', data: { id: 1 } }, 'customers/2');
  assert.equal(v.data, undefined);
  assert.equal(v.loading, true);
});

test('an error of another path is not shown', () => {
  const v = view({ path: 'documents/1', error: { message: 'Dokument nicht gefunden.', status: 404 } }, 'documents/2');
  assert.equal(v.error, '');
  assert.equal(v.errorStatus, undefined);
  assert.equal(v.loading, true);
});

test('a failed reload of the same path keeps the data and has the status and code', () => {
  const v = view(
    { path: 'sales', data: [1], error: { message: 'Bitte zuerst zustimmen.', status: 403, code: 'approval_required' } },
    'sales',
  );
  assert.deepEqual(v.data, [1]);
  assert.equal(v.error, 'Bitte zuerst zustimmen.');
  assert.equal(v.errorStatus, 403);
  assert.equal(v.errorCode, 'approval_required');
  assert.equal(v.loading, false);
});

test('loadError keeps status and code of an ApiError-like value', () => {
  // Like web/src/lib/api.ts ApiError (its parameter properties cannot run under type stripping).
  class ApiError extends Error {
    status: number;
    code?: string;
    constructor(message: string, status: number, code?: string) {
      super(message);
      this.status = status;
      if (code !== undefined) this.code = code;
    }
  }
  assert.deepEqual(loadError(new ApiError('Kunde nicht gefunden.', 404)), {
    message: 'Kunde nicht gefunden.',
    status: 404,
  });
  assert.deepEqual(loadError(new ApiError('x', 403, 'approval_required')), {
    message: 'x',
    status: 403,
    code: 'approval_required',
  });
});

test('loadError of a network error has no status', () => {
  assert.deepEqual(loadError(new TypeError('Failed to fetch')), { message: 'Failed to fetch' });
  assert.deepEqual(loadError(null), { message: 'Unbekannter Fehler' });
});
