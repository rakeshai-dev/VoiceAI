import { decryptSecret, encryptSecret, isEncryptedSecret } from '../src/services/secrets_crypto';
import { deleteCalcomConfig, getCalcomRecord, getCalcomStoredRecord, saveCalcomConfig } from '../src/services/calcom';

describe('AES-256-GCM secrets encryption at rest', () => {
  test('encrypts with random IV, decrypts round-trip, and rejects tampered ciphertext', () => {
    const secret = 'cal_live_super_secret_token_987654';
    const c1 = encryptSecret(secret);
    const c2 = encryptSecret(secret);

    expect(isEncryptedSecret(c1)).toBe(true);
    expect(c1).not.toContain(secret);
    expect(c1).not.toBe(c2); // random 12-byte IV per encryption
    expect(decryptSecret(c1)).toBe(secret);
    expect(decryptSecret(c2)).toBe(secret);

    // Tampering auth tag or ciphertext throws
    const tampered = c1.slice(0, -4) + 'AAAA';
    expect(() => decryptSecret(tampered)).toThrow('SECRET_DECRYPT_FAILED');
  });

  test('passes through legacy plaintext values cleanly for backwards compatibility', () => {
    expect(isEncryptedSecret('cal_live_legacy_plain')).toBe(false);
    expect(decryptSecret('cal_live_legacy_plain')).toBe('cal_live_legacy_plain');
  });

  test('Cal.com service stores encrypted API key on disk/store and decrypts on read', async () => {
    const ws = 'ws_crypto_test';
    const agentId = 'agent_crypto_test';
    try {
      const pub = await saveCalcomConfig(ws, agentId, {
        api_key: 'cal_live_test_key_123456789',
        event_type_id: 42,
        time_zone: 'Asia/Kolkata',
      });
      expect(pub.configured).toBe(true);
      expect(pub.key_hint).toBe('cal_li…6789');

      const stored = getCalcomStoredRecord(ws, agentId);
      expect(stored).toBeDefined();
      expect(isEncryptedSecret(stored!.api_key)).toBe(true);
      expect(stored!.api_key).not.toContain('cal_live_test_key_123456789');

      const decrypted = getCalcomRecord(ws, agentId);
      expect(decrypted?.api_key).toBe('cal_live_test_key_123456789');
    } finally {
      await deleteCalcomConfig(ws, agentId);
    }
  });
});
