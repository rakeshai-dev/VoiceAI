import express from 'express';
import request from 'supertest';
import { mcpProtocolRouter } from '../src/routes/mcp';
import { createMcpKey, getStoredMcpKeyRecord, revokeMcpKey } from '../src/services/mcp_keys';

describe('VoiceAI Remote MCP Server (/mcp)', () => {
  const app = express();
  app.use(express.json());
  app.use('/mcp', mcpProtocolRouter);

  test('stores only SHA-256 key hash, rejects invalid/revoked keys, and isolates workspaces', async () => {
    const wsA = `ws_mcp_a_${Date.now()}`;
    const wsB = `ws_mcp_b_${Date.now()}`;
    const keyA = await createMcpKey(wsA, 'Claude Code A');
    const keyB = await createMcpKey(wsB, 'Cursor B');

    try {
      // Stored record must NEVER contain plaintext key
      const stored = getStoredMcpKeyRecord(wsA, keyA.record.id);
      expect(stored).toBeDefined();
      expect(stored!.key_hash).toHaveLength(64);
      expect(stored!.key_hash).not.toContain(keyA.api_key);
      expect(JSON.stringify(stored)).not.toContain(keyA.api_key);

      // 401 on missing or forged Bearer token
      const noAuth = await request(app).post('/mcp').send({ jsonrpc: '2.0', id: 1, method: 'initialize' });
      expect(noAuth.status).toBe(401);

      const badAuth = await request(app)
        .post('/mcp')
        .set('Authorization', 'Bearer vai_live_invalid_token_12345678901234567890')
        .send({ jsonrpc: '2.0', id: 1, method: 'initialize' });
      expect(badAuth.status).toBe(401);

      // Valid MCP initialize + tools/list
      const initRes = await request(app)
        .post('/mcp')
        .set('Authorization', `Bearer ${keyA.api_key}`)
        .send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      expect(initRes.status).toBe(200);
      expect(initRes.body.result.protocolVersion).toBe('2025-03-26');

      const listTools = await request(app)
        .post('/mcp')
        .set('Authorization', `Bearer ${keyA.api_key}`)
        .send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
      expect(listTools.status).toBe(200);
      expect(listTools.body.result.tools.length).toBe(10);

      // Create an agent in Workspace A via MCP
      const createRes = await request(app)
        .post('/mcp')
        .set('Authorization', `Bearer ${keyA.api_key}`)
        .send({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'create_agent',
            arguments: {
              name: 'Priya MCP',
              role: 'Dental Clinic Receptionist',
              default_language: 'hi-IN',
              greeting: 'Namaste! I am Priya.',
              system_prompt: 'Help dental patients book consultations concisely.',
            },
          },
        });
      expect(createRes.status).toBe(200);
      const createdPayload = JSON.parse(createRes.body.result.content[0].text);
      expect(createdPayload.created).toBe(true);
      const createdAgentId = createdPayload.agent.id;

      // Upload a Knowledge Base doc linked to Priya and query it via Hybrid RAG
      const docRes = await request(app)
        .post('/mcp')
        .set('Authorization', `Bearer ${keyA.api_key}`)
        .send({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'upload_knowledge_doc',
            arguments: {
              title: 'Dental Clinic Cancellation Policy',
              content: 'Patients can cancel or reschedule dental appointments free of charge up to 24 hours before the visit.',
              linked_agent_ids: [createdAgentId],
            },
          },
        });
      expect(docRes.status).toBe(200);
      expect(JSON.parse(docRes.body.result.content[0].text).indexed).toBe(true);

      const queryRes = await request(app)
        .post('/mcp')
        .set('Authorization', `Bearer ${keyA.api_key}`)
        .send({
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: {
            name: 'query_knowledge_base',
            arguments: { agent_id: createdAgentId, query: 'What is the cancellation window?' },
          },
        });
      expect(queryRes.status).toBe(200);
      const queryPayload = JSON.parse(queryRes.body.result.content[0].text);
      expect(queryPayload.matches.length).toBeGreaterThan(0);

      // Cross-workspace isolation: Workspace B CANNOT see or update Workspace A's agent
      const listB = await request(app)
        .post('/mcp')
        .set('Authorization', `Bearer ${keyB.api_key}`)
        .send({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'list_agents', arguments: {} } });
      const listBPayload = JSON.parse(listB.body.result.content[0].text);
      expect(listBPayload.agents.some((a: any) => a.id === createdAgentId)).toBe(false);

      const updateB = await request(app)
        .post('/mcp')
        .set('Authorization', `Bearer ${keyB.api_key}`)
        .send({
          jsonrpc: '2.0',
          id: 7,
          method: 'tools/call',
          params: { name: 'update_agent', arguments: { agent_id: createdAgentId, name: 'Hacked' } },
        });
      expect(updateB.body.result.isError).toBe(true);

      // Revoking Key A immediately blocks future MCP calls
      expect(await revokeMcpKey(wsA, keyA.record.id)).toBe(true);
      const afterRevoke = await request(app)
        .post('/mcp')
        .set('Authorization', `Bearer ${keyA.api_key}`)
        .send({ jsonrpc: '2.0', id: 8, method: 'ping' });
      expect(afterRevoke.status).toBe(401);
    } finally {
      await revokeMcpKey(wsA, keyA.record.id);
      await revokeMcpKey(wsB, keyB.record.id);
    }
  });
});
