import fs from "node:fs";
import path from "node:path";
import { ensureStore, updateStore } from "@/lib/workquiz/store";
import type { StoreShape } from "@/lib/workquiz/types";

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
  const source = process.argv[2] ?? path.join(process.cwd(), "data", "workquiz.json");
  const parsed = JSON.parse(fs.readFileSync(source, "utf8"));
  const store: StoreShape = parsed?.kind === "boredatwork-backup" && parsed.version === 1 ? parsed.store : parsed;
  if (!Array.isArray(store?.brackets) || !store.brackets.length) throw new Error("Expected a nonempty tournament backup.");
  await ensureStore();
  await updateStore((current) => {
    if (current.brackets.length || current.adminSessionsValidAfter) {
      throw new Error("Restore requires an empty database. Existing tournaments were left intact.");
    }
    return store;
  });
  console.log(`Imported ${store.brackets.length} tournaments.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Import failed");
  process.exitCode = 1;
}).finally(() => globalThis.__workquizPgPool?.end());
