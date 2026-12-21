// Serve the same layout as Pages, including its repository prefix, without deploying.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { unzipSync } from "fflate";

const root = mkdtempSync(path.join(tmpdir(), "pages-smoke-"));
const site = path.join(root, "loop-generator");
const files = execFileSync("git", ["ls-files", "-z", "site"], { cwd: "..", encoding: "utf8" }).split("\0").filter(Boolean);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".gif": "image/gif" };
const server = createServer((req, res) => {
  try {
    let file = path.join(root, new URL(req.url, "http://localhost").pathname);
    if (file.endsWith(path.sep)) file += "index.html";
    if (!file.startsWith(site + path.sep)) throw Error();
    const data = readFileSync(file);
    res.writeHead(200, { "Content-Type": types[path.extname(file)] ?? "application/octet-stream" });
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
let browser;
try {
  for (const file of files) {
    const out = path.join(site, path.relative("site", file));
    mkdirSync(path.dirname(out), { recursive: true });
    copyFileSync(path.join("..", file), out);
  }
  cpSync("dist", path.join(site, "course"), { recursive: true });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port + "/loop-generator/";
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("response", r => { if (r.status() >= 400 && !r.url().endsWith("favicon.ico")) errors.push(r.url()); });
  const links = new Set();
  for (const file of files.filter(f => f.endsWith(".html"))) {
    await page.goto(base + path.relative("site", file));
    if (file.startsWith("site/docs/") && file.endsWith(".html")) {
      const tocLinks = await page.locator('.docs-toc a[href^="#"]').evaluateAll(nodes => nodes.map(a => a.hash.slice(1)));
      const sections = await page.locator("main h2[id]").evaluateAll(nodes => nodes.map(h => h.id));
      assert.deepEqual(tocLinks, sections, file + " sidebar should follow section order");
    }
    for (const link of await page.locator("a[href], img[src], link[href], script[src]").evaluateAll(nodes =>
      nodes.map(n => n.href || n.src))) {
      if (link?.startsWith(base)) links.add(link);
    }
  }
  for (const link of links) {
    const url = new URL(link);
    const file = path.join(root, url.pathname, url.pathname.endsWith("/") ? "index.html" : "");
    const data = readFileSync(file);
    if (url.hash && !url.hash.startsWith("#/")) assert(data.includes('id="' + url.hash.slice(1) + '"'), link);
  }
  const btn = name => page.getByRole("button", { name });
  const lesson = async id => {
    await page.goto(base + "course/#/" + id);
    await page.locator('a[aria-current="step"][href="#/' + id + '"]').waitFor();
  };
  await lesson("big-picture");
  const lessonIds = await page.locator(".rail nav a").evaluateAll(nodes => nodes.map(a => a.hash.slice(2)));
  assert.equal(lessonIds.length, 8);
  for (const id of lessonIds) {
    await lesson(id);
    const guide = await page.locator(".eyeline a").getAttribute("href");
    const url = new URL(guide, page.url());
    assert(url.href.startsWith(base + "docs/"));
    assert(readFileSync(path.join(root, url.pathname), "utf8").includes('id="' + url.hash.slice(1) + '"'), url.href);
    await page.locator(".preparation summary").waitFor();
  }
  await lesson("evaluator-design");
  const status = async text => page.locator(".prepare-result strong").getByText(text, { exact: true }).waitFor();
  await status("needs-review");
  await page.getByLabel(/Require zero waits/).check();
  await status("ready");
  await page.getByLabel(/Simulate missing runner/).check();
  await status("error");
  await page.locator(".preparation summary").click();
  for (const [id, expected] of [["fixtures", "ready"], ["evaluator-design", "needs-review"]]) {
    await page.locator('.rail a[href="#/' + id + '"]').click();
    await status(expected);
    assert.equal(await page.getByLabel(/Require zero waits/).isChecked(), id === "fixtures");
    assert.equal(await page.getByLabel(/Simulate missing runner/).isChecked(), false);
  }
  await btn("Build it yourself").click();
  await page.reload();
  await page.getByRole("button", { name: "Build it yourself", pressed: true }).waitFor();
  await btn("Delegate with skills").click();
  await lesson("capstone");
  await page.getByText("Joining at this lesson?").click();
  await btn("Load earlier settings").click();
  await page.getByText(/Try this with your agent/).first().click();
  async function download(name) {
    const pending = page.waitForEvent("download");
    await btn(name).click();
    const dl = await pending;
    return unzipSync(readFileSync(await dl.path()));
  }
  assert((await download(/Download skill pack/))["skills/create-loop/SKILL.md"]);
  for (const repair of [/Require three retries/, /Add a faulty fourth/]) {
    await btn("Run the challenge").click();
    await btn(repair).click();
  }
  await btn("Run the challenge").click();
  await btn("Accept verified contract").click();
  const zip = await download(/Download my-first-loop/);
  assert(zip["my-first-loop/prepare/prepare.yaml"] && zip["my-first-loop/task.loop.yaml"]);
  await page.locator(".eyeline a").click();
  await page.locator("#suspicious").waitFor();
  assert.deepEqual(errors, []);
  console.log("Checked", links.size, "links and assets, eight lessons, both paths and both downloads.");
} finally {
  await browser?.close();
  server.close();
  rmSync(root, { recursive: true, force: true });
}
