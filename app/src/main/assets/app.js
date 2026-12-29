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
const cfg = Object.assign({miles: false, namedOnly: true, keepScreen: true, autoUpdate: true, lastAddr: ''}, LS.get('cfg', {}));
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
  '18462810-4997-11eb-b378-0002a5d5c51b': 'Robway-Steuerung', '18462811-4997-11eb-b378-0002a5d5c51b': 'Befehle an das Board', '18462814-4997-11eb-b378-0002a5d5c51b': 'Meldungen vom Board',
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

/* =====================================================================
   Robway-Protokoll (aus der Original-App 1.1.2 entschlüsselt)
   Dienst 18462810…, Befehle → …2811, Meldungen ← …2814
   Text-Befehle (ASCII) und Binär-Rahmen: AA <Befehl> <Wert> <Prüfsumme> BB
   Prüfsumme = Anzahl der 0-Bits in Befehl und Wert
   ===================================================================== */
const RW = {svc: '18462810-4997-11eb-b378-0002a5d5c51b', tx: '18462811-4997-11eb-b378-0002a5d5c51b', rx: '18462814-4997-11eb-b378-0002a5d5c51b'};
/* Robway-Anmeldung (BleEncryption aus der Original-App) */
const RW_SBOX = [99,124,119,123,242,107,111,197,48,1,103,43,254,215,171,118,202,130,201,125,250,89,71,240,173,212,162,175,156,164,114,192,183,253,147,38,54,63,247,204,52,165,229,241,113,216,49,21,4,199,35,195,24,150,5,154,7,18,128,226,235,39,178,117,9,131,44,26,27,110,90,160,82,59,214,179,41,227,47,132,83,209,0,237,32,252,177,91,106,203,190,57,74,76,88,207,208,239,170,251,67,77,51,133,69,249,2,127,80,60,159,168,81,163,64,143,146,157,56,245,188,182,218,33,16,255,243,210,205,12,19,236,95,151,68,23,196,167,126,61,100,93,25,115,96,129,79,220,34,42,144,136,70,238,184,20,222,94,11,219,224,50,58,10,73,6,36,92,194,211,172,98,145,149,228,121,231,200,55,109,141,213,78,169,108,86,244,234,101,122,174,8,186,120,37,46,28,166,180,198,232,221,116,31,75,189,139,138,112,62,181,102,72,3,246,14,97,53,87,185,134,193,29,158,225,248,152,17,105,217,142,148,155,30,135,233,206,85,40,223,140,161,137,13,191,230,66,104,65,153,45,15,176,84,187,22];
const RW_KEY = 'AF0F67886AEB84AA169C8F2887FB19D6', RW_INV = '232D97797F0F8BD0ADABA553A8605FC1';
function rwHash(hex12) {
  const h2 = s => s.match(/../g).map(x => parseInt(x, 16));
  const key = h2(RW_KEY), inv = h2(RW_INV);
  const n = h2(hex12.slice(0, 12));
  const c = new Array(32).fill(0);
  for (let i = 0; i < 6; i++) { c[i] = n[i]; c[6 + i] = n[i]; }
  for (let i = 0; i < 4; i++) c[12 + i] = n[i];
  for (let i = 0; i < 15; i++) c[16 + i] = c[1 + i];
  c[31] = c[0];
  let k = key.map(x => RW_SBOX[x & 255]);
  k = k.slice(4).concat(k.slice(0, 4));
  for (let i = 0; i < 16; i++) { c[i] = c[i] ^ k[i] ^ inv[i]; c[i + 16] = k[i] ^ c[i + 16] ^ inv[i]; }
  for (let i = 1; i < 16; i++) { c[i] ^= c[i - 1]; c[i + 16] ^= c[i + 15]; }
  let out = '';
  for (let i = 0; i < 4; i++) out += ((c[i] ^ c[i + 4] ^ c[i + 8] ^ (c[i + 12] + c[i + 16]) ^ c[i + 20] ^ c[i + 24] ^ c[i + 28]) & 255).toString(16).padStart(2, '0');
  return out;
}

const hh = n => (n & 255).toString(16).padStart(2, '0').toUpperCase();
const zeros = n => { let z = 0; for (let i = 0; i < 8; i++) if (!((n >> i) & 1)) z++; return z; };
const frame = (cmd, val) => 'AA' + hh(cmd) + hh(val) + hh(zeros(cmd) + zeros(val)) + 'BB';
const strHex = t => [...t].map(c => hh(c.charCodeAt(0))).join('');
const PRESETS = [ // Anfänger / Mittel / Profi wie in der Original-App
  {n: 'Anfänger', force: 2, sens: 3, speed: 8},
  {n: 'Mittel', force: 4, sens: 6, speed: 10},
  {n: 'Profi', force: 6, sens: 9, speed: 15}
];
const CHECKS = ['Hall-Sensor (Akkuseite)', 'Hall-Sensor (andere Seite)', 'Ruhestrom (Akkuseite)', 'Ruhestrom (andere Seite)', 'Motor-Phasen', 'Akkuspannung', 'Kommunikation (Akkuseite)', 'Kommunikation (andere Seite)', 'Winkel der Trittfläche', 'Gyro-Sensor (Akkuseite)', 'Gyro-Sensor (andere Seite)'];
const SHUT = [10, 30, 60, 90, 120];
let rw = null;
function rwReset() {
  rw = {on: false, step: '', trusted: false, credible: false, codeOk: false, codeFails: 0, sendCode: '', recvHash: '', model: '', devid: '', ver: '', triedPw: '',
    batt: null, speed: null, trip: null, odo: null, cur: null, temp: null, power: null, mode: null,
    force: null, sens: null, maxSpeed: null, vtpo: null, vtla: null, shut: null, hw: null, sw: null, check: null, checking: false, chkT: 0, lastRx: 0};
}
rwReset();
const RBW_NEW = m => /^rbw0?(4|6|8|9|10)$/.test(m);
function tx(hex, label) {
  if (!N || !rw.on) return false;
  N.write(RW.tx, hex);
  capAdd('T', RW.tx, hex);
  if (label) capAdd('M', '', '→ ' + label);
  return true;
}
const txs = t => tx(strHex(t));
function rwStart() {
  rwReset(); rw.on = true; rw.step = 'Anmeldung …';
  // wie die Original-App: nach 0,3 s Anmeldung, nach 2 s Passwort
  setTimeout(() => { if (rw.on) txs('+VER?'); }, 400);
  setTimeout(() => { if (rw.on && !rw.codeOk) sendCode(); }, 2200);
}
const pwFor = a => (LS.get('pw', {})[a]) || '000000';
function sendCode(pw) { rw.triedPw = pw || pwFor(conn.a); rw.step = 'Passwort wird geprüft …'; renderBoard(); txs('CODE=' + rw.triedPw); }
function askPassword(again) {
  ask(again ? 'Passwort falsch' : 'Bluetooth-Passwort', '<p>' + (again ? 'Das Board hat das Passwort abgelehnt. ' : '') + 'Gib das 6-stellige Bluetooth-Passwort des Boards ein. Ab Werk ist es <b>000000</b>.</p>',
    pw => { if (!/^\d{6}$/.test(pw)) { toast('Bitte 6 Ziffern eingeben'); return false; } sendCode(pw); }, {input: true, value: '', placeholder: '000000', ok: 'Verbinden'});
}
function rwText(t) {
  const u = t.toUpperCase();
  if (u.startsWith('+VER=') && u.length > 5) { rw.ver = t.slice(5); if (!rw.trusted && !rw.codeOk) txs('+PM?'); return; }
  if (u.startsWith('+PM') && !rw.trusted) {
    if (u.length === 16 && u[3] === '>') { txs('+PM<' + rwHash(u.slice(4))); return; }
    if (u === '+PM=OK' || u === '+PM>OK') {
      rw.trusted = true;
      let c = ''; for (let i = 0; i < 6; i++) c += 100 + Math.floor(Math.random() * 156);
      rw.sendCode = c; rw.recvHash = rwHash(c).toUpperCase(); txs('+PA<' + c); return;
    }
    if (u === '+PM=NK') { rw.trusted = false; return; }
  }
  if (u.startsWith('+PA>') && u.length === 12) { rw.credible = u.slice(4) === rw.recvHash; return; }
  if (u === 'CODE_OK') {
    if (!rw.codeOk) {
      rw.codeOk = true; rw.codeFails = 0; rw.step = '';
      const m = LS.get('pw', {}); m[conn.a] = rw.triedPw || '000000'; LS.set('pw', m);
      setTimeout(() => txs('GETDEVID'), 250);
      setTimeout(() => txs('+VTPO=?'), 700);
      setTimeout(() => txs('+VTLA=?'), 1000);
      $('#ask').hidden = true;
      toast('Angemeldet');
    }
    renderBoard(); return;
  }
  if (u === 'CODE_NG') {
    rw.codeFails++; rw.step = 'Passwort abgelehnt';
    renderBoard();
    if (rw.codeFails >= 3) { toast('Dreimal falsch – Verbindung getrennt'); N && N.disconnect(); return; }
    askPassword(true); return;
  }
  if (t.includes('imoogoo') || t.includes('grape')) { rw.devid = t; rw.model = (t.split('-')[1] || t).toLowerCase(); renderBoard(); if (view === 'ctl') renderCtl(); return; }
  if (u.startsWith('+VTPO=')) { rw.vtpo = u.slice(6) === '1'; if (view === 'ctl') renderCtl(); return; }
  if (u.startsWith('+VTLA=')) { const v = parseInt(u.slice(6), 10); if (!isNaN(v)) rw.vtla = v; if (view === 'ctl') renderCtl(); return; }
}
function rwFrame(b) {
  const n = b.length;
  if (n === 10 && b[0] === 0xAA && b[9] === 0xBB) {
    const c = b[1];
    if (c === 0xA1) { rw.batt = Math.max(0, Math.min(100, b[3])); rw.speed = Math.min(350, (b[4] << 8) | b[5]) / 10; }
    else if (c === 0xA2) { rw.trip = ((b[3] << 8) | b[4]) / 10; rw.odo = ((b[5] << 16) | (b[6] << 8) | b[7]) / 10; }
    else if (c === 0xA3) { rw.sw = b[4] / 10; rw.hw = b[5] / 10; }
    return true;
  }
  if (n === 6 && b[0] === 0xAA && b[5] === 0xBB) {
    const c = b[1], v1 = b[2], v2 = b[3], nw = RBW_NEW(rw.model || 'rbw09');
    switch (c) {
      case 0xF1: rw.batt = Math.min(100, v1); rw.speed = Math.min(v2, 200) / 10; break;
      case 0xF2: { const v = ((v1 << 8) | v2) / 10; if (nw) rw.trip = v; else rw.odo = v; break; }
      case 0xF3: { const v = ((v1 << 8) | v2) / 10; if (nw) rw.odo = v; else rw.trip = v; break; }
      case 0xF5: rw.cur = v1; rw.temp = (v2 & 0x80 ? -1 : 1) * (v2 & 0x7F); break;
      case 0xF6: {
        const st = v1 >> 4, f = v1 & 15, se = Math.max(1, Math.min(10, v2 >> 4)), sp = v2 & 15;
        rw.force = f; rw.sens = se; if (sp >= 1 && sp <= 10) rw.maxSpeed = sp + 5;
        const p = f * se;
        if (nw) rw.mode = p >= 36 ? 2 : (f >= 4 || se >= 6 || p >= 12) ? 1 : 0;
        else { rw.mode = (f > 4 || se > 6 || sp > 10) ? 2 : (f > 2 || se > 3 || sp > 8) ? 1 : 0; if (st === 1) rw.power = true; else if (st === 2) rw.power = false; }
        if (view === 'ctl') scheduleCtl();
        break;
      }
      case 0xF7: if (nw) { const x = v2 & 15; if (x === 1) rw.power = true; else if (x === 2) rw.power = false; } break;
      case 0xF9: rw.hw = v1 / 10; rw.sw = v2 / 10; break;
      case 0xFA: rw.shut = Math.max(0, Math.min(4, Math.floor(v1 / 30))); if (view === 'ctl') scheduleCtl(); break;
      default: return false;
    }
    return true;
  }
  if (n > 10 && rw.checking) {
    rw.check = [];
    for (let i = (b[1] === 0x8F ? 2 : 1); i < n && rw.check.length < CHECKS.length; i++) rw.check.push((b[i] & 15) === 0 ? 'ok' : (b[i] & 15) === 1 ? 'no' : '?');
    rw.checking = false; clearTimeout(rw.chkT);
    setTimeout(() => tx('AA8F0009BB'), 300);
    renderCheck(); toast('Selbsttest fertig'); return true;
  }
  return false;
}
function rwRx(hex) {
  rw.lastRx = Date.now();
  const b = bytes(hex).map(x => parseInt(x, 16));
  const printable = b.length > 0 && b.every(x => x >= 32 && x < 127);
  if (printable) { const t = String.fromCharCode(...b); probeHit(t); rwText(t); }
  else rwFrame(b);
  scheduleDash();
}
let dashT = 0, ctlT = 0;
function scheduleDash() { if (dashT) return; dashT = setTimeout(() => { dashT = 0; if (view === 'board') renderBoard(); if (view === 'diag') renderSys(); }, 200); }
function scheduleCtl() { if (ctlT) return; ctlT = setTimeout(() => { ctlT = 0; if (view === 'ctl' && !document.activeElement.matches('input[type=range]')) renderCtl(); }, 400); }
const unitF = () => cfg.miles ? 0.62 : 1;
const fmt1 = v => v == null ? '–' : (Math.round(v * 10) / 10).toFixed(1).replace('.', ',');
function renderDash() {
  const qm = $('#quickMode').closest('.sec');
  if (!rw.on) {
    $('#dash').innerHTML = '<div class="note">Dieses Gerät hat keinen Robway-Steuerdienst. BoardWerk liest trotzdem alle Rohdaten mit (unter Diagnose). Schick mir den Mitschnitt, dann baue ich das Protokoll ein.</div>';
    qm.hidden = true; return;
  }
  qm.hidden = !rw.codeOk;
  const u = cfg.miles ? 'mi' : 'km', sp = rw.speed == null ? null : rw.speed * unitF();
  let h = `<div class="speed"><b>${sp == null ? '–' : fmt1(sp)}</b><span>${u}/h</span></div>`;
  const sub = [rw.mode == null ? '' : PRESETS[rw.mode].n, rw.power === false ? 'ausgeschaltet' : rw.power ? 'eingeschaltet' : '', rw.model ? esc(rw.model.toUpperCase()) : ''].filter(Boolean).join(' · ');
  h += `<div class="speed-s">${sub}</div>`;
  if (!rw.codeOk) h += `<div class="authline"><b>●</b> ${esc(rw.step || 'Anmeldung …')}</div>`;
  h += `<div class="big3"><div>${rw.batt == null ? '–' : rw.batt + '<small style="display:inline;margin-left:2px">%</small>'}<small>Akku</small><div class="battbar${rw.batt != null && rw.batt < 20 ? ' low' : ''}"><i style="width:${rw.batt || 0}%"></i></div></div>` +
    `<div>${rw.trip == null ? '–' : fmt1(rw.trip * unitF())}<small>Strecke (${u})</small></div><div>${rw.odo == null ? '–' : fmt1(rw.odo * unitF())}<small>Gesamt (${u})</small></div></div>`;
  h += `<div class="big3"><div>${rw.temp == null ? '–' : (cfg.miles ? Math.round(rw.temp * 1.8 + 32) + '°F' : rw.temp + '°C')}<small>Temperatur</small></div><div>${rw.cur == null ? '–' : rw.cur + ' A'}<small>Strom</small></div><div>${rw.maxSpeed == null ? '–' : Math.round(rw.maxSpeed * unitF())}<small>Max. ${u}/h</small></div></div>`;
  $('#dash').innerHTML = h;
  $('#quickMode').innerHTML = PRESETS.map((p, i) => `<button class="chip${rw.mode === i ? ' on' : ''}" data-pm="${i}">${p.n}</button>`).join('');
}
$('#quickMode').addEventListener('click', e => { const b = e.target.closest('[data-pm]'); if (b) applyPreset(+b.dataset.pm); });

/* ---------- Bestätigung / Eingabe ---------- */
let askCb = null;
function ask(title, html, cb, o) {
  o = o || {};
  $('#askTitle').textContent = title; $('#askBody').innerHTML = html;
  const inp = $('#askInput'); inp.hidden = !o.input; inp.value = o.value || ''; inp.placeholder = o.placeholder || '';
  inp.inputMode = o.numeric === false ? 'text' : 'numeric';
  $('#askOk').textContent = o.ok || 'Übernehmen';
  askCb = cb; $('#ask').hidden = false;
  if (o.input) setTimeout(() => inp.focus(), 200);
}
$('#askOk').addEventListener('click', () => { const r = askCb ? askCb($('#askInput').value.trim()) : null; if (r !== false) $('#ask').hidden = true; });
$('#askClose').addEventListener('click', () => $('#ask').hidden = true);
$('#ask').addEventListener('click', e => { if (e.target.id === 'ask') $('#ask').hidden = true; });
const SAFE = '<p><b>Steht gerade niemand auf dem Board?</b> Ändere Fahrwerte nur, wenn das Board still steht.</p>';
function ready() { if (!rw.on || !rw.codeOk) { toast('Erst das Board verbinden'); return false; } return true; }
function applyPreset(i) {
  if (!ready()) return;
  const p = PRESETS[i], nw = RBW_NEW(rw.model || 'rbw09');
  ask('Fahrmodus ' + p.n, SAFE + `<p>Antriebskraft ${p.force}, Lenkempfindlichkeit ${p.sens}${nw ? '' : ', Höchstgeschwindigkeit ' + p.speed + ' km/h'}.</p>`, () => {
    tx(frame(0x5F, p.force), 'Antriebskraft ' + p.force);
    setTimeout(() => tx(frame(0x7F, p.sens), 'Lenkempfindlichkeit ' + p.sens), 150);
    if (!nw) setTimeout(() => tx(frame(0x6F, p.speed), 'Höchstgeschwindigkeit ' + p.speed), 300);
    rw.mode = i; renderBoard(); if (view === 'ctl') renderCtl(); toast(p.n + ' gesendet');
  });
}

/* ---------- Steuerung ---------- */
const draft = {};
function rng(id, label, min, max, cur, unit, ticks) {
  const v = draft[id] != null ? draft[id] : (cur != null ? cur : min);
  return `<div class="rng" data-r="${id}"><div class="top"><div class="l">${label}</div><div class="v"><span data-val>${v}</span><small>${unit || ''}</small></div></div>` +
    `<div class="cur">Board meldet: ${cur == null ? '–' : cur + (unit ? ' ' + unit : '')}</div>` +
    `<div class="row"><input type="range" min="${min}" max="${max}" step="1" value="${v}"><button class="btn" data-send="${id}">Senden</button></div>` +
    `<div class="ticks">${ticks.map(t => `<span>${t}</span>`).join('')}</div></div>`;
}
function renderCtl() {
  const el = $('#ctl');
  if (!rw.on || !rw.codeOk) {
    el.innerHTML = `<div class="lockmsg">${rw.on ? 'Anmeldung läuft …<br>Sobald das Board das Passwort akzeptiert, kannst du hier alles einstellen.' : 'Verbinde zuerst dein Board.<br>Dann stellst du hier Höchstgeschwindigkeit, Antriebskraft, Lenkung, Ansagen und mehr ein.'}</div>` + (rw.on ? '' : '<div class="acts" style="justify-content:center"><button class="btn solid" data-go="board">Zum Board</button></div>');
    return;
  }
  const m = rw.model || '';
  const voice = !/^rbw0?4$/.test(m);
  const lang1 = /^rbw0?(9|10)$/.test(m) || /rbw10/.test(rw.devid) || !m ? 'Bruce Willis' : 'Deutsch';
  let h = '<div class="sec-t">Fahrmodus</div><div class="chips" style="padding:6px 0 10px">' + PRESETS.map((p, i) => `<button class="chip${rw.mode === i ? ' on' : ''}" data-pm="${i}">${p.n}</button>`).join('') + '</div>';
  h += '<div class="sec-t">Fahrwerte</div>';
  h += rng('speed', 'Höchstgeschwindigkeit', 6, 15, rw.maxSpeed, 'km/h', ['6', '9', '12', '15']);
  h += rng('force', 'Antriebskraft', 0, 6, rw.force, '', ['schwach', 'normal', 'stark']);
  h += rng('sens', 'Lenkempfindlichkeit', 1, 10, rw.sens, '', ['schwach', 'normal', 'stark']);
  if (voice) {
    const names = ['Englisch', lang1, 'Spongebob'];
    h += '<div class="sec-t">Ansagen</div>';
    h += row('Einschaltton', 'Ansage beim Einschalten des Boards', `<label class="sw"><input type="checkbox" data-vtpo ${rw.vtpo ? 'checked' : ''}><span></span></label>`);
    h += `<div class="set"><div class="l">Ansage-Stimme<small>Board meldet: ${rw.vtla == null ? '–' : names[rw.vtla] || rw.vtla}</small></div></div><div class="chips" style="padding:0 0 12px">` +
      names.map((l, i) => `<button class="chip${rw.vtla === i ? ' on' : ''}" data-vtla="${i}">${l}</button>`).join('') + '</div>';
  }
  h += '<div class="sec-t">Board</div>';
  h += `<div class="set"><div class="l">Automatisch ausschalten nach<small>Board meldet: ${rw.shut == null ? '–' : SHUT[rw.shut] + ' Minuten'}</small></div></div><div class="chips" style="padding:0 0 12px">` +
    SHUT.map((x, i) => `<button class="chip${rw.shut === i ? ' on' : ''}" data-shut="${i}">${x} min</button>`).join('') + '</div>';
  h += row('Einheit', cfg.miles ? 'Meilen' : 'Kilometer', `<div class="chips"><button class="chip${cfg.miles ? '' : ' on'}" data-unit="0">km</button><button class="chip${cfg.miles ? ' on' : ''}" data-unit="1">mile</button></div>`);
  h += row('Board umbenennen', 'Aktuell: ' + esc(conn.n || '–'), '<button class="btn" data-c="rename">Ändern</button>');
  h += row('Bluetooth-Passwort ändern', '6 Ziffern, ab Werk 000000', '<button class="btn" data-c="pw">Ändern</button>');
  h += row('Board ausschalten', 'Schaltet das Board aus der Ferne aus', '<button class="btn" data-c="off">Ausschalten</button>');
  h += '<div class="note" style="margin-top:20px">Die Original-App schickt bei Modellen wie ' + esc((m || 'rbw09').toUpperCase()) + ' die Regler gar nicht ans Board – deshalb passierte dort nichts. BoardWerk sendet die Werte wirklich. Was das Board übernommen hat, steht jeweils unter „Board meldet“.</div>';
  el.innerHTML = h;
}
$('#ctl').addEventListener('input', e => {
  const r = e.target.closest('.rng'); if (!r || e.target.type !== 'range') return;
  draft[r.dataset.r] = +e.target.value; r.querySelector('[data-val]').textContent = e.target.value;
});
$('#ctl').addEventListener('change', e => {
  if (e.target.matches('[data-vtpo]')) { const on = e.target.checked; txs('+VTPO=' + (on ? 1 : 0)); capAdd('M', '', '→ Einschaltton ' + (on ? 'an' : 'aus')); rw.vtpo = on; setTimeout(() => txs('+VTPO=?'), 600); }
});
$('#ctl').addEventListener('click', e => {
  const t = e.target;
  if (t.closest('[data-go]')) return show(t.closest('[data-go]').dataset.go);
  const pm = t.closest('[data-pm]'); if (pm) return applyPreset(+pm.dataset.pm);
  const sd = t.closest('[data-send]');
  if (sd) {
    const id = sd.dataset.send, r = sd.closest('.rng'), v = +r.querySelector('input').value;
    const L = {speed: ['Höchstgeschwindigkeit', 0x6F, ' km/h'], force: ['Antriebskraft', 0x5F, ''], sens: ['Lenkempfindlichkeit', 0x7F, '']}[id];
    return ask(L[0] + ': ' + v + L[2], SAFE, () => { tx(frame(L[1], v), L[0] + ' ' + v); delete draft[id]; toast('Gesendet'); });
  }
  const vl = t.closest('[data-vtla]'); if (vl) { txs('+VTLA=' + vl.dataset.vtla); capAdd('M', '', '→ Ansage-Stimme ' + vl.dataset.vtla); rw.vtla = +vl.dataset.vtla; renderCtl(); setTimeout(() => txs('+VTLA=?'), 600); return; }
  const sh = t.closest('[data-shut]'); if (sh) { const i = +sh.dataset.shut; tx(frame(0xBF, SHUT[i]), 'Abschaltung ' + SHUT[i] + ' min'); rw.shut = i; renderCtl(); return toast('Ausschalten nach ' + SHUT[i] + ' min'); }
  const un = t.closest('[data-unit]'); if (un) { cfg.miles = un.dataset.unit === '1'; saveCfg(); renderCtl(); return; }
  const c = t.closest('[data-c]'); if (!c) return;
  if (c.dataset.c === 'rename') return ask('Board umbenennen', '<p>Neuer Bluetooth-Name, höchstens 10 Zeichen, ohne Umlaute. Er erscheint nach dem nächsten Einschalten.</p>', v => {
    if (!v || v.length > 10 || !/^[\x20-\x7e]+$/.test(v)) { toast('1–10 Zeichen, ohne Umlaute'); return false; }
    txs('SN+' + v); capAdd('M', '', '→ Name ' + v); toast('Name gesendet');
  }, {input: true, value: conn.n || '', numeric: false, ok: 'Umbenennen'});
  if (c.dataset.c === 'pw') return ask('Bluetooth-Passwort ändern', '<p>Neues 6-stelliges Passwort. <b>Merk es dir</b> – ohne Passwort verbindet sich keine App mehr. Zurücksetzen geht nur über die Kalibrierung laut Anleitung.</p>', v => {
    if (!/^\d{6}$/.test(v)) { toast('Bitte 6 Ziffern eingeben'); return false; }
    txs('SC+' + v); const mm = LS.get('pw', {}); mm[conn.a] = v; LS.set('pw', mm); capAdd('M', '', '→ Passwort geändert'); toast('Passwort gesendet');
  }, {input: true, placeholder: '000000', ok: 'Ändern'});
  if (c.dataset.c === 'off') return ask('Board ausschalten?', SAFE, () => { tx('AA0F000CBB', 'Ausschalten'); rw.power = false; toast('Ausschalten gesendet'); }, {ok: 'Ausschalten'});
});

/* ---------- Diagnose: Selbsttest & System ---------- */
function renderCheck() {
  const bad = rw.check ? rw.check.filter(x => x === 'no').length : 0;
  $('#chkState').textContent = rw.checking ? 'läuft …' : rw.check ? (bad ? bad + (bad === 1 ? ' Auffälligkeit' : ' Auffälligkeiten') : 'alles in Ordnung') : '';
  $('#chk').innerHTML = rw.check || rw.checking ? CHECKS.map((c, i) => { const r = rw.check ? rw.check[i] : ''; return `<div class="ck ${r || ''}"><i></i><span>${c}</span><small>${r === 'ok' ? 'OK' : r === 'no' ? 'Fehler' : rw.checking ? '…' : '–'}</small></div>`; }).join('')
    : '<div class="muted" style="font-size:13px;font-weight:300;line-height:1.5">Prüft Hall-Sensoren, Ströme, Motor, Akku, Kommunikation und Gyro-Sensoren beider Seiten. Board dafür eingeschaltet und gerade hinstellen, nicht draufstehen.</div>';
  $('#chkGo').textContent = rw.checking ? 'Läuft …' : 'Selbsttest starten';
  $('#chkGo').disabled = rw.checking;
}
$('#chkGo').addEventListener('click', () => {
  if (!ready()) return;
  ask('Selbsttest', '<p>Board eingeschaltet, gerade hingestellt und niemand steht drauf?</p>', () => {
    rw.check = null; rw.checking = true; renderCheck();
    tx('AA8F010ABB', 'Selbsttest gestartet');
    clearTimeout(rw.chkT);
    rw.chkT = setTimeout(() => { if (rw.checking) { rw.checking = false; tx('AA8F0009BB'); renderCheck(); toast('Keine Antwort vom Board'); } }, 12000);
  }, {ok: 'Starten'});
});
function renderSys() {
  const rows = [['Modell', rw.model ? rw.model.toUpperCase() : '–'], ['Geräte-Kennung', rw.devid || '–'], ['Bluetooth-Modul', rw.ver || '–'], ['Hardware', rw.hw == null ? '–' : fmt1(rw.hw)], ['Software', rw.sw == null ? '–' : fmt1(rw.sw)],
    ['Anmeldung', !rw.on ? '–' : rw.codeOk ? 'angemeldet' + (rw.credible ? ' · Board bestätigt' : '') : (rw.step || '…')]];
  $('#sysKv').innerHTML = rows.map(r => `<dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd>`).join('');
}


/* ---------- Befehlsprobe (nur Abfragen) ---------- */
const PROBES = ['+VTPO=?', '+VTLA=?', '+VTVO=?', '+VTVL=?', '+VTVOL=?', '+VTSV=?', '+VTLV=?', '+VTVM=?', '+VTSD=?', '+VTMU=?', '+VTSO=?', '+VTGA=?', '+VTAM=?', '+VTEN=?', '+VTON=?',
  '+VOL=?', '+VOL?', '+VOLUME=?', '+VTVO?', '+VT?', '+VTXX=?', '+SPK=?', '+SND=?', 'AT+VOL?'];
const KNOWN = {'+VTPO=?': 'bekannt: Einschaltton', '+VTLA=?': 'bekannt: Stimme'};
const prb = {run: false, cur: '', i: 0, res: {}, t: 0, list: []};
function probeHit(text) {
  if (!prb.cur) return;
  (prb.res[prb.cur] = prb.res[prb.cur] || []).push(text);
  renderProbe();
}
function probeSend(q) {
  prb.cur = q; prb.res[q] = prb.res[q] || [];
  txs(q); capAdd('M', '', 'Probe ' + q);
}
function probeNext() {
  if (!prb.run) return;
  if (prb.i >= prb.list.length) { prb.run = false; prb.cur = ''; renderProbe(); const hits = probeHits(); toast(hits.length ? hits.length + ' neue Antwort' + (hits.length === 1 ? '' : 'en') + ' gefunden' : 'Keine neuen Befehle gefunden'); return; }
  probeSend(prb.list[prb.i++]); renderProbe();
  prb.t = setTimeout(probeNext, 900);
}
const probeHits = () => Object.keys(prb.res).filter(q => !KNOWN[q] && prb.res[q].length);
function renderProbe() {
  const qs = Object.keys(prb.res);
  $('#prbState').textContent = prb.run ? (prb.i + ' / ' + prb.list.length) : qs.length ? (probeHits().length ? probeHits().length + ' Treffer' : 'keine Treffer') : '';
  $('#prb').innerHTML = qs.length ? '<div style="margin-top:10px">' + qs.map(q => {
    const r = prb.res[q], hit = r.length && !KNOWN[q];
    return `<div class="ck ${hit ? 'ok' : ''}"><i></i><span style="font-family:ui-monospace,Menlo,monospace;font-size:13px">${esc(q)}</span><small>${r.length ? esc(r.join(' · ')) + (KNOWN[q] ? ' (' + KNOWN[q] + ')' : '') : prb.cur === q && prb.run ? '…' : 'keine Antwort'}</small></div>`;
  }).join('') + '</div>' : '';
  $('#prbGo').textContent = prb.run ? 'Stoppen' : 'Probe starten';
}
$('#prbGo').addEventListener('click', () => {
  if (prb.run) { prb.run = false; clearTimeout(prb.t); prb.cur = ''; return renderProbe(); }
  if (!ready()) return;
  prb.res = {}; prb.list = PROBES.slice(); prb.i = 0; prb.run = true; renderProbe(); probeNext();
});
$('#prbOne').addEventListener('click', () => {
  if (!ready() || prb.run) return;
  const q = $('#prbIn').value.trim().toUpperCase();
  if (!/^[A-Z0-9+_=]{2,18}\?$/.test(q)) return toast('Nur Abfragen, die mit „?“ enden');
  probeSend(q); renderProbe(); setTimeout(() => { if (prb.cur === q) { prb.cur = ''; renderProbe(); } }, 1500);
});
$('#prbShare').addEventListener('click', () => {
  const qs = Object.keys(prb.res); if (!qs.length) return toast('Erst die Probe starten');
  const t = ['BoardWerk ' + VER + ' – Befehlsprobe', 'Board: ' + (conn.n || '–') + ' · Modell ' + (rw.model || '–') + ' · ' + (rw.devid || ''), ''].concat(qs.map(q => q + '  →  ' + (prb.res[q].length ? prb.res[q].join(' | ') : '–'))).join('\n');
  N ? N.share('BoardWerk Befehlsprobe', t) : toast('Geht nur auf dem Handy');
});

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
    setSay(conn.n || 'Verbunden', phase === 'connected' ? 'Dienste werden gelesen …' : rw.on ? (rw.codeOk ? 'Verbunden und angemeldet' : (rw.step || 'Anmeldung …')) : (pk ? pk + ' Pakete auf ' + nCh + (nCh === 1 ? ' Kanal' : ' Kanälen') : 'Verbunden · wartet auf Daten'));
    acts = (rw.on && !rw.codeOk && phase === 'ready' ? '<button class="btn solid" data-a="pw">Passwort eingeben</button>' : '') + '<button class="btn" data-a="disc">Trennen</button>';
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
  if (!$('#liveBox').hidden) { renderKv(); renderDash(); }
}
const isRobway = d => (d.s || []).some(u => /^18462810/i.test(u)) || /1bc5d5a5020078b3eb11974910284618/i.test(d.raw || '');
const boardLike = d => isRobway(d) || /robway|hover|board|balanc|smart|scoot|gyro|self|rw|miweba/i.test(d.n) || (d.s || []).some(u => /^0000ff[ef]0/i.test(u));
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
function scheduleChans() { if (chanT) return; chanT = setTimeout(() => { chanT = 0; if (view === 'diag') renderChans(); if (view === 'board' && !rw.on) renderBoard(); }, 300); }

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
    case 'pw': return askPassword(false);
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
  if (s.s === 'ready') {
    phase = 'ready';
    const hasRw = gatt.some(x => x.u.toLowerCase() === RW.svc);
    if (hasRw) { rwStart(); renderBoard(''); } else { rwReset(); renderBoard('Kein Robway-Steuerdienst gefunden. Ich lese nur mit.'); }
    return;
  }
  if (s.s === 'disconnected') {
    const was = phase === 'ready' || phase === 'connected';
    phase = 'idle'; rw.on = false; rw.checking = false; prb.run = false; prb.cur = ''; clearTimeout(prb.t);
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
  if (view === 'diag') renderCap();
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
  if (p.k === 'n' && p.u.toLowerCase() === RW.rx && rw.on) rwRx(p.v);
  scheduleChans();
  if (view === 'diag') scheduleCap();
};
window.onTxErr = h => capAdd('M', '', 'Senden fehlgeschlagen: ' + h);
window.onTxDone = s => { if (!s.ok) capAdd('M', '', 'Board hat Schreiben abgelehnt'); };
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
function scheduleCap() { if (capT) return; capT = setTimeout(() => { capT = 0; if (view === 'diag') renderCap(); }, 500); }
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
    '# Spalten: ms_seit_start  art(N=Meldung R=gelesen T=gesendet M=Marker S=Abo C=Verbindung G=Dienste)  uuid  wert(hex)', ''];
  if (gatt.length) { L.push('## Dienste'); gatt.forEach(s => { L.push(s.u + '  ' + nm(s.u)); s.c.forEach(c => L.push('   ' + c.u + '  [' + props(c.p).join(',') + ']  ' + nm(c.u))); }); L.push(''); }
  L.push('## Daten');
  cap.lines.forEach(l => { if (l[1] !== 'G') L.push((l[0] - cap.start) + '\t' + l[1] + '\t' + l[2] + '\t' + l[3]); });
  return L.join('\n');
}
$('#v-diag').addEventListener('click', e => {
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
  if (v === 'ctl') renderCtl();
  if (v === 'diag') { renderCheck(); renderSys(); renderProbe(); renderCap(); renderChans(); loadApps(); renderExp(); }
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
  h += row('Gespeicherte Passwörter vergessen', 'Beim nächsten Verbinden wird wieder 000000 versucht', '<button class="btn" data-act="pwForget">Vergessen</button>');
  h += '<div class="sec-t">Berechtigungen</div>';
  h += row('Geräte in der Nähe', bt.perm ? 'Erlaubt' : 'Fehlt – nötig für Suche und Verbindung', bt.perm ? '<span class="muted" style="font-size:13px">✓</span>' : '<button class="btn" data-act="perm">Erlauben</button>');
  h += row('App-Info', 'Berechtigungen im Android-Menü verwalten', '<button class="btn" data-act="appInfo">Öffnen</button>');
  h += '<div class="sec-t">Updates</div>';
  h += '<div class="set"><div class="l">BoardWerk kommt in den Play Store<small>Schick Chris deine Google-Adresse, damit du später weiter Updates bekommst</small></div><button class="btn" data-mv="open">Ansehen</button></div>';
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
    case 'pwForget': LS.set('pw', {}); return toast('Passwörter vergessen');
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
const PRIVACY = '<div class="ds"><h4>Kurz gesagt</h4><ul><li>Kein Konto, keine Werbung, kein Tracking.</li><li>Bluetooth-Daten und Mitschnitte bleiben auf dem Handy, bis du sie selbst teilst.</li><li>Exportierte Apps werden nur kopiert, wenn du auf „Teilen“ oder „Speichern“ tippst.</li></ul><h4>Was ins Internet geht</h4><ul><li>Update-Prüfung: eine Abfrage bei GitHub (' + UPD_REPO + ').</li><li>Feedback nur, wenn du es selbst über das Teilen-Menü verschickst.</li><li>Umzug zu Google Play: Deine E-Mail-Adresse geht nur an Chris, wenn du sie selbst abschickst. Er trägt sie bei Google Play als Tester ein.</li></ul><h4>Berechtigungen</h4><ul><li>Geräte in der Nähe: Board suchen und verbinden. Der Standort wird nicht genutzt.</li><li>App-Liste: um die Robway-App zum Export zu finden.</li><li>Über anderen Apps einblenden (optional): Neustart nach Updates.</li></ul></div>';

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
  {art: 'ear', t: 'Spricht Robway', p: 'BoardWerk meldet sich wie die Original-App am Board an – mit Passwort (ab Werk 000000) und derselben Verschlüsselung. Danach liefert das Board Akku, Tempo, Strecke und mehr.'},
  {art: 'scan', t: 'Board finden', p: 'Board einschalten, „Board suchen“ antippen. Geräte, die nach Hoverboard aussehen, stehen oben und sind golden markiert.'},
  {art: 'live', t: 'Alles auf einen Blick', p: 'Tempo groß oben, darunter Akku, Strecke, Gesamtkilometer, Temperatur, Strom und Höchstgeschwindigkeit.'},
  {art: 'plan', t: 'Steuerung, die wirklich wirkt', p: 'Höchstgeschwindigkeit, Antriebskraft und Lenkempfindlichkeit gehen echt ans Board – die Original-App speichert sie bei vielen Modellen nur auf dem Handy.'},
  {art: 'marker', t: 'Fahrmodus & Ansagen', p: 'Anfänger, Mittel oder Profi mit einem Tipp. Dazu Einschaltton, Ansage-Stimme, automatische Abschaltung, Name und Passwort.'},
  {art: 'scan', t: 'Diagnose', p: 'Selbsttest für Sensoren, Motor und Akku, Hardware- und Software-Version, dazu Mitschnitt, Rohdaten und App-Export.'},
  {art: 'ear', t: 'Sicher bleiben', p: 'Fahrwerte schickt BoardWerk erst nach einer Rückfrage. Ändere sie nur, wenn niemand auf dem Board steht.'},
  {art: 'feedback', t: 'Feedback & Updates', p: 'Unten in der Leiste: Feedback mit Vorauswahl und Einstellungen. Neue Versionen findet BoardWerk bei jedem Öffnen selbst.'}
];
const NEWS = [
  {v: '1.2', art: 'scan', t: 'Befehlsprobe', p: 'Unter Diagnose fragt BoardWerk das Board nach Befehlen, die die Robway-App nicht nutzt – etwa einer Lautstärke für die Ansagen. Nur Abfragen, nichts wird verändert.'},
  {v: '1.1', art: 'ear', t: 'BoardWerk spricht Robway', p: 'Anmeldung am Board wie die Original-App, mit Passwort und Verschlüsselung.'},
  {v: '1.1', art: 'live', t: 'Live-Anzeige', p: 'Tempo, Akku, Strecke, Gesamtkilometer, Temperatur, Strom und Fahrmodus.'},
  {v: '1.1', art: 'plan', t: 'Steuerung', p: 'Höchstgeschwindigkeit, Antriebskraft und Lenkung gehen jetzt wirklich ans Board. Dazu Fahrmodi, Ansagen, Abschaltzeit, Name, Passwort und Ausschalten.'},
  {v: '1.1', art: 'scan', t: 'Diagnose', p: 'Selbsttest mit elf Prüfpunkten, Systeminfo, Mitschnitt, Rohdaten und App-Export in einem Bereich.'},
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
    openNews(INTRO.concat(false ? [{art: 'board', t: 'Neu in ' + VER, p: neu.map(n => n.t).join(' · ')}] : []), 'Willkommen · Version ' + VER);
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
  area: ['Suche', 'Verbindung', 'Anzeige', 'Steuerung', 'Selbsttest', 'Mitschnitt', 'Export', 'Updates', 'Design', 'Sonstiges'],
  quick: ['Board wird nicht gefunden', 'Passwort wird abgelehnt', 'Werte fehlen oder falsch', 'Regler wirken nicht', 'Selbsttest antwortet nicht', 'Verbindung bricht ab', 'Update klappt nicht', 'Gefällt mir sehr']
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
  if ($('#fbDev').checked) L.push('', '—', 'App: BoardWerk ' + VER, 'Gerät: ' + devInfo(), 'Board: ' + (conn.n || '–') + ' · Modell ' + (rw.model || '–') + ' · ' + (rw.codeOk ? 'angemeldet' : 'nicht angemeldet') + ' · Pakete ' + cap.pk);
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
  for (const id of ['#upd', '#ask', '#fb', '#sheet', '#news']) if (!$(id).hidden) { if (id === '#upd') closeUpd(); else if (id === '#news') closeNews(); else $(id).hidden = true; return true; }
  if (view !== 'board') { show('board'); return true; }
  return false;
};
window.onResume = () => {
  sessionSkip = '';
  loadBt();
  if (view === 'board') renderBoard();
  if (view === 'set') renderSettings();
  if (view === 'diag') { loadApps(); renderExp(); }
  if (view === 'ctl') renderCtl();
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
