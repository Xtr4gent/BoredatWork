import { validOffice, type Office } from "@/lib/workquiz/office";
import { updateStore } from "@/lib/workquiz/store";

export async function POST(request: Request) {
  const input: Office = await request.json().catch(() => null);
  if (!validOffice(input))
    return Response.json(
      { error: "Check your hours, spelling, duplicate names, closures and limits." },
      { status: 400 },
    );
  let saved = false;
  await updateStore((store) => {
    if ((store.office?.revision ?? 0) === input.revision) {
      store.office = { ...input, revision: input.revision + 1 };
      saved = true;
    }
    return store;
  }, "metadata");
  return saved
    ? Response.json({ ok: true })
    : Response.json({ error: "Settings changed elsewhere. Reload before saving." }, { status: 409 });
}
