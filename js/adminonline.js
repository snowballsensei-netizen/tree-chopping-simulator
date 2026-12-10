/* adminonline.js — admin only (Shiv): "ONLINE NOW" list in the Settings > Admin box.
   Real players whose game wrote presence/{uid} (js/friends.js, every 2 min while a save is loaded) in the last ONLINE_MS.
   Refreshes every 15 s while the admin box is on screen. Cloud mode only. API: TCS.adminOnline.refresh() -> Promise<rows> */
(function(){
  const TCS = window.TCS, bus = TCS.bus, U = TCS.util;
  const ONLINE_MS = 330000, EVERY = 60000;   // presence is written every 2 min; one read per player shown, so refresh once a minute
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let box = null, busy = false, last = 0;

  function admin(){ const S = TCS.state; return !!(TCS.cloud && TCS.cloud.active && TCS.fb && S && S.isAdmin && S.isAdmin()); }
  function ensureBox(){
    const host = document.querySelector('.panel-settings .admin-box');
    if (!host) return null;
    if (box && box.isConnected) return box;
    box = document.createElement('div'); box.className = 'adm-online';
    box.innerHTML = '<div class="sec-title outlined">ONLINE NOW <span class="ao-n"></span></div><div class="ao-list"></div>';
    host.insertBefore(box, host.children[1] || null);
    return box;
  }
  async function refresh(){
    if (busy || !admin()) return [];
    const b = ensureBox(); if (!b) return [];
    busy = true; last = Date.now();
    try {
      const F = TCS.fb.F, db = F.getFirestore(TCS.fb.app);
      const since = F.Timestamp.fromMillis(Date.now() - ONLINE_MS);
      const qs = await F.getDocs(F.query(F.collection(db, 'presence'), F.where('lastSeen', '>', since), F.orderBy('lastSeen', 'desc'), F.limit(100)));
      const rows = [];
      qs.forEach(d => { const v = d.data(); rows.push({ uid: d.id, name: String(v.username || '?'), wood: v.wood || 0, acorns: v.acorns || 0, ago: Math.max(0, Math.round((Date.now() - (v.lastSeen && v.lastSeen.toMillis ? v.lastSeen.toMillis() : Date.now())) / 1000)) }); });
      rows.sort((a, b) => a.name.localeCompare(b.name));
      b.querySelector('.ao-n').textContent = '(' + rows.length + ')';
      b.querySelector('.ao-list').innerHTML = rows.length ? rows.map(r => '<div class="ao-row"><i class="ao-dot"></i><span class="ao-name">' + esc(r.name) + '</span>' +
        '<span class="ao-val">' + U.fmt(Math.floor(r.wood)) + ' logs · ' + U.fmt(Math.floor(r.acorns)) + ' 🌰</span></div>').join('')
        : '<div class="ao-empty">No one else is playing right now</div>';
      return rows;
    } catch(e){
      console.warn('admin online', e && e.code);
      b.querySelector('.ao-list').innerHTML = '<div class="ao-empty">' + (e && e.code === 'resource-exhausted' ? 'Database daily free limit reached - online status is back after the reset (midnight Pacific)' : 'Could not load (' + esc(e && e.code || 'error') + ')') + '</div>';
      return [];
    } finally { busy = false; }
  }
  // refresh while the settings panel (with the admin box) is visible
  setInterval(() => {
    if (!admin()) { if (box){ box.remove(); box = null; } return; }
    const p = document.querySelector('.panel-settings'), host = p && p.querySelector('.admin-box');
    if (!host || host.hidden || !p.offsetParent) return;
    if (!box || !box.isConnected || Date.now() - last > EVERY) refresh();
  }, 1000);
  bus.on('settings', () => { last = 0; });

  TCS.adminOnline = { refresh };
})();
