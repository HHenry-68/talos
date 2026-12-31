// Finds real photos: ESPN for athletes, the Wikipedia article's own, then Wikimedia Commons and Openverse.
// A picture is shown only if its name or description has every word asked for, so a thin search is never
// padded with near misses. No key and no AI. Nothing is ever generated.
import { wiki, findArticles, WIKI, COMMONS } from './wiki.js';

const OPENVERSE = 'https://api.openverse.org/v1/images/';
const ESPN = 'https://site.api.espn.com/apis/search/v2';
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

let last = null; // { subject, rest, next, at }, so "show me more" carries on

export function planPictures(text) {
  const said = text.trim().replace(/[.!?\s]+$/, '').replace(/,? (?:please|for me|talos)$/i, '');
  if (last && Date.now() - last.at < 15 * 60000 && MORE.test(said)) return { subject: last.subject, more: true };
  const match = said.match(OF) ?? said.match(NAMED) ?? (NOT_A_THING.test(said) ? null : said.match(LOOKS));
  const subject = match?.slice(1).find(Boolean)?.replace(/^(?:the|an?|some) /i, '').trim();
  return subject && !VAGUE.test(subject) ? { subject: subject.slice(0, 120) } : null;
}

function plain(html) {
  const { body } = new DOMParser().parseFromString(html ?? '', 'text/html');
  for (const hidden of body.querySelectorAll('[style*="display:none"], [style*="display: none"]')) hidden.remove();
  return body.textContent.replace(/\s+/g, ' ').trim();
}
const safe = (url, ...hosts) => { try { const u = new URL(url); return u.protocol === 'https:' && (!hosts.length || hosts.includes(u.hostname)) ? u.href : ''; } catch { return ''; } };
const THUMBS = ['thumb.wikimedia.org', 'upload.wikimedia.org']; // both are in the CSP
// Words without accents, apostrophes or plurals: "Ja'Marr" is "jamarr", "pandas" is "panda".
export const wordsOf = (text) => (text.normalize('NFD').replace(/[\u0300-\u036f'’.]/g, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
  .map((w) => (w.length > 3 ? w.replace(/(?<!s)s$/, '') : w));
export const names = (text, subject) => { const has = new Set(wordsOf(text)); return wordsOf(subject).every((w) => has.has(w)); };

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
// The same full name, allowing for a slip in the first name: "Jeremiah Love" for "Jeremiyah Love".
export function sameName(a, b) {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  if (x.join(' ') === y.join(' ')) return true;
  return x.length === y.length && x.length > 1 && x.at(-1) === y.at(-1) && x[0][0] === y[0][0] && x[0].length > 3 && distance(x.join(' '), y.join(' ')) <= 2;
}
const nameOf = (file) => file.replace(/^File:/, '').replace(/\.\w{3,4}$/, '').replace(/_/g, ' ');

const DETAILS = { prop: 'imageinfo', iiprop: 'url|mime|size|extmetadata', iiurlwidth: 500, iiextmetadatafilter: 'Artist|LicenseShortName|ImageDescription' };

export function readFiles(data) {
  return (data.query?.pages ?? []).sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((page) => {
    const info = page.imageinfo?.[0] ?? {};
    return {
      file: page.title, name: nameOf(page.title), src: safe(info.thumburl, ...THUMBS), page: safe(info.descriptionurl, 'commons.wikimedia.org'),
      by: plain(info.extmetadata?.Artist?.value).slice(0, 60), license: info.extmetadata?.LicenseShortName?.value ?? '',
      about: plain(info.extmetadata?.ImageDescription?.value).slice(0, 600),
      sharp: info.width * info.height > 1.5e6,
      ok: /^image\/(jpeg|png|webp)$/.test(info.mime) && info.width >= 300 && info.height >= 200 && info.width < info.height * 3,
    };
  }).filter((p) => p.ok && p.src && p.page);
}

// The article about the subject, if its title really is about it.
async function article(subject, signal) {
  const [title] = await findArticles(subject, 1, signal);
  const bare = (title ?? '').replace(/ \(.*\)$/, '');
  if (!title || !(names(title, subject) || sameName(bare, subject))) return null;
  const { query } = await wiki(WIKI, { titles: title, prop: 'pageimages|description', piprop: 'name', pilicense: 'free' }, signal);
  const page = query?.pages?.[0];
  const about = page?.description ?? '';
  return { title, bare, lead: page?.pageimage?.replace(/_/g, ' '), about, person: /\((?:born|died)\b|\(\d{3,4}\s?[–-]\s?\d{3,4}\)/.test(about) };
}
const SPORTY = /\b(player|football|footballer|basketball|baseball|hockey|soccer|athlete|quarterback|golfer|tennis|boxer|racing|driver|wrestler|swimmer|sprinter|runner|gymnast|fighter|martial|skater|skier|coach|olympi\w*|cricketer)\b/i;

// ESPN's own photos of one athlete. Each is labelled with who is in it.
export function readEspn(feed, subject) {
  const of = (type) => (feed.results ?? []).filter((r) => r.type === type).flatMap((r) => r.contents ?? []);
  const player = of('player').find((p) => sameName(p.displayName ?? '', subject));
  if (!player) {
    // No such player: perhaps a misspelling. Photo labels show the right one.
    const label = of('article').flatMap((a) => a.images ?? []).map((i) => (i.name ?? '').replace(/ ?[[(].*$/, '')).find((n) => sameName(n, subject));
    return { name: label ?? null, pictures: [] };
  }
  const name = player.displayName;
  const pictures = new Map();
  for (const story of of('article')) {
    for (const image of story.images ?? []) {
      const label = (image.name ?? '').replace(/ ?\[.*$/, '');
      const src = safe(image.url, 'a.espncdn.com');
      const id = src.match(/\/photo\/\d+\/\d+\/([a-z]*\d+)_/)?.[1]; // the same photo comes in many sizes
      if (id && names(label, name) && !pictures.has(id)) pictures.set(id, { name: image.caption || name, src, page: safe(story.link?.web, 'www.espn.com') || 'https://www.espn.com/', by: 'ESPN', license: '' });
    }
  }
  const head = safe(player.image?.default, 'a.espncdn.com');
  if (head) pictures.set('head', { name: [name, player.subtitle].filter(Boolean).join(', '), src: head, page: safe(player.link?.web, 'www.espn.com') || 'https://www.espn.com/', by: 'ESPN', license: '' });
  return { name, pictures: [...pictures.values()] };
}
async function espn(subject, signal) {
  const search = async (query) => {
    const response = await fetch(`${ESPN}?${new URLSearchParams({ query, limit: 20 })}`, { signal });
    if (!response.ok) throw new Error('espn');
    return readEspn(await response.json(), query);
  };
  const first = await search(subject);
  return first.name && !first.pictures.length ? search(first.name) : first;
}

// Wikipedia and Commons give one file different addresses, so compare the file.
const idOf = (picture) => picture.file ?? picture.src;

export async function fetchPictures({ subject, more }, signal) {
  if (EXPLICIT.test(subject)) return { refused: true };
  let failed = 0;
  const quiet = (promise) => promise.catch((error) => { if (signal?.aborted) throw error; failed++; return null; });
  const commons = async (term, person, offset) => {
    const data = await quiet(wiki(COMMONS, { generator: 'search', gsrsearch: `${person ? `"${term}"` : term} filetype:bitmap`, gsrnamespace: 6, gsrlimit: 30, gsroffset: offset, ...DETAILS }, signal));
    return readFiles(data ?? {}).filter((p) => names(`${p.name} ${p.about}`, term));
  };
  const show = (all, state) => {
    const pictures = all.slice(0, WANTED);
    last = pictures.length ? { ...state, rest: all.slice(WANTED), at: Date.now() } : null;
    return { pictures, name: state.subject };
  };

  if (more && last) {
    const { person, next, seen } = last;
    let all = last.rest;
    let after = next;
    if (all.length < WANTED) {
      const extra = (await commons(last.subject, person, next)).filter((p) => !seen.has(idOf(p)));
      for (const p of extra) seen.add(idOf(p));
      all = [...all, ...extra];
      after += 30;
    }
    if (!all.length && failed) throw new Error('pictures');
    return { ...show(all, { subject: last.subject, person, next: after, seen }), more };
  }

  const words = wordsOf(subject);
  const [about, sport] = await Promise.all([quiet(article(subject, signal)), words.length > 1 && words.length < 5 ? quiet(espn(subject, signal)) : null]);
  // A namesake who isn't an athlete, such as an actor, keeps ESPN's player out.
  const athlete = sport?.pictures.length && (!about?.about || SPORTY.test(about.about)) ? sport : null;
  const person = Boolean(athlete || about?.person);
  const term = athlete?.name ?? about?.bare ?? subject;
  const files = new Map();
  const keep = (found) => { for (const p of found) if (!files.has(idOf(p))) files.set(idOf(p), p); };
  keep(athlete?.pictures.slice(0, 4) ?? []);
  if (about) {
    const inside = readFiles(await quiet(wiki(WIKI, { titles: about.title, generator: 'images', gimlimit: 50, ...DETAILS }, signal)) ?? {});
    // The article's main picture first, sharp photos before small old scans. An article about a person has
    // pictures of others too, so those must name the person in full.
    const rank = ({ name, file, about: text, sharp }) => (file === `File:${about.lead}` ? 0
      : (person ? names(`${name} ${text}`, term) : wordsOf(term).some((w) => wordsOf(name).includes(w))) ? (sharp ? 1 : 2) : 3);
    keep(inside.filter((p) => rank(p) < 3).sort((a, b) => rank(a) - rank(b)));
  }
  keep(athlete?.pictures ?? []);
  let next = 0;
  if (files.size < WANTED) { keep(await commons(term, person, 0)); next = 30; }
  // Openverse leaves out adult pictures by default. It allows few searches a day, so it comes last.
  if (files.size < 2) {
    const extra = await quiet(fetch(`${OPENVERSE}?${new URLSearchParams({ q: term, page_size: 20 })}`, { signal }).then((r) => { if (!r.ok) throw new Error('openverse'); return r.json(); }));
    keep((extra?.results ?? []).filter((p) => !p.mature && names([p.title, ...(p.tags ?? []).map((t) => t.name)].join(' '), term))
      .map((p) => ({ name: p.title ?? term, src: safe(p.thumbnail, 'api.openverse.org'), page: safe(p.foreign_landing_url), by: (p.creator ?? '').slice(0, 60), license: `CC ${p.license ?? ''}`.toUpperCase() }))
      .filter((p) => p.src && p.page));
  }
  if (!files.size && failed) throw new Error('pictures');
  return show([...files.values()], { subject: person ? term : subject, person, next, seen: new Set(files.keys()) });
}

export function describePictures({ refused, pictures = [], name, more }, asked) {
  if (refused) return "I'll sit that one out. Ask me for something else.";
  if (!pictures.length) return more ? `That's all I could find for ${asked}.` : `I couldn't find a picture that I'm sure is ${asked}, so I won't show you a wrong one. Check the spelling, or try a fuller name.`;
  return pictures.length === 1 ? `Here's a picture of ${name}.` : `Here are some${more ? ' more' : ''} pictures of ${name}.`;
}
