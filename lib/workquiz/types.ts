export type SeedingMode = "manual" | "random";
export type BracketKind = "public" | "test";
export type BracketStatus = "draft" | "live" | "completed" | "disabled";
export type RoundStatus = "upcoming" | "live" | "tiebreaker" | "closed";
export type MatchupStatus = "pending" | "live" | "needs_tiebreaker" | "closed";

export type EntrantInput =
  | string
  | {
      name: string;
      imageUrl?: string;
    };

export interface EntrantRecord {
  id: string;
  name: string;
  seed: number;
  imageUrl?: string;
}

export interface RosterMemberRecord {
  id: string;
  name: string;
  /**
   * Set by the admin when this person is not at work: they can't vote and
   * don't count towards turnout. Votes they already cast still count. Stays
   * until the admin switches it back.
   */
  away?: boolean;
}

/**
 * Pseudonymous fingerprint of the browser behind a claim or vote. Every field
 * is a short keyed hash (or a coarse "Chrome on Windows" label), so the store
 * never holds raw IP addresses or user agents. Only equality matters.
 */
export interface VoterClientInfo {
  browserId: string;
  network: string | null;
  device: string | null;
  agent: string | null;
}

export type VoterEventType =
  | "claim"
  | "claim_blocked"
  | "switch_blocked"
  | "reclaim"
  | "release"
  | "reset_all"
  | "undo"
  | "away"
  | "back";

export interface VoterEventRecord {
  id: string;
  type: VoterEventType;
  at: string;
  rosterMemberId: string | null;
  client: VoterClientInfo | null;
  /** Browser that held the name before a reclaim or release. */
  previousBrowserId?: string | null;
  note?: string;
}

export interface VoteRecord {
  id: string;
  rosterMemberId: string;
  entrantId: string;
  createdAt: string;
  client?: VoterClientInfo;
}

export interface MatchupRecord {
  tiedVotes?: VoteRecord[];
  id: string;
  slot: number;
  entrantAId: string | null;
  entrantBId: string | null;
  winnerEntrantId: string | null;
  status: MatchupStatus;
  votes: VoteRecord[];
  updatedAt: string;
}

export interface RoundRecord {
  overtime?: boolean;
  id: string;
  number: number;
  label: string;
  startsAt: string;
  endsAt: string;
  status: RoundStatus;
  roundStartPingClaimedAt?: string;
  roundStartPingedAt?: string;
  /**
   * Who was on the roster and who was marked away when this round's voting
   * closed. Missing on rounds that closed before this was recorded.
   */
  closeRoster?: { memberIds: string[]; awayIds: string[] };
  matchups: MatchupRecord[];
}

export interface BracketRecord {
  rules?: import("./office").Rules;
  queued?: boolean;
  predictions?: Record<string,string>;
  suggestions?: Record<string,string>;
  activity?: {at:string; text:string}[];
  id: string;
  kind?: BracketKind;
  title: string;
  slug: string;
  status: BracketStatus;
  isCurrentPublic: boolean;
  publicToken: string;
  adminTokenHash: string;
  seedingMode: SeedingMode;
  createdAt: string;
  publishedAt: string;
  totalPlayers: number;
  roundDurationHours: number;
  /**
   * "daily": one round per day in a fixed time-of-day window (what the create
   * form makes). "back-to-back": rounds run straight after each other.
   * Missing on brackets created before this was recorded.
   */
  scheduleKind?: "daily" | "back-to-back";
  revoteDurationHours: number;
  entrants: EntrantRecord[];
  directQualifierEntrantIds?: string[];
  rosterMembers: RosterMemberRecord[];
  /** browserToken -> rosterMemberId; optional on legacy brackets until first bind */
  voterBindings?: Record<string, string>;
  /**
   * rosterMemberId -> secret id of the current registration (or a "released:"
   * marker). The remembered-name cookie must carry it to recover a name.
   */
  memberClaims?: Record<string, string>;
  /** Capped audit log of name claims, blocked takeovers and resets. */
  voterEvents?: VoterEventRecord[];
  rounds: RoundRecord[];
  /** The tournament as it was before the last restart or shut down. */
  undo?: BracketUndoRecord;
}

export type BracketUndoAction = "restart" | "shutdown";

export interface BracketUndoRecord {
  action: BracketUndoAction;
  at: string;
  /** JSON of the whole bracket record before the action, minus its own undo. */
  bracket: string;
}

export interface StoreShape {
  office?: import("./office").Office;
  brackets: BracketRecord[];
  /** Admin sessions issued before this time are refused ("sign out everywhere"). */
  adminSessionsValidAfter?: string;
}

export interface CreateBracketInput {
  rules?: import("./office").Rules;
  queued?: boolean;
  title: string;
  kind?: BracketKind;
  seedingMode: SeedingMode;
  entrants: EntrantInput[];
  directQualifierNames?: string[];
  rosterMembers: string[];
  seededEntrants?: EntrantInput[];
  startsAt: string;
  endsAt?: string;
  totalPlayers: number;
  roundDurationHours?: number;
  revoteDurationHours?: number;
}

import type { AdminTournamentStatus } from "@/lib/workquiz/admin-sections";

export type { AdminTournamentStatus };

/** One row of the admin Tournaments list. */
export interface AdminTournamentSummary {
  queued?:boolean;
  ties?:number;
  deadline?:string;
  id: string;
  title: string;
  kind: BracketKind;
  status: AdminTournamentStatus;
  /** True when /voting shows this tournament (it may also be finished). */
  isOnVoting: boolean;
  createdAt: string;
  startsAt: string | null;
  currentRoundLabel: string | null;
  roundCount: number;
  entrantCount: number;
  playerCount: number;
  championName: string | null;
}

export interface AdminHistoryItem {
  id: string;
  title: string;
  winnerName: string;
  tournamentDate: string;
  completedAt: string;
  entrantNames: string[];
  rosterMemberNames: string[];
  seedingMode: SeedingMode;
}

export interface BracketSnapshotEntrant {
  id: string;
  name: string;
  seed: number;
  imageUrl?: string;
}

export interface BracketSnapshotRosterMember {
  id: string;
  name: string;
  away?: boolean;
}

export interface BracketSnapshotVoteState {
  canVote: boolean;
  votedEntrantId: string | null;
}

export interface AdminVoteEntry {
  rosterMemberId: string;
  rosterMemberName: string;
  entrantId: string;
  entrantName: string;
  createdAt: string;
}

export interface BracketSnapshotRosterStatus {
  rosterMemberId: string;
  name: string;
  hasVoted: boolean;
  away: boolean;
}

export interface BracketSnapshotMatchup {
  id: string;
  slot: number;
  status: MatchupStatus;
  entrantA: BracketSnapshotEntrant | null;
  entrantB: BracketSnapshotEntrant | null;
  winnerEntrantId: string | null;
  votesA: number;
  votesB: number;
  totalVotes: number;
  voteState: BracketSnapshotVoteState;
  adminVotes?: AdminVoteEntry[];
}

export interface BracketSnapshotRound {
  id: string;
  number: number;
  label: string;
  startsAt: string;
  endsAt: string;
  status: RoundStatus;
  matchups: BracketSnapshotMatchup[];
}

export interface BracketSnapshot {
  queued?:boolean;
  id: string;
  kind: BracketKind;
  title: string;
  slug: string;
  status: BracketStatus;
  isCurrentPublic: boolean;
  publicToken: string;
  publicUrl: string;
  adminUrl?: string;
  seedingMode: SeedingMode;
  createdAt: string;
  publishedAt: string;
  totalPlayers: number;
  /** People who count towards turnout: not away, or away but already voted this round. */
  eligiblePlayers: number;
  roundDurationHours: number;
  entrants: BracketSnapshotEntrant[];
  rosterMembers: BracketSnapshotRosterMember[];
  rounds: BracketSnapshotRound[];
  currentRoundId: string | null;
  currentRoundUniqueVoters: number;
  totalVotes: number;
  selectedRosterMemberId?: string | null;
  currentRoundRosterStatuses: BracketSnapshotRosterStatus[];
  adminHistory?: AdminHistoryItem[];
  voteWatch?: VoteWatchSnapshot;
  /** Admin only: the last restart or shut down, if it can still be undone. */
  undo?: { action: BracketUndoAction; at: string } | null;
  /** Admin only: per finished round, who could vote and didn't finish. Newest round first. */
  missedVotes?: MissedVotesRound[];
}

export interface MissedVotesRound {
  roundNumber: number;
  roundLabel: string;
  /** False when the round closed before away lists were kept: uses who is away now. */
  awayRecorded: boolean;
  /** People who counted for this round: not away, or away but finished voting. */
  couldVote: number;
  /** People left out because they were away and hadn't finished. */
  awayCount: number;
  missed: Array<{ rosterMemberId: string; name: string; votesCast: number; votesPossible: number }>;
}

export type VoteWatchSeverity = "high" | "medium" | "low";

export interface VoteWatchFlag {
  id: string;
  severity: VoteWatchSeverity;
  title: string;
  detail: string;
  rosterMemberNames: string[];
}

export interface VoteWatchMember {
  rosterMemberId: string;
  name: string;
  registered: boolean;
  browserLabel: string | null;
  networkLabel: string | null;
  agent: string | null;
  votesCast: number;
  browsersUsed: number;
  /**
   * Every browser they used shows the same device details, network and
   * browser type: almost always one PC whose cookie was cleared, not a
   * second device.
   */
  browsersLookLikeOnePc: boolean;
}

export interface VoteWatchEvent {
  id: string;
  type: VoterEventType;
  at: string;
  rosterMemberName: string | null;
  browserLabel: string | null;
  networkLabel: string | null;
  agent: string | null;
  note?: string;
}

export interface VoteWatchSnapshot {
  flags: VoteWatchFlag[];
  members: VoteWatchMember[];
  recentEvents: VoteWatchEvent[];
}

export interface PublicBracketSnapshotRosterMember {
  name: string;
  claimed: boolean;
  isYou: boolean;
}

export interface PublicBracketSnapshotEntrant {
  name: string;
  seed: number;
  imageUrl?: string;
}

export interface PublicBracketSnapshotVoteState {
  canVote: boolean;
  votedSide: "A" | "B" | null;
}

export interface PublicBracketSnapshotMatchup {
  ballot: string | null;
  slot: number;
  status: MatchupStatus;
  entrantA: PublicBracketSnapshotEntrant | null;
  entrantB: PublicBracketSnapshotEntrant | null;
  winnerName: string | null;
  /** 0 while countsHidden: players only see the split after voting. */
  votesA: number;
  votesB: number;
  totalVotes: number;
  /** Live matchup this viewer hasn't voted in: the per-side counts are withheld. */
  countsHidden: boolean;
  voteState: PublicBracketSnapshotVoteState;
}

export interface PublicBracketSnapshotRound {
  overtime?:boolean;
  number: number;
  label: string;
  startsAt: string;
  endsAt: string;
  status: RoundStatus;
  matchups: PublicBracketSnapshotMatchup[];
}

export interface PublicBracketSnapshotRosterStatus {
  name: string;
  hasVoted: boolean;
}

export interface PublicBracketSnapshot {
  run: string;
  prediction?: string | null;
  correctPredictions?: number;
  suggestion?: string | null;
  id: string;
  kind: BracketKind;
  title: string;
  slug: string;
  status: BracketStatus;
  isCurrentPublic: boolean;
  publicUrl: string;
  seedingMode: SeedingMode;
  createdAt: string;
  publishedAt: string;
  totalPlayers: number;
  /** People who count towards turnout: not away, or away but already voted this round. */
  eligiblePlayers: number;
  roundDurationHours: number;
  entrants: PublicBracketSnapshotEntrant[];
  rosterMembers: PublicBracketSnapshotRosterMember[];
  rounds: PublicBracketSnapshotRound[];
  currentRoundNumber: number | null;
  currentRoundUniqueVoters: number;
  totalVotes: number;
  selectedRosterMemberName: string | null;
  /** The viewer's own name is switched off by the admin (not at work). */
  selectedRosterMemberAway: boolean;
}
