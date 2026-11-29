import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { isAndroid } from '../platform';
import { SafVault } from '../storage/android';
import type { Nav } from './nav';
import { store } from './store';
import { toast } from './toast';

export type Theme = 'dark' | 'light';
const THEME_KEY = '7sment.theme';

export function loadTheme(): Theme {
  return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(THEME_KEY, theme);
  if (isAndroid) {
    // ステータスバー・ナビゲーションバーをテーマに合わせる（Dark = 暗い背景に明るいアイコン）
    const bar = getComputedStyle(document.documentElement).getPropertyValue('--bg-2').trim();
    void SafVault.setBackgroundColor({ color: bar });
    void SystemBars.setStyle({ style: theme === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light });
  }
}

export function newPage(nav: Nav): void {
  nav.openPage(store.createPage());
}

export function openDailyNote(nav: Nav): void {
  const d = new Date();
  const title = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  nav.openPage(store.ensurePage(title));
}

export function openRandomPage(nav: Nav): void {
  const titles = store.titles();
  if (titles.length > 0) nav.openPage(titles[Math.floor(Math.random() * titles.length)]);
}

/** 確認してからページを削除する。このページだけが使っている画像も一緒に消す */
export async function deletePageWithConfirm(nav: Nav, title: string): Promise<void> {
  const images = store.imagesOnlyIn(title).length;
  const note = images > 0 ? `\nこのページだけで使っている画像 ${images} 件も削除します。` : '';
  if (!confirm(`「${title}」を削除しますか？${note}`)) return;
  await store.deletePage(title);
  nav.open({ kind: 'home' });
}

export function importScrapboxFile(): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const { imported, skipped } = store.importScrapbox(JSON.parse(await file.text()));
      toast(`${imported} ページを取り込みました${skipped ? `（同名 ${skipped} 件はスキップ）` : ''}`);
    } catch (e) {
      toast(`取り込みに失敗しました: ${(e as Error).message}`, true);
    }
  };
  input.click();
}

export function exportScrapboxFile(): void {
  const name = `${store.storage?.name ?? '7sment'}-scrapbox.json`;
  if (isAndroid) {
    // WebView では a[download] が使えないので「名前を付けて保存」の画面を出す
    SafVault.saveDocument({ name, mime: 'application/json', text: store.exportScrapbox() })
      .then(({ saved }) => saved && toast('書き出しました'))
      .catch((e) => toast(`書き出しに失敗しました: ${e}`, true));
    return;
  }
  const blob = new Blob([store.exportScrapbox()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
