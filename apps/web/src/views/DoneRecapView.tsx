/**
 * 「已完成」列表、自由多选 AI 任务报告生成器（日报/周报/月报/年度报告 + MD/PDF/Word 导出）与周期回顾视图
 */
import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileDown,
  FileText,
  Loader2,
  Printer,
  Sparkles,
  X,
} from 'lucide-react';
import { buildRecap, formatRecapPlainText, isoWeekday, newId, shiftDate, todayStr, type Task } from '@nub/core';
import { useNub } from '../store/NubContext';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { TaskRow } from '../components/TaskRow';
import {
  downloadReportMarkdown,
  downloadReportWord,
  exportReportPdf,
  generateTaskReportWithAi,
  markdownToCleanHtml,
  type ReportPeriodType,
} from '../services/aiClient';

type PeriodKind = 'day' | 'week' | 'month' | 'quarter' | 'year';

const REPORT_TYPES: Array<{ id: ReportPeriodType; label: string }> = [
  { id: 'daily', label: '日报' },
  { id: 'weekly', label: '周报' },
  { id: 'monthly', label: '月报' },
  { id: 'yearly', label: '年度报告' },
];

export const DoneRecapView: React.FC = () => {
  const { board, snapshot, isPluginEnabled, showToast, setSelectedTaskId, aiConfigs, recordAiUsage } = useNub();
  const recapEnabled = isPluginEnabled('recap');
  const [subView, setSubView] = useState<'list' | 'recap'>('list');
  const [period, setPeriod] = useState<PeriodKind>('week');
  const [offset, setOffset] = useState(0);

  // 多选已完成事项 + AI 报告生成状态
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportType, setReportType] = useState<ReportPeriodType>('weekly');
  const [customPrompt, setCustomPrompt] = useState('');
  const [generating, setGenerating] = useState(false);
  const [reportMd, setReportMd] = useState('');
  const [reportModel, setReportModel] = useState('');
  const [reportViewMode, setReportViewMode] = useState<'preview' | 'edit'>('preview');

  const allEndedTasks = useMemo(
    () =>
      snapshot.tasks
        .filter((t) => t.done_at !== null && board.isMyTask(t))
        .sort((a, b) => (b.done_at ?? 0) - (a.done_at ?? 0)),
    [snapshot.tasks, board]
  );

  // 已完成与已放弃事项按日期分组
  const doneGroups = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of allEndedTasks) {
      const d = todayStr(new Date(t.done_at!));
      let arr = map.get(d);
      if (!arr) {
        arr = [];
        map.set(d, arr);
      }
      arr.push(t);
    }
    return [...map.entries()];
  }, [allEndedTasks]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /** 按周期快捷勾选已完成事项（日报/周报/月报/年报/全部） */
  const selectByRange = (range: 'today' | 'week' | 'month' | 'year' | 'all' | 'clear') => {
    if (range === 'clear') {
      setSelectedIds(new Set());
      return;
    }
    if (range === 'all') {
      setSelectedIds(new Set(allEndedTasks.map((t) => t.id)));
      return;
    }
    const today = board.today;
    const wd = isoWeekday(today);
    const weekStart = shiftDate(today, -(wd - 1));
    const ym = today.slice(0, 7);
    const yr = today.slice(0, 4);

    const matched = allEndedTasks.filter((t) => {
      const d = todayStr(new Date(t.done_at!));
      if (range === 'today') return d === today;
      if (range === 'week') return d >= weekStart && d <= today;
      if (range === 'month') return d.startsWith(ym);
      return d.startsWith(yr);
    });
    setSelectedIds(new Set(matched.map((t) => t.id)));
    if (range === 'today') setReportType('daily');
    else if (range === 'week') setReportType('weekly');
    else if (range === 'month') setReportType('monthly');
    else if (range === 'year') setReportType('yearly');
    showToast({ message: `已快捷选中 ${matched.length} 项已完成事项` });
  };

  const selectedTaskObjects = useMemo(
    () => allEndedTasks.filter((t) => selectedIds.has(t.id)),
    [allEndedTasks, selectedIds]
  );

  const handleOpenReportStudio = () => {
    // 若用户未手动勾选，自动帮他选中全部已完成事项省去繁琐步骤
    if (selectedIds.size === 0 && allEndedTasks.length > 0) {
      setSelectedIds(new Set(allEndedTasks.map((t) => t.id)));
    }
    setReportModalOpen(true);
  };

  const handleGenerateReport = async () => {
    const targets = selectedTaskObjects.length > 0 ? selectedTaskObjects : allEndedTasks;
    if (targets.length === 0) {
      showToast({ message: '暂无可供生成报告的已完成事项', error: true });
      return;
    }
    setGenerating(true);
    try {
      const activeConfig = aiConfigs.find((c) => c.active) ?? aiConfigs[0] ?? null;
      const res = await generateTaskReportWithAi({
        config: activeConfig,
        reportType,
        customPrompt,
        items: targets.map((t) => ({
          title: t.title,
          description:
            (t.focus_seconds ?? 0) > 0
              ? `${t.description ? `${t.description}\n` : ''}专注累计：${Math.max(1, Math.round((t.focus_seconds ?? 0) / 60))} 分钟（${t.focus_sessions ?? 1} 轮）`
              : t.description,
          folder: board.folderPath(t.folder_id),
          doneDate: todayStr(new Date(t.done_at!)),
          tags: t.tags ?? [],
        })),
      });
      setReportMd(res.markdown);
      setReportModel(res.modelUsed);
      setReportViewMode('preview');
      if (activeConfig) {
        recordAiUsage({
          id: newId(),
          at: Date.now(),
          kind: 'organize',
          model: res.modelUsed,
          total_ms: res.totalMs,
        });
      }
      showToast({ message: `AI 已生成${REPORT_TYPES.find((r) => r.id === reportType)?.label}` });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : '生成任务报告失败', error: true });
    } finally {
      setGenerating(false);
    }
  };

  const reportTitle = `Nub-${REPORT_TYPES.find((r) => r.id === reportType)?.label ?? '任务报告'}-${board.today}`;
  const reportModalAnim = useAnimatedPresence(reportModalOpen, 195);

  // 计算回顾时间段
  const { from, to, periodTitle } = useMemo(() => {
    const today = board.today;
    const [y, m] = today.split('-').map(Number);

    if (period === 'day') {
      const d = shiftDate(today, offset);
      return { from: d, to: d, periodTitle: d };
    }
    if (period === 'week') {
      const wd = isoWeekday(today);
      const start = shiftDate(today, -(wd - 1) + offset * 7);
      const end = shiftDate(start, 6);
      return { from: start, to: end, periodTitle: `${start} – ${end}` };
    }
    if (period === 'month') {
      const total = y * 12 + (m - 1) + offset;
      const ny = Math.floor(total / 12);
      const nm = (total % 12) + 1;
      const lastDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
      const s = `${ny}-${String(nm).padStart(2, '0')}-01`;
      const e = `${ny}-${String(nm).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
      return { from: s, to: e, periodTitle: `${ny} 年 ${nm} 月` };
    }
    if (period === 'quarter') {
      const q0 = Math.floor((m - 1) / 3);
      const totalQ = y * 4 + q0 + offset;
      const ny = Math.floor(totalQ / 4);
      const nq = ((totalQ % 4) + 4) % 4;
      const sm = nq * 3 + 1;
      const em = sm + 2;
      const lastDay = new Date(Date.UTC(ny, em, 0)).getUTCDate();
      return {
        from: `${ny}-${String(sm).padStart(2, '0')}-01`,
        to: `${ny}-${String(em).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
        periodTitle: `${ny} 年第 ${nq + 1} 季度`,
      };
    }
    const ny = y + offset;
    return { from: `${ny}-01-01`, to: `${ny}-12-31`, periodTitle: `${ny} 年` };
  }, [board.today, period, offset]);

  const recap = useMemo(() => buildRecap(board, from, to), [board, from, to]);

  const handleCopyRecap = async () => {
    try {
      await navigator.clipboard.writeText(formatRecapPlainText(recap, periodTitle));
      showToast({ message: '已复制回顾文本到剪贴板' });
    } catch {
      showToast({ message: '复制失败', error: true });
    }
  };

  return (
    <div className="max-w-[820px] mx-auto px-4 md:px-7 py-5 space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-[30px] font-extrabold tracking-tight leading-tight">已完成</h1>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={allEndedTasks.length === 0}
            onClick={handleOpenReportStudio}
            className="nub-btn-prism h-9 px-4 text-xs disabled:opacity-40"
          >
            <Sparkles size={14} />
            <span>生成 AI 任务报告{selectedIds.size > 0 ? `（已选 ${selectedIds.size} 项）` : ''}</span>
          </button>

          {recapEnabled && (
            <div className="flex p-0.5 rounded-xl text-xs" style={{ background: 'var(--surface-container)' }}>
              <button
                type="button"
                onClick={() => setSubView('list')}
                className="px-3.5 py-1.5 rounded-lg font-medium cursor-pointer"
                style={{
                  background: subView === 'list' ? 'var(--seg-on)' : 'transparent',
                  boxShadow: subView === 'list' ? 'var(--shadow-1)' : undefined,
                }}
              >
                列表
              </button>
              <button
                type="button"
                onClick={() => setSubView('recap')}
                className="px-3.5 py-1.5 rounded-lg font-medium cursor-pointer"
                style={{
                  background: subView === 'recap' ? 'var(--seg-on)' : 'transparent',
                  boxShadow: subView === 'recap' ? 'var(--shadow-1)' : undefined,
                }}
              >
                统计回顾
              </button>
            </div>
          )}
        </div>
      </div>

      {subView === 'list' || !recapEnabled ? (
        doneGroups.length === 0 ? (
          <div className="py-16 text-center text-sm" style={{ color: 'var(--on-surface-variant)' }}>
            暂无已完成或已放弃的事项。
          </div>
        ) : (
          <div className="space-y-4">
            {/* 快捷多选工具条 */}
            <div
              className="flex items-center justify-between gap-2 flex-wrap px-3.5 py-2.5 rounded-2xl border text-xs"
              style={{ background: 'var(--group-bg)', borderColor: 'color-mix(in srgb, var(--outline-variant) 55%, transparent)' }}
            >
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-semibold mr-1" style={{ color: 'var(--on-surface-variant)' }}>
                  快捷多选：
                </span>
                {(
                  [
                    ['today', '今天（日报）'],
                    ['week', '本周（周报）'],
                    ['month', '本月（月报）'],
                    ['year', '今年（年报）'],
                    ['all', '全选'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => selectByRange(k)}
                    className="px-2.5 py-1 rounded-full cursor-pointer hover:brightness-95 transition-colors"
                    style={{ background: 'var(--surface-container)', color: 'var(--on-surface)' }}
                  >
                    {lbl}
                  </button>
                ))}
                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => selectByRange('clear')}
                    className="px-2.5 py-1 rounded-full cursor-pointer hover:bg-[var(--hover-tint)]"
                    style={{ color: 'var(--on-surface-variant)' }}
                  >
                    清空已选
                  </button>
                )}
              </div>
              <span className="tabular-nums font-medium" style={{ color: 'var(--primary)' }}>
                已选 {selectedIds.size} / {allEndedTasks.length} 项
              </span>
            </div>

            {doneGroups.map(([date, list]) => (
              <section key={date}>
                <div className="flex items-center justify-between px-3 py-1.5 text-xs font-semibold" style={{ color: 'var(--on-surface-variant)' }}>
                  <span>{date === board.today ? `今天（${date}）` : date}</span>
                  <span>{list.length} 项</span>
                </div>
                <div className="nub-card nub-glass-card overflow-hidden divide-y" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 40%, transparent)' }}>
                  {list.map((t) => {
                    const checked = selectedIds.has(t.id);
                    return (
                      <div key={t.id} className="flex items-center pl-3">
                        <button
                          type="button"
                          onClick={() => toggleSelect(t.id)}
                          aria-label={`勾选「${t.title}」用于生成报告`}
                          className="w-5 h-5 rounded-md border flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                          style={{
                            borderColor: checked ? 'var(--primary)' : 'var(--outline)',
                            background: checked ? 'var(--primary)' : 'transparent',
                            color: 'var(--on-primary)',
                          }}
                        >
                          {checked && <Check size={12} strokeWidth={3} />}
                        </button>
                        <div className="flex-1 min-w-0">
                          <TaskRow task={t} showFolderPath />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )
      ) : (
        <div className="space-y-4">
          {/* 周期分段控件 */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex p-0.5 rounded-xl text-xs" style={{ background: 'var(--surface-container)' }}>
              {(
                [
                  { id: 'day', label: '日' },
                  { id: 'week', label: '周' },
                  { id: 'month', label: '月' },
                  { id: 'quarter', label: '季' },
                  { id: 'year', label: '年' },
                ] as Array<{ id: PeriodKind; label: string }>
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setPeriod(p.id);
                    setOffset(0);
                  }}
                  className="px-3 py-1.5 rounded-lg font-medium cursor-pointer"
                  style={{
                    background: period === p.id ? 'var(--seg-on)' : 'transparent',
                    boxShadow: period === p.id ? 'var(--shadow-1)' : undefined,
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setOffset((o) => o - 1)}
                className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer"
              >
                <ChevronLeft size={16} />
              </button>
              <span className="text-sm font-semibold tabular-nums">{periodTitle}</span>
              <button
                type="button"
                onClick={() => setOffset((o) => o + 1)}
                className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer"
              >
                <ChevronRight size={16} />
              </button>
              <button
                type="button"
                onClick={handleCopyRecap}
                className="inline-flex items-center gap-1.5 ml-2 px-3.5 py-1.5 rounded-full text-xs font-medium cursor-pointer"
                style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
              >
                <Copy size={13} />
                复制汇总文本
              </button>
            </div>
          </div>

          {/* 统计总览 */}
          <div className="grid grid-cols-2 gap-3">
            <div className="nub-card nub-glass-card p-4">
              <div className="text-xs" style={{ color: 'var(--on-surface-variant)' }}>完成事项</div>
              <div className="text-2xl font-bold mt-1 tabular-nums" style={{ color: 'var(--primary)' }}>
                {recap.totalCompleted} 项
              </div>
            </div>
            <div className="nub-card nub-glass-card p-4">
              <div className="text-xs" style={{ color: 'var(--on-surface-variant)' }}>期间逾期</div>
              <div className="text-2xl font-bold mt-1 tabular-nums" style={{ color: recap.overdue.length > 0 ? 'var(--error)' : 'var(--on-surface)' }}>
                {recap.overdue.length} 项
              </div>
            </div>
          </div>

          {recap.groups.map((g) => (
            <div key={g.folderId ?? '__root__'} className="space-y-1">
              <div className="flex items-center justify-between px-2 text-xs font-semibold" style={{ color: 'var(--on-surface-variant)' }}>
                <span>{g.folderPath}</span>
                <span>{g.items.length} 项</span>
              </div>
              <div className="nub-card nub-glass-card divide-y overflow-hidden" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 40%, transparent)' }}>
                {g.items.map((item) => (
                  <div
                    key={item.task.id}
                    onClick={() => setSelectedTaskId(item.task.id)}
                    className="flex items-center justify-between px-4 py-3 hover:bg-[var(--hover-tint)] cursor-pointer text-sm"
                  >
                    <span className="truncate font-medium">{item.task.title}</span>
                    <span className="text-xs tabular-nums shrink-0 ml-2" style={{ color: 'var(--on-surface-variant)' }}>
                      {item.count > 1 ? `${item.count} 次` : item.lastDate}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ==================== AI 任务报告生成与多格式导出工作台弹窗（双程开闭动画） ==================== */}
      {reportModalAnim.mounted && (
        <div
          className={`fixed inset-0 z-[120] flex items-center justify-center bg-black/45 p-4 ${
            reportModalAnim.state === 'enter' ? 'nub-backdrop-in' : 'nub-backdrop-out'
          }`}
          onClick={() => setReportModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[780px] max-h-[88vh] flex flex-col nub-dialog-frame overflow-hidden ${
              reportModalAnim.state === 'enter' ? 'nub-modal-in' : 'nub-modal-out'
            }`}
          >
            {/* 顶栏 */}
            <div className="px-6 py-4 border-b flex items-center justify-between gap-3" style={{ borderColor: 'var(--outline-variant)' }}>
              <div className="flex items-center gap-2.5">
                <span
                  className="w-8 h-8 rounded-xl flex items-center justify-center"
                  style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}
                >
                  <Sparkles size={16} />
                </span>
                <div>
                  <h2 className="text-base font-bold">AI 任务报告工作台</h2>
                  <p className="text-[11.5px]" style={{ color: 'var(--on-surface-variant)' }}>
                    基于已选定的 {selectedTaskObjects.length || allEndedTasks.length} 项已完成事项生成专业汇报
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReportModalOpen(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* 内容主体 */}
            <div className="flex-1 overflow-y-auto nub-scroll p-6 space-y-5">
              {/* 报告周期选择 */}
              <div className="space-y-2">
                <div className="text-xs font-semibold" style={{ color: 'var(--on-surface-variant)' }}>
                  选择报告类型
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {REPORT_TYPES.map((rt) => (
                    <button
                      key={rt.id}
                      type="button"
                      onClick={() => setReportType(rt.id)}
                      className="py-2 rounded-xl text-xs font-semibold cursor-pointer transition-all border"
                      style={{
                        background: reportType === rt.id ? 'var(--primary)' : 'var(--surface-low)',
                        color: reportType === rt.id ? 'var(--on-primary)' : 'var(--on-surface)',
                        borderColor: reportType === rt.id ? 'var(--primary)' : 'var(--outline-variant)',
                      }}
                    >
                      {rt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 可选提示词输入框 */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold" style={{ color: 'var(--on-surface-variant)' }}>
                    自定义提示词（可选）
                  </span>
                  <span style={{ color: 'var(--outline)' }}>例如：面向部门主管汇报、突出量化结果、附下周计划</span>
                </div>
                <textarea
                  rows={2}
                  value={customPrompt}
                  onChange={(e) => setCustomPrompt(e.target.value)}
                  placeholder="可留空，或补充你的汇报对象、语气风格与重点侧重…"
                  className="w-full px-3.5 py-2.5 text-sm rounded-2xl border outline-none resize-none"
                  style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
                />
              </div>

              {/* 生成触发按钮 */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={generating}
                  onClick={handleGenerateReport}
                  className="nub-btn-prism h-10 px-5 text-xs disabled:opacity-50"
                >
                  {generating ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                  <span>{generating ? 'AI 正在整理撰写报告…' : reportMd ? '重新生成报告' : '立即生成任务报告'}</span>
                </button>
                {reportModel && (
                  <span className="text-[11px]" style={{ color: 'var(--on-surface-variant)' }}>
                    生成引擎：{reportModel}
                  </span>
                )}
              </div>

              {/* 报告展示与在线编辑区 + MD / PDF / Word 导出栏 */}
              {reportMd && (
                <div
                  className="rounded-2xl border overflow-hidden space-y-0"
                  style={{ borderColor: 'var(--outline-variant)', background: 'var(--surface-low)' }}
                >
                  <div
                    className="px-4 py-2.5 border-b flex items-center justify-between gap-2 flex-wrap"
                    style={{ borderColor: 'var(--outline-variant)', background: 'var(--group-bg)' }}
                  >
                    <div className="flex p-0.5 rounded-lg text-xs" style={{ background: 'var(--surface-container)' }}>
                      <button
                        type="button"
                        onClick={() => setReportViewMode('preview')}
                        className="px-2.5 py-1 rounded-md font-medium cursor-pointer"
                        style={{ background: reportViewMode === 'preview' ? 'var(--seg-on)' : 'transparent' }}
                      >
                        阅读视图
                      </button>
                      <button
                        type="button"
                        onClick={() => setReportViewMode('edit')}
                        className="px-2.5 py-1 rounded-md font-medium cursor-pointer"
                        style={{ background: reportViewMode === 'edit' ? 'var(--seg-on)' : 'transparent' }}
                      >
                        编辑原文
                      </button>
                    </div>

                    {/* 多格式导出按钮组：复制 / Markdown / PDF / Word */}
                    <div className="flex items-center gap-1.5 flex-wrap text-xs">
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(reportMd);
                          showToast({ message: '已复制报告内容' });
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border hover:bg-[var(--hover-tint)] cursor-pointer"
                        style={{ borderColor: 'var(--outline-variant)' }}
                      >
                        <Copy size={12} />
                        复制
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          downloadReportMarkdown(reportMd, reportTitle);
                          showToast({ message: `已导出 ${reportTitle}.md` });
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border hover:bg-[var(--hover-tint)] cursor-pointer font-medium"
                        style={{ borderColor: 'var(--outline-variant)' }}
                      >
                        <FileText size={12} />
                        导出 MD
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const ok = exportReportPdf(reportMd, reportTitle);
                          if (!ok) showToast({ message: '请允许弹出窗口以导出 PDF', error: true });
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border hover:bg-[var(--hover-tint)] cursor-pointer font-medium"
                        style={{ borderColor: 'var(--outline-variant)' }}
                      >
                        <Printer size={12} />
                        导出 PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          downloadReportWord(reportMd, reportTitle, reportTitle);
                          showToast({ message: `已导出 ${reportTitle}.doc（Word / WPS 可直接打开）` });
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-full cursor-pointer font-semibold"
                        style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}
                      >
                        <FileDown size={12.5} />
                        导出 Word
                      </button>
                    </div>
                  </div>

                  {reportViewMode === 'preview' ? (
                    <div
                      className="p-5 text-sm leading-relaxed"
                      style={{ background: 'var(--group-bg)' }}
                      dangerouslySetInnerHTML={{ __html: markdownToCleanHtml(reportMd) }}
                    />
                  ) : (
                    <textarea
                      rows={12}
                      value={reportMd}
                      onChange={(e) => setReportMd(e.target.value)}
                      className="w-full p-4 text-xs font-mono outline-none bg-transparent resize-y"
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
