// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { shotPath } from "./helpers/shots.mjs";
import { openRich } from "./helpers/display-fixture.mjs";

const diagram = ["```mermaid", "flowchart LR", "  A[Demande] --> B{Tests verts ?}", "  B -- oui --> C[Commit et push]", "  B -- non --> D[Corriger]", "  D --> B", "```"].join("\n");
const broken = ["```mermaid", "flowchart LR", "  A --> ((", "```"].join("\n");
const messages = [
  { direction: "in", kind: "founder", text: "Montre le flux", at: 1700000000000 },
  { direction: "out", kind: "reply", text: `Voici le flux :\n\n${diagram}\n\nEt un brouillon :\n\n${broken}`, at: 1700000001000 },
];

for (const [name, theme, width, height] of [["bureau-sombre", "noyau", 1280, 900], ["bureau-clair", "light", 1280, 900], ["telephone", "noyau", 390, 844]]) {
  test(`diagramme Mermaid rendu (${name})`, async ({ page }) => {
    await openRich(page, { theme, width, height, messages });
    const block = page.locator(".ny-mermaid").first();
    const svg = block.locator(".ny-mermaid-figure svg");
    await expect(svg).toBeVisible({ timeout: 15000 });
    await expect(svg).toContainText("Tests verts ?");
    await expect(svg).toContainText("Commit et push");
    await expect(svg.locator("script")).toHaveCount(0);
    const invalid = page.locator(".ny-mermaid.invalid");
    await expect(invalid.locator(".ny-mermaid-error")).toContainText("Diagramme illisible");
    await expect(invalid.locator(".ny-mermaid-code")).toContainText("A --> ((");
    await block.scrollIntoViewIfNeeded();
    await block.screenshot({ path: shotPath(`affichage-apres-mermaid-${name}.png`) });
    if (name !== "bureau-sombre") return;
    await block.getByRole("button", { name: "Code", exact: true }).click();
    await expect(block.locator(".ny-mermaid-code")).toContainText("flowchart LR");
    await block.getByRole("button", { name: "Diagramme", exact: true }).click();
    await expect(block.locator(".ny-mermaid-figure svg")).toBeVisible();
    await block.getByRole("button", { name: "Agrandir le diagramme" }).click();
    const viewer = page.getByRole("dialog", { name: "Visionneuse d'images" });
    await expect(viewer.locator(".ny-lightbox-stage img")).toHaveJSProperty("complete", true);
    expect(await viewer.locator(".ny-lightbox-stage img").evaluate((img) => img.naturalWidth)).toBeGreaterThan(100);
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
  });
}

const hostile = [
  ["script", `<svg xmlns="http://www.w3.org/2000/svg"><script>window.pwned=1</script><text>ok</text></svg>`],
  ["handlers", `<svg xmlns="http://www.w3.org/2000/svg" onload="window.pwned=1"><rect onclick="window.pwned=1" onmouseover="window.pwned=1"/><text>ok</text></svg>`],
  ["foreignObject", `<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="window.pwned=1"><iframe srcdoc="<script>parent.pwned=1</script>"></iframe><span>ok</span></div></foreignObject></svg>`],
  ["javascript-href", `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><a href="javascript:window.pwned=1"><text>ok</text></a><a xlink:href="javascript:window.pwned=1"><text>ok</text></a></svg>`],
  ["animate", `<svg xmlns="http://www.w3.org/2000/svg"><a><animate attributeName="href" to="javascript:window.pwned=1"/><set attributeName="onmouseover" to="window.pwned=1"/><text>ok</text></a></svg>`],
  ["remote", `<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://evil.test/x.css); .a{fill:red}</style><use href="https://evil.test/s.svg#x"/><image href="https://evil.test/p.png"/><text style="background:url(https://evil.test/t)">ok</text></svg>`],
  ["data-uri", `<svg xmlns="http://www.w3.org/2000/svg"><a href="data:text/html,<script>parent.pwned=1</script>"><text>ok</text></a><use href="data:image/svg+xml,<svg onload='parent.pwned=1'/>"/></svg>`],
  ["obfuscated-scheme", `<svg xmlns="http://www.w3.org/2000/svg"><a href=" jav&#x09;ascript:window.pwned=1"><text>ok</text></a><a href="JaVaScRiPt:window.pwned=1"><text>ok</text></a></svg>`],
  ["mxss-namespace", `<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><math><mtext><table><mglyph><style><img src=x onerror=window.pwned=1></style></mglyph></table></mtext></math></foreignObject><text>ok</text></svg>`],
  ["mxss-style", `<svg xmlns="http://www.w3.org/2000/svg"><text>ok</text><style><img src=x onerror=window.pwned=1></style></svg>`],
  ["filter-image", `<svg xmlns="http://www.w3.org/2000/svg"><filter id="f"><feImage href="https://evil.test/f.png"/></filter><text>ok</text></svg>`],
];

test("SVG Mermaid assaini avant injection", async ({ page }) => {
  await openRich(page, { messages: [] });
  const results = await page.evaluate(async (cases) => {
    const { sanitizeSvg } = await import("/src/mermaid-sanitize.js");
    return cases.map(([name, svg]) => {
      const host = document.createElement("div");
      host.innerHTML = sanitizeSvg(svg);
      document.body.append(host);
      host.querySelectorAll("*").forEach((node) => node.dispatchEvent(new MouseEvent("mouseover")));
      const html = host.innerHTML;
      host.remove();
      return { name, html };
    });
  }, hostile);
  for (const { name, html } of results) {
    expect(html, name).toContain("ok");
    expect(html, name).not.toMatch(/<script|<iframe|<img|<image|<animate|<set|\son[a-z]+=|javascript:|evil\.test|srcdoc|data:/i);
  }
  // Allow time for injected scripts to execute if sanitization fails.
  const SCRIPT_EXECUTION_WINDOW_MS = 300;
  await page.waitForTimeout(SCRIPT_EXECUTION_WINDOW_MS);
  expect(await page.evaluate(() => window.pwned)).toBeUndefined();
});

test("hostile Mermaid diagram renders without script", async ({ page }) => {
  const source = ["```mermaid", "flowchart LR", "  A[\"<img src=x onerror=window.pwned=1>Début\"] --> B[\"<script>window.pwned=1</script>Fin\"]", "  click A \"javascript:window.pwned=1\"", "```"].join("\n");
  await openRich(page, { messages: [{ direction: "out", kind: "reply", text: source, at: 1700000001000 }] });
  const figure = page.locator(".ny-mermaid .ny-mermaid-figure svg").first();
  await expect(figure).toBeVisible({ timeout: 15000 });
  await figure.locator("g.node").first().click({ force: true });
  const html = await figure.evaluate((node) => node.outerHTML);
  expect(html).not.toMatch(/<script|<img|\son[a-z]+=|javascript:/i);
  expect(await page.evaluate(() => window.pwned)).toBeUndefined();
});
