/** 功能：编辑项目图谱、依赖排期、审查与固定版本的交付记录。作者：xuanli。创建时间：2026-12-15 10:00:00。 */
import { useState, type FormEvent } from 'react';
import { z } from 'zod';
import { strToU8, zipSync, unzipSync } from 'fflate';
import { FolderTree, CalendarRange, PackageCheck } from 'lucide-react';
import { pageMarkdown, safeFileName } from '../../core/portability';
import { fileIdsInDoc } from '../../core/doc';
import { isEffectivelyTrashed } from '../../core/tree';
import { getState, getSession, run, useWorkspace } from '../workspace';
import { newId, saveFile } from '../platform/files';
import { storeFiles } from '../platform/attachments';
import { commitEditors } from '../editor/commits';
import { openPage } from '../router';
import { displayTitle } from '../i18n/labels';
import { t } from '../i18n';
import { toast } from '../ui';
import './project.css';

/** 定稿固定正文和附件标识，后续编辑不改变历史交付。 */
const version = z.object({
  id: z.string(),
  bundle: z.string().optional(),
  source: z.string(),
  title: z.string(),
  body: z.string(),
  files: z.array(z.string()),
  time: z.number(),
});
/** 项目文件的可校验结构。 */
const schema = z.object({
  owner: z.string().default(''),
  deadline: z.string().default(''),
  stage: z.string().default(''),
  handoffs: z
    .array(
      z.object({
        from: z.string(),
        to: z.string(),
        time: z.number(),
        review: z.string(),
        version: z.string(),
      }),
    )
    .default([]),
  topics: z.array(z.string()),
  refs: z.array(z.object({ source: z.string(), topic: z.string() })),
  todos: z.array(z.object({ id: z.string(), name: z.string(), done: z.boolean() })),
  tasks: z.array(
    z.object({ id: z.string(), name: z.string(), start: z.string(), end: z.string(), after: z.string() }),
  ),
  reviews: z.array(
    z.object({
      name: z.string(),
      result: z.string(),
      source: z.string(),
      anchor: z.string().default(''),
      comment: z.string().default(''),
      person: z.string(),
      date: z.string(),
    }),
  ),
  versions: z.array(version),
  deliveries: z.array(z.object({ recipient: z.string(), time: z.number(), versions: z.array(z.string()) })),
});
/** 在保存事件发生时生成命令时间戳。 */
function eventTime() {
  return Date.now();
}
/** 空项目的起点。 */
const blank = { topics: [], refs: [], todos: [], tasks: [], reviews: [], versions: [], deliveries: [] };
/** 统一处理表单并在成功后清空。 */
function submit(fn: (value: (key: string) => string) => boolean) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    if (fn((key) => String(data.get(key) ?? '').trim())) form.reset();
  };
}
/** 返回日期偏移后的 ISO 日期。 */
function shift(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
}
/** 显示当前项目的三种工作视图。 */
export default function ProjectView({ id }: { id: string }) {
  /** 工作区状态与当前页面。 */
  const state = useWorkspace(),
    page = state.pages[id]!;
  /** 当前激活的视图。 */
  const [tab, setTab] = useState(0);
  /** 当前清单中显式选取的历史版本。 */
  const [chosen, setChosen] = useState<Record<string, string>>({});
  /** 校验磁盘内容，避免覆盖不兼容的数据。 */
  const parsed = schema.safeParse(page.extra.morrowProject ?? blank);
  if (!parsed.success) return <p role="alert">{t('project.invalid')}</p>;
  const data = parsed.data;
  /** 从最新页面数据构建并提交更新。 */
  function update(change: (draft: z.infer<typeof schema>) => void) {
    const current = getState().pages[id];
    if (!current || isEffectivelyTrashed(getState().pages, id)) return false;
    const next = schema.safeParse(current.extra.morrowProject ?? blank);
    if (!next.success) return false;
    change(next.data);
    // 前置校验防止 frontmatter 对超过容量的数组静默截断。
    if (Object.values(next.data).some((value) => Array.isArray(value) && value.length > 1000)) {
      toast(t('project.invalid'), { tone: 'error' });
      return false;
    }
    return run({
      type: 'page.setFields',
      id,
      extra: { ...current.extra, morrowProject: next.data },
      now: eventTime(),
    }).ok;
  }
  /** 可引用且可读取的工作区笔记。 */
  const notes = Object.values(state.pages).filter(
    (p) =>
      p.kind === 'page' &&
      !p.encrypted &&
      !isEffectivelyTrashed(state.pages, p.id) &&
      !getSession().unreadable.has(p.id),
  );
  /** 项目中已有引用的笔记。 */
  const sources = notes.filter((p) => data.refs.some((r) => r.source === p.id));
  /** 为当前笔记建立稳定的 Markdown 与附件路径。 */
  function snapshot(source: string) {
    const live = getState();
    const doc = live.docs[source];
    if (!doc || !sources.some((p) => p.id === source)) return null;
    return {
      source,
      title: displayTitle(state.pages[source]!),
      body: pageMarkdown(
        live,
        source,
        (file) =>
          'attachments/' +
          (fileIdsInDoc(doc).indexOf(file) + 1) +
          '-' +
          safeFileName(file.split('/').pop() || file),
      ),
      files: fileIdsInDoc(doc),
    };
  }
  /** 定稿时封存附件字节，磁盘原件后续变化不影响再次交付。 */
  async function freeze(source: string) {
    try {
      commitEditors();
      const v = snapshot(source);
      if (!v) return;
      const entries: Record<string, Uint8Array> = {};
      for (const [index, file] of v.files.entries()) {
        const stored = await getSession().getFile(file);
        if (!stored) throw Error(t('project.missing'));
        entries['attachments/' + (index + 1) + '-' + safeFileName(file.split('/').pop() || file)] =
          new Uint8Array(stored.data);
      }
      const key = newId();
      let bundle: string | undefined;
      if (v.files.length) {
        const binary = zipSync(entries, { level: 0 });
        const result = await getSession().addFiles([
          {
            meta: {
              id: newId(),
              name: key + '.zip',
              type: 'application/zip',
              size: binary.byteLength,
              createdAt: eventTime(),
            },
            data: new Uint8Array(binary).buffer,
          },
        ]);
        if (!result.ok) throw Error(result.error);
        bundle = result.value[0]?.id;
        if (!bundle) throw Error(t('project.missing'));
      }
      update((d) => d.versions.push({ ...v, bundle, id: key, time: eventTime() }));
    } catch (error) {
      toast(String(error), { tone: 'error' });
    }
  }
  /** 根据固定版本导出压缩包，附件缺失时停止交付。 */
  async function pack(ids: string[], recipient: string, record: boolean) {
    try {
      const entries: Record<string, Uint8Array> = {};
      const manifest = [];
      for (const key of ids) {
        const v = data.versions.find((v) => v.id === key);
        if (!v) throw Error(t('project.invalid'));
        const dir = safeFileName(v.title) + '-' + safeFileName(v.id);
        entries[dir + '/index.md'] = strToU8(v.body);
        if (v.bundle) {
          const bundle = await getSession().getFile(v.bundle);
          if (!bundle) throw Error(t('project.missing'));
          for (const [name, bytes] of Object.entries(unzipSync(new Uint8Array(bundle.data)))) {
            if (
              !name.startsWith('attachments/') ||
              name.split('/').length !== 2 ||
              name.endsWith('/..') ||
              name.includes('\\')
            )
              throw Error(t('project.invalid'));
            entries[dir + '/' + name] = bytes;
          }
        } else
          for (const file of v.files) {
            const attachment = await getSession().getFile(file);
            if (!attachment) throw Error(t('project.missing'));
            entries[dir + '/attachments/' + safeFileName(file)] = new Uint8Array(attachment.data);
          }
        manifest.push({ title: v.title, version: v.id, date: new Date(v.time).toISOString() });
      }
      entries['manifest.json'] = strToU8(JSON.stringify({ recipient, files: manifest }, null, 2));
      const archive = zipSync(entries) as Uint8Array<ArrayBuffer>;
      saveFile(safeFileName(displayTitle(page)) + '.zip', archive, 'application/zip');
      if (record) update((d) => d.deliveries.push({ recipient, versions: ids, time: Date.now() }));
    } catch (error) {
      toast(String(error), { tone: 'error' });
    }
  }
  /** 笔记选择器共用的选项。 */
  const options = (subset: typeof notes) =>
    subset.map((p) => (
      <option key={p.id} value={p.id}>
        {displayTitle(p)}
      </option>
    ));
  /** 最新定稿按原笔记去重。 */
  /** 所有工作包共用一条日期轴。 */
  const starts = data.tasks.map((task) => Date.parse(task.start));
  const first = Math.min(...starts),
    last = Math.max(...data.tasks.map((task) => Date.parse(task.end))) + 86400000;
  /** 导入附件到独立资料页，使用现有预览、检索和回收站能力。 */
  async function importFiles(files: File[]) {
    const stored = await storeFiles(files);
    for (const asset of stored) {
      const source = newId();
      if (
        run({
          type: 'page.create',
          id: source,
          parentId: id,
          title: asset.name,
          now: eventTime(),
          doc: {
            type: 'doc',
            content: [
              { type: 'fileAttachment', attrs: { fileId: asset.id, name: asset.name, size: asset.size } },
            ],
          },
        }).ok
      )
        update((d) => d.refs.push({ source, topic: '' }));
    }
  }
  const latest = [...new Map(data.versions.map((v) => [v.source, v])).values()];
  return (
    <div className="page-scroll project-view">
      <input
        className="project-title"
        aria-label={t('project.title')}
        placeholder={t('project.title')}
        defaultValue={page.title}
        key={page.title}
        onBlur={(e) => {
          if (e.target.value !== page.title)
            run({ type: 'page.rename', id, title: e.target.value, now: Date.now() });
        }}
      />
      <nav>
        {[FolderTree, CalendarRange, PackageCheck].map((Icon, i) => (
          <button className="button" key={i} aria-pressed={tab === i} onClick={() => setTab(i)}>
            <Icon size={16} />
            {[t('project.graph'), t('project.schedule'), t('project.delivery')][i]}
          </button>
        ))}
      </nav>
      {tab === 0 && (
        <div className="project-map">
          <aside>
            <details>
              <summary>{t('project.info')}</summary>
              <form
                onSubmit={submit((f) =>
                  update((d) => {
                    d.owner = f('owner');
                    d.deadline = f('deadline');
                  }),
                )}
              >
                <input
                  key={data.owner}
                  name="owner"
                  placeholder={t('project.owner')}
                  defaultValue={data.owner}
                />
                <label>
                  {t('project.end')}
                  <input key={data.deadline} type="date" name="deadline" defaultValue={data.deadline} />
                </label>
                <button>{t('project.save')}</button>
              </form>
            </details>
            <h3>{t('project.task')}</h3>
            {data.tasks.map((task) => (
              <button className="project-worklink" key={task.id} onClick={() => setTab(1)}>
                {task.name}
                <small>
                  {task.start} → {task.end}
                </small>
              </button>
            ))}
            {!data.tasks.length && <button onClick={() => setTab(1)}>＋ {t('project.task')}</button>}
            <h3>{t('project.todos')}</h3>
            {data.todos.map((v) => (
              <label key={v.id}>
                <input
                  type="checkbox"
                  checked={v.done}
                  onChange={() =>
                    update((d) => {
                      const item = d.todos.find((i) => i.id === v.id);
                      if (item) item.done = !item.done;
                    })
                  }
                />
                {v.name}
              </label>
            ))}
            <form
              onSubmit={submit(
                (f) =>
                  !!f('name') && update((d) => d.todos.push({ id: newId(), name: f('name'), done: false })),
              )}
            >
              <input name="name" required placeholder={t('project.todos')} />
              <button>＋</button>
            </form>
            <h3>{t('project.review')}</h3>
            {data.reviews.map((v, i) => (
              <p key={i}>
                {v.name}{' '}
                <select
                  aria-label={t('project.review')}
                  value={v.result}
                  onChange={(e) =>
                    update((d) => {
                      const review = d.reviews[i];
                      if (review) review.result = e.target.value;
                    })
                  }
                >
                  {[
                    ...new Set([
                      v.result,
                      t('project.pending'),
                      t('project.pass'),
                      t('project.revise'),
                      t('project.fail'),
                    ]),
                  ].map((result) => (
                    <option key={result}>{result}</option>
                  ))}
                </select>
                <small>
                  {v.person} {v.date} {v.comment}
                </small>
                {sources.some((p) => p.id === v.source) && (
                  <button onClick={() => openPage(v.source, null, v.anchor || null)}>
                    {t('project.evidence')}
                  </button>
                )}
              </p>
            ))}
            <details>
              <summary>＋ {t('project.review')}</summary>{' '}
              <form
                onSubmit={submit(
                  (f) =>
                    !!f('name') &&
                    update((d) =>
                      d.reviews.push({
                        name: f('name'),
                        result: f('result'),
                        person: f('person'),
                        anchor: f('anchor'),
                        comment: f('comment'),
                        date: f('date'),
                        source: f('source'),
                      }),
                    ),
                )}
              >
                <input name="name" required placeholder={t('project.review')} />
                <input name="anchor" placeholder={t('project.anchor')} />
                <input name="comment" placeholder={t('project.comment')} />
                <input name="person" placeholder={t('project.person')} />
                <input type="date" name="date" aria-label={t('project.date')} />
                <select name="result">
                  {[t('project.pending'), t('project.pass'), t('project.revise'), t('project.fail')].map(
                    (v) => (
                      <option key={v}>{v}</option>
                    ),
                  )}
                </select>
                <select name="source">
                  <option value="">{t('project.evidence')}</option>
                  {options(sources)}
                </select>
                <button>{t('project.save')}</button>
              </form>
            </details>
          </aside>
          <section>
            <h2>
              {displayTitle(page)}
              <small>{[data.stage, data.owner, data.deadline].filter(Boolean).join(' · ')}</small>
            </h2>
            <label className="button">
              {t('project.importFile')}
              <input
                type="file"
                multiple
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  void importFiles(files).catch((err) => toast(String(err), { tone: 'error' }));
                }}
              />
            </label>
            <div className="project-branches">
              {['', ...data.topics].map((topic) => (
                <article key={topic}>
                  <b>{topic || t('project.inbox')}</b>
                  {data.refs
                    .filter((r) => r.topic === topic)
                    .map((r) => (
                      <div key={r.source}>
                        <button
                          disabled={!notes.some((p) => p.id === r.source)}
                          onClick={() => openPage(r.source)}
                        >
                          {notes.find((p) => p.id === r.source)?.title || t('project.reference')}
                        </button>
                        <button
                          aria-label={t('project.remove')}
                          onClick={() =>
                            update((d) => {
                              d.refs = d.refs.filter((i) => i.source !== r.source || i.topic !== topic);
                            })
                          }
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  <form
                    onSubmit={submit(
                      (f) =>
                        !!f('source') &&
                        update((d) => {
                          if (!d.refs.some((r) => r.source === f('source') && r.topic === topic))
                            d.refs.push({ source: f('source'), topic });
                        }),
                    )}
                  >
                    <select required name="source" aria-label={t('project.reference')}>
                      <option value="">{t('project.reference')}</option>
                      {options(notes)}
                    </select>
                    <button>＋</button>
                  </form>
                </article>
              ))}
            </div>
            <form
              onSubmit={submit(
                (f) =>
                  !!f('name') &&
                  update((d) => {
                    if (!d.topics.includes(f('name'))) d.topics.push(f('name'));
                  }),
              )}
            >
              <input required name="name" placeholder={t('project.topic')} />
              <button>＋</button>
            </form>
          </section>
        </div>
      )}
      {tab === 1 && (
        <section>
          <h2>{t('project.schedule')}</h2>
          {data.tasks.map((v) => {
            const prev = data.tasks.find((a) => a.id === v.after);
            const conflict = prev && prev.end >= v.start;
            return (
              <article key={v.id}>
                <b>{v.name}</b> {v.start} → {v.end}
                <div className="project-axis" aria-hidden="true">
                  <i
                    style={{
                      marginInlineStart: ((Date.parse(v.start) - first) / (last - first)) * 100 + '%',
                      width:
                        ((Date.parse(v.end) - Date.parse(v.start) + 86400000) / (last - first)) * 100 + '%',
                      background: conflict ? 'var(--danger)' : 'var(--accent)',
                    }}
                  />
                </div>
                <details>
                  <summary>{t('project.date')}</summary>
                  <form
                    onSubmit={submit((f) => {
                      if (f('end') < f('start')) {
                        toast(t('project.invalid'), { tone: 'error' });
                        return false;
                      }
                      return update((d) => {
                        const task = d.tasks.find((task) => task.id === v.id);
                        if (task) {
                          task.start = f('start');
                          task.end = f('end');
                        }
                      });
                    })}
                  >
                    <label>
                      {t('project.start')}
                      <input name="start" type="date" required defaultValue={v.start} />
                    </label>
                    <label>
                      {t('project.end')}
                      <input name="end" type="date" required defaultValue={v.end} />
                    </label>
                    <button>{t('project.save')}</button>
                  </form>
                </details>
                {prev && (
                  <small>
                    {t('project.after')} · {prev.name}
                  </small>
                )}
                {conflict && (
                  <button
                    onClick={() =>
                      update((d) => {
                        for (const task of d.tasks) {
                          const predecessor = d.tasks.find((a) => a.id === task.after);
                          if (predecessor && task.start <= predecessor.end) {
                            const days =
                              (Date.parse(predecessor.end) - Date.parse(task.start)) / 86400000 + 1;
                            task.start = shift(task.start, days);
                            task.end = shift(task.end, days);
                          }
                        }
                      })
                    }
                  >
                    {t('project.resolve')}
                  </button>
                )}
              </article>
            );
          })}
          <form
            onSubmit={submit((f) => {
              if (!f('name') || f('end') < f('start')) {
                toast(t('project.invalid'), { tone: 'error' });
                return false;
              }
              return update((d) =>
                d.tasks.push({
                  id: newId(),
                  name: f('name'),
                  start: f('start'),
                  end: f('end'),
                  after: f('after'),
                }),
              );
            })}
          >
            <input required name="name" placeholder={t('project.task')} />
            <label>
              {t('project.start')}
              <input required type="date" name="start" />
            </label>
            <label>
              {t('project.end')}
              <input required type="date" name="end" />
            </label>
            <select name="after" aria-label={t('project.after')}>
              <option value="">{t('project.after')}</option>
              {data.tasks.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
            <button>{t('project.save')}</button>
          </form>
          <details>
            <summary>
              {t('project.handoff')} {data.stage}
            </summary>
            <form
              onSubmit={submit(
                (f) =>
                  !!f('stage') &&
                  update((d) => {
                    d.handoffs.push({
                      from: d.stage,
                      to: f('stage'),
                      time: Date.now(),
                      review: f('review'),
                      version: f('version'),
                    });
                    d.stage = f('stage');
                  }),
              )}
            >
              <input required name="stage" placeholder={t('project.stage')} />
              <select name="review" aria-label={t('project.review')}>
                <option value="">{t('project.review')}</option>
                {data.reviews.map((r, i) => (
                  <option key={i} value={r.name + ' · ' + r.result}>
                    {r.name} · {r.result}
                  </option>
                ))}
              </select>
              <select name="version" aria-label={t('project.versions')}>
                <option value="">{t('project.versions')}</option>
                {latest.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title}
                  </option>
                ))}
              </select>
              <button>{t('project.handoff')}</button>
            </form>
            {data.handoffs.map((h, i) => (
              <p key={i}>
                {h.from} → {h.to} {h.review} {data.versions.find((v) => v.id === h.version)?.title}
                {new Date(h.time).toLocaleDateString()}
              </p>
            ))}
          </details>
        </section>
      )}
      {tab === 2 && (
        <section>
          <h2>{t('project.versions')}</h2>
          <form
            onSubmit={submit((f) => {
              void freeze(f('source'));
              return true;
            })}
          >
            <select required name="source">
              <option value="">{t('project.reference')}</option>
              {options(sources)}
            </select>
            <button>{t('project.freeze')}</button>
          </form>
          {latest.map((v) => (
            <article key={v.id}>
              <b>{v.title}</b> v{data.versions.filter((i) => i.source === v.source).length}
              {new Date(v.time).toLocaleString()}
              {snapshot(v.source)?.body !== v.body && t('project.changed')}
            </article>
          ))}
          <h3>{t('project.delivery')}</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              const ids = fields
                .getAll('version')
                .map((key) => chosen[String(key)] ?? latest.find((v) => v.source === key)!.id);
              if (ids.length && String(fields.get('recipient')).trim())
                void pack(ids, String(fields.get('recipient')).trim(), true);
            }}
          >
            {latest.map((v) => (
              <div key={v.source}>
                <label>
                  <input type="checkbox" defaultChecked name="version" value={v.source} />
                  {v.title}
                </label>
                <select
                  aria-label={t('project.versions')}
                  value={chosen[v.source] ?? v.id}
                  onChange={(e) => setChosen({ ...chosen, [v.source]: e.target.value })}
                >
                  {data.versions
                    .filter((i) => i.source === v.source)
                    .map((i, n) => (
                      <option key={i.id} value={i.id}>
                        v{n + 1} · {new Date(i.time).toLocaleDateString()}
                      </option>
                    ))}
                </select>
                {chosen[v.source] && chosen[v.source] !== v.id && (
                  <button type="button" onClick={() => setChosen({ ...chosen, [v.source]: v.id })}>
                    {t('project.useLatest')}
                  </button>
                )}
              </div>
            ))}
            <input name="recipient" required placeholder={t('project.recipient')} />
            <button disabled={!latest.length}>{t('project.pack')}</button>
          </form>
          {data.deliveries.map((v, i) => (
            <article key={i}>
              {v.recipient} {new Date(v.time).toLocaleString()}
              <button onClick={() => void pack(v.versions, v.recipient, false)}>
                {t('project.download')}
              </button>
              {v.versions.map((key) => {
                const file = data.versions.find((f) => f.id === key);
                return (
                  file && (
                    <small key={key}>
                      {file.title}
                      {snapshot(file.source)?.body !== file.body ? t('project.changed') : t('project.freeze')}
                    </small>
                  )
                );
              })}
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
