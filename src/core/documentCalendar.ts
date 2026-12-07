/**
 * 功能：定义文档日历记录、校验和 Markdown 存储格式。
 * 作者：xuanli
 * 创建时间：2026-12-07 16:07:00
 */
import { inlineDateValue } from './inlineDate';

/** Markdown 中用于区分日历数据与普通代码的围栏语言。 */
export const DOCUMENT_CALENDAR_FENCE = 'morrow-calendar';

/** 限制单条记录的标题和备注长度，并同步用于编辑控件。 */
export const CALENDAR_TITLE_LIMIT = 160;
/** 单条备注最多允许的字符数。 */
export const CALENDAR_NOTE_LIMIT = 4000;

/** 一条仅属于当前文档日历的记录。 */
export interface CalendarEntry {
  /** 日历内稳定的记录标识。 */
  id: string;
  /** 带可选时刻的日程，或当天的自由记录。 */
  kind: 'event' | 'note';
  /** 不含时区的 ISO 日期。 */
  date: string;
  /** 必填标题。 */
  title: string;
  /** 可选多行备注。 */
  note: string;
  /** 同一天的可选开始时刻。 */
  start: string | null;
  /** 同一天的可选结束时刻。 */
  end: string | null;
}

/** 接受完整的版本一记录，损坏记录由调用者整体回退以免丢数据。 */
export function validCalendarEntry(input: unknown): input is CalendarEntry {
  if (!input || typeof input !== 'object') return false;
  /** 在读取属性前先检查数据形状。 */
  const entry = input as Partial<CalendarEntry>;
  if (
    Object.keys(entry).length !== 7 ||
    typeof entry.id !== 'string' ||
    !/^[a-zA-Z0-9-]{1,64}$/.test(entry.id) ||
    (entry.kind !== 'event' && entry.kind !== 'note') ||
    typeof entry.date !== 'string' ||
    !inlineDateValue(entry.date) ||
    entry.date.length !== 10 ||
    typeof entry.title !== 'string' ||
    !entry.title.trim() ||
    entry.title.length > CALENDAR_TITLE_LIMIT ||
    /[\r\n]/.test(entry.title) ||
    typeof entry.note !== 'string' ||
    entry.note.length > CALENDAR_NOTE_LIMIT
  )
    return false;
  if (entry.kind === 'note') return entry.start === null && entry.end === null;
  if (entry.start === null) return entry.end === null;
  return (
    typeof entry.start === 'string' &&
    Boolean(inlineDateValue(`${entry.date}T${entry.start}`)) &&
    (entry.end === null ||
      (typeof entry.end === 'string' &&
        entry.end > entry.start &&
        Boolean(inlineDateValue(`${entry.date}T${entry.end}`))))
  );
}

/** 读取一组完整记录并拒绝重复标识。 */
export function readCalendarEntries(value: unknown): CalendarEntry[] | null {
  if (!Array.isArray(value) || !value.every(validCalendarEntry)) return null;
  return new Set(value.map((entry) => entry.id)).size === value.length ? value : null;
}

/** 解析已知版本。未识别内容仍按原 Markdown 围栏保存。 */
export function parseDocumentCalendar(text: string): CalendarEntry[] | null {
  try {
    /** 围栏内容来自外部文件或剪贴板，格式必须完整匹配。 */
    const data = JSON.parse(text) as { version?: unknown; entries?: unknown } | null;
    if (!data || data.version !== 1 || Object.keys(data).length !== 2) return null;
    return readCalendarEntries(data.entries);
  } catch {
    return null;
  }
}

/** 使用稳定的格式保存记录，并转义可能被外部 Markdown 当作标记的围栏字符。 */
export function calendarPayload(entries: unknown): string {
  return JSON.stringify({ version: 1, entries }, null, 2).replace(/`/g, '\\u0060');
}

/** 以日期、时刻和标题呈现记录，供全文搜索和静态发布使用。 */
export function calendarEntryLabel(entry: CalendarEntry): string {
  return [entry.date, entry.start && [entry.start, entry.end].filter(Boolean).join('–'), entry.title]
    .filter(Boolean)
    .join(' ');
}
