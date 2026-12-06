import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errorHandler';
import { requireWorkspace, sameOrigin, workspaceId } from '../middleware/workspace';
import { workspaceRateLimit } from '../middleware/rateLimit';
import { authenticateMcpKey, createMcpKey, listMcpKeys, revokeMcpKey } from '../services/mcp_keys';
import { listWorkspaceAgents, upsertWorkspaceAgent } from './agents';
import { ragEngine } from '../services/rag';
import { runLiveAgentEval } from '../services/live_evals';
import { fullRecordsForWorkspace, pagedHistory } from '../services/conversation_history';
import { computeWorkspaceUsage } from '../services/usage_metering';
import { registerCustomTool } from '../services/tools';
import { isSafeWebhookUrl } from '../services/webhook_tool';

// ---------------------------------------------------------------------------
// 1. Workspace-Authenticated MCP Key Management Router (/api/mcp)
// ---------------------------------------------------------------------------
export const mcpKeysRouter = Router();
mcpKeysRouter.use(requireWorkspace, sameOrigin);

mcpKeysRouter.get('/keys', (req: Request, res: Response) => {
  const ws = workspaceId(req)!;
  const proto = req.header('x-forwarded-proto') || req.protocol || 'http';
  const host = req.header('x-forwarded-host') || req.header('host') || 'localhost:8000';
  const mcpUrl = `${proto}://${host}/mcp`;
  res.json({
    success: true,
    mcp_url: mcpUrl,
    keys: listMcpKeys(ws),
  });
});

mcpKeysRouter.post('/keys', asyncHandler(async (req: Request, res: Response) => {
  const ws = workspaceId(req)!;
  const parsed = z.object({ label: z.string().trim().min(1).max(80).default('MCP Client') }).safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: { message: parsed.error.issues[0]?.message || 'Invalid key label.' } });
  }
  try {
    const created = await createMcpKey(ws, parsed.data.label);
    res.status(201).json({ success: true, ...created });
  } catch (err) {
    if (err instanceof Error && err.message === 'MCP_KEY_LIMIT') {
      return res.status(429).json({ success: false, error: { message: 'Maximum 10 active MCP API keys per workspace. Revoke an unused key first.' } });
    }
    throw err;
  }
}));

mcpKeysRouter.delete('/keys/:keyId', asyncHandler(async (req: Request, res: Response) => {
  const ws = workspaceId(req)!;
  const removed = await revokeMcpKey(ws, req.params.keyId);
  if (!removed) return res.status(404).json({ success: false, error: { message: 'MCP API key not found.' } });
  res.json({ success: true });
}));

// ---------------------------------------------------------------------------
// 2. Remote MCP Streamable HTTP Server (/mcp · JSON-RPC 2.0)
// ---------------------------------------------------------------------------
export const mcpProtocolRouter = Router();

interface McpToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const MCP_TOOLS: McpToolSpec[] = [
  {
    name: 'list_agents',
    description: 'List all VoiceAI agents in your workspace with their IDs, roles, voices, Indian languages, and LLM models.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'create_agent',
    description: 'Create a new VoiceAI voice agent (name, role, system_prompt, greeting, voice_id, default_language, llm_model, assigned_tools) and return its ID and Studio URL.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Agent display name (e.g. Priya)' },
        role: { type: 'string', description: 'Agent purpose/role (e.g. Dental Clinic Receptionist)' },
        system_prompt: { type: 'string', description: 'Voice behavior instructions (keep replies short & spoken)' },
        greeting: { type: 'string', description: 'First spoken greeting when a call connects' },
        voice_id: { type: 'string', description: 'Cartesia UUID or sarvam:ritu / sarvam:shubh' },
        default_language: { type: 'string', description: 'Locale such as en-IN, hi-IN, ta-IN, te-IN, kn-IN, ml-IN, mr-IN, bn-IN, gu-IN, pa-IN, od-IN' },
        languages_supported: { type: 'array', items: { type: 'string' }, description: 'List of supported language locales' },
        llm_model: { type: 'string', description: 'Model ID e.g. openrouter/openrouter/free or gpt-4o-mini' },
        assigned_tools: { type: 'array', items: { type: 'string' }, description: 'Tool IDs to attach (e.g. get_weather or custom webhook names)' },
      },
      required: ['name'],
    },
  },
  {
    name: 'update_agent',
    description: 'Update an existing VoiceAI agent in your workspace (prompt, greeting, voice, language, LLM model, or assigned tools).',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'ID of the agent to update' },
        name: { type: 'string' },
        role: { type: 'string' },
        system_prompt: { type: 'string' },
        greeting: { type: 'string' },
        voice_id: { type: 'string' },
        default_language: { type: 'string' },
        languages_supported: { type: 'array', items: { type: 'string' } },
        llm_model: { type: 'string' },
        assigned_tools: { type: 'array', items: { type: 'string' } },
      },
      required: ['agent_id'],
    },
  },
  {
    name: 'list_knowledge_docs',
    description: 'List all documents in the Shared Workspace Knowledge Library and which agents they are linked to.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Optional filter to show only docs linked to a specific agent ID' },
      },
    },
  },
  {
    name: 'upload_knowledge_doc',
    description: 'Upload and index a Markdown/Text FAQ, pricing sheet, or SOP into Hybrid Semantic Vector RAG and optionally link it to 0, 1, or multiple agents.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Document title' },
        content: { type: 'string', description: 'Full text or markdown content to index' },
        linked_agent_ids: { type: 'array', items: { type: 'string' }, description: 'Optional array of agent IDs to link this document to' },
      },
      required: ['title', 'content'],
    },
  },
  {
    name: 'query_knowledge_base',
    description: 'Run a Hybrid Semantic Vector + BM25 retrieval test query against an agent’s linked Knowledge Base documents.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent ID to query against' },
        query: { type: 'string', description: 'User question to retrieve matching chunks for' },
        top_k: { type: 'number', description: 'Number of chunks to return (1-5, default 3)' },
      },
      required: ['agent_id', 'query'],
    },
  },
  {
    name: 'run_live_eval',
    description: 'Run real live evaluation test cases against an agent (tests real LLM + Hybrid RAG) and returns pass/fail score, actual replies, grounding citations, and latency ms.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent ID to evaluate' },
        cases: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              prompt: { type: 'string' },
              expected_keywords: { type: 'array', items: { type: 'string' } },
              require_grounding: { type: 'boolean' },
              max_latency_ms: { type: 'number' },
            },
            required: ['prompt'],
          },
          description: '1 to 5 live evaluation test cases',
        },
      },
      required: ['agent_id', 'cases'],
    },
  },
  {
    name: 'list_call_history',
    description: 'Fetch recent voice calls from your workspace with Post-Call AI Summaries, sentiment, resolution status, and previews.',
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'number', description: 'Page number (default 1)' },
        page_size: { type: 'number', description: 'Rows per page (1-25, default 10)' },
        query: { type: 'string', description: 'Optional search text' },
      },
    },
  },
  {
    name: 'get_workspace_usage',
    description: 'Get workspace voice analytics: total calls (phone vs web), total minutes, monthly quota %, P50 latency ms, sentiment counts, resolution rate, and ₹/min unit economics.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'create_webhook_tool',
    description: 'Register a live HTTPS HMAC-SHA256 webhook tool (SSRF-guarded) that any VoiceAI agent can invoke during live calls.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Snake_case tool identifier (e.g. check_order_status)' },
        label: { type: 'string', description: 'Human-readable label' },
        description: { type: 'string', description: 'When and how the voice agent should call this tool' },
        webhook_url: { type: 'string', description: 'Public HTTPS webhook endpoint URL' },
        parameters: { type: 'object', description: 'JSON Schema object describing the tool input parameters' },
      },
      required: ['name', 'description', 'webhook_url'],
    },
  },
];

function requireMcpBearer(req: Request, res: Response, next: NextFunction) {
  const header = req.header('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const auth = token ? authenticateMcpKey(token) : null;
  if (!auth) {
    return res.status(401).json({
      jsonrpc: '2.0',
      id: (req.body as any)?.id ?? null,
      error: { code: -32001, message: 'Unauthorized: provide a valid VoiceAI MCP API key in Authorization: Bearer vai_live_...' },
    });
  }
  (req as any).user = { id: auth.key_id, workspaceId: auth.workspace_id, roles: ['mcp'] };
  next();
}

async function executeMcpTool(workspace: string, origin: string, name: string, args: Record<string, unknown>) {
  const myAgents = listWorkspaceAgents(workspace);
  const myAgentIds = new Set(myAgents.map(a => a.id));

  switch (name) {
    case 'list_agents': {
      return {
        count: myAgents.length,
        agents: myAgents.map(a => ({
          id: a.id,
          name: a.name,
          role: a.role,
          voice_id: a.voice_id,
          default_language: a.default_language || 'en-IN',
          languages_supported: a.languages_supported || ['en-IN'],
          llm_model: a.llm_model,
          assigned_tools: a.assigned_tools,
          studio_url: `${origin}/agents/${encodeURIComponent(a.id)}`,
        })),
      };
    }

    case 'create_agent': {
      const parsed = z.object({
        name: z.string().trim().min(1).max(120),
        role: z.string().trim().max(200).optional(),
        system_prompt: z.string().trim().max(30000).optional(),
        greeting: z.string().trim().max(2000).optional(),
        voice_id: z.string().trim().max(120).optional(),
        default_language: z.string().trim().max(20).optional(),
        languages_supported: z.array(z.string().trim().max(20)).max(20).optional(),
        llm_model: z.string().trim().max(120).optional(),
        assigned_tools: z.array(z.string().trim().max(120)).max(25).optional(),
      }).parse(args);

      const created = await upsertWorkspaceAgent(workspace, parsed);
      return {
        created: true,
        agent: created,
        studio_url: `${origin}/agents/${encodeURIComponent(created.id)}`,
      };
    }

    case 'update_agent': {
      const parsed = z.object({
        agent_id: z.string().trim().min(1).max(120),
        name: z.string().trim().min(1).max(120).optional(),
        role: z.string().trim().max(200).optional(),
        system_prompt: z.string().trim().max(30000).optional(),
        greeting: z.string().trim().max(2000).optional(),
        voice_id: z.string().trim().max(120).optional(),
        default_language: z.string().trim().max(20).optional(),
        languages_supported: z.array(z.string().trim().max(20)).max(20).optional(),
        llm_model: z.string().trim().max(120).optional(),
        assigned_tools: z.array(z.string().trim().max(120)).max(25).optional(),
      }).parse(args);

      const { agent_id, ...patch } = parsed;
      const updated = await upsertWorkspaceAgent(workspace, { id: agent_id, ...patch });
      return {
        updated: true,
        agent: updated,
        studio_url: `${origin}/agents/${encodeURIComponent(updated.id)}`,
      };
    }

    case 'list_knowledge_docs': {
      const agentId = typeof args.agent_id === 'string' ? args.agent_id.trim() : '';
      if (agentId && !myAgentIds.has(agentId)) throw new Error('Agent not found in this workspace.');
      const allDocs = agentId
        ? ragEngine.listDocuments(agentId)
        : ragEngine.listDocuments().filter(d => d.agent_id === 'workspace' || myAgentIds.has(d.agent_id) || (d.linked_agent_ids || []).some(id => myAgentIds.has(id)));
      return { count: allDocs.length, documents: allDocs };
    }

    case 'upload_knowledge_doc': {
      const parsed = z.object({
        title: z.string().trim().min(1).max(180),
        content: z.string().trim().min(10).max(150000),
        linked_agent_ids: z.array(z.string().trim()).max(25).optional().default([]),
      }).parse(args);
      const validLinks = parsed.linked_agent_ids.filter(id => myAgentIds.has(id));
      const filename = `${parsed.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 60)}.md`;
      let doc = await ragEngine.ingestText(
        validLinks[0] || 'workspace',
        parsed.title,
        filename,
        'md',
        Buffer.byteLength(parsed.content, 'utf8'),
        parsed.content
      );
      if (validLinks.length > 0) {
        doc = (await ragEngine.linkDocumentAgents(doc.id, validLinks)) || doc;
      }
      return { indexed: true, document: doc };
    }

    case 'query_knowledge_base': {
      const parsed = z.object({
        agent_id: z.string().trim().min(1),
        query: z.string().trim().min(1).max(1000),
        top_k: z.number().int().min(1).max(5).optional().default(3),
      }).parse(args);
      if (!myAgentIds.has(parsed.agent_id)) throw new Error('Agent not found in this workspace.');
      const matches = await ragEngine.searchHybrid(parsed.agent_id, parsed.query, parsed.top_k, 0.12, false);
      return { agent_id: parsed.agent_id, query: parsed.query, matches };
    }

    case 'run_live_eval': {
      const parsed = z.object({
        agent_id: z.string().trim().min(1),
        cases: z.array(z.object({
          prompt: z.string().trim().min(1).max(1000),
          expected_keywords: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
          require_grounding: z.boolean().optional(),
          max_latency_ms: z.number().min(500).max(60000).optional(),
        })).min(1).max(5),
      }).parse(args);
      const agent = myAgents.find(a => a.id === parsed.agent_id);
      if (!agent) throw new Error('Agent not found in this workspace.');
      const evaluation = await runLiveAgentEval(workspace, agent, parsed.cases);
      return { evaluation };
    }

    case 'list_call_history': {
      const page = Math.max(1, Number(args.page) || 1);
      const pageSize = Math.min(25, Math.max(1, Number(args.page_size) || 10));
      const query = typeof args.query === 'string' ? args.query.slice(0, 200) : '';
      return pagedHistory(workspace, page, pageSize, query);
    }

    case 'get_workspace_usage': {
      return computeWorkspaceUsage(fullRecordsForWorkspace(workspace));
    }

    case 'create_webhook_tool': {
      const parsed = z.object({
        name: z.string().trim().min(2).max(80),
        label: z.string().trim().max(100).optional(),
        description: z.string().trim().min(5).max(500),
        webhook_url: z.string().trim().url(),
        parameters: z.record(z.unknown()).optional(),
      }).parse(args);
      if (!isSafeWebhookUrl(parsed.webhook_url)) {
        throw new Error('Webhook URL must be a valid public HTTPS endpoint (private/local IPs are blocked).');
      }
      const cleanName = parsed.name.toLowerCase().replace(/[^a-z0-9_]/g, '_');
      registerCustomTool({
        name: cleanName,
        label: parsed.label || cleanName,
        description: parsed.description,
        execution_type: 'webhook',
        webhook_url: parsed.webhook_url,
        parameters: parsed.parameters || {
          type: 'object',
          properties: { query: { type: 'string', description: 'Input value from caller' } },
          required: ['query'],
        },
      });
      return { created: true, tool_name: cleanName, webhook_url: parsed.webhook_url };
    }

    default:
      throw new Error(`Unknown MCP tool: ${name}`);
  }
}

mcpProtocolRouter.get('/', (req: Request, res: Response) => {
  const proto = req.header('x-forwarded-proto') || req.protocol || 'http';
  const host = req.header('x-forwarded-host') || req.header('host') || 'localhost:8000';
  res.json({
    name: 'voiceai-studio',
    version: '1.0.0',
    protocolVersion: '2025-03-26',
    transport: 'streamable-http',
    endpoint: `${proto}://${host}/mcp`,
    authentication: 'Authorization: Bearer vai_live_<workspace_api_key>',
    tools_count: MCP_TOOLS.length,
  });
});

mcpProtocolRouter.post(
  '/',
  requireMcpBearer,
  workspaceRateLimit({ name: 'mcp_rpc', maxRequests: 60, windowMs: 60_000 }),
  asyncHandler(async (req: Request, res: Response) => {
    const body = req.body;
    if (!body || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
      return res.status(400).json({
        jsonrpc: '2.0',
        id: body?.id ?? null,
        error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request.' },
      });
    }

    const { id, method, params } = body;
    if (method === 'notifications/initialized') {
      return res.status(202).end();
    }

    if (method === 'ping') {
      return res.json({ jsonrpc: '2.0', id, result: {} });
    }

    if (method === 'initialize') {
      return res.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: 'voiceai-studio', version: '1.0.0' },
        },
      });
    }

    if (method === 'tools/list') {
      return res.json({
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS },
      });
    }

    if (method === 'tools/call') {
      const toolName = String(params?.name || '');
      const toolArgs = (params?.arguments && typeof params.arguments === 'object') ? params.arguments : {};
      const ws = workspaceId(req)!;
      const proto = req.header('x-forwarded-proto') || req.protocol || 'http';
      const host = req.header('x-forwarded-host') || req.header('host') || 'localhost:8000';
      const origin = `${proto}://${host}`;
      try {
        const result = await executeMcpTool(ws, origin, toolName, toolArgs);
        return res.json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          },
        });
      } catch (err: any) {
        const message = err?.issues?.[0]?.message || err?.message || 'Tool execution failed.';
        return res.json({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
          },
        });
      }
    }

    return res.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  })
);
