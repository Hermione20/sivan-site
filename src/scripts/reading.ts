const resumeKey = 'sivan:last-section';
const starKey = 'sivan:stars';
const load = (key: string) => {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); }
  catch { return null; }
};
function save(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}

function library(root: HTMLElement, signal: AbortSignal) {
  const input = root.querySelector<HTMLInputElement>('#lookup')!;
  const filter = root.querySelector<HTMLButtonElement>('#favorites')!;
  const status = root.querySelector<HTMLElement>('#match')!;
  const resume = root.querySelector<HTMLElement>('#resume')!;
  const stored = load(starKey);
  const stars = new Set<string>(Array.isArray(stored) ? stored : []);
  const last = load(resumeKey);
  const articles = [...root.querySelectorAll('article')].map(row => {
    const link = row.querySelector<HTMLAnchorElement>('.entry')!;
    const path = link.pathname;
    const star = row.querySelector<HTMLButtonElement>('.star')!;
    const sections = [...row.querySelectorAll('li')];
    const details = row.querySelector('details');
    const text = [link.textContent, row.dataset.tags, row.dataset.group].join(' ').toLowerCase();
    if (last?.path === path) {
      const section = sections.map(li => li.querySelector('a')!).find(a => a.hash === last.hash);
      resume.querySelector('a')!.href = (section ?? link).href;
      resume.querySelector('span')!.textContent = [link.textContent, section?.textContent].filter(Boolean).join(' · ');
      resume.hidden = false;
    }
    star.hidden = false;
    star.addEventListener('click', () => {
      if (stars.has(path)) stars.delete(path);
      else stars.add(path);
      refresh();
      if (!save(starKey, [...stars])) {
        status.hidden = false;
        status.textContent = '浏览器已禁用本地存储，收藏仅在当前页面有效。';
      }
    }, { signal });
    return { row, path, text, star, sections, details };
  });
  function refresh() {
    const q = input.value.toLowerCase().trim();
    const onlyStars = filter.getAttribute('aria-pressed') === 'true';
    let visible = 0;
    for (const { row, path, text, star, sections, details } of articles) {
      const marked = stars.has(path);
      star.setAttribute('aria-pressed', String(marked));
      star.title = marked ? '取消收藏' : '收藏到本机';
      const hit = text.includes(q);
      const matched = sections.filter(li => li.textContent?.toLowerCase().includes(q));
      row.hidden = (onlyStars && !marked) || (!hit && !matched.length);
      if (!row.hidden) visible++;
      sections.forEach(li => li.hidden = !hit && !matched.includes(li));
      if (details && (q || details.dataset.filtered)) {
        if (!details.dataset.filtered) details.dataset.filtered = String(details.open);
        details.open = q ? !hit && !!matched.length : details.dataset.filtered === 'true';
        if (!q) delete details.dataset.filtered;
      }
    }
    root.querySelectorAll('section').forEach(group => {
      const count = group.querySelectorAll('article:not([hidden])').length;
      group.hidden = !count;
      group.querySelector('small')!.textContent = count + ' 篇';
    });
    filter.textContent = onlyStars ? '显示全部' : '只看收藏';
    status.hidden = !q && !onlyStars;
    status.textContent = visible ? '找到 ' + visible + ' 篇' : q
      ? '没有匹配的条目，可点击“搜全文”查找正文。' : '点击文章旁的星标，即可在这里收藏。';
  }
  filter.hidden = false;
  filter.addEventListener('click', () => {
    filter.setAttribute('aria-pressed', String(filter.getAttribute('aria-pressed') !== 'true'));
    refresh();
  }, { signal });
  input.addEventListener('input', refresh, { signal });
  resume.querySelector('button')!.addEventListener('click', () => {
    save(resumeKey, null);
    resume.hidden = true;
  }, { signal });
  refresh();
}

let controller: AbortController | undefined;
function init() {
  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  const root = document.getElementById('library');
  if (root) return library(root, signal);
  const body = document.querySelector('main .sl-markdown-content');
  if (!body || !location.pathname.startsWith('/notes/')) return;
  const path = location.pathname.replace(/\/?$/, '/');
  const headings = [...body.querySelectorAll<HTMLElement>('h2[id],h3[id]')];
  let previous: string | undefined;
  function remember() {
    if (signal.aborted) return;
    let heading;
    for (const h of headings) {
      if (h.getBoundingClientRect().top > 135) break;
      heading = h;
    }
    const hash = heading ? '#' + encodeURI(heading.id) : '';
    if (hash !== previous) save(resumeKey, { path, hash });
    previous = hash;
  }
  let timer: number;
  window.addEventListener('scroll', () => {
    clearTimeout(timer);
    timer = window.setTimeout(remember, 150);
  }, { signal, passive: true });
  window.addEventListener('pagehide', remember, { signal });
  document.addEventListener('astro:before-swap', remember, { signal, capture: true });
  window.setTimeout(remember, 350);
}
document.addEventListener('astro:page-load', init);
window.addEventListener('pageshow', init);
document.addEventListener('astro:before-swap', () => controller?.abort(), { capture: false });
init();
