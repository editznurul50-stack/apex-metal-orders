/* Only in the Android app: the menu becomes a bar at the bottom of the screen, as in other phone apps. A browser is not changed by this file. */
if (window.ApexPhone) (() => {
  const $ = i => document.getElementById(i), root = document.documentElement, tabs = $('tabs');
  root.classList.add('phone');
  const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const PATHS = {
    order: 'M6 3.500h12v17l-3-2-3 2-3-2-3 2zM9 8.500h6M9 12.500h6', delivery: 'M2.500 6h11.500v10.500H2.500zM14 9.500h4l3.500 3.500v3.500H14M7 19.500a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17.500 19.500a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
    report: 'M12 20.500a8.500 8.500 0 1 0 0-17 8.500 8.500 0 0 0 0 17M12 7.500V12l3 2', inventory: 'M3.500 8 12 3.500 20.500 8v8L12 20.500 3.500 16zM3.500 8l8.500 4.500L20.500 8M12 12.500v8',
    more: 'M5 7h14M5 12h14M5 17h14', history: 'M4 4.500v5h5M4.500 9.500A8.500 8.500 0 1 1 3.500 13M12 8v4.500l3 2', backup: 'M7 18.500a4.500 4.500 0 0 1-.5-9 6 6 0 0 1 11.500 1 4 4 0 0 1-.5 8M12 20.500v-8M9 15l3-3 3 3',
    account: 'M12 11.500a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 20.500c0-4 3.500-6.500 8-6.500s8 2.500 8 6.500', out: 'M10 4H5v16h5M14.500 8l4 4-4 4M18 12H9.500'
  };
  const NAMES = { order: 'Orders', delivery: 'Delivery', report: 'Pending', inventory: 'Inventory' };
  tabs.querySelectorAll('button').forEach(b => { const n = b.dataset.tab; if (NAMES[n]) b.innerHTML = icon(PATHS[n]) + `<span>${NAMES[n]}</span>`; else b.hidden = true; });
  tabs.insertAdjacentHTML('beforeend', `<button data-menu="more" aria-controls="menu-more" aria-expanded="false">${icon(PATHS.more)}<span>More</span></button>`);

  const line = (attr, svg, name, note) => `<button ${attr}>${svg}<span><b>${name}</b><small>${note}</small></span></button>`;
  const master = [...$('menu-master').children].map(b => b.outerHTML).join('');
  $('menu-master').remove();
  tabs.insertAdjacentHTML('afterend', `<div id="menu-more" class="menu" role="group" aria-label="More" hidden>${line('data-tab="history"', icon(PATHS.history), 'Order History', 'Every order, party by party')}${master}${line('data-tab="backup"', icon(PATHS.backup), 'Backup', 'Save, download and restore')}${line('data-act="account"', icon(PATHS.account), 'Account', 'Change the password')}${line('data-act="signOut"', icon(PATHS.out), 'Sign Out', 'Leave this phone signed out')}</div>`);
  document.querySelectorAll('.menu').forEach(m => m.insertAdjacentHTML('afterbegin', `<p class="sheet">${m.getAttribute('aria-label')}</p>`));

  $('loadStatus').insertAdjacentHTML('afterend', '<span id="live" class="pill" role="status"></span>');
  document.querySelectorAll('[placeholder*="Arrow + Enter"]').forEach(i => i.placeholder = i.id === 'oProduct' || i.id === 'fgProduct' ? 'Type a code or name' : 'Type a name');
  document.querySelector('label.check').lastChild.textContent = ' Also save each nightly backup on this phone when the app is open';

  $('menu-more').addEventListener('click', e => { if (e.target.closest('[data-act]')) tabs.querySelector('[aria-expanded=true]')?.click(); });

  /* MORE is lit while one of its pages is open */
  const more = tabs.querySelector('[data-menu=more]'), light = () => {
    const t = tabs.querySelector('[data-tab][aria-current=true]')?.dataset.tab;
    more.setAttribute('aria-current', !!t && !NAMES[t]);
    document.querySelectorAll('#menu-more [data-tab]').forEach(b => b.setAttribute('aria-current', b.dataset.tab === t));
  };
  new MutationObserver(light).observe(tabs.querySelector('[data-tab=backup]'), { attributes: true, attributeFilter: ['aria-current'] });

  /* the bar goes away while the keyboard is open, so there is room to type */
  let tall = innerHeight, wide = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== wide) { wide = innerWidth; tall = innerHeight; } tall = Math.max(tall, innerHeight); root.classList.toggle('typing', tall - innerHeight > 140); });

  /* the phone's BACK button: true when something was closed or left, false when the app may go away */
  window.apexBack = () => {
    const d = [...document.querySelectorAll('dialog[open]')].pop();
    if (d) { if (d.dispatchEvent(new Event('cancel', { cancelable: true }))) d.close(); return true; }
    const m = document.querySelector('.menu:not([hidden])');
    if (m) { tabs.querySelector('[aria-expanded=true]')?.click(); return true; }
    const home = tabs.querySelector('[data-tab=order]');
    if (!$('app').hidden && home.getAttribute('aria-current') !== 'true') { home.click(); return true; }
    return false;
  };
})();
