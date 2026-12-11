import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PARLIAMENT_RELATION_TYPES,
  parseParliamentFilters,
  summarizePartyVotes,
} from './parliament.js';

test('parseParliamentFilters normaliza cámara, legislatura y paginación segura', () => {
  const parsed = parseParliamentFilters({
    chamber: 'Senado',
    legislature: 'xv',
    policyArea: 'vivienda',
    status: 'vetada_senado',
    party: 'pp',
    limit: '250',
    offset: '-5',
  });

  assert.equal(parsed.chamber, 'senado');
  assert.equal(parsed.legislature, 'XV');
  assert.equal(parsed.policyArea, 'vivienda');
  assert.equal(parsed.status, 'vetada_senado');
  assert.equal(parsed.partySlug, 'pp');
  assert.equal(parsed.limit, 100);
  assert.equal(parsed.offset, 0);

  const fallback = parseParliamentFilters({ chamber: 'invalid', policyArea: 'all' });
  assert.equal(fallback.chamber, undefined);
  assert.equal(fallback.policyArea, undefined);
  assert.equal(fallback.limit, 30);
});

test('summarizePartyVotes agrega sentido del voto y calcula cohesión por partido', () => {
  const stats = summarizePartyVotes([
    {
      groupSummary: [
        { groupCode: 'GS', partySlug: 'psoe', yes: 120, no: 0, abstain: 0, noVote: 1, majorityVote: 'yes' },
        { groupCode: 'GP', partySlug: 'pp', yes: 0, no: 135, abstain: 2, noVote: 0, majorityVote: 'no' },
      ],
    },
    {
      groupSummary: [
        { groupCode: 'GS', partySlug: 'psoe', yes: 118, no: 2, abstain: 0, noVote: 1, majorityVote: 'yes' },
        { groupCode: 'GP', partySlug: 'pp', yes: 70, no: 67, abstain: 0, noVote: 0, majorityVote: 'split' },
      ],
    },
  ]);

  const psoe = stats.find((s) => s.partySlug === 'psoe');
  const pp = stats.find((s) => s.partySlug === 'pp');

  assert.ok(psoe);
  assert.equal(psoe.votesParticipated, 2);
  assert.equal(psoe.votedYes, 2);
  assert.equal(psoe.votedNo, 0);
  assert.ok(psoe.cohesionPct > 99);

  assert.ok(pp);
  assert.equal(pp.votedNo, 1);
  assert.equal(pp.splitVotes, 1);
  assert.ok(pp.cohesionPct < 80);

  assert.ok(PARLIAMENT_RELATION_TYPES.has('votes_in_favor'));
  assert.ok(PARLIAMENT_RELATION_TYPES.has('vetoes'));
});
