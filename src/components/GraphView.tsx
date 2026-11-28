import { useMemo, useState } from 'react';
import { useNav } from '../app/nav';
import { useStore } from '../app/store';
import { GraphCanvas } from './GraphCanvas';

export function GraphView() {
  const store = useStore();
  const nav = useNav();
  const [showEmpty, setShowEmpty] = useState(true);
  const [filter, setFilter] = useState('');
  const version = store.getVersion();
  const data = useMemo(() => store.index.graph(showEmpty), [store, showEmpty, version]);

  return (
    <div className="view graph">
      <div className="graph-toolbar">
        <input className="search-input" placeholder="ノードを絞り込み" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <label>
          <input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} /> 未作成のリンクを表示
        </label>
        <span className="muted">
          {data.nodes.length} ノード ・ {data.links.length} リンク
        </span>
      </div>
      <GraphCanvas data={data} filter={filter} onOpen={(t, newTab) => nav.openPage(t, newTab)} />
    </div>
  );
}
