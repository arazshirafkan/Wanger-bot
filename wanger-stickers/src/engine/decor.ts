// Templates (Phase 4): vector decorations drawn around or over the art — no image assets, so they
// stay sharp at any size and cost nothing to ship. Some leave room for themselves (`inset`), some
// draw a layer under the art (the polaroid card), the rest draw over it. Their text uses the same
// shaped-text renderer as text layers (Persian joins correctly).
import type { Ctx } from './image';
import { drawText, type TextLayer } from './text';

export const DECORS = ['none', 'bubble', 'thought', 'banner', 'frame', 'polaroid', 'sparkles', 'hearts', 'burst', 'tape', 'nowruz', 'yalda', 'ramadan', 'birthday', 'football'] as const;
/** Phase 7: occasion templates — they come with a greeting (the UI fills it in) on a ribbon. */
export const OCCASIONS = ['nowruz', 'yalda', 'ramadan', 'birthday', 'football'] as const;
/** Kinds whose template carries text. */
export const DECOR_WITH_TEXT: readonly string[] = ['bubble', 'thought', 'banner', 'polaroid', 'burst', ...OCCASIONS];
export type DecorKind = (typeof DECORS)[number];

export interface Decor {
  kind: DecorKind;
  color: string;
  text: string;
}

export const DECOR_DEFAULT_COLOR: Record<DecorKind, string> = {
  none: '#ffffff', bubble: '#ffffff', thought: '#ffffff', banner: '#e5394b', frame: '#ffffff', polaroid: '#ffffff', sparkles: '#ffd43b', hearts: '#ff4d6d', burst: '#ff9f1c', tape: '#f7e7a1',
  nowruz: '#2f9e44', yalda: '#c92a2a', ramadan: '#1c3d7a', birthday: '#7048e8', football: '#2b8a3e',
};

/** Room (fractions of the canvas) the art must leave free for the decoration. */
export function decorInset(d: Decor | null | undefined): { top: number; right: number; bottom: number; left: number } {
  const z = { top: 0, right: 0, bottom: 0, left: 0 };
  if (!d || d.kind === 'none') return z;
  if (d.kind === 'bubble' || d.kind === 'thought') return { ...z, top: 0.3 };
  if (d.kind === 'banner' || (OCCASIONS as readonly string[]).includes(d.kind)) return { ...z, bottom: d.text.trim() || d.kind !== 'football' ? 0.2 : 0 };
  if (d.kind === 'polaroid') return { top: 0.07, left: 0.07, right: 0.07, bottom: d.text.trim() ? 0.22 : 0.12 };
  if (d.kind === 'frame') return { top: 0.05, left: 0.05, right: 0.05, bottom: 0.05 };
  return z;
}

const textLayer = (text: string, x: number, y: number, size: number, color: string, maxWidth: number, stroke = ''): TextLayer => ({
  id: 'decor', text, font: 'vazirmatn', size, color, stroke, strokeWidth: stroke ? 3 : 0, shadow: false, x, y, rotation: 0, maxWidth,
});

function roundRect(x: Ctx, a: number, b: number, w: number, h: number, r: number) {
  x.beginPath();
  x.moveTo(a + r, b);
  x.arcTo(a + w, b, a + w, b + h, r);
  x.arcTo(a + w, b + h, a, b + h, r);
  x.arcTo(a, b + h, a, b, r);
  x.arcTo(a, b, a + w, b, r);
  x.closePath();
}

function star(x: Ctx, cx: number, cy: number, r: number, points: number, inner: number) {
  x.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const rr = i % 2 ? r * inner : r;
    const a = (i * Math.PI) / points - Math.PI / 2;
    if (i) x.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    else x.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  x.closePath();
}

function heart(x: Ctx, cx: number, cy: number, s: number) {
  x.beginPath();
  x.moveTo(cx, cy + s * 0.35);
  x.bezierCurveTo(cx - s * 0.9, cy - s * 0.3, cx - s * 0.35, cy - s * 0.95, cx, cy - s * 0.4);
  x.bezierCurveTo(cx + s * 0.35, cy - s * 0.95, cx + s * 0.9, cy - s * 0.3, cx, cy + s * 0.35);
  x.closePath();
}

/** The greeting ribbon at the bottom (banner geometry) in `fill`. */
function ribbon(x: Ctx, d: Decor, W: number, H: number, scale: number, fill: string, ink = '#ffffff') {
  if (!d.text.trim()) return;
  const y = H * 0.8, h = H * 0.15, x0 = W * 0.04, w = W * 0.92, fold = W * 0.06;
  x.fillStyle = shade(fill, -0.3);
  x.fillRect(x0 - fold * 0.2, y + h * 0.2, fold * 1.4, h);
  x.fillRect(x0 + w - fold * 1.2, y + h * 0.2, fold * 1.4, h);
  x.fillStyle = fill;
  roundRect(x, x0 + fold * 0.6, y, w - fold * 1.2, h, h * 0.25);
  x.fill();
  drawText(x, textLayer(d.text, 0.5, (y + h / 2) / H, 46, ink, 0.74), W, H, scale);
}

function flower(x: Ctx, cx: number, cy: number, r: number, petal: string, core: string, turn: number) {
  x.fillStyle = petal;
  for (let i = 0; i < 5; i++) {
    const a = turn + (i * Math.PI * 2) / 5;
    x.beginPath();
    x.ellipse(cx + Math.cos(a) * r * 0.55, cy + Math.sin(a) * r * 0.55, r * 0.5, r * 0.32, a, 0, Math.PI * 2);
    x.fill();
  }
  x.fillStyle = core;
  x.beginPath();
  x.arc(cx, cy, r * 0.28, 0, Math.PI * 2);
  x.fill();
}

function grass(x: Ctx, cx: number, base: number, w: number, h: number, color: string, sway: number) {
  x.strokeStyle = color;
  x.lineCap = 'round';
  x.lineWidth = Math.max(2, w * 0.08);
  for (let i = 0; i < 7; i++) {
    const bx = cx - w / 2 + (w * i) / 6;
    x.beginPath();
    x.moveTo(bx, base);
    x.quadraticCurveTo(bx + sway * h * 0.2, base - h * 0.6, bx + sway * h * 0.35 + (i % 2 ? 4 : -4), base - h * (0.75 + 0.25 * ((i * 37) % 3) / 2));
    x.stroke();
  }
}

/** Phase 7 occasion templates; `phase` (0..1) animates them in animated outputs. */
function drawOccasion(x: Ctx, d: Decor, W: number, H: number, scale: number, phase: number) {
  const s = Math.min(W, H);
  const wave = Math.sin(phase * Math.PI * 2);
  x.save();
  switch (d.kind) {
    case 'nowruz': {
      flower(x, W * 0.11, H * 0.11, s * 0.08, '#ff8fab', '#ffd43b', phase * Math.PI);
      flower(x, W * 0.89, H * 0.1, s * 0.065, '#ffc2d1', '#ffd43b', -phase * Math.PI);
      flower(x, W * 0.82, H * 0.24, s * 0.04, '#ff8fab', '#ffd43b', phase * Math.PI * 2);
      grass(x, W * 0.13, H * (d.text.trim() ? 0.8 : 0.97), s * 0.2, s * 0.16, '#40c057', wave);
      grass(x, W * 0.87, H * (d.text.trim() ? 0.8 : 0.97), s * 0.2, s * 0.14, '#2f9e44', -wave);
      // a drifting petal
      x.fillStyle = '#ffb3c6';
      x.beginPath();
      x.ellipse(W * (0.3 + 0.4 * phase), H * (0.18 + 0.1 * wave), s * 0.02, s * 0.012, phase * 6, 0, Math.PI * 2);
      x.fill();
      ribbon(x, d, W, H, scale, d.color);
      break;
    }
    case 'yalda': {
      // pomegranate
      const px = W * 0.13, py = H * 0.14, pr = s * 0.08;
      x.fillStyle = '#c92a2a';
      x.beginPath();
      x.arc(px, py, pr, 0, Math.PI * 2);
      x.fill();
      x.fillStyle = '#862e2e';
      x.beginPath();
      x.moveTo(px - pr * 0.3, py - pr * 0.85);
      x.lineTo(px, py - pr * 1.3);
      x.lineTo(px + pr * 0.3, py - pr * 0.85);
      x.fill();
      // watermelon slice
      const wx = W * 0.86, wy = H * 0.16, wr = s * 0.11;
      x.fillStyle = '#2b8a3e';
      x.beginPath();
      x.arc(wx, wy, wr, 0, Math.PI);
      x.fill();
      x.fillStyle = '#ff6b6b';
      x.beginPath();
      x.arc(wx, wy, wr * 0.82, 0, Math.PI);
      x.fill();
      x.fillStyle = '#212529';
      for (const [dx, dy] of [[-0.4, 0.25], [0, 0.45], [0.4, 0.25], [-0.15, 0.2], [0.18, 0.2]]) {
        x.beginPath();
        x.ellipse(wx + dx * wr, wy + dy * wr, wr * 0.05, wr * 0.08, 0, 0, Math.PI * 2);
        x.fill();
      }
      // falling seeds
      x.fillStyle = '#e03131';
      for (let i = 0; i < 4; i++) {
        const t = (phase + i / 4) % 1;
        x.beginPath();
        x.arc(W * (0.25 + i * 0.17), H * (0.05 + t * 0.2), s * 0.012, 0, Math.PI * 2);
        x.fill();
      }
      ribbon(x, d, W, H, scale, d.color);
      break;
    }
    case 'ramadan': {
      // crescent
      const cx = W * 0.85, cy = H * 0.14, r = s * 0.09;
      // the moon minus an offset circle, via a clip (never erases the sticker underneath)
      x.save();
      x.beginPath();
      x.rect(0, 0, W, H);
      x.arc(cx + r * 0.45, cy - r * 0.2, r * 0.85, 0, Math.PI * 2, true);
      x.clip('evenodd');
      x.fillStyle = '#ffd43b';
      x.beginPath();
      x.arc(cx, cy, r, 0, Math.PI * 2);
      x.fill();
      x.restore();
      // twinkling stars
      x.fillStyle = '#fff3bf';
      [[0.12, 0.1, 0.03], [0.25, 0.2, 0.018], [0.68, 0.06, 0.02]].forEach(([sx, sy, sr], i) => {
        star(x, W * sx, H * sy, s * sr * (0.7 + 0.3 * Math.sin((phase + i / 3) * Math.PI * 2)), 4, 0.4);
        x.fill();
      });
      // lantern
      const lx = W * 0.14, ly = H * 0.22 + wave * H * 0.01;
      x.strokeStyle = '#ffd43b';
      x.lineWidth = Math.max(2, 3 * scale);
      x.beginPath();
      x.moveTo(lx, 0);
      x.lineTo(lx, ly - s * 0.06);
      x.stroke();
      x.fillStyle = '#f08c00';
      roundRect(x, lx - s * 0.04, ly - s * 0.06, s * 0.08, s * 0.11, s * 0.02);
      x.fill();
      x.fillStyle = '#fff3bf';
      roundRect(x, lx - s * 0.022, ly - s * 0.035, s * 0.044, s * 0.06, s * 0.01);
      x.fill();
      ribbon(x, d, W, H, scale, d.color);
      break;
    }
    case 'birthday': {
      const balloon = (bx: number, by: number, r: number, c: string) => {
        x.strokeStyle = '#868e96';
        x.lineWidth = Math.max(1.5, 2 * scale);
        x.beginPath();
        x.moveTo(bx, by + r * 1.2);
        x.quadraticCurveTo(bx - r * 0.3, by + r * 2, bx, by + r * 2.6);
        x.stroke();
        x.fillStyle = c;
        x.beginPath();
        x.ellipse(bx, by, r * 0.85, r * 1.1, 0, 0, Math.PI * 2);
        x.fill();
        x.fillStyle = 'rgba(255,255,255,0.45)';
        x.beginPath();
        x.ellipse(bx - r * 0.3, by - r * 0.4, r * 0.18, r * 0.3, -0.5, 0, Math.PI * 2);
        x.fill();
      };
      balloon(W * 0.1, H * (0.12 + 0.015 * wave), s * 0.06, '#ff6b6b');
      balloon(W * 0.2, H * (0.08 - 0.015 * wave), s * 0.05, '#4dabf7');
      balloon(W * 0.88, H * (0.1 + 0.015 * wave), s * 0.06, '#ffd43b');
      const colors = ['#ff6b6b', '#4dabf7', '#ffd43b', '#51cf66', '#cc5de8'];
      for (let i = 0; i < 10; i++) {
        const t = (phase + i / 10) % 1;
        x.save();
        x.translate(W * (0.3 + ((i * 53) % 40) / 100), H * (0.02 + t * 0.25));
        x.rotate(t * 6 + i);
        x.fillStyle = colors[i % colors.length];
        x.fillRect(-s * 0.012, -s * 0.005, s * 0.024, s * 0.01);
        x.restore();
      }
      ribbon(x, d, W, H, scale, d.color);
      break;
    }
    case 'football': {
      // the ball, spinning a little
      const bx = W * 0.84, by = H * (d.text.trim() ? 0.68 : 0.84), br = s * 0.1;
      x.translate(bx, by);
      x.rotate(phase * Math.PI * 2);
      x.fillStyle = '#ffffff';
      x.strokeStyle = '#212529';
      x.lineWidth = Math.max(2, 3 * scale);
      x.beginPath();
      x.arc(0, 0, br, 0, Math.PI * 2);
      x.fill();
      x.stroke();
      x.fillStyle = '#212529';
      const pent = (pxc: number, pyc: number, pr: number) => {
        x.beginPath();
        for (let i = 0; i < 5; i++) {
          const a = -Math.PI / 2 + (i * Math.PI * 2) / 5;
          if (i) x.lineTo(pxc + Math.cos(a) * pr, pyc + Math.sin(a) * pr);
          else x.moveTo(pxc + Math.cos(a) * pr, pyc + Math.sin(a) * pr);
        }
        x.closePath();
        x.fill();
      };
      pent(0, 0, br * 0.32);
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / 5;
        pent(Math.cos(a) * br * 0.78, Math.sin(a) * br * 0.78, br * 0.18);
      }
      x.setTransform(1, 0, 0, 1, 0, 0);
      // motion lines
      x.strokeStyle = 'rgba(33,37,41,0.5)';
      x.lineWidth = Math.max(2, 3 * scale);
      for (let i = 0; i < 3; i++) {
        x.beginPath();
        x.moveTo(bx - br * (1.4 + i * 0.1) - s * 0.08, by - br * 0.5 + i * br * 0.5);
        x.lineTo(bx - br * 1.2, by - br * 0.5 + i * br * 0.5);
        x.stroke();
      }
      ribbon(x, d, W, H, scale, d.color);
      break;
    }
  }
  x.restore();
}

/** Parts drawn BEFORE the art (the polaroid card). */
export function drawDecorUnder(x: Ctx, d: Decor | null | undefined, W: number, H: number, scale: number): void {
  if (!d || d.kind !== 'polaroid') return;
  x.save();
  x.shadowColor = 'rgba(0,0,0,0.3)';
  x.shadowBlur = 10 * scale;
  x.shadowOffsetY = 3 * scale;
  x.fillStyle = d.color;
  roundRect(x, 4 * scale, 4 * scale, W - 8 * scale, H - 10 * scale, 10 * scale);
  x.fill();
  x.restore();
}

/** Parts drawn AFTER the art. `phase` (0..1) animates sparkles and hearts in animated outputs. */
export function drawDecorOver(x: Ctx, d: Decor | null | undefined, W: number, H: number, scale: number, phase = 0): void {
  if (!d || d.kind === 'none') return;
  if ((OCCASIONS as readonly string[]).includes(d.kind)) return drawOccasion(x, d, W, H, scale, phase);
  const s = Math.min(W, H);
  const lw = Math.max(2, 4 * scale);
  x.save();
  x.lineJoin = 'round';
  switch (d.kind) {
    case 'bubble': {
      const bx = W * 0.08, by = H * 0.02, bw = W * 0.84, bh = H * 0.22;
      roundRect(x, bx, by, bw, bh, bh * 0.35);
      x.moveTo(bx + bw * 0.3, by + bh);
      x.lineTo(bx + bw * 0.24, by + bh + H * 0.07);
      x.lineTo(bx + bw * 0.42, by + bh);
      x.fillStyle = d.color;
      x.strokeStyle = '#111111';
      x.lineWidth = lw;
      x.fill();
      x.stroke();
      if (d.text.trim()) drawText(x, textLayer(d.text, 0.5, (by + bh / 2) / H, 52, '#111111', 0.76), W, H, scale);
      break;
    }
    case 'thought': {
      x.fillStyle = d.color;
      x.strokeStyle = '#111111';
      x.lineWidth = lw;
      x.beginPath();
      x.ellipse(W * 0.5, H * 0.13, W * 0.42, H * 0.11, 0, 0, Math.PI * 2);
      x.fill();
      x.stroke();
      for (const [cx, cy, r] of [[0.3, 0.27, 0.03], [0.24, 0.32, 0.018]]) {
        x.beginPath();
        x.arc(W * cx, H * cy, s * r, 0, Math.PI * 2);
        x.fill();
        x.stroke();
      }
      if (d.text.trim()) drawText(x, textLayer(d.text, 0.5, 0.13, 48, '#111111', 0.72), W, H, scale);
      break;
    }
    case 'banner': {
      const y = H * 0.8, h = H * 0.15, x0 = W * 0.04, w = W * 0.92, fold = W * 0.06;
      x.fillStyle = shade(d.color, -0.25);
      x.fillRect(x0 - fold * 0.2, y + h * 0.2, fold * 1.4, h);
      x.fillRect(x0 + w - fold * 1.2, y + h * 0.2, fold * 1.4, h);
      x.fillStyle = d.color;
      x.beginPath();
      x.moveTo(x0 + fold * 0.6, y);
      x.lineTo(x0 + w - fold * 0.6, y);
      x.lineTo(x0 + w - fold * 0.6, y + h);
      x.lineTo(x0 + fold * 0.6, y + h);
      x.closePath();
      x.fill();
      if (d.text.trim()) drawText(x, textLayer(d.text, 0.5, (y + h / 2) / H, 46, '#ffffff', 0.74), W, H, scale);
      break;
    }
    case 'frame': {
      x.strokeStyle = d.color;
      x.lineWidth = 10 * scale;
      x.shadowColor = 'rgba(0,0,0,0.25)';
      x.shadowBlur = 6 * scale;
      roundRect(x, 8 * scale, 8 * scale, W - 16 * scale, H - 16 * scale, 24 * scale);
      x.stroke();
      break;
    }
    case 'polaroid': {
      if (d.text.trim()) drawText(x, textLayer(d.text, 0.5, 0.88, 44, '#222222', 0.8), W, H, scale);
      break;
    }
    case 'sparkles': {
      const spots = [[0.1, 0.12, 0.07], [0.88, 0.18, 0.05], [0.14, 0.82, 0.05], [0.9, 0.86, 0.07], [0.5, 0.05, 0.035]];
      x.fillStyle = d.color;
      x.strokeStyle = '#ffffff';
      x.lineWidth = lw * 0.6;
      spots.forEach(([cx, cy, r], i) => {
        const tw = 0.75 + 0.25 * Math.sin((phase + i * 0.2) * Math.PI * 2);
        star(x, W * cx, H * cy, s * r * tw, 4, 0.35);
        x.fill();
        x.stroke();
      });
      break;
    }
    case 'hearts': {
      const spots = [[0.12, 0.2, 0.08], [0.86, 0.14, 0.06], [0.1, 0.78, 0.06], [0.9, 0.8, 0.08]];
      x.fillStyle = d.color;
      x.strokeStyle = '#ffffff';
      x.lineWidth = lw * 0.6;
      spots.forEach(([cx, cy, r], i) => {
        const up = Math.sin((phase + i * 0.25) * Math.PI * 2) * 0.02;
        heart(x, W * cx, H * (cy + up), s * r);
        x.fill();
        x.stroke();
      });
      break;
    }
    case 'burst': {
      const cx = W * 0.8, cy = H * 0.18, r = s * 0.17;
      x.fillStyle = d.color;
      x.strokeStyle = '#ffffff';
      x.lineWidth = lw;
      star(x, cx, cy, r, 12, 0.78);
      x.fill();
      x.stroke();
      if (d.text.trim()) drawText(x, { ...textLayer(d.text, cx / W, cy / H, 34, '#ffffff', (r * 1.3) / W), rotation: -12 }, W, H, scale);
      break;
    }
    case 'tape': {
      x.fillStyle = d.color;
      x.globalAlpha = 0.85;
      for (const [cx, cy, a] of [[0.12, 0.08, -0.6], [0.88, 0.08, 0.6]]) {
        x.save();
        x.translate(W * cx, H * cy);
        x.rotate(a);
        x.fillRect(-s * 0.13, -s * 0.035, s * 0.26, s * 0.07);
        x.restore();
      }
      break;
    }
  }
  x.restore();
}

/** A colour lighter (+) or darker (−) by `k` (−1 … 1). */
function shade(hex: string, k: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = (v: number) => Math.round(Math.min(255, Math.max(0, k < 0 ? v * (1 + k) : v + (255 - v) * k)));
  return `#${[n >> 16, (n >> 8) & 255, n & 255].map((v) => ch(v).toString(16).padStart(2, '0')).join('')}`;
}
