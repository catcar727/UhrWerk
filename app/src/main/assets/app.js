/* UhrWerk – Aufbau wie WetterWerk / Tourwerk / MuskelWerk / FunkStille */
'use strict';
const N = window.N || null;
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const VER = N ? N.version() : '1.3';
const UPD_REPO = 'catcar727/UhrWerk';
const LS = {
  get(k, d) { try { const v = localStorage.getItem('uw_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('uw_' + k, JSON.stringify(v)); } catch (e) {} }
};
const cfg = Object.assign({autoConnect: true, autoUpdate: true, faceUpdates: true}, LS.get('cfg', {}));
const saveCfg = () => LS.set('cfg', cfg);
let toastT;
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('show'), 2600); }
window.toast = toast;
$$('.vlabel').forEach(e => e.textContent = VER);
const fmtB = b => b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : b < 1073741824 ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB' : (b / 1073741824).toFixed(2).replace('.', ',') + ' GB';
const hm = t => new Date(t).toLocaleTimeString('de-DE', {hour: '2-digit', minute: '2-digit'});
const dshort = t => { const d = new Date(t); return d.toDateString() === new Date().toDateString() ? 'heute ' + hm(t) : d.toLocaleDateString('de-DE', {day: '2-digit', month: '2-digit'}) + ' ' + hm(t); };
const wearOs = sdk => ({30: '3', 31: '3', 32: '3', 33: '4', 34: '5', 35: '5.1', 36: '6', 37: '7'})[+sdk] || '';

/* ---------- Zustand ---------- */
let st = {paired: false, host: '', port: 0, name: '', connected: false};
let phase = 'idle';           // idle | connecting | pairing
let connErr = '', pairErr = '';
let found = {pair: [], connect: []};
let info = LS.get('info', null), infoAt = LS.get('infoAt', 0);
let apk = null, inst = {busy: false, pc: 0, msg: '', ok: null, raw: ''};
let hist = LS.get('hist', []);
const mine = LS.get('mine', {});
function loadState() { try { st = JSON.parse(N ? N.state() : '{}'); } catch (e) {} }
window.onState = () => { loadState(); renderAll(); };

/* ---------- Ticki ---------- */
const TIPS = [
  'Teile eine APK aus dem Dateimanager direkt mit mir.',
  'Bevor du installierst: Display der Uhr kurz antippen, dann schläft sie nicht ein.',
  'Den Kopplungscode brauchst du nur einmal.',
  'Der Verbindungs-Port ändert sich nach jedem Neustart der Uhr. Ich suche ihn selbst.',
  'Zifferblätter findest du nach der Installation in der Zifferblatt-Auswahl der Uhr.',
  'Unter „Apps“ siehst du alles, was du selbst auf die Uhr gebracht hast.',
  'Neue Versionen deiner Zifferblätter zeige ich dir unter „Zifferblätter“.',
  'Debugging über WLAN kostet etwas Akku. Schalte es aus, wenn du fertig bist.'
];
function renderHero(msg) {
  const t = $('#ticki');
  t.classList.remove('happy', 'sleepy', 'busy');
  if (phase !== 'idle' || inst.busy) {
    t.classList.add('busy');
    $('#sayT').textContent = phase === 'pairing' ? 'Kopple …' : inst.busy ? 'Installiere …' : 'Verbinde …';
    $('#sayS').textContent = phase === 'pairing' ? 'Gleich kennt mich deine Uhr.' : inst.busy ? (apk ? apk.label || apk.file : '') + ' · ' + inst.pc + ' %' : 'Suche ' + (st.name || 'deine Uhr') + ' im WLAN.';
    $('#mouth').setAttribute('d', 'M55 74h10');
  } else if (st.connected) {
    t.classList.add('happy');
    $('#sayT').textContent = 'Verbunden';
    $('#sayS').textContent = (st.name || 'Uhr') + (info && info.battery ? ' · Akku ' + info.battery + ' %' : '');
    $('#mouth').setAttribute('d', 'M50 72q10 9 20 0');
  } else if (!st.paired) {
    t.classList.add('sleepy');
    $('#sayT').textContent = 'Noch keine Uhr';
    $('#sayS').textContent = 'Einmal koppeln, dann geht alles per WLAN.';
    $('#mouth').setAttribute('d', 'M55 75h10');
  } else {
    $('#sayT').textContent = 'Nicht verbunden';
    $('#sayS').textContent = (st.name || 'Uhr') + (st.host ? ' · ' + st.host : '');
    $('#mouth').setAttribute('d', 'M52 74q8 3 16 0');
  }
  $('#connBtn').classList.toggle('live', !!st.connected);
  $('#connBtn').classList.toggle('off', !st.connected);
  if (msg !== undefined) $('#bubble').textContent = msg;
}
$('#ticki').addEventListener('click', () => {
  const f = $('#ticki'); f.classList.remove('poke'); void f.getBoundingClientRect(); f.classList.add('poke');
  $('#bubble').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
});
$('#connBtn').addEventListener('click', () => {
  if (st.connected) return openSheet('Verbindung', `<p>Verbunden mit <b>${esc(st.name || 'Uhr')}</b> unter ${esc(st.host)}:${st.port}.</p><div class="sheet-acts"><button class="btn" data-sa="refresh">Uhr-Infos aktualisieren</button><button class="btn" data-sa="disc">Trennen</button></div>`);
  if (!st.paired) { show('watch'); setTimeout(() => { const i = $('#pHost'); i && i.focus(); }, 200); return; }
  connect('', 0);
});

/* ---------- Verbinden & Koppeln ---------- */
let scanning = false, scanT = null, autoTried = false;
function scan(on) {
  if (!N || scanning === on) return;
  scanning = on; N.scan(on);
  clearTimeout(scanT);
  if (on) { found = {pair: [], connect: []}; scanT = setTimeout(() => { scan(false); renderConn(); }, 90000); }
}
window.onFound = (kind, name, host, port) => {
  const l = found[kind] || (found[kind] = []);
  const i = l.findIndex(x => x.host === host);
  if (i >= 0) l[i] = {name, host, port}; else l.push({name, host, port});
  if (kind === 'connect' && st.paired && !st.connected && phase !== 'pairing') {
    const same = host === st.host || (l.length === 1 && !found.connect.some(x => x.host === st.host));
    if (same && !autoTried) { autoTried = true; return connect(host, port); }
  }
  if (kind === 'pair' && !st.paired) {
    const h = $('#pHost'), p = $('#pPort');
    if (h && p && !h.value && !p.value && found.pair.length === 1) { h.value = host; p.value = port; }
  }
  renderConn();
};
function connect(host, port, quiet) {
  if (!N) return;
  phase = 'connecting'; connErr = ''; renderHero(); renderConn();
  N.connect(host || '', port || 0);
  connQuiet = !!quiet;
}
let connQuiet = false;
window.onConnect = (ok, msg, inf) => {
  phase = 'idle'; loadState();
  if (ok) {
    connErr = ''; autoTried = false; scan(false);
    setInfo(inf);
    if (!connQuiet) toast('Verbunden mit ' + (st.name || 'der Uhr'));
    if (cfg.faceUpdates) { loadCatalog(); appsLoading = false; loadApps(); }
    renderHero('');
  } else {
    connErr = msg;
    // Port hat sich vermutlich geändert → im WLAN nach der Uhr suchen
    if (!scanning) { autoTried = false; scan(true); }
    const f = found.connect.find(x => x.host === st.host && x.port !== st.port);
    if (f && !autoTried) { autoTried = true; return connect(f.host, f.port); }
    renderHero(connQuiet ? '' : msg);
  }
  renderAll();
};
function doPair() {
  const host = ($('#pHost').value || '').trim(), port = parseInt($('#pPort').value, 10), code = ($('#pCode').value || '').replace(/\D/g, '');
  if (!/^[0-9a-fA-F.:]+$/.test(host)) return pairFail('Bitte die IP-Adresse von der Uhr eintragen, z. B. 192.168.178.45.');
  if (!port) return pairFail('Bitte den Port von der Kopplungs-Anzeige eintragen.');
  if (code.length !== 6) return pairFail('Der Kopplungscode hat 6 Ziffern.');
  if (!N) return pairFail('Koppeln geht nur auf dem Handy.');
  phase = 'pairing'; pairErr = ''; renderHero(); renderConn();
  N.pair(host, port, code);
}
function pairFail(m) { pairErr = m; renderConn(); }
window.onPair = (ok, msg) => {
  if (!ok) { phase = 'idle'; pairErr = msg; renderHero(''); return renderConn(); }
  loadState(); pairErr = '';
  toast('Gekoppelt – jetzt verbinde ich');
  // Nach dem Koppeln den Verbindungs-Port suchen (steht im Hauptbildschirm von „Debugging über WLAN“)
  phase = 'connecting'; autoTried = false; scan(false); scan(true);
  const f = found.connect.find(x => x.host === st.host);
  if (f) { autoTried = true; return connect(f.host, f.port); }
  setTimeout(() => { if (phase === 'connecting' && !st.connected) { phase = 'idle'; connErr = 'Ich finde den Verbindungs-Port nicht automatisch. Trag ihn unten ein.'; renderAll(); } }, 9000);
  renderAll();
};

const STEPS = `<ol class="steps">
  <li>Auf der Uhr: <b>Einstellungen → Info zur Uhr → Software</b> und <b>7× auf „Softwareversion“</b> tippen.</li>
  <li><b>Entwickleroptionen</b> öffnen, <b>ADB-Debugging</b> und <b>Debugging über WLAN</b> einschalten. Uhr und Handy müssen im selben WLAN sein.</li>
  <li>In <b>Debugging über WLAN</b> auf <b>„Neues Gerät koppeln“</b> tippen. Die Uhr zeigt Code, IP-Adresse und Port.</li>
  <li>Hier eintragen und koppeln. Das ist nur einmal nötig.</li>
</ol>`;
function renderConn() {
  const el = $('#conn');
  if (st.connected && phase === 'idle') { el.innerHTML = ''; return; }
  if (!st.paired || phase === 'pairing') {
    const fl = found.pair.map(f => `<div class="found" data-fill="${esc(f.host)}|${f.port}"><i class="dotlive"></i><div class="l"><div class="n">Uhr bereit zum Koppeln</div><div class="p">${esc(f.host)}:${f.port}</div></div><button class="btn">Übernehmen</button></div>`).join('');
    const keep = id => { const e = $(id); return e ? esc(e.value) : ''; };
    el.innerHTML = `<div class="card"><h3>Uhr koppeln</h3>${STEPS}
      ${fl ? '<div style="margin:4px 0 8px">' + fl + '</div>' : (scanning ? '<p class="muted" style="font-size:12.5px">Suche im WLAN nach der Kopplungs-Anzeige …</p>' : '')}
      <div class="fields"><label class="w2"><small>IP-ADRESSE</small><input id="pHost" inputmode="decimal" placeholder="192.168.…" value="${keep('#pHost')}"></label><label><small>PORT</small><input id="pPort" inputmode="numeric" placeholder="37…" value="${keep('#pPort')}"></label></div>
      <div class="fields"><label><small>KOPPLUNGSCODE</small><input id="pCode" class="code" inputmode="numeric" maxlength="6" placeholder="123456" value="${keep('#pCode')}"></label></div>
      ${pairErr ? '<div class="err">' + esc(pairErr) + '</div>' : ''}
      <button class="btn solid wide" id="pairBtn" ${phase === 'pairing' ? 'disabled' : ''}>${phase === 'pairing' ? 'Kopple …' : 'Koppeln'}</button></div>`;
    if (!scanning && phase === 'idle') scan(true);
    return;
  }
  const fl = found.connect.map(f => `<div class="found" data-conn="${esc(f.host)}|${f.port}"><i class="dotlive"></i><div class="l"><div class="n">${f.host === st.host ? esc(st.name || 'Deine Uhr') : 'Gerät im WLAN'}</div><div class="p">${esc(f.host)}:${f.port}</div></div><button class="btn">Verbinden</button></div>`).join('');
  el.innerHTML = `<div class="card"><h3>${phase === 'connecting' ? 'Verbinde …' : 'Mit der Uhr verbinden'}</h3>
    <p>${esc(st.name || 'Gespeicherte Uhr')} · ${esc(st.host)}${st.port ? ':' + st.port : ''}. Auf der Uhr muss <b>Debugging über WLAN</b> an sein.</p>
    ${fl ? '<div style="margin:4px 0 8px">' + fl + '</div>' : (scanning ? '<p class="muted" style="font-size:12.5px">Suche die Uhr im WLAN …</p>' : '')}
    ${connErr ? '<div class="err">' + esc(connErr) + '</div>' : ''}
    <button class="btn solid wide" id="connGo" ${phase === 'connecting' ? 'disabled' : ''}>${phase === 'connecting' ? 'Verbinde …' : 'Verbinden'}</button>
    ${connErr ? `<p style="margin:14px 0 4px;font-size:12.5px" class="muted">Oder IP und Port aus dem Hauptbildschirm von „Debugging über WLAN“:</p>
      <div class="fields"><label class="w2"><small>IP-ADRESSE</small><input id="cHost" inputmode="decimal" value="${esc(st.host)}"></label><label><small>PORT</small><input id="cPort" inputmode="numeric" placeholder="4…"></label></div>
      <div class="row-btns"><button class="btn" id="connManual">Damit verbinden</button><button class="btn" id="rePair">Neu koppeln</button></div>` : ''}
  </div>`;
}
$('#conn').addEventListener('click', e => {
  const fill = e.target.closest('[data-fill]');
  if (fill) { const [h, p] = fill.dataset.fill.split('|'); $('#pHost').value = h; $('#pPort').value = p; $('#pCode').focus(); return; }
  const c = e.target.closest('[data-conn]');
  if (c) { const [h, p] = c.dataset.conn.split('|'); return connect(h, +p); }
  if (e.target.id === 'pairBtn') return doPair();
  if (e.target.id === 'connGo') { autoTried = false; return connect('', 0); }
  if (e.target.id === 'connManual') return connect(($('#cHost').value || '').trim(), parseInt($('#cPort').value, 10) || 0);
  if (e.target.id === 'rePair') { N && N.forget(); st.paired = false; connErr = ''; found = {pair: [], connect: []}; scan(false); renderAll(); }
});
$('#conn').addEventListener('input', e => { if (e.target.id === 'pCode' && e.target.value.replace(/\D/g, '').length === 6 && $('#pHost').value && $('#pPort').value) doPair(); });

/* ---------- Uhr-Infos ---------- */
function setInfo(inf) {
  if (!inf) return;
  info = inf; infoAt = Date.now(); LS.set('info', info); LS.set('infoAt', infoAt);
}
window.onInfo = (inf, err) => {
  if (inf) { setInfo(inf); loadState(); }
  else if (err) { toast(err); loadState(); }
  renderAll();
};
function renderInfo() {
  $('#infoSec').hidden = !info || !st.paired;
  if (!info) return;
  const wo = wearOs(info.sdk);
  const used = info.total ? Math.round((info.total - info.free) / info.total * 100) : 0;
  $('#infoWhen').textContent = st.connected ? 'live' : 'Stand ' + dshort(infoAt);
  $('#infoStats').innerHTML = `<div>${info.battery || '–'}<small>% Akku</small></div><div>${wo || info.release || '–'}<small>${wo ? 'Wear OS' : 'Android'}</small></div><div>${info.free ? fmtB(info.free).replace(' ', '<small style="display:inline;font-size:13px"> </small>') : '–'}<small>frei</small></div>`;
  $('#infoKv').innerHTML = `<div><span>Modell</span><span>${esc(info.nice || info.model)}${info.nice && info.nice !== info.model ? ' · ' + esc(info.model) : ''}</span></div>
    <div><span>System</span><span>Android ${esc(info.release)} · API ${esc(info.sdk)}</span></div>
    ${info.total ? `<div style="display:block"><span style="display:flex;justify-content:space-between"><span class="muted">Speicher</span><span>${fmtB(info.total - info.free)} von ${fmtB(info.total)}</span></span><div class="mem"><i style="width:${used}%"></i></div></div>` : ''}
    <div><span>Adresse</span><span>${esc(st.host)}${st.port ? ':' + st.port : ''}</span></div>`;
  $('#shotBtn').disabled = !st.connected;
}
$('#infoBtn').addEventListener('click', () => { if (!N) return; toast('Frage die Uhr …'); N.info(); });
$('#shotBtn').addEventListener('click', () => { if (!N) return; toast('Screenshot wird geholt …'); N.screenshot(); });
window.onShot = (b64, err) => {
  if (!b64) return toast(err || 'Screenshot fehlgeschlagen');
  openSheet('Screenshot der Uhr', `<img class="shot" src="data:image/png;base64,${b64}" alt="Screenshot"><div class="sheet-acts"><button class="btn solid" data-sa="saveShot">In Galerie speichern</button><button class="btn" data-sa="reShot">Neu aufnehmen</button></div>`);
};

/* ---------- APK installieren ---------- */
const ICON_FACE = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/><path d="M12 8.5V12l2.4 1.6"/><path d="M9 5l.6-2.5h4.8L15 5M9 19l.6 2.5h4.8L15 19"/></svg>';
const ICON_APP = '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="3.5"/><path d="M10 12h4M12 10v4"/></svg>';
window.onApk = a => {
  apk = a; inst = {busy: false, pc: 0, msg: '', ok: null, raw: ''};
  const auto = autoInstallPkg && a.pkg === autoInstallPkg; autoInstallPkg = ''; catBusy = ''; renderFaces();
  if (auto && st.connected) { show('watch'); renderHero(); return startInstall(); }
  show('watch'); renderInst(); renderHero(a.ok ? (a.label || a.file) + ' ist bereit.' : '');
  setTimeout(() => { const s = $('#instSec'); s && s.scrollIntoView({behavior: 'smooth', block: 'start'}); }, 150);
};
window.onApkError = m => { catBusy = ''; autoInstallPkg = ''; renderFaces(); toast('APK konnte nicht geladen werden: ' + m); };
function renderInst() {
  const el = $('#inst');
  $('#instHint').textContent = apk ? '' : 'APK oder Zifferblatt';
  if (!apk) {
    el.innerHTML = `<div class="drop" id="pick"><svg viewBox="0 0 48 48"><path d="M24 30V10M16 18l8-8 8 8"/><path d="M10 30v6a4 4 0 0 0 4 4h20a4 4 0 0 0 4-4v-6"/></svg><b>APK auswählen</b><small>Oder in einer anderen App auf „Teilen“ tippen<br>und UhrWerk wählen.</small></div>`;
    return;
  }
  const tags = [];
  if (!apk.ok) tags.push('<span class="tag w">Nicht lesbar</span>');
  else if (apk.face) tags.push('<span class="tag g">Zifferblatt</span>');
  else if (apk.wear) tags.push('<span class="tag g">Uhr-App</span>');
  else tags.push('<span class="tag w">Handy-App?</span>');
  tags.push('<span class="tag">' + fmtB(apk.size) + '</span>');
  if (apk.min) tags.push('<span class="tag">ab Android ' + ({30: '11', 31: '12', 32: '12L', 33: '13', 34: '14', 35: '15', 36: '16', 37: '17'}[apk.min] || 'API ' + apk.min) + '</span>');
  let status = '';
  if (inst.busy) status = inst.pc < 100 ? 'Übertrage … ' + inst.pc + ' %' : 'Die Uhr installiert …';
  else if (inst.ok === true) status = '<span class="okmsg">✓ ' + esc(inst.msg) + '</span>';
  else if (inst.ok === false) status = '<span class="err">' + esc(inst.msg) + '</span>';
  else if (!apk.wear && apk.ok) status = 'Diese APK sagt nicht, dass sie für Uhren gebaut ist. Sie lässt sich oft trotzdem installieren, läuft aber nicht immer gut.';
  const canGo = st.connected && !inst.busy;
  el.innerHTML = `<div class="apk"><div class="t"><div class="ic">${apk.face ? ICON_FACE : ICON_APP}</div><div style="min-width:0"><div class="n">${esc(apk.label || apk.file)}${apk.ver ? '<sup>' + esc(apk.ver) + '</sup>' : ''}</div><div class="p">${esc(apk.pkg || apk.file)}</div></div></div>
    <div>${tags.join('')}</div>
    <div class="bar" ${inst.busy ? '' : 'hidden'}><i style="width:${inst.pc}%"></i></div>
    <div class="st">${status}</div>
    ${inst.fix ? `<button class="btn solid wide" id="fixGo">${esc(inst.fix.label)}</button>` : `<button class="btn solid wide" id="instGo" ${canGo ? '' : 'disabled'}>${inst.busy ? 'Installiere …' : st.connected ? (inst.ok ? 'Nochmal installieren' : 'Auf die Uhr installieren') : 'Erst mit der Uhr verbinden'}</button>`}
    <div class="row-btns"><button class="btn" id="pick2">Andere APK</button>${apk && !inst.busy ? '<button class="btn" id="apkClear">Entfernen</button>' : ''}</div></div>`;
}
$('#inst').addEventListener('click', e => {
  if (e.target.closest('#pick') || e.target.id === 'pick2') { if (!N) return toast('Geht nur auf dem Handy'); return N.pickApk(); }
  if (e.target.id === 'apkClear') { apk = null; N && N.clearApk(); return renderInst(); }
  if (e.target.id === 'instGo') return startInstall();
  if (e.target.id === 'fixGo') { const f = inst.fix; inst.fix = null; return f.run(); }
});
function startInstall() {
  if (!N || !apk) return;
  inst = {busy: true, pc: 0, msg: '', ok: null, raw: ''};
  renderInst(); renderHero();
  N.install();
}
window.onInstProg = pc => {
  inst.pc = pc;
  const b = $('#inst .bar i'); if (b) b.style.width = pc + '%';
  const s = $('#inst .st'); if (s) s.textContent = pc < 100 ? 'Übertrage … ' + pc + ' %' : 'Die Uhr installiert …';
  $('#sayS').textContent = (apk ? apk.label || apk.file : '') + ' · ' + pc + ' %';
};
const ERRS = [
  [/UPDATE_INCOMPATIBLE|signatures do not match/i, 'Auf der Uhr ist schon eine Version mit anderer Signatur.', 'reinstall'],
  [/VERSION_DOWNGRADE/i, 'Auf der Uhr ist schon eine neuere Version installiert.', 'reinstall'],
  [/OLDER_SDK/i, 'Die Uhr hat eine zu alte Wear-OS-Version für diese APK.'],
  [/INSUFFICIENT_STORAGE/i, 'Auf der Uhr ist nicht genug Speicher frei.'],
  [/NO_CERTIFICATES|INVALID_APK|PARSE_FAILED/i, 'Die APK ist beschädigt oder nicht signiert.'],
  [/NO_MATCHING_ABIS/i, 'Diese APK ist nicht für den Prozessor der Uhr gebaut.'],
  [/MISSING_SHARED_LIBRARY|MISSING_FEATURE/i, 'Der Uhr fehlt eine Funktion, die diese APK braucht.'],
  [/USER_RESTRICTED|ABORTED/i, 'Die Installation wurde auf der Uhr abgelehnt.'],
  [/DUPLICATE_PERMISSION/i, 'Eine andere App auf der Uhr nutzt dieselbe Berechtigung.']
];
window.onInstDone = (ok, out) => {
  inst.busy = false; inst.ok = ok; inst.raw = out; inst.fix = null;
  const label = apk ? (apk.label || apk.file) : 'App';
  if (ok) {
    inst.msg = apk && apk.face ? 'Installiert. Auf der Uhr lange aufs Zifferblatt drücken und bis „' + label + '“ wischen.' : 'Installiert. Du findest ' + label + ' jetzt in der App-Liste der Uhr.';
    if (apk && apk.pkg) { mine[apk.pkg] = {l: label, v: apk.ver, face: !!apk.face, t: Date.now()}; LS.set('mine', mine); }
    renderHero('Erledigt! ' + label + ' ist auf der Uhr.');
  } else {
    const m = ERRS.find(x => x[0].test(out));
    inst.msg = m ? m[1] : 'Installation fehlgeschlagen: ' + out;
    if (m && m[2] === 'reinstall' && apk && apk.pkg) inst.fix = {label: 'Alte Version deinstallieren und neu installieren', run: () => { reinstallPending = true; inst = {busy: true, pc: 0, msg: '', ok: null}; renderInst(); N.uninstall(apk.pkg); }};
    renderHero('');
  }
  hist.unshift({t: Date.now(), l: label, v: apk ? apk.ver : '', ok, m: ok ? '' : inst.msg});
  hist = hist.slice(0, 30); LS.set('hist', hist);
  renderInst(); renderHist();
  if (ok && st.connected) setTimeout(() => { appsLoading = false; loadApps(); }, 600);
};
let reinstallPending = false;
window.onUninst = (pkg, ok, out) => {
  if (reinstallPending) {
    reinstallPending = false;
    if (!ok) { inst = {busy: false, ok: false, msg: 'Deinstallieren hat nicht geklappt: ' + out}; return renderInst(); }
    return startInstall();
  }
  if (ok) {
    toast('Deinstalliert');
    watchApps = (watchApps || []).filter(a => a.p !== pkg);
    if (mine[pkg]) { delete mine[pkg]; LS.set('mine', mine); }
    if (isGone(pkg)) toast('Dauerhaft gelöscht');
    $('#sheet').hidden = true; renderApps(); renderFaces();
  } else toast('Deinstallieren fehlgeschlagen: ' + out);
};
function renderHist() {
  $('#histSec').hidden = !hist.length;
  $('#histCount').textContent = hist.length ? hist.length + (hist.length === 1 ? ' Installation' : ' Installationen') : '';
  $('#hist').innerHTML = hist.slice(0, 8).map(h => `<div class="hi"><div class="t">${dshort(h.t)}</div><div class="a">${esc(h.l)}${h.v ? ' <span class="muted">' + esc(h.v) + '</span>' : ''}</div><div class="s ${h.ok ? 'ok' : 'no'}">${h.ok ? '✓' : '✕'}</div></div>`).join('');
}


/* ---------- Zifferblatt-Katalog & Updates (1.2) ---------- */
const CAT_BASE = 'https://raw.githubusercontent.com/catcar727/UhrWerk/main/faces/';
let catalog = LS.get('catalog', null), catBusy = '', autoInstallPkg = '', faceNotified = '';
/* 1.4: „Neu“-Markierung & dauerhaft gelöschte Zifferblätter */
let faceSeen = LS.get('faceSeen', null), faceGone = LS.get('faceGone', []), goneArmed = '';
const isGone = p => faceGone.includes(p);
const visibleCat = () => (catalog || []).filter(f => !isGone(f.pkg));
function markSeen() {
  if (!watchApps || !catalog) return;
  const on = catalog.filter(f => watchVc(f.pkg) >= 0).map(f => f.pkg);
  if (faceSeen == null) faceSeen = [];
  let ch = false; on.forEach(p => { if (!faceSeen.includes(p)) { faceSeen.push(p); ch = true; } });
  if (ch || LS.get('faceSeen', null) == null) LS.set('faceSeen', faceSeen);
}
const isNewFace = f => faceSeen != null && !faceSeen.includes(f.pkg) && watchVc(f.pkg) < 0;
function goneFace(pkg) {
  if (!faceGone.includes(pkg)) faceGone.push(pkg); LS.set('faceGone', faceGone);
  goneArmed = '';
  const on = watchVc(pkg) >= 0;
  if (on && N && st.connected) { N.uninstall(pkg); toast('Wird von der Uhr gelöscht …'); }
  else toast(on ? 'Aus dem Katalog gelöscht – auf der Uhr beim nächsten Verbinden entfernen' : 'Dauerhaft gelöscht');
  renderFaces(); if (view === 'set') renderSettings();
}
function restoreFace(pkg) { faceGone = faceGone.filter(p => p !== pkg); LS.set('faceGone', faceGone); renderFaces(); renderSettings(); toast('Wieder im Katalog'); }
async function loadCatalog() {
  if (!cfg.faceUpdates) return;
  try {
    const r = await (await fetch(CAT_BASE + 'faces.json?t=' + Date.now())).json();
    if (r && r.faces) { catalog = r.faces; LS.set('catalog', catalog); }
  } catch (e) {}
  renderFaces();
}
const watchVc = p => { const a = (watchApps || []).find(x => x.p === p); return a ? (+a.v || 0) : -1; };
function faceUpdates() { return visibleCat().filter(f => { const v = watchVc(f.pkg); return v >= 0 && v < f.vc; }); }
function renderFaces() {
  const sec = $('#facesSec');
  if (!cfg.faceUpdates || !catalog || !catalog.length || !st.paired) { sec.hidden = true; return; }
  sec.hidden = false;
  const known = !!watchApps;
  const ups = known ? faceUpdates() : [];
  $('#facesHint').textContent = !st.connected ? 'nicht verbunden' : !known ? 'prüfe …' : ups.length ? ups.length + (ups.length === 1 ? ' Update' : ' Updates') : 'alles aktuell';
  if (known) markSeen();
  const list = visibleCat();
  const neu = known ? list.filter(isNewFace).length : 0;
  if (known && st.connected && neu && !ups.length) $('#facesHint').textContent = neu + ' neu';
  const order = known ? list.slice().sort((a, b) => isNewFace(b) - isNewFace(a)) : list;
  $('#faces').innerHTML = order.map(f => {
    const v = known ? watchVc(f.pkg) : null;
    let right = '', sub = esc(f.desc || '');
    if (catBusy === f.pkg) right = '<span class="ok">lädt …</span>';
    else if (v === null || !st.connected) right = '';
    else if (v < 0) right = `<button class="btn" data-face="${esc(f.pkg)}">Installieren</button>`;
    else if (v < f.vc) { right = `<button class="btn solid" data-face="${esc(f.pkg)}">Update</button>`; sub = '<i>Neu: ' + esc(f.ver) + '</i>' + (f.notes ? ' · ' + esc(f.notes) : ''); }
    else { right = '<span class="ok">✓ aktuell</span>'; sub = '<b>Auf der Uhr</b> · ' + sub; }
    const nb = known && isNewFace(f) ? '<span class="newb">NEU</span>' : '';
    const del = goneArmed === f.pkg
      ? `<button class="btn danger solid" data-gone="${esc(f.pkg)}">Löschen?</button>`
      : `<button class="del" data-gonea="${esc(f.pkg)}" aria-label="Dauerhaft löschen"><svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg></button>`;
    const th = f.img ? `<img class="fthumb" src="${CAT_BASE + f.img}" loading="lazy" alt="">` : '';
    return `<div class="face" data-fd="${esc(f.pkg)}">${th}<div class="l"><div class="n">${esc(f.name)}<sup>${esc(f.ver)}</sup>${nb}</div><div class="p">${sub}</div></div>${goneArmed === f.pkg ? '' : right}${del}</div>`;
  }).join('');
  if (known && ups.length && st.connected) {
    const key = ups.map(f => f.pkg + f.vc).join();
    if (faceNotified !== key) { faceNotified = key; renderHero(ups.length === 1 ? ups[0].name + ' ' + ups[0].ver + ' ist da – unten bei Zifferblätter.' : ups.length + ' Zifferblatt-Updates warten unten auf dich.'); }
  }
}
$('#faces').addEventListener('click', e => {
  const ga = e.target.closest('[data-gonea]'); if (ga) { goneArmed = goneArmed === ga.dataset.gonea ? '' : ga.dataset.gonea; renderFaces(); if (goneArmed) toast('Nochmal tippen: von der Uhr löschen und nie mehr anzeigen'); return; }
  const g = e.target.closest('[data-gone]'); if (g) return goneFace(g.dataset.gone);
  if (goneArmed) { goneArmed = ''; renderFaces(); }
  const b = e.target.closest('[data-face]');
  if (!b) { const r = e.target.closest('[data-fd]'); if (r) openFaceSheet(r.dataset.fd); return; }
  if (!N) return;
  const f = (catalog || []).find(x => x.pkg === b.dataset.face); if (!f) return;
  if (!st.connected) return toast('Erst mit der Uhr verbinden');
  catBusy = f.pkg; autoInstallPkg = f.pkg; renderFaces();
  N.fetchApk(CAT_BASE + encodeURIComponent(f.file), f.file);
});

/* 1.5: Vorschau im Katalog */
function openFaceSheet(pkg) {
  const f = (catalog || []).find(x => x.pkg === pkg); if (!f) return;
  sheetPkg = pkg; uninstArmed = false;
  const v = watchApps ? watchVc(pkg) : null;
  let act = '';
  if (st.connected && v !== null) act = v < 0 ? '<button class="btn solid" data-sa="finst">Auf die Uhr installieren</button>' : v < f.vc ? '<button class="btn solid" data-sa="finst">Update auf ' + esc(f.ver) + '</button>' : '';
  const state = v === null || !st.connected ? '' : v < 0 ? (isNewFace(f) ? 'Neu – noch nie auf der Uhr' : 'Nicht auf der Uhr') : v < f.vc ? 'Update verfügbar' : 'Auf der Uhr, aktuell';
  openSheet(f.name, `${f.img ? `<img class="fbig" src="${CAT_BASE + f.img}" alt="">` : ''}<p style="text-align:center;margin:6px 0 2px">${esc(f.desc || '')}</p>
    <div class="kv"><div><span>Version</span><span>${esc(f.ver)}</span></div>${state ? `<div><span>Status</span><span>${state}</span></div>` : ''}${f.notes ? `<div><span>Neu</span><span>${esc(f.notes)}</span></div>` : ''}</div>
    <div class="sheet-acts">${act}<button class="btn danger" data-sa="gone">Dauerhaft löschen</button></div>`);
}

/* ---------- Apps auf der Uhr ---------- */
let watchApps = null, appsErr = '', appsLoading = false, filter = 'all', query = '';
/* Vorschaubilder (1.3): Name + Bild je App, zwischengespeichert pro Versionscode */
const thumbs = LS.get('thumbs', {});
let thumbQueue = [], thumbBusy = '';
const isFace = a => (thumbs[a.p] && thumbs[a.p].face) || (mine[a.p] && mine[a.p].face) || (catalog || []).some(f => f.pkg === a.p);
function queueThumbs() {
  if (!N || !st.connected || !watchApps) return;
  thumbQueue = watchApps.filter(a => !thumbs[a.p] || thumbs[a.p].vc !== a.v).map(a => a);
  nextThumb();
}
function nextThumb() {
  if (thumbBusy || !thumbQueue.length || !st.connected) return;
  const a = thumbQueue.shift(); thumbBusy = a.p;
  N.thumb(a.p, String(a.v || '0'));
}
window.onThumb = (p, o) => {
  const a = (watchApps || []).find(x => x.p === p);
  thumbs[p] = Object.assign({vc: a ? a.v : ''}, o || {failed: true});
  LS.set('thumbs', thumbs);
  if (a) { a.n = pretty(p); watchApps.sort((x, y) => x.n.localeCompare(y.n, 'de')); }
  thumbBusy = '';
  if (view === 'apps') renderApps();
  nextThumb();
};
function thumbHtml(a, big) {
  const t = thumbs[a.p], round = isFace(a) ? ' round' : '';
  const cls = 'th' + round + (big ? ' big' : '');
  if (t && t.img) return `<div class="${cls}"><img src="${esc(t.img)}" alt=""></div>`;
  const busy = thumbBusy === a.p || (!t && st.connected);
  return `<div class="${cls} empty${busy ? ' busy' : ''}"><svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="3.5"/></svg></div>`;
}
const GENERIC = ['app', 'android', 'watch', 'wear', 'mobile', 'watchface', 'face', 'free', 'pro', 'release', 'main'];
function pretty(p) {
  if (thumbs[p] && thumbs[p].label) return thumbs[p].label;
  if (mine[p]) return mine[p].l;
  const parts = p.split('.').filter(x => x && !/^(com|de|org|net|io|app)$/.test(x));
  let s = parts.length ? parts[parts.length - 1] : p;
  for (let i = parts.length - 1; i >= 0; i--) if (!GENERIC.includes(parts[i].toLowerCase())) { s = parts[i]; break; }
  return s.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());
}
function loadApps() {
  if (!N || appsLoading) return;
  if (!st.connected) { renderApps(); return; }
  appsLoading = true; appsErr = ''; renderApps(); N.apps();
}
window.onApps = (list, err) => {
  appsLoading = false;
  if (list) { watchApps = list.map(a => Object.assign(a, {n: pretty(a.p)})).sort((x, y) => x.n.localeCompare(y.n, 'de')); }
  else appsErr = err || 'Liste konnte nicht geladen werden';
  loadState(); renderApps(); renderFaces(); queueThumbs();
  const left = list && N && st.connected ? faceGone.find(p => watchVc(p) >= 0) : null;
  if (left) N.uninstall(left);
};
function renderApps() {
  const el = $('#list');
  if (!st.connected && !watchApps) {
    el.innerHTML = `<div class="empty">${st.paired ? 'Verbinde dich mit der Uhr, dann siehst du hier ihre Apps.' : 'Koppel zuerst deine Uhr.'}<br><br><button class="btn" id="appsConn">${st.paired ? 'Verbinden' : 'Zur Kopplung'}</button></div>`;
    return;
  }
  if (appsLoading && !watchApps) { el.innerHTML = '<div class="empty">Lade die Apps der Uhr …</div>'; return; }
  if (appsErr && !watchApps) { el.innerHTML = '<div class="empty">' + esc(appsErr) + '<br><br><button class="btn" id="appsReload">Nochmal</button></div>'; return; }
  const q = query.toLowerCase();
  const rows = (watchApps || []).filter(a => {
    if (filter === 'launch' && !a.l) return false;
    if (filter === 'faces' && (a.l || !isFace(a) && thumbs[a.p] && !thumbs[a.p].failed)) return false;
    if (filter === 'mine' && !mine[a.p]) return false;
    if (q && !a.n.toLowerCase().includes(q) && !a.p.toLowerCase().includes(q)) return false;
    return true;
  });
  const head = `<div class="muted" style="font-size:12px;margin:12px 0 4px">${(watchApps || []).length} eigene Apps auf der Uhr${appsLoading ? ' · aktualisiere …' : ''}</div>`;
  if (!rows.length) { el.innerHTML = head + '<div class="empty">' + (filter === 'mine' ? 'Noch nichts über UhrWerk installiert.' : 'Keine App gefunden.') + '</div>'; return; }
  el.innerHTML = head + rows.map(a => `<div class="app" data-p="${esc(a.p)}">${thumbHtml(a)}<div class="l"><div class="n">${esc(a.n)}${mine[a.p] ? '<i class="mk"></i>' : ''}</div><div class="p">${esc(a.p)}${a.v ? ' · ' + esc(a.v) : ''}</div></div><button class="more" aria-label="Mehr"><svg viewBox="0 0 24 24"><circle cx="6" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18" cy="12" r="1.6"/></svg></button></div>`).join('');
}
$('#list').addEventListener('click', e => {
  if (e.target.id === 'appsConn') { if (st.paired) connect('', 0); show('watch'); return; }
  if (e.target.id === 'appsReload') return loadApps();
  const row = e.target.closest('.app'); if (!row) return;
  openAppSheet(row.dataset.p);
});
let sheetPkg = '', uninstArmed = false;
function openAppSheet(p) {
  const a = (watchApps || []).find(x => x.p === p); if (!a) return;
  sheetPkg = p; uninstArmed = false;
  const m = mine[p];
  openSheet(a.n, `${thumbHtml(a, true)}<p class="muted" style="font-size:12.5px;word-break:break-all;margin-top:0;text-align:center">${esc(p)}</p>
    <div class="kv" id="appKv"><div><span>Versionscode</span><span>${esc(a.v || '–')}</span></div>${m ? `<div><span>Über UhrWerk</span><span>${dshort(m.t)}${m.v ? ' · ' + esc(m.v) : ''}</span></div>` : ''}<div><span>Typ</span><span>${a.l ? 'App mit Symbol' : isFace(a) ? 'Zifferblatt' : 'Dienst ohne Symbol'}</span></div></div>
    <div class="sheet-acts">${a.l ? '<button class="btn" data-sa="launch">Auf der Uhr öffnen</button>' : ''}<button class="btn danger" data-sa="uninst">Deinstallieren</button>${(catalog || []).some(f => f.pkg === p) ? '<button class="btn danger" data-sa="gone">Dauerhaft löschen</button>' : ''}</div>`);
  N && N.appDetail(p);
}
window.onAppDetail = (p, out) => {
  if (p !== sheetPkg || $('#sheet').hidden || !out) return;
  const g = k => { const m = out.match(new RegExp(k + '=([^\\s]+(?: [^\\s=]+)?)')); return m ? m[1] : ''; };
  const vn = g('versionName'), fi = g('firstInstallTime'), lu = g('lastUpdateTime');
  const kv = $('#appKv'); if (!kv) return;
  let h = '';
  if (vn) h += `<div><span>Version</span><span>${esc(vn)}</span></div>`;
  if (fi) h += `<div><span>Installiert</span><span>${esc(fi)}</span></div>`;
  if (lu && lu !== fi) h += `<div><span>Aktualisiert</span><span>${esc(lu)}</span></div>`;
  kv.insertAdjacentHTML('afterbegin', h);
};
$('#search').addEventListener('input', e => { query = e.target.value.trim(); renderApps(); });
$('#filters').addEventListener('click', e => {
  const c = e.target.closest('[data-f]'); if (!c) return;
  filter = c.dataset.f; $$('#filters .chip').forEach(x => x.classList.toggle('on', x === c)); renderApps();
});

/* ---------- Sheet-Aktionen ---------- */
function openSheet(t, html) { $('#sheetTitle').textContent = t; $('#sheetBody').innerHTML = html; $('#sheet').hidden = false; }
$('#sheetClose').addEventListener('click', () => $('#sheet').hidden = true);
$('#sheet').addEventListener('click', e => {
  if (e.target.id === 'sheet') return $('#sheet').hidden = true;
  const b = e.target.closest('[data-sa]'); if (!b || !N) return;
  switch (b.dataset.sa) {
    case 'refresh': $('#sheet').hidden = true; return N.info();
    case 'disc': $('#sheet').hidden = true; return N.disconnect();
    case 'saveShot': return toast(N.saveShot() ? 'In Bilder/UhrWerk gespeichert' : 'Speichern fehlgeschlagen');
    case 'reShot': toast('Screenshot wird geholt …'); return N.screenshot();
    case 'launch': return N.launch(sheetPkg);
    case 'uninst':
      if (!uninstArmed) { uninstArmed = true; b.textContent = 'Wirklich deinstallieren?'; b.classList.add('solid'); return; }
      b.textContent = 'Deinstalliere …'; b.disabled = true; return N.uninstall(sheetPkg);
    case 'finst': {
      const f = (catalog || []).find(x => x.pkg === sheetPkg); if (!f) return;
      if (!st.connected) return toast('Erst mit der Uhr verbinden');
      $('#sheet').hidden = true; catBusy = f.pkg; autoInstallPkg = f.pkg; renderFaces();
      return N.fetchApk(CAT_BASE + encodeURIComponent(f.file), f.file);
    }
    case 'gone':
      if (!uninstArmed) { uninstArmed = true; b.textContent = 'Wirklich? Kommt nie wieder'; b.classList.add('solid'); return; }
      $('#sheet').hidden = true; return goneFace(sheetPkg);
    case 'forget': $('#sheet').hidden = true; N.forget(); info = null; LS.set('info', null); found = {pair: [], connect: []}; return toast('Uhr vergessen');
  }
});

/* ---------- Navigation ---------- */
let view = 'watch';
function show(v) {
  if (v === 'fb') return openFeedback();
  view = v;
  $$('.view').forEach(x => x.classList.toggle('active', x.id === 'v-' + v));
  $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  if (v === 'set') renderSettings();
  if (v === 'apps') { renderApps(); if (st.connected && (!watchApps || !appsLoading)) loadApps(); }
}
$('#nav').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) show(b.dataset.v); });
function renderAll() { renderHero(); renderConn(); renderInst(); renderFaces(); renderInfo(); renderHist(); if (view === 'apps') renderApps(); if (view === 'set') renderSettings(); }

/* ---------- Einstellungen ---------- */
function sw(id, on) { return `<label class="sw"><input type="checkbox" data-set="${id}" ${on ? 'checked' : ''}><span></span></label>`; }
function row(l, s, right) { return `<div class="set"><div class="l">${l}${s ? '<small>' + s + '</small>' : ''}</div>${right}</div>`; }
function renderSettings() {
  const ov = N ? N.canOverlay() : false;
  let h = '<div class="sec-t">Uhr</div>';
  if (st.paired) {
    h += row(esc(st.name || 'Gespeicherte Uhr'), esc(st.host) + (st.port ? ':' + st.port : '') + ' · ' + (st.connected ? 'verbunden' : 'nicht verbunden'), st.connected ? '<button class="btn" data-act="disc">Trennen</button>' : '<button class="btn" data-act="conn">Verbinden</button>');
    h += row('Beim Öffnen automatisch verbinden', 'Sucht die Uhr im WLAN, auch wenn sich der Port geändert hat', sw('autoConnect', cfg.autoConnect));
    h += row('Uhr vergessen', 'Danach neu koppeln. Auf der Uhr unter „Debugging über WLAN“ kannst du das Handy ebenfalls entfernen.', '<button class="btn" data-act="forget">Vergessen</button>');
  } else {
    h += row('Noch keine Uhr gekoppelt', 'Die Kopplung startest du im Bereich „Uhr“', '<button class="btn" data-act="toWatch">Koppeln</button>');
  }
  h += row('Anleitung: Uhr vorbereiten', 'Entwickleroptionen und Debugging über WLAN einschalten', '<button class="btn" data-act="howto">Ansehen</button>');
  h += '<div class="sec-t">Zifferblätter</div>';
  h += row('Zifferblatt-Updates suchen', 'Vergleicht beim Verbinden die Zifferblätter auf der Uhr mit dem Katalog auf GitHub', sw('faceUpdates', cfg.faceUpdates));
  if (faceGone.length) {
    h += row('Gelöschte Zifferblätter', faceGone.length + ' dauerhaft ausgeblendet – erscheinen nicht mehr im Katalog und bekommen keine Updates', '');
    h += faceGone.map(p => { const f = (catalog || []).find(x => x.pkg === p); return row(esc(f ? f.name : p), '', `<button class="btn" data-restore="${esc(p)}">Zurückholen</button>`); }).join('');
  }
  h += '<div class="sec-t">Installationen</div>';
  h += row('Verlauf leeren', hist.length + ' Einträge – nur auf diesem Handy', '<button class="btn" data-act="clearHist">Leeren</button>');
  h += '<div class="sec-t">Updates</div>';
  h += '<div class="set"><div class="l">UhrWerk kommt in den Play Store<small>Schick Chris deine Google-Adresse, damit du später weiter Updates bekommst</small></div><button class="btn" data-mv="open">Ansehen</button></div>';
  h += row('Bei jedem Öffnen nach Updates suchen', 'Sieht bei GitHub nach (' + UPD_REPO + ')', sw('autoUpdate', cfg.autoUpdate));
  h += row('Jetzt nach Updates suchen', LS.get('updLast', ''), '<button class="btn" data-act="updCheck">Suchen</button>');
  h += row('Nach dem Update automatisch starten', ov ? 'Ist eingerichtet' : 'Braucht einmalig „Über anderen Apps einblenden“. Ohne: Meldung zum Öffnen.', ov ? '<span class="muted" style="font-size:13px">✓</span>' : '<button class="btn" data-act="relaunch">Einrichten</button>');
  h += '<div class="sec-t">Info &amp; Hilfe</div>';
  h += row('Neuigkeiten', 'Was neu ist in UhrWerk', '<button class="btn" data-act="news">Ansehen</button>');
  h += row('Einführung', 'Was UhrWerk alles kann', '<button class="btn" data-act="intro">Ansehen</button>');
  h += row('Feedback', 'Lob, Fehler oder Wünsche teilen', '<button class="btn" data-act="fb">Senden</button>');
  h += row('Datenschutz', 'Kein Konto, kein Tracking, alles bleibt in deinem WLAN', '<button class="btn" data-act="priv">Lesen</button>');
  h += `<div class="foot">UhrWerk ${VER}<br>${N ? esc(N.deviceInfo()) : ''}</div>`;
  $('#settings').innerHTML = h;
}
$('#settings').addEventListener('change', e => {
  const k = e.target.dataset.set; if (!k) return;
  cfg[k] = e.target.checked; saveCfg(); renderSettings();
  if (k === 'faceUpdates') { if (cfg.faceUpdates) { loadCatalog(); if (st.connected) loadApps(); } renderFaces(); }
});
$('#settings').addEventListener('click', e => {
  const r = e.target.closest('[data-restore]'); if (r) return restoreFace(r.dataset.restore);
  const b = e.target.closest('[data-act]'); if (!b) return;
  switch (b.dataset.act) {
    case 'disc': return N && N.disconnect();
    case 'conn': show('watch'); return connect('', 0);
    case 'forget': return openSheet('Uhr vergessen?', '<p>UhrWerk löscht die gespeicherte Uhr. Zum Weitermachen musst du danach neu koppeln.</p><div class="sheet-acts"><button class="btn danger" data-sa="forget">Ja, vergessen</button></div>');
    case 'toWatch': return show('watch');
    case 'howto': return openSheet('Uhr vorbereiten', STEPS + '<p style="font-size:13px">Danach zeigt „Debugging über WLAN“ oben IP-Adresse und Port. Wenn du fertig bist, kannst du Debugging über WLAN wieder ausschalten – das spart Akku.</p>');
    case 'clearHist': hist = []; LS.set('hist', hist); renderHist(); renderSettings(); return toast('Verlauf geleert');
    case 'updCheck': return checkUpdate(true);
    case 'relaunch': return N && N.allowOverlay();
    case 'news': return openNews(NEWS.slice(0, 6), 'Neuigkeiten');
    case 'intro': return openNews(INTRO, 'Einführung');
    case 'fb': return openFeedback();
    case 'priv': return openSheet('Datenschutz', PRIVACY);
  }
});
const PRIVACY = '<div class="ds"><h4>Kurz gesagt</h4><ul><li>Kein Konto, keine Werbung, kein Tracking.</li><li>Handy und Uhr sprechen direkt miteinander in deinem WLAN – verschlüsselt über die offizielle ADB-Kopplung.</li><li>Der Kopplungsschlüssel, der Verlauf und die Einstellungen bleiben auf dem Handy.</li></ul><h4>Was ins Internet geht</h4><ul><li>Update-Prüfung: eine Abfrage bei GitHub (' + UPD_REPO + ').</li><li>Feedback nur, wenn du es selbst über das Teilen-Menü verschickst.</li><li>Umzug zu Google Play: Deine E-Mail-Adresse geht nur an Chris, wenn du sie selbst abschickst. Er trägt sie bei Google Play als Tester ein.</li></ul><h4>Berechtigungen</h4><ul><li>WLAN/Netzwerk: um die Uhr zu finden und zu verbinden.</li><li>Unbekannte Apps installieren: nur für Updates von UhrWerk selbst.</li><li>Über anderen Apps einblenden (optional): Neustart nach Updates.</li></ul></div>';

/* ---------- Einführung & Neuigkeiten (Vollbild beim Öffnen) ---------- */
const ART = {
  ring: '<svg viewBox="0 0 120 120"><path class="m" d="M50 23l2-11h16l2 11M50 97l2 11h16l2-11"/><path d="M96 38.4A42 42 0 1 1 81.6 24" stroke-width="1.6"/><circle class="m wave" cx="89.7" cy="30.3" r="9"/><circle class="fa pulse" cx="89.7" cy="30.3" r="3.4"/></svg>',
  dev: '<svg viewBox="0 0 200 200"><circle cx="100" cy="100" r="56"/><path class="m" d="M82 40l4-18h28l4 18M82 160l4 18h28l4-18"/><path class="m" d="M74 84h52M74 100h40M74 116h46"/><rect x="118" y="108" width="24" height="14" rx="7" class="a"/><circle class="fa" cx="135" cy="115" r="4.5"/><g class="float"><path class="a" d="M150 58q8-8 16 0M146 50q12-12 24 0"/></g></svg>',
  pair: '<svg viewBox="0 0 200 200"><rect x="22" y="44" width="62" height="112" rx="12"/><circle cx="148" cy="100" r="34"/><path class="m" d="M136 62l3-12h18l3 12M136 138l3 12h18l3-12"/><g class="float"><path class="a" d="M92 100h22" stroke-dasharray="4 5" stroke-width="1.8"/></g><path class="m" d="M36 96h34M36 110h22"/><text x="130" y="105" class="ft" style="font:300 13px Manrope">123 456</text></svg>',
  apk: '<svg viewBox="0 0 200 200"><rect x="26" y="40" width="60" height="120" rx="12"/><circle cx="148" cy="100" r="32"/><path class="m" d="M137 64l3-11h16l3 11M137 136l3 11h16l3-11"/><g class="float"><path class="a" d="M96 100h28M114 90l10 10-10 10" stroke-width="1.8"/></g><rect x="42" y="78" width="28" height="28" rx="8" class="a"/><path class="m" d="M42 124h28"/></svg>',
  share: '<svg viewBox="0 0 200 200"><rect x="60" y="28" width="80" height="144" rx="14"/><circle cx="84" cy="138" r="7" class="m"/><circle cx="116" cy="122" r="7" class="m"/><circle cx="116" cy="154" r="7" class="m"/><path class="m" d="M90 135l20-10M90 141l20 10"/><g class="float"><rect x="74" y="54" width="52" height="40" rx="10" class="a"/><path class="a" d="M88 74h24"/></g></svg>',
  apps: '<svg viewBox="0 0 200 200"><path class="m" d="M40 60h90M40 100h90M40 140h90"/><circle cx="160" cy="60" r="4" class="fm"/><circle cx="160" cy="100" r="4" class="fa pulse"/><circle cx="160" cy="140" r="4" class="fm"/><g class="float"><path d="M40 170h40" class="m"/></g></svg>',
  shot: '<svg viewBox="0 0 200 200"><circle cx="100" cy="100" r="56"/><path class="m" d="M82 40l4-18h28l4 18M82 160l4 18h28l4-18"/><path class="a" d="M64 76V64h12M136 76V64h-12M64 124v12h12M136 124v12h-12" stroke-width="1.8"/><text x="72" y="108" class="ft" style="font:200 26px Manrope">10:08</text></svg>',
  ticki: '<svg viewBox="0 0 120 120"><g class="float"><path class="m" d="M50 22l2-10h16l2 10M50 98l2 10h16l2-10"/><path d="M96 38.4A42 42 0 1 1 81.6 24" stroke-width="2.2"/><circle class="fa pulse" cx="89.7" cy="30.3" r="4.5"/><path d="M41 58q6-8 12 0M67 58q6-8 12 0" stroke-width="1.8"/><path d="M50 72q10 9 20 0" stroke-width="1.8"/></g></svg>',
  feedback: '<svg viewBox="0 0 200 200"><path d="M46 52h108a14 14 0 0 1 14 14v52a14 14 0 0 1-14 14H96l-30 24v-24H46a14 14 0 0 1-14-14V66a14 14 0 0 1 14-14z"/><path class="m" d="M60 80h80M60 98h52"/><circle class="fa pulse" cx="150" cy="58" r="6"/></svg>'
};
const INTRO = [
  {art: 'ring', t: 'Willkommen bei UhrWerk', p: 'UhrWerk bringt APKs und Zifferblätter vom Handy direkt auf deine Galaxy Watch – ohne PC, ohne Kabel, nur über dein WLAN.'},
  {art: 'dev', t: 'Uhr vorbereiten', p: 'Auf der Uhr einmal die Entwickleroptionen freischalten und „Debugging über WLAN“ einschalten. Die Anleitung steht direkt in der App.'},
  {art: 'pair', t: 'Einmal koppeln', p: 'Die Uhr zeigt einen 6-stelligen Code. Eintippen, fertig. Danach verbindet sich UhrWerk von selbst und findet die Uhr auch, wenn sich der Port ändert.'},
  {art: 'apk', t: 'Installieren', p: 'APK auswählen, auf „Auf die Uhr installieren“ tippen und zusehen. UhrWerk erkennt Zifferblätter und sagt dir, wo du sie auf der Uhr findest.'},
  {art: 'share', t: 'Direkt aus jeder App', p: 'Im Dateimanager, in Telegram oder im Browser eine APK „Teilen“ und UhrWerk wählen – sie liegt sofort bereit.'},
  {art: 'apps', t: 'Apps auf der Uhr', p: 'Unter „Apps“ siehst du alle selbst installierten Apps und Zifferblätter der Uhr. Öffnen oder deinstallieren mit einem Tipp.'},
  {art: 'shot', t: 'Infos & Screenshots', p: 'Akku, Wear-OS-Version und freien Speicher siehst du auf einen Blick. Screenshots der Uhr landen auf Wunsch in deiner Galerie.'},
  {art: 'ticki', t: 'Das ist Ticki', p: 'Ticki zeigt dir, wie es um die Verbindung steht: fröhlich, wenn die Uhr verbunden ist, verschlafen, solange noch keine gekoppelt ist. Tipp ihn an für einen Hinweis.'},
  {art: 'feedback', t: 'Feedback & Updates', p: 'Unten in der Leiste: Feedback mit Vorauswahl und Einstellungen. Neue Versionen findet UhrWerk bei jedem Öffnen selbst.'}
];
const NEWS = [
  {v: '1.5', art: 'apps', t: 'Zifferblätter vorab ansehen', p: 'Im Katalog siehst du jetzt zu jedem Zifferblatt ein Vorschaubild. Tippe auf einen Eintrag, dann öffnet sich die große Vorschau mit Beschreibung, Installieren und Löschen.'},
  {v: '1.4', art: 'apps', t: 'Neue Zifferblätter auf einen Blick', p: 'Zifferblätter, die noch nie auf deiner Uhr waren, tragen im Katalog ein „NEU“ und stehen ganz oben.'},
  {v: '1.4', art: 'apps', t: 'Dauerhaft löschen', p: 'Tippe im Katalog auf den Papierkorb und bestätige: Das Zifferblatt wird von der Uhr gelöscht und taucht nie wieder auf – auch nicht als Update. Zurückholen kannst du es unter Einstellungen.'},
  {v: '1.3', art: 'apps', t: 'Vorschaubilder', p: 'Unter „Apps“ siehst du jetzt zu jeder App auf der Uhr ihr Symbol – bei Zifferblättern das echte Vorschaubild – und den richtigen Namen. So findest du schnell, was du deinstallieren möchtest. Neu ist auch der Filter „Zifferblätter“.'},
  {v: '1.2', art: 'apps', t: 'Zifferblätter immer aktuell', p: 'Beim Verbinden vergleicht UhrWerk deine Zifferblätter mit dem Katalog auf GitHub. Neue Versionen installierst du mit einem Tipp auf „Update“ – fehlende Zifferblätter direkt mit „Installieren“.'},
  {v: '1.1', art: 'apk', t: 'Rückmeldung nach der Installation', p: 'Nach dem Installieren meldet UhrWerk jetzt zuverlässig „Installiert“ und bleibt nicht mehr hängen. Auch Uhr-Infos, App-Liste und Screenshots haben ein Zeitlimit.'},
  {v: '1.0', art: 'ring', t: 'UhrWerk ist da', p: 'APKs und Zifferblätter per WLAN auf die Galaxy Watch bringen – mit Kopplungscode, ganz ohne PC.'},
  {v: '1.0', art: 'share', t: 'Teilen genügt', p: 'APKs aus jeder App mit UhrWerk teilen und direkt auf die Uhr installieren.'},
  {v: '1.0', art: 'apps', t: 'Apps verwalten', p: 'Apps und Zifferblätter auf der Uhr ansehen, öffnen und deinstallieren.'},
  {v: '1.0', art: 'shot', t: 'Uhr im Blick', p: 'Akku, Speicher, Wear-OS-Version und Screenshots direkt am Handy.'}
];
const vNum = v => String(v || '0').split('.').reduce((a, x, i) => a + (+x || 0) / Math.pow(100, i), 0);
let newsIdx = 0, newsList = [];
function maybeShowNews() {
  const seen = LS.get('newsSeen', null);
  LS.set('newsSeen', VER);
  if (!seen) return openNews(INTRO, 'Willkommen · Version ' + VER);
  if (seen === VER) return;
  const list = NEWS.filter(n => vNum(n.v) > vNum(seen) && vNum(n.v) <= vNum(VER));
  if (list.length) openNews(list, 'Neu seit Version ' + seen);
}
function openNews(list, kicker) {
  newsList = list; newsIdx = 0;
  $('#newsKicker').textContent = kicker || 'Neuigkeiten';
  $('#newsTrack').innerHTML = list.map(n => `<div class="slide"><div class="art">${ART[n.art] || ''}</div><div class="tag">${n.v ? 'Version ' + n.v : 'UhrWerk'}</div><h3>${n.t}</h3><p>${n.p}</p></div>`).join('');
  $('#newsDots').innerHTML = list.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('');
  $('#news').hidden = false; $('#newsTrack').scrollLeft = 0; newsMark(0);
}
function newsMark(i) {
  newsIdx = i;
  $$('#newsDots i').forEach((d, k) => d.classList.toggle('on', k === i));
  $$('#newsTrack .slide').forEach((d, k) => d.classList.toggle('vis', k === i));
  $('#newsNext').textContent = i === newsList.length - 1 ? 'Los geht’s' : 'Weiter';
}
function closeNews() { $('#news').hidden = true; }
$('#newsTrack').addEventListener('scroll', e => { const t = e.target, i = Math.round(t.scrollLeft / t.clientWidth); if (i !== newsIdx) newsMark(i); });
$('#newsNext').addEventListener('click', () => {
  if (newsIdx >= newsList.length - 1) return closeNews();
  const t = $('#newsTrack'); t.scrollTo({left: (newsIdx + 1) * t.clientWidth, behavior: 'smooth'}); newsMark(newsIdx + 1);
});
$('#newsClose').addEventListener('click', closeNews);

/* ---------- Feedback ---------- */
const FB = {
  type: ['Lob', 'Fehler', 'Idee / Wunsch', 'Frage'],
  area: ['Koppeln', 'Verbinden', 'Installieren', 'Zifferblatt-Updates', 'Teilen', 'Apps auf der Uhr', 'Uhr-Infos', 'Screenshot', 'Ticki', 'Updates', 'Design', 'Sonstiges'],
  quick: ['Kopplung klappt nicht', 'Uhr wird nicht gefunden', 'Verbindung bricht ab', 'Installation schlägt fehl', 'Zifferblatt taucht nicht auf', 'App-Liste bleibt leer', 'Screenshot fehlt', 'Update klappt nicht', 'Gefällt mir sehr']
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
const watchInfo = () => info ? (info.nice || info.model) + ' · Android ' + info.release + ' (API ' + info.sdk + ')' : 'keine Uhr-Infos';
function openFeedback() { fbRender(); $('#fbDevInfo').textContent = 'UhrWerk ' + VER + ' · ' + devInfo() + ' · Uhr: ' + watchInfo(); $('#fb').hidden = false; }
function closeFeedback() { $('#fb').hidden = true; }
function fbCompose() {
  const L = ['UhrWerk ' + VER + ' – Feedback', '', 'Art: ' + fbSel.type];
  if (fbSel.area.size) L.push('Bereich: ' + [...fbSel.area].join(', '));
  if (fbSel.rate) L.push('Bewertung: ' + '●'.repeat(fbSel.rate) + '○'.repeat(5 - fbSel.rate) + ' (' + fbSel.rate + '/5)');
  if (fbSel.quick.size) L.push('', ...[...fbSel.quick].map(q => '• ' + q));
  const txt = $('#fbText').value.trim(); if (txt) L.push('', txt);
  if ($('#fbDev').checked) {
    const last = hist[0];
    L.push('', '—', 'App: UhrWerk ' + VER, 'Handy: ' + devInfo(), 'Uhr: ' + watchInfo(),
      'Status: ' + (st.connected ? 'verbunden' : st.paired ? 'gekoppelt, nicht verbunden' : 'nicht gekoppelt') + (connErr ? ' · ' + connErr : ''));
    if (last && !last.ok) L.push('Letzte Installation: ' + last.l + ' – ' + last.m + (inst.raw ? ' (' + inst.raw.slice(0, 160) + ')' : ''));
  }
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
  if (N) N.share('UhrWerk ' + VER + ' – Feedback', text);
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
    if (!tag || !asset || vNum(tag) <= vNum(VER)) { if (manual) toast('UhrWerk ist aktuell'); return; }
    if (!manual && sessionSkip === tag) return;
    updInfo = {tag, url: asset.browser_download_url, size: asset.size, notes: r.body || '', date: r.published_at};
    openUpd();
  } catch (e) { if (manual) toast('Update-Suche fehlgeschlagen'); }
}
function openUpd() {
  const u = updInfo; if (!u) return;
  $('#updTitle').textContent = 'Update auf ' + u.tag + ' verfügbar';
  $('#updSub').textContent = 'Installiert: ' + VER + (u.size ? ' · ' + (u.size / 1048576).toFixed(2).replace('.', ',') + ' MB' : '') + (u.date ? ' · ' + new Date(u.date).toLocaleDateString('de-DE') : '');
  $('#updNotes').textContent = u.notes.replace(/[#*`]/g, '').trim() || 'Neue Version von UhrWerk.';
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
    $('#updState').textContent = 'Erlaube UhrWerk einmalig „Unbekannte Apps installieren“. Danach geht es automatisch weiter.';
    return N.allowInstall();
  }
  $('#updGo').disabled = true; $('#updGo').textContent = 'Lade herunter …';
  $('#updBar').hidden = false; $('#updFill').style.width = '0';
  N.installUpdate(updInfo.url);
});
window.onUpdProgress = pc => {
  if (pc > 100) { $('#updFill').style.width = '100%'; $('#updGo').textContent = 'Installation läuft …'; $('#updState').textContent = 'Android fragt gleich nach der Bestätigung. Danach startet UhrWerk neu.'; return; }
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
  for (const id of ['#upd', '#fb', '#sheet', '#news']) if (!$(id).hidden) { if (id === '#upd') closeUpd(); else $(id).hidden = true; return true; }
  if (view !== 'watch') { show('watch'); return true; }
  return false;
};
window.onResume = () => {
  sessionSkip = '';
  loadState(); renderAll();
  if (st.paired && !st.connected && cfg.autoConnect && phase === 'idle') { autoTried = false; connect('', 0, true); }
  setTimeout(() => { if (!resumePendingUpdate()) checkUpdate(false); }, 800);
};

/* ---------- Start ---------- */
loadState();
try { const a = N ? N.apk() : ''; if (a) apk = JSON.parse(a); } catch (e) {}
renderAll(); renderHero('');
setTimeout(loadCatalog, 1500);
if (st.paired && !st.connected && cfg.autoConnect) setTimeout(() => connect('', 0, true), 400);
(() => {
  const sp = $('#splash'); if (!sp) return;
  const hide = () => { sp.classList.add('out'); setTimeout(() => { sp.remove(); maybeShowNews(); }, 300); };
  setTimeout(hide, 1150);
  sp.addEventListener('click', hide, {once: true});
})();
setTimeout(() => { if (!resumePendingUpdate()) checkUpdate(false); }, 2600);
setTimeout(() => { try { const v = N ? N.updatedTo() : ''; if (v) toast('UhrWerk ' + v + ' ist installiert'); } catch (e) {} }, 2300);
