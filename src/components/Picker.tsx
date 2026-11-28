import { useEffect, useRef, useState } from 'react';

export interface PickerItem {
  id: string;
  label: string;
  detail?: string;
  run(newTab: boolean): void;
}

interface Props {
  placeholder: string;
  items(query: string): PickerItem[];
  onClose(): void;
  hint?: string;
}

/** クイックスイッチャーとコマンドパレット共通のモーダル */
export function Picker({ placeholder, items, onClose, hint }: Props) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const list = items(query);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => setSelected(0), [query]);
  useEffect(() => {
    listRef.current?.children[selected]?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const choose = (item: PickerItem | undefined, newTab: boolean) => {
    if (!item) return;
    onClose();
    item.run(newTab);
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="picker" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          className="picker-input"
          placeholder={placeholder}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSelected((s) => Math.min(s + 1, list.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSelected((s) => Math.max(s - 1, 0));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              choose(list[selected], e.ctrlKey || e.metaKey);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            }
          }}
        />
        <ul className="picker-list" ref={listRef}>
          {list.map((item, i) => (
            <li
              key={item.id}
              className={i === selected ? 'selected' : ''}
              onMouseEnter={() => setSelected(i)}
              onClick={(e) => choose(item, e.ctrlKey || e.metaKey)}
            >
              <span>{item.label}</span>
              {item.detail && <span className="muted">{item.detail}</span>}
            </li>
          ))}
          {list.length === 0 && <li className="muted">該当なし</li>}
        </ul>
        {hint && <div className="picker-hint muted">{hint}</div>}
      </div>
    </div>
  );
}
