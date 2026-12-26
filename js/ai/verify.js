// Guards against made-up facts. Decides which questions must be looked up, and spots scores in replies.

const any = (list, flags = 'i') => new RegExp(`\\b(?:${list.trim().split(/\s*,\s*/).join('|')})\\b`, flags);

const LEAGUE = any('nfl, nba, wnba, mlb, nhl, mls, ncaa, college football, premier league');
// Names that can only mean the team.
const CLEAR_TEAM = any(`49ers, niners, bengals, broncos, buccaneers, bucs, colts, packers, seahawks, steelers, texans, jaguars,
  lakers, celtics, knicks, cavaliers, cavs, mavericks, mavs, pistons, clippers, grizzlies, timberwolves, 76ers, sixers, pacers,
  yankees, dodgers, mets, phillies, padres, astros, red sox, white sox, brewers, mariners, diamondbacks, guardians,
  bruins, blackhawks, canucks, oilers, canadiens, sabres, maple leafs, red wings, islanders, golden knights`);
// Names that are also everyday words, so they need something else sporty nearby.
const COMMON_TEAM = any(`bears, bills, browns, cardinals, chargers, chiefs, commanders, cowboys, dolphins, eagles, falcons, giants, jags, jets,
  lions, panthers, patriots, pats, raiders, rams, ravens, saints, titans, vikings,
  bucks, bulls, hawks, heat, hornets, jazz, kings, magic, nets, nuggets, pelicans, raptors, rockets, spurs, suns, thunder, trail blazers, blazers, warriors, wizards,
  angels, athletics, blue jays, braves, cubs, marlins, nationals, orioles, pirates, rangers, rays, reds, rockies, royals, tigers, twins,
  avalanche, blue jackets, blues, capitals, devils, ducks, flames, flyers, hurricanes, kraken, lightning, mammoth, penguins, predators, senators, sharks, stars, wild`);
const SPORT_WORD = any(`super ?bowl, playoffs?, world series, stanley cup, football, basketball, baseball, hockey, soccer, games?, match(?:es)?, teams?`);
const CUE = any(`quarterback, qb, coach, roster, season, scores?, scored, won, win, wins, winning, lose, losing, lost, beat, play, plays, played, playing, draft, injur\\w*, trad(?:e|ed|es), touchdown, standings, record, kick ?off, game, games`);

const RESULT = any(`scores?, scored, won, win, wins, winning, lose, losing, lost, beat, defeat(?:ed)?, results?, final, play(?:s|ed|ing)?, schedule, kick ?off, what time, tonight'?s, last night'?s, latest, recent, next`);
const HOW_DID = /\bhow (did|are|were|have) .+ (do|doing|done|play|look)\b/i;
const GAME_TIME = /\bwhen (is|are|do|does)\b/i;
// "Game" on its own could be a video game, so it takes clearer signs that a real one is meant.
const PLAIN_GAME = any(`scores?, who won, who(?:'s| is) winning, won, beat, kick ?off, tonight'?s, last night'?s, next (?:game|match)`);
const NOT_SPORT = any(`should i, can i, could i, recommend, suggest, video, board, card, chromebook, computer, pc, xbox, playstation, steam, nintendo, switch, mobile, online, app, apps, chess, minecraft, roblox, fortnite`);
const ASIDE = /\b(news|injur\w*|trad(e|ed|es|ing)|rumou?rs?|odds|spread|fantasy|analy[sz]e)\b/i;

const LIVE = /\b(latest|news|headlines?|today|tonight|yesterday|tomorrow|this (week|weekend|month|season|year)|last (night|week|weekend)|current(ly)?|right now|recent(ly)?|breaking|prices?|stocks?|weather|forecast|going to (rain|snow)|standings|rankings?|injur(y|ies|ed)|trad(e|ed|es)|rumou?rs?|odds|spread|release dates?|released?|came out|coming out|search|look up|who won|election|president|ceo|20[2-9]\d)\b/i;
// "Is Joe Burrow playing?"
const PLAYER = /\b(?:is|was|will) (?!(?:my|the|it|this|that|there|your|our|music|a|an|any\w*|some\w*)\b)[\w.'’-]+(?: [\w.'’-]+){0,2} (?:be )?(?:playing|play|starting|start|hurt|injured|out|active|inactive|healthy|suspended|questionable)\b/i;
const LOCAL = /\b(timers?|remind(er|ers)?|tasks?|to-?do|notes?|briefing|remember|quiz|explain (this|the) error)\b/i;
const FOLLOW_UP = /^(and|what about|how about|what of|who|when|where|are you sure|really|is that|is he|is she|are they)\b/i;
const CONCEPT = /\b(history of|rules?|how (do|does|to)|what is an?|explain|why (do|does|is|are))\b/i;
const QUESTION = /\?\s*$|^(who|what|when|where|which|how|is|are|was|were|did|does|do|will|has|have|can|tell|give|show|analy[sz]e|compare|any)\b/i;

// Past championships and seasons: the scoreboard feed is about now, so these need a search.
export function isPast(text, now = new Date()) {
  return /\b(super ?bowl|world series|stanley cup|(nba|cup) finals?|all[- ]time|back in|ever)\b/i.test(text)
    || [...text.matchAll(/\b(19|20)\d\d\b/g)].some(([year]) => Number(year) < now.getFullYear());
}

const namesTeam = (text) => LEAGUE.test(text) || CLEAR_TEAM.test(text) || (COMMON_TEAM.test(text) && (CUE.test(text) || HOW_DID.test(text)));

// 'scores' (game data), 'live' (web search) or 'open' (anything else).
export function route(text, previousKind) {
  if (LOCAL.test(text)) return 'open';
  const team = namesTeam(text);
  if (!CONCEPT.test(text) && !ASIDE.test(text)) {
    const game = team ? RESULT.test(text) || HOW_DID.test(text) || GAME_TIME.test(text)
      : SPORT_WORD.test(text) && PLAIN_GAME.test(text) && !NOT_SPORT.test(text);
    if (game) return isPast(text) ? 'live' : 'scores';
    // Rosters, injuries and form change weekly, so questions about a team are never answered from memory.
    if ((team && QUESTION.test(text)) || PLAYER.test(text)) return 'live';
  }
  if (LIVE.test(text)) return 'live';
  if (previousKind && previousKind !== 'open' && text.length < 80 && (FOLLOW_UP.test(text) || SPORT_WORD.test(text) || CLEAR_TEAM.test(text) || COMMON_TEAM.test(text))) return previousKind;
  return 'open';
}

// Every "27-20" style score, smaller number first so order doesn't matter.
export function scorePairs(text) {
  return [...text.matchAll(/(?<![\d-])(\d{1,3})\s?(?:[-\u2010-\u2015]|to)\s?(\d{1,3})(?![\d-]|:)/g)]
    .map((m) => [Number(m[1]), Number(m[2])].sort((a, b) => a - b).join('-'));
}

const BEAT = any(`beat, beats, beating, defeat\\w*, won, win, wins, winning(?! (?:team|side|play|strategy)), lost, lose, loss, fell, victory, edged, topped, routed`);
const VOTE = /\b(votes?|voted|senate|house|court|ruling|ruled|justices|bill|election|polls?)\b/i;

// Does this text state a game's score? Judged a sentence at a time, whether or not the team is one we know.
export function claimsScore(text) {
  return text.split(/(?<=[.!?])\s+|\n+/).some((sentence) => {
    const team = LEAGUE.test(sentence) || CLEAR_TEAM.test(sentence) || COMMON_TEAM.test(sentence);
    if ((sentence.match(/\bscored \d{1,3}\b/gi)?.length ?? 0) > 1) return true; // "scored 28 and ... scored 17"
    if (team && /\b[A-Z0-9][\w.]+ \d{1,3},? (?:and )?(?:the )?[A-Z0-9][\w. ]+? \d{1,3}\b/.test(sentence)) return true; // "Bengals 28, Colts 17"
    if (!scorePairs(sentence).length) return false;
    return (BEAT.test(sentence) && !VOTE.test(sentence)) || (team && /\b(score|final)\b/i.test(sentence));
  });
}
