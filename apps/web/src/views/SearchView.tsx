/**
 * 全局搜索视图（支持标题、描述、附件名称与 #标签 组合检索）
 */
import React, { useMemo } from 'react';
import { Paperclip, Search, X } from 'lucide-react';
import { useNub } from '../store/NubContext';
import { TaskRow } from '../components/TaskRow';

export const SearchView: React.FC = () => {
  const { board, searchQuery, setSearchQuery } = useNub();
  const hits = useMemo(() => board.search(searchQuery), [board, searchQuery]);

  return (
    <div className="max-w-[780px] mx-auto px-4 md:px-7 py-5 space-y-4">
      <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-2xl" style={{ background: 'var(--surface-container)' }}>
        <Search size={18} style={{ color: 'var(--on-surface-variant)' }} />
        <input
          autoFocus
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="搜索标题、描述、附件名或 #标签…"
          className="flex-1 bg-transparent text-[15px] outline-none"
        />
        {searchQuery && (
          <button type="button" onClick={() => setSearchQuery('')} className="p-1 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer">
            <X size={16} />
          </button>
        )}
      </div>

      {!searchQuery.trim() ? null : hits.length === 0 ? (
        <div className="py-16 text-center text-sm" style={{ color: 'var(--on-surface-variant)' }}>
          无匹配结果
        </div>
      ) : (
        <div className="space-y-2">
          <div className="px-2 text-xs font-medium" style={{ color: 'var(--on-surface-variant)' }}>
            共 {hits.length} 个结果
          </div>
          <div className="nub-card nub-glass-card overflow-hidden divide-y" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 40%, transparent)' }}>
            {hits.map((h) => (
              <div key={h.task.id}>
                <TaskRow task={h.task} showFolderPath />
                {h.matchedAttachments.length > 0 && (
                  <div className="px-12 pb-2 flex flex-wrap gap-1.5">
                    {h.matchedAttachments.map((attName) => (
                      <span
                        key={attName}
                        className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md"
                        style={{ background: 'var(--surface-container)', color: 'var(--primary)' }}
                      >
                        <Paperclip size={11} />
                        {attName}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
