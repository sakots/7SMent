export interface StoredFile {
  path: string;
  content: string;
  updated: number;
}

export interface VaultMeta {
  /** ピン留めページ（titleKey） */
  pinned: string[];
  /** 作成日時（titleKey → epoch ms）。ファイルシステムは作成日時を返さないため保管庫側で保持する */
  created: Record<string, number>;
}

export interface VaultStorage {
  readonly kind: 'idb' | 'fs';
  readonly name: string;
  /** assets: 保管庫内の画像のパス */
  loadAll(): Promise<{ files: StoredFile[]; assets: string[] }>;
  write(path: string, content: string): Promise<void>;
  /** 貼り付け・ドロップされた画像を保存する */
  writeAsset(path: string, data: Blob): Promise<void>;
  removeAsset(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  readMeta(): Promise<VaultMeta | null>;
  writeMeta(meta: VaultMeta): Promise<void>;
  readAsset(path: string): Promise<Blob | null>;
}
