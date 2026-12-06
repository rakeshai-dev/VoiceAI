// ============================================================================
// Production Telephony — LiveKit Cloud Indian (+91) BYO SIP Trunks
// Real inbound & outbound SIP trunk provisioning and live calling (no Twilio)
// ============================================================================

import React, { useState, useEffect, useCallback } from 'react';
import type { Agent } from '../../types';
import {
  IconPhone,
  IconPhoneIncoming,
  IconTrash,
  IconCopy,
  IconRefresh,
  IconShieldCheck,
  IconZap,
} from '../common/Icons';
import { useToast } from '../common/Toast';

interface TelephonyTabProps {
  agents: Agent[];
  onStartVoiceCall?: (agent: Agent) => void;
}

interface SipTrunkItem {
  sip_trunk_id: string;
  name: string;
  numbers: string[];
  address?: string;
}

interface LiveKitStatusState {
  configured: boolean;
  url: string;
  sip_uri_hint: string;
  reachable: boolean;
  inbound: SipTrunkItem[];
  outbound: SipTrunkItem[];
  error?: string;
}

export function TelephonyTab({ agents }: TelephonyTabProps) {
  const [livekitInfo, setLivekitInfo] = useState<LiveKitStatusState | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<string>('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string>('');
  const [copiedUri, setCopiedUri] = useState<boolean>(false);
  const { pushToast } = useToast();
  const [statusMessage, setStatusMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Attach Indian +91 BYO SIP Number form
  const [attachPhone, setAttachPhone] = useState<string>('+91');
  const [attachProvider, setAttachProvider] = useState<string>('Edesy');
  const [attachAgentId, setAttachAgentId] = useState<string>(agents[0]?.id || '');
  const [showOutboundFields, setShowOutboundFields] = useState<boolean>(false);
  const [attachSipHost, setAttachSipHost] = useState<string>('');
  const [attachSipUser, setAttachSipUser] = useState<string>('');
  const [attachSipPass, setAttachSipPass] = useState<string>('');

  // Live Outbound SIP Call form
  const [dialTrunkId, setDialTrunkId] = useState<string>('');
  const [dialAgentId, setDialAgentId] = useState<string>(agents[0]?.id || '');
  const [dialPhone, setDialPhone] = useState<string>('+91');

  useEffect(() => {
    if (!attachAgentId && agents[0]?.id) setAttachAgentId(agents[0].id);
    if (!dialAgentId && agents[0]?.id) setDialAgentId(agents[0].id);
  }, [agents, attachAgentId, dialAgentId]);

  const fetchLiveKit = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/livekit/status');
      if (!res.ok) throw new Error('Could not load LiveKit SIP status.');
      const data = await res.json();
      const outbound: SipTrunkItem[] = data.sip?.outbound || [];
      setLivekitInfo({
        configured: !!data.livekit?.configured,
        url: data.livekit?.url || '',
        sip_uri_hint: data.livekit?.sip_uri_hint || '',
        reachable: !!data.sip?.reachable,
        inbound: data.sip?.inbound || [],
        outbound,
        error: data.sip?.error,
      });
      if (outbound[0]?.sip_trunk_id) {
        setDialTrunkId((prev) => prev || outbound[0].sip_trunk_id);
      }
    } catch (err) {
      setStatusMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to load SIP status.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchLiveKit();
  }, [fetchLiveKit]);

  const handleCopySipUri = () => {
    if (!livekitInfo?.sip_uri_hint) return;
    navigator.clipboard.writeText(livekitInfo.sip_uri_hint);
    setCopiedUri(true);
    pushToast('LiveKit SIP URI copied to clipboard', 'success');
    setTimeout(() => setCopiedUri(false), 2000);
  };

  const handleAttachNumber = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetAgent = agents.find((a) => a.id === attachAgentId)?.id || agents[0]?.id;
    const cleanedPhone = attachPhone.replace(/\s+/g, '');
    if (!targetAgent || !/^\+[1-9]\d{7,14}$/.test(cleanedPhone)) {
      setStatusMessage({ kind: 'error', text: 'Enter a valid E.164 phone number (e.g. +918045678901) and select an agent.' });
      return;
    }

    setBusy(true);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/livekit/sip/attach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone_number: cleanedPhone,
          provider: attachProvider,
          agent_id: targetAgent,
          sip_address: showOutboundFields ? attachSipHost.trim() : '',
          auth_username: showOutboundFields ? attachSipUser.trim() : '',
          auth_password: showOutboundFields ? attachSipPass.trim() : '',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Could not attach SIP number.');

      setStatusMessage({
        kind: 'success',
        text: `Attached ${data.attached.phone_number} to ${data.attached.agent_name} (Inbound Trunk: ${data.attached.inbound_trunk_id}${data.attached.outbound_trunk_id ? ` · Outbound Trunk: ${data.attached.outbound_trunk_id}` : ''}). Point ${attachProvider}'s Inbound SIP URI to ${data.attached.sip_uri}.`,
      });
      if (data.attached.outbound_trunk_id) {
        setDialTrunkId(data.attached.outbound_trunk_id);
      }
      setAttachPhone('+91');
      setAttachSipPass('');
      await fetchLiveKit();
    } catch (err) {
      setStatusMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to attach +91 number.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTrunk = async (trunkId: string, label: string) => {
    if (confirmDeleteId !== trunkId) {
      setConfirmDeleteId(trunkId);
      setTimeout(() => setConfirmDeleteId(prev => prev === trunkId ? '' : prev), 4000);
      return;
    }
    setConfirmDeleteId('');
    setDeletingId(trunkId);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/livekit/sip/trunks/${encodeURIComponent(trunkId)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Could not remove SIP trunk.');
      pushToast(`Removed SIP trunk "${label}"`, 'success');
      setStatusMessage({ kind: 'success', text: `Removed SIP trunk ${trunkId}.` });
      if (dialTrunkId === trunkId) setDialTrunkId('');
      await fetchLiveKit();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to remove SIP trunk.';
      pushToast(msg, 'error');
      setStatusMessage({ kind: 'error', text: msg });
    } finally {
      setDeletingId('');
    }
  };

  const handleLiveOutboundCall = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetAgent = agents.find((a) => a.id === dialAgentId)?.id || agents[0]?.id;
    const cleanedPhone = dialPhone.replace(/\s+/g, '');
    if (!targetAgent || !dialTrunkId.trim() || !/^\+[1-9]\d{7,14}$/.test(cleanedPhone)) {
      setStatusMessage({ kind: 'error', text: 'Select an Outbound SIP Trunk, choose an agent, and enter a valid destination number (e.g. +919876543210).' });
      return;
    }

    setBusy(true);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/livekit/sip/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agent_id: targetAgent,
          sip_trunk_id: dialTrunkId.trim(),
          phone_number: cleanedPhone,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'LiveKit SIP outbound call failed.');
      setStatusMessage({
        kind: 'success',
        text: `Live outbound SIP call placed to ${cleanedPhone} (Room: ${data.call.room_name} · Call ID: ${data.call.sip_call_id || data.call.participant_id}).`,
      });
    } catch (err) {
      setStatusMessage({ kind: 'error', text: err instanceof Error ? err.message : 'LiveKit SIP outbound call failed.' });
    } finally {
      setBusy(false);
    }
  };

  const allTrunks = [
    ...(livekitInfo?.inbound || []).map((t) => ({ ...t, direction: 'Inbound' as const })),
    ...(livekitInfo?.outbound || []).map((t) => ({ ...t, direction: 'Outbound' as const })),
  ];

  return (
    <div className="analytics-page telephony-page">
      {/* Header */}
      <div className="analytics-header-banner">
        <div className="header-text-block">
          <div className="header-badge-tag" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <IconPhone size={13} color="var(--studio-accent)" />
            <span>LiveKit Cloud SIP · India (+91)</span>
          </div>
          <h1 className="header-title">Phone Numbers</h1>
          <p className="header-subtitle">
            Connect Indian +91 SIP trunks from Edesy, Vobiz, Plivo India, FreJun, or Exotel directly to LiveKit Cloud and route live calls to your agents.
          </p>
        </div>

        <div className="header-actions">
          <button
            className="btn btn-outline"
            onClick={() => void fetchLiveKit()}
            disabled={loading}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}
          >
            <IconRefresh size={14} />
            <span>{loading ? 'Refreshing…' : 'Refresh Trunks'}</span>
          </button>
        </div>
      </div>

      {/* Status KPI Strip */}
      <div className="analytics-kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        <div className="analytics-kpi-card">
          <div className="kpi-icon-wrap" style={{ background: 'rgba(var(--studio-success-rgb), 0.12)', color: 'var(--studio-success)' }}>
            <IconShieldCheck size={20} color="var(--studio-success)" />
          </div>
          <div className="kpi-content">
            <span className="kpi-label">LiveKit SIP Bridge</span>
            <span className="kpi-value" style={{ fontSize: '1.15rem', color: livekitInfo?.reachable ? 'var(--studio-success)' : 'var(--studio-warning)' }}>
              {loading ? 'Checking…' : livekitInfo?.reachable ? 'Connected' : livekitInfo?.configured ? 'Unreachable' : 'Not Configured'}
            </span>
            <span className="kpi-subtext">{livekitInfo?.url || 'Set LIVEKIT_* in .env'}</span>
          </div>
        </div>

        <div className="analytics-kpi-card">
          <div className="kpi-icon-wrap" style={{ background: 'rgba(var(--studio-accent-rgb), 0.12)', color: 'var(--studio-accent)' }}>
            <IconPhoneIncoming size={20} color="var(--studio-accent)" />
          </div>
          <div className="kpi-content">
            <span className="kpi-label">Inbound Trunks</span>
            <span className="kpi-value">{livekitInfo?.inbound.length ?? 0}</span>
            <span className="kpi-subtext">Receiving live +91 calls</span>
          </div>
        </div>

        <div className="analytics-kpi-card">
          <div className="kpi-icon-wrap" style={{ background: 'rgba(var(--studio-accent-rgb), 0.12)', color: 'var(--studio-accent)' }}>
            <IconPhone size={20} color="var(--studio-accent)" />
          </div>
          <div className="kpi-content">
            <span className="kpi-label">Outbound Trunks</span>
            <span className="kpi-value">{livekitInfo?.outbound.length ?? 0}</span>
            <span className="kpi-subtext">Ready for outbound dialing</span>
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {statusMessage && (
        <div
          role="status"
          style={{
            marginBottom: '1rem',
            padding: '0.85rem 1rem',
            borderRadius: '10px',
            fontSize: '0.86rem',
            border: `1px solid ${statusMessage.kind === 'error' ? '#fca5a5' : '#a5b4fc'}`,
            background: statusMessage.kind === 'error' ? '#fef2f2' : '#eef2ff',
            color: statusMessage.kind === 'error' ? '#991b1b' : '#312e81',
          }}
        >
          {statusMessage.text}
        </div>
      )}

      {/* Step 1: LiveKit Inbound SIP URI */}
      <div className="detail-section-card" style={{ marginBottom: '1.25rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.65rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <IconZap size={17} color="var(--studio-accent)" />
            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700 }}>Step 1 · Point Your Indian Carrier to LiveKit SIP URI</h3>
          </div>
          {livekitInfo?.sip_uri_hint && (
            <button className="btn btn-outline btn-sm" onClick={handleCopySipUri} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
              <IconCopy size={13} />
              <span>{copiedUri ? 'Copied!' : 'Copy SIP URI'}</span>
            </button>
          )}
        </div>
        <p style={{ margin: '0 0 0.65rem', fontSize: '0.84rem', color: 'var(--studio-secondary)' }}>
          In your carrier dashboard (Edesy, Vobiz, Plivo India, FreJun, or Exotel), set your +91 number&apos;s Inbound SIP URI to:
        </p>
        <div
          style={{
            background: 'rgba(var(--studio-inset-rgb), 0.85)',
            padding: '0.7rem 0.95rem',
            borderRadius: '8px',
            border: '1px solid var(--border-subtle)',
            fontFamily: 'var(--font-mono)',
            fontSize: '0.88rem',
            color: 'var(--studio-accent)',
            wordBreak: 'break-all',
          }}
        >
          {livekitInfo?.sip_uri_hint || 'Configure LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET in .env'}
        </div>
      </div>

      {/* Step 2 & Step 3 Grid */}
      <div className="telephony-main-grid" style={{ alignItems: 'start' }}>
        {/* Left: Attach Indian +91 Number */}
        <form onSubmit={handleAttachNumber} className="detail-section-card">
          <h3 style={{ margin: '0 0 0.35rem', fontSize: '1rem', fontWeight: 700 }}>Step 2 · Attach Indian +91 Number</h3>
          <p style={{ margin: '0 0 1rem', fontSize: '0.82rem', color: 'var(--studio-secondary)' }}>
            Creates a live LiveKit Inbound Trunk and Dispatch Rule routing calls on this number to your selected agent.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, marginBottom: '0.3rem', color: 'var(--studio-secondary)' }}>
                Indian Phone Number (E.164)
              </label>
              <input
                className="form-input"
                placeholder="+918045678901"
                value={attachPhone}
                onChange={(e) => setAttachPhone(e.target.value)}
                required
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, marginBottom: '0.3rem', color: 'var(--studio-secondary)' }}>
                  SIP Provider
                </label>
                <select className="form-select" value={attachProvider} onChange={(e) => setAttachProvider(e.target.value)}>
                  <option value="Edesy">Edesy (₹0.50/min)</option>
                  <option value="Vobiz">Vobiz</option>
                  <option value="Plivo India">Plivo India</option>
                  <option value="FreJun (Teler)">FreJun (Teler)</option>
                  <option value="Exotel / Tata Tele">Exotel / Tata Tele</option>
                  <option value="Other SIP">Other Indian SIP</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, marginBottom: '0.3rem', color: 'var(--studio-secondary)' }}>
                  Assigned Agent
                </label>
                <select className="form-select" value={attachAgentId} onChange={(e) => setAttachAgentId(e.target.value)}>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.82rem', color: 'var(--studio-secondary)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showOutboundFields}
                onChange={(e) => setShowOutboundFields(e.target.checked)}
              />
              <span>Also configure Outbound SIP Trunk (to dial out from this +91 number)</span>
            </label>

            {showOutboundFields && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem', padding: '0.75rem', borderRadius: '8px', background: 'rgba(var(--studio-inset-rgb), 0.5)', border: '1px solid var(--border-subtle)' }}>
                <input
                  className="form-input"
                  placeholder="Outbound SIP Host (e.g. sip.edesy.in:5070)"
                  value={attachSipHost}
                  onChange={(e) => setAttachSipHost(e.target.value)}
                />
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.55rem' }}>
                  <input
                    className="form-input"
                    placeholder="SIP Auth Username"
                    value={attachSipUser}
                    onChange={(e) => setAttachSipUser(e.target.value)}
                  />
                  <input
                    type="password"
                    className="form-input"
                    placeholder="SIP Auth Password"
                    value={attachSipPass}
                    onChange={(e) => setAttachSipPass(e.target.value)}
                  />
                </div>
              </div>
            )}

            <button type="submit" className="btn btn-primary" disabled={busy || !livekitInfo?.configured || !agents.length}>
              {busy ? 'Attaching to LiveKit…' : 'Attach +91 Number to Agent'}
            </button>
          </div>
        </form>

        {/* Right: Connected Trunks + Live Outbound Call */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}>
          {/* Connected LiveKit SIP Trunks Table */}
          <div className="detail-section-card">
            <h3 style={{ margin: '0 0 0.75rem', fontSize: '1rem', fontWeight: 700 }}>
              Connected LiveKit SIP Trunks ({allTrunks.length})
            </h3>

            {loading ? (
              <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--studio-secondary)' }}>Loading trunks from LiveKit Cloud…</p>
            ) : allTrunks.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--studio-secondary)' }}>
                No SIP trunks attached yet. Attach your +91 number on the left to create a live inbound trunk and dispatch rule.
              </p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="call-history-table" style={{ width: '100%' }}>
                  <thead>
                    <tr>
                      <th>Direction</th>
                      <th>Number(s)</th>
                      <th>Label</th>
                      <th>Trunk ID</th>
                      <th style={{ textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allTrunks.map((trunk) => (
                      <tr key={`${trunk.direction}-${trunk.sip_trunk_id}`} className="call-history-row" style={{ cursor: 'default' }}>
                        <td>
                          <span className={`status-pill ${trunk.direction === 'Inbound' ? 'badge-resolved' : 'badge-followup'}`}>
                            {trunk.direction}
                          </span>
                        </td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {trunk.numbers.length ? trunk.numbers.join(', ') : 'Any'}
                        </td>
                        <td style={{ fontSize: '0.84rem' }}>{trunk.name}</td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem', color: 'var(--studio-secondary)' }}>
                          {trunk.sip_trunk_id}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            className={confirmDeleteId === trunk.sip_trunk_id ? 'btn btn-danger btn-sm' : 'btn-delete-row'}
                            title={confirmDeleteId === trunk.sip_trunk_id ? 'Click again to confirm deletion' : 'Delete SIP trunk'}
                            disabled={deletingId === trunk.sip_trunk_id}
                            onClick={() => void handleDeleteTrunk(trunk.sip_trunk_id, trunk.name)}
                          >
                            {confirmDeleteId === trunk.sip_trunk_id ? 'Confirm?' : <IconTrash size={14} />}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Live Outbound SIP Call */}
          <form onSubmit={handleLiveOutboundCall} className="detail-section-card">
            <h3 style={{ margin: '0 0 0.35rem', fontSize: '1rem', fontWeight: 700 }}>Place Live Outbound Call</h3>
            <p style={{ margin: '0 0 0.85rem', fontSize: '0.82rem', color: 'var(--studio-secondary)' }}>
              Dials a real phone number through your connected LiveKit Outbound SIP Trunk.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.6rem', marginBottom: '0.75rem' }}>
              {livekitInfo?.outbound.length ? (
                <select className="form-select" value={dialTrunkId} onChange={(e) => setDialTrunkId(e.target.value)}>
                  {livekitInfo.outbound.map((t) => (
                    <option key={t.sip_trunk_id} value={t.sip_trunk_id}>
                      {t.numbers[0] || t.name} ({t.sip_trunk_id})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="form-input"
                  placeholder="Outbound Trunk ID (ST_...)"
                  value={dialTrunkId}
                  onChange={(e) => setDialTrunkId(e.target.value)}
                />
              )}
              <select className="form-select" value={dialAgentId} onChange={(e) => setDialAgentId(e.target.value)}>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>Agent: {a.name}</option>
                ))}
              </select>
              <input
                className="form-input"
                placeholder="+919876543210"
                value={dialPhone}
                onChange={(e) => setDialPhone(e.target.value)}
                required
              />
            </div>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || !livekitInfo?.configured || !dialTrunkId.trim() || !agents.length}
            >
              {busy ? 'Dialing…' : 'Call via LiveKit SIP'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
