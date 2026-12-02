// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs";
import { chromium } from "playwright";
import { COPY, LOGO, FONTS, hl } from "./copy.mjs";
// STORE_RAW: raw captures from e2e/store-capture.spec.mjs; STORE_OUT: where the framed screenshots go.
const RAW = `${process.env.STORE_RAW}/`, OUT = `${process.env.STORE_OUT}/`;
if (!process.env.STORE_RAW || !process.env.STORE_OUT) throw new Error("STORE_RAW and STORE_OUT are required");
fs.mkdirSync(OUT, { recursive: true });
const DEVICES = [
  { name: "iphone-6.9", w: 440, h: 956, scale: 3, raw: "iphone-6.9", tablet: false },
  { name: "iphone-6.5", w: 414, h: 896, scale: 3, raw: "iphone-6.9", tablet: false },
  { name: "ipad-13", w: 1032, h: 1376, scale: 2, raw: "ipad-13", tablet: true },
];
const langs = (process.env.LANGS || "fr,en,es,de").split(","), only = process.env.DEVICES?.split(",");
const GLOWS = [[18, 30], [82, 22], [25, 70], [78, 60], [50, 40]];

const html = (d, lang, screen, i) => {
  const [title, sub] = COPY[screen][lang], [gx, gy] = GLOWS[i];
  const t = d.tablet, frameW = t ? 70 : 72, top = t ? 25.5 : 24.5;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${FONTS}
*{margin:0;box-sizing:border-box}
html,body{width:${d.w}px;height:${d.h}px;overflow:hidden;background:#0a0d0c;font-family:Inter,sans-serif;color:#f2f5f0;-webkit-font-smoothing:antialiased}
.bg{position:absolute;inset:0;background:
 radial-gradient(circle at ${gx}% ${gy}%,rgba(184,255,94,.28),transparent 42%),
 radial-gradient(circle at ${100 - gx}% ${100 - gy / 2}%,rgba(94,200,255,.10),transparent 45%),
 radial-gradient(ellipse at 50% 120%,rgba(184,255,94,.22),transparent 55%),
 linear-gradient(180deg,#0d1210 0%,#070908 100%)}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgba(242,245,240,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(242,245,240,.035) 1px,transparent 1px);background-size:${d.w / 12}px ${d.w / 12}px;-webkit-mask-image:radial-gradient(ellipse at 50% 30%,#000 20%,transparent 75%)}
.orbit{position:absolute;width:${t ? 120 : 150}%;left:${t ? -10 : -25}%;top:${t ? 18 : 22}%;opacity:.13;transform:rotate(${i * 24 - 30}deg)}
.orbit path{stroke-width:3}
.head{position:absolute;left:0;right:0;top:${t ? 5.2 : 6.2}%;padding:0 ${t ? 12 : 7}%;text-align:center}
.brand{display:inline-flex;align-items:center;gap:${d.w * .015}px;font-weight:650;font-size:${d.w * (t ? .021 : .036)}px;letter-spacing:.02em;color:#b8ff5e;margin-bottom:${d.w * (t ? .018 : .03)}px;padding:${d.w * .008}px ${d.w * (t ? .016 : .026)}px;border:1px solid rgba(184,255,94,.3);border-radius:999px;background:rgba(184,255,94,.07)}
.brand svg{width:${d.w * (t ? .024 : .042)}px;height:${d.w * (t ? .024 : .042)}px}
h1{font-size:${d.w * (t ? .056 : .083)}px;line-height:1.06;font-weight:760;letter-spacing:-.035em;text-wrap:balance}
h1 em{font-style:normal;color:#b8ff5e;text-shadow:0 0 ${d.w * .05}px rgba(184,255,94,.45)}
p{margin:${d.w * (t ? .018 : .03)}px auto 0;max-width:${t ? 74 : 92}%;font-size:${d.w * (t ? .023 : .039)}px;line-height:1.38;color:#a7b0a9;font-weight:450;text-wrap:balance}
.dev{position:absolute;left:${(100 - frameW) / 2}%;width:${frameW}%;top:${top}%;padding:${d.w * (t ? .014 : .022)}px;border-radius:${d.w * (t ? .045 : .11)}px;
 background:linear-gradient(145deg,#2a312d,#121614 40%,#1b201d);
 box-shadow:0 0 0 1px rgba(242,245,240,.14) inset,0 0 0 ${d.w * .004}px #050606,0 ${d.w * .06}px ${d.w * .14}px rgba(0,0,0,.65),0 0 ${d.w * .16}px rgba(184,255,94,.16)}
.dev img{display:block;width:100%;border-radius:${d.w * (t ? .032 : .088)}px}
.shine{position:absolute;inset:0;border-radius:inherit;background:linear-gradient(115deg,rgba(255,255,255,.10),transparent 30%);pointer-events:none}
</style></head><body><div class="bg"></div><div class="grid"></div>
<svg class="orbit" viewBox="0 0 512 512"><g fill="none" stroke="#b8ff5e" stroke-linecap="round"><circle cx="256" cy="256" r="148" stroke-dasharray="2 10"/><path d="M256 60a196 196 0 0 1 170 294"/><path d="M256 452a196 196 0 0 1 -170 -294"/></g></svg>
<div class="head">${i === 0 ? `<div class="brand">${LOGO}Noyau</div>` : ""}<h1>${hl(title)}</h1><p>${sub}</p></div>
<div class="dev"><img src="file://${RAW}${d.raw}-${lang}-${screen}.png"><div class="shine"></div></div>
<script>
const img=document.querySelector('.dev img');const fit=()=>{const dev=document.querySelector('.dev'),head=document.querySelector('.head').getBoundingClientRect();
const top=head.bottom+${d.h}*${t ? .035 : .03},pad=${d.w * (t ? .014 : .022)}*2,avail=${d.h}*0.975-top,ratio=img.naturalHeight/img.naturalWidth;
const w=Math.min(${d.w}*${t ? .8 : .78},(avail-pad)/ratio+pad);dev.style.width=w+'px';dev.style.left=(${d.w}-w)/2+'px';dev.style.top=top+'px';window.fitted=1};
img.complete?fit():img.onload=fit;</script></body></html>`;
};

const browser = await chromium.launch();
for (const d of DEVICES.filter((x) => !only || only.includes(x.name))) {
  const page = await browser.newPage({ viewport: { width: d.w, height: d.h }, deviceScaleFactor: d.scale });
  for (const lang of langs) for (const [i, screen] of Object.keys(COPY).entries()) {
    const file = `${OUT}.compose.html`;
    fs.writeFileSync(file, html(d, lang, screen, i));
    await page.goto(`file://${file}`); await page.evaluate(() => document.fonts.ready); await page.waitForFunction(() => window.fitted); await page.waitForTimeout(100);
    await page.screenshot({ path: `${OUT}${d.name}-${lang}-${screen}.png` });
  }
  await page.close(); console.log(d.name, "done");
}
await browser.close(); fs.rmSync(`${OUT}.compose.html`, { force: true });
