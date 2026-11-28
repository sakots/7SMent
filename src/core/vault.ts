// ページ集合とリンクの索引。バックリンク（Obsidian）と 2-hop リンク（Scrapbox）を提供する。

import { extractLinks } from './parser';
import { titleKey } from './title';

export interface Page {
  title: string;
  /** 保管庫内の相対パス（例: "notes/foo.md"） */
  path: string;
  content: string;
  created: number;
  updated: number;
}

interface OutLink {
  title: string;
  tag: boolean;
  lines: number[];
}

export interface LinkTarget {
  key: string;
  title: string;
  exists: boolean;
  tag: boolean;
}

export interface Backlink {
  page: Page;
  lines: string[];
}

export interface TwoHop {
  via: LinkTarget;
  pages: Page[];
}

export interface GraphNode {
  id: string;
  title: string;
  exists: boolean;
  degree: number;
}

export interface GraphData {
  nodes: GraphNode[];
  links: Array<{ source: string; target: string }>;
}

export interface SearchHit {
  page: Page;
  titleMatch: boolean;
  snippets: string[];
}

const byUpdated = (a: Page, b: Page) => b.updated - a.updated;

export class VaultIndex {
  readonly pages = new Map<string, Page>();
  private out = new Map<string, Map<string, OutLink>>();
  private back = new Map<string, Set<string>>();

  get(title: string): Page | undefined {
    return this.pages.get(titleKey(title));
  }

  has(title: string): boolean {
    return this.pages.has(titleKey(title));
  }

  /** 存在するページならそのタイトル、なければリンクに書かれた表記 */
  label(key: string, fallback: string): string {
    return this.pages.get(key)?.title ?? fallback;
  }

  set(page: Page): void {
    const key = titleKey(page.title);
    this.unlink(key);
    this.pages.set(key, page);
    const links = new Map<string, OutLink>();
    for (const l of extractLinks(page.content)) {
      const k = titleKey(l.target);
      if (!k || k === key) continue;
      const entry = links.get(k);
      if (entry) {
        entry.tag ||= l.tag;
        entry.lines.push(l.line);
      } else {
        links.set(k, { title: l.target, tag: l.tag, lines: [l.line] });
      }
    }
    this.out.set(key, links);
    for (const k of links.keys()) {
      let set = this.back.get(k);
      if (!set) this.back.set(k, (set = new Set()));
      set.add(key);
    }
  }

  delete(title: string): void {
    const key = titleKey(title);
    this.unlink(key);
    this.pages.delete(key);
  }

  private unlink(key: string): void {
    const links = this.out.get(key);
    if (!links) return;
    for (const k of links.keys()) {
      const set = this.back.get(k);
      set?.delete(key);
      if (set?.size === 0) this.back.delete(k);
    }
    this.out.delete(key);
  }

  backlinkKeys(title: string): string[] {
    return [...(this.back.get(titleKey(title)) ?? [])];
  }

  backlinks(title: string): Backlink[] {
    const key = titleKey(title);
    const result: Backlink[] = [];
    for (const src of this.back.get(key) ?? []) {
      const page = this.pages.get(src);
      const entry = this.out.get(src)?.get(key);
      if (!page || !entry) continue;
      const lines = page.content.split('\n');
      result.push({ page, lines: [...new Set(entry.lines)].map((n) => lines[n]) });
    }
    return result.sort((a, b) => byUpdated(a.page, b.page));
  }

  outgoing(title: string): LinkTarget[] {
    const result: LinkTarget[] = [];
    for (const [key, entry] of this.out.get(titleKey(title)) ?? []) {
      result.push({ key, title: this.label(key, entry.title), exists: this.pages.has(key), tag: entry.tag });
    }
    return result;
  }

  /** 直接つながっているページ（リンク先 + リンク元） */
  direct(title: string): Page[] {
    const key = titleKey(title);
    const keys = new Set<string>(this.back.get(key) ?? []);
    for (const k of this.out.get(key)?.keys() ?? []) keys.add(k);
    keys.delete(key);
    return [...keys]
      .map((k) => this.pages.get(k))
      .filter((p): p is Page => !!p)
      .sort(byUpdated);
  }

  /** Scrapbox の 2-hop リンク: 同じページにリンクしている別のページ（未作成のリンク先も含む） */
  twoHop(title: string): TwoHop[] {
    const key = titleKey(title);
    const directKeys = new Set(this.direct(title).map((p) => titleKey(p.title)));
    const result: TwoHop[] = [];
    for (const [via, entry] of this.out.get(key) ?? []) {
      const pages = [...(this.back.get(via) ?? [])]
        .filter((k) => k !== key && !directKeys.has(k))
        .map((k) => this.pages.get(k))
        .filter((p): p is Page => !!p)
        .sort(byUpdated);
      if (pages.length === 0) continue;
      result.push({ via: { key: via, title: this.label(via, entry.title), exists: this.pages.has(via), tag: entry.tag }, pages });
    }
    return result.sort((a, b) => b.pages.length - a.pages.length);
  }

  /** #タグ として使われているリンク先と、それを使うページ数 */
  tags(): Array<{ title: string; count: number }> {
    const counts = new Map<string, { title: string; count: number }>();
    for (const links of this.out.values()) {
      for (const [key, entry] of links) {
        if (!entry.tag) continue;
        const c = counts.get(key);
        if (c) c.count++;
        else counts.set(key, { title: this.label(key, entry.title), count: 1 });
      }
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
  }

  linkCount(title: string): number {
    const key = titleKey(title);
    return (this.back.get(key)?.size ?? 0) + (this.out.get(key)?.size ?? 0);
  }

  graph(includeEmpty: boolean): GraphData {
    const nodes = new Map<string, GraphNode>();
    const links: GraphData['links'] = [];
    for (const [key, page] of this.pages) nodes.set(key, { id: key, title: page.title, exists: true, degree: 0 });
    for (const [src, out] of this.out) {
      for (const [dst, entry] of out) {
        if (!nodes.has(dst)) {
          if (!includeEmpty) continue;
          nodes.set(dst, { id: dst, title: entry.title, exists: false, degree: 0 });
        }
        links.push({ source: src, target: dst });
        nodes.get(src)!.degree++;
        nodes.get(dst)!.degree++;
      }
    }
    return { nodes: [...nodes.values()], links };
  }

  /** 指定ページから depth ホップ以内の部分グラフ */
  local(title: string, depth: number): GraphData {
    const full = this.graph(true);
    const start = titleKey(title);
    const adj = new Map<string, string[]>();
    for (const l of full.links) {
      (adj.get(l.source) ?? adj.set(l.source, []).get(l.source)!).push(l.target);
      (adj.get(l.target) ?? adj.set(l.target, []).get(l.target)!).push(l.source);
    }
    const keep = new Set([start]);
    let frontier = [start];
    for (let d = 0; d < depth; d++) {
      const next: string[] = [];
      for (const k of frontier) {
        for (const n of adj.get(k) ?? []) {
          if (!keep.has(n)) {
            keep.add(n);
            next.push(n);
          }
        }
      }
      frontier = next;
    }
    const nodes = full.nodes.filter((n) => keep.has(n.id));
    if (!nodes.some((n) => n.id === start)) nodes.push({ id: start, title, exists: this.pages.has(start), degree: 0 });
    return { nodes, links: full.links.filter((l) => keep.has(l.source) && keep.has(l.target)) };
  }

  /** タイトル文字列を含むがリンクしていないページ */
  unlinkedMentions(title: string): Backlink[] {
    const key = titleKey(title);
    const needle = title.toLowerCase();
    if (needle.length < 2) return [];
    const linked = this.back.get(key) ?? new Set<string>();
    const result: Backlink[] = [];
    for (const [k, page] of this.pages) {
      if (k === key || linked.has(k)) continue;
      const lines = page.content.split('\n').filter((l) => l.toLowerCase().includes(needle));
      if (lines.length > 0) result.push({ page, lines: lines.slice(0, 3) });
    }
    return result.sort((a, b) => byUpdated(a.page, b.page));
  }

  search(query: string): SearchHit[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return [];
    const hits: SearchHit[] = [];
    for (const page of this.pages.values()) {
      const title = page.title.toLowerCase();
      const content = page.content.toLowerCase();
      if (!terms.every((t) => title.includes(t) || content.includes(t))) continue;
      const snippets = page.content
        .split('\n')
        .filter((l) => terms.some((t) => l.toLowerCase().includes(t)))
        .slice(0, 3);
      hits.push({ page, titleMatch: terms.every((t) => title.includes(t)), snippets });
    }
    return hits.sort((a, b) => Number(b.titleMatch) - Number(a.titleMatch) || byUpdated(a.page, b.page));
  }
}
