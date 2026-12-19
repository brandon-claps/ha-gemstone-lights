/*
 * Gemstone pattern card for Home Assistant.
 *
 * Browse the Gemstone library by folder, see each pattern's colors and an
 * animated preview drawn from its own settings, and play it on the lights.
 * The previews are drawn here from the pattern data; they approximate the
 * controller's animations and are not a copy of the vendor's renderer.
 */

const CARD_VERSION = "1.8.2.7";
const DOMAIN = "gemstone_lights";

// ---------------------------------------------------------------- colors
// The controller packs colors as R | G << 8 | B << 16 | W << 24.
const OFF = [0, 0, 0, 0];
const unpack = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const isOff = (c) => c[0] + c[1] + c[2] + c[3] < 1;
const mix = (a, b, f) => a.map((v, i) => v + (b[i] - v) * f);
const scale = (c, k) => c.map((v) => v * k);
// On screen the white LED reads as warm white.
function toRgb(c) {
  const [r, g, b, w] = c;
  return [Math.min(255, r + w), Math.min(255, g + w * 0.86), Math.min(255, b + w * 0.62)];
}
const css = (c) => {
  const [r, g, b] = toRgb(c);
  return `rgb(${r | 0},${g | 0},${b | 0})`;
};
const argbCss = (v, alpha) =>
  `rgba(${(v >>> 16) & 255},${(v >>> 8) & 255},${v & 255},${alpha})`;

function colorName(c) {
  if (isOff(c)) return "Off";
  const [r, g, b, w] = c;
  // The fourth LED is a warm-white chip; mixed with a color it pales it.
  if (w && r + g + b === 0) return w < 40 ? "Dim warm white" : "Warm white";
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  let name;
  if (mx - mn < 40) {
    if (w) return mx > 200 ? "Bright white" : "Soft white";
    name = mx > 200 ? "White" : "Gray";
  }
  else {
    let h =
      mx === r ? ((g - b) / (mx - mn)) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4;
    h = (h * 60 + 360) % 360;
    name =
      h < 15 ? "Red" : h < 40 ? "Orange" : h < 70 ? "Yellow" : h < 160 ? "Green" : h < 200 ? "Aqua"
        : h < 255 ? "Blue" : h < 290 ? "Purple" : h < 335 ? "Pink" : "Red";
    if (mn > 120 || w >= 60) name = `Pale ${name.toLowerCase()}`;
  }
  return name;
}

// ---------------------------------------------------------------- pattern settings
function param(pt, names, fallback) {
  const wanted = (Array.isArray(names) ? names : [names]).map((n) => n.toLowerCase());
  for (const [key, entry] of Object.entries(pt.extraParameters || {})) {
    if (key === "version" || !entry || typeof entry !== "object") continue;
    if (wanted.includes(String(entry.name).toLowerCase()) && Number.isFinite(entry.value)) return entry.value;
  }
  return fallback;
}
// The repeating run of colors that pixel patterns lay down light by light.
function unitOf(pt, cols) {
  const on = param(pt, "On Length", null);
  if (on !== null) {
    const off = param(pt, "Off Length", 0);
    return cols.flatMap((c) => [...Array(Math.max(1, on)).fill(c), ...Array(Math.max(0, off)).fill(OFF)]);
  }
  const len = param(pt, "Length", null);
  if (len !== null && ["motionless", "accent", "chase", "marquee"].includes(pt.animation)) {
    return cols.flatMap((c) => Array(Math.max(1, len)).fill(c));
  }
  return cols;
}

// ---------------------------------------------------------------- animations
// Grouped the way Gemstone's own demos behave:
//  pixel patterns repeat the color list light by light;
//  "one color at a time" effects light the whole run in one color, then the next;
//  block effects move wide sections of each color along the run;
//  spark effects are small moving lights over the background color.
function hash(i, s = 0) {
  const x = Math.sin(i * 127.1 + s * 311.7) * 43758.5453;
  return x - Math.floor(x);
}
const frac = (x) => x - Math.floor(x);
const ease = (f) => f * f * (3 - 2 * f);
const cyc = (list, x) => list[((Math.floor(x) % list.length) + list.length) % list.length];
const smoothAt = (list, x) => mix(cyc(list, x), cyc(list, Math.floor(x) + 1), frac(x));

// Gemstone's direction values, as its own demo patterns name them
// (Right -->, Left <--, Out <-->, In --><--, In and out <><>). 4 is unnamed.
const DIRECTIONS = [
  [0, "Right"],
  [1, "Left"],
  [3, "In"],
  [2, "Out"],
  [5, "In and out"],
];
const DIRECTION_NAMES = new Map(DIRECTIONS);

// Draw one frame, folding the run in half for the In and Out directions.
function frame(pt, t, N) {
  const dir = pt.direction || 0;
  if (dir === 1) return frameLine(pt, t, N, -1);
  if (dir !== 2 && dir !== 3 && dir !== 5) return frameLine(pt, t, N, 1);
  // In and out swaps between the two every few seconds.
  const mode = dir === 5 ? (Math.floor(t / 4) % 2 === 0 ? 2 : 3) : dir;
  const half = Math.ceil(N / 2);
  const base = frameLine(pt, t, half, 1);
  const mid = (N - 1) / 2;
  const out = new Array(N);
  for (let j = 0; j < N; j++) {
    const k = Math.min(half - 1, Math.floor(Math.abs(j - mid)));
    out[j] = base[mode === 2 ? k : half - 1 - k];
  }
  return out;
}

function frameLine(pt, t, N, d) {
  const all = (pt.colors || []).map(unpack);
  const litList = all.filter((c) => !isOff(c));
  const lit = litList.length ? litList : [[0, 0, 0, 255]];
  const cols = all.length ? all : lit;
  const n = lit.length;
  const bg = unpack(pt.backgroundColor || 0);
  const speed = Number.isFinite(pt.speed) ? pt.speed : 128;
  const v = 2 + (speed / 255) * 28; // lights per second for moving effects
  const per = 0.6 + 3.4 * (1 - speed / 255); // seconds per color for cycling effects
  const ci = t / per;
  const bw = Math.max(5, Math.min(30, Math.round(N / (n * 1.5))));
  const unit = unitOf(pt, cols);
  const out = new Array(N).fill(bg);
  const at = (j) => (d > 0 ? j : N - 1 - j);
  const pix = (j, x) => {
    const c = cyc(unit, x);
    out[j] = isOff(c) ? bg : c;
  };
  const block = (x, w = bw) => cyc(lit, Math.floor(x / w));

  switch (pt.animation) {
    // ---- pixel patterns
    case "motionless":
    case "accent":
      for (let j = 0; j < N; j++) pix(j, j);
      break;
    case "chase":
      for (let j = 0; j < N; j++) pix(j, j - d * Math.floor((v * t) / 2));
      break;
    case "sway": {
      const s = Math.round(2 * Math.sin((t * v) / 8));
      for (let j = 0; j < N; j++) pix(j, j + s);
      break;
    }
    case "marquee": {
      const fill = (N / v) * 2;
      const edge = Math.min(N, ((t % (fill + 3 * per)) / fill) * N);
      for (let j = 0; j < N; j++) if (at(j) >= N - edge) pix(j, j);
      break;
    }
    case "multipulse": {
      const k = 0.5 - 0.5 * Math.cos(2 * Math.PI * ci);
      for (let j = 0; j < N; j++) {
        const c = cyc(unit, j);
        out[j] = isOff(c) ? bg : mix(bg, c, k);
      }
      break;
    }

    // ---- one color at a time
    case "fade":
    case "isofade": {
      const on = param(pt, "On Length", 1);
      const off = pt.animation === "isofade" ? param(pt, "Off Length", 0) : 0;
      for (let j = 0; j < N; j++) {
        if (j % (on + off) >= on) continue;
        const i = Math.floor(ci);
        const f = ease(Math.max(0, (frac(ci) - 0.35) / 0.65));
        out[j] = mix(cyc(lit, i), cyc(lit, i + 1), f);
      }
      break;
    }
    case "pulse": {
      const k = Math.pow(Math.sin(Math.PI * frac(ci)), 1.5);
      const c = cyc(lit, ci);
      for (let j = 0; j < N; j++) out[j] = mix(bg, c, k);
      break;
    }
    case "flicker": {
      const c = cyc(lit, ci);
      const s = Math.floor(t * 14);
      for (let j = 0; j < N; j++) out[j] = scale(c, 0.45 + 0.55 * hash(j, s));
      break;
    }
    case "around": {
      const i = Math.floor(ci);
      const edge = Math.min(1, frac(ci) / 0.25) * N;
      for (let j = 0; j < N; j++) out[j] = at(j) < edge ? cyc(lit, i) : cyc(lit, i - 1);
      break;
    }
    case "starry": {
      const c = cyc(lit, ci / 2);
      for (let j = 0; j < N; j++) {
        const k = Math.pow(Math.max(0, Math.sin(2 * Math.PI * ((t * (0.4 + hash(j)) * v) / 25 + hash(j, 3)))), 4);
        out[j] = mix(bg, c, k);
      }
      break;
    }
    case "spotlight": {
      const s = Math.floor(ci);
      const c = cyc(lit, s);
      const mid = 6 + hash(s, 1) * (N - 12);
      const k = Math.sin(Math.PI * frac(ci));
      for (let j = 0; j < N; j++) if (Math.abs(j - mid) < N * 0.08) out[j] = mix(bg, c, k);
      break;
    }

    // ---- moving blocks
    case "smooth": {
      const len = param(pt, ["Length", "Color Length"], bw);
      const gap = param(pt, ["SECTION_SPACING", "Spacing"], 2);
      for (let j = 0; j < N; j++) {
        const x = at(j) + v * t * 0.6;
        const k = Math.floor(x / (len + gap));
        out[j] = x - k * (len + gap) < len ? cyc(lit, k) : bg;
      }
      break;
    }
    case "pyramid_chase": {
      const len = param(pt, "Color Length", bw);
      const ramp = Math.max(1, param(pt, "Pyramid Length", len) / 2);
      const base = param(pt, "Pyramid Base Brightness", 15) / 100;
      for (let j = 0; j < N; j++) {
        const x = at(j) + v * t * 0.6;
        const k = Math.floor(x / len);
        const f = x - k * len;
        const edge = Math.min(f, len - 1 - f);
        out[j] = scale(cyc(lit, k), base + (1 - base) * Math.min(1, (edge + 1) / ramp));
      }
      break;
    }
    case "stretch": {
      const w = bw * (0.6 + 0.8 * (0.5 + 0.5 * Math.sin((t * v) / 25)));
      for (let j = 0; j < N; j++) out[j] = block(at(j) + v * t * 0.4, w);
      break;
    }
    case "gradient":
      for (let j = 0; j < N; j++) out[j] = smoothAt(lit, (at(j) + v * t * 0.4) / (bw * 1.5));
      break;
    case "gradient_wave":
      for (let j = 0; j < N; j++) {
        const x = (at(j) + v * t * 0.6) / bw;
        const f = frac(x);
        out[j] = f < 0.5 ? cyc(lit, x) : mix(cyc(lit, x), cyc(lit, Math.floor(x) + 1), ease((f - 0.5) / 0.5));
      }
      break;
    case "spectrum": {
      const g = Math.max(1, param(pt, "Gradient Length", 10));
      const s = Math.max(0, param(pt, "Solid Length", 0));
      for (let j = 0; j < N; j++) {
        const x = (at(j) + v * t * 0.5) / (g + s);
        const i = Math.floor(x);
        const f = (frac(x) * (g + s) - s) / g;
        out[j] = f <= 0 ? cyc(lit, i) : mix(cyc(lit, i), cyc(lit, i + 1), f);
      }
      break;
    }
    case "wave": {
      const len = param(pt, "Length", 18);
      const tail = param(pt, "Tail Brightness", 90) / 255;
      for (let j = 0; j < N; j++) {
        const k = 0.5 + 0.5 * Math.sin(2 * Math.PI * (at(j) / Math.max(4, len) - (t * v) / 30));
        out[j] = scale(block(at(j) + v * t * 0.3), tail + (1 - tail) * k);
      }
      break;
    }
    case "flow":
      for (let j = 0; j < N; j++) {
        const c = smoothAt(cols, (at(j) - v * t) / 4);
        out[j] = isOff(c) ? bg : c;
      }
      break;
    case "tremor": {
      const amp = param(pt, ["Intensity Percentage", "Intensity %"], 70) / 20;
      const s = amp * (Math.sin(t * v * 0.9) + 0.6 * Math.sin(t * v * 2.3));
      for (let j = 0; j < N; j++) out[j] = block(j + s);
      break;
    }
    case "pacman": {
      const L = Math.round(N * 0.5);
      const U = L + Math.round(N * 0.3);
      for (let j = 0; j < N; j++) {
        const x = at(j) - v * t;
        const k = Math.floor(x / U);
        if (x - k * U < L) out[j] = cyc(lit, -k);
      }
      break;
    }
    case "glitter": {
      const s = Math.floor((t * v) / 3);
      const active = param(pt, "Active Light %", 10) / 100;
      const invert = param(pt, "Invert", 0) === 1;
      for (let j = 0; j < N; j++) {
        const base = smoothAt(lit, j / (N / n));
        const sparkle = hash(j, s) < active;
        out[j] = sparkle !== invert ? mix(base, cyc(lit, j / (N / n) + 1), 0.85) : base;
      }
      break;
    }

    // ---- sparks
    case "ghost":
      for (let g = 0; g < 2; g++) {
        const pos = frac(v * t * 0.015 + g / 2) * (N + 16) - 8;
        const c = cyc(lit, g);
        for (let j = 0; j < N; j++) {
          const k = Math.exp(-Math.pow((at(j) - pos) / 3, 2));
          if (k > 0.02) out[j] = mix(out[j], c, k);
        }
      }
      break;
    case "eyeball": {
      const outer = Math.max(1, param(pt, "Outer Eye Size", 4));
      const inner = Math.max(0, Math.min(outer, param(pt, "Inner Eye Size", 2)));
      const pupil = Math.max(0, Math.min(inner || outer, param(pt, "Pupil Size", 1)));
      const gap = Math.max(0, param(pt, "Spacing", 2));
      const outerColor = unpack(param(pt, "Outer Eye Color", 16777215));
      const pupilColor = unpack(param(pt, "Pupil Color", 0));
      const pair = outer * 2 + gap;
      const stride = pair + Math.max(6, pair);
      for (let e = 0; e * stride + pair <= N; e++) {
        if (frac(t / (per * 2) + hash(e, 4)) < 0.06) continue; // blinking
        const look = Math.round(Math.sin((t * v) / 30 + e) * Math.max(0, (inner - pupil) / 2));
        for (let side = 0; side < 2; side++) {
          const start = e * stride + side * (outer + gap);
          for (let k = 0; k < outer; k++) out[start + k] = outerColor;
          const i0 = start + Math.floor((outer - inner) / 2);
          for (let k = 0; k < inner; k++) out[i0 + k] = cyc(lit, e);
          const p0 = start + Math.floor((outer - pupil) / 2) + look;
          for (let k = 0; k < pupil; k++) if (p0 + k >= start && p0 + k < start + outer) out[p0 + k] = pupilColor;
        }
      }
      break;
    }
    case "glitch": {
      const s = Math.floor((t * v) / 4);
      for (let j = 0; j < N; j++) {
        const seg = Math.floor(j / 6);
        if (hash(seg, s) > 0.86) out[j] = scale(cyc(lit, hash(seg, s + 7) * 97), 0.85);
      }
      break;
    }
    case "stack": {
      const stacked = Math.floor(((t * v) / 3) % (N + 12));
      const room = N - Math.min(N, stacked);
      for (let j = 0; j < N; j++) if (at(j) >= room) out[j] = cyc(lit, N - 1 - at(j));
      if (room > 0) out[at(Math.floor((t * v * 4) % room))] = cyc(lit, stacked);
      break;
    }
    case "fireworks": {
      const count = Math.max(1, Math.min(8, param(pt, ["Firework Count", "Maximum Count"], 2)));
      const rocket = unpack(param(pt, "Rocket Color", 4294967295));
      const travel = Math.max(0.1, Math.min(0.9, param(pt, "Rocket Travel %", 30) / 100));
      for (let f = 0; f < count; f++) {
        const tt = t / (per * 1.6) + f / count;
        const k = Math.floor(tt);
        const age = frac(tt);
        const mid = 8 + hash(k, f) * (N - 16);
        const from = hash(k, f + 9) > 0.5 ? 0 : N - 1;
        if (age < travel) {
          out[Math.round(from + ((mid - from) * age) / travel)] = rocket;
        } else {
          const a = (age - travel) / (1 - travel);
          const r = 1 + a * 12;
          const c = cyc(lit, k + f);
          for (let j = Math.max(0, Math.floor(mid - r)); j <= Math.min(N - 1, mid + r); j++) {
            out[j] = mix(out[j], c, (1 - a) * (0.6 + 0.4 * hash(j, Math.floor(t * 20))));
          }
        }
      }
      break;
    }
    default:
      for (let j = 0; j < N; j++) pix(j, j - d * Math.floor((v * t) / 2));
  }
  const k = (Number.isFinite(pt.brightness) ? pt.brightness : 255) / 255;
  return out.map((c) => scale(c || OFF, k));
}

// ---------------------------------------------------------------- icons
// Our own line drawings, one per animation type.
const ICONS = {
  motionless: '<path d="M3 12h18"/><circle cx="6" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="18" cy="12" r="2" fill="currentColor"/>',
  accent: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
  ghost: '<path d="M6 20v-9a6 6 0 0 1 12 0v9l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5z"/><circle cx="10" cy="11" r=".8"/><circle cx="14" cy="11" r=".8"/>',
  eyeball: '<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.8"/>',
  starry: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.8z"/>',
  glitter: '<path d="M12 4v5M12 15v5M4 12h5M15 12h5M7 7l2 2M15 15l2 2M17 7l-2 2M9 15l-2 2"/>',
  flicker: '<path d="M13 3L6 13h5l-1 8 7-10h-5z"/>',
  stack: '<path d="M12 4l9 5-9 5-9-5z"/><path d="M3 14l9 5 9-5"/>',
  pyramid_chase: '<path d="M12 4l9 16H3z"/>',
  pulse: '<path d="M3 12h4l2-5 3 10 2-7 2 2h5"/>',
  multipulse: '<path d="M3 12h3l2-4 2 8 2-8 2 8 2-4h5"/>',
  tremor: '<path d="M3 12h3l1.5-3 2 6 2-8 2 9 2-6 1.5 2H21"/>',
  chase: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M18 3v4h-4"/>',
  around: '<path d="M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3"/><path d="M18 3v4h-4M6 21v-4h4"/>',
  pacman: '<path d="M20 7.5A9 9 0 1 0 20 16.5L12 12z"/>',
  fade: '<circle cx="9.5" cy="12" r="6"/><circle cx="14.5" cy="12" r="6"/>',
  isofade: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
  wave: '<path d="M3 9c3-3 6 3 9 0s6 3 9 0M3 15c3-3 6 3 9 0s6 3 9 0"/>',
  sway: '<path d="M3 12c3-5 6 5 9 0s6 5 9 0"/>',
  flow: '<path d="M3 8h18M3 12h18M3 16h18"/>',
  gradient: '<path d="M12 3.5s6 6.8 6 10.5a6 6 0 0 1-12 0c0-3.7 6-10.5 6-10.5z"/>',
  gradient_wave: '<path d="M12 3.5s6 6.8 6 10.5a6 6 0 0 1-12 0c0-3.7 6-10.5 6-10.5z"/><path d="M8.5 14c1.2-1 2.3 1 3.5 0s2.3 1 3.5 0"/>',
  smooth: '<rect x="3" y="9" width="5" height="6" rx="1"/><rect x="10" y="9" width="5" height="6" rx="1"/><path d="M17 12h4"/>',
  marquee: '<rect x="4" y="4" width="16" height="16" rx="3" stroke-dasharray="4 3"/>',
  fireworks: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/>',
  spotlight: '<path d="M8 4h8l-2 6h-4z"/><path d="M10 10l-4 10h12l-4-10"/>',
  stretch: '<path d="M3 12h18M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
  glitch: '<path d="M3 15l4-6 3 4 4-8 3 9 4-5"/>',
  spectrum: '<path d="M4 17a8 8 0 0 1 16 0M7.5 17a4.5 4.5 0 0 1 9 0"/>',
};
const icon = (a) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${Object.hasOwn(ICONS, a) ? ICONS[a] : ICONS.chase}</svg>`;
const PLAY = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>';

// Folder icons arrive as emoji names; show the emoji itself.
const EMOJI = {
  office_building: "🏢", usa: "🇺🇸", stethoscope: "🩺", oncoming_police_car: "🚔", rainbow_flag: "🏳️‍🌈",
  feather: "🪶", military_helmet: "🪖", sports_medal: "🏅", ukraine_strong: "💙", light_bulb: "💡",
  bright_button: "🔆", white_heart: "🤍", amazing_motionless: "💡", amazing_multi_brightness: "🔅",
  framed_picture: "🖼️", maple_leaf: "🍁", red_paper_lantern: "🏮", christmas_tree: "🎄", candle: "🕯️",
  movie_camera: "🎥", cinco_de_mayo: "🇲🇽", diya_lamp: "🪔", rabbit_face: "🐰", "jack-o-lantern": "🎃",
  ghost: "👻", wrapped_gift: "🎁", black_heart: "🖤", performing_arts: "🎭", bouquet: "💐", hibiscus: "🌺",
  four_leaf_clover: "🍀", turkey: "🦃", heart_with_arrow: "💘", artist_palette: "🎨", fog: "🌫️",
  fallen_leaf: "🍂", sparkler: "🎇", hindu_temple: "🛕", new_moon: "🌑", white_circle: "⚪", sparkles: "✨",
  party_popper: "🎉", card_index_dividers: "🗂️", sun_behind_small_cloud: "🌤️", water_wave: "🌊",
  lollipop: "🍭", snowflake: "❄️", lipstick: "💄", castle: "🏰", superhero: "🦸", dog_face: "🐶",
  spider: "🕷️", milky_way: "🌌", guitar: "🎸", magic_wand: "🪄", american_football: "🏈",
  graduation_cap: "🎓", racing_car: "🏎️", soccer_ball: "⚽", baseball: "⚾", basketball: "🏀",
  ice_hockey: "🏒", star: "⭐", heart: "❤️", fire: "🔥",
};
const CATEGORIES = [
  ["holidays", "Holidays"],
  ["everyday", "Everyday"],
  ["other", "More styles"],
  ["sports", "Sports"],
  ["pop-culture", "Pop culture"],
  ["awareness", "Awareness"],
  ["countries", "Countries"],
];

const pretty = (a) => (a || "pattern").replace(/_/g, " ").replace(/^./, (s) => s.toUpperCase());
// Plain words for the controller's 0–255 settings.
const speedPct = (v) => `${Math.round(((Number.isFinite(v) ? v : 128) / 255) * 100)}%`;
const brightnessPct = (v) => `${Math.round(((Number.isFinite(v) ? v : 255) / 255) * 100)}%`;
// Effects that never move, so their speed setting does nothing.
const STILL = new Set(["motionless", "accent"]);
const directionWord = (v) => DIRECTION_NAMES.get(v || 0) || "";
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const SMOOTH = new Set(["fade", "isofade", "gradient", "gradient_wave", "flow", "smooth", "spectrum"]);

function colorBar(pt) {
  const cols = (pt.colors || []).map(unpack);
  const segs = !cols.length
    ? ""
    : SMOOTH.has(pt.animation) && cols.length > 1
      ? `<span style="background:linear-gradient(90deg,${cols.map(css).join(",")})"></span>`
      : cols.map((c) => `<span style="background:${isOff(c) ? "#111" : css(c)}"></span>`).join("");
  const bg = unpack(pt.backgroundColor || 0);
  const dot = isOff(bg) ? "" : `<span class="dot" title="Background color" style="background:${css(bg)}"></span>`;
  return `<div class="colorbar"><div class="segs">${segs}</div>${dot}</div>`;
}
function runs(list) {
  const out = [];
  for (const c of list) {
    const last = out[out.length - 1];
    if (last && last.c.join() === c.join()) last.n += 1;
    else out.push({ c, n: 1 });
  }
  return out;
}
const libraryCache = new Map();

// ---------------------------------------------------------------- pattern editor
const MY_FOLDER = "__own";
const ANIMS = [
  ["motionless", "Steady colors, no movement"],
  ["accent", "Steady colors with dark spacing between them"],
  ["chase", "The color sequence slides along the roofline"],
  ["marquee", "Theater-marquee lights stepping along"],
  ["sway", "Colors rock back and forth"],
  ["multipulse", "Lights pulse brighter and dimmer in place"],
  ["fade", "The whole roofline fades from one color to the next"],
  ["isofade", "One color at a time fades in and out, with dark spacing"],
  ["pulse", "The whole roofline breathes one color at a time"],
  ["flicker", "The whole roofline flickers between colors"],
  ["around", "Each color wipes quickly across the whole roofline"],
  ["starry", "Stars twinkle over the background color"],
  ["spotlight", "A bright spotlight sweeps along"],
  ["smooth", "Wide color blocks glide along with dark gaps"],
  ["pyramid_chase", "Blocks that brighten toward the middle chase along"],
  ["stretch", "Color blocks stretch and shrink"],
  ["gradient", "Smoothly blended colors drift along"],
  ["gradient_wave", "Blended colors roll along like a wave"],
  ["wave", "Waves of color with fading tails"],
  ["flow", "Colors flow smoothly into each other along the roofline"],
  ["tremor", "Color blocks jitter and shake"],
  ["pacman", "A long block of color travels, then a dark gap"],
  ["glitter", "Steady colors with sparkles"],
  ["ghost", "A soft glowing blob drifts over the background"],
  ["eyeball", "Eyes open and look around"],
  ["glitch", "Random glitchy flashes"],
  ["stack", "Lights shoot along and pile up at the end"],
  ["fireworks", "Rockets shoot up and burst"],
  ["spectrum", "A rainbow-style spread of the colors"],
];
const ANIM_NAMES = new Set(ANIMS.map((a) => a[0]));
const WARM = { kind: "warm" };
const GAP = { kind: "off" };
const hex2 = (n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0");
const hexOf = (c) => {
  const [r, g, b] = toRgb(c);
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
};
const parseHex = (h) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(h).trim());
  return m ? m[1].toLowerCase() : null;
};
const packHex = (h) => {
  const v = parseInt(h, 16);
  return (((v >> 16) & 255) | (((v >> 8) & 255) << 8) | ((v & 255) << 16)) >>> 0;
};
// One draft color: an RGB hex, the warm-white LED, or a dark gap.
function draftColorValue(dc) {
  if (dc.kind === "warm") return (255 << 24) >>> 0;
  if (dc.kind === "off") return 0;
  if (dc.kind === "raw") return dc.v >>> 0;
  return packHex(dc.hex);
}
function draftColorOf(v) {
  const c = unpack(v);
  if (isOff(c)) return { ...GAP };
  if (c[3] && c[0] + c[1] + c[2] === 0) return { ...WARM };
  if (!c[3]) return { kind: "rgb", hex: hexOf(c).slice(1) };
  return { kind: "raw", v };
}
function parseAiColor(text) {
  const t = String(text || "").trim().toLowerCase();
  if (!t) return null;
  if (/warm|soft white|incandescent/.test(t)) return { ...WARM };
  if (/^(off|black|gap|none|dark|blank)$/.test(t)) return { ...GAP };
  const h = parseHex(t);
  if (h) return h === "000000" ? { ...GAP } : { kind: "rgb", hex: h };
  // Fall back to the browser's own color names (for example "gold").
  const probe = document.createElement("canvas").getContext("2d");
  probe.fillStyle = "#010203";
  probe.fillStyle = t;
  const out = parseHex(probe.fillStyle);
  return out && out !== "010203" ? (out === "000000" ? { ...GAP } : { kind: "rgb", hex: out }) : null;
}
const clampInt = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
};
// Turn any pattern into an editable draft.
function draftFromPattern(p, note = "") {
  const cols = p.colors || [];
  const extras = p.extraParameters && typeof p.extraParameters === "object" ? p.extraParameters : null;
  const lengthExtras = extras && Object.values(extras).some((x) => x && /length/i.test(String(x.name || "")));
  let colors = cols.map(draftColorOf);
  let lights = 1;
  const groups = runs(cols.map(unpack));
  if (!lengthExtras && groups.length && groups.every((g) => g.n === groups[0].n)) {
    lights = groups[0].n;
    colors = groups.map((g) => draftColorOf(cols[groups.slice(0, groups.indexOf(g)).reduce((a, x) => a + x.n, 0)]));
  }
  const bg = p.backgroundColor || 0;
  return {
    name: p.name || "New pattern",
    animation: ANIM_NAMES.has(p.animation) ? p.animation : "motionless",
    colors: colors.length ? colors : [{ kind: "rgb", hex: "ff0000" }],
    lights: Math.max(1, Math.min(30, lights)),
    speed: Math.round(((Number.isFinite(p.speed) ? p.speed : 128) / 255) * 100),
    brightness: Math.round(((Number.isFinite(p.brightness) ? p.brightness : 255) / 255) * 100),
    direction: Number.isInteger(p.direction) && p.direction >= 0 && p.direction <= 5 ? p.direction : 0,
    background: bg ? draftColorOf(bg) : null,
    extras,
    extrasFor: p.animation,
    note,
  };
}
// Build the controller pattern the draft describes.
function patternFromDraft(d) {
  const colors = [];
  for (const dc of d.colors) for (let i = 0; i < d.lights && colors.length < 600; i++) colors.push(draftColorValue(dc));
  const out = {
    name: d.name.trim() || "New pattern",
    animation: d.animation,
    colors: colors.length ? colors : [0],
    speed: Math.round((d.speed / 100) * 255),
    brightness: Math.max(1, Math.round((d.brightness / 100) * 255)),
    direction: d.direction || 0,
    backgroundColor: d.background ? draftColorValue(d.background) : 0,
  };
  if (d.extras && d.extrasFor === d.animation) out.extraParameters = d.extras;
  return out;
}
function draftForAi(d) {
  const say = (dc) => (dc.kind === "warm" ? "warm white" : dc.kind === "off" ? "off" : hexOf(unpack(draftColorValue(dc))));
  return {
    name: d.name,
    animation: d.animation,
    colors: d.colors.map(say),
    lights_per_color: d.lights,
    speed: d.speed,
    brightness: d.brightness,
    direction: (DIRECTION_NAMES.get(d.direction || 0) || "Right").toLowerCase(),
    background: d.background ? say(d.background) : "off",
  };
}
const AI_STRUCTURE = {
  name: { description: "A short, friendly pattern name", required: true, selector: { text: {} } },
  animation: { description: "The effect, from the list in the instructions", required: true, selector: { select: { options: ANIMS.map((a) => a[0]) } } },
  colors: { description: "Colors in order: #RRGGBB hex, 'warm white', or 'off' for a dark gap", required: true, selector: { text: { multiple: true } } },
  lights_per_color: { description: "How many lights in a row show each color (1-20)", required: true, selector: { number: { min: 1, max: 20 } } },
  speed: { description: "Speed in percent (0 slowest, 100 fastest)", required: true, selector: { number: { min: 0, max: 100 } } },
  brightness: { description: "Brightness in percent (5-100)", required: true, selector: { number: { min: 5, max: 100 } } },
  direction: { description: "Which way the effect moves", required: true, selector: { select: { options: DIRECTIONS.map((x) => x[1].toLowerCase()) } } },
  background: { description: "Background color behind the effect: 'off' or #RRGGBB", required: true, selector: { text: {} } },
  note: { description: "One short sentence telling the user what you made or changed", required: true, selector: { text: {} } },
};
function aiInstructions(request, current, pixels) {
  const lines = [
    `You design light patterns for a Gemstone permanent LED system: a single run of ${pixels} lights along a house roofline.`,
    "Each light is RGB plus a separate warm-white LED. Use 'warm white' for a cozy incandescent white, #FFFFFF for a bright cool white, and 'off' for dark gaps.",
    "Colors play in the order you list them and repeat along the run. Keep the list short (1-8 colors); use lights_per_color to make bands wider.",
    "Pick the effect from this list:",
    ...ANIMS.map(([k, v]) => `- ${k}: ${v}`),
    "Prefer moderate speeds (20-60) unless asked for fast or slow. Keep brightness at 100 unless asked otherwise.",
    "Direction: right or left moves along the roofline; in moves from both ends toward the middle; out moves from the middle to both ends; 'in and out' alternates. Use right unless asked.",
  ];
  if (current) {
    lines.push(
      "The user is editing this existing pattern:",
      JSON.stringify(current),
      `Apply this change and return the complete updated pattern. Keep everything they did not ask to change: ${request}`,
    );
  } else {
    lines.push(`Create a pattern for this request: ${request}`);
  }
  return lines.join("\n");
}
function draftFromAi(data, previous) {
  const d = previous ? { ...previous } : draftFromPattern({ name: "New pattern", animation: "chase", colors: [255] });
  if (data && typeof data === "object") {
    if (typeof data.name === "string" && data.name.trim()) d.name = data.name.trim().slice(0, 60);
    if (ANIM_NAMES.has(data.animation)) d.animation = data.animation;
    const list = Array.isArray(data.colors) ? data.colors : typeof data.colors === "string" ? data.colors.split(/[,;]/) : [];
    const parsed = list.map(parseAiColor).filter(Boolean).slice(0, 24);
    if (parsed.length) d.colors = parsed;
    d.lights = clampInt(data.lights_per_color, 1, 30, d.lights);
    d.speed = clampInt(data.speed, 0, 100, d.speed);
    d.brightness = clampInt(data.brightness, 5, 100, d.brightness);
    const dir = DIRECTIONS.find((x) => x[1].toLowerCase() === String(data.direction || "").trim().toLowerCase());
    if (dir) d.direction = dir[0];
    const bg = parseAiColor(data.background);
    d.background = bg && bg.kind !== "off" ? bg : null;
    d.note = typeof data.note === "string" ? data.note.slice(0, 300) : "";
  }
  return d;
}

const STYLE = `
  :host { display: block; --gem-fill: color-mix(in srgb, var(--primary-text-color) 6%, transparent); --gem-radius: 14px; }
  ha-card { overflow: hidden; }
  * { box-sizing: border-box; }
  .wrap { position: relative; padding-bottom: 4px; }
  .now { margin: 12px 12px 0; padding: 12px 14px; border-radius: var(--gem-radius); background: rgba(0, 0, 0, 0.28); color: #fff; }
  .now-top { display: flex; align-items: center; gap: 12px; }
  .now-label { font-size: 11px; letter-spacing: .08em; text-transform: uppercase; opacity: .65; }
  .now-name { font-weight: var(--ha-font-weight-medium, 500); font-size: 16px; display: flex; align-items: center; gap: 6px; }
  .now-name svg { width: 18px; height: 18px; opacity: .85; flex: none; }
  .now-sub { font-size: 12.5px; opacity: .7; }
  .grow { flex: 1; min-width: 0; }
  .ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .toggle { width: 46px; height: 28px; border-radius: 14px; background: var(--switch-checked-track-color, var(--primary-color)); position: relative; border: 0; cursor: pointer; flex: none; }
  .toggle::after { content: ""; position: absolute; top: 3px; left: 21px; width: 22px; height: 22px; border-radius: 50%; background: #fff; transition: left .2s; }
  .toggle.off { background: var(--switch-unchecked-track-color, rgba(255, 255, 255, .25)); }
  .toggle.off::after { left: 3px; }
  canvas.strip { display: block; width: 100%; height: 24px; background: rgba(0, 0, 0, 0.42); border-radius: 8px; }
  .now canvas.strip { height: 30px; margin-top: 10px; }
  .bar { display: flex; align-items: center; gap: 8px; padding: 12px 16px 2px; }
  .bar h2 { margin: 0; font-size: var(--ha-font-size-l, 16px); font-weight: var(--ha-font-weight-medium, 500); flex: 1; min-width: 0; }
  .back { border: 0; background: var(--gem-fill); color: var(--primary-text-color); font: inherit; font-size: 14px; cursor: pointer; padding: 5px 12px 5px 9px; border-radius: 999px; }
  .search { width: 100%; padding: 10px 14px; border-radius: var(--gem-radius); border: 0; outline: none; background: var(--gem-fill); color: var(--primary-text-color); font: inherit; }
  .search:focus { box-shadow: 0 0 0 1.5px var(--primary-color) inset; }
  .pad { padding: 10px 12px 12px; }
  .sect { font-size: var(--ha-font-size-m, 14px); font-weight: var(--ha-font-weight-medium, 500); color: var(--secondary-text-color); margin: 16px 4px 8px; }
  .tabs { display: flex; gap: 6px; overflow-x: auto; margin: 12px 0 10px; scrollbar-width: none; }
  .tabs::-webkit-scrollbar { display: none; }
  .tab { border: 0; border-radius: 999px; padding: 6px 12px; font: inherit; font-size: 13px; white-space: nowrap; cursor: pointer; background: var(--gem-fill); color: var(--primary-text-color); }
  .tab.on { background: var(--primary-color); color: var(--text-primary-color, #fff); }
  .bar[hidden] { display: none; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
  .folder { display: flex; align-items: center; gap: 10px; border: 0; border-radius: var(--gem-radius); padding: 8px 10px 8px 8px; background: var(--gem-fill); color: var(--primary-text-color); font: inherit; text-align: left; cursor: pointer; min-width: 0; }
  .folder:hover, .row:hover { background: color-mix(in srgb, var(--primary-text-color) 10%, transparent); }
  .folder .emo { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; font-size: 21px; flex: none; }
  .folder .fname { font-size: 14px; font-weight: var(--ha-font-weight-medium, 500); line-height: 1.2; display: block; }
  .folder small { display: block; color: var(--secondary-text-color); font-size: 12px; }
  .list { display: grid; gap: 8px; }
  .row { border-radius: var(--gem-radius); padding: 10px 12px 12px; cursor: pointer; background: var(--gem-fill); }
  .row.playing { background: color-mix(in srgb, var(--primary-color) 16%, transparent); box-shadow: 0 0 0 1.5px var(--primary-color) inset; }
  .row-top { display: flex; align-items: center; gap: 10px; }
  .ico { width: 36px; height: 36px; border-radius: 50%; flex: none; display: grid; place-items: center; color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 20%, transparent); }
  .ico svg { width: 20px; height: 20px; }
  .name { font-weight: var(--ha-font-weight-medium, 500); font-size: 14px; }
  .meta { font-size: 12px; color: var(--secondary-text-color); }
  .play { width: 36px; height: 36px; border-radius: 12px; border: 0; background: color-mix(in srgb, var(--primary-color) 20%, transparent); color: var(--primary-color); cursor: pointer; display: grid; place-items: center; flex: none; }
  .play svg { width: 15px; height: 15px; }
  .colorbar { display: flex; align-items: center; gap: 8px; margin-top: 10px; }
  .segs { flex: 1; height: 7px; border-radius: 4px; overflow: hidden; display: flex; }
  .segs span { flex: 1; }
  .dot { width: 10px; height: 10px; border-radius: 50%; flex: none; box-shadow: 0 0 0 1px rgba(255, 255, 255, .2); }
  .row canvas.strip { height: 18px; margin-top: 8px; border-radius: 6px; }
  .detail canvas.strip { height: 44px; border-radius: 12px; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0; }
  .chip { font-size: 12.5px; background: var(--gem-fill); border-radius: 999px; padding: 5px 10px; display: inline-flex; align-items: center; gap: 4px; }
  .chip b { font-weight: var(--ha-font-weight-medium, 500); }
  .chip svg { width: 14px; height: 14px; color: var(--primary-color); }
  .runs { display: grid; gap: 6px; margin: 6px 4px 14px; }
  .run { display: flex; align-items: center; gap: 8px; font-size: 13.5px; }
  .sw { width: 18px; height: 18px; border-radius: 50%; box-shadow: 0 0 0 1px rgba(255, 255, 255, .2); flex: none; }
  .muted { color: var(--secondary-text-color); }
  .big-play { width: 100%; padding: 12px; border: 0; border-radius: var(--gem-radius); background: var(--primary-color); color: var(--text-primary-color, #fff); font: inherit; font-weight: var(--ha-font-weight-medium, 500); cursor: pointer; }
  .msg { padding: 24px 16px; color: var(--secondary-text-color); text-align: center; }
  .pinned { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 10px; }
  .folder .emo.mine { background: color-mix(in srgb, #f5c518 28%, transparent); }
  .folder .emo.create { background: color-mix(in srgb, var(--primary-color) 30%, transparent); }
  .actions { display: flex; gap: 8px; margin-top: 10px; }
  .actions > * { flex: 1; }
  .secondary { padding: 11px 12px; border: 0; border-radius: var(--gem-radius); background: var(--gem-fill); color: var(--primary-text-color); font: inherit; font-weight: var(--ha-font-weight-medium, 500); cursor: pointer; }
  .secondary.danger { color: var(--error-color, #e5484d); }
  .big-play:disabled { opacity: .5; cursor: default; }
  .editor .ask { display: grid; gap: 8px; margin-bottom: 14px; }
  .editor textarea, .editor input:not([type]), .editor select { width: 100%; padding: 10px 12px; border-radius: var(--gem-radius); border: 0; outline: none; background: var(--gem-fill); color: var(--primary-text-color); font: inherit; resize: vertical; }
  .editor select option { color: initial; }
  .editor textarea:focus, .editor input:not([type]):focus, .editor select:focus { box-shadow: 0 0 0 1.5px var(--primary-color) inset; }
  .editor .note { font-size: 13px; color: var(--secondary-text-color); padding: 2px 4px; }
  .small { font-size: 12.5px; }
  .field { display: grid; gap: 6px; margin: 12px 0; }
  .field[hidden] { display: none; }
  .field > span { font-size: 13px; color: var(--secondary-text-color); }
  .field > span b { color: var(--primary-text-color); font-weight: var(--ha-font-weight-medium, 500); }
  .field input[type="range"] { width: 100%; accent-color: var(--primary-color); }
  .swatches { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .swatch { position: relative; display: inline-flex; }
  .swatches .sw { width: 34px; height: 34px; border-radius: 50%; padding: 0; border: 0; cursor: pointer; background: none; box-shadow: 0 0 0 1px rgba(255, 255, 255, .25); overflow: hidden; }
  .swatches input.sw::-webkit-color-swatch-wrapper { padding: 0; }
  .swatches input.sw::-webkit-color-swatch { border: 0; border-radius: 50%; }
  .swatches input.sw::-moz-color-swatch { border: 0; border-radius: 50%; }
  .sw.warm { display: grid; place-items: center; background: #ffc46b; color: #5a3a00; font-size: 12px; font-weight: 700; cursor: default; }
  .sw.gap { background: repeating-linear-gradient(45deg, #111 0 4px, #2a2a2a 4px 8px); cursor: default; }
  .x { position: absolute; top: -5px; right: -5px; width: 18px; height: 18px; border-radius: 50%; border: 0; padding: 0; line-height: 18px; font-size: 13px; background: rgba(20, 21, 26, .9); color: #fff; cursor: pointer; }
  .add { border: 0; border-radius: 999px; padding: 7px 11px; background: var(--gem-fill); color: var(--primary-text-color); font: inherit; font-size: 13px; cursor: pointer; }
  .check { display: inline-flex; align-items: center; gap: 6px; font-size: 13.5px; }
  .toast { position: absolute; left: 50%; bottom: 14px; transform: translateX(-50%); background: rgba(20, 21, 26, .92); color: #fff; padding: 9px 14px; border-radius: 12px; font-size: 13px; max-width: 90%; opacity: 0; transition: opacity .2s; pointer-events: none; }
  .toast.show { opacity: 1; }
`;

class GemstonePatternCard extends HTMLElement {
  static getStubConfig(hass) {
    const entity = Object.values(hass.entities || {}).find(
      (e) => e.platform === DOMAIN && e.entity_id.startsWith("light.") && !e.entity_id.includes("_zone_"),
    );
    return { entity: entity ? entity.entity_id : "" };
  }

  setConfig(config) {
    if (!config || !config.entity) throw new Error("Set entity to your Gemstone light, for example light.house_lights");
    this._config = { ...config };
    this._view = { name: "home" };
    this._library = null;
    this._error = null;
    this._query = "";
    if (this._root) this._render();
  }

  getCardSize() {
    return 9;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6, rows: "auto" };
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._root) this._setup();
    if (!this._library && !this._loading && !this._error) this._loadLibrary();
    // Re-read what is playing whenever the controller's entities change.
    const ids = this._watchedIds();
    const signature = ids.map((id) => hass.states[id]?.last_updated).join("|");
    if (signature !== this._signature) {
      this._signature = signature;
      this._loadNowPlaying();
    }
    this._updatePower();
  }

  connectedCallback() {
    if (this._root && !this._raf) this._startLoop();
  }

  disconnectedCallback() {
    cancelAnimationFrame(this._raf);
    this._raf = null;
  }

  _watchedIds() {
    const entities = this._hass.entities || {};
    const light = entities[this._config.entity];
    const ids = [this._config.entity];
    if (light && light.device_id) {
      for (const e of Object.values(entities)) {
        if (e.device_id === light.device_id && e.platform === DOMAIN && e.entity_id.startsWith("sensor.")) ids.push(e.entity_id);
      }
    }
    return ids;
  }

  _setup() {
    this._root = this.attachShadow({ mode: "open" });
    this._canvases = new Map();
    this._visible = new WeakSet();
    this._observer = new IntersectionObserver((items) => {
      for (const item of items) {
        if (item.isIntersecting) this._visible.add(item.target);
        else this._visible.delete(item.target);
      }
    });
    this._root.innerHTML = `<style>${STYLE}</style><ha-card><div class="wrap">
      <div class="now">
        <div class="now-top">
          <div class="grow">
            <div class="now-label ellipsis" id="nowLabel">Now playing</div>
            <div class="now-name ellipsis" id="nowName">…</div>
            <div class="now-sub ellipsis" id="nowSub"></div>
          </div>
          <span id="powerSlot"></span>
        </div>
        <canvas class="strip" id="nowStrip"></canvas>
      </div>
      <div class="bar"><button class="back" id="back" hidden>‹ Back</button><h2 class="ellipsis" id="title"></h2></div>
      <div id="view"></div>
      <div class="toast" id="toast"></div>
    </div></ha-card>`;
    this._root.getElementById("back").addEventListener("click", () => this._goBack());
    this._makePowerSwitch();
    this._observe(this._root.getElementById("nowStrip"), () => this._nowPattern());
    this._render();
    this._startLoop();
  }

  async _loadLibrary() {
    const key = this._config.entity;
    if (libraryCache.has(key)) {
      this._library = libraryCache.get(key);
      this._render();
      return;
    }
    this._loading = true;
    try {
      this._library = await this._hass.callWS({ type: `${DOMAIN}/library`, entity_id: key });
      libraryCache.set(key, this._library);
      this._error = null;
    } catch (err) {
      this._error = err && err.message ? err.message : "Could not load the Gemstone library";
    }
    this._loading = false;
    this._render();
    this._showNow();
  }

  async _loadNowPlaying() {
    if (!this._hass) return;
    try {
      this._now = await this._hass.callWS({ type: `${DOMAIN}/now_playing`, entity_id: this._config.entity });
    } catch (err) {
      this._now = null;
    }
    this._showNow();
    if (this._view.name === "folder" || this._view.name === "search") this._markPlaying();
  }

  get _pixels() {
    const count = this._library && this._library.pixel_count;
    return Math.max(24, Math.min(150, Number.isFinite(count) ? count : 90));
  }

  get _myName() {
    return this._config.my_patterns_name || "My Patterns";
  }

  _folders() {
    const folders = (this._library && this._library.folders) || [];
    const own = (this._library && this._library.own_patterns) || [];
    return [{ id: MY_FOLDER, name: this._myName, category: "mine", icon: "star", color: null, patterns: own }, ...folders];
  }

  get _isAdmin() {
    return !!(this._hass && this._hass.user && this._hass.user.is_admin);
  }

  _aiEntity() {
    if (this._config.ai_task_entity) return this._config.ai_task_entity;
    // The first AI Task entity that can generate data (feature bit 1).
    const found = Object.entries(this._hass.states).find(
      ([id, s]) => id.startsWith("ai_task.") && Number(s.attributes?.supported_features) & 1 && s.state !== "unavailable",
    );
    return found ? found[0] : null;
  }

  _findFolder(id) {
    return this._folders().find((f) => f.id === id);
  }

  _locate(pattern) {
    if (!pattern) return null;
    const ref = pattern.referencePatternId || pattern.id;
    let byName = null;
    for (const folder of this._folders()) {
      for (const p of folder.patterns) {
        if (ref && (p.id === ref || p.referencePatternId === ref)) return { folder, pattern: p };
        if (!byName && p.name === pattern.name) byName = { folder, pattern: p };
      }
    }
    return byName;
  }

  _nowPattern() {
    const now = this._now;
    if (!now || !now.on) return null;
    if (now.kind === "pattern") return now.pattern;
    if (now.kind === "color" && Number.isFinite(now.color)) return { colors: [now.color], animation: "motionless" };
    return null;
  }

  _isPlaying(pattern) {
    const now = this._now;
    if (!now || !now.on || now.kind !== "pattern") return false;
    const ref = now.pattern.referencePatternId || now.pattern.id;
    if (ref && (pattern.id === ref || pattern.referencePatternId === ref)) return true;
    return !ref && pattern.name === now.pattern.name;
  }

  _showNow() {
    if (!this._root) return;
    const nameEl = this._root.getElementById("nowName");
    const subEl = this._root.getElementById("nowSub");
    const now = this._now;
    if (!now) {
      nameEl.textContent = "…";
      subEl.textContent = "";
    } else if (!now.on) {
      nameEl.textContent = "Lights are off";
      subEl.textContent = "";
    } else if (now.kind === "pattern") {
      const found = this._locate(now.pattern);
      nameEl.innerHTML = `${icon(now.pattern.animation)}<span class="ellipsis">${esc(now.pattern.name || "Pattern")}</span>`;
      subEl.textContent = [pretty(now.pattern.animation), found && found.folder.name].filter(Boolean).join(" · ");
    } else if (now.kind === "color") {
      nameEl.textContent = "Solid color";
      subEl.textContent = colorName(unpack(now.color || 0));
    } else {
      nameEl.textContent = now.name || (now.kind === "design" ? "Design" : "Playlist");
      subEl.textContent = now.kind === "design" ? "Design" : now.kind === "playlist" ? "Playlist" : "";
    }
  }

  _makePowerSwitch() {
    const slot = this._root.getElementById("powerSlot");
    // Home Assistant's own switch follows the theme; a plain button stands in elsewhere.
    const native = customElements.get("ha-switch");
    const control = native ? document.createElement("ha-switch") : document.createElement("button");
    control.id = "power";
    control.setAttribute("aria-label", "Turn the lights on or off");
    if (native) control.addEventListener("change", () => this._togglePower());
    else {
      control.className = "toggle";
      control.addEventListener("click", () => this._togglePower());
    }
    slot.replaceWith(control);
  }

  _updatePower() {
    if (!this._root) return;
    const state = this._hass.states[this._config.entity];
    const on = state && state.state === "on";
    const control = this._root.getElementById("power");
    if (control.tagName === "HA-SWITCH") control.checked = on;
    else control.classList.toggle("off", !on);
    control.disabled = !state || state.state === "unavailable";
    const title = this._config.title || (state && state.attributes.friendly_name) || "Gemstone Lights";
    this._root.getElementById("nowLabel").textContent = `${title} · Now playing`;
  }

  async _togglePower() {
    try {
      await this._hass.callService("light", "toggle", {}, { entity_id: this._config.entity });
    } catch (err) {
      this._toast(err.message || "Could not switch the lights");
    }
  }

  async _play(pattern) {
    try {
      await this._hass.callService(
        DOMAIN,
        "play_content",
        { kind: "pattern", content: JSON.parse(JSON.stringify(pattern)) },
        { entity_id: this._config.entity },
      );
      this._toast(`Playing ${pattern.name || "pattern"}`);
      this._now = { on: true, kind: "pattern", pattern };
      this._showNow();
      this._markPlaying();
    } catch (err) {
      this._toast(err.message || "Could not play this pattern");
    }
  }

  _toast(message) {
    const el = this._root.getElementById("toast");
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove("show"), 2800);
  }

  _go(view) {
    this._stack = [...(this._stack || []), this._view];
    this._view = view;
    this._render();
    this._keepInView();
  }

  _goBack() {
    this._view = (this._stack || []).pop() || { name: "home" };
    this._render();
    this._keepInView();
  }

  // After moving between screens, bring the card's top back into view if it scrolled away.
  _keepInView() {
    if (this.getBoundingClientRect().top < 0) this.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  _observe(canvas, source) {
    this._canvases.set(canvas, source);
    this._observer.observe(canvas);
  }

  _clearCanvases() {
    for (const canvas of this._canvases.keys()) {
      if (canvas.id !== "nowStrip") {
        this._observer.unobserve(canvas);
        this._canvases.delete(canvas);
      }
    }
  }

  _render() {
    if (!this._root) return;
    this._clearCanvases();
    const view = this._root.getElementById("view");
    const back = this._root.getElementById("back");
    const title = this._root.getElementById("title");
    back.hidden = this._view.name === "home";
    this._root.querySelector(".bar").hidden = this._view.name === "home";
    if (this._error) {
      view.innerHTML = `<div class="msg">${esc(this._error)}</div>`;
      return;
    }
    if (!this._library) {
      view.innerHTML = `<div class="msg">Loading the pattern library…</div>`;
      return;
    }
    if (this._view.name === "folder") {
      const folder = this._findFolder(this._view.id);
      title.textContent = folder ? folder.name : "";
      this._renderList(view, folder ? folder.patterns.map((p) => ({ p, folder })) : [], false);
    } else if (this._view.name === "search") {
      title.textContent = `Results for “${this._view.q}”`;
      const q = this._view.q.toLowerCase();
      const hits = [];
      for (const folder of this._folders()) {
        for (const p of folder.patterns) if ((p.name || "").toLowerCase().includes(q)) hits.push({ p, folder });
      }
      this._renderList(view, hits.slice(0, 150), true);
    } else if (this._view.name === "pattern") {
      title.textContent = this._view.pattern.name || "Pattern";
      this._renderPattern(view, this._view.pattern, this._view.folder);
    } else if (this._view.name === "editor") {
      title.textContent = this._view.editing
        ? `Edit ${this._view.editing}`
        : this._view.customizing
          ? "Customize"
          : "Create a pattern";
      this._renderEditor(view);
    } else {
      this._updatePower();
      this._renderHome(view);
    }
  }

  _renderHome(view) {
    const folders = this._folders();
    const known = new Set(CATEGORIES.map((g) => g[0]));
    const groups = CATEGORIES
      .map(([key, label]) => [
        key,
        label,
        folders
          .filter((f) => f.category !== "mine" && (known.has(f.category) ? f.category : "other") === key)
          .sort((a, b) => a.name.localeCompare(b.name)),
      ])
      .filter((g) => g[2].length);
    if (!groups.some((g) => g[0] === this._tab)) this._tab = (groups.find((g) => g[0] === "holidays") || groups[0] || [])[0];
    const dark = this._hass.themes && this._hass.themes.darkMode;
    const tile = (f) => {
      const bg = Number.isFinite(f.color) ? argbCss(f.color, dark ? 0.3 : 0.9) : "var(--gem-fill)";
      const emoji = Object.hasOwn(EMOJI, f.icon || "") ? EMOJI[f.icon] : "🎨";
      return `<button class="folder" data-id="${esc(f.id)}"><span class="emo" style="background:${bg}">${emoji}</span>
        <span class="grow"><span class="fname">${esc(f.name)}</span><small>${f.patterns.length} pattern${f.patterns.length === 1 ? "" : "s"}</small></span></button>`;
    };
    const total = folders.reduce((a, f) => a + f.patterns.length, 0);
    const current = groups.find((g) => g[0] === this._tab);
    const mine = folders.find((f) => f.id === MY_FOLDER);
    view.innerHTML = `<div class="pad">
      <div class="pinned">
        <button class="folder" data-id="${MY_FOLDER}"><span class="emo mine">⭐</span>
          <span class="grow"><span class="fname">${esc(mine.name)}</span><small>${mine.patterns.length} saved</small></span></button>
        <button class="folder create" id="create"><span class="emo create">✨</span>
          <span class="grow"><span class="fname">Create a pattern</span><small>Describe it, then fine-tune</small></span></button>
      </div>
      <input class="search" id="search" type="search" enterkeyhint="search" placeholder="Search ${total} patterns" value="${esc(this._query)}">
      ${groups.length ? `<div class="tabs" role="tablist">${groups.map(([key, label]) => `<button class="tab${key === this._tab ? " on" : ""}" role="tab" aria-selected="${key === this._tab}" data-tab="${esc(key)}">${esc(label)}</button>`).join("")}</div>` : ""}
      ${current ? `<div class="grid">${current[2].map(tile).join("")}</div>` : `<div class="msg">No patterns yet. The library loads from your Gemstone account when cloud access and the library option are on.</div>`}
    </div>`;
    view.querySelectorAll(".tab").forEach((b) =>
      b.addEventListener("click", () => {
        this._tab = b.dataset.tab;
        this._render();
      }),
    );
    view.querySelectorAll(".folder[data-id]").forEach((b) => b.addEventListener("click", () => this._go({ name: "folder", id: b.dataset.id })));
    view.querySelector("#create").addEventListener("click", () => this._openEditor(null));
    const search = view.querySelector("#search");
    search.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && search.value.trim()) {
        this._query = search.value.trim();
        this._go({ name: "search", q: this._query });
      }
    });
  }

  _renderList(view, items, showFolder) {
    if (!items.length) {
      const mine = this._view.name === "folder" && this._view.id === MY_FOLDER;
      view.innerHTML = mine
        ? `<div class="msg">Nothing saved yet.<br>Create a pattern, or open any pattern and choose Customize.</div><div class="pad"><button class="big-play" id="createEmpty">Create a pattern</button></div>`
        : `<div class="msg">Nothing found.</div>`;
      if (mine) view.querySelector("#createEmpty").addEventListener("click", () => this._openEditor(null));
      return;
    }
    view.innerHTML = `<div class="pad"><div class="list">${items
      .map(
        ({ p, folder }, i) => `<div class="row${this._isPlaying(p) ? " playing" : ""}" data-i="${i}">
        <div class="row-top">
          <span class="ico" title="${esc(pretty(p.animation))}">${icon(p.animation)}</span>
          <div class="grow"><div class="name ellipsis">${esc(p.name)}</div>
            <div class="meta ellipsis">${esc(pretty(p.animation))}${STILL.has(p.animation) ? "" : ` · speed ${speedPct(p.speed)}`}${showFolder ? ` · ${esc(folder.name)}` : ""}</div></div>
          <button class="play" data-i="${i}" aria-label="Play ${esc(p.name)}">${PLAY}</button>
        </div>
        ${colorBar(p)}
        <canvas class="strip"></canvas>
      </div>`,
      )
      .join("")}</div></div>`;
    this._items = items;
    view.querySelectorAll(".row").forEach((row) => {
      const { p, folder } = items[Number(row.dataset.i)];
      this._observe(row.querySelector("canvas"), () => p);
      row.addEventListener("click", () => this._go({ name: "pattern", pattern: p, folder }));
    });
    view.querySelectorAll(".play").forEach((b) =>
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        this._play(items[Number(b.dataset.i)].p);
      }),
    );
  }

  _markPlaying() {
    if (!this._items || !this._root) return;
    this._root.querySelectorAll(".row").forEach((row) => {
      const item = this._items[Number(row.dataset.i)];
      if (item) row.classList.toggle("playing", this._isPlaying(item.p));
    });
  }

  _renderPattern(view, p, folder) {
    const extras = Object.entries(p.extraParameters || {})
      .filter(([k, x]) => k !== "version" && x && typeof x === "object" && x.name)
      .map(([, x]) => `<span class="chip">${esc(String(x.name).replace(/_/g, " ").toLowerCase().replace(/^./, (s) => s.toUpperCase()))} <b>${esc(x.value)}</b></span>`)
      .join("");
    const cols = (p.colors || []).map(unpack);
    const bg = unpack(p.backgroundColor || 0);
    view.innerHTML = `<div class="pad detail">
      <canvas class="strip" id="bigStrip"></canvas>
      <div class="chips">
        <span class="chip">${icon(p.animation)} <b>${esc(pretty(p.animation))}</b></span>
        ${STILL.has(p.animation) ? "" : `<span class="chip">Speed <b>${speedPct(p.speed)}</b></span>`}
        <span class="chip">Brightness <b>${brightnessPct(p.brightness)}</b></span>
        ${!STILL.has(p.animation) && directionWord(p.direction) ? `<span class="chip">Direction <b>${directionWord(p.direction)}</b></span>` : ""}
        ${extras}
      </div>
      ${colorBar(p)}
      <div class="sect">Colors, in order${folder ? ` · ${esc(folder.name)}` : ""}</div>
      <div class="runs">
        ${runs(cols)
          .map((r) => `<div class="run"><span class="sw" style="background:${isOff(r.c) ? "#111" : css(r.c)}"></span>${esc(colorName(r.c))} <span class="muted">· ${r.n} light${r.n > 1 ? "s" : ""}</span></div>`)
          .join("")}
        <div class="run"><span class="sw" style="background:${isOff(bg) ? "#111" : css(bg)}"></span>Background: ${isOff(bg) ? "none (off)" : esc(colorName(bg))}</div>
      </div>
      <button class="big-play" id="bigPlay">${this._isPlaying(p) ? "Playing now" : "Play on the lights"}</button>
      <div class="actions">
        ${
          folder && folder.id === MY_FOLDER
            ? `<button class="secondary" id="edit">Edit</button>${this._isAdmin ? `<button class="secondary danger" id="delete">Delete</button>` : ""}`
            : `<button class="secondary" id="edit">Customize</button>`
        }
      </div>
    </div>`;
    this._observe(view.querySelector("#bigStrip"), () => p);
    const mine = folder && folder.id === MY_FOLDER;
    view.querySelector("#edit").addEventListener("click", () => this._openEditor(p, mine ? p.name : null));
    const del = view.querySelector("#delete");
    if (del) del.addEventListener("click", () => this._deleteMine(p));
    view.querySelector("#bigPlay").addEventListener("click", async () => {
      await this._play(p);
      const button = this._root.getElementById("bigPlay");
      if (button) button.textContent = "Playing now";
    });
  }

  _openEditor(pattern, editing = null) {
    this._draft = pattern ? draftFromPattern(pattern) : null;
    if (this._draft && !editing) this._draft.name = `${this._draft.name.trim()} (custom)`.slice(0, 60);
    this._prompt = "";
    this._go({ name: "editor", editing, customizing: !!pattern && !editing });
  }

  _renderEditor(view) {
    const d = this._draft;
    const ai = this._aiEntity();
    const busy = !!this._thinking;
    const swatch = (dc, i) => {
      const remove = d.colors.length > 1 ? `<button class="x" data-rm="${i}" aria-label="Remove color">×</button>` : "";
      if (dc.kind === "warm") return `<span class="swatch"><span class="sw warm" title="Warm white">W</span>${remove}</span>`;
      if (dc.kind === "off") return `<span class="swatch"><span class="sw gap" title="Dark gap"></span>${remove}</span>`;
      return `<span class="swatch"><input type="color" class="sw" data-ci="${i}" value="${hexOf(unpack(draftColorValue(dc)))}" aria-label="Color ${i + 1}">${remove}</span>`;
    };
    view.innerHTML = `<div class="pad editor">
      <div class="ask">
        <textarea id="prompt" rows="2" placeholder="${d ? "Describe a change, e.g. slower, more blue, wider bands" : "Describe a pattern, e.g. slow candy cane chase with warm white gaps"}" ${ai ? "" : "disabled"}>${esc(this._prompt || "")}</textarea>
        <button class="big-play" id="ask" ${ai && !busy ? "" : "disabled"}>${busy ? "Thinking…" : d ? "Change it with AI" : "Create it with AI"}</button>
        ${ai ? "" : `<div class="muted small">Add an AI Task integration (for example OpenAI) to create patterns from a description.</div>`}
        ${!d ? `<button class="secondary" id="blank">Start from scratch instead</button>` : ""}
        ${d && d.note ? `<div class="note">${esc(d.note)}</div>` : ""}
      </div>
      ${
        d
          ? `<canvas class="strip" id="bigStrip"></canvas>
      <label class="field"><span>Name</span><input id="pname" maxlength="60" value="${esc(d.name)}"></label>
      <label class="field"><span>Effect</span><select id="anim">${ANIMS.map(([k, v]) => `<option value="${k}" ${k === d.animation ? "selected" : ""}>${esc(pretty(k))} · ${esc(v)}</option>`).join("")}</select></label>
      <div class="field"><span>Colors, in order</span>
        <div class="swatches">${d.colors.map(swatch).join("")}
          <button class="add" data-add="rgb">+ Color</button><button class="add" data-add="warm">+ Warm white</button><button class="add" data-add="off">+ Gap</button>
        </div>
      </div>
      <label class="field"><span>Lights per color <b id="lightsVal">${d.lights}</b></span><input type="range" id="lights" min="1" max="30" value="${d.lights}"></label>
      <label class="field" id="speedRow" ${STILL.has(d.animation) ? "hidden" : ""}><span>Speed <b id="speedVal">${d.speed}%</b></span><input type="range" id="speed" min="0" max="100" value="${d.speed}"></label>
      <label class="field" id="dirRow" ${STILL.has(d.animation) ? "hidden" : ""}><span>Direction</span><select id="dir">${DIRECTIONS.map(([v, label]) => `<option value="${v}" ${v === (d.direction || 0) ? "selected" : ""}>${label}</option>`).join("")}</select></label>
      <label class="field"><span>Brightness <b id="brightVal">${d.brightness}%</b></span><input type="range" id="bright" min="5" max="100" value="${d.brightness}"></label>
      <div class="field"><span>Background</span>
        <div class="swatches"><label class="check"><input type="checkbox" id="bgOn" ${d.background ? "checked" : ""}> Color behind the effect</label>
        ${d.background ? `<input type="color" class="sw" id="bgColor" value="${hexOf(unpack(draftColorValue(d.background)))}">` : ""}</div>
      </div>
      <div class="actions">
        <button class="big-play" id="edPlay">Play on the lights</button>
        ${this._isAdmin ? `<button class="secondary" id="edSave">Save to ${esc(this._myName)}</button>` : ""}
      </div>`
          : ""
      }
    </div>`;
    const prompt = view.querySelector("#prompt");
    prompt.addEventListener("input", () => (this._prompt = prompt.value));
    prompt.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        this._askAi();
      }
    });
    view.querySelector("#ask").addEventListener("click", () => this._askAi());
    const blank = view.querySelector("#blank");
    if (blank)
      blank.addEventListener("click", () => {
        this._draft = draftFromPattern({ name: "New pattern", animation: "chase", colors: [255, 0xffffffff] });
        this._render();
      });
    if (!d) return;
    this._observe(view.querySelector("#bigStrip"), () => this._draftPattern());
    view.querySelector("#pname").addEventListener("input", (e) => (d.name = e.target.value));
    view.querySelector("#anim").addEventListener("change", (e) => {
      d.animation = e.target.value;
      view.querySelector("#speedRow").hidden = STILL.has(d.animation);
      view.querySelector("#dirRow").hidden = STILL.has(d.animation);
    });
    view.querySelector("#dir").addEventListener("change", (e) => (d.direction = Number(e.target.value)));
    const slider = (id, key, label, suffix) =>
      view.querySelector(id).addEventListener("input", (e) => {
        d[key] = Number(e.target.value);
        view.querySelector(label).textContent = `${d[key]}${suffix}`;
      });
    slider("#lights", "lights", "#lightsVal", "");
    slider("#speed", "speed", "#speedVal", "%");
    slider("#bright", "brightness", "#brightVal", "%");
    view.querySelectorAll("input[data-ci]").forEach((el) =>
      el.addEventListener("input", () => (d.colors[Number(el.dataset.ci)] = { kind: "rgb", hex: el.value.slice(1) })),
    );
    view.querySelectorAll("[data-rm]").forEach((b) =>
      b.addEventListener("click", () => {
        d.colors.splice(Number(b.dataset.rm), 1);
        this._render();
      }),
    );
    view.querySelectorAll("[data-add]").forEach((b) =>
      b.addEventListener("click", () => {
        if (d.colors.length >= 24) return this._toast("Up to 24 colors");
        const kind = b.dataset.add;
        d.colors.push(kind === "warm" ? { ...WARM } : kind === "off" ? { ...GAP } : { kind: "rgb", hex: "2f6fff" });
        this._render();
      }),
    );
    view.querySelector("#bgOn").addEventListener("change", (e) => {
      d.background = e.target.checked ? { kind: "rgb", hex: "102040" } : null;
      this._render();
    });
    const bg = view.querySelector("#bgColor");
    if (bg) bg.addEventListener("input", () => (d.background = { kind: "rgb", hex: bg.value.slice(1) }));
    view.querySelector("#edPlay").addEventListener("click", () => this._play(this._draftPattern()));
    const save = view.querySelector("#edSave");
    if (save) save.addEventListener("click", () => this._saveDraft());
  }

  _draftPattern() {
    return this._draft ? patternFromDraft(this._draft) : null;
  }

  async _askAi() {
    const text = (this._prompt || "").trim();
    const entity = this._aiEntity();
    if (!text || !entity || this._thinking) return;
    this._thinking = true;
    this._render();
    try {
      const reply = await this._hass.callWS({
        type: "call_service",
        domain: "ai_task",
        service: "generate_data",
        service_data: {
          task_name: "Gemstone pattern",
          entity_id: entity,
          instructions: aiInstructions(text, this._draft ? draftForAi(this._draft) : null, this._pixels),
          structure: AI_STRUCTURE,
        },
        return_response: true,
      });
      const data = reply && reply.response && reply.response.data;
      if (!data || typeof data !== "object") throw new Error("The AI did not return a pattern");
      const keepExtras = this._draft && this._draft.extras;
      this._draft = draftFromAi(data, this._draft);
      if (keepExtras) this._draft.extras = keepExtras;
      this._prompt = "";
    } catch (err) {
      this._toast((err && err.message) || "The AI request failed");
    }
    this._thinking = false;
    if (this._view.name === "editor") this._render();
  }

  async _saveDraft() {
    const d = this._draft;
    const name = (d.name || "").trim();
    if (!name) return this._toast("Give the pattern a name first");
    const mine = this._folders().find((f) => f.id === MY_FOLDER).patterns;
    const clash = mine.find((p) => (p.name || "").toLowerCase() === name.toLowerCase());
    if (clash && this._view.editing !== clash.name && !window.confirm(`Replace “${name}” in ${this._myName}?`)) return;
    try {
      const content = this._draftPattern();
      await this._hass.callService(DOMAIN, "save_content", {
        controller: this._config.entity,
        kind: "pattern",
        name,
        content,
        folder: this._myName,
      });
      if (this._view.editing && this._view.editing.toLowerCase() !== name.toLowerCase()) {
        await this._hass.callService(DOMAIN, "delete_content", { controller: this._config.entity, kind: "pattern", name: this._view.editing });
      }
      this._view.editing = name;
      await this._reloadLibrary();
      this._toast(`Saved to ${this._myName}`);
      this._render();
    } catch (err) {
      this._toast((err && err.message) || "Could not save the pattern");
    }
  }

  async _deleteMine(p) {
    if (!window.confirm(`Delete “${p.name}” from ${this._myName}? This can't be undone.`)) return;
    try {
      await this._hass.callService(DOMAIN, "delete_content", { controller: this._config.entity, kind: "pattern", name: p.name });
      await this._reloadLibrary();
      this._toast(`Deleted ${p.name}`);
      this._goBack();
    } catch (err) {
      this._toast((err && err.message) || "Could not delete the pattern");
    }
  }

  async _reloadLibrary() {
    libraryCache.delete(this._config.entity);
    this._library = await this._hass.callWS({ type: `${DOMAIN}/library`, entity_id: this._config.entity });
    libraryCache.set(this._config.entity, this._library);
    // Keep an open folder or pattern view pointing at fresh data.
    this._stack = (this._stack || []).filter((v) => v.name !== "pattern" || v.folder?.id !== MY_FOLDER);
  }

  _startLoop() {
    const started = performance.now();
    let last = 0;
    const tick = (now) => {
      this._raf = requestAnimationFrame(tick);
      if (document.hidden || now - last < 33) return;
      last = now;
      const t = (now - started) / 1000;
      for (const [canvas, source] of this._canvases) {
        if (!this._visible.has(canvas) || !canvas.isConnected) continue;
        this._draw(canvas, source(), t);
      }
    };
    this._raf = requestAnimationFrame(tick);
  }

  _draw(canvas, pattern, t) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const N = this._pixels;
    const px = pattern ? frame(pattern, t, N) : new Array(N).fill(OFF);
    const step = w / N;
    const r = Math.max(1, Math.min(step * 0.36, h * 0.3));
    for (let i = 0; i < N; i++) {
      const c = px[i];
      const x = step * (i + 0.5);
      if (c[0] + c[1] + c[2] + c[3] < 12) {
        g.fillStyle = "rgba(255, 255, 255, 0.13)";
        g.beginPath();
        g.arc(x, h / 2, r * 0.6, 0, 7);
        g.fill();
        continue;
      }
      g.shadowColor = css(c);
      g.shadowBlur = r * 3;
      g.fillStyle = css(c);
      g.beginPath();
      g.arc(x, h / 2, r, 0, 7);
      g.fill();
    }
    g.shadowBlur = 0;
  }
}

if (!customElements.get("gemstone-pattern-card")) {
  customElements.define("gemstone-pattern-card", GemstonePatternCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "gemstone-pattern-card",
    name: "Gemstone patterns",
    description: "Browse the Gemstone library with animated previews and play patterns on your lights.",
  });
  console.info(`%c GEMSTONE-PATTERN-CARD %c ${CARD_VERSION} `, "background:#2f6fb5;color:#fff", "");
}
