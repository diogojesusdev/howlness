import type { RawSnapshot, SnapshotOptions } from './types.js';

/**
 * The page→text snapshot an agent reads instead of the raw DOM.
 *
 * The walker lives in `SNAPSHOT_SOURCE`, a plain JavaScript source string, because
 * it runs *inside the page*: passing a function to `page.evaluate` breaks under the
 * bundler (`__name` helper) and would reference module-scope variables. A string is
 * immune to both, and the browser integration tests exercise it end to end.
 *
 * It assigns every actionable element a `data-hl-ref="eN"` attribute, keyed by a
 * WeakMap so a ref stays glued to the same element while the page mutates. That is
 * what makes `ui_act({ ref })` reliable instead of guesswork.
 */
export const SNAPSHOT_SOURCE = String.raw`(function (options) {
  var SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'head', 'meta', 'link', 'br', 'hr', 'source', 'track', 'audio', 'video', 'object', 'embed', 'map', 'area', 'base', 'title', 'slot']);
  var INLINE_TAGS = new Set(['span', 'strong', 'em', 'b', 'i', 'u', 's', 'small', 'code', 'mark', 'sup', 'sub', 'abbr', 'time', 'kbd', 'a', 'label']);
  var ACTION_ROLES = new Set(['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'combobox', 'listbox', 'slider', 'spinbutton', 'searchbox', 'textbox', 'treeitem', 'summary']);
  var FULL_ONLY_ROLES = new Set(['code', 'blockquote', 'label', 'definition', 'term']);

  var maxNodes = Math.max(20, Math.min(options.maxNodes || 400, 1500));
  var full = options.full === true;

  var store = window;
  if (!store.__howlnessUi) store.__howlnessUi = { counter: 0, refs: new WeakMap() };
  var state = store.__howlnessUi;

  var nodes = [];
  var seenText = new Set();
  var skipped = 0;
  var truncated = false;

  function collapse(text) { return String(text || '').replace(/\s+/g, ' ').trim(); }
  function clip(text, max) { return text.length > max ? text.slice(0, max - 1) + '…' : text; }
  function attr(el, name) { return (el.getAttribute(name) || '').trim(); }

  function isVisible(el) {
    if (!el.isConnected) return false;
    var style = window.getComputedStyle(el);
    if (!style) return true;
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    if (Number(style.opacity) < 0.03) return false;
    if (el.getClientRects().length === 0) return false;
    return true;
  }

  function roleOf(el) {
    var explicit = attr(el, 'role');
    if (explicit) return explicit.split(/\s+/)[0].toLowerCase();
    var tag = el.tagName.toLowerCase();
    if (tag === 'a') return el.hasAttribute('href') ? 'link' : '';
    if (tag === 'button') return 'button';
    if (tag === 'input') {
      var type = (attr(el, 'type') || 'text').toLowerCase();
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'range') return 'slider';
      if (type === 'number') return 'spinbutton';
      if (type === 'search') return 'searchbox';
      if (type === 'hidden') return 'hidden';
      if (type === 'submit' || type === 'button' || type === 'reset' || type === 'image' || type === 'file' || type === 'color' || type === 'date' || type === 'time' || type === 'month' || type === 'week' || type === 'datetime-local') return 'button';
      return 'textbox';
    }
    if (tag === 'select') return el.multiple || Number(attr(el, 'size')) > 1 ? 'listbox' : 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'img') return 'img';
    if (tag === 'canvas') return 'canvas';
    if (tag === 'iframe') return 'iframe';
    if (/^h[1-6]$/.test(tag)) return 'heading';
    if (tag === 'ul' || tag === 'ol') return 'list';
    if (tag === 'li') return 'listitem';
    if (tag === 'table') return 'table';
    if (tag === 'tr') return 'row';
    if (tag === 'td') return 'cell';
    if (tag === 'th') return 'columnheader';
    if (tag === 'dialog') return 'dialog';
    if (tag === 'summary') return 'summary';
    if (tag === 'details') return 'group';
    if (tag === 'pre') return 'code';
    if (tag === 'p') return 'paragraph';
    if (tag === 'blockquote') return 'blockquote';
    if (tag === 'label') return 'label';
    if (tag === 'progress') return 'progressbar';
    if (tag === 'dd') return 'definition';
    if (tag === 'dt') return 'term';
    if (tag === 'nav') return 'navigation';
    if (tag === 'main') return 'main';
    if (tag === 'header') return 'banner';
    if (tag === 'footer') return 'contentinfo';
    if (tag === 'aside') return 'complementary';
    if (tag === 'form') return 'form';
    if (tag === 'section') return attr(el, 'aria-label') || attr(el, 'aria-labelledby') ? 'region' : '';
    var live = attr(el, 'aria-live');
    if (live === 'assertive') return 'alert';
    if (live === 'polite') return 'status';
    return '';
  }

  function textOf(el) {
    return collapse(el.innerText || el.textContent || '');
  }

  function labelFor(el) {
    var id = attr(el, 'id');
    if (id) {
      try {
        var root = el.getRootNode();
        var label = root.querySelector ? root.querySelector('label[for="' + CSS.escape(id) + '"]') : null;
        if (label) return textOf(label);
      } catch (error) {
        // invalid id for a selector: fall through
      }
    }
    var wrapping = el.closest('label');
    if (wrapping) return textOf(wrapping);
    return '';
  }

  function nameOf(el, role) {
    var label = attr(el, 'aria-label');
    if (label) return clip(collapse(label), 120);
    var labelledBy = attr(el, 'aria-labelledby');
    if (labelledBy) {
      var parts = [];
      var ids = labelledBy.split(/\s+/);
      for (var index = 0; index < ids.length; index += 1) {
        var target = el.ownerDocument.getElementById(ids[index]);
        if (target) parts.push(textOf(target));
      }
      var joined = collapse(parts.join(' '));
      if (joined) return clip(joined, 120);
    }
    if (role === 'textbox' || role === 'searchbox' || role === 'combobox' || role === 'checkbox' || role === 'radio' || role === 'switch' || role === 'slider' || role === 'spinbutton') {
      var fromLabel = labelFor(el);
      if (fromLabel) return clip(fromLabel, 120);
      var placeholder = attr(el, 'placeholder');
      if (placeholder) return clip(collapse(placeholder), 120);
    }
    if (el.tagName.toLowerCase() === 'img') {
      var alt = attr(el, 'alt');
      if (alt) return clip(collapse(alt), 120);
    }
    if (role === 'button' || role === 'link' || role === 'heading' || role === 'tab' || role === 'menuitem' || role === 'option' || role === 'summary' || role === 'alert' || role === 'status' || role === 'dialog') {
      var own = textOf(el);
      if (own) return clip(own, 120);
    }
    var title = attr(el, 'title');
    if (title) return clip(collapse(title), 120);
    return '';
  }

  function valueOf(el) {
    var tag = el.tagName.toLowerCase();
    if (tag === 'input') {
      var type = (el.type || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio' || type === 'file' || type === 'password') return undefined;
      var inputValue = collapse(el.value || '');
      return inputValue ? clip(inputValue, 80) : undefined;
    }
    if (tag === 'textarea') {
      var areaValue = collapse(el.value || '');
      return areaValue ? clip(areaValue, 80) : undefined;
    }
    if (tag === 'select') {
      var chosen = [];
      for (var index = 0; index < el.selectedOptions.length; index += 1) {
        var optionText = textOf(el.selectedOptions[index]);
        if (optionText) chosen.push(optionText);
      }
      return chosen.length ? clip(chosen.join(', '), 80) : undefined;
    }
    if (el.isContentEditable) {
      var content = textOf(el);
      return content ? clip(content, 80) : undefined;
    }
    return undefined;
  }

  function interactive(el, role) {
    if (role === 'hidden') return false;
    if (ACTION_ROLES.has(role)) return true;
    var tag = el.tagName.toLowerCase();
    if (tag === 'a' && el.hasAttribute('href')) return true;
    if (tag === 'input' && attr(el, 'type') !== 'hidden') return true;
    if (el.isContentEditable) return true;
    if (el.hasAttribute('onclick')) return true;
    var tabindex = attr(el, 'tabindex');
    if (tabindex !== '' && Number(tabindex) >= 0) return true;
    return false;
  }

  function directText(el) {
    var text = '';
    for (var index = 0; index < el.childNodes.length; index += 1) {
      var child = el.childNodes[index];
      if (child.nodeType === 3) {
        text += child.nodeValue || '';
        continue;
      }
      if (child.nodeType !== 1) continue;
      var tag = child.tagName.toLowerCase();
      if (!INLINE_TAGS.has(tag)) continue;
      if (interactive(child, roleOf(child))) continue;
      text += child.innerText || child.textContent || '';
    }
    return collapse(text);
  }

  function pushNode(el, role) {
    if (nodes.length >= maxNodes) {
      truncated = true;
      return;
    }
    var name = nameOf(el, role);
    var actionable = interactive(el, role);
    var ref = null;
    if (actionable) {
      ref = state.refs.get(el) || null;
      if (!ref) {
        state.counter += 1;
        ref = 'e' + state.counter;
        state.refs.set(el, ref);
      }
      el.setAttribute('data-hl-ref', ref);
    }
    var node = { ref: ref, role: role, name: name };
    if (el.tagName.toLowerCase() === 'a') {
      var href = attr(el, 'href');
      if (href && href.indexOf('javascript') !== 0) node.href = clip(href, 160);
    }
    var value = valueOf(el);
    if (value) node.value = value;
    var placeholder = attr(el, 'placeholder');
    if (placeholder) node.placeholder = clip(collapse(placeholder), 80);
    if ((role === 'checkbox' || role === 'radio' || role === 'switch') && typeof el.checked === 'boolean') node.checked = el.checked;
    var ariaChecked = attr(el, 'aria-checked');
    if (ariaChecked === 'true' || ariaChecked === 'false') node.checked = ariaChecked === 'true';
    var ariaExpanded = attr(el, 'aria-expanded');
    if (ariaExpanded === 'true' || ariaExpanded === 'false') node.expanded = ariaExpanded === 'true';
    var ariaDisabled = attr(el, 'aria-disabled');
    if (el.hasAttribute('disabled') || ariaDisabled === 'true' || el.disabled === true) node.disabled = true;
    if (role === 'heading') {
      var level = /^h([1-6])$/.exec(el.tagName.toLowerCase());
      if (level) node.level = Number(level[1]);
    }
    nodes.push(node);
  }

  function pushText(role, text) {
    if (nodes.length >= maxNodes) {
      truncated = true;
      return;
    }
    var clipped = clip(collapse(text), full ? 400 : 200);
    if (!clipped || seenText.has(clipped)) return;
    seenText.add(clipped);
    nodes.push({ ref: null, role: role, name: clipped });
  }

  function shouldEmitText(role) {
    if (!role) return false;
    if (role === 'heading' || role === 'alert' || role === 'status' || role === 'dialog') return true;
    if (role === 'paragraph' || role === 'listitem' || role === 'cell' || role === 'columnheader') return true;
    if (FULL_ONLY_ROLES.has(role)) return full;
    return false;
  }

  function enter(el, depth, textSuppressed) {
    if (nodes.length >= maxNodes) {
      truncated = true;
      return;
    }
    if (depth > 60) {
      truncated = true;
      return;
    }
    var tag = el.tagName.toLowerCase();
    if (SKIP_TAGS.has(tag)) return;
    if (el.hasAttribute('inert')) return;
    if (tag === 'iframe' || tag === 'canvas') {
      skipped += 1;
      return;
    }
    if (tag === 'svg') return;
    if (!isVisible(el)) return;
    if (attr(el, 'aria-hidden') === 'true') return;

    var role = roleOf(el);
    if (role === 'hidden') return;

    var control = interactive(el, role) || role === 'img' || role === 'heading' || role === 'alert' || role === 'status' || role === 'dialog' || role === 'progressbar';
    if (control) {
      if (role !== 'img' || nameOf(el, role)) pushNode(el, role);
      // A dialog's own text matters, so only controls suppress their children's text.
      var suppress = role === 'dialog' ? textSuppressed : true;
      var children = Array.from(el.children);
      for (var index = 0; index < children.length; index += 1) enter(children[index], depth + 1, suppress);
      var shadow = el.shadowRoot;
      if (shadow) {
        var shadowChildren = Array.from(shadow.children);
        for (var shadowIndex = 0; shadowIndex < shadowChildren.length; shadowIndex += 1) enter(shadowChildren[shadowIndex], depth + 1, suppress);
      }
      return;
    }

    if (!textSuppressed && shouldEmitText(role)) {
      var text = directText(el) || collapse(el.innerText || '');
      if (text) {
        pushText(role, text);
        textSuppressed = true;
      }
    } else if (!textSuppressed && (tag === 'div' || tag === 'section' || tag === 'article' || tag === 'span' || tag === 'figure')) {
      var hasBlockChild = false;
      var ownChildren = Array.from(el.children);
      for (var childIndex = 0; childIndex < ownChildren.length; childIndex += 1) {
        var childTag = ownChildren[childIndex].tagName.toLowerCase();
        var childInteractive = interactive(ownChildren[childIndex], roleOf(ownChildren[childIndex]));
        if (!INLINE_TAGS.has(childTag) && !SKIP_TAGS.has(childTag) && !childInteractive) hasBlockChild = true;
      }
      if (!hasBlockChild) {
        var leafText = directText(el);
        if (leafText) {
          pushText('text', leafText);
          textSuppressed = true;
        }
      }
    }

    var own = Array.from(el.children);
    for (var ownIndex = 0; ownIndex < own.length; ownIndex += 1) enter(own[ownIndex], depth + 1, textSuppressed);
    var ownShadow = el.shadowRoot;
    if (ownShadow) {
      var ownShadowChildren = Array.from(ownShadow.children);
      for (var ownShadowIndex = 0; ownShadowIndex < ownShadowChildren.length; ownShadowIndex += 1) enter(ownShadowChildren[ownShadowIndex], depth + 1, textSuppressed);
    }
  }

  if (document.body) enter(document.body, 0, false);

  return {
    url: location.href,
    title: document.title || '',
    width: window.innerWidth || 0,
    height: window.innerHeight || 0,
    nodes: nodes,
    skipped: skipped,
    truncated: truncated
  };
})`;

/** Build the expression evaluated in the page (`evaluate` accepts a plain string). */
export function snapshotExpression(options: Partial<SnapshotOptions> = {}): string {
  return `(${SNAPSHOT_SOURCE})(${JSON.stringify({ full: options.full === true, maxNodes: options.maxNodes ?? 400 })})`;
}

const ROLE_LABEL: Record<string, string> = {
  heading: 'heading',
  paragraph: 'p',
  text: 'text',
  listitem: 'li',
  cell: 'td',
  columnheader: 'th',
  code: 'code',
  label: 'label',
  definition: 'dd',
  term: 'dt',
  blockquote: 'quote',
  progressbar: 'progress',
};

/** The compact text an agent reads. Kept deterministic so tests can assert on it. */
export function formatSnapshot(raw: RawSnapshot, options: { maxChars?: number } = {}): string {
  const maxChars = Math.max(500, options.maxChars ?? 9000);
  const header = `Page "${raw.title || '(untitled)'}" — ${raw.url} · ${raw.width}×${raw.height}`;
  if (!raw.nodes.length) {
    return `${header}\n(The page shows no visible text or controls. It may still be loading: call ui_snapshot again, or ui_screenshot to look at it.)`;
  }
  const lines: string[] = [header];
  const interactive: string[] = [];
  const content: string[] = [];
  for (const node of raw.nodes) {
    const line = formatNode(node);
    if (!line) continue;
    if (node.ref) interactive.push(`  ${line}`);
    else content.push(`  ${line}`);
  }
  if (interactive.length) lines.push(`Controls (${interactive.length}):`, ...interactive);
  if (content.length) lines.push('Content:', ...content);
  if (raw.skipped) lines.push(`${raw.skipped} iframe(s)/canvas/svg not included.`);
  if (raw.truncated) lines.push('(The snapshot was truncated to stay small. Narrow it by testing one area at a time, or screenshot it.)');
  let text = lines.join('\n');
  if (text.length > maxChars) {
    text = `${text.slice(0, maxChars)}\n[…snapshot cut at ${maxChars} characters. Call ui_snapshot or ui_assert on a specific element.]`;
  }
  return text;
}

function formatNode(node: RawSnapshot['nodes'][number]): string {
  const label = node.role === 'heading' && node.level ? `h${node.level}` : ROLE_LABEL[node.role] ?? node.role;
  const name = node.name ? ` "${node.name}"` : '';
  const parts: string[] = [`${node.ref ? `[${node.ref}] ` : ''}${label}${name}`];
  if (node.value) parts.push(`value="${node.value}"`);
  if (node.placeholder && !node.name) parts.push(`placeholder="${node.placeholder}"`);
  if (node.checked !== undefined) parts.push(node.checked ? 'checked' : 'unchecked');
  if (node.expanded !== undefined) parts.push(node.expanded ? 'expanded' : 'collapsed');
  if (node.disabled) parts.push('disabled');
  if (node.href) parts.push(`→ ${node.href}`);
  return parts.join(' ');
}

/** A one-line summary used in tool results. */
export function summarizePage(raw: Pick<RawSnapshot, 'title' | 'url'>): string {
  return raw.title ? `"${raw.title}" · ${raw.url}` : raw.url;
}
