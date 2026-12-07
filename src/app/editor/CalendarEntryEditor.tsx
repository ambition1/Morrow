/**
 * 功能：在文档月历的浮层中编辑、查看和删除一条日程或随记。
 * 作者：xuanli
 * 创建时间：2026-12-07 16:09:00
 */
import { Trash2, X } from 'lucide-react';
import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { CALENDAR_NOTE_LIMIT, CALENDAR_TITLE_LIMIT, validCalendarEntry } from '../../core/documentCalendar';
import type { CalendarEntry } from '../../core/documentCalendar';
import { inlineDateValue } from '../../core/inlineDate';
import { t } from '../i18n';

/** 使用独立草稿，只有用户提交后才产生文档事务。 */
export function CalendarEntryEditor({
  initial,
  existing,
  editable,
  close,
  save,
  remove,
}: {
  initial: CalendarEntry;
  existing: boolean;
  editable: boolean;
  close: () => void;
  save: (entry: CalendarEntry) => boolean;
  remove: () => boolean;
}) {
  /** 标题、日期、时间和备注统一保存在表单草稿。 */
  const [draft, setDraft] = useState(initial);
  /** 日历记录的删除需要明确确认。 */
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** 表单错误关联到对应字段。 */
  const [error, setError] = useState<'title' | 'date' | 'time' | 'changed' | null>(null);
  /** 当前表单的可访问错误标识。 */
  const errorId = useId();

  /** 更改输入时移除旧校验提示。 */
  function update(changes: Partial<CalendarEntry>) {
    setDraft((current) => ({ ...current, ...changes }));
    setError(null);
  }

  /** 校验日期及时段，结束时刻只能在开始时刻之后。 */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    /** 按记录种类整理要写入文档的数据。 */
    const entry: CalendarEntry = {
      ...draft,
      title: draft.title.trim(),
      start: draft.kind === 'event' ? draft.start : null,
      end: draft.kind === 'event' ? draft.end : null,
    };
    /** 失败时聚焦要修正的输入。 */
    const form = event.currentTarget;
    if (!entry.title) {
      setError('title');
      form.querySelector<HTMLElement>('[name="calendar-title"]')?.focus();
    } else if (entry.date.length !== 10 || !inlineDateValue(entry.date)) {
      setError('date');
      form.querySelector<HTMLElement>('[name="calendar-date"]')?.focus();
    } else if (!validCalendarEntry(entry)) {
      setError('time');
      form.querySelector<HTMLElement>('[name="calendar-end"]')?.focus();
    } else if (!save(entry)) {
      setError('changed');
    }
  }

  return (
    <form className="document-calendar-form" onSubmit={submit} noValidate>
      <div className="document-calendar-panel-head">
        <strong>
          {t(
            editable
              ? existing
                ? 'documentCalendar.edit'
                : 'documentCalendar.add'
              : 'documentCalendar.details',
          )}
        </strong>
        <button type="button" className="icon-button" aria-label={t('common.close')} onClick={close}>
          <X size={16} />
        </button>
      </div>
      <div className="document-calendar-fields">
        <div className="document-calendar-kinds" role="group" aria-label={t('documentCalendar.kind')}>
          {(['event', 'note'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              className="button small"
              aria-pressed={draft.kind === kind}
              disabled={!editable}
              onClick={() => update({ kind })}
            >
              {t(kind === 'event' ? 'documentCalendar.event' : 'documentCalendar.note')}
            </button>
          ))}
        </div>
        <label className="field">
          <span>{t('documentCalendar.title')}</span>
          <input
            name="calendar-title"
            className="text-input"
            value={draft.title}
            required
            data-autofocus={editable ? '' : undefined}
            readOnly={!editable}
            maxLength={CALENDAR_TITLE_LIMIT}
            aria-invalid={error === 'title' || undefined}
            aria-describedby={error === 'title' ? errorId : undefined}
            onChange={(event) => update({ title: event.target.value })}
          />
        </label>
        <label className="field">
          <span>{t('documentCalendar.date')}</span>
          <input
            name="calendar-date"
            type="date"
            className="text-input"
            min="0001-01-01"
            max="9999-12-31"
            required
            readOnly={!editable}
            value={draft.date}
            aria-invalid={error === 'date' || undefined}
            aria-describedby={error === 'date' ? errorId : undefined}
            onChange={(event) => update({ date: event.target.value })}
          />
        </label>
        {draft.kind === 'event' && (editable || draft.start) && (
          <div className="document-calendar-times">
            <label className="field">
              <span>{t('documentCalendar.start')}</span>
              <input
                type="time"
                className="text-input"
                readOnly={!editable}
                value={draft.start ?? ''}
                aria-invalid={error === 'time' || undefined}
                aria-describedby={error === 'time' ? errorId : undefined}
                onChange={(event) => update({ start: event.target.value || null })}
              />
            </label>
            <label className="field">
              <span>{t('documentCalendar.end')}</span>
              <input
                name="calendar-end"
                type="time"
                className="text-input"
                readOnly={!editable}
                value={draft.end ?? ''}
                aria-invalid={error === 'time' || undefined}
                aria-describedby={error === 'time' ? errorId : undefined}
                onChange={(event) => update({ end: event.target.value || null })}
              />
            </label>
          </div>
        )}
        <label className="field">
          <span>{t('documentCalendar.description')}</span>
          <textarea
            className="text-input"
            rows={2}
            maxLength={CALENDAR_NOTE_LIMIT}
            readOnly={!editable}
            value={draft.note}
            onChange={(event) => update({ note: event.target.value })}
          />
        </label>
        {error && (
          <div id={errorId} className="field-error" role="alert">
            {t(`documentCalendar.error.${error}`)}
          </div>
        )}
      </div>
      {editable && (
        <div className="document-calendar-panel-foot">
          {confirmDelete ? (
            <>
              <span>{t('documentCalendar.confirmDelete')}</span>
              <button type="button" className="button small" onClick={() => setConfirmDelete(false)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="button small danger-solid"
                onClick={() => {
                  if (!remove()) setError('changed');
                }}
              >
                {t('common.delete')}
              </button>
            </>
          ) : (
            <>
              {existing && (
                <button
                  type="button"
                  className="icon-button document-calendar-remove"
                  aria-label={t('common.delete')}
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 size={15} />
                </button>
              )}
              <button type="button" className="button small" onClick={close}>
                {t('common.cancel')}
              </button>
              <button type="submit" className="button small primary">
                {t('common.save')}
              </button>
            </>
          )}
        </div>
      )}
    </form>
  );
}
