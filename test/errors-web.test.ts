import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errorText, isChunkLoadError, isTransientError } from '../web/src/lib/errors.ts';

test('a failed lazy page load is a chunk load error', () => {
  assert.equal(
    isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://x.test/assets/Cars-abc.js')),
    true,
  );
  assert.equal(isChunkLoadError(new TypeError('error loading dynamically imported module: /assets/a.js')), true);
  assert.equal(isChunkLoadError(new TypeError('Importing a module script failed.')), true);
  assert.equal(isChunkLoadError(new Error('Unable to preload CSS for /assets/a.css')), true);
  assert.equal(isChunkLoadError({ message: 'Failed to fetch dynamically imported module' }), true);
});

test('other errors are not', () => {
  assert.equal(isChunkLoadError(new Error('Cannot read properties of undefined')), false);
  assert.equal(isChunkLoadError(new TypeError('Failed to fetch')), false);
  assert.equal(isChunkLoadError('Failed to fetch dynamically imported module'), false);
  assert.equal(isChunkLoadError(null), false);
  assert.equal(isChunkLoadError(undefined), false);
  assert.equal(isChunkLoadError({ status: 404 }), false);
});

test('errorText', () => {
  assert.equal(errorText(new Error('kaputt')), 'kaputt');
  assert.equal(errorText({ status: 404, statusText: 'Not Found' }), '404 Not Found');
  assert.equal(errorText('text'), 'text');
  assert.equal(errorText(42), '');
});

test('a network failure or a 5xx without code is transient', () => {
  assert.equal(isTransientError(new TypeError('Failed to fetch')), true);
  assert.equal(isTransientError({ message: 'Bad Gateway', status: 502 }), true);
});

test('an answer of the API is not transient', () => {
  assert.equal(isTransientError({ message: 'x', status: 401 }), false);
  assert.equal(isTransientError({ message: 'x', status: 503, code: 'install_required' }), false);
});
