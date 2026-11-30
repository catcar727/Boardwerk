/* BoardWerk – Aufbau wie WetterWerk / Tourwerk / MuskelWerk / FunkStille */
'use strict';
const N = window.N || null;
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const VER = N ? N.version() : '1.0';
const UPD_REPO = 'catcar727/BoardWerk';
const LS = {
  get(k, d) { try { const v = localStorage.getItem('bw_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('bw_' + k, JSON.stringify(v)); } catch (e) {} }
};
const cfg = Object.assign({namedOnly: true, keepScreen: true, autoUpdate: true, lastAddr: ''}, LS.get('cfg', {}));
const saveCfg = () => LS.set('cfg', cfg);
let toastT;
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('show'), 2600); }
$$('.vlabel').forEach(e => e.textContent = VER);

/* ---------- Bekannte UUIDs ---------- */
const short = u => { const m = /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/i.exec(u); return m ? m[1].toLowerCase() : u.toLowerCase(); };
const NAMES = {
  '1800': 'Allgemeiner Zugriff', '1801': 'Allgemeine Attribute', '180a': 'Geräteinformationen', '180f': 'Batterie',
  'ffe0': 'Serielle Daten (HM-10-artig)', 'ffe1': 'Datenkanal', 'ffe2': 'Datenkanal 2', 'fff0': 'Serielle Daten', 'fff1': 'Kanal 1', 'fff2': 'Kanal 2', 'fff3': 'Kanal 3', 'fff4': 'Kanal 4',
  'ffb0': 'Serielle Daten', 'ffb1': 'Kanal 1', 'ffb2': 'Kanal 2',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e': 'Nordic UART', '6e400002-b5a3-f393-e0a9-e50e24dcca9e': 'UART senden (RX)', '6e400003-b5a3-f393-e0a9-e50e24dcca9e': 'UART empfangen (TX)',
  '2a00': 'Gerätename', '2a01': 'Erscheinungsbild', '2a04': 'Verbindungsparameter', '2a05': 'Dienst geändert', '2a19': 'Akkustand',
  '2a23': 'System-ID', '2a24': 'Modell', '2a25': 'Seriennummer', '2a26': 'Firmware', '2a27': 'Hardware', '2a28': 'Software', '2a29': 'Hersteller', '2a2a': 'Zertifizierung', '2a50': 'PnP-ID'
};
const nm = u => NAMES[short(u)] || 'Unbekannt';
const PROPS = [[1, 'broadcast'], [2, 'lesen'], [4, 'schreiben o. A.'], [8, 'schreiben'], [16, 'melden'], [32, 'anzeigen'], [64, 'signiert'], [128, 'erweitert']];
const props = p => PROPS.filter(x => p & x[0]).map(x => x[1]);
const bytes = h => (h.match(/../g) || []);
const ascii = h => { const b = bytes(h).map(x => parseInt(x, 16)); if (!b.length) return ''; const pr = b.filter(x => x >= 32 && x < 127).length; return pr / b.length > .8 ? b.map(x => x >= 32 && x < 127 ? String.fromCharCode(x) : '·').join('') : ''; };

/* ---------- Zustand ---------- */
let bt = {avail: true, on: true, perm: true, conn: false};
let phase = 'idle'; // idle | scan | connecting | connected | ready
let devs = {}, conn = {n: '', a: '', mtu: 23, rssi: null, since: 0}, gatt = [], chans = {}, reads = {};
const cap = {start: 0, dev: '', lines: [], pk: 0, marks: 0};
const CAP_MAX = 60000;
function capAdd(kind, u, v, t) {
  if (!cap.start) cap.start = t || Date.now();
  cap.lines.push([(t || Date.now()), kind, u, v]);
  if (cap.lines.length > CAP_MAX) cap.lines.splice(0, cap.lines.length - CAP_MAX);
  if (kind === 'N' || kind === 'R') cap.pk++;
  if (kind === 'M') cap.marks++;
}
function loadBt() { try { bt = JSON.parse(N ? N.btState() : '{"avail":true,"on":true,"perm":true}'); } catch (e) {} }

/* ---------- Board-Ansicht ---------- */
function setSay(t, s) { $('#sayT').textContent = t; $('#sayS').textContent = s; }
function renderBoard(msg) {
  const b = $('#bd'); b.classList.toggle('scan', phase === 'scan' || phase === 'connecting'); b.classList.toggle('live', phase === 'ready' || phase === 'connected');
  let acts = '';
  if (!bt.avail) { setSay('Kein Bluetooth', 'Dieses Gerät hat kein Bluetooth LE.'); }
  else if (!bt.perm) { setSay('Erlaubnis fehlt', 'BoardWerk braucht die Erlaubnis für „Geräte in der Nähe“.'); acts = '<button class="btn solid" data-a="perm">Erlauben</button>'; }
  else if (!bt.on) { setSay('Bluetooth aus', 'Schalte Bluetooth ein, dann geht es los.'); acts = '<button class="btn solid" data-a="bton">Einschalten</button>'; }
  else if (phase === 'scan') { setSay('Suche läuft', 'Board einschalten und nah ans Handy halten.'); acts = '<button class="btn" data-a="stop">Suche stoppen</button>'; }
  else if (phase === 'connecting') { setSay('Verbinde …', conn.n || conn.a); acts = '<button class="btn" data-a="disc">Abbrechen</button>'; }
  else if (phase === 'connected' || phase === 'ready') {
    const nCh = Object.keys(chans).length, pk = Object.values(chans).reduce((a, c) => a + c.n, 0);
    setSay(conn.n || 'Verbunden', phase === 'connected' ? 'Dienste werden gelesen …' : (pk ? pk + ' Pakete auf ' + nCh + (nCh === 1 ? ' Kanal' : ' Kanälen') + ' · nur zuhören' : 'Verbunden · wartet auf Daten vom Board'));
    acts = '<button class="btn" data-a="read">Neu lesen</button><button class="btn" data-a="disc">Trennen</button>';
  } else {
    setSay('Kein Board', 'Schalte das Board ein und tippe auf „Board suchen“.');
    acts = '<button class="btn solid" data-a="scan">Board suchen</button>' + (cfg.lastAddr ? '<button class="btn" data-a="last">Letztes Board</button>' : '');
  }
  $('#acts').innerHTML = acts;
  $('#btBtn').classList.toggle('off', !(bt.on && bt.perm));
  $('#btBtn').classList.toggle('live', phase === 'ready');
  $('#scanBox').hidden = !(phase === 'scan' || (phase === 'idle' && Object.keys(devs).length));
  $('#liveBox').hidden = !(phase === 'connected' || phase === 'ready');
  if (msg !== undefined) $('#bubble').textContent = msg;
  if (!$('#scanBox').hidden) renderDevs();
  if (!$('#liveBox').hidden) { renderKv(); renderChans(); }
}
const boardLike = d => /robway|hover|board|balanc|smart|scoot|gyro|self|rw|miweba/i.test(d.n) || (d.s || []).some(u => /^0000ff[ef]0/i.test(u));
function bars(r) { const lv = r > -60 ? 4 : r > -70 ? 3 : r > -80 ? 2 : 1; return '<div class="bars">' + [1, 2, 3, 4].map(i => `<i class="${i <= lv ? 'on' : ''}" style="height:${i * 25}%"></i>`).join('') + '</div>'; }
function renderDevs() {
  let list = Object.values(devs);
  const all = list.length;
  if (cfg.namedOnly) list = list.filter(d => d.n);
  list.sort((a, b) => (boardLike(b) - boardLike(a)) || (b.r - a.r));
  $('#scanCount').textContent = list.length + (cfg.namedOnly && all > list.length ? ' von ' + all : '');
  $('#devs').innerHTML = list.length ? list.map(d => `<div class="dev${boardLike(d) ? ' hint' : ''}" data-a="${esc(d.a)}">${bars(d.r)}<div class="l"><div class="n">${esc(d.n || 'Ohne Namen')}</div><div class="p">${esc(d.a)} · ${d.r} dBm${(d.s || []).length ? ' · ' + d.s.map(short).join(', ') : ''}</div></div><button class="btn">Verbinden</button></div>`).join('')
    : '<div class="empty">' + (phase === 'scan' ? 'Noch nichts gefunden …' : 'Kein Gerät gefunden.') + '</div>';
}
function renderKv() {
  const info = Object.entries(reads).filter(([u]) => /^(2a00|2a19|2a24|2a25|2a26|2a27|2a28|2a29)$/.test(short(u)));
  const rows = [['Gerät', conn.n || '–'], ['Adresse', conn.a], ['MTU', conn.mtu], ['Signal', conn.rssi == null ? '–' : conn.rssi + ' dBm'], ['Verbunden seit', conn.since ? new Date(conn.since).toLocaleTimeString('de-DE') : '–']];
  info.forEach(([u, v]) => rows.push([nm(u), short(u) === '2a19' ? parseInt(v.slice(0, 2), 16) + ' %' : (ascii(v) || v)]));
  $('#kv').innerHTML = rows.map(r => `<dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd>`).join('');
  $('#liveSince').textContent = gatt.length ? gatt.length + ' Dienste' : '';
}
function hexHtml(c) {
  const b = bytes(c.last), p = bytes(c.prev || '');
  return b.map((x, i) => { const cls = (c.prev && p[i] !== x ? 'cg' : '') + (c.var.has(i) ? ' var' : ''); return cls.trim() ? `<span class="${cls.trim()}">${x}</span>` : `<span>${x}</span>`; }).join(' ');
}
let chanT = 0;
function renderChans() {
  const list = Object.values(chans).sort((a, b) => b.n - a.n);
  $('#chanCount').textContent = list.length ? list.length + (list.length === 1 ? ' Kanal' : ' Kanäle') : '';
  if (!list.length) { $('#chans').innerHTML = '<div class="empty">Noch keine Daten.<br>Viele Boards senden erst, wenn sie bewegt werden oder die App sich anmeldet. Kipp das Board einmal, dreh ein Rad.</div>'; return; }
  const now = Date.now();
  $('#chans').innerHTML = list.map(c => {
    const hz = c.n > 1 && c.tLast > c.t0 ? ((c.n - 1) * 1000 / (c.tLast - c.t0)) : 0;
    const a = ascii(c.last);
    return `<div class="ch"><div class="h"><span><b>${esc(nm(c.u))}</b> · ${esc(short(c.u))}${c.k === 'r' ? ' <span class="tagp">gelesen</span>' : ''}</span><span>${c.n}×${hz ? ' · ' + hz.toFixed(1).replace('.', ',') + ' Hz' : ''}${now - c.tLast < 1500 ? ' · ●' : ''}</span></div>` +
      `<div class="hex">${hexHtml(c)}</div>${a ? `<div class="txt">„${esc(a)}“</div>` : ''}<div class="txt">${bytes(c.last).length} Bytes${c.var.size ? ' · ' + c.var.size + ' ändern sich' : ''}</div></div>`;
  }).join('');
}
function scheduleChans() { if (chanT) return; chanT = setTimeout(() => { chanT = 0; if (view === 'board' && !$('#liveBox').hidden) { renderChans(); renderBoard(); } }, 250); }

$('#acts').addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b) return;
  switch (b.dataset.a) {
    case 'perm': return N && N.requestPerms();
    case 'bton': return N && N.enableBt();
    case 'scan': return startScan();
    case 'stop': return N && N.stopScan();
    case 'last': return connectTo(cfg.lastAddr);
    case 'disc': return N && N.disconnect();
    case 'read': if (N) N.readAll(); return toast('Werte werden neu gelesen');
  }
});
$('#devs').addEventListener('click', e => { const d = e.target.closest('.dev'); if (d) connectTo(d.dataset.a); });
$('#btBtn').addEventListener('click', () => { loadBt(); if (!bt.perm) N && N.requestPerms(); else if (!bt.on) N && N.enableBt(); else toast(phase === 'ready' ? 'Verbunden mit ' + (conn.n || conn.a) : 'Bluetooth ist bereit'); });

function startScan() {
  if (!N) return toast('Bluetooth geht nur auf dem Handy');
  loadBt();
  if (!bt.perm) return N.requestPerms();
  if (!bt.on) return N.enableBt();
  devs = {};
  const r = N.scan();
  if (r === 'perm') return N.requestPerms();
  if (r === 'off') { toast('Bluetooth ist aus'); return N.enableBt(); }
  if (r !== 'ok') toast('Suche nicht möglich');
}
function connectTo(a) {
  if (!N || !a) return;
  const d = devs[a];
  conn = {n: d ? d.n : (LS.get('lastName', '') || ''), a, mtu: 23, rssi: d ? d.r : null, since: 0};
  chans = {}; reads = {}; gatt = [];
  phase = 'connecting'; renderBoard('');
  const r = N.connect(a);
  if (r === 'perm') N.requestPerms();
}

/* ---------- Rückmeldungen aus Android ---------- */
window.onScan = d => {
  devs[d.a] = Object.assign(devs[d.a] || {}, d, {n: d.n || (devs[d.a] || {}).n || ''});
  if (!$('#scanBox').hidden) { clearTimeout(window._dT); window._dT = setTimeout(renderDevs, 200); }
};
window.onScanState = s => {
  if (s.on) phase = 'scan';
  else if (phase === 'scan') phase = 'idle';
  if (s.err) toast('Suche fehlgeschlagen (' + s.err + ')');
  renderBoard();
};
window.onConn = s => {
  conn.n = s.n || conn.n; conn.a = s.a || conn.a; conn.mtu = s.mtu || conn.mtu;
  if (s.s === 'connecting') phase = 'connecting';
  if (s.s === 'connected') {
    phase = 'connected'; conn.since = Date.now();
    cfg.lastAddr = conn.a; saveCfg(); LS.set('lastName', conn.n);
    cap.dev = (conn.n || '?') + ' ' + conn.a;
    capAdd('C', '', 'verbunden ' + cap.dev);
    if (N && cfg.keepScreen) N.keepScreen(true);
    rssiLoop();
  }
  if (s.s === 'ready') { phase = 'ready'; renderBoard('Ich höre nur zu, BoardWerk sendet keine Befehle ans Board.'); return; }
  if (s.s === 'disconnected') {
    const was = phase === 'ready' || phase === 'connected';
    phase = 'idle';
    if (was) capAdd('C', '', 'getrennt' + (s.x ? ' (' + s.x + ')' : ''));
    if (N) N.keepScreen(false);
    renderBoard(was ? 'Verbindung getrennt.' + (s.x ? ' ' + s.x : '') : (s.x ? 'Verbindung fehlgeschlagen: ' + s.x : ''));
    return;
  }
  renderBoard();
};
window.onConnErr = m => { phase = 'idle'; renderBoard('Verbindung fehlgeschlagen: ' + m); };
window.onGatt = tree => {
  gatt = tree || [];
  capAdd('G', '', JSON.stringify(gatt));
  if (view === 'cap') renderCap();
};
window.onSub = s => { capAdd('S', s.u, s.ok ? 'abonniert' : 'abo fehlgeschlagen'); };
window.onPkt = p => {
  const key = p.u;
  if (p.k === 'r') reads[p.u] = p.v;
  const c = chans[key] || (chans[key] = {u: p.u, s: p.s, k: p.k, n: 0, last: '', prev: '', t0: p.t, tLast: p.t, var: new Set()});
  if (c.last) {
    const a = bytes(c.last), b = bytes(p.v);
    b.forEach((x, i) => { if (a[i] !== x) c.var.add(i); });
  }
  c.prev = c.last; c.last = p.v; c.n++; c.tLast = p.t; if (p.k === 'n') c.k = 'n';
  capAdd(p.k === 'r' ? 'R' : 'N', p.u, p.v, p.t);
  scheduleChans();
  if (view === 'cap') scheduleCap();
};
window.onRssi = r => { conn.rssi = r; if (view === 'board' && !$('#liveBox').hidden) renderKv(); };
function rssiLoop() { if (phase !== 'connected' && phase !== 'ready') return; N && N.rssi(); setTimeout(rssiLoop, 3000); }
window.onPerms = ok => {
  loadBt(); renderBoard(ok ? 'Danke! Jetzt kann ich nach dem Board suchen.' : 'Ohne die Erlaubnis kann ich das Board nicht finden.');
  if (view === 'set') renderSettings();
};
window.onBtState = () => { loadBt(); renderBoard(); };

/* ---------- Marker ---------- */
const MARKS = ['Board eingeschaltet', 'Draufgestellt', 'Abgestiegen', 'Nach vorne gekippt', 'Nach hinten gekippt', 'Links gedreht', 'Rechts gedreht', 'Rad von Hand gedreht', 'Licht an/aus', 'Akku lädt', 'Fehler-Piepen'];
$('#markers').innerHTML = MARKS.map(m => `<button class="chip" data-m="${esc(m)}">${esc(m)}</button>`).join('') + '<button class="chip" data-m="?">Eigene Notiz …</button>';
$('#markers').addEventListener('click', e => {
  const b = e.target.closest('[data-m]'); if (!b) return;
  let m = b.dataset.m;
  if (m === '?') { m = prompt('Notiz für den Mitschnitt'); if (!m) return; }
  capAdd('M', '', m);
  b.classList.add('on'); setTimeout(() => b.classList.remove('on'), 500);
  toast('Marker: ' + m);
});

/* ---------- Mitschnitt ---------- */
let capT = 0;
function scheduleCap() { if (capT) return; capT = setTimeout(() => { capT = 0; renderCap(); }, 400); }
function fmtDur(ms) { const s = Math.round(ms / 1000); return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + (s % 60) + ' s'; }
function renderCap() {
  const dur = cap.lines.length ? cap.lines[cap.lines.length - 1][0] - cap.start : 0;
  $('#capStats').innerHTML = `<div>${cap.pk}<small>Pakete</small></div><div>${cap.marks}<small>Marker</small></div><div>${fmtDur(dur)}<small>Dauer</small></div>`;
  $('#gattCount').textContent = gatt.length ? gatt.length + ' Dienste' : '';
  $('#gatt').innerHTML = gatt.length ? gatt.map(s => `<div class="svc"><div class="n">${esc(nm(s.u))}</div><div class="u">${esc(s.u)}</div><div class="c">${s.c.map(c => `<div>${esc(nm(c.u))} <span class="u">${esc(short(c.u))}</span>${props(c.p).map(x => `<span class="tagp">${x}</span>`).join('')}</div>`).join('')}</div></div>`).join('')
    : '<div class="empty">Noch mit keinem Board verbunden.</div>';
  const last = cap.lines.slice(-120).reverse();
  $('#capLines').innerHTML = last.length ? last.map(l => {
    const t = '+' + ((l[0] - cap.start) / 1000).toFixed(2);
    if (l[1] === 'M') return `<div class="m">${t}  ▸ ${esc(l[3])}</div>`;
    if (l[1] === 'G') return `<div><span class="t">${t}</span>  Dienste gelesen</div>`;
    return `<div><span class="t">${t} ${l[1]}</span> ${esc(short(l[2]))} ${esc(l[3])}</div>`;
  }).join('') : '<div class="empty">Leer.</div>';
}
function capText() {
  const L = ['# BoardWerk ' + VER + ' – Mitschnitt', '# Gerät: ' + (cap.dev || '–'), '# Start: ' + (cap.start ? new Date(cap.start).toISOString() : '–'), '# Handy: ' + (N ? N.deviceInfo() : ''),
    '# Spalten: ms_seit_start  art(N=Meldung R=gelesen M=Marker S=Abo C=Verbindung G=Dienste)  uuid  wert(hex)', ''];
  if (gatt.length) { L.push('## Dienste'); gatt.forEach(s => { L.push(s.u + '  ' + nm(s.u)); s.c.forEach(c => L.push('   ' + c.u + '  [' + props(c.p).join(',') + ']  ' + nm(c.u))); }); L.push(''); }
  L.push('## Daten');
  cap.lines.forEach(l => { if (l[1] !== 'G') L.push((l[0] - cap.start) + '\t' + l[1] + '\t' + l[2] + '\t' + l[3]); });
  return L.join('\n');
}
$('#v-cap').addEventListener('click', e => {
  const b = e.target.closest('[data-cap]'); if (!b) return;
  const a = b.dataset.cap;
  if (a === 'clear') { cap.lines = []; cap.start = 0; cap.pk = 0; cap.marks = 0; renderCap(); return toast('Mitschnitt geleert'); }
  if (!cap.lines.length) return toast('Der Mitschnitt ist noch leer');
  const name = 'boardwerk-mitschnitt-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.txt';
  if (N) N.exportText(name, capText(), a); else toast('Geht nur auf dem Handy');
});
window.onSaved = ok => toast(ok ? 'Gespeichert' : 'Nicht gespeichert');
window.onExportErr = m => { $$('.busy').forEach(x => x.classList.remove('busy')); toast('Fehler: ' + m); };

/* ---------- Export der Original-App ---------- */
let apps = [], expQ = '';
const SUG = /robway|miweba|hover|balanc|scooter|gyro/i;
const fmtB = b => b < 1048576 ? Math.round(b / 1024) + ' KB' : (b / 1048576).toFixed(1).replace('.', ',') + ' MB';
function loadApps() { try { apps = JSON.parse(N ? N.apps() : '[]'); } catch (e) { apps = []; } apps.sort((a, b) => a.l.localeCompare(b.l, 'de', {sensitivity: 'base'})); }
const appRow = (a, sug) => `<div class="app${sug ? ' sug' : ''}" data-p="${esc(a.p)}"><div class="l"><div class="n">${esc(a.l)}</div><div class="p">${esc(a.p)} · ${esc(a.v)} · ${fmtB(a.b)}${a.sp ? ' · ' + (a.sp + 1) + ' Teile' : ''}</div></div><div class="btns"><button class="btn solid" data-x="share">Teilen</button><button class="btn" data-x="save">Speichern</button></div></div>`;
function renderExp() {
  const sug = apps.filter(a => SUG.test(a.l) || SUG.test(a.p));
  $('#expSug').innerHTML = sug.length ? '<div class="sec" style="margin-top:0;border-top:0"><h2>Passende Apps</h2>' + sug.map(a => appRow(a, true)).join('') + '</div>'
    : '<div class="note">Keine Robway-App gefunden. Ist sie installiert? Sonst unten nach ihr suchen.</div>';
  const q = expQ.toLowerCase();
  const rest = q ? apps.filter(a => a.l.toLowerCase().includes(q) || a.p.toLowerCase().includes(q)) : [];
  $('#expList').innerHTML = q ? (rest.length ? rest.map(a => appRow(a, false)).join('') : '<div class="empty">Keine App gefunden.</div>') : '';
}
$('#expSearch').addEventListener('input', e => { expQ = e.target.value.trim(); renderExp(); });
$('#v-exp').addEventListener('click', e => {
  const b = e.target.closest('[data-x]'); if (!b) return;
  const row = b.closest('.app'); if (!N) return toast('Geht nur auf dem Handy');
  row.classList.add('busy'); toast('Wird kopiert …');
  N.exportApk(row.dataset.p, b.dataset.x);
});
window.onExported = (name, size) => { $$('.busy').forEach(x => x.classList.remove('busy')); toast(name + ' · ' + fmtB(size)); };

/* ---------- Navigation ---------- */
let view = 'board';
function show(v) {
  if (v === 'fb') return openFeedback();
  view = v;
  $$('.view').forEach(x => x.classList.toggle('active', x.id === 'v-' + v));
  $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  if (v === 'board') { loadBt(); renderBoard(); }
  if (v === 'cap') renderCap();
  if (v === 'exp') { loadApps(); renderExp(); }
  if (v === 'set') renderSettings();
}
$('#nav').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) show(b.dataset.v); });

/* ---------- Einstellungen ---------- */
function sw(id, on) { return `<label class="sw"><input type="checkbox" data-set="${id}" ${on ? 'checked' : ''}><span></span></label>`; }
function row(l, s, right) { return `<div class="set"><div class="l">${l}${s ? '<small>' + s + '</small>' : ''}</div>${right}</div>`; }
function renderSettings() {
  loadBt();
  const ov = N ? N.canOverlay() : false;
  let h = '';
  h += '<div class="sec-t">Board</div>';
  h += row('Nur Geräte mit Namen zeigen', 'Blendet namenlose Bluetooth-Geräte bei der Suche aus', sw('namedOnly', cfg.namedOnly));
  h += row('Bildschirm anlassen', 'Solange ein Board verbunden ist', sw('keepScreen', cfg.keepScreen));
  h += row('Letztes Board vergessen', cfg.lastAddr ? esc((LS.get('lastName', '') || 'Board') + ' · ' + cfg.lastAddr) : 'Noch keins gespeichert', '<button class="btn" data-act="forget">Vergessen</button>');
  h += row('Sicherheit', 'BoardWerk ' + VER + ' sendet keine Befehle ans Board. Es liest nur und hört zu.', '<span class="muted" style="font-size:13px">✓</span>');
  h += '<div class="sec-t">Berechtigungen</div>';
  h += row('Geräte in der Nähe', bt.perm ? 'Erlaubt' : 'Fehlt – nötig für Suche und Verbindung', bt.perm ? '<span class="muted" style="font-size:13px">✓</span>' : '<button class="btn" data-act="perm">Erlauben</button>');
  h += row('App-Info', 'Berechtigungen im Android-Menü verwalten', '<button class="btn" data-act="appInfo">Öffnen</button>');
  h += '<div class="sec-t">Updates</div>';
  h += row('Bei jedem Öffnen nach Updates suchen', 'Sieht bei GitHub nach (' + UPD_REPO + ')', sw('autoUpdate', cfg.autoUpdate));
  h += row('Jetzt nach Updates suchen', LS.get('updLast', ''), '<button class="btn" data-act="updCheck">Suchen</button>');
  h += row('Nach dem Update automatisch starten', ov ? 'Ist eingerichtet' : 'Braucht einmalig „Über anderen Apps einblenden“. Ohne: Meldung zum Öffnen.', ov ? '<span class="muted" style="font-size:13px">✓</span>' : '<button class="btn" data-act="relaunch">Einrichten</button>');
  h += '<div class="sec-t">Info &amp; Hilfe</div>';
  h += row('Neuigkeiten', 'Was sich in den letzten Versionen getan hat', '<button class="btn" data-act="news">Ansehen</button>');
  h += row('Einführung', 'Was BoardWerk alles kann', '<button class="btn" data-act="intro">Ansehen</button>');
  h += row('Feedback', 'Lob, Fehler oder Wünsche teilen', '<button class="btn" data-act="fb">Senden</button>');
  h += row('Datenschutz', 'Kein Konto, kein Tracking, keine Datenweitergabe', '<button class="btn" data-act="priv">Lesen</button>');
  h += `<div class="foot">BoardWerk ${VER}<br>${N ? esc(N.deviceInfo()) : ''}</div>`;
  $('#settings').innerHTML = h;
}
$('#settings').addEventListener('change', e => {
  const k = e.target.dataset.set; if (!k) return;
  cfg[k] = e.target.checked; saveCfg();
  if (k === 'keepScreen' && N) N.keepScreen(cfg.keepScreen && (phase === 'ready' || phase === 'connected'));
  renderSettings();
});
$('#settings').addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  switch (b.dataset.act) {
    case 'forget': cfg.lastAddr = ''; saveCfg(); LS.set('lastName', ''); renderSettings(); return toast('Vergessen');
    case 'perm': return N && N.requestPerms();
    case 'appInfo': return N && N.appSettings();
    case 'updCheck': return checkUpdate(true);
    case 'relaunch': return N && N.allowOverlay();
    case 'news': return openNews(NEWS.slice(0, 6), 'Neuigkeiten');
    case 'intro': return openNews(INTRO, 'Einführung');
    case 'fb': return openFeedback();
    case 'priv': return openSheet('Datenschutz', PRIVACY);
  }
});
function openSheet(t, html) { $('#sheetTitle').textContent = t; $('#sheetBody').innerHTML = html; $('#sheet').hidden = false; }
$('#sheetClose').addEventListener('click', () => $('#sheet').hidden = true);
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') $('#sheet').hidden = true; });
const PRIVACY = '<div class="ds"><h4>Kurz gesagt</h4><ul><li>Kein Konto, keine Werbung, kein Tracking.</li><li>Bluetooth-Daten und Mitschnitte bleiben auf dem Handy, bis du sie selbst teilst.</li><li>Exportierte Apps werden nur kopiert, wenn du auf „Teilen“ oder „Speichern“ tippst.</li></ul><h4>Was ins Internet geht</h4><ul><li>Update-Prüfung: eine Abfrage bei GitHub (' + UPD_REPO + ').</li><li>Feedback nur, wenn du es selbst über das Teilen-Menü verschickst.</li></ul><h4>Berechtigungen</h4><ul><li>Geräte in der Nähe: Board suchen und verbinden. Der Standort wird nicht genutzt.</li><li>App-Liste: um die Robway-App zum Export zu finden.</li><li>Über anderen Apps einblenden (optional): Neustart nach Updates.</li></ul></div>';

/* ---------- Einführung & Neuigkeiten (Vollbild beim Öffnen) ---------- */
const ART = {
  board: '<svg viewBox="0 0 120 120"><g class="float"><path d="M22 60H98" stroke-width="2.4"/><circle cx="38" cy="76" r="12"/><circle cx="82" cy="76" r="12"/><path class="m" d="M38 68v16M30 76h16M82 68v16M74 76h16"/></g><circle class="m wave" cx="60" cy="36" r="10"/><circle class="fa pulse" cx="60" cy="36" r="3.6"/></svg>',
  ear: '<svg viewBox="0 0 200 200"><rect x="62" y="34" width="76" height="132" rx="14"/><path class="m" d="M86 46h28"/><path class="a" d="M84 92q16-16 32 0M92 104q8-8 16 0" stroke-width="1.8"/><circle class="fa pulse" cx="100" cy="116" r="3.4"/><path class="m" d="M150 70q14 30 0 60M164 58q22 42 0 84"/><path class="m" d="M30 92l20 0M30 110l14 0"/><path d="M26 82l28 36" class="m" stroke-dasharray="3 4"/></svg>',
  scan: '<svg viewBox="0 0 200 200"><circle class="m wave" cx="100" cy="100" r="30"/><circle class="m" cx="100" cy="100" r="58"/><circle class="m" cx="100" cy="100" r="84" stroke-dasharray="2 6"/><circle class="fa pulse" cx="100" cy="100" r="5"/><g class="float"><path d="M132 52h30" stroke-width="2"/><circle cx="138" cy="60" r="4"/><circle cx="156" cy="60" r="4"/></g></svg>',
  live: '<svg viewBox="0 0 200 200"><path class="m" d="M30 60h140M30 100h140M30 140h140"/><g class="ft"><rect x="34" y="50" width="16" height="20" rx="3"/><rect x="56" y="50" width="16" height="20" rx="3"/><rect x="34" y="90" width="16" height="20" rx="3"/><rect x="100" y="130" width="16" height="20" rx="3"/></g><rect class="fa pulse" x="78" y="50" width="16" height="20" rx="3"/><rect class="fa pulse" x="122" y="90" width="16" height="20" rx="3"/><rect x="56" y="130" width="16" height="20" rx="3" class="fm"/></svg>',
  marker: '<svg viewBox="0 0 200 200"><path class="m" d="M30 130q20-40 40-10t40-20 40 10 20-10"/><g class="float"><path class="a" d="M100 40v70" stroke-width="2"/><path class="fa" d="M100 40h36l-10 12 10 12h-36z"/></g><circle class="ft" cx="100" cy="112" r="4"/></svg>',
  share: '<svg viewBox="0 0 200 200"><rect x="54" y="38" width="80" height="110" rx="10"/><path class="m" d="M70 66h48M70 84h48M70 102h30"/><g class="float"><path class="a" d="M132 128l28-28M160 100v24M160 100h-24" stroke-width="2"/></g></svg>',
  export: '<svg viewBox="0 0 200 200"><rect x="40" y="40" width="64" height="120" rx="12"/><circle class="m" cx="72" cy="82" r="14"/><path class="m" d="M60 120h24"/><g class="float"><path class="a" d="M112 100h44M146 88l12 12-12 12" stroke-width="1.8"/></g><rect x="150" y="80" width="0" height="0"/><path d="M164 70h20v60h-20z" class="m"/></svg>',
  feedback: '<svg viewBox="0 0 200 200"><path d="M46 52h108a14 14 0 0 1 14 14v52a14 14 0 0 1-14 14H96l-30 24v-24H46a14 14 0 0 1-14-14V66a14 14 0 0 1 14-14z"/><path class="m" d="M60 80h80M60 98h52"/><circle class="fa pulse" cx="150" cy="58" r="6"/></svg>',
  update: '<svg viewBox="0 0 200 200"><path d="M150 100a50 50 0 1 1-14.6-35.4"/><path d="M150 46v22h-22"/><g class="float"><path class="a" d="M100 78v40M86 104l14 14 14-14" stroke-width="1.8"/></g></svg>',
  plan: '<svg viewBox="0 0 200 200"><path class="m" d="M40 150h120"/><circle class="ft" cx="56" cy="150" r="5"/><circle class="fa pulse" cx="100" cy="150" r="5"/><circle class="m" cx="144" cy="150" r="5"/><path d="M46 70h40v50H46zM110 60h40v60h-40z" /><path class="a" d="M118 80h24M118 94h16"/><path class="m" d="M54 86h24M54 100h16"/></svg>'
};
const INTRO = [
  {art: 'board', t: 'Willkommen bei BoardWerk', p: 'Deine eigene App für das Robway-Hoverboard. Sie verbindet sich per Bluetooth mit dem Board und zeigt, was es von sich gibt.'},
  {art: 'ear', t: 'Erst mal nur zuhören', p: 'Version 1.0 sendet keine Befehle ans Board. Sie liest Werte und schneidet mit, was das Board meldet. So kann nichts verstellt werden, während jemand draufsteht.'},
  {art: 'scan', t: 'Board finden', p: 'Board einschalten, „Board suchen“ antippen. Geräte, die nach Hoverboard aussehen, stehen oben und sind golden markiert.'},
  {art: 'live', t: 'Live-Daten', p: 'Jeder Datenkanal zeigt die letzten Bytes. Was sich gerade geändert hat, leuchtet gold. So sieht man, wo Akku, Tempo oder Neigung stecken.'},
  {art: 'marker', t: 'Marker setzen', p: 'Tipp auf „Nach vorne gekippt“ oder „Rad gedreht“, während du es tust. Der Marker landet im Mitschnitt und macht das Entschlüsseln leichter.'},
  {art: 'share', t: 'Mitschnitt teilen', p: 'Unter „Mitschnitt“ teilst oder speicherst du alles als Textdatei – mit Diensten, Zeitstempeln und Markern.'},
  {art: 'export', t: 'Original-App exportieren', p: 'Unter „Export“ kopierst du die installierte Robway-App als Datei. Daraus lassen sich die echten Befehle für Tempo, Antrieb und Lenkung auslesen.'},
  {art: 'plan', t: 'Wie es weitergeht', p: 'Mit Mitschnitt und Original-App entstehen in den nächsten Versionen Akku, Tempo, Kilometer, Höchstgeschwindigkeit, Antriebskraft, Lenkempfindlichkeit, Systeminfo und Selbsttest.'},
  {art: 'feedback', t: 'Feedback & Updates', p: 'Unten in der Leiste: Feedback mit Vorauswahl und Einstellungen. Neue Versionen findet BoardWerk bei jedem Öffnen selbst.'}
];
const NEWS = [
  {v: '1.0', art: 'board', t: 'BoardWerk ist da', p: 'Board suchen und verbinden, alle Datenkanäle live mitlesen und Marker setzen.'},
  {v: '1.0', art: 'export', t: 'Original-App exportieren', p: 'Die Robway-App als Datei kopieren und teilen, auch wenn sie aus mehreren Teilen besteht.'},
  {v: '1.0', art: 'share', t: 'Mitschnitt', p: 'Alles, was das Board meldet, als Textdatei teilen oder speichern.'}
];
const vNum = v => String(v || '0').split('.').reduce((a, x, i) => a + (+x || 0) / Math.pow(100, i), 0);
let newsIdx = 0, newsList = [];
function maybeShowNews() {
  const seen = LS.get('newsSeen', null);
  LS.set('newsSeen', VER);
  if (!seen) {
    const neu = NEWS.filter(n => n.v === VER);
    openNews(INTRO.concat(neu.length && VER !== '1.0' ? [{art: 'board', t: 'Neu in ' + VER, p: neu.map(n => n.t).join(' · ')}] : []), 'Willkommen · Version ' + VER);
    return true;
  }
  if (seen === VER) return false;
  const list = NEWS.filter(n => vNum(n.v) > vNum(seen) && vNum(n.v) <= vNum(VER));
  if (list.length) { openNews(list, 'Neu seit Version ' + seen); return true; }
  return false;
}
function openNews(list, kicker) {
  newsList = list; newsIdx = 0;
  $('#newsKicker').textContent = kicker || 'Neuigkeiten';
  $('#newsTrack').innerHTML = list.map(n => `<div class="slide"><div class="art">${ART[n.art] || ''}</div><div class="tag">${n.v ? 'Version ' + n.v : 'BoardWerk'}</div><h3>${n.t}</h3><p>${n.p}</p></div>`).join('');
  $('#newsDots').innerHTML = list.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('');
  $('#news').hidden = false; $('#newsTrack').scrollLeft = 0; newsMark(0);
}
function newsMark(i) {
  newsIdx = i;
  $$('#newsDots i').forEach((d, k) => d.classList.toggle('on', k === i));
  $$('#newsTrack .slide').forEach((d, k) => d.classList.toggle('vis', k === i));
  $('#newsNext').textContent = i === newsList.length - 1 ? 'Los geht’s' : 'Weiter';
}
function closeNews() { $('#news').hidden = true; askPermsOnce(); }
$('#newsTrack').addEventListener('scroll', e => { const t = e.target, i = Math.round(t.scrollLeft / t.clientWidth); if (i !== newsIdx) newsMark(i); });
$('#newsNext').addEventListener('click', () => {
  if (newsIdx >= newsList.length - 1) return closeNews();
  const t = $('#newsTrack'); t.scrollTo({left: (newsIdx + 1) * t.clientWidth, behavior: 'smooth'}); newsMark(newsIdx + 1);
});
$('#newsClose').addEventListener('click', closeNews);

/* Alle Berechtigungen gesammelt beim ersten Start */
function askPermsOnce() {
  if (!N || LS.get('permAsked', false)) return;
  LS.set('permAsked', true);
  loadBt();
  if (!bt.perm) setTimeout(() => N.requestPerms(), 300);
}

/* ---------- Feedback ---------- */
const FB = {
  type: ['Lob', 'Fehler', 'Idee / Wunsch', 'Frage'],
  area: ['Suche', 'Verbindung', 'Live-Daten', 'Marker', 'Mitschnitt', 'Export', 'Updates', 'Design', 'Sonstiges'],
  quick: ['Board wird nicht gefunden', 'Verbindung bricht ab', 'Keine Daten vom Board', 'Export klappt nicht', 'Mitschnitt lässt sich nicht teilen', 'Update klappt nicht', 'Wünsche mir eine Funktion', 'Gefällt mir sehr']
};
const fbSel = {type: 'Lob', area: new Set(), quick: new Set(), rate: 0};
function fbRender() {
  $('#fbType').innerHTML = FB.type.map(t => `<button class="chip ${fbSel.type === t ? 'on' : ''}" data-fbt="${t}">${t}</button>`).join('');
  $('#fbArea').innerHTML = FB.area.map(t => `<button class="chip ${fbSel.area.has(t) ? 'on' : ''}" data-fba="${t}">${t}</button>`).join('');
  $('#fbQuick').innerHTML = FB.quick.map(t => `<button class="chip ${fbSel.quick.has(t) ? 'on' : ''}" data-fbq="${t}">${t}</button>`).join('');
  const words = ['', 'geht so', 'okay', 'gut', 'sehr gut', 'großartig'];
  $('#fbRate').innerHTML = [1, 2, 3, 4, 5].map(i => `<button class="${i <= fbSel.rate ? 'on' : ''}" data-fbr="${i}" aria-label="${i} von 5"></button>`).join('') + `<span>${fbSel.rate ? fbSel.rate + ' / 5 · ' + words[fbSel.rate] : 'antippen'}</span>`;
}
const devInfo = () => { try { return N ? N.deviceInfo() : navigator.userAgent; } catch (e) { return ''; } };
function openFeedback() { fbRender(); $('#fbDevInfo').textContent = 'BoardWerk ' + VER + ' · ' + devInfo(); $('#fb').hidden = false; }
function closeFeedback() { $('#fb').hidden = true; }
function fbCompose() {
  const L = ['BoardWerk ' + VER + ' – Feedback', '', 'Art: ' + fbSel.type];
  if (fbSel.area.size) L.push('Bereich: ' + [...fbSel.area].join(', '));
  if (fbSel.rate) L.push('Bewertung: ' + '●'.repeat(fbSel.rate) + '○'.repeat(5 - fbSel.rate) + ' (' + fbSel.rate + '/5)');
  if (fbSel.quick.size) L.push('', ...[...fbSel.quick].map(q => '• ' + q));
  const txt = $('#fbText').value.trim(); if (txt) L.push('', txt);
  if ($('#fbDev').checked) L.push('', '—', 'App: BoardWerk ' + VER, 'Gerät: ' + devInfo(), 'Board: ' + (conn.n || '–') + ' · Kanäle ' + Object.keys(chans).length + ' · Pakete ' + cap.pk);
  return L.join('\n');
}
$('#fb').addEventListener('click', e => {
  if (e.target.id === 'fb') return closeFeedback();
  const b = e.target.closest('[data-fbt],[data-fba],[data-fbq],[data-fbr]'); if (!b) return;
  if (b.dataset.fbt) fbSel.type = b.dataset.fbt;
  const tog = (set, v) => set.has(v) ? set.delete(v) : set.add(v);
  if (b.dataset.fba) tog(fbSel.area, b.dataset.fba);
  if (b.dataset.fbq) tog(fbSel.quick, b.dataset.fbq);
  if (b.dataset.fbr) fbSel.rate = +b.dataset.fbr === fbSel.rate ? 0 : +b.dataset.fbr;
  fbRender();
});
$('#fbClose').addEventListener('click', closeFeedback);
$('#fbSend').addEventListener('click', () => {
  const text = fbCompose();
  if (N) N.share('BoardWerk ' + VER + ' – Feedback', text);
  else { try { navigator.clipboard.writeText(text); toast('In die Zwischenablage kopiert'); } catch (e) {} }
  closeFeedback(); $('#fbText').value = ''; fbSel.area.clear(); fbSel.quick.clear(); fbSel.rate = 0;
});

/* ---------- Selbst-Update über GitHub-Releases ---------- */
let updInfo = null, sessionSkip = '';
async function checkUpdate(manual) {
  if (!manual && (!cfg.autoUpdate || !N)) return;
  if (!$('#upd').hidden) return;
  try {
    const r = await (await fetch('https://api.github.com/repos/' + UPD_REPO + '/releases/latest?t=' + Date.now())).json();
    const tag = String(r.tag_name || '').replace(/^v/i, '');
    const asset = (r.assets || []).find(a => /\.apk$/.test(a.name));
    LS.set('updLast', 'Zuletzt geprüft: ' + new Date().toLocaleString('de-DE', {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}) + ' · neueste Version ' + (tag || '–'));
    if (view === 'set') renderSettings();
    if (!tag || !asset || vNum(tag) <= vNum(VER)) { if (manual) toast('BoardWerk ist aktuell'); return; }
    if (!manual && sessionSkip === tag) return;
    updInfo = {tag, url: asset.browser_download_url, size: asset.size, notes: r.body || '', date: r.published_at};
    openUpd();
  } catch (e) { if (manual) toast('Update-Suche fehlgeschlagen'); }
}
function openUpd() {
  const u = updInfo; if (!u) return;
  $('#updTitle').textContent = 'Update auf ' + u.tag + ' verfügbar';
  $('#updSub').textContent = 'Installiert: ' + VER + (u.size ? ' · ' + (u.size / 1048576).toFixed(2).replace('.', ',') + ' MB' : '') + (u.date ? ' · ' + new Date(u.date).toLocaleDateString('de-DE') : '');
  $('#updNotes').textContent = u.notes.replace(/[#*`]/g, '').trim() || 'Neue Version von BoardWerk.';
  $('#updBar').hidden = true; $('#updState').textContent = ''; $('#updGo').disabled = false; $('#updGo').textContent = 'Jetzt installieren';
  $('#updRelaunch').hidden = !N || N.canOverlay();
  $('#upd').hidden = false;
}
function closeUpd() { $('#upd').hidden = true; if (updInfo) sessionSkip = updInfo.tag; }
$('#updClose').addEventListener('click', closeUpd);
$('#relaunchAllow').addEventListener('click', () => N && N.allowOverlay());
$('#updGo').addEventListener('click', () => {
  if (!updInfo) return;
  if (!N) return window.open(updInfo.url);
  if (!N.canInstall()) {
    LS.set('pendingUpd', Object.assign({at: Date.now()}, updInfo));
    $('#updState').textContent = 'Erlaube BoardWerk einmalig „Unbekannte Apps installieren“. Danach geht es automatisch weiter.';
    return N.allowInstall();
  }
  $('#updGo').disabled = true; $('#updGo').textContent = 'Lade herunter …';
  $('#updBar').hidden = false; $('#updFill').style.width = '0';
  N.installUpdate(updInfo.url);
});
window.onUpdProgress = pc => {
  if (pc > 100) { $('#updFill').style.width = '100%'; $('#updGo').textContent = 'Installation läuft …'; $('#updState').textContent = 'Android fragt gleich nach der Bestätigung. Danach startet BoardWerk neu.'; return; }
  $('#updFill').style.width = pc + '%'; $('#updState').textContent = pc + ' %';
};
window.onUpdError = m => { $('#updGo').disabled = false; $('#updGo').textContent = 'Erneut versuchen'; $('#updState').textContent = 'Fehler: ' + m; };
function resumePendingUpdate() {
  const p = LS.get('pendingUpd', null); if (!p) return false;
  LS.set('pendingUpd', null);
  if (Date.now() - p.at > 10 * 60000 || !N || !N.canInstall() || vNum(p.tag) <= vNum(VER)) return false;
  updInfo = p; openUpd(); setTimeout(() => $('#updGo').click(), 400); return true;
}

/* ---------- Zurück-Taste ---------- */
window.onBack = () => {
  for (const id of ['#upd', '#fb', '#sheet', '#news']) if (!$(id).hidden) { if (id === '#upd') closeUpd(); else if (id === '#news') closeNews(); else $(id).hidden = true; return true; }
  if (view !== 'board') { show('board'); return true; }
  return false;
};
window.onResume = () => {
  sessionSkip = '';
  loadBt();
  if (view === 'board') renderBoard();
  if (view === 'set') renderSettings();
  if (view === 'exp') { loadApps(); renderExp(); }
  setTimeout(() => { if (!resumePendingUpdate()) checkUpdate(false); }, 800);
};

/* ---------- Start ---------- */
loadBt(); renderBoard('');
(() => {
  const sp = $('#splash'); if (!sp) return;
  const hide = () => { sp.classList.add('out'); setTimeout(() => { sp.remove(); if (!maybeShowNews()) askPermsOnce(); }, 480); };
  setTimeout(hide, 2100);
  sp.addEventListener('click', hide, {once: true});
})();
setTimeout(() => { if (!resumePendingUpdate()) checkUpdate(false); }, 2600);
setTimeout(() => { try { const v = N ? N.updatedTo() : ''; if (v) toast('BoardWerk ' + v + ' ist installiert'); } catch (e) {} }, 2300);
