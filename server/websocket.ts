import { WebSocketServer } from 'ws';
import type { Server } from 'http';
import { storage } from './storage';
import { PARTICIPANT_ROLES } from '@shared/schema';
import type {
  Room,
  Participant,
  Vote,
  WebSocketMessage,
  JoinRoomMessage,
  VoteMessage,
  RevealVotesMessage,
  NextRoundMessage,
  KickParticipantMessage,
  SetRoleMessage,
  TransferOwnershipMessage,
  RoomUpdateMessage
} from '@shared/schema';

interface ClientConnection {
  ws: any;
  roomId?: string;
  participantId?: string;
}

const clients = new Map<string, ClientConnection>();
const roomClients = new Map<string, Set<string>>();

export function setupWebSocket(server: Server) {
  const wss = new WebSocketServer({
    server,
    path: '/ws'
  });

  console.log('WebSocket server initialized on path /ws');

  wss.on('error', (error) => {
    console.error('WebSocket server error:', error);
  });

  wss.on('connection', (ws, req) => {
    const clientId = generateClientId();
    clients.set(clientId, { ws });

    console.log(`Client ${clientId} connected from ${req.socket.remoteAddress}`);

    ws.on('message', async (data) => {
      try {
        const message: WebSocketMessage = JSON.parse(data.toString());
        await handleMessage(clientId, message);
      } catch (error) {
        console.error('WebSocket message error:', error);
        ws.send(JSON.stringify({
          type: 'error',
          payload: { message: 'Invalid message format' }
        }));
      }
    });

    ws.on('close', () => {
      handleDisconnect(clientId);
    });

    ws.on('error', (error) => {
      console.error(`WebSocket error for client ${clientId}:`, error);
      handleDisconnect(clientId);
    });
  });
}

async function handleMessage(clientId: string, message: WebSocketMessage) {
  const client = clients.get(clientId);
  if (!client) return;

  switch (message.type) {
    case 'join_room':
      await handleJoinRoom(clientId, message as JoinRoomMessage);
      break;

    case 'vote':
      await handleVote(clientId, message as VoteMessage);
      break;

    case 'reveal_votes':
      await handleRevealVotes(clientId, message as RevealVotesMessage);
      break;

    case 'next_round':
      await handleNextRound(clientId, message as NextRoundMessage);
      break;

    case 'kick_participant':
      await handleKickParticipant(clientId, message as KickParticipantMessage);
      break;

    case 'set_role':
      await handleSetRole(clientId, message as SetRoleMessage);
      break;

    case 'transfer_ownership':
      await handleTransferOwnership(clientId, message as TransferOwnershipMessage);
      break;

    default:
      console.warn(`Unknown message type: ${message.type}`);
  }
}

/** The participant behind this connection, if it has joined `roomId`. */
async function getSender(clientId: string, roomId: string): Promise<Participant | undefined> {
  const client = clients.get(clientId);
  if (!client || client.roomId !== roomId || !client.participantId) return undefined;
  const participant = await storage.getParticipant(client.participantId);
  return participant && participant.roomId === roomId ? participant : undefined;
}

/** The sender, only if they own the room. */
async function getOwner(clientId: string, roomId: string): Promise<Participant | undefined> {
  const sender = await getSender(clientId, roomId);
  return sender?.isCreator ? sender : undefined;
}

function hasCompleteVote(room: Room, vote: Vote | undefined): boolean {
  if (!vote) return false;
  const hasStoryPoints = vote.storyPoints !== null && vote.storyPoints !== undefined;
  const hasTime = vote.timeEstimate !== null && vote.timeEstimate !== undefined;
  return room.dualVoting ? hasStoryPoints && hasTime : hasStoryPoints;
}

/** Votes of the current round that count: cast by participants who are still in the room as voters. */
async function getCountedVotes(room: Room): Promise<{ voters: Participant[]; votes: Vote[] }> {
  const participants = await storage.getParticipantsByRoom(room.id);
  const voters = participants.filter(p => p.role !== 'observer');
  const voterIds = new Set(voters.map(p => p.id));
  const votes = (await storage.getVotesByRoomAndRound(room.id, room.currentRound))
    .filter(v => voterIds.has(v.participantId));
  return { voters, votes };
}

/** Save the round's statistics once (reveal and next round both call this). */
async function recordHistory(room: Room, votes: Vote[]) {
  if (votes.length === 0) return;
  const existingHistory = await storage.getVotingHistoryByRoom(room.id);
  if (existingHistory.some(h => h.round === room.currentRound)) return;

  const storyPointVotes = votes.filter(v => v.storyPoints).map(v => v.storyPoints!);
  const timeVotes = votes.filter(v => v.timeEstimate).map(v => v.timeEstimate!);

  await storage.createVotingHistory({
    roomId: room.id,
    round: room.currentRound,
    description: room.currentDescription || `Round ${room.currentRound}`,
    storyPointsConsensus: storyPointVotes.length > 0 ? getMostCommon(storyPointVotes) : null,
    timeEstimateConsensus: timeVotes.length > 0 ? getMostCommon(timeVotes) : null,
    storyPointsAvg: storyPointVotes.length > 0 ? calculateAverage(storyPointVotes) : null,
    storyPointsMin: storyPointVotes.length > 0 ? Math.min(...storyPointVotes.map(parseVoteValue)).toString() : null,
    storyPointsMax: storyPointVotes.length > 0 ? Math.max(...storyPointVotes.map(parseVoteValue)).toString() : null,
    timeEstimateAvg: timeVotes.length > 0 ? calculateAverage(timeVotes) : null,
    timeEstimateMin: timeVotes.length > 0 ? Math.min(...timeVotes.map(parseVoteValue)).toString() : null,
    timeEstimateMax: timeVotes.length > 0 ? Math.max(...timeVotes.map(parseVoteValue)).toString() : null,
  });
  console.log(`Voting history saved for room ${room.id}, round ${room.currentRound}`);
}

async function reveal(room: Room) {
  await storage.updateRoom(room.id, { isRevealed: true });
  const { votes } = await getCountedVotes(room);
  await recordHistory(room, votes);
}

/**
 * With auto-reveal on, reveal as soon as every voter has voted. Runs after a vote and after anything that changes
 * who counts (a voter becoming an observer, a voter being removed).
 */
async function maybeAutoReveal(roomId: string) {
  const room = await storage.getRoom(roomId);
  if (!room || !room.autoReveal || room.isRevealed) return;

  const { voters, votes } = await getCountedVotes(room);
  if (voters.length === 0) return;
  const allVoted = voters.every(p => hasCompleteVote(room, votes.find(v => v.participantId === p.id)));
  if (allVoted) {
    await reveal(room);
  }
}

async function handleJoinRoom(clientId: string, message: JoinRoomMessage) {
  const { roomId, participantId } = message.payload;
  const client = clients.get(clientId);
  if (!client) return;

  // Verify room and participant exist
  const room = await storage.getRoom(roomId);
  const participant = await storage.getParticipant(participantId);

  if (!room || !participant) {
    client.ws.send(JSON.stringify({
      type: 'error',
      payload: { message: 'Room or participant not found' }
    }));
    return;
  }

  // Update client info
  client.roomId = roomId;
  client.participantId = participantId;

  // Add to room clients
  if (!roomClients.has(roomId)) {
    roomClients.set(roomId, new Set());
  }
  roomClients.get(roomId)!.add(clientId);

  // Send current room state to new client
  await broadcastRoomUpdate(roomId);

  console.log(`Client ${clientId} joined room ${roomId} as ${participant.name}`);
}

async function handleVote(clientId: string, message: VoteMessage) {
  const { roomId, participantId, storyPoints, timeEstimate } = message.payload;
  const sender = await getSender(clientId, roomId);
  if (!sender || sender.id !== participantId || sender.role === 'observer') {
    return;
  }

  const room = await storage.getRoom(roomId);
  if (!room) return;

  // Submit vote
  await storage.createOrUpdateVote({
    roomId,
    participantId,
    round: room.currentRound,
    storyPoints,
    timeEstimate
  });

  await maybeAutoReveal(roomId);
  await broadcastRoomUpdate(roomId);
}

async function handleRevealVotes(clientId: string, message: RevealVotesMessage) {
  const { roomId } = message.payload;
  if (!await getOwner(clientId, roomId)) return;

  const room = await storage.getRoom(roomId);
  if (!room) return;

  await reveal(room);
  await broadcastRoomUpdate(roomId);
}

async function handleNextRound(clientId: string, message: NextRoundMessage) {
  const { roomId, description } = message.payload;
  if (!await getOwner(clientId, roomId)) return;

  const room = await storage.getRoom(roomId);
  if (!room) return;

  // Save current round to history if it was revealed (no-op if the reveal already saved it)
  if (room.isRevealed) {
    const { votes } = await getCountedVotes(room);
    await recordHistory(room, votes);
  }

  // Move to next round
  await storage.updateRoom(roomId, {
    currentRound: room.currentRound + 1,
    currentDescription: description || "",
    isRevealed: false
  });

  await broadcastRoomUpdate(roomId);
}

async function handleKickParticipant(clientId: string, message: KickParticipantMessage) {
  const { roomId, participantId } = message.payload;
  if (!await getOwner(clientId, roomId)) return;

  const participantToKick = await storage.getParticipant(participantId);
  if (!participantToKick || participantToKick.roomId !== roomId || participantToKick.isCreator) return;

  console.log(`Kicking participant ${participantToKick.name} from room ${roomId}`);

  // Remove the participant
  await storage.removeParticipant(participantId);

  // Find and disconnect the kicked participant's WebSocket connection
  for (const [kickClientId, kickClient] of Array.from(clients.entries())) {
    if (kickClient.participantId === participantId) {
      kickClient.ws.close(1000, 'Kicked by room owner');
      clients.delete(kickClientId);
      roomClients.get(roomId)?.delete(kickClientId);
    }
  }

  await maybeAutoReveal(roomId);
  await broadcastRoomUpdate(roomId);
}

async function handleSetRole(clientId: string, message: SetRoleMessage) {
  const { roomId, participantId, role } = message.payload;
  if (!PARTICIPANT_ROLES.includes(role)) return;

  const sender = await getSender(clientId, roomId);
  if (!sender) return;
  // Anyone may change their own role; only the owner may change someone else's.
  if (sender.id !== participantId && !sender.isCreator) return;

  const target = await storage.getParticipant(participantId);
  if (!target || target.roomId !== roomId || target.role === role) return;

  const room = await storage.getRoom(roomId);
  if (!room) return;

  await storage.updateParticipant(participantId, { role });
  // An observer has no say in this round: drop a vote that wasn't revealed yet.
  if (role === 'observer' && !room.isRevealed) {
    await storage.removeVote(participantId, room.currentRound);
  }
  console.log(`${sender.name} set ${target.name}'s role to ${role} in room ${roomId}`);

  await maybeAutoReveal(roomId);
  await broadcastRoomUpdate(roomId);
}

async function handleTransferOwnership(clientId: string, message: TransferOwnershipMessage) {
  const { roomId, participantId } = message.payload;
  const owner = await getOwner(clientId, roomId);
  if (!owner || owner.id === participantId) return;

  const newOwner = await storage.getParticipant(participantId);
  if (!newOwner || newOwner.roomId !== roomId) return;

  await storage.updateParticipant(newOwner.id, { isCreator: true });
  await storage.updateParticipant(owner.id, { isCreator: false });
  console.log(`${owner.name} transferred ownership of room ${roomId} to ${newOwner.name}`);

  await broadcastRoomUpdate(roomId);
}

async function broadcastRoomUpdate(roomId: string) {
  const room = await storage.getRoom(roomId);
  if (!room) return;

  const participants = await storage.getParticipantsByRoom(roomId);
  const votes = await storage.getVotesByRoomAndRound(roomId, room.currentRound);
  const history = await storage.getVotingHistoryByRoom(roomId);

  const updateMessage: RoomUpdateMessage = {
    type: 'room_update',
    payload: {
      room,
      participants,
      votes,
      history
    }
  };

  const roomClientIds = roomClients.get(roomId);
  if (!roomClientIds) return;

  const message = JSON.stringify(updateMessage);

  roomClientIds.forEach(clientId => {
    const client = clients.get(clientId);
    if (client && client.ws.readyState === 1) { // WebSocket.OPEN
      client.ws.send(message);
    }
  });
}

function handleDisconnect(clientId: string) {
  const client = clients.get(clientId);
  if (client && client.roomId) {
    const roomClientIds = roomClients.get(client.roomId);
    if (roomClientIds) {
      roomClientIds.delete(clientId);
      if (roomClientIds.size === 0) {
        roomClients.delete(client.roomId);
      }
    }
  }

  clients.delete(clientId);
  console.log(`Client ${clientId} disconnected`);
}

function generateClientId(): string {
  return `client_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

function getMostCommon(votes: string[]): string {
  const counts: Record<string, number> = {};
  votes.forEach(vote => {
    counts[vote] = (counts[vote] || 0) + 1;
  });

  return Object.entries(counts).reduce((a, b) => counts[a[0]] > counts[b[0]] ? a : b)[0];
}

function parseVoteValue(value: string): number {
  if (value === '?') {
    return 0; // Unknown values
  }

  // Handle T-shirt sizes with numeric mapping
  const tshirtMap: Record<string, number> = {
    'XS': 1,
    'S': 2,
    'M': 3,
    'L': 4,
    'XL': 5,
    'XXL': 6
  };

  if (tshirtMap[value]) {
    return tshirtMap[value];
  }

  const parsed = parseFloat(value);
  return isNaN(parsed) ? 0 : parsed;
}

function calculateAverage(votes: string[]): string {
  const numericVotes = votes.map(parseVoteValue).filter(v => v > 0);
  if (numericVotes.length === 0) return "0";

  const avg = numericVotes.reduce((sum, val) => sum + val, 0) / numericVotes.length;
  return avg.toFixed(1);
}
