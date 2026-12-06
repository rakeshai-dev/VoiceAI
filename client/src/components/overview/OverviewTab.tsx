import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Agent } from '../../types';
import { PersonaAvatar } from '../common/Icons';

interface OverviewTabProps {
  agents: Agent[];
  onSelectAgent: (agent: Agent) => void;
  onCreateAgent: () => void;
}

interface UsageData {
  total_calls: number;
  phone_calls: number;
  web_calls: number;
  total_turns: number;
  total_minutes: number;
  monthly_quota_minutes: number;
  quota_used_pct: number;
  estimated_cost_inr: number;
  avg_cost_per_min_inr: number;
  p50_turn_latency_ms: number | null;
  resolution_rate_pct: number | null;
}

interface RecentCall {
  id: string;
  agent_name: string;
  channel?: string;
  started_at: number;
  updated_at: number;
  preview: string;
  processing_ms: number | null;
  analysis?: { sentiment: 'positive' | 'neutral' | 'negative'; resolution: string; summary: string };
}

export function OverviewTab({ agents, onSelectAgent, onCreateAgent }: OverviewTabProps) {
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [recentCalls, setRecentCalls] = useState<RecentCall[]>([]);
  const [livekitReady, setLivekitReady] = useState<{ reachable: boolean; inbound: number; outbound: number }>({ reachable: false, inbound: 0, outbound: 0 });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      fetch('/api/conversations/usage', { signal: controller.signal }).then(r => r.ok ? r.json() : null).catch(() => null),
      fetch('/api/conversations/history?page=1&page_size=5', { signal: controller.signal }).then(r => r.ok ? r.json() : null).catch(() => null),
      fetch('/api/livekit/status', { signal: controller.signal }).then(r => r.ok ? r.json() : null).catch(() => null),
    ]).then(([usageRes, histRes, lkRes]) => {
      if (controller.signal.aborted) return;
      if (usageRes?.usage) setUsage(usageRes.usage);
      if (Array.isArray(histRes?.conversations)) setRecentCalls(histRes.conversations);
      if (lkRes?.sip) {
        setLivekitReady({
          reachable: !!lkRes.sip.reachable,
          inbound: (lkRes.sip.inbound || []).length,
          outbound: (lkRes.sip.outbound || []).length,
        });
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, []);

  const sentimentClass = (s?: string) => s === 'positive' ? 'pill-emerald' : s === 'negative' ? 'pill-rose' : 'pill-amber';
  const resolutionClass = (r?: string) => r === 'resolved' ? 'pill-emerald' : r === 'escalated' ? 'pill-rose' : 'pill-amber';

  return (
    <section className="overview-page">
      {/* Header */}
      <header className="analytics-header-banner" style={{ marginBottom: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <h1 className="header-title" style={{ margin: 0 }}>Workspace Overview</h1>
          <span className={livekitReady.reachable ? 'pill-emerald' : 'pill-amber'} style={{ padding: '0.22rem 0.65rem', borderRadius: '999px', fontSize: '0.76rem' }}>
            ● {livekitReady.reachable ? `LiveKit India South · Connected (${livekitReady.inbound} in / ${livekitReady.outbound} out)` : 'LiveKit SIP Standby'}
          </span>
        </div>
        <div className="header-actions" style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap' }}>
          <Link to="/telephony" className="btn btn-outline">Attach +91 Number</Link>
          <button className="btn btn-primary" onClick={onCreateAgent}>+ New Agent</button>
        </div>
      </header>

      {/* 4 Compact KPI Cards */}
      <div className="overview-kpi-grid">
        <div className="overview-kpi-card">
          <div className="overview-kpi-top">
            <span>Total Calls</span>
            <span className="pill-emerald" style={{ padding: '0.12rem 0.45rem', borderRadius: '999px', fontSize: '0.7rem' }}>Live</span>
          </div>
          <div className="overview-kpi-num">{loading ? '—' : (usage?.total_calls ?? 0)}</div>
          <div className="overview-kpi-sub">{usage ? `${usage.phone_calls} phone · ${usage.web_calls} web` : 'Across all channels'}</div>
        </div>

        <div className="overview-kpi-card">
          <div className="overview-kpi-top">
            <span>Median Latency P50</span>
            <span className="pill-emerald" style={{ padding: '0.12rem 0.45rem', borderRadius: '999px', fontSize: '0.7rem' }}>
              {usage?.p50_turn_latency_ms && usage.p50_turn_latency_ms <= 1200 ? 'Fast' : 'Measured'}
            </span>
          </div>
          <div className="overview-kpi-num">{usage?.p50_turn_latency_ms ? `${usage.p50_turn_latency_ms} ms` : '—'}</div>
          <div className="overview-kpi-sub">Cartesia WS · Streaming PCM</div>
        </div>

        <div className="overview-kpi-card">
          <div className="overview-kpi-top">
            <span>Monthly Voice Quota</span>
            <span style={{ color: '#4f46e5', fontFamily: 'var(--font-mono)', fontSize: '0.74rem' }}>{usage?.quota_used_pct ?? 0}%</span>
          </div>
          <div className="overview-kpi-num">
            {usage ? `${usage.total_minutes} / ${usage.monthly_quota_minutes} m` : '0 / 500 m'}
          </div>
          <div className="overview-quota-bar">
            <div className="overview-quota-fill" style={{ width: `${Math.max(2, usage?.quota_used_pct ?? 0)}%` }} />
          </div>
        </div>

        <div className="overview-kpi-card">
          <div className="overview-kpi-top">
            <span>Est. Unit Cost</span>
            {usage?.resolution_rate_pct !== null && usage?.resolution_rate_pct !== undefined && (
              <span className="pill-emerald" style={{ padding: '0.12rem 0.45rem', borderRadius: '999px', fontSize: '0.7rem' }}>
                {usage.resolution_rate_pct}% resolved
              </span>
            )}
          </div>
          <div className="overview-kpi-num">₹{(usage?.estimated_cost_inr ?? 0).toFixed(2)}</div>
          <div className="overview-kpi-sub">₹{(usage?.avg_cost_per_min_inr ?? 0.96).toFixed(2)}/min blended</div>
        </div>
      </div>

      {/* Main Split: Recent Calls & Active Agents */}
      <div className="overview-split-grid">
        <div className="overview-card">
          <div className="overview-card-header">
            <h3>Recent Calls &amp; Post-Call Summaries</h3>
            <Link to="/history" style={{ fontSize: '0.8rem', fontWeight: 600, color: '#4f46e5', textDecoration: 'none' }}>View all calls →</Link>
          </div>
          {recentCalls.length === 0 ? (
            <p style={{ margin: 0, fontSize: '0.86rem', color: '#64748b' }}>
              No saved calls yet. Start a voice test with any agent or attach a +91 number to see post-call summaries here.
            </p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="call-history-table" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th>Channel</th>
                    <th>Agent</th>
                    <th>Sentiment</th>
                    <th>Outcome</th>
                    <th>Summary</th>
                  </tr>
                </thead>
                <tbody>
                  {recentCalls.map(call => (
                    <tr key={call.id}>
                      <td style={{ whiteSpace: 'nowrap', fontSize: '0.8rem', fontFamily: 'var(--font-mono)' }}>
                        {call.channel === 'phone' ? '+91 Phone' : call.channel === 'widget' ? 'Widget' : 'Web'}
                      </td>
                      <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{call.agent_name}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {call.analysis ? (
                          <span className={sentimentClass(call.analysis.sentiment)} style={{ padding: '0.12rem 0.5rem', borderRadius: '999px', fontSize: '0.72rem' }}>
                            {call.analysis.sentiment}
                          </span>
                        ) : <span style={{ color: '#94a3b8', fontSize: '0.76rem' }}>—</span>}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {call.analysis ? (
                          <span className={resolutionClass(call.analysis.resolution)} style={{ padding: '0.12rem 0.5rem', borderRadius: '999px', fontSize: '0.72rem' }}>
                            {call.analysis.resolution.replace(/_/g, ' ')}
                          </span>
                        ) : <span style={{ color: '#94a3b8', fontSize: '0.76rem' }}>—</span>}
                      </td>
                      <td style={{ fontSize: '0.82rem', color: '#475569', maxWidth: '300px' }}>
                        {(call.analysis?.summary || call.preview || 'No transcript yet').slice(0, 95)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="overview-card">
          <div className="overview-card-header">
            <h3>Active Voice Agents ({agents.length})</h3>
            <Link to="/agents" style={{ fontSize: '0.8rem', fontWeight: 600, color: '#4f46e5', textDecoration: 'none' }}>Manage →</Link>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
            {agents.slice(0, 6).map(agent => (
              <div
                key={agent.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  padding: '0.6rem 0.75rem',
                  borderRadius: '8px',
                  border: '1px solid #e2e8f0',
                  background: '#f8fafc',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', minWidth: 0 }}>
                  <PersonaAvatar name={agent.name} role={agent.role} size={32} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                      <strong style={{ fontSize: '0.88rem', color: '#0f172a' }}>{agent.name}</strong>
                      <span className="pill-emerald" style={{ padding: '0.06rem 0.42rem', borderRadius: '999px', fontSize: '0.66rem' }}>Live</span>
                    </div>
                    <div style={{ fontSize: '0.75rem', color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {agent.role} · {agent.default_language || 'en-IN'}
                    </div>
                  </div>
                </div>
                <button className="btn btn-outline btn-sm" onClick={() => onSelectAgent(agent)}>Test</button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
