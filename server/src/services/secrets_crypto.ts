import crypto from 'crypto';
import config from '../config';

const PREFIX = 'enc:v1:';
const IV_BYTES = 12;

function deriveKey(): Buffer {
  const raw = (process.env.ENCRYPTION_KEY || '').trim();
  if (/^[0-9a-f]{64}$/i.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  const seed = raw || `${config.jwt.secret}:voiceai-secrets-v1`;
  return crypto.createHash('sha256').update(seed, 'utf8').digest();
}

export function isEncryptedSecret(value: string): boolean {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

/**
 * Encrypts a secret string with AES-256-GCM.
 * Format: enc:v1:<iv_b64>:<tag_b64>:<ciphertext_b64>
 */
export function encryptSecret(plaintext: string): string {
  if (!plaintext) return '';
  if (isEncryptedSecret(plaintext)) return plaintext;
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * Decrypts an AES-256-GCM secret.
 * Transparently returns legacy unencrypted values as-is for seamless migration.
 */
export function decryptSecret(stored: string): string {
  if (!stored) return '';
  if (!isEncryptedSecret(stored)) return stored;
  const parts = stored.slice(PREFIX.length).split(':');
  if (parts.length !== 3) throw new Error('SECRET_DECRYPT_FAILED');
  try {
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const ciphertext = Buffer.from(parts[2], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('SECRET_DECRYPT_FAILED');
  }
}
