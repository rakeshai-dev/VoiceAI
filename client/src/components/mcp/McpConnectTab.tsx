import React, { useCallback, useEffect, useState } from 'react';
import { IconCopy, IconRefresh, IconShieldCheck, IconTrash, IconZap } from '../common/Icons';
import { useToast } from '../common/Toast';

interface McpKeyItem {
  id: string;
  label: string;
  key_prefix: string;
  created_at: number;
  last_used_at: number | null;
  request_count: number;
}

const MCP_TOOLS_CATALOG = [
  { name: 'list_agents', desc: 'List all workspace agents, voices, Indian locales & LLM models' },
  { name: 'create_agent', desc: 'Create a complete voice agent (prompt, greeting, voice, language)' },
  { name: 'update_agent', desc: 'Update an existing agent’s prompt, voice, tools, or model' },
  { name: 'upload_knowledge_doc', desc: 'Index FAQ / SOP text into Hybrid Vector RAG & link to agents' },
  { name: 'query_knowledge_base', desc: 'Test Hybrid Semantic Vector + BM25 retrieval against an agent' },
  { name: 'run_live_eval', desc: 'Execute real LLM + RAG test cases with keyword & latency assertions' },
  { name: 'list_call_history', desc: 'Read transcripts, Post-Call AI Summaries, sentiment & leads' },
  { name: 'get_workspace_usage', desc: 'Fetch total calls, voice minutes, quota % & ₹/min unit economics' },
  { name: 'create_webhook_tool', desc: 'Register an SSRF-guarded HMAC-SHA256 HTTPS webhook tool' },
];

export function McpConnectTab() {
  const [keys, setKeys] = useState<McpKeyItem[]>([]);
  const [mcpUrl, setMcpUrl] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [label, setLabel] = useState<string>('Antigravity / Claude Code');
  const [busy, setBusy] = useState<boolean>(false);
  const [newKeyOnce, setNewKeyOnce] = useState<string>('');
  const [confirmRevokeId, setConfirmRevokeId] = useState<string>('');
  const [testResult, setTestResult] = useState<string>('');
  const { pushToast } = useToast();

  const loadKeys = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/mcp/keys');
      if (!res.ok) throw new Error('Could not load MCP API keys.');
      const data = await res.json();
      setKeys(data.keys || []);
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      setMcpUrl(origin ? `${origin}/mcp` : data.mcp_url || '/mcp');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to load MCP keys', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  const handleGenerateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/mcp/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: label.trim() || 'MCP Client' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Could not generate MCP key.');
      setNewKeyOnce(data.api_key);
      setLabel('Cursor / ChatGPT');
      pushToast('MCP API key created — copy it now (shown only once)', 'success');
      await loadKeys();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to create MCP key', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (keyId: string, keyLabel: string) => {
    if (confirmRevokeId !== keyId) {
      setConfirmRevokeId(keyId);
      setTimeout(() => setConfirmRevokeId(prev => (prev === keyId ? '' : prev)), 4000);
      return;
    }
    setConfirmRevokeId('');
    try {
      const res = await fetch(`/api/mcp/keys/${encodeURIComponent(keyId)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Could not revoke key.');
      pushToast(`Revoked MCP key "${keyLabel}"`, 'success');
      await loadKeys();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Revoke failed', 'error');
    }
  };

  const handleTestLiveMcp = async () => {
    if (!newKeyOnce) {
      pushToast('Generate a new key above first to run a live authenticated MCP handshake test.', 'info');
      return;
    }
    setBusy(true);
    setTestResult('');
    try {
      const res = await fetch('/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${newKeyOnce}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error?.message || 'MCP handshake failed.');
      const count = data.result?.tools?.length || 0;
      setTestResult(`200 OK · MCP Streamable HTTP verified · ${count} workspace tools exposed`);
      pushToast(`Live MCP verified (${count} tools ready)`, 'success');
      await loadKeys();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Live MCP test failed.';
      setTestResult(`Error: ${msg}`);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  const configSnippet = JSON.stringify(
    {
      mcpServers: {
        voiceai: {
          url: mcpUrl || 'https://your-app.onrender.com/mcp',
          headers: {
            Authorization: `Bearer ${newKeyOnce || 'vai_live_YOUR_WORKSPACE_API_KEY'}`,
          },
        },
      },
    },
    null,
    2
  );

  const copyText = (text: string, msg: string) => {
    navigator.clipboard.writeText(text);
    pushToast(msg, 'success');
  };

  return (
    <div className="analytics-page">
      <div className="analytics-header-banner">
        <div className="header-text-block">
          <div className="header-badge-tag" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <IconZap size={13} color="var(--studio-accent)" />
            <span>Remote MCP Server · Streamable HTTP (JSON-RPC 2.0)</span>
          </div>
          <h1 className="header-title">MCP Connect</h1>
          <p className="header-subtitle">
            Connect Claude Code, Antigravity, Cursor, ChatGPT, or Gemini directly to your VoiceAI workspace to create agents, upload knowledge, and run live evals automatically.
          </p>
        </div>
        <div className="header-actions">
          <button className="btn btn-outline" onClick={() => void loadKeys()} disabled={loading} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
            <IconRefresh size={14} />
            <span>Refresh Keys</span>
          </button>
        </div>
      </div>

      {/* Endpoint & Security Strip */}
      <div className="analytics-kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        <div className="analytics-kpi-card">
          <div className="kpi-icon-wrap" style={{ background: 'rgba(var(--studio-success-rgb), 0.12)', color: 'var(--studio-success)' }}>
            <IconShieldCheck size={20} color="var(--studio-success)" />
          </div>
          <div className="kpi-content">
            <span className="kpi-label">MCP Server Status</span>
            <span className="kpi-value" style={{ fontSize: '1.1rem', color: 'var(--studio-success)' }}>Active · SHA-256 Auth</span>
            <span className="kpi-subtext">Scoped to your workspace only</span>
          </div>
        </div>
        <div className="analytics-kpi-card">
          <div className="kpi-icon-wrap" style={{ background: 'rgba(var(--studio-accent-rgb), 0.12)', color: 'var(--studio-accent)' }}>
            <IconZap size={20} color="var(--studio-accent)" />
          </div>
          <div className="kpi-content">
            <span className="kpi-label">Exposed MCP Tools</span>
            <span className="kpi-value">10</span>
            <span className="kpi-subtext">Safe-by-default (no destructive delete)</span>
          </div>
        </div>
        <div className="analytics-kpi-card">
          <div className="kpi-icon-wrap" style={{ background: 'rgba(var(--studio-accent-rgb), 0.12)', color: 'var(--studio-accent)' }}>
            <IconShieldCheck size={20} color="var(--studio-accent)" />
          </div>
          <div className="kpi-content">
            <span className="kpi-label">Active API Keys</span>
            <span className="kpi-value">{keys.length} / 10</span>
            <span className="kpi-subtext">60 req/min per-workspace limit</span>
          </div>
        </div>
      </div>

      {/* Main 2-Column Layout */}
      <div className="telephony-main-grid" style={{ alignItems: 'start' }}>
        {/* Left: Generate & Manage Keys */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem', minWidth: 0 }}>
          <form onSubmit={handleGenerateKey} className="detail-section-card">
            <h3 style={{ margin: '0 0 0.3rem', fontSize: '1rem', fontWeight: 700 }}>Step 1 · Generate Workspace MCP API Key</h3>
            <p style={{ margin: '0 0 0.85rem', fontSize: '0.82rem', color: 'var(--studio-secondary)' }}>
              Keys are stored as one-way SHA-256 hashes in MongoDB. The raw key is shown only once at creation.
            </p>
            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
              <input
                className="form-input"
                style={{ flex: '1 1 200px' }}
                placeholder="Key label (e.g. Claude Code, Antigravity)"
                value={label}
                onChange={e => setLabel(e.target.value)}
                maxLength={80}
                required
              />
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Generating…' : '+ Generate MCP Key'}
              </button>
            </div>

            {newKeyOnce && (
              <div className="pill-emerald" style={{ marginTop: '0.85rem', padding: '0.8rem 0.9rem', borderRadius: '8px', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: '0.8rem' }}>Copy your new MCP API key now (shown once):</strong>
                  <div style={{ display: 'flex', gap: '0.4rem' }}>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => copyText(newKeyOnce, 'MCP API key copied')}>
                      <IconCopy size={12} /> Copy Key
                    </button>
                    <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void handleTestLiveMcp()}>
                      Test Live /mcp
                    </button>
                  </div>
                </div>
                <code style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem', wordBreak: 'break-all' }}>{newKeyOnce}</code>
                {testResult && <span style={{ fontSize: '0.78rem', fontWeight: 600 }}>{testResult}</span>}
              </div>
            )}
          </form>

          <div className="detail-section-card">
            <h3 style={{ margin: '0 0 0.75rem', fontSize: '1rem', fontWeight: 700 }}>Active Workspace MCP Keys ({keys.length})</h3>
            {loading ? (
              <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--studio-secondary)' }}>Loading keys…</p>
            ) : keys.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--studio-secondary)' }}>No MCP keys yet. Generate one above to connect Antigravity, Claude Code, Cursor, or ChatGPT.</p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="call-history-table" style={{ width: '100%' }}>
                  <thead>
                    <tr>
                      <th>Label</th>
                      <th>Key Prefix</th>
                      <th>Requests</th>
                      <th>Last Used</th>
                      <th style={{ textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {keys.map(k => (
                      <tr key={k.id}>
                        <td style={{ fontWeight: 600 }}>{k.label}</td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>{k.key_prefix}</td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>{k.request_count}</td>
                        <td style={{ fontSize: '0.78rem', color: 'var(--studio-secondary)' }}>
                          {k.last_used_at ? new Date(k.last_used_at).toLocaleString() : 'Never'}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className={confirmRevokeId === k.id ? 'btn btn-danger btn-sm' : 'btn-delete-row'}
                            onClick={() => void handleRevoke(k.id, k.label)}
                            title={confirmRevokeId === k.id ? 'Click again to revoke' : 'Revoke key'}
                          >
                            {confirmRevokeId === k.id ? 'Confirm?' : <IconTrash size={14} />}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Right: Copyable Client Config & Exposed Tools */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem', minWidth: 0 }}>
          <div className="detail-section-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.65rem', flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700 }}>Step 2 · Connect Your AI IDE / LLM</h3>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => copyText(configSnippet, 'MCP config JSON copied')}>
                <IconCopy size={13} /> Copy JSON Config
              </button>
            </div>
            <p style={{ margin: '0 0 0.65rem', fontSize: '0.82rem', color: 'var(--studio-secondary)' }}>
              Paste into <strong>Antigravity, Claude Code, Cursor, or ChatGPT MCP</strong> settings:
            </p>
            <pre style={{ margin: 0, padding: '0.9rem 1rem', borderRadius: '8px', background: '#0f172a', color: '#e2e8f0', fontFamily: 'var(--font-mono)', fontSize: '0.78rem', overflowX: 'auto' }}>
              {configSnippet}
            </pre>
            <div style={{ marginTop: '0.75rem', padding: '0.65rem 0.85rem', borderRadius: '8px', background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: '0.8rem', color: '#334155' }}>
              <strong>Try prompting your AI:</strong> &ldquo;Create a Hindi + English dental clinic voice agent named Priya in VoiceAI, upload a 24-hour cancellation policy to her Knowledge Base, and run 2 live evals on her.&rdquo;
            </div>
          </div>

          <div className="detail-section-card">
            <h3 style={{ margin: '0 0 0.65rem', fontSize: '1rem', fontWeight: 700 }}>Available VoiceAI MCP Tools</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
              {MCP_TOOLS_CATALOG.map(tool => (
                <div key={tool.name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '0.75rem', padding: '0.45rem 0.65rem', borderRadius: '6px', background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: '0.8rem' }}>
                  <code style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, color: '#4f46e5', whiteSpace: 'nowrap' }}>{tool.name}</code>
                  <span style={{ color: '#475569', textAlign: 'right' }}>{tool.desc}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
