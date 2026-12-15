import { memo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { JUNCTION_TYPE } from '../circuit/components/junction';
import { listDefinitions } from '../circuit/registry';
import type { ComponentCategory, ComponentDefinition } from '../circuit/definition';
import { useEditor } from '../store/editorStore';
import { snap } from '../circuit/geometry';
import { canvasApi, DND_MIME } from './canvas/Canvas';
import { JunctionMark } from './canvas/TerminalView';
import { getRenderer } from './renderers';
import { GLASS_PANEL, LIBRARY_WIDTH, panelMotion } from './layout';
import { Icon } from './Icon';
import { matchesLibraryQuery, normalizeLibraryQuery } from './librarySearch';
import { toggleMember, useLibraryPreference } from './libraryPreferences';

const CATEGORY_LABEL: Record<ComponentCategory, string> = {
  wiring: '接线',
  source: '电源',
  control: '控制与调节',
  load: '用电器',
  resistance: '电阻',
  meter: '测量仪表',
};

const SCOPES = [
  { id: 'all', label: '全部', hint: '点击或拖入器材，点星标设为常用' },
  { id: 'favorites', label: '常用器材', hint: '点亮星标的器材会保存在此浏览器' },
  { id: 'current', label: '当前实验', hint: '实验台上已使用的器材，每种显示一次' },
] as const;

type LibraryScope = (typeof SCOPES)[number]['id'];
const EMPTY_SET: ReadonlySet<string> = new Set();
const EMPTY_STATES = {
  search: { icon: 'search', title: '没有匹配的器材', hint: '试试其他名称或别名。' },
  favorites: { icon: 'star', title: '还没有常用器材', hint: '在“全部”中点亮卡片星标即可加入。' },
  current: { icon: 'grid', title: '当前实验还没有器材', hint: '从“全部”中添加第一件器材。' },
  all: { icon: 'grid', title: '暂无可用器材', hint: '' },
};

const Preview = memo(function Preview({ def }: { def: ComponentDefinition<any> }) {
  const view = useEditor((s) => s.view);
  if (def.type === JUNCTION_TYPE) {
    return (
      <svg viewBox="-19 -19 38 38" aria-hidden="true" className="pointer-events-none h-full w-full">
        <path d="M-13 0 H13 M0 0 V13" fill="none" stroke={view === 'realistic' ? '#475569' : '#1f2937'} strokeWidth={2} strokeLinecap="round" />
        <JunctionMark view={view} />
      </svg>
    );
  }
  const r = getRenderer(def.type);
  if (!r) return null;
  const Body = view === 'realistic' ? r.realistic : r.schematic;
  const { w, h } = def.size;
  const pad = 14;
  const comp = { id: 'preview', type: def.type, x: 0, y: 0, rotation: 0 as const, params: { ...def.defaultParams } };
  return (
    <svg viewBox={`${-w / 2 - pad} ${-h / 2 - pad} ${w + pad * 2} ${h + pad * 2}`} aria-hidden="true" className="h-full w-full" style={{ pointerEvents: 'none' }}>
      <Body comp={comp} state={undefined} view={view} />
      {def.terminals.map((t) =>
        view === 'realistic' ? (
          <circle
            key={t.id}
            cx={t.x}
            cy={t.y}
            r={8}
            fill={t.polarity === 'positive' ? 'url(#g-post-red)' : t.polarity === 'negative' ? 'url(#g-post-black)' : 'url(#g-post-brass)'}
          />
        ) : (
          <circle key={t.id} cx={t.x} cy={t.y} r={3.2} fill="#fff" stroke="#1f2937" strokeWidth={1.4} />
        ),
      )}
    </svg>
  );
});

function addAtCenter(type: string) {
  const center = canvasApi.center();
  const editor = useEditor.getState();
  const offset = (editor.doc.components.length % 5) * 40;
  editor.addComponent(type, snap(center.x + offset), snap(center.y + offset));
}

function LibraryCard({ def, favorite, onStar }: { def: ComponentDefinition<any>; favorite: boolean; onStar: () => void }) {
  return (
    <div className="relative">
      <button
        type="button"
        draggable
        data-testid={`library-${def.type}`}
        aria-label={def.name}
        title={def.description}
        onDragStart={(event) => {
          event.dataTransfer.setData(DND_MIME, def.type);
          event.dataTransfer.effectAllowed = 'copy';
        }}
        onClick={() => addAtCenter(def.type)}
        className="group flex h-full w-full flex-col rounded-xl border border-slate-200 bg-gradient-to-b from-white to-slate-50 pb-1 pt-1.5 text-slate-700 shadow-[0_1px_0_rgba(15,23,42,0.04)] transition hover:border-blue-300 hover:shadow-md focus-visible:outline-2 focus-visible:outline-blue-600"
      >
        <span className="h-14 w-full px-1.5"><Preview def={def} /></span>
        <span className="mt-0.5 flex min-h-6 items-center pl-2 pr-6 text-balance text-left text-[11.5px] font-medium leading-4 group-hover:text-blue-700">{def.name}</span>
      </button>
      <button
        type="button"
        aria-label={`常用器材：${def.name}`}
        aria-pressed={favorite}
        title={favorite ? '从常用器材中移除' : '加入常用器材'}
        onClick={onStar}
        className={`absolute bottom-1 right-0.5 grid size-6 place-items-center rounded-lg hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-600 ${favorite ? 'text-blue-600' : 'text-slate-500 hover:text-blue-600'}`}
      >
        <Icon name="star" size={13} className={favorite ? 'fill-current' : ''} />
      </button>
    </div>
  );
}

export function Library() {
  const open = useEditor((state) => state.panels.library);
  const [scope, setScope] = useState<LibraryScope>('all');
  const [query, setQuery] = useState('');
  const [favorites, toggleFavorite] = useLibraryPreference('favorites');
  const [collapsedCategories, toggleBrowseCategory] = useLibraryPreference('collapsed');
  const [searchCollapsed, setSearchCollapsed] = useState(EMPTY_SET);
  const searchInput = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const currentTypes = useEditor(useShallow((state) =>
    scope === 'current' ? new Set(state.doc.components.map((component) => component.type)) : EMPTY_SET,
  ));
  const term = normalizeLibraryQuery(query);
  const hasFilters = scope !== 'all' || !!term;
  const emptyState = EMPTY_STATES[term ? 'search' : scope];
  const allowed = scope === 'favorites' ? favorites : scope === 'current' ? currentTypes : null;
  const results = listDefinitions().filter((def) => (!allowed || allowed.has(def.type)) && matchesLibraryQuery(def, term));
  const groups = (Object.keys(CATEGORY_LABEL) as ComponentCategory[]).map((category) => ({
    category, items: results.filter((def) => def.category === category),
  })).filter(({ items }) => items.length > 0);

  function resetResultView() {
    setSearchCollapsed(EMPTY_SET);
    list.current?.scrollTo({ top: 0 });
  }

  function changeQuery(value: string) {
    if (normalizeLibraryQuery(value) !== term) resetResultView();
    setQuery(value);
  }

  function changeScope(value: LibraryScope) {
    if (value !== scope) resetResultView();
    setScope(value);
  }

  function clearSearch() {
    changeQuery('');
    searchInput.current?.focus();
  }

  function leaveEmptyView() {
    if (scope === 'all') clearSearch();
    else {
      changeScope('all');
      searchInput.current?.focus();
    }
  }

  function categoryKey(category: ComponentCategory) {
    return `${scope}:${category}`;
  }

  function toggleCategory(category: ComponentCategory) {
    if (term) setSearchCollapsed((previous) => toggleMember(previous, category));
    else toggleBrowseCategory(categoryKey(category));
  }

  return (
    <aside
      className={`${GLASS_PANEL} left-3 overflow-hidden ${panelMotion('left', open)}`}
      style={{ width: LIBRARY_WIDTH }}
      inert={!open}
      aria-label="器材库"
      aria-hidden={!open}
      data-testid="library"
      data-open={open}
    >
      <div className="shrink-0 border-b border-slate-900/5 px-3 py-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[13px] font-semibold tracking-wide text-slate-800">实验器材</h2>
          <span role="status" className="text-[11px] tabular-nums text-slate-600"><span className="sr-only">符合条件的器材：</span>{results.length} 种</span>
        </div>
        <p className="mt-0.5 px-1 text-[11px] text-slate-600">{SCOPES.find((item) => item.id === scope)?.hint}</p>
        <div className="mt-2.5 flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white pl-2.5 pr-1 text-slate-500 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-100">
          <Icon name="search" size={15} className="shrink-0" />
          <input
            ref={searchInput}
            type="search"
            aria-label="搜索器材名称或别名"
            placeholder="搜索名称或别名"
            value={query}
            onChange={(event) => changeQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                clearSearch();
              }
            }}
            className="h-full min-w-0 flex-1 bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-500 [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button type="button" aria-label="清除搜索" title="清除搜索" onClick={clearSearch}
              className="grid size-6 shrink-0 place-items-center rounded hover:bg-slate-100 focus-visible:outline-blue-600">
              <Icon name="x" size={13} />
            </button>
          )}
        </div>
        <div role="group" aria-label="器材筛选范围" className="mt-2 grid grid-cols-[0.75fr_1fr_1fr] gap-0.5 rounded-lg bg-slate-200/75 p-0.5">
          {SCOPES.map((item) => (
            <button key={item.id} type="button" aria-pressed={scope === item.id} onClick={() => changeScope(item.id)}
              className={`min-h-7 whitespace-nowrap rounded-md text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${scope === item.id ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:bg-white/60'}`}>
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <div ref={list} className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-3 py-2">
        {groups.map(({ category, items }) => {
          const expanded = term ? !searchCollapsed.has(category) : !collapsedCategories.has(categoryKey(category));
          const itemsId = `library-items-${category}`;
          return (
            <section key={category}>
              <h3>
                <button type="button" aria-expanded={expanded} aria-controls={itemsId} onClick={() => toggleCategory(category)}
                  className="flex min-h-7 w-full items-center gap-1.5 rounded-md px-1 text-left text-xs font-semibold text-slate-600 hover:bg-slate-200/60 focus-visible:outline-2 focus-visible:outline-blue-600">
                  <Icon name="chevronDown" size={13} className={`shrink-0 transition-transform motion-reduce:transition-none ${expanded ? '' : '-rotate-90'}`} />
                  {CATEGORY_LABEL[category]}
                  <span aria-hidden="true" className="ml-auto pr-1 text-[11px] font-normal tabular-nums">{items.length}</span>
                </button>
              </h3>
              <div id={itemsId} hidden={!expanded} className="mt-1 grid grid-cols-2 gap-2">
                {expanded && items.map((def) => (
                  <LibraryCard key={def.type} def={def} favorite={favorites.has(def.type)} onStar={() => toggleFavorite(def.type)} />
                ))}
              </div>
            </section>
          );
        })}
        {results.length === 0 && (
          <div className="px-2 py-8 text-center">
            <Icon name={emptyState.icon} size={22} className="mx-auto mb-2 text-slate-500" />
            <p className="text-[13px] font-semibold text-slate-700">{emptyState.title}</p>
            {emptyState.hint && <p className="mt-1 text-xs leading-relaxed text-slate-600">{emptyState.hint}</p>}
            {hasFilters && (
              <button type="button" onClick={leaveEmptyView} className="mt-3 rounded-md px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 focus-visible:outline-blue-600">
                {scope === 'all' ? '清空关键词' : term ? '在全部器材中搜索' : '查看全部器材'}
              </button>
            )}
          </div>
        )}
      </div>
      <div className="shrink-0 border-t border-slate-200 px-4 py-2.5 text-[10.5px] leading-relaxed text-slate-500">
        点击接线柱或从导线上拖出新线。点空白处加折点，靠近导线会吸附；点击或松开完成连接。
      </div>
    </aside>
  );
}
