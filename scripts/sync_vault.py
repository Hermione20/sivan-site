#!/usr/bin/env python3
"""Read-only Obsidian vault -> Astro Starlight content sync.

Never modifies the source vault. Copies converted Markdown and image assets
into the site directory. Safe to re-run: regenerates src/content/docs and
public/images from the vault every time.
"""
import os
import re
import shutil
import json
import hashlib
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VAULT = Path(os.environ.get("OBSIDIAN_VAULT", r"T:\SoftWare\Ob\Sivan\嵌入式"))
DOCS = ROOT / "src" / "content" / "docs"
IMAGES = ROOT / "public" / "images"
PREFIX = "10.learning/embedded/"

# Personal / scratch files that should not be published by default.
EXCLUDE = {"用浅显的心理学剖析自己.md", "欢迎.md", ".obsidian"}

ROOT_FILE_ALIASES = {
    "F407学习笔记.md": "notes/f407-notes.md",
    "2026-07-17.md": "notes/2026-07-17.md",
}

TITLE_OVERRIDES = {
    "moc": "嵌入式学习 · 总导航",
    "learning-guide": "嵌入式学习 · 完全指南",
    "phase-overview": "阶段总览",
    "week-overview": "本周总览",
    "week-summary": "本周总结",
    "f407-notes": "F407 学习笔记",
    "2026-07-17": "学习记录 · 2026-07-17",
}

PHASE_LABELS = {
    "overview": "总览与指南",
    "phase-1-foundation": "阶段一 · 基础奠基",
    "phase-2-mcu-core": "阶段二 · MCU 核心",
    "phase-3-advanced": "阶段三 · 进阶深入",
    "phase-4-project": "阶段四 · 项目实战",
    "resources": "资源与工具",
    "templates": "模板",
    "notes": "笔记",
}

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"}
HTML_EXTS = {".html", ".htm"}
PAGES = ROOT / "public"
ARTICLES = PAGES / "notes"  # generated output root for standalone HTML articles

# Small floating "back to home" pill appended to standalone HTML articles so
# they behave like the rest of the site. Hidden when printing.
HOME_PILL = (
    '<a class="sivan-home" href="/" aria-label="返回 Sivan 首页">'
    '<span aria-hidden="true">\u2190</span> Sivan</a>'
    '<style>.sivan-home{position:fixed;right:18px;bottom:18px;z-index:60;display:inline-flex;'
    'align-items:center;gap:6px;padding:8px 14px;border-radius:999px;background:rgba(17,24,39,.68);'
    'color:#fff;font:500 13px/1 system-ui,-apple-system,"Segoe UI",sans-serif;text-decoration:none;'
    'letter-spacing:.02em;box-shadow:0 6px 20px rgba(0,0,0,.16);-webkit-backdrop-filter:blur(8px);'
    'backdrop-filter:blur(8px);opacity:.82;transition:opacity .15s ease}.sivan-home:hover{opacity:1}'
    '@media print{.sivan-home{display:none}}</style>'
)


def inject_home_pill(data: bytes) -> bytes:
    s = data.decode("utf-8", "ignore")
    if 'class="sivan-home"' in s:
        return data
    if re.search(r"</body\s*>", s, re.I):
        s = re.sub(r"</body\s*>", lambda m: HOME_PILL + m.group(0), s, count=1, flags=re.I)
    else:
        s = s + HOME_PILL
    return s.encode("utf-8")


def html_visible_chars(data: bytes) -> int:
    """Approximate readable character count (tags/scripts/styles stripped)."""
    s = data.decode("utf-8", "ignore")
    s = re.sub(r"<(script|style|template)\b.*?</\1>", " ", s, flags=re.S | re.I)
    s = re.sub(r"<[^>]+>", " ", s)
    s = s.replace("&nbsp;", " ")
    return len(re.sub(r"\s+", "", s))


def build_nav(entries):
    """Build a Starlight sidebar group from published articles.

    Folder labels keep the original Obsidian folder names (e.g. 嵌入式, Q&A)
    even though the URL slugs stay ASCII-safe; folders come first, then the
    articles living directly at this level.
    """
    tree = {"dirs": {}, "links": []}
    for e in entries:
        node = tree
        for part in [p for p in e["dir"].split("/") if p]:
            node = node["dirs"].setdefault(part, {"dirs": {}, "links": []})
        node["links"].append(e)

    def render(node):
        items = []
        for name in sorted(node["dirs"], key=lambda s: (s.lower(), s)):
            items.append({"label": name, "items": render(node["dirs"][name])})
        for link in sorted(node["links"], key=lambda x: (x.get("order", 1), x["title"])):
            items.append({"label": link["title"], "link": link["href"]})
        return items

    return render(tree)


def norm(s: str) -> str:
    return s.replace("\\", "/").strip().lower()


def strip_empty_leading_fm(text: str) -> str:
    """Obsidian files here sometimes start with an empty `---\n---` block."""
    m = re.match(r"^---[ \t]*\r?\n---[ \t]*\r?\n+", text)
    if m:
        return text[m.end():]
    return text


def parse_fm(text: str):
    """Parse simple YAML frontmatter without external dependencies."""
    if not text.startswith("---"):
        return {}, text
    m = re.match(r"^---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)", text, re.S)
    if not m:
        return {}, text
    body = text[m.end():]
    meta = {}
    last_key = None
    for raw in m.group(1).splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        # Block list items as written by Obsidian's properties editor, e.g.
        #   tags:
        #     - 认知科学
        #     - 学习方法
        if line.startswith("- ") or line == "-":
            if last_key:
                item = line[1:].strip().strip("'\"")
                if item:
                    if not isinstance(meta.get(last_key), list):
                        meta[last_key] = []
                    meta[last_key].append(item)
            continue
        if ":" not in line:
            continue
        k, v = line.split(":", 1)
        k, v = k.strip(), v.strip()
        if not k:
            continue
        if k == "contentPassword":
            if k in meta:
                raise SystemExit("Duplicate contentPassword")
            if v.startswith('"'):
                try:
                    value, end = json.JSONDecoder().raw_decode(v)
                except ValueError:
                    raise SystemExit("Invalid quoted contentPassword") from None
                if v[end:].strip() and not v[end:].strip().startswith("#"):
                    raise SystemExit("Invalid contentPassword suffix")
            elif v.startswith("'"):
                match = re.fullmatch(r"'((?:[^']|'')*)'\s*(?:#.*)?", v)
                if not match:
                    raise SystemExit("Invalid quoted contentPassword")
                value = match[1].replace("''", "'")
            else:
                value = re.split(r"\s+#", v, 1)[0]
                if value.startswith(("#", "|", ">", "[", "{")):
                    raise SystemExit("Quote contentPassword as a single-line string")
            if not value.strip() or value != value.strip() or not value.isprintable():
                raise SystemExit("Invalid contentPassword. Use a nonempty single-line string.")
            meta[k] = value
        elif v.startswith("[") and v.endswith("]"):
            items = [x.strip().strip("'\"") for x in v[1:-1].split(",") if x.strip()]
            meta[k] = items
        elif v == "":
            meta[k] = ""
        else:
            meta[k] = v.strip("'\"")
        last_key = k
    return meta, body


def read_note(full):
    text = strip_empty_leading_fm(full.read_text(encoding="utf-8-sig", errors="replace"))
    meta, body = parse_fm(text)
    password = meta.get("contentPassword")
    if "contentPassword" in meta:
        if not isinstance(password, str) or not password.strip():
            raise SystemExit("Invalid contentPassword. Use a nonempty single-line string.")
    elif re.search(r"(?im)^\s*['\"]?contentpassword['\"]?\s*:", text):
        raise SystemExit("Check contentPassword spelling and frontmatter delimiters.")
    return meta, body


def yaml_quote(s: str) -> str:
    return '"' + str(s).replace("\\", "\\\\").replace('"', '\\"').replace("\n", " ") + '"'


def safe_segment(part: str) -> str:
    stem, ext = os.path.splitext(part)
    if stem.startswith("_"):
        stem = stem[1:]
    if all(ord(c) < 128 for c in stem):
        clean = re.sub(r"[^A-Za-z0-9_\-]", "-", stem)
        return clean + ext
    h = hashlib.md5(part.encode("utf-8")).hexdigest()[:6]
    return "note-" + h + ext


def published_path(rel):
    # Keep existing bookmarks after the first vault reorganization.
    parent, _, rest = rel.partition("/")
    if parent == "学习笔记" and (
        rest.lower().startswith(("嵌入式/", "q&a/")) or rest == "embedded-c.html"
    ):
        return rest
    return rel


def out_rel_for(rel: str) -> str:
    rel = rel.replace("\\", "/")
    rel = published_path(rel)
    if rel in ROOT_FILE_ALIASES:
        return ROOT_FILE_ALIASES[rel]
    if rel.startswith(PREFIX):
        tail = "/".join(safe_segment(p) for p in rel[len(PREFIX):].split("/"))
        return tail if "/" in tail else "overview/" + tail
    return "notes/" + "/".join(safe_segment(p) for p in rel.split("/"))


def slug_for(out_rel: str) -> str:
    return "/" + out_rel[:-3].lower() + "/" if out_rel.endswith(".md") else "/" + out_rel.lower() + "/"


def human_title(out_rel: str, meta: dict, body: str, orig_name: str = "") -> str:
    if meta.get("title"):
        return str(meta["title"])
    stem = Path(out_rel).stem
    orig_stem = Path(orig_name).stem if orig_name else stem
    if orig_stem in TITLE_OVERRIDES or stem in TITLE_OVERRIDES:
        return TITLE_OVERRIDES.get(orig_stem, TITLE_OVERRIDES.get(stem))
    m = re.search(r"^#\s+(.+?)\s*$", body, re.M)
    if m:
        return m.group(1).strip("*# ")
    if stem.startswith("day-"):
        num = stem[4:]
        week = Path(out_rel).parent.name
        return f"{week.replace('week-', '第').replace('-', '')}周 · Day {num}"
    return orig_stem.replace("_", " ").replace("-", " ").title()


def description_from(body: str) -> str:
    clean = re.sub(r"^```[^\n]*\n.*?^```[ \t]*$", "", body, flags=re.M | re.S)
    clean = re.sub(r"^>\s*\[!\w+\].*$", "", clean, flags=re.M)
    clean = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", clean)
    clean = re.sub(r"!\[\[[^\]]+\]\]", "", clean)
    clean = re.sub(r"\[\[([^\]|]+)(?:\|[^\]]+)?\]\]", r"\1", clean)
    clean = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", clean)
    clean = re.sub(r"^[#>\-\s*`|]+", "", clean, flags=re.M)
    clean = re.sub(r"\$\$?[^$]*\$\$?", "", clean)
    clean = re.sub(r"\s+", " ", clean).strip()
    return clean[:110]


def strip_title_heading(body: str, title: str) -> str:
    """Drop a leading H1 that merely repeats the page title.

    Obsidian notes often start with `# Title` equal to the file/frontmatter
    title; Starlight already renders that title as the page H1.
    """
    body = body.lstrip("\r\n")
    m = re.match(r"^#[ \t]+(.+?)[ \t]*(?:\r?\n|$)", body)
    if m and re.sub(r"\s+", "", m.group(1)) == re.sub(r"\s+", "", title):
        return body[m.end():].lstrip("\r\n")
    return body


def main():
    if not VAULT.is_dir():
        raise SystemExit(f"Vault not found: {VAULT}")

    if VAULT.resolve() == ROOT.resolve():
        raise SystemExit("The project root cannot be used as a vault.")

    # 1. Discover source md files, standalone html pages and images.
    src_md = {}
    src_html = {}
    src_img = {}
    for root, dirs, files in os.walk(VAULT):
        # Never treat the site workspace itself, dependency/build folders or
        # hidden folders as vault content. On CI the build command clones the
        # site template into the vault checkout (ROOT == <vault>/site), and its
        # node_modules contain hundreds of readme.md files.
        dirs[:] = [
            d for d in dirs
            if not d.startswith(".")
            and d not in EXCLUDE
            and d not in {"node_modules", "dist"}
            and (Path(root) / d) != ROOT
        ]
        for f in files:
            if f == "未命名.md":
                if not read_note(Path(root) / f)[0].get("contentPassword"):
                    continue
            elif f in EXCLUDE or f.startswith("."):
                continue
            full = Path(root) / f
            rel = full.relative_to(VAULT).as_posix()
            low = rel.lower()
            if f.lower().endswith(".md"):
                src_md[low] = full
            elif Path(f).suffix.lower() in HTML_EXTS:
                src_html[low] = full
            elif Path(f).suffix.lower() in IMAGE_EXTS:
                src_img[Path(f).name.lower()] = full

    # Validate before removing anything from the previous export.
    if not src_md and not src_html:
        raise SystemExit("No publishable notes or HTML files. Existing output preserved.")
    for generated in (DOCS, IMAGES, ARTICLES):
        if generated.resolve() in (VAULT.resolve(), *VAULT.resolve().parents):
            raise SystemExit("Vault must be outside generated directories.")

    # 2. Build output route index for wikilink resolution (keys without .md).
    out_by_src = {}
    for low in src_md:
        key = low[:-3] if low.endswith(".md") else low
        out_by_src[key] = out_rel_for(low)
        if key.startswith(PREFIX):
            out_by_src.setdefault(key[len(PREFIX):], out_by_src[key])
    by_basename = {}
    if len({out_by_src[low[:-3]] for low in src_md}) != len(src_md):
        raise SystemExit("Two notes share a published URL. Rename one of the notes before syncing.")
    for key, out_rel in out_by_src.items():
        base = Path(key).name
        by_basename.setdefault(base, []).append(out_rel)
    route_by_out = {out_rel: slug_for(out_rel) for out_rel in set(out_by_src.values())}

    # 3. Clear generated dirs (never touches vault).
    if DOCS.exists():
        shutil.rmtree(DOCS)
    DOCS.mkdir(parents=True)
    if IMAGES.exists():
        shutil.rmtree(IMAGES)
    IMAGES.mkdir(parents=True)

    # 4. Copy images with ASCII-safe names.
    img_route = {}
    for idx, (name, full) in enumerate(sorted(src_img.items()), 1):
        safe = full.stem.replace(" ", "-")
        safe = re.sub(r"[^\w\-]", "", safe, flags=re.UNICODE)
        dest_name = f"{safe}{full.suffix.lower()}"
        shutil.copy2(full, IMAGES / dest_name)
        img_route[name] = f"/images/{dest_name}"
        img_route[full.name] = f"/images/{dest_name}"

    # 4b. Publish standalone HTML pages as regular articles.
    #     They keep their own styles and scripts (served verbatim) but live in
    #     the same /notes/... route tree as markdown notes, get listed on the
    #     home page and in the sidebar exactly like notes.
    if ARTICLES.exists():
        shutil.rmtree(ARTICLES)
    ARTICLES.mkdir(parents=True)
    md_routes = {
        "/" + out_rel[:-3].lower() + "/"
        for out_rel in set(out_by_src.values())
        if out_rel.endswith(".md")
    }
    html_pages = []
    seen_digest = set()
    used_routes = set()
    for low in sorted(src_html, key=published_path):
        full = src_html[low]
        data = full.read_bytes()
        digest = hashlib.md5(data).hexdigest()
        if digest in seen_digest:
            # Identical duplicate copies in the vault (e.g. the same page saved
            # twice by Obsidian) -> publish only the first one.
            continue
        seen_digest.add(digest)
        rel = full.relative_to(VAULT).as_posix()
        parts = published_path(rel).split("/")
        out_parts = [safe_segment(p) for p in parts[:-1]] + [safe_segment(full.stem)]
        slug = "/".join(out_parts).lower()
        route = f"/notes/{slug}/"
        if route in md_routes or route in used_routes:
            slug = f"{slug}-{digest[:6]}"
            route = f"/notes/{slug}/"
        used_routes.add(route)
        out_dir = PAGES / route.strip("/")
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "index.html").write_bytes(inject_home_pill(data))
        m = re.search(r"<title[^>]*>(.*?)</title>", data.decode("utf-8", "ignore"), re.S | re.I)
        title = re.sub(r"\s+", " ", m.group(1)).strip() if m else ""
        parent = slug.rsplit("/", 1)[0] if "/" in slug else ""
        try:
            date = datetime.fromtimestamp(full.stat().st_mtime).strftime("%Y-%m-%d")
        except OSError:
            date = ""
        html_pages.append({
            "title": title or human_title(full.name, {}, "", full.name),
            "href": route,
            "date": date,
            "words": html_visible_chars(data),
            "directory": "notes/" + parent if parent else "notes",
            "source": rel,
        })

    def resolve_link(target: str, current_out: str) -> str:
        import posixpath
        target = target.replace("\\|", "|").split("|")[0]
        target = target.replace("\\", "/").strip().rstrip("/")
        if target.lower().endswith(".md"):
            target = target[:-3]
        key = norm(target)
        cur_dir = posixpath.dirname(current_out)
        base = posixpath.basename(key)
        candidates = [key]
        if key and not key.startswith("/"):
            candidates.append(norm(posixpath.normpath(posixpath.join(cur_dir, key))))
            if key.startswith(PREFIX):
                candidates.append(key[len(PREFIX):])
            # Obsidian-style short name: search current dir upward.
            d = cur_dir
            while True:
                candidates.append(norm(posixpath.join(d, base)) if d else base)
                if not d or d == ".":
                    break
                d = posixpath.dirname(d)
        for c in candidates:
            if c in out_by_src:
                return route_by_out[out_by_src[c]]
        if base in by_basename and len(by_basename[base]) == 1:
            return route_by_out[by_basename[base][0]]
        return None

    def convert_body(body: str, current_out: str, stats: dict):
        def repl_img(m):
            inner = m.group(1)
            target = inner.split("|")[0].strip()
            low = Path(target).name.lower()
            if low in img_route:
                stats["images"] += 1
                return f"![{Path(target).stem}]({img_route[low]})"
            stats["broken_imgs"].append((current_out, target))
            return f"![{target}](#missing-image-{low})"

        body = re.sub(r"!\[\[([^\]]+)\]\]", repl_img, body)

        # Standard markdown relative image links pointing into the vault.
        def repl_md_img(m):
            alt, target = m.group(1), m.group(2)
            if target.startswith(("http://", "https://", "/", "#")):
                return m.group(0)
            low = Path(target).name.lower()
            if low in img_route:
                stats["images"] += 1
                return f"![{alt}]({img_route[low]})"
            return m.group(0)

        body = re.sub(r"!\[([^\]]*)\]\(([^)]+)\)", repl_md_img, body)

        # Obsidian callouts -> Starlight asides (line state machine).
        mapping = {"note": "note", "info": "note", "tip": "tip", "hint": "tip",
                   "important": "important", "caution": "caution", "warning": "caution",
                   "danger": "danger", "error": "danger", "question": "note",
                   "quote": "note", "summary": "note", "todo": "note", "bug": "danger"}
        converted_lines = []
        in_aside = False
        pending_blank = 0
        for line in body.splitlines():
            cm = re.match(r"^>\s*\[!(\w+)\]\s*(.*)$", line)
            if cm:
                if in_aside:
                    converted_lines.append(":::")
                star = mapping.get(cm.group(1).lower(), "note")
                title = cm.group(2).strip()
                converted_lines.append(f":::{star}" + (f"[{title}]" if title else ""))
                in_aside = True
                pending_blank = 0
                stats["callouts"] += 1
                continue
            if in_aside and line.startswith(">"):
                converted_lines.extend([""] * pending_blank)
                pending_blank = 0
                converted_lines.append(re.sub(r"^>\s?", "", line))
                continue
            if in_aside and line.strip() == "":
                pending_blank += 1
                continue
            if in_aside:
                converted_lines.append(":::")
                in_aside = False
            converted_lines.extend([""] * pending_blank)
            pending_blank = 0
            converted_lines.append(line)
        if in_aside:
            converted_lines.append(":::")
        converted_lines.extend([""] * pending_blank)
        body = "\n".join(converted_lines)

        # Wikilinks -> Starlight routes.
        def repl_link(m):
            parts = m.group(1).replace("\\|", "|").split("|")
            target = parts[0].strip()
            label = parts[1].strip() if len(parts) > 1 else None
            href = resolve_link(target, current_out)
            if not href:
                stats["broken_links"].append((current_out, target))
                label = label or target
                return f"`{label}`"
            stats["links"] += 1
            text = label or Path(target).stem
            return f"[{text}]({href})"

        body = re.sub(r"(?<!!)\[\[([^\]]+)\]\]", repl_link, body)
        return body

    stats = {"files": 0, "words": 0, "links": 0, "images": 0, "callouts": 0,
             "broken_links": [], "broken_imgs": []}
    phases = {}
    nav_md = []

    for low, full in sorted(src_md.items()):
        key = low[:-3] if low.endswith(".md") else low
        out_rel = out_by_src[key]
        meta, body = read_note(full)
        password = meta.get("contentPassword")
        if password:
            title = meta.get("title") or full.stem
            desc = "输入密码后阅读"
            # Keep private link targets out of the broken-link build log.
            body = convert_body(body, out_rel, {**stats, "broken_links": [], "broken_imgs": []})
        else:
            title = human_title(out_rel, meta, body, full.name)
            body = strip_title_heading(body, title)
            desc = description_from(body)
            body = convert_body(body, out_rel, stats)
        rel_orig = full.relative_to(VAULT).as_posix()
        nav_md.append({
            "title": title,
            "href": slug_for(out_rel),
            "dir": rel_orig.rsplit("/", 1)[0] if "/" in rel_orig else "",
            "order": 0 if full.name.startswith("_") else 1,
        })

        tags = meta.get("tags", [])
        if isinstance(tags, str):
            tags = [t.strip() for t in tags.split(",") if t.strip()]
        front = [
            "---",
            f"title: {yaml_quote(title)}",
            f"description: {yaml_quote(desc or title)}",
        ]
        if password:
            front.extend([f"contentPassword: {yaml_quote(password)}", "tableOfContents: false", "printable: false"])
        if tags:
            front.append("tags: [" + ", ".join(yaml_quote(t) for t in tags[:12]) + "]")
        if meta.get("created"):
            front.append(f"pubDate: {yaml_quote(str(meta['created']))}")
        if full.name.startswith("_"):
            front.append("sidebar: { order: 1 }")
        front.append("---")
        content = "\n".join(front) + "\n\n" + body.rstrip() + "\n"

        dest = DOCS / out_rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(content, encoding="utf-8")
        stats["files"] += 1
        stats["words"] += len(body)
        top = out_rel.split("/")[0]
        phases[top] = phases.get(top, 0) + 1

    # Generate sidebar config data for astro.config.mjs
    sidebar_groups = []
    for key, label in PHASE_LABELS.items():
        if (DOCS / key).is_dir() or (key == "notes" and html_pages):
            sidebar_groups.append({"label": label, "directory": key})
    # HTML articles join the same sidebar groups as notes, as plain links.
    for g in sidebar_groups:
        prefix = g["directory"].rstrip("/")
        g["pages"] = [
            {"title": p["title"], "href": p["href"]}
            for p in html_pages
            if p["directory"] == prefix or p["directory"].startswith(prefix + "/")
        ]
    (ROOT / "src" / "data").mkdir(exist_ok=True)
    nav_entries = list(nav_md) + [
        {
            "title": p["title"],
            "href": p["href"],
            "dir": p["source"].rsplit("/", 1)[0] if "/" in p["source"] else "",
            "order": 2,
        }
        for p in html_pages
    ]
    nav = build_nav(nav_entries)
    (ROOT / "src" / "data" / "nav.json").write_text(
        json.dumps(nav, ensure_ascii=False, indent=2), encoding="utf-8")
    (ROOT / "src" / "data" / "sidebar.json").write_text(
        json.dumps(sidebar_groups, ensure_ascii=False, indent=2), encoding="utf-8")
    (ROOT / "src" / "data" / "pages.json").write_text(
        json.dumps(html_pages, ensure_ascii=False, indent=2), encoding="utf-8")
    (ROOT / "src" / "data" / "stats.json").write_text(
        json.dumps({"files": stats["files"], "words": stats["words"],
                    "images": stats["images"], "links": stats["links"],
                    "callouts": stats["callouts"], "phases": phases},
                   ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"Synced {stats['files']} notes (+ {len(html_pages)} standalone HTML articles), "
          f"{stats['words']} chars, {stats['links']} wikilinks, "
          f"{stats['images']} images, {stats['callouts']} callouts")
    print("Phase counts:", phases)
    for p in html_pages:
        print("  ARTICLE", p["href"], "<-", p["source"])
    print("Unresolved links:", len(stats["broken_links"]))
    for x in stats["broken_links"][:8]:
        print("  LINK", x)
    print("Unresolved images:", len(stats["broken_imgs"]))
    for x in stats["broken_imgs"][:8]:
        print("  IMG", x)


if __name__ == "__main__":
    main()
