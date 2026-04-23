"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const ws_1 = require("ws");
const cors_1 = __importDefault(require("cors"));
const http_1 = __importDefault(require("http"));
const async_mutex_1 = require("async-mutex");
const app = (0, express_1.default)();
app.use((0, cors_1.default)());
app.use(express_1.default.json());
const server = http_1.default.createServer(app);
const wss = new ws_1.WebSocketServer({ server });
const mutexMap = new Map();
function getMutex(logId) {
    if (!mutexMap.has(logId))
        mutexMap.set(logId, new async_mutex_1.Mutex());
    return mutexMap.get(logId);
}
setInterval(() => {
    mutexMap.forEach((mutex, logId) => {
        if (!claims[logId] && !mutex.isLocked())
            mutexMap.delete(logId);
    });
}, 30000);
const SERVICES = ['auth-svc', 'api-gw', 'db-proxy', 'billing', 'notif-svc'];
const LEVELS = ['INFO', 'INFO', 'INFO', 'WARN', 'ERROR'];
const MESSAGES = {
    ERROR: ['Database connection pool exhausted', 'JWT token validation failed', 'Memory allocation failed after 3 retries', 'Circuit breaker OPEN: service unresponsive', 'Kafka consumer lag CRITICAL', 'TLS handshake timeout after 30s', 'Disk I/O saturation: write queue depth 2048'],
    WARN: ['Slow query detected: 2.3s response time', 'Memory usage at 87% threshold', 'Cache miss rate exceeds 40%', 'Retry #3 on upstream timeout', 'Worker pool utilization at 94%'],
    INFO: ['Request processed successfully', 'Health check passed', 'Cache warmed: keys loaded', 'Worker spawned on thread pool', 'Metrics flushed to Prometheus', 'User logged in successfully', 'Payment processed: txn #44821'],
    DEBUG: ['gRPC call: GetUserById latency=4ms', 'SQL EXPLAIN cost=0.44 rows=3', 'WebSocket frame received: 128 bytes', 'Cache key evicted: session:user:44192'],
};
let logId = 0;
const claims = {};
function generateLog() {
    const level = LEVELS[Math.floor(Math.random() * LEVELS.length)];
    const service = SERVICES[Math.floor(Math.random() * SERVICES.length)];
    const msgs = MESSAGES[level] || MESSAGES.INFO;
    const msg = msgs[Math.floor(Math.random() * msgs.length)];
    return { id: ++logId, ts: Date.now(), level, service, msg, claimable: level === 'ERROR' || level === 'WARN' };
}
const clients = new Set();
wss.on('connection', (ws) => {
    clients.add(ws);
    console.log(`✅ Client connected. Total: ${clients.size}`);
    ws.send(JSON.stringify({ type: 'INIT', claims }));
    ws.on('message', async (data) => {
        try {
            const msg = JSON.parse(data.toString());
            if (msg.type === 'CLAIM') {
                const { logId: id, userId, userName } = msg;
                if (claims[id]) {
                    ws.send(JSON.stringify({ type: 'CLAIM_FAILED', logId: id, reason: `Already claimed by ${claims[id].userName}` }));
                    return;
                }
                const mutex = getMutex(id);
                if (mutex.isLocked()) {
                    ws.send(JSON.stringify({ type: 'CLAIM_FAILED', logId: id, reason: 'Race condition detected!' }));
                    return;
                }
                const release = await mutex.acquire();
                try {
                    if (claims[id]) {
                        ws.send(JSON.stringify({ type: 'CLAIM_FAILED', logId: id, reason: 'Race condition lost' }));
                        return;
                    }
                    await new Promise(resolve => setTimeout(resolve, 60 + Math.random() * 40));
                    claims[id] = { userId, userName };
                    console.log(`🔒 Log #${id} claimed by ${userName}`);
                    const payload = JSON.stringify({ type: 'CLAIM_SUCCESS', logId: id, userId, userName });
                    clients.forEach(client => { if (client.readyState === ws_1.WebSocket.OPEN)
                        client.send(payload); });
                }
                finally {
                    release();
                }
            }
        }
        catch (e) {
            console.error('Message error:', e);
        }
    });
    ws.on('close', () => { clients.delete(ws); console.log(`❌ Client disconnected. Total: ${clients.size}`); });
    ws.on('error', (err) => { console.error('WebSocket error:', err); clients.delete(ws); });
});
setInterval(() => {
    if (clients.size === 0)
        return;
    const burst = Math.floor(Math.random() * 4) + 1;
    for (let i = 0; i < burst; i++) {
        const log = generateLog();
        const payload = JSON.stringify({ type: 'LOG', log });
        clients.forEach(client => {
            if (client.readyState === ws_1.WebSocket.OPEN) {
                if (client.bufferedAmount > 1024 * 64) {
                    console.warn(`⚠️ Backpressure`);
                    return;
                }
                client.send(payload);
            }
        });
    }
}, 70);
app.get('/health', (req, res) => {
    res.json({ status: 'ok', clients: clients.size, totalLogs: logId, totalClaims: Object.keys(claims).length });
});
app.post('/ai-incident', async (req, res) => {
    const { service, errors } = req.body;
    const GEMINI_KEY = 'AIzaSyD_AwTQPlwPT79EaKEyHHow0ZoO-nJYfdE';
    try {
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${GEMINI_KEY}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ parts: [{ text: `You are an SRE engineer. In 2 short sentences, summarize this ERROR cluster for service "${service}", give the likely root cause and recommended fix:\n- ${errors}` }] }]
            })
        });
        const data = await response.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text || 'Check logs manually.';
        res.json({ summary: text });
    }
    catch (e) {
        console.error('Gemini error:', e);
        res.json({ summary: 'AI unavailable.' });
    }
});
const PORT = 3001;
server.listen(PORT, () => {
    console.log(`✅ Backend running  → http://localhost:${PORT}`);
    console.log(`✅ WebSocket ready  → ws://localhost:${PORT}`);
    console.log(`✅ Mutex system     → async-mutex (Redis alternative)`);
    console.log(`✅ Gemini AI route  → POST /ai-incident`);
});
