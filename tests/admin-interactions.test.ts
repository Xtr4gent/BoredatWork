import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const executablePath =
  process.env.CHROME_PATH ||
  [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    chromium.executablePath(),
  ].find((path) => existsSync(path));

test(
  "admin tabs move focus, retain office edits and page filtered rows",
  {
    skip: executablePath ? false : "Set CHROME_PATH to run the local browser test",
    timeout: 30000,
  },
  async () => {
    // Bundle only the real client controls into a blank page. No server or admin login.
    const bundle = await build({
      stdin: {
        loader: "tsx",
        resolveDir: process.cwd(),
        contents:
          'import {createRoot} from "react-dom/client";' +
          'import {OfficeControls} from "./components/OfficeControls";' +
          'import {AdminList} from "./components/AdminViews";' +
          'import {defaults} from "./lib/workquiz/office";' +
          'const names=["Blue 1","Red 1","Blue 2","Red 2","Blue 3","Red 3"];' +
          'createRoot(document.body).render(<main className="bw-admin-app"><section className="bw-admin-content">' +
          '<OfficeControls initial={{...defaults,directory:[{name:"Alice",group:"A",away:false}]}} used={0} ceiling={20} bytes={0}/>' +
          '<AdminList size={2} terms={names} label="players">{names.map(n=><p key={n}>{n}</p>)}</AdminList>' +
          "</section></main>);",
      },
      bundle: true,
      write: false,
      jsx: "automatic",
      platform: "browser",
    });
    const browser = await chromium.launch({ executablePath, headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 375, height: 840 } });
      page.setDefaultTimeout(3500);
      await page.route("**/*", (route) => route.abort());
      await page.setContent("<!doctype html><html><head></head><body></body></html>");
      await page.addStyleTag({ path: "app/globals.css" });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const name = page.getByRole("textbox", { name: "Name 1" });
      await name.fill("Jordan");
      await page.getByRole("tab", { name: /Directory/ }).press("ArrowRight");
      const selected = page.locator("[role=tab][aria-selected=true]");
      assert.equal(await selected.innerText(), "Game defaults");
      assert(await selected.evaluate((t) => t === document.activeElement));
      await selected.press("End");
      assert.equal(await selected.innerText(), "Costs");
      await selected.press("ArrowRight");
      assert.equal(await name.inputValue(), "Jordan");
      const search = page.getByRole("searchbox", { name: "Search players" });
      await search.fill("Blue");
      await page.getByLabel("Next players").click();
      assert.deepEqual(await page.getByText(/^(Red|Blue) [0-9]$/).allTextContents(), ["Blue 3"]);
      await search.fill("Red");
      assert.deepEqual(await page.getByText(/^(Red|Blue) [0-9]$/).allTextContents(), ["Red 1", "Red 2"]);
      assert.equal(
        await page.locator(".bw-admin-content").evaluate((el) => getComputedStyle(el).paddingLeft),
        "16px",
      );
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    } finally {
      await browser.close();
    }
  },
);
