// Shots on the screen: the server's simulation (tgcloud/lib/games/physics.js) run again, a tick per frame, and
// the controls the aiming games share: point to aim, a power slider, hold-and-release with a swaying hand,
// and pull-back-and-let-go.
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { createSim, run } from '../../tgcloud/lib/games/physics.js';
import { n, t } from '../i18n';
import { haptic } from '../tg';
import { Button } from '../ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Spot = [number, number, number]; /* id, x, y */
const TICK = 1000 / 60;

/* play(world, balls) shows a shot and says how long it takes (ms); `spots` are where things are now, or null. */
export function useShots(onEvent?: (e: any) => void) {
  const [spots, setSpots] = useState<Spot[] | null>(null);
  const raf = useRef(0);
  const cb = useRef(onEvent);
  cb.current = onEvent;
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const play = (world: any, balls: any[], speed = 1) => {
    cancelAnimationFrame(raf.current);
    const total = run(world, balls).ticks;
    const sim: any = createSim(world, balls);
    const start = performance.now();
    let told = 0;
    const show = () => setSpots(sim.balls.map((b: any) => [b.id, b.x, b.y] as Spot));
    show();
    const frame = (now: number) => {
      const due = Math.min(total, Math.floor(((now - start) * speed) / TICK));
      while (sim.ticks < due && sim.step());
      for (; told < sim.events.length; told += 1) cb.current?.(sim.events[told]);
      show();
      if (sim.ticks < total && due < total) raf.current = requestAnimationFrame(frame);
    };
    raf.current = requestAnimationFrame(frame);
    return (total * TICK) / speed + 120;
  };
  return { spots, play, clear: () => { cancelAnimationFrame(raf.current); setSpots(null); } };
}

/* An animated number from 0 to 1: run(ms, then) → t. For flights that are a curve, not a simulation. */
export function useFlight() {
  const [k, setK] = useState(-1);
  const raf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const go = (ms: number) => {
    cancelAnimationFrame(raf.current);
    const start = performance.now();
    const frame = (now: number) => {
      const x = Math.min(1, (now - start) / ms);
      setK(x);
      if (x < 1) raf.current = requestAnimationFrame(frame);
    };
    setK(0);
    raf.current = requestAnimationFrame(frame);
    return ms;
  };
  return { k, go, clear: () => { cancelAnimationFrame(raf.current); setK(-1); } };
}

/* A picture (viewBox w × h) that says where it is touched, in its own units. */
export function Scene({ w, h, cls = '', children, onDown, onMove, onUp }: { w: number; h: number; cls?: string; children: ComponentChildren; onDown?: (x: number, y: number) => void; onMove?: (x: number, y: number) => void; onUp?: () => void }) {
  const ref = useRef<SVGSVGElement>(null);
  const held = useRef(false);
  const at = (e: PointerEvent, f?: (x: number, y: number) => void) => {
    const b = ref.current!.getBoundingClientRect();
    f?.(((e.clientX - b.left) / b.width) * w, ((e.clientY - b.top) / b.height) * h);
  };
  const p: JSX.HTMLAttributes<SVGSVGElement> = onDown || onMove ? {
    onPointerDown: (e) => { held.current = true; (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId); at(e, onDown || onMove); },
    onPointerMove: (e) => { if (held.current) at(e, onMove); },
    onPointerUp: () => { if (held.current) { held.current = false; onUp?.(); } },
    onPointerCancel: () => { held.current = false; },
  } : {};
  return <svg ref={ref} class={`scene ${cls}${onDown || onMove ? ' live' : ''}`} viewBox={`0 0 ${w} ${h}`} style={{ aspectRatio: `${w} / ${h}`, '--ratio': w / h } as any} {...p}>{children}</svg>;
}

export function Slide({ label, value, min = 0, max = 1, step = 0.01, onInput, show }: { label: string; value: number; min?: number; max?: number; step?: number; onInput: (v: number) => void; show?: string }) {
  return (
    <label class="slide-row">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onInput={(e) => onInput(Number((e.target as HTMLInputElement).value))} />
      <b>{show ?? n(Math.round(value * 100))}</b>
    </label>
  );
}

/* Power, small corrections of the direction, and the button that shoots. */
export function Trigger({ power, setPower, turn, onShoot, busy, label, children }: { power?: number; setPower?: (v: number) => void; turn?: (d: number) => void; onShoot: () => void; busy: boolean; label: string; children?: ComponentChildren }) {
  return (
    <div class="acts trigger">
      {children}
      {setPower && <Slide label={t('power')} value={power!} min={0.05} onInput={setPower} />}
      <div class="acts row">
        {turn && <button class="step" aria-label="left" onClick={() => { haptic.select(); turn(-1); }}>↺</button>}
        <Button disabled={busy} onClick={onShoot}>{label}</Button>
        {turn && <button class="step" aria-label="right" onClick={() => { haptic.select(); turn(1); }}>↻</button>}
      </div>
    </div>
  );
}

/*
 * Hold and release: the mark follows the finger (a bit above it, so that it can be seen) and the hand sways;
 * where it is on release is the throw. Gives { mark, bind } — bind goes to <Scene>.
 */
export function useSway(size: number, lift: number, onThrow: (x: number, y: number) => void) {
  const [mark, setMark] = useState<[number, number] | null>(null);
  const s = useRef({ x: 0, y: 0, on: false, raf: 0, t0: 0, mx: 0, my: 0 });
  useEffect(() => () => cancelAnimationFrame(s.current.raf), []);
  const frame = (now: number) => {
    const q = s.current;
    if (!q.on) return;
    const k = (now - q.t0) / 1000;
    /* steadiest about a second in, then the arm gets tired */
    const a = size * (0.5 + 0.5 * Math.min(2, Math.abs(k - 1)));
    q.mx = q.x + Math.sin(k * 3.1) * a + Math.sin(k * 7.3) * a * 0.3;
    q.my = q.y - lift + Math.cos(k * 2.3) * a + Math.sin(k * 5.9) * a * 0.3;
    setMark([q.mx, q.my]);
    q.raf = requestAnimationFrame(frame);
  };
  const bind = {
    onDown: (x: number, y: number) => { Object.assign(s.current, { x, y, on: true, t0: performance.now() }); haptic.tap(); s.current.raf = requestAnimationFrame(frame); },
    onMove: (x: number, y: number) => { s.current.x = x; s.current.y = y; },
    onUp: () => {
      const q = s.current;
      if (!q.on) return;
      q.on = false;
      cancelAnimationFrame(q.raf);
      setMark(null);
      if (performance.now() - q.t0 > 180) onThrow(q.mx, q.my);
    },
  };
  return { mark, bind };
}
export const ms = (x: number) => Math.max(0, Math.round(x));
