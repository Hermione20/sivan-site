import { fromHtml as htmlToHast } from "hast-util-from-html";
import { CONTINUE, SKIP, visit } from "unist-util-visit";
import { select } from "hast-util-select";
import { toHtml } from "hast-util-to-html";
//#region src/user-components/tabs-processor.ts
const TabItemTagname = "starlight-tab-item";
const focusableElementSelectors = [
  "input:not([disabled]):not([type=hidden])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "button:not([disabled])",
  "a[href]",
  "area[href]",
  "summary",
  "iframe",
  "object",
  "embed",
  "audio[controls]",
  "video[controls]",
  "[contenteditable]",
  "[tabindex]:not([disabled])",
]
  .map(selector => `${selector}:not([hidden]):not([tabindex="-1"])`)
  .join(",");
/**
 * Process tab panel items to extract data for the tab links and format
 * each tab panel correctly.
 * @param html Inner HTML passed to the `<Tabs>` component.
 * @param index The index of the `<Tabs>` component on the page.
 */
const processPanels = (html, index) => {
  const tree = htmlToHast(html, { fragment: true });
  const panels = [];
  let isFirst = true;
  let count = 0;
  const getIDs = () => {
    const id = count++;
    return {
      panelId: `tab-panel-${index}-${id}`,
      tabId: `tab-${index}-${id}`,
    };
  };
  visit(tree, "element", node => {
    if (node.tagName !== "starlight-tab-item" || !node.properties) return CONTINUE;
    const { dataLabel, dataIcon } = node.properties;
    const ids = getIDs();
    const panel = {
      ...ids,
      label: String(dataLabel),
    };
    if (dataIcon) panel.icon = String(dataIcon);
    panels.push(panel);
    delete node.properties.dataLabel;
    delete node.properties.dataIcon;
    node.tagName = "div";
    node.properties.id = ids.panelId;
    node.properties["aria-labelledby"] = ids.tabId;
    node.properties.role = "tabpanel";
    const existingClass = node.properties.className;
    node.properties.className = Array.isArray(existingClass)
      ? [...existingClass, "folio-prose-slot"]
      : existingClass
        ? [String(existingClass), "folio-prose-slot"]
        : ["folio-prose-slot"];
    if (!select(focusableElementSelectors, node)) node.properties.tabindex = 0;
    if (isFirst) isFirst = false;
    else node.properties.hidden = true;
    return SKIP;
  });
  return {
    /** Data for each tab panel. */
    panels,
    /** Processed HTML for the tab panels. */
    html: toHtml(tree),
  };
};
//#endregion
export { TabItemTagname, processPanels };
