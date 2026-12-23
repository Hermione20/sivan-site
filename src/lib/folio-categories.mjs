/** Build Folio categories from the actual URLs, retaining original vault labels. */
export function categoryTree(nav) {
  const roots = [];
  function visit(items, labels = []) {
    for (const item of items) {
      if (item.items) visit(item.items, [...labels, item.label]);
      if (!item.link) continue;
      const parts = item.link.split('/').filter(Boolean);
      const dirs = parts.slice(0, -1);
      // All note URLs share /notes/, including legacy links with a shorter path.
      const names = dirs[0] === 'notes'
        ? ['笔记', ...labels.slice(1 - dirs.length)]
        : labels;
      let nodes = roots;
      for (const [i, path] of dirs.slice(0, 3).entries()) {
        let node = nodes.find(n => n.path === path);
        if (!node) {
          node = { path, name: names[i] ?? path, children: [] };
          nodes.push(node);
        }
        nodes = node.children;
      }
    }
  }
  visit(nav);
  return roots;
}
