'use strict';

/* ==========================================================
   Foto Pro · Mejora de fotos en el navegador
   ----------------------------------------------------------
   Cadena de procesado (igual que un revelado RAW sencillo):
     1. Balance de blancos  (automático + temperatura/tinte)
     2. Curva de tono       (niveles automáticos, exposición,
                             sombras, altas luces, contraste)
     3. Color               (intensidad/vibrance y saturación)
     4. Detalle             (claridad = contraste local,
                             nitidez = máscara de enfoque)
     5. Viñeta
   La vista previa trabaja con una copia reducida (rápida) y la
   descarga repite exactamente lo mismo a resolución completa.
   ========================================================== */

// ---------- Configuración ----------
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const ACCEPTED_EXT = /\.(jpe?g|png|webp)$/i;
const PREVIEW_MAX = 1400;   // lado largo de la vista previa en px
const MAX_EV = 1.5;         // exposición ±100 = ±1,5 pasos

/** Ajustes manuales. Se generan como sliders automáticamente. */
const SLIDERS = [
  { group: 'Luz',     id: 'exposure',    label: 'Exposición' },
  { group: 'Luz',     id: 'contrast',    label: 'Contraste' },
  { group: 'Luz',     id: 'highlights',  label: 'Altas luces' },
  { group: 'Luz',     id: 'shadows',     label: 'Sombras' },
  { group: 'Color',   id: 'temperature', label: 'Temperatura' },
  { group: 'Color',   id: 'tint',        label: 'Tinte' },
  { group: 'Color',   id: 'vibrance',    label: 'Intensidad' },
  { group: 'Color',   id: 'saturation',  label: 'Saturación' },
  { group: 'Detalle', id: 'clarity',     label: 'Claridad' },
  { group: 'Detalle', id: 'sharpness',   label: 'Nitidez', min: 0 },
  { group: 'Efecto',  id: 'vignette',    label: 'Viñeta' },
];

/**
 * Estilos predefinidos. "a" es el análisis automático de la foto
 * (exposición, sombras y altas luces que necesita).
 */
const PRESETS = [
  { id: 'original', label: 'Original', auto: false, values: () => ({}) },
  { id: 'auto', label: '✨ Auto', auto: true, values: (a) => ({
      exposure: a.exposure, highlights: a.highlights, shadows: a.shadows,
      contrast: 12, vibrance: 22, clarity: 15, sharpness: 35 }) },
  { id: 'portrait', label: 'Retrato', auto: true, values: (a) => ({
      exposure: a.exposure + 5, highlights: a.highlights - 10, shadows: a.shadows + 5,
      contrast: 8, temperature: 8, vibrance: 15, saturation: -5,
      clarity: -10, sharpness: 25, vignette: 25 }) },
  { id: 'vivid', label: 'Vívido', auto: true, values: (a) => ({
      exposure: a.exposure, highlights: a.highlights - 10, shadows: a.shadows + 10,
      contrast: 25, vibrance: 45, saturation: 5, clarity: 30, sharpness: 45 }) },
  { id: 'cinema', label: 'Cine', auto: true, values: (a) => ({
      exposure: a.exposure - 5, highlights: a.highlights - 20, shadows: a.shadows + 10,
      contrast: 22, temperature: -8, tint: 4, saturation: -18, vibrance: 10,
      clarity: 20, sharpness: 30, vignette: 35 }) },
  { id: 'bw', label: 'B/N', auto: true, values: (a) => ({
      exposure: a.exposure, highlights: a.highlights, shadows: a.shadows,
      contrast: 30, saturation: -100, clarity: 30, sharpness: 40, vignette: 25 }) },
];

// ---------- DOM ----------
const $ = (id) => document.getElementById(id);
const fileInput      = $('fileInput');
const uploadSection  = $('uploadSection');
const dropZone       = $('dropZone');
const workspace      = $('workspace');
const stageWrap      = $('stageWrap');
const stage          = $('stage');
const beforeCanvas   = $('beforeCanvas');
const afterCanvas    = $('afterCanvas');
const divider        = $('divider');
const busyEl         = $('busy');
const busyText       = $('busyText');
const imageInfo      = $('imageInfo');
const presetsEl      = $('presets');
const slidersEl      = $('sliders');
const autoCorrect    = $('autoCorrect');
const downloadBtn    = $('downloadBtn');
const resetBtn       = $('resetBtn');
const changeImageBtn = $('changeImageBtn');
const toastEl        = $('toast');

const beforeCtx = beforeCanvas.getContext('2d', { willReadFrequently: true });
const afterCtx  = afterCanvas.getContext('2d');

// Si esto se ejecuta, el JavaScript funciona: quitamos el aviso
$('jsWarning').remove();

// ---------- Estado ----------
const state = {
  file: null,
  fullCanvas: null,   // foto original a resolución completa (fuera de pantalla)
  previewData: null,  // ImageData de la vista previa original
  analysis: null,     // resultado de analyzeImage()
  values: {},         // valores actuales de los sliders
  preset: 'auto',
  split: 50,          // posición del corte antes/después (%)
  renderQueued: false,
};


/* ==========================================================
   1. INTERFAZ: sliders y estilos
   ========================================================== */

function buildControls() {
  // Agrupamos los sliders por sección (Luz, Color, Detalle, Efecto)
  const groups = [...new Set(SLIDERS.map((s) => s.group))];
  slidersEl.innerHTML = groups.map((g) => `
    <div class="group">
      <span class="group-title">${g}</span>
      ${SLIDERS.filter((s) => s.group === g).map((s) => `
        <div class="slider-row">
          <label for="sl-${s.id}">${s.label} <output id="out-${s.id}">0</output></label>
          <input type="range" id="sl-${s.id}" min="${s.min ?? -100}" max="100" value="0">
        </div>`).join('')}
    </div>`).join('');

  SLIDERS.forEach((s) => {
    const input = $(`sl-${s.id}`);
    input.addEventListener('input', () => {
      state.values[s.id] = Number(input.value);
      updateOutput(s.id);
      setActivePreset(null); // un ajuste manual ya no es un estilo "puro"
      scheduleRender();
    });
    // Doble clic: vuelve a 0
    input.addEventListener('dblclick', () => {
      input.value = 0;
      input.dispatchEvent(new Event('input'));
    });
  });

  presetsEl.innerHTML = PRESETS.map((p) =>
    `<button type="button" data-preset="${p.id}">${p.label}</button>`).join('');
  presetsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-preset]');
    if (btn) applyPreset(btn.dataset.preset);
  });
}

function updateOutput(id) {
  const v = state.values[id] || 0;
  $(`out-${id}`).textContent = v > 0 ? `+${v}` : `${v}`;
}

function syncSliders() {
  SLIDERS.forEach((s) => {
    $(`sl-${s.id}`).value = state.values[s.id] || 0;
    updateOutput(s.id);
  });
}

function setActivePreset(id) {
  state.preset = id;
  presetsEl.querySelectorAll('[data-preset]').forEach((b) =>
    b.classList.toggle('active', b.dataset.preset === id));
}

function applyPreset(id) {
  const preset = PRESETS.find((p) => p.id === id);
  if (!preset || !state.analysis) return;
  const vals = preset.values(state.analysis);
  // Limitamos cada valor al rango de su slider
  state.values = {};
  SLIDERS.forEach((s) => {
    state.values[s.id] = clamp(Math.round(vals[s.id] || 0), s.min ?? -100, 100);
  });
  autoCorrect.checked = preset.auto;
  syncSliders();
  setActivePreset(id);
  scheduleRender();
}

autoCorrect.addEventListener('change', () => {
  setActivePreset(null);
  scheduleRender();
});

resetBtn.addEventListener('click', () => applyPreset('original'));
changeImageBtn.addEventListener('click', () => fileInput.click());


/* ==========================================================
   2. CARGA DE LA FOTO
   ========================================================== */

fileInput.addEventListener('change', () => {
  loadFile(fileInput.files[0]);
  fileInput.value = '';
});

function loadFile(file) {
  if (!file) return;
  const typeOk = ACCEPTED_TYPES.includes(file.type) || (!file.type && ACCEPTED_EXT.test(file.name));
  if (!typeOk) {
    showToast(/hei[cf]/i.test(file.type + file.name)
      ? 'Las fotos HEIC no se pueden leer aquí. Expórtala como JPG.'
      : 'Formato no soportado. Usa JPG, PNG o WebP.');
    return;
  }

  const url = URL.createObjectURL(file);
  const img = new Image();

  img.onload = () => {
    const W = img.naturalWidth;
    const H = img.naturalHeight;

    // Original completo, fuera de pantalla (para la descarga)
    const full = document.createElement('canvas');
    full.width = W;
    full.height = H;
    full.getContext('2d').drawImage(img, 0, 0);
    URL.revokeObjectURL(url);

    // Copia reducida para la vista previa en tiempo real
    const s = Math.min(1, PREVIEW_MAX / Math.max(W, H));
    const pw = Math.round(W * s);
    const ph = Math.round(H * s);
    beforeCanvas.width = afterCanvas.width = pw;
    beforeCanvas.height = afterCanvas.height = ph;
    beforeCtx.imageSmoothingQuality = 'high';
    beforeCtx.drawImage(full, 0, 0, pw, ph);

    state.file = file;
    state.fullCanvas = full;
    state.previewData = beforeCtx.getImageData(0, 0, pw, ph);
    state.analysis = analyzeImage(state.previewData);

    imageInfo.textContent = `${W} × ${H} px`;
    uploadSection.hidden = true;
    workspace.hidden = false;
    fitToContainer();
    setSplit(50);

    // Arrancamos directamente con la mejora automática
    applyPreset('auto');
    if (window.innerWidth <= 860) stageWrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  img.onerror = () => {
    URL.revokeObjectURL(url);
    showToast('No se pudo leer la foto. Si es HEIC, expórtala como JPG.');
  };

  img.src = url;
}

/** Ajusta el tamaño visible para que la foto quepa sin deformarse. */
function fitToContainer() {
  if (!state.file) return;
  const maxW = stageWrap.clientWidth;
  const maxH = window.innerHeight * (window.innerWidth <= 860 ? 0.6 : 0.75);
  const s = Math.min(maxW / beforeCanvas.width, maxH / beforeCanvas.height);
  stage.style.width = `${Math.round(beforeCanvas.width * s)}px`;
  stage.style.height = `${Math.round(beforeCanvas.height * s)}px`;
}
window.addEventListener('resize', fitToContainer);

/* Arrastrar y soltar / pegar */
['dragenter', 'dragover'].forEach((t) => document.addEventListener(t, (e) => {
  e.preventDefault();
  dropZone.classList.add('dragover');
}));
['dragleave', 'drop'].forEach((t) => document.addEventListener(t, () => dropZone.classList.remove('dragover')));
document.addEventListener('drop', (e) => {
  e.preventDefault();
  loadFile(e.dataTransfer.files[0]);
});
document.addEventListener('paste', (e) => {
  const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
  if (f) loadFile(f);
});


/* ==========================================================
   3. ANÁLISIS AUTOMÁTICO
   Mira el histograma de la foto para decidir niveles, balance de
   blancos, exposición, sombras y altas luces.
   ========================================================== */

function analyzeImage(imageData) {
  const d = imageData.data;
  const total = d.length / 4;
  const hist = new Uint32Array(256);
  let sr = 0, sg = 0, sb = 0, n = 0;

  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const l = (0.299 * r + 0.587 * g + 0.114 * b) | 0;
    hist[l]++;
    // Para el balance de blancos ignoramos negros y blancos quemados
    if (l > 25 && l < 230) { sr += r; sg += g; sb += b; n++; }
  }

  // Percentil del histograma de luminancia (0..1)
  const percentile = (p) => {
    let acc = 0;
    const target = total * p;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= target) return i / 255;
    }
    return 1;
  };

  // Niveles: estiramos el rango, pero sin pasarnos (evita colores raros)
  const bp = Math.min(percentile(0.005), 0.1);
  const wp = Math.max(percentile(0.995), 0.88);

  // Balance de blancos tipo "mundo gris", aplicado al 60 % y limitado
  let wb = [1, 1, 1];
  if (n > 0) {
    const avg = (sr + sg + sb) / (3 * n);
    wb = [sr, sg, sb].map((s) => clamp(1 + (avg / (s / n) - 1) * 0.6, 0.88, 1.12));
  }

  // Luminosidad media tras los niveles → corrección de exposición
  let sum = 0, dark = 0, bright = 0;
  for (let i = 0; i < 256; i++) {
    sum += hist[i] * clamp((i / 255 - bp) / (wp - bp), 0, 1);
    if (i < 45) dark += hist[i];
    if (i > 225) bright += hist[i];
  }
  const mean = sum / total;
  const ev = clamp(Math.log2(0.46 / Math.max(mean, 0.05)) * 0.6, -0.6, 0.8);

  return {
    bp, wp, wb,
    exposure: Math.round((ev / MAX_EV) * 100),
    shadows: Math.round(clamp((dark / total) * 150, 0, 40)),
    highlights: -Math.round(clamp((bright / total) * 200, 0, 40)),
  };
}


/* ==========================================================
   4. PROCESADO
   ========================================================== */

/**
 * Curva de tono precalculada (LUT): para cada valor 0..255 de un canal
 * guardamos su valor final. Así el bucle por píxel es solo una consulta.
 */
function buildToneLUT(v, levels) {
  const lut = new Uint8ClampedArray(256);
  const bp = levels ? levels.bp : 0;
  const wp = levels ? levels.wp : 1;
  const gain = 2 ** ((v.exposure / 100) * MAX_EV);
  const sh = v.shadows / 100;
  const hl = v.highlights / 100;
  const c = v.contrast / 100;

  for (let i = 0; i < 256; i++) {
    let x = clamp((i / 255 - bp) / (wp - bp), 0, 1);  // niveles

    // Exposición en luz lineal, con "hombro" suave para no quemar las luces
    let lin = x ** 2.2 * gain;
    if (lin > 0.8) lin = 0.8 + 0.2 * (1 - Math.exp(-(lin - 0.8) / 0.2));
    x = lin ** (1 / 2.2);

    x += sh * x * (1 - x) * (1 - x);   // sombras: actúa sobre todo en la parte oscura
    x += hl * x * x * (1 - x);         // altas luces: actúa en la parte clara
    x = clamp(x, 0, 1);

    // Contraste: curva en S suave (o aplanado si es negativo)
    x = c >= 0
      ? x + (x * x * (3 - 2 * x) - x) * c
      : 0.5 + (x - 0.5) * (1 + c * 0.5);

    lut[i] = x * 255;
  }
  return lut;
}

/**
 * Aplica toda la cadena a un ImageData y devuelve uno nuevo.
 * Sirve igual para la vista previa y para la resolución completa.
 */
function processImage(src, v, useAuto, analysis) {
  const { width: w, height: h } = src;
  const s = src.data;
  const out = new ImageData(w, h);
  const o = out.data;
  const lum = new Float32Array(w * h);

  // --- 1. Balance de blancos: automático × temperatura/tinte ---
  const wb = useAuto ? analysis.wb : [1, 1, 1];
  const t = v.temperature / 100;
  const tn = v.tint / 100;
  const mr = wb[0] * (1 + t * 0.2);
  const mg = wb[1] * (1 - tn * 0.15);
  const mb = wb[2] * (1 - t * 0.2);

  // --- 2. Curva de tono ---
  const lut = buildToneLUT(v, useAuto ? analysis : null);

  // --- 3. Color ---
  const sat = 1 + v.saturation / 100;
  const vib = (v.vibrance / 100) * 0.8;

  for (let i = 0, k = 0; i < s.length; i += 4, k++) {
    let r = lut[Math.min(255, s[i] * mr) | 0];
    let g = lut[Math.min(255, s[i + 1] * mg) | 0];
    let b = lut[Math.min(255, s[i + 2] * mb) | 0];

    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    // La intensidad (vibrance) satura más lo que está poco saturado: respeta la piel
    const s0 = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    const f = sat * (1 + vib * (1 - s0));
    r = l + (r - l) * f;
    g = l + (g - l) * f;
    b = l + (b - l) * f;

    o[i] = r; o[i + 1] = g; o[i + 2] = b; o[i + 3] = s[i + 3];
    lum[k] = 0.299 * o[i] + 0.587 * o[i + 1] + 0.114 * o[i + 2];
  }

  // --- 4 y 5. Detalle y viñeta ---
  const cl = (v.clarity / 100) * 0.8;
  const sp = (v.sharpness / 100) * 1.5;
  const vg = v.vignette / 100;
  if (!cl && !sp && !vg) return out;

  // Los radios dependen del tamaño, para que la vista previa y la
  // descarga a resolución completa se vean igual.
  const long = Math.max(w, h);
  const blurClarity = cl ? boxBlur(boxBlur(lum, w, h, Math.max(2, Math.round(long * 0.012))), w, h, Math.max(2, Math.round(long * 0.012))) : null;
  const blurSharp = sp ? boxBlur(lum, w, h, Math.max(1, Math.round(long / 1500))) : null;

  const cx = w / 2;
  const cy = h / 2;

  for (let y = 0, k = 0; y < h; y++) {
    const ny = (y - cy) / cy;
    for (let x = 0; x < w; x++, k++) {
      const i = k * 4;
      let d = 0;

      if (cl) {
        // Claridad: contraste local, sobre todo en tonos medios (evita halos)
        const m = lum[k] / 255;
        d += cl * (lum[k] - blurClarity[k]) * (1 - (2 * m - 1) ** 2);
      }
      if (sp) {
        // Nitidez: máscara de enfoque; ignora diferencias mínimas (ruido)
        let e = lum[k] - blurSharp[k];
        const a = Math.abs(e);
        if (a < 3) e *= a / 3;
        d += sp * e;
      }

      let f = 1;
      if (vg) {
        const nx = (x - cx) / cx;
        let q = clamp(((nx * nx + ny * ny) / 2 - 0.15) / 0.85, 0, 1);
        q = q * q * (3 - 2 * q);
        f = 1 - vg * 0.55 * q;
      }

      o[i]     = (o[i] + d) * f;
      o[i + 1] = (o[i + 1] + d) * f;
      o[i + 2] = (o[i + 2] + d) * f;
    }
  }
  return out;
}

/** Desenfoque de caja separable (horizontal + vertical), O(n) sea cual sea el radio. */
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const inv = 1 / (2 * r + 1);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[row + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc * inv;
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc * inv;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/** Repinta la vista previa como mucho una vez por fotograma. */
function scheduleRender() {
  if (state.renderQueued || !state.previewData) return;
  state.renderQueued = true;
  requestAnimationFrame(() => {
    state.renderQueued = false;
    const result = processImage(state.previewData, currentValues(), autoCorrect.checked, state.analysis);
    afterCtx.putImageData(result, 0, 0);
  });
}

function currentValues() {
  const v = {};
  SLIDERS.forEach((s) => { v[s.id] = state.values[s.id] || 0; });
  return v;
}


/* ==========================================================
   5. COMPARADOR ANTES / DESPUÉS
   ========================================================== */

function setSplit(pct) {
  state.split = clamp(pct, 0, 100);
  afterCanvas.style.clipPath = `inset(0 0 0 ${state.split}%)`;
  divider.style.left = `${state.split}%`;
}

let dragging = false;
function splitFromEvent(e) {
  const r = stage.getBoundingClientRect();
  setSplit(((e.clientX - r.left) / r.width) * 100);
}
stage.addEventListener('pointerdown', (e) => {
  dragging = true;
  stage.setPointerCapture(e.pointerId);
  splitFromEvent(e);
});
stage.addEventListener('pointermove', (e) => { if (dragging) splitFromEvent(e); });
['pointerup', 'pointercancel'].forEach((t) => stage.addEventListener(t, () => { dragging = false; }));


/* ==========================================================
   6. DESCARGA A RESOLUCIÓN COMPLETA
   ========================================================== */

downloadBtn.addEventListener('click', downloadImage);

async function downloadImage() {
  if (!state.file) return;
  downloadBtn.disabled = true;
  busyText.textContent = 'Revelando la foto a resolución completa…';
  busyEl.hidden = false;
  await new Promise((r) => setTimeout(r, 50)); // deja pintar el aviso

  try {
    const full = state.fullCanvas;
    const src = full.getContext('2d').getImageData(0, 0, full.width, full.height);
    const result = processImage(src, currentValues(), autoCorrect.checked, state.analysis);

    const outCanvas = document.createElement('canvas');
    outCanvas.width = full.width;
    outCanvas.height = full.height;
    outCanvas.getContext('2d').putImageData(result, 0, 0);

    // PNG se queda en PNG; lo demás sale como JPG de alta calidad
    const type = state.file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise((r) => outCanvas.toBlob(r, type, 0.95));
    if (!blob) throw new Error('toBlob devolvió null');

    const ext = blob.type === 'image/png' ? 'png' : 'jpg';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${state.file.name.replace(/\.[^.]+$/, '')}-pro.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    showToast('Foto descargada');
  } catch (err) {
    console.error(err);
    showToast('No se pudo generar la foto. Prueba con una imagen más pequeña.');
  } finally {
    busyEl.hidden = true;
    downloadBtn.disabled = false;
  }
}


/* ==========================================================
   7. UTILIDADES
   ========================================================== */

function clamp(v, min, max) {
  return Math.min(Math.max(v, min), max);
}

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2400);
}

buildControls();
