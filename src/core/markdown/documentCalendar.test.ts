/**
 * 功能：验证文档日历在 Markdown 往返、边界日期和格式升级时的数据保留。
 * 作者：xuanli
 * 创建时间：2026-12-07 16:14:00
 */
import { describe, expect, it } from 'vitest';
import { docToPlainText, findUnknownTypes } from '../doc';
import { calendarPayload, DOCUMENT_CALENDAR_FENCE } from '../documentCalendar';
import type { CalendarEntry } from '../documentCalendar';
import { markdownToDoc } from './parse';
import { docToMarkdown } from './serialize';

/** 跨应用保存时需要完整保留的记录示例。 */
const record: CalendarEntry = {
  id: 'record-1',
  kind: 'event',
  date: '2028-02-29',
  title: '版本评审 `<script>`',
  note: '第一行\n```\n最后一行',
  start: '09:30',
  end: '10:00',
};

/** 模拟带有版本号的 Markdown 日历围栏。 */
function fence(payload: string) {
  return '\x60\x60\x60' + DOCUMENT_CALENDAR_FENCE + '\n' + payload + '\n\x60\x60\x60\n';
}

describe('文档日历', () => {
  it('在普通正文中恢复已保存的日历、随记、时段与多行文本', () => {
    /** 同一天同时有日程和不含时间的随记。 */
    const note: CalendarEntry = { ...record, id: 'note-1', kind: 'note', start: null, end: null };
    /** 日历前后的段落仍可独立读取。 */
    const doc = markdownToDoc('前文\n\n' + fence(calendarPayload([record, note])) + '\n后文\n');
    expect(doc.content?.[1]).toEqual({ type: 'documentCalendar', attrs: { entries: [record, note] } });
    expect(findUnknownTypes(doc)).toEqual([]);
    expect(markdownToDoc(docToMarkdown(doc))).toEqual(doc);
    expect(docToPlainText(doc)).toContain('2028-02-29 09:30–10:00 ' + record.title);
    expect(docToPlainText(doc)).toContain(record.note);
  });

  it('空日历在保存后仍是日历', () => {
    expect(markdownToDoc(fence(calendarPayload([]))).content?.[0]?.type).toBe('documentCalendar');
  });

  it('保留未来版本、非法日期、重复标识或逆序时段的原始数据', () => {
    /** 无效文本必须按普通代码块往返。 */
    const cases = [
      '{"version":2,"entries":[]}',
      calendarPayload([{ ...record, date: '2027-02-29' }]),
      calendarPayload([{ ...record, date: '2028-02-29T09:00' }]),
      calendarPayload([{ ...record, end: '09:00' }]),
      calendarPayload([record, record]),
    ];
    for (const payload of cases) {
      /** 识别失败时仅降级显示，序列化结果保持原文。 */
      const source = fence(payload);
      /** 原始数据不会被一个空日历替换。 */
      const doc = markdownToDoc(source);
      expect(doc.content?.[0]?.type).toBe('codeBlock');
      expect(docToMarkdown(doc)).toBe(source);
    }
  });
});
