export interface GraphForces {
  /** ズーム 100% でのリンクの自然長 */
  linkDistance: number;
  /** 従来の強さを 100 とした倍率 */
  repulsion: number;
  linkForce: number;
  centering: number;
}

export const DEFAULT_GRAPH_FORCES: GraphForces = {
  linkDistance: 60,
  repulsion: 100,
  linkForce: 100,
  centering: 100,
};

export interface LayoutNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export function stepGraphLayout(
  nodes: readonly LayoutNode[],
  links: readonly (readonly [LayoutNode, LayoutNode])[],
  forces: GraphForces,
  alpha: number,
  pinned?: LayoutNode | null,
): void {
  const repel = forces.repulsion * 18 * alpha;
  const spring = forces.linkForce * 0.0004 * alpha;
  const center = forces.centering * 0.00012 * alpha;
  if (repel) {
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.01) {
          dx = Math.random() - 0.5;
          dy = Math.random() - 0.5;
          d2 = 0.5;
        }
        if (d2 > 250000) continue;
        // 近接時に反発力の上限を設け、強い設定でもノードが飛ばないようにする。
        const f = repel / (Math.max(d2, 64) * Math.sqrt(d2));
        a.vx += dx * f;
        a.vy += dy * f;
        b.vx -= dx * f;
        b.vy -= dy * f;
      }
    }
  }
  if (spring) {
    for (const [a, b] of links) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = ((d - forces.linkDistance) * spring) / d;
      a.vx += dx * f;
      a.vy += dy * f;
      b.vx -= dx * f;
      b.vy -= dy * f;
    }
  }
  for (const n of nodes) {
    if (n === pinned) {
      n.vx = n.vy = 0;
      continue;
    }
    n.vx = (n.vx - n.x * center) * 0.6;
    n.vy = (n.vy - n.y * center) * 0.6;
    n.x += n.vx;
    n.y += n.vy;
  }
}
