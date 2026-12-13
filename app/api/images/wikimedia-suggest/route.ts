import { readStore, reservePhotoSearch } from "@/lib/workquiz/store";
import { NextResponse } from "next/server";

import { suggestEntrantPhotos } from "@/lib/workquiz/photo-scraper";

export async function POST(request: Request) {
  const body = (await request.json()) as {
    names?: string[];
    skipCache?: boolean;
    searchVariant?: "default" | "alt";
  };
  if (!Array.isArray(body.names)) {
    return NextResponse.json({ error: "Names must be an array." }, { status: 400 });
  }

  const names = body.names.map((name) => String(name ?? "").trim());
  if (!names.length) {
    return NextResponse.json({ error: "Add at least one entrant name." }, { status: 400 });
  }

  if (names.length > 128) {
    return NextResponse.json({ error: "Too many names in one request." }, { status: 400 });
  }

  // Batch search is free. Only a deliberate single-photo retry may spend a credit.
  const retry = body.searchVariant === "alt" && names.length === 1;
  const ceiling = Number(process.env.WORKQUIZ_DAILY_PHOTO_LIMIT ?? 20);
  const limit = retry ? Math.min(ceiling,(await readStore("metadata")).office?.photoLimit ?? ceiling) : 0;
  const suggestions = await suggestEntrantPhotos(names, {
    serperApiKey: retry ? process.env.SERPER_API_KEY : null,
    reserveSearch: async () => Number.isSafeInteger(limit) && limit > 0 && await reservePhotoSearch(limit).catch(() => false),
    skipCache: retry,
    searchVariant: body.searchVariant === "alt" ? "alt" : "default",
  });
  return NextResponse.json({ suggestions });
}
