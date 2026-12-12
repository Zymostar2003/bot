// Joins the AI node and the Scanner both ways:
//  - the node uses the Scanner's scorer as one of its branches (scoreDigitContracts);
//  - the Scanner checks each digit result against the node (mergeWithBrain): agreement lifts the
//    score, disagreement holds a Signal back to Watch. The Scanner's own vote is left out of that
//    check, so it isn't counted twice.

import { signalText } from '@/utils/agent/average-analysis';
import type { TDigitContract } from '@/utils/agent/even-odd-bot';
import { applyScannerFilters, scoreCombo } from '@/utils/scanner/scoring';
import type { TContractType, TFullHistoryTick, TScanBrain, TScoreResult } from '@/utils/scanner/types';
import { TBrainPick, TBrainReport, TScannerScores, WATCH_CONSENSUS } from './brain';

export const DIGIT_CTS: TContractType[] = [
    'DIGITEVEN',
    'DIGITODD',
    'DIGITOVER',
    'DIGITUNDER',
    'DIGITMATCH',
    'DIGITDIFF',
];

const GROUP_OF: Partial<Record<TContractType, TBrainPick['group']>> = {
    DIGITEVEN: 'evenodd',
    DIGITODD: 'evenodd',
    DIGITOVER: 'overunder',
    DIGITUNDER: 'overunder',
    DIGITMATCH: 'matchesdiffers',
    DIGITDIFF: 'matchesdiffers',
};

export const isDigitContract = (ct: TContractType) => GROUP_OF[ct] !== undefined;

// The Scanner's score (with its filters) for each digit contract.
export const scoreDigitContracts = (hist: TFullHistoryTick[], cts: TContractType[] = DIGIT_CTS): TScannerScores => {
    const out: TScannerScores = {};
    if (hist.length < 100) return out;
    cts.forEach(ct => {
        out[ct] = applyScannerFilters(scoreCombo(hist, ct), hist, ct);
    });
    return out;
};

const digitOf = (res: TScoreResult) => {
    if (res.barrier != null) return res.barrier;
    const m = res.dir.match(/\d+/);
    return m ? parseInt(m[0], 10) : null;
};

export type TBrainStance = 'agree' | 'against' | 'neutral';

// Whether the node's pick backs a Scanner result for contract `ct`.
export const stanceOf = (ct: TContractType, res: TScoreResult, pick: TBrainPick): TBrainStance => {
    const same_contract = pick.contract === (ct as TDigitContract);
    const is_md = pick.group === 'matchesdiffers';
    const same_digit = digitOf(res) === pick.barrier;
    if (pick.level === 'wait' || pick.independent < WATCH_CONSENSUS) return 'neutral';
    if (same_contract && (!is_md || same_digit)) return 'agree';
    // Matches and Differs on different digits don't contradict each other.
    if (is_md && !same_digit) return 'neutral';
    return 'against';
};

// Lifts or holds back one Scanner digit result by what the node thinks.
export const mergeWithBrain = (
    ct: TContractType,
    res: TScoreResult,
    report: TBrainReport | null
): { res: TScoreResult; brain?: TScanBrain } => {
    const group = GROUP_OF[ct];
    const pick = group && report ? report.picks.find(p => p.group === group) : undefined;
    if (!pick || res.quality === 'REJECT') return { res };

    let stance = stanceOf(ct, res, pick);
    const brain_score = Math.round(50 + 50 * pick.independent);
    const total = pick.votes.filter(v => v.id !== 'scanner').length;
    const agree = pick.votes.filter(v => v.id !== 'scanner' && v.value >= 0.15).length;
    // One branch alone isn't the node agreeing.
    if (stance === 'agree' && agree < 2) stance = 'neutral';
    const brain: TScanBrain = {
        pick: signalText(pick),
        stance,
        level: pick.level,
        agree,
        total,
        score: brain_score,
        chance: pick.chance,
    };
    let { score, quality } = res;
    const reasons = [...res.reasons];
    if (stance === 'agree') {
        score = Math.round(score * 0.75 + brain_score * 0.25);
        if (pick.is_candidate && quality === 'WATCH' && score >= 55) quality = 'SIGNAL';
        reasons.unshift(`🧠 AI node agrees: ${brain.pick} · ${agree}/${total} branches · ${pick.chance.toFixed(1)}%`);
    } else if (stance === 'against') {
        score = Math.round(score * 0.7);
        if (quality === 'SIGNAL') quality = 'WATCH';
        reasons.unshift(`🧠 AI node disagrees: it prefers ${brain.pick} (${agree}/${total} branches)`);
    } else {
        reasons.push(`🧠 AI node: no strong view (${brain.pick}, ${agree}/${total} branches)`);
    }
    if (quality === 'WATCH') score = Math.min(score, 69);
    return { res: { ...res, score, quality, reasons }, brain };
};
