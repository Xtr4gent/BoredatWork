import { readStore } from "@/lib/workquiz/store";
import LandingPageClient from "@/components/LandingPageClient";
import { getOverview } from "@/lib/workquiz/bracket";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const { current, history } = await getOverview();
  const { office } = await readStore("metadata");
  return <LandingPageClient office={office?.name ?? "Bored@Work"} initial={current} pastTopics={history} />;
}
