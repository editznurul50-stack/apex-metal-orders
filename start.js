'use strict';
/* Runs before the page is drawn, so that the sign-in form is there at once and does not wait for the rest of the app. */
window.APEX_IDLE = 30; /* minutes without work before the automatic sign out */
{
  const page = document.documentElement, saved = 'sb-' + new URL(APEX.url).hostname.split('.')[0] + '-auth-token';
  try {
    const seen = Number(localStorage.getItem('apex_seen')) || 0, session = localStorage.getItem(saved);
    if (session && seen && Date.now() - seen >= window.APEX_IDLE * 60000) { localStorage.removeItem(saved); window.apexLate = true; } /* too long without work: no need to ask the server first */
    else if (session) page.classList.add('opening');
  } catch {}
  /* SIGN IN pressed before the app is ready: remembered, and done as soon as it is */
  addEventListener('submit', e => {
    if (window.apexReady) return; e.preventDefault();
    if (e.target.id === 'fLogin') { window.apexEarly = true; e.target.querySelector('.btn').textContent = 'SIGNING IN...'; }
  }, true);
  addEventListener('error', e => {
    if (e.target.tagName !== 'SCRIPT' || window.apexReady) return; page.classList.remove('opening');
    const err = document.querySelector('#fLogin .err'); if (err) err.textContent = 'The app could not load. Check the internet, then open it again.';
  }, true);
}
