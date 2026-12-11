// Validadores y utilidades puras para los endpoints de Fase 2 (Congreso y Senado).

import type { ParliamentLinkRelationType, VoteGroupSummaryEntry } from '@rastropublico/db';

export const PARLIAMENT_RELATION_TYPES = new Set<ParliamentLinkRelationType>([
  'proposes',
  'votes_in_favor',
  'votes_against',
  'abstains',
  'amends',
  'vetoes',
  'related',
]);

export interface ParliamentListFilters {
  chamber?: 'congreso' | 'senado';
  legislature?: string;
  policyArea?: string;
  status?: string;
  initiativeType?: string;
  senateOutcome?: string;
  voteKind?: string;
  partySlug?: string;
  q?: string;
  limit: number;
  offset: number;
}

export function parseParliamentFilters(query: Record<string, string | undefined>): ParliamentListFilters {
  const chamberRaw = query.chamber?.trim().toLowerCase();
  const chamber = chamberRaw === 'congreso' || chamberRaw === 'senado' ? chamberRaw : undefined;
  const legislature = query.legislature?.trim().toUpperCase() || undefined;
  const policyArea =
    query.policyArea && query.policyArea !== 'all' ? query.policyArea.trim() : undefined;
  const status = query.status && query.status !== 'all' ? query.status.trim() : undefined;
  const initiativeType =
    query.type && query.type !== 'all' ? query.type.trim() : undefined;
  const senateOutcome =
    query.senateOutcome && query.senateOutcome !== 'all' ? query.senateOutcome.trim() : undefined;
  const voteKind =
    query.voteKind && query.voteKind !== 'all' ? query.voteKind.trim() : undefined;
  const partySlug = query.party && query.party !== 'all' ? query.party.trim() : undefined;
  const q = query.q?.trim() || undefined;

  const limitRaw = Number(query.limit ?? 30);
  const offsetRaw = Number(query.offset ?? 0);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.trunc(limitRaw)), 100) : 30;
  const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0;

  return {
    chamber,
    legislature,
    policyArea,
    status,
    initiativeType,
    senateOutcome,
    voteKind,
    partySlug,
    q,
    limit,
    offset,
  };
}

export interface PartyVoteStats {
  partySlug: string;
  votesParticipated: number;
  votedYes: number;
  votedNo: number;
  abstained: number;
  splitVotes: number;
  cohesionPct: number;
}

export function summarizePartyVotes(
  votes: Array<{ groupSummary: VoteGroupSummaryEntry[] }>,
): PartyVoteStats[] {
  const acc = new Map<
    string,
    {
      votesParticipated: number;
      votedYes: number;
      votedNo: number;
      abstained: number;
      splitVotes: number;
      alignedBallots: number;
      totalActiveBallots: number;
    }
  >();

  for (const v of votes) {
    for (const g of v.groupSummary ?? []) {
      if (!g.partySlug || g.majorityVote === 'absent') continue;
      const entry = acc.get(g.partySlug) ?? {
        votesParticipated: 0,
        votedYes: 0,
        votedNo: 0,
        abstained: 0,
        splitVotes: 0,
        alignedBallots: 0,
        totalActiveBallots: 0,
      };
      entry.votesParticipated += 1;
      if (g.majorityVote === 'yes') entry.votedYes += 1;
      else if (g.majorityVote === 'no') entry.votedNo += 1;
      else if (g.majorityVote === 'abstain') entry.abstained += 1;
      else if (g.majorityVote === 'split') entry.splitVotes += 1;

      const active = g.yes + g.no + g.abstain;
      if (active > 0) {
        const dominant = Math.max(g.yes, g.no, g.abstain);
        entry.alignedBallots += dominant;
        entry.totalActiveBallots += active;
      }
      acc.set(g.partySlug, entry);
    }
  }

  return Array.from(acc.entries())
    .map(([partySlug, s]) => ({
      partySlug,
      votesParticipated: s.votesParticipated,
      votedYes: s.votedYes,
      votedNo: s.votedNo,
      abstained: s.abstained,
      splitVotes: s.splitVotes,
      cohesionPct:
        s.totalActiveBallots > 0
          ? Number(((s.alignedBallots / s.totalActiveBallots) * 100).toFixed(1))
          : 100,
    }))
    .sort((a, b) => b.votesParticipated - a.votesParticipated || a.partySlug.localeCompare(b.partySlug));
}
