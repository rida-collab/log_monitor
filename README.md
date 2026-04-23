# Log Monitor - Real-time Log Monitoring System

A real-time log monitoring dashboard with WebSocket-based live updates, log claiming functionality, and AI-powered incident analysis.

## 🚀 Features

- **Real-time Log Streaming** - Live logs pushed via WebSocket from backend
- **Log Claiming** - Multiple users can claim responsibility for ERROR/WARN logs
- **Race Condition Handling** - Mutex-based concurrency control prevents double-claiming
- **AI Incident Analysis** - Gemini AI analyzes error clusters and provides summaries
- **Filtering & Search** - Filter logs by level (ERROR, WARN, INFO, DEBUG)
- **Pause/Resume** - Pause live stream to review logs
- **Connection Status** - Visual indicator for WebSocket connection state

## 🏗️ Project Structure

```
log-monitor/
├── backend/                 # Node.js + Express + WebSocket server
│   ├── src/
│   │   └── server.ts       # Main server with WebSocket & API
│   ├── package.json
│   ├── tsconfig.json
│   └── .env               # Environment variables (GROQ_API_KEY)
│
└── frontend/               # React + TypeScript frontend
    ├── src/
    │   ├── App.tsx        # Main React component
    │   ├── App.css
    │   ├── index.tsx
    │   └── index.css
    ├── public/
    ├── build/             # Production build
    ├── package.json
    └── tsconfig.json
```

## 🛠️ Tech Stack

### Backend
- **Runtime:** Node.js with TypeScript
- **Server:** Express.js
- **WebSocket:** ws library
- **Concurrency:** async-mutex
- **AI:** Groq API (for incident analysis)

### Frontend
- **Framework:** React 18
- **Language:** TypeScript
- **Build Tool:** Create React App (react-scripts)
- **Virtualization:** react-window (for performance)
- **AI:** Google Gemini API

## ⚡ Getting Started

### Prerequisites
- Node.js (v18+)
- npm or yarn

### Installation

1. **Clone the repository**
   ```bash
   cd log-monitor
   ```

2. **Install backend dependencies**
   ```bash
   cd backend
   npm install
   ```

3. **Install frontend dependencies**
   ```bash
   cd frontend
   npm install
   ```

### Configuration

1. **Backend (.env)**
   Create a `backend/.env` file:
   ```
   GROQ_API_KEY=your_groq_api_key_here
   ```

2. **Frontend**
   The frontend expects the backend WebSocket at `ws://localhost:3001`
   and REST API at `http://localhost:3001`.

### Running the Application

1. **Start the backend**
   ```bash
   cd backend
   npm run dev
   ```
   Server runs on http://localhost:3001

2. **Start the frontend** (in a new terminal)
   ```bash
   cd frontend
   npm start
   ```
   App opens at http://localhost:3000

## 📡 API Endpoints

### WebSocket Events

**Server → Client:**
- `INIT` - Initial claims state on connect
- `LOG` - New log entry generated
- `CLAIM_SUCCESS` - Log successfully claimed
- `CLAIM_FAILED` - Claim failed (already claimed/race condition)

**Client → Server:**
- `CLAIM` - Claim a log entry
  ```json
  { "type": "CLAIM", "logId": 123, "userId": "user-1", "userName": "John" }
  ```

### REST API

- `POST /ai-incident` - Get AI analysis of incidents
  ```json
  { "service": "auth-svc", "errors": "error1, error2" }
  ```

## 🎯 Usage

1. **View Logs** - Logs appear in real-time in the main feed
2. **Filter** - Use the dropdown to filter by log level
3. **Claim** - Click on claimable logs (ERROR/WARN) to claim them
4. **Analyze** - Click "Trigger Incident" to get AI analysis
5. **Pause** - Toggle pause to stop live updates

## 📝 License

ISC
