import { titleKey } from '../core/title';

export type View =
  | { kind: 'home' }
  | { kind: 'graph' }
  | { kind: 'search'; query: string }
  | { kind: 'page'; title: string };

export interface Tab {
  id: number;
  stack: View[];
  index: number;
}

export interface TabsState {
  tabs: Tab[];
  active: number;
  nextId: number;
}

export type TabAction =
  | { type: 'open'; view: View; newTab?: boolean }
  | { type: 'back' }
  | { type: 'forward' }
  | { type: 'close'; id: number }
  | { type: 'activate'; id: number }
  | { type: 'rename'; from: string; to: string };

const STORAGE_KEY = '7sment.tabs';
const MAX_HISTORY = 50;

export function currentView(tab: Tab): View {
  return tab.stack[tab.index];
}

export function sameView(a: View, b: View): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'page' && b.kind === 'page') return titleKey(a.title) === titleKey(b.title);
  if (a.kind === 'search' && b.kind === 'search') return a.query === b.query;
  return true;
}

export function initialTabs(): TabsState {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as TabsState | null;
    if (saved && Array.isArray(saved.tabs) && saved.tabs.length > 0 && saved.tabs.every((t) => Array.isArray(t.stack) && t.stack[t.index])) {
      return saved;
    }
  } catch {
    // 壊れていれば初期化
  }
  return { tabs: [{ id: 1, stack: [{ kind: 'home' }], index: 0 }], active: 1, nextId: 2 };
}

export function saveTabs(state: TabsState): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function updateActive(state: TabsState, fn: (tab: Tab) => Tab): TabsState {
  return { ...state, tabs: state.tabs.map((t) => (t.id === state.active ? fn(t) : t)) };
}

export function tabsReducer(state: TabsState, action: TabAction): TabsState {
  switch (action.type) {
    case 'open': {
      if (action.newTab) {
        const tab: Tab = { id: state.nextId, stack: [action.view], index: 0 };
        const at = state.tabs.findIndex((t) => t.id === state.active) + 1;
        const tabs = [...state.tabs.slice(0, at), tab, ...state.tabs.slice(at)];
        return { tabs, active: tab.id, nextId: state.nextId + 1 };
      }
      return updateActive(state, (tab) => {
        const cur = currentView(tab);
        if (sameView(cur, action.view)) return tab;
        // 検索語の入力中は履歴を積まずに置き換える
        if (cur.kind === 'search' && action.view.kind === 'search') {
          const stack = [...tab.stack];
          stack[tab.index] = action.view;
          return { ...tab, stack };
        }
        const stack = [...tab.stack.slice(0, tab.index + 1), action.view].slice(-MAX_HISTORY);
        return { ...tab, stack, index: stack.length - 1 };
      });
    }
    case 'back':
      return updateActive(state, (tab) => (tab.index > 0 ? { ...tab, index: tab.index - 1 } : tab));
    case 'forward':
      return updateActive(state, (tab) => (tab.index < tab.stack.length - 1 ? { ...tab, index: tab.index + 1 } : tab));
    case 'activate':
      return state.tabs.some((t) => t.id === action.id) ? { ...state, active: action.id } : state;
    case 'close': {
      const idx = state.tabs.findIndex((t) => t.id === action.id);
      if (idx < 0) return state;
      const tabs = state.tabs.filter((t) => t.id !== action.id);
      if (tabs.length === 0) {
        return { tabs: [{ id: state.nextId, stack: [{ kind: 'home' }], index: 0 }], active: state.nextId, nextId: state.nextId + 1 };
      }
      const active = state.active === action.id ? tabs[Math.min(idx, tabs.length - 1)].id : state.active;
      return { ...state, tabs, active };
    }
    case 'rename': {
      const from = titleKey(action.from);
      const rename = (v: View): View => (v.kind === 'page' && titleKey(v.title) === from ? { kind: 'page', title: action.to } : v);
      return { ...state, tabs: state.tabs.map((t) => ({ ...t, stack: t.stack.map(rename) })) };
    }
  }
}
