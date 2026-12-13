import { nanoid } from "nanoid";
import { updateStore } from "./store";
import { hashValue } from "./utils";
import type { BracketRecord } from "./types";
export async function restorePrivateCopy(source: BracketRecord) {
  const game = structuredClone(source);
  game.id = nanoid();
  game.title = "Recovered · " + game.title;
  game.kind = "test";
  game.queued = false;
  game.isCurrentPublic = false;
  game.adminTokenHash = hashValue(nanoid(32));
  game.publicToken = nanoid(16);
  game.voterBindings = {};
  delete game.memberClaims;
  delete game.undo;
  await updateStore((store) => ({ ...store, brackets: [...store.brackets, game] }));
  return "/admin/t/" + game.id + "/overview";
}
