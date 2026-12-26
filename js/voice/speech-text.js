// Turns streamed markdown into sentences worth saying out loud.
export function stripCitations(text) {
  return text
    .replace(/\s?【[^】]*】/g, '')
    .replace(/\s?\[\[\d+\]\]\([^)\s]*\)/g, '')
    .replace(/<citation\b[^>]*\/?>(?:<\/citation>)?/g, '');
}

export function toSpeech(markdown) {
  return stripCitations(markdown)
    .replace(/^\W*Sources?:.*$/gim, '')
    .replace(/[\u2010\u2011]/g, '-')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+•])\s+/gm, '')
    .replace(/(\*\*|__|~~)(.*?)\1/g, '$2')
    .replace(/(^|\W)[*_](\S(?:.*?\S)?)[*_](?=\W|$)/g, '$1$2')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F1E6}-\u{1F1FF}]/gu, '')
    .replace(/[|*#]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ABBREVIATION = /(?:\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|No|approx|Inc|Ltd|Co|Jan|Feb|Mar|Apr|Aug|Sept?|Oct|Nov|Dec)|\b[A-Z]|(?:^|\n)\s*\d+|\be\.g|\bi\.e|\b[ap]\.m)\.$/;

export class SentenceSplitter {
  constructor(emit) {
    this.emit = emit;
    this.buffer = '';
    this.pending = '';
    this.inCode = false;
    this.first = true;
  }

  push(delta) {
    this.buffer += delta;
    this.drain(false);
  }

  end() {
    this.drain(true);
    if (!this.inCode) this.queue(this.buffer);
    this.buffer = '';
    this.flush();
  }

  drain(final) {
    while (true) {
      const fence = this.buffer.indexOf('```');
      if (this.inCode) {
        if (fence < 0) { if (!final) this.buffer = this.buffer.slice(-2); return; }
        this.buffer = this.buffer.slice(fence + 3);
        this.inCode = false;
        continue;
      }
      const limit = fence < 0 ? this.buffer.length : fence;
      const stop = this.findEnd(limit);
      const clause = this.findClause(stop > 0 ? stop : limit);
      const end = clause > 0 && !(stop > 0 && stop < 90) ? clause : stop;
      if (end > 0) {
        this.queue(this.buffer.slice(0, end));
        this.buffer = this.buffer.slice(end);
        continue;
      }
      if (fence < 0) return;
      this.queue(this.buffer.slice(0, fence));
      this.buffer = this.buffer.slice(fence + 3);
      this.inCode = true;
    }
  }

  // A long opening sentence starts at its first comma instead of waiting for the full stop.
  findClause(limit) {
    if (!this.first || this.pending) return -1;
    const match = this.buffer.slice(0, limit).match(/^[^\n[\]()`*【]{30,}?[,;:](?=\s)/);
    return match ? match[0].length : -1;
  }

  findEnd(limit) {
    const pattern = /[.!?…]["'”’)\]*_]*(?:\s?\[\[\d+\]\]\([^)\s]*\))*(?=\s)|\n/g;
    let match;
    while ((match = pattern.exec(this.buffer))) {
      const end = match.index + match[0].length;
      if (end > limit) return -1;
      const before = this.buffer.slice(0, match.index + 1);
      if (match[0] !== '\n' && ABBREVIATION.test(before)) continue;
      return end;
    }
    return -1;
  }

  queue(raw) {
    const text = toSpeech(raw);
    if (!/[\p{L}\p{N}]/u.test(text)) return;
    this.pending += (this.pending ? ' ' : '') + (/[.!?…:,;]["'”’)]*$/.test(text) ? text : `${text}.`);
    // Say the first sentence at once; join short ones after that so speech flows.
    if (this.first || this.pending.length > 60) this.flush();
  }

  flush() {
    if (this.pending) { this.emit(this.pending); this.first = false; }
    this.pending = '';
  }
}
