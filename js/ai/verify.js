// Guards against made-up facts. Decides which questions must be looked up, and checks that they were.

const SPORT = /\b(nfl|nba|wnba|mlb|nhl|mls|ncaa|college football|super ?bowl|playoffs?|world series|stanley cup|football|basketball|baseball|hockey|soccer|premier league|games?|match(es)?|teams?|49ers|bears|bengals|bills|broncos|browns|buccaneers|bucs|cardinals|chargers|chiefs|colts|commanders|cowboys|dolphins|eagles|falcons|giants|jaguars|jags|jets|lions|packers|panthers|patriots|pats|raiders|rams|ravens|saints|seahawks|steelers|texans|titans|vikings)\b/i;
const RESULT = /\b(scores?|scored|won|win|lose|lost|beat|defeat(ed)?|results?|final|play(s|ed|ing)?|schedule|kick ?off|tonight'?s|last night'?s|latest|recent|next)\b/i;
const LIVE = /\b(latest|news|headlines?|today|tonight|yesterday|tomorrow|this (week|weekend|month|season|year)|last (night|week|weekend)|current(ly)?|right now|recent(ly)?|breaking|prices?|stocks?|weather|forecast|standings|rankings?|injur(y|ies|ed)|trad(e|ed|es)|rumou?rs?|odds|spread|release dates?|released?|came out|coming out|search|look up|who won|election|president|ceo|20[2-9]\d)\b/i;
const LOCAL = /\b(timers?|remind(er|ers)?|tasks?|to-?do|notes?|briefing|remember|quiz|explain (this|the) error)\b/i;
const FOLLOW_UP = /^(and|what about|how about|what of|who|when|where|are you sure|really|is that)\b/i;
const HISTORICAL = /\b(history of|rules?|how (do|does|to)|what is an?|explain|why (do|does|is|are))\b/i;

// 'scores' (game data), 'live' (web search) or 'open' (anything else).
export function route(text, previousKind) {
  if (LOCAL.test(text)) return 'open';
  if (SPORT.test(text) && RESULT.test(text) && !HISTORICAL.test(text) && !/\b(news|injur|trad|rumou?r|odds|spread|fantasy|analy[sz]e)/i.test(text)) return 'scores';
  if (LIVE.test(text)) return 'live';
  if (previousKind && previousKind !== 'open' && text.length < 80 && (FOLLOW_UP.test(text) || SPORT.test(text))) return previousKind;
  return 'open';
}

// Every "27-20" style score, smaller number first so order doesn't matter.
export function scorePairs(text) {
  return [...text.matchAll(/(?<![\d-])(\d{1,3})\s?(?:[-\u2010-\u2015]|to)\s?(\d{1,3})(?![\d-]|:)/g)]
    .map((m) => [Number(m[1]), Number(m[2])].sort((a, b) => a - b).join('-'));
}

export const claimsScore = (text) => SPORT.test(text) && /\b(beat|beating|defeat\w*|won|win|wins|lost|loss|victory|score|final|fell|over)\b/i.test(text) && scorePairs(text).length > 0;
