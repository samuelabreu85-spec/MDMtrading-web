/* MDM móvil · Centro de mando (PWA)
   Habla con el Core de NinjaTrader del PC a través del relay de mdmtrading.net (/m/ws).
   Nada se guarda en el servidor: aquí solo se recuerda la vinculación (canal + clave). */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const money = (v, sign) => {
    const n = Number(v) || 0;
    const t = Math.abs(n).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' $';
    return (sign ? (n > 0.004 ? '+' : n < -0.004 ? '−' : '') : (n < 0 ? '−' : '')) + t;
  };
  const cls = v => (Number(v) > 0.004 ? 'pos' : Number(v) < -0.004 ? 'neg' : '');
  const ICON = {
    shield: '<svg viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/></svg>',
    lock: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    x: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/></svg>',
    stop: '<svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="3"/></svg>',
    power: '<svg viewBox="0 0 24 24"><path d="M12 3v9"/><path d="M6.3 7.3a8 8 0 1 0 11.4 0"/></svg>',
    qr: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M8 12h8"/></svg>',
    bell: '<svg viewBox="0 0 24 24"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/></svg>'
  };

  /* ── vinculación ─────────────────────────────────────────────── */
  const LS = 'mdm.m.pair';
  const DEV_LS = 'mdm.m.dev';
  function devId() {
    let d = ''; try { d = localStorage.getItem(DEV_LS) || ''; } catch (e) {}
    if (!/^[\w-]{8,64}$/.test(d)) { d = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); try { localStorage.setItem(DEV_LS, d); } catch (e) {} }
    return d;
  }
  function devName() {
    const u = navigator.userAgent;
    if (/iPhone/i.test(u)) return 'iPhone';
    if (/iPad/i.test(u) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'iPad';
    const m = u.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build|\))/i);
    if (m && m[1] && !/^(K|wv)$/i.test(m[1].trim())) return m[1].trim().slice(0, 30);
    return /Android/i.test(u) ? 'Android' : 'Móvil';
  }
  function readPair() { try { return JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) { return null; } }
  function savePair(p) { try { localStorage.setItem(LS, JSON.stringify(p)); } catch (e) {} }
  (function fromHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    const c = h.get('c'), k = h.get('k');
    if (c && k) { savePair({ ch: c, key: k, pc: h.get('pc') || '', at: Date.now() }); history.replaceState(null, '', location.pathname); }
  })();
  let pair = readPair();
  window.addEventListener('hashchange', () => { if (/[#&]c=/.test(location.hash)) location.reload(); });

  /* ── estado ──────────────────────────────────────────────────── */
  const st = { ws: null, sock: false, core: false, push: false, live: null, err: '', view: 'accounts', pending: new Map(), seq: 0, retry: 0, cal: null, calErr: '', calAt: 0 };

  /* ── conexión ────────────────────────────────────────────────── */
  let retryTimer = null, pingTimer = null;
  function connect() {
    if (!pair) return;
    clearTimeout(retryTimer);
    if (st.ws && (st.ws.readyState === 0 || st.ws.readyState === 1)) return;
    const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + location.pathname.replace(/[^/]*$/, '') + 'ws');
    st.ws = ws;
    ws.onopen = () => {
      st.sock = true; st.retry = 0; st.err = '';
      ws.send(JSON.stringify({ t: 'hello', role: 'phone', ch: pair.ch, key: pair.key, dev: devId(), name: devName() }));
      clearInterval(pingTimer); pingTimer = setInterval(() => { try { ws.send('{"t":"ping"}'); } catch (e) {} }, 20000);
      header();
    };
    ws.onmessage = ev => { let m; try { m = JSON.parse(ev.data); } catch (e) { return; } onMsg(m); };
    ws.onclose = ev => {
      st.sock = false; st.core = false; clearInterval(pingTimer);
      st.pending.forEach(p => p.resolve({ ok: false, msg: 'Conexión perdida.' })); st.pending.clear();
      if (ev.code === 4003) { st.err = 'Vinculación caducada. Vuelve a escanear el QR desde el PC.'; render(); header(); return; }
      header(); render();
      const wait = Math.min(30000, 1000 * Math.pow(2, st.retry++));
      retryTimer = setTimeout(connect, document.hidden ? Math.max(wait, 10000) : wait);
    };
    ws.onerror = () => {};
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && pair && (!st.ws || st.ws.readyState > 1)) { st.retry = 0; connect(); } });
  window.addEventListener('online', () => { st.retry = 0; connect(); });

  function onMsg(m) {
    if (m.t === 'status') { st.core = !!m.core; if (m.push != null) st.push = !!m.push; if (!st.core) st.live = null; header(); render(); return; }
    if (m.t === 'accounts') {
      const first = !st.live; st.core = true; st.live = m; header();
      if (first || st.view === 'accounts' || st.view === 'copy') scheduleRender();
      return;
    }
    if (m.t === 'testpush') { toast(m.msg || '', m.ok ? 'ok' : 'err'); return; }
    if (m.t === 'ack') { const p = st.pending.get(String(m.id)); if (p) { st.pending.delete(String(m.id)); p.resolve({ ok: !!m.ok, msg: m.msg, data: m.data }); } return; }
    if (m.t === 'event') { eventToast(m); return; }
    if (m.t === 'error') { st.err = m.msg || 'Error'; render(); return; }
  }

  function cmd(name, args) {
    return new Promise(resolve => {
      if (!st.ws || st.ws.readyState !== 1 || !st.core) return resolve({ ok: false, msg: 'NinjaTrader no está conectado.' });
      const id = 'm' + (++st.seq) + '_' + Date.now().toString(36);
      st.pending.set(id, { resolve });
      st.ws.send(JSON.stringify(Object.assign({ t: 'cmd', id, cmd: name }, args || {})));
      setTimeout(() => { if (st.pending.has(id)) { st.pending.delete(id); resolve({ ok: false, msg: 'NinjaTrader no ha respondido.' }); } }, 12000);
    });
  }

  /* ── utilidades UI ───────────────────────────────────────────── */
  function toast(msg, kind, title) {
    const d = document.createElement('div');
    d.className = 'toast ' + (kind || '');
    d.innerHTML = (title ? '<b>' + esc(title) + '</b>' : '') + esc(msg);
    $('#toasts').appendChild(d);
    setTimeout(() => d.remove(), kind === 'err' ? 6000 : 3800);
    if (navigator.vibrate && kind === 'err') navigator.vibrate(60);
  }
  const EV_T = { lock: 'Cuenta bloqueada', unlock: 'Cuenta desbloqueada', closeFail: 'Revisa la posición', blind: 'Escudo sin datos', blocked: 'Orden cancelada', copyWarn: 'Copiador' };
  function eventToast(m) {
    if (m.kind === 'entry' || m.kind === 'exit') {
      const pr = getPrefs(); if (!pr.includes(m.kind === 'entry' ? 'e' : 'x')) return;
      const t = String(m.title || ''); return toast(m.msg || '', /^SL/.test(t) ? 'err' : /^TP/.test(t) || m.kind === 'entry' ? 'ok' : '', t);
    }
    if (m.kind === 'div') { if (!getPrefs().includes('d')) return; return toast(m.msg || '', '', m.title || 'Divergencia'); }
    if (m.kind === 'tend') { if (!getPrefs().includes('t')) return; return toast(m.msg || '', '', m.title || 'Tendencial'); }
    if (EV_T[m.kind]) toast(m.msg || '', m.kind === 'unlock' ? 'ok' : 'err', EV_T[m.kind]);
  }
  const PREFS_LS = 'mdm.m.prefs';
  // ── Abrir el gráfico del PC con AnyDesk ──────────────────────────
  const AD_LS = 'mdm.m.anydesk';
  function adId() { try { return (localStorage.getItem(AD_LS) || '').replace(/[^\w@.-]/g, ''); } catch (e) { return ''; } }
  function openChart() {
    const id = adId();
    if (!id) { st.view = 'settings'; render(); window.scrollTo(0, 0); return toast('Pon el ID de AnyDesk de tu PC en Ajustes.', 'err'); }
    if (/android/i.test(navigator.userAgent)) {
      // 1º: AnyDesk conectando directamente al PC; si el móvil no lo admite, al menos se abre AnyDesk
      location.href = 'intent:' + id + '#Intent;scheme=anydesk;package=com.anydesk.anydeskandroid;end';
      setTimeout(() => { if (!document.hidden) location.href = 'intent://#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=com.anydesk.anydeskandroid;end'; }, 1500);
    } else {
      location.href = 'anydesk:' + id;
      setTimeout(() => { if (!document.hidden) toast('Abre AnyDesk y toca tu PC (' + id + ').', ''); }, 1800);
    }
  }
  function getPrefs() { let p = null; try { p = localStorage.getItem(PREFS_LS); } catch (e) {} return (p != null && /^[a-z,]*$/.test(p)) ? p.split(',').filter(Boolean) : ['e', 'x']; }
  function setPrefs(a) { try { localStorage.setItem(PREFS_LS, a.join(',')); } catch (e) {} }

  function sheet(html, bind) {
    const s = $('#sheet'), b = $('#sheetBox');
    b.innerHTML = html; s.hidden = false;
    const close = () => { s.hidden = true; b.innerHTML = ''; };
    s.querySelector('.sheet-bg').onclick = close;
    if (bind) bind(b, close);
    return close;
  }
  function confirmSheet(title, text, okLabel, danger, run) {
    sheet('<h3>' + esc(title) + '</h3><p>' + text + '</p><div class="row2"><button class="btn" data-x="no">Cancelar</button><button class="btn ' + (danger ? 'red' : 'gold') + '" data-x="si">' + esc(okLabel) + '</button></div>',
      (b, close) => b.addEventListener('click', async e => {
        const x = e.target.getAttribute('data-x');
        if (x === 'no') close();
        if (x === 'si') { e.target.disabled = true; e.target.textContent = 'Enviando…'; const r = await run(); close(); toast(r.ok ? (r.okMsg || 'Hecho') : (r.msg || 'No se pudo'), r.ok ? 'ok' : 'err'); }
      }));
  }

  /* ── mercado (hora de Nueva York) ────────────────────────────── */
  function zoned(tz) {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour12: false, weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date()).reduce((o, x) => (o[x.type] = x.value, o), {});
    return { wd: p.weekday, h: Number(p.hour) % 24, m: Number(p.minute), s: Number(p.second) };
  }
  const dur = min => { const h = Math.floor(min / 60), m = Math.round(min % 60); return (h ? h + ' h ' : '') + m + ' min'; };
  function market() {
    const ny = zoned('America/New_York');
    const d = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(ny.wd);
    const t = ny.h * 60 + ny.m + ny.s / 60;
    const O = 570, C = 960, BRK = 1020, RE = 1080;
    let g = true;
    if (d === 6) g = false;
    if (d === 0 && t < RE) g = false;
    if (d === 5 && t >= BRK) g = false;
    if (d >= 1 && d <= 4 && t >= BRK && t < RE) g = false;
    const wk = d >= 1 && d <= 5;
    if (wk && t >= O && t < C) return { l: 'Sesión NY abierta', s: 'cierra en ' + dur(C - t), dot: 'on' };
    if (wk && t < O && g) return { l: 'Globex · pre-apertura', s: 'NY abre en ' + dur(O - t), dot: 'warn' };
    if (g) return { l: 'Globex abierto', s: 'fuera de horario NY', dot: 'warn' };
    return { l: 'Mercado cerrado', s: '', dot: '' };
  }

  /* Aviso de festivo de EE. UU. bajo la línea de sesión: cerrado / media sesión (hasta 5 días antes) y
     festivo federal con mercado abierto (Columbus, Veterans: solo el mismo día) */
  function holidayInfo() {
    const t = new Date(); t.setHours(0, 0, 0, 0); const y = t.getFullYear(), tIso = nyIso(t);
    const wk = d => d.getDay() > 0 && d.getDay() < 6, vd = new Date(y, 10, 11);
    const fed = [{ date: nyIso(nthDow(y, 9, 1, 2)), name: 'Columbus Day' }].concat(wk(vd) ? [{ date: nyIso(vd), name: 'Veterans Day' }] : []);
    const DS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
    const L = holidays(y).concat(holidays(y + 1)).filter(x => x.date >= tIso).sort((a, b) => a.date.localeCompare(b.date));
    const h = L[0];
    if (h) {
      const dt = new Date(h.date + 'T00:00:00'), days = Math.round((dt - t) / 86400000);
      if (days <= 5) {
        const when = days === 0 ? 'hoy' : days === 1 ? 'mañana' : 'el ' + DS[dt.getDay()];
        return h.early ? { k: 'early', ic: '🟠', t: 'Media sesión ' + when + ' · ' + h.name, s: 'El mercado cierra a las 19:00 (hora de Madrid)' }
                       : { k: 'closed', ic: '🔴', t: 'Mercado cerrado ' + when + ' · ' + h.name, s: 'No hay sesión de Nueva York ese día' };
      }
    }
    const f = fed.find(x => x.date === tIso);
    if (f) return { k: 'fed', ic: '🇺🇸', t: 'Festivo en EE. UU. hoy · ' + f.name, s: 'Mercado abierto · bonos cerrados · menos volumen' };
    return null;
  }

  function header() {
    const c = $('#conn');
    if (!pair) { c.className = 'pill'; c.lastElementChild.textContent = 'Sin vincular'; }
    else if (st.sock && st.core) { c.className = 'pill on'; c.lastElementChild.textContent = 'NinjaTrader'; }
    else if (st.sock) { c.className = 'pill off'; c.lastElementChild.textContent = 'PC sin conexión'; }
    else { c.className = 'pill'; c.lastElementChild.textContent = 'Conectando…'; }
    const mk = market();
    $('#mkt').innerHTML = '<i class="' + mk.dot + '"></i><b>' + esc(mk.l) + '</b>' + (mk.s ? ' · ' + esc(mk.s) : '');
    const hi = holidayInfo(), he = $('#hol');
    if (he) { if (hi) { he.className = 'hol ' + hi.k; he.innerHTML = '<span class="ic">' + hi.ic + '</span><span><b>' + esc(hi.t) + '</b><small>' + esc(hi.s) + '</small></span>'; he.hidden = false; } else he.hidden = true; }
  }

  /* ── vistas ──────────────────────────────────────────────────── */
  let rq = false;
  // Mientras el dedo está en la pantalla (o justo al soltar, con la inercia) no se repinta:
  // repintar a mitad de un deslizamiento lo corta y lo devuelve al principio.
  let touching = false, touchEnd = 0, deferred = false;
  const touchBusy = () => touching || Date.now() - touchEnd < 600;
  document.addEventListener('touchstart', () => { touching = true; }, { passive: true });
  const onTouchEnd = () => { touching = false; touchEnd = Date.now(); setTimeout(() => { if (deferred && !touchBusy()) { deferred = false; scheduleRender(); } }, 650); };
  document.addEventListener('touchend', onTouchEnd, { passive: true });
  document.addEventListener('touchcancel', onTouchEnd, { passive: true });
  function scheduleRender() {
    if (touchBusy()) { deferred = true; return; }
    if (rq) return; rq = true; requestAnimationFrame(() => { rq = false; render(); });
  }

  /* ── instalar la app ─────────────────────────────────────────
     Android (Chrome): botón que abre la ventana de instalación del sistema.
     iPhone: Apple no deja instalar desde la web; se explica Compartir → Añadir.
     Instalada (abierta desde el icono): no sale nada. */
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; render(); });
  window.addEventListener('appinstalled', () => { installEvt = null; render(); toast('App instalada. Ábrela desde su icono.', 'ok'); });
  const INST_LS = 'mdm.m.instHide';
  function instHidden() { try { return Date.now() < Number(localStorage.getItem(INST_LS) || 0); } catch (e) { return false; } }
  function installBanner() {
    if (standalone() || instHidden()) return '';
    const shareIco = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
    if (isIOS) return '<div class="card inst"><img src="img/icon-192.png" alt=""><div><b>Instala la app en tu iPhone</b>' +
      '<small>Pulsa ' + shareIco + ' <b>Compartir</b> y después <b>Añadir a pantalla de inicio</b>. Así tendrás el icono y los avisos.</small></div>' +
      '<button class="inst-x" data-inst-x aria-label="Cerrar">×</button></div>';
    if (installEvt) return '<div class="card inst"><img src="img/icon-192.png" alt=""><div><b>Instala la app</b><small>Icono en tu pantalla de inicio, a pantalla completa y con avisos.</small></div>' +
      '<button class="btn gold" data-install>Instalar</button></div>';
    return '';
  }
  document.addEventListener('click', async e => {
    if (e.target.closest('[data-install]') && installEvt) {
      const ev = installEvt; installEvt = null;
      try { ev.prompt(); const r = await ev.userChoice; if (r && r.outcome !== 'accepted') installEvt = null; } catch (x) {}
      render();
    }
    if (e.target.closest('[data-inst-x]')) { try { localStorage.setItem(INST_LS, String(Date.now() + 3 * 864e5)); } catch (x) {} render(); }
  });

  function render() {
    const keepX = [...document.querySelectorAll('#view .pn-chips')].map(e => e.scrollLeft);
    renderInner();
    document.querySelectorAll('#view .pn-chips').forEach((e, i) => { if (keepX[i]) e.scrollLeft = keepX[i]; });
    if (!pair || st.view === 'accounts') { const b = installBanner(); if (b) $('#view').insertAdjacentHTML('afterbegin', b); }
  }

  function renderInner() {
    const v = $('#view');
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === st.view));
    if (!pair) { $('#tabs').hidden = true; v.innerHTML = pairView(); return; }
    $('#tabs').hidden = false;
    if (st.view === 'cal') { v.innerHTML = calView(); return; }
    if (st.view === 'settings') { v.innerHTML = settingsView(); bindSettings(); return; }
    if (st.err) { v.innerHTML = '<div class="card empty"><b>No se puede conectar</b>' + esc(st.err) +
      '<button class="btn gold wide" data-scan style="margin-top:16px">Escanear QR otra vez</button></div>'; return; }
    if (!st.sock) { v.innerHTML = '<div class="card empty"><b>Conectando…</b>Comprobando la conexión con tu PC.</div>'; return; }
    if (!st.core || !st.live) { v.innerHTML = '<div class="card empty"><b>Sin conexión con NinjaTrader</b>Abre NinjaTrader en tu PC y la conexión se restablecerá sola.</div>'; return; }
    if (st.view === 'pnl') { v.innerHTML = pnlView(); return; }
    v.innerHTML = st.view === 'copy' ? copyView() : accountsView();
  }

  function pairView() {
    return '<div class="pair"><img src="img/icon-512.png" alt=""><h1>Vincula tu móvil</h1>' +
      '<p class="mut">Controla tus cuentas de NinjaTrader desde aquí.</p>' +
      '<button class="btn gold wide" data-scan style="max-width:360px;margin:18px auto 0;display:flex;align-items:center;justify-content:center;gap:10px">' + ICON.qr + 'Escanear QR</button>' +
      '<div class="steps"><div>En tu PC, abre el <b>Centro de Control de Cuentas</b> y entra en <b>Móvil</b>.</div>' +
      '<div>Pulsa <b>Vincular móvil</b> y después <b>Mostrar QR</b>.</div>' +
      '<div>Aquí, pulsa <b>Escanear QR</b> y apunta la cámara al código. Listo.</div></div></div>';
  }

  /* ── lector de QR ────────────────────────────────────────────── */
  // Chrome en Android trae lector de códigos (BarcodeDetector). Donde no lo hay (iPhone),
  // se carga jsQR solo en ese momento.
  let scanStream = null, scanTimer = null;
  function loadJsQR() {
    if (window.jsQR) return Promise.resolve();
    return new Promise((ok, ko) => { const sc = document.createElement('script'); sc.src = 'vendor/jsQR.js'; sc.onload = ok; sc.onerror = ko; document.head.appendChild(sc); });
  }
  function parsePairText(t) {
    try {
      const u = new URL(String(t).trim());
      const h = new URLSearchParams(u.hash.slice(1));
      const c = h.get('c'), k = h.get('k');
      if (c && k && /^[A-Za-z0-9_-]{16,64}$/.test(c) && k.length >= 24) return { ch: c, key: k, pc: h.get('pc') || '', at: Date.now() };
    } catch (e) {}
    return null;
  }
  function stopScan() {
    clearTimeout(scanTimer); scanTimer = null;
    if (scanStream) { scanStream.getTracks().forEach(t => t.stop()); scanStream = null; }
    const o = document.getElementById('scanBox'); if (o) o.remove();
  }
  async function startScan() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('Este navegador no deja usar la cámara. Escanea el QR con la app de cámara del móvil.', 'err'); return; }
    const o = document.createElement('div'); o.id = 'scanBox'; o.className = 'scan';
    o.innerHTML = '<video playsinline muted autoplay></video><div class="scan-frame"></div><div class="scan-txt">Apunta al QR que sale en el PC</div><button class="btn" data-x="close">Cancelar</button>';
    document.body.appendChild(o);
    o.querySelector('[data-x=close]').onclick = stopScan;
    const video = o.querySelector('video');
    try {
      scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    } catch (e) {
      stopScan();
      toast(e && e.name === 'NotAllowedError' ? 'Has denegado la cámara. Permítela en los ajustes del navegador para escanear.' : 'No se ha podido abrir la cámara.', 'err');
      return;
    }
    video.srcObject = scanStream;
    try { await video.play(); } catch (e) {}
    let detector = null;
    if ('BarcodeDetector' in window) { try { detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch (e) { detector = null; } }
    if (!detector) { try { await loadJsQR(); } catch (e) { stopScan(); toast('No se ha podido cargar el lector de QR.', 'err'); return; } }
    const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
    const found = txt => {
      const p = parsePairText(txt);
      if (!p) { o.querySelector('.scan-txt').textContent = 'Ese QR no es el del Centro de Control de Cuentas'; return false; }
      stopScan();
      if (navigator.vibrate) navigator.vibrate(80);
      savePair(p); pair = p; st.err = ''; st.retry = 0;
      try { if (st.ws) st.ws.close(); } catch (e) {}
      header(); render(); connect();
      toast('Móvil vinculado' + (p.pc ? ' con ' + p.pc : ''), 'ok');
      return true;
    };
    const tick = async () => {
      if (!scanStream) return;
      try {
        if (video.readyState >= 2) {
          if (detector) {
            const r = await detector.detect(video);
            if (r && r.length && found(r[0].rawValue)) return;
          } else {
            const w = video.videoWidth, h = video.videoHeight, sc = Math.min(1, 720 / Math.max(w, h));
            cv.width = Math.round(w * sc); cv.height = Math.round(h * sc);
            cx.drawImage(video, 0, 0, cv.width, cv.height);
            const img = cx.getImageData(0, 0, cv.width, cv.height);
            const r = window.jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
            if (r && r.data && found(r.data)) return;
          }
        }
      } catch (e) {}
      scanTimer = setTimeout(tick, 180);
    };
    tick();
  }

  function rows() {
    const a = (st.live && st.live.accounts) || [];
    return a.map(x => Object.assign({}, x, { day: (Number(x.realized) || 0) + (Number(x.unrealized) || 0), positions: x.positions || [], sim: /^Sim\d*$/i.test(x.name) }))
      .sort((x, y) => (y.positions.length > 0) - (x.positions.length > 0) || x.sim - y.sim || x.name.localeCompare(y.name));
  }

  function lockLeft(s) {
    const sec = Math.max(0, Math.round(((Number(s.until) || 0) - Date.now()) / 1000));
    return Math.floor(sec / 3600) + ':' + pad(Math.floor(sec % 3600 / 60));
  }

  // Estrategias de la cuenta (Core 1.6+): una línea por estrategia, activa o desactivada
  const MES = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
  function contractName(inst) {   // "GC 02-27" -> "GC FEB27"
    const m = String(inst || '').match(/^(\S+)\s+(\d{2})-(\d{2})$/);
    return m ? m[1] + ' ' + (MES[+m[2] - 1] || m[2]) + m[3] : String(inst || '');
  }
  function stratsHtml(list) {
    if (!Array.isArray(list) || !list.length) return '';
    return '<div class="stl">' + list.map(g => {
      const on = !!g.enabled;
      const nm = /^\s*\(/.test(g.name || '') ? 'Estrategia' : (g.name || '');   // nunca la lista de parámetros
      return '<div class="st ' + (on ? 'on' : 'off') + '"><i></i><div><b>' + esc(nm) + (g.version ? ' <span class="v">v' + esc(g.version) + '</span>' : '') + '</b>' +
        '<small>' + (on ? '' : 'Desactivada · ') + esc(g.contract || contractName(g.instrument)) + (g.chart ? ' · ' + esc(g.chart) : '') +
        ' · ' + (g.template ? 'plantilla <em>' + esc(g.template) + '</em>' + (g.modified ? ' <span class="mod">(modificada)</span>' : '') : '<span class="mut">plantilla personalizada</span>') + '</small></div></div>';
    }).join('') + '</div>';
  }

  // Saldo de la cuenta en vivo: liquidación neta (efectivo + flotante); si el bróker no la da, efectivo + flotante
  function saldo(x) {
    const nl = Number(x.netLiq), c = Number(x.cash);
    if (nl > 0) return nl;
    if (c > 0) return c + (Number(x.unrealized) || 0);
    return null;
  }

  // Mini gráfico de velas (estructura: subida, máximo, máximo más bajo y caída), en recuadro oscuro
  const ICON_CHART = '<span class="ic-chart"><svg viewBox="0 0 60 34" aria-hidden="true"><line x1="13.88" x2="13.88" y1="22.8" y2="27.1" stroke="#22c55e" stroke-width=".55"/><rect x="13.32" y="24" width="1.12" height="2" fill="#22c55e"/><line x1="15.63" x2="15.63" y1="19.4" y2="25.6" stroke="#22c55e" stroke-width=".55"/><rect x="15.07" y="21" width="1.12" height="3" fill="#22c55e"/><line x1="17.38" x2="17.38" y1="16" y2="22.1" stroke="#22c55e" stroke-width=".55"/><rect x="16.82" y="18" width="1.12" height="3" fill="#22c55e"/><line x1="19.13" x2="19.13" y1="12.8" y2="19.6" stroke="#22c55e" stroke-width=".55"/><rect x="18.57" y="14" width="1.12" height="4" fill="#22c55e"/><line x1="20.88" x2="20.88" y1="9.4" y2="15.1" stroke="#22c55e" stroke-width=".55"/><rect x="20.32" y="11" width="1.12" height="3" fill="#22c55e"/><line x1="22.63" x2="22.63" y1="6" y2="12.6" stroke="#22c55e" stroke-width=".55"/><rect x="22.07" y="8" width="1.12" height="3" fill="#22c55e"/><line x1="24.38" x2="24.38" y1="4.8" y2="9.1" stroke="#22c55e" stroke-width=".55"/><rect x="23.82" y="6" width="1.12" height="2" fill="#22c55e"/><line x1="26.13" x2="26.13" y1="4.4" y2="10.6" stroke="#ef4444" stroke-width=".55"/><rect x="25.57" y="6" width="1.12" height="3" fill="#ef4444"/><line x1="27.88" x2="27.88" y1="7" y2="14.1" stroke="#ef4444" stroke-width=".55"/><rect x="27.32" y="9" width="1.12" height="4" fill="#ef4444"/><line x1="29.63" x2="29.63" y1="11.8" y2="16.6" stroke="#ef4444" stroke-width=".55"/><rect x="29.07" y="13" width="1.12" height="2" fill="#ef4444"/><line x1="31.38" x2="31.38" y1="10.4" y2="16.1" stroke="#22c55e" stroke-width=".55"/><rect x="30.82" y="12" width="1.12" height="3" fill="#22c55e"/><line x1="33.13" x2="33.13" y1="8" y2="13.6" stroke="#22c55e" stroke-width=".55"/><rect x="32.57" y="10" width="1.12" height="2" fill="#22c55e"/><line x1="34.88" x2="34.88" y1="7.8" y2="11.1" stroke="#22c55e" stroke-width=".55"/><rect x="34.32" y="9" width="1.12" height="1" fill="#22c55e"/><line x1="36.63" x2="36.63" y1="7.4" y2="13.6" stroke="#ef4444" stroke-width=".55"/><rect x="36.07" y="9" width="1.12" height="3" fill="#ef4444"/><line x1="38.38" x2="38.38" y1="10" y2="17.1" stroke="#ef4444" stroke-width=".55"/><rect x="37.82" y="12" width="1.12" height="4" fill="#ef4444"/><line x1="40.13" x2="40.13" y1="14.8" y2="20.6" stroke="#ef4444" stroke-width=".55"/><rect x="39.57" y="16" width="1.12" height="3" fill="#ef4444"/><line x1="41.88" x2="41.88" y1="17.4" y2="23.1" stroke="#ef4444" stroke-width=".55"/><rect x="41.32" y="19" width="1.12" height="3" fill="#ef4444"/><line x1="43.63" x2="43.63" y1="18" y2="23.6" stroke="#22c55e" stroke-width=".55"/><rect x="43.07" y="20" width="1.12" height="2" fill="#22c55e"/><line x1="45.38" x2="45.38" y1="15.8" y2="21.1" stroke="#22c55e" stroke-width=".55"/><rect x="44.82" y="17" width="1.12" height="3" fill="#22c55e"/><line x1="47.13" x2="47.13" y1="14.4" y2="18.6" stroke="#22c55e" stroke-width=".55"/><rect x="46.57" y="16" width="1.12" height="1" fill="#22c55e"/><line x1="48.88" x2="48.88" y1="14" y2="20.1" stroke="#ef4444" stroke-width=".55"/><rect x="48.32" y="16" width="1.12" height="3" fill="#ef4444"/><line x1="50.63" x2="50.63" y1="17.8" y2="24.6" stroke="#ef4444" stroke-width=".55"/><rect x="50.07" y="19" width="1.12" height="4" fill="#ef4444"/><line x1="52.38" x2="52.38" y1="21.4" y2="27.1" stroke="#ef4444" stroke-width=".55"/><rect x="51.82" y="23" width="1.12" height="3" fill="#ef4444"/><line x1="54.13" x2="54.13" y1="22" y2="27.6" stroke="#22c55e" stroke-width=".55"/><rect x="53.57" y="24" width="1.12" height="2" fill="#22c55e"/><line x1="55.88" x2="55.88" y1="22.8" y2="28.1" stroke="#ef4444" stroke-width=".55"/><rect x="55.32" y="24" width="1.12" height="3" fill="#ef4444"/><line x1="57.63" x2="57.63" y1="25.4" y2="30.6" stroke="#ef4444" stroke-width=".55"/><rect x="57.07" y="27" width="1.12" height="2" fill="#ef4444"/><circle cx="26.13" cy="7.5" r="2.6" fill="#ef4444" fill-opacity=".28" stroke="#ef4444" stroke-width=".7"/><circle cx="26.13" cy="7.5" r="3.1" fill="none" stroke="#e8c766" stroke-width=".3"/><circle cx="31.38" cy="13.5" r="2.1" fill="#22c55e" fill-opacity=".28" stroke="#22c55e" stroke-width=".7"/><circle cx="31.38" cy="13.5" r="2.6" fill="none" stroke="#e8c766" stroke-width=".3"/><circle cx="52.38" cy="24.5" r="2.3" fill="#ef4444" fill-opacity=".28" stroke="#ef4444" stroke-width=".7"/><circle cx="52.38" cy="24.5" r="2.8" fill="none" stroke="#e8c766" stroke-width=".3"/></svg><img class="ic-logo" src="img/mdm-marca.png" alt=""></span>';

  function accountsView() {
    const r = rows();
    if (!r.length) return '<div class="card empty"><b>Sin cuentas activas</b>NinjaTrader está conectado, pero no hay ninguna cuenta conectada a su bróker.</div>';
    const day = r.reduce((s, x) => s + x.day, 0);
    const npos = r.reduce((s, x) => s + x.positions.length, 0);
    const nlock = r.filter(x => x.shield && x.shield.locked).length;
    let h = '<div class="card hero"><div><div class="lbl">P&amp;L de hoy</div><div class="big mono ' + cls(day) + '">' + money(day, true) + '</div></div>' +
      '<div class="side">' + r.length + ' cuentas<b>' + npos + ' pos.</b>' + (nlock ? '<span style="color:#fca5a5">🔒 ' + nlock + '</span>' : '') +
      (npos ? '<button class="btn red closeall" data-closeall>' + ICON.stop + 'Cerrar todas</button>' : '') + '</div></div>' +   // solo con operaciones abiertas
      '<button class="btn gold wide chartbtn" data-chart style="margin:-2px 0 12px">' + ICON_CHART + 'Abrir gráfico' + (adId() ? '' : ' (configúralo en Ajustes)') + '</button>';
    h += r.map(x => {
      const s = x.shield;
      let shd;
      if (!s) shd = '<span class="shd offs">—</span>';
      else if (s.locked) shd = '<span class="shd lk">' + ICON.lock + 'Bloqueada · ' + lockLeft(s) + '</span>';
      else if (s.protected) shd = '<span class="shd on">' + ICON.shield + 'Protegida</span>';
      else shd = '<span class="shd offs">' + ICON.shield + 'Sin escudo</span>';
      const pos = x.positions.map(p => '<span class="posb ' + (p.side === 'Long' ? 'long' : 'short') + '">' + (p.side === 'Long' ? 'Compra ' : 'Venta ') + p.qty + ' ' + esc(p.root) +
        ' <span class="mut" style="font-weight:500">@ ' + Number(p.avg).toLocaleString('es-ES', { maximumFractionDigits: 2 }) + '</span></span>').join(' ');
      return '<div class="card acc' + (s && s.locked ? ' locked' : '') + '">' +
        '<div class="acc-h"><div><div class="acc-n">' + esc(x.name) + '</div><div class="acc-c">' + esc(x.connection || '') + (x.orders ? ' · ' + x.orders + ' órdenes' : '') + '</div></div>' +
        (saldo(x) != null
          ? '<div class="acc-p mono"><small>Saldo</small>' + money(saldo(x), false) +   // saldo en vivo (incluye el flotante)
            '<span class="acc-d ' + cls(x.day) + '">' + money(x.day, true) + '</span></div></div>'
          : '<div class="acc-p mono ' + cls(x.day) + '"><small>Hoy</small>' + money(x.day, true) + '</div></div>') +
        '<div class="acc-row"><span>Realizado <b class="mono ' + cls(x.realized) + '">' + money(x.realized, true) + '</b></span><span' + (x.positions.length ? ' class="flt-on"><i class="flt-dot"></i>Flotante' : '>Flotante') + ' <b class="mono ' + cls(x.unrealized) + '">' + money(x.unrealized, true) + '</b></span></div>' +
        (pos ? '<div>' + pos + '</div>' : '') +
        stratsHtml(x.strategies) +
        (s && s.locked && s.reason ? '<div class="acc-c" style="margin-top:8px;color:#fca5a5">' + esc(s.reason) + '</div>' : '') +
        '<div class="acc-f">' + shd + '<button class="btn" data-acts="' + esc(x.name) + '">Acciones</button></div></div>';
    }).join('');
    return h;
  }

  // Cerrar TODAS las posiciones de todas las cuentas (aplana cada cuenta con posición: cierra a mercado y cancela sus órdenes)
  function closeAllSheet() {
    const acc = rows().filter(x => x.positions.length);
    if (!acc.length) return toast('No hay posiciones abiertas.', 'ok');
    const lst = acc.map(x => '<div class="ca-row"><b>' + esc(x.name) + '</b><span>' + x.positions.map(p => (p.side === 'Long' ? 'Compra ' : 'Venta ') + p.qty + ' ' + esc(p.root)).join(', ') +
      ' · <b class="' + cls(x.unrealized) + '">' + money(x.unrealized, true) + '</b></span></div>').join('');
    confirmSheet('Cerrar todas las posiciones',
      'Se cerrarán <b>A MERCADO</b> todas las posiciones abiertas y se cancelarán sus órdenes (SL y TP) en <b>' + acc.length + (acc.length === 1 ? ' cuenta' : ' cuentas') + '</b>:' +
      '<div class="ca-list">' + lst + '</div>¿Seguro?', 'Sí, cerrar todas', true,
      async () => {
        const res = await Promise.all(acc.map(x => cmd('flatten', { account: x.name }).then(r => Object.assign({ name: x.name }, r))));
        const bad = res.filter(r => !r.ok);
        return bad.length ? { ok: false, msg: 'No se pudo cerrar: ' + bad.map(r => r.name + ' (' + (r.msg || 'error') + ')').join(', ') }
                          : { ok: true, okMsg: 'Orden de cierre enviada en ' + acc.length + (acc.length === 1 ? ' cuenta' : ' cuentas') };
      });
  }

  function actionsSheet(name) {
    const x = rows().find(a => a.name === name); if (!x) return;
    const s = x.shield || {};
    const cfg = s.rules || (st.live && st.live.shieldCfg) || {};   // Core 1.5+: ventana de escudo por cuenta
    const winOpen = !!cfg.shieldWindowOpen || !!cfg.shieldWindowAvailable;
    const canOff = s.protected && winOpen;   // sin escudo = cuenta libre, aunque esté bloqueada
    const hasPos = x.positions.length > 0;
    sheet('<h3>' + esc(name) + '</h3><p>' + esc(x.connection || '') + ' · Hoy <b class="' + cls(x.day) + '">' + money(x.day, true) + '</b></p>' +
      '<div class="set" style="border:1px solid var(--line);border-radius:14px;padding:12px 14px;margin-bottom:8px;background:var(--card)"><div><b>Escudo</b><small>' +
      (s.locked && !s.dayLock && s.protected ? (canOff ? 'Bloqueada. Si quitas el escudo se desbloquea y queda libre.' : 'Bloqueada. La ventana para quitar el escudo ya se ha cerrado hoy.') : s.protected ? (canOff ? 'Protegida. Puedes quitarlo mientras la ventana de escudos esté abierta.' : 'Protegida. La ventana para quitarlo ya se ha cerrado hoy.') : 'Sin protección. Actívalo para aplicar tus reglas.') +
      '</small></div><label class="sw"><input type="checkbox" id="swShield"' + (s.protected ? ' checked' : '') + ((s.protected && !canOff) ? ' disabled' : '') + '><span></span></label></div>' +
      (!s.locked
        ? '<button class="opt gold" data-a="daylock">' + ICON.lock + '<div><b>Bloquear por hoy</b><small>No abrirá más operaciones hasta las 00:00 (hora de Madrid), ni el bot ni a mano.</small></div></button>'
        : '<button class="opt gold" data-a="unlock"' + (s.dayLock ? '' : ' disabled') + '>' + ICON.lock + '<div><b>Desbloquear</b><small>' +
          (s.dayLock ? 'Bloqueada por hoy desde el móvil. Vuelve a dejarla operar.' : 'La han bloqueado los escudos. Para dejarla libre, quita el escudo.') + '</small></div></button>') +
      '<button class="opt danger" data-a="flatten"' + (!(hasPos || x.orders) ? ' disabled' : '') + '>' + ICON.stop + '<div><b>Aplanar cuenta</b><small>' + (hasPos ? 'Cierra a mercado todas las posiciones.' : 'No hay posiciones abiertas.') + '</small></div></button>' +
      '<h2 style="margin:18px 0 8px">Operaciones de hoy</h2><div id="accTrades"><div class="mut" style="padding:10px 0;font-size:13px">Cargando…</div></div>',
      (b, close) => {
        loadAccTrades(name, b.querySelector('#accTrades'));
        b.querySelector('#swShield').addEventListener('change', async e => {
          const on = e.target.checked; e.target.disabled = true;
          const r = await cmd('shield', { account: name, on });
          if (!r.ok) { e.target.checked = !on; toast(r.msg, 'err'); } else toast(on ? 'Escudo activado en ' + name : 'Escudo quitado en ' + name, 'ok');
          e.target.disabled = false;
        });
        b.addEventListener('click', e => {
          const a = e.target.closest('[data-a]'); if (!a || a.disabled) return;
          const k = a.dataset.a;
          if (k === 'flatten') { close(); confirmSheet('Aplanar cuenta', 'Se cerrarán <b>A MERCADO</b> todas las posiciones de <b>' + esc(name) + '</b> y se cancelarán sus órdenes.' +
            (hasPos ? '<br><br>' + x.positions.map(p => (p.side === 'Long' ? 'Compra ' : 'Venta ') + p.qty + ' ' + esc(p.root)).join(', ') : ''), 'Sí, aplanar', true,
            async () => Object.assign(await cmd('flatten', { account: name }), { okMsg: 'Orden de aplanar enviada: ' + name })); }
          if (k === 'daylock') { close(); confirmSheet('Bloquear ' + name + ' por hoy',
            '<b>Tranquilo.</b> Pulsando este botón lo único que va a pasar es que esta cuenta por hoy ya no va a operar más.' +
            (hasPos ? '<br><br>La posición abierta <b>no se cierra</b>: sigue con su SL y su TP.' : '') +
            '<br><br><span class="mut">Mañana a las 00:00 (hora de Madrid) se desbloquea sola.</span>', 'Sí, bloquear', false,
            async () => Object.assign(await cmd('dayLock', { account: name }), { okMsg: name + ' bloqueada por hoy' })); }
          if (k === 'unlock') { close(); confirmSheet('Desbloquear ' + name,
            'La cuenta vuelve a poder operar hoy: <b>el bot podrá entrar de nuevo</b> si tiene setup.<br><br>¿Seguro que quieres desbloquearla?', 'Sí, desbloquear', true,
            async () => Object.assign(await cmd('phoneUnlock', { account: name }), { okMsg: name + ' desbloqueada' })); }
        });
      });
  }

  function copyView() {
    const c = st.live && st.live.copy;
    if (!c) return '<div class="card empty"><b>Copiador no disponible</b>Actualiza MDMgestorCuentas en NinjaTrader.</div>';
    const fol = c.followers || [], ml = String(c.master || '').toLowerCase();
    const fOf = n => fol.find(f => f.name.toLowerCase() === n.toLowerCase());
    const names = [...new Set(rows().map(x => x.name).concat(fol.map(f => f.name)))].filter(n => n.toLowerCase() !== ml);
    const act = names.filter(n => { const f = fOf(n); return f && f.enabled; }).length;
    let h = '<div class="card"><div class="power"><button class="pw' + (c.on ? ' on' : '') + '" id="cpPower" aria-label="Encender o apagar">' + ICON.power + '</button>' +
      '<div><b>' + (c.on ? 'Copiador encendido' : 'Copiador apagado') + '</b><small>' + (c.on ? 'Lo que se ejecute en la maestra se copia en las seguidoras activas.' : 'Enciéndelo cuando vayas a operar.') + '</small></div></div>' +
      '<div class="fl"><div><small>Cuenta maestra</small><span class="n">' + (c.master ? esc(c.master) : 'Sin elegir') + '</span>' + (c.master && !c.masterOk ? '<small style="color:#fca5a5">sin conexión</small>' : '') + '</div>' +
      '<button class="btn" id="cpMaster">Cambiar</button></div></div>';
    h += '<h2>Seguidoras · ' + act + ' activas</h2><div class="card">' + (names.length ? names.map(n => {
      const f = fOf(n) || { name: n, ratio: 1, enabled: false, connected: rows().some(x => x.name === n) };
      const tag = f.locked ? '<span class="tag bad">🔒</span>' : f.connected === false ? '<span class="tag mut">sin conexión</span>' : '';
      return '<div class="fl"><div><span class="n">' + esc(n) + '</span><small>x' + Number(f.ratio || 1).toLocaleString('es-ES') + (f.last ? ' · ' + esc(f.last) + (f.lastAt ? ' ' + esc(f.lastAt) : '') : '') + '</small></div>' +
        '<div style="display:flex;align-items:center;gap:8px">' + tag + '<label class="sw"><input type="checkbox" data-cpf="' + esc(n) + '"' + (f.enabled ? ' checked' : '') + '><span></span></label></div></div>';
    }).join('') : '<div class="empty" style="padding:14px">No hay más cuentas conectadas.</div>') + '</div>' +
      '<p class="mut" style="font-size:11.5px;text-align:center;margin:6px 8px 0">El ratio de cada seguidora se cambia desde el PC.</p>';
    if (c.feed && c.feed.length) h += '<h2>Últimos movimientos</h2><div class="card feed">' + c.feed.slice(0, 12).map(x => '<div>' + esc(x) + '</div>').join('') + '</div>';
    return h;
  }
  function masterSheet() {
    const c = (st.live && st.live.copy) || {}, cur = String(c.master || '').toLowerCase();
    const list = rows();
    sheet('<h3>Cuenta maestra</h3><p>Lo que se ejecute en esta cuenta se copiará en las seguidoras. Recomendado: una cuenta <b>Sim</b>.' +
      (c.on ? '<br><b style="color:#fcd34d">El copiador está encendido: al cambiarla se apagará por seguridad.</b>' : '') + '</p>' +
      list.map(x => '<button class="opt' + (x.name.toLowerCase() === cur ? ' gold' : '') + '" data-cpm="' + esc(x.name) + '"' + (x.name.toLowerCase() === cur ? ' disabled' : '') + '><div><b>' + esc(x.name) + '</b><small>' +
        esc(x.sim ? 'Simulación' : (x.connection || '')) + (x.positions.length ? ' · con posición abierta' : '') + (x.name.toLowerCase() === cur ? ' · maestra actual' : '') + '</small></div></button>').join('') +
      '<button class="btn wide" data-x="close" style="margin-top:6px">Cancelar</button>',
      (b, close) => b.addEventListener('click', async e => {
        if (e.target.closest('[data-x=close]')) return close();
        const o = e.target.closest('[data-cpm]'); if (!o || o.disabled) return;
        o.disabled = true; o.querySelector('small').textContent = 'Enviando…';
        const r = await cmd('copyMaster', { account: o.dataset.cpm });
        close(); toast(r.ok ? 'Maestra: ' + o.dataset.cpm : (r.msg || 'No se pudo'), r.ok ? 'ok' : 'err');
      }));
  }

  /* ── calendario ──────────────────────────────────────────────── */
  let calBusy = false, calFailAt = 0;
  async function loadCal(force) {
    if (calBusy) return;
    if (!force && st.cal && Date.now() - st.calAt < 10 * 60e3) return;
    if (!force && !st.cal && Date.now() - calFailAt < 60e3) return;
    calBusy = true;
    try {
      const r = await fetch('api/calendar', { cache: 'no-store' });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'sin datos');
      st.cal = j.events; st.calAt = Date.now(); st.calErr = '';
    } catch (e) { st.calErr = 'No se ha podido cargar el calendario. Se reintenta en un minuto.'; calFailAt = Date.now(); }
    calBusy = false;
    if (st.view === 'cal') render();
  }
  function nyIso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function nthDow(y, m, dow, n) { const d = new Date(y, m, 1); while (d.getDay() !== dow) d.setDate(d.getDate() + 1); d.setDate(d.getDate() + 7 * (n - 1)); return d; }
  function lastDow(y, m, dow) { const d = new Date(y, m + 1, 0); while (d.getDay() !== dow) d.setDate(d.getDate() - 1); return d; }
  function easter(y) { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3),
    h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(y, mo - 1, da); }
  function observed(d) { const x = new Date(d); if (x.getDay() === 6) x.setDate(x.getDate() - 1); else if (x.getDay() === 0) x.setDate(x.getDate() + 1); return x; }
  function holidays(y) {
    const L = [], add = (d, n) => L.push({ date: nyIso(d), name: n, early: false });
    const ny = new Date(y, 0, 1); if (ny.getDay() !== 6) add(observed(ny), 'Año Nuevo');
    add(nthDow(y, 0, 1, 3), 'Martin Luther King Jr.'); add(nthDow(y, 1, 1, 3), 'Presidents\' Day');
    const gf = easter(y); gf.setDate(gf.getDate() - 2); add(gf, 'Viernes Santo');
    add(lastDow(y, 4, 1), 'Memorial Day'); add(observed(new Date(y, 5, 19)), 'Juneteenth'); add(observed(new Date(y, 6, 4)), 'Independencia');
    add(nthDow(y, 8, 1, 1), 'Labor Day'); const tg = nthDow(y, 10, 4, 4); add(tg, 'Acción de Gracias'); add(observed(new Date(y, 11, 25)), 'Navidad');
    const closed = new Set(L.map(h => h.date));
    const early = (d, n) => { if (d.getDay() > 0 && d.getDay() < 6 && !closed.has(nyIso(d))) L.push({ date: nyIso(d), name: n, early: true }); };
    early(new Date(y, 6, 3), 'Víspera de Independencia'); const bf = new Date(tg); bf.setDate(bf.getDate() + 1); early(bf, 'Viernes de Acción de Gracias'); early(new Date(y, 11, 24), 'Nochebuena');
    return L;
  }
  function calView() {
    if (!st.cal) { loadCal(); return '<div class="card empty"><b>' + (st.calErr ? 'Calendario no disponible' : 'Cargando calendario…') + '</b>' + esc(st.calErr) + '</div>'; }
    const now = Date.now();
    const ev = st.cal.slice().sort((a, b) => (a.ts || Date.parse(a.day) || 0) - (b.ts || Date.parse(b.day) || 0));
    const next = ev.find(e => e.ts && e.ts > now && e.impact === 'high') || ev.find(e => e.ts && e.ts > now);
    let h = '';
    if (next) {
      const ms = next.ts - now, s = Math.floor(ms / 1000), H = Math.floor(s / 3600), M = Math.floor(s % 3600 / 60), S = s % 60;
      const cd = H >= 24 ? Math.floor(H / 24) + ' d ' + (H % 24) + ' h' : H > 0 ? H + 'h ' + pad(M) + 'm' : M + 'm ' + pad(S) + 's';
      h += '<div class="card next"><div class="lbl"><span class="imp ' + next.impact + '"></span>Próxima noticia</div><div class="tt">' + esc(next.title) + '</div>' +
        '<div class="cd mono" id="cd">' + cd + '</div><div class="mut" style="font-size:13px;margin-top:4px">' +
        new Date(next.ts).toLocaleString('es-ES', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) + '</div></div>';
    }
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const byDay = new Map();
    ev.forEach(e => {
      const d = e.ts ? new Date(e.ts) : (e.day ? new Date(e.day + 'T12:00:00') : null); if (!d) return;
      const dd = new Date(d); dd.setHours(0, 0, 0, 0); if (dd < today) return;
      const k = nyIso(dd); if (!byDay.has(k)) byDay.set(k, { d: dd, list: [] }); byDay.get(k).list.push(e);
    });
    h += '<h2>Noticias USD</h2><div class="card">';
    if (!byDay.size) h += '<div class="empty" style="padding:14px">No quedan noticias esta semana.</div>';
    byDay.forEach(g => {
      const diff = Math.round((g.d - today) / 864e5);
      const lbl = diff === 0 ? 'Hoy' : diff === 1 ? 'Mañana' : g.d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'short' });
      h += '<div class="dayh" style="margin-top:12px">' + esc(lbl) + '</div>' + g.list.map(e => {
        const past = e.ts && e.ts < now - 5 * 60e3;
        const hh = e.ts ? new Date(e.ts).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : (e.timeText || '—');
        const det = [e.actual ? 'Real <b>' + esc(e.actual) + '</b>' : '', e.forecast ? 'Prev. <b>' + esc(e.forecast) + '</b>' : '', e.previous ? 'Ant. <b>' + esc(e.previous) + '</b>' : ''].filter(Boolean).join(' · ');
        return '<div class="ev' + (past ? ' past' : '') + '"><div class="h mono">' + esc(hh) + '</div><div><div class="t"><span class="imp ' + e.impact + '"></span>' + esc(e.title) + '</div>' + (det ? '<div class="d">' + det + '</div>' : '') + '</div></div>';
      }).join('');
    });
    h += '</div>';
    const y = new Date().getFullYear(), tIso = nyIso(today);
    const hol = holidays(y).concat(holidays(y + 1)).filter(x => x.date >= tIso).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
    h += '<h2>Festivos de la bolsa</h2><div class="card">' + hol.map(x => {
      const d = new Date(x.date + 'T12:00:00'), days = Math.round((new Date(x.date + 'T00:00:00') - today) / 864e5);
      return '<div class="hol"><div>' + esc(x.name) + (x.early ? ' <small>· cierre 13:00 NY</small>' : '') + '</div><small>' +
        (days === 0 ? 'hoy' : days === 1 ? 'mañana' : d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })) + '</small></div>';
    }).join('') + '</div>';
    return h;
  }

  /* ── ajustes y avisos ────────────────────────────────────────── */
  function standalone() { return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }
  async function pushState() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'no';
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    return sub && Notification.permission === 'granted' ? 'on' : 'off';
  }
  function b64ToU8(b) { const p = '='.repeat((4 - b.length % 4) % 4); const r = atob((b + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, c => c.charCodeAt(0)); }
  async function enablePush() {
    const k = await fetch('api/vapid').then(r => r.json()).catch(() => ({}));
    if (!k.key) throw new Error('Los avisos todavía no están activados en el servidor.');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Has denegado los avisos. Actívalos en los ajustes del navegador.');
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(k.key) });
    const j = sub.toJSON();
    if (!st.ws || st.ws.readyState !== 1) throw new Error('Sin conexión con el servidor.');
    st.ws.send(JSON.stringify({ t: 'sub', endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, prefs: getPrefs().join(',') }));
  }
  async function disablePush() {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) { try { st.ws && st.ws.send(JSON.stringify({ t: 'unsub', endpoint: sub.endpoint })); } catch (e) {} await sub.unsubscribe(); }
  }
  function settingsView() {
    const inst = standalone() ? '' : '<div class="card"><div class="set"><div><b>Instalar en el móvil</b><small>' +
      (isIOS ? 'En Safari: botón Compartir → «Añadir a pantalla de inicio». Así funcionan también los avisos.' : 'En Chrome: menú ⋮ → «Añadir a pantalla de inicio» o «Instalar aplicación».') + '</small></div></div></div>';
    return inst + '<h2>Avisos</h2><div class="card"><div class="set"><div><b>Avisos en el móvil</b><small id="pushTxt">Entradas, cierres (TP, BE o SL) y, si quieres, escudos, copiador, divergencias y cruces de MDMtendencial.</small></div>' +
      '<label class="sw"><input type="checkbox" id="swPush" disabled><span></span></label></div>' +
      '<div id="prefRows" hidden>' + [['e', 'Entradas', 'Cuando se abre una posición: compra o venta, contratos y precio.'],
        ['x', 'Cierres', 'TP, BE o SL con el resultado en $.'],
        ['r', 'Escudos y copiador', 'Cuenta bloqueada o desbloqueada y avisos del copiador.'],
        ['d', 'Divergencias', 'Cuando MDMdivergence marca una divergencia nueva (DIV ▲ / DIV ▼) en tiempo real.'],
        ['t', 'Tendencial', 'Cuando en MDMtendencial la rápida cruza las dos medias (TEND ▲ / TEND ▼) en tiempo real.']].map(([k, t, d]) =>
        '<div class="set"><div><b>' + t + '</b><small>' + d + '</small></div><label class="sw"><input type="checkbox" data-pref="' + k + '"' + (getPrefs().includes(k) ? ' checked' : '') + '><span></span></label></div>').join('') + '</div>' +
      '<div class="set" id="pushTestRow" hidden><div><b>Probar avisos</b><small>Bloquea el móvil después de pulsar: te llegará un aviso de prueba.</small></div><button class="btn" id="pushTest">Probar</button></div></div>' +
      '<h2>Gráfico (AnyDesk)</h2><div class="card"><div class="set" style="flex-wrap:wrap"><div><b>ID de AnyDesk de tu PC</b><small>Lo ves en AnyDesk del PC («Este escritorio»). El botón «Abrir gráfico» abre AnyDesk conectado a él.</small></div>' +
      '<input id="adId" inputmode="numeric" autocomplete="off" placeholder="123 456 789" value="' + esc(adId()) + '" style="flex:1 1 100%;margin-top:10px;padding:11px 12px;border-radius:10px;border:1px solid var(--line2);background:var(--card);color:var(--t1);font:600 16px inherit"></div>' +
      '<div class="set"><div><b>Probar</b><small>Necesitas AnyDesk instalado en el móvil.</small></div><button class="btn" id="adTest">Abrir gráfico</button></div></div>' +
      '<h2>Vinculación</h2><div class="card"><div class="set"><div><b>PC vinculado</b><small>' + (pair && pair.pc ? esc(pair.pc) + ' · ' : '') +
      (st.core ? 'NinjaTrader conectado' : st.sock ? 'NinjaTrader sin conexión' : 'sin conexión') + '</small></div></div>' +
      '<div class="set"><div><b>Desvincular este móvil</b><small>Para volver a usarlo tendrás que escanear el QR otra vez.</small></div><button class="btn" id="unpair">Desvincular</button></div></div>' +
      '<p class="mut" style="text-align:center;font-size:12px;margin-top:18px">Las reglas de los escudos y la configuración del copiador se cambian desde el PC.</p>';
  }
  async function bindSettings() {
    const ad = $('#adId');
    if (ad) ad.onchange = ad.onblur = () => { try { localStorage.setItem(AD_LS, ad.value.replace(/[^\w@.-]/g, '')); } catch (e) {} };
    const adt = $('#adTest'); if (adt) adt.onclick = () => { if (ad) { try { localStorage.setItem(AD_LS, ad.value.replace(/[^\w@.-]/g, '')); } catch (e) {} } openChart(); };
    const sw = $('#swPush'), txt = $('#pushTxt');
    if (isIOS && !standalone()) { txt.textContent = 'En iPhone, primero añade la app a la pantalla de inicio.'; }
    else {
      const ps = await pushState().catch(() => 'no');
      if (ps === 'no') txt.textContent = 'Este navegador no admite avisos.';
      else {
        const k = await fetch('api/vapid').then(r => r.json()).catch(() => ({}));
        if (!k.key) txt.textContent = 'Los avisos todavía no están activados en el servidor de MDM.';
        else { sw.disabled = false; sw.checked = ps === 'on'; $('#pushTestRow').hidden = $('#prefRows').hidden = ps !== 'on'; }
      }
      sw.onchange = async () => {
        sw.disabled = true;
        try { if (sw.checked) { await enablePush(); toast('Avisos activados', 'ok'); } else { await disablePush(); toast('Avisos desactivados', 'ok'); } }
        catch (e) { sw.checked = !sw.checked; toast(e.message || 'No se pudo', 'err'); }
        sw.disabled = false;
        $('#pushTestRow').hidden = $('#prefRows').hidden = !sw.checked;
      };
      document.querySelectorAll('[data-pref]').forEach(cb => cb.onchange = async () => {
        const a = [...document.querySelectorAll('[data-pref]')].filter(x => x.checked).map(x => x.dataset.pref);
        setPrefs(a);
        try { if ((await pushState()) === 'on') await enablePush(); toast('Guardado', 'ok'); } catch (e) { toast(e.message || 'No se pudo guardar', 'err'); }
      });
      $('#pushTest').onclick = async () => {
        try {
          const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
          if (!sub) return toast('Activa primero los avisos.', 'err');
          if (!st.ws || st.ws.readyState !== 1) return toast('Sin conexión con el servidor.', 'err');
          const j = sub.toJSON();
          st.ws.send(JSON.stringify({ t: 'testpush', endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }));
        } catch (e) { toast(e.message || 'No se pudo', 'err'); }
      };
    }
    $('#unpair').onclick = () => confirmSheet('Desvincular', 'Este móvil dejará de ver tus cuentas.', 'Desvincular', true, async () => {
      try { await disablePush(); } catch (e) {}
      try { st.ws && st.ws.readyState === 1 && st.ws.send(JSON.stringify({ t: 'bye' })); } catch (e) {}
      try { localStorage.removeItem(LS); } catch (e) {}
      pair = null; try { st.ws && st.ws.close(); } catch (e) {}
      st.live = null; st.view = 'accounts'; render(); header();
      return { ok: true, okMsg: 'Móvil desvinculado' };
    });
  }

  /* ── eventos ─────────────────────────────────────────────────── */
  $('#tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; st.view = b.dataset.v; if (st.view === 'cal') loadCal(); render(); window.scrollTo(0, 0); });
  document.addEventListener('click', e => { if (e.target.closest('[data-scan]')) startScan(); });
  /* ── calendario P&L ──────────────────────────────────────────
     Lo calcula el Core de NinjaTrader con tus operaciones (mismo criterio que el PC:
     día de sesión, desde las 18:00 de Nueva York cuenta el día siguiente). */
  const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  const PNL_LS = 'mdm.m.pnlsel';
  const pnl = { y: new Date().getFullYear(), m: new Date().getMonth(), sel: 'all', data: null, key: '', busy: false, err: '', at: 0 };
  try { pnl.sel = localStorage.getItem(PNL_LS) || 'all'; } catch (e) {}
  const pk = () => pnl.y + '-' + pnl.m + '-' + pnl.sel;
  async function loadPnl(force) {
    if (pnl.busy || !st.core) return;
    if (!force && pnl.data && pnl.key === pk() && Date.now() - pnl.at < 60000) return;
    pnl.busy = true; const key = pk();
    if (pnl.key !== key) pnl.data = null;
    const r = await cmd('pnlMonth', { year: pnl.y, month: pnl.m + 1, sel: pnl.sel });
    pnl.busy = false;
    if (key !== pk()) return loadPnl(true);          // cambió mientras cargaba
    if (r.ok && r.data) { pnl.data = r.data; pnl.key = key; pnl.at = Date.now(); pnl.err = ''; }
    else pnl.err = /solo se puede hacer desde el PC/i.test(r.msg || '') ? 'Para ver el calendario en el móvil, actualiza MDMgestorCuentas en NinjaTrader.' : (r.msg || 'No se pudo cargar.');
    if (st.view === 'pnl') render();
  }
  const mshort = v => { const n = Number(v) || 0, a = Math.abs(n); const t = a >= 1000 ? (a / 1000).toLocaleString('es-ES', { maximumFractionDigits: a >= 10000 ? 0 : 1 }) + 'k' : Math.round(a).toLocaleString('es-ES'); return (n > 0.004 ? '+' : n < -0.004 ? '−' : '') + t; };
  function pnlView() {
    if (!pnl.data || pnl.key !== pk()) { loadPnl(); }
    const nav = '<div class="pn-nav"><button class="btn" data-pm="-1">‹</button><b>' + MESES[pnl.m] + ' ' + pnl.y + '</b><button class="btn" data-pm="1">›</button></div>';
    const d = pnl.data && pnl.key === pk() ? pnl.data : null;
    const accs = d ? d.accounts : (pnl.lastAccs || []);
    if (d) pnl.lastAccs = d.accounts;
    const hasG = accs.some(a => a.group);
    let chips = '<div class="pn-chips">' + [['all', 'Todas']].concat(hasG ? [['eval', 'Evaluaciones'], ['fond', 'Fondeadas']] : [])
      .concat(accs.map(a => ['acc:' + a.name, a.name])).map(([k, l]) => '<button class="tag' + (pnl.sel === k ? ' on' : '') + '" data-ps="' + esc(k) + '">' + esc(l) + '</button>').join('') + '</div>';
    if (!d) return nav + chips + '<div class="card empty"><b>' + (pnl.err ? 'Calendario no disponible' : 'Cargando…') + '</b>' + esc(pnl.err) + '</div>';
    const y = pnl.y, m = pnl.m, days = d.days || {};
    let tot = 0, ops = 0, green = 0, red = 0, best = null, worst = null, traded = 0;
    Object.keys(days).forEach(k => { const x = days[k]; tot += x.p; ops += x.n; traded++; if (x.p > 0.004) green++; else if (x.p < -0.004) red++;
      if (!best || x.p > best.v) best = { v: x.p, k }; if (!worst || x.p < worst.v) worst = { v: x.p, k }; });
    const dd = k => k ? +k.slice(8) + ' ' + MESES[+k.slice(5, 7) - 1].slice(0, 3).toLowerCase() : '';
    let h = nav + chips;
    h += '<div class="pn-kpis"><div class="card"><small>P&amp;L del mes</small><b class="mono ' + cls(tot) + '">' + money(tot, true) + '</b><span>' + ops + ' operaciones</span></div>' +
      '<div class="card"><small>Días verdes / rojos</small><b><span class="pos">' + green + '</span> / <span class="neg">' + red + '</span></b><span>' + (traded ? Math.round(green / traded * 100) : 0) + '% días ganadores</span></div>' +
      '<div class="card"><small>Mejor día</small><b class="mono ' + cls(best ? best.v : 0) + '">' + (best ? money(best.v, true) : '—') + '</b><span>' + (best ? dd(best.k) : '') + '</span></div>' +
      '<div class="card"><small>Peor día</small><b class="mono ' + cls(worst ? worst.v : 0) + '">' + (worst ? money(worst.v, true) : '—') + '</b><span>' + (worst ? dd(worst.k) : '') + '</span></div></div>';
    const maxAbs = Math.max(1, ...Object.keys(days).map(k => Math.abs(days[k].p)));
    const first = new Date(Date.UTC(y, m, 1)), last = new Date(Date.UTC(y, m + 1, 0));
    const start = new Date(first); start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    const now = new Date(); const todayK = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
    h += '<div class="card pn-grid"><div class="pn-h">L</div><div class="pn-h">M</div><div class="pn-h">X</div><div class="pn-h">J</div><div class="pn-h">V</div><div class="pn-h">Sem.</div>';
    for (let mon = new Date(start); mon <= last; mon.setUTCDate(mon.getUTCDate() + 7)) {
      let ws = 0, wn = 0;
      for (let i = 0; i < 5; i++) {
        const dt = new Date(mon); dt.setUTCDate(dt.getUTCDate() + i);
        const k = dt.toISOString().slice(0, 10), inM = dt.getUTCMonth() === m, x = inM ? days[k] : null;
        if (x) { ws += x.p; wn++; }
        let st2 = '';
        if (x && Math.abs(x.p) > 0.004) { const a = (0.14 + 0.46 * Math.min(1, Math.abs(x.p) / maxAbs)).toFixed(2); st2 = ' style="background:' + (x.p > 0 ? 'rgba(34,197,94,' + a + ')' : 'rgba(239,68,68,' + a + ')') + '"'; }
        h += '<div class="pn-d' + (inM ? '' : ' out') + (x ? ' has' : '') + (k === todayK ? ' today' : '') + '"' + (x ? ' data-pd="' + k + '"' : '') + st2 + '><i>' + dt.getUTCDate() + '</i>' +
          (x ? '<b>' + mshort(x.p) + '</b><small>' + x.n + ' op</small>' : '') + '</div>';
      }
      h += '<div class="pn-w">' + (wn ? '<b class="' + cls(ws) + '">' + mshort(ws) + '</b><small>' + wn + ' d</small>' : '<small>—</small>') + '</div>';
    }
    h += '</div><p class="mut" style="font-size:11.5px;text-align:center;margin:6px 8px 0">Resultado neto con comisiones. Toca un día para ver sus operaciones.</p>';
    return h;
  }
  // Una operación: r = [cierre, cuenta, activo, dirección, contratos, neto, iso, entrada, ticks, precio entrada, precio salida]
  function tradeRow(r, withAcc) {
    const tk = r[8] == null ? null : Number(r[8]);
    const tks = tk == null ? '' : '<small class="tk ' + cls(tk) + '">' + (tk > 0 ? '+' : tk < 0 ? '−' : '') + Math.abs(tk).toLocaleString('es-ES') + ' ticks</small>';
    const hrs = r[7] ? '<span class="hr">' + esc(r[7]) + ' → ' + esc(r[0]) + '</span>' : esc(r[0]);
    return '<div class="fl"><div><span class="n">' + esc(r[2]) + ' · ' + (r[3] === 'Short' ? 'Venta' : 'Compra') + ' ' + r[4] + '</span><small>' + hrs + (withAcc ? ' · ' + esc(r[1]) : '') + '</small></div>' +
      '<div style="text-align:right"><b class="mono ' + cls(r[5]) + '">' + money(r[5], true) + '</b>' + tks + '</div></div>';
  }
  // Día de sesión de hoy (igual que el Core: desde las 18:00 de Nueva York cuenta para el día siguiente; finde → lunes)
  function sessionToday() {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' })
      .formatToParts(new Date()).reduce((o, v) => (o[v.type] = v.value, o), {});
    const d = new Date(Date.UTC(+p.year, +p.month - 1, +p.day));
    if ((+p.hour % 24) >= 18) d.setUTCDate(d.getUTCDate() + 1);
    while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, key: d.toISOString().slice(0, 10) };
  }
  async function loadAccTrades(name, box) {
    const t = sessionToday();
    const r = await cmd('pnlMonth', { year: t.y, month: t.m, sel: 'acc:' + name });
    if (!box.isConnected) return;
    if (!r.ok || !r.data) { box.innerHTML = '<div class="mut" style="padding:10px 0;font-size:13px">' + esc(/solo se puede hacer desde el PC/i.test(r.msg || '') ? 'Actualiza MDMgestorCuentas en NinjaTrader para verlas.' : (r.msg || 'No se pudieron cargar.')) + '</div>'; return; }
    const d = r.data.days && r.data.days[t.key];
    if (!d || !d.t.length) { box.innerHTML = '<div class="mut" style="padding:10px 0;font-size:13px">Sin operaciones cerradas hoy.</div>'; return; }
    const list = d.t.slice().sort((a, b) => String(b[6]).localeCompare(String(a[6])));
    box.innerHTML = '<div class="card" style="padding:4px 14px;margin:0">' + list.map(x => tradeRow(x, false)).join('') + '</div>';
  }

  function pnlDaySheet(k) {
    const x = pnl.data && pnl.data.days && pnl.data.days[k]; if (!x) return;
    const t = new Date(k + 'T12:00:00Z').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
    sheet('<h3>' + esc(t.charAt(0).toUpperCase() + t.slice(1)) + '</h3><p>' + x.n + ' operaciones · ' + Math.round(x.w / x.n * 100) + '% acierto · <b class="' + cls(x.p) + '">' + money(x.p, true) + '</b></p>' +
      '<div class="card" style="padding:4px 14px">' + x.t.map(r => tradeRow(r, true)).join('') + '</div>' +
      '<button class="btn wide" data-x="close" style="margin-top:6px">Cerrar</button>', (b, close) => b.querySelector('[data-x=close]').onclick = close);
  }

  $('#view').addEventListener('click', e => {
    if (e.target.closest('[data-chart]')) return openChart();
    const ca = e.target.closest('[data-closeall]'); if (ca) { if (!ca.disabled) closeAllSheet(); return; }
    const pm = e.target.closest('[data-pm]');
    if (pm) { const d = new Date(pnl.y, pnl.m + Number(pm.dataset.pm), 1); pnl.y = d.getFullYear(); pnl.m = d.getMonth(); render(); loadPnl(true); return; }
    const ps = e.target.closest('[data-ps]');
    if (ps) { pnl.sel = ps.dataset.ps; try { localStorage.setItem(PNL_LS, pnl.sel); } catch (x) {} render(); loadPnl(true); return; }
    const pd = e.target.closest('[data-pd]'); if (pd) return pnlDaySheet(pd.dataset.pd);
    const a = e.target.closest('[data-acts]'); if (a) return actionsSheet(a.getAttribute('data-acts'));
    if (e.target.closest('#cpMaster')) return masterSheet();
    if (e.target.closest('#cpPower')) {
      const c = st.live && st.live.copy; if (!c) return;
      const on = !c.on;
      confirmSheet(on ? 'Encender copiador' : 'Apagar copiador', on ? 'Todo lo que se haga en <b>' + esc(c.master || 'la maestra') + '</b> se copiará en las seguidoras activas.' : 'Las seguidoras dejarán de copiar. Lo que esté abierto sigue abierto.',
        on ? 'Encender' : 'Apagar', !on, async () => Object.assign(await cmd('copyOn', { on }), { okMsg: on ? 'Copiador encendido' : 'Copiador apagado' }));
    }
  });

  $('#view').addEventListener('change', async e => {
    const t = e.target.closest('[data-cpf]'); if (!t) return;
    const on = t.checked; t.disabled = true;
    const r = await cmd('copyFollower', { account: t.dataset.cpf, on });
    if (!r.ok) { t.checked = !on; toast(r.msg || 'No se pudo', 'err'); } else toast(t.dataset.cpf + (on ? ' copiará' : ' en pausa'), 'ok');
    t.disabled = false;
  });

  setInterval(() => { if (st.view === 'pnl' && st.core && Date.now() - pnl.at > 60000 && !document.hidden) loadPnl(true); }, 5000);
  setInterval(() => { header(); if (st.view === 'cal' && st.cal) render(); else if (st.view === 'accounts' && st.live && rows().some(x => x.shield && x.shield.locked)) scheduleRender(); }, 1000);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  header(); render(); connect();
})();
