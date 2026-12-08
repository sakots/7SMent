import { describe, expect, it } from 'vitest';
import { DEFAULT_GRAPH_FORCES, stepGraphLayout, type GraphForces } from './graphLayout';

function distance(overrides: Partial<GraphForces>, linked: boolean, start: number) {
  const a = { x: -start / 2, y: 0, vx: 0, vy: 0 };
  const b = { x: start / 2, y: 0, vx: 0, vy: 0 };
  const nodes = [a, b];
  const links = linked ? [[a, b] as const] : [];
  const forces = { ...DEFAULT_GRAPH_FORCES, ...overrides };
  let alpha = 1;
  for (let i = 0; i < 30; i++) {
    stepGraphLayout(nodes, links, forces, alpha);
    alpha *= 0.985;
  }
  return b.x - a.x;
}

describe('graph layout forces', () => {
  it('a longer link distance spreads two linked nodes apart', () => {
    const near = distance({ linkDistance: 30 }, true, 60);
    const far = distance({ linkDistance: 200 }, true, 60);
    expect(far - near).toBeGreaterThan(40);
  });

  it('higher repulsion spreads nodes even without a link', () => {
    const low = distance({ repulsion: 0 }, false, 50);
    const high = distance({ repulsion: 300 }, false, 50);
    expect(high - low).toBeGreaterThan(15);
  });

  it('link strength pulls linked nodes together without affecting unlinked nodes', () => {
    const forces = { repulsion: 0, centering: 0 };
    const linkedNear = distance({ ...forces, linkForce: 250 }, true, 160);
    const linkedFar = distance({ ...forces, linkForce: 0 }, true, 160);
    expect(linkedFar - linkedNear).toBeGreaterThan(50);
    expect(distance({ ...forces, linkForce: 250 }, false, 160)).toBe(160);
  });

  it('centering draws otherwise unlinked nodes toward the origin', () => {
    expect(distance({ centering: 300, repulsion: 0 }, false, 160)).toBeLessThan(95);
  });
});
