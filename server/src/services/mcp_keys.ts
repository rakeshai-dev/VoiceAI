import crypto from 'crypto';
import fs from 'fs';
import { z } from 'zod';
import { dataPath } from '../config/storage';
import { MongoRecordModel } from '../models/base';
import { PersistentStore } from './database';

const mcpKeySchema = z.object({
  id: z.string().min(1),
  workspace_id: z.string().min(1),
  label: z.string().min(1).max(80),
  key_prefix: z.string().min(8).max(32),
  key_hash: z.string().length(64),
  created_at: z.number(),
  last_used_at: z.number().nullable(),
  request_count: z.number().int().min(0),
});

export type McpApiKeyRecord = z.infer<typeof mcpKeySchema>;

export interface PublicMcpKey {
  id: string;
  label: string;
  key_prefix: string;
  created_at: number;
  last_used_at: number | null;
  request_count: number;
}

const file = dataPath('mcp_api_keys.json');
let keys: McpApiKeyRecord[] = [];
if (fs.existsSync(file)) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    keys = Array.isArray(raw) ? raw.map(item => mcpKeySchema.parse(item)) : [];
  } catch {
    keys = [];
  }
}

const store = new PersistentStore(
  new MongoRecordModel<McpApiKeyRecord>('mcp_api_keys', mcpKeySchema, [
    { key: { 'value.workspace_id': 1 }, name: 'mcp_keys_workspace' },
    { key: { 'value.key_hash': 1 }, unique: true, name: 'mcp_keys_hash' },
  ]),
  file,
  () => keys,
  values => { keys = values; }
);

let pending: Promise<unknown> = Promise.resolve();
function mutate(op: () => void) {
  const task = pending.then(async () => {
    const prev = keys;
    op();
    try { await store.save(); } catch (err) { keys = prev; throw err; }
  });
  pending = task.catch(() => undefined);
  return task;
}

function hashKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

function toPublic(record: McpApiKeyRecord): PublicMcpKey {
  return {
    id: record.id,
    label: record.label,
    key_prefix: record.key_prefix,
    created_at: record.created_at,
    last_used_at: record.last_used_at,
    request_count: record.request_count,
  };
}

export function listMcpKeys(workspace: string): PublicMcpKey[] {
  return keys
    .filter(k => k.workspace_id === workspace)
    .sort((a, b) => b.created_at - a.created_at)
    .map(toPublic);
}

/**
 * Generates a new workspace-scoped MCP API key.
 * Only the SHA-256 hash is persisted; the plaintext token is returned ONCE.
 */
export async function createMcpKey(workspace: string, label: string): Promise<{ api_key: string; record: PublicMcpKey }> {
  const cleanLabel = label.trim().slice(0, 80) || 'MCP Client';
  const existing = keys.filter(k => k.workspace_id === workspace);
  if (existing.length >= 10) {
    throw new Error('MCP_KEY_LIMIT');
  }

  const rawKey = `vai_live_${crypto.randomBytes(24).toString('hex')}`;
  const prefix = `${rawKey.slice(0, 14)}…${rawKey.slice(-4)}`;
  const record = mcpKeySchema.parse({
    id: `mcpk_${crypto.randomUUID().slice(0, 12)}`,
    workspace_id: workspace,
    label: cleanLabel,
    key_prefix: prefix,
    key_hash: hashKey(rawKey),
    created_at: Date.now(),
    last_used_at: null,
    request_count: 0,
  });

  await mutate(() => {
    keys = [...keys, record];
  });

  return { api_key: rawKey, record: toPublic(record) };
}

export async function revokeMcpKey(workspace: string, keyId: string): Promise<boolean> {
  const exists = keys.some(k => k.workspace_id === workspace && k.id === keyId);
  if (!exists) return false;
  await mutate(() => {
    keys = keys.filter(k => !(k.workspace_id === workspace && k.id === keyId));
  });
  return true;
}

/**
 * Timing-safe verification of a Bearer MCP API key.
 * Returns the owning workspace_id + keyId and increments usage counters asynchronously.
 */
export function authenticateMcpKey(rawKey: string): { workspace_id: string; key_id: string; label: string } | null {
  const trimmed = rawKey.trim();
  if (!trimmed.startsWith('vai_live_') || trimmed.length < 32 || trimmed.length > 128) {
    return null;
  }
  const providedBuf = Buffer.from(hashKey(trimmed), 'hex');
  for (const record of keys) {
    const storedBuf = Buffer.from(record.key_hash, 'hex');
    if (storedBuf.length === providedBuf.length && crypto.timingSafeEqual(storedBuf, providedBuf)) {
      // Update usage metadata asynchronously without blocking the MCP request
      void mutate(() => {
        keys = keys.map(k => k.id === record.id ? { ...k, last_used_at: Date.now(), request_count: k.request_count + 1 } : k);
      }).catch(() => undefined);
      return { workspace_id: record.workspace_id, key_id: record.id, label: record.label };
    }
  }
  return null;
}

export function getStoredMcpKeyRecord(workspace: string, keyId: string): McpApiKeyRecord | undefined {
  return keys.find(k => k.workspace_id === workspace && k.id === keyId);
}
