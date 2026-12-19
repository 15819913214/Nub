import { describe, expect, it } from 'vitest';
import {
  Board,
  applyMutation,
  buildCopyFolderOps,
  buildRecap,
  computeNextRepeatDate,
  computeRailLayout,
  createEmptySnapshot,
  detectCycleOnAdd,
  formatRecapPlainText,
  getDayCalendarInfo,
  isAcyclic,
  isLegalWorkday,
  lunarToSolar,
  newId,
  parseQuickAddInput,
  solarToLunar,
  transitiveReduction,
  undoBatch,
} from '../src/index';

describe('@nub/core DAG 算法与轨道布局', () => {
  it('准确检测有向环与传递归约', () => {
    expect(isAcyclic([['a', 'b'], ['b', 'c'], ['a', 'c']])).toBe(true);
    expect(isAcyclic([['a', 'b'], ['b', 'c'], ['c', 'a']])).toBe(false);
    expect(detectCycleOnAdd([['a', 'b'], ['b', 'c']], 'c', 'a')).toEqual(['c', 'a', 'b', 'c']);
    expect(detectCycleOnAdd([['a', 'b']], 'b', 'c')).toBeNull();
    expect(transitiveReduction([['a', 'b'], ['b', 'c'], ['a', 'c']])).toEqual([['a', 'b'], ['b', 'c']]);
  });

  it('完整模拟 A -> B -> C 解锁流转、进度 1/3、后续要赶截止与撤销', () => {
    let snap = createEmptySnapshot();
    const idA = newId();
    const idB = newId();
    const idC = newId();

    const r1 = applyMutation(snap, {
      today: '2026-12-18',
      time: '10:00',
      ops: [
        { op: 'task.create', id: idA, title: '出设计稿' },
        { op: 'task.create', id: idB, title: '写前端接口', due_after: { days: 3 } },
        { op: 'task.create', id: idC, title: '上线发布', due: { date: '2026-12-25', time: '18:00' } },
        { op: 'dep.add', before: idA, after: idB },
        { op: 'dep.add', before: idB, after: idC },
      ],
    });
    snap = r1.snapshot;

    let board = new Board(snap, '2026-12-18', '10:00');
    expect(board.status(board.task(idA)!)).toBe('ready');
    expect(board.status(board.task(idB)!)).toBe('waiting');
    expect(board.status(board.task(idC)!)).toBe('waiting');
    expect(board.stepOf(idA)).toEqual([1, 3]);
    expect(board.stepOf(idB)).toEqual([2, 3]);
    expect(board.stepOf(idC)).toEqual([3, 3]);
    // A 虽未设截止，但需赶后续 C 的 2026-12-25 截止
    expect(board.effectiveDue(idA)?.date).toBe('2026-12-25');
    expect(board.effectiveDue(idA)?.fromTask?.id).toBe(idC);
    // 接下来只应列出 A
    expect(board.nextTasks().map((t) => t.id)).toEqual([idA]);

    // 尝试制造循环 C -> A 应被拒
    expect(() =>
      applyMutation(snap, {
        today: '2026-12-18',
        ops: [{ op: 'dep.add', before: idC, after: idA }],
      })
    ).toThrow(/成环/);

    // 轨道布局应正常输出连线
    const sorted = board.sortFolderTasks(snap.tasks, 'manual');
    const rail = computeRailLayout(sorted, board, 5);
    expect(rail).not.toBeNull();
    expect(rail!.paths.length).toBe(2);
    expect(rail!.paths.some((p) => p.live)).toBe(true);

    // 完成 A 后，B 立刻解锁且 due_after 自动定日为 2026-12-21
    const r2 = applyMutation(snap, {
      today: '2026-12-18',
      time: '11:00',
      ops: [{ op: 'task.update', id: idA, done: true }],
    });
    snap = r2.snapshot;
    expect(r2.unlockedTasks.map((t) => t.id)).toEqual([idB]);
    board = new Board(snap, '2026-12-18', '11:00');
    expect(board.status(board.task(idB)!)).toBe('ready');
    expect(board.task(idB)!.due?.date).toBe('2026-12-21');

    // 撤销完成 A 后，B 恢复等待且自动定下的截止移除
    const r3 = undoBatch(snap, r2.batch.seq, '2026-12-18', '11:05');
    snap = r3.snapshot;
    board = new Board(snap, '2026-12-18', '11:05');
    expect(board.status(board.task(idA)!)).toBe('ready');
    expect(board.status(board.task(idB)!)).toBe('waiting');
  });
});

describe('@nub/core 精确农历、法定节假日与重复引擎', () => {
  it('紫金山天文台历表校验：2027年春节为2月6日（而非Intl误算的2月7日）', () => {
    const l = solarToLunar('2027-02-06');
    expect(l?.month).toBe(1);
    expect(l?.day).toBe(1);
    expect(l?.fullLabel).toBe('正月初一');
    expect(lunarToSolar(2027, 1, 1)).toBe('2027-02-06');

    const info = getDayCalendarInfo('2027-02-06');
    expect(info.festival).toBe('春节');
    expect(info.holiday).toBe('off');
  });

  it('每个法定工作日跳过2027春节放假并识别2月14日周日补班', () => {
    expect(isLegalWorkday('2027-02-05', 'CN')).toBe(false); // 除夕放假
    expect(isLegalWorkday('2027-02-14', 'CN')).toBe(true); // 周日补班
    const next = computeNextRepeatDate(
      '2027-02-04',
      { every: 1, unit: 'week', from: 'due', days: [1, 2, 3, 4, 5], legal: true, region: 'CN' },
      '2027-02-04'
    );
    expect(next).toBe('2027-02-14');
  });

  it('支持农历按年重复（每年农历八月十五）', () => {
    const midAutumn2026 = lunarToSolar(2026, 8, 15)!;
    const next = computeNextRepeatDate(
      midAutumn2026,
      { every: 12, unit: 'month', from: 'due', days: [15], lunar: true },
      midAutumn2026
    );
    expect(next).toBe(lunarToSolar(2027, 8, 15));
  });
});

describe('@nub/core 快速添加解析、模板复制与回顾', () => {
  it('正确解析自然语言时间、时段、#标签 与 @文件夹', () => {
    const folders = [
      {
        id: 'f1',
        owner_id: 'u1',
        parent_id: null,
        name: '研发',
        sort_key: 'a0',
        created_at: 0,
        updated_at: 0,
      },
    ];
    const parsed = parseQuickAddInput('明天 14:00-15:30 评审接口 #核心 @研发', {
      folders,
      today: '2026-12-18',
      nowTime: '10:00',
    });
    expect(parsed.cleanTitle).toBe('评审接口');
    expect(parsed.tags).toEqual(['核心']);
    expect(parsed.folderId).toBe('f1');
    expect(parsed.due).toEqual({
      date: '2026-12-19',
      time: '15:30',
      from: { date: '2026-12-19', time: '14:00' },
    });
  });

  it('文件夹模板深拷贝保留内部依赖并重置为待办，回顾正确输出纯文本', () => {
    let snap = createEmptySnapshot();
    const fid = newId();
    const t1 = newId();
    const t2 = newId();
    snap = applyMutation(snap, {
      today: '2026-12-18',
      ops: [
        { op: 'folder.create', id: fid, name: '签合同' },
        { op: 'task.create', id: t1, folder_id: fid, title: '审价', done: true, done_at: Date.parse('2026-12-18T08:00:00Z') },
        { op: 'task.create', id: t2, folder_id: fid, title: '盖章' },
        { op: 'dep.add', before: t1, after: t2 },
      ],
    }).snapshot;

    const copyOps = buildCopyFolderOps(snap, fid);
    snap = applyMutation(snap, { today: '2026-12-18', ops: copyOps }).snapshot;
    expect(snap.folders.length).toBe(2);
    expect(snap.folders[1].name).toBe('签合同 副本');
    expect(snap.tasks.length).toBe(4);
    expect(snap.dependencies.length).toBe(2);

    const recap = buildRecap(new Board(snap, '2026-12-18'), '2026-12-14', '2026-12-20');
    expect(recap.totalCompleted).toBe(1);
    const txt = formatRecapPlainText(recap, '12月14日 – 20日');
    expect(txt).toContain('完成 1 项');
    expect(txt).toContain('- 审价');
  });
});
