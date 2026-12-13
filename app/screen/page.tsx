import { advanceReadyBrackets, buildPublicSnapshot, findCurrentPublicBracket } from "@/lib/workquiz/bracket";
import { readStore } from "@/lib/workquiz/store";
import { Display } from "@/components/Display";
export const dynamic = "force-dynamic";
export default async function Screen() {
  await advanceReadyBrackets();
  const [game, { office }] = await Promise.all([findCurrentPublicBracket(), readStore("metadata")]);
  const view = game ? buildPublicSnapshot(game) : null;
  const round = view?.rounds.find((r) => r.status !== "closed");
  return (
    <Display
      office={office?.name ?? "Bored@Work"}
      title={view?.title ?? "Between tournaments"}
      voters={view?.currentRoundUniqueVoters ?? 0}
      eligible={view?.eligiblePlayers ?? 0}
      winner={view?.rounds.at(-1)?.matchups[0]?.winnerName ?? null}
      phase={round?.status}
      at={round?.status === "live" ? round.endsAt : round?.startsAt}
      rounds={
        view?.rounds.map((r) => ({
          label: r.label,
          games: r.matchups
            .filter((m) => m.entrantA || m.entrantB)
            .map((m) => ({ a: m.entrantA?.name, b: m.entrantB?.name, winner: m.winnerName })),
        })) ?? []
      }
    />
  );
}
