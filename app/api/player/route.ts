import { getBrowserToken } from "@/lib/workquiz/auth";
import { rosterMemberIdForBrowser } from "@/lib/workquiz/voter";
import { updateStore } from "@/lib/workquiz/store";
import { buildPublicSnapshot } from "@/lib/workquiz/bracket";

export async function POST(req: Request) {
  const input = await req.json().catch(() => null);
  const token = await getBrowserToken();
  if (
    !token ||
    typeof input?.id !== "string" ||
    typeof input.value !== "string" ||
    input.value.length > 240 ||
    !input.value.trim()
  )
    return Response.json({ error: "Select your name and enter a choice." }, { status: 400 });
  let viewer: string | null = null;
  const store = await updateStore((store) => {
    const game = store.brackets.find(
      (g) => g.isCurrentPublic && g.kind !== "test" && g.id === input.id && g.status !== "disabled",
    );
    if (!game) return store;
    const id = rosterMemberIdForBrowser(game, token);
    if (!id || !game.rosterMembers.some((m) => m.id === id && !m.away)) return store;
    if (input.action === "suggest") {
      game.suggestions ??= {};
      game.suggestions[id] = input.value.trim();
    } else if (input.action === "predict") {
      const pick = game.entrants.find((e) => e.name === input.value);
      const first = game.rounds[0];
      if (
        !pick ||
        game.predictions?.[id] ||
        game.status !== "live" ||
        first.overtime ||
        Date.now() >= Date.parse(first.endsAt) ||
        first.matchups.some((m) => m.votes.some((v) => v.rosterMemberId === id))
      )
        return store;
      game.predictions ??= {};
      game.predictions[id] = pick.id;
    } else return store;
    viewer = id;
    return store;
  }, "current");
  const game = store.brackets.find((g) => g.id === input.id);
  if (!game || !viewer)
    return Response.json(
      { error: "This choice is unavailable. Refresh to see the latest round." },
      { status: 409 },
    );
  const view = buildPublicSnapshot(game, { rosterMemberId: viewer });
  return Response.json({ prediction: view.prediction, suggestion: view.suggestion });
}
