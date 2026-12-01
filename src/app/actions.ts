import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { isAndroid } from '../platform';
import { SafVault } from '../storage/android';
import { INTERNAL_VAULT_NAME } from '../storage/idb';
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

/** 新しいページを作って開く。folder（`a/b/` の形）を渡すとそのフォルダの中に作る */
export function newPage(nav: Nav, folder = ''): void {
  nav.openPage(store.createPage('Untitled', '', folder));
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

/** アプリ内保管庫のページ・画像を選んだフォルダへ移し、以後はそのフォルダに保存する（フォルダを選んだあとで確かめる） */
export async function moveVaultWithConfirm(): Promise<void> {
  // フォルダ選択はクリック直後でないと開けないので、確認はフォルダを選んだあとに出す
  await store.moveVaultToFolder((folder) =>
    confirm(
      `${INTERNAL_VAULT_NAME}の ${store.index.pages.size} ページと画像を「${folder}」に .md ファイルとして書き出し、以後はこのフォルダに保存します。\n` +
        `フォルダに同じ名前のファイルがあるページは上書きせずに残します。${INTERNAL_VAULT_NAME}の中身は消しません。`,
    ),
  );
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
