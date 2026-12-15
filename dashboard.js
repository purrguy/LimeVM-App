// LimeVM dashboard — login, server-side obfuscation, history, pricing.
'use strict';

var API_BASE = '';
var SESSION_KEY = 'limevm_session';
var MAX_CHARS = 300000;

function api(method, path, body, token) {
  var headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  return fetch(API_BASE + path, {
    method: method,
    headers: headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(function (r) {
    return r.text().then(function (t) {
      var data = {};
      try { data = t ? JSON.parse(t) : {}; } catch (e) { data = { _raw: t }; }
      if (r.status < 200 || r.status >= 300) {
        var err = new Error(data.error || ('http-' + r.status));
        err.code = data.error || ('http-' + r.status);
        err.detail = data.detail || '';
        throw err;
      }
      return data;
    });
  }, function () { var e = new Error('offline'); e.code = 'offline'; throw e; });
}

function loadSession() {
  try {
    var s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (s && s.token && s.username) return s;
  } catch (e) {}
  return null;
}
function saveSession(s) {
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); } catch (e) {}
}
function clearSession() {
  try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
}

var FRIENDLY = {
  taken: 'That username is taken.',
  'bad-credentials': 'Wrong username or password.',
  'bad-username': 'Usernames: 3-20 chars, letters/numbers/_/-.',
  'bad-password': 'Password must be 6+ characters.',
  'rate-limited': 'Slow down — try again in a minute.',
  offline: 'Server unreachable. Check your connection.',
  'daily-used': '2/2 used — dashboard quota resets tomorrow.',
  'too-big': 'Over 300,000 chars — trim it or split the script.',
  unauthorized: 'Session expired — log in again.',
  'obf-error': 'The engine rejected that script.',
  crash: 'The engine crashed on that input — try simplifying it.',
  'bad-plan-code': 'That does not look like a plan code (format: ABCD-1234).',
  'unknown-code': 'That plan code was not found.',
  'code-used': 'That plan code has already been used.',
  'code-expired': 'That plan code has expired.',
  'bad-version': 'That engine version is not available.',
  'unknown-history': 'That history entry could not be found.',
  'missing-password': 'Enter your account password.',
  'wrong-password': 'Wrong account password.',
  'turnstile-failed': 'Bot verification failed or expired — complete the checkbox again.',
};

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function fmtTime(ts) {
  var d = new Date(ts * 1000);
  return d.toLocaleString();
}

window.addEventListener('load', function () {
  var session = loadSession();
  var loginView = document.getElementById('dash-login');
  var appView = document.getElementById('dash-app');
  var mode = 'login';

  function showLogin() {
    loginView.hidden = false;
    appView.hidden = true;
  }
  function showApp() {
    loginView.hidden = true;
    appView.hidden = false;
    sessionValid = true;
    renderAcct();
    loadHistory();
    showDTab('info');
  }

  // ---------- login ----------
  var loginTitle = document.getElementById('login-title');
  var loginUser = document.getElementById('login-user');
  var loginPass = document.getElementById('login-pass');
  var loginErr = document.getElementById('login-err');
  var loginGo = document.getElementById('login-go');
  var loginSwap = document.getElementById('login-swap');
  function setMode(m) {
    mode = m;
    loginTitle.textContent = m === 'login' ? 'Log in' : 'Register';
    loginGo.textContent = m === 'login' ? 'Log in' : 'Create account';
    loginSwap.textContent = m === 'login' ? 'Need an account? Register' : 'Have an account? Log in';
    loginErr.textContent = '';
  }
  loginSwap.addEventListener('click', function () { setMode(mode === 'login' ? 'register' : 'login'); });
  loginPass.addEventListener('keydown', function (e) { if (e.key === 'Enter') loginGo.click(); });
  loginGo.addEventListener('click', function () {
    var u = loginUser.value.trim(), p = loginPass.value;
    if (!u || !p) { loginErr.textContent = 'Enter a username and password.'; return; }
    loginErr.textContent = 'working…';
    loginGo.disabled = true;
    var path = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
    api('POST', path, { username: u, password: p }).then(function (r) {
      session = { token: r.token, username: r.username, tier: r.tier || 'free' };
      saveSession(session);
      loginPass.value = '';
      sessionValid = true;
      showApp();
      checkSession(function () {});
    }, function (e) {
      loginErr.textContent = FRIENDLY[e.code] || ('Failed: ' + e.code);
    }).then(function () { loginGo.disabled = false; });
  });

  // ---------- session gate: nothing renders without a live session ----
  var sessionValid = false;
  function lockSession() {
    session = null;
    sessionValid = false;
    clearSession();
    try { lastOutput = ''; } catch (e) {}
    ['hist-list', 'info-recent', 'key-list'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.textContent = '';
    });
    try { histRuns = []; histDetails = {}; histLoading = 0; } catch (e) {}
    var hn = document.getElementById('hist-note');
    if (hn) hn.textContent = '';
    try {
      var oo = document.getElementById('ob-out');
      if (oo) oo.textContent = '-- obfuscated script appears here.';
      var op = document.getElementById('ob-out-pane');
      if (op) op.classList.remove('has-output');
      ['ob-dl', 'ob-up', 'ob-copy-out'].forEach(function (id) {
        var b = document.getElementById(id);
        if (b) b.disabled = true;
      });
      var om = document.getElementById('ob-meta');
      if (om) om.textContent = 'waiting for input';
      var ol = document.getElementById('ob-link');
      if (ol) ol.hidden = true;
      var olft = document.getElementById('ob-left');
      if (olft) olft.textContent = '';
    } catch (e) {}
    var freshWrap = document.getElementById('key-fresh-wrap');
    if (freshWrap) freshWrap.hidden = true;
    var fresh = document.getElementById('key-fresh');
    if (fresh) fresh.textContent = '';
    var km = document.getElementById('key-modal');
    if (km) km.hidden = true;
    lastApiKey = '';
    var rm = document.getElementById('redeem-msg');
    if (rm) { rm.textContent = ''; rm.style.color = ''; }
    var rc = document.getElementById('redeem-code');
    if (rc) rc.value = '';
    showLogin();
    setMode('login');
  }
  function checkSession(then) {
    if (!session) { lockSession(); return; }
    api('GET', '/api/auth/me', undefined, session.token).then(function (me) {
      session.username = me.username;
      session.tier = me.tier;
      session.tier_expires = me.tier_expires || 0;
      sessionValid = true;
      saveSession(session);
      renderAcct();
      then(true);
    }, function () { lockSession(); });
  }

  // ---------- header account + plan card ----------
  var PLAN_NAMES = { free: 'Free', week: 'Week pass', month: 'Month pass',
                     year: 'Year pass', basic: 'Basic', pro: 'Pro',
                     lifetime: 'Lifetime' };
  function renderPlan() {
    var el = document.getElementById('dash-plan');
    var note = document.getElementById('dash-plan-note');
    if (!el) return;
    var tier = (session && session.tier) || 'free';
    el.textContent = PLAN_NAMES[tier] || tier;
    var exp = Number((session && session.tier_expires) || 0);
    if (note) {
      note.textContent = tier === 'lifetime'
        ? 'unlimited · never expires'
        : (exp ? 'expires ' + new Date(exp * 1000).toLocaleDateString()
               : (tier === 'free' ? 'upgrade from $4.99' : 'no expiry set'));
    }
  }
  var acctArea = document.getElementById('dash-acct');
  function renderAcct() {
    renderPlan();
    acctArea.innerHTML = '';
    var who = document.createElement('span');
    who.className = 'who';
    who.id = 'info-who-name';
    who.textContent = '@' + session.username + (session.tier && session.tier !== 'free' ? ' · ' + session.tier : '');
    var out = document.createElement('button');
    out.type = 'button';
    out.className = 'btn small ghost';
    out.textContent = 'Log out';
      out.addEventListener('click', function () {
        if (session) api('POST', '/api/auth/logout', {}, session.token).catch(function () {});
        lockSession();
      });
    acctArea.appendChild(who);
    acctArea.appendChild(out);
  }
  document.getElementById('dash-logout').addEventListener('click', function () {
    if (session) api('POST', '/api/auth/logout', {}, session.token).catch(function () {});
    lockSession();
  });

  // ---------- left tabs ----------
  var tabBtns = Array.prototype.slice.call(document.querySelectorAll('#dash-tabs [data-dtab]'));
  var panels = Array.prototype.slice.call(document.querySelectorAll('.dpanel[data-dpanel]'));
  var TAB_TITLES = { info: 'Overview', obfuscate: 'Obfuscator',
                     history: 'History', api: 'API keys', pricing: 'Plans' };
  function showDTabNow(name) {
    tabBtns.forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-dtab') === name); });
    panels.forEach(function (p) { p.hidden = p.getAttribute('data-dpanel') !== name; });
    var title = document.getElementById('dash-title');
    if (title) title.textContent = TAB_TITLES[name] || 'Dashboard';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function showDTab(name) {
    // data tabs always revalidate: a stale/expired token locks instantly,
    // never renders.
    if (!session) { lockSession(); return; }
    if (!sessionValid && (name === 'obfuscate' || name === 'history' || name === 'api')) {
      checkSession(function () { showDTabNow(name); });
      return;
    }
    showDTabNow(name);
  }
  tabBtns.forEach(function (b) {
    b.addEventListener('click', function () { showDTab(b.getAttribute('data-dtab')); });
  });
  Array.prototype.slice.call(document.querySelectorAll('[data-jump]'))
    .forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        showDTab(a.getAttribute('data-jump'));
      });
    });

  // ---------- history (info recent + history tab) ----------
  var histRuns = [], histDetails = {}, histLoading = 0;
  function histRow(h) {
    return '<div class="hrow"><span>' + esc(fmtTime(h.created)) + '</span>' +
      '<span>' + h.in_chars + ' → ' + h.out_chars + ' chars</span>' +
      '<span>seed ' + h.seed + '</span>' +
      '<span>' + esc(h.tier || 'free') + '</span></div>';
  }
  function histButton(h) {
    var canOpen = !!h.has_source;
    return '<button type="button" class="hist-row" data-hist="' + h.id + '"' +
      (canOpen ? '' : ' disabled title="This older run has no stored source."') + '>' +
      '<span class="hist-row-top"><b>' + esc(fmtTime(h.created)) + '</b>' +
      '<span class="hist-badges"><span class="hist-badge">' + esc(h.preset || 'balanced') + '</span>' +
      '<span class="hist-badge">v' + esc(h.version || '2.4') + '</span>' +
      '<span class="hist-badge">' + esc(h.tier || 'free') + '</span>' +
      (canOpen ? '' : '<span class="hist-badge">no source</span>') +
      '</span></span>' +
      '<span class="hist-row-meta dim">' + h.in_chars + ' → ' + h.out_chars + ' chars · seed ' + h.seed +
      (canOpen ? ' · click to open in the Obfuscator' : '') + '</span></button>';
  }
  function loadRunIntoObfuscator(run) {
    showDTab('obfuscate');
    selectPreset(run.preset || 'balanced');
    selectVersion(run.version || '2.4');
    obIn.value = run.source || '';
    obIn.dispatchEvent(new Event('input'));
    lastOutput = run.output || '';
    lastSeed = run.seed || 0;
    lastInChars = run.in_chars || 0;
    obLink.hidden = true;
    obOutPane.classList.add('has-output');
    var shown = lastOutput.length > 8000
      ? lastOutput.slice(0, 8000) + '\n-- … [' + run.out_chars + ' chars total, seed ' + run.seed + ' — hit Download]'
      : lastOutput;
    obOut.textContent = shown;
    obOut.scrollTop = 0;
    obDl.disabled = !lastOutput;
    obUp.disabled = !lastOutput;
    obCopyOut.disabled = !lastOutput;
    if (obMeta) {
      obMeta.textContent = 'v' + (run.version || '2.4') + ' · seed ' + run.seed + ' · ' +
        Number(run.out_chars).toLocaleString() + ' chars · ' + (run.preset || 'balanced') + ' · from history';
    }
    obLeft.textContent = 'loaded run #' + run.id + ' from history';
  }
  function openHistRun(id) {
    var hid = parseInt(id, 10);
    if (!hid) return;
    var note = document.getElementById('hist-note');
    if (histDetails[hid]) {
      if (note) note.textContent = '';
      loadRunIntoObfuscator(histDetails[hid]);
      return;
    }
    histLoading = hid;
    if (note) note.textContent = 'Opening run #' + hid + '…';
    api('GET', '/api/web-history/' + hid, undefined, session.token).then(function (r) {
      if (histLoading !== hid) return;
      histLoading = 0;
      histDetails[hid] = r.run;
      if (note) note.textContent = '';
      loadRunIntoObfuscator(r.run);
    }, function (e) {
      if (histLoading === hid) histLoading = 0;
      if (e.code === 'unauthorized') { lockSession(); return; }
      if (note) note.textContent = FRIENDLY[e.code] || ('could not open run: ' + e.code);
    });
  }
  function loadHistory() {
    var recent = document.getElementById('info-recent');
    var full = document.getElementById('hist-list');
    var note = document.getElementById('hist-note');
    api('GET', '/api/web-history', undefined, session.token).then(function (r) {
      var rows = r.history || [];
      histRuns = rows;
      histDetails = {};
      if (note) note.textContent = '';
      if (!rows.length) {
        recent.textContent = 'nothing yet — squeeze something first.';
        full.innerHTML = '<div class="empty-state">nothing yet — squeeze something first.</div>';
        return;
      }
      recent.innerHTML = rows.slice(0, 5).map(histRow).join('');
      full.innerHTML = rows.map(histButton).join('');
    }, function (e) {
      if (e.code === 'unauthorized') { lockSession(); return; }
      recent.textContent = 'could not load history.';
      full.textContent = 'could not load history.';
    });
  }
  var histListEl = document.getElementById('hist-list');
  if (histListEl) histListEl.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-hist]') : null;
    if (!b || b.disabled) return;
    openHistRun(b.getAttribute('data-hist'));
  });

  // ---------- obfuscate ----------
  var obIn = document.getElementById('ob-in');
  var obFile = document.getElementById('ob-file');
  var obCount = document.getElementById('ob-count');
  var obBtn = document.getElementById('ob-btn');
  var obPreset = document.getElementById('ob-preset');
  var obOut = document.getElementById('ob-out');
  var obDl = document.getElementById('ob-dl');
  var obUp = document.getElementById('ob-up');
  var obLeft = document.getElementById('ob-left');
  var obLink = document.getElementById('ob-link');
  var obUrl = document.getElementById('ob-url');
  var obLs = document.getElementById('ob-ls');
  var obCopyOut = document.getElementById('ob-copy-out');
  var obMeta = document.getElementById('ob-meta');
  var obOutPane = document.getElementById('ob-out-pane');
  var obPresetHint = document.getElementById('ob-preset-hint');
  var obVersion = document.getElementById('ob-version');
  var lastOutput = '', lastSeed = 0, lastInChars = 0, busy = false, upBusy = false;

  var PRESET_NOTES = {
    fast: 'Smallest, fastest',
    balanced: 'Best default',
    secure: 'Max protection'
  };
  var presetBtns = Array.prototype.slice.call(
    document.querySelectorAll('#ob-preset-seg [data-preset]'));
  function selectPreset(name) {
    if (!PRESET_NOTES[name]) name = 'balanced';
    obPreset.value = name;
    presetBtns.forEach(function (b) {
      var on = b.getAttribute('data-preset') === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (obPresetHint) obPresetHint.textContent = PRESET_NOTES[name];
  }
  presetBtns.forEach(function (b) {
    b.addEventListener('click', function () { selectPreset(b.getAttribute('data-preset')); });
  });
  obPreset.addEventListener('change', function () { selectPreset(obPreset.value); });
  selectPreset(obPreset.value);

  var VERSIONS = ['2.2', '2.3', '2.4'];
  var versionBtns = Array.prototype.slice.call(
    document.querySelectorAll('#ob-version-seg [data-version]'));
  function selectVersion(ver) {
    if (VERSIONS.indexOf(ver) < 0) ver = '2.4';
    obVersion.value = ver;
    versionBtns.forEach(function (b) {
      var on = b.getAttribute('data-version') === ver;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  versionBtns.forEach(function (b) {
    b.addEventListener('click', function () { selectVersion(b.getAttribute('data-version')); });
  });
  obVersion.addEventListener('change', function () { selectVersion(obVersion.value); });
  selectVersion(obVersion.value);

  try { localStorage.removeItem('limevm.savedScripts.v1'); } catch (e) {}

  obIn.addEventListener('input', function () {
    var n = obIn.value.length;
    obCount.textContent = n.toLocaleString() + ' / ' + MAX_CHARS.toLocaleString();
    obCount.style.color = n > MAX_CHARS ? '#ff7ad9' : '';
  });
  obFile.addEventListener('change', function () {
    var f = obFile.files && obFile.files[0];
    if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      obIn.value = String(rd.result || '');
      obIn.dispatchEvent(new Event('input'));
    };
    rd.readAsText(f);
    obFile.value = '';
  });

  obDl.addEventListener('click', function () {
    if (!lastOutput) return;
    var blob = new Blob([lastOutput], { type: 'text/plain' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'limevm-' + lastSeed + '.lua';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  });
  obBtn.addEventListener('click', function () {
    if (busy) return;
    var src = obIn.value;
    if (!src.trim()) { obOut.textContent = '-- paste some Lua first (or load a file).'; return; }
    if (src.length > MAX_CHARS) { obOut.textContent = '-- over 300,000 chars — trim it or split the script.'; return; }
    busy = true;
    obBtn.disabled = true;
    obDl.disabled = true;
    obUp.disabled = true;
    obCopyOut.disabled = true;
    obOutPane.classList.remove('has-output');
    obLink.hidden = true;
    obOut.textContent = '-- squeezing… (big scripts take a few seconds)';
    if (obMeta) obMeta.textContent = 'working…';
    var presetUsed = obPreset.value;
    var versionUsed = obVersion.value;
    api('POST', '/api/web-obfuscate', { source: src, account_token: session.token, preset: presetUsed, version: versionUsed }).then(function (r) {
      lastOutput = r.output;
      lastSeed = r.seed;
      lastInChars = src.length;
      obUp.disabled = false;
      obCopyOut.disabled = false;
      obLink.hidden = true;
      var shown = r.output.length > 8000
        ? r.output.slice(0, 8000) + '\n-- … [' + r.out_chars + ' chars total, seed ' + r.seed + ' — hit Download]'
        : r.output;
      obOut.textContent = shown;
      obOutPane.classList.add('has-output');
      obDl.disabled = false;
      if (obMeta) {
        obMeta.textContent = 'v' + (r.version || versionUsed) + ' · seed ' + r.seed + ' · ' +
          Number(r.out_chars).toLocaleString() + ' chars · ' + (r.preset || presetUsed);
      }
      obLeft.textContent = (r.unlimited
        ? 'unlimited squeezes on your plan'
        : r.left_today > 0
        ? r.left_today + ' squeeze' + (r.left_today === 1 ? '' : 's') + ' left today'
        : 'all used — back tomorrow')
        + (r.bonus ? ' (+1 Work.ink bonus 🎁)' : '');
      loadHistory();
    }, function (e) {
      obOut.textContent = '-- ' + (FRIENDLY[e.code] || ('failed: ' + e.code)) + (e.detail ? ' ' + e.detail : '');
      if (obMeta) obMeta.textContent = 'not created';
      if (e.code === 'unauthorized') { lockSession(); }
    }).then(function () { busy = false; obBtn.disabled = false; });
  });

  function copyText(t, btn, label) {
    function done() {
      var old = btn.textContent;
      btn.textContent = 'Copied!';
      setTimeout(function () { btn.textContent = old; }, 1500);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(t).then(done, function () { fallback(); });
    } else { fallback(); }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = t;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch (e) {}
      document.body.removeChild(ta);
    }
  }
  document.getElementById('ob-copy-url').addEventListener('click', function () {
    copyText(obUrl.textContent, this, 0);
  });
  document.getElementById('ob-copy-ls').addEventListener('click', function () {
    copyText(obLs.textContent, this, 0);
  });
  if (obCopyOut) obCopyOut.addEventListener('click', function () {
    if (lastOutput) copyText(lastOutput, this, 0);
  });
  obUp.addEventListener('click', function () {
    if (upBusy || !lastOutput) return;
    upBusy = true;
    obUp.disabled = true;
    obUp.textContent = 'Uploading…';
    obLink.hidden = true;
    api('POST', '/api/scripts', { source: lastOutput, title: 'dashboard seed ' + lastSeed, in_chars: lastInChars }, session.token).then(function (r) {
      obUrl.textContent = r.url;
      obLs.textContent = r.loadstring;
      obLink.hidden = false;
      var life = r.expires ? 'link expires in 5 days' : 'link never expires';
      obLeft.textContent = 'link ready — ' + life;
    }, function (e) {
      var msg = e.code === 'daily-used' ? 'upload quota used up — back tomorrow'
        : e.code === 'too-big' ? 'file over the 1M cap'
        : e.code === 'source-too-big' ? 'original script over the 200K cap'
        : (FRIENDLY[e.code] || ('failed: ' + e.code)) + (e.detail ? ' ' + e.detail : '');
      obLeft.textContent = msg;
      if (e.code === 'unauthorized') { lockSession(); }
    }).then(function () { upBusy = false; obUp.disabled = false; obUp.textContent = 'Upload as link'; });
  });

  // ---------- API keys ----------
  function escH(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  var lastApiKey = '';
  function loadKeys() {
    var box = document.getElementById('key-list');
    var count = document.getElementById('key-count');
    api('GET', '/api/keys', undefined, session.token).then(function (r) {
      var rows = r.keys || [];
      if (count) count.textContent = rows.length ? rows.length + ' active' : '';
      if (!rows.length) {
        box.innerHTML = '<div class="empty-state">No API keys yet. Create one to get started.</div>';
        return;
      }
      box.innerHTML = rows.map(function (k) {
        var created = k.created ? new Date(k.created * 1000).toLocaleDateString() : '';
        var used = k.last_used ? new Date(k.last_used * 1000).toLocaleString() : 'never';
        return '<div class="keyrow"><div class="key-main"><code>' + escH(k.prefix) + '…</code>'
          + '<span class="key-name">' + escH(k.name) + '</span></div>'
          + '<div class="key-meta dim">Last used ' + escH(used)
          + (created ? ' · created ' + escH(created) : '') + '</div>'
          + '<button type="button" class="btn small ghost" data-revoke="' + escH(k.id) + '">Revoke</button></div>';
      }).join('');
    }, function (e) {
      box.textContent = 'could not load keys.';
      if (e.code === 'unauthorized') { lockSession(); }
    });
  }
  var TURNSTILE_SITEKEY = '0x4AAAAAAGxWERnRJP7XPpMr';
  var keyModal = document.getElementById('key-modal');
  var keyModalName = document.getElementById('key-modal-name');
  var keyModalPass = document.getElementById('key-modal-pass');
  var keyModalErr = document.getElementById('key-modal-err');
  var keyModalGo = document.getElementById('key-modal-go');
  var keyTurnstileBox = document.getElementById('key-turnstile');
  var keyTurnstileId = null, keyTurnstileToken = '';

  function keyModalResetTurnstile() {
    keyTurnstileToken = '';
    if (window.turnstile && keyTurnstileId !== null) {
      try { window.turnstile.reset(keyTurnstileId); } catch (e) {}
    }
  }
  function renderKeyTurnstile() {
    if (!window.turnstile || !window.turnstile.render) {
      keyModalErr.textContent = 'Bot verification is still loading…';
      var tries = 0;
      var timer = setInterval(function () {
        if (window.turnstile && window.turnstile.render) {
          clearInterval(timer);
          renderKeyTurnstile();
        } else if (++tries > 120) {
          clearInterval(timer);
          keyModalErr.textContent = 'Bot verification failed to load. Refresh and try again.';
        }
      }, 100);
      return;
    }
    if (keyTurnstileId === null) {
      try {
        keyTurnstileId = window.turnstile.render(keyTurnstileBox, {
          sitekey: TURNSTILE_SITEKEY,
          action: 'create_api_key',
          theme: 'dark',
          callback: function (token) {
            keyTurnstileToken = token || '';
            if (keyModalErr.textContent.indexOf('Bot verification') === 0 ||
                keyModalErr.textContent.indexOf('Complete the bot') === 0) {
              keyModalErr.textContent = '';
            }
          },
          'expired-callback': function () { keyTurnstileToken = ''; },
          'error-callback': function () {
            keyTurnstileToken = '';
            keyModalErr.textContent = 'Bot verification failed — try again.';
          }
        });
      } catch (e) {
        keyModalErr.textContent = 'Bot verification failed to load. Refresh and try again.';
      }
    } else {
      try { window.turnstile.reset(keyTurnstileId); } catch (e) {}
    }
  }
  function openKeyModal() {
    if (!keyModal) return;
    keyModal.hidden = false;
    keyModalErr.textContent = '';
    keyModalGo.disabled = false;
    keyModalGo.textContent = 'Create key';
    keyTurnstileToken = '';
    if (keyModalName) keyModalName.value = '';
    if (keyModalPass) keyModalPass.value = '';
    renderKeyTurnstile();
    setTimeout(function () { if (keyModalName) keyModalName.focus(); }, 30);
  }
  function closeKeyModal() {
    if (!keyModal) return;
    keyModal.hidden = true;
    if (keyModalPass) keyModalPass.value = '';
    keyModalErr.textContent = '';
    keyModalGo.disabled = false;
    keyModalGo.textContent = 'Create key';
    keyModalResetTurnstile();
  }
  if (keyModal) {
    document.getElementById('key-new').addEventListener('click', openKeyModal);
    document.getElementById('key-modal-close').addEventListener('click', closeKeyModal);
    document.getElementById('key-modal-cancel').addEventListener('click', closeKeyModal);
    keyModal.addEventListener('click', function (e) { if (e.target === keyModal) closeKeyModal(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !keyModal.hidden) closeKeyModal();
    });
    keyModalGo.addEventListener('click', function () {
      if (keyModalGo.disabled) return;
      var name = (keyModalName.value || '').trim() || 'api key';
      var pass = keyModalPass.value || '';
      if (!pass) {
        keyModalErr.textContent = 'Enter your account password.';
        keyModalPass.focus();
        return;
      }
      if (!keyTurnstileToken) {
        keyModalErr.textContent = 'Complete the bot verification first.';
        return;
      }
      keyModalGo.disabled = true;
      keyModalGo.textContent = 'Creating…';
      keyModalErr.textContent = '';
      api('POST', '/api/keys', {
        name: name,
        password: pass,
        'cf-turnstile-response': keyTurnstileToken
      }, session.token).then(function (r) {
        lastApiKey = r.api_key || '';
        var wrap = document.getElementById('key-fresh-wrap');
        var fresh = document.getElementById('key-fresh');
        var copyBtn = document.getElementById('key-copy');
        fresh.textContent = lastApiKey;
        wrap.hidden = false;
        if (copyBtn) copyBtn.hidden = !lastApiKey;
        loadKeys();
        closeKeyModal();
      }, function (e) {
        keyModalErr.textContent = FRIENDLY[e.code] || ('Could not create key: ' + e.code);
        keyModalGo.disabled = false;
        keyModalGo.textContent = 'Create key';
        if (e.code === 'turnstile-failed') {
          keyTurnstileToken = '';
          if (window.turnstile && keyTurnstileId !== null) {
            try { window.turnstile.reset(keyTurnstileId); } catch (err) {}
          }
        }
        if (e.code === 'unauthorized') { lockSession(); closeKeyModal(); }
      });
    });
  }
  var keyCopyBtn = document.getElementById('key-copy');
  if (keyCopyBtn) keyCopyBtn.addEventListener('click', function () {
    if (lastApiKey) copyText(lastApiKey, this, 0);
  });
  document.getElementById('key-list').addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-revoke]') : null;
    if (!b) return;
    if (!confirm('Revoke this key? Integrations using it break immediately.')) return;
    api('DELETE', '/api/keys/' + b.getAttribute('data-revoke'), {}, session.token).then(function () {
      loadKeys();
    }, function () { alert('Revoke failed.'); });
  });
  var _origShowApp = showApp;
  showApp = function () { _origShowApp(); loadKeys(); };
  var _origShowDTab = showDTab;
  showDTab = function (name) {
    _origShowDTab(name);
    if (name === 'api') loadKeys();
    if (name === 'history') loadHistory();
  };

  // ---------- plan redeem codes ----------
  var redeemInput = document.getElementById('redeem-code');
  var redeemBtn = document.getElementById('redeem-btn');
  var redeemMsg = document.getElementById('redeem-msg');
  function fmtTier(tier) {
    return PLAN_NAMES[tier] || tier;
  }
  if (redeemBtn) {
    redeemBtn.addEventListener('click', function () {
      var code = (redeemInput.value || '').trim().toUpperCase();
      if (!code) {
        redeemMsg.textContent = 'Enter a plan code first.';
        redeemMsg.style.color = '';
        return;
      }
      redeemBtn.disabled = true;
      redeemMsg.textContent = 'Redeeming…';
      redeemMsg.style.color = '';
      api('POST', '/api/plans/redeem', { code: code }, session.token).then(function (r) {
        if (r.tier) session.tier = r.tier;
        session.tier_expires = r.tier_expires || 0;
        saveSession(session);
        redeemInput.value = '';
        var when = (r.tier === 'lifetime')
          ? 'never expires'
          : (r.tier_expires ? 'expires ' + new Date(r.tier_expires * 1000).toLocaleDateString() : 'no expiry');
        redeemMsg.textContent = 'Plan activated: ' + fmtTier(r.tier) + ' — ' + when + '.';
        redeemMsg.style.color = 'var(--lime)';
        renderAcct();
      }, function (e) {
        redeemMsg.textContent = FRIENDLY[e.code] || ('Could not redeem: ' + e.code);
        redeemMsg.style.color = '';
        if (e.code === 'unauthorized') { lockSession(); }
      }).then(function () { redeemBtn.disabled = false; });
    });
    redeemInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') redeemBtn.click();
    });
  }

  document.getElementById('api-doc1').textContent =
    'curl -s -X POST https://purrguy.pythonanywhere.com/api/scripts -H "X-API-Key: lm_YOUR_KEY" -H "Content-Type: application/json" -d \'{"source":"print(1)"}\'';
  document.getElementById('api-doc2').textContent =
    'curl -s -X POST https://purrguy.pythonanywhere.com/api/web-obfuscate -H "X-API-Key: lm_YOUR_KEY" -H "Content-Type: application/json" -d \'{"source":"print(40 + 2)","preset":"fast"}\'';

  // ---------- boot: login gate first, app content never flashes ------
  showLogin();
  setMode('login');
  document.getElementById('login-err').textContent =
    session ? 'checking session…' : '';
  if (session) {
    api('GET', '/api/auth/me', undefined, session.token).then(function (me) {
      session.username = me.username;
      session.tier = me.tier;
      saveSession(session);
      sessionValid = true;
      showApp();
      checkSession(function () {});
    }, function () {
      lockSession();
    });
  }
});
