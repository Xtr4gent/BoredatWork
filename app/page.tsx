import LandingPageClient from "@/components/LandingPageClient";
import { getOverview } from "@/lib/workquiz/bracket";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const { current, history } = await getOverview();
  return <LandingPageClient initialIsLive={current?.live ?? false} initialTitle={current?.title ?? null} pastTopics={history} />;
}
