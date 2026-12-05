import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Agent, KnowledgeDocument } from '../../types';
import { StudioIcon } from '../common/StudioIcon';
import { PersonaAvatar } from '../common/Icons';
interface Props { agents: Agent[]; activeAgent: Agent | null; playVoice: (text: string, audioUrl?: string) => void; onSelectAgent?: (agent: Agent) => void; onTestAgent?: (agent: Agent) => void }
interface Source { title: string; text: string; score: number }
async function api(url: string, init?: RequestInit) { const response = await fetch(url, init); const body = await response.json(); if (!response.ok || body.success === false) throw new Error(body.error?.message || 'The request failed. Please try again.'); return body; }
export function KnowledgeTab({ agents, activeAgent, onSelectAgent, onTestAgent }: Props) {
  const [params, setParams] = useSearchParams();
  const [agentId, setAgentId] = useState(params.get('agent') || activeAgent?.id || '');
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]); const [title, setTitle] = useState(''); const [content, setContent] = useState('');
  const [inputMode, setInputMode] = useState<'text' | 'file'>('text'); const [file, setFile] = useState<File | null>(null); const fileInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(''); const [sources, setSources] = useState<Source[] | null>(null); const [preview, setPreview] = useState<{ title: string; text: string } | null>(null);
  const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false);
  const [libraryView, setLibraryView] = useState<'agent' | 'all'>('all');
  const [uploadAgentIds, setUploadAgentIds] = useState<string[]>([]);
  const scope = useRef(agentId); scope.current = agentId;
  useEffect(() => { const requested = params.get('agent'); const resolved = agents.find(agent => agent.id === requested) || agents.find(agent => agent.id === agentId) || activeAgent || agents[0]; if (resolved && resolved.id !== agentId) { setAgentId(resolved.id); setSources(null); setPreview(null); } if (resolved && resolved.id !== activeAgent?.id) onSelectAgent?.(resolved); }, [agents, activeAgent, params, agentId, onSelectAgent]);
  const toggleUploadAgent = (id: string) => setUploadAgentIds(prev => prev.includes(id) ? prev.filter(v => v !== id) : [...prev, id]);
  const isDocLinked = (doc: KnowledgeDocument, targetId: string) => doc.agent_id === targetId || !!doc.linked_agent_ids?.includes(targetId);
  const selected = agents.find(agent => agent.id === agentId); const attached = documents.filter(doc => isDocLinked(doc, agentId)); const ready = attached.filter(doc => doc.status === 'indexed');
  const displayedDocs = libraryView === 'all' ? documents : attached;
  const toggleDocAgent = async (doc: KnowledgeDocument, targetAgentId: string) => {
    if (doc.agent_id === targetAgentId || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const current = new Set(doc.linked_agent_ids || []);
      if (current.has(targetAgentId)) current.delete(targetAgentId); else current.add(targetAgentId);
      await api(`/api/knowledge/documents/${doc.id}/agents`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent_ids: Array.from(current) }),
      });
      setNotice(`Updated agent access for "${doc.title}".`);
      setSources(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update linked agents.');
    } finally {
      setBusy(false);
    }
  };
  const refresh = useCallback(async () => { setLoading(true); try { setDocuments((await api('/api/knowledge/documents')).documents); } catch (err) { setError(err instanceof Error ? err.message : 'Could not load documents.'); } finally { setLoading(false); } }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const choose = (id: string) => { setAgentId(id); setParams({ agent: id }, { replace: true }); setSources(null); setPreview(null); setNotice(''); setError(''); const next = agents.find(agent => agent.id === id); if (next) onSelectAgent?.(next); };
  const add = async (event: FormEvent) => {
    event.preventDefault(); if (busy) return;
    if (inputMode === 'file' && !file) { setError('Please choose a PDF, TXT, Markdown, JSON, or CSV file first.'); return; }
    if (inputMode === 'text' && (!title.trim() || !content.trim())) { setError('Please enter both a source title and reference text.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      if (inputMode === 'file' && file) {
        const data = new FormData();
        data.append('file', file);
        data.append('agent_id', 'workspace');
        if (uploadAgentIds.length > 0) data.append('linked_agent_ids', uploadAgentIds.join(','));
        data.append('title', title || file.name);
        await api('/api/knowledge/documents/upload', { method: 'POST', body: data });
      } else {
        await api('/api/knowledge/documents/text', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agent_id: 'workspace', linked_agent_ids: uploadAgentIds, title, content, file_type: 'txt' }),
        });
      }
      const linkedNames = agents.filter(a => uploadAgentIds.includes(a.id)).map(a => a.name);
      setNotice(linkedNames.length ? `Uploaded and connected to ${linkedNames.join(', ')}.` : 'Uploaded to your Workspace Knowledge Library. Check any agent below to connect it.');
      setTitle(''); setContent(''); setFile(null); if (fileInput.current) fileInput.current.value = ''; setSources(null); await refresh();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not upload this source.'); await refresh(); }
    finally { setBusy(false); }
  };
  const search = async (event: FormEvent) => { event.preventDefault(); if (!selected) return; const requested = agentId; setBusy(true); setError(''); setSources(null); try { const data = await api('/api/agents/' + agentId + '/knowledge/query', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) }); if (scope.current === requested) setSources(data.results); } catch (err) { setError(err instanceof Error ? err.message : 'Search failed.'); } finally { setBusy(false); } };
  const openSource = async (doc: KnowledgeDocument) => { const requested = agentId; try { const data = await api('/api/knowledge/documents/' + doc.id + '/chunks'); if (scope.current === requested) setPreview({ title: doc.title, text: data.chunks.map((chunk: { text: string }) => chunk.text).join('\n\n') }); } catch { setError('Could not open this source.'); } };
  return <section className="knowledge-workspace"><div className="studio-page-heading"><div><div className="studio-eyebrow"><span /> KNOWLEDGE BASE</div><h2>Give your agent the answers.</h2><p>Your FAQs, policies and documents. Connected to the right assistant.</p></div><button className="btn btn-secondary" disabled={!selected} onClick={() => selected && onTestAgent?.(selected)}>Test this agent<StudioIcon name="arrow" size={16} /></button></div>
    <div className="knowledge-agent-bar"><div className="knowledge-agent-identity">{selected && <PersonaAvatar name={selected.name} role={selected.role} size={42} />}<div><small>CONNECTED AGENT</small><label className="sr-only" htmlFor="knowledge-agent">Agent</label><select id="knowledge-agent" value={agentId} disabled={busy} onChange={event => choose(event.target.value)}>{!agents.length && <option value="">Create an agent first</option>}{agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></div></div><div className="knowledge-summary"><span><strong>{ready.length}</strong> searchable sources</span><span><strong>{ready.reduce((sum, doc) => sum + doc.chunk_count, 0)}</strong> indexed passages</span><span className="private-pill"><StudioIcon name="check" size={14} />Private workspace</span></div></div>
    {error && <p role="alert" className="workflow-error">{error}</p>}{notice && <p role="status" className="source-success"><StudioIcon name="check" size={18} />{notice}</p>}
    <div className="knowledge-layout"><div className="knowledge-main"><section className="knowledge-panel"><header><span className="panel-icon"><StudioIcon name="book" size={21} /></span><div><h3>Add what your agent should know</h3><p>Start with a short FAQ or a policy document.</p></div></header><div className="source-tabs" role="group" aria-label="Source format"><button className={inputMode === 'text' ? 'active' : ''} onClick={() => setInputMode('text')}>Paste text</button><button className={inputMode === 'file' ? 'active' : ''} onClick={() => setInputMode('file')}>Upload a document</button></div>
    <form className="source-form" onSubmit={add}><label>Source title<input className="form-input" placeholder="e.g. Bookings & cancellation policy" maxLength={200} required={inputMode === 'text'} value={title} onChange={event => setTitle(event.target.value)} /></label>
    {inputMode === 'text' ? <label>Reference text<textarea className="form-input" placeholder="Add the facts your assistant should use when answering visitors…" rows={7} maxLength={100000} required value={content} onChange={event => setContent(event.target.value)} /></label> : <label className="source-upload"><StudioIcon name="book" size={30} /><strong>{file?.name || 'Choose a document'}</strong><span>PDF, TXT, Markdown, JSON or CSV · up to 25 MB</span><input ref={fileInput} aria-label="Upload a file" type="file" accept=".txt,.md,.pdf,.json,.csv" required onChange={event => { const selectedFile = event.target.files?.[0]; if (selectedFile && selectedFile.size > 25 * 1024 * 1024) { setError('Choose a file smaller than 25 MB.'); event.target.value = ''; setFile(null); } else { setFile(selectedFile || null); setError(''); } }} /></label>}
    <div style={{ margin: '10px 0 12px', padding: '10px 12px', borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0' }}><strong style={{ display: 'block', fontSize: 12, color: '#334155', marginBottom: 6 }}>Connect to agents (optional — leave unchecked to store in Workspace Library only)</strong><div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{!agents.length ? <span style={{ fontSize: 12, color: '#64748b' }}>No agents yet — you can still upload and connect later.</span> : agents.map(agent => { const checked = uploadAgentIds.includes(agent.id); return <label key={agent.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, padding: '3px 9px', borderRadius: 999, background: checked ? '#ede9fe' : '#ffffff', border: '1px solid ' + (checked ? '#c4b5fd' : '#cbd5e1'), color: checked ? '#5b21b6' : '#334155', cursor: 'pointer' }}><input type="checkbox" checked={checked} disabled={busy} onChange={() => toggleUploadAgent(agent.id)} />{agent.name}</label>; })}</div></div>
    <div className="source-form-footer"><span>{uploadAgentIds.length ? `Will connect to ${uploadAgentIds.length} selected ${uploadAgentIds.length === 1 ? 'agent' : 'agents'}.` : 'Will save to your private Workspace Library (unassigned).'}</span><button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Uploading…' : 'Upload source'}<StudioIcon name="plus" size={16} /></button></div></form></section>
    <section className="knowledge-panel"><div className="source-list-heading"><div><h3>Workspace knowledge library <span>{displayedDocs.length}</span></h3><p>Upload once and share any document across multiple agents with one click.</p></div><div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><button type="button" className={`btn btn-sm ${libraryView === 'all' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setLibraryView('all')}>All workspace ({documents.length})</button><button type="button" className={`btn btn-sm ${libraryView === 'agent' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setLibraryView('agent')}>{selected?.name || 'Agent'} ({attached.length})</button><button className="btn btn-secondary btn-sm" onClick={() => void refresh()}>Refresh</button></div></div>{loading ? <p role="status">Loading your sources…</p> : !displayedDocs.length ? <div className="source-empty"><StudioIcon name="book" size={30} /><h4>A little knowledge goes a long way.</h4><p>Add your first source above, then check the agents that should use it.</p></div> : displayedDocs.map(doc => <article className="source-list-item" key={doc.id} style={{ flexWrap: 'wrap' }}><span className="source-file-type">{doc.file_type.toUpperCase()}</span><div style={{ flex: 1, minWidth: 180 }}><strong>{doc.title}</strong><small>{doc.chunk_count} passages · {new Date(doc.created_at).toLocaleDateString()}</small>{doc.error && <p className="source-error">{doc.error}</p>}<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6, alignItems: 'center' }}><span style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>Used by:</span>{agents.map(agent => { const primary = doc.agent_id === agent.id; const checked = isDocLinked(doc, agent.id); return <label key={agent.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, padding: '2px 7px', borderRadius: 999, background: checked ? '#ede9fe' : '#f1f5f9', color: checked ? '#5b21b6' : '#475569', cursor: primary ? 'default' : 'pointer' }} title={primary ? 'Primary owner agent' : `Toggle access for ${agent.name}`}><input type="checkbox" checked={checked} disabled={primary || busy} onChange={() => void toggleDocAgent(doc, agent.id)} />{agent.name}{primary ? ' (owner)' : ''}</label>; })}</div></div><span className={'source-status ' + doc.status}>{doc.status === 'indexed' ? 'Searchable' : doc.status === 'error' ? 'Needs attention' : 'Processing'}</span><button className="studio-icon-button" aria-label={'Preview ' + doc.title} onClick={() => void openSource(doc)}><StudioIcon name="search" size={16} /></button><button className="studio-icon-button" disabled={busy} aria-label={'Delete ' + doc.title} onClick={async () => { if (!confirm('Delete source "' + doc.title + '"?')) return; setBusy(true); try { await api('/api/knowledge/documents/' + doc.id, { method: 'DELETE' }); setSources(null); setPreview(null); setNotice('Source removed from workspace library.'); await refresh(); } catch (err) { setError(err instanceof Error ? err.message : 'Delete failed.'); } finally { setBusy(false); } }}><StudioIcon name="trash" size={16} /></button></article>)}</section>
    {preview && <section className="knowledge-panel"><div className="source-list-heading"><h3>{preview.title}</h3><button className="studio-icon-button" aria-label="Close source preview" onClick={() => setPreview(null)}><StudioIcon name="close" size={18} /></button></div><pre className="source-preview">{preview.text || 'This source has no searchable text.'}</pre></section>}</div>
    <aside className="knowledge-side"><section className="knowledge-panel retrieval-panel"><span className="studio-eyebrow">BEFORE YOU GO LIVE</span><h3>Does it know the answer?</h3><p>Ask a question to find matching passages from {selected?.name || 'your agent'}’s sources.</p><form onSubmit={search}><label className="sr-only" htmlFor="knowledge-query">Knowledge question</label><textarea id="knowledge-query" className="form-input" rows={3} maxLength={4000} required value={query} onChange={event => setQuery(event.target.value)} placeholder="What is our cancellation policy?" /><button className="btn btn-primary" disabled={!selected || !query.trim() || busy}>Find matching sources<StudioIcon name="search" size={16} /></button></form>{sources && <div className="retrieval-results" aria-live="polite">{!sources.length ? <p>No matching passage yet. Add a relevant source or try a more specific question.</p> : sources.map((source, index) => <article key={index}><span>PASSAGE {index + 1}</span><h4>{source.title}</h4><p>{source.text}</p></article>)}</div>}<small>This checks source matching. Use Test this agent to hear a conversational answer.</small></section><section className="knowledge-tip"><StudioIcon name="voice" size={22} /><h3>Better sources. Better conversations.</h3><p>Use clear headings, short answers and concrete details. Add opening hours, prices, contact details and your most common questions.</p><button className="btn btn-secondary" disabled={!selected} onClick={() => { setInputMode('text'); setTitle('Sample booking policy'); setContent('Booking and cancellation policy\nVisitors can cancel a booking up to 24 hours before the appointment. Opening hours are Monday to Friday, 9 AM to 5 PM. Contact support@example.com for help.'); }}>Try a sample FAQ</button></section></aside></div>
  </section>;
}
