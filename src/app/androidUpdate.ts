// Android 版のアップデートのお知らせ。APK は勝手に入れ替えられないので、新しい版があればダウンロードを勧める
import { App as NativeApp } from '@capacitor/app';
import { isNewerVersion } from '../core/version';

const LATEST_RELEASE = 'https://api.github.com/repos/tempuraneco/7SMent/releases/latest';

interface Release {
  tag_name: string;
  assets: Array<{ name: string; browser_download_url: string }>;
}

export async function checkAndroidUpdate(): Promise<void> {
  const [{ version }, res] = await Promise.all([NativeApp.getInfo(), fetch(LATEST_RELEASE)]);
  if (!res.ok) return;
  const release = (await res.json()) as Release;
  const latest = release.tag_name.replace(/^v/, '');
  const apk = release.assets.find((a) => a.name.endsWith('.apk'));
  if (!apk || !isNewerVersion(latest, version)) return;
  if (confirm(`新しいバージョン ${latest} があります（いまは ${version}）。\nAPK をダウンロードしますか？ ダウンロードしたファイルを開くと上書きでインストールできます。`)) {
    window.open(apk.browser_download_url, '_blank');
  }
}
