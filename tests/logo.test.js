/* Final audit LOGO (the owner's new logo, approved 2026-12-01): icons/chartdesk.svg is every ChartDesk logo.
   - index.html: the top bar's logo (20 px, still role img named ChartDesk) and the two cards' heads (#errBox, #stopDlg:
     26 px) show the file through <img alt="">, so the drawing's gradient ids stay inside the image (a page shows
     the logo up to 3 + 4 times: the top bar, the cards, a 4-chart layout's corner marks); no inline SVG draws the
     old icon anywhere in the page or the modules; the favicon is the file; css/app.css sizes the images as it sized
     the old inline SVGs. (The corner mark: tests/mark.test.js; offline.html, the PNG / ICO / ICNS files and the
     hash of the drawing: tests/desktop_test.py and tests/launch_test.py.)
   - (browser) The self-test page is served with the app's Content-Security-Policy: the logo and its PNGs load under it,
     and the PNGs are the drawing as the browser itself draws it (192 and 512 px, compared pixel by pixel).
   Runs in Node and in the self-test page. */
import { INDEX_HTML, APP_CSS } from "./css-tokens.js";

async function read(rel){
  const url = new URL(rel, import.meta.url);
  if(globalThis.process?.versions?.node){ const { readFileSync } = await import("node:fs"); return readFileSync(url, "utf8"); }
  const r = await fetch(url, { cache: "no-store" });
  if(!r.ok) throw new Error(`${rel}: HTTP ${r.status}`);
  return r.text();
}
const LOGO = '<img src="icons/chartdesk.svg" width="SIZE" height="SIZE" alt="">';
const logoAt = size => LOGO.replaceAll("SIZE", String(size));
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export default function(t){
  t.test("final audit LOGO: every logo in index.html is the owner's logo file in an <img alt=\"\">: the top bar's (20 px, the span keeps role img and the name ChartDesk), #errBox's and #stopDlg's heads (26 px); no inline SVG of the old icon; none of the drawing's ids in the page; the favicon is the file; app.css sizes the images as it did the SVGs", a => {
    const imgs = [...INDEX_HTML.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<img\b[^>]*>/g)].map(m => m[0]);
    a.eq(imgs.join(" "), [logoAt(20), logoAt(26), logoAt(26)].join(" "), "three logos, each the file");
    a.ok(new RegExp(esc('<span class="logo" role="img" aria-label="ChartDesk">') + "\\s*" + esc(logoAt(20)) + "\\s*"
                    + esc('<span class="logo-txt">ChartDesk</span>') + "\\s*</span>").test(INDEX_HTML), "the top bar's logo: 20 px, named ChartDesk by its span");
    for(const head of ['<h2 id="errTitle">', '<h2 id="stopTitle">'])
      a.ok(new RegExp(esc('<div class="err-head">') + "\\s*" + esc(logoAt(26)) + "\\s*" + esc(head)).test(INDEX_HTML), "the card's head: " + head);
    a.ok(!/<svg[^>]*viewBox="0 0 32 32"/.test(INDEX_HTML) && !/<rect width="32" height="32"/.test(INDEX_HTML), "no inline SVG of the old icon (its 32-unit box, the accent square)");
    a.ok(!/\bcd(?:Bg|Rim|F[1-4]|Candle)\b/.test(INDEX_HTML), "none of the drawing's gradient ids in the page");
    a.ok(INDEX_HTML.includes('<link rel="icon" href="icons/chartdesk.svg" type="image/svg+xml">'), "the favicon is the file");
    const css = APP_CSS.replace(/\/\*[\s\S]*?\*\//g, "");
    a.ok(/(^|[}\n])\.logo img\{flex:none\}/.test(css) && /(^|[}\n])\.err-head img\{flex:none\}/.test(css), "the images keep their size in the flex rows");
    a.ok(!/\.logo svg|\.err-head svg/.test(css), "no rule for the old inline SVGs");
  });

  if(globalThis.process?.versions?.node){
    t.test("final audit LOGO: no module draws a logo of its own (no inline SVG of the old icon's 32-unit tile, none of the new drawing's ids): every logo is icons/chartdesk.svg", async a => {
      const { readdirSync } = await import("node:fs");
      const files = readdirSync(new URL("../js/", import.meta.url)).filter(f => f.endsWith(".js"));
      a.ok(files.length > 50, "the modules: " + files.length);
      const found = [];
      for(const f of files){
        const src = await read("../js/" + f);
        if(/width=\\?["']32\\?["'] height=\\?["']32\\?["'] rx=/.test(src) || /\bcd(?:Bg|Rim|F[1-4]|Candle)\b/.test(src)) found.push(f);
      }
      a.eq(found.join(), "", "modules with a logo drawing of their own");
    });
  }

  if(typeof document !== "undefined" && typeof window !== "undefined" && document.body){
    const load = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("did not load: " + src)); i.src = src; });
    const pixels = (img, size) => {
      const c = document.createElement("canvas"); c.width = c.height = size;
      const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, size, size);
      return g.getImageData(0, 0, size, size).data;
    };
    t.test("final audit LOGO (browser): this page is served with the app's Content-Security-Policy, and the logo and its PNGs load under it; the PNGs are the drawing as the browser itself draws it (192 and 512 px: premultiplied colour within 2.5 / 255 on average, 99 % of the pixels within 24)", async a => {
      const r = await fetch(new URL("../index.html", import.meta.url), { cache: "no-store" });
      const csp = r.headers.get("Content-Security-Policy") || "";
      const imgSrc = (csp.split(";").map(s => s.trim()).find(s => s.startsWith("img-src ")) || "").split(/\s+/);
      a.ok(imgSrc.includes("'self'"), "img-src allows the app's own files: " + csp);
      const svg = await load(new URL("../icons/chartdesk.svg", import.meta.url).href);
      for(const size of [192, 512]){
        const png = await load(new URL(`../icons/chartdesk-${size}.png`, import.meta.url).href);
        a.eq([png.naturalWidth, png.naturalHeight].join(), `${size},${size}`);
        const want = pixels(svg, size), got = pixels(png, size);
        let sum = 0, off = 0;
        for(let i = 0; i < want.length; i += 4){
          const wa = want[i + 3] / 255, ga = got[i + 3] / 255;
          let d = Math.abs(want[i + 3] - got[i + 3]);
          for(let k = 0; k < 3; k++) d = Math.max(d, Math.abs(want[i + k] * wa - got[i + k] * ga));
          sum += d; if(d > 24) off++;
        }
        const n = size * size, mean = sum / n;
        a.ok(mean < 2.5, `${size} px: mean difference ${mean.toFixed(2)} / 255`);
        a.ok(off < n / 100, `${size} px: ${off} of ${n} pixels differ by more than 24 (edges drawn a little differently)`);
      }
    });
  }
}
