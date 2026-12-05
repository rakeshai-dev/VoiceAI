import { deleteCalcomConfig, getCalcomPublicConfig, saveCalcomConfig } from '../src/services/calcom';
import { conversationTools } from '../src/services/conversation_tools';

describe('Real Cal.com per-agent integration', () => {
  const ws = 'ws_calcom_unit_' + Date.now();
  const agentA: any = {
    id: 'agent_clinic_a',
    name: 'Clinic A',
    role: 'Support',
    avatar: '🎧',
    voice_id: 'voice-1',
    llm_model: 'openrouter/openrouter/free',
    llm_temperature: 0.3,
    system_prompt: 'Helpful assistant',
    assigned_tools: ['get_weather'],
    greeting: 'Hello!',
  };
  const agentB: any = { ...agentA, id: 'agent_sales_b', name: 'Sales B' };

  afterEach(async () => {
    await deleteCalcomConfig(ws, agentA.id);
    await deleteCalcomConfig(ws, agentB.id);
  });

  test('isolates Cal.com credentials and tools per individual agent', async () => {
    expect(getCalcomPublicConfig(ws, agentA.id).configured).toBe(false);
    expect(conversationTools(ws, agentA).some(t => t.name === 'calcom_check_slots')).toBe(false);

    const saved = await saveCalcomConfig(ws, agentA.id, {
      api_key: 'cal_live_secret_token_9876543210',
      event_type_id: 123456,
      time_zone: 'Asia/Kolkata',
    });

    expect(saved.configured).toBe(true);
    expect(saved.agent_id).toBe(agentA.id);
    expect(saved.key_hint).toBe('cal_li…3210');
    expect(JSON.stringify(saved)).not.toContain('9876543210');

    // Agent A gets its Cal.com tools
    expect(conversationTools(ws, agentA).some(t => t.name === 'calcom_check_slots')).toBe(true);
    expect(conversationTools(ws, agentA).some(t => t.name === 'calcom_book_meeting')).toBe(true);

    // Agent B in the SAME workspace does NOT inherit Agent A's calendar
    expect(getCalcomPublicConfig(ws, agentB.id).configured).toBe(false);
    expect(conversationTools(ws, agentB).some(t => t.name === 'calcom_check_slots')).toBe(false);

    await deleteCalcomConfig(ws, agentA.id);
    expect(getCalcomPublicConfig(ws, agentA.id).configured).toBe(false);
  });
});
