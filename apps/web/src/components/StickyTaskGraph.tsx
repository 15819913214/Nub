/**
 * 桌面便签内嵌轻量关系图视图
 * 展示当前便签窗口内所有任务（主线、支线、未解锁及已完成）与依赖连线：
 * - 勾选完成/取消完成（完成后不消失，变淡加删除线）
 * - 双击节点编辑内容、时间、重要程度
 * - 自由拖拽节点位置、从锚点拖线连依赖、悬停连线点剪刀断开、智能整理布局
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  Handle,
  MarkerType,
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
import { Check, Clock, Lock, Maximize2, Scissors, Sparkles } from 'lucide-react';
import { transitiveReduction, type Edge as DagEdge, type Task, type TaskStatus } from '@nub/core';
import { useNub } from '../store/NubContext';

const elk = new ELK();
const NODE_W = 166;
const NODE_H = 56;

interface StickyNodeData extends Record<string, unknown> {
  task: Task;
  status: TaskStatus;
  today: string;
  onToggleDone: (task: Task) => void;
  onEditTask: (task: Task) => void;
}

const StickyGraphNode: React.FC<NodeProps> = ({ data }) => {
  const d = data as StickyNodeData;
  const isDone = d.task.done_at !== null;
  const isWaiting = !isDone && d.status === 'waiting';
  const isHigh = d.task.priority === 'high';
  const isMed = d.task.priority === 'medium';

  return (
    <div
      data-sticky-graph-node={d.task.id}
      onDoubleClick={(e) => {
        e.stopPropagation();
        d.onEditTask(d.task);
      }}
      className="w-[166px] min-h-[54px] px-2.5 py-2 rounded-xl select-none flex flex-col justify-center transition-all"
      style={{
        background: isDone
          ? 'rgba(255, 255, 255, 0.04)'
          : isWaiting
            ? 'rgba(30, 41, 59, 0.72)'
            : 'linear-gradient(135deg, rgba(245, 196, 81, 0.16), rgba(16, 26, 33, 0.96))',
        border: isDone
          ? '1px solid rgba(148, 163, 184, 0.22)'
          : isWaiting
            ? '1px solid rgba(148, 163, 184, 0.28)'
            : '1px solid rgba(245, 196, 81, 0.5)',
        opacity: isDone ? 0.48 : isWaiting ? 0.8 : 1,
        color: isDone ? '#94a3b8' : '#f1f5f9',
      }}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!w-2.5 !h-2.5 !border !border-[#0a0f14] hover:!scale-150 transition-transform"
        style={{ background: '#f5c451' }}
      />

      <div className="flex items-start gap-2">
        {isWaiting ? (
          <span className="mt-0.5 w-3.5 h-3.5 flex items-center justify-center text-slate-400 shrink-0">
            <Lock size={11} />
          </span>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              d.onToggleDone(d.task);
            }}
            className="mt-0.5 w-3.5 h-3.5 rounded-[4px] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            style={{
              border: isDone ? '1.5px solid #6ef0bd' : '1.5px solid rgba(245, 196, 81, 0.85)',
              background: isDone ? '#6ef0bd' : 'transparent',
              color: '#08130f',
            }}
          >
            {isDone && <Check size={9} strokeWidth={3.2} />}
          </button>
        )}

        <div className="min-w-0 flex-1">
          <div
            className={`text-[11.5px] font-semibold leading-snug line-clamp-2 ${
              isDone ? 'line-through' : ''
            }`}
          >
            {d.task.title}
          </div>
          {(d.task.due?.date || isHigh || isMed) && (
            <div className="flex items-center gap-1.5 mt-1 text-[9.5px] text-slate-300/80">
              {d.task.due?.date && (
                <span className="inline-flex items-center gap-0.5 tabular-nums text-amber-200/90">
                  <Clock size={9} />
                  {d.task.due.date === d.today ? '今天' : d.task.due.date.slice(5)}
                  {d.task.due.time ? ` ${d.task.due.time}` : ''}
                </span>
              )}
              {isHigh && <span className="px-1 rounded bg-rose-500/30 text-rose-200">高</span>}
              {isMed && <span className="px-1 rounded bg-amber-500/25 text-amber-200">中</span>}
            </div>
          )}
        </div>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!w-2.5 !h-2.5 !border !border-[#0a0f14] hover:!scale-150 transition-transform"
        style={{ background: '#6ef0bd' }}
      />
    </div>
  );
};

const StickyCuttableEdge: React.FC<EdgeProps> = ({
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
  const edgeData = (data ?? {}) as { hovered?: boolean; onCut?: (edgeId: string) => void };
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  });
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
            className="nodrag nopan pointer-events-auto w-5 h-5 rounded-full flex items-center justify-center bg-rose-500 text-white shadow cursor-pointer"
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              zIndex: 50,
            }}
          >
            <Scissors size={10} />
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
};

const nodeTypes = { stickyTask: StickyGraphNode };
const edgeTypes = { stickyEdge: StickyCuttableEdge };

interface StickyTaskGraphProps {
  tasks: Task[];
  scopeKey: string;
  onEditTask: (task: Task) => void;
}

const StickyTaskGraphInner: React.FC<StickyTaskGraphProps> = ({ tasks, scopeKey, onEditTask }) => {
  const { board, snapshot, mutate } = useNub();
  const rf = useReactFlow();
  const rfRef = useRef(rf);
  rfRef.current = rf;

  const storageKey = `nub_sticky_graph_pos_${scopeKey}`;
  const savedPosRef = useRef<Record<string, { x: number; y: number }>>({});

  useMemo(() => {
    try {
      savedPosRef.current = JSON.parse(localStorage.getItem(storageKey) || '{}') as Record<
        string,
        { x: number; y: number }
      >;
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

  const [nodes, setNodes] = useState<FlowNode[]>([]);
  const [edges, setEdges] = useState<FlowEdge[]>([]);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);

  const reducedEdges = useMemo(() => {
    const set = new Set(tasks.map((t) => t.id));
    const raw: DagEdge[] = [];
    for (const d of snapshot.dependencies) {
      if (set.has(d.before) && set.has(d.after)) {
        raw.push([d.before, d.after]);
      }
    }
    return transitiveReduction(raw);
  }, [tasks, snapshot.dependencies]);

  const handleToggleDone = useCallback(
    (task: Task) => {
      mutate([{ op: 'task.update', id: task.id, done: task.done_at === null }], { silent: true });
    },
    [mutate]
  );

  const handleCutEdge = useCallback(
    (edgeId: string) => {
      const [before, after] = edgeId.split('>');
      if (!before || !after) return;
      mutate([{ op: 'dep.remove', before, after }], { silent: true });
    },
    [mutate]
  );

  const runLayout = useCallback(
    async (forceOverwrite: boolean) => {
      if (tasks.length === 0) {
        setNodes([]);
        setEdges([]);
        return;
      }

      const curSaved = savedPosRef.current;
      const needElk = forceOverwrite || tasks.some((t) => !curSaved[t.id]);
      const elkMap = new Map<string, { x: number; y: number }>();

      if (needElk) {
        try {
          const layout = await elk.layout({
            id: 'sticky-root',
            layoutOptions: {
              'elk.algorithm': 'layered',
              'elk.direction': 'RIGHT',
              'elk.spacing.nodeNode': '24',
              'elk.layered.spacing.nodeNodeBetweenLayers': '52',
            },
            children: tasks.map((t) => ({ id: t.id, width: NODE_W, height: NODE_H })),
            edges: reducedEdges.map(([a, b]) => ({ id: `${a}>${b}`, sources: [a], targets: [b] })),
          });
          for (const ch of layout.children ?? []) {
            elkMap.set(ch.id, { x: Math.round(ch.x ?? 0), y: Math.round(ch.y ?? 0) });
          }
        } catch {
          tasks.forEach((t, idx) => {
            elkMap.set(t.id, { x: (idx % 2) * (NODE_W + 44), y: Math.floor(idx / 2) * (NODE_H + 26) });
          });
        }
        if (forceOverwrite) {
          const nextSaved: Record<string, { x: number; y: number }> = {};
          for (const [id, p] of elkMap.entries()) nextSaved[id] = p;
          persistPositions(nextSaved);
          window.setTimeout(() => {
            try {
              rfRef.current.fitView({ padding: 0.2, duration: 220 });
            } catch {
              // 忽略
            }
          }, 40);
        }
      }

      const posSource = savedPosRef.current;
      const fNodes: FlowNode[] = tasks.map((t) => ({
        id: t.id,
        type: 'stickyTask',
        position: forceOverwrite
          ? elkMap.get(t.id) ?? { x: 0, y: 0 }
          : posSource[t.id] ?? elkMap.get(t.id) ?? { x: 0, y: 0 },
        data: {
          task: t,
          status: board.status(t),
          today: board.today,
          onToggleDone: handleToggleDone,
          onEditTask,
        } as StickyNodeData,
      }));

      const fEdges: FlowEdge[] = reducedEdges.map(([a, b]) => {
        const edgeId = `${a}>${b}`;
        const hovered = hoveredEdgeId === edgeId;
        const srcTask = tasks.find((t) => t.id === a);
        const srcDone = srcTask?.done_at !== null;
        return {
          id: edgeId,
          type: 'stickyEdge',
          source: a,
          target: b,
          data: { hovered, onCut: handleCutEdge },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 14,
            height: 14,
            color: hovered ? '#fb7185' : srcDone ? '#6ef0bd' : '#f5c451',
          },
          style: {
            stroke: hovered ? '#fb7185' : srcDone ? '#6ef0bd' : '#f5c451',
            strokeWidth: hovered ? 2.5 : 1.7,
            opacity: srcDone ? 0.55 : 0.88,
          },
        };
      });

      setNodes(fNodes);
      setEdges(fEdges);
    },
    [tasks, reducedEdges, board, hoveredEdgeId, handleToggleDone, handleCutEdge, onEditTask, persistPositions]
  );

  useEffect(() => {
    void runLayout(false);
  }, [runLayout]);

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    setNodes((nds) => applyNodeChanges(changes, nds));
  }, []);

  const onNodeDragStop = useCallback(
    (_ev: unknown, _node: FlowNode, dragged: FlowNode[]) => {
      const next = { ...savedPosRef.current };
      for (const n of dragged) {
        next[n.id] = { x: Math.round(n.position.x), y: Math.round(n.position.y) };
      }
      persistPositions(next);
    },
    [persistPositions]
  );

  const onConnect = useCallback(
    async (conn: Connection) => {
      if (!conn.source || !conn.target || conn.source === conn.target) return;
      await mutate([{ op: 'dep.add', before: conn.source, after: conn.target }], { silent: true });
    },
    [mutate]
  );

  return (
    <div
      data-sticky-graph-canvas="true"
      onPointerDown={(e) => e.stopPropagation()}
      className="relative w-full h-full"
    >
      {/* 极简左上角操作按钮：智能整理 & 适配全图 */}
      <div className="absolute top-2 left-2 z-20 flex items-center gap-1">
        <button
          type="button"
          onClick={() => void runLayout(true)}
          title="智能整理"
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-medium text-amber-200 bg-[#0d141a]/90 border border-amber-300/30 hover:bg-amber-400/20 cursor-pointer transition-colors"
        >
          <Sparkles size={11} />
          <span>整理</span>
        </button>
        <button
          type="button"
          onClick={() => {
            try {
              rf.fitView({ padding: 0.2, duration: 220 });
            } catch {
              // 忽略
            }
          }}
          title="适配视野"
          className="w-6 h-6 rounded-lg flex items-center justify-center text-slate-300 bg-[#0d141a]/90 border border-white/15 hover:bg-white/10 cursor-pointer transition-colors"
        >
          <Maximize2 size={11} />
        </button>
      </div>

      {tasks.length === 0 ? (
        <div className="h-full flex items-center justify-center text-xs text-slate-400">暂无任务</div>
      ) : (
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onNodeDragStop={onNodeDragStop}
          onConnect={onConnect}
          onEdgeMouseEnter={(_, edge) => setHoveredEdgeId(edge.id)}
          onEdgeMouseLeave={() => setHoveredEdgeId(null)}
          fitView
          fitViewOptions={{ padding: 0.22 }}
          minZoom={0.35}
          maxZoom={1.8}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="rgba(255,255,255,0.1)" />
        </ReactFlow>
      )}
    </div>
  );
};

export const StickyTaskGraph: React.FC<StickyTaskGraphProps> = (props) => (
  <ReactFlowProvider>
    <StickyTaskGraphInner {...props} />
  </ReactFlowProvider>
);
