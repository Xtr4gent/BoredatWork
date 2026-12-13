"use client";

import { AdminList, AdminTabs, Pane } from "./AdminViews";
import {PlayerTools} from "./PlayerTools";
import {Reminder} from "./OfficeControls";
import Link from "next/link";
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";

import {
  BracketSnapshot,
  BracketSnapshotEntrant,
  BracketSnapshotMatchup,
  PublicBracketSnapshot,
  PublicBracketSnapshotEntrant,
  PublicBracketSnapshotMatchup,
  BracketSnapshotRound,
  VoteWatchSeverity,
  VoterEventType,
} from "@/lib/workquiz/types";
import { AdminTopNav } from "@/components/AdminTopNav";
import { copyText, namesForClipboard } from "@/lib/workquiz/copy-names";
import {
  ADMIN_SECTION_LABELS,
  ADMIN_STATUS_TAG,
  adminSectionFromPath,
  adminTournamentStatus,
  adminWorkspacePath,
  type AdminSection,
} from "@/lib/workquiz/admin-sections";


const ROUND_STATUS_LABEL: Record<string, string> = {
  upcoming: "Up next",
  live: "Voting open",
  tiebreaker: "Tie to decide",
  closed: "Done",
};

// Must match DEVICE_HINT_HEADER in lib/workquiz/client-info.ts (server-only module).
const DEVICE_HINT_HEADER = "x-workquiz-device";

let cachedDeviceHint: string | null = null;

/**
 * Coarse description of the physical device (screen, time zone, hardware,
 * how it draws text). Two browsers on one PC usually produce the same hint,
 * which is what lets Vote Watch spot one person voting as several names. The
 * server only stores a keyed hash of it.
 */
function deviceHint() {
  if (cachedDeviceHint !== null) {
    return cachedDeviceHint;
  }

  try {
    const nav = navigator as Navigator & { deviceMemory?: number };
    const parts: Array<string | number> = [
      screen.width,
      screen.height,
      screen.colorDepth,
      window.devicePixelRatio,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      nav.hardwareConcurrency ?? "",
      nav.deviceMemory ?? "",
      nav.maxTouchPoints ?? "",
      (nav.languages ?? []).join(","),
    ];

    const canvas = document.createElement("canvas");
    canvas.width = 220;
    canvas.height = 40;
    const context = canvas.getContext("2d");
    if (context) {
      context.textBaseline = "top";
      context.font = "16px Arial";
      context.fillStyle = "#f60";
      context.fillRect(0, 0, 110, 20);
      context.fillStyle = "#069";
      context.fillText("Bored@Work vote 1234", 2, 2);
      // FNV-1a over the whole image: the tail of a PNG data URL is the same
      // on every device, so it has to be hashed rather than truncated.
      const data = canvas.toDataURL();
      let hash = 0x811c9dc5;
      for (let index = 0; index < data.length; index += 1) {
        hash ^= data.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193) >>> 0;
      }
      parts.push(hash.toString(16));
    }

    // Header values must be printable ASCII.
    cachedDeviceHint = parts.join("|").replace(/[^\x20-\x7e]/g, "").slice(0, 512);
  } catch {
    cachedDeviceHint = "";
  }

  return cachedDeviceHint;
}

function voteRequestHeaders() {
  const hint = deviceHint();
  return {
    "Content-Type": "application/json",
    ...(hint ? { [DEVICE_HINT_HEADER]: hint } : {}),
  };
}

const CONNECTION_ERROR = "Couldn't reach the server. Check your connection and try again.";
const REFRESH_RETRY_MS = 5000;
const DEADLINE_RETRY_MS = 15 * 1000;
const DEADLINE_RETRY_WINDOW_MS = 3 * 60 * 1000;

type JsonResult<T> =
  | { ok: true; response: Response; data: T }
  | { ok: false; response: Response | null; error: string };

/**
 * fetch + JSON that never throws. A dropped connection, or an HTML error page
 * from a proxy in front of the app, comes back as a message people can act
 * on instead of an uncaught promise. A 304 is returned as ok with no data.
 */
async function fetchJson<T>(url: string, init?: RequestInit): Promise<JsonResult<T | null>> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    return { ok: false, response: null, error: CONNECTION_ERROR };
  }

  if (response.status === 304) {
    return { ok: true, response, data: null };
  }

  let body: (T & { error?: string }) | null = null;
  try {
    body = (await response.json()) as T & { error?: string };
  } catch {
    body = null;
  }

  if (!response.ok || !body) {
    return {
      ok: false,
      response,
      error:
        body?.error ??
        (response.ok
          ? "The server sent back something the app couldn't read. Try again."
          : `The server had a problem (${response.status}). Try again in a moment.`),
    };
  }

  return { ok: true, response, data: body };
}

const voteWatchSeverityTag: Record<VoteWatchSeverity, string> = {
  high: "bw-tag bw-tag-coral",
  medium: "bw-tag bw-tag-gold",
  low: "bw-tag bw-tag-muted",
};

const voterEventLabel: Record<VoterEventType, string> = {
  claim: "Picked name",
  claim_blocked: "Blocked: name taken",
  switch_blocked: "Blocked: tried to switch name",
  reclaim: "Moved to new browser",
  release: "Name freed by admin",
  reset_all: "All names reset",
  undo: "Admin undo",
  away: "Voting switched off (away)",
  back: "Voting switched back on",
};

const easternFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

function formatEasternDateTime(value: string) {
  return easternFormatter.format(new Date(value));
}

function formatCountdown(targetIso: string, nowTick: number) {
  const msLeft = new Date(targetIso).getTime() - nowTick;
  if (msLeft <= 0) {
    return "less than a minute";
  }

  const totalSeconds = Math.floor(msLeft / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (days > 0) {
    return `${days}d ${hours}h ${minutes}m ${seconds}s`;
  }

  if (hours > 0) {
    return `${hours}h ${minutes}m ${seconds}s`;
  }

  return `${minutes}m ${seconds}s`;
}

function Countdown({ target }: { target: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => { if (!document.hidden) setNow(Date.now()); };
    tick();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return <time dateTime={target}>{now === null ? "…" : formatCountdown(target, now)}</time>;
}

function useHydrated() {
  return useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
}

function voteLabel(count: number, total = false) {
  return `${count}${total ? " total" : ""} ${count === 1 ? "vote" : "votes"}`;
}

function percent(part: number, total: number) {
  if (!total) {
    return 0;
  }

  return Math.round((part / total) * 100);
}

function entrantLabel(entrant: BracketSnapshotEntrant | PublicBracketSnapshotEntrant | null) {
  return entrant ? entrant.name : "TBD";
}

function isPublicSnapshot(
  snapshot: BracketSnapshot | PublicBracketSnapshot,
): snapshot is PublicBracketSnapshot {
  return "selectedRosterMemberName" in snapshot;
}

function championName(snapshot: BracketSnapshot | PublicBracketSnapshot) {
  if (isPublicSnapshot(snapshot)) {
    const finalRound = snapshot.rounds[snapshot.rounds.length - 1];
    return finalRound?.matchups[0]?.winnerName ?? null;
  }

  const finalRound = snapshot.rounds[snapshot.rounds.length - 1];
  const winnerId = finalRound?.matchups[0]?.winnerEntrantId;
  return snapshot.entrants.find((entrant) => entrant.id === winnerId)?.name ?? null;
}

function renderEntrantImage(
  entrant: BracketSnapshotEntrant | PublicBracketSnapshotEntrant | null,
  className: string,
) {
  if (!entrant?.imageUrl) {
    return null;
  }

  return (
    <span
      aria-label={`${entrant.name} option image`}
      className={className}
      role="img"
      // Quoted: Wikimedia file names often contain brackets, which end an
      // unquoted url() early and the picture silently disappears.
      style={{ backgroundImage: `url(${JSON.stringify(entrant.imageUrl)})` }}
    />
  );
}

/** Puts a list of names on the clipboard, ready to paste into a chat message. */
function CopyNamesButton({ label, names }: { label: string; names: string[] }) {
  // `copied` keeps how many names went to the clipboard. The list can change
  // under a live refresh while the message is still showing.
  const [outcome, setOutcome] = useState<{ copied: number } | "failed" | null>(null);
  const resetTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (resetTimer.current !== null) {
        window.clearTimeout(resetTimer.current);
      }
    },
    [],
  );

  async function copy() {
    const copiedNames = names;
    const copied = await copyText(namesForClipboard(copiedNames));
    setOutcome(copied ? { copied: copiedNames.length } : "failed");
    if (resetTimer.current !== null) {
      window.clearTimeout(resetTimer.current);
    }
    resetTimer.current = window.setTimeout(() => {
      resetTimer.current = null;
      setOutcome(null);
    }, 2500);
  }

  let text = label;
  if (outcome === "failed") {
    text = "Couldn't copy";
  } else if (outcome) {
    text = `Copied ${outcome.copied} ${outcome.copied === 1 ? "name" : "names"}`;
  }

  return (
    <button aria-live="polite" className="bw-btn bw-btn-outline bw-btn-compact" onClick={() => void copy()} type="button">
      {text}
    </button>
  );
}

function matchupTitle(matchup: BracketSnapshotMatchup) {
  return `${entrantLabel(matchup.entrantA)} vs ${entrantLabel(matchup.entrantB)}`;
}

function resultWidth(votes: number, total: number) {
  return `${percent(votes, total)}%`;
}

function resultBarClassName(votes: number, otherVotes: number, totalVotes: number, baseClassName: string) {
  const isLeader = totalVotes > 0 && votes >= otherVotes;
  return isLeader ? baseClassName : `${baseClassName} losing`;
}

type BracketClientProps =
  | {
      mode: "public";
      token: string;
      initialSnapshot: PublicBracketSnapshot;
    }
  | {
      mode: "admin";
      token: string;
      adminToken?: string;
      initialAdminSection?: AdminSection;
      initialSnapshot: BracketSnapshot;
    }
  | {
      mode: "history";
      token: string;
      initialSnapshot: PublicBracketSnapshot;
    };

export function BracketClient(props: BracketClientProps) {
  const { token, mode, initialSnapshot } = props;
  const [zoom, scale] = useState(100);
  const [following, follow] = useState("");
  const startTouch = useRef<[number, number] | null>(null);

  const adminToken = props.mode === "admin" ? props.adminToken : undefined;
  const [snapshot, setSnapshot] = useState<BracketSnapshot | PublicBracketSnapshot>(initialSnapshot);
  const [error, setError] = useState<string | null>(null);
  const [adminActionPending, setAdminActionPending] = useState(false);
  const [selectedRosterMemberName, setSelectedRosterMemberName] = useState<string | null>(
    mode === "public" ? (initialSnapshot.selectedRosterMemberName ?? null) : null,
  );
  const [selectedRosterMemberId] = useState<string | null>(
    mode !== "public" && "selectedRosterMemberId" in initialSnapshot
      ? (initialSnapshot.selectedRosterMemberId ?? null)
      : null,
  );
  const [identityPickerOpen, setIdentityPickerOpen] = useState(
    mode === "public" && initialSnapshot.status === "live" && !initialSnapshot.selectedRosterMemberName,
  );
  const [identityReady, setIdentityReady] = useState(
    () => mode !== "public" || Boolean(isPublicSnapshot(initialSnapshot) && initialSnapshot.selectedRosterMemberName),
  );
  const [pendingVotes, setPendingVotes] = useState<Record<number, "A" | "B">>({});
  const [adminSection, setAdminSection] = useState<AdminSection>(
    props.mode === "admin" ? (props.initialAdminSection ?? "live") : "live",
  );

  // Keep the open section in the address bar (/admin/t/<id>/<section>), so a
  // reload or a shared link lands on the same page and Back goes to the last
  // section.
  useEffect(() => {
    if (mode !== "admin") {
      return;
    }
    const target = adminWorkspacePath(initialSnapshot.id, adminSection);
    if (window.location.pathname !== target) {
      window.history.pushState(null, "", target);
    }
  }, [adminSection, initialSnapshot.id, mode]);

  useEffect(() => {
    if (mode !== "admin") {
      return;
    }
    const onPopState = () => setAdminSection(adminSectionFromPath(window.location.pathname));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [mode]);
  const isFirstAdminSectionRender = useRef(true);
  useEffect(() => {
    if (isFirstAdminSectionRender.current) {
      isFirstAdminSectionRender.current = false;
      return;
    }
    if (mode === "admin") {
      window.scrollTo({ top: 0 });
    }
  }, [adminSection, mode]);
  const [inspectedRosterMemberId, setInspectedRosterMemberId] = useState<string | null>(null);
  const [rosterAddText, setRosterAddText] = useState("");
  const [rosterAddPending, setRosterAddPending] = useState(false);
  const hydrated = useHydrated();
  const lastEtagRef = useRef<{ url: string; etag: string } | null>(null);
  // The message a failed refresh put on screen, so the next good refresh can
  // take it down again without hiding errors from the voter's own actions.
  const refreshErrorRef = useRef<string | null>(null);
  // While the WebSocket is connected nothing polls, so a failed refresh has
  // to schedule its own retry or the page could sit on stale data.
  const refreshRetryRef = useRef<number | null>(null);
  const unmountedRef = useRef(false);

  const busy = useRef(false);
  const queued = useRef(false);
  const generation = useRef(0);
  const failures = useRef(0);
  const terminal = useRef(false);
  const refresh = useEffectEvent(async () => {
    if (unmountedRef.current || terminal.current || document.hidden) return;
    if (busy.current) {
      queued.current = true;
      return;
    }
    busy.current = true;
    const version = generation.current;
    try {
      await fetchLatest(version);
    } finally {
      busy.current = false;
      if (queued.current) {
        queued.current = false;
        void refresh();
      }
    }
  });

  const fetchLatest = useEffectEvent(async (version: number) => {
    if (mode === "history") {
      return;
    }

    const url = mode === "admin" ? `/api/admin/${adminToken}` : `/api/brackets/${token}`;
    const headers: Record<string, string> = {};
    if (lastEtagRef.current?.url === url) {
      headers["If-None-Match"] = lastEtagRef.current.etag;
    }

    const outcome = await fetchJson<BracketSnapshot | PublicBracketSnapshot>(url, {
      cache: "no-store",
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (unmountedRef.current || version !== generation.current) return;
    if (!outcome.ok) {
      const status = outcome.response?.status;
      if (status === 401 || status === 403 || status === 404 || status === 410) {
        terminal.current = true;
        setError(
          status === 401 || status === 403
            ? "Sign in again to continue."
            : "This tournament is no longer available. Reload to see the latest tournament.",
        );
        setIdentityPickerOpen(false);
        setIdentityReady(false);
        return;
      }
      const message =
        outcome.response === null ? "Connection lost. Retrying..." : `Could not refresh the bracket. ${outcome.error}`;
      refreshErrorRef.current = message;
      setError(message);
      // A refresh still in flight when the page closes must not start a new
      // retry chain after the cleanup below has run.
      if (refreshRetryRef.current === null && !unmountedRef.current) {
        refreshRetryRef.current = window.setTimeout(
          () => {
            refreshRetryRef.current = null;
            void refresh();
          },
          Math.min(60000, REFRESH_RETRY_MS * 2 ** Math.min(failures.current++, 4)),
        );
      }
      return;
    }

    if (refreshRetryRef.current !== null) {
      window.clearTimeout(refreshRetryRef.current);
      refreshRetryRef.current = null;
    }

    failures.current = 0;
    if (refreshErrorRef.current) {
      const stale = refreshErrorRef.current;
      refreshErrorRef.current = null;
      setError((current) => (current === stale ? null : current));
    }

    const result = outcome.data;
    const response = outcome.response;
    if (!result) {
      return;
    }

    const etag = response.headers.get("etag");
    lastEtagRef.current = etag ? { url, etag } : null;
    setSnapshot(result);
    if (mode === "public" && isPublicSnapshot(result)) {
      setSelectedRosterMemberName(result.selectedRosterMemberName ?? null);
      setIdentityReady(true);
      if (result.selectedRosterMemberName) {
        setIdentityPickerOpen(false);
      }
    }
  });

  // Drop a pending refresh retry when the page goes away. (Set back to
  // mounted on every run: development mode mounts effects twice.)
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (refreshRetryRef.current !== null) {
        window.clearTimeout(refreshRetryRef.current);
        refreshRetryRef.current = null;
      }
    };
  }, []);

  const finishedPublic = mode === "public" && snapshot.status === "completed" && snapshot.kind === "public";
  useEffect(() => {
    if (mode === "history" || finishedPublic) {
      return;
    }

    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectAttempts = 0;
    let reconnectTimer: number | undefined;
    let pollTimer: number | undefined;
    let refreshTimer: number | undefined;
    let initialTimer: number | undefined;
    terminal.current = false;
    const invalidate = () => {
      generation.current++;
    };
    let hiddenTimer: number | undefined;

    // Coalesces bursts of realtime events into one fetch. Hidden tabs skip
    // refreshes entirely; the visibilitychange handler catches them up.
    const scheduleRefresh = () => {
      if (document.visibilityState !== "visible") {
        return;
      }

      if (refreshTimer !== undefined) {
        return;
      }

      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        void refresh();
      }, 750);
    };

    const stopFallbackPolling = () => {
      if (pollTimer !== undefined) {
        window.clearInterval(pollTimer);
        pollTimer = undefined;
      }
    };

    // Only used while the websocket is down, and only for visible tabs.
    const startFallbackPolling = () => {
      if (pollTimer !== undefined) {
        return;
      }

      pollTimer = window.setInterval(() => {
        if (document.visibilityState === "visible") {
          scheduleRefresh();
        }
      }, 30000);
    };

    const connect = () => {
      reconnectTimer = undefined;
      if (disposed || document.hidden || terminal.current || ws) return;
      const scheme = window.location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${scheme}://${window.location.host}/ws?token=${token}`);

      ws.addEventListener("open", () => {
        reconnectAttempts = 0;
        stopFallbackPolling();
      });

      ws.addEventListener("message", (event) => {
        if (disposed) return;
        // Subscribe before fetching so there is no missed-event window.
        if (event.data === '{"type":"connected"}') {
          window.clearTimeout(initialTimer);
          void refresh();
          return;
        }
        scheduleRefresh();
      });

      ws.addEventListener("close", () => {
        ws = null;
        if (disposed) {
          return;
        }

        if (document.hidden || terminal.current) return;
        startFallbackPolling();
        const delayMs = Math.min(30000, 1000 * 2 ** Math.min(reconnectAttempts, 5)) + Math.random() * 1000;
        reconnectAttempts += 1;
        reconnectTimer = window.setTimeout(connect, delayMs);
      });
    };

    const onVisible = () => {
      window.clearTimeout(hiddenTimer);
      if (document.hidden) {
        // Long-idle background tabs should not hold the service awake.
        hiddenTimer = window.setTimeout(() => ws?.close(), 60000);
        return;
      }
      if (ws) void refresh();
      else {
        window.clearTimeout(reconnectTimer);
        connect();
        startFallbackPolling();
      }
    };

    // A blocked socket must not prevent first-time cookie setup.
    if (mode === "public") initialTimer = window.setTimeout(() => void refresh(), 1200);
    connect();
    window.addEventListener("bracket-refresh", scheduleRefresh);
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      disposed = true;
      invalidate();
      window.clearTimeout(initialTimer);
      window.clearTimeout(hiddenTimer);
      window.removeEventListener("bracket-refresh", scheduleRefresh);
      stopFallbackPolling();
      if (reconnectTimer !== undefined) {
        window.clearTimeout(reconnectTimer);
      }
      if (refreshTimer !== undefined) {
        window.clearTimeout(refreshTimer);
      }
      document.removeEventListener("visibilitychange", onVisible);
      ws?.close();
    };
  }, [mode, token, finishedPublic]);

  const currentRound = useMemo(() => {
    if (isPublicSnapshot(snapshot)) {
      return snapshot.rounds.find((round) => round.number === snapshot.currentRoundNumber) ?? null;
    }

    return snapshot.rounds.find((round) => round.id === snapshot.currentRoundId) ?? null;
  }, [snapshot]);

  const deadline =
    currentRound?.status === "live"
      ? currentRound.endsAt
      : currentRound?.status === "upcoming"
        ? currentRound.startsAt
        : null;
  useEffect(() => {
    if (!deadline || mode === "history") return;
    const end = Date.parse(deadline);
    let timer: number;
    let first = 0;
    function check() {
      const now = Date.now();
      if (now < end) {
        timer = window.setTimeout(check, Math.min(end - now + 100, 2147483647));
        return;
      }
      first ||= now;
      void refresh();
      if (now - first < DEADLINE_RETRY_WINDOW_MS) timer = window.setTimeout(check, DEADLINE_RETRY_MS);
    }
    check();
    return () => window.clearTimeout(timer);
  }, [deadline, mode]);

  const displayAdminUrl = useMemo(() => {
    if (isPublicSnapshot(snapshot) || !snapshot.adminUrl) {
      return null;
    }

    if (!hydrated) {
      return snapshot.adminUrl;
    }

    return new URL(snapshot.adminUrl, window.location.origin).toString();
  }, [hydrated, snapshot]);

  const displayCurrentUrl = useMemo(() => {
    if (!hydrated) {
      return "/voting";
    }

    return new URL("/voting", window.location.origin).toString();
  }, [hydrated]);
  const displayTestUrl = useMemo(() => {
    if (!adminToken) {
      return null;
    }

    const href = `/test?adminToken=${encodeURIComponent(adminToken)}`;
    return hydrated ? new URL(href, window.location.origin).toString() : href;
  }, [adminToken, hydrated]);

  const currentRoundBanner = useMemo(() => {
    if (snapshot.status === "disabled") {
      return {
        title: "Bracket shut down",
        body: "The public link has been disabled and voting is no longer available.",
      };
    }

    if (!currentRound) {
      return {
        title: "Bracket complete",
        body: "The final round is over. Time to celebrate the winner.",
      };
    }

    if (currentRound.status === "live") {
      return {
        title: `${currentRound.label} is live`,
        body: (
          <>
            Voting closes in <Countdown target={currentRound.endsAt} />.
          </>
        ),
      };
    }

    if (currentRound.status === "tiebreaker") {
      return {
        title: "Tie breaker in progress",
        body: "Voting is locked while the admin asks an outside person to choose the winner.",
      };
    }

    if (currentRound.status === "upcoming") {
      return {
        title: `${currentRound.label} has not opened yet`,
        body: (
          <>
            Voting opens in <Countdown target={currentRound.startsAt} />.
          </>
        ),
      };
    }

    return {
      title: `${currentRound.label} is closed`,
      body: "Results are locked in while the bracket syncs the next stage.",
    };
  }, [currentRound, snapshot.status]);

  const selectedRosterMemberDisplayName = useMemo(() => {
    if (mode === "public") {
      return selectedRosterMemberName;
    }

    if (isPublicSnapshot(snapshot)) {
      return null;
    }

    return snapshot.rosterMembers.find((member) => member.id === selectedRosterMemberId)?.name ?? null;
  }, [mode, selectedRosterMemberId, selectedRosterMemberName, snapshot]);

  const activeMatchups = currentRound?.matchups.filter((matchup) => matchup.status === "live") ?? [];
  const tieBreakerMatchups = currentRound?.matchups.filter((matchup) => matchup.status === "needs_tiebreaker") ?? [];
  // Turnout counts only people who can vote today (not marked away), plus
  // anyone away who already voted.
  const eligiblePlayers = snapshot.eligiblePlayers ?? snapshot.totalPlayers;
  const turnout = percent(snapshot.currentRoundUniqueVoters, eligiblePlayers);
  const pendingRosterCount = Math.max(eligiblePlayers - snapshot.currentRoundUniqueVoters, 0);
  const champion = championName(snapshot);
  const isTestBracket = snapshot.kind === "test";
  const rosterInspectorStatuses = !isPublicSnapshot(snapshot)
    ? snapshot.currentRoundRosterStatuses.length
      ? snapshot.currentRoundRosterStatuses
      : snapshot.rosterMembers.map((member) => ({
          rosterMemberId: member.id,
          name: member.name,
          hasVoted: false,
          away: Boolean(member.away),
        }))
    : [];

  const fallbackInspectedRosterMemberId =
    rosterInspectorStatuses.find((member) => member.hasVoted)?.rosterMemberId ??
    rosterInspectorStatuses[0]?.rosterMemberId ??
    null;
  const activeInspectedRosterMemberId =
    inspectedRosterMemberId &&
    rosterInspectorStatuses.some((member) => member.rosterMemberId === inspectedRosterMemberId)
      ? inspectedRosterMemberId
      : fallbackInspectedRosterMemberId;
  const inspectedRosterMember =
    rosterInspectorStatuses.find((member) => member.rosterMemberId === activeInspectedRosterMemberId) ?? null;
  const inspectedRoundVotes = !isPublicSnapshot(snapshot)
    ? (currentRound?.matchups ?? []).map((matchup) => {
        const adminMatchup = matchup as BracketSnapshotMatchup;
        const vote =
          adminMatchup.adminVotes?.find((entry) => entry.rosterMemberId === activeInspectedRosterMemberId) ?? null;
        return {
          matchup: adminMatchup,
          vote,
        };
      })
    : [];

  async function handleRosterSelection(nextRosterMemberName: string) {
    setError(null);

    if (mode === "public") {
      generation.current++;
      const previousName = selectedRosterMemberName;
      setSelectedRosterMemberName(nextRosterMemberName);
      setIdentityPickerOpen(false);
      setIdentityReady(false);

      const outcome = await fetchJson<PublicBracketSnapshot>(`/api/brackets/${token}/identity`, {
        method: "POST",
        headers: voteRequestHeaders(),
        body: JSON.stringify({ rosterMemberName: nextRosterMemberName }),
      });
      if (!outcome.ok || !outcome.data) {
        setSelectedRosterMemberName(previousName);
        setError(outcome.ok ? "Could not register your name." : outcome.error);
        setIdentityPickerOpen(true);
        setIdentityReady(true);
        // The name was probably just taken elsewhere: reload the roster so it
        // drops out of the picker. Leaves the picker open and the error shown.
        const latestUrl = `/api/brackets/${token}`;
        const latest = await fetchJson<PublicBracketSnapshot>(latestUrl, { cache: "no-store" });
        if (latest.ok && latest.data) {
          const etag = latest.response.headers.get("etag");
          lastEtagRef.current = etag ? { url: latestUrl, etag } : null;
          setSnapshot(latest.data);
        }
        return;
      }

      const result = outcome.data;
      generation.current++;
      setIdentityReady(true);
      setSnapshot(result);
      setSelectedRosterMemberName(result.selectedRosterMemberName ?? nextRosterMemberName);
      return;
    }

    setSelectedRosterMemberName(nextRosterMemberName);
    setIdentityPickerOpen(false);
  }

  async function vote(matchup: PublicBracketSnapshotMatchup, side: "A" | "B") {
    const { slot: matchupSlot, ballot } = matchup;
    if (!ballot) return;
    setError(null);
    if (!identityReady) {
      setError("Still connecting your name. Try again in a moment.");
      return;
    }
    if (!selectedRosterMemberName) {
      setError("Choose your name before voting.");
      setIdentityPickerOpen(true);
      return;
    }
    if (pendingVotes[matchupSlot]) {
      return;
    }

    const voteVersion = ++generation.current;
    setPendingVotes((previous) => ({ ...previous, [matchupSlot]: side }));

    const outcome = await fetchJson<PublicBracketSnapshot>(`/api/brackets/${token}/votes`, {
      method: "POST",
      headers: voteRequestHeaders(),
      body: JSON.stringify({ matchupSlot, side, ballot }),
    });

    // Always release the card, whatever happened, so it never sticks on
    // "Submitting your vote...".
    setPendingVotes((previous) => {
      const next = { ...previous };
      delete next[matchupSlot];
      return next;
    });

    if (!outcome.ok || !outcome.data) {
      setError(outcome.ok ? "Vote failed. Try again." : outcome.error);
      window.dispatchEvent(new Event("bracket-refresh"));
      return;
    }

    if (voteVersion !== generation.current) {
      window.dispatchEvent(new Event("bracket-refresh"));
      return;
    }
    generation.current++;
    lastEtagRef.current = null;
    const result = outcome.data;
    setSnapshot(result);
    setSelectedRosterMemberName(result.selectedRosterMemberName ?? selectedRosterMemberName);
  }

  async function advanceNow() {
    if (!adminToken) {
      return;
    }

    if (
      !window.confirm(
        "End this round now? Voting closes with the votes cast so far. The next round opens at its scheduled start: the next day's window for a daily tournament, or straight away if rounds run back to back.",
      )
    ) {
      return;
    }

    const response = await fetch(`/api/admin/${adminToken}/advance`, { method: "POST" });
    const result = (await response.json()) as BracketSnapshot & { error?: string };
    if (!response.ok) {
      setError(result.error ?? "Could not advance the round.");
      return;
    }

    setSnapshot(result);
  }

  /**
   * Confirms a destructive action. A public tournament needs its name typed,
   * so a stray click can't wipe it; a test one only needs OK.
   */
  function confirmDangerousAction(message: string) {
    if (isTestBracket) {
      return window.confirm(message);
    }

    const typed = window.prompt(`${message}\n\nType the tournament's name to confirm:\n${snapshot.title}`);
    if (typed === null) {
      return false;
    }

    if (typed.trim().toLowerCase() !== snapshot.title.trim().toLowerCase()) {
      setError("The name you typed didn't match, so nothing was changed.");
      return false;
    }

    return true;
  }

  async function runAdminAction(path: string, failureMessage: string, body?: unknown) {
    setError(null);
    setAdminActionPending(true);
    const outcome = await fetchJson<BracketSnapshot & { keptOffVoting?: boolean }>(`/api/admin/${adminToken}/${path}`, {
      method: "POST",
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    setAdminActionPending(false);
    if (!outcome.ok || !outcome.data) {
      setError(outcome.ok ? failureMessage : `${failureMessage} ${outcome.error}`);
      return null;
    }

    setSnapshot(outcome.data);
    return outcome.data;
  }

  async function setAvailabilityNow(target: { rosterMemberId: string } | "everyone", away: boolean) {
    if (!adminToken) {
      return;
    }

    await runAdminAction(
      "roster/availability",
      "Could not change who can vote.",
      target === "everyone" ? { everyone: true, away } : { rosterMemberId: target.rosterMemberId, away },
    );
  }

  async function restartNow() {
    if (!adminToken) {
      return;
    }

    if (
      !confirmDangerousAction(
        "Restart from round one? Every vote is cleared and everyone picks their name again. You can undo this from Settings.",
      )
    ) {
      return;
    }

    await runAdminAction("restart", "Could not restart the tournament.");
  }

  async function undoNow(undo: { action: "restart" | "shutdown"; at: string }) {
    if (!adminToken) {
      return;
    }

    const what = undo.action === "restart" ? "restart" : "shut down";
    if (
      !window.confirm(
        `Undo the ${what} from ${formatEasternDateTime(undo.at)}? The tournament goes back exactly as it was then. Any votes or name picks since then are lost.`,
      )
    ) {
      return;
    }

    const result = await runAdminAction("undo", `Could not undo the ${what}.`);
    if (result?.keptOffVoting) {
      setError(
        "Undone. Another tournament is on /voting now, so this one was left off it. Use Put on /voting if you want it back.",
      );
    }
  }

  async function resetVoterBindingsNow() {
    if (!adminToken) {
      return;
    }

    if (
      !window.confirm(
        "Reset all name registrations? Votes stay as they are. Everyone will pick their name again on /voting.",
      )
    ) {
      return;
    }

    setError(null);
    const response = await fetch(`/api/admin/${adminToken}/bindings/reset`, { method: "POST" });
    const result = (await response.json()) as BracketSnapshot & { error?: string };
    if (!response.ok) {
      setError(result.error ?? "Could not reset voter registrations.");
      return;
    }

    setSnapshot(result);
  }

  // Names picked on another device are hidden from the picker. Your own name
  // stays, and so does the one you just tapped while the server confirms it.
  const pickableRosterMembers = isPublicSnapshot(snapshot)
    ? snapshot.rosterMembers.filter(
        (member) => !member.claimed || member.isYou || member.name === selectedRosterMemberName,
      )
    : [];

  const workspaceStatus = adminTournamentStatus(snapshot);

  // The server has confirmed a name for this device. Switching is refused
  // there (and logged in Vote Watch as an attempt), so the pop-up only
  // explains the lock instead of offering other names.
  const hasConfirmedName =
    mode === "public" && isPublicSnapshot(snapshot) && Boolean(snapshot.selectedRosterMemberName) && identityReady;

  const voteWatchAlertCount = isPublicSnapshot(snapshot)
    ? 0
    : (snapshot.voteWatch?.flags.filter((flag) => flag.severity !== "low").length ?? 0);

  async function releaseNameNow(rosterMemberId: string, name: string) {
    if (!adminToken) {
      return;
    }

    if (
      !window.confirm(`Free up ${name}'s name? Their votes stay. The next browser to pick ${name} on /voting gets it.`)
    ) {
      return;
    }

    setError(null);
    const response = await fetch(`/api/admin/${adminToken}/bindings/release`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rosterMemberId }),
    });
    const result = (await response.json()) as BracketSnapshot & { error?: string };
    if (!response.ok) {
      setError(result.error ?? "Could not free that name.");
      return;
    }

    setSnapshot(result);
  }

  async function addRosterMembersNow() {
    if (!adminToken) {
      return;
    }

    const names = rosterAddText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (!names.length) {
      setError("Enter at least one name to add.");
      return;
    }

    setError(null);
    setRosterAddPending(true);
    try {
      const response = await fetch(`/api/admin/${adminToken}/roster/add`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ names }),
      });
      const result = (await response.json()) as BracketSnapshot & { error?: string };
      if (!response.ok) {
        setError(result.error ?? "Could not add roster members.");
        return;
      }

      setSnapshot(result);
      setRosterAddText("");
    } finally {
      setRosterAddPending(false);
    }
  }

  async function shutDownNow() {
    if (!adminToken) {
      return;
    }

    const confirmation = isTestBracket
      ? "Discard this test bracket? It will stay out of public voting and Past Tournaments."
      : "Shut down this tournament? Voting stops and it comes off /voting. You can undo this from Settings.";
    if (!confirmDangerousAction(confirmation)) {
      return;
    }

    await runAdminAction("shutdown", "Could not shut down the tournament.");
  }

  async function clearVote(matchupId: string, rosterMemberId: string, rosterMemberName: string) {
    if (!adminToken) {
      return;
    }

    if (!window.confirm(`Are you sure you want to clear ${rosterMemberName}'s vote for this matchup?`)) {
      return;
    }

    setError(null);
    const response = await fetch(`/api/admin/${adminToken}/votes/reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ matchupId, rosterMemberId }),
    });
    const result = (await response.json()) as BracketSnapshot & { error?: string };
    if (!response.ok) {
      setError(result.error ?? "Could not clear the vote.");
      return;
    }

    setSnapshot(result);
  }

  async function makeCurrentPublicNow() {
    if (!adminToken) {
      return;
    }

    if (
      !window.confirm("Put this tournament on /voting? Players will see it there instead of whatever is showing now.")
    ) {
      return;
    }

    setError(null);
    const response = await fetch(`/api/admin/${adminToken}/current`, { method: "POST" });
    const result = (await response.json()) as BracketSnapshot & { error?: string };
    if (!response.ok) {
      setError(result.error ?? "Could not mark this bracket as current.");
      return;
    }

    setSnapshot(result);
  }

  async function resolveTieBreakerNow(matchup: BracketSnapshotMatchup, winner: BracketSnapshotEntrant | null) {
    if (!winner) {
      return;
    }

    if (!adminToken) {
      setError("Admin token is missing. Refresh admin page and try again.");
      return;
    }

    if (!window.confirm(`Advance ${winner.name} as the tie-breaker winner?`)) {
      return;
    }

    setError(null);
    try {
      const response = await fetch(`/api/admin/${adminToken}/ties/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ matchupId: matchup.id, winnerEntrantId: winner.id }),
      });
      const raw = await response.text();
      let result: (BracketSnapshot & { error?: string }) | null = null;
      if (raw) {
        try {
          result = JSON.parse(raw) as BracketSnapshot & { error?: string };
        } catch {
          result = {
            error: "Tie-breaker request failed before the server returned JSON.",
          } as BracketSnapshot & { error?: string };
        }
      }

      if (!response.ok || !result) {
        setError(result?.error ?? "Could not resolve the tie breaker.");
        return;
      }

      setSnapshot(result);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not resolve the tie breaker.");
    }
  }

  function renderPublicVote(matchup: PublicBracketSnapshotMatchup) {
    const pendingSide = pendingVotes[matchup.slot];
    const votedSide = pendingSide ?? matchup.voteState.votedSide;
    const canVote = identityReady && !pendingSide && matchup.voteState.canVote;
    // Someone switched off as away keeps results hidden like everyone else
    // who hasn't voted, so being switched back on later is still a fair vote.
    const viewerAway = isPublicSnapshot(snapshot) && snapshot.selectedRosterMemberAway;
    // The server withholds the split until this viewer has voted (countsHidden).
    const canSeeVoteCounts = !matchup.countsHidden;
    const votePctA = percent(matchup.votesA, matchup.totalVotes);
    const votePctB = percent(matchup.votesB, matchup.totalVotes);
    const resultBarAClassName = resultBarClassName(
      matchup.votesA,
      matchup.votesB,
      matchup.totalVotes,
      "bw-result-bar-fill",
    );
    const resultBarBClassName = resultBarClassName(
      matchup.votesB,
      matchup.votesA,
      matchup.totalVotes,
      "bw-result-bar-fill",
    );

    return (
      <section
        className="bw-vote-section"
        key={matchup.ballot ?? matchup.slot}
        onTouchStart={(event) => {
          const t = event.touches[0];
          startTouch.current = event.touches.length === 1 ? [t.clientX, t.clientY] : null;
        }}
        onTouchEnd={(event) => {
          const start = startTouch.current;
          if (!start) return;
          startTouch.current = null;
          const t = event.changedTouches[0];
          const dx = t.clientX - start[0];
          if (Math.abs(dx) < 80 || Math.abs(t.clientY - start[1]) > 45) return;
          const section = event.currentTarget;
          const next = dx < 0 ? section.nextElementSibling : section.previousElementSibling;
          if (next?.classList.contains("bw-vote-section")) next.scrollIntoView({ block: "center" });
        }}
      >
        {!selectedRosterMemberName || votedSide ? (
          <div className="bw-vote-prompt" role="status">
            {!selectedRosterMemberName
              ? "Pick your name first, then vote"
              : pendingSide
                ? "Submitting your vote..."
                : "✓ Voted — here's how it's going"}
          </div>
        ) : null}
        <div className="bw-vote-cards">
          {[matchup.entrantA, matchup.entrantB].map((entrant, index) => {
            const side = index === 0 ? "A" : "B";
            const isVotedWinner = votedSide === side;
            const isVotedLoser = Boolean(votedSide) && !isVotedWinner;
            const isPendingSelection = pendingSide === side;

            return (
              <button
                className={`bw-vote-card ${isVotedWinner ? "voted-win" : ""} ${
                  isVotedLoser ? "voted-lose" : ""
                } ${isPendingSelection && !isVotedWinner ? "is-selected" : ""}`}
                disabled={!canVote || !entrant}
                key={`${matchup.slot}-${side}`}
                onClick={() => entrant && vote(matchup, side)}
                aria-pressed={isVotedWinner}
                type="button"
              >
                <span className="bw-vote-card-check" aria-hidden="true">
                  ✓
                </span>
                {renderEntrantImage(entrant, "bw-vote-card-media")}
                <span className="bw-vote-card-name">{entrantLabel(entrant)}</span>
                <span className="bw-vote-card-hint">{votedSide ? "" : viewerAway ? "Voting off" : "Tap to vote"}</span>
              </button>
            );
          })}
          <div className="bw-vote-vs">VS</div>
        </div>

        <div className={`bw-vote-results ${canSeeVoteCounts ? "show" : ""}`}>
          <div className="bw-result-row">
            <div className="bw-result-label">
              <span className="bw-result-label-name">{entrantLabel(matchup.entrantA)}</span>
              <div className="bw-result-stats">
                <span className="bw-result-count">{voteLabel(matchup.votesA)}</span>
                <span className="bw-result-pct">{votePctA}%</span>
              </div>
            </div>
            <div className="bw-result-bar-track">
              <div className={resultBarAClassName} style={{ width: `${votePctA}%` }} />
            </div>
          </div>
          <div className="bw-result-row">
            <div className="bw-result-label">
              <span className="bw-result-label-name">{entrantLabel(matchup.entrantB)}</span>
              <div className="bw-result-stats">
                <span className="bw-result-count">{voteLabel(matchup.votesB)}</span>
                <span className="bw-result-pct">{votePctB}%</span>
              </div>
            </div>
            <div className="bw-result-bar-track">
              <div className={resultBarBClassName} style={{ width: `${votePctB}%` }} />
            </div>
          </div>
          <div className="bw-result-total">{voteLabel(matchup.totalVotes, true)}</div>
        </div>

        {!canSeeVoteCounts ? <p className="bw-muted bw-result-lock">Results unlock after you vote.</p> : null}
      </section>
    );
  }

  function renderBracketBoard() {
    const publicView = isPublicSnapshot(snapshot);

    return (
      <>
        <div className="bw-tools bw-board-tools">
          <select aria-label="Follow a contender" value={following} onChange={(e) => follow(e.target.value)}>
            <option value="">Follow a contender</option>
            {snapshot.entrants.map((e) => (
              <option key={e.seed}>{e.name}</option>
            ))}
          </select>
          <button
            type="button"
            className="bw-btn bw-btn-outline"
            aria-label="Zoom out"
            disabled={zoom <= 60}
            onClick={() => scale(zoom - 20)}
          >
            −
          </button>
          <button type="button" className="bw-btn bw-btn-outline" aria-label="Reset zoom" onClick={() => scale(100)}>
            {zoom}%
          </button>
          <button
            type="button"
            className="bw-btn bw-btn-outline"
            aria-label="Zoom in"
            disabled={zoom >= 160}
            onClick={() => scale(zoom + 20)}
          >
            +
          </button>
        </div>
        <div className="bw-bracket-wrap">
          <div className="bw-bracket-grid" style={{ zoom: zoom / 100 }}>
            {snapshot.rounds.map((round) => {
              const adminRound = round as BracketSnapshotRound;
              const roundKey = publicView ? `round-${round.number}` : adminRound.id;
              const isLiveRound = publicView
                ? currentRound?.number === round.number
                : (currentRound as BracketSnapshotRound | null)?.id === adminRound.id;

              return (
                <div className="bw-b-col" key={roundKey}>
                  <div className={`bw-b-col-header ${isLiveRound ? "live" : ""}`}>{round.label}</div>
                  <div className="bw-b-group">
                    {round.matchups.map((matchup) => {
                      const adminMatchup = matchup as BracketSnapshotMatchup;
                      const publicMatchup = matchup as PublicBracketSnapshotMatchup;
                      const winnerA = publicView
                        ? Boolean(publicMatchup.winnerName && publicMatchup.entrantA?.name === publicMatchup.winnerName)
                        : adminMatchup.winnerEntrantId && adminMatchup.entrantA?.id === adminMatchup.winnerEntrantId;
                      const winnerB = publicView
                        ? Boolean(publicMatchup.winnerName && publicMatchup.entrantB?.name === publicMatchup.winnerName)
                        : adminMatchup.winnerEntrantId && adminMatchup.entrantB?.id === adminMatchup.winnerEntrantId;
                      // Players see a live split only once they've voted in it; the
                      // server withholds it until then (countsHidden).
                      const canSeeVoteCounts = !publicView || !publicMatchup.countsHidden;
                      const matchupKey = publicView ? `slot-${matchup.slot}` : adminMatchup.id;

                      return (
                        <details
                          className={
                            "bw-match-detail " +
                            (following && [matchup.entrantA?.name, matchup.entrantB?.name].includes(following)
                              ? "tracked"
                              : "")
                          }
                          key={matchupKey}
                        >
                          <summary className={"bw-b-match " + (matchup.status === "live" ? "is-live" : "")}>
                            <div className={`bw-b-entry ${winnerA ? "winner" : winnerB ? "loser" : ""}`}>
                              <span className="bw-b-seed">{matchup.entrantA?.seed ?? ""}</span>
                              <span className="bw-b-name">{entrantLabel(matchup.entrantA)}</span>
                              {winnerA ? <span className="bw-b-win-dot" /> : null}
                              {matchup.status === "live" ? <span className="bw-b-live-dot" /> : null}
                              {canSeeVoteCounts ? <span className="bw-b-score">{matchup.votesA}</span> : null}
                            </div>
                            <div className={`bw-b-entry ${winnerB ? "winner" : winnerA ? "loser" : ""}`}>
                              <span className="bw-b-seed">{matchup.entrantB?.seed ?? ""}</span>
                              <span className="bw-b-name">{entrantLabel(matchup.entrantB)}</span>
                              {winnerB ? <span className="bw-b-win-dot" /> : null}
                              {matchup.status === "live" ? <span className="bw-b-live-dot" /> : null}
                              {canSeeVoteCounts ? <span className="bw-b-score">{matchup.votesB}</span> : null}
                            </div>
                          </summary>
                          <p>
                            {round.label} · {matchup.totalVotes} votes
                            <br />
                            {winnerA || winnerB
                              ? "Advanced · " + (winnerA ? matchup.entrantA?.name : matchup.entrantB?.name)
                              : canSeeVoteCounts
                                ? matchup.status.replaceAll("_", " ")
                                : "Vote to see the split"}
                          </p>
                        </details>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            <div className="bw-b-col bw-b-champion">
              <div className="bw-b-col-header live">Champion</div>
              <div className="bw-b-champ-card">
                <div className="bw-b-champ-label">Champion</div>
                {champion ? (
                  <div className="bw-b-champ-name">{champion}</div>
                ) : (
                  <div className="bw-b-champ-tbd">TBD</div>
                )}
              </div>
            </div>
          </div>
        </div>
      </>
    );
  }

  function renderResultBars(matchup: BracketSnapshotMatchup) {
    const aPct = percent(matchup.votesA, matchup.totalVotes);
    const bPct = percent(matchup.votesB, matchup.totalVotes);
    const resultBarAClassName = resultBarClassName(matchup.votesA, matchup.votesB, matchup.totalVotes, "bw-bar-fill");
    const resultBarBClassName = resultBarClassName(matchup.votesB, matchup.votesA, matchup.totalVotes, "bw-bar-fill");

    return (
      <>
        <div className="bw-matchup-result">
          <div className="bw-matchup-result-header">
            <span>{entrantLabel(matchup.entrantA)}</span>
            <div className="bw-matchup-result-stats">
              <span className="bw-res-count">{voteLabel(matchup.votesA)}</span>
              <span className="bw-res-pct">{aPct}%</span>
            </div>
          </div>
          <div className="bw-bar-track">
            <div className={resultBarAClassName} style={{ width: resultWidth(matchup.votesA, matchup.totalVotes) }} />
          </div>
        </div>
        <div className="bw-matchup-result">
          <div className="bw-matchup-result-header">
            <span>{entrantLabel(matchup.entrantB)}</span>
            <div className="bw-matchup-result-stats">
              <span className="bw-res-count">{voteLabel(matchup.votesB)}</span>
              <span className="bw-res-pct">{bPct}%</span>
            </div>
          </div>
          <div className="bw-bar-track">
            <div className={resultBarBClassName} style={{ width: resultWidth(matchup.votesB, matchup.totalVotes) }} />
          </div>
        </div>
      </>
    );
  }

  function renderTieBreakerPanel() {
    if (isPublicSnapshot(snapshot) || !tieBreakerMatchups.length) {
      return null;
    }

    // The full tie-breaker list only lives on Overview. On every other tab it
    // collapses to a one-line notice, so unresolved ties (e.g. left over from an
    // old tournament) can never push the selected tab's content off-screen.
    if (adminSection !== "live") {
      return (
        <div className="bw-tie-banner" role="status">
          <span>
            {tieBreakerMatchups.length === 1
              ? "1 tie breaker needs a decision."
              : `${tieBreakerMatchups.length} tie breakers need a decision.`}{" "}
            Public voting stays locked until they&apos;re resolved.
          </span>
          <button className="bw-btn bw-btn-outline" onClick={() => setAdminSection("live")} type="button">
            Resolve
          </button>
        </div>
      );
    }

    return (
      <section className="bw-tie-panel">
        <div>
          <div className="bw-panel-title danger">Tie Breaker Needed</div>
          <p className="bw-panel-sub">
            Ask your outside person, then choose who should advance. Public voting stays locked until this is
            resolved.
          </p>
        </div>
        <AdminList
          className="bw-tie-list"
          label="ties"
          terms={tieBreakerMatchups.map((m) => matchupTitle(m as BracketSnapshotMatchup))}
          size={2}
        >
          {tieBreakerMatchups.map((matchup) => {
            const adminMatchup = matchup as BracketSnapshotMatchup;
            return (
              <div className="bw-tie-card" key={adminMatchup.id}>
                <div className="bw-card-title">{matchupTitle(adminMatchup)}</div>
                {renderResultBars(adminMatchup)}
                <div className="bw-tie-actions">
                  <button
                    className="bw-btn bw-btn-lime"
                    disabled={!adminMatchup.entrantA}
                    onClick={() => resolveTieBreakerNow(adminMatchup, adminMatchup.entrantA)}
                    type="button"
                  >
                    Advance {entrantLabel(adminMatchup.entrantA)}
                  </button>
                  <button
                    className="bw-btn bw-btn-lime"
                    disabled={!adminMatchup.entrantB}
                    onClick={() => resolveTieBreakerNow(adminMatchup, adminMatchup.entrantB)}
                    type="button"
                  >
                    Advance {entrantLabel(adminMatchup.entrantB)}
                  </button>
                </div>
              </div>
            );
          })}
        </AdminList>
      </section>
    );
  }

  function renderAdminSection() {
    if (isPublicSnapshot(snapshot)) {
      return null;
    }

    const adminSnapshot = snapshot;
    const adminCurrentRound = currentRound as BracketSnapshotRound | null;

    if (adminSection === "watch") {
      const watch = adminSnapshot.voteWatch;
      const flags = watch?.flags ?? [];
      return (
        <section className="bw-section-panel active">
          <div className="bw-panel-title">Vote Watch</div>
          <p className="bw-panel-sub">
            Who picked which name from which browser. Flags are hints, not proof: identical work PCs on the
            office network can look alike.
          </p>
          <AdminTabs label="Vote Watch" key="watch">
            <Pane value="flags" label="Flags" count={flags.length}>
              {" "}
              <div className="bw-card">
                <div className="bw-card-header-row">
                  <div className="bw-card-title">Flags</div>
                  <div className="bw-tag-row">
                    <span className={flags.length ? "bw-tag bw-tag-coral" : "bw-tag bw-tag-muted"}>
                      {flags.length ? `${flags.length} to review` : "Nothing suspicious"}
                    </span>
                  </div>
                </div>
                {flags.length ? (
                  <AdminList
                    className="bw-watch-list"
                    label="flags"
                    terms={flags.map((f) => f.title + " " + f.detail)}
                    size={4}
                  >
                    {flags.map((flag) => (
                      <div className="bw-watch-flag" key={flag.id}>
                        <span className={voteWatchSeverityTag[flag.severity]}>{flag.severity}</span>
                        <div>
                          <div className="bw-watch-flag-title">{flag.title}</div>
                          <p className="bw-muted">{flag.detail}</p>
                        </div>
                      </div>
                    ))}
                  </AdminList>
                ) : (
                  <p className="bw-muted">
                    No one has used two names from one browser or device, and no takeovers were tried.
                  </p>
                )}
              </div>
            </Pane>
            <Pane value="devices" label="Devices" count={watch?.members.length}>
              {" "}
              <div className="bw-card">
                <div className="bw-card-title">Names and devices</div>
                <p className="bw-muted">
                  Labels like &ldquo;Browser A3F9C21B04&rdquo; never change, so you can match them across
                  flags. Open a person in Players to free their name when someone switches phones or computers
                  and gets told their name is taken.
                </p>
                <AdminList
                  label="devices"
                  size={4}
                  terms={watch?.members.map((m) =>
                    [m.name, m.agent, m.browserLabel, m.networkLabel].join(" "),
                  )}
                  className="bw-watch-table"
                  header={
                    <div className="bw-watch-row bw-watch-head" role="row">
                      <span role="columnheader">Name</span>
                      <span role="columnheader">Browser</span>
                      <span role="columnheader">Network</span>
                      <span role="columnheader">Votes</span>
                      <span role="columnheader" />
                    </div>
                  }
                >
                  {(watch?.members ?? []).map((member) => (
                    <div className="bw-watch-row" key={member.rosterMemberId} role="row">
                      <span role="cell">
                        <strong>{member.name}</strong>
                        {member.browsersUsed > 1 ? (
                          member.browsersLookLikeOnePc ? (
                            <span
                              className="bw-tag bw-tag-muted"
                              title="Same device details, network and browser each time: usually a cleared cookie on one PC."
                            >
                              New browser, same PC
                            </span>
                          ) : (
                            <span
                              className="bw-tag bw-tag-gold"
                              title="Used from browsers with different device details or networks. Check the Flags and Activity tabs."
                            >
                              {member.browsersUsed} browsers
                            </span>
                          )
                        ) : null}
                      </span>
                      <span role="cell">
                        {member.registered
                          ? member.browserLabel
                          : member.browserLabel
                            ? `Not registered (last: ${member.browserLabel})`
                            : "Not registered"}
                        {member.agent ? <small className="bw-muted"> {member.agent}</small> : null}
                      </span>
                      <span role="cell">{member.networkLabel ?? "-"}</span>
                      <span role="cell">{member.votesCast}</span>
                      <span role="cell">
                        <button
                          className="bw-btn bw-btn-outline"
                          onClick={() => {
                            setInspectedRosterMemberId(member.rosterMemberId);
                            setAdminSection("roster");
                          }}
                          type="button"
                        >
                          Open in Players
                        </button>
                      </span>
                    </div>
                  ))}
                </AdminList>
              </div>
            </Pane>
            <Pane value="events" label="Activity" count={watch?.recentEvents.length}>
              {" "}
              <div className="bw-card">
                <div className="bw-card-title">Recent activity</div>
                {watch?.recentEvents.length ? (
                  <AdminList
                    className="bw-watch-list"
                    label="events"
                    terms={watch.recentEvents.map((e) =>
                      [
                        e.rosterMemberName,
                        voterEventLabel[e.type],
                        e.note,
                        e.agent,
                        e.browserLabel,
                        e.networkLabel,
                      ].join(" "),
                    )}
                    size={6}
                  >
                    {watch.recentEvents.map((event) => (
                      <div className="bw-watch-event" key={event.id}>
                        <span className="bw-watch-event-time">{formatEasternDateTime(event.at)}</span>
                        <span>
                          <strong>{voterEventLabel[event.type]}</strong>
                          {event.rosterMemberName ? ` · ${event.rosterMemberName}` : ""}
                          {event.type === "switch_blocked" && event.note
                            ? ` (registered as ${event.note})`
                            : ""}
                          {event.type !== "switch_blocked" && event.note ? ` · ${event.note}` : ""}
                        </span>
                        <span className="bw-muted">
                          {[event.browserLabel, event.agent, event.networkLabel].filter(Boolean).join(" · ")}
                        </span>
                      </div>
                    ))}
                  </AdminList>
                ) : (
                  <p className="bw-muted">
                    Nothing logged yet. Activity starts recording from this update onwards.
                  </p>
                )}
              </div>
            </Pane>
          </AdminTabs>
        </section>
      );
    }

    if (adminSection === "roster") {
      const awayCount = rosterInspectorStatuses.filter((member) => member.away).length;
      // Still to vote in the open round. Away people are left out.
      const pendingNames = rosterInspectorStatuses
        .filter((member) => !member.hasVoted && !member.away)
        .map((member) => member.name);
      return (
        <section className="bw-section-panel active">
          <div className="bw-panel-title">Players</div>
          <p className="bw-panel-sub">
            {currentRound?.label ?? "Current round"} · {snapshot.currentRoundUniqueVoters} of{" "}
            {eligiblePlayers} finished voting.
          </p>
          <AdminTabs key="players" label="Player management">
            <Pane value="votes" label="Votes">
              <div className="bw-card">
                <div className="bw-card-header-row">
                  <div className="bw-card-title">{inspectedRosterMemberId ? inspectedRosterMember?.name : "Who has voted"}</div>
                  <div className="bw-tag-row">
                    <span className="bw-tag bw-tag-lime">{snapshot.currentRoundUniqueVoters} voted</span>
                    <span className="bw-tag bw-tag-coral">{pendingRosterCount} pending</span>
                    {rosterInspectorStatuses.some((member) => member.away && !member.hasVoted) ? (
                      <span className="bw-tag bw-tag-muted">
                        {rosterInspectorStatuses.filter((member) => member.away && !member.hasVoted).length}{" "}
                        away
                      </span>
                    ) : null}
                    {adminCurrentRound?.status === "live" && pendingNames.length ? (
                      <CopyNamesButton label="Copy who hasn't voted" names={pendingNames} />
                    ) : null}
                  </div>
                </div>

                <div hidden={!!inspectedRosterMemberId}>
                  <AdminList
                    className="bw-roster-grid"
                    label="players"
                    terms={rosterInspectorStatuses.map(
                      (m) => m.name + (m.hasVoted ? " voted" : m.away ? " away" : " pending"),
                    )}
                    size={8}
                  >
                    {rosterInspectorStatuses.map((member) => (
                      <button
                        className={`bw-roster-chip bw-roster-chip-btn ${
                          member.hasVoted ? "voted" : member.away ? "away" : "pending"
                        } ${inspectedRosterMemberId === member.rosterMemberId ? "selected" : ""}`}
                        key={member.rosterMemberId}
                        onClick={() => setInspectedRosterMemberId(member.rosterMemberId)}
                        type="button"
                      >
                        <span className={`bw-chip-avatar ${member.hasVoted ? "voted-av" : "pending-av"}`}>
                          {member.name.slice(0, 1).toUpperCase()}
                        </span>
                        <span className="bw-chip-name">{member.name}</span>
                        <span className={`bw-chip-status ${member.hasVoted ? "done" : "waiting"}`}>
                          {member.hasVoted ? "Voted" : member.away ? "Away" : "Pending"}
                        </span>
                      </button>
                    ))}
                  </AdminList>
                </div>
                {inspectedRosterMemberId && (
                  <>
                    <div className="bw-tools">
                      <button
                        className="bw-btn bw-btn-outline"
                        type="button"
                        onClick={() => setInspectedRosterMemberId(null)}
                      >
                        ← All players
                      </button>
                      <label>
                        Inspect player
                        <select
                          value={activeInspectedRosterMemberId ?? ""}
                          onChange={(e) => setInspectedRosterMemberId(e.target.value)}
                        >
                          {rosterInspectorStatuses.map((m) => (
                            <option key={m.rosterMemberId} value={m.rosterMemberId}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="bw-roster-inspector-detail">
                      {inspectedRosterMember
                        ? (() => {
                            const registration = adminSnapshot.voteWatch?.members.find(
                              (member) => member.rosterMemberId === inspectedRosterMember.rosterMemberId,
                            );
                            return (
                              <div className="bw-watch-flag">
                                <span
                                  className={
                                    registration?.registered ? "bw-tag bw-tag-gold" : "bw-tag bw-tag-muted"
                                  }
                                >
                                  {registration?.registered ? "Hidden" : "Visible"}
                                </span>
                                <div>
                                  <div className="bw-watch-flag-title">
                                    {registration?.registered
                                      ? `${inspectedRosterMember.name} is registered on ${registration.browserLabel ?? "a device"}`
                                      : `${inspectedRosterMember.name} is free to pick`}
                                  </div>
                                  <p className="bw-muted">
                                    {registration?.registered
                                      ? `${registration.agent ? `${registration.agent}. ` : ""}Hidden from everyone else's name list. Free the name to make it visible again, for example when they switch devices.`
                                      : "Shown in everyone's name list on /voting."}
                                  </p>
                                  {registration?.registered ? (
                                    <div className="bw-btn-row">
                                      <button
                                        className="bw-btn bw-btn-outline"
                                        onClick={() =>
                                          void releaseNameNow(
                                            inspectedRosterMember.rosterMemberId,
                                            inspectedRosterMember.name,
                                          )
                                        }
                                        type="button"
                                      >
                                        Free name (make visible)
                                      </button>
                                    </div>
                                  ) : null}
                                </div>
                              </div>
                            );
                          })()
                        : null}
                      <div className="bw-card-title">
                        {inspectedRosterMember ? `${inspectedRosterMember.name}'s Votes` : "Select a voter"}
                      </div>
                      {inspectedRosterMember && inspectedRoundVotes.length ? (
                        <AdminList
                          key={activeInspectedRosterMemberId}
                          className="bw-roster-vote-list"
                          label="player votes"
                          terms={inspectedRoundVotes.map((v) => matchupTitle(v.matchup))}
                          size={4}
                        >
                          {inspectedRoundVotes.map(({ matchup, vote }) => (
                            <div className="bw-roster-vote-item" key={matchup.id}>
                              <div className="bw-roster-vote-matchup">{matchupTitle(matchup)}</div>
                              <div className="bw-roster-vote-choice">
                                {vote ? `Voted for ${vote.entrantName}` : "No vote yet"}
                              </div>
                              {vote && matchup.status === "live" ? (
                                <button
                                  className="bw-btn bw-btn-outline"
                                  onClick={() =>
                                    clearVote(
                                      matchup.id,
                                      inspectedRosterMember.rosterMemberId,
                                      inspectedRosterMember.name,
                                    )
                                  }
                                  type="button"
                                >
                                  Clear vote
                                </button>
                              ) : null}
                            </div>
                          ))}
                        </AdminList>
                      ) : (
                        <p className="bw-muted">No current-round matchups to inspect yet.</p>
                      )}
                    </div>
                  </>
                )}
              </div>
            </Pane>
            {adminSnapshot.status === "live" && (
              <Pane value="attendance" label="Attendance">
                {" "}
                <div className="bw-card">
                  <div className="bw-card-header-row">
                    <div>
                      <div className="bw-card-title">Who can vote</div>
                      <p className="bw-muted">
                        Switch off anyone who isn&apos;t at work so turnout only counts the people who can
                        vote. They stay switched off until you switch them back on. Votes already cast always
                        count.
                      </p>
                    </div>
                    <div className="bw-tag-row">
                      <span className="bw-tag bw-tag-lime">
                        {rosterInspectorStatuses.length - awayCount} can vote
                      </span>
                      {awayCount ? <span className="bw-tag bw-tag-muted">{awayCount} away</span> : null}
                    </div>
                  </div>
                  <AdminList
                    className="bw-availability-list"
                    label="attendance"
                    terms={rosterInspectorStatuses.map((m) => m.name + (m.away ? " away" : " here"))}
                    size={8}
                  >
                    {rosterInspectorStatuses.map((member) => (
                      <button
                        aria-pressed={!member.away}
                        className={`bw-availability-btn ${member.away ? "away" : "here"}`}
                        disabled={adminActionPending}
                        key={member.rosterMemberId}
                        onClick={() =>
                          void setAvailabilityNow({ rosterMemberId: member.rosterMemberId }, !member.away)
                        }
                        title={
                          member.away
                            ? `Switch voting back on for ${member.name}`
                            : `Mark ${member.name} away`
                        }
                        type="button"
                      >
                        <span className="bw-availability-dot" aria-hidden="true" />
                        <span className="bw-chip-name">{member.name}</span>
                        <span className="bw-chip-status">{member.away ? "Away" : "Can vote"}</span>
                      </button>
                    ))}
                  </AdminList>
                  {awayCount ? (
                    <div className="bw-btn-row">
                      <button
                        className="bw-btn bw-btn-outline"
                        disabled={adminActionPending}
                        onClick={() => void setAvailabilityNow("everyone", false)}
                        type="button"
                      >
                        Everyone can vote
                      </button>
                    </div>
                  ) : null}
                </div>
              </Pane>
            )}
            {adminSnapshot.missedVotes && (
              <Pane value="missed" label="Missed rounds">
                {" "}
                <div className="bw-card">
                  <div className="bw-card-title">Who missed a round</div>
                  <p className="bw-muted">
                    For each finished round: the people who could vote and didn&apos;t finish. Anyone marked
                    away when the round closed is left out.
                  </p>
                  {adminSnapshot.missedVotes.length ? (
                    adminSnapshot.missedVotes.map((round) => (
                      <div className="bw-missed-round" key={round.roundNumber}>
                        <div className="bw-missed-round-head">
                          <strong>{round.roundLabel}</strong>
                          <div className="bw-tag-row">
                            <span
                              className={round.missed.length ? "bw-tag bw-tag-coral" : "bw-tag bw-tag-lime"}
                            >
                              {round.missed.length ? `${round.missed.length} missed` : "Everyone voted"}
                            </span>
                            <span className="bw-tag bw-tag-muted">
                              {round.couldVote - round.missed.length} of {round.couldVote} finished
                            </span>
                            {round.awayCount ? (
                              <span className="bw-tag bw-tag-muted">{round.awayCount} away</span>
                            ) : null}
                            {round.missed.length ? (
                              <CopyNamesButton
                                label="Copy names"
                                names={round.missed.map((member) => member.name)}
                              />
                            ) : null}
                          </div>
                        </div>
                        {round.missed.length ? (
                          <details className="bw-fold">
                            <summary>Show missed players</summary>{" "}
                            <AdminList
                              className="bw-roster-grid"
                              label="missed players"
                              terms={round.missed.map((m) => m.name)}
                              size={8}
                            >
                              {round.missed.map((member) => (
                                <div className="bw-roster-chip pending" key={member.rosterMemberId}>
                                  <span className="bw-chip-avatar pending-av">
                                    {member.name.slice(0, 1).toUpperCase()}
                                  </span>
                                  <span className="bw-chip-name">{member.name}</span>
                                  <span className="bw-chip-status waiting">
                                    {member.votesCast === 0
                                      ? "No votes"
                                      : `${member.votesCast} of ${member.votesPossible}`}
                                  </span>
                                </div>
                              ))}
                            </AdminList>
                          </details>
                        ) : null}
                        {!round.awayRecorded ? (
                          <p className="bw-muted bw-missed-round-note">
                            This round closed before away lists were kept, so it uses who is marked away right
                            now.
                          </p>
                        ) : null}
                      </div>
                    ))
                  ) : (
                    <p className="bw-muted">No round has finished yet.</p>
                  )}
                </div>
              </Pane>
            )}
            {adminSnapshot.status === "live" && (
              <Pane value="add" label="Add players">
                {" "}
                <div className="bw-card">
                  <div className="bw-card-title">Add players</div>
                  <p className="bw-muted">
                    Add someone mid-tournament. They can pick their name on /voting and vote in the current
                    round right away.
                  </p>
                  <label className="bw-field">
                    <span>Names</span>
                    <textarea
                      placeholder={"One name per line"}
                      rows={3}
                      value={rosterAddText}
                      onChange={(event) => setRosterAddText(event.target.value)}
                    />
                    <small>Paste one or more names. Existing roster names must stay unique.</small>
                  </label>
                  <div className="bw-btn-row">
                    <button
                      className="bw-btn bw-btn-lime"
                      disabled={rosterAddPending || !rosterAddText.trim()}
                      onClick={() => void addRosterMembersNow()}
                      type="button"
                    >
                      {rosterAddPending ? "Adding..." : "Add players"}
                    </button>
                  </div>
                </div>
              </Pane>
            )}
          </AdminTabs>
        </section>
      );
    }

    if (adminSection === "results") {
      return (
        <section className="bw-section-panel active">
          <div className="bw-panel-title">Results</div>
          <p className="bw-panel-sub">
            Choose a round and expand a matchup to see individual votes. Only open votes can be cleared.
          </p>
          <AdminTabs
            key="results"
            label="Results by round"
            initial={adminCurrentRound?.id ?? adminSnapshot.rounds.at(-1)?.id}
          >
            {" "}
            {adminSnapshot.rounds.map((round) => (
              <Pane key={round.id} value={round.id} label={round.label}>
                <div className="bw-card">
                  <div className="bw-card-title">
                    {round.label}
                    <span
                      className={`bw-tag ${round.status === "live" ? "bw-tag-lime" : round.status === "tiebreaker" ? "bw-tag-coral" : "bw-tag-muted"}`}
                    >
                      {ROUND_STATUS_LABEL[round.status]}
                    </span>
                  </div>
                  <AdminList
                    label="matchups"
                    size={3}
                    terms={round.matchups.map((m) =>
                      [matchupTitle(m), ...(m.adminVotes ?? []).map((v) => v.rosterMemberName)].join(" "),
                    )}
                  >
                    {round.matchups.map((matchup) => (
                      <div className="bw-admin-matchup-block" key={matchup.id}>
                        <div className="bw-matchup-name">{matchupTitle(matchup)}</div>
                        {renderResultBars(matchup)}
                        {matchup.adminVotes?.length ? (
                          <details className="bw-fold">
                            <summary>Individual votes ({matchup.adminVotes.length})</summary>
                            <AdminList
                              label="votes"
                              terms={matchup.adminVotes.map((v) => v.rosterMemberName + " " + v.entrantName)}
                              className="bw-admin-vote-list"
                            >
                              {matchup.adminVotes.map((voteEntry) => (
                                <div
                                  className="bw-admin-vote-item"
                                  key={`${matchup.id}-${voteEntry.rosterMemberId}`}
                                >
                                  <span>
                                    {voteEntry.rosterMemberName} voted for {voteEntry.entrantName}
                                  </span>
                                  {matchup.status === "live" ? (
                                    <button
                                      className="bw-btn bw-btn-outline"
                                      onClick={() =>
                                        clearVote(
                                          matchup.id,
                                          voteEntry.rosterMemberId,
                                          voteEntry.rosterMemberName,
                                        )
                                      }
                                      type="button"
                                    >
                                      Clear vote
                                    </button>
                                  ) : null}
                                </div>
                              ))}
                            </AdminList>
                          </details>
                        ) : null}
                      </div>
                    ))}
                  </AdminList>
                </div>
              </Pane>
            ))}
          </AdminTabs>
        </section>
      );
    }

    if (adminSection === "settings") {
      const isShutDown = adminSnapshot.status === "disabled";
      const liveRound = adminSnapshot.rounds.find((round) => round.status === "live") ?? null;
      return (
        <section className="bw-section-panel active">
          <div className="bw-panel-title">Settings</div>
          <p className="bw-panel-sub">Manage player access and tournament controls.</p>
          <AdminTabs key="settings" label="Tournament settings">
            <Pane value="publishing" label="Publishing">
              {" "}
              <div className="bw-card">
                <div className="bw-card-header-row">
                  <div className="bw-card-title">Publishing</div>
                  <span className={ADMIN_STATUS_TAG[workspaceStatus].className}>
                    {!isPublicSnapshot(snapshot) && snapshot.queued
                      ? "Queued"
                      : ADMIN_STATUS_TAG[workspaceStatus].label}
                  </span>
                </div>
                <p className="bw-muted">
                  {isShutDown
                    ? "Shut down. Players can't vote on it any more."
                    : isTestBracket
                      ? "A private test. Only people signed in to admin can vote, using the test link."
                      : adminSnapshot.isCurrentPublic
                        ? "This is the tournament players see at /voting."
                        : adminSnapshot.queued
                          ? "Queued for automatic launch. Publishing now replaces the current game immediately."
                          : "Players can't see this yet. Putting it on /voting replaces whatever is showing there now."}
                </p>
                <div className="bw-btn-row">
                  {!isTestBracket && !adminSnapshot.isCurrentPublic && !isShutDown ? (
                    <button className="bw-btn bw-btn-lime" onClick={makeCurrentPublicNow} type="button">
                      Put on /voting
                    </button>
                  ) : null}
                  {isTestBracket && displayTestUrl && !isShutDown ? (
                    <a className="bw-btn bw-btn-lime" href={displayTestUrl}>
                      Open test voting
                    </a>
                  ) : null}
                </div>
                <div className="bw-link-stack">
                  <div>
                    <span>{isTestBracket ? "Test voting link" : "Player link"}</span>
                    <code>
                      {isShutDown
                        ? "Not available (shut down)"
                        : isTestBracket
                          ? displayTestUrl
                          : adminSnapshot.isCurrentPublic
                            ? displayCurrentUrl
                            : "Not on /voting yet"}
                    </code>
                  </div>
                  {displayAdminUrl ? (
                    <div>
                      <span>Admin link</span>
                      <code>{displayAdminUrl}</code>
                    </div>
                  ) : null}
                </div>
              </div>
            </Pane>
            {liveRound && (
              <Pane value="round" label="Round controls">
                {" "}
                <div className="bw-card">
                  <div className="bw-card-title">Rounds</div>
                  <p className="bw-muted" suppressHydrationWarning>
                    {liveRound.label} closes on its own in <Countdown target={liveRound.endsAt} />. End it
                    early to close voting now with the votes cast so far. The next round opens at its
                    scheduled start: the next day&apos;s window for a daily tournament, or straight away if
                    rounds run back to back.
                  </p>
                  <div className="bw-btn-row">
                    <button className="bw-btn bw-btn-outline" onClick={advanceNow} type="button">
                      End {liveRound.label} now
                    </button>
                  </div>
                </div>
              </Pane>
            )}
            {(adminSnapshot.undo || !isShutDown) && (
              <Pane value="manage" label={adminSnapshot.undo ? "Undo & reset" : "Reset & shutdown"}>
                {" "}
                {adminSnapshot.undo ? (
                  <div className="bw-danger-card">
                    <div className="bw-danger-card-header">
                      <div>
                        <div className="bw-danger-card-title">
                          Undo the {adminSnapshot.undo.action === "restart" ? "restart" : "shut down"}
                        </div>
                        <div className="bw-danger-card-desc">
                          {adminSnapshot.undo.action === "restart" ? "Restarted" : "Shut down"}{" "}
                          {formatEasternDateTime(adminSnapshot.undo.at)}. Undo puts the tournament back
                          exactly as it was then; votes and name picks since then are lost.
                        </div>
                      </div>
                      <button
                        className="bw-btn bw-btn-outline"
                        disabled={adminActionPending}
                        onClick={() => void undoNow(adminSnapshot.undo!)}
                        type="button"
                      >
                        Undo
                      </button>
                    </div>
                  </div>
                ) : null}
                {!isShutDown ? (
                  <>
                    <div className="bw-card-title bw-settings-danger-title">Danger</div>
                    {adminSnapshot.status === "live" ? (
                      <div className="bw-danger-card">
                        <div className="bw-danger-card-header">
                          <div>
                            <div className="bw-danger-card-title">Reset all names</div>
                            <div className="bw-danger-card-desc">
                              Frees every name so everyone picks theirs again on /voting. Votes are kept. To
                              free one person, use Players.
                            </div>
                          </div>
                          <button
                            className="bw-btn bw-btn-danger"
                            onClick={resetVoterBindingsNow}
                            type="button"
                          >
                            Reset names
                          </button>
                        </div>
                      </div>
                    ) : null}
                    {adminSnapshot.status !== "completed" || isTestBracket ? (
                      <div className="bw-danger-card">
                        <div className="bw-danger-card-header">
                          <div>
                            <div className="bw-danger-card-title">Restart from round one</div>
                            <div className="bw-danger-card-desc">
                              Clears every vote and starts again from round one on a fresh schedule.
                            </div>
                          </div>
                          <button
                            className="bw-btn bw-btn-danger"
                            disabled={adminActionPending}
                            onClick={() => void restartNow()}
                            type="button"
                          >
                            Restart
                          </button>
                        </div>
                      </div>
                    ) : null}
                    <div className="bw-danger-card">
                      <div className="bw-danger-card-header">
                        <div>
                          <div className="bw-danger-card-title">
                            {isTestBracket ? "Discard this test" : "Shut down"}
                          </div>
                          <div className="bw-danger-card-desc">
                            {isTestBracket
                              ? "Turns the test off and keeps it out of history."
                              : "Stops voting and takes it off /voting. You can undo it from here afterwards."}
                          </div>
                        </div>
                        <button
                          className="bw-btn bw-btn-danger-solid"
                          disabled={adminActionPending}
                          onClick={() => void shutDownNow()}
                          type="button"
                        >
                          {isTestBracket ? "Discard" : "Shut down"}
                        </button>
                      </div>
                    </div>
                  </>
                ) : null}
              </Pane>
            )}
          </AdminTabs>
        </section>
      );
    }

    // Overview
    const openMatchups = (adminCurrentRound?.matchups ?? []).filter((matchup) => matchup.status === "live");
    const finalMatchup = adminSnapshot.rounds.at(-1)?.matchups[0];
    const championName =
      adminSnapshot.entrants.find((entrant) => entrant.id === finalMatchup?.winnerEntrantId)?.name ?? null;
    const nextStep = adminSnapshot.queued
      ? {
          title: "Queued for automatic launch",
          body: "This tournament will appear on the voting page at opening. Check the calendar for the schedule.",
        }
      : workspaceStatus === "shut-down"
        ? {
            title: "This tournament is shut down",
            body: "Players can't vote on it. Its results are still here.",
          }
        : workspaceStatus === "test"
          ? {
              title: "This is a private test",
              body: "Only people signed in to admin can vote, using the test link.",
              action: displayTestUrl ? (
                <a className="bw-btn bw-btn-lime" href={displayTestUrl}>
                  Open test voting
                </a>
              ) : null,
            }
          : workspaceStatus === "finished"
            ? {
                title: championName ? `Finished. ${championName} won.` : "Finished",
                body: "Every round is done.",
                action: (
                  <button
                    className="bw-btn bw-btn-outline"
                    onClick={() => setAdminSection("results")}
                    type="button"
                  >
                    See results
                  </button>
                ),
              }
            : workspaceStatus === "running"
              ? {
                  title: "Players can't see this yet",
                  body: "It isn't on /voting. Put it there when you're ready.",
                  action: (
                    <button className="bw-btn bw-btn-lime" onClick={makeCurrentPublicNow} type="button">
                      Put on /voting
                    </button>
                  ),
                }
              : null;

    return (
      <section className="bw-section-panel active">
        <div className="bw-panel-title">Overview</div>
        <p className="bw-panel-sub">
          {!isPublicSnapshot(snapshot) && snapshot.queued
            ? "Queued"
            : ADMIN_STATUS_TAG[workspaceStatus].label}
          {adminCurrentRound ? ` · ${adminCurrentRound.label}` : ""}
          {adminSnapshot.rounds.length
            ? ` · ${adminSnapshot.rounds.length} round${adminSnapshot.rounds.length === 1 ? "" : "s"}`
            : ""}
        </p>

        {nextStep ? (
          <div className="bw-watch-flag bw-next-step">
            <div>
              <div className="bw-watch-flag-title">{nextStep.title}</div>
              <p className="bw-muted">{nextStep.body}</p>
            </div>
            {"action" in nextStep && nextStep.action ? (
              <div className="bw-btn-row">{nextStep.action}</div>
            ) : null}
          </div>
        ) : null}

        {adminSnapshot.status === "live" ? (
          <div className="bw-stats-row">
            <div className="bw-stat-card">
              <div className="bw-stat-val lime">{snapshot.currentRoundUniqueVoters}</div>
              <div className="bw-stat-label">Finished voting</div>
            </div>
            <div className="bw-stat-card">
              <div className="bw-stat-val coral">{pendingRosterCount}</div>
              <div className="bw-stat-label">Still to vote</div>
            </div>
            <div className="bw-stat-card">
              <div className="bw-stat-val">{turnout}%</div>
              <div className="bw-stat-label">Turnout</div>
            </div>
            <div className="bw-stat-card">
              <div className="bw-stat-val gold" suppressHydrationWarning>
                {adminCurrentRound?.status === "tiebreaker" ? (
                  "Tie"
                ) : adminCurrentRound && hydrated ? (
                  <Countdown
                    target={
                      adminCurrentRound.status === "upcoming"
                        ? adminCurrentRound.startsAt
                        : adminCurrentRound.endsAt
                    }
                  />
                ) : (
                  "-"
                )}
              </div>
              <div className="bw-stat-label">
                {adminCurrentRound?.status === "tiebreaker"
                  ? "Waiting for you to pick a winner"
                  : adminCurrentRound?.status === "upcoming"
                    ? "Until voting opens"
                    : "Until this round closes"}
              </div>
            </div>
          </div>
        ) : null}

        {!isTestBracket && adminSnapshot.isCurrentPublic && adminSnapshot.status !== "disabled" ? (
          <div className="bw-card bw-player-link">
            <div className="bw-card-title">Player link</div>
            <div className="bw-link-stack">
              <div>
                {adminCurrentRound?.status === "live" && adminSnapshot.isCurrentPublic && (
                  <Reminder title={snapshot.title} deadline={adminCurrentRound.endsAt} />
                )}
                <span>Share this with players</span>
                <code>{displayCurrentUrl}</code>
              </div>
            </div>
          </div>
        ) : null}
        <div className="bw-card">
          <div className="bw-card-title">
            {openMatchups.length ? `Open for voting (${openMatchups.length})` : "Open for voting"}
          </div>
          {openMatchups.length ? (
            <AdminList size={3} label="open matchups" terms={openMatchups.map((m) => matchupTitle(m))}>
              {openMatchups.map((matchup) => (
                <div className="bw-admin-matchup-block" key={matchup.id}>
                  <div className="bw-matchup-name">{matchupTitle(matchup)}</div>
                  {renderResultBars(matchup)}
                </div>
              ))}
            </AdminList>
          ) : (
            <p className="bw-muted">Nothing is open for voting right now. {currentRoundBanner.body}</p>
          )}
        </div>
      </section>
    );
  }

  if (mode === "admin") {
    return (
      <div className="bw-admin-app">
        <AdminTopNav active="workspace" />
        <div className="bw-admin-main">
          <aside className="bw-sidebar">
            <Link className="bw-sidebar-back" href="/admin">
              &larr; All tournaments
            </Link>
            <div className="bw-sidebar-tournament">
              <div className="bw-sidebar-tournament-title">{snapshot.title}</div>
              <span className={ADMIN_STATUS_TAG[workspaceStatus].className}>
                {!isPublicSnapshot(snapshot) && snapshot.queued ? "Queued" : ADMIN_STATUS_TAG[workspaceStatus].label}
              </span>
            </div>
            {ADMIN_SECTION_LABELS.map(([section, label]) => (
              <a
                aria-current={adminSection === section ? "page" : undefined}
                className={`bw-sidebar-link ${adminSection === section ? "active" : ""}`}
                href={adminWorkspacePath(snapshot.id, section)}
                key={section}
                onClick={(event) => {
                  // Plain clicks switch in place; ctrl/cmd-click still opens a new tab.
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) {
                    return;
                  }
                  event.preventDefault();
                  setAdminSection(section);
                }}
              >
                <span>{label}</span>
                {section === "live" ? <span className="bw-sidebar-live-dot" /> : null}
                {section === "watch" && voteWatchAlertCount > 0 ? (
                  <span className="bw-tag bw-tag-coral">{voteWatchAlertCount}</span>
                ) : null}
              </a>
            ))}
          </aside>
          <main className="bw-admin-content">
            {error ? (
              <p role="alert" className="bw-error-text">
                {error}
              </p>
            ) : null}
            {renderTieBreakerPanel()}
            {renderAdminSection()}
          </main>
        </div>
      </div>
    );
  }

  if (mode === "history") {
    return (
      <div className="bw-vote-app">
        <nav className="bw-public-nav" aria-label="Tournament archive">
          <div className="bw-nav-logo">
            Bored<span>@Work</span>
          </div>
          <div className="bw-nav-topic">Past Tournament</div>
          <Link className="bw-nav-identity" href="/">
            Back home
          </Link>
        </nav>
        <main className="bw-page">
          <header className="bw-topic-header">
            <div className="bw-topic-round-badge">Archive</div>
            <h1 className="bw-topic-title">{snapshot.title}</h1>
            <p className="bw-topic-meta">
              Champion: {champion ?? "TBD"} · {voteLabel(snapshot.totalVotes, true)}
            </p>
            <p className="bw-topic-meta">{currentRoundBanner.body}</p>
          </header>
          {isPublicSnapshot(snapshot) && <PlayerTools game={snapshot} />}
          {renderBracketBoard()}
        </main>
      </div>
    );
  }

  return (
    <div className="bw-vote-app">
      {mode === "public" && identityPickerOpen && snapshot.status === "live" ? (
        <div
          className="bw-modal-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setIdentityPickerOpen(false);
            }
          }}
          role="presentation"
        >
          <section
            aria-labelledby="identity-modal-title"
            aria-modal="true"
            className="bw-modal"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setIdentityPickerOpen(false);
              }
            }}
            role="dialog"
          >
            <div className="bw-modal-head">
              <div className="bw-modal-title" id="identity-modal-title">
                {hasConfirmedName ? "You're voting as" : "Who are you?"}
              </div>
              <button
                aria-label="Close"
                autoFocus
                className="bw-modal-close"
                onClick={() => setIdentityPickerOpen(false)}
                type="button"
              >
                ×
              </button>
            </div>
            {hasConfirmedName ? (
              <>
                <p className="bw-modal-name">{selectedRosterMemberDisplayName}</p>
                <p className="bw-modal-sub">
                  Your name is locked to this device so nobody can vote twice. If this isn&apos;t you, ask the organiser
                  to free the name, then pick yours.
                </p>
                <button className="bw-btn bw-btn-lime" onClick={() => setIdentityPickerOpen(false)} type="button">
                  Back to voting
                </button>
              </>
            ) : (
              <>
                <p className="bw-modal-sub">
                  {identityReady
                    ? "Pick your name to vote. Scroll through the list to see more names."
                    : "Connecting to the tournament…"}
                </p>
                {error && (
                  <p className="bw-error-text" role="alert">
                    {error}
                  </p>
                )}
                {pickableRosterMembers.length ? (
                  <div className="bw-modal-roster" aria-label="Available names" role="group">
                    {pickableRosterMembers.map((member) => (
                      <button
                        className={`bw-roster-btn ${
                          member.isYou || member.name === selectedRosterMemberName ? "selected" : ""
                        }`}
                        key={member.name}
                        disabled={!identityReady}
                        onClick={() => void handleRosterSelection(member.name)}
                        type="button"
                      >
                        {member.name}
                        {member.isYou ? " (you)" : ""}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="bw-modal-sub">Every name has been picked on another device.</p>
                )}
                <p className="bw-modal-footnote">
                  Name missing? It may be in use on another device. Ask the organiser to free it up.
                </p>
              </>
            )}
          </section>
        </div>
      ) : null}

      <nav className="bw-public-nav" aria-label="Tournament">
        <Link className="bw-nav-logo" href="/">
          Bored<span>@Work</span>
        </Link>
        <div className="bw-nav-topic">{snapshot.title}</div>
        {snapshot.status === "live" && (
          <button className="bw-nav-identity" onClick={() => setIdentityPickerOpen(true)} type="button">
            <span className="bw-nav-avatar">{selectedRosterMemberDisplayName?.slice(0, 1) ?? "?"}</span>
            <span>{selectedRosterMemberDisplayName ?? "Choose name"}</span>
          </button>
        )}
      </nav>

      <main className="bw-page">
        <header className="bw-topic-header">
          <div className="bw-topic-round-badge">
            <span className="bw-round-dot" />
            {isTestBracket ? "Test Mode · " : ""}
            {currentRound ? currentRound.label : "Final results"}
          </div>
          <h1 className="bw-topic-title">{snapshot.title}</h1>
          <p className="bw-topic-meta">
            {snapshot.entrants.length} contenders ·{" "}
            {currentRound
              ? `${snapshot.currentRoundUniqueVoters} / ${eligiblePlayers} finished voting`
              : voteLabel(snapshot.totalVotes)}
          </p>
          {isPublicSnapshot(snapshot) &&
            currentRound &&
            "overtime" in currentRound &&
            currentRound.overtime &&
            activeMatchups.length > 0 && <p className="bw-ballot-progress">First vote decides each tie.</p>}
          {activeMatchups.length > 0 && <p className="bw-topic-meta">{currentRoundBanner.body}</p>}
          {activeMatchups.length > 0 &&
            selectedRosterMemberName &&
            isPublicSnapshot(snapshot) &&
            !snapshot.selectedRosterMemberAway && (
              <p className="bw-ballot-progress" role="status">
                {activeMatchups.every((m) => !m.voteState.canVote)
                  ? "All your votes are in for this round."
                  : activeMatchups.length === 1
                    ? "Choose your favourite"
                    : `${activeMatchups.filter((m) => !m.voteState.canVote).length} of ${activeMatchups.length} picks saved`}
              </p>
            )}
        </header>

        {error ? <p className="bw-error-text">{error}</p> : null}
        {isPublicSnapshot(snapshot) && (
          <PlayerTools
            key={snapshot.run + snapshot.selectedRosterMemberName}
            game={snapshot}
            onSaved={(data) => {
              // Reject pre-save responses. Replay an in-flight refresh so we
              // still receive unrelated changes, such as a host restart.
              generation.current++;
              lastEtagRef.current = null;
              if (busy.current) queued.current = true;
              setSnapshot((current) =>
                isPublicSnapshot(current) && current.run === snapshot.run &&
                current.selectedRosterMemberName === snapshot.selectedRosterMemberName
                  ? { ...current, ...data }
                  : current
              );
            }}
          />
        )}
        {isPublicSnapshot(snapshot) && snapshot.selectedRosterMemberAway ? (
          <p className="bw-away-note" role="status">
            You&apos;re marked as away, so voting is switched off for you right now. If you&apos;re around and want to
            vote, ask the organiser to switch you back on.
          </p>
        ) : null}

        {activeMatchups.length ? (
          activeMatchups.map((matchup) => renderPublicVote(matchup as PublicBracketSnapshotMatchup))
        ) : (
          <section className="bw-vote-section">
            {!champion && (
              <div className="bw-vote-prompt">{champion ? `Champion · ${champion}` : currentRoundBanner.title}</div>
            )}
            <p className="bw-muted bw-empty-message">{currentRoundBanner.body}</p>
          </section>
        )}

        <div className="bw-section-divider">
          <div className="bw-section-divider-line" />
          <div className="bw-section-divider-label">Full Bracket</div>
          <div className="bw-section-divider-line" />
        </div>

        {renderBracketBoard()}
      </main>
    </div>
  );
}
