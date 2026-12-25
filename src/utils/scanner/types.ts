import type { TPullback } from '@/utils/sequential-analysis/engine';
import { TDigitPct, TFullHistoryTick } from '@/utils/signal-engine/types';

// Faithful port of SCAN_ASSETS entries (reference/index-335-black-bars.html, lines
// 16639-16658): v=symbol code, l=display label, g=asset group (used for grouping only,
// not currently surfaced in the UI).
export type TScanAssetGroup = 'vol' | 'vol1s' | 'jump';

export type TScanAsset = {
    v: string;
    l: string;
    g: TScanAssetGroup;
};

// Faithful port of CONTRACT_TYPES (reference lines 16660-16669).
export type TContractType =
    | 'DIGITEVEN'
    | 'DIGITODD'
    | 'CALL'
    | 'PUT'
    | 'DIGITOVER'
    | 'DIGITUNDER'
    | 'DIGITMATCH'
    | 'DIGITDIFF';

export type TScanQuality = 'SIGNAL' | 'WATCH' | 'REJECT';

// Session-local trend vs. this asset's previous scan score (ScannerStore._previous_scores)
// — new capability, no reference equivalent (the reference never compares across scans).
// Absent on an asset's first-ever appearance in a scan (nothing to compare against).
export type TScanTrend = 'up' | 'down' | 'flat';

// Tally of ScannerStore.helpers' dsRegime(hist) classification across every scanned asset
// in the current scan — new capability, no reference equivalent. Surfaced as a market-wide
// context banner so a scan that finds zero qualifying signals is explained ("market is
// volatile right now") instead of just looking broken.
export type TRegimeCounts = {
    quiet: number;
    normal: number;
    volatile: number;
    spiking: number;
};

// Filter tab shown in the Scanner UI — 'all' scores every CONTRACT_TYPES entry, the rest
// narrow to one contract family (matching the reference's per-tab ctsFilter passed to
// window._scout.scanFor — reference lines 22981-22990).
export type TScannerFilterTab = 'all' | 'eo' | 'ou' | 'rf' | 'md';

// Return shape of _scoreCombo/_dsApplyImprovements (reference lines 16888,
// 18666-18778, 18999-20190) before an asset/ctLabel is attached.
export type TScoreResult = {
    score: number;
    dir: string;
    reasons: string[];
    quality: TScanQuality;
    barrier?: number | null;
    // Set by _dsApplyImprovements' matches cluster-strength gate (reference line 18737) —
    // carried through for transparency only, not surfaced in v1 UI.
    dsClusterStrength?: number;
};

// One row of _sc.results (reference lines 16898-16911).
export type TScanResult = {
    asset: string;
    assetLabel: string;
    ct: TContractType;
    ctLabel: string;
    dir: string;
    score: number;
    reasons: string[];
    ticks: number;
    barrier: number | null;
    quality: TScanQuality;
    trend?: TScanTrend;
    /** What the AI node (utils/signal-brain) made of this result; digit contracts only. */
    brain?: TScanBrain;
    /** The numbers behind the pick, for its advice (utils/scanner/ai-analysis.ts). */
    facts?: TScanFacts;
};

/**
 * The numbers behind a Scanner pick: the digit framework's reading (utils/digit-framework) for digit contracts, the
 * sequential engine's for Rise/Fall.
 */
export type TScanFacts = {
    family: 'evenodd' | 'overunder' | 'matchesdiffers' | 'risefall';
    /** "EVEN", "OVER 3", "DIFFERS 7", "RISE". */
    label: string;
    /** Win share (%) over the long window (`ticks` of them) and the last `short_window`; fair chance (%). */
    long_pct: number;
    short_pct: number;
    short_window: number;
    fair_pct: number;
    ticks: number;
    /** Rise/Fall: the contract length N; `ticks` and `short_window` then count N-tick contracts, not ticks. */
    contract_ticks?: number;
    /** z-score of long_pct, and the z the Signal rule needs for this family. */
    z: number;
    z_bar: number;
    /** short_pct − long_pct (pp). */
    shift: number;
    /** Digit picks: that shift now minus a few ticks ago (pp). */
    momentum?: number;
    /** Digit picks: the composite score and the score a Signal needs. */
    score?: number;
    score_bar?: number;
    /** Digit picks: the market's regime (composite.ts) and where its entropy is heading. */
    regime?: 'concentrated' | 'random' | 'trending' | 'normal';
    entropy?: 'tightening' | 'loosening' | 'steady';
    /** Matches/Differs: ticks since the target digit last appeared (expected about 9). */
    gap?: number;
    /** Rise/Fall: the sequential engine's pattern name and the confidence a Signal needs. */
    pattern?: string;
    confidence_bar?: number;
    /** Meets the Signal rule on the last round, and held VALIDATION_LAG ticks earlier too. */
    passes: boolean;
    validated: boolean;
    /** Rounds of the scan the pick passed in, of `rounds` (set by combineRounds). */
    held?: number;
    rounds?: number;
};

// The AI node's view of a Scanner digit result (see utils/signal-brain/scanner-bridge.ts).
export type TScanBrain = {
    /** The node's own pick for this contract group, e.g. "Odd", "Over 3". */
    pick: string;
    stance: 'agree' | 'against' | 'neutral';
    level: 'wait' | 'watch' | 'ready';
    /** Branches (other than the Scanner) backing the node's pick, of `total`. */
    agree: number;
    total: number;
    /** 0-100, without the Scanner's own vote. */
    score: number;
    /** Calibrated chance (%) of the node's pick. */
    chance: number;
};

// Faithful port of _scEntry (reference lines 21100-21108) — live state for the "Find Entry
// Point" watcher (see entry-point.ts). One watch runs at a time, matching the reference's own
// single-instance `_scEntry` object (starting a new watch always stops the previous one first).
export type TEntryWatchPhase = 'waiting' | 'pullback' | 'digit_hunt' | 'found';

export type TEntryDigit = {
    digit: number | null;
    label: string;
};

export type TEntryWatchState = {
    result: TScanResult;
    phase: TEntryWatchPhase;
    pullbacks: number;
    /** Where the double pullback is (first pullback, confirming, second pullback). */
    pullback: TPullback;
    digit_hunt_ticks: number;
    entry_digit: TEntryDigit | null;
    recent_ticks: TFullHistoryTick[];
    ticks_seen: number;
};

// window._DS toggle flags (reference lines 18567-18586). All fixed at their reference
// defaults for v1 — no settings UI is built for these (see task scope notes).
export type TScannerFilterFlags = {
    crossConfirm: boolean;
    regimeDetector: boolean;
    consecFilter: boolean;
    spreadFilter: boolean;
    clusterScore: boolean;
    contagion: boolean;
    stepParity: boolean;
    resistance9: boolean;
    timeOfDay: boolean;
    relaxedScoring: boolean;
    pctDiffMode: boolean;
};

export type { TDigitPct, TFullHistoryTick };
