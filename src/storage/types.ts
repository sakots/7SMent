export interface StoredFile {
  path: string;
  content: string;
  updated: number;
}

/** 本文を読まずに得られるファイルの情報（他の端末での変更の検出に使う） */
export interface FileStat {
  path: string;
  updated: number;
}

export interface VaultMeta {
  /** ピン留めページ（titleKey） */
  pinned: string[];
  /** 作成日時（titleKey → epoch ms）。ファイルシステムは作成日時を返さないため保管庫側で保持する */
  created: Record<string, number>;
  /** アプリで作ったフォルダ（`a/b/` の形）。ページが入っていないフォルダも残すため保管庫側で持つ */
  folders: string[];
  /** 親フォルダ（直下は ''）ごとの、フォルダの表示順 */
  folderOrder: Record<string, string[]>;
}

export interface VaultListing<F> {
  /** .md ファイル（Syncthing の競合ファイルを含む） */
  files: F[];
  /** 保管庫内の画像のパス */
  assets: string[];
  /** 設定ファイル（.7sment.json）の更新日時。無ければ undefined */
  metaUpdated?: number;
}

export interface VaultStorage {
  /** idb: アプリ内（IndexedDB）、fs: フォルダ（PC のフォルダ、Android のフォルダ）。fs は他の端末からも書き換わる */
  readonly kind: 'idb' | 'fs';
  readonly name: string;
  loadAll(): Promise<VaultListing<StoredFile>>;
  list(): Promise<VaultListing<FileStat>>;
  /** 本文を読む。無いファイルは null */
  read(paths: string[]): Promise<Array<string | null>>;
  write(path: string, content: string): Promise<void>;
  /** 貼り付け・ドロップされた画像を保存する */
  writeAsset(path: string, data: Blob): Promise<void>;
  removeAsset(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  readMeta(): Promise<VaultMeta | null>;
  writeMeta(meta: VaultMeta): Promise<void>;
  readAsset(path: string): Promise<Blob | null>;
  /** 空のフォルダを消す（中に何かあれば消さずに失敗する）。中身ごと消してしまう保管庫（Android）には無い */
  removeEmptyFolder?(path: string): Promise<void>;
}
