/**
 * 首次进入本机模式时的演示引导数据（贴近普通上班族的日常工作与生活场景，通俗易懂）
 * 完整覆盖：前后步骤解锁、同一时间段多任务重要度排序、日常习惯重复、以及可供 AI 生成日报/周报的已完成记录
 */
import { applyMutation, createEmptySnapshot, newId, shiftDate, todayStr, type NubSnapshot } from '@nub/core';

export function createSeedSnapshot(): NubSnapshot {
  const today = todayStr();
  let snap = createEmptySnapshot();

  const fWork = newId();
  const fLife = newId();
  const fTrip = newId();

  // 工作日常（带清晰前后步骤链 + 同时间段重要度对比）
  const tWork1 = newId();
  const tWork2 = newId();
  const tWork3 = newId();
  const tWork4 = newId();
  const tWorkSameSlot = newId();

  // 下班生活
  const tLife1 = newId();
  const tLife2 = newId();
  const tLife3 = newId();

  // 周末出游
  const tTrip1 = newId();
  const tTrip2 = newId();

  // 已完成事项（供「已完成 → AI 生成日报/周报/月报」立即体验）
  const tDone1 = newId();
  const tDone2 = newId();
  const tDone3 = newId();
  const tDone4 = newId();

  const now = Date.now();

  const res = applyMutation(snap, {
    today,
    ops: [
      {
        op: 'folder.create',
        id: fWork,
        name: '工作日常',
        color: 'blue',
        icon: 'briefcase',
        description: '上班期间要推进的工作任务，按先后顺序一步步来，做完一步自动解锁下一步。',
      },
      {
        op: 'folder.create',
        id: fLife,
        name: '下班生活',
        color: 'green',
        icon: 'coffee',
        description: '买菜购物、缴费、运动打卡等生活琐事，轻松记下不怕忘。',
      },
      {
        op: 'folder.create',
        id: fTrip,
        name: '周末出游',
        color: 'amber',
        icon: 'compass',
        description: '周末放松短途出行准备清单。',
      },

      // ==================== 1. 工作日常依赖链 ====================
      {
        op: 'task.create',
        id: tWork1,
        folder_id: fWork,
        title: '整理本周工作进度和销售数据',
        description: '- [x] 从表格里导出本周成交明细\n- [ ] 核对各部门交付节点\n- [ ] 标出需要协调的卡点问题',
        priority: 'high',
        due: { date: today, time: '11:30', from: { date: today, time: '10:00' } },
        tags: ['工作', '高优先'],
      },
      {
        op: 'task.create',
        id: tWorkSameSlot,
        folder_id: fWork,
        title: '回复行政群确认月底团建餐饮忌口',
        description: '在公司群接龙填一下是否吃辣、是否开车。',
        priority: 'low',
        due: { date: today, time: '11:00', from: { date: today, time: '10:00' } },
        tags: ['行政'],
      },
      {
        op: 'task.create',
        id: tWork2,
        folder_id: fWork,
        title: '写好本周工作周报发给部门主管',
        description: '把整理好的进度数据贴进周报模板，下班前邮件抄送主管。',
        priority: 'high',
        due_after: { days: 0, time: '17:30' },
        tags: ['工作', '汇报'],
      },
      {
        op: 'task.create',
        id: tWork3,
        folder_id: fWork,
        title: '做好下周一部门例会演示 PPT',
        description: '精简到 8 页以内，重点放本周成果和下周计划。',
        priority: 'medium',
        due_after: { days: 1, time: '16:00' },
        tags: ['工作'],
      },
      {
        op: 'task.create',
        id: tWork4,
        folder_id: fWork,
        title: '参加部门例会并确认下周分工',
        description: '周报和 PPT 都准备好后自动解锁这项。',
        priority: 'high',
        due: { date: shiftDate(today, 2), time: '10:30', from: { date: shiftDate(today, 2), time: '09:30' } },
        tags: ['会议'],
      },

      // ==================== 2. 下班生活 ====================
      {
        op: 'task.create',
        id: tLife1,
        folder_id: fLife,
        title: '下班顺路去超市买鲜牛奶、鸡蛋和苹果',
        priority: 'medium',
        due: { date: today, time: '19:00', from: { date: today, time: '18:15' } },
        tags: ['生活'],
      },
      {
        op: 'task.create',
        id: tLife2,
        folder_id: fLife,
        title: '预约下周体检并核对空腹注意事项',
        priority: 'medium',
        due: { date: shiftDate(today, 1), time: '10:00' },
        tags: ['健康'],
      },
      {
        op: 'task.create',
        id: tLife3,
        folder_id: fLife,
        title: '晚上小区慢跑 30 分钟打卡',
        due: {
          date: today,
          time: '21:00',
          from: { date: today, time: '20:30' },
          repeat: { every: 1, unit: 'week', from: 'due', days: [1, 2, 3, 4, 5], legal: true, region: 'CN' },
        },
        tags: ['运动'],
      },

      // ==================== 3. 周末出游 ====================
      {
        op: 'task.create',
        id: tTrip1,
        folder_id: fTrip,
        title: '查好周末天气并订好山景民宿',
        priority: 'medium',
        due: { date: today, time: '14:30', from: { date: today, time: '14:00' } },
        tags: ['出行'],
      },
      {
        op: 'task.create',
        id: tTrip2,
        folder_id: fTrip,
        title: '收拾换洗衣物、防晒霜和充电宝',
        due_after: { days: 1, time: '21:00' },
        tags: ['出行'],
      },

      // ==================== 4. 已完成事项（便于体验 AI 生成日报/周报） ====================
      {
        op: 'task.create',
        id: tDone1,
        folder_id: fWork,
        title: '参加上午部门晨会并同步今日工作计划',
        description: '明确了本周三项重点交付任务，协调设计同事提前出图。',
        done: true,
        done_at: now - 3600 * 1000 * 5,
        due: { date: today, time: '09:30' },
        tags: ['工作', '会议'],
      },
      {
        op: 'task.create',
        id: tDone2,
        folder_id: fWork,
        title: '提交本月差旅和办公用品报销单给财务',
        description: '共整理 6 张电子发票，已完成部门审批流转至财务打款。',
        done: true,
        done_at: now - 3600 * 1000 * 3,
        due: { date: today, time: '11:30' },
        tags: ['工作', '行政'],
      },
      {
        op: 'task.create',
        id: tDone3,
        folder_id: fWork,
        title: '回访 5 位重点老客户并记录续约意向',
        description: '其中 4 位客户明确下季度续费，1 位希望补充培训方案。',
        done: true,
        done_at: now - 3600 * 1000 * 26,
        due: { date: shiftDate(today, -1) },
        tags: ['工作', '高优先'],
      },
      {
        op: 'task.create',
        id: tDone4,
        folder_id: fLife,
        title: '交清本月水电燃气费和物业费',
        done: true,
        done_at: now - 3600 * 1000 * 50,
        due: { date: shiftDate(today, -2) },
        tags: ['生活'],
      },

      // 建立清晰依赖链
      { op: 'dep.add', before: tWork1, after: tWork2 },
      { op: 'dep.add', before: tWork1, after: tWork3 },
      { op: 'dep.add', before: tWork2, after: tWork4 },
      { op: 'dep.add', before: tWork3, after: tWork4 },
      { op: 'dep.add', before: tTrip1, after: tTrip2 },

      // 预设通俗标签配色
      {
        op: 'prefs.set',
        prefs: {
          tag_styles: [
            { name: '工作', group: '职场', color: 'blue' },
            { name: '高优先', group: '职场', color: 'red' },
            { name: '汇报', group: '职场', color: 'purple', mark: true },
            { name: '会议', group: '职场', color: 'indigo' },
            { name: '生活', group: '个人', color: 'green' },
            { name: '出行', group: '个人', color: 'amber', mark: true, countdown: true },
            { name: '运动', group: '个人', color: 'teal' },
          ],
          filters: [
            {
              id: 'smart_work_high_3d',
              name: '高优工作 · 3天内',
              priorities: ['high'],
              dueWithinDays: 3,
              includeOverdue: true,
              tags: ['工作'],
            },
          ],
        },
      },
    ],
  });

  snap = res.snapshot;
  return snap;
}
