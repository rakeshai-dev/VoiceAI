import { useCallback, useEffect, useRef, useState } from 'react';
import { StudioIcon } from '../common/StudioIcon';
interface PostCallAnalysis {
  summary: string;
  sentiment: 'positive' | 'neutral' | 'negative';
  resolution: 'resolved' | 'follow_up_needed' | 'escalated' | 'abandoned';
  intent: string;
  extracted_fields: { caller_name?: string; caller_email?: string; caller_phone?: string; action_items: string[] };
  analyzed_at: number;
  mode: 'llm' | 'heuristic';
}
interface UsageSummary {
  total_calls: number;
  phone_calls: number;
  web_calls: number;
  total_turns: number;
  total_minutes: number;
  monthly_quota_minutes: number;
  quota_used_pct: number;
  estimated_cost_inr: number;
  estimated_cost_usd: number;
  avg_cost_per_min_inr: number;
  p50_turn_latency_ms: number | null;
  sentiment: { positive: number; neutral: number; negative: number };
  resolution_rate_pct: number | null;
}
interface Summary { id: string; agent_id: string; agent_name: string; started_at: number; updated_at: number; status: string; runtime_mode: string; channel?: string; message_count: number; preview: string; processing_ms: number | null; analysis?: { sentiment: 'positive' | 'neutral' | 'negative'; resolution: string; summary: string } }
interface Detail extends Omit<Summary, 'analysis'> { analysis?: PostCallAnalysis; voice_timings?: Array<{ turn_id: string; first_text_ms?: number; first_audio_ms: number; transcript_wait_ms?: number; speech_to_audio_ms?: number; audio_clock: string }>; channel?: string; origin?: string; recording?: { status: string; duration?: number; bytes?: number; expires_at: number } | null; configuration?: Record<string, unknown>; sources?: Array<{ doc_id: string; title: string }>; turn_outcomes?: Array<{ id: string; input: string; output: string; status: string; timing?: { retrieval_ms: number; model_first_text_ms: number | null; first_speech_segment_ms: number | null; total_ms?: number; tts_first_byte_ms?: number; tts_provider?: 'cartesia' | 'sarvam' } }>;  tool_events?: Array<{ name: string; status: string; result: string }>; messages: Array<{ role: string; text: string; timestamp: number }> }
function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}
export function ConversationHistory() {
  const [records, setRecords] = useState<Summary[]>([]); const [selected, setSelected] = useState<Detail | null>(null);
  const [listError, setListError] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [copyNotice, setCopyNotice] = useState(''); const [deleting, setDeleting] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout>>(); const listBody = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true); const [detailLoading, setDetailLoading] = useState(false); const [error, setError] = useState(''); const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1); const [pageSize, setPageSize] = useState(10); const [query, setQuery] = useState(''); const [reload, setReload] = useState(0);
  const [pagination, setPagination] = useState({ page: 1, page_size: 10, total: 0, total_pages: 1 });
  const [stats, setStats] = useState({ conversation_count: 0, message_count: 0 });
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const detailRequest = useRef<AbortController>();
  const clearDetail = useCallback(() => { detailRequest.current?.abort(); setSelected(null); setActiveId(null); setDetailLoading(false); }, []);
  useEffect(() => { if (filter.trim() === query) return; const timer = setTimeout(() => { setQuery(filter.trim()); setPage(1); clearDetail(); }, 300); return () => clearTimeout(timer); }, [filter, query, clearDetail]);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError(''); setListError(false);
    const params = new URLSearchParams({ page: String(page), page_size: String(pageSize), q: query });
    void fetch('/api/conversations/history?' + params, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Could not load conversation history.'); const data = await response.json();
      if (controller.signal.aborted) return; setRecords(data.conversations); setPagination(data.pagination); setStats(data.stats); if (data.pagination.page !== page) setPage(data.pagination.page);
    }).catch(err => { if (!controller.signal.aborted) { setRecords([]); setListError(true); clearDetail(); setError(err instanceof Error ? err.message : 'History is unavailable.'); } }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    void fetch('/api/conversations/usage', { signal: controller.signal }).then(async r => {
      if (!r.ok) return;
      const d = await r.json();
      if (!controller.signal.aborted && d.usage) setUsage(d.usage);
    }).catch(() => {});
    return () => controller.abort();
  }, [page, pageSize, query, reload, clearDetail]);
  useEffect(() => () => detailRequest.current?.abort(), []);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  useEffect(() => { if (listBody.current) listBody.current.scrollTop = 0; }, [page, pageSize, query]);
  const open = async (id: string) => {
    detailRequest.current?.abort(); const controller = new AbortController(); detailRequest.current = controller; setActiveId(id); setSelected(null); setDetailLoading(true); setError('');
    try { const response = await fetch(`/api/conversations/history/${id}`, { signal: controller.signal }); if (!response.ok) throw new Error('Could not open this transcript.'); const data = await response.json(); if (!controller.signal.aborted) setSelected(data.conversation); }
    catch (err) { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load transcript.'); }
    finally { if (!controller.signal.aborted) setDetailLoading(false); }
  };
  const visible = records;
  const changePage = (next: number) => { clearDetail(); setPage(next); };
  const shortId = (id: string) => id.length > 16 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
  const copyId = async (id: string) => {
    clearTimeout(copyTimer.current);
    try { await navigator.clipboard.writeText(id); setCopyNotice('Conversation ID copied'); }
    catch { setCopyNotice('Copy unavailable. Select the full ID in conversation details.'); }
    copyTimer.current = setTimeout(() => setCopyNotice(''), 3500);
  };
  const removeAudio = async () => {
    if (!selected || deleting) return;
    const id = selected.id; const request = detailRequest.current; setDeleting(true);
    try { const response = await fetch(`/api/conversations/history/${id}/recording`, { method: 'DELETE' }); if (!response.ok) throw new Error('Could not delete recording.'); if (!request?.signal.aborted && detailRequest.current === request) await open(id); }
    catch (err) { if (!request?.signal.aborted && detailRequest.current === request) setError(err instanceof Error ? err.message : 'Deletion failed.'); }
    finally { setDeleting(false); }
  };
  const runPostCallAnalysis = async () => {
    if (!selected || analyzing) return;
    setAnalyzing(true);
    setError('');
    try {
      const response = await fetch(`/api/conversations/history/${selected.id}/analyze`, { method: 'POST' });
      if (!response.ok) throw new Error('Could not analyze this conversation.');
      const data = await response.json();
      setSelected(prev => prev ? { ...prev, analysis: data.analysis } : prev);
      setReload(v => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Post-call analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };
  return <section className="conversation-history-page history-redesigned">
    <header className="history-page-heading">
      <div><span className="workflow-eyebrow">CONVERSATION LOG &amp; INTELLIGENCE</span><h2>Conversation history</h2><p>Post-call AI summaries, sentiment, unit economics, and per-turn latency waterfalls.</p></div>
      <div style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap' }}>
        <a className="btn btn-outline" href="/api/conversations/history/export.csv" download="voiceai-call-history.csv">Export CSV</a>
        <button className="btn btn-secondary" onClick={() => setReload(value => value + 1)} disabled={loading}>Refresh history</button>
      </div>
    </header>
    <div className="history-stats">
      <div><span className="history-stat-icon"><StudioIcon name="voice" size={19} /></span><section><strong>{stats.conversation_count}</strong><span>Saved calls ({usage ? `${usage.phone_calls} phone · ${usage.web_calls} web` : `${stats.message_count} messages`})</span></section></div>
      <div><span className="history-stat-icon"><StudioIcon name="book" size={19} /></span><section><strong>{usage ? `${usage.total_minutes} / ${usage.monthly_quota_minutes} min` : stats.message_count}</strong><span>{usage ? `Quota used: ${usage.quota_used_pct}% · ${usage.total_turns} turns` : 'Messages exchanged'}</span></section></div>
      <div><span className="history-stat-icon private"><StudioIcon name="check" size={19} /></span><section><strong>{usage ? `₹${usage.estimated_cost_inr.toFixed(2)}` : 'Private workspace'}</strong><span>{usage ? `Est. ₹${usage.avg_cost_per_min_inr.toFixed(2)}/min${usage.resolution_rate_pct !== null ? ` · ${usage.resolution_rate_pct}% resolved` : ''}` : 'Only your workspace can access this history'}</span></section></div>
    </div>
    {error && <p role="alert" className="workflow-error">{error}</p>}
    <div className="history-toolbar">
      <label className="history-search"><StudioIcon name="search" size={18} /><span className="sr-only">Search conversations</span><input className="form-input" maxLength={200} value={filter} onChange={event => setFilter(event.target.value)} placeholder="Search conversations, agents or messages…" /></label>
      <span className="history-copy-notice" role="status" aria-live="polite">{copyNotice}</span>
    </div>
    <nav className="history-pagination" aria-label="Conversation history pages">
      <div className="history-pagination-summary" role="status">{loading ? 'Loading conversations…' : listError ? 'History unavailable · Retry to load results' : pagination.total ? `Showing ${(pagination.page - 1) * pagination.page_size + 1}–${Math.min(pagination.page * pagination.page_size, pagination.total)} of ${pagination.total} conversations` : '0 conversations'}</div>
      <div className="history-pagination-controls"><label>Rows<select aria-label="Conversations per page" value={pageSize} disabled={loading} onChange={event => { clearDetail(); setPageSize(Number(event.target.value)); setPage(1); }}>{[10, 25, 50].map(size => <option key={size} value={size}>{size}</option>)}</select></label>
        <div className="history-page-buttons"><button className="btn btn-secondary" disabled={loading || listError || page <= 1} onClick={() => changePage(page - 1)}>Previous</button><span>{listError ? `Requested page ${page}` : <>Page <strong>{pagination.page}</strong> of {pagination.total_pages}</>}</span><button className="btn btn-secondary" disabled={loading || listError || page >= pagination.total_pages} onClick={() => changePage(page + 1)}>Next</button></div>
      </div>
    </nav>
    <div className="history-layout">
      <section className="history-list" aria-label="Saved conversations">
        <header className="history-list-heading"><h3>Conversations</h3><span>Newest activity first</span></header>
        <div className="history-list-body" ref={listBody}>
          {loading ? <div className="history-empty" role="status">Loading conversations…</div> : listError ? <div className="history-empty"><h3>Could not load conversations</h3><p>Retry this page or change your search.</p><button className="btn btn-secondary" onClick={() => setReload(value => value + 1)}>Retry</button></div> : !visible.length ? <div className="history-empty"><StudioIcon name="search" size={26} /><h3>{query ? 'No conversations found' : 'Your first conversation starts here'}</h3><p>{query ? 'Try another agent name, conversation ID or phrase.' : 'Test an agent to see its conversation here.'}</p>{query ? <button className="btn btn-secondary" onClick={() => setFilter('')}>Clear search</button> : <a href="/agents" className="btn btn-primary">Open agents</a>}</div> : visible.map(record => <article key={record.id} className={`history-entry ${activeId === record.id ? 'is-selected' : ''}`}>
            <button className="history-entry-main" aria-pressed={activeId === record.id} onClick={() => void open(record.id)}>
              <span className="history-entry-heading"><span className="history-entry-avatar">{record.agent_name.slice(0, 1)}</span><strong>{record.agent_name}</strong><span className={`history-mode ${record.runtime_mode}`}>{record.runtime_mode === 'demo' ? 'Demo' : 'Live'}</span>{record.analysis && <span className={`latency-pill ${record.analysis.sentiment === 'positive' ? 'is-fast' : record.analysis.sentiment === 'negative' ? 'is-slow' : 'is-mid'}`} style={{ fontSize: '0.68rem', padding: '0.1rem 0.45rem' }}>{record.analysis.sentiment}</span>}</span>
              <span className={`history-entry-preview ${record.preview ? '' : 'is-empty'}`}>{record.preview || 'No caller message yet'}</span>
            </button>
            <div className="history-entry-footer"><time dateTime={new Date(record.started_at).toISOString()}>{new Date(record.started_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · {new Date(record.started_at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</time><span>{record.message_count} {record.message_count === 1 ? 'message' : 'messages'}</span><button className="history-id-copy" title={record.id} aria-label={`Copy conversation ID ${record.id}`} onClick={() => void copyId(record.id)}><code>{shortId(record.id)}</code><StudioIcon name="copy" size={13} /></button></div>
          </article>)}
        </div>
      </section>
      <section className="history-detail" aria-label="Saved transcript">
        {selected && !detailLoading && <header className="history-detail-heading"><div className="history-detail-agent"><span className="history-entry-avatar">{selected.agent_name.slice(0, 1)}</span><div><h3>{selected.agent_name}</h3><p>{new Date(selected.started_at).toLocaleString()}</p></div></div><span className={`history-mode ${selected.runtime_mode}`}>{selected.runtime_mode === 'demo' ? 'Demo preview' : 'Live model'}</span></header>}
        <div className="history-detail-body" key={selected?.id || 'empty'}>
          {detailLoading ? <div className="history-empty" role="status"><StudioIcon name="book" size={28} /><h3>Opening conversation…</h3></div> : !selected ? <div className="history-empty history-detail-empty"><span className="history-empty-icon"><StudioIcon name="book" size={30} /></span><span className="workflow-eyebrow">THE FULL PICTURE</span><h3>A conversation worth revisiting</h3><p>Select a conversation to read the transcript, listen to available audio and review what your agent did.</p><div className="history-empty-features"><span><StudioIcon name="book" size={15} />Transcript</span><span><StudioIcon name="voice" size={15} />Audio</span><span><StudioIcon name="sliders" size={15} />Tool activity</span></div></div> : <>
            <div className="history-detail-context"><span>Conversation</span><button className="history-id-copy" aria-label="Copy conversation ID" title={selected.id} onClick={() => void copyId(selected.id)}><code>{shortId(selected.id)}</code><StudioIcon name="copy" size={14} /></button>{selected.channel && <span className="history-channel">{selected.channel === 'phone' ? 'Phone (+91 SIP)' : selected.channel === 'widget' ? 'Website widget' : 'Playground'}</span>}</div>
            <section className="latency-waterfall" aria-label="Post-call AI intelligence" style={{ marginBottom: '0.9rem' }}>
              <div className="latency-waterfall-header">
                <div>
                  <h4>Post-call AI intelligence</h4>
                  <p>{selected.analysis ? `Analyzed via ${selected.analysis.mode === 'llm' ? 'LLM' : 'instant extractor'}` : 'Generate summary, sentiment & extracted lead fields'}</p>
                </div>
                <div className="latency-waterfall-pills">
                  {selected.analysis && <span className={`latency-pill ${selected.analysis.sentiment === 'positive' ? 'is-fast' : selected.analysis.sentiment === 'negative' ? 'is-slow' : 'is-mid'}`}>{selected.analysis.sentiment}</span>}
                  {selected.analysis && <span className="latency-pill">{selected.analysis.resolution.replace(/_/g, ' ')}</span>}
                  <button className="btn btn-secondary" style={{ fontSize: '0.76rem', padding: '0.3rem 0.65rem' }} disabled={analyzing} onClick={() => void runPostCallAnalysis()}>
                    {analyzing ? 'Analyzing…' : selected.analysis ? 'Re-analyze' : 'Analyze call'}
                  </button>
                </div>
              </div>
              {selected.analysis && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', fontSize: '0.84rem', marginTop: '0.4rem' }}>
                  <p style={{ margin: 0, lineHeight: 1.5 }}>{selected.analysis.summary}</p>
                  <div style={{ display: 'flex', gap: '0.85rem', flexWrap: 'wrap', fontSize: '0.78rem', color: 'var(--studio-secondary)' }}>
                    {selected.analysis.intent && <span><strong>Intent:</strong> {selected.analysis.intent}</span>}
                    {selected.analysis.extracted_fields.caller_name && <span><strong>Name:</strong> {selected.analysis.extracted_fields.caller_name}</span>}
                    {selected.analysis.extracted_fields.caller_email && <span><strong>Email:</strong> {selected.analysis.extracted_fields.caller_email}</span>}
                    {selected.analysis.extracted_fields.caller_phone && <span><strong>Phone:</strong> {selected.analysis.extracted_fields.caller_phone}</span>}
                  </div>
                  {selected.analysis.extracted_fields.action_items.length > 0 && (
                    <div style={{ fontSize: '0.78rem', color: 'var(--studio-secondary)' }}>
                      <strong>Action items:</strong> {selected.analysis.extracted_fields.action_items.join(' · ')}
                    </div>
                  )}
                </div>
              )}
            </section>
            {selected.recording?.status === 'ready' ? <section className="history-audio" aria-label="Conversation recording"><div className="history-audio-heading"><StudioIcon name="voice" size={19} /><div><h4>Conversation audio</h4><p>{Math.round(selected.recording.duration || 0)} seconds · Private recording</p></div></div><audio key={selected.id} controls preload="none" src={`/api/conversations/history/${selected.id}/recording`} /><div className="history-audio-actions"><span>Retained for 30 days</span><a href={`/api/conversations/history/${selected.id}/recording`} download={`conversation-${selected.id}`}>Download audio</a><button disabled={deleting} onClick={() => void removeAudio()}>{deleting ? 'Deleting…' : 'Delete audio'}</button></div></section> : <p className="history-audio-note"><StudioIcon name="voice" size={16} />{selected.recording ? `Audio: ${selected.recording.status.replace(/_/g, ' ')}${selected.recording.status === 'pending' ? ' — not uploaded yet' : ''}` : 'Transcript only · No audio was saved for this conversation.'}</p>}
            {(() => {
              const timedTurns = (selected.turn_outcomes || []).filter(turn => turn.status === 'completed' && turn.timing);
              const voiceMap = new Map((selected.voice_timings || []).map(v => [v.turn_id, v]));
              if (!timedTurns.length && !selected.voice_timings?.length) return null;
              const audioTotals = timedTurns.map(t => voiceMap.get(t.id)?.first_audio_ms ?? t.timing!.total_ms ?? t.timing!.model_first_text_ms ?? 0).filter(v => v > 0);
              const p50 = percentile(audioTotals, 50);
              const p95 = percentile(audioTotals, 95);
              return <section className="latency-waterfall" aria-label="Per-turn latency waterfall">
                <div className="latency-waterfall-header">
                  <div><h4>Latency waterfall</h4><p>{timedTurns.length || selected.voice_timings?.length || 0} measured {(timedTurns.length || selected.voice_timings?.length) === 1 ? 'turn' : 'turns'}</p></div>
                  <div className="latency-waterfall-pills">
                    {p50 !== null && <span className={`latency-pill ${p50 <= 1200 ? 'is-fast' : p50 <= 2500 ? 'is-mid' : 'is-slow'}`}>P50: {Math.round(p50)} ms</span>}
                    {p95 !== null && <span className="latency-pill">P95: {Math.round(p95)} ms</span>}
                  </div>
                </div>
                <div className="latency-legend">
                  <span><i className="stage-dot rag" />RAG</span>
                  <span><i className="stage-dot llm" />LLM TTFT</span>
                  <span><i className="stage-dot tts" />TTS TTFB</span>
                  <span><i className="stage-dot rest" />Stream / Audio</span>
                </div>
                <div className="latency-rows">
                  {timedTurns.map((turn, idx) => {
                    const t = turn.timing!;
                    const vt = voiceMap.get(turn.id);
                    const rag = Math.max(0, Math.round(t.retrieval_ms));
                    const llm = t.model_first_text_ms === null ? 0 : Math.max(0, Math.round(t.model_first_text_ms));
                    const tts = t.tts_first_byte_ms !== undefined ? Math.max(0, Math.round(t.tts_first_byte_ms)) : 0;
                    const endMs = Math.max(rag + llm + tts, Math.round(vt?.first_audio_ms ?? t.total_ms ?? (rag + llm + tts)), 1);
                    const rest = Math.max(0, endMs - rag - llm - tts);
                    const pct = (ms: number) => `${Math.max(ms > 0 ? 3 : 0, Math.round((ms / endMs) * 100))}%`;
                    return <div className="latency-row" key={turn.id}>
                      <div className="latency-row-top">
                        <strong>Turn {idx + 1} · <code>{turn.id.slice(0, 8)}</code></strong>
                        <span>{vt ? `First audio ${Math.round(vt.first_audio_ms)} ms` : `Server ${endMs} ms`}{t.tts_provider ? ` · ${t.tts_provider}` : ''}</span>
                      </div>
                      <div className="latency-bar" title={`RAG ${rag}ms | LLM TTFT ${llm}ms | TTS TTFB ${tts}ms | Remainder ${rest}ms`}>
                        {rag > 0 && <span className="stage-seg rag" style={{ width: pct(rag) }} />}
                        {llm > 0 && <span className="stage-seg llm" style={{ width: pct(llm) }} />}
                        {tts > 0 && <span className="stage-seg tts" style={{ width: pct(tts) }} />}
                        {rest > 0 && <span className="stage-seg rest" style={{ width: pct(rest) }} />}
                      </div>
                      <div className="latency-row-meta">
                        <span>RAG: {rag} ms</span>
                        <span>LLM TTFT: {t.model_first_text_ms === null ? '—' : `${llm} ms`}</span>
                        <span>TTS TTFB: {t.tts_first_byte_ms === undefined ? '—' : `${tts} ms`}</span>
                        {vt?.speech_to_audio_ms !== undefined && <span>Speech→Audio: {Math.round(vt.speech_to_audio_ms)} ms</span>}
                      </div>
                    </div>;
                  })}
                </div>
              </section>;
            })()}
            <div className="history-transcript-title"><h4>Transcript</h4><span>{selected.messages.length} {selected.messages.length === 1 ? 'message' : 'messages'}</span></div>
            <div className="history-messages">{selected.messages.map((message, index) => <div className={`voice-message ${message.role}`} key={index}><div className="history-message-label"><strong>{message.role === 'user' ? 'You' : selected.agent_name}</strong><time dateTime={new Date(message.timestamp).toISOString()}>{new Date(message.timestamp).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</time></div><p>{message.text}</p></div>)}</div>
            {selected.turn_outcomes?.filter(turn => turn.status !== 'completed').map(turn => <div className="workflow-error" key={turn.id}><strong>{turn.status === 'interrupted' ? 'Interrupted turn' : 'Failed turn'}</strong><p>{turn.input}</p><p>{turn.output || 'No completed answer.'}</p></div>)}
            {selected.sources && selected.sources.length > 0 && <details className="history-inspect"><summary>Knowledge sources used</summary><p>{selected.sources.map(source => source.title).join(', ')}</p></details>}
            {selected.tool_events?.map((event, index) => <details className="history-inspect" key={index}><summary>Tool: {event.name} · {event.status}</summary><pre>{event.result}</pre></details>)}
            <details className="history-inspect"><summary>Conversation details</summary><dl><dt>Conversation ID</dt><dd>{selected.id}</dd><dt>Agent ID</dt><dd>{selected.agent_id}</dd><dt>Status</dt><dd>{selected.status}</dd>{selected.channel && <><dt>Channel</dt><dd>{selected.channel}</dd></>}{selected.origin && <><dt>Website</dt><dd>{selected.origin}</dd></>}</dl></details>
            {selected.configuration && <details className="history-inspect"><summary>Agent configuration used for this conversation</summary><pre>{JSON.stringify(selected.configuration, null, 2)}</pre></details>}
            <p className="history-private-note"><StudioIcon name="check" size={13} />Private to your workspace</p>
          </>}
        </div>
      </section>
    </div>
  </section>;
}
