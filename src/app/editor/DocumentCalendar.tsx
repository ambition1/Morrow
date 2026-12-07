/**
 * 功能：实现文档内月历块、键盘日期导航和记录浮层。
 * 作者：xuanli
 * 创建时间：2026-12-07 16:10:00
 */
import { Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import type { ReactNodeViewProps } from '@tiptap/react';
import { CalendarDays, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { calendarPayload, parseDocumentCalendar, readCalendarEntries } from '../../core/documentCalendar';
import type { CalendarEntry } from '../../core/documentCalendar';
import { dateKey } from '../../core/daily';
import { inlineDateCalendarDate } from '../../core/inlineDate';
import { Popover } from '../components/Popover';
import { dateLocale, t, tp } from '../i18n';
import { newId } from '../platform/files';
import { CalendarEntryEditor } from './CalendarEntryEditor';

/** 当前打开的日期清单或单条记录编辑器。 */
type CalendarPanel = {
  /** 日期格、记录按钮或工具栏按钮是浮层定位点。 */
  anchor: HTMLButtonElement;
  /** 日期键用于显示清单和回退焦点。 */
  date: string;
  /** 没有草稿时显示当天所有记录。 */
  draft?: CalendarEntry;
  /** 原记录用于判断编辑期间是否发生了替换。 */
  original?: CalendarEntry;
};

/** 用 UTC 做纯日历运算，避免跨夏令时出现日期偏移。 */
function daysAfter(date: Date, offset: number): Date {
  /** 复制日期，避免改变当前月状态。 */
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + offset);
  return next;
}

/** 转换为四位年、两位月日的内部日期键。 */
function utcKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** 用当前界面语言显示自然日期。 */
function fullDate(date: Date): string {
  return date.toLocaleDateString(dateLocale(), { dateStyle: 'full', timeZone: 'UTC' });
}

/** 同一天内依次显示全天日程、按时间排列的日程、随记。 */
function entryOrder(a: CalendarEntry, b: CalendarEntry): number {
  return a.kind.localeCompare(b.kind) || (a.start ?? '').localeCompare(b.start ?? '');
}

/** 文档视图中的日历块。 */
function CalendarView({ editor, node, getPos }: ReactNodeViewProps) {
  /** 今天按浏览器本地日期计算。 */
  const today = dateKey(new Date());
  /** 经严格校验的记录不会直接用不可信属性渲染。 */
  const entries = readCalendarEntries(node.attrs.entries) ?? [];
  /** 当前月份保存为 ISO 日期前七位。 */
  const [month, setMonth] = useState(today.slice(0, 7));
  /** 只有一个日期按钮进入 Tab 顺序。 */
  const [focusDate, setFocusDate] = useState(today);
  /** 已打开的浮层与草稿。 */
  const [panel, setPanel] = useState<CalendarPanel | null>(null);
  /** 日期网格用于在切月、修改或删除后恢复焦点。 */
  const grid = useRef<HTMLDivElement>(null);
  /** 键盘移动时等新月份渲染后聚焦下一日期。 */
  const pendingFocus = useRef<string | null>(null);
  /** 当前月第一天及其所在周的周一。 */
  const first = inlineDateCalendarDate(`${month}-01`)!;
  /** 星期一作为此视图的起始列。 */
  const leading = (first.getUTCDay() + 6) % 7;
  /** 当月最后一天决定需要展示的周数。 */
  const nextMonth = new Date(first);
  nextMonth.setUTCMonth(first.getUTCMonth() + 1);
  /** 完整周末尾允许显示跨月日期。 */
  const dayCount = Math.ceil((leading + daysAfter(nextMonth, -1).getUTCDate()) / 7) * 7;
  /** 按日期分组，仅在对应日期格显示其记录。 */
  const byDate = new Map<string, CalendarEntry[]>();
  for (const entry of entries) {
    /** 同一天允许保存多条记录。 */
    const day = byDate.get(entry.date);
    if (day) day.push(entry);
    else byDate.set(entry.date, [entry]);
  }
  for (const day of byDate.values()) day.sort(entryOrder);

  /** 返回日期对应的按钮，可能因日期切换而尚未渲染。 */
  function dayButton(key: string) {
    return grid.current?.querySelector<HTMLButtonElement>(`[data-calendar-date="${key}"]`);
  }

  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    grid.current
      ?.querySelector<HTMLButtonElement>(`[data-calendar-date="${pendingFocus.current}"]`)
      ?.focus({ preventScroll: true });
    pendingFocus.current = null;
  }, [focusDate, month]);

  /** 将网格切换到目标日期，必要时将键盘焦点一并移动。 */
  function reveal(date: string, focus = false) {
    if (focus) {
      /** 当前日期可能已经显示，无须等待新的渲染。 */
      const visible = date.slice(0, 7) === month ? dayButton(date) : null;
      if (visible) visible.focus({ preventScroll: true });
      else pendingFocus.current = date;
    }
    setFocusDate(date);
    setMonth(date.slice(0, 7));
  }

  /** 工具栏翻月时仍将焦点留在翻页按钮。 */
  function stepMonth(offset: number) {
    /** 复制月初防止 JS 对月末日期进行跨月修正。 */
    const target = new Date(first);
    target.setUTCMonth(target.getUTCMonth() + offset);
    if (target.getUTCFullYear() >= 1 && target.getUTCFullYear() <= 9999) reveal(utcKey(target));
  }

  /** 支持方向键、周首周尾和 Page Up / Page Down。 */
  function move(event: KeyboardEvent<HTMLButtonElement>, date: Date) {
    /** 不处理浏览器、系统及编辑器的组合快捷键。 */
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    /** 当前日期距周一的天数。 */
    const weekday = (date.getUTCDay() + 6) % 7;
    /** 基于日期的移动量。 */
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
      Home: -weekday,
      End: 6 - weekday,
    };
    /** 翻月时尽量保留原来的日号。 */
    const target = daysAfter(date, steps[event.key] ?? 0);
    if (event.key === 'PageUp' || event.key === 'PageDown') {
      target.setUTCDate(1);
      target.setUTCMonth(target.getUTCMonth() + (event.key === 'PageUp' ? -1 : 1));
      /** 长月份到短月份时收敛在目标月最后一天。 */
      const end = new Date(target);
      end.setUTCMonth(end.getUTCMonth() + 1, 0);
      target.setUTCDate(Math.min(date.getUTCDate(), end.getUTCDate()));
    } else if (!(event.key in steps)) return;
    event.preventDefault();
    event.stopPropagation();
    if (target.getUTCFullYear() >= 1 && target.getUTCFullYear() <= 9999) reveal(utcKey(target), true);
  }

  /** 新记录只分配一次标识，取消时没有文档写入。 */
  function add(anchor: HTMLButtonElement, date: string) {
    if (!editor.isEditable) return;
    setFocusDate(date);
    setPanel({
      anchor,
      date,
      draft: { id: newId(), kind: 'event', date, title: '', note: '', start: null, end: null },
    });
  }

  /** 打开某天的完整清单，空日期直接进入新增表单。 */
  function openDay(anchor: HTMLButtonElement, date: string) {
    if (editor.isEditable && !byDate.get(date)?.length) add(anchor, date);
    else {
      setFocusDate(date);
      setPanel({ anchor, date });
    }
  }

  /** 关闭时恢复焦点，点击其他区域导致的关闭尊重新点击位置。 */
  function close(returnFocus = false) {
    if (returnFocus && panel) {
      if (panel.anchor.isConnected) panel.anchor.focus({ preventScroll: true });
      else dayButton(panel.date)?.focus({ preventScroll: true });
    }
    setPanel(null);
  }

  /** 从最新节点提交整组记录，使历史、撤销和保存沿用普通文档事务。 */
  function write(entry: CalendarEntry | null): boolean {
    /** 异步重载、权限变化或块删除后禁止写入旧位置。 */
    const pos = !editor.isDestroyed && editor.isEditable ? getPos() : undefined;
    if (!panel || pos === undefined) return false;
    /** 读取实时节点，而不是用浮层打开时的记录覆盖当前文档。 */
    const current = editor.state.doc.nodeAt(pos);
    if (current?.type.name !== 'documentCalendar') return false;
    /** 遇到外部损坏的数据时保留原值。 */
    const latest = readCalendarEntries(current.attrs.entries);
    if (!latest) return false;
    /** 防止正在编辑的同一条记录被替换后又被旧草稿覆盖。 */
    const original = panel.original;
    if (original && !latest.some((item) => JSON.stringify(item) === JSON.stringify(original))) return false;
    /** 记录修改或删除以前的标识。 */
    const id = original?.id ?? entry?.id;
    /** 保留其余记录的最新内容。 */
    const remaining = latest.filter((item) => item.id !== id);
    if (entry) remaining.push(entry);
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, entries: remaining }),
    );
    // 保存后记录可能移出当前预览范围，将焦点移回稳定的日期按钮。
    reveal(entry?.date ?? panel.date, true);
    setPanel(null);
    return true;
  }

  /** 浮层标题使用当前操作，屏幕阅读器可辨认上下文。 */
  const panelLabel = panel?.draft
    ? t(
        editor.isEditable
          ? panel.original
            ? 'documentCalendar.edit'
            : 'documentCalendar.add'
          : 'documentCalendar.details',
      )
    : panel
      ? fullDate(inlineDateCalendarDate(panel.date)!)
      : '';
  return (
    <NodeViewWrapper className="document-calendar" contentEditable={false}>
      <div className="document-calendar-heading">
        <strong>
          <CalendarDays size={17} />
          {t('documentCalendar.titleBlock')}
        </strong>
        <button
          type="button"
          className="button small primary document-calendar-edit-only"
          onClick={(event) => add(event.currentTarget, focusDate)}
        >
          <Plus size={15} />
          {t('documentCalendar.add')}
        </button>
      </div>
      <div className="document-calendar-nav">
        <strong aria-live="polite">
          {first.toLocaleDateString(dateLocale(), { year: 'numeric', month: 'long', timeZone: 'UTC' })}
        </strong>
        <button
          type="button"
          className="icon-button"
          aria-label={t('documentCalendar.previous')}
          disabled={month === '0001-01'}
          onClick={() => stepMonth(-1)}
        >
          <ChevronLeft size={16} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={t('documentCalendar.next')}
          disabled={month === '9999-12'}
          onClick={() => stepMonth(1)}
        >
          <ChevronRight size={16} />
        </button>
        <button type="button" className="button small" onClick={() => reveal(today)}>
          {t('daily.today')}
        </button>
      </div>
      <div
        className="document-calendar-grid"
        ref={grid}
        role="group"
        aria-label={t('documentCalendar.titleBlock')}
      >
        {Array.from({ length: 7 }, (_, index) => (
          <span key={index} className="document-calendar-weekday" aria-hidden="true">
            {daysAfter(first, index - leading).toLocaleDateString(dateLocale(), {
              weekday: 'short',
              timeZone: 'UTC',
            })}
          </span>
        ))}
        {Array.from({ length: dayCount }, (_, index) => {
          /** 日期格可能显示相邻月的首尾日期。 */
          const day = daysAfter(first, index - leading);
          if (day.getUTCFullYear() < 1 || day.getUTCFullYear() > 9999)
            return <div key={index} className="document-calendar-cell" />;
          /** 日历索引和键盘焦点统一使用 ISO 日期。 */
          const key = utcKey(day);
          /** 日期格只放前两条，完整内容可从日期数字或溢出按钮进入。 */
          const records = byDate.get(key) ?? [];
          return (
            <div
              key={key}
              className="document-calendar-cell"
              data-outside={key.slice(0, 7) !== month}
              data-selected={(panel?.date ?? focusDate) === key}
            >
              <div className="document-calendar-cell-head">
                <button
                  type="button"
                  className="document-calendar-day"
                  tabIndex={focusDate === key ? 0 : -1}
                  data-calendar-date={key}
                  aria-current={key === today ? 'date' : undefined}
                  aria-label={
                    records.length
                      ? tp('documentCalendar.dayCount', records.length, { date: fullDate(day) })
                      : fullDate(day)
                  }
                  aria-haspopup="dialog"
                  onKeyDown={(event) => move(event, day)}
                  onClick={(event) => openDay(event.currentTarget, key)}
                >
                  <span>{day.getUTCDate()}</span>
                  {records.length > 0 && (
                    <small className="document-calendar-count" aria-hidden="true">
                      {records.length}
                    </small>
                  )}
                </button>
                <button
                  type="button"
                  className="icon-button document-calendar-add-day document-calendar-edit-only"
                  aria-label={t('documentCalendar.addOn', { date: fullDate(day) })}
                  tabIndex={focusDate === key ? 0 : -1}
                  onClick={(event) => add(event.currentTarget, key)}
                >
                  <Plus size={13} />
                </button>
              </div>
              <div className="document-calendar-preview">
                {records.slice(0, 2).map((entry) => (
                  <button
                    type="button"
                    key={entry.id}
                    className="document-calendar-entry"
                    data-kind={entry.kind}
                    aria-haspopup="dialog"
                    title={entry.title}
                    tabIndex={focusDate === key ? 0 : -1}
                    onClick={(event) => {
                      setFocusDate(key);
                      setPanel({ anchor: event.currentTarget, date: key, draft: entry, original: entry });
                    }}
                  >
                    {entry.start && <span className="document-calendar-entry-time">{entry.start}</span>}
                    <span className="document-calendar-entry-title">{entry.title}</span>
                  </button>
                ))}
                {records.length > 2 && (
                  <button
                    type="button"
                    className="document-calendar-more"
                    tabIndex={focusDate === key ? 0 : -1}
                    aria-haspopup="dialog"
                    onClick={(event) => openDay(event.currentTarget, key)}
                  >
                    {t('common.showMore', { count: records.length - 2 })}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {panel && (
        <Popover
          key={panel.draft?.id ?? panel.date}
          anchor={panel.anchor}
          onClose={() => close()}
          placement="right-start"
          label={panelLabel}
          className="document-calendar-popover"
          fitViewport
        >
          {panel.draft ? (
            <CalendarEntryEditor
              key={panel.draft.id}
              initial={panel.draft}
              existing={Boolean(panel.original)}
              editable={editor.isEditable}
              close={() => close(true)}
              save={write}
              remove={() => write(null)}
            />
          ) : (
            <>
              <div className="document-calendar-panel-head">
                <strong>{panelLabel}</strong>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t('common.close')}
                  onClick={() => close(true)}
                >
                  <X size={16} />
                </button>
              </div>
              <div className="document-calendar-day-list">
                {(byDate.get(panel.date) ?? []).map((entry) => (
                  <button
                    type="button"
                    key={entry.id}
                    className="document-calendar-list-entry"
                    onClick={() => {
                      setPanel({ ...panel, draft: entry, original: entry });
                    }}
                  >
                    <span>
                      {entry.start ??
                        t(entry.kind === 'event' ? 'documentCalendar.allDay' : 'documentCalendar.note')}
                    </span>
                    <strong>{entry.title}</strong>
                  </button>
                ))}
                {!byDate.get(panel.date)?.length && (
                  <div className="document-calendar-empty">{t('documentCalendar.empty')}</div>
                )}
              </div>
              {editor.isEditable && (
                <div className="document-calendar-panel-foot">
                  <button
                    type="button"
                    className="button small primary"
                    onClick={() => {
                      add(panel.anchor, panel.date);
                    }}
                  >
                    <Plus size={15} />
                    {t('documentCalendar.add')}
                  </button>
                </div>
              )}
            </>
          )}
        </Popover>
      )}
    </NodeViewWrapper>
  );
}

/** 原子块保留真实记录，可在编辑器间复制和粘贴。 */
export const DocumentCalendar = Node.create({
  name: 'documentCalendar',
  group: 'block',
  atom: true,
  isolating: true,
  draggable: true,
  addAttributes() {
    return {
      entries: {
        default: [],
        parseHTML: (element) =>
          parseDocumentCalendar(element.getAttribute('data-morrow-calendar') ?? '') ?? [],
        renderHTML: (attrs) => ({ 'data-morrow-calendar': calendarPayload(attrs.entries) }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-morrow-calendar]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', HTMLAttributes, t('documentCalendar.titleBlock')];
  },
  addNodeView() {
    return ReactNodeViewRenderer(CalendarView, {
      // 图标和日期数字也是按钮的一部分，点击时不应触发编辑器的原子块选择。
      stopEvent: ({ event }) => event.target instanceof Element && Boolean(event.target.closest('button')),
    });
  },
});
