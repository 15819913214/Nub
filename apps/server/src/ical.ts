/**
 * RFC 5545 iCalendar (.ics) 日历订阅文件生成器
 * 支持外部日历（Apple Calendar / Google Calendar / Outlook）只读订阅
 */
import { Board, shiftDate, type NubSnapshot } from '@nub/core';

function escIcal(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function formatIcalDate(date: string): string {
  return date.replace(/-/g, '');
}

function formatIcalDateTime(date: string, time: string): string {
  return `${date.replace(/-/g, '')}T${time.replace(':', '')}00`;
}

export function generateIcalFeed(snapshot: NubSnapshot): string {
  const board = new Board(snapshot);
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Nub//Nub Todo Calendar//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:Nub - ${escIcal(snapshot.user.display_name)}`,
  ];

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

  for (const t of snapshot.tasks) {
    if (!t.due || t.paused || t.dropped) continue;
    const statusLabel = t.done_at ? '[已完成] ' : '';
    const summary = `${statusLabel}${t.title}`;
    const folder = board.folderPath(t.folder_id);
    const descParts = [`文件夹：${folder}`];
    if (t.description.trim()) descParts.push(t.description.trim());

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${t.id}@nub`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`SUMMARY:${escIcal(summary)}`);
    lines.push(`DESCRIPTION:${escIcal(descParts.join('\n\n'))}`);

    if (t.due.time) {
      const startDate = t.due.from?.date ?? t.due.date;
      const startTime = t.due.from?.time ?? t.due.time;
      lines.push(`DTSTART:${formatIcalDateTime(startDate, startTime)}`);
      lines.push(`DTEND:${formatIcalDateTime(t.due.date, t.due.time)}`);
    } else {
      const startDate = t.due.from?.date ?? t.due.date;
      const endExclusive = shiftDate(t.due.date, 1);
      lines.push(`DTSTART;VALUE=DATE:${formatIcalDate(startDate)}`);
      lines.push(`DTEND;VALUE=DATE:${formatIcalDate(endExclusive)}`);
    }
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
