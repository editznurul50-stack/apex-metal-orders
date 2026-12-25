/* Only in the Android app: the menu becomes a bar at the bottom of the screen, as in other phone apps. A browser is not changed by this file. */
if (window.ApexPhone) (() => {
  const $ = i => document.getElementById(i), root = document.documentElement, tabs = $('tabs');
  root.classList.add('phone');
  const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const PATHS = {
    sales: 'M6 3.500h12v17l-3-2-3 2-3-2-3 2zM9 8.500h6M9 12.500h6', inventory: 'M3.500 8 12 3.500 20.500 8v8L12 20.500 3.500 16zM3.500 8l8.500 4.500L20.500 8M12 12.500v8',
    backup: 'M7 18.500a4.500 4.500 0 0 1-.5-9 6 6 0 0 1 11.500 1 4 4 0 0 1-.5 8M12 20.500v-8M9 15l3-3 3 3',
    account: 'M12 11.500a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 20.500c0-4 3.500-6.500 8-6.500s8 2.500 8 6.500'
  };
  const NAMES = { sales: 'Sales', inventory: 'Inventory', backup: 'Backup' };
  tabs.querySelectorAll('button').forEach(b => { const n = b.dataset.menu || b.dataset.tab; b.innerHTML = icon(PATHS[n]) + `<span>${NAMES[n]}</span>`; });
  tabs.insertAdjacentHTML('beforeend', `<button data-menu="more" aria-controls="menu-more" aria-expanded="false">${icon(PATHS.account)}<span>Account</span></button>`);

  const line = (attr, name) => `<button ${attr}><b>${name}</b></button>`;
  $('menu-inventory').insertAdjacentHTML('afterend', `<div id="menu-more" class="menu" role="group" aria-label="Account" hidden>${line('data-act="account"', 'Account')}${line('data-act="signOut"', 'Sign Out')}</div>`);
  document.querySelectorAll('.menu').forEach(m => m.insertAdjacentHTML('afterbegin', `<p class="sheet">${m.getAttribute('aria-label')}</p>`));

  $('loadStatus').insertAdjacentHTML('afterend', '<span id="live" class="pill" role="status"></span>');
  document.querySelectorAll('[placeholder*="Arrow + Enter"]').forEach(i => i.placeholder = i.id === 'oProduct' || i.id === 'fgProduct' ? 'Type a code or name' : 'Type a name');
  document.querySelector('label.check').lastChild.textContent = ' Also save each nightly backup on this phone when the app is open';

  $('menu-more').addEventListener('click', e => { if (e.target.closest('[data-act]')) tabs.querySelector('[aria-expanded=true]')?.click(); });

  /* the bar goes away while the keyboard is open, so there is room to type */
  let tall = innerHeight, wide = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== wide) { wide = innerWidth; tall = innerHeight; } tall = Math.max(tall, innerHeight); root.classList.toggle('typing', tall - innerHeight > 140); });

  /* the phone's BACK button: true when something was closed or left, false when the app may go away */
  window.apexBack = () => {
    const d = [...document.querySelectorAll('dialog[open]')].pop();
    if (d) { if (d.dispatchEvent(new Event('cancel', { cancelable: true }))) d.close(); return true; }
    const m = document.querySelector('.menu:not([hidden])');
    if (m) { const x = m.querySelector('[data-fold][aria-expanded=true]'); if (x) x.click(); else tabs.querySelector('[aria-expanded=true]')?.click(); return true; }
    const home = document.querySelector('.mega [data-ord=entry]');
    if (!$('app').hidden && home.getAttribute('aria-current') !== 'true') { home.click(); return true; }
    return false;
  };
})();
