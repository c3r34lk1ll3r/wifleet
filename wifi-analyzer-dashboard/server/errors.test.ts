/**
 * Tests for the backend error helper. Run with:  npm test
 * Uses Node's built-in test runner (node:test) — no extra dependency.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getErrorMessage } from './errors.js';

test('getErrorMessage reads the message from an Error', () => {
  assert.equal(getErrorMessage(new Error('boom')), 'boom');
});

test('getErrorMessage returns a string input verbatim', () => {
  assert.equal(getErrorMessage('just a string'), 'just a string');
});

test('getErrorMessage reads .message from a plain object', () => {
  assert.equal(getErrorMessage({ message: 'from object' }), 'from object');
});

test('getErrorMessage falls back for values without a usable message', () => {
  assert.equal(getErrorMessage(null), 'Unknown error');
  assert.equal(getErrorMessage(undefined), 'Unknown error');
  assert.equal(getErrorMessage(42), 'Unknown error');
  assert.equal(getErrorMessage({ message: 123 }), 'Unknown error');
});

test('getErrorMessage honours a custom fallback', () => {
  assert.equal(getErrorMessage(null, 'Failed to save'), 'Failed to save');
  // A real message still wins over the fallback.
  assert.equal(getErrorMessage(new Error('real'), 'Failed to save'), 'real');
});
