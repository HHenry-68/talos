import { renderCard } from './cards.js';

// What Talos says: a window for each reply, and the History window with the whole conversation.
// All text from the model is added as text nodes, never as HTML.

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
  constructor(desk) {
    this.desk = desk;
    this.log = document.getElementById('log');
    addEventListener('talos:panel', ({ detail }) => { if (detail === 'history') this.toEnd(); });
  }

  toEnd() { this.log.scrollTop = this.log.scrollHeight; }

  load(messages) {
    for (const message of messages) this.add(message.role, message.content);
  }

  // Adds to the history only.
  add(role, text = '') {
    const node = this.log.appendChild(make('div', `msg ${role}`));
    if (role === 'assistant') this.fill(node, text);
    else node.textContent = text;
    while (this.log.children.length > 60) this.log.firstChild.remove();
    this.toEnd();
    return node;
  }

  // Something Talos says without being asked. Messages with the same id share a window, newest first.
  tell(title, text, { id, alert } = {}) {
    this.add('assistant', text);
    const { body } = this.desk.reply(title, { id, alert });
    const node = make('div', 'msg assistant');
    this.fill(node, text);
    body.prepend(node);
    body.scrollTop = 0;
    while (body.children.length > 30) body.lastChild.remove();
  }

  // Opens a window for a question and fills it as the answer streams in, at most once a frame.
  turn(question) {
    this.add('user', question);
    const past = this.add('assistant');
    const win = this.desk.reply(question);
    const node = win.body.appendChild(make('div', 'msg assistant'));
    const status = win.body.appendChild(make('p', 'waiting', 'Thinking…'));
    let text = '';
    let queued = false;
    let done = false;
    const draw = () => {
      queued = false;
      if (done) return; // a late frame must not wipe the source chips
      renderMarkdown(node, text);
      status.hidden = Boolean(text);
    };
    const end = (sources) => {
      done = true;
      status.remove();
      for (const target of [node, past]) this.fill(target, text, sources);
      this.toEnd();
    };
    const drop = () => { done = true; past.remove(); this.desk.close(win); };
    return {
      note: (label) => { status.textContent = label; },
      card: (card) => {
        win.body.append(renderCard(card));
        this.desk.widen(win);
      },
      push: (delta) => {
        text += delta;
        if (!queued) { queued = true; requestAnimationFrame(draw); }
      },
      reset: () => { text = ''; draw(); },
      finish: end,
      discard: () => { if (text) end(); else drop(); },
      fail: (message) => {
        if (text) end(); else { done = true; past.remove(); node.remove(); status.remove(); }
        win.body.append(make('div', 'msg error', message));
        this.add('error', message);
      },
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

  clear() { this.log.replaceChildren(); this.desk.reset(); }
}
