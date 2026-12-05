// Browser smoke test for the practice mode. Needs Playwright + Chromium.
// Setup: copy games.js, bots.js and smoke-harness.html (rename it harness.html) into one folder next to this file.
// Run:   PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers node smoke.js
// It serves bots.js locally (no network), opens the Games panel, plays Tic-Tac-Toe, Rock Paper Scissors and Connect 4 to the result screen,
// checks Play again / Leave, starts Chess (as Black, bot moves first) and Checkers, and checks that quests were never told about a practice game.
// NOTE: wait ~2.6 s after load before starting a game: the app's 2 s id check resets myGid once on first run (a harness artefact only).
const { chromium } = require("playwright");
const path = require("path"), fs = require("fs");
(async () => {
  const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome", args: ["--no-sandbox", "--allow-file-access-from-files"] });
  const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
  const logs = []; page.on("pageerror", e => logs.push("PAGEERR " + e.message)); page.on("console", m => { if (m.type() === "error") logs.push("CONSOLE " + m.text()); });
  await page.route("**/bots.js*", r => r.fulfill({ status: 200, contentType: "application/javascript", body: fs.readFileSync("bots.js", "utf8") }));
  await page.route("**/vus-orcin.vercel.app/**", r => r.abort());
  await page.goto("file://" + path.resolve("harness.html"));
  const text = async () => (await page.locator("#gamesPane").innerText()).replace(/\s+/g, " ");
  await page.evaluate(() => { const b = [...document.querySelectorAll("#rail button")].find(x => x.id !== "navCrate"); b.click(); });
  await page.waitForTimeout(2600);
  const card = () => [...document.querySelectorAll(".gm-card")].find(c => c.querySelector("h3").textContent.startsWith("Practice"));
  let t = await text(); console.log("LOBBY has practice card:", /Practice against a bot/.test(t));
  async function start(game, lvl, extra) {
    await page.evaluate(([game]) => { const c = [...document.querySelectorAll(".gm-card")].find(c => c.querySelector("h3").textContent.startsWith("Practice")); const gs = [...c.querySelectorAll("select")].find(s => [...s.options].some(o => o.value === "ck")); gs.value = game; gs.onchange(); }, [game]);
    await page.waitForTimeout(100);
    await page.evaluate(([lvl]) => { const c = [...document.querySelectorAll(".gm-card")].find(c => c.querySelector("h3").textContent.startsWith("Practice")); const ls = [...c.querySelectorAll("select")].find(s => [...s.options].some(o => /Bot level/.test(o.textContent))); ls.value = String(lvl); ls.onchange(); }, [lvl]);
    if (extra) await page.evaluate(extra);
    await page.evaluate(() => { const c = [...document.querySelectorAll(".gm-card")].find(c => c.querySelector("h3").textContent.startsWith("Practice")); [...c.querySelectorAll("button")].find(b => /Start practice/.test(b.textContent)).click(); });
    await page.waitForTimeout(500);
  }
  const back = () => page.evaluate(() => { [...document.querySelectorAll("#gamesPane button")].find(b => /Back to games/.test(b.textContent)).click(); });
  await start("ttt", 2);
  for (let i = 0; i < 40; i++) { if (await page.locator(".gm-done").count()) break; const c = page.locator(".gm-cell:not([disabled])"); if (await c.count()) { try { await c.first().click({ timeout: 500 }); } catch (e) {} } await page.waitForTimeout(700); }
  console.log("TTT end:", (await text()).slice(0, 220)); await back(); await page.waitForTimeout(200);
  await start("rps", 1);
  for (let i = 0; i < 40; i++) { if (await page.locator(".gm-done").count()) break; const b = page.locator(".gm-rpsb:not([disabled])"); if (await b.count()) { try { await b.first().click({ timeout: 500 }); } catch (e) {} } await page.waitForTimeout(1500); }
  console.log("RPS end:", (await text()).slice(0, 260)); await back(); await page.waitForTimeout(200);
  await start("c4", 0);
  for (let i = 0; i < 60; i++) { if (await page.locator(".gm-done").count()) break; const d = page.locator(".gm-disc:not([disabled])"); if (await d.count()) { try { await d.nth(i % 7).click({ timeout: 400 }); } catch (e) {} } await page.waitForTimeout(800); }
  console.log("C4 end:", (await text()).slice(0, 200));
  const again = await page.locator("button", { hasText: "Play again" }).count(); console.log("Play again button:", again);
  if (again) { await page.locator("button", { hasText: "Play again" }).click(); await page.waitForTimeout(500); console.log("After play again:", (await text()).slice(0, 140)); }
  await page.locator("button", { hasText: "Leave game" }).click(); await page.waitForTimeout(200);
  await page.evaluate(() => { const ok = [...document.querySelectorAll("button")].find(b => b.textContent === "Leave"); if (ok) ok.click(); });
  await page.waitForTimeout(300); console.log("After leave -> lobby:", /Practice against a bot/.test(await text()));
  await start("ch", 1, () => { const c = [...document.querySelectorAll(".gm-card")].find(c => c.querySelector("h3").textContent.startsWith("Practice")); const s = [...c.querySelectorAll("select")].find(x => [...x.options].some(o => o.value === "black")); s.value = "black"; s.onchange(); });
  await page.waitForTimeout(2500); console.log("Chess (me Black) after 2.5s:", (await text()).slice(0, 220));
  await page.evaluate(() => { [...document.querySelectorAll("#gamesPane button")].find(b => /Leave game/.test(b.textContent)).click(); });
  await page.waitForTimeout(200); await page.evaluate(() => { const ok = [...document.querySelectorAll("button")].find(b => b.textContent === "Leave"); if (ok) ok.click(); });
  await page.waitForTimeout(300);
  await start("ck", 1); await page.waitForTimeout(500); console.log("Checkers screen:", (await text()).slice(0, 200));
  console.log("quest reports from practice games (must be 0):", await page.evaluate(() => window.__quest));
  console.log("page errors (the 2 'Failed to load resource' lines are the blocked game-server probe):", JSON.stringify(logs.concat(await page.evaluate(() => window.__errs))));
  await browser.close();
})().catch(e => { console.log("HARNESS FAIL", e); process.exit(1); });
