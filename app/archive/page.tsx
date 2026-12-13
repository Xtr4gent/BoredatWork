import { archiveSummaries } from "@/lib/workquiz/store";
import { Archive } from "@/components/Archive";
export const dynamic = "force-dynamic";
export default async function Page() {
  return <Archive games={await archiveSummaries()} />;
}
