/**
 * The only script on the pages: it keeps the timers moving and shows a draft when it is
 * ready. Without it the pages still work, and show the times from when they were loaded.
 */
const SCRIPT = `'use strict';
(() => {
  const page = document.body.dataset;
  // Use the server's clock, because the one on this device may be wrong.
  const ahead = Number(page.now) - Date.now();
  const target = Number(page.target);
  const two = (n) => String(n).padStart(2, '0');
  const clock = (ms) => {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    if (h >= 48) return Math.floor(h / 24) + ' days';
    return (h ? h + ':' + two(Math.floor(s / 60) % 60) : String(Math.floor(s / 60))) + ':' + two(s % 60);
  };
  const tick = () => {
    for (const timer of document.querySelectorAll('[data-asked]')) {
      const left = Number(timer.dataset.asked) + target - (Date.now() + ahead);
      timer.classList.toggle('late', left < 0);
      timer.classList.toggle('close', left >= 0 && left < target / 3);
      timer.querySelector('b').textContent = clock(Math.abs(left));
      timer.querySelector('span').textContent = left < 0 ? 'over the target' : 'left to reply';
      timer.querySelector('i').style.width = Math.min(100, Math.max(0, 100 - (left / target) * 100)) + '%';
    }
  };
  tick();
  setInterval(tick, 1000);
  // While Claude writes: look again, but never throw away what someone is typing.
  if (page.reload) {
    setTimeout(() => {
      const fields = [...document.querySelectorAll('textarea, input:not([type=hidden])')];
      if (fields.every((f) => f.value === f.defaultValue && f !== document.activeElement)) location.reload();
    }, Number(page.reload) * 1000);
  }
})();
`;

export const timerScript = (): Response =>
  new Response(SCRIPT, {
    headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' },
  });
