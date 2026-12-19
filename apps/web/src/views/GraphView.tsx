/**
 * Graphif 风格自由无限画布关系图（Project Graph 交互体验）
 * 核心操作：
 * 1. 自由拖拽节点并持久化画布坐标、开启网格吸附、双击空白处原地新建节点、双击节点标题就地编辑
 * 2. 快速连线：直接从任意节点连接手柄拖线至目标节点即连（或 Tab 键快速生长后续子节点）
 * 3. 快速切断连线：点击连线中点剪刀一键断开，或开启「划切模式（/按住 Alt 拖动）」激光线一划即断
 * 4. 快速整理对齐：支持 ELK 智能一键自动排布、左/顶/中对齐、水平/垂直等距分布、连线样式切换（曲线/折线/直线）
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge as FlowEdge,
  type EdgeProps,
  type Node as FlowNode,
  type NodeChange,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import ELK from 'elkjs/lib/elk.bundled.js';
import {
  AlignCenterHorizontal,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  Check,
  Grid,
  Link2,
  Magnet,
  Plus,
  Scissors,
  Sparkles,
  Spline,
} from 'lucide-react';
import {
  collectAncestors,
  collectDescendants,
  newId,
  transitiveReduction,
  type Edge as DagEdge,
  type Task,
  type TaskStatus,
} from '@nub/core';
import { useNub } from '../store/NubContext';
import { formatShortDue } from '../components/TaskRow';

const elk = new ELK();
const NODE_W = 216;
const NODE_H = 74;

type EdgeCurveStyle = 'bezier' | 'smoothstep' | 'straight';

interface TaskNodeData extends Record<string, unknown> {
  task: Task;
  status: TaskStatus;
  subText: string;
  folderLabel?: string;
  external?: boolean;
  dimmed?: boolean;
  selected?: boolean;
  linkSource?: boolean;
  onToggleDone: (task: Task) => void;
  onRename: (taskId: string, title: string) => void;
  onSpawnNext: (task: Task) => void;
}

/** 线段相交判定（用于 Graphif 招牌的激光划切手势） */
function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
  return (
    ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
  );
}

/** 自定义自由编辑节点（支持勾选、双击改名、四周连接锚点与悬浮“+ 生长下一步”） */
const NubGraphNode: React.FC<NodeProps> = ({ data }) => {
  const d = data as TaskNodeData;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(d.task.title);
  const isReady = d.status === 'ready';
  const isDone = d.status === 'done' || d.status === 'dropped';

  useEffect(() => {
    setDraft(d.task.title);
  }, [d.task.title]);

  const commitRename = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed && trimmed !== d.task.title) {
      d.onRename(d.task.id, trimmed);
    } else {
      setDraft(d.task.title);
    }
  };

  return (
    <div
      className={`group relative w-[216px] min-h-[74px] px-3.5 py-2.5 rounded-[16px] transition-all select-none flex flex-col justify-center ${
        d.linkSource ? 'nub-pulse-node' : ''
      }`}
      style={{
        background: isReady
          ? 'color-mix(in srgb, var(--primary-container) 78%, var(--group-bg))'
          : isDone
            ? 'var(--surface-container)'
            : 'var(--group-bg)',
        color: isReady ? 'var(--on-primary-container)' : isDone ? 'var(--outline)' : 'var(--on-surface)',
        border:
          d.selected || d.linkSource
            ? '2px solid var(--primary)'
            : d.external
              ? '1.5px dashed var(--outline)'
              : '1.5px solid color-mix(in srgb, var(--outline-variant) 85%, transparent)',
        opacity: d.dimmed ? 0.25 : d.external ? 0.78 : 1,
        boxShadow: d.selected
          ? '0 14px 34px -8px color-mix(in srgb, var(--primary) 30%, rgba(0,0,0,0.22))'
          : 'var(--shadow-1)',
      }}
    >
      {/* 左侧入度连接手柄 */}
      <Handle
        type="target"
        position={Position.Left}
        className="!w-3 !h-3 !border-2 !border-white transition-transform hover:!scale-150"
        style={{ background: 'var(--primary)' }}
      />

      {d.external && d.folderLabel && (
        <div className="text-[10px] truncate opacity-70 mb-0.5">{d.folderLabel}</div>
      )}

      <div className="flex items-start gap-2">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            d.onToggleDone(d.task);
          }}
          title={isDone ? '重新打开' : '标为完成'}
          className="mt-0.5 w-4 h-4 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-transform active:scale-90"
          style={{
            border: `1.8px solid ${isDone ? 'var(--primary)' : isReady ? 'var(--primary)' : 'var(--outline)'}`,
            background: isDone ? 'var(--primary)' : 'transparent',
            color: 'var(--on-primary)',
          }}
        >
          {isDone && <Check size={10} strokeWidth={3} />}
        </button>

        <div className="min-w-0 flex-1">
          {editing ? (
            <input
              autoFocus
              value={draft}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename();
                if (e.key === 'Escape') {
                  setDraft(d.task.title);
                  setEditing(false);
                }
              }}
              className="w-full text-[13px] font-semibold bg-white/80 dark:bg-black/30 rounded px-1 outline-none border"
              style={{ borderColor: 'var(--primary)' }}
            />
          ) : (
            <div
              onDoubleClick={(e) => {
                e.stopPropagation();
                setEditing(true);
              }}
              title="双击标题就地编辑"
              className={`text-[13px] font-semibold leading-snug line-clamp-2 ${isDone ? 'line-through' : ''}`}
            >
              <span className="font-mono text-[10.5px] opacity-55 mr-1">#{d.task.number}</span>
              {d.task.title}
            </div>
          )}
          {d.subText && (
            <div className="text-[10.5px] truncate opacity-75 mt-0.5 tabular-nums">{d.subText}</div>
          )}
        </div>
      </div>

      {/* 右侧出度连接手柄 */}
      <Handle
        type="source"
        position={Position.Right}
        className="!w-3 !h-3 !border-2 !border-white transition-transform hover:!scale-150"
        style={{ background: 'var(--primary)' }}
      />

      {/* 悬浮快速生长下一步按钮（类似 Graphif Tab 延伸） */}
      {!d.external && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            d.onSpawnNext(d.task);
          }}
          title="快速向右生长下一个后续事项（选中按 Tab）"
          className="opacity-0 group-hover:opacity-100 absolute -right-3 -top-2.5 w-6 h-6 rounded-full flex items-center justify-center shadow-md cursor-pointer transition-all hover:scale-110"
          style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
        >
          <Plus size={12} strokeWidth={2.8} />
        </button>
      )}
    </div>
  );
};

/** 自定义可快速切断依赖连线（悬停/选中时中点浮现红色剪刀按钮一键断开） */
const NubCuttableEdge: React.FC<EdgeProps> = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  selected,
  data,
}) => {
  const edgeData = (data ?? {}) as {
    curveStyle?: EdgeCurveStyle;
    onCut?: (edgeId: string) => void;
    hovered?: boolean;
  };
  const curve = edgeData.curveStyle ?? 'bezier';
  const [edgePath, labelX, labelY] =
    curve === 'straight'
      ? getStraightPath({ sourceX, sourceY, targetX, targetY })
      : curve === 'smoothstep'
        ? getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 16 })
        : getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });

  const showCut = Boolean(selected || edgeData.hovered);

  return (
    <>
      <BaseEdge id={id} path={edgePath} markerEnd={markerEnd} style={style} />
      {showCut && edgeData.onCut && (
        <EdgeLabelRenderer>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              edgeData.onCut!(id);
            }}
            title="点击立即切断此依赖连线"
            className="nodrag nopan pointer-events-auto w-6 h-6 rounded-full flex items-center justify-center shadow-md cursor-pointer transition-transform hover:scale-115"
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              background: 'var(--error)',
              color: '#fff',
              zIndex: 50,
            }}
          >
            <Scissors size={11} />
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
};

const nodeTypes = { nubTask: NubGraphNode };
const edgeTypes = { nubCuttable: NubCuttableEdge };

const GraphCanvasInner: React.FC<{ folderId: string | null }> = ({ folderId }) => {
  const { board, snapshot, selectedTaskId, setSelectedTaskId, mutate, showToast } = useNub();
  const rf = useReactFlow();
  const wrapperRef = useRef<HTMLDivElement>(null);

  const storageKey = `nub_graph_pos_${folderId ?? 'root'}`;
  const savedPosRef = useRef<Record<string, { x: number; y: number }>>({});
  const rfRef = useRef(rf);
  rfRef.current = rf;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  // 同步当前目录的本地记忆坐标到 Ref（绝不放进 useEffect 依赖引发重渲染循环）
  useMemo(() => {
    try {
      savedPosRef.current = JSON.parse(localStorage.getItem(storageKey) || '{}') as Record<string, { x: number; y: number }>;
    } catch {
      savedPosRef.current = {};
    }
  }, [storageKey]);

  const persistPositions = useCallback(
    (next: Record<string, { x: number; y: number }>) => {
      savedPosRef.current = next;
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // 忽略
      }
    },
    [storageKey]
  );

  const [showDone, setShowDone] = useState(false);
  const [includeSub, setIncludeSub] = useState(true);
  const [toolMode, setToolMode] = useState<'select' | 'link' | 'cut'>('select');
  const [linkFromId, setLinkFromId] = useState<string | null>(null);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [curveStyle, setCurveStyle] = useState<EdgeCurveStyle>('bezier');
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [nodes, setNodes] = useState<FlowNode[]>([]);
  const [edges, setEdges] = useState<FlowEdge[]>([]);

  // 激光划切轨迹（屏幕相对画布容器坐标）
  const [slicePoints, setSlicePoints] = useState<Array<{ x: number; y: number }>>([]);
  const isSlicingRef = useRef(false);

  // 双击画布空白处就地新建节点弹层
  const [quickSpawn, setQuickSpawn] = useState<{ screenX: number; screenY: number; flowX: number; flowY: number } | null>(null);
  const [quickSpawnTitle, setQuickSpawnTitle] = useState('');

  // 收集当前画布的可见任务与边
  const { visibleTasks, externalIds, reducedEdges } = useMemo(() => {
    const allowedFolders = folderId
      ? includeSub
        ? board.folderSubtreeIds(folderId)
        : new Set([folderId])
      : null;

    const coreTasks = snapshot.tasks.filter((t) => {
      if (!showDone && t.done_at !== null) return false;
      if (allowedFolders && (!t.folder_id || !allowedFolders.has(t.folder_id))) return false;
      return true;
    });
    const coreSet = new Set(coreTasks.map((t) => t.id));
    const extIds = new Set<string>();
    const rawEdges: DagEdge[] = [];

    for (const d of snapshot.dependencies) {
      const hasA = coreSet.has(d.before);
      const hasB = coreSet.has(d.after);
      if (hasA || hasB) {
        const ta = board.task(d.before);
        const tb = board.task(d.after);
        if (!ta || !tb) continue;
        if (!showDone && (ta.done_at !== null || tb.done_at !== null)) continue;
        if (!hasA) extIds.add(d.before);
        if (!hasB) extIds.add(d.after);
        rawEdges.push([d.before, d.after]);
      }
    }

    const allTasks = [
      ...coreTasks,
      ...[...extIds].map((id) => board.task(id)).filter((x): x is Task => Boolean(x)),
    ];

    return {
      visibleTasks: allTasks,
      externalIds: extIds,
      reducedEdges: transitiveReduction(rawEdges),
    };
  }, [board, snapshot.tasks, snapshot.dependencies, folderId, includeSub, showDone]);

  const highlightSet = useMemo(() => {
    if (!selectedTaskId) return null;
    const anc = collectAncestors(reducedEdges, selectedTaskId);
    const desc = collectDescendants(reducedEdges, selectedTaskId);
    return new Set([selectedTaskId, ...anc, ...desc]);
  }, [selectedTaskId, reducedEdges]);

  // 节点内回调
  const handleToggleDone = useCallback(
    (task: Task) => {
      const done = task.done_at === null;
      mutate([{ op: 'task.update', id: task.id, done }], {
        toastMessage: done ? `已完成「${task.title}」` : `已重开「${task.title}」`,
      });
    },
    [mutate]
  );

  const handleRename = useCallback(
    (taskId: string, title: string) => {
      mutate([{ op: 'task.update', id: taskId, title }], { toastMessage: '已更新事项标题' });
    },
    [mutate]
  );

  const nodesRef = useRef<FlowNode[]>(nodes);
  nodesRef.current = nodes;

  /** 快速在当前节点右侧生长出一个新的后续任务并建立依赖连线 */
  const handleSpawnNext = useCallback(
    async (sourceTask: Task) => {
      const newTaskId = newId();
      const srcPos =
        savedPosRef.current[sourceTask.id] ??
        nodesRef.current.find((n) => n.id === sourceTask.id)?.position ?? { x: 100, y: 120 };
      const existingOut = reducedEdges.filter(([a]) => a === sourceTask.id).length;
      const nextPos = { x: srcPos.x + NODE_W + 76, y: srcPos.y + existingOut * 96 };
      persistPositions({ ...savedPosRef.current, [newTaskId]: nextPos });
      await mutate(
        [
          { op: 'task.create', id: newTaskId, folder_id: folderId, title: `${sourceTask.title} 的下一步` },
          { op: 'dep.add', before: sourceTask.id, after: newTaskId },
        ],
        { toastMessage: '已生长后续步骤并自动连线' }
      );
      setSelectedTaskId(newTaskId);
    },
    [reducedEdges, persistPositions, mutate, folderId, setSelectedTaskId]
  );

  /** 切断单条依赖连线（直接断开 + 可一键撤销） */
  const handleCutEdge = useCallback(
    async (edgeId: string) => {
      const [before, after] = edgeId.split('>');
      if (!before || !after) return;
      await mutate([{ op: 'dep.remove', before, after }], { toastMessage: '已切断依赖连线' });
    },
    [mutate]
  );

  /** 使用 ELK 自动智能排布（仅由显式数据变动或用户点击「智能整理」触发，完全无重渲染闭环） */
  const runAutoLayout = useCallback(
    async (forceOverwrite: boolean) => {
      if (visibleTasks.length === 0) {
        setNodes([]);
        setEdges([]);
        return;
      }

      const currentSaved = savedPosRef.current;
      const needElk = forceOverwrite || visibleTasks.some((t) => !currentSaved[t.id]);
      const elkPosMap = new Map<string, { x: number; y: number }>();

      if (needElk) {
        const elkGraph = {
          id: 'root',
          layoutOptions: {
            'elk.algorithm': 'layered',
            'elk.direction': 'RIGHT',
            'elk.spacing.nodeNode': '32',
            'elk.layered.spacing.nodeNodeBetweenLayers': '78',
          },
          children: visibleTasks.map((t) => ({ id: t.id, width: NODE_W, height: NODE_H })),
          edges: reducedEdges.map(([a, b]) => ({ id: `${a}>${b}`, sources: [a], targets: [b] })),
        };
        const laidOut = await elk.layout(elkGraph);
        for (const ch of laidOut.children ?? []) {
          elkPosMap.set(ch.id, { x: Math.round(ch.x ?? 0), y: Math.round(ch.y ?? 0) });
        }
        if (forceOverwrite) {
          const nextSaved: Record<string, { x: number; y: number }> = {};
          for (const [id, pos] of elkPosMap.entries()) nextSaved[id] = pos;
          persistPositions(nextSaved);
          showToastRef.current({ message: '已智能分层整理所有节点' });
          window.setTimeout(() => {
            try {
              rfRef.current.fitView({ padding: 0.22, duration: 280 });
            } catch {
              // 忽略
            }
          }, 50);
        }
      }

      const posSource = savedPosRef.current;
      const fNodes: FlowNode[] = visibleTasks.map((t) => {
        const st = board.status(t);
        const waitN = board.waitingOnCount(t.id);
        let subText = '';
        if (st === 'waiting' && t.start && board.isBeforeStart(t)) {
          subText = `${formatShortDue(t.start, t.start_time, board.today)}起可做`;
        } else if (t.due) {
          subText = formatShortDue(t.due.date, t.due.time, board.today);
        } else if (t.due_after) {
          subText = `前置完成后 ${t.due_after.days} 天内`;
        } else if (st === 'waiting' && waitN > 0) {
          subText = `等待 ${waitN} 项前置`;
        } else if (st === 'ready') {
          subText = '现在可做';
        }
        const pos = forceOverwrite
          ? elkPosMap.get(t.id) ?? { x: 0, y: 0 }
          : posSource[t.id] ?? elkPosMap.get(t.id) ?? { x: 0, y: 0 };

        return {
          id: t.id,
          type: 'nubTask',
          position: pos,
          selected: selectedTaskId === t.id,
          data: {
            task: t,
            status: st,
            subText,
            folderLabel: board.folderPath(t.folder_id),
            external: externalIds.has(t.id),
            dimmed: Boolean(highlightSet && !highlightSet.has(t.id)),
            selected: selectedTaskId === t.id,
            linkSource: linkFromId === t.id,
            onToggleDone: handleToggleDone,
            onRename: handleRename,
            onSpawnNext: handleSpawnNext,
          } as TaskNodeData,
        };
      });

      const fEdges: FlowEdge[] = reducedEdges.map(([a, b]) => {
        const edgeId = `${a}>${b}`;
        const onHighlight = Boolean(highlightSet && highlightSet.has(a) && highlightSet.has(b));
        const live = board.status(board.task(a)!) === 'ready';
        return {
          id: edgeId,
          type: 'nubCuttable',
          source: a,
          target: b,
          animated: onHighlight,
          data: {
            curveStyle,
            onCut: handleCutEdge,
            hovered: hoveredEdgeId === edgeId,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 16,
            height: 16,
            color: hoveredEdgeId === edgeId ? 'var(--error)' : onHighlight || live ? 'var(--primary)' : 'var(--outline)',
          },
          style: {
            stroke: hoveredEdgeId === edgeId ? 'var(--error)' : onHighlight || live ? 'var(--primary)' : 'var(--outline)',
            strokeWidth: hoveredEdgeId === edgeId ? 3 : onHighlight ? 2.5 : 1.8,
            opacity: highlightSet && !onHighlight ? 0.22 : 0.92,
          },
        };
      });

      setNodes(fNodes);
      setEdges(fEdges);
    },
    [
      visibleTasks,
      reducedEdges,
      board,
      externalIds,
      highlightSet,
      selectedTaskId,
      linkFromId,
      curveStyle,
      hoveredEdgeId,
      handleToggleDone,
      handleRename,
      handleSpawnNext,
      handleCutEdge,
      persistPositions,
    ]
  );

  useEffect(() => {
    void runAutoLayout(false);
  }, [runAutoLayout]);

  // 键盘快捷键：Tab 从选中节点生长后续步骤，Delete 删除选中连线
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Tab' && selectedTaskId) {
        const t = board.task(selectedTaskId);
        if (t && !externalIds.has(t.id)) {
          e.preventDefault();
          handleSpawnNext(t);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedTaskId, board, externalIds, handleSpawnNext]);

  // 处理节点拖拽与位置实时同步
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    setNodes((nds) => applyNodeChanges(changes, nds));
  }, []);

  const onNodeDragStop = useCallback(
    (_event: unknown, _node: FlowNode, draggedNodes: FlowNode[]) => {
      const next = { ...savedPosRef.current };
      for (const n of draggedNodes) {
        next[n.id] = { x: Math.round(n.position.x), y: Math.round(n.position.y) };
      }
      persistPositions(next);
    },
    [persistPositions]
  );

  /** 直接从手柄拖拽拉线即可建立依赖 */
  const onConnect = useCallback(
    async (conn: Connection) => {
      if (!conn.source || !conn.target || conn.source === conn.target) return;
      const res = await mutate([{ op: 'dep.add', before: conn.source, after: conn.target }], {
        toastMessage: '已快速建立先后依赖',
      });
      if (!res) {
        showToast({ message: '无法连接：会导致循环依赖', error: true });
      }
    },
    [mutate, showToast]
  );

  const handleNodeClick = useCallback(
    async (_: React.MouseEvent, node: FlowNode) => {
      if (toolMode === 'link') {
        if (!linkFromId) {
          setLinkFromId(node.id);
        } else if (linkFromId === node.id) {
          setLinkFromId(null);
        } else {
          await mutate([{ op: 'dep.add', before: linkFromId, after: node.id }], {
            toastMessage: '已建立先后依赖',
          });
          setLinkFromId(null);
        }
        return;
      }
      setSelectedTaskId(selectedTaskId === node.id ? null : node.id);
    },
    [toolMode, linkFromId, mutate, selectedTaskId, setSelectedTaskId]
  );

  /** Graphif 风格快捷对齐与等距分布（作用于选中节点；若未多选则作用于全部节点） */
  const alignNodes = (mode: 'left' | 'top' | 'centerX' | 'distH' | 'distV') => {
    const selected = nodes.filter((n) => n.selected);
    const targets = selected.length >= 2 ? selected : nodes;
    if (targets.length < 2) {
      showToast({ message: '至少需要 2 个节点才能对齐' });
      return;
    }

    const nextSaved = { ...savedPosRef.current };
    if (mode === 'left') {
      const minX = Math.min(...targets.map((n) => n.position.x));
      targets.forEach((n) => (nextSaved[n.id] = { x: Math.round(minX), y: Math.round(n.position.y) }));
    } else if (mode === 'top') {
      const minY = Math.min(...targets.map((n) => n.position.y));
      targets.forEach((n) => (nextSaved[n.id] = { x: Math.round(n.position.x), y: Math.round(minY) }));
    } else if (mode === 'centerX') {
      const avgX = targets.reduce((s, n) => s + n.position.x, 0) / targets.length;
      targets.forEach((n) => (nextSaved[n.id] = { x: Math.round(avgX), y: Math.round(n.position.y) }));
    } else if (mode === 'distH') {
      const sorted = [...targets].sort((a, b) => a.position.x - b.position.x);
      const minX = sorted[0].position.x;
      const step = Math.max(NODE_W + 52, (sorted[sorted.length - 1].position.x - minX) / Math.max(1, sorted.length - 1));
      sorted.forEach((n, i) => (nextSaved[n.id] = { x: Math.round(minX + i * step), y: Math.round(n.position.y) }));
    } else if (mode === 'distV') {
      const sorted = [...targets].sort((a, b) => a.position.y - b.position.y);
      const minY = sorted[0].position.y;
      const step = Math.max(NODE_H + 34, (sorted[sorted.length - 1].position.y - minY) / Math.max(1, sorted.length - 1));
      sorted.forEach((n, i) => (nextSaved[n.id] = { x: Math.round(n.position.x), y: Math.round(minY + i * step) }));
    }

    persistPositions(nextSaved);
    setNodes((prev) => prev.map((n) => (nextSaved[n.id] ? { ...n, position: nextSaved[n.id] } : n)));
    showToastRef.current({ message: `已对齐 ${targets.length} 个节点` });
  };

  /** 激光划切逻辑：在划切模式或按住 Alt 键时，拖拽划过任意连线即可瞬间切断 */
  const handleSlicePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (toolMode !== 'cut' && !e.altKey) return;
    if (e.button !== 0) return;
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.stopPropagation();
    isSlicingRef.current = true;
    setSlicePoints([{ x: e.clientX - rect.left, y: e.clientY - rect.top }]);
  };

  const handleSlicePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isSlicingRef.current) return;
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;
    setSlicePoints((prev) => [...prev.slice(-36), { x: e.clientX - rect.left, y: e.clientY - rect.top }]);
  };

  const handleSlicePointerUp = async () => {
    if (!isSlicingRef.current) return;
    isSlicingRef.current = false;
    const pts = slicePoints;
    setSlicePoints([]);
    if (pts.length < 2 || !wrapperRef.current) return;

    const rect = wrapperRef.current.getBoundingClientRect();
    const flowPts = pts.map((p) => rf.screenToFlowPosition({ x: p.x + rect.left, y: p.y + rect.top }));
    const nodePosMap = new Map(nodes.map((n) => [n.id, n.position]));

    const toCut: Array<{ before: string; after: string }> = [];
    for (const [a, b] of reducedEdges) {
      const pa = nodePosMap.get(a);
      const pb = nodePosMap.get(b);
      if (!pa || !pb) continue;
      // 源右侧句柄 -> 目标左侧句柄直线近似碰撞检测
      const sx = pa.x + NODE_W;
      const sy = pa.y + NODE_H / 2;
      const tx = pb.x;
      const ty = pb.y + NODE_H / 2;

      let hit = false;
      for (let i = 0; i < flowPts.length - 1; i++) {
        if (segmentsIntersect(flowPts[i].x, flowPts[i].y, flowPts[i + 1].x, flowPts[i + 1].y, sx, sy, tx, ty)) {
          hit = true;
          break;
        }
      }
      if (hit) toCut.push({ before: a, after: b });
    }

    if (toCut.length > 0) {
      await mutate(
        toCut.map((c) => ({ op: 'dep.remove', before: c.before, after: c.after })),
        { toastMessage: `已划断 ${toCut.length} 条依赖连线` }
      );
    }
  };

  /** 双击画布空白处原地新建节点 */
  const handlePaneDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.react-flow__node, .react-flow__edge')) return;
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;
    const flowPos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    setQuickSpawn({
      screenX: Math.min(rect.width - 260, Math.max(16, e.clientX - rect.left)),
      screenY: Math.min(rect.height - 96, Math.max(16, e.clientY - rect.top)),
      flowX: Math.round(flowPos.x - NODE_W / 2),
      flowY: Math.round(flowPos.y - NODE_H / 2),
    });
    setQuickSpawnTitle('');
  };

  const commitQuickSpawn = async () => {
    if (!quickSpawn || !quickSpawnTitle.trim()) {
      setQuickSpawn(null);
      return;
    }
    const id = newId();
    persistPositions({ ...savedPosRef.current, [id]: { x: quickSpawn.flowX, y: quickSpawn.flowY } });
    await mutate([{ op: 'task.create', id, folder_id: folderId, title: quickSpawnTitle.trim() }], {
      toastMessage: `已在画布创建「${quickSpawnTitle.trim()}」`,
    });
    setQuickSpawn(null);
    setQuickSpawnTitle('');
    setSelectedTaskId(id);
  };

  const cycleCurveStyle = () => {
    setCurveStyle((s) => (s === 'bezier' ? 'smoothstep' : s === 'smoothstep' ? 'straight' : 'bezier'));
  };

  return (
    <div className="relative w-full h-full flex flex-col">
      {/* 顶部 Graphif 风格悬浮工具栏 */}
      <div className="px-4 md:px-6 py-2.5 flex items-center justify-between gap-2 flex-wrap z-20 border-b" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 45%, transparent)' }}>
        {/* 左侧：三大核心模式（自由选择 / 拖拽点连 / 激光划断） */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="flex p-0.5 rounded-full text-xs" style={{ background: 'var(--surface-container)' }}>
            <button
              type="button"
              onClick={() => {
                setToolMode('select');
                setLinkFromId(null);
              }}
              className="px-3 py-1.5 rounded-full font-medium cursor-pointer transition-all"
              style={{
                background: toolMode === 'select' ? 'var(--seg-on)' : 'transparent',
                boxShadow: toolMode === 'select' ? 'var(--shadow-1)' : undefined,
              }}
            >
              自由编辑
            </button>
            <button
              type="button"
              onClick={() => {
                setToolMode('link');
                setLinkFromId(null);
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full font-medium cursor-pointer transition-all"
              style={{
                background: toolMode === 'link' ? 'var(--primary)' : 'transparent',
                color: toolMode === 'link' ? 'var(--on-primary)' : 'var(--on-surface-variant)',
              }}
            >
              <Link2 size={12.5} />
              <span>快速连线</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setToolMode('cut');
                setLinkFromId(null);
              }}
              title="开启后鼠标划过连线即可一划切断（自由模式下按住 Alt 拖动亦可）"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full font-medium cursor-pointer transition-all"
              style={{
                background: toolMode === 'cut' ? 'var(--error)' : 'transparent',
                color: toolMode === 'cut' ? '#fff' : 'var(--on-surface-variant)',
              }}
            >
              <Scissors size={12.5} />
              <span>划断连线</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowDone((v) => !v)}
            className="text-xs px-2.5 py-1.5 rounded-full cursor-pointer font-medium"
            style={{
              background: showDone ? 'var(--secondary-container)' : 'var(--surface-container)',
              color: showDone ? 'var(--on-secondary-container)' : 'var(--on-surface-variant)',
            }}
          >
            {showDone ? '隐藏已完成' : '显示已完成'}
          </button>

          {folderId && (
            <button
              type="button"
              onClick={() => setIncludeSub((v) => !v)}
              className="text-xs px-2.5 py-1.5 rounded-full cursor-pointer font-medium"
              style={{
                background: includeSub ? 'var(--secondary-container)' : 'var(--surface-container)',
                color: includeSub ? 'var(--on-secondary-container)' : 'var(--on-surface-variant)',
              }}
            >
              含子目录
            </button>
          )}
        </div>

        {/* 右侧：快速整理、多节点对齐、网格吸附与连线风格 */}
        <div className="flex items-center gap-1 flex-wrap">
          <button
            type="button"
            onClick={() => runAutoLayout(true)}
            title="一键按依赖层级智能自动整理全部节点"
            className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full cursor-pointer hover:brightness-95"
            style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}
          >
            <Sparkles size={12.5} />
            <span>智能整理</span>
          </button>

          <div className="flex items-center gap-0.5 px-1 py-0.5 rounded-full" style={{ background: 'var(--surface-container)' }}>
            <button type="button" title="左对齐" onClick={() => alignNodes('left')} className="p-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer">
              <AlignStartVertical size={13.5} />
            </button>
            <button type="button" title="垂直居中对齐" onClick={() => alignNodes('centerX')} className="p-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer">
              <AlignCenterHorizontal size={13.5} />
            </button>
            <button type="button" title="顶对齐" onClick={() => alignNodes('top')} className="p-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer">
              <AlignStartHorizontal size={13.5} />
            </button>
            <button type="button" title="水平等距分布" onClick={() => alignNodes('distH')} className="p-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer">
              <AlignHorizontalDistributeCenter size={13.5} />
            </button>
            <button type="button" title="垂直等距分布" onClick={() => alignNodes('distV')} className="p-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer">
              <AlignVerticalDistributeCenter size={13.5} />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setSnapToGrid((v) => !v)}
            title={snapToGrid ? '已开启 20px 网格吸附' : '开启网格吸附'}
            className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
            style={{
              background: snapToGrid ? 'var(--secondary-container)' : 'var(--surface-container)',
              color: snapToGrid ? 'var(--primary)' : 'var(--on-surface-variant)',
            }}
          >
            {snapToGrid ? <Magnet size={14} /> : <Grid size={14} />}
          </button>

          <button
            type="button"
            onClick={cycleCurveStyle}
            title={`切换连线样式（当前：${curveStyle === 'bezier' ? '柔和曲线' : curveStyle === 'smoothstep' ? '直角折线' : '极简直线'}）`}
            className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-full cursor-pointer"
            style={{ background: 'var(--surface-container)', color: 'var(--on-surface-variant)' }}
          >
            <Spline size={13} />
            <span>{curveStyle === 'bezier' ? '曲线' : curveStyle === 'smoothstep' ? '折线' : '直线'}</span>
          </button>
        </div>
      </div>

      {/* 操作微提示条 */}
      <div
        className="px-4 md:px-6 py-1.5 text-[11px] flex items-center justify-between gap-2"
        style={{ background: 'color-mix(in srgb, var(--surface-low) 75%, transparent)', color: 'var(--on-surface-variant)' }}
      >
        <span>
          {toolMode === 'cut'
            ? '✂️ 划断模式：按住鼠标左键直接划过任意连接线即可一划切断'
            : toolMode === 'link'
              ? linkFromId
                ? '🔗 请点击目标后续节点完成连线（点击自身取消）'
                : '🔗 请依次点击「前置节点」→「后续节点」快速连线'
              : '💡 双击空白新建节点 · 拖出锚点即连线 · 选中按 Tab 生长下一步 · 按住 Alt 拖动划断连线'}
        </span>
        <span className="tabular-nums shrink-0">
          {nodes.length} 节点 · {edges.length} 连线
        </span>
      </div>

      {/* 无限画布主体 */}
      <div
        ref={wrapperRef}
        onPointerDownCapture={handleSlicePointerDown}
        onPointerMove={handleSlicePointerMove}
        onPointerUp={handleSlicePointerUp}
        onDoubleClick={handlePaneDoubleClick}
        className="flex-1 min-h-0 relative"
        style={{ cursor: toolMode === 'cut' ? 'crosshair' : undefined }}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onNodeDragStop={onNodeDragStop}
          onConnect={onConnect}
          onNodeClick={handleNodeClick}
          onEdgeMouseEnter={(_, e) => setHoveredEdgeId(e.id)}
          onEdgeMouseLeave={() => setHoveredEdgeId(null)}
          onPaneClick={() => {
            setQuickSpawn(null);
            if (toolMode === 'select') setSelectedTaskId(null);
          }}
          snapToGrid={snapToGrid}
          snapGrid={[20, 20]}
          panOnDrag={toolMode !== 'cut'}
          selectionOnDrag={false}
          fitView
          fitViewOptions={{ padding: 0.24 }}
          minZoom={0.25}
          maxZoom={2.6}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1.25} color="var(--outline-variant)" />
          <Controls showInteractive={false} />
          <MiniMap
            pannable
            zoomable
            style={{
              background: 'var(--group-bg)',
              border: '1px solid var(--outline-variant)',
              borderRadius: 12,
            }}
            nodeColor={() => 'var(--primary)'}
          />
        </ReactFlow>

        {/* Graphif 激光划切红色轨迹 SVG 覆盖层 */}
        {slicePoints.length > 1 && (
          <svg className="absolute inset-0 w-full h-full pointer-events-none z-40">
            <polyline
              fill="none"
              stroke="var(--error)"
              strokeWidth={2.5}
              strokeDasharray="6 4"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={slicePoints.map((p) => `${p.x},${p.y}`).join(' ')}
            />
          </svg>
        )}

        {/* 双击画布空白处就地创建节点弹窗 */}
        {quickSpawn && (
          <div
            className="absolute z-40 w-[248px] p-2.5 rounded-2xl nub-animate-in"
            style={{
              left: quickSpawn.screenX,
              top: quickSpawn.screenY,
              background: 'var(--group-bg)',
              border: '1.5px solid var(--primary)',
              boxShadow: 'var(--shadow-3)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <input
              autoFocus
              value={quickSpawnTitle}
              onChange={(e) => setQuickSpawnTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitQuickSpawn();
                if (e.key === 'Escape') setQuickSpawn(null);
              }}
              placeholder="输入新事项标题，回车落点…"
              className="w-full text-xs px-2.5 py-2 rounded-xl outline-none"
              style={{ background: 'var(--surface-low)', color: 'var(--on-surface)' }}
            />
            <div className="flex justify-end gap-1.5 mt-2">
              <button
                type="button"
                onClick={() => setQuickSpawn(null)}
                className="text-[11px] px-2.5 py-1 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={commitQuickSpawn}
                className="text-[11px] font-medium px-3 py-1 rounded-full cursor-pointer"
                style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
              >
                创建节点
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const GraphView: React.FC<{ folderId: string | null }> = ({ folderId }) => (
  <ReactFlowProvider>
    <GraphCanvasInner folderId={folderId} />
  </ReactFlowProvider>
);
