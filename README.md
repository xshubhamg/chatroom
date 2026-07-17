# private_chat

An ephemeral, real-time, peer-to-peer style 2-person chat application featuring self-destructing rooms, built with Next.js, ElysiaJS, Hono WebSockets, and Upstash Redis.

This project was built to provide a zero-knowledge, zero-persistence private communication channel for exactly two participants. Rooms exist purely in Redis memory and are protected by a 10-minute inactivity timer (TTL). Once the timer expires, or if a user clicks the immediate self-destruct button, all room records and message histories are wiped permanently.

## Key Features

- Ephemeral Chat Rooms: Secure, self-contained chat rooms that auto-delete after 10 minutes of inactivity.
- Two-Person Limit: Hard limit enforced at the routing and connection level to prevent third-party eavesdropping.
- Zero-Account Anonymous Identities: Automatically assigns randomized anonymous animal handles to users.
- Real-Time Communication: Instant message routing and broadcast via WebSockets.
- Typing Indicators: Debounced indicators showing when the other user is composing a message.
- Read Receipts: Visual verification (seen status) when the other user has read a message, synchronized across tab focus states.
- Web Audio Alerts: Dynamic, synthesised audio pings generated programmatically via the Web Audio API on new messages when the tab is inactive.
- Retro Terminal UI: CSS scanlines and green glow effect resembling a security terminal interface.

## Tech Stack

- **Frontend Framework**: Next.js 16 (App Router) with React 19
- **API Server (REST)**: ElysiaJS (deployed under serverless routes at `/api/[[...slugs]]`)
- **WebSocket Server**: Hono running on Node/Bun environment via `@hono/node-server`
- **Database (In-Memory)**: Upstash Redis (serverless Redis)
- **Type Safety**: TypeScript & Eden Treaty (Elysia's end-to-end type safety client)
- **State Management**: TanStack React Query & useSyncExternalStore (for cross-tab sync)
- **Styling**: Tailwind CSS v4 (configured for retro themes and custom animations)

## System Architecture

The application is split into a hybrid architecture:
1. **Next.js Serverless Frontend & Rest API**: Serves the UI and handles public HTTP routes like room creation (`/rooms/create`) via ElysiaJS.
2. **Persistent Hono WebSocket Server**: A standalone process that keeps open socket connections to handle real-time message relays, typing updates, and active presence.
3. **Upstash Redis**: Stores metadata and messages. Both servers interact with Redis independently to coordinate state.

### Sequence Flow

Below is the connection and communication sequence between clients, the serverless middleware/API, and the WebSocket server:

```mermaid
sequenceDiagram
    autonumber
    actor Client 1 as Client 1
    actor Client 2 as Client 2
    participant API as Next.js API / Middleware
    participant Redis as Upstash Redis
    participant WS as Hono WebSocket Server

    Client 1->>API: POST /api/rooms/create
    API->>Redis: HSET meta:roomId (empty connected list)
    API->>Redis: EXPIRE meta:roomId 600s
    API-->>Client 1: Return roomId
    Client 1->>API: Request /room/roomId
    Note over API: Middleware intercepts page request
    API->>Redis: HGET meta:roomId
    API->>Redis: Add Client 1 Token to connected list
    API-->>Client 1: Inject httpOnly x-auth-token Cookie
    Client 1->>WS: Connect ws://localhost:3001/ws/roomId?token=C1Token
    WS->>Redis: Validate C1Token in meta:roomId
    WS-->>Client 1: Send 'init' message with messages list

    Client 2->>API: Request /room/roomId
    API->>Redis: HGET meta:roomId
    Note over API: Middleware checks connected count (1 < 2)
    API->>Redis: Add Client 2 Token to connected list
    API-->>Client 2: Inject httpOnly x-auth-token Cookie
    Client 2->>WS: Connect ws://localhost:3001/ws/roomId?token=C2Token
    WS->>Redis: Validate C2Token in meta:roomId
    WS-->>Client 2: Send 'init' message
    WS->>Client 1: Broadcast 'user-joined' event

    Note over Client 1, Client 2: Real-time Messaging Loop
    Client 1->>WS: WS Message (text content)
    WS->>Redis: HSET messages:roomId (message content)
    WS->>Redis: EXPIRE messages:roomId (match meta TTL)
    WS-->>Client 2: Send message payload
    Client 2->>WS: WS Message (read receipt)
    WS-->>Client 1: Send 'read' status update
```

## Security & Verification Flow

To secure chat rooms and guarantee they remain strictly 2-person spaces, the application implements a cookie-based authentication gateway before a connection is upgraded to WebSocket:

1. **Page Request Interception**: The route middleware ([proxy.ts](file:///home/xshubhamg/code/projects/full-stack/realtime-chat/src/proxy.ts)) intercepts requests to `/room/:roomId`.
2. **Access Control**:
   - If the user already has a valid token listed in Redis `meta:roomId`, access is granted.
   - If the room is empty or has one user, a unique `nanoid` token is generated and saved as an HTTP-only `x-auth-token` cookie. The token is appended to the `connected` list in Redis.
   - If two distinct tokens are already registered in the Redis metadata for that room, any new requests are immediately redirected back to the home page with a `room-full` error query parameter.
3. **WebSocket Handshake Validation**: The WebSocket server on connection validates that the token passed in the query matches one of the two authorized tokens in the Redis room metadata. If validation fails, the connection is instantly rejected.

## Environment Variables

Create a `.env` file in the root directory and configure the following variables:

```env
# Upstash Redis Configuration
UPSTASH_REDIS_REST_URL="your-upstash-redis-rest-url"
UPSTASH_REDIS_REST_TOKEN="your-upstash-redis-rest-token"

# WebSocket Endpoint for local development
NEXT_PUBLIC_WS_URL="ws://localhost:3001"
```

## Getting Started

Follow these steps to run the application locally using Bun:

### Prerequisites

Ensure you have [Bun](https://bun.sh) installed.

### Installation

1. Clone the repository and navigate to the directory:
   ```bash
   git clone <repository-url>
   cd realtime-chat
   ```

2. Install dependencies:
   ```bash
   bun install
   ```

### Running Locally

To run both the Next.js dev server and the Hono WebSocket server in parallel, execute:

```bash
bun run dev:all
```

This script starts:
- The Next.js development server on `http://localhost:3000`
- The WebSocket server on `http://localhost:3001` (hot reloaded via Bun)

### Building for Production

Compile the production build:

```bash
bun run build
```

Start the production server:

```bash
bun start
```

## Key Technical Learnings

### 1. Robust WebSocket Management in React 19
Using WebSockets in React client applications often runs into issues with duplicate connection setups due to double-mounting in Strict Mode. To resolve this, this project leverages a clean cleanup function inside `useEffect` that detaches socket handlers and closes connections. Additionally, to avoid stale closures inside the socket event listener callbacks, the code utilizes `useEffectEvent` to fetch the latest component state (like the current username or message list) during runtime processing without triggering unnecessary effect re-runs.

### 2. Multi-Tab Identity Sync with useSyncExternalStore
To ensure that changing a randomized username in one browser tab immediately syncs to all other tabs of the same browser without causing UI lags or polling, the identity store ([username-store.ts](file:///home/xshubhamg/code/projects/full-stack/realtime-chat/src/lib/username-store.ts)) leverages React's `useSyncExternalStore`. It listens to native `storage` events and custom `chat:username-change` dispatchers, maintaining identity consistency reactively.

### 3. Programmatic Synth Notification Generation
Instead of loading external static audio files (which increase bundle sizes and can fail to load or be blocked by CORS), the client features a Web Audio API synthesizer. When a tab is in the background and a new message arrives, the browser dynamically initiates an `AudioContext`, builds an oscillator node, and plays a clean 800Hz sine wave tone for 200 milliseconds.

## Future Enhancements

- **End-to-End Encryption**: Implement client-side encryption using the Web Crypto API, so message bodies are encrypted on the browser and never visible to the Redis memory in plain-text.
- **WebRTC Data Channel Integration**: Upgrade the WebSocket connection to negotiate direct peer-to-peer data channels when possible, reducing latency and backend routing.
- **Active Expiration Alerts**: Visual countdowns showing warning banners when the room is 1 minute away from self-destructing, with an option to extend duration once.

## License

This is a personal portfolio project. Feel free to explore and modify.
