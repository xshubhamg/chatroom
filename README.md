# private_chat

An ephemeral, real-time, 2-person chat application featuring self-destructing rooms, built with Next.js, ElysiaJS, Server-Sent Events (SSE), and Upstash Redis — fully deployable on Vercel serverless.

This project was built to provide a zero-persistence private communication channel for exactly two participants. Rooms exist only in Redis and are protected by a 10-minute inactivity timer (TTL). Once the timer expires, or if a user clicks the immediate self-destruct button, all room records and message histories are wiped permanently.

Messages are stored as plain text in Redis for the life of the room, so this is not end-to-end encryption. Treat the Redis deployment as part of the trust boundary.

## Key Features

- Ephemeral Chat Rooms: Secure, self-contained chat rooms that auto-delete after 10 minutes of inactivity.
- Two-Person Limit: Hard limit enforced at the routing and connection level to prevent third-party eavesdropping.
- Zero-Account Anonymous Identities: Automatically assigns randomized anonymous animal handles to users.
- Real-Time Communication: Message fan-out over a reconnecting Server-Sent Events stream.
- Typing Indicators: Debounced indicators showing when the other user is composing a message.
- Read Receipts: Visual verification (seen status) when the other user has read a message, synchronized across tab focus states.
- Web Audio Alerts: Dynamic, synthesised audio pings generated programmatically via the Web Audio API on new messages when the tab is inactive.
- Retro Terminal UI: CSS scanlines and green glow effect resembling a security terminal interface.

## Tech Stack

- **Frontend Framework**: Next.js 16 (App Router) with React 19
- **API Server (REST + SSE)**: ElysiaJS (serverless routes under `/api/*`) + a native SSE stream route for realtime fan-out
- **Realtime Transport**: Server-Sent Events (`GET /api/rooms/:roomId/stream`) for server→client, `fetch` POSTs for client→server. No persistent WebSocket server — works on Vercel serverless.
- **Database (In-Memory)**: Upstash Redis (serverless Redis)
- **Type Safety**: TypeScript & Zod request validation
- **State Management**: TanStack React Query & useSyncExternalStore (for cross-tab sync)
- **Styling**: Tailwind CSS v4 (configured for retro themes and custom animations)

## System Architecture

Single Next.js deployment — no sidecar processes:

1. **Elysia REST API** (`src/app/api/[[...slugs]]/route.ts`): room creation, message send, typing, read receipts, presence heartbeats, destroy, and full-state snapshots.
2. **SSE stream** (`src/app/api/rooms/[roomId]/stream/route.ts`): polls Redis every second and pushes `init / message / read / typing-users / online-users / ttl / destroyed` events. Vercel caps stream lifetime (`maxDuration = 60s`); the client transparently reconnects and re-syncs from Redis history.
3. **Upstash Redis**: source of truth — `meta:{id}` (tokens, usernames, TTL), `messages:{id}`, `typing:{id}`, `presence:{id}`. Inactivity TTL (10 min) is refreshed on real activity (join, message, typing) — not on heartbeats or stream polls.

### Sequence Flow

Below is the connection and communication sequence between clients, the serverless middleware/API, and Redis:

```mermaid
sequenceDiagram
    autonumber
    actor Client 1 as Client 1
    actor Client 2 as Client 2
    participant API as Next.js API / Middleware
    participant Redis as Upstash Redis

    Client 1->>API: POST /api/rooms/create
    API->>Redis: HSET meta:roomId (empty connected list)
    API->>Redis: EXPIRE meta:roomId 600s
    API-->>Client 1: Return roomId
    Client 1->>API: Request /room/roomId
    Note over API: Middleware intercepts page request
    API->>Redis: HGET meta:roomId
    API->>Redis: Add Client 1 Token to connected list + touch TTL
    API-->>Client 1: Inject httpOnly x-auth-token Cookie
    Client 1->>API: GET /api/rooms/roomId/state + open SSE stream
    API->>Redis: Validate C1Token in meta:roomId
    API-->>Client 1: 'init' event with messages list

    Client 2->>API: Request /room/roomId
    API->>Redis: HGET meta:roomId
    Note over API: Middleware checks connected count (1 < 2)
    API->>Redis: Add Client 2 Token to connected list + touch TTL
    API-->>Client 2: Inject httpOnly x-auth-token Cookie
    Client 2->>API: GET state + open SSE stream

    Note over Client 1, Client 2: Realtime loop (SSE + POST)
    Client 1->>API: POST /api/rooms/roomId/messages
    API->>Redis: HSET messages:roomId (message content)
    API->>Redis: EXPIRE (refresh inactivity TTL)
    API-->>Client 2: SSE 'message' event (next 1s poll)
    Client 2->>API: POST /api/rooms/roomId/read
    API-->>Client 1: SSE 'read' event
```

## Security & Verification Flow

To secure chat rooms and guarantee they remain strictly 2-person spaces, the application implements a cookie-based authentication gateway:

1. **Page Request Interception**: The route proxy ([proxy.ts](src/proxy.ts)) intercepts requests to `/room/:roomId`.
2. **Access Control**:
   - If the user already has a valid token listed in Redis `meta:roomId`, access is granted.
   - If the room is empty or has one user, a unique `nanoid` token is generated and saved as an HTTP-only `x-auth-token` cookie. The token is appended to the `connected` list in Redis and the inactivity TTL is refreshed.
   - If two distinct tokens are already registered in the Redis metadata for that room, any new requests are immediately redirected back to the home page with a `room-full` error query parameter.
3. **API + Stream Validation**: Every REST and SSE request validates the cookie token against the room's `connected` list in Redis. Usernames are bound to tokens server-side (`usernames` map) and must be unique per room, so one participant can't impersonate the other.

## Environment Variables

Copy `.env.example` to `.env` and fill in:

```env
# Upstash Redis Configuration
UPSTASH_REDIS_REST_URL="your-upstash-redis-rest-url"
UPSTASH_REDIS_REST_TOKEN="your-upstash-redis-rest-token"
```

No other variables are needed — the client talks to same-origin `/api/*` routes.

## Getting Started

### Prerequisites

Node 20+ (or [Bun](https://bun.sh)) and a free [Upstash Redis](https://upstash.com) database.

### Installation

```bash
git clone <repository-url>
cd realtime-chat
bun install   # or: npm install
cp .env.example .env   # then fill in your Upstash credentials
```

### Running Locally

Single process — no sidecar server:

```bash
bun run dev     # or: npm run dev
```

Open `http://localhost:3000`.

### Building for Production

```bash
bun run build
bun start
```

### Checks

```bash
bun run lint
bun test
bun run build
```

The room tests replace `getRedis()` with an in-memory hash store, so they need no
Redis instance or network access.

## Deploying to Vercel

1. Push the repo to GitHub.
2. Import it in Vercel (zero config — no `vercel.json` needed).
3. Add environment variables in **Project → Settings → Environment Variables**:
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`
4. Deploy. Verify with `/api/health`, then create a room and join from a second browser/device.

## Key Technical Learnings

### 1. Serverless-Safe Realtime with SSE
Vercel serverless functions can't hold persistent WebSocket servers, so realtime runs on a pull-based SSE stream: the route handler polls Redis every second and diffs snapshots (new messages, read-receipt deltas, typing/presence sets, TTL) into typed events. `maxDuration = 60` bounds each stream; the client reconnects transparently and re-syncs from Redis history, with message dedupe by id. All state lives in Redis — never in server memory — so any serverless instance can serve any client.

### 2. Multi-Tab Identity Sync with useSyncExternalStore
To ensure that changing a randomized username in one browser tab immediately syncs to all other tabs of the same browser without causing UI lags or polling, the identity store ([username-store.ts](src/lib/username-store.ts)) leverages React's `useSyncExternalStore`. It listens to native `storage` events and custom `chat:username-change` dispatchers, maintaining identity consistency reactively.

### 3. Programmatic Synth Notification Generation
Instead of loading external static audio files (which increase bundle sizes and can fail to load or be blocked by CORS), the client features a Web Audio API synthesizer. When a tab is in the background and a new message arrives, the browser dynamically initiates an `AudioContext`, builds an oscillator node, and plays a clean 800Hz sine wave tone for 200 milliseconds.

## Future Enhancements

- **End-to-End Encryption**: Encrypt message bodies with the Web Crypto API before they leave the browser.
- **Redis Pub/Sub**: Replace the one-second SSE poll with Upstash Pub/Sub if the fan-out latency ever matters.
- **Active Expiration Alerts**: Visual countdowns showing warning banners when the room is 1 minute away from self-destructing, with an option to extend duration once.

## License

This is a personal portfolio project. Feel free to explore and modify.
