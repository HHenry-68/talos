// Finds real, freely licensed photos: the ones in the Wikipedia article, then a Wikimedia Commons search,
// then Openverse. No key and no AI. Nothing is ever generated.
import { wiki, findArticles, WIKI, COMMONS } from './wiki.js';

const OPENVERSE = 'https://api.openverse.org/v1/images/';
const WANTED = 6;

const PIC = '(?:pictures?|photos?|photographs?|images?|pics?)';
const LEAD = "^(?:(?:hey |ok |okay )?talos,? )?(?:(?:please|can you|could you|will you|would you|now|i want to|i'd like to|let me) )*";
const ASK = '(?:show|find|get|give|pull up|bring up|display|see|look up|search for|look for|send)(?: me| us)?';
const SOME = '(?: (?:some|a|an|the|any|a few|a couple of|several|more|another|\\d+|real|good|new|recent))*';
const OF = new RegExp(`${LEAD}(?:${ASK}${SOME} |(?:some |an? )?)${PIC} (?:of|with|showing|from) (.+)$`, 'i');
const NAMED = new RegExp(`${LEAD}${ASK}${SOME} (.+?) ${PIC}$`, 'i');
const LOOKS = new RegExp(`${LEAD}(?:show me )?what (?:(?:do|does|did) (.+?) look like|(.+?) looks? like)$`, 'i');
const MORE = new RegExp(`${LEAD}(?:${ASK} )?(?:some |a few )?(?:more|other|different)(?: ${PIC}| of (?:them|those|that|it))?$`, 'i');
const VAGUE = /^(?:it|this|that|them|those|these|him|her|me|you|my\b.*|mine|more|the (?:weather|score|standings).*)$/i;
const NOT_A_THING = /\b(weather|forecast|scores?|standings|schedule|season|week|day|tomorrow|today|odds|future|market)\b/i;
const EXPLICIT = /\b(nudes?|naked|porn\w*|nsfw|sex\w*|xxx|topless|erotic\w*|hentai|genital\w*)\b/i;

let last = null; // so "show me more" carries on

export function planPictures(text) {
  const said = text.trim().replace(/[.!?\s]+$/, '').replace(/,? (?:please|for me|talos)$/i, '');
  if (last && Date.now() - last.at < 15 * 60000 && MORE.test(said)) return { subject: last.subject, skip: Math.max(1, last.skip) };
  const match = said.match(OF) ?? said.match(NAMED) ?? (NOT_A_THING.test(said) ? null : said.match(LOOKS));
  const subject = match?.slice(1).find(Boolean)?.replace(/^(?:the|an?|some) /i, '').trim();
  return subject && !VAGUE.test(subject) ? { subject: subject.slice(0, 120), skip: 0 } : null;
}

function plain(html) {
  const { body } = new DOMParser().parseFromString(html ?? '', 'text/html');
  for (const hidden of body.querySelectorAll('[style*="display:none"], [style*="display: none"]')) hidden.remove();
  return body.textContent.replace(/\s+/g, ' ').trim();
}
const safe = (url, ...hosts) => { try { const u = new URL(url); return u.protocol === 'https:' && (!hosts.length || hosts.includes(u.hostname)) ? u.href : ''; } catch { return ''; } };
const THUMBS = ['thumb.wikimedia.org', 'upload.wikimedia.org']; // both are in the CSP
const wordsOf = (text) => text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [];
const nameOf = (file) => file.replace(/^File:/, '').replace(/\.\w{3,4}$/, '').replace(/_/g, ' ');

const DETAILS = { prop: 'imageinfo', iiprop: 'url|mime|size|extmetadata', iiurlwidth: 500, iiextmetadatafilter: 'Artist|LicenseShortName' };

export function readFiles(data) {
  return (data.query?.pages ?? []).sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((page) => {
    const info = page.imageinfo?.[0] ?? {};
    return {
      file: page.title, name: nameOf(page.title), src: safe(info.thumburl, ...THUMBS), page: safe(info.descriptionurl, 'commons.wikimedia.org'),
      by: plain(info.extmetadata?.Artist?.value).slice(0, 60), license: info.extmetadata?.LicenseShortName?.value ?? '',
      sharp: info.width * info.height > 1.5e6,
      ok: /^image\/(jpeg|png|webp)$/.test(info.mime) && info.width >= 300 && info.height >= 200 && info.width < info.height * 3,
    };
  }).filter((p) => p.ok && p.src && p.page);
}

// The article about the subject, if its title really is about it.
async function article(subject, signal) {
  const [title] = await findArticles(subject, 1, signal);
  const has = new Set(wordsOf(title ?? '').flatMap((w) => [w, w.replace(/s$/, '')]));
  const words = wordsOf(subject).map((w) => w.replace(/s$/, ''));
  if (!words.some((w) => has.has(w))) return null;
  const { query } = await wiki(WIKI, { titles: title, prop: 'pageimages', piprop: 'name', pilicense: 'free' }, signal);
  return { title, lead: query?.pages?.[0]?.pageimage?.replace(/_/g, ' '), exact: words.every((w) => has.has(w)) };
}

export async function fetchPictures({ subject, skip = 0 }, signal) {
  if (EXPLICIT.test(subject)) return { refused: true };
  let failed = 0;
  const quiet = (promise) => promise.catch((error) => { if (signal?.aborted) throw error; failed++; return null; });
  const about = await quiet(article(subject, signal));
  const term = about?.exact ? about.title.replace(/ \(.*\)$/, '') : subject;
  const files = new Map();
  const keep = (found) => { for (const file of found) if (!files.has(file.file)) files.set(file.file, file); };
  if (about?.exact && !skip) {
    const inside = readFiles(await quiet(wiki(WIKI, { titles: about.title, generator: 'images', gimlimit: 50, ...DETAILS }, signal)) ?? {});
    // The article's main picture first, then those named after the subject, sharp photos before small old scans.
    const rank = ({ name, file, sharp }) => (file === `File:${about.lead}` ? 0 : wordsOf(term).some((w) => name.toLowerCase().includes(w)) ? (sharp ? 1 : 2) : 3);
    keep(inside.filter((p) => rank(p) < 3).sort((a, b) => rank(a) - rank(b)));
  }
  let found = null;
  if (files.size < WANTED) {
    found = await quiet(wiki(COMMONS, { generator: 'search', gsrsearch: `${term} filetype:bitmap`, gsrnamespace: 6, gsrlimit: 20, gsroffset: skip, ...DETAILS }, signal));
    keep(readFiles(found ?? {}));
  }
  const pictures = [...files.values()].slice(0, WANTED);
  // Openverse leaves out adult pictures by default. It allows few searches a day, so it comes last.
  if (pictures.length < 2 && !skip) {
    const extra = await quiet(fetch(`${OPENVERSE}?${new URLSearchParams({ q: subject, page_size: WANTED })}`, { signal }).then((r) => { if (!r.ok) throw new Error('openverse'); return r.json(); }));
    for (const p of extra?.results ?? []) {
      const src = safe(p.thumbnail, 'api.openverse.org');
      const page = safe(p.foreign_landing_url);
      if (src && page && !p.mature && pictures.length < WANTED) pictures.push({ name: p.title ?? subject, src, page, by: (p.creator ?? '').slice(0, 60), license: `CC ${p.license ?? ''}`.toUpperCase() });
    }
  }
  if (!pictures.length && failed) throw new Error('pictures');
  // "More" carries on after the last search result shown, not after the last one fetched.
  const order = (found?.query?.pages ?? []).map((p) => p.title);
  const seen = Math.max(-1, ...pictures.map((p) => order.indexOf(p.file)));
  last = pictures.length ? { subject, skip: skip + seen + 1, at: Date.now() } : null;
  return { pictures };
}

export function describePictures({ refused, pictures = [] }, asked) {
  if (refused) return "I'll sit that one out. Ask me for something else.";
  if (!pictures.length) return `I couldn't find any free-to-use pictures of ${asked}. Try a more specific name.`;
  return pictures.length === 1 ? `Here's a picture I found for ${asked}.` : `Here are some pictures of ${asked}. They're matched by name, so a stray one can slip in.`;
}
