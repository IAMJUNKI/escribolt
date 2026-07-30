const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

test('main IPC registration declares recordings parent window dependency before forwarding it', () => {
  const source = fs.readFileSync(path.join(__dirname, 'registerMainIpcHandlers.js'), 'utf8');
  const signatureStart = source.indexOf('function registerMainIpcHandlers({');
  const signatureEnd = source.indexOf('} = {}) {', signatureStart);
  assert.notEqual(signatureStart, -1);
  assert.notEqual(signatureEnd, -1);

  const signature = source.slice(signatureStart, signatureEnd);
  assert.match(signature, /\bgetRecordingsParentWindow\b/);

  const forwardingIndex = source.indexOf('getRecordingsParentWindow,', signatureEnd);
  assert.notEqual(forwardingIndex, -1);
});
