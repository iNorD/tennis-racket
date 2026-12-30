'use strict';
(() => {
  // ---------- data ----------
  const PARTS = [
    { key: 'frame', name: 'Обод' },
    { key: 'strings', name: 'Струны' },
    { key: 'grip', name: 'Рукоять' },
    { key: 'ball', name: 'Мячик' },
  ]; // part number in the mesh = index + 1

  // how a plastic takes the light: see setColors() in racket3d.js
  const MATTE = { label: 'матовый', rough: 0.72, spec: 0.55 };
  const SEMI = { label: 'полуматовый', rough: 0.52, spec: 1 };
  const SILK = { label: 'шёлковый блеск', rough: 0.42, spec: 0.7, tint: 0.85, silk: 0.7, layers: 0.22 };

  // The same letters and colors as for the cats: https://inord.github.io/dj-cat/
  const COLORS = {
    W: { name: 'Белый', hex: '#EFEEEA', mat: 'ELEGOO Matte PLA', finish: MATTE },
    B: { name: 'Чёрный', hex: '#232323', mat: 'ELEGOO Matte PLA', finish: MATTE },
    P: { name: 'Розовая сакура', hex: '#F4B5CA', mat: 'ELEGOO Matte PLA', finish: MATTE },
    S: { name: 'Розовый шёлк', hex: '#F07A8E', mat: 'Cactus PLA Silk', finish: SILK },
    Y: { name: 'Миндально-жёлтый', hex: '#EEE2AE', mat: 'eSUN PLA+', finish: SEMI },
    K: { name: 'Светлый хаки', hex: '#E1DDCB', mat: 'eSUN PLA+', finish: SEMI },
    M: { name: 'Мятный', hex: '#B4E4C2', mat: 'eSUN PLA+', finish: SEMI },
  };
  const ORDER = ['W', 'B', 'P', 'S', 'Y', 'K', 'M'];
  const LOOP = { hex: '#C01522', finish: { rough: 0.5, spec: 0.7 } }; // the ribbon, always red
  const COURT = '#4F8F69';

  // code = one letter per part in PARTS order: frame, strings, grip, ball
  const PRESETS = [
    { name: 'Как на фото', code: 'WBBY' },
    { name: 'Ночной матч', code: 'BWBY' },
    { name: 'Сакура', code: 'PWWY' },
    { name: 'Мятная', code: 'MWWP' },
    { name: 'Шёлковая', code: 'SWBY' },
    { name: 'Лимонная', code: 'YBBW' },
    { name: 'Зефир', code: 'WPPM' },
    { name: 'Сафари', code: 'KBBS' },
    { name: 'Снежная', code: 'WWWY' },
  ];

  const MESH = 'racket.bin';

  // ---------- helpers ----------
  const $ = (id) => document.getElementById(id);
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const toLinear = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  const reduceMotion = !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- state ----------
  const colors = {};
  let sel = 'frame';

  const codeOf = () => PARTS.map((p) => colors[p.key]).join('');
  const colorsOf = (code) => { const c = {}; PARTS.forEach((p, i) => { c[p.key] = code[i]; }); return c; };

  // Cyrillic letters typed instead of the Latin ones: look-alikes (К, В, Р, У, М), the same keys on
  // the Russian keyboard layout (Ц, И, З, Ы, Н, Л, Ь) and the same sounds (Б, П, С).
  const CYR = { 'К': 'K', 'В': 'B', 'Р': 'P', 'У': 'Y', 'М': 'M', 'Ц': 'W', 'И': 'B', 'З': 'P', 'Ы': 'S', 'Н': 'Y', 'Л': 'K', 'Ь': 'M', 'Б': 'B', 'П': 'P', 'С': 'S' };
  const CODE = `[${ORDER.join('')}]{${PARTS.length}}`;
  const CODE_IN_TEXT = new RegExp(`(?:^|[^A-Z])(${CODE})(?![A-Z])`);
  const CODE_ALONE = new RegExp(`^${CODE}$`);
  function parseCode(s) {
    const up = String(s || '').toUpperCase();
    // a code inside a longer text: the copied order, a link with #CODE
    const m = up.match(CODE_IN_TEXT);
    if (m) return m[1];
    // a code typed by hand: with spaces or Cyrillic letters
    const t = up.replace(/[^A-ZА-ЯЁ]/g, '').replace(/[А-ЯЁ]/g, (ch) => CYR[ch] || ch);
    return CODE_ALONE.test(t) ? t : null;
  }

  function applyCode(code, opts = {}) {
    Object.assign(colors, colorsOf(code));
    changed(opts);
  }

  function setColor(key, letter) {
    colors[key] = letter;
    changed();
  }

  function changed(opts = {}) {
    dirty = true;
    requestDraw();
    renderParts();
    renderPalette();
    renderSummary();
    renderPresetState();
    if (!opts.keepHash) {
      try { history.replaceState(null, '', '#' + codeOf()); } catch (e) { /* file:// or sandbox */ }
    }
  }

  // ---------- UI ----------
  function dot(hex, cls = 'dot') {
    const s = document.createElement('span');
    s.className = cls;
    s.style.background = hex;
    return s;
  }

  // The preset thumbnails are pictures, not canvases: the system may wipe canvases along with the GPU.
  const THUMB = Math.round(84 * clamp(window.devicePixelRatio || 1, 1, 2));
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = THUMB;
  thumbCanvas.height = THUMB;
  const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  function buildPresets() {
    const box = $('presets');
    PRESETS.forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'preset';
      b.setAttribute('aria-pressed', 'false');
      const im = document.createElement('img');
      im.alt = '';
      im.className = 'thumb';
      im.draggable = false;
      // an img without a picture gets a gray frame: a transparent one stands in until the render
      im.src = BLANK;
      b.appendChild(im);
      const s = document.createElement('span');
      s.textContent = p.name;
      b.appendChild(s);
      b.addEventListener('click', () => { applyCode(p.code); stopHint(); });
      p.btn = b;
      p.img = im;
      box.appendChild(b);
    });
    const r = document.createElement('button');
    r.type = 'button';
    r.className = 'preset';
    r.innerHTML = '<span class="dice" aria-hidden="true">🎲</span><span>Случайная</span>';
    r.addEventListener('click', () => { applyCode(randomCode()); stopHint(); });
    box.appendChild(r);
  }

  function renderPresetState() {
    const code = codeOf();
    PRESETS.forEach((p) => p.btn.setAttribute('aria-pressed', String(p.code === code)));
  }

  function buildParts() {
    const box = $('parts');
    PARTS.forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-controls', 'palette');
      b.appendChild(dot('#ccc'));
      const s = document.createElement('span');
      s.textContent = p.name;
      b.appendChild(s);
      b.addEventListener('click', () => selectPart(p.key));
      p.chip = b;
      box.appendChild(b);
    });
  }

  // Parts and colors work as tabs and radio buttons: only the chosen one is a Tab stop,
  // the arrow keys move along the row.
  function renderParts() {
    PARTS.forEach((p) => {
      p.chip.setAttribute('aria-selected', String(p.key === sel));
      p.chip.tabIndex = p.key === sel ? 0 : -1;
      p.chip.firstChild.style.background = COLORS[colors[p.key]].hex;
    });
  }

  function arrowStep(e, n, i, vertical) {
    if (e.altKey || e.ctrlKey || e.metaKey) return -1;
    const k = e.key;
    if (k === 'ArrowRight' || (vertical && k === 'ArrowDown')) return (i + 1) % n;
    if (k === 'ArrowLeft' || (vertical && k === 'ArrowUp')) return (i - 1 + n) % n;
    if (k === 'Home') return 0;
    if (k === 'End') return n - 1;
    return -1;
  }

  // The swatches are built once and only re-marked, so a pressed one keeps the keyboard focus.
  const swatches = {};
  function buildSwatches() {
    const box = $('palette');
    ORDER.forEach((letter) => {
      const c = COLORS[letter];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch';
      b.setAttribute('role', 'radio');
      b.appendChild(dot(c.hex, 'ball'));
      const t = document.createElement('span');
      t.className = 'txt';
      t.innerHTML = '<span class="nm"></span><span class="mt"></span>';
      t.firstChild.textContent = c.name;
      t.lastChild.textContent = c.finish.label;
      b.appendChild(t);
      b.title = `${c.name}: ${c.mat}, ${c.finish.label}`;
      b.addEventListener('click', () => { setColor(sel, letter); pulse(numberOf(sel)); stopHint(); });
      swatches[letter] = b;
      box.appendChild(b);
    });
  }

  const numberOf = (key) => PARTS.findIndex((p) => p.key === key) + 1;

  function renderPalette() {
    const part = PARTS[numberOf(sel) - 1];
    $('palTitle').textContent = `${part.name}: ${COLORS[colors[sel]].name.toLowerCase()}`;
    ORDER.forEach((letter) => {
      swatches[letter].setAttribute('aria-checked', String(colors[sel] === letter));
      swatches[letter].tabIndex = colors[sel] === letter ? 0 : -1;
    });
  }

  function renderSummary() {
    const ul = $('summary');
    ul.textContent = '';
    PARTS.forEach((p) => {
      const c = COLORS[colors[p.key]];
      const li = document.createElement('li');
      li.appendChild(dot(c.hex));
      const pn = document.createElement('span');
      pn.className = 'pn';
      pn.textContent = p.name + ':';
      const cn = document.createElement('span');
      cn.className = 'cn';
      cn.textContent = c.name;
      li.append(pn, cn);
      ul.appendChild(li);
    });
    $('code').textContent = codeOf();
  }

  function selectPart(key, ev) {
    sel = key;
    renderParts();
    renderPalette();
    pulse(numberOf(key));
    if (ev) flashTip(PARTS[numberOf(key) - 1].name, ev);
  }

  function randomCode() {
    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
    for (let tries = 0; tries < 50; tries++) {
      const frame = pick(ORDER);
      const strings = pick(ORDER.filter((c) => c !== frame));
      // the grip mostly repeats a color that is already there, so the racket does not look motley
      const grip = Math.random() < 0.65 ? pick([frame, strings, 'B', 'W']) : pick(ORDER);
      const ball = pick(ORDER.filter((c) => c !== strings && c !== frame));
      const code = frame + strings + grip + ball;
      if (code !== codeOf() && !PRESETS.some((p) => p.code === code)) return code;
    }
    return PRESETS[0].code;
  }

  let toastTimer = 0;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    // a long message stays longer, so there is time to read it
    toastTimer = setTimeout(() => t.classList.remove('show'), clamp(msg.length * 60, 2800, 6000));
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
    } catch (e) { /* fall back below */ }
    const prev = document.activeElement;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    // the textarea took the focus; give it back to the pressed button
    if (prev && prev !== document.body && prev.focus) {
      try { prev.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
    return ok;
  }

  function orderText() {
    const code = codeOf();
    const preset = PRESETS.find((p) => p.code === code);
    const lines = [`Здравствуйте! Хочу теннисную ракетку на ёлку в такой расцветке${preset ? ` («${preset.name}»)` : ''}:`];
    PARTS.forEach((p) => lines.push(`${p.name}: ${COLORS[colors[p.key]].name.toLowerCase()}`));
    lines.push(`Код расцветки: ${code}`);
    return lines.join('\n');
  }

  function bindUI() {
    $('copy').addEventListener('click', async () => {
      const ok = await copyText(orderText());
      toast(ok ? 'Скопировано. Вставьте текст в чат с продавцом на Авито.' : 'Не получилось скопировать. Перепишите код расцветки: ' + codeOf());
    });
    $('code').addEventListener('click', async () => {
      const ok = await copyText(codeOf());
      toast(ok ? 'Код скопирован' : 'Код расцветки: ' + codeOf());
    });
    $('share').addEventListener('click', async () => {
      const url = location.href.split('#')[0] + '#' + codeOf();
      if (navigator.share) {
        try { await navigator.share({ title: 'Теннисная ракетка на ёлку', text: 'Моя ракетка на ёлку, код расцветки ' + codeOf(), url }); return; } catch (e) {
          if (e && e.name === 'AbortError') return;
        }
      }
      const ok = await copyText(url);
      toast(ok ? 'Ссылка скопирована' : url);
    });
    // A wrong code is explained under the field: a toast would hide behind the phone keyboard.
    // The text stays until the next try: taking it away while the keyboard is open made
    // Safari move the field under the finger.
    const codeErr = (msg) => {
      $('codeerr').textContent = msg;
      if (msg) $('codein').setAttribute('aria-invalid', 'true'); else $('codein').removeAttribute('aria-invalid');
    };
    $('codeform').addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = $('codein');
      const c = parseCode(inp.value);
      if (!c) { codeErr(`Нужен код из ${PARTS.length} латинских букв ${ORDER.join(', ')}, например ${PRESETS[0].code}.`); return; }
      codeErr('');
      inp.value = c;
      // the keyboard closes, and the next Tab goes on from the racket rather than the page bottom;
      // the block is focusable only for this moment, so a tap on it never focuses it
      const stage = $('stage');
      stage.tabIndex = -1;
      stage.addEventListener('blur', () => stage.removeAttribute('tabindex'), { once: true });
      stage.focus({ preventScroll: true });
      applyCode(c);
      toast('Расцветка по коду ' + c);
      window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    });
    window.addEventListener('hashchange', () => {
      const c = parseCode(location.hash);
      if (c && c !== codeOf()) applyCode(c, { keepHash: true });
    });
    $('vmsgbtn').addEventListener('click', () => { if (msgAction) msgAction(); });
    $('parts').addEventListener('keydown', (e) => {
      const i = PARTS.findIndex((p) => p.chip === document.activeElement);
      if (i < 0) return;
      const j = arrowStep(e, PARTS.length, i, false);
      if (j < 0) return;
      e.preventDefault();
      selectPart(PARTS[j].key);
      PARTS[j].chip.focus();
    });
    $('palette').addEventListener('keydown', (e) => {
      const i = ORDER.findIndex((l) => swatches[l] === document.activeElement);
      if (i < 0) return;
      const j = arrowStep(e, ORDER.length, i, true);
      if (j < 0) return;
      e.preventDefault();
      swatches[ORDER[j]].click();
      swatches[ORDER[j]].focus();
    });
    const groups = {};
    ORDER.forEach((l) => {
      const c = COLORS[l];
      const key = `${c.mat} (${c.finish.label})`;
      (groups[key] = groups[key] || []).push(c.name.toLowerCase());
    });
    $('materials').textContent = 'Пластик: ' + Object.entries(groups).map(([k, v]) => `${v.join(', ')}: ${k}`).join('; ') + '.';
  }

  // ---------- message over the viewer ----------
  let msgKind = '';
  let msgAction = null;
  function showMsg(kind, text, btn, action) {
    if (msgKind === 'lost' && kind !== 'lost') return;
    msgAction = action || null;
    if (msgKind === kind && !$('vmsg').hidden) return; // already on screen and announced
    msgKind = kind;
    $('vmsgtxt').textContent = text;
    $('vmsgbtn').textContent = btn || '';
    $('vmsgbtn').hidden = !btn;
    $('vmsg').hidden = false;
    $('vlive').textContent = text;
    // the racket and its buttons get hidden: the keyboard focus goes to the message button
    const f = document.activeElement;
    const inViewer = f && f !== $('vmsgbtn') && $('viewer').contains(f);
    $('viewer').classList.add('off');
    if (inViewer && btn) $('vmsgbtn').focus({ preventScroll: true });
    fitMsg();
  }
  function hideMsg(kind) {
    if (msgKind !== kind) return;
    const hadFocus = document.activeElement === $('vmsgbtn');
    msgKind = '';
    msgAction = null;
    $('vmsg').hidden = true;
    $('vlive').textContent = '';
    $('viewer').classList.remove('off');
    if (hadFocus) canvas.focus({ preventScroll: true });
  }
  // A low viewer (a phone on its side, a large page zoom) gets smaller text; if even that does not
  // fit, the message scrolls inside the viewer.
  function fitMsg() {
    const m = $('vmsg');
    if (m.hidden) return;
    const over = () => m.scrollHeight > m.clientHeight + 1;
    m.classList.remove('compact', 'tiny');
    if (over()) m.classList.add('compact');
    if (over()) m.classList.add('tiny');
  }

  // ---------- viewer ----------
  const canvas = $('cv');
  let R = null; // the renderer
  let glOk = false; // the context works
  let ready = false; // the mesh is loaded and the racket has been drawn
  let dirty = true; // the picture on the canvas is out of date
  try { R = window.Racket3D ? window.Racket3D.create(canvas) : null; } catch (e) { R = null; }
  glOk = !!R;
  if (R) R.court = toLinear(COURT);

  const paint = (hex, f) => ({ rgb: toLinear(hex), rough: f.rough, spec: f.spec, tint: f.tint, silk: f.silk, layers: f.layers });
  function usePalette(cols) {
    R.setColors(PARTS.map((p) => paint(COLORS[cols[p.key]].hex, COLORS[cols[p.key]].finish)).concat(paint(LOOP.hex, LOOP.finish)));
  }

  let angle = -22; // degrees around the racket's own axis, 0 is the front
  let hiId = 0;
  let hiAmt = 0;
  let drawnKey = '';

  function draw() {
    if (!glOk || !ready || !canvas.width) return;
    usePalette(colors);
    R.draw({ x: 0, y: 0, w: canvas.width, h: canvas.height, angle, hiId, hi: hiAmt });
    drawnKey = `${angle}|${hiId}|${hiAmt}`;
    dirty = false;
  }

  // A low or narrow viewer gets a shorter hint, and none if even the shortest would cover
  // a fifth of the picture.
  function fitHint(r) {
    const h = $('hint');
    const max = r.height * 0.2;
    h.classList.remove('small', 'xs', 'gone');
    if (r.height < 200 || h.offsetHeight > max) h.classList.add('small');
    if (h.offsetHeight > max) h.classList.add('xs');
    if (h.offsetHeight > max) h.classList.add('gone');
  }

  function resize() {
    fitMsg();
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    fitHint(r);
    // sharp on any screen, but not more pixels than a phone can turn smoothly
    const dpr = Math.min(window.devicePixelRatio || 1, 3, Math.sqrt(2.6e6 / (r.width * r.height)));
    const w = Math.max(1, Math.round(r.width * dpr));
    const h = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      // a new size empties the canvas: redraw before it is painted
      draw();
    }
  }

  // The presets are drawn by the viewer itself, one after another on its canvas, and copied from it;
  // the usual picture goes back before the browser shows anything.
  function renderThumbs() {
    if (!glOk || !ready || !canvas.width || R.gl.isContextLost()) return;
    const s = Math.min(canvas.width, canvas.height, THUMB * 4);
    const ctx = thumbCanvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    const urls = PRESETS.map((p) => {
      usePalette(colorsOf(p.code));
      R.draw({ x: 0, y: 0, w: s, h: s, angle: -18, line: 0 });
      ctx.drawImage(canvas, 0, canvas.height - s, s, s, 0, 0, THUMB, THUMB);
      try { return thumbCanvas.toDataURL('image/png'); } catch (e) { return ''; }
    });
    draw();
    // a context lost on the way leaves empty pictures: the restored context draws them again
    if (R.gl.isContextLost()) return;
    PRESETS.forEach((p, n) => { if (urls[n]) p.img.src = urls[n]; });
  }

  // ---------- animation + input ----------
  const SWAY = 30; // degrees to each side
  const PERIOD = 8200; // ms
  let spinning = !reduceMotion;
  let base = 0; // the front the racket sways around
  let swayT = 0;
  let goal = null; // where the flip button or the arrow keys turn the racket
  let vel = 0;
  let dragging = false;
  let raf = 0;
  let lastT = 0;
  let pulseT = -1;
  let pulseId = 0;
  let hoverId = 0;

  function requestDraw() { if (glOk && ready && !raf) raf = requestAnimationFrame(tick); }

  function tick(t) {
    raf = 0;
    if (!glOk || !ready) return;
    const dt = lastT ? Math.min(50, t - lastT) : 16;
    lastT = t;
    let again = false;
    if (dragging) {
      // the finger sets the angle itself
    } else if (goal !== null) {
      const d = goal - angle;
      if (Math.abs(d) < 0.05 || reduceMotion) { angle = goal; goal = null; } else { angle += d * (1 - Math.exp(-dt / 130)); again = true; }
    } else if (spinning) {
      swayT += dt;
      const to = base + SWAY * Math.sin((swayT / PERIOD) * 2 * Math.PI);
      angle += (to - angle) * (1 - Math.exp(-dt / 240));
      again = true;
    } else if (Math.abs(vel) > 0.004) {
      angle += vel * dt;
      vel *= Math.pow(0.996, dt);
      again = true;
    } else {
      vel = 0;
    }
    hiId = 0;
    hiAmt = 0;
    if (pulseT >= 0) {
      const p = (t - pulseT) / 950;
      if (p < 1) { hiId = pulseId; hiAmt = Math.sin(Math.max(p, 0) * Math.PI) * 0.85; again = true; } else { pulseT = -1; }
    }
    if (!hiAmt && hoverId) { hiId = hoverId; hiAmt = 0.4; }
    if (dirty || drawnKey !== `${angle}|${hiId}|${hiAmt}`) draw();
    if (again) requestDraw(); else lastT = 0;
  }

  function pulse(id) {
    if (reduceMotion) return;
    pulseId = id;
    pulseT = performance.now();
    requestDraw();
  }

  function setSpin(on) {
    if (on && !spinning) {
      // the sway goes on from where the racket is now
      base = Math.round(angle / 360) * 360;
      swayT = (Math.asin(clamp((angle - base) / SWAY, -1, 1)) / (2 * Math.PI)) * PERIOD;
      goal = null;
      vel = 0;
    }
    spinning = on;
    const b = $('spin');
    b.setAttribute('aria-pressed', String(on));
    b.firstChild.textContent = on ? '❚❚' : '▶';
    requestDraw();
  }

  // from the front or the back the racket turns over, from its edge it comes back to the front
  function flip() {
    setSpin(false);
    vel = 0;
    const from = goal === null ? angle : goal;
    const side = Math.round(from / 180) * 180;
    goal = Math.abs(from - side) < 35 ? side + 180 : Math.round(from / 360) * 360;
    requestDraw();
  }

  let hintTimer = 0;
  function stopHint() { $('hint').classList.remove('show'); clearTimeout(hintTimer); }

  function pickAt(cx, cy, reach) {
    if (!glOk || !ready) return 0;
    const r = canvas.getBoundingClientRect();
    return R.pick(cx - r.left, cy - r.top, r.width, r.height, angle, reach);
  }

  const tip = $('tip');
  let tipTimer = 0;
  function placeTip(text, ev) {
    const r = canvas.getBoundingClientRect();
    tip.textContent = text;
    tip.hidden = false;
    const half = tip.offsetWidth / 2 + 4;
    tip.style.left = clamp(ev.clientX - r.left, half, Math.max(half, r.width - half)) + 'px';
    tip.style.top = Math.max(ev.clientY - r.top, tip.offsetHeight * 1.5) + 'px';
  }
  function flashTip(text, ev) {
    placeTip(text, ev);
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => { tip.hidden = true; }, 1200);
  }

  let pid = null;
  let sx = 0;
  let sy = 0;
  let along = 0; // the last move across the racket's axis, px
  let sAngle = 0;
  let lt = 0;
  let downT = 0;
  let moved = false;
  let hoverRaf = 0;
  let hoverEv = null;

  // A finger rolls the racket around its own axis, which lies across the viewer: what counts is
  // the move across that axis.
  function across(e) {
    const a = R.tiltFor(canvas.clientWidth / Math.max(1, canvas.clientHeight));
    return (e.clientX - sx) * Math.cos(a) + (e.clientY - sy) * Math.sin(a);
  }

  function bindViewer() {
    // A touch may turn into a page scroll (touch-action: pan-y), so the sway and the hint
    // are stopped only once the gesture is a drag or a tap.
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !glOk || !ready || dragging) return;
      pid = e.pointerId;
      try { canvas.setPointerCapture(pid); } catch (err) { /* ignore */ }
      dragging = true;
      moved = false;
      sx = e.clientX;
      sy = e.clientY;
      along = 0;
      sAngle = angle;
      lt = downT = e.timeStamp;
      vel = 0;
      goal = null;
    });
    canvas.addEventListener('pointermove', (e) => {
      if (dragging && e.pointerId === pid) {
        const dx = e.clientX - sx;
        const dy = e.clientY - sy;
        // a finger going more down than sideways scrolls the page, as the browser decides too
        if (!moved && Math.hypot(dx, dy) > 6 && (e.pointerType === 'mouse' || Math.abs(dx) > Math.abs(dy))) {
          moved = true;
          canvas.classList.add('dragging');
          tip.hidden = true;
          hoverId = 0;
          setSpin(false);
          stopHint();
        }
        if (moved) {
          const k = 300 / Math.min(canvas.clientWidth, canvas.clientHeight * 1.2);
          const now = across(e);
          angle = sAngle + now * k;
          vel = ((now - along) * k) / Math.max(1, e.timeStamp - lt);
          along = now;
          lt = e.timeStamp;
          requestDraw();
        }
      } else if (e.pointerType === 'mouse') {
        hoverEv = e;
        if (!hoverRaf) {
          hoverRaf = requestAnimationFrame(() => {
            hoverRaf = 0;
            if (dragging || !hoverEv) return;
            const id = pickAt(hoverEv.clientX, hoverEv.clientY, 3);
            if (id !== hoverId) { hoverId = id; requestDraw(); }
            if (id) placeTip(PARTS[id - 1].name, hoverEv); else tip.hidden = true;
          });
        }
      }
    });
    const end = (e, cancelled) => {
      if (!dragging || e.pointerId !== pid) return;
      dragging = false;
      canvas.classList.remove('dragging');
      if (!moved) {
        vel = 0;
        if (!cancelled && e.timeStamp - downT < 600) {
          stopHint();
          const id = pickAt(e.clientX, e.clientY, e.pointerType === 'mouse' ? 3 : 12);
          if (id) selectPart(PARTS[id - 1].key, e);
        }
      } else if (e.timeStamp - lt > 90) {
        vel = 0;
      }
      vel = clamp(vel, -1.2, 1.2);
      requestDraw();
    };
    canvas.addEventListener('pointerup', (e) => end(e, false));
    canvas.addEventListener('pointercancel', (e) => end(e, true));
    canvas.addEventListener('pointerleave', (e) => {
      hoverEv = null;
      if (e.pointerType === 'mouse' && !dragging) { hoverId = 0; tip.hidden = true; requestDraw(); }
    });
    canvas.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      setSpin(false);
      vel = 0;
      goal = (goal === null ? angle : goal) + (e.key === 'ArrowRight' ? 20 : -20);
      requestDraw();
    });
    $('spin').addEventListener('click', () => setSpin(!spinning));
    $('flip').addEventListener('click', () => { flip(); stopHint(); });
    // The system may take the GPU away (a phone in the background); the mesh stays in memory.
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      glOk = false;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      // a drag cut short: no spin from its speed after the restore
      if (dragging && pid !== null) {
        try { canvas.releasePointerCapture(pid); } catch (err) { /* ignore */ }
      }
      dragging = false;
      moved = false;
      vel = 0;
      pid = null;
      canvas.classList.remove('dragging');
      hoverId = 0;
      tip.hidden = true;
      stopHint();
      showMsg('lost', '3D-просмотр отключился. Обновите страницу: выбранные цвета сохранятся.', 'Обновить', () => location.reload());
    });
    canvas.addEventListener('webglcontextrestored', () => {
      try { R.init(); } catch (err) { return; }
      glOk = true;
      dirty = true;
      lastT = 0;
      hideMsg('lost');
      if (ready) { resize(); draw(); renderThumbs(); requestDraw(); } else if (R.hasMesh()) meshReady(); else load();
    });
    if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas);
    else window.addEventListener('resize', resize);
    window.addEventListener('online', load);
    document.addEventListener('visibilitychange', () => { lastT = 0; if (!document.hidden) load(); });
  }

  // ---------- loading ----------
  async function fetchMesh(ms, again) {
    const ctl = window.AbortController ? new AbortController() : null;
    const timer = setTimeout(() => { if (ctl) ctl.abort(); }, ms);
    try {
      const opts = again ? { cache: 'reload' } : {};
      if (ctl) opts.signal = ctl.signal;
      const r = await fetch(MESH, opts);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.arrayBuffer();
    } finally {
      clearTimeout(timer);
    }
  }

  let loading = false;
  async function load() {
    if (loading || !R || R.hasMesh()) return;
    loading = true;
    hideMsg('load');
    $('loader').classList.remove('done');
    for (let i = 0; i < 3 && !R.hasMesh(); i++) {
      if (i) await sleep(1500 * i);
      try { R.setMesh(await fetchMesh(20000 * (i + 1), i > 0)); } catch (e) { /* the next try */ }
    }
    loading = false;
    if (R.hasMesh()) { if (glOk) meshReady(); } else showMsg('load', 'Не получилось загрузить ракетку. Проверьте интернет и попробуйте ещё раз.', 'Повторить', load);
  }

  function meshReady() {
    ready = true;
    $('loader').classList.add('done');
    resize();
    draw();
    renderThumbs();
    $('hint').classList.add('show');
    hintTimer = setTimeout(stopHint, 7000);
    requestDraw();
  }

  // ---------- start ----------
  buildPresets();
  buildParts();
  buildSwatches();
  bindUI();
  const initial = parseCode(location.hash) || PRESETS[0].code;
  applyCode(initial, { keepHash: true });
  const active = PRESETS.find((p) => p.code === initial);
  if (active) {
    const box = $('presets');
    box.scrollLeft += active.btn.getBoundingClientRect().left - box.getBoundingClientRect().left - 16;
  }
  if (glOk) {
    bindViewer();
    // the sway starts from the first picture
    swayT = (Math.asin(clamp(angle / SWAY, -1, 1)) / (2 * Math.PI)) * PERIOD;
    setSpin(spinning);
    resize();
    load();
  } else {
    showMsg('nogl', 'Браузер не смог включить 3D-просмотр. Цвета всё равно можно выбрать ниже, а текст для заказа скопируется как обычно.');
    $('loader').classList.add('done');
    window.addEventListener('resize', fitMsg);
    // without 3D the thumbnails are color stripes
    const ctx = thumbCanvas.getContext('2d');
    PRESETS.forEach((p) => {
      const c = colorsOf(p.code);
      PARTS.forEach((part, i) => {
        const y0 = Math.round((THUMB * i) / PARTS.length);
        ctx.fillStyle = COLORS[c[part.key]].hex;
        ctx.fillRect(0, y0, THUMB, Math.round((THUMB * (i + 1)) / PARTS.length) - y0);
      });
      try { p.img.src = thumbCanvas.toDataURL('image/png'); } catch (e) { /* no thumbnail then */ }
    });
  }
})();
