import { useEffect, useRef, useState } from "react";
import { useParams, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useWebSocket } from "@/hooks/use-websocket";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { Room, Vote, VotingHistory, Participant, ParticipantRole } from "@shared/schema";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Share, Eye, ArrowRight, DoorOpen, Vote as VoteIcon } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import VotingCards from "@/components/voting-cards";
import ParticipantsPanel from "@/components/participants-panel";
import StatsPanel from "@/components/stats-panel";
import ShareModal from "@/components/share-modal";
import JoinModal from "@/components/join-modal";


export default function Room() {
  const params = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const roomId = params.id;
  const [participant, setParticipant] = useState<Participant | null>(null);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [autoReveal, setAutoReveal] = useState(false);
  const [nextRoundDescription, setNextRoundDescription] = useState("");
  const [clearDescriptionOnNextRound, setClearDescriptionOnNextRound] = useState(true);
  const [transferTarget, setTransferTarget] = useState<Participant | null>(null);

  const { data: roomData, isLoading, error } = useQuery<{
    room: Room;
    participants: Participant[];
    votes: Vote[];
    history: VotingHistory[];
  }>({
    queryKey: [`/api/rooms/${roomId}`],
    enabled: !!roomId,
  });

  const handleKicked = () => {
    // Clear participant state
    setParticipant(null);
    
    // Show toast notification
    toast({
      title: "Removed from Room",
      description: "You have been removed from the room by the room owner.",
      variant: "destructive",
    });
    
    // Show join modal to allow rejoin
    setShowJoinModal(true);
  };

  const handleLeaveRoom = () => {
    // Clear localStorage for this room
    if (roomId) {
      localStorage.removeItem(`participant_${roomId}`);
      localStorage.removeItem(`participant_name_${roomId}`);
    }
    
    // Navigate to home page
    setLocation('/');
  };

  const { isConnected, usePolling, roomState, sendVote, revealVotes, nextRound, setRole, transferOwnership, ws } = useWebSocket(
    roomId || null,
    participant?.id || null,
    { onKicked: handleKicked }
  );

  // Ownership can move between participants: tell the user when it reaches or leaves them.
  const liveIsOwner = roomState.participants.find(p => p.id === participant?.id)?.isCreator;
  const previousIsOwner = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    if (liveIsOwner === undefined) return;
    if (previousIsOwner.current === false && liveIsOwner) {
      toast({
        title: "You are now the room owner",
        description: "You can reveal cards, start the next round and manage participants.",
      });
    }
    previousIsOwner.current = liveIsOwner;
  }, [liveIsOwner]);

  useEffect(() => {
    if (error) {
      toast({
        title: "Room Not Found",
        description: "The room you're looking for doesn't exist.",
        variant: "destructive",
      });
      setLocation("/");
      return;
    }

    if (roomData && !participant) {
      // Check if participant is stored in localStorage
      const storedParticipantId = localStorage.getItem(`participant_${roomId}`);
      const storedParticipantName = localStorage.getItem(`participant_name_${roomId}`);
      
      if (storedParticipantId && storedParticipantName && roomData && roomData.participants) {
        // Find existing participant in room data
        const existingParticipant = roomData.participants.find((p: Participant) => p.id === storedParticipantId);
        if (existingParticipant) {
          setParticipant(existingParticipant);
          return;
        }
      }
      
      const urlParams = new URLSearchParams(window.location.search);
      const isCreator = urlParams.get("creator") === "true";
      const creatorName = urlParams.get("name");
      
      if (isCreator && creatorName) {
        // If creator, create participant automatically with their chosen name
        handleJoinRoom(creatorName, true);
        
        // Remove URL parameters to prevent duplicate joins when URL is shared
        window.history.replaceState({}, '', `/room/${roomId}`);
      } else {
        // Show join modal for others
        setShowJoinModal(true);
      }
    }
  }, [roomData, error, participant, roomId]);

  useEffect(() => {
    if (roomState.room) {
      setAutoReveal(roomState.room.autoReveal);
    }
  }, [roomState.room]);

  const handleJoinRoom = async (name: string, isCreator: boolean = false) => {
    try {
      // Check for existing participant ID in localStorage for session persistence
      const storedParticipantId = localStorage.getItem(`participant_${roomId}`);
      
      const response = await apiRequest("POST", `/api/rooms/${roomId}/join`, { 
        name, 
        isCreator,
        participantId: storedParticipantId // Send stored ID for rehydration
      });
      const data = await response.json();
      const newParticipant = data.participant || data;
      
      // Clear localStorage if this is a new participant (not rehydrated)
      // This handles the case where a kicked user rejoins with a new identity
      if (!data.rehydrated && storedParticipantId) {
        localStorage.removeItem(`participant_${roomId}`);
        localStorage.removeItem(`participant_name_${roomId}`);
      }
      
      setParticipant(newParticipant);
      setShowJoinModal(false);
      
      // Store participant info in localStorage to persist across sessions
      localStorage.setItem(`participant_${roomId}`, newParticipant.id);
      localStorage.setItem(`participant_name_${roomId}`, newParticipant.name);
      
      toast({
        title: data.rehydrated ? "Rejoined Room" : "Joined Room",
        description: data.rehydrated 
          ? `Welcome back, ${newParticipant.name}!` 
          : `Welcome to the planning session, ${name}!`,
      });
    } catch (error) {
      // Clear localStorage on join failure
      localStorage.removeItem(`participant_${roomId}`);
      localStorage.removeItem(`participant_name_${roomId}`);
      
      toast({
        title: "Error",
        description: "Failed to join room. Please try again.",
        variant: "destructive",
      });
    }
  };

  const handleVote = (storyPoints?: string, timeEstimate?: string) => {
    sendVote(storyPoints, timeEstimate);
  };

  const handleRevealVotes = () => {
    revealVotes();
  };

  const handleNextRound = () => {
    nextRound(nextRoundDescription);
    if (clearDescriptionOnNextRound) {
      setNextRoundDescription("");
    }
  };

  const handleKickParticipant = (participantId: string) => {
    if (ws && me?.isCreator && room) {
      ws.send({
        type: 'kick_participant',
        payload: {
          roomId: room.id,
          participantId
        }
      });
    }
  };

  const notConnected = () => {
    toast({
      title: "Not connected",
      description: "Changing roles needs a live connection. Reload the page and try again.",
      variant: "destructive",
    });
  };

  const handleSetRole = (participantId: string, role: ParticipantRole) => {
    if (!setRole(participantId, role)) notConnected();
  };

  const handleConfirmTransfer = () => {
    if (!transferTarget) return;
    if (transferOwnership(transferTarget.id)) {
      toast({
        title: "Ownership transferred",
        description: `${transferTarget.name} now owns the room.`,
      });
    } else {
      notConnected();
    }
    setTransferTarget(null);
  };

  const handleAutoRevealChange = async (checked: boolean) => {
    try {
      await apiRequest("PATCH", `/api/rooms/${roomId}`, { autoReveal: checked });
      setAutoReveal(checked);
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to update auto-reveal setting.",
        variant: "destructive",
      });
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50">
        <header className="bg-white shadow-sm border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex justify-between items-center h-16">
              <Skeleton className="h-8 w-48" />
              <div className="flex space-x-2">
                <Skeleton className="h-10 w-24" />
                <Skeleton className="h-10 w-24" />
              </div>
            </div>
          </div>
        </header>
        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
            <div className="lg:col-span-3">
              <Skeleton className="h-96 w-full" />
            </div>
            <div>
              <Skeleton className="h-64 w-full" />
            </div>
          </div>
        </main>
      </div>
    );
  }

  const room = roomState.room || roomData?.room;
  const participants = roomState.participants || roomData?.participants || [];
  const votes = roomState.votes || roomData?.votes || [];
  const history = roomState.history || roomData?.history || [];

  if (!room || !participant) {
    return (
      <>
        <div className="min-h-screen bg-slate-50 flex items-center justify-center">
          <Card className="w-full max-w-md mx-4">
            <CardContent className="pt-6 text-center">
              <p className="text-slate-600">Loading room...</p>
            </CardContent>
          </Card>
        </div>
        <JoinModal
          isOpen={showJoinModal}
          onClose={() => setShowJoinModal(false)}
          onJoin={(name) => handleJoinRoom(name, false)}
          roomId={roomId || ""}
        />
      </>
    );
  }

  // The live record (role and ownership change during the session); the stored one until the first update.
  const me = participants.find(p => p.id === participant.id) ?? participant;
  const isObserver = me.role === "observer";

  // Observers don't vote: they count neither in progress nor in the statistics.
  const voters = participants.filter(p => p.role !== "observer");
  const voterIds = new Set(voters.map(p => p.id));
  const countedVotes = votes.filter(v => voterIds.has(v.participantId));

  const currentUserVote = countedVotes.find(v => v.participantId === me.id);

  const votingProgress = voters.length > 0 
    ? Math.round((voters.filter(p => {
        const vote = countedVotes.find(v => v.participantId === p.id);
        if (!vote) return false;
        if (room.dualVoting) {
          return vote.storyPoints && vote.timeEstimate;
        }
        return vote.storyPoints;
      }).length / voters.length) * 100) 
    : 0;

  return (
    <>
      <div className="min-h-screen bg-slate-50">
        {/* Header */}
        <header className="bg-white shadow-sm border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex justify-between items-center h-16">
              <div className="flex items-center space-x-4">
                <div className="flex items-center space-x-2">
                  <div className="w-10 h-10 bg-primary rounded-lg flex items-center justify-center">
                    <span className="text-white text-lg">🃏</span>
                  </div>
                  <h1 className="text-xl font-semibold text-slate-800">Scrum Poker</h1>
                </div>
                <div className="hidden md:flex items-center space-x-2 text-sm text-slate-600">
                  <span>Room:</span>
                  <code className="bg-slate-100 px-2 py-1 rounded font-mono">{room.id}</code>
                </div>
              </div>
              
              <div className="flex items-center space-x-3">
                {/* Connection Status */}
                <div className="flex items-center space-x-2 text-xs">
                  <div className={`w-2 h-2 rounded-full ${isConnected ? 'bg-green-500' : usePolling ? 'bg-yellow-500' : 'bg-red-500'}`} />
                  <span className="text-slate-600 hidden sm:inline">
                    {isConnected ? 'Real-time' : usePolling ? 'Polling' : 'Offline'}
                  </span>
                </div>
                
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowShareModal(true)}
                >
                  <Share className="h-4 w-4 mr-2" />
                  <span className="hidden sm:inline">Share Room</span>
                </Button>
                
                <Button variant="outline" size="sm" onClick={handleLeaveRoom} data-testid="button-leave-room">
                  <DoorOpen className="h-4 w-4 sm:mr-2" />
                  <span className="hidden sm:inline">Leave Room</span>
                </Button>
              </div>
            </div>
          </div>
        </header>

        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
            
            {/* Main Voting Area */}
            <div className="lg:col-span-3 space-y-6">
              
              {/* Current Round Card */}
              <Card>
                <CardContent className="p-6">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between mb-6">
                    <div>
                      <h2 className="text-lg font-semibold text-slate-800 mb-1">
                        Round {room.currentRound}
                      </h2>
                      <p className="text-slate-600">
                        {room.currentDescription || "Planning session in progress"}
                      </p>
                    </div>
                    <div className="flex flex-col items-start sm:items-end gap-2 mt-3 sm:mt-0">
                    <div
                      role="radiogroup"
                      aria-label="Your role"
                      className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-sm"
                    >
                      {([
                        { role: "voter" as const, label: "Voter", Icon: VoteIcon },
                        { role: "observer" as const, label: "Observer", Icon: Eye },
                      ]).map(({ role, label, Icon }) => (
                        <button
                          key={role}
                          type="button"
                          role="radio"
                          aria-checked={me.role === role}
                          onClick={() => me.role !== role && handleSetRole(me.id, role)}
                          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-colors ${
                            me.role === role
                              ? "bg-white text-slate-800 shadow-sm"
                              : "text-slate-500 hover:text-slate-700"
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                          {label}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center space-x-2">
                      <span className="text-sm text-slate-500">Voting for:</span>
                      <div className="flex space-x-2">
                        <span className="px-2 py-1 bg-primary/10 text-primary text-xs font-medium rounded-full">
                          Story Points
                        </span>
                        {room.dualVoting && (
                          <span className="px-2 py-1 bg-secondary/10 text-secondary text-xs font-medium rounded-full">
                            Time ({room.timeUnits})
                          </span>
                        )}
                      </div>
                    </div>
                    </div>
                  </div>

                  {/* Voting Cards — observers watch instead */}
                  {isObserver ? (
                    <div className="mb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4">
                      <div className="flex items-start gap-3">
                        <Eye className="h-5 w-5 text-slate-500 mt-0.5 shrink-0" />
                        <div>
                          <p className="font-medium text-slate-700">You're observing this session</p>
                          <p className="text-sm text-slate-500">
                            You don't vote, and you don't count towards the progress, the statistics or auto-reveal.
                          </p>
                        </div>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => handleSetRole(me.id, "voter")}>
                        <VoteIcon className="h-4 w-4 mr-2" />
                        Vote again
                      </Button>
                    </div>
                  ) : (
                    <VotingCards
                      room={room}
                      currentVote={currentUserVote}
                      onVote={handleVote}
                      isRevealed={room.isRevealed}
                    />
                  )}

                  {/* Action Buttons */}
                  <div className="pt-4 border-t border-slate-200 space-y-4">
                    {/* Owner controls */}
                    {me.isCreator && (
                      <div className="flex flex-col space-y-3">
                        <div className="flex items-center space-x-4">
                          <Button onClick={handleRevealVotes} disabled={room.isRevealed}>
                            <Eye className="h-4 w-4 mr-2" />
                            Reveal Cards
                          </Button>
                          <div className="flex items-center space-x-2">
                            <Switch
                              id="auto-reveal"
                              checked={autoReveal}
                              onCheckedChange={handleAutoRevealChange}
                            />
                            <Label htmlFor="auto-reveal" className="text-sm text-slate-600">
                              Auto-reveal when all voted
                            </Label>
                          </div>
                        </div>
                        
                        <div className="flex flex-col sm:flex-row sm:items-end space-y-2 sm:space-y-0 sm:space-x-3">
                          <div className="flex-1">
                            <Label htmlFor="task-description" className="text-sm text-slate-600">
                              Task Description (optional)
                            </Label>
                            <Input
                              id="task-description"
                              autoComplete="off"
                              value={nextRoundDescription}
                              onChange={(e) => setNextRoundDescription(e.target.value)}
                              placeholder="Enter task description for next round"
                              className="mt-1"
                            />
                          </div>
                          <div className="flex items-center space-x-2">
                            <Checkbox
                              id="clear-description"
                              checked={clearDescriptionOnNextRound}
                              onCheckedChange={(checked) => setClearDescriptionOnNextRound(!!checked)}
                            />
                            <Label htmlFor="clear-description" className="text-sm text-slate-600">
                              Clear description on next round
                            </Label>
                          </div>
                          <Button 
                            onClick={handleNextRound}
                            variant="outline"
                            className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200"
                          >
                            Next Round
                            <ArrowRight className="h-4 w-4 ml-2" />
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>

              {/* Participants Panel */}
              <ParticipantsPanel
                participants={participants}
                votes={countedVotes}
                dualVoting={room.dualVoting}
                isRevealed={room.isRevealed}
                votingProgress={votingProgress}
                currentParticipant={me}
                onKickParticipant={handleKickParticipant}
                onSetRole={handleSetRole}
                onTransferOwnership={setTransferTarget}
              />
            </div>

            {/* Side Panel */}
            <div className="lg:col-span-1">
              <StatsPanel
                room={room}
                votes={countedVotes}
                history={[]}
                participants={participants}
                votingProgress={votingProgress}
                currentParticipant={me}
              />
            </div>
          </div>

          {/* Voting History Section - Moved to Bottom */}
          <div className="mt-8">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg font-semibold text-slate-800">
                  Voting History
                </CardTitle>
                <p className="text-sm text-slate-600">
                  Latest {Math.min(history.length, 20)} rounds
                </p>
              </CardHeader>
              <CardContent>
                {history.length === 0 ? (
                  <div className="text-center py-8 text-slate-500">
                    <div className="w-16 h-16 mx-auto mb-4 bg-slate-100 rounded-full flex items-center justify-center">
                      <span className="text-2xl">📊</span>
                    </div>
                    <p>No voting history yet</p>
                    <p className="text-sm">Complete a round to see statistics here</p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {history
                      .sort((a, b) => b.round - a.round)
                      .slice(0, 20)
                      .map((round) => (
                        <div key={round.id} className="border border-slate-200 rounded-lg p-4">
                          <div className="flex justify-between items-start mb-3">
                            <div>
                              <h4 className="font-medium text-slate-800">Round {round.round}</h4>
                              {round.description && (
                                <p className="text-sm text-slate-600 mt-1">{round.description}</p>
                              )}
                            </div>
                            <div className="text-xs text-slate-500">
                              {new Date(round.completedAt).toLocaleDateString()}
                            </div>
                          </div>
                          
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                            {true && (
                              <div>
                                <div className="flex justify-between items-center mb-1">
                                  <span className="text-slate-600">Story Points</span>
                                </div>
                                <div className="space-y-1">
                                  {round.storyPointsConsensus && (
                                    <div className="flex justify-between">
                                      <span className="text-slate-500">Consensus:</span>
                                      <span className="font-medium text-emerald-600">
                                        {round.storyPointsConsensus}
                                      </span>
                                    </div>
                                  )}
                                  {round.storyPointsAvg && (
                                    <div className="flex justify-between">
                                      <span className="text-slate-500">Average:</span>
                                      <span className="text-slate-700">{round.storyPointsAvg}</span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            )}
                            
                            {room.dualVoting && (
                              <div>
                                <div className="flex justify-between items-center mb-1">
                                  <span className="text-slate-600">Time Estimate</span>
                                </div>
                                <div className="space-y-1">
                                  {round.timeEstimateConsensus && (
                                    <div className="flex justify-between">
                                      <span className="text-slate-500">Consensus:</span>
                                      <span className="font-medium text-blue-600">
                                        {round.timeEstimateConsensus}
                                      </span>
                                    </div>
                                  )}
                                  {round.timeEstimateAvg && (
                                    <div className="flex justify-between">
                                      <span className="text-slate-500">Average:</span>
                                      <span className="text-slate-700">{round.timeEstimateAvg}</span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                      
                    {history.length > 20 && (
                      <div className="text-center py-4 text-slate-500 text-sm">
                        Showing latest 20 of {history.length} rounds
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </main>
      </div>

      <AlertDialog open={!!transferTarget} onOpenChange={(open) => !open && setTransferTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Transfer ownership to {transferTarget?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {transferTarget?.name} will run the room from now on: revealing cards, starting the next round,
              auto-reveal, changing roles and removing participants. You stay in the room as a regular
              participant and can only get ownership back if {transferTarget?.name} transfers it to you.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmTransfer}>Transfer ownership</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ShareModal
        isOpen={showShareModal}
        onClose={() => setShowShareModal(false)}
        roomId={room.id}
      />
    </>
  );
}
