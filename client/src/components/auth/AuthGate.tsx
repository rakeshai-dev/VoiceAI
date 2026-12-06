import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import './auth.css';
import { LiveVoiceCallModal } from '../voice/LiveVoiceCallModal';
import { IconMic } from '../common/Icons';

interface User { id: string; name: string; email: string; workspace_id: string }
const AuthContext = createContext<{ user: User | null; logout: () => Promise<void> }>({ user: null, logout: async () => {} });
export const useAccount = () => useContext(AuthContext);
export const WORKSPACE_PAGES = new Set(['overview', 'agents', 'knowledge', 'playground', 'analytics', 'campaigns', 'telephony', 'evals', 'hitl', 'monitor', 'inspector', 'reports', 'calendar', 'features', 'mcp']);
const demoAgent = { id: 'public-demo', name: 'Maya', role: 'Browser voice demo', avatar: '🎧', voice_id: 'browser', llm_model: 'demo', llm_temperature: .3, system_prompt: '', assigned_tools: [], greeting: 'Namaste! I am Maya. Ask me anything to try live voice.' };

const INDIAN_LOCALES = ['en-IN', 'hi-IN', 'ta-IN', 'te-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'bn-IN', 'gu-IN', 'pa-IN', 'od-IN'];

export function AuthGate({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);
  const [view, setView] = useState<'landing' | 'auth'>('landing');
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/auth/me', { signal: controller.signal }).then(async response => {
      if (response.ok) setUser((await response.json()).user);
      else if (response.status !== 401) setError('The server is unavailable. Please try again.');
    }).catch(err => { if (err.name !== 'AbortError') setError('Cannot reach the server. Check your connection.'); }).finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, []);

  const logout = async () => {
    const response = await fetch('/api/auth/logout', { method: 'POST' });
    if (response.ok || response.status === 401) { setUser(null); setPassword(''); setMode('login'); setView('auth'); setError(''); }
    else throw new Error('Could not sign out. Please try again.');
  };

  const openAuth = (nextMode: 'login' | 'signup') => {
    setMode(nextMode);
    setError('');
    setView('auth');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      if (mode === 'signup') {
        const response = await fetch('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, email, password }) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error?.message || 'Could not create your account.');
      }
      const response = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Could not sign in.');
      setUser(result.user); setPassword('');
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to connect. Please try again.'); }
    finally { setBusy(false); }
  };

  if (checking) return <main className="auth-loading"><p role="status">Opening your VoiceAI workspace…</p></main>;
  if (user) return <AuthContext.Provider value={{ user, logout }}><div key={user.id}>{children}</div></AuthContext.Provider>;

  if (view === 'auth') {
    return (
      <main className="auth-split-shell">
        <section className="auth-split-brand">
          <div className="auth-brand-top">
            <button type="button" className="auth-logo-btn" onClick={() => setView('landing')}>
              <span className="auth-logo-mark">V</span>
              <span><strong>VoiceAI Studio</strong><small>Enterprise Voice AI</small></span>
            </button>
          </div>
          <div className="auth-brand-copy">
            <h1>Production Voice AI for Indian &amp; Global Teams</h1>
            <ul>
              <li>Sub-200ms Cartesia WebSocket &amp; Sarvam AI Indian Voices</li>
              <li>Direct LiveKit Cloud +91 SIP Trunking at ₹0.50/min</li>
              <li>Isolated Multi-Tenant Workspaces with AES-256-GCM Encryption</li>
            </ul>
          </div>
          <div className="auth-brand-telemetry">
            <span className="telemetry-dot" />
            <span>LiveKit India South (Hyderabad) · 178ms Median TTS</span>
          </div>
        </section>

        <section className="auth-split-form" aria-labelledby="auth-title">
          <div className="auth-form-card">
            <div className="auth-segmented" role="tablist">
              <button type="button" role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'is-active' : ''} onClick={() => { setMode('login'); setError(''); }}>Sign In</button>
              <button type="button" role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'is-active' : ''} onClick={() => { setMode('signup'); setError(''); }}>Create Account</button>
            </div>
            <h2 id="auth-title">{mode === 'signup' ? 'Create your workspace' : 'Welcome back'}</h2>
            <p className="auth-form-sub">{mode === 'signup' ? 'Start building with your own private VoiceAI workspace.' : 'Enter your credentials to access your VoiceAI workspace.'}</p>

            <form onSubmit={submit} className="auth-form-fields">
              {mode === 'signup' && (
                <label>
                  <span>Full name</span>
                  <input autoComplete="name" required maxLength={120} placeholder="Rakesh Kushwaha" value={name} onChange={event => setName(event.target.value)} />
                </label>
              )}
              <label>
                <span>Email address</span>
                <input type="email" autoComplete="email" required maxLength={254} placeholder="name@company.com" value={email} onChange={event => setEmail(event.target.value)} />
              </label>
              <label>
                <span>Password</span>
                <input type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} required minLength={10} maxLength={128} placeholder="Minimum 10 characters" value={password} onChange={event => setPassword(event.target.value)} aria-describedby="password-help" />
              </label>
              <small id="password-help" className="auth-hint">Use at least 10 characters.</small>
              {error && <p className="auth-error" role="alert">{error}</p>}
              <button className="btn btn-primary auth-submit-btn" disabled={busy} type="submit">
                {busy ? 'Please wait…' : mode === 'signup' ? 'Create Workspace' : 'Sign In to Workspace'}
              </button>
            </form>

            <div className="auth-divider"><span>or</span></div>

            <button type="button" className="auth-guest-btn" onClick={() => setDemoOpen(true)}>
              <IconMic size={16} />
              <span>Explore Instant Guest Demo (No Signup)</span>
            </button>

            <p className="auth-security-foot">HttpOnly session cookies · AES-256-GCM encrypted agent secrets</p>
          </div>
        </section>
        <LiveVoiceCallModal isOpen={demoOpen} onClose={() => setDemoOpen(false)} agent={demoAgent} demo />
      </main>
    );
  }

  return (
    <div className="landing-page">
      <header className="landing-nav">
        <div className="landing-nav-inner">
          <div className="landing-brand">
            <span className="auth-logo-mark">V</span>
            <strong>VoiceAI</strong>
          </div>
          <nav className="landing-links" aria-label="Product">
            <a href="#features">Architecture</a>
            <a href="#telephony">Indian +91 SIP</a>
            <a href="#languages">11 Languages</a>
          </nav>
          <div className="landing-nav-actions">
            <button type="button" className="landing-ghost-btn" onClick={() => openAuth('login')}>Sign In</button>
            <button type="button" className="landing-primary-btn" onClick={() => openAuth('signup')}>Start Free Workspace</button>
          </div>
        </div>
      </header>

      <section className="landing-hero">
        <div className="landing-hero-inner">
          <div className="landing-hero-copy">
            <span className="landing-eyebrow">● INDIA-FIRST PRODUCTION VOICE AI</span>
            <h1>Sub-200ms Voice AI Built for India (+91)</h1>
            <p>
              Deploy human-like voice agents across 11 Indian languages with ₹0.50/min BYO SIP telephony,
              Shared Hybrid Vector RAG, per-agent Cal.com scheduling, and HMAC-signed webhooks — zero Twilio markup.
            </p>
            <div className="landing-hero-ctas">
              <button type="button" className="landing-primary-btn landing-btn-lg" onClick={() => openAuth('signup')}>Launch Studio Free →</button>
              <button type="button" className="landing-outline-light landing-btn-lg" onClick={() => setDemoOpen(true)}>
                <IconMic size={16} />
                <span>Talk to Live Demo Agent</span>
              </button>
            </div>
            <div className="landing-trust-strip">
              <span>● 178ms Cartesia WS</span>
              <span>● LiveKit India South</span>
              <span>● AES-256 Encrypted</span>
            </div>
          </div>

          <div className="landing-demo-card">
            <div className="landing-demo-head">
              <div>
                <strong>Maya · Hinglish Concierge</strong>
                <small>+91 80 4568 1920 · India South SIP</small>
              </div>
              <span className="pill-emerald" style={{ padding: '0.2rem 0.55rem', borderRadius: '999px', fontSize: '0.72rem' }}>● Live</span>
            </div>
            <div className="landing-demo-wave">
              <div className="voice-wave-bars"><span /><span /><span /><span /><span /><span /></div>
              <span>00:18</span>
            </div>
            <div className="landing-demo-bubbles">
              <div className="demo-bubble agent">
                <small>Maya (hi-IN / en-IN)</small>
                <p>&ldquo;Namaste! Main Maya bol rahi hoon. Kya aap apna consultation slot kal subah 11 baje confirm karna chahenge?&rdquo;</p>
              </div>
              <div className="demo-bubble caller">
                <p>&ldquo;Haan, 11 AM works! Please book it on Cal.com.&rdquo;</p>
              </div>
            </div>
            <div className="landing-demo-metrics">
              <span>RAG 14ms</span>
              <span>LLM 320ms</span>
              <span>TTS 178ms</span>
              <strong>Cal.com · 200 OK</strong>
            </div>
          </div>
        </div>
      </section>

      <section id="features" className="landing-bento-section">
        <div className="landing-bento-header">
          <div>
            <span className="workflow-eyebrow">PRODUCTION ARCHITECTURE</span>
            <h2>Engineered for Indian Telephony &amp; Unit Economics</h2>
          </div>
          <p>Every millisecond and every paisa accounted for. Built for real high-concurrency +91 voice workflows.</p>
        </div>

        <div className="landing-bento-grid">
          <article id="telephony" className="landing-bento-card">
            <div className="bento-top"><h3>Indian +91 BYO SIP</h3><span className="pill-emerald">89% Cost Savings</span></div>
            <p>Connect Edesy, Vobiz, Plivo India, FreJun, or Exotel SIP trunks directly to LiveKit Cloud with zero platform markup.</p>
            <div className="bento-compare">
              <div><span>VoiceAI BYO SIP</span><strong>₹0.50/min</strong></div>
              <div className="compare-bar"><span className="fill-indigo" style={{ width: '14%' }} /></div>
              <div><span>Twilio Markup</span><span>₹4.50/min</span></div>
              <div className="compare-bar"><span className="fill-slate" style={{ width: '100%' }} /></div>
            </div>
          </article>

          <article id="languages" className="landing-bento-card">
            <div className="bento-top"><h3>11 Indian Languages</h3><span className="pill-indigo">Sarvam Bulbul · Cartesia</span></div>
            <p>Natural code-switching across Hinglish and regional Indian languages with sub-200ms streaming synthesis.</p>
            <div className="bento-lang-pills">
              {INDIAN_LOCALES.map(code => <span key={code}>{code}</span>)}
            </div>
          </article>

          <article className="landing-bento-card">
            <div className="bento-top"><h3>Shared Hybrid Vector RAG</h3><span className="pill-indigo">14ms Retrieval</span></div>
            <p>Upload SOPs, pricing PDFs, and policy docs once in your Workspace Library and share across multiple agents with zero chunk duplication.</p>
            <div className="bento-rag-box">
              <div><code>Pricing_Policy_2026.pdf</code><span className="pill-emerald">0.94</span></div>
              <div><code>Returns_FAQ.md</code><span className="pill-emerald">0.89</span></div>
            </div>
          </article>

          <article className="landing-bento-card">
            <div className="bento-top"><h3>Post-Call AI &amp; Unit Economics</h3><span className="pill-emerald">₹0.96/min Blended</span></div>
            <p>Automated call summaries, sentiment scoring, structured lead extraction, CSV export, and real-time ₹/min quota metering.</p>
            <div className="bento-rag-box">
              <div><span className="pill-emerald">Positive · Resolved</span><strong>₹0.96/min</strong></div>
              <small>&ldquo;Caller confirmed 11:00 AM IST consultation via Cal.com.&rdquo;</small>
            </div>
          </article>
        </div>

        <div className="landing-cta-banner">
          <div>
            <h3>Deploy your first +91 voice agent in minutes</h3>
            <p>Connect your Indian SIP trunk, upload your Knowledge Base, and ship production voice AI with predictable unit economics.</p>
          </div>
          <div className="landing-cta-actions">
            <button type="button" className="landing-primary-btn" onClick={() => openAuth('signup')}>Start Free Workspace</button>
            <button type="button" className="landing-outline-light" onClick={() => openAuth('login')}>Sign In</button>
          </div>
        </div>
      </section>

      <footer className="landing-footer">
        <div className="landing-footer-inner">
          <span><strong>VoiceAI</strong> · India-First Production Voice AI</span>
          <span className="pill-emerald" style={{ padding: '0.2rem 0.6rem', borderRadius: '999px', fontSize: '0.74rem' }}>● India South (Hyderabad) · Operational</span>
        </div>
      </footer>

      <LiveVoiceCallModal isOpen={demoOpen} onClose={() => setDemoOpen(false)} agent={demoAgent} demo />
    </div>
  );
}
