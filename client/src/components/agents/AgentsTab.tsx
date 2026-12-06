import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { KnowledgeTab } from '../knowledge/KnowledgeTab';
import { LiveVoiceCallModal } from '../voice/LiveVoiceCallModal';
import { StudioIcon } from '../common/StudioIcon';
import { AgentRoster } from './AgentRoster';
import { DeploymentPanel } from './DeploymentPanel';
import { VoiceLibraryModal } from '../voice/VoiceLibraryModal';
import type { Agent } from '../../types';
interface Props {
  agents: Agent[]; loading?: boolean; error?: string; onRetry?: () => void;
  activeAgent: Agent | null; onSelectAgent: (agent: Agent) => void;
  onSaveAgent: (agent: Partial<Agent>) => Promise<Agent | undefined>; onDeleteAgent: (id: string) => Promise<void>;
  onTestAgent: (agent: Agent) => void; onStartVoiceCall?: (agent: Agent) => void;
  onOpenKnowledge?: (id: string) => void; isCreatingNew?: boolean; setIsCreatingNew?: (value: boolean) => void;
}
const languages = [
  { code: 'en', name: 'English (Global)' },
  { code: 'en-IN', name: 'English (India — Sarvam)' },
  { code: 'hi-IN', name: 'Hindi / हिन्दी (Sarvam)' },
  { code: 'ta-IN', name: 'Tamil / தமிழ் (Sarvam)' },
  { code: 'te-IN', name: 'Telugu / తెలుగు (Sarvam)' },
  { code: 'kn-IN', name: 'Kannada / ಕನ್ನಡ (Sarvam)' },
  { code: 'ml-IN', name: 'Malayalam / മലയാളം (Sarvam)' },
  { code: 'mr-IN', name: 'Marathi / मराठी (Sarvam)' },
  { code: 'bn-IN', name: 'Bengali / বাংলা (Sarvam)' },
  { code: 'gu-IN', name: 'Gujarati / ગુજરાતી (Sarvam)' },
  { code: 'pa-IN', name: 'Punjabi / ਪੰਜਾਬੀ (Sarvam)' },
  { code: 'od-IN', name: 'Odia / ଓଡ଼ିଆ (Sarvam)' },
  { code: 'hi', name: 'Hindi (Legacy hi)' },
  { code: 'es', name: 'Spanish' },
  { code: 'fr', name: 'French' },
  { code: 'de', name: 'German' },
  { code: 'ja', name: 'Japanese' },
  { code: 'pt', name: 'Portuguese' },
  { code: 'zh', name: 'Chinese' },
];
const defaults: Partial<Agent> = { name: '', role: '', avatar: '🎧', voice_id: 'a0e99841-438c-4a64-b679-ae501e7d6091', llm_model: 'gemini/gemini-3.5-flash-lite', llm_temperature: .3, system_prompt: 'You are a helpful voice assistant. Speak naturally in short, conversational sentences.', greeting: 'Hello! How can I help you today?', assigned_tools: [], languages_supported: ['en'], default_language: 'en', auto_switch_language: false };
export function AgentsTab({ agents, loading = false, error, onRetry, activeAgent, onSelectAgent, onSaveAgent, onDeleteAgent, onStartVoiceCall, isCreatingNew, setIsCreatingNew }: Props) {
  const { agentId } = useParams(); const navigate = useNavigate(); const [search, setSearch] = useSearchParams();
  const initialized = useRef<string | null>(null);
  const routeRef = useRef(agentId); routeRef.current = agentId;
  const [notice, setNotice] = useState('');
  const [baseline, setBaseline] = useState('');
  const [editor, setEditor] = useState(false); const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Partial<Agent>>({ ...defaults });
  const [step, setStep] = useState<'basics' | 'instructions' | 'voice' | 'tools' | 'calendar' | 'knowledge' | 'publish'>('basics');
  interface ToolItem {
    id: string;
    name: string;
    label?: string;
    description: string;
    execution_type?: 'live_weather' | 'live_calendar' | 'webhook' | 'mock';
    mock_response?: string;
    webhook_url?: string;
    parameters?: Record<string, unknown>;
    is_custom?: boolean;
  }
  const [tools, setTools] = useState<ToolItem[]>([]);
  const [toolsError, setToolsError] = useState('');
  const [toolsLoading, setToolsLoading] = useState(false);
  const [toolsRetry, setToolsRetry] = useState(0);
  const [toolEditorOpen, setToolEditorOpen] = useState(false);
  const [editingTool, setEditingTool] = useState<ToolItem | null>(null);
  const [toolDraft, setToolDraft] = useState({
    name: '',
    label: '',
    description: '',
    execution_type: 'webhook' as 'live_weather' | 'live_calendar' | 'webhook' | 'mock',
    mock_response: '{\n  "status": "success",\n  "message": "Custom tool result"\n}',
    webhook_url: '',
    parameters_schema: '{\n  "type": "object",\n  "properties": {\n    "customer_name": { "type": "string", "description": "Full name of the caller" },\n    "issue": { "type": "string", "description": "Summary of the request or ticket" }\n  },\n  "required": ["issue"]\n}',
  });
  const [toolTestArgs, setToolTestArgs] = useState('{"location": "Delhi"}');
  const [toolTestResult, setToolTestResult] = useState<string | null>(null);
  const [toolTesting, setToolTesting] = useState(false);
  const [toolSaving, setToolSaving] = useState(false);
  const [toolModalError, setToolModalError] = useState('');
  const [quickTestResult, setQuickTestResult] = useState<string | null>(null);
  const [quickTestTool, setQuickTestTool] = useState<string>('');
  const [saving, setSaving] = useState(false); const [saveError, setSaveError] = useState('');

  // Per-agent Cal.com calendar credentials
  const [agentCalcom, setAgentCalcom] = useState<{ configured: boolean; event_type_id: number | null; time_zone: string; key_hint: string } | null>(null);
  const [calKeyInput, setCalKeyInput] = useState('');
  const [calEventIdInput, setCalEventIdInput] = useState('');
  const [calTzInput, setCalTzInput] = useState('Asia/Kolkata');
  const [calBusy, setCalBusy] = useState(false);
  const [calMsg, setCalMsg] = useState('');
  const [calSlots, setCalSlots] = useState<string[]>([]);

  useEffect(() => {
    if (!editingId) { setAgentCalcom(null); setCalKeyInput(''); setCalEventIdInput(''); setCalMsg(''); setCalSlots([]); return; }
    let cancelled = false;
    void fetch(`/api/calcom/agents/${editingId}`).then(async res => {
      if (!res.ok || cancelled) return;
      const data = await res.json();
      if (!cancelled && data.calcom) {
        setAgentCalcom(data.calcom);
        setCalEventIdInput(data.calcom.event_type_id ? String(data.calcom.event_type_id) : '');
        setCalTzInput(data.calcom.time_zone || 'Asia/Kolkata');
        setCalKeyInput(''); setCalMsg(''); setCalSlots([]);
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [editingId]);

  const saveAgentCalcom = async () => {
    if (!editingId || !calKeyInput.trim() || !calEventIdInput.trim()) { setCalMsg('Enter this agent’s Cal.com API key and Event Type ID.'); return; }
    setCalBusy(true); setCalMsg('');
    try {
      const res = await fetch(`/api/calcom/agents/${editingId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: calKeyInput.trim(), event_type_id: Number(calEventIdInput), time_zone: calTzInput.trim() || 'Asia/Kolkata' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Could not save Cal.com credentials.');
      setAgentCalcom(data.calcom); setCalKeyInput('');
      setCalMsg('Saved! This agent now has live calcom_check_slots and calcom_book_meeting tools.');
    } catch (err) { setCalMsg(err instanceof Error ? err.message : 'Save failed.'); }
    finally { setCalBusy(false); }
  };

  const testAgentCalcom = async () => {
    if (!editingId) return;
    setCalBusy(true); setCalMsg(''); setCalSlots([]);
    try {
      const res = await fetch(`/api/calcom/agents/${editingId}/test`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Cal.com test failed.');
      const list: string[] = data.result?.available_slots || [];
      setCalSlots(list.slice(0, 6));
      setCalMsg(`Verified live with Cal.com! Found ${data.result?.total_found ?? list.length} open slots for this agent.`);
    } catch (err) { setCalMsg(err instanceof Error ? err.message : 'Cal.com test failed.'); }
    finally { setCalBusy(false); }
  };

  const disconnectAgentCalcom = async () => {
    if (!editingId) return;
    setCalBusy(true); setCalMsg(''); setCalSlots([]);
    try {
      const res = await fetch(`/api/calcom/agents/${editingId}`, { method: 'DELETE' });
      const data = await res.json();
      if (res.ok && data.calcom) { setAgentCalcom(data.calcom); setCalMsg('Cal.com disconnected for this agent.'); }
    } finally { setCalBusy(false); }
  };


  const [library, setLibrary] = useState(false); const [voices, setVoices] = useState<Array<{ id: string; name: string }>>([]);
  const dialog = useRef<HTMLDivElement>(null);
  const update = <K extends keyof Agent>(key: K, value: Agent[K]) => setDraft(previous => ({ ...previous, [key]: value }));
  const open = (agent?: Agent) => navigate('/agents/' + (agent ? encodeURIComponent(agent.id) : 'new'));
  useEffect(() => {
    if (!agentId) { initialized.current = null; setEditor(false); setToolEditorOpen(false); setSaving(false); return; }
    if (initialized.current === agentId) return;
    const agent = agents.find(value => value.id === agentId);
    if (agentId !== 'new' && !agent) return;
    initialized.current = agentId; setToolEditorOpen(false); setSaving(false); setEditingId(agent?.id || null); const value = structuredClone(agent || defaults); setDraft(value); setBaseline(JSON.stringify(value)); const section = search.get('section'); setStep(['basics', 'instructions', 'voice', 'tools', 'knowledge', 'publish'].includes(section || '') ? section as typeof step : 'basics'); setSaveError(''); setNotice(''); setEditor(true);
  }, [agentId, agents, search]);
  useEffect(() => { const agent = agents.find(value => value.id === agentId); if (agent && activeAgent?.id !== agent.id) onSelectAgent(agent); }, [agentId, agents, activeAgent?.id, onSelectAgent]);
  const close = () => { if (saving) return; navigate('/agents'); setIsCreatingNew?.(false); };
  useEffect(() => { fetch('/api/voices').then(response => response.json()).then(data => { if (Array.isArray(data.voices)) setVoices(data.voices); }).catch(() => {}); }, []);
  useEffect(() => { if (isCreatingNew) { navigate('/agents/new'); setIsCreatingNew?.(false); } }, [isCreatingNew, navigate, setIsCreatingNew]);

  useEffect(() => {
    if (!editor) return;
    const controller = new AbortController();
    setToolsLoading(true); setToolsError(''); setTools([]);
    const read = async (url: string) => {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error('Could not load tools. Saved selections are preserved.');
      return response.json();
    };
    Promise.all([read('/api/tools'), read('/api/workspace-tools')]).then(([builtIn, workspace]) => {
      if (!Array.isArray(builtIn.tools) || !Array.isArray(workspace.records)) throw new Error('Could not load tools. Saved selections are preserved.');
      setTools([
        ...builtIn.tools.map((tool: any) => ({
          id: tool.name,
          name: tool.name,
          label: tool.label || tool.name.replace(/_/g, ' '),
          description: tool.description || 'Built-in tool',
          execution_type: tool.execution_type || (tool.name === 'get_weather' ? 'live_weather' : 'mock'),
          mock_response: tool.mock_response || '',
          webhook_url: tool.webhook_url || '',
          is_custom: !!tool.is_custom,
        })),
        ...workspace.records.filter((tool: { kind: string }) => tool.kind === 'tool').map((tool: { id: string; name: string; notes?: string }) => ({
          id: tool.id,
          name: tool.id,
          label: tool.name,
          description: tool.notes || 'Private workspace mock response',
          execution_type: 'mock' as const,
          is_custom: true,
        }))
      ]);
    }).catch(error => { if (!controller.signal.aborted) setToolsError(error instanceof Error ? error.message : 'Could not load tools.'); })
      .finally(() => { if (!controller.signal.aborted) setToolsLoading(false); });
    return () => controller.abort();
  }, [editor, toolsRetry]);

  useEffect(() => { const section = search.get('section'); if (section === 'basics' || section === 'knowledge' || section === 'publish' || section === 'tools' || section === 'calendar' || section === 'voice' || section === 'instructions') setStep(section); }, [agentId, search]);
  useEffect(() => { if (toolEditorOpen) { const panel = document.querySelector<HTMLElement>('.agent-tool-inline'); panel?.scrollIntoView({ behavior: 'smooth', block: 'start' }); panel?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true }); } }, [toolEditorOpen]);
  useEffect(() => { if (agentId) document.title = (agentId === 'new' ? 'Create agent' : draft.name || 'Agent workspace') + ' | VoiceAI'; }, [agentId, draft.name]);
  const toggleTool = (id: string) => setDraft(previous => ({ ...previous, assigned_tools: (previous.assigned_tools || []).includes(id) ? (previous.assigned_tools || []).filter(value => value !== id) : [...(previous.assigned_tools || []), id] }));

  const openNewToolModal = () => {
    setEditingTool(null);
    setToolDraft({
      name: '',
      label: '',
      description: '',
      execution_type: 'webhook',
      mock_response: '{\n  "status": "success",\n  "message": "Custom tool response"\n}',
      webhook_url: '',
      parameters_schema: '{\n  "type": "object",\n  "properties": {\n    "customer_name": { "type": "string", "description": "Full name of the caller" },\n    "issue": { "type": "string", "description": "Summary of the request or ticket" }\n  },\n  "required": ["issue"]\n}',
    });
    setToolTestArgs('{\n  "customer_name": "Rakesh",\n  "issue": "Need order update"\n}');
    setToolTestResult(null);
    setToolModalError('');
    setToolEditorOpen(true);
  };

  const openEditToolModal = (tool: ToolItem) => {
    setEditingTool(tool);
    setToolDraft({
      name: tool.id,
      label: tool.label || tool.name,
      description: tool.description,
      execution_type: tool.execution_type || (tool.id === 'get_weather' ? 'live_weather' : 'webhook'),
      mock_response: tool.mock_response || '{\n  "status": "success"\n}',
      webhook_url: tool.webhook_url || '',
      parameters_schema: JSON.stringify(
        tool.parameters || {
          type: 'object',
          properties: { query: { type: 'string', description: 'Input value from caller' } },
          required: ['query'],
        },
        null,
        2
      ),
    });
    setToolTestArgs(tool.id === 'get_weather' ? '{"location": "Delhi"}' : tool.id === 'check_booking' ? '{"booking_id": "BK-101"}' : '{}');
    setToolTestResult(null);
    setToolModalError('');
    setToolEditorOpen(true);
  };

  const runQuickTest = async (tool: ToolItem) => {
    setQuickTestTool(tool.label || tool.name);
    setQuickTestResult('Fetching real-time output…');
    try {
      const sampleArgs = (tool.execution_type === 'live_weather' || tool.id === 'get_weather')
        ? { location: 'Delhi' }
        : tool.id === 'check_booking'
        ? { booking_id: 'BK-4921' }
        : tool.id === 'check_order'
        ? { order_id: 'ORD-8821' }
        : { query: 'test' };

      const res = await fetch(`/api/tools/${tool.id}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ arguments: sampleArgs }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Tool test failed');
      setQuickTestResult(JSON.stringify(data.result, null, 2));
    } catch (err: any) {
      setQuickTestResult('Error: ' + (err.message || 'Execution failed'));
    }
  };

  const runModalTest = async () => {
    setToolTesting(true);
    setToolTestResult(null);
    try {
      let parsedArgs = {};
      try {
        parsedArgs = JSON.parse(toolTestArgs || '{}');
      } catch {
        throw new Error('Test arguments must be valid JSON');
      }
      const targetName = toolDraft.name.trim() || editingTool?.id || 'get_weather';
      const res = await fetch(`/api/tools/${targetName}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ arguments: parsedArgs }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Tool test failed');
      setToolTestResult(JSON.stringify(data.result, null, 2));
    } catch (err: any) {
      setToolTestResult('Error: ' + (err.message || 'Execution failed'));
    } finally {
      setToolTesting(false);
    }
  };

  const saveToolConfig = async () => {
    const requestedRoute = agentId;
    if (!toolDraft.name.trim()) {
      setToolModalError('Tool identifier name is required');
      return;
    }
    if (!toolDraft.description.trim()) {
      setToolModalError('Description is required so the agent knows when to use it');
      return;
    }
    setToolSaving(true);
    setToolModalError('');
    try {
      const cleanName = toolDraft.name.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
      const isEdit = !!editingTool;
      const url = isEdit ? `/api/tools/${editingTool.id}` : '/api/tools';
      const method = isEdit ? 'PUT' : 'POST';
      let parsedParameters: Record<string, unknown> | undefined;
      if (cleanName === 'get_weather') {
        parsedParameters = {
          type: 'object',
          properties: { location: { type: 'string', description: 'City name or location' } },
          required: ['location'],
        };
      } else if (toolDraft.parameters_schema.trim()) {
        try {
          parsedParameters = JSON.parse(toolDraft.parameters_schema);
        } catch {
          setToolModalError('Parameters JSON Schema must be valid JSON.');
          setToolSaving(false);
          return;
        }
      }
      if (toolDraft.execution_type === 'webhook' && !toolDraft.webhook_url.trim().startsWith('https://')) {
        setToolModalError('Webhook Endpoint URL must start with https://');
        setToolSaving(false);
        return;
      }
      const payload: any = {
        name: cleanName,
        label: toolDraft.label.trim() || cleanName,
        description: toolDraft.description.trim(),
        execution_type: toolDraft.execution_type,
        mock_response: toolDraft.mock_response,
        webhook_url: toolDraft.webhook_url.trim(),
        ...(parsedParameters ? { parameters: parsedParameters } : {}),
      };
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Failed to save tool');
      if (routeRef.current !== requestedRoute) return;

      setDraft(prev => ({
        ...prev,
        assigned_tools: Array.from(new Set([...(prev.assigned_tools || []), cleanName])),
      }));
      setToolsRetry(c => c + 1);
      setToolEditorOpen(false);
    } catch (err: any) {
      setToolModalError(err.message || 'Failed to save tool');
    } finally {
      setToolSaving(false);
    }
  };
  const save = async (event: FormEvent) => {
    event.preventDefault(); const requestedRoute = agentId; setSaveError('');
    if (!draft.name?.trim()) { setStep('basics'); setSaveError('Give your agent a name before saving.'); return; }
    if (!draft.system_prompt?.trim()) { setStep('instructions'); setSaveError('Add instructions so your agent knows how to respond.'); return; }
    setSaving(true);
    try { const saved = await onSaveAgent({ ...draft, id: editingId || undefined, name: draft.name.trim(), role: draft.role?.trim() || 'Voice assistant' }); if (routeRef.current !== requestedRoute) return; if (saved) { setDraft(structuredClone(saved)); setBaseline(JSON.stringify(saved)); setEditingId(saved.id); initialized.current = saved.id; setSaving(false); if (agentId === 'new') navigate('/agents/' + encodeURIComponent(saved.id), { replace: true }); } setNotice('Agent saved. Use New test to try the latest saved settings.'); setIsCreatingNew?.(false); }
    catch (err) { if (routeRef.current === requestedRoute) setSaveError(err instanceof Error ? err.message : 'Could not save your agent.'); }
    finally { if (routeRef.current === requestedRoute) setSaving(false); }
  };
  const savedAgent = agents.find(value => value.id === editingId);
  const dirty = JSON.stringify(draft) !== baseline;
  const sections = [{ id: 'basics', title: 'Overview' }, { id: 'instructions', title: 'Instructions' }, { id: 'voice', title: 'Voice & model' }, { id: 'tools', title: 'Tools & Webhooks' }, { id: 'calendar', title: 'Calendar (Cal.com)' }, { id: 'knowledge', title: 'Knowledge' }, { id: 'publish', title: 'Publish' }] as const;
  if (agentId && (loading || (agentId !== 'new' && !agents.some(value => value.id === agentId)))) return <section className="agent-route-state"><Link to="/agents">← All agents</Link>{loading ? <p role="status">Loading your agent…</p> : <><h2>{error ? 'Could not load your agent' : 'Agent not found'}</h2><p>{error || 'This agent may have been deleted or belongs to another workspace.'}</p>{error && <button className="btn btn-secondary" onClick={onRetry}>Try again</button>}</>}</section>;
  return <div className="agents-page">
    {!agentId && <AgentRoster agents={agents} activeAgent={activeAgent} voices={voices} loading={loading} error={error} onRetry={onRetry} onCreate={() => open()} onEdit={open} onSelect={agent => { onSelectAgent(agent); open(agent); }} onTest={agent => open(agent)} onCall={onStartVoiceCall} onDelete={onDeleteAgent} onVoiceLibrary={() => setLibrary(true)} onDeploy={agent => navigate('/agents/' + encodeURIComponent(agent.id) + '?section=publish')} onKnowledge={id => navigate('/agents/' + encodeURIComponent(id) + '?section=knowledge')} />}

    {agentId && editor && <section className="agent-detail-page">
      <Link className="agent-back-link" to="/agents">← All agents</Link>
      <header className="agent-detail-heading"><div><span className="workflow-eyebrow">AGENT WORKSPACE</span><h2>{draft.name || 'Create your agent'}</h2><p>{draft.role || 'Configure your assistant and test a conversation in one place.'}</p>{editingId && <small>Agent ID: {editingId}</small>}</div><div className="agent-detail-heading-actions"><span className="agent-detail-state">{dirty ? 'Unsaved changes' : editingId ? 'Saved draft' : 'New agent'}</span><button type="submit" form="agent-settings-form" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : editingId ? 'Save agent' : 'Create agent'}</button></div></header>
      <nav className="agent-detail-tabs" aria-label="Agent workspace sections">{sections.map(item => <button key={item.id} type="button" aria-current={step === item.id ? 'page' : undefined} className={step === item.id ? 'active' : ''} disabled={!editingId && (item.id === 'knowledge' || item.id === 'publish')} onClick={() => { setStep(item.id); const next = new URLSearchParams(search); next.set('section', item.id); setSearch(next, { replace: true }); }}>{item.title}</button>)}</nav>
      {notice && <p className="agent-save-notice" role="status">{notice}</p>}
      <div className="agent-detail-layout"><section className="agent-detail-settings">
      {step === 'knowledge' && savedAgent && <KnowledgeTab key={savedAgent.id} agents={[savedAgent]} activeAgent={savedAgent} playVoice={() => {}} onTestAgent={() => { const panel = document.querySelector<HTMLElement>('.agent-detail-test'); panel?.scrollIntoView({ behavior: 'smooth', block: 'start' }); panel?.querySelector<HTMLButtonElement>('.voice-mic-button')?.focus(); }} />}
      {step === 'publish' && savedAgent && <>{dirty && <p className="workflow-error">Save your changes in Overview before publishing. Publishing uses your saved agent.</p>}<DeploymentPanel inline agent={savedAgent} onClose={() => setStep('basics')} /></>}
      <div className="agent-editor agent-editor-page" hidden={step === 'knowledge' || step === 'publish'} ref={dialog}>
      <form id="agent-settings-form" onSubmit={save} className="agent-editor-form"><div className="agent-editor-body">
        <nav className="agent-editor-steps" aria-label="Agent setup steps">{([{ id: 'basics', title: 'Identity', hint: 'Name & templates' }, { id: 'instructions', title: 'Conversation', hint: 'Greeting & prompt' }, { id: 'voice', title: 'Voice & language', hint: '11 Indian locales' }, { id: 'tools', title: 'Tools & Webhooks', hint: 'Live HTTPS APIs' }, { id: 'calendar', title: 'Calendar (Cal.com)', hint: 'Per-agent IST sync' }] as const).map((item, index) => <button key={item.id} type="button" className={step === item.id ? 'is-current' : ''} onClick={() => setStep(item.id)} aria-current={step === item.id ? 'step' : undefined}><span>{index + 1}</span><div><strong>{item.title}</strong><small>{item.hint}</small></div></button>)}<div className="editor-tip"><strong>Ready to test?</strong><p>Save your agent, then choose Talk to agent. Allow the microphone and say hello.</p></div></nav>
        <div className="agent-editor-fields">{saveError && <p className="workflow-error" role="alert">{saveError}</p>}
          {step === 'basics' && <>
            {!editingId && (
              <div style={{ marginBottom: '1rem' }}>
                <span style={{ display: 'block', fontSize: '0.74rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#64748b', marginBottom: '0.5rem' }}>Start from an India-Ready Template</span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.55rem' }}>
                  {[
                    { title: 'Customer Support', sub: 'en-IN / hi-IN · Orders', name: 'Priya', role: 'Customer Support & Billing', lang: 'en-IN', greeting: 'Namaste! I am Priya from customer support. How can I help you today?', prompt: 'You are Priya, a polite Indian customer support specialist. Speak naturally in concise 1-2 sentence spoken replies matching English or Hinglish.' },
                    { title: 'Appointment Setter', sub: 'Cal.com IST · Clinics', name: 'Ananya', role: 'Consultation & Booking Desk', lang: 'en-IN', greeting: 'Hello! I am Ananya. Would you like to book or reschedule an appointment?', prompt: 'You are Ananya, an appointment booking specialist. Check live Cal.com slots in IST and confirm caller name, email, and time concisely.' },
                    { title: 'Outbound Sales', sub: '+91 SIP · Lead Qualify', name: 'Rohan', role: 'Inbound & Outbound Sales', lang: 'hi-IN', greeting: 'Namaste! Main Rohan bol raha hoon. Kya aapke paas do minute hain hamare plan ke baare mein baat karne ke liye?', prompt: 'You are Rohan, a friendly Indian sales specialist. Qualify the caller need in 1-2 short spoken sentences in Hindi or Hinglish.' },
                  ].map(tpl => (
                    <button
                      key={tpl.title}
                      type="button"
                      onClick={() => setDraft(prev => ({ ...prev, name: tpl.name, role: tpl.role, default_language: tpl.lang, languages_supported: [tpl.lang], greeting: tpl.greeting, system_prompt: tpl.prompt }))}
                      style={{ textAlign: 'left', padding: '0.65rem 0.75rem', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#f8fafc', cursor: 'pointer' }}
                    >
                      <strong style={{ display: 'block', fontSize: '0.82rem', color: '#0f172a' }}>{tpl.title}</strong>
                      <small style={{ fontSize: '0.72rem', color: '#64748b' }}>{tpl.sub}</small>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <h3>Who is your agent?</h3><p className="field-intro">A clear name and purpose make it easier to find and test your assistant.</p><label htmlFor="agent-name">Agent name <span>Required</span></label><input id="agent-name" maxLength={120} className="form-input" value={draft.name || ''} onChange={event => update('name', event.target.value)} placeholder="e.g. Maya" /><label htmlFor="agent-role">Purpose</label><input id="agent-role" className="form-input" maxLength={200} value={draft.role || ''} onChange={event => update('role', event.target.value)} placeholder="e.g. Customer support for a travel agency" /><div className="editor-agent-preview"><div>{draft.name?.slice(0, 1) || 'A'}</div><section><strong>{draft.name || 'Your agent'}</strong><p>{draft.role || 'Add a purpose above'}</p></section><span>Draft</span></div></>}
          {step === 'instructions' && <><h3>Shape the conversation</h3><p className="field-intro">Write in plain language. Set the tone, what to help with, and what to avoid.</p><label htmlFor="agent-greeting">First greeting</label><textarea id="agent-greeting" className="form-input" rows={3} maxLength={2000} value={draft.greeting || ''} onChange={event => update('greeting', event.target.value)} /><label htmlFor="agent-prompt">Agent instructions <span>Required</span></label><textarea id="agent-prompt" className="form-input" rows={7} maxLength={30000} value={draft.system_prompt || ''} onChange={event => update('system_prompt', event.target.value)} /><small>Example: You help guests with opening hours and bookings. Be friendly, ask one question at a time, and use the attached knowledge for facts.</small></>}
          {step === 'voice' && <><h3>Choose how it sounds</h3><p className="field-intro">Cloud tests use the saved Cartesia voice when enabled. Browser previews use device speech; other provider voices require their own integration.</p><label htmlFor="agent-language">Spoken language</label><select id="agent-language" className="form-select" value={draft.default_language || 'en'} onChange={event => { update('default_language', event.target.value); update('languages_supported', [...new Set([...(draft.languages_supported || []), event.target.value])]); }}>{languages.map(language => <option key={language.code} value={language.code}>{language.name}</option>)}</select><label htmlFor="agent-voice">Provider voice</label><select id="agent-voice" className="form-select" value={draft.voice_id} onChange={event => update('voice_id', event.target.value)}>{!voices.some(voice => voice.id === draft.voice_id) && <option value={draft.voice_id}>Saved voice</option>}{voices.map(voice => <option key={voice.id} value={voice.id}>{voice.name}</option>)}</select>{draft.voice_id?.startsWith('sarvam:') && <small>Sarvam Bulbul active — choose any Indian language above (English India, Hindi, Tamil, Telugu, Kannada, Malayalam, Marathi, Bengali, Gujarati, Punjabi, or Odia). Requires SARVAM_API_KEY in .env.</small>}<label htmlFor="agent-model">Language model</label><select id="agent-model" className="form-select" value={draft.llm_model} onChange={event => update('llm_model', event.target.value)}><option value="gemini/gemini-3.5-flash-lite">Google Gemini 3.5 Flash Lite (Recommended - High Quota)</option><option value="gemini/gemini-flash-lite-latest">Google Gemini Flash Lite Latest (Ultra Fast)</option><option value="gemini/gemini-3.1-flash-lite">Google Gemini 3.1 Flash Lite</option><option value="gemini/gemini-3.5-flash">Google Gemini 3.5 Flash</option><option value="gemini/gemini-3.8-flash">Google Gemini 3.8 Flash</option>{draft.llm_model?.startsWith('gemini/') && !['gemini/gemini-3.5-flash-lite', 'gemini/gemini-flash-lite-latest', 'gemini/gemini-3.1-flash-lite', 'gemini/gemini-3.5-flash', 'gemini/gemini-3.8-flash'].includes(draft.llm_model) && <option value={draft.llm_model}>Saved Gemini model ({draft.llm_model.slice(7)})</option>}<option value="gpt-4o-mini">OpenAI GPT-4o Mini</option><option value="gpt-4o">OpenAI GPT-4o</option><option value="groq/llama-3.1-8b-instant">Groq Llama 3.1 8B</option><option value="openrouter/openrouter/free">OpenRouter Free Auto-Router (Recommended)</option><option value="openrouter/nvidia/nemotron-3.5-lightning:free">OpenRouter Nemotron 3.5 Lightning (Free)</option><option value="openrouter/google/gemma-4-26b-a4b-it:free">OpenRouter Gemma 4 26B (Free)</option><option value="openrouter/openai/gpt-4o-mini">OpenRouter GPT-4o Mini</option><option value="openrouter/google/gemini-2.5-flash">OpenRouter Gemini 2.5 Flash</option>{draft.llm_model?.startsWith('openrouter/') && !['openrouter/openrouter/free', 'openrouter/nvidia/nemotron-3.5-lightning:free', 'openrouter/google/gemma-4-26b-a4b-it:free', 'openrouter/openai/gpt-4o-mini', 'openrouter/google/gemini-2.5-flash'].includes(draft.llm_model) && <option value={draft.llm_model}>Saved OpenRouter model ({draft.llm_model.slice(11)})</option>}</select>{draft.llm_model?.startsWith('openrouter/') && <><label htmlFor="openrouter-model-id">OpenRouter model ID</label><input className="form-input" id="openrouter-model-id" value={draft.llm_model.slice(11)} onChange={event => update('llm_model', 'openrouter/' + event.target.value)} maxLength={120} /><small>Any model slug from openrouter.ai/models. Requires OPENROUTER_API_KEY and live mode on the server.</small></>}{draft.llm_model?.startsWith('gemini/') && <><label htmlFor="gemini-model-id">Gemini model ID</label><input className="form-input" id="gemini-model-id" value={draft.llm_model.slice(7)} onChange={event => update('llm_model', 'gemini/' + event.target.value)} maxLength={120} /><small>Use a model available to your Google AI Studio account. Requires GEMINI_API_KEY and live mode on the server.</small></>}<small>Live model use requires a server key. Free demo mode does not call a language model.</small><details className="editor-advanced"><summary>Advanced settings</summary><label htmlFor="agent-temperature">Response creativity: {draft.llm_temperature}</label><input id="agent-temperature" type="range" min="0" max="2" step="0.1" value={draft.llm_temperature} onChange={event => update('llm_temperature', Number(event.target.value))} /><p>Manage tool assignments in the Tools step.</p></details></>}
          {step === 'tools' && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <h3 style={{ margin: 0 }}>Add & Manage Tools</h3>
                  <p className="field-intro" style={{ margin: '4px 0 0 0' }}>
                    Assign tools to your agent. {draft.assigned_tools?.length || 0} selected.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13, background: '#f5f3ff', color: '#6d28d9', borderColor: '#c4b5fd' }}
                  onClick={openNewToolModal}
                >
                  ✨ + Create Custom Tool
                </button>
              </div>

              <div className="pill-emerald" style={{ borderRadius: 8, padding: '10px 14px', marginBottom: 14, fontSize: 12, lineHeight: 1.5, fontWeight: 500 }}>
                ⚡ <strong>Real Live Tools:</strong> <em>get_weather</em> fetches live Open-Meteo forecasts. Use <strong>+ Create Custom Tool</strong> for any client&apos;s HMAC-SHA256 signed HTTPS webhook, or open the <strong>Calendar (Cal.com)</strong> tab for per-agent booking.
              </div>

              {toolsLoading && <p role="status">Loading tools…</p>}
              {toolsError && (
                <div className="workflow-error" role="alert">
                  {toolsError} <button type="button" className="btn btn-secondary" onClick={() => setToolsRetry(value => value + 1)}>Retry</button>
                </div>
              )}

              {quickTestResult && (
                <div style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 8, padding: 12, marginBottom: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <strong style={{ fontSize: 12, color: '#1e293b' }}>🧪 Live Output ({quickTestTool}):</strong>
                    <button type="button" style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 14, color: '#64748b' }} onClick={() => setQuickTestResult(null)}>✕</button>
                  </div>
                  <pre style={{ margin: 0, fontSize: 11, background: '#0f172a', color: '#38bdf8', padding: 8, borderRadius: 6, overflowX: 'auto', maxHeight: 160 }}>
                    {quickTestResult}
                  </pre>
                </div>
              )}

              <div className="agent-tool-list">
                {tools.filter(tool => tool.id === 'get_weather' || tool.execution_type === 'webhook').map(tool => (
                  <div key={tool.id} className="agent-tool-option" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, padding: 14 }}>
                    <label style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flex: 1, cursor: 'pointer', margin: 0 }}>
                      <input
                        type="checkbox"
                        checked={(draft.assigned_tools || []).includes(tool.id)}
                        onChange={() => toggleTool(tool.id)}
                        disabled={saving}
                        style={{ marginTop: 4 }}
                      />
                      <div style={{ flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 14 }}>{tool.label || tool.name}</strong>
                          <code style={{ fontSize: 11, background: '#e2e8f0', color: '#475569', padding: '1px 6px', borderRadius: 4 }}>{tool.id}</code>
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              textTransform: 'uppercase',
                              padding: '2px 7px',
                              borderRadius: 9999,
                              letterSpacing: '0.04em',
                              background: tool.execution_type === 'live_weather' || tool.id === 'get_weather' ? '#e0f2fe' : tool.execution_type === 'live_calendar' || ['check_availability', 'book_appointment', 'check_booking'].includes(tool.id) ? '#ede9fe' : tool.execution_type === 'webhook' ? '#dcfce7' : '#f1f5f9',
                              color: tool.execution_type === 'live_weather' || tool.id === 'get_weather' ? '#0284c7' : tool.execution_type === 'live_calendar' || ['check_availability', 'book_appointment', 'check_booking'].includes(tool.id) ? '#6d28d9' : tool.execution_type === 'webhook' ? '#16a34a' : '#475569',
                            }}
                          >
                            {tool.execution_type === 'live_weather' || tool.id === 'get_weather' ? '⚡ Live Weather' : tool.execution_type === 'live_calendar' || ['check_availability', 'book_appointment', 'check_booking'].includes(tool.id) ? '📅 Live Calendar' : tool.execution_type === 'webhook' ? '🌐 Live Webhook' : '📦 Custom'}
                          </span>
                        </div>
                        <small style={{ display: 'block', marginTop: 4, color: '#64748b' }}>{tool.description}</small>
                      </div>
                    </label>
                    <div style={{ display: 'flex', gap: 6, flexShrink: 0, marginTop: 2 }}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: '4px 8px', fontSize: 12, borderRadius: 6 }}
                        title="Test this tool"
                        onClick={() => runQuickTest(tool)}
                      >
                        🧪 Test
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: '4px 8px', fontSize: 12, borderRadius: 6 }}
                        title="Edit tool configuration"
                        onClick={() => openEditToolModal(tool)}
                      >
                        ✏️ Edit
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {!toolsLoading && (draft.assigned_tools || []).filter(id => !tools.some(tool => tool.id === id)).map(id => (
                <label className="agent-tool-option" key={id}>
                  <input type="checkbox" checked onChange={() => toggleTool(id)} disabled={saving} />
                  <div>
                    <strong>{id}</strong>
                    <small>Saved assignment — definition unavailable. Uncheck to remove.</small>
                  </div>
                </label>
              ))}
            </>
          )}
          {step === 'calendar' && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                <div>
                  <h3 style={{ margin: 0 }}>Per-Agent Calendar (Cal.com)</h3>
                  <p className="field-intro" style={{ margin: '4px 0 0 0' }}>
                    Isolated to <strong>{draft.name || 'this agent'}</strong> only — never shared with other agents or clients.
                  </p>
                </div>
                <span className={`latency-pill ${agentCalcom?.configured ? 'is-fast' : 'is-mid'}`}>
                  {agentCalcom?.configured ? `Connected · AES-256-GCM (${agentCalcom.key_hint})` : 'Not Connected'}
                </span>
              </div>
              {!editingId ? (
                <p className="field-intro">Create and save this agent first, then paste its private Cal.com API key and Event Type ID here.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                    <div>
                      <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Cal.com API Key (Encrypted at rest)</label>
                      <input type="password" className="form-input" placeholder={agentCalcom?.configured ? 'Paste new Cal.com API key to update' : 'cal_live_...'} value={calKeyInput} onChange={e => setCalKeyInput(e.target.value)} />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Event Type ID</label>
                      <input type="number" className="form-input" placeholder="e.g. 48219" value={calEventIdInput} onChange={e => setCalEventIdInput(e.target.value)} />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Timezone</label>
                      <input type="text" className="form-input" placeholder="Asia/Kolkata" value={calTzInput} onChange={e => setCalTzInput(e.target.value)} />
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-primary" disabled={calBusy} onClick={() => void saveAgentCalcom()}>{calBusy ? 'Saving…' : 'Save & Encrypt Credentials'}</button>
                    {agentCalcom?.configured && (
                      <>
                        <button type="button" className="btn btn-secondary" disabled={calBusy} onClick={() => void testAgentCalcom()}>Test Live Slots</button>
                        <button type="button" className="btn btn-secondary" style={{ color: '#be123c', borderColor: '#fecdd3' }} disabled={calBusy} onClick={() => void disconnectAgentCalcom()}>Disconnect</button>
                      </>
                    )}
                  </div>
                  <p style={{ margin: 0, fontSize: 12, color: '#64748b' }}>
                    Once connected, live <code>calcom_check_slots</code> and <code>calcom_book_meeting</code> tools are automatically enabled for <strong>{draft.name}</strong>.
                  </p>
                  {calMsg && <p role="status" style={{ margin: 0, fontSize: 12, color: '#4338ca' }}>{calMsg}</p>}
                  {calSlots.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                      {calSlots.map(slot => (
                        <span key={slot} className="pill-indigo" style={{ padding: '0.25rem 0.6rem', borderRadius: 6, fontSize: 12, fontFamily: 'var(--font-mono)' }}>{slot}</span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div></div>
        <footer className="workflow-footer"><p>Save a draft first. Publish it when you are happy with the test.</p><div><button className="btn btn-secondary" type="button" disabled={saving} onClick={close}>Cancel</button><button className="btn btn-primary" disabled={saving} type="submit">{saving ? 'Saving…' : editingId ? 'Save changes' : 'Create agent'}</button></div></footer>
      </form>
    </div></section><aside className="agent-detail-test" aria-label="Test agent conversation"><div className="agent-test-intro"><StudioIcon name="voice" size={19} /><div><strong>Try a real conversation</strong><p>{dirty ? 'Save your changes, then choose New test.' : 'New test starts with your latest saved settings.'}</p></div></div>{savedAgent ? <LiveVoiceCallModal key={savedAgent.id} embedded isOpen agent={savedAgent} onClose={() => {}} onViewAnalytics={() => navigate('/history')} /> : <div className="agent-test-placeholder"><div className="agent-test-orb"><StudioIcon name="voice" size={40} /></div><h3>Your agent is almost ready</h3><p>Create your agent to start a voice conversation here.</p></div>}</aside></div></section>}

    {toolEditorOpen && (
      <div className="agent-tool-inline" style={{ marginTop: 24 }}>
        <div className="agent-editor" style={{ maxWidth: '100%', maxHeight: 'none' }}>
          <header className="workflow-header">
            <div>
              <span className="workflow-eyebrow">TOOL BUILDER</span>
              <h2>{editingTool ? `Edit Tool: ${editingTool.label || editingTool.name}` : 'Create Custom Tool'}</h2>
              <p>Configure live fetching, webhooks, or mock responses for your voice agent.</p>
            </div>
            <button className="workflow-close" onClick={() => setToolEditorOpen(false)}>×</button>
          </header>
          <div style={{ padding: '18px 24px' }}>
            {toolModalError && <p className="workflow-error" role="alert">{toolModalError}</p>}
            
            <label style={{ display: 'block', fontWeight: 600, fontSize: 13, marginBottom: 4 }}>
              Tool Identifier Name <span style={{ color: '#ef4444' }}>*</span>
            </label>
            <input
              className="form-input"
              value={toolDraft.name}
              disabled={!!editingTool && !editingTool.is_custom && editingTool.id === 'get_weather'}
              onChange={e => setToolDraft(prev => ({ ...prev, name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') }))}
              placeholder="e.g. get_weather, check_crypto, track_order"
              style={{ marginBottom: 12 }}
            />

            <label style={{ display: 'block', fontWeight: 600, fontSize: 13, marginBottom: 4 }}>
              Display Label
            </label>
            <input
              className="form-input"
              value={toolDraft.label}
              onChange={e => setToolDraft(prev => ({ ...prev, label: e.target.value }))}
              placeholder="e.g. 🌤️ Live Weather, 📦 Order Tracker"
              style={{ marginBottom: 12 }}
            />

            <label style={{ display: 'block', fontWeight: 600, fontSize: 13, marginBottom: 4 }}>
              Description for Agent (instructions when to invoke) <span style={{ color: '#ef4444' }}>*</span>
            </label>
            <textarea
              className="form-input"
              rows={3}
              value={toolDraft.description}
              onChange={e => setToolDraft(prev => ({ ...prev, description: e.target.value }))}
              placeholder="e.g. Get current real-time weather and temperature for any city or location."
              style={{ marginBottom: 12 }}
            />

            <label style={{ display: 'block', fontWeight: 600, fontSize: 13, marginBottom: 4 }}>
              Execution Type
            </label>
            <select
              className="form-select"
              value={toolDraft.execution_type}
              onChange={e => setToolDraft(prev => ({ ...prev, execution_type: e.target.value as any }))}
              style={{ marginBottom: 14 }}
            >
              <option value="live_weather">⚡ Live Weather Fetch (Open-Meteo Real-Time API)</option>
              <option value="webhook">🌐 Live Webhook (HTTP POST to external URL)</option>
              <option value="mock">📦 Custom Mock Response (Configurable JSON)</option>
            </select>

            {toolDraft.execution_type === 'webhook' && (
              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontWeight: 600, fontSize: 13, marginBottom: 4 }}>
                  Live Backend Webhook URL (HTTPS) <span style={{ color: '#ef4444' }}>*</span>
                </label>
                <input
                  className="form-input"
                  value={toolDraft.webhook_url}
                  onChange={e => setToolDraft(prev => ({ ...prev, webhook_url: e.target.value }))}
                  placeholder="https://api.yourbackend.com/tickets"
                />
                <small style={{ display: 'block', marginTop: 4, color: '#64748b' }}>
                  VoiceAI sends an HMAC-SHA256 signed POST (<code>X-VoiceAI-Signature</code>) with <code>{'{ event, tool, workspace_id, agent_id, arguments }'}</code>.
                </small>
              </div>
            )}

            <div style={{ marginBottom: 14 }}>
              <label style={{ display: 'block', fontWeight: 600, fontSize: 13, marginBottom: 4 }}>
                Parameters JSON Schema (what details the agent extracts &amp; sends)
              </label>
              <textarea
                className="form-input"
                rows={6}
                style={{ fontFamily: 'monospace', fontSize: 12 }}
                value={toolDraft.parameters_schema}
                onChange={e => setToolDraft(prev => ({ ...prev, parameters_schema: e.target.value }))}
              />
            </div>

            {toolDraft.execution_type === 'mock' && (
              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontWeight: 600, fontSize: 13, marginBottom: 4 }}>
                  Mock JSON Response
                </label>
                <textarea
                  className="form-input"
                  rows={4}
                  value={toolDraft.mock_response}
                  onChange={e => setToolDraft(prev => ({ ...prev, mock_response: e.target.value }))}
                  placeholder='{"status": "delivered", "date": "today"}'
                />
              </div>
            )}

            {/* Live Test Section */}
            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 12, marginBottom: 16 }}>
              <strong style={{ fontSize: 13, color: '#1e293b' }}>🧪 Test Live Execution</strong>
              <p style={{ margin: '4px 0 8px 0', fontSize: 12, color: '#64748b' }}>
                Provide test arguments in JSON format and verify tool output:
              </p>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="form-input"
                  value={toolTestArgs}
                  onChange={e => setToolTestArgs(e.target.value)}
                  placeholder='{"location": "London"}'
                  style={{ fontSize: 12 }}
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={toolTesting || !toolDraft.name}
                  onClick={runModalTest}
                  style={{ flexShrink: 0 }}
                >
                  {toolTesting ? 'Testing…' : 'Run Test'}
                </button>
              </div>
              {toolTestResult && (
                <pre style={{ margin: '10px 0 0 0', fontSize: 11, background: '#0f172a', color: '#38bdf8', padding: 8, borderRadius: 6, overflowX: 'auto', maxHeight: 150 }}>
                  {toolTestResult}
                </pre>
              )}
            </div>
          </div>
          <footer className="workflow-footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              {editingTool && editingTool.is_custom && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ color: '#ef4444', borderColor: '#fca5a5' }}
                  onClick={async () => {
                    if (!window.confirm(`Delete custom tool "${editingTool.id}"?`)) return;
                    await fetch(`/api/tools/${editingTool.id}`, { method: 'DELETE' });
                    setToolsRetry(c => c + 1);
                    setToolEditorOpen(false);
                  }}
                >
                  Delete Tool
                </button>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setToolEditorOpen(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" disabled={toolSaving} onClick={saveToolConfig}>
                {toolSaving ? 'Saving…' : editingTool ? 'Save Changes' : 'Create Tool'}
              </button>
            </div>
          </footer>
        </div>
      </div>
    )}

    <VoiceLibraryModal isOpen={library} onClose={() => setLibrary(false)} selectedVoiceId={draft.voice_id || ''} onSelectVoice={(id, name) => { update('voice_id', id); update('voice_name', name); }} />
  </div>;
}
