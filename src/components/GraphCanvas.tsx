import { useEffect, useId, useRef, useState } from 'react';
import { DEFAULT_GRAPH_FORCES, stepGraphLayout, type GraphForces, type LayoutNode } from '../core/graphLayout';
import { titleKey } from '../core/title';
import type { GraphData } from '../core/vault';

interface SimNode extends LayoutNode {
  id: string;
  title: string;
  exists: boolean;
  degree: number;
}

interface Props {
  data: GraphData;
  current?: string;
  /** 一致するノードを強調する文字列 */
  filter?: string;
  compact?: boolean;
  onOpen(title: string, newTab: boolean): void;
}

const FORCE_CONTROLS = [
  { key: 'linkDistance', label: 'リンクの距離', min: 15, max: 220, unit: '' },
  { key: 'repulsion', label: '反発力', min: 0, max: 300, unit: '%' },
  { key: 'linkForce', label: 'リンクの引力', min: 0, max: 300, unit: '%' },
  { key: 'centering', label: '中心への引力', min: 0, max: 300, unit: '%' },
] as const;

function readForces(storageKey: string): GraphForces {
  const defaults = { ...DEFAULT_GRAPH_FORCES };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Partial<GraphForces> | null;
    for (const { key, min, max } of FORCE_CONTROLS) {
      const value = saved?.[key];
      if (typeof value === 'number' && value >= min && value <= max) defaults[key] = value;
    }
  } catch {
    // 壊れた設定は初期値で開く
  }
  return defaults;
}

function radius(n: SimNode): number {
  return 3.5 + Math.sqrt(n.degree) * 1.6;
}

/** Obsidian 風のフォースレイアウトグラフ（Canvas 描画・パン/ズーム/ドラッグ対応） */
export function GraphCanvas({ data, current, filter, compact, onOpen }: Props) {
  const id = useId();
  const storageKey = compact ? '7sment.graph.localForces' : '7sment.graph.forces';
  const [forces, setForces] = useState(() => readForces(storageKey));
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const positions = useRef(new Map<string, SimNode>());
  const propsRef = useRef({ current, filter, onOpen, compact, forces });
  propsRef.current = { current, filter, onOpen, compact, forces };
  const kick = useRef<(reheat?: number) => void>(() => {});

  useEffect(() => {
    const canvas = canvasRef.current!;
    const g = canvas.getContext('2d')!;
    const prev = positions.current;
    const nodes: SimNode[] = data.nodes.map((n, i) => {
      const old = prev.get(n.id);
      const angle = i * 2.399963;
      const r = 12 * Math.sqrt(i + 1);
      return { ...n, x: old?.x ?? Math.cos(angle) * r, y: old?.y ?? Math.sin(angle) * r, vx: 0, vy: 0 };
    });
    const byId = new Map(nodes.map((n) => [n.id, n]));
    positions.current = byId;
    const links = data.links.map((l) => [byId.get(l.source)!, byId.get(l.target)!] as const).filter(([a, b]) => a && b);
    const neighbors = new Map<string, Set<string>>();
    for (const [a, b] of links) {
      (neighbors.get(a.id) ?? neighbors.set(a.id, new Set()).get(a.id)!).add(b.id);
      (neighbors.get(b.id) ?? neighbors.set(b.id, new Set()).get(b.id)!).add(a.id);
    }

    const view = { x: 0, y: 0, k: compact ? 0.9 : 1 };
    let alpha = 1;
    let frame = 0;
    let hover: SimNode | null = null;
    let drag: { node: SimNode | null; sx: number; sy: number; vx: number; vy: number; moved: boolean } | null = null;
    let width = 0;
    let height = 0;

    const tick = () => {
      stepGraphLayout(nodes, links, propsRef.current.forces, alpha, drag?.node);
      alpha *= 0.985;
    };

    const toScreen = (n: SimNode) => [(n.x * view.k + view.x + width / 2), (n.y * view.k + view.y + height / 2)] as const;
    const toWorld = (sx: number, sy: number) => [(sx - width / 2 - view.x) / view.k, (sy - height / 2 - view.y) / view.k] as const;

    const draw = () => {
      const css = getComputedStyle(canvas);
      const color = (name: string) => css.getPropertyValue(name).trim();
      const dpr = window.devicePixelRatio || 1;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, width, height);
      const { current: cur, filter: flt, compact: small } = propsRef.current;
      const curKey = cur ? titleKey(cur) : '';
      const focus = hover ?? (curKey ? byId.get(curKey) ?? null : null);
      const near = focus ? neighbors.get(focus.id) ?? new Set<string>() : null;
      const q = flt?.trim().toLowerCase() ?? '';

      g.lineWidth = 1;
      for (const [a, b] of links) {
        const lit = focus && (a === focus || b === focus);
        g.strokeStyle = lit ? color('--accent') : color('--graph-link');
        g.globalAlpha = lit ? 0.9 : 0.6;
        const [ax, ay] = toScreen(a);
        const [bx, by] = toScreen(b);
        g.beginPath();
        g.moveTo(ax, ay);
        g.lineTo(bx, by);
        g.stroke();
      }
      g.globalAlpha = 1;
      for (const n of nodes) {
        const [x, y] = toScreen(n);
        if (x < -50 || y < -50 || x > width + 50 || y > height + 50) continue;
        const r = radius(n) * Math.max(0.6, Math.min(view.k, 2));
        const dim = (q && !n.title.toLowerCase().includes(q)) || (near && n !== focus && !near.has(n.id));
        g.globalAlpha = dim ? 0.25 : 1;
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        if (n.id === curKey) g.fillStyle = color('--accent');
        else if (n.exists) g.fillStyle = color('--graph-node');
        else g.fillStyle = color('--graph-empty');
        g.fill();
        const showLabel = small || view.k > 0.7 || n === focus || near?.has(n.id);
        if (showLabel) {
          g.fillStyle = color('--fg');
          g.globalAlpha = dim ? 0.2 : n === focus ? 1 : 0.75;
          g.font = `${n === focus ? 'bold ' : ''}12px system-ui, sans-serif`;
          g.textAlign = 'center';
          g.fillText(n.title, x, y + r + 13);
        }
      }
      g.globalAlpha = 1;
    };

    const loop = () => {
      frame = 0;
      if (alpha > 0.005 || drag) tick();
      draw();
      if (alpha > 0.005 || drag) frame = requestAnimationFrame(loop);
    };
    const start = (reheat = 0) => {
      alpha = Math.max(alpha, reheat);
      if (!frame) frame = requestAnimationFrame(loop);
    };
    kick.current = start;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      start();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const hit = (e: PointerEvent | MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const [wx, wy] = toWorld(e.clientX - rect.left, e.clientY - rect.top);
      let best: SimNode | null = null;
      let bestD = Infinity;
      for (const n of nodes) {
        const d = Math.hypot(n.x - wx, n.y - wy);
        if (d < radius(n) + 6 / view.k && d < bestD) {
          best = n;
          bestD = d;
        }
      }
      return best;
    };

    // 2 本指のピンチで拡大縮小（指の中点の位置を保つ）
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch: { d: number; k: number; wx: number; wy: number } | null = null;
    const pinchPoint = () => {
      const [a, b] = [...pointers.values()];
      const rect = canvas.getBoundingClientRect();
      return { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2 - rect.left, my: (a.y + b.y) / 2 - rect.top };
    };

    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size >= 2) {
        drag = null;
        if (pointers.size === 2) {
          const p = pinchPoint();
          const [wx, wy] = toWorld(p.mx, p.my);
          pinch = { d: Math.max(p.d, 1), k: view.k, wx, wy };
        }
        return;
      }
      drag = { node: hit(e), sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false };
      start(drag.node ? 0.3 : 0);
    };
    const onMove = (e: PointerEvent) => {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size >= 2) {
        const p = pinchPoint();
        view.k = Math.min(4, Math.max(0.15, (pinch.k * p.d) / pinch.d));
        view.x = p.mx - width / 2 - pinch.wx * view.k;
        view.y = p.my - height / 2 - pinch.wy * view.k;
        start();
        return;
      }
      if (drag) {
        const dx = e.clientX - drag.sx;
        const dy = e.clientY - drag.sy;
        if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
        if (drag.node) {
          const rect = canvas.getBoundingClientRect();
          const [wx, wy] = toWorld(e.clientX - rect.left, e.clientY - rect.top);
          drag.node.x = wx;
          drag.node.y = wy;
          alpha = Math.max(alpha, 0.3);
        } else {
          view.x = drag.vx + dx;
          view.y = drag.vy + dy;
        }
        start();
        return;
      }
      const h = hit(e);
      if (h !== hover) {
        hover = h;
        canvas.style.cursor = h ? 'pointer' : 'grab';
        start();
      }
    };
    const onUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      const d = drag;
      drag = null;
      if (d && !d.moved && d.node) propsRef.current.onOpen(d.node.title, e.ctrlKey || e.metaKey);
      start();
    };
    const onLeave = () => {
      hover = null;
      start();
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const [wx, wy] = toWorld(sx, sy);
      view.k = Math.min(4, Math.max(0.15, view.k * Math.exp(-e.deltaY * 0.0015)));
      view.x = sx - width / 2 - wx * view.k;
      view.y = sy - height / 2 - wy * view.k;
      start();
    };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    start(1);

    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [data, compact]);

  // 強調表示の変更は再描画だけ
  useEffect(() => kick.current(), [current, filter]);

  // カメラと現在の座標は保ったまま、止まったシミュレーションを再開する
  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(forces));
    kick.current(1);
  }, [forces, storageKey]);

  return (
    <div className="graph-stage">
      <canvas ref={canvasRef} className="graph-canvas" />
      <details className="graph-settings">
        <summary>配置設定</summary>
        <div className="graph-forces">
          {FORCE_CONTROLS.map(({ key, label, min, max, unit }) => {
            const inputId = `${id}-${key}`;
            return (
              <div className="graph-force" key={key}>
                <label htmlFor={inputId}>{label}</label>
                <output htmlFor={inputId}>{forces[key]}{unit}</output>
                <input
                  id={inputId}
                  type="range"
                  min={min}
                  max={max}
                  value={forces[key]}
                  onChange={(e) => setForces({ ...forces, [key]: e.currentTarget.valueAsNumber })}
                />
              </div>
            );
          })}
          <button type="button" onClick={() => setForces(DEFAULT_GRAPH_FORCES)}>初期値に戻す</button>
        </div>
      </details>
    </div>
  );
}
