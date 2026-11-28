import { createContext, useContext } from 'react';
import type { View } from './tabs';

export interface Nav {
  open(view: View, newTab?: boolean): void;
  openPage(title: string, newTab?: boolean): void;
}

export const NavContext = createContext<Nav | null>(null);

export function useNav(): Nav {
  const nav = useContext(NavContext);
  if (!nav) throw new Error('NavContext がありません');
  return nav;
}

/** クリックイベントから「新しいタブで開くか」を判定 */
export function wantsNewTab(e: { ctrlKey: boolean; metaKey: boolean; button?: number }): boolean {
  return e.ctrlKey || e.metaKey || e.button === 1;
}
