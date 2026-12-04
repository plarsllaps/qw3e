import assert from 'node:assert/strict';
import test from 'node:test';
import { decryptSecretJson, encryptSecretJson } from './crypto';

test('encryptSecretJson and decryptSecretJson round-trip payload cleanly', () => {
  const payload = {
    refreshToken: '1//0g-test-refresh-token-value',
    channelId: 'UC_TEST_CHANNEL',
  };
  const secret = 'correct-horse-battery-staple-2026';

  const envelope = encryptSecretJson(payload, secret);
  assert.equal(envelope.algorithm, 'aes-256-gcm');
  assert.notEqual(envelope.ciphertext, '');
  assert.equal(envelope.ciphertext.includes('refresh'), false);

  const restored = decryptSecretJson<typeof payload>(envelope, secret);
  assert.deepEqual(restored, payload);
});

test('decryptSecretJson rejects wrong secret and tampered ciphertext', () => {
  const envelope = encryptSecretJson({ token: 'secret-value' }, 'my-strong-passphrase');

  assert.throws(() => {
    decryptSecretJson(envelope, 'wrong-passphrase');
  });

  const tampered = {
    ...envelope,
    ciphertext: Buffer.from('tampered-bytes').toString('base64'),
  };
  assert.throws(() => {
    decryptSecretJson(tampered, 'my-strong-passphrase');
  });
});

test('encryptSecretJson rejects short secrets', () => {
  assert.throws(() => {
    encryptSecretJson({ ok: true }, 'short');
  });
});
