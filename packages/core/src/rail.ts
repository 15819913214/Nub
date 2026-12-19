/**
 * 文件夹列表左侧「地铁线路图式」依赖轨道算法
 * 对比 4 种扇出/扇入合并排布策略，选择交叉最少、列数最少的方案；
 * 超过最大轨道数上限（桌面 5 列 / 手机 3 列）时返回 null 触发优雅降级。
 */
import type { Density, Task } from './model';
import type { Board } from './board';
import { transitiveReduction, type Edge } from './dag';

const ROW = 64;
const ROWS: Record<Density, [row: number, noted: number]> = {
  compact: [56, 76],
  standard: [ROW, 84],
  relaxed: [72, 92],
};
const LANE = 24;
const laneX = (c: number) => 24 + c * LANE;

export interface RailRow {
  top: number;
  mid: number;
  bottom: number;
  clear: number;
}

export interface RailPath {
  key: string;
  d: string;
  live: boolean; // 是否从可做事项出发（主色高亮）
}

export interface RailLayoutResult {
  lanes: number;
  crossings: number;
  gutter: number;
  height: number;
  paths: RailPath[];
  xOf: (taskId: string) => number;
}

export function folderRows(
  scale = 1,
  noted: boolean[] = [],
  density: Density = 'standard'
): (i: number) => RailRow {
  const [row, notedRow] = ROWS[density];
  const tops = [0];
  return (i: number) => {
    for (let k = tops.length; k <= i + 1; k++) {
      tops.push(tops[k - 1] + (noted[k - 1] ? notedRow : row) * scale);
    }
    return {
      top: tops[i],
      mid: (tops[i] + tops[i + 1]) / 2,
      bottom: tops[i + 1],
      clear: 12,
    };
  };
}

const bend = (x0: number, x1: number, y0: number, y1: number) =>
  `C${x0} ${y0 + (3 * (y1 - y0)) / 5} ${x1} ${y0 + (2 * (y1 - y0)) / 5} ${x1} ${y1}`;

interface Placed {
  lanes: number;
  col: Map<string, number>;
  lane: (e: Edge) => number;
}

function place(
  list: Task[],
  index: Map<string, number>,
  edges: Edge[],
  lineOf: (e: Edge) => string,
  max: number
): Placed | null {
  const lines = new Map<string, { start: number; end: number; from: Set<string> }>();
  for (const e of edges) {
    const key = lineOf(e);
    const l = lines.get(key) ?? { start: Infinity, end: -Infinity, from: new Set<string>() };
    l.start = Math.min(l.start, index.get(e[0])!);
    l.end = Math.max(l.end, index.get(e[1])!);
    l.from.add(e[0]);
    lines.set(key, l);
  }

  const merges = (k: string) => lines.get(k)!.from.size > 1;
  const starting: string[][] = list.map(() => []);
  const ending: string[][] = list.map(() => []);
  for (const [k, l] of lines) {
    starting[l.start].push(k);
    ending[l.end].push(k);
  }

  const lane = new Map<string, number>();
  const col = new Map<string, number>();
  const taken: Array<string | null> = [];
  const free = (besides?: number) => {
    let i = 0;
    while (taken[i] || i === besides) i++;
    return i;
  };

  let lanes = 1;
  for (let r = 0; r < list.length; r++) {
    const t = list[r];
    const ends = ending[r].map((k) => lane.get(k)!);
    const c = ends.length > 0 ? Math.min(...ends) : free();
    col.set(t.id, c);
    for (const i of ends) taken[i] = null;

    const ordered = starting[r].sort(
      (x, y) => Number(merges(x)) - Number(merges(y)) || lines.get(x)!.end - lines.get(y)!.end
    );
    for (let n = 0; n < ordered.length; n++) {
      const k = ordered[n];
      const i = n === 0 && !merges(k) && !taken[c] ? c : free(c);
      if (i >= max) return null;
      taken[i] = k;
      lane.set(k, i);
    }
    lanes = Math.max(lanes, taken.length, c + 1);
    if (lanes > max) return null;
  }

  return { lanes, col, lane: (e: Edge) => lane.get(lineOf(e))! };
}

function joinSpans(runs: Array<[number, number]>): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  for (const [t, u] of runs.sort((x, y) => x[0] - y[0])) {
    const last = spans[spans.length - 1];
    if (last && t <= last[1]) last[1] = Math.max(last[1], u);
    else spans.push([t, u]);
  }
  return spans;
}

function countCrossings({ col, lane }: Placed, edges: Edge[], index: Map<string, number>): number {
  const runs = new Map<number, Array<[number, number]>>();
  for (const e of edges) {
    const l = lane(e);
    const top = index.get(e[0])! * ROW + (col.get(e[0]) === l ? 32 : 64);
    const bottom = index.get(e[1])! * ROW + (col.get(e[1]) === l ? 32 : 0);
    let arr = runs.get(l);
    if (!arr) {
      arr = [];
      runs.set(l, arr);
    }
    arr.push([top, bottom]);
  }
  const spans = new Map([...runs].map(([l, r]) => [l, joinSpans(r)]));
  const bends = new Set<string>();
  for (const e of edges) {
    const l = lane(e);
    if (col.get(e[0]) !== l) bends.add(`${index.get(e[0])! * ROW + 44} ${col.get(e[0])} ${l}`);
    if (col.get(e[1]) !== l) bends.add(`${index.get(e[1])! * ROW} ${col.get(e[1])} ${l}`);
  }

  const next = new Map<number, number>();
  let n = 0;
  const parsed = [...bends]
    .map((k) => k.split(' ').map(Number) as [number, number, number])
    .sort((x, y) => x[0] - y[0]);

  for (const [top, a, b] of parsed) {
    for (let c = Math.min(a, b) + 1; c < Math.max(a, b); c++) {
      const s = spans.get(c) ?? [];
      let i = next.get(c) ?? 0;
      while (i < s.length && s[i][1] <= top) i++;
      next.set(c, i);
      if (i < s.length && s[i][0] < top + 20) n++;
    }
  }
  return n;
}

/** 计算给定有序未完成事项列表的左侧轨道 SVG 布局 */
export function computeRailLayout(
  list: Task[],
  board: Board,
  maxLanes = 5,
  row = folderRows(1)
): RailLayoutResult | null {
  if (list.length === 0) {
    return { lanes: 1, crossings: 0, gutter: 12 + LANE + 12, height: 0, paths: [], xOf: () => laneX(0) };
  }
  const index = new Map(list.map((t, i) => [t.id, i]));
  const rawEdges: Edge[] = [];
  for (const [a, b] of board.allEdges) {
    const ia = index.get(a);
    const ib = index.get(b);
    if (ia !== undefined && ib !== undefined && ia < ib) {
      rawEdges.push([a, b]);
    }
  }
  const edges = transitiveReduction(rawEdges);
  if (edges.length === 0) {
    return {
      lanes: 1,
      crossings: 0,
      gutter: 12 + LANE + 12,
      height: row(list.length - 1).bottom,
      paths: [],
      xOf: () => laneX(0),
    };
  }

  const outs = new Map<string, number>();
  for (const [a] of edges) outs.set(a, (outs.get(a) ?? 0) + 1);
  const fanOut = ([a]: Edge) => (outs.get(a) ?? 0) > 1;

  const strategies: Array<(e: Edge) => string> = [
    (e) => (fanOut(e) ? `from:${e[0]}` : `to:${e[1]}`),
    (e) => (fanOut(e) ? `from:${e[0]}` : `${e[0]}>${e[1]}`),
    (e) => (fanOut(e) ? `${e[0]}>${e[1]}` : `to:${e[1]}`),
    (e) => `${e[0]}>${e[1]}`,
  ];

  const fits = strategies
    .map((lineOf) => place(list, index, edges, lineOf, maxLanes))
    .filter((p): p is Placed => p !== null)
    .map((p) => ({ ...p, crossings: countCrossings(p, edges, index) }));

  if (fits.length === 0) return null;

  const best = fits.reduce((x, y) =>
    y.crossings < x.crossings || (y.crossings === x.crossings && y.lanes < x.lanes) ? y : x
  );

  const paths: RailPath[] = edges
    .map(([a, b]) => {
      const xu = laneX(best.col.get(a)!);
      const xl = laneX(best.lane([a, b]));
      const xv = laneX(best.col.get(b)!);
      const u = row(index.get(a)!);
      const v = row(index.get(b)!);
      let d = `M${xu} ${u.mid}`;
      if (xl !== xu) d += ` L${xu} ${u.mid + u.clear} ${bend(xu, xl, u.mid + u.clear, u.bottom)}`;
      d += ` L${xl} ${v.top}`;
      if (xl !== xv) d += ` ${bend(xl, xv, v.top, v.mid - v.clear)}`;
      d += ` L${xv} ${v.mid}`;
      const ta = board.task(a);
      const live = ta ? board.status(ta) === 'ready' : false;
      return { key: `${a}>${b}`, d, live };
    })
    .sort((p, q) => Number(p.live) - Number(q.live));

  return {
    lanes: best.lanes,
    crossings: best.crossings,
    gutter: 12 + best.lanes * LANE + 12,
    height: row(list.length - 1).bottom,
    paths,
    xOf: (taskId: string) => laneX(best.col.get(taskId) ?? 0),
  };
}

export const plainRail = {
  gutter: 12 + LANE + 12,
  x: laneX(0),
};
