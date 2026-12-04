# Scrum Poker - Real-time Planning Tool

A collaborative Scrum poker web application for agile teams to estimate story points and time requirements in real-time.

## Features

- **Real-time Collaboration**: Live voting synchronization using WebSockets
- **Customizable Voting Systems**: Fibonacci, T-shirt sizes, or custom values
- **Dual Voting Mode**: Estimate both story points and time simultaneously
- **Room Owner Controls**: The room owner (its creator at first) reveals votes, manages rounds and removes participants — enforced on the server
- **Observers**: Anyone can switch between Voter and Observer during the session; observers don't vote and don't count towards progress, statistics or auto-reveal
- **Ownership Transfer**: The owner can change anyone's role (their own included) and hand the room to another participant, after a confirmation
- **No Login Required**: Simple name-based participation
- **Voting Statistics**: Real-time progress tracking with average, min, and max calculations
- **Voting History**: Complete session history with detailed statistics
- **Easy Room Sharing**: Simple room codes for quick team joining

## Quick Start

```bash
npm install
npm run dev        # http://localhost:5000
```

Or with Docker: `docker compose up -d --build` → http://localhost:5001 (bound to 127.0.0.1).

## Production

Live at **https://scrum.tech.future-spark.eu** (server vmi2541933, `/opt/apps/scrum`). Host nginx terminates TLS and
hands `*.tech.future-spark.eu` to Traefik, which routes to `127.0.0.1:5001`; websockets on `/ws` pass through. The old
names `scrum.future-spark.eu` and `scrum.demo.future-spark.eu` redirect there.

**Deploy = publish a GitHub Release** (`vX.Y.Z`). `deploy-direct.yml` type-checks and builds the tag, then on the server
checks it out and runs `docker compose build && docker compose up -d --remove-orphans`.

Rooms are kept **in memory**: a deploy or restart ends every open room. There is no database and no sign-in, on
purpose; keep it that way unless persistent history becomes a real need.

## Environment Variables

- `NODE_ENV`: `production` in the container
- `PORT`: server port (default 5000)

## How to Use

1. **Create a Room**: Set room name, voting system, and preferences
2. **Share Room Code**: Invite team members using the generated room ID
3. **Join as Participants**: Team members enter their names to join
4. **Vote on Stories**: Select story points and/or time estimates
5. **Reveal Results**: The room owner reveals votes to see team consensus
6. **Track Progress**: View real-time statistics and voting history

## Technology Stack

- **Frontend**: React 18, TypeScript, Tailwind CSS, shadcn/ui
- **Backend**: Node.js, Express, WebSockets
- **Storage**: In-memory storage for simplified deployment
- **Build Tools**: Vite, ESBuild
- **Containerization**: Docker, Docker Compose

## API Endpoints

- `POST /api/rooms` - Create new room
- `GET /api/rooms/:id` - Get room details
- `POST /api/rooms/:id/join` - Join room as participant
- `WebSocket /ws` - Real-time updates and voting

## Development

### Project Structure

```
├── client/src/          # React frontend
│   ├── components/      # UI components
│   ├── pages/          # Route pages
│   ├── hooks/          # Custom hooks
│   └── lib/            # Utilities
├── server/             # Express backend
├── shared/             # Shared types and schemas
└── docker-compose.yml  # Container orchestration
```

### Available Scripts

- `npm run dev` - Start development server
- `npm run build` - Build for production
- `npm start` - Start production server

## License

MIT