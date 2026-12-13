import { calendar, nextDay, officeDay } from "./office";
import { nanoid } from "nanoid";

import {
  DEFAULT_REVOTE_DURATION_HOURS,
  DEFAULT_ROUND_DURATION_HOURS,
} from "@/lib/workquiz/constants";
import { publish } from "@/lib/workquiz/realtime";
import { schedulePendingRoundStartPings } from "@/lib/workquiz/round-start-ping";
import { readStore, updateStore, publicOverview, nextTransition, type Scope } from "@/lib/workquiz/store";
import {
  AdminVoteEntry,
  AdminHistoryItem,
  AdminTournamentStatus,
  AdminTournamentSummary,
  BracketRecord,
  BracketSnapshot,
  BracketSnapshotRosterStatus,
  CreateBracketInput,
  EntrantRecord,
  MatchupRecord,
  PublicBracketSnapshot,
  PublicBracketSnapshotRosterStatus,
  RosterMemberRecord,
  RoundRecord,
  StoreShape,
  BracketUndoAction,
  VoterClientInfo,
} from "@/lib/workquiz/types";
import { adminTournamentStatus, adminWorkspacePath } from "@/lib/workquiz/admin-sections";
import { browserIdForToken } from "@/lib/workquiz/client-info";
import { buildVoteWatch, recordVoterEvent } from "@/lib/workquiz/vote-watch";
import {
  bindBrowserToRosterMember,
  browserTokenForRosterMember,
  findRosterMemberByName,
  releaseRosterMemberBinding,
  clearReleasedClaims,
  isReleasedClaim,
  isRememberedClaimCurrent,
  parseRememberedClaim,
  releasedClaimMarker,
  rememberedRosterMemberId,
  rosterMemberIdForBrowser,
  tryMigrateVoterBinding,
} from "@/lib/workquiz/voter";

/** Mints the secret for a new registration; older remembered cookies stop matching. */
function mintMemberClaim(bracket: BracketRecord, rosterMemberId: string) {
  const claimId = nanoid(16);
  bracket.memberClaims ??= {};
  bracket.memberClaims[rosterMemberId] = claimId;
  return claimId;
}
import { normalizeContenderInputs } from "@/lib/workquiz/contender-text";
import { buildMissedVotes, recordCloseRoster } from "@/lib/workquiz/missed-votes";
import {
  addHours,
  hashValue,
  isoDate,
  nextPowerOfTwo,
  shuffle,
  slugify,
} from "@/lib/workquiz/utils";

function parseSchedule(startsAt: string, roundDurationHours: number, count: number, endsAt?: string) {
  if (endsAt) {
    return Array.from({ length: count }, (_, index) => ({
      startsAt: addHours(startsAt, 24 * index),
      endsAt: addHours(endsAt, 24 * index),
    }));
  }

  return Array.from({ length: count }, (_, index) => {
    const roundStart = index === 0 ? isoDate(startsAt) : addHours(startsAt, roundDurationHours * index);
    return {
      startsAt: roundStart,
      endsAt: addHours(roundStart, roundDurationHours),
    };
  });
}

function labelForRound(roundNumber: number, totalRounds: number) {
  const roundsRemaining = totalRounds - roundNumber + 1;

  if (roundsRemaining === 1) {
    return "Finals";
  }

  if (roundsRemaining === 2) {
    return "Semifinals";
  }

  if (roundsRemaining === 3) {
    return "Quarterfinals";
  }

  return `Round ${roundNumber}`;
}

function winnerNameForBracket(bracket: BracketRecord) {
  const lastRound = bracket.rounds.at(-1);
  const finalMatchup = lastRound?.matchups.at(0);
  const winnerEntrantId = finalMatchup?.winnerEntrantId;
  if (lastRound?.status !== "closed" || !winnerEntrantId) {
    return null;
  }

  return bracket.entrants.find((entrant) => entrant.id === winnerEntrantId)?.name ?? null;
}

function bracketKind(bracket: BracketRecord) {
  return bracket.kind ?? "public";
}

/**
 * Admin pages and APIs address a tournament by its id. Older links carry the
 * per-tournament secret admin token instead, and keep working. Every caller
 * sits behind the admin login (proxy.ts), so the id is not a secret.
 */
export function matchesAdminKey(bracket: BracketRecord, key: string) {
  return bracket.id === key || bracket.adminTokenHash === hashValue(key);
}

const ADMIN_STATUS_ORDER: Record<AdminTournamentStatus, number> = {
  "on-voting": 0,
  running: 1,
  test: 2,
  finished: 3,
  "shut-down": 4,
};

/** Every tournament, for the admin Tournaments list: active first, newest first. */
export async function listAdminTournaments(): Promise<AdminTournamentSummary[]> {
  const brackets = (await readStore()).brackets;
  const now = new Date();

  return brackets
    .map((stored) => {
      const bracket = structuredClone(stored);
      advanceBracket(bracket, now);
      const currentRound =
        bracket.rounds.find((round) => round.status === "live" || round.status === "tiebreaker") ??
        bracket.rounds.find((round) => round.status === "upcoming") ??
        null;

      return {
        id: bracket.id,
        title: bracket.title,
        kind: bracketKind(bracket),
        status: adminTournamentStatus(bracket),
        queued:bracket.queued,
        ties:bracket.rounds.flatMap(r=>r.matchups).filter(m=>m.status==="needs_tiebreaker").length,
        deadline:bracket.rounds.find(r=>r.status==="live")?.endsAt,
        isOnVoting: Boolean(bracket.isCurrentPublic) && bracket.status !== "disabled",
        createdAt: bracket.createdAt,
        startsAt: bracket.rounds[0]?.startsAt ?? null,
        currentRoundLabel: bracket.status === "live" ? (currentRound?.label ?? null) : null,
        roundCount: bracket.rounds.length,
        entrantCount: bracket.entrants.length,
        playerCount: bracket.rosterMembers.length,
        championName: winnerNameForBracket(bracket),
      };
    })
    .sort(
      (left, right) =>
        ADMIN_STATUS_ORDER[left.status] - ADMIN_STATUS_ORDER[right.status] ||
        right.createdAt.localeCompare(left.createdAt),
    );
}

async function buildAdminHistory(brackets?: BracketRecord[]): Promise<AdminHistoryItem[]> {
  return (brackets ?? (await readStore()).brackets)
    .map((bracket) => {
      if (bracketKind(bracket) === "test") {
        return null;
      }

      const winnerName = winnerNameForBracket(bracket);
      if (!winnerName) {
        return null;
      }

      return {
        id: bracket.id,
        title: bracket.title,
        winnerName,
        tournamentDate: bracket.rounds[0]?.startsAt ?? bracket.publishedAt,
        completedAt: bracket.rounds.at(-1)?.endsAt ?? bracket.publishedAt,
        entrantNames: bracket.entrants.map((entrant) => entrant.name),
        rosterMemberNames: bracket.rosterMembers.map((member) => member.name),
        seedingMode: bracket.seedingMode,
      };
    })
    .filter((item): item is AdminHistoryItem => item !== null)
    .sort((left, right) => new Date(right.tournamentDate).getTime() - new Date(left.tournamentDate).getTime());
}

export async function listBracketHistory(limit?: number, brackets?: BracketRecord[]) {
  const history = await buildAdminHistory(brackets);

  if (typeof limit === "number") {
    return history.slice(0, limit);
  }

  return history;
}

function buildRoundsForBracket(
  bracket: BracketRecord,
  startsAt: string,
  roundDurationHours: number,
  endsAt?: string,
  nowMs = Date.now(),
) {
  const directQualifierEntrantIds = new Set(bracket.directQualifierEntrantIds ?? []);
  const hasManualQualifiers =
    directQualifierEntrantIds.size > 0 &&
    directQualifierEntrantIds.size < bracket.entrants.length;

  if (!hasManualQualifiers) {
    const bracketSize = nextPowerOfTwo(bracket.entrants.length);
    const totalRounds = Math.log2(bracketSize);
    const roundSchedule = bracket.rules ? calendar(officeDay(startsAt), bracket.rules, totalRounds) : parseSchedule(startsAt, roundDurationHours, totalRounds, endsAt);
    const seedToEntrant = new Map(bracket.entrants.map((entrant) => [entrant.seed, entrant]));

    const rounds: RoundRecord[] = Array.from({ length: totalRounds }, (_, index) => ({
      id: nanoid(),
      number: index + 1,
      label: labelForRound(index + 1, totalRounds),
      startsAt: roundSchedule[index].startsAt,
      endsAt: roundSchedule[index].endsAt,
      status:
        index === 0 && new Date(roundSchedule[index].startsAt).getTime() <= nowMs
          ? "live"
          : "upcoming",
      matchups: [],
    }));

    rounds[0].matchups = Array.from({ length: bracketSize / 2 }, (_, index) => {
      const seedA = index * 2 + 1;
      const seedB = index * 2 + 2;

      return {
        id: nanoid(),
        slot: index + 1,
        entrantAId: seedToEntrant.get(seedA)?.id ?? null,
        entrantBId: seedToEntrant.get(seedB)?.id ?? null,
        winnerEntrantId: null,
        status: rounds[0].status === "live" ? "live" : "pending",
        votes: [],
        updatedAt: new Date().toISOString(),
      };
    });

    for (let roundIndex = 1; roundIndex < totalRounds; roundIndex += 1) {
      rounds[roundIndex].matchups = Array.from(
        { length: rounds[roundIndex - 1].matchups.length / 2 },
        (_, index) => ({
          id: nanoid(),
          slot: index + 1,
          entrantAId: null,
          entrantBId: null,
          winnerEntrantId: null,
          status: "pending",
          votes: [],
          updatedAt: new Date().toISOString(),
        }),
      );
    }

    resolveAutomaticWinners({ ...bracket, rounds });
    return rounds;
  }

  const sortedEntrants = [...bracket.entrants].sort((left, right) => left.seed - right.seed);
  const directQualifiers = sortedEntrants.filter((entrant) => directQualifierEntrantIds.has(entrant.id));
  const playInEntrants = sortedEntrants.filter((entrant) => !directQualifierEntrantIds.has(entrant.id));
  const playInMatchupCount = Math.ceil(playInEntrants.length / 2);
  const mainEntrantCount = directQualifiers.length + playInMatchupCount;
  const mainBracketSize = nextPowerOfTwo(Math.max(2, mainEntrantCount));
  const mainRounds = Math.log2(mainBracketSize);
  const totalRounds = mainRounds + 1;
  const roundSchedule = bracket.rules ? calendar(officeDay(startsAt), bracket.rules, totalRounds) : parseSchedule(startsAt, roundDurationHours, totalRounds, endsAt);

  const rounds: RoundRecord[] = Array.from({ length: totalRounds }, (_, index) => ({
    id: nanoid(),
    number: index + 1,
    label:
      index === 0
        ? "Play-In"
        : labelForRound(index, mainRounds),
    startsAt: roundSchedule[index].startsAt,
    endsAt: roundSchedule[index].endsAt,
    status:
      index === 0 && new Date(roundSchedule[index].startsAt).getTime() <= nowMs
        ? "live"
        : "upcoming",
    matchups: [],
  }));

  rounds[0].matchups = Array.from({ length: playInMatchupCount }, (_, index) => ({
    id: nanoid(),
    slot: index + 1,
    entrantAId: playInEntrants[index * 2]?.id ?? null,
    entrantBId: playInEntrants[index * 2 + 1]?.id ?? null,
    winnerEntrantId: null,
    status: rounds[0].status === "live" ? "live" : "pending",
    votes: [],
    updatedAt: new Date().toISOString(),
  }));

  rounds[1].matchups = Array.from({ length: mainBracketSize / 2 }, (_, index) => ({
    id: nanoid(),
    slot: index + 1,
    entrantAId: null,
    entrantBId: null,
    winnerEntrantId: null,
    status: "pending",
    votes: [],
    updatedAt: new Date().toISOString(),
  }));

  const reservedSlots = new Set<string>();
  for (let playInSlot = 1; playInSlot <= playInMatchupCount; playInSlot += 1) {
    const targetMatchup = rounds[1].matchups[Math.floor((playInSlot - 1) / 2)];
    if (!targetMatchup) {
      continue;
    }
    if ((playInSlot - 1) % 2 === 0) {
      reservedSlots.add(`${targetMatchup.slot}:A`);
    } else {
      reservedSlots.add(`${targetMatchup.slot}:B`);
    }
  }

  const firstMainRoundSlots = rounds[1].matchups.flatMap((matchup) => [
    { matchup, side: "A" as const },
    { matchup, side: "B" as const },
  ]);
  const fillableSlots = firstMainRoundSlots.filter(
    (slot) => !reservedSlots.has(`${slot.matchup.slot}:${slot.side}`),
  );

  directQualifiers.forEach((entrant, index) => {
    const slot = fillableSlots[index];
    if (!slot) {
      return;
    }
    if (slot.side === "A") {
      slot.matchup.entrantAId = entrant.id;
    } else {
      slot.matchup.entrantBId = entrant.id;
    }
  });

  for (let roundIndex = 2; roundIndex < totalRounds; roundIndex += 1) {
    rounds[roundIndex].matchups = Array.from(
      { length: rounds[roundIndex - 1].matchups.length / 2 },
      (_, index) => ({
        id: nanoid(),
        slot: index + 1,
        entrantAId: null,
        entrantBId: null,
        winnerEntrantId: null,
        status: "pending",
        votes: [],
        updatedAt: new Date().toISOString(),
      }),
    );
  }

  resolveAutomaticWinners({ ...bracket, rounds });
  return rounds;
}

function deriveRoundDurationHours(input: CreateBracketInput) {
  if (input.endsAt) {
    const start = new Date(input.startsAt).getTime();
    const end = new Date(input.endsAt).getTime();
    const durationHours = (end - start) / (1000 * 60 * 60);

    if (!Number.isFinite(durationHours) || durationHours <= 0) {
      throw new Error("Round one end time must be later than the start time.");
    }

    return durationHours;
  }

  return input.roundDurationHours || DEFAULT_ROUND_DURATION_HOURS;
}

function entrantMap(bracket: BracketRecord) {
  return new Map(bracket.entrants.map((entrant) => [entrant.id, entrant]));
}

function normalizeRosterName(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function buildRosterAliasMap(bracket: BracketRecord) {
  const idsByCanonicalName = new Map<string, Set<string>>();

  for (const member of bracket.rosterMembers) {
    const key = normalizeRosterName(member.name);
    const ids = idsByCanonicalName.get(key) ?? new Set<string>();
    ids.add(member.id);
    idsByCanonicalName.set(key, ids);
  }

  const aliasesByMemberId = new Map<string, Set<string>>();
  for (const member of bracket.rosterMembers) {
    const key = normalizeRosterName(member.name);
    aliasesByMemberId.set(member.id, idsByCanonicalName.get(key) ?? new Set([member.id]));
  }

  return aliasesByMemberId;
}

function voteCounts(matchup: MatchupRecord) {
  const votes=matchup.tiedVotes?[...matchup.tiedVotes,...matchup.votes]:matchup.votes;
  return votes.reduce<Record<string, number>>((counts, vote) => {
    counts[vote.entrantId] = (counts[vote.entrantId] ?? 0) + 1;
    return counts;
  }, {});
}

function compareVotes(matchup: MatchupRecord) {
  const counts = voteCounts(matchup);
  const votesA = matchup.entrantAId ? counts[matchup.entrantAId] ?? 0 : 0;
  const votesB = matchup.entrantBId ? counts[matchup.entrantBId] ?? 0 : 0;

  return {
    votesA,
    votesB,
  };
}

function setNextRoundParticipant(bracket: BracketRecord, roundIndex: number, matchupSlot: number, entrantId: string) {
  const nextRound = bracket.rounds[roundIndex + 1];
  if (!nextRound) {
    return;
  }

  const nextMatchup = nextRound.matchups[Math.floor((matchupSlot - 1) / 2)];
  if (!nextMatchup) {
    return;
  }

  if ((matchupSlot - 1) % 2 === 0) {
    nextMatchup.entrantAId = entrantId;
  } else {
    nextMatchup.entrantBId = entrantId;
  }
}

// A missing opponent is a bye only once both feeder slots are settled.
// Empty leaf slots are closed without a winner and cannot block the next round.
export function resolveAutomaticWinners(bracket: BracketRecord) {
  for (const [index, round] of bracket.rounds.entries()) {
    if (index > 0 && !roundIsResolved(bracket.rounds[index - 1])) break;
    for (const matchup of round.matchups) {
      if (matchup.entrantAId && matchup.entrantBId) continue;
      const winner = matchup.entrantAId ?? matchup.entrantBId;
      matchup.winnerEntrantId = winner;
      matchup.status = "closed";
      if (winner) setNextRoundParticipant(bracket, index, matchup.slot, winner);
    }
  }
}

export async function createBracket(input: CreateBracketInput) {
  const normalizedEntrants = normalizeContenderInputs(input.entrants);
  const normalizedSeededEntrants =
    input.seededEntrants?.length === normalizedEntrants.length
      ? normalizeContenderInputs(input.seededEntrants)
      : null;
  const sourceEntrants =
    normalizedSeededEntrants
      ? normalizedSeededEntrants
      : input.seedingMode === "random"
        ? shuffle(normalizedEntrants)
        : normalizedEntrants;
  const roundDurationHours = deriveRoundDurationHours(input);
  const entrants = sourceEntrants.map<EntrantRecord>((entrant, index) => ({
    id: nanoid(),
    name: entrant.name,
    seed: index + 1,
    imageUrl: entrant.imageUrl,
  }));
  const entrantByNormalizedName = new Map(
    entrants.map((entrant) => [normalizeRosterName(entrant.name), entrant]),
  );
  const requestedQualifierNames = (input.directQualifierNames ?? []).map((name) => normalizeRosterName(name));
  const directQualifierEntrantIds = Array.from(
    new Set(
      requestedQualifierNames
        .map((name) => entrantByNormalizedName.get(name)?.id ?? null)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const rosterMembers = input.rosterMembers.map<RosterMemberRecord>((name) => ({
    id: nanoid(),
    name,
  }));

  const adminToken = nanoid(32);
  const bracket: BracketRecord = {
    id: nanoid(),
    kind: input.kind ?? "public",
    rules: input.rules,
    queued: input.queued || undefined,
    title: input.title.trim(),
    slug: slugify(input.title) || `bracket-${nanoid(6)}`,
    status: "live",
    isCurrentPublic: false,
    publicToken: nanoid(16),
    adminTokenHash: hashValue(adminToken),
    seedingMode: input.seedingMode,
    createdAt: new Date().toISOString(),
    publishedAt: new Date().toISOString(),
    totalPlayers: input.totalPlayers,
    roundDurationHours,
    scheduleKind: input.endsAt ? "daily" : "back-to-back",
    revoteDurationHours: input.revoteDurationHours || DEFAULT_REVOTE_DURATION_HOURS,
    entrants,
    directQualifierEntrantIds,
    rosterMembers,
    voterBindings: {},
    rounds: [],
  };

  bracket.rounds = buildRoundsForBracket(bracket, input.startsAt, roundDurationHours, input.endsAt);
  if (bracketKind(bracket) === "test") {
    const firstRound = bracket.rounds[0];
    if (firstRound?.status === "upcoming") {
      firstRound.status = "live";
      for (const matchup of firstRound.matchups) {
        if (matchup.entrantAId && matchup.entrantBId && matchup.status === "pending") {
          matchup.status = "live";
        }
      }
    }
  }

  await updateStore((store) => {
    if (bracket.queued) {
      const first = bracket.rounds[0].startsAt;
      const last = bracket.rounds.at(-1)!.endsAt;
      if (!bracket.rules || bracket.kind === "test" || Date.parse(first) <= Date.now())
        throw new Error("Queue a future public tournament.");
      if (
        store.brackets.some(
          (g) =>
            (g.queued || g.isCurrentPublic) &&
            g.status === "live" &&
            g.rounds[0].startsAt < last &&
            g.rounds.at(-1)!.endsAt > first,
        )
      )
        throw new Error("That overlaps another scheduled tournament. Choose a later date.");
    }
    const away = new Set(store.office?.directory.filter((p) => p.away).map((p) => p.name.toLowerCase()));
    for (const member of bracket.rosterMembers) if (away.has(member.name.toLowerCase())) member.away = true;
    return { ...store, brackets: [...store.brackets, bracket] };
  });

  publish(bracket.publicToken, { type: "created" });

  return { bracket, adminToken };
}

function winnerFromVotes(matchup: MatchupRecord) {
  if (!matchup.entrantAId || !matchup.entrantBId) {
    return matchup.entrantAId ?? matchup.entrantBId;
  }

  const { votesA, votesB } = compareVotes(matchup);
  if (votesA === votesB) {
    return null;
  }

  return votesA > votesB ? matchup.entrantAId : matchup.entrantBId;
}

function matchupNeedsTieBreaker(matchup: MatchupRecord) {
  if (!matchup.entrantAId || !matchup.entrantBId) {
    return false;
  }

  const { votesA, votesB } = compareVotes(matchup);
  return votesA === votesB;
}

function roundIsResolved(round: RoundRecord) {
  return round.matchups.every((matchup) =>
    matchup.status === "closed" && (matchup.winnerEntrantId || (!matchup.entrantAId && !matchup.entrantBId)),
  );
}

function settleRoundAfterTieResolution(bracket: BracketRecord, roundIndex: number, nowIso: string) {
  const round = bracket.rounds[roundIndex];
  if (!round) {
    return false;
  }

  let hasOutstandingTie = false;

  for (const matchup of round.matchups) {
    if (matchup.winnerEntrantId) {
      setNextRoundParticipant(bracket, roundIndex, matchup.slot, matchup.winnerEntrantId);
      if (matchup.status !== "closed") {
        matchup.status = "closed";
        matchup.updatedAt = nowIso;
      }
      continue;
    }

    if (matchupNeedsTieBreaker(matchup)) {
      hasOutstandingTie = true;
      if (matchup.status !== "needs_tiebreaker") {
        matchup.status = "needs_tiebreaker";
        matchup.updatedAt = nowIso;
      }
      continue;
    }

    const winnerEntrantId = winnerFromVotes(matchup);
    if (!winnerEntrantId) {
      continue;
    }

    matchup.winnerEntrantId = winnerEntrantId;
    matchup.status = "closed";
    matchup.updatedAt = nowIso;
    setNextRoundParticipant(bracket, roundIndex, matchup.slot, winnerEntrantId);
  }

  return !hasOutstandingTie && roundIsResolved(round);
}

function repairUnresolvedTieStates(bracket: BracketRecord, now: Date, nowIso: string) {
  const nowMs = now.getTime();

  for (const round of bracket.rounds) {
    if (round.status === "upcoming") {
      continue;
    }

    const roundHasEnded = new Date(round.endsAt).getTime() <= nowMs;
    if (!roundHasEnded && round.status === "live") {
      continue;
    }

    if (round.status === "live") {
      // Voting has just closed. A tie found below takes this round out of the
      // main loop in advanceBracket, so the roster is stamped here as well.
      recordCloseRoster(bracket, round);
    }

    let hasUnresolvedTie = false;
    for (const matchup of round.matchups) {
      if (matchup.winnerEntrantId || !matchupNeedsTieBreaker(matchup)) {
        continue;
      }

      hasUnresolvedTie = true;
      // Only stamp a matchup when it actually changes. This runs on every
      // scheduler tick; stamping "now" each time made a tournament waiting on
      // a tiebreak look changed every minute, so the whole store was
      // rewritten and every open page told to refresh for as long as the tie
      // stood.
      if (matchup.status !== "needs_tiebreaker") {
        matchup.status = "needs_tiebreaker";
        matchup.updatedAt = nowIso;
      }
    }

    if (hasUnresolvedTie) {
      round.status = "tiebreaker";
    }
  }
}

function roundCanStart(bracket: BracketRecord, roundIndex: number) {
  if (roundIndex === 0) {
    return true;
  }

  const previousRound = bracket.rounds[roundIndex - 1];
  return previousRound ? roundIsResolved(previousRound) : false;
}

function resetBlockedRound(round: RoundRecord, nowIso: string) {
  round.status = "upcoming";
  delete round.roundStartPingClaimedAt;
  delete round.roundStartPingedAt;
  delete round.closeRoster;

  for (const matchup of round.matchups) {
    const changed =
      matchup.status !== "pending" ||
      matchup.winnerEntrantId !== null ||
      matchup.votes.length > 0;

    matchup.status = "pending";
    matchup.winnerEntrantId = null;
    matchup.votes = [];
    if (changed) {
      matchup.updatedAt = nowIso;
    }
  }
}

export function logAction(game: BracketRecord, text: string) {
  game.activity = [...(game.activity ?? []), { at: new Date().toISOString(), text }].slice(-80);
}
function automaticTie(game: BracketRecord, round: RoundRecord, now: Date) {
  if (round.status !== "tiebreaker" || !game.rules || game.rules.ties === "manual" || round.overtime) return;
  const tied = round.matchups.filter((m) => m.status === "needs_tiebreaker" && !m.winnerEntrantId);
  if (!tied.length) return;
  if (game.rules.ties === "random") {
    logAction(game, "Random draw · " + round.label);
    for (const m of tied) {
      // Derive a stable coin flip from the random match ID so concurrent reads agree.
      m.winnerEntrantId = parseInt(hashValue("draw:" + m.id)[0], 16) % 2 ? m.entrantAId : m.entrantBId;
      m.updatedAt = now.toISOString();
    }
  } else {
    // Preserve the original tied ballots. Each new matchup has a fresh ballot key.
    settleRoundAfterTieResolution(game, round.number - 1, now.toISOString());
    logAction(game, "Sudden death · " + round.label);
    round.overtime = true;
    round.status = "live";
    round.endsAt = new Date(now.getTime() + 5 * 60000).toISOString();
    round.label += " · Sudden death";
    for (const m of tied) {
      m.id = hashValue("runoff:" + m.id).slice(0, 24);
      m.tiedVotes = m.votes;
      m.votes = [];
      m.status = "live";
    }
  }
}
export function advanceBracket(bracket: BracketRecord, now = new Date()) {
  if (bracket.status === "disabled" || bracket.queued) {
    return;
  }

  const nowIso = now.toISOString();
  resolveAutomaticWinners(bracket);
  repairUnresolvedTieStates(bracket, now, nowIso);
  for(const round of bracket.rounds) automaticTie(bracket,round,now);
  for (let roundIndex = 0; roundIndex < bracket.rounds.length; roundIndex += 1) {
    const round = bracket.rounds[roundIndex];
    if (round.status !== "tiebreaker") {
      continue;
    }

    if (settleRoundAfterTieResolution(bracket, roundIndex, nowIso)) {
      round.status = "closed";
    }
  }
  resolveAutomaticWinners(bracket);
  for (let roundIndex = 1; roundIndex < bracket.rounds.length; roundIndex += 1) {
    const round = bracket.rounds[roundIndex];
    if (!roundCanStart(bracket, roundIndex)) {
      resetBlockedRound(round, nowIso);
    }
  }

  for (let roundIndex = 0; roundIndex < bracket.rounds.length; roundIndex += 1) {
    const round = bracket.rounds[roundIndex];

    if (round.status !== "live") {
      if (
        round.status === "upcoming" &&
        roundCanStart(bracket, roundIndex) &&
        new Date(round.startsAt).getTime() <= now.getTime()
      ) {
        round.status = "live";
        for (const matchup of round.matchups) {
          if (matchup.entrantAId && matchup.entrantBId && matchup.status === "pending") {
            matchup.status = "live";
          }
        }
      } else {
        continue;
      }
    }

    for (const matchup of round.matchups) {
      if (
        matchup.status === "pending" &&
        matchup.entrantAId &&
        matchup.entrantBId &&
        !matchup.winnerEntrantId
      ) {
        matchup.status = "live";
        matchup.updatedAt = nowIso;
      }
    }

    if (new Date(round.endsAt).getTime() > now.getTime()) {
      continue;
    }

    recordCloseRoster(bracket, round);
    let needsTieBreaker = false;

    for (const matchup of round.matchups) {
      if (matchup.winnerEntrantId) {
        matchup.status = "closed";
        continue;
      }

      if (matchupNeedsTieBreaker(matchup)) {
        needsTieBreaker = true;
        if (matchup.status !== "needs_tiebreaker") {
          matchup.status = "needs_tiebreaker";
          matchup.updatedAt = nowIso;
        }
        continue;
      }

      const winnerEntrantId = winnerFromVotes(matchup);
      matchup.winnerEntrantId = winnerEntrantId;
      matchup.status = "closed";

      if (winnerEntrantId) {
        setNextRoundParticipant(bracket, roundIndex, matchup.slot, winnerEntrantId);
      }
    }

    if (needsTieBreaker) {
      round.status = "tiebreaker";
      automaticTie(bracket,round,now);
      if (round.status==="tiebreaker" && settleRoundAfterTieResolution(bracket, roundIndex,nowIso)) round.status="closed";
      continue;
    }

    round.status = "closed";
    const nextRound = bracket.rounds[roundIndex + 1];
    if (nextRound) {
      if (new Date(nextRound.startsAt).getTime() <= now.getTime()) {
        nextRound.status = "live";
        for (const matchup of nextRound.matchups) {
          if (matchup.entrantAId && matchup.entrantBId && matchup.status === "pending") {
            matchup.status = "live";
          }
        }
      }
      resolveAutomaticWinners(bracket);
    } else {
      bracket.status = "completed";
    }
  }

  if (bracket.rounds.every((round) => round.status === "closed")) {
    bracket.status = "completed";
  }
}

/** Advances every eligible bracket in place; returns the public tokens that changed. */
function advanceEligibleBrackets(store: StoreShape, now: Date) {
  const changedTokens: string[] = [];

  for (const bracket of store.brackets) {
    const due = nextTransition(bracket);
    if (!due || Date.parse(due) > now.getTime()) continue;

    const before = JSON.stringify(bracket);
    advanceBracket(bracket, now);
    if (before !== JSON.stringify(bracket)) {
      changedTokens.push(bracket.publicToken);
    }
  }

  return changedTokens;
}

/** Only consider due games. Re-select under the row lock so a concurrent
 * claim or vote cannot be overwritten by the earlier read. */
export async function advanceReadyBrackets(now = new Date(), options?: { beforeLockedWrite?: () => Promise<void> }) {
  const scope = { due: now };
  const games = (await readStore(scope)).brackets;
  if (
    !games.some((game) => {
      const due = nextTransition(game);
      return due && Date.parse(due) <= now.getTime();
    })
  )
    return games;

  await options?.beforeLockedWrite?.();
  let changedTokens: string[] = [];
  // Only switching the public page needs the full store lock.
  const switching = games.some((g) => g.queued && Date.parse(g.rounds[0].startsAt) <= now.getTime());
  const saved = await updateStore(
    (store) => {
      const waiting = switching
        ? store.brackets.filter(
            (g) => g.queued && g.status === "live" && Date.parse(g.rounds[0].startsAt) <= now.getTime(),
          )
        : [];
      changedTokens = advanceEligibleBrackets({ brackets: store.brackets.filter((g) => !g.queued) }, now);
      for (const game of waiting) {
        const old = selectCurrentPublicBracket(store.brackets);
        if ((old?.status === "live" || Date.parse(game.rounds[0].endsAt) <= now.getTime()) && game.rules) {
          const dates = calendar(nextDay(officeDay(now)), game.rules, game.rounds.length);
          game.rounds.forEach((r, i) => Object.assign(r, dates[i]));
        } else {
          if (old) {
            old.isCurrentPublic = false;
            changedTokens.push(old.publicToken);
          }
          logAction(game, "Scheduled launch");
          game.queued = false;
          game.isCurrentPublic = true;
          advanceBracket(game, now);
        }
        changedTokens.push(game.publicToken);
      }
      return store;
    },
    switching ? "all" : scope,
  );

  for (const publicToken of changedTokens) publish(publicToken, { type: "advanced" });
  if (changedTokens.length) schedulePendingRoundStartPings();
  return saved.brackets;
}

export async function getOverview(includeHistory = true) {
  await advanceReadyBrackets();
  return publicOverview(includeHistory);
}

export function adminScope(admin: string): Scope {
  return { admin, hash: hashValue(admin) };
}

export async function findBracketByPublicToken(publicToken: string) {
  return (await readStore({ publicToken })).brackets.find((bracket) => bracket.publicToken === publicToken) ?? null;
}

export function selectCurrentPublicBracket(brackets: BracketRecord[]) {
  return (
    brackets.find(
      (bracket) =>
        bracketKind(bracket) === "public" &&
        bracket.isCurrentPublic &&
        bracket.status !== "disabled",
    ) ?? null
  );
}

export async function findCurrentPublicBracket() {
  return selectCurrentPublicBracket((await readStore("current")).brackets);
}

export async function findBracketByAdminToken(adminToken: string) {
  return (await readStore(adminScope(adminToken))).brackets.find((bracket) => matchesAdminKey(bracket, adminToken)) ?? null;
}

/**
 * Re-binds a browser whose main cookie drifted, using its remembered claim,
 * and logs the move. Only the browser holding the name's CURRENT claim id can
 * do this (see voter.ts), so an admin release cannot be undone from an old
 * browser, whatever cookies it clears.
 */
function migrateVoterBindingWithAudit(
  bracket: BracketRecord,
  browserToken: string,
  remembered: string | null,
  client: VoterClientInfo | null,
) {
  const alreadyBound = rosterMemberIdForBrowser(bracket, browserToken);
  if (alreadyBound) {
    return alreadyBound;
  }

  const rememberedId = parseRememberedClaim(remembered)?.rosterMemberId ?? null;
  const previousToken = rememberedId ? browserTokenForRosterMember(bracket, rememberedId) : null;
  const migrated = tryMigrateVoterBinding(bracket, browserToken, remembered);
  if (migrated) {
    recordVoterEvent(bracket, {
      type: "reclaim",
      rosterMemberId: migrated,
      client,
      previousBrowserId: previousToken ? browserIdForToken(previousToken) : null,
    });
  }

  return migrated;
}

export async function ensureVoterBinding(params: {
  publicToken: string;
  browserToken: string;
  remembered?: string | null;
  client?: VoterClientInfo | null;
}) {
  let resolvedRosterMemberId: string | null = null;

  await updateStore((store) => {
    const bracket = store.brackets.find((entry) => entry.publicToken === params.publicToken);
    if (!bracket) {
      return store;
    }

    resolvedRosterMemberId = migrateVoterBindingWithAudit(
      bracket,
      params.browserToken,
      params.remembered ?? null,
      params.client ?? null,
    );
    return store;
  }, { publicToken: params.publicToken });

  return resolvedRosterMemberId;
}

/**
 * Hands a bound browser the current claim for its name, minting one when the
 * name has none (or only a release marker). Lets browsers holding old
 * member-only cookies move onto claim cookies without re-picking.
 */
export async function ensureClaimForBoundBrowser(params: { publicToken: string; browserToken: string }) {
  let result: { rosterMemberId: string; claimId: string } | null = null;

  await updateStore((store) => {
    const bracket = store.brackets.find((entry) => entry.publicToken === params.publicToken);
    const bound = bracket ? rosterMemberIdForBrowser(bracket, params.browserToken) : null;
    if (!bracket || !bound) {
      return store;
    }

    const existing = bracket.memberClaims?.[bound];
    const claimId = existing && !isReleasedClaim(existing) ? existing : mintMemberClaim(bracket, bound);
    result = { rosterMemberId: bound, claimId };
    return store;
  }, { publicToken: params.publicToken });

  return result as { rosterMemberId: string; claimId: string } | null;
}

/**
 * Binds a browser to a roster name and returns the claim id the caller must
 * store in the remembered-claim cookie. A name already registered on another
 * browser is NOT handed over; the only exception is the browser holding the
 * name's current claim (cookie drift). A browser holding a stale claim for the
 * name (the admin freed it, or a newer device took it) is refused even when
 * nobody holds the name. Blocked attempts are logged for Vote Watch.
 */
export async function claimVoterIdentity(params: {
  publicToken: string;
  browserToken: string;
  rosterMemberName: string;
  remembered?: string | null;
  client?: VoterClientInfo | null;
}) {
  let resolvedRosterMemberId: string | null = null;
  let resolvedClaimId: string | null = null;
  let claimError: string | null = null;

  const updatedStore = await updateStore((store) => {
    const bracket = store.brackets.find((entry) => entry.publicToken === params.publicToken);
    if (!bracket) {
      claimError = "Bracket not found.";
      return store;
    }

    if (bracket.status === "disabled") {
      claimError = "This bracket is no longer available.";
      return store;
    }

    const member = findRosterMemberByName(bracket, params.rosterMemberName);
    if (!member) {
      claimError = "Roster member not found.";
      return store;
    }

    const client = params.client ?? null;
    const currentForBrowser = rosterMemberIdForBrowser(bracket, params.browserToken);
    if (currentForBrowser === member.id) {
      const existingClaim = bracket.memberClaims?.[member.id];
      resolvedClaimId =
        existingClaim && !isReleasedClaim(existingClaim)
          ? existingClaim
          : mintMemberClaim(bracket, member.id);
      resolvedRosterMemberId = member.id;
      return store;
    }

    // A browser that remembers picking another name in this bracket counts as
    // that person even if its main cookie was cleared.
    const rememberedId = rememberedRosterMemberId(bracket, params.remembered);
    const identityForBrowser = currentForBrowser ?? rememberedId;
    if (identityForBrowser && identityForBrowser !== member.id) {
      const currentName =
        bracket.rosterMembers.find((entry) => entry.id === identityForBrowser)?.name ?? "someone else";
      recordVoterEvent(bracket, { type: "switch_blocked", rosterMemberId: member.id, client, note: currentName });
      claimError = `This browser is already registered as ${currentName}.`;
      return store;
    }

    const holderToken = browserTokenForRosterMember(bracket, member.id);
    const isOwnDriftedName = rememberedId === member.id && isRememberedClaimCurrent(bracket, params.remembered);
    // Freed by the admin: this browser's registration was revoked. (A claim
    // that was merely superseded by a newer device is not blocked here once
    // nobody holds the name, e.g. after a full reset.)
    if (
      rememberedId === member.id &&
      !isOwnDriftedName &&
      !holderToken &&
      isReleasedClaim(bracket.memberClaims?.[member.id])
    ) {
      recordVoterEvent(bracket, {
        type: "claim_blocked",
        rosterMemberId: member.id,
        client,
        note: "Old registration on this browser",
      });
      claimError = `${member.name} was freed from this browser by the organiser. Ask them if you need it back here.`;
      return store;
    }

    if (holderToken && !isOwnDriftedName) {
      recordVoterEvent(bracket, { type: "claim_blocked", rosterMemberId: member.id, client });
      claimError = `${member.name} is already registered on another device. If that's you, ask the organiser to free up your name.`;
      return store;
    }

    const result = bindBrowserToRosterMember(bracket, params.browserToken, member.id, { rebind: true });
    if (!result.ok) {
      claimError = result.error;
      return store;
    }

    recordVoterEvent(bracket, {
      type: holderToken ? "reclaim" : "claim",
      rosterMemberId: member.id,
      client,
      ...(holderToken ? { previousBrowserId: browserIdForToken(holderToken) } : {}),
    });
    resolvedClaimId = mintMemberClaim(bracket, member.id);
    resolvedRosterMemberId = member.id;
    return store;
  }, { publicToken: params.publicToken });

  if (claimError) {
    throw new Error(claimError);
  }

  const updated =
    updatedStore.brackets.find((bracket) => bracket.publicToken === params.publicToken) ?? null;
  if (!updated || !resolvedRosterMemberId || !resolvedClaimId) {
    throw new Error("Could not register your name.");
  }

  return {
    bracket: updated,
    rosterMemberId: resolvedRosterMemberId as string,
    claimId: resolvedClaimId as string,
  };
}

// Opaque to clients. Restarting, advancing or changing either choice invalidates the ballot.
export function ballotKey(round: RoundRecord, matchup: MatchupRecord) {
  return hashValue(JSON.stringify([round.id, matchup.id, matchup.entrantAId, matchup.entrantBId])).slice(0, 32);
}

export class StaleBallotError extends Error {
  constructor() {
    super("This matchup has changed. Refresh the page and choose again.");
  }
}

export async function castVote(params: {
  ballot: string;
  publicToken: string;
  browserToken: string;
  matchupSlot: number;
  side: "A" | "B";
  remembered?: string | null;
  client?: VoterClientInfo | null;
}) {
  let updatedBracketId: string | null = null;

  const updatedStore = await updateStore((store) => {
    const bracket = store.brackets.find((entry) => entry.publicToken === params.publicToken);
    if (!bracket) {
      throw new Error("Bracket not found.");
    }

    if (bracket.status === "disabled") {
      throw new Error("This bracket is no longer available.");
    }

    migrateVoterBindingWithAudit(
      bracket,
      params.browserToken,
      params.remembered ?? null,
      params.client ?? null,
    );

    const rosterMemberId = rosterMemberIdForBrowser(bracket, params.browserToken);
    if (!rosterMemberId) {
      throw new Error("Choose your name before voting.");
    }

    if (bracket.rosterMembers.find((member) => member.id === rosterMemberId)?.away) {
      throw new Error(AWAY_VOTE_MESSAGE);
    }

    advanceBracket(bracket, new Date());
    const liveRound = bracket.rounds.find((round) => round.status === "live");
    if (!liveRound) {
      throw new Error("There is no live round right now.");
    }

    const matchup = liveRound.matchups.find((entry) => entry.slot === params.matchupSlot);
    if (!matchup || matchup.status !== "live") {
      throw new Error("This matchup is not open for voting.");
    }

    if (params.ballot !== ballotKey(liveRound, matchup)) throw new StaleBallotError();

    const entrantId = params.side === "A" ? matchup.entrantAId : matchup.entrantBId;
    if (!entrantId) {
      throw new Error("Invalid entrant.");
    }

    const rosterAliases = buildRosterAliasMap(bracket);
    const equivalentRosterIds = rosterAliases.get(rosterMemberId) ?? new Set([rosterMemberId]);
    const existingVote = matchup.votes.find((vote) => equivalentRosterIds.has(vote.rosterMemberId));
    if (existingVote) {
      throw new Error("This person already voted in this matchup.");
    }

    matchup.votes.push({
      id: nanoid(),
      rosterMemberId,
      entrantId,
      createdAt: new Date().toISOString(),
      ...(params.client ? { client: params.client } : {}),
    });
    matchup.updatedAt = new Date().toISOString();
    if (liveRound.overtime && matchup.tiedVotes) {
      matchup.status = "closed";
      matchup.winnerEntrantId = entrantId;
      setNextRoundParticipant(bracket, liveRound.number - 1, matchup.slot, entrantId);
      if (roundIsResolved(liveRound)) {
        liveRound.endsAt = matchup.updatedAt;
        advanceBracket(bracket);
      }
    }
    updatedBracketId = bracket.id;

    return store;
  }, { publicToken: params.publicToken });

  const updated = updatedStore.brackets.find((bracket) => bracket.id === updatedBracketId) ?? null;
  if (!updated) {
    throw new Error("Vote failed.");
  }

  publish(updated.publicToken, { type: "vote" });
  schedulePendingRoundStartPings();
  return updated;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * For brackets created before scheduleKind was recorded. The create form is
 * the only way brackets have been made in practice, and it always sends a
 * daily window, so a round shorter than a day is read as daily unless the
 * spacing to round two says otherwise. A single short round cannot be told
 * apart from a back-to-back one, and daily is the right answer for every
 * form-made bracket. New brackets record their kind, so none of this applies.
 */
function inferScheduleKind(bracket: BracketRecord): "daily" | "back-to-back" {
  const [first, second] = bracket.rounds;
  if (!first) {
    return "back-to-back";
  }

  const windowLength = Date.parse(first.endsAt) - Date.parse(first.startsAt);
  if (windowLength >= DAY_MS) {
    return "back-to-back";
  }

  return !second || Date.parse(second.startsAt) - Date.parse(first.startsAt) === DAY_MS ? "daily" : "back-to-back";
}

/**
 * Sends a bracket back to round one with every vote cleared. The new
 * schedule never starts in the past (replaying the original, already-ended
 * dates would close every round on the next advance), and it never pulls a
 * not-yet-started tournament earlier than it was scheduled:
 * - Daily-window brackets (what the create form makes: e.g. 6 AM to 8 PM,
 *   one round per day) keep the same time-of-day window, moved forward by
 *   whole days to the first window that ends after now.
 * - Back-to-back brackets start round one now (or at their original start
 *   if that is still in the future), keeping each round's length.
 * Shut-down brackets are refused: restarting must not quietly revive them.
 * Finished public ones are too: a restart would wipe the champion from
 * history. Finished test brackets can be rerun; they are never in history.
 */
export function restartBracket(bracket: BracketRecord, now = new Date()) {
  if (bracket.status === "disabled") {
    throw new Error("This tournament has been shut down, so it can't be restarted.");
  }

  if (bracket.status === "completed" && bracketKind(bracket) === "public") {
    throw new Error(
      "This tournament has finished, so restarting it would erase its champion. Use Reuse on the Tournaments page to run it again.",
    );
  }

  const nowMs = now.getTime();
  const first = bracket.rounds[0];
  const originalStart = first ? Date.parse(first.startsAt) : nowMs;
  const originalEnd = first ? Date.parse(first.endsAt) : originalStart + bracket.roundDurationHours * 60 * 60 * 1000;
  const isDailyWindow = (bracket.scheduleKind ?? inferScheduleKind(bracket)) === "daily";

  bracket.status = "live";
  bracket.voterBindings = {};
  delete bracket.predictions;
  clearReleasedClaims(bracket);
  recordVoterEvent(bracket, { type: "reset_all", rosterMemberId: null, client: null, note: "Bracket restarted" });

  if (isDailyWindow) {
    if (bracket.rules) {
      let day = officeDay(first.startsAt);
      if (day < officeDay(now)) day = officeDay(now);
      let [window] = calendar(day, bracket.rules, 1);
      if (Date.parse(window.endsAt) <= nowMs) [window] = calendar(nextDay(day), bracket.rules, 1);
      bracket.rounds = buildRoundsForBracket(
        bracket,
        window.startsAt,
        bracket.roundDurationHours,
        window.endsAt,
        nowMs,
      );
      return;
    }
    // First window that ends strictly after now: at exactly 8 PM today's
    // window has already closed, so tomorrow's is used.
    const daysForward = nowMs < originalEnd ? 0 : Math.floor((nowMs - originalEnd) / DAY_MS) + 1;
    bracket.rounds = buildRoundsForBracket(
      bracket,
      new Date(originalStart + daysForward * DAY_MS).toISOString(),
      bracket.roundDurationHours,
      new Date(originalEnd + daysForward * DAY_MS).toISOString(),
      nowMs,
    );
    return;
  }

  bracket.rounds = buildRoundsForBracket(
    bracket,
    new Date(Math.max(originalStart, nowMs)).toISOString(),
    bracket.roundDurationHours,
    undefined,
    nowMs,
  );
}

/**
 * Restart and shut down are the two admin actions that throw data away. Each
 * keeps a copy of the tournament as it was, so the most recent one can be
 * undone. Take the copy before the action and keep it only if the action
 * went through: `recordUndo(bracket, action, copyForUndo(bracket))`.
 */
export function copyForUndo(bracket: BracketRecord) {
  return JSON.stringify({ ...bracket, undo: undefined });
}

export function recordUndo(bracket: BracketRecord, action: BracketUndoAction, copy: string, now = new Date()) {
  bracket.undo = { action, at: now.toISOString(), bracket: copy };
}

/**
 * Puts a tournament back the way it was before its last restart or shut
 * down. Votes and name picks made since then are lost. If another
 * tournament has taken /voting in the meantime, the restored one stays off
 * /voting rather than bumping it.
 */
export function undoLastAction(store: StoreShape, bracket: BracketRecord) {
  if (!bracket.undo) {
    throw new Error("There is nothing to undo on this tournament.");
  }

  if (bracket.status === "completed" && bracketKind(bracket) === "public") {
    // Same rule as restartBracket: restoring the older copy would erase the
    // champion this run produced.
    throw new Error("This tournament has finished since then, so undoing would erase its champion.");
  }

  const { action } = bracket.undo;
  const restored = JSON.parse(bracket.undo.bracket) as BracketRecord;
  if (restored.id !== bracket.id) {
    throw new Error("The saved copy belongs to a different tournament.");
  }

  const keptOffVoting =
    restored.isCurrentPublic && store.brackets.some((other) => other.id !== bracket.id && other.isCurrentPublic);
  if (keptOffVoting) {
    restored.isCurrentPublic = false;
  }

  for (const key of Object.keys(bracket)) {
    delete (bracket as unknown as Record<string, unknown>)[key];
  }
  Object.assign(bracket, restored);
  recordVoterEvent(bracket, {
    type: "undo",
    rosterMemberId: null,
    client: null,
    note: action === "restart" ? "Restart undone" : "Shut down undone",
  });

  return { action, keptOffVoting };
}

export const AWAY_VOTE_MESSAGE =
  "Voting is switched off for you right now because you're marked as away. Ask the organiser to switch it back on.";

/**
 * Turnout counts everyone who can vote, plus anyone marked away who already
 * finished voting this round (their votes count, so they do too).
 */
function countEligibleVoters(bracket: BracketRecord, statuses: BracketSnapshotRosterStatus[]) {
  if (!statuses.length) {
    return bracket.rosterMembers.filter((member) => !member.away).length;
  }

  return statuses.filter((status) => !status.away || status.hasVoted).length;
}

/**
 * Switches voting off ("away", e.g. not at work) or back on for the given
 * players, or for everyone. Votes already cast are kept. Returns how many
 * players actually changed.
 */
export function setRosterAvailability(
  bracket: BracketRecord,
  target: { rosterMemberIds: string[] } | "everyone",
  away: boolean,
  now = new Date(),
) {
  // Refuse a bad request before changing anything: the route saves whatever
  // this function has done so far, even when it throws.
  const ids =
    target === "everyone" ? bracket.rosterMembers.map((member) => member.id) : target.rosterMemberIds;
  const members = ids.map((id) => {
    const member = bracket.rosterMembers.find((entry) => entry.id === id);
    if (!member) {
      throw new Error("Roster member not found.");
    }
    return member;
  });

  // Close any round whose time is already up before touching who is away.
  // Rounds are otherwise closed by the next scheduler tick, and the roster
  // kept for a finished round is taken at that moment: a switch flipped in
  // between would be written into a round it came too late for.
  advanceBracket(bracket, now);

  let changed = 0;
  for (const member of members) {
    if (Boolean(member.away) === away) {
      continue;
    }

    if (away) {
      member.away = true;
    } else {
      delete member.away;
    }
    changed += 1;
    recordVoterEvent(bracket, {
      type: away ? "away" : "back",
      rosterMemberId: member.id,
      client: null,
      note: away ? "Admin switched voting off (away)" : "Admin switched voting back on",
    });
  }

  return changed;
}

export function clearVoterBindings(bracket: BracketRecord) {
  bracket.voterBindings = {};
  clearReleasedClaims(bracket);
  recordVoterEvent(bracket, {
    type: "reset_all",
    rosterMemberId: null,
    client: null,
    note: "Admin reset all name registrations",
  });
}

/**
 * Frees one roster name so its owner can pick it again on a new device. The
 * stored claim id is replaced, so no browser that ever held the name can
 * recover it from its remembered cookie; only a fresh pick can.
 */
export function releaseVoterBinding(bracket: BracketRecord, rosterMemberId: string) {
  if (!bracket.rosterMembers.some((member) => member.id === rosterMemberId)) {
    throw new Error("Roster member not found.");
  }

  const previousToken = browserTokenForRosterMember(bracket, rosterMemberId);
  const alreadyReleased = isReleasedClaim(bracket.memberClaims?.[rosterMemberId]);
  if (!previousToken && alreadyReleased) {
    return false;
  }

  releaseRosterMemberBinding(bracket, rosterMemberId);
  bracket.memberClaims ??= {};
  bracket.memberClaims[rosterMemberId] = releasedClaimMarker();
  recordVoterEvent(bracket, {
    type: "release",
    rosterMemberId,
    client: null,
    previousBrowserId: previousToken ? browserIdForToken(previousToken) : null,
    note: "Admin freed this name",
  });
  return Boolean(previousToken);
}

function normalizeAddedRosterName(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

export async function addRosterMembers(params: { adminToken: string; names: string[] }) {
  const names = params.names.map((name) => normalizeAddedRosterName(name)).filter(Boolean);
  if (!names.length) {
    throw new Error("Add at least one roster member name.");
  }

  let updatedBracketId: string | null = null;

  const updatedStore = await updateStore((store) => {
    const bracket = store.brackets.find((entry) => matchesAdminKey(entry, params.adminToken));
    if (!bracket) {
      throw new Error("Bracket not found.");
    }

    // Close any round whose time is already up first, so a player added now
    // is not counted in (and blamed for) a round that had already ended.
    advanceBracket(bracket, new Date());

    if (bracket.status !== "live") {
      throw new Error("Roster members can only be added while the tournament is live.");
    }

    const existingNames = new Set(bracket.rosterMembers.map((member) => normalizeRosterName(member.name)));
    const batchNames = new Set<string>();

    for (const name of names) {
      const normalizedName = normalizeRosterName(name);
      if (existingNames.has(normalizedName)) {
        throw new Error(`${name} is already on the roster.`);
      }
      if (batchNames.has(normalizedName)) {
        throw new Error(`Duplicate name in request: ${name}.`);
      }
      batchNames.add(normalizedName);
    }

    for (const name of names) {
      bracket.rosterMembers.push({
        id: nanoid(),
        name,
      });
    }

    bracket.totalPlayers = bracket.rosterMembers.length;
    logAction(bracket,"Added "+names.length+" to the roster");
    updatedBracketId = bracket.id;
    return store;
  }, adminScope(params.adminToken));

  const updated = updatedStore.brackets.find((bracket) => bracket.id === updatedBracketId) ?? null;
  if (!updated) {
    throw new Error("Bracket not found.");
  }

  publish(updated.publicToken, { type: "roster-updated" });
  // The advance above may have opened the next round.
  schedulePendingRoundStartPings();
  return updated;
}

export function disableBracket(bracket: BracketRecord) {
  bracket.status = "disabled";
  delete bracket.queued;
  bracket.isCurrentPublic = false;
  for (const round of bracket.rounds) {
    if (round.status === "live" || round.status === "upcoming") {
      round.status = "closed";
    }

    for (const matchup of round.matchups) {
      if (matchup.status === "live" || matchup.status === "pending") {
        matchup.status = "closed";
      }
    }
  }
}

export async function markBracketAsCurrentPublic(adminToken: string) {
  let updatedBracketId: string | null = null;

  const updatedStore = await updateStore((store) => {
    const target = store.brackets.find((entry) => matchesAdminKey(entry, adminToken));
    if (!target) {
      throw new Error("Bracket not found.");
    }

    if (target.status === "disabled") {
      throw new Error("Disabled brackets cannot be marked current.");
    }

    if (bracketKind(target) === "test") {
      throw new Error("Test brackets cannot be marked current public.");
    }

    for (const bracket of store.brackets) {
      bracket.isCurrentPublic = bracket.id === target.id;
      if(bracket.isCurrentPublic) delete bracket.queued;
    }
    logAction(target,"Published on the voting page");
    updatedBracketId = target.id;

    return store;
  });

  const updated = updatedStore.brackets.find((bracket) => bracket.id === updatedBracketId) ?? null;
  if (!updated) {
    throw new Error("Bracket not found.");
  }

  publish(updated.publicToken, { type: "current-public" });
  schedulePendingRoundStartPings();
  return updated;
}

export async function clearMatchupVote(params: {
  adminToken: string;
  matchupId: string;
  rosterMemberId: string;
}) {
  let updatedBracketId: string | null = null;

  const updatedStore = await updateStore((store) => {
    const bracket = store.brackets.find((entry) => matchesAdminKey(entry, params.adminToken));
    if (!bracket) {
      throw new Error("Bracket not found.");
    }

    let targetMatchup: MatchupRecord | null = null;
    for (const round of bracket.rounds) {
      const matchup = round.matchups.find((entry) => entry.id === params.matchupId);
      if (matchup) {
        targetMatchup = matchup;
        break;
      }
    }

    if (!targetMatchup) {
      throw new Error("Matchup not found.");
    }

    // Only while voting is open. A decided matchup's winner has already moved
    // on to the next round, so removing a vote afterwards would leave the
    // stored votes disagreeing with the result.
    if (targetMatchup.status !== "live") {
      throw new Error("This matchup is already decided, so its votes can't be changed.");
    }

    const nextVotes = targetMatchup.votes.filter((vote) => vote.rosterMemberId !== params.rosterMemberId);
    if (nextVotes.length === targetMatchup.votes.length) {
      throw new Error("Vote not found for that person in this matchup.");
    }

    targetMatchup.votes = nextVotes;
    targetMatchup.updatedAt = new Date().toISOString();
    logAction(bracket,"Cleared a vote in matchup "+targetMatchup.slot);
    updatedBracketId = bracket.id;

    return store;
  }, adminScope(params.adminToken));

  const updated = updatedStore.brackets.find((bracket) => bracket.id === updatedBracketId) ?? null;
  if (!updated) {
    throw new Error("Bracket not found.");
  }

  publish(updated.publicToken, { type: "vote-reset" });
  return updated;
}

export async function resolveTieBreaker(params: {
  adminToken: string;
  matchupId: string;
  winnerEntrantId: string;
}) {
  let updatedBracketId: string | null = null;

  const updatedStore = await updateStore((store) => {
    const bracket = store.brackets.find((entry) => matchesAdminKey(entry, params.adminToken));
    if (!bracket) {
      throw new Error("Bracket not found.");
    }

    let targetRound: RoundRecord | null = null;
    let targetRoundIndex = -1;
    let targetMatchup: MatchupRecord | null = null;

    for (const [roundIndex, round] of bracket.rounds.entries()) {
      const matchup = round.matchups.find((entry) => entry.id === params.matchupId);
      if (matchup) {
        targetRound = round;
        targetRoundIndex = roundIndex;
        targetMatchup = matchup;
        break;
      }
    }

    if (!targetRound || !targetMatchup) {
      throw new Error("Matchup not found.");
    }

    const matchupStillTied = matchupNeedsTieBreaker(targetMatchup);
    const unresolvedTie = !targetMatchup.winnerEntrantId && matchupStillTied;
    if (unresolvedTie) {
      targetRound.status = "tiebreaker";
      targetMatchup.status = "needs_tiebreaker";
    }

    if (targetMatchup.winnerEntrantId) {
      updatedBracketId = bracket.id;
      return store;
    }

    const canResolveTieBreaker =
      matchupStillTied ||
      targetMatchup.status === "needs_tiebreaker" ||
      targetRound.status === "tiebreaker";
    if (!canResolveTieBreaker) {
      throw new Error("This matchup does not need a tie breaker.");
    }

    if (![targetMatchup.entrantAId, targetMatchup.entrantBId].includes(params.winnerEntrantId)) {
      throw new Error("Tie-breaker winner must be one of the matchup contenders.");
    }

    const nowIso = new Date().toISOString();
    targetMatchup.winnerEntrantId = params.winnerEntrantId;
    targetMatchup.status = "closed";
    targetMatchup.updatedAt = nowIso;
    logAction(bracket,"Resolved a tie in "+targetRound.label);
    setNextRoundParticipant(bracket, targetRoundIndex, targetMatchup.slot, params.winnerEntrantId);

    const roundResolved = settleRoundAfterTieResolution(bracket, targetRoundIndex, nowIso);
    if (roundResolved) {
      targetRound.status = "closed";
      resolveAutomaticWinners(bracket);
      advanceBracket(bracket, new Date());
    } else {
      targetRound.status = "tiebreaker";
    }

    updatedBracketId = bracket.id;
    return store;
  }, adminScope(params.adminToken));

  const updated = updatedStore.brackets.find((bracket) => bracket.id === updatedBracketId) ?? null;
  if (!updated) {
    throw new Error("Bracket not found.");
  }

  publish(updated.publicToken, { type: "tie-breaker" });
  schedulePendingRoundStartPings();
  return updated;
}

export function buildSnapshot(
  bracket: BracketRecord,
  options?: {
    rosterMemberId?: string;
    includeAdminUrl?: boolean;
    adminToken?: string;

  },
): BracketSnapshot {
  if (bracket.status !== "disabled") {
    advanceBracket(bracket, new Date());
  }
  const kind = bracketKind(bracket);
  const entrants = entrantMap(bracket);
  const rosterMap = new Map(bracket.rosterMembers.map((member) => [member.id, member]));
  const rosterAliases = buildRosterAliasMap(bracket);
  const currentRoundRecord =
    bracket.rounds.find((round) => round.status === "live") ??
    bracket.rounds.find((round) => round.status === "tiebreaker") ??
    bracket.rounds.find((round) => round.status === "upcoming") ??
    null;
  const currentRoundVotingMatchups =
    currentRoundRecord?.matchups.filter((matchup) => matchup.entrantAId && matchup.entrantBId) ?? [];
  const currentRoundRosterStatuses: BracketSnapshotRosterStatus[] = currentRoundRecord
    ? bracket.rosterMembers.map((member) => {
        const equivalentRosterIds = rosterAliases.get(member.id) ?? new Set([member.id]);
        const hasVoted =
          currentRoundVotingMatchups.length > 0 &&
          currentRoundVotingMatchups.every((matchup) =>
            (matchup.tiedVotes??matchup.votes).some((vote) => equivalentRosterIds.has(vote.rosterMemberId)),
          );

        return {
          rosterMemberId: member.id,
          name: member.name,
          hasVoted,
          away: Boolean(member.away),
        };
      })
    : [];

  const rounds = bracket.rounds.map((round) => ({
    id: round.id,
    overtime:round.overtime,
    number: round.number,
    label: round.label,
    startsAt: round.startsAt,
    endsAt: round.endsAt,
    status: round.status,
    matchups: round.matchups.map((matchup) => {
      const counts = voteCounts(matchup);
      const votesA = matchup.entrantAId ? counts[matchup.entrantAId] ?? 0 : 0;
      const votesB = matchup.entrantBId ? counts[matchup.entrantBId] ?? 0 : 0;
      const voted = options?.rosterMemberId
        ? matchup.votes.find((vote) => vote.rosterMemberId === options.rosterMemberId)
        : null;

      return {
        id: matchup.id,
        slot: matchup.slot,
        status: matchup.status,
        entrantA: matchup.entrantAId ? entrants.get(matchup.entrantAId) ?? null : null,
        entrantB: matchup.entrantBId ? entrants.get(matchup.entrantBId) ?? null : null,
        winnerEntrantId: matchup.winnerEntrantId,
        votesA,
        votesB,
        totalVotes: votesA + votesB,
        voteState: {
          canVote: round.status === "live" && matchup.status === "live" && !voted,
          votedEntrantId: voted?.entrantId ?? null,
        },
        adminVotes: options?.includeAdminUrl
          ? [...(matchup.tiedVotes??[]), ...matchup.votes].map<AdminVoteEntry>((vote) => ({
              rosterMemberId: vote.rosterMemberId,
              rosterMemberName: rosterMap.get(vote.rosterMemberId)?.name ?? "Unknown voter",
              entrantId: vote.entrantId,
              entrantName: entrants.get(vote.entrantId)?.name ?? "Unknown entrant",
              createdAt: vote.createdAt,
            }))
          : undefined,
      };
    }),
  }));

  const totalVotes = rounds.reduce(
    (sum, round) => sum + round.matchups.reduce((roundSum, matchup) => roundSum + matchup.totalVotes, 0),
    0,
  );
  const currentRoundUniqueVoters = currentRoundRosterStatuses.filter((member) => member.hasVoted).length;

  return {
    id: bracket.id,
    kind: bracketKind(bracket),
    title: bracket.title,
    slug: bracket.slug,
    status: bracket.status,
    isCurrentPublic: bracket.isCurrentPublic,
    publicToken: bracket.publicToken,
    publicUrl:
      kind === "test" && options?.adminToken
        ? `/test?adminToken=${encodeURIComponent(options.adminToken)}`
        : "/voting",
    adminUrl:
      options?.includeAdminUrl ? adminWorkspacePath(bracket.id) : undefined,
    seedingMode: bracket.seedingMode,
    createdAt: bracket.createdAt,
    publishedAt: bracket.publishedAt,
    totalPlayers: bracket.totalPlayers ?? bracket.entrants.length,
    eligiblePlayers: countEligibleVoters(bracket, currentRoundRosterStatuses),
    roundDurationHours: bracket.roundDurationHours,
    entrants: bracket.entrants,
    rosterMembers: bracket.rosterMembers,
    rounds,
    currentRoundId: currentRoundRecord?.id ?? null,
    currentRoundUniqueVoters,
    totalVotes,
    selectedRosterMemberId: options?.rosterMemberId ?? null,
    currentRoundRosterStatuses,

    voteWatch: options?.includeAdminUrl ? buildVoteWatch(bracket) : undefined,
    missedVotes: options?.includeAdminUrl ? buildMissedVotes(bracket, rosterAliases) : undefined,
  };
}

export function gameRun(game: BracketRecord) {
  return hashValue("run:" + game.id + ":" + game.rounds[0]?.id).slice(0, 20);
}

export function canPredict(game: BracketRecord, memberId: string, now = Date.now()) {
  const first = game.rounds[0];
  if (!first || game.status !== "live" || game.predictions?.[memberId] || first.overtime ||
      (first.status !== "upcoming" && first.status !== "live") || now >= Date.parse(first.endsAt)) {
    return false;
  }
  const aliases = buildRosterAliasMap(game).get(memberId) ?? new Set([memberId]);
  return !first.matchups.some((match) => match.votes.some((vote) => aliases.has(vote.rosterMemberId)));
}

export function buildPublicSnapshot(
  bracket: BracketRecord,
  options?: {
    rosterMemberId?: string | null;
  },
): PublicBracketSnapshot {
  if (bracket.status !== "disabled") {
    advanceBracket(bracket, new Date());
  }

  const entrants = entrantMap(bracket);
  const rosterMemberId = options?.rosterMemberId ?? null;
  const rosterMemberName = rosterMemberId
    ? (bracket.rosterMembers.find((member) => member.id === rosterMemberId)?.name ?? null)
    : null;
  const claimedRosterMemberIds = new Set(Object.values(bracket.voterBindings ?? {}));
  const rosterAliases = buildRosterAliasMap(bracket);
  const equivalentRosterIds = rosterMemberId ? (rosterAliases.get(rosterMemberId) ?? new Set([rosterMemberId])) : null;
  const viewerAway = Boolean(
    rosterMemberId && bracket.rosterMembers.find((member) => member.id === rosterMemberId)?.away,
  );

  const currentRoundRecord =
    bracket.rounds.find((round) => round.status === "live") ??
    bracket.rounds.find((round) => round.status === "tiebreaker") ??
    bracket.rounds.find((round) => round.status === "upcoming") ??
    null;
  const currentRoundVotingMatchups =
    currentRoundRecord?.matchups.filter((matchup) => matchup.entrantAId && matchup.entrantBId) ?? [];
  let awayNotVoted = 0;
  const currentRoundRosterStatuses: PublicBracketSnapshotRosterStatus[] = currentRoundRecord
    ? bracket.rosterMembers.map((member) => {
        const memberEquivalentIds = rosterAliases.get(member.id) ?? new Set([member.id]);
        const hasVoted =
          currentRoundVotingMatchups.length > 0 &&
          currentRoundVotingMatchups.every((matchup) =>
            (matchup.tiedVotes ?? matchup.votes).some((vote) => memberEquivalentIds.has(vote.rosterMemberId)),
          );

        if (member.away && !hasVoted) {
          awayNotVoted += 1;
        }

        return {
          name: member.name,
          hasVoted,
        };
      })
    : [];

  const rounds = bracket.rounds.map((round) => ({
    overtime: round.overtime,
    number: round.number,
    label: round.label,
    startsAt: round.startsAt,
    endsAt: round.endsAt,
    status: round.status,
    matchups: round.matchups.map((matchup) => {
      const counts = voteCounts(matchup);
      const votesA = matchup.entrantAId ? (counts[matchup.entrantAId] ?? 0) : 0;
      const votesB = matchup.entrantBId ? (counts[matchup.entrantBId] ?? 0) : 0;
      const voted = equivalentRosterIds
        ? (matchup.votes.find((vote) => equivalentRosterIds.has(vote.rosterMemberId)) ??
          (matchup.status === "closed"
            ? matchup.tiedVotes?.find((v) => equivalentRosterIds.has(v.rosterMemberId))
            : null))
        : null;
      let votedSide: "A" | "B" | null = null;
      if (voted?.entrantId === matchup.entrantAId) {
        votedSide = "A";
      } else if (voted?.entrantId === matchup.entrantBId) {
        votedSide = "B";
      }

      const entrantA = matchup.entrantAId ? (entrants.get(matchup.entrantAId) ?? null) : null;
      const entrantB = matchup.entrantBId ? (entrants.get(matchup.entrantBId) ?? null) : null;
      const winnerEntrant = matchup.winnerEntrantId ? (entrants.get(matchup.winnerEntrantId) ?? null) : null;
      // The page used to hide the split with CSS only, so anyone could read it
      // in the browser's developer tools before voting. Withhold it here.
      const countsHidden = matchup.status === "live" && !voted;

      return {
        slot: matchup.slot,
        ballot: matchup.status === "live" ? ballotKey(round, matchup) : null,
        status: matchup.status,
        entrantA: entrantA ? { name: entrantA.name, seed: entrantA.seed, imageUrl: entrantA.imageUrl } : null,
        entrantB: entrantB ? { name: entrantB.name, seed: entrantB.seed, imageUrl: entrantB.imageUrl } : null,
        winnerName: winnerEntrant?.name ?? null,
        votesA: countsHidden ? 0 : votesA,
        votesB: countsHidden ? 0 : votesB,
        totalVotes: votesA + votesB,
        countsHidden,
        voteState: {
          canVote: round.status === "live" && matchup.status === "live" && !voted && !viewerAway,
          votedSide,
        },
      };
    }),
  }));

  const totalVotes = rounds.reduce(
    (sum, round) => sum + round.matchups.reduce((roundSum, matchup) => roundSum + matchup.totalVotes, 0),
    0,
  );
  const currentRoundUniqueVoters = currentRoundRosterStatuses.filter((member) => member.hasVoted).length;

  return {
    id: bracket.id,
    kind: bracketKind(bracket),
    title: bracket.title,
    slug: bracket.slug,
    status: bracket.status,
    isCurrentPublic: bracket.isCurrentPublic,
    publicUrl: "/voting",
    seedingMode: bracket.seedingMode,
    createdAt: bracket.createdAt,
    publishedAt: bracket.publishedAt,
    totalPlayers: bracket.totalPlayers ?? bracket.entrants.length,
    eligiblePlayers: currentRoundRecord
      ? bracket.rosterMembers.length - awayNotVoted
      : bracket.rosterMembers.filter((member) => !member.away).length,
    roundDurationHours: bracket.roundDurationHours,
    entrants: bracket.entrants.map((entrant) => ({
      name: entrant.name,
      seed: entrant.seed,
      imageUrl: entrant.imageUrl,
    })),
    rosterMembers: bracket.rosterMembers.map((member) => ({
      name: member.name,
      claimed: claimedRosterMemberIds.has(member.id),
      isYou: member.id === rosterMemberId,
    })),
    rounds,
    currentRoundNumber: currentRoundRecord?.number ?? null,
    currentRoundUniqueVoters,
    totalVotes,
    run: gameRun(bracket),
    selectedRosterMemberName: rosterMemberName,
    selectedRosterMemberAway: viewerAway,
    ...(rosterMemberId
      ? {
          prediction: entrants.get(bracket.predictions?.[rosterMemberId] ?? "")?.name ?? null,
          suggestion: bracket.suggestions?.[rosterMemberId] ?? null,
        }
      : {}),
    ...(bracket.status === "completed" && bracket.predictions
      ? {
          correctPredictions: Object.values(bracket.predictions).filter(
            (id) => id === bracket.rounds.at(-1)?.matchups[0]?.winnerEntrantId,
          ).length,
        }
      : {}),
  };
}

export async function buildAdminSnapshot(bracket: BracketRecord, adminToken: string) {
  const snapshot = buildSnapshot(bracket, {
    includeAdminUrl: true,
    adminToken,

  });
  snapshot.queued=bracket.queued && bracket.status==="live";
  const undoBlocked = bracket.status === "completed" && bracketKind(bracket) === "public";
  snapshot.undo =
    bracket.undo && !undoBlocked ? { action: bracket.undo.action, at: bracket.undo.at } : null;
  return snapshot;
}

export function buildPreviewSnapshot(input: CreateBracketInput): BracketSnapshot {
  const normalizedEntrants = normalizeContenderInputs(input.entrants);
  const normalizedSeededEntrants =
    input.seededEntrants?.length === normalizedEntrants.length
      ? normalizeContenderInputs(input.seededEntrants)
      : null;
  const sourceEntrants =
    normalizedSeededEntrants
      ? normalizedSeededEntrants
      : input.seedingMode === "random"
        ? shuffle(normalizedEntrants)
        : normalizedEntrants;
  const previewBracket: BracketRecord = {
    id: `preview-${nanoid(8)}`,
    kind: input.kind ?? "public",
    rules: input.rules,
    queued: input.queued || undefined,
    title: input.title.trim(),
    slug: slugify(input.title) || `preview-${nanoid(4)}`,
    status: "live",
    isCurrentPublic: false,
    publicToken: `preview-${nanoid(8)}`,
    adminTokenHash: "preview",
    seedingMode: input.seedingMode,
    createdAt: new Date().toISOString(),
    publishedAt: new Date().toISOString(),
    totalPlayers: input.totalPlayers,
    roundDurationHours: deriveRoundDurationHours(input),
    revoteDurationHours: input.revoteDurationHours || DEFAULT_REVOTE_DURATION_HOURS,
    entrants: sourceEntrants.map<EntrantRecord>((entrant, index) => ({
      id: `preview-entrant-${index + 1}`,
      name: entrant.name,
      seed: index + 1,
      imageUrl: entrant.imageUrl,
    })),
    directQualifierEntrantIds: [],
    rosterMembers: input.rosterMembers.map<RosterMemberRecord>((name, index) => ({
      id: `preview-roster-${index + 1}`,
      name,
    })),
    rounds: [],
  };

  const previewEntrantByName = new Map(
    previewBracket.entrants.map((entrant) => [normalizeRosterName(entrant.name), entrant.id]),
  );
  previewBracket.directQualifierEntrantIds = Array.from(
    new Set(
      (input.directQualifierNames ?? [])
        .map((name) => previewEntrantByName.get(normalizeRosterName(name)) ?? null)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  previewBracket.rounds = buildRoundsForBracket(
    previewBracket,
    input.startsAt,
    previewBracket.roundDurationHours,
    input.endsAt,
  );

  return buildSnapshot(previewBracket);
}

export async function findBracketById(bracketId: string) {
  return (await readStore({ id: bracketId })).brackets.find((bracket) => bracket.id === bracketId) ?? null;
}
