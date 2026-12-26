// A small made-up league in the shape ESPN uses, shared by the unit and browser tests.
const eligible = { 0: [0, 7, 20, 21], 2: [2, 3, 23, 7, 20, 21], 4: [4, 3, 5, 23, 7, 20, 21], 6: [6, 5, 23, 7, 20, 21] };
const player = (id, fullName, kind, projected, more = {}) => ({ id, fullName, eligibleSlots: eligible[kind], proTeamId: 4, injuryStatus: 'ACTIVE', droppable: true,
  stats: [{ scoringPeriodId: 16, statSourceId: 1, statSplitTypeId: 1, appliedTotal: projected }], ...more });
const entry = (slot, p, pool = {}) => ({ playerId: p.id, lineupSlotId: slot, playerPoolEntry: { id: p.id, onTeamId: 3, lineupLocked: false, player: p, ...pool } });
exports.freeAgents = () => [
  { id: 50, onTeamId: 0, status: 'FREEAGENT', lineupLocked: false, player: player(50, 'Samaje Perine', 2, 16) },
  { id: 51, onTeamId: 0, status: 'WAIVERS', lineupLocked: false, player: player(51, 'Tony Pollard', 2, 22) },
  { id: 52, onTeamId: 5, status: 'ONTEAM', lineupLocked: false, player: player(52, 'Chuba Hubbard', 2, 19) },
];
exports.schedule = (kickoff) => ({ settings: { proTeams: [{ id: 4, proGamesByScoringPeriod: { 16: [{ date: kickoff }] } }, { id: 9, proGamesByScoringPeriod: {} }] } });
exports.league = () => ({
  id: 77, seasonId: 2026, scoringPeriodId: 16, status: { currentMatchupPeriod: 16 },
  settings: { rosterSettings: { isUsingUndroppableList: true, lineupSlotCounts: { 0: 1, 2: 1, 4: 1, 23: 1, 20: 3, 21: 1 } }, acquisitionSettings: { isUsingAcquisitionBudget: true, minimumBid: 1 } },
  schedule: [{ matchupPeriodId: 16, home: { teamId: 3, totalPoints: 0, totalPointsLive: 81.5, totalProjectedPointsLive: 120 }, away: { teamId: 5, totalPoints: 0, totalPointsLive: 90.25, totalProjectedPointsLive: 110 } }],
  teams: [{ id: 5, name: 'Touchdown Town', owners: ['{B}'] }, { id: 3, name: 'Tiger Pride', primaryOwner: '{A}', roster: { entries: [
    entry(0, player(1, 'Joe Burrow', 0, 21)), entry(2, player(2, 'Chase Brown', 2, 0, { injuryStatus: 'OUT' })), entry(4, player(3, "Ja'Marr Chase", 4, 20, { droppable: false })),
    entry(23, player(4, 'Tee Higgins', 4, 13)), entry(20, player(5, 'Breece Hall', 2, 15)), entry(20, player(6, 'Mike Evans', 4, 13.5)), entry(20, player(7, 'Mike Gesicki', 6, 6, { proTeamId: 9 })),
  ] } }],
});
