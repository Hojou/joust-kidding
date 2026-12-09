import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uniqueDiagnostics } from './diagnostics.mjs';

const sharedError = "packages/shared/src/a.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'.";

await test('a shared error reported by every package appears once', () => {
  const outputs = [`${sharedError}\n`, `${sharedError}\n`, `${sharedError}\n`];
  assert.deepEqual(uniqueDiagnostics(outputs), [sharedError]);
});

await test('continuation lines stay with their diagnostic and take part in the comparison', () => {
  const head = "packages/shared/src/a.ts(3,14): error TS2322: Type '{ x: number; }' is not assignable to type '{ x: string; }'.";
  const elaborated = `${head}\n  Types of property 'x' are incompatible.\n    Type 'number' is not assignable to type 'string'.`;
  const otherElaboration = `${head}\n  Something else.`;
  assert.deepEqual(uniqueDiagnostics([`${elaborated}\n`, `${elaborated}\r\n`, otherElaboration]), [
    elaborated,
    otherElaboration,
  ]);
});

await test('different errors at one position are both kept', () => {
  // client turns on noUnusedLocals, so it reports more about shared source than shared does.
  const unused = "packages/shared/src/a.ts(1,7): error TS6133: 'a' is declared but its value is never read.";
  assert.deepEqual(uniqueDiagnostics([`${sharedError}\n${unused}\n`, `${sharedError}\n`]), [sharedError, unused]);
});

await test('keeps first-seen order and ignores blank output', () => {
  const clientError = "packages/client/src/b.ts(2,1): error TS2304: Cannot find name 'x'.";
  assert.deepEqual(uniqueDiagnostics([`${clientError}\n${sharedError}\n`, '', `${sharedError}\n\n`]), [
    clientError,
    sharedError,
  ]);
});
