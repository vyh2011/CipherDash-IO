import test from 'node:test';
import assert from 'node:assert/strict';
import { parseJsonBodyText } from './api';

test('parseJsonBodyText parses valid JSON responses', () => {
  const data = parseJsonBodyText<{ ok: boolean }>('{"ok":true}', 'application/json', 200, true);
  assert.deepEqual(data, { ok: true });
});

test('parseJsonBodyText surfaces server error messages for JSON error payloads', () => {
  assert.throws(
    () => parseJsonBodyText('{"error":"Rate limit reached"}', 'application/json', 429, false),
    /Rate limit reached/
  );
});

test('parseJsonBodyText gives clear error instead of SyntaxError when HTML is returned', () => {
  assert.throws(
    () => parseJsonBodyText('<!doctype html><html><body></body></html>', 'text/html', 200, true),
    /returned HTML instead of JSON/
  );
  assert.throws(
    () => parseJsonBodyText('<html>502 Bad Gateway</html>', null, 502, false),
    /returned HTML instead of JSON \(HTTP 502\)/
  );
});

test('parseJsonBodyText handles empty responses cleanly', () => {
  assert.throws(
    () => parseJsonBodyText('', 'application/json', 500, false),
    /Request failed with status 500/
  );
});
