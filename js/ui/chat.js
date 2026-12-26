// The conversation panel. All text from the model is added as text nodes, never as HTML.
import { REGIONS } from './ui-map.js';
import { place } from './stage.js';

const LINKS = /\]\((https?:\/\/[^)\s]+)\)/g;
const SOURCE_LINE = /\n\W*Sources?:[^\n]*\]\(http[^\n]*\s*$/i; // shown as chips instead
const INLINE = /\[\[(\d+)\]\]\((https?:\/\/[^)\s]+)\)|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|`([^`]+)`|\*\*(.+?)\*\*|\*([^*\s][^*]*)\*|(https?:\/\/[^\s<>)]+)/g;

const make = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
function link(url, text, className) {
  const a = make('a', className, text);
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}
const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

function inline(parent, text) {
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    parent.append(text.slice(last, m.index));
    if (m[1]) parent.append(link(m[2], m[1], 'cite'));
    else if (m[3]) parent.append(link(m[4], m[3]));
    else if (m[5]) parent.append(make('code', '', m[5]));
    else if (m[6]) inline(parent.appendChild(make('strong')), m[6]);
    else if (m[7]) inline(parent.appendChild(make('em')), m[7]);
    else parent.append(link(m[8], host(m[8])));
    last = m.index + m[0].length;
  }
  parent.append(text.slice(last));
}

export function renderMarkdown(parent, source) {
  // Hide a citation that is only half streamed, and any XML-style markers.
  const text = source.replace(/<citation\b[^>]*>(<\/citation>)?/g, '').replace(/\s?【[^】]*(】|$)/g, '').replace(/\s?\[\[\d*\]?\]?(\([^)\s]*)?$/, '');
  const root = document.createDocumentFragment();
  text.split(/```/).forEach((part, i) => {
    if (i % 2) {
      root.append(make('pre'));
      root.lastChild.append(make('code', '', part.replace(/^\w*\n/, '').trimEnd()));
      return;
    }
    let list = null;
    let para = null;
    for (const line of part.split('\n')) {
      const item = line.match(/^\s*(?:([-*•])|(\d+)[.)])\s+(.*)/);
      const heading = line.match(/^#{1,6}\s+(.*)/);
      if (item) {
        const tag = item[1] ? 'UL' : 'OL';
        if (list?.tagName !== tag) {
          list = root.appendChild(make(tag));
          if (item[2]) list.start = Number(item[2]);
        }
        inline(list.appendChild(make('li')), item[3]);
        para = null;
      } else if (heading) {
        inline(root.appendChild(make('h4')), heading[1]);
        list = para = null;
      } else if (!line.trim()) {
        para = null;
      } else {
        if (para) para.append(make('br'));
        else para = root.appendChild(make('p'));
        list = null;
        inline(para, line);
      }
    }
  });
  parent.replaceChildren(root);
}

export class Chat {
  constructor() {
    this.panel = document.getElementById('chat');
    this.log = document.getElementById('log');
    this.expandButton = document.getElementById('chat-expand');
    this.expandButton.onclick = () => this.expand(!this.expanded);
    document.getElementById('chat-hide').onclick = () => this.hide();
    for (const type of ['wheel', 'touchmove', 'keydown', 'pointerdown']) {
      this.log.addEventListener(type, () => { this.scrolled = true; }, { passive: true });
    }
  }

  show() { this.panel.hidden = false; }
  hide() { this.expand(false); this.panel.hidden = true; }

  expand(on) {
    this.expanded = on;
    place(this.panel, on ? REGIONS.chatExpanded : REGIONS.chat);
    this.expandButton.textContent = on ? 'Collapse' : 'Expand';
    this.expandButton.setAttribute('aria-expanded', on);
    this.follow();
  }

  // Keep the start of the newest message in view, so a long reply reads from the top,
  // until the user scrolls for themselves.
  follow() {
    if (this.scrolled || !this.anchor) return;
    this.log.scrollTop = this.anchor.offsetTop - this.log.offsetTop;
  }

  load(messages) {
    for (const message of messages) this.add(message.role, message.content);
  }

  add(role, text = '') {
    const node = this.log.appendChild(make('div', `msg ${role}`));
    if (role === 'assistant') this.fill(node, text);
    else node.textContent = text;
    while (this.log.children.length > 60) this.log.firstChild.remove();
    this.anchor = node;
    this.scrolled = false;
    this.follow();
    return node;
  }

  // Creates a reply that re-renders at most once a frame while tokens stream in.
  stream() {
    const node = this.add('assistant');
    let text = '';
    let queued = false;
    let done = false;
    const draw = () => {
      queued = false;
      if (done) return; // a late frame must not wipe the source chips
      renderMarkdown(node, text);
      this.follow();
    };
    return {
      push: (delta) => {
        text += delta;
        if (!queued) { queued = true; requestAnimationFrame(draw); }
      },
      reset: () => { text = ''; draw(); },
      finish: (sources) => { done = true; this.fill(node, text, sources); this.follow(); },
      discard: () => { if (!text) node.remove(); else draw(); },
    };
  }

  fill(node, text, sources = new Map()) {
    renderMarkdown(node, text.replace(SOURCE_LINE, ''));
    // Prefer links the answer actually cites; otherwise fall back to the pages it searched.
    const cited = [...new Set([...text.matchAll(LINKS)].map((m) => m[1]))];
    const urls = (cited.length ? cited : [...sources.keys()]).filter((u) => /^https?:/.test(u)).slice(0, 8);
    if (!urls.length) return;
    const chips = node.appendChild(make('div', 'chips'));
    for (const url of urls) {
      const title = sources.get(url);
      const chip = link(url, host(url));
      chip.title = title && !/^\d+$/.test(title) ? `${title}\n${url}` : url;
      chips.append(chip);
    }
  }

  clear() { this.log.replaceChildren(); this.hide(); }
}
