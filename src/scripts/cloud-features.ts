import { cloud } from './cloud';
type Client = NonNullable<typeof cloud>;

type ArticleRow = {
  slug: string;
  title: string;
  excerpt: string | null;
  tags: string[] | null;
  updated_at: string;
};

type FeedbackRow = {
  id: number;
  article_slug: string;
  author: string | null;
  content: string;
  created_at: string;
};

function friendlyError(error: unknown): string {
  const e = error as { code?: string; status?: number; message?: string };
  if (e?.code === '42501') return '权限不足，云端拒绝了该操作。';
  if (e?.code === '42P01') return '云端数据表尚未就绪，请稍后再试。';
  if (e?.status === 401 || e?.code === 'MISSING_CREDENTIALS') return '云端凭据校验失败，请稍后重试。';
  if (!navigator.onLine || /failed to fetch|networkerror/i.test(e?.message ?? '')) {
    return '网络连接失败，请检查网络后重试。';
  }
  return e?.message ? `云端请求失败：${e.message}` : '云端服务暂时不可用，请稍后重试。';
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function sectionShell(title: string): HTMLElement {
  const section = el('section', 'sivan-cloud');
  section.append(el('h2', 'sivan-cloud-title', title));
  return section;
}

async function loadCloudStatus(cloud: Client, container: HTMLElement): Promise<void> {
  const box = el('p', 'sivan-cloud-status', '正在连接云端文章库…');
  container.append(box);
  const { data, error, count } = await cloud.database
    .from('sivan_articles')
    .select('slug, title, excerpt, tags, updated_at', { count: 'exact' })
    .order('updated_at', { ascending: false })
    .limit(20);

  if (error) {
    box.textContent = friendlyError(error);
    return;
  }
  const rows = (data ?? []) as ArticleRow[];
  box.textContent = `云端文章库已连接 · ${count ?? rows.length} 篇文章`;
  if (!rows.length) return;

  const list = el('ul', 'sivan-cloud-list');
  for (const row of rows) {
    const li = el('li');
    const link = el('a', '', row.title);
    link.href = `/${row.slug.replace(/^\/+/, '')}/`;
    li.append(link);
    if (row.tags?.length) li.append(el('span', 'sivan-cloud-tag', ` · ${row.tags.slice(0, 3).join(' / ')}`));
    list.append(li);
  }
  container.append(list);
}

function feedItem(row: FeedbackRow): HTMLElement {
  const item = el('li', 'sivan-feedback-item');
  const meta = el('div', 'sivan-feedback-meta', row.author || '匿名读者');
  const time = el('span', '', ` · ${new Date(row.created_at).toLocaleString('zh-CN')}`);
  meta.append(time);
  item.append(meta, el('p', '', row.content));
  return item;
}

async function mountFeedback(cloud: Client, container: HTMLElement, slug: string): Promise<void> {
  const wrap = el('div', 'sivan-feedback');
  wrap.append(el('h3', '', '读者勘误与留言'));
  wrap.append(el('p', 'sivan-cloud-hint', '发现事实或答案有误？欢迎留言，内容会保存到云端数据库。'));

  const form = el('form', 'sivan-feedback-form');
  const author = el('input', 'sivan-feedback-input') as HTMLInputElement;
  author.type = 'text';
  author.maxLength = 40;
  author.placeholder = '昵称（可选）';
  const content = el('textarea', 'sivan-feedback-input') as HTMLTextAreaElement;
  content.rows = 3;
  content.maxLength = 2000;
  content.required = true;
  content.placeholder = '写下勘误或想法（2–2000 字）';
  const button = el('button', 'sivan-feedback-submit', '提交到云端') as HTMLButtonElement;
  button.type = 'submit';
  const status = el('p', 'sivan-cloud-status', '');
  form.append(author, content, button, status);

  const list = el('ul', 'sivan-feedback-list');
  wrap.append(form, list);
  container.append(wrap);

  async function refresh(): Promise<void> {
    const { data, error } = await cloud.database
      .from('sivan_feedback')
      .select('id, article_slug, author, content, created_at')
      .eq('article_slug', slug)
      .order('created_at', { ascending: false })
      .limit(30);
    list.replaceChildren();
    if (error) {
      status.textContent = friendlyError(error);
      return;
    }
    const rows = (data ?? []) as FeedbackRow[];
    if (!rows.length) {
      list.append(el('li', 'sivan-cloud-hint', '还没有留言，来写第一条吧。'));
    } else {
      rows.forEach((r) => list.append(feedItem(r)));
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = content.value.trim();
    if (text.length < 2) {
      status.textContent = '内容至少需要 2 个字。';
      return;
    }
    button.disabled = true;
    status.textContent = '正在写入云端…';
    const { error } = await cloud.database
      .from('sivan_feedback')
      .insert({ article_slug: slug, author: author.value.trim() || null, content: text });
    if (error) {
      status.textContent = friendlyError(error);
    } else {
      status.textContent = '已保存到云端，感谢反馈。';
      content.value = '';
      await refresh();
    }
    button.disabled = false;
  });

  await refresh();
}

export function mountCloudFeatures(): void {
  if (!cloud) return;
  document.querySelectorAll('.sivan-cloud').forEach((n) => n.remove());
  const isHome = location.pathname === '/' || location.pathname === '/index.html';
  const is404 = location.pathname.includes('404');
  if (is404) return;

  const host = document.querySelector('.content-panel') ?? document.querySelector('main');
  if (!host) return;

  const section = sectionShell('云端文章库');
  host.append(section);
  void loadCloudStatus(cloud, section);

  if (!isHome) {
    const slug = location.pathname.replace(/^\/+|\/+$/g, '');
    if (slug) void mountFeedback(cloud, section, slug);
  }
}
