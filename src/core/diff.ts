export interface DiffLine {
  type: 'same' | 'add' | 'del';
  text: string;
}

/** LCS 表を作る上限（行数の積）。超える場合は中間部分をまとめて削除 + 追加として返す */
const MAX_CELLS = 4_000_000;

/** 行単位の差分（a → b）。競合した 2 つの版の比較に使う */
export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split('\n');
  const y = b.split('\n');
  let start = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  let end = 0;
  while (end < x.length - start && end < y.length - start && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;

  const out: DiffLine[] = x.slice(0, start).map((text) => ({ type: 'same', text }));
  const xs = x.slice(start, x.length - end);
  const ys = y.slice(start, y.length - end);
  const n = xs.length;
  const m = ys.length;

  if (n * m > MAX_CELLS) {
    for (const text of xs) out.push({ type: 'del', text });
    for (const text of ys) out.push({ type: 'add', text });
  } else {
    // lcs[i * (m + 1) + j] = xs[i..] と ys[j..] の最長共通部分列の長さ
    const w = m + 1;
    const lcs = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * w + j] = xs[i] === ys[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (xs[i] === ys[j]) {
        out.push({ type: 'same', text: xs[i] });
        i++;
        j++;
      } else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) {
        out.push({ type: 'del', text: xs[i++] });
      } else {
        out.push({ type: 'add', text: ys[j++] });
      }
    }
    while (i < n) out.push({ type: 'del', text: xs[i++] });
    while (j < m) out.push({ type: 'add', text: ys[j++] });
  }

  for (const text of x.slice(x.length - end)) out.push({ type: 'same', text });
  return out;
}
