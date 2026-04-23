import React, { useEffect, useRef, useState, useCallback } from 'react';

interface LogEntry {
  id: number; ts: number; level: string; service: string; msg: string; claimable: boolean;
}
interface Claim { userId: string; userName: string; }

const WS_URL = 'ws://localhost:3001';
const ME = { id: 'user-1', name: 'You' };
const GEMINI_KEY = 'AIzaSyD_AwTQPlwPT79EaKEyHHow0ZoO-nJYfdE';

function getLevelStyle(level: string): React.CSSProperties {
  const map: Record<string, React.CSSProperties> = {
    ERROR: { background: '#3b0f0f', color: '#f87171' },
    WARN:  { background: '#3b2a0f', color: '#fbbf24' },
    INFO:  { background: '#0f1f3b', color: '#93c5fd' },
    DEBUG: { background: '#1a1a1a', color: '#6b7280' },
  };
  return { padding: '1px 6px', borderRadius: 3, fontSize: 10, fontWeight: 700, minWidth: 44, textAlign: 'center', display: 'inline-block', ...map[level] };
}

function getClaimStyle(state: string): React.CSSProperties {
  const map: Record<string, React.CSSProperties> = {
    mine:    { borderColor: '#22c55e', background: '#0f2318', color: '#22c55e' },
    other:   { borderColor: '#ef4444', background: '#1a0a0a', color: '#ef4444' },
    pending: { borderColor: '#f59e0b', background: 'transparent', color: '#f59e0b' },
    none:    { borderColor: '#2a2d3a', background: 'transparent', color: '#6b7280' },
  };
  return { padding: '2px 8px', borderRadius: 4, fontSize: 10, border: '1px solid', fontFamily: 'monospace', whiteSpace: 'nowrap', cursor: state === 'none' ? 'pointer' : 'default', ...map[state] };
}

function getBadgeStyle(status: string): React.CSSProperties {
  const map: Record<string, React.CSSProperties> = {
    connected:    { background: '#16231a', color: '#22c55e', border: '1px solid #22c55e' },
    connecting:   { background: '#231f10', color: '#f59e0b', border: '1px solid #f59e0b' },
    disconnected: { background: '#230f0f', color: '#ef4444', border: '1px solid #ef4444' },
  };
  return { padding: '3px 10px', borderRadius: 20, fontSize: 11, fontWeight: 600, ...map[status] };
}

export default function App() {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [claims, setClaims] = useState<Record<number, Claim>>({});
  const [pendingClaims, setPendingClaims] = useState<Set<number>>(new Set());
  const [isPaused, setIsPaused] = useState(false);
  const [wsStatus, setWsStatus] = useState('connecting');
  const [filter, setFilter] = useState('ALL');
  const [incidents, setIncidents] = useState<any[]>([]);
  const [throughput, setThroughput] = useState(0);
  const [buffer, setBuffer] = useState<LogEntry[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const bufferRef = useRef<LogEntry[]>([]);
  const isPausedRef = useRef(false);
  const logsRef = useRef<LogEntry[]>([]);
  const recentTsRef = useRef<number[]>([]);
  const errorClusterRef = useRef<Record<string, number[]>>({});
  const incidentIdsRef = useRef<Set<string>>(new Set());
  const batchRef = useRef<LogEntry[]>([]);
  const rafRef = useRef<number>(0);
  const viewportRef = useRef<HTMLDivElement>(null);

  const triggerIncident = useCallback(async (service: string, count: number) => {
    const incId = Date.now();
    const inc = { id: incId, service, count, ts: Date.now(), summary: null as string | null, loading: true };
    setIncidents(prev => [inc, ...prev].slice(0, 6));

    const recentErrs = logsRef.current
      .filter(l => l.service === service && l.level === 'ERROR')
      .slice(-5)
      .map(l => l.msg)
      .join(', ');

    // Try backend first
    try {
      const res = await fetch('http://localhost:3001/ai-incident', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service, errors: recentErrs })
      });
      if (res.ok) {
        const data = await res.json();
        if (data.summary && data.summary !== 'AI unavailable.') {
          setIncidents(prev => prev.map(i => i.id === incId ? { ...i, summary: data.summary, loading: false } : i));
          return;
        }
      }
    } catch (e) {
      console.log('Backend AI failed, trying Gemini directly...');
    }

    // Try Gemini directly
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              parts: [{
                text: `You are an SRE engineer. In 2 sentences max, what is the likely cause and fix for these errors in "${service}": ${recentErrs}`
              }]
            }]
          })
        }
      );
      const data = await res.json();
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) {
        setIncidents(prev => prev.map(i => i.id === incId ? { ...i, summary: text, loading: false } : i));
        return;
      }
    } catch (e) {
      console.log('Gemini direct also failed:', e);
    }

    setIncidents(prev => prev.map(i => i.id === incId ? { ...i, summary: 'AI unavailable — check logs manually.', loading: false } : i));
  }, []);

  const flushBatch = useCallback(() => {
    if (batchRef.current.length === 0) return;
    const newLogs = [...batchRef.current];
    batchRef.current = [];
    logsRef.current = [...logsRef.current, ...newLogs].slice(-2000);
    setLogs([...logsRef.current]);
    recentTsRef.current = [...recentTsRef.current.filter(t => Date.now() - t < 1000), ...newLogs.map(() => Date.now())];
    setThroughput(recentTsRef.current.length);

    newLogs.filter(l => l.level === 'ERROR').forEach(l => {
      if (!errorClusterRef.current[l.service]) errorClusterRef.current[l.service] = [];
      errorClusterRef.current[l.service].push(Date.now());
      const recent = errorClusterRef.current[l.service].filter(t => Date.now() - t < 5000);
      errorClusterRef.current[l.service] = recent;
      if (recent.length >= 3) {
        const key = `${l.service}-${Math.floor(Date.now() / 5000)}`;
        if (!incidentIdsRef.current.has(key)) {
          incidentIdsRef.current.add(key);
          triggerIncident(l.service, recent.length);
        }
      }
    });

    if (viewportRef.current) {
      viewportRef.current.scrollTop = viewportRef.current.scrollHeight;
    }
  }, [triggerIncident]);

  useEffect(() => {
    let last = 0;
    const loop = (now: number) => {
      if (now - last > 150) { flushBatch(); last = now; }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [flushBatch]);

  const connect = useCallback(() => {
    setWsStatus('connecting');
    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;
    ws.onopen = () => setWsStatus('connected');
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === 'LOG') {
        if (isPausedRef.current) { bufferRef.current.push(msg.log); setBuffer([...bufferRef.current]); }
        else batchRef.current.push(msg.log);
      } else if (msg.type === 'INIT') {
        setClaims(msg.claims || {});
      } else if (msg.type === 'CLAIM_SUCCESS') {
        setClaims(prev => ({ ...prev, [msg.logId]: { userId: msg.userId, userName: msg.userName } }));
        setPendingClaims(prev => { const s = new Set(prev); s.delete(msg.logId); return s; });
      } else if (msg.type === 'CLAIM_FAILED') {
        setPendingClaims(prev => { const s = new Set(prev); s.delete(msg.logId); return s; });
        alert(`Claim failed: ${msg.reason}`);
      }
    };
    ws.onclose = () => { setWsStatus('disconnected'); setTimeout(connect, 3000); };
  }, []);

  useEffect(() => { connect(); return () => wsRef.current?.close(); }, [connect]);

  const togglePause = () => {
    const next = !isPausedRef.current;
    isPausedRef.current = next;
    setIsPaused(next);
    if (!next) { batchRef.current.push(...bufferRef.current); bufferRef.current = []; setBuffer([]); }
  };

  const claimLog = (logId: number) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    if (claims[logId] || pendingClaims.has(logId)) return;
    setPendingClaims(prev => new Set(prev).add(logId));
    wsRef.current.send(JSON.stringify({ type: 'CLAIM', logId, userId: ME.id, userName: ME.name }));
  };

  const filtered = filter === 'ALL' ? logs : logs.filter(l => l.level === filter);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', background: '#0a0b0f', color: '#e8eaf0', fontFamily: 'monospace', fontSize: 13, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 16px', background: '#111318', borderBottom: '1px solid #1f2330', flexShrink: 0 }}>
        <span style={{ fontWeight: 800, fontSize: 16, color: '#4f8ef7' }}>⚡ LogStorm</span>
        <span style={getBadgeStyle(wsStatus)}>
          {wsStatus === 'connected' ? '● LIVE' : wsStatus === 'connecting' ? '◌ CONNECTING' : '○ DISCONNECTED'}
        </span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 12, alignItems: 'center' }}>
          <span style={{ fontSize: 11, color: '#6b7280' }}>Rate: <strong style={{ color: '#4f8ef7' }}>{throughput}/s</strong></span>
          <span style={{ fontSize: 11, color: '#6b7280' }}>Total: <strong style={{ color: '#e8eaf0' }}>{logs.length}</strong></span>
          {isPaused && <span style={{ fontSize: 11, color: '#f59e0b', background: '#231f10', padding: '2px 8px', borderRadius: 4 }}>⏸ {buffer.length} buffered</span>}
          <button onClick={togglePause} style={{ padding: '5px 14px', borderRadius: 6, border: `1px solid ${isPaused ? '#22c55e' : '#f59e0b'}`, background: 'transparent', color: isPaused ? '#22c55e' : '#f59e0b', fontFamily: 'monospace', fontSize: 12, cursor: 'pointer', fontWeight: 600 }}>
            {isPaused ? '▶ Resume' : '⏸ Pause'}
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        <div style={{ width: 150, background: '#111318', borderRight: '1px solid #1f2330', padding: '12px 8px', flexShrink: 0 }}>
          <div style={{ fontSize: 10, fontWeight: 700, color: '#6b7280', letterSpacing: 1.5, textTransform: 'uppercase', marginBottom: 10, paddingLeft: 4 }}>Filter</div>
          {['ALL', 'ERROR', 'WARN', 'INFO', 'DEBUG'].map(f => (
            <button key={f} onClick={() => setFilter(f)} style={{ display: 'block', width: '100%', padding: '6px 10px', borderRadius: 5, border: 'none', background: filter === f ? '#1a2340' : 'transparent', color: filter === f ? '#4f8ef7' : '#9ca3af', fontFamily: 'monospace', fontSize: 12, cursor: 'pointer', textAlign: 'left', marginBottom: 2, fontWeight: filter === f ? 600 : 400 }}>
              {f}
            </button>
          ))}
        </div>

        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{ display: 'flex', padding: '5px 12px', background: '#111318', borderBottom: '1px solid #2a2d3a', fontSize: 10, color: '#6b7280', fontWeight: 700, letterSpacing: 1, flexShrink: 0 }}>
            <span style={{ width: 80 }}>TIME</span>
            <span style={{ width: 58 }}>LEVEL</span>
            <span style={{ width: 100 }}>SERVICE</span>
            <span style={{ flex: 1 }}>MESSAGE</span>
            <span style={{ width: 70, textAlign: 'right' }}>CLAIM</span>
          </div>
          <div ref={viewportRef} style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden' }}>
            {filtered.length === 0 ? (
              <div style={{ padding: 40, textAlign: 'center', color: '#6b7280', fontSize: 12 }}>Waiting for logs...</div>
            ) : filtered.map(log => {
              const claim = claims[log.id];
              const pending = pendingClaims.has(log.id);
              const claimState = claim?.userId === ME.id ? 'mine' : claim ? 'other' : pending ? 'pending' : 'none';
              return (
                <div key={log.id} style={{ display: 'flex', alignItems: 'center', minHeight: 30, borderBottom: '1px solid #ffffff06', background: claimState === 'mine' ? '#0a1f0f' : log.level === 'ERROR' ? '#140808' : log.level === 'WARN' ? '#14100a' : 'transparent', padding: '3px 12px' }}>
                  <span style={{ width: 80, color: '#6b7280', fontSize: 10, flexShrink: 0 }}>{new Date(log.ts).toTimeString().slice(0, 8)}</span>
                  <span style={{ width: 58, flexShrink: 0 }}><span style={getLevelStyle(log.level)}>{log.level}</span></span>
                  <span style={{ width: 100, color: '#06b6d4', fontSize: 11, flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{log.service}</span>
                  <span style={{ flex: 1, fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: log.level === 'ERROR' ? '#fca5a5' : log.level === 'WARN' ? '#fcd34d' : '#e8eaf0' }}>{log.msg}</span>
                  {log.claimable && (
                    <button style={{ ...getClaimStyle(claimState), marginLeft: 8, width: 65 }} onClick={() => claimLog(log.id)} disabled={claimState !== 'none'}>
                      {claimState === 'mine' ? '✓ You' : claimState === 'other' ? '✗ Taken' : claimState === 'pending' ? '⏳' : 'Claim'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div style={{ width: 270, background: '#111318', borderLeft: '1px solid #1f2330', display: 'flex', flexDirection: 'column', flexShrink: 0 }}>
          <div style={{ padding: '10px 14px', borderBottom: '1px solid #1f2330', fontSize: 12, fontWeight: 700, color: '#e8eaf0' }}>✦ Incident Radar — Gemini AI</div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '4px 0' }}>
            {incidents.length === 0 ? (
              <div style={{ padding: 20, color: '#6b7280', fontSize: 11, textAlign: 'center', lineHeight: 1.6 }}>
                Monitoring error clusters...<br />
                <span style={{ fontSize: 10 }}>Triggers at 3+ errors / 5s</span>
              </div>
            ) : incidents.map(inc => (
              <div key={inc.id} style={{ background: '#1a1d26', border: '1px solid #2a2d3a', borderTop: '2px solid #ef4444', borderRadius: 8, padding: '10px 12px', margin: '8px 10px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                  <span style={{ color: '#06b6d4', fontSize: 11, fontWeight: 600 }}>{inc.service}</span>
                  <span style={{ color: '#6b7280', fontSize: 10 }}>{new Date(inc.ts).toTimeString().slice(0, 8)}</span>
                </div>
                <div style={{ color: '#f87171', fontSize: 11, fontWeight: 600, marginBottom: 6 }}>{inc.count} errors clustered</div>
                {inc.loading
                  ? <div style={{ color: '#6b7280', fontSize: 10, fontStyle: 'italic' }}>◌ Gemini AI analyzing...</div>
                  : <div style={{ color: '#9ca3af', fontSize: 10, lineHeight: 1.7 }}>{inc.summary}</div>
                }
              </div>
            ))}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', background: '#111318', borderTop: '1px solid #1f2330', flexShrink: 0 }}>
        {[
          { label: 'THROUGHPUT', value: `${throughput}/s`, color: '#4f8ef7' },
          { label: 'TOTAL LOGS', value: logs.length.toLocaleString(), color: '#e8eaf0' },
          { label: 'ERRORS', value: logs.filter(l => l.level === 'ERROR').length, color: '#ef4444' },
          { label: 'INCIDENTS', value: incidents.length, color: '#f59e0b' },
          { label: 'STATUS', value: wsStatus.toUpperCase(), color: wsStatus === 'connected' ? '#22c55e' : '#ef4444' },
        ].map((m, i) => (
          <div key={i} style={{ flex: 1, padding: '8px 16px', borderRight: '1px solid #1f2330', display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span style={{ fontSize: 9, color: '#6b7280', fontWeight: 700, letterSpacing: 1 }}>{m.label}</span>
            <span style={{ fontSize: 15, fontWeight: 700, color: m.color }}>{m.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}