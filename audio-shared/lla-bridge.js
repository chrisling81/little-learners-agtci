/* Little Learners LLA bridge: routes a game's Web Speech calls through the shared natural voice (window.LLA),
   plays the game's own FluidSynth music under the voice, and adds a "Natural voice" toggle next to the device-voice picker.
   Web Speech stays as the fallback for any sentence that has no pre-rendered clip (truly dynamic text).
   Usage (in <head>, after llaudio.js): LLB.init({game:"mr", packs:["mr-voice"], music:{map:{menu:"mr-menu",play:"mr-race"}, auto:"menu"},
     settings:{key:"mr-v1", path:"settings", on:"music", vol:"vol"}, phon:{"sss":"s"} }) */
(function () {
  var W = window; if (!W.LLA || W.LLB) return;
  var L = W.LLA, KEY = "lla-natural-voice", cfg = { music: {}, settings: null, phon: null };
  var natOn = true; try { natOn = localStorage.getItem(KEY) !== "0"; } catch (e) { /* */ }
  L.setVoice(natOn);
  var LOG = { routed: 0, native: 0, clipped: 0, mixed: 0, texts: [] };
  /* ---------- speech ---------- */
  var ss = null; try { ss = W.speechSynthesis || null; } catch (e) { ss = null; }
  var oSpeak = ss && ss.speak ? ss.speak.bind(ss) : null, oCancel = ss && ss.cancel ? ss.cancel.bind(ss) : null;
  var q = [], busy = false, gen = 0, natBusy = false;
  var gS = null; try { gS = ss ? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ss), "speaking") : null; } catch (e) { gS = null; }
  function fire(u, type) { try { var e; try { e = new SpeechSynthesisEvent(type, { utterance: u }); } catch (x) { e = new Event(type); } u.dispatchEvent(e); } catch (x) { /* */ } }
  function prep(t) {
    t = String(t || "");
    if (cfg.phon) { var p = cfg.phon; t = t.replace(/[A-Za-z]+/g, function (w) { var k = w.toLowerCase(); return p[k] && L.hasPh(p[k]) ? "\u27e6" + p[k] + "\u27e7" : w; }); }
    if (cfg.prep) try { t = cfg.prep(t); } catch (e) { /* */ }
    return t;
  }
  function anyClip(t) { var s = L.segs(t); for (var i = 0; i < s.length; i++) { if (s[i].ph ? L.hasPh(s[i].ph) : L.has(s[i].t)) return true; } return false; }
  function clone(u, text) { var v = new SpeechSynthesisUtterance(text); try { if (u.voice) v.voice = u.voice; v.lang = u.lang || "en-GB"; v.rate = u.rate || 1; v.pitch = u.pitch || 1; v.volume = u.volume == null ? 1 : u.volume; } catch (e) { /* */ } return v; }
  function speakNative(v, done) {
    if (!oSpeak) { done(); return; }
    var fin = false, f = function () { if (fin) return; fin = true; natBusy = false; L.duck(false); done(); };
    v.addEventListener("end", f); v.addEventListener("error", f);
    natBusy = true; L.duck(true); LOG.native++;
    try { oSpeak(v); } catch (e) { f(); }
    setTimeout(function () { if (!fin && ss && !ss.speaking && !ss.pending) f(); }, 15000 + String(v.text).length * 120);
  }
  var t0 = Date.now();
  function primaryReady() { var p = (cfg.packs || [])[0]; return !p || L.log.packs.indexOf(p) >= 0 || Date.now() - t0 > 6000; }
  var waitT = 0;
  function next() {
    if (busy) return; if (!q.length) return;
    if (natOn && !primaryReady()) { if (!waitT) waitT = setTimeout(function () { waitT = 0; next(); }, 150); return; }
    var u = q.shift(); if (!u) return;
    busy = true; var my = gen, t = prep(u.text);
    LOG.texts.push(String(u.text).slice(0, 80)); if (LOG.texts.length > 40) LOG.texts.shift();
    var done = function () { if (my !== gen) return; busy = false; fire(u, "end"); next(); };
    if (natOn && anyClip(t)) {
      LOG.routed++; if (L.has(t)) LOG.clipped++; else LOG.mixed++;
      fire(u, "start");
      L.say(t, { onEnd: done, phFallback: function (id) { return id; }, fallback: function (part, cb) { if (my !== gen) return; speakNative(clone(u, part), function () { if (my === gen) cb(); }); } });
    } else {
      // whole utterance goes to the device voice: let its own events reach the game
      var fin = false;
      var f = function () { if (fin) return; fin = true; natBusy = false; L.duck(false); if (my !== gen) return; busy = false; next(); };
      u.addEventListener("end", f); u.addEventListener("error", f);
      natBusy = true; L.duck(true); LOG.native++;
      if (!oSpeak) { fire(u, "end"); return; }
      try { oSpeak(u); } catch (e) { f(); }
      setTimeout(function () { if (!fin && ss && !(gS && gS.get && gS.get.call(ss))) f(); }, 15000 + String(u.text).length * 120);
    }
  }
  if (ss && oSpeak) {
    try {
      ss.speak = function (u) { if (!u) return; q.push(u); next(); };
      ss.cancel = function () { gen++; q = []; busy = false; if (waitT) { clearTimeout(waitT); waitT = 0; } natBusy = false; try { L.stop(); } catch (e) { /* */ } try { oCancel(); } catch (e) { /* */ } };
      var desc = function (orig) { return { configurable: true, get: function () { return busy || L.speaking() || natBusy || !!(orig && orig()); } }; };
      var proto = Object.getPrototypeOf(ss), gP = Object.getOwnPropertyDescriptor(proto, "pending");
      Object.defineProperty(ss, "speaking", desc(gS && gS.get ? function () { return gS.get.call(ss); } : null));
      Object.defineProperty(ss, "pending", { configurable: true, get: function () { return q.length > 0 || !!(gP && gP.get && gP.get.call(ss)); } });
    } catch (e) { /* */ }
  }
  /* ---------- music ---------- */
  var musicWant = "", musicOn = true, musicVol = 0.75;
  function track(name) { var m = cfg.music.map || {}; return m[name] || m["*"] || ""; }
  function music(name) {
    musicWant = name || ""; var t = track(musicWant);
    if (!t || !musicOn) { if (!t) L.music.stop(); return !!t; }
    L.music.play(t); return true;
  }
  function settings(s) {
    if (!s) return;
    if (s.musicOn != null) musicOn = !!s.musicOn; if (s.musicVol != null) musicVol = +s.musicVol;
    L.setMusic(musicOn, musicVol);
    if (musicOn && musicWant && !L.music.playing()) music(musicWant);
    if (s.sfxOn != null) L.setSfx(!!s.sfxOn, s.sfxVol == null ? 0.8 : +s.sfxVol);
  }
  function get(o, path) { if (!path) return o; var p = path.split("."); for (var i = 0; i < p.length && o; i++) o = o[p[i]]; return o; }
  function readSettings() {
    var S = cfg.settings; if (!S) return;
    try { var raw = localStorage.getItem(S.key); var o = raw ? JSON.parse(raw) : {}; o = get(o, S.path) || {};
      var on = o[S.on]; if (S.also && o[S.also] === false) on = false; var vol = S.vol ? o[S.vol] : null;
      settings({ musicOn: on == null ? true : !!on, musicVol: vol == null ? (S.defVol == null ? 0.75 : S.defVol) : +vol * (S.volK || 1) });
    } catch (e) { /* */ }
  }
  /* ---------- Natural voice toggle (next to the device-voice picker in the grown-ups / settings panel) ---------- */
  function setNat(on) { natOn = !!on; L.setVoice(natOn); try { localStorage.setItem(KEY, natOn ? "1" : "0"); } catch (e) { /* */ } }
  function mkToggle() {
    var lab = document.createElement("label"); lab.setAttribute("data-testid", "natural-voice"); lab.className = "llb-nat";
    lab.style.cssText = "display:flex;align-items:center;gap:8px;margin:6px 0;font:inherit;font-weight:700;cursor:pointer;min-height:44px";
    var cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = natOn; cb.style.cssText = "width:24px;height:24px;flex:0 0 auto";
    cb.addEventListener("change", function () { setNat(cb.checked); });
    var sp = document.createElement("span"); sp.textContent = "Natural voice (recommended)";
    lab.appendChild(cb); lab.appendChild(sp); return lab;
  }
  function isVoiceSelect(el) {
    if (!el || el.tagName !== "SELECT") return false;
    var id = ((el.getAttribute("data-testid") || "") + " " + (el.id || "") + " " + (el.name || "") + " " + (el.getAttribute("aria-label") || "")).toLowerCase();
    if (/voice/.test(id)) return true;
    var o = el.options; for (var i = 0; i < o.length && i < 40; i++) { if (/google|daniel|serena|samantha|microsoft|voice|libby|kate|martha|arthur/i.test(o[i].text)) return true; }
    return false;
  }
  function scan() {
    var sels = document.querySelectorAll("select");
    var hasHost = !!(cfg.toggleHost && document.querySelector(cfg.toggleHost));
    for (var i = 0; i < sels.length && !hasHost; i++) {
      var s = sels[i]; if (!isVoiceSelect(s)) continue;
      var host = s.parentElement, before = s; if (host && host.tagName === "LABEL") { before = host; host = host.parentElement; } try { for (var up = 0; up < 3 && host && host.parentElement; up++) { var cs = getComputedStyle(host); if (cs.display.indexOf("flex") >= 0 && cs.flexDirection.indexOf("row") === 0) { before = host; host = host.parentElement; } else break; } } catch (e) { /* */ } if (!host || host.querySelector(".llb-nat") || (host.parentElement && host.parentElement.querySelector(".llb-nat"))) continue;
      var t = mkToggle(); host.insertBefore(t, before);
      var note = document.createElement("div"); note.className = "llb-note"; note.textContent = "Device voice (used when the natural voice is off or a line has no recording):"; note.style.cssText = "font-size:0.85em;opacity:.8;margin:2px 0";
      host.insertBefore(note, before);
    }
    if (cfg.toggleHost) { var hs = document.querySelectorAll(cfg.toggleHost); for (var j = 0; j < hs.length; j++) { var pe = hs[j].parentElement || hs[j]; if (!pe.querySelector(".llb-nat")) hs[j].appendChild(mkToggle()); } }
  }
  var scanT = 0; function schedule() { if (scanT) return; scanT = setTimeout(function () { scanT = 0; scan(); }, 120); }
  function startObs() { try { new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true }); } catch (e) { /* */ } scan(); }
  W.LLB = {
    init: function (o) {
      for (var k in o) cfg[k] = o[k];
      var mm = {}, map = cfg.music.map || {}; for (var n in map) mm[map[n]] = map[n];
      L.init({ base: "./", shared: "../audio-shared/", musicBase: "./", musicMap: mm, packs: (cfg.phon ? ["phonemes-libby"] : []).concat(cfg.packs || []) });
      (cfg.sharedPacks || []).forEach(function (p, i) { setTimeout(function () { L.loadPack(p, "../audio-shared/" + p + ".js"); }, 1200 + i * 800); });
      readSettings();
      if (cfg.music.auto) music(cfg.music.auto);
      if (cfg.settings) { setInterval(readSettings, 1000); W.addEventListener("storage", readSettings); }
      if (document.body) startObs(); else document.addEventListener("DOMContentLoaded", startObs);
      return W.LLB;
    },
    music: music, settings: settings, setNatural: setNat, natural: function () { return natOn; }, log: LOG, scan: scan
  };
})();
