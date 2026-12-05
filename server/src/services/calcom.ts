import fs from 'fs';
import axios from 'axios';
import { z } from 'zod';
import { dataPath } from '../config/storage';
import { MongoRecordModel } from '../models/base';
import { PersistentStore } from './database';
import { decryptSecret, encryptSecret } from './secrets_crypto';

const calcomSchema = z.object({
  id: z.string().min(1),
  workspace_id: z.string().min(1),
  agent_id: z.string().min(1),
  api_key: z.string().min(8).max(600),
  event_type_id: z.number().int().positive(),
  time_zone: z.string().min(2).max(80),
  updated_at: z.number(),
});

export type CalcomConfigRecord = z.infer<typeof calcomSchema>;

const file = dataPath('calcom_integrations.json');
let configs: CalcomConfigRecord[] = [];
if (fs.existsSync(file)) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    configs = Array.isArray(raw) ? raw.filter(item => item?.agent_id).map(item => calcomSchema.parse(item)) : [];
  } catch {
    configs = [];
  }
}

const store = new PersistentStore(
  new MongoRecordModel<CalcomConfigRecord>('calcom_integrations', calcomSchema),
  file,
  () => configs,
  values => { configs = values; }
);

let pending: Promise<unknown> = Promise.resolve();
function mutate(op: () => void) {
  const task = pending.then(async () => {
    const prev = configs;
    op();
    try { await store.save(); } catch (err) { configs = prev; throw err; }
  });
  pending = task.catch(() => undefined);
  return task;
}

const keyFor = (workspace: string, agentId: string) => `${workspace}:${agentId}`;

export function getCalcomRecord(workspace: string, agentId: string): CalcomConfigRecord | undefined {
  const stored = configs.find(c => c.workspace_id === workspace && c.agent_id === agentId);
  if (!stored) return undefined;
  return { ...stored, api_key: decryptSecret(stored.api_key) };
}

export function getCalcomStoredRecord(workspace: string, agentId: string): CalcomConfigRecord | undefined {
  return configs.find(c => c.workspace_id === workspace && c.agent_id === agentId);
}

export function getCalcomPublicConfig(workspace: string, agentId: string) {
  const rec = getCalcomRecord(workspace, agentId);
  if (!rec) return { configured: false, agent_id: agentId, event_type_id: null, time_zone: 'Asia/Kolkata', key_hint: '' };
  const hint = rec.api_key.length > 10 ? `${rec.api_key.slice(0, 6)}…${rec.api_key.slice(-4)}` : '••••';
  return {
    configured: true,
    agent_id: agentId,
    event_type_id: rec.event_type_id,
    time_zone: rec.time_zone,
    key_hint: hint,
    updated_at: rec.updated_at,
  };
}

export async function saveCalcomConfig(
  workspace: string,
  agentId: string,
  input: { api_key: string; event_type_id: number; time_zone?: string }
) {
  const id = keyFor(workspace, agentId);
  const record = calcomSchema.parse({
    id,
    workspace_id: workspace,
    agent_id: agentId,
    api_key: encryptSecret(input.api_key.trim()),
    event_type_id: Number(input.event_type_id),
    time_zone: (input.time_zone || 'Asia/Kolkata').trim(),
    updated_at: Date.now(),
  });
  await mutate(() => {
    configs = [...configs.filter(c => !(c.workspace_id === workspace && c.agent_id === agentId)), record];
  });
  return getCalcomPublicConfig(workspace, agentId);
}

export async function deleteCalcomConfig(workspace: string, agentId: string): Promise<boolean> {
  if (!getCalcomRecord(workspace, agentId)) return false;
  await mutate(() => {
    configs = configs.filter(c => !(c.workspace_id === workspace && c.agent_id === agentId));
  });
  return true;
}

export async function fetchCalcomSlots(
  workspace: string,
  agentId: string,
  startDate?: string,
  endDate?: string,
  signal?: AbortSignal
) {
  const rec = getCalcomRecord(workspace, agentId);
  if (!rec) throw new Error('CALCOM_NOT_CONFIGURED');

  const start = startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)
    ? `${startDate}T00:00:00Z`
    : new Date().toISOString();
  const end = endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)
    ? `${endDate}T23:59:59Z`
    : new Date(Date.now() + 3 * 86400000).toISOString();

  const res = await axios.get('https://api.cal.com/v2/slots/available', {
    params: {
      startTime: start,
      endTime: end,
      eventTypeId: rec.event_type_id,
      timeZone: rec.time_zone,
    },
    headers: {
      Authorization: `Bearer ${rec.api_key}`,
      'cal-api-version': '2024-08-13',
    },
    timeout: 10000,
    signal,
  });

  const rawSlots = res.data?.data?.slots || res.data?.slots || {};
  const flattened: string[] = [];
  for (const daySlots of Object.values(rawSlots)) {
    if (Array.isArray(daySlots)) {
      for (const s of daySlots) {
        const time = typeof s === 'string' ? s : (s as any)?.time;
        if (time) flattened.push(String(time));
      }
    }
  }

  return {
    mode: 'live_calcom',
    external_request: true,
    agent_id: agentId,
    event_type_id: rec.event_type_id,
    time_zone: rec.time_zone,
    available_slots: flattened.slice(0, 20),
    total_found: flattened.length,
  };
}

export async function bookCalcomMeeting(
  workspace: string,
  agentId: string,
  args: { start: string; attendee_name: string; attendee_email: string; attendee_phone?: string; time_zone?: string },
  signal?: AbortSignal
) {
  const rec = getCalcomRecord(workspace, agentId);
  if (!rec) throw new Error('CALCOM_NOT_CONFIGURED');

  const res = await axios.post(
    'https://api.cal.com/v2/bookings',
    {
      start: args.start,
      eventTypeId: rec.event_type_id,
      attendee: {
        name: args.attendee_name,
        email: args.attendee_email,
        timeZone: args.time_zone || rec.time_zone,
        ...(args.attendee_phone ? { phoneNumber: args.attendee_phone } : {}),
      },
    },
    {
      headers: {
        Authorization: `Bearer ${rec.api_key}`,
        'cal-api-version': '2024-08-13',
        'Content-Type': 'application/json',
      },
      timeout: 12000,
      signal,
    }
  );

  const booking = res.data?.data || res.data;
  return {
    mode: 'live_calcom',
    external_request: true,
    agent_id: agentId,
    booked: true,
    booking_uid: booking?.uid || booking?.id || '',
    start: booking?.start || args.start,
    status: booking?.status || 'accepted',
  };
}
