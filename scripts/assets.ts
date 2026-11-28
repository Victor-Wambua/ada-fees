/**
 * Draws the app icons and the social preview from HTML with the system fonts, using the browser Playwright drives.
 * Run: `npm run assets`. Output: public/icons/*.png and docs/social-preview.png (1280x640, under 400 KB).
 */
import { mkdirSync, writeFileSync, statSync } from 'node:fs';
import { chromium } from '@playwright/test';

const launchOptions = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {};
mkdirSync('public/icons', { recursive: true });
mkdirSync('docs', { recursive: true });

const mark = (
  size: number,
  pad: number,
  bg: string,
) => `<!doctype html><meta charset="utf-8"><body style="margin:0;width:${size}px;height:${size}px;background:${bg};display:grid;place-items:center">
<svg width="${size - pad * 2}" height="${size - pad * 2}" viewBox="0 0 64 64"><path d="M14 48 32 12l18 36" fill="none" stroke="#f6f3ec" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/><path d="M22 38h20" stroke="#f6f3ec" stroke-width="6" stroke-linecap="round"/></svg></body>`;

const social = `<!doctype html><meta charset="utf-8"><body style="margin:0;width:1280px;height:640px;background:#f6f3ec;color:#1b1d1f;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;display:grid;grid-template-columns:1fr 520px;gap:48px;padding:64px 72px;box-sizing:border-box">
<div style="display:flex;flex-direction:column;justify-content:space-between">
  <div>
    <div style="font:700 28px 'Iowan Old Style','Palatino Linotype',Palatino,Georgia,serif;letter-spacing:.01em;color:#0b5a5f">Ada.Fees</div>
    <h1 style="font:600 66px/1.08 'Iowan Old Style','Palatino Linotype',Palatino,Georgia,serif;margin:28px 0 0;max-width:640px">School fees, matched to the right child.</h1>
    <p style="font-size:27px;line-height:1.4;margin:26px 0 0;color:#50565a;max-width:600px">M-Pesa payments allocated to the right child, term and fee head. A wrong admission number is a suggestion, never a guess.</p>
  </div>
  <div style="font-size:22px;color:#50565a">Demo with sample data &middot; TypeScript, Hono, SQLite in the browser</div>
</div>
<div style="align-self:center;background:#fffdf8;border:1px solid #8f8873;padding:28px 30px">
  <div style="font:600 20px 'Iowan Old Style',Georgia,serif;border-bottom:2px solid #1b1d1f;padding-bottom:10px;margin-bottom:6px">To check &middot; 3 items</div>
  <table style="border-collapse:collapse;width:100%;font-size:21px;font-variant-numeric:tabular-nums">
    <tr style="color:#50565a;font-size:16px"><td style="padding:10px 0">Typed</td><td>Did you mean</td><td style="text-align:right">KES</td></tr>
    <tr style="border-top:1px solid #d6cfbf"><td style="padding:14px 0;font-family:ui-monospace,Menlo,monospace">adm/1058</td><td>1058 Form 1</td><td style="text-align:right">3,000</td></tr>
    <tr style="border-top:1px solid #d6cfbf"><td style="padding:14px 0;font-family:ui-monospace,Menlo,monospace">1O45</td><td>1045 Form 2</td><td style="text-align:right">5,000</td></tr>
    <tr style="border-top:1px solid #d6cfbf"><td style="padding:14px 0;font-family:ui-monospace,Menlo,monospace">1330</td><td>1030 Form 4</td><td style="text-align:right">2,500</td></tr>
  </table>
  <div style="margin-top:16px;border-top:2px solid #1b1d1f;padding-top:12px;display:flex;justify-content:space-between;font-size:19px"><span>Nothing applied until a person chooses</span><span style="font-weight:700;color:#0b5a5f">10,500</span></div>
</div></body>`;

const browser = await chromium.launch(launchOptions);
const shoot = async (html: string, w: number, h: number, file: string) => {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await page.setContent(html);
  const buf = await page.screenshot({ type: 'png' });
  writeFileSync(file, buf);
  await page.close();
  console.log(file, Math.round(statSync(file).size / 1024), 'KB');
};
await shoot(mark(192, 28, '#0b5a5f'), 192, 192, 'public/icons/icon-192.png');
await shoot(mark(512, 76, '#0b5a5f'), 512, 512, 'public/icons/icon-512.png');
await shoot(mark(512, 140, '#0b5a5f'), 512, 512, 'public/icons/icon-maskable-512.png');
await shoot(social, 1280, 640, 'docs/social-preview.png');
await browser.close();
