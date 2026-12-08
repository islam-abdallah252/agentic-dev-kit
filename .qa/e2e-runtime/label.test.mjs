import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLabel } from './label.mjs';
test('preserves a nonempty string', () => assert.equal(normalizeLabel('Hello'), 'Hello'));
test('uses Untitled for an empty string', () => assert.equal(normalizeLabel(''), 'Untitled'));
test('preserves whitespace exactly', () => assert.equal(normalizeLabel(' \t\n '), ' \t\n '));
