/** 空白区切りの各語が部分一致またはサブシーケンス一致すればスコアを返す。一致しなければ null */
export function fuzzyScore(query: string, text: string): number | null {
  const t = text.toLowerCase();
  let total = 0;
  for (const term of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    const idx = t.indexOf(term);
    if (idx >= 0) {
      total += 1000 - idx * 2 + (idx === 0 ? 500 : 0) - (t.length - term.length) * 0.5;
      continue;
    }
    let from = 0;
    let last = -2;
    let score = 0;
    for (const ch of term) {
      const f = t.indexOf(ch, from);
      if (f < 0) return null;
      score += f === last + 1 ? 10 : 1;
      last = f;
      from = f + 1;
    }
    total += score - t.length * 0.1;
  }
  return total;
}
