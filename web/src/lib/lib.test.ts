import { createHash, webcrypto } from 'node:crypto';
import { expect, test } from 'vitest';
import { leadingZeros, solvePuzzle } from './puzzle';
import { loginProblem, passwordProblem, safeNext } from './rules';

globalThis.crypto ??= webcrypto as Crypto;

test('задача решена по тем же правилам, что проверяет сервер', async () => {
  const n = await solvePuzzle('задача', 10);
  const digest = createHash('sha256').update(`задача:${n}`).digest();
  expect(digest.readUInt16BE(0) >> 6).toBe(0);
  expect(leadingZeros(new Uint8Array([0, 0, 1]))).toBe(23);
  expect(leadingZeros(new Uint8Array([0, 255]))).toBe(8);
});

test('логин и пароль', () => {
  for (const ok of ['dina', ' Dina.K ', 'a-1', 'x'.repeat(32)]) expect(loginProblem(ok)).toBeNull();
  for (const bad of ['', 'ab', 'x'.repeat(33), 'дина', '.dina', 'di na']) expect(loginProblem(bad)).toBeTruthy();
  expect(passwordProblem('123456789')).toContain('сейчас 9');
  expect(passwordProblem('1234567890')).toBeNull();
});

test('после входа не уводит на чужой сайт', () => {
  expect(safeNext('/invite/abc?x=1')).toBe('/invite/abc?x=1');
  for (const bad of [null, '', 'https://evil.example', '//evil.example', '/\\evil.example', '/\t/evil.example', 'javascript:alert(1)'])
    expect(safeNext(bad)).toBe('/');
});
