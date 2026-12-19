/**
 * 有向无环图（DAG）核心算法模块
 * 负责 Kahn 拓扑环检测、BFS 最短环路路径提取、传递冗余边剔除与前后置可达性查询
 */

export type Edge = readonly [before: string, after: string];

/**
 * 使用 BFS 查找从 from 到 to 的最短有向路径（含两端点）
 */
export function findPath(edges: readonly Edge[], from: string, to: string): string[] | null {
  if (from === to) return [from];
  const next = new Map<string, string[]>();
  for (const [a, b] of edges) {
    let list = next.get(a);
    if (!list) {
      list = [];
      next.set(a, list);
    }
    list.push(b);
  }

  const prev = new Map<string, string>([[from, from]]);
  const queue: string[] = [from];
  let head = 0;

  while (head < queue.length) {
    const n = queue[head++];
    const neighbors = next.get(n);
    if (!neighbors) continue;
    for (const m of neighbors) {
      if (m === to) {
        const path = [to];
        let cur = n;
        while (cur !== from) {
          path.push(cur);
          cur = prev.get(cur)!;
        }
        path.push(from);
        path.reverse();
        return path;
      }
      if (!prev.has(m)) {
        prev.set(m, n);
        queue.push(m);
      }
    }
  }
  return null;
}

/**
 * 判断边集合是否构成无环图（Kahn 算法）
 */
export function isAcyclic(edges: readonly Edge[]): boolean {
  const inDegree = new Map<string, number>();
  const next = new Map<string, string[]>();

  for (const [a, b] of edges) {
    if (a === b) return false;
    let list = next.get(a);
    if (!list) {
      list = [];
      next.set(a, list);
    }
    list.push(b);
    if (!inDegree.has(a)) inDegree.set(a, 0);
    inDegree.set(b, (inDegree.get(b) ?? 0) + 1);
  }

  const free: string[] = [];
  for (const [node, deg] of inDegree) {
    if (deg === 0) free.push(node);
  }

  let visited = 0;
  while (free.length > 0) {
    const t = free.pop()!;
    visited++;
    const neighbors = next.get(t);
    if (!neighbors) continue;
    for (const m of neighbors) {
      const deg = inDegree.get(m)! - 1;
      inDegree.set(m, deg);
      if (deg === 0) free.push(m);
    }
  }

  return visited === inDegree.size;
}

/**
 * 检测新增依赖 (before -> after) 是否会造成循环依赖
 * 若成环，返回包含环上全部节点 ID 的数组；若合法，返回 null
 */
export function detectCycleOnAdd(edges: readonly Edge[], before: string, after: string): string[] | null {
  if (before === after) return [before];
  // 若已存在 after -> ... -> before 的路径，则加上 before -> after 必成环
  const path = findPath(edges, after, before);
  if (!path) return null;
  return [before, ...path];
}

/**
 * 传递归约（Transitive Reduction）：剔除已被间接路径覆盖的冗余边
 * 例如同时存在 A->B, B->C, A->C 时，绘图隐藏 A->C（数据仍保留）
 */
export function transitiveReduction(edges: readonly Edge[]): Edge[] {
  const adj = new Map<string, Set<string>>();
  for (const [a, b] of edges) {
    let s = adj.get(a);
    if (!s) {
      s = new Set();
      adj.set(a, s);
    }
    s.add(b);
  }

  const reachableExcludingDirect = (start: string, target: string): boolean => {
    const visited = new Set<string>();
    const stack: string[] = [];
    for (const mid of adj.get(start) ?? []) {
      if (mid !== target) stack.push(mid);
    }
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (cur === target) return true;
      if (visited.has(cur)) continue;
      visited.add(cur);
      for (const nxt of adj.get(cur) ?? []) {
        if (!visited.has(nxt)) stack.push(nxt);
      }
    }
    return false;
  };

  return edges.filter(([a, b]) => !reachableExcludingDirect(a, b));
}

/**
 * 收集某节点的全部上游前置祖先 ID 集合
 */
export function collectAncestors(edges: readonly Edge[], targetId: string): Set<string> {
  const rev = new Map<string, string[]>();
  for (const [a, b] of edges) {
    let list = rev.get(b);
    if (!list) {
      list = [];
      rev.set(b, list);
    }
    list.push(a);
  }
  const res = new Set<string>();
  const stack = [...(rev.get(targetId) ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (res.has(cur)) continue;
    res.add(cur);
    for (const p of rev.get(cur) ?? []) {
      if (!res.has(p)) stack.push(p);
    }
  }
  return res;
}

/**
 * 收集某节点的全部下游后续子孙 ID 集合
 */
export function collectDescendants(edges: readonly Edge[], startId: string): Set<string> {
  const adj = new Map<string, string[]>();
  for (const [a, b] of edges) {
    let list = adj.get(a);
    if (!list) {
      list = [];
      adj.set(a, list);
    }
    list.push(b);
  }
  const res = new Set<string>();
  const stack = [...(adj.get(startId) ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (res.has(cur)) continue;
    res.add(cur);
    for (const n of adj.get(cur) ?? []) {
      if (!res.has(n)) stack.push(n);
    }
  }
  return res;
}
