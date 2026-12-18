/** The page frame and its style. Everything dynamic is escaped, and no script inside a page can run. */

export const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const STYLE = `
  :root{color-scheme:light dark;--bg:#f6f5f2;--card:#fff;--ink:#1c2124;--soft:#5d666b;--line:#dcdad3;--go:#0f6157;--go-ink:#fff;--ours:#e3f0ed;
    --warn:#8a5a00;--warn-bg:#fdf3dc;--warn-line:#dfb65a;--bad:#a52a1c;--bad-bg:#fbe7e3;--good:#1d6b3f;--tag:#ebe9e3}
  @media (prefers-color-scheme:dark){:root{--bg:#131718;--card:#1c2224;--ink:#e8eceb;--soft:#9daaa8;--line:#343c3e;--go:#62c2b2;--go-ink:#0b201c;--ours:#1b3833;
    --warn:#f0c872;--warn-bg:#332a14;--warn-line:#8d7126;--bad:#f6a498;--bad-bg:#4a211b;--good:#8fd3ac;--tag:#2c3436}}
  *{box-sizing:border-box}
  body{font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--ink);margin:0}
  main{max-width:760px;margin:0 auto;padding:32px 20px 64px}
  main.narrow{max-width:500px;padding-top:12vh}
  h1{font-size:1.5rem;line-height:1.25;margin:0;overflow-wrap:anywhere} h2{font-size:1.05rem;margin:32px 0 10px}
  p{margin:8px 0} a{color:var(--go)} .soft{color:var(--soft)} .small{font-size:.875rem}
  .card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:18px 20px;margin:0 0 16px} .card>:first-child{margin-top:0} .card>:last-child{margin-bottom:0}
  .top{display:flex;justify-content:space-between;gap:4px 16px;align-items:center} .top p{margin:4px 0 0;overflow-wrap:anywhere} .top button{white-space:nowrap}
  .note{background:var(--warn-bg);border:1px solid var(--warn-line);border-radius:8px;padding:10px 14px;margin:12px 0} .note p{margin:4px 0;overflow-wrap:anywhere}
  .note.bad{background:var(--bad-bg);border-color:var(--bad)}
  .done{border:1px solid var(--line);border-left:4px solid var(--go);background:var(--card);border-radius:8px;padding:6px 14px;margin:16px 0}
  .figures{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin:20px 0 0;padding:16px 20px} .figures div{min-width:0}
  .figures b{display:block;font-size:1.375rem;line-height:1.3;font-variant-numeric:tabular-nums} .figures .late{color:var(--bad)} .figures+p{margin:8px 2px 0}
  .rows{padding:0;overflow:hidden} .rows a{display:grid;grid-template-columns:1fr 170px;gap:2px 20px;padding:14px 20px;color:inherit;text-decoration:none;border-top:1px solid var(--line)}
  .rows a:first-child{border-top:0} .rows a:hover{background:var(--bg)} .rows p{margin:2px 0 0;overflow-wrap:anywhere} .rows a>div{min-width:0}
  .who{font-weight:600;overflow-wrap:anywhere} .when{color:var(--soft);font-size:.875rem;text-align:right}
  .row{display:flex;gap:4px 10px;align-items:center;flex-wrap:wrap}
  .tag{font-size:.8125rem;font-weight:600;border-radius:99px;padding:2px 10px;background:var(--tag);white-space:nowrap}
  .tag.emergency{background:var(--bad-bg);color:var(--bad)} .tag.soon{background:var(--warn-bg);color:var(--warn)}
  .timer{display:block;font-size:.875rem;color:var(--soft)} .timer b{color:var(--good);font-size:1.0625rem;font-variant-numeric:tabular-nums}
  .timer.close b{color:var(--warn)} .timer.late b{color:var(--bad)}
  .timer em{display:block;height:5px;border-radius:9px;background:var(--tag);overflow:hidden;margin-top:5px} .timer i{display:block;height:100%;background:var(--good);width:0}
  .timer.close i{background:var(--warn-line)} .timer.late i{background:var(--bad)}
  .big{margin:14px 0 18px} .big.timer b{font-size:1.75rem;line-height:1.2} .big.timer em{height:8px}
  dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;margin:0} dt{color:var(--soft)} dd{margin:0;overflow-wrap:anywhere} dd ul{margin:0;padding:0;list-style:none}
  .thread{list-style:none;margin:20px 0;padding:0;display:flex;flex-direction:column;gap:12px}
  .thread li{max-width:88%;align-self:flex-start} .thread li.out{align-self:flex-end}
  .bubble{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 15px;white-space:pre-wrap;overflow-wrap:anywhere}
  .bubble strong{display:block;margin-bottom:4px}
  .out .bubble{background:var(--ours);border-color:transparent} .meta{font-size:.8125rem;color:var(--soft);margin:3px 4px 0;overflow-wrap:anywhere} .out .meta{text-align:right}
  .meta.bad{color:var(--bad)}
  label{font-weight:600;display:block;margin:14px 0 6px}
  textarea,input[type=email]{font:inherit;color:inherit;background:var(--bg);width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;display:block}
  textarea{min-height:210px;max-height:70vh;field-sizing:content;resize:vertical} .reply form>input[type=hidden]+input[type=hidden]+label{margin-top:0}
  .actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px} form{margin:0}
  button{font:inherit;min-height:44px;padding:8px 18px;border-radius:8px;border:1px solid var(--line);background:transparent;color:var(--ink);cursor:pointer}
  button.primary{background:var(--go);border-color:var(--go);color:var(--go-ink);font-weight:600}
  button:focus-visible,a:focus-visible,textarea:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid var(--go);outline-offset:2px} .rows a:focus-visible{outline-offset:-3px}
  details{margin-top:32px} summary{cursor:pointer} .log{margin-top:12px} .log p{overflow-wrap:anywhere}
  @media (max-width:600px){main{padding:20px 14px 48px} .card{padding:16px} .rows{padding:0} .rows a{grid-template-columns:1fr;gap:8px;padding:14px 16px} .when{text-align:left}
    .figures{gap:10px;padding:14px 16px} .figures b{font-size:1.125rem} .reply button{flex:1 1 auto}}`;

export interface PageOptions {
  narrow?: boolean;
  /** Load this address again every 30 seconds. */
  refresh?: string;
  /** For the timers: the server's clock and the target, in milliseconds. */
  timers?: { now: number; target: number; reloadAfterSeconds?: number };
}

export function page(title: string, body: string, { narrow, refresh, timers }: PageOptions = {}): string {
  const data = timers ? ` data-now="${timers.now}" data-target="${timers.target}"${timers.reloadAfterSeconds ? ` data-reload="${timers.reloadAfterSeconds}"` : ''}` : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">${refresh ? `<meta http-equiv="refresh" content="30;url=${refresh}">` : ''}
<title>${escapeHtml(title)}</title><style>${STYLE}</style>${timers ? '<script src="/timer.js" defer></script>' : ''}</head>
<body${data}><main${narrow ? ' class="narrow"' : ''}>${body}</main></body></html>`;
}

/** Send a page that can't be framed or cached, and that runs no script but /timer.js. */
export function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    },
  });
}

export function messagePage(title: string, message: string, status: number, link?: { href: string; label: string }): Response {
  const more = link ? `<p><a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a></p>` : '';
  return htmlResponse(page(title, `<div class="card"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>${more}</div>`, { narrow: true }), status);
}
