import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { AdminList, AdminTabs, Pane } from "@/components/AdminViews";
import { TournamentBrowser } from "@/components/TournamentBrowser";
import type { AdminTournamentSummary } from "@/lib/workquiz/types";

test("admin tabs mount one available panel and link each control to a panel", () => {
  const children = ["first", "second"].map((value) =>
    h(Pane, { key: value, value, label: value, children: "Content " + value }),
  );
  const html = render(h(AdminTabs, { label: "Tools", children, initial: "second" }));
  assert.match(html, /Content second/);
  assert.doesNotMatch(html, /Content first/);
  assert.equal(html.match(/aria-selected="true"/g)?.length, 1);
  const controls = Array.from(html.matchAll(/aria-controls="([^"]+)"/g), (m) => m[1]);
  assert.equal(controls.length, 2);
  controls.forEach((id) => assert(html.includes('id="' + id + '"')));
  assert.match(render(h(AdminTabs, { label: "Tools", children, initial: "absent" })), /Content first/);
});
test("large lists start with only one searchable page of rows", () => {
  const terms = Array.from({ length: 18 }, (_, i) => "Player " + i);
  const html = render(
    h(AdminList, { label: "players", terms, size: 4, children: terms.map((s) => h("div", { key: s }, s)) }),
  );
  assert.match(html, /Search players/);
  assert.match(html, /1–4 of 18/);
  assert.match(html, /Next players/);
  assert.match(html, /Player 3/);
  assert.doesNotMatch(html, /Player 4/);
});
test("the dashboard defaults to the first populated group and separates scheduled and private games", () => {
  const first: AdminTournamentSummary = {
    id: "1",
    title: "Scheduled example",
    kind: "public",
    status: "running",
    queued: true,
    isOnVoting: false,
    startsAt: null,
    createdAt: "",
    currentRoundLabel: null,
    roundCount: 2,
    entrantCount: 4,
    playerCount: 12,
    championName: null,
  };
  const html = render(
    h(TournamentBrowser, {
      tournaments: [
        first,
        { ...first, id: "2", queued: false, title: "Private example", kind: "test", status: "test" },
      ],
    }),
  );
  assert.match(html, /Scheduled example/);
  assert.doesNotMatch(html, /Private example/);
  assert.match(html, /Active<span>0/);
  assert.match(html, /Tests<span>1/);
});
