// Faithful port of beep/beepSignal (reference: reference/index-335-black-bars.html,
// lines 5491-5501, 7279-7280).
//
// Structural change: the reference lazily creates a module-global `audioCtx` inside
// beep() itself, guarded by `soundOn`, and tracks `lastSignalPlay` as another module
// global. Here both are owned by the caller (SignalEngineStore) and passed in — a lazy
// `getAudioCtx` factory (so the AudioContext is still only ever constructed on the first
// actual beep, matching the reference) and the previous `lastSignalPlay` value.
export function beep(
    getAudioCtx: () => AudioContext,
    soundOn: boolean,
    freq = 880,
    dur = 0.15,
    type: OscillatorType = 'sine'
) {
    if (!soundOn) return;
    const audioCtx = getAudioCtx();
    const o = audioCtx.createOscillator(),
        g = audioCtx.createGain();
    o.connect(g);
    g.connect(audioCtx.destination);
    o.frequency.value = freq;
    o.type = type;
    g.gain.setValueAtTime(0.3, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    o.start();
    o.stop(audioCtx.currentTime + dur);
}

// Returns the new lastSignalPlay value (faithful to beepSignal's `lastSignalPlay=sig`
// mutation, which happens whenever sig differs — regardless of whether soundOn is true).
export function beepSignal(
    getAudioCtx: () => AudioContext,
    soundOn: boolean,
    sig: 'RISE' | 'FALL',
    lastSignalPlay: string
): string {
    if (sig !== lastSignalPlay) {
        beep(getAudioCtx, soundOn, sig === 'RISE' ? 660 : 440, 0.3, 'sine');
        return sig;
    }
    return lastSignalPlay;
}

// One tone, scheduled at `at` seconds on the context clock, with a soft attack and release so fast tones do
// not click.
const tone = (ctx: AudioContext, at: number, freq: number, dur: number, peak = 0.18, type: OscillatorType = 'sine') => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, at);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(peak, at + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g);
    g.connect(ctx.destination);
    o.start(at);
    o.stop(at + dur + 0.02);
};

export const SCAN_BURST_PIPS = 5;
export const SCAN_BURST_GAP_S = 0.065;

// The pips rise from SCAN_PIP_BASE_HZ in SCAN_PIP_STEP_HZ steps: high and thin, like a scanner.
export const SCAN_PIP_BASE_HZ = 2600;
export const SCAN_PIP_STEP_HZ = 260;

/** The scanning sound: a quick burst of rising pips. Played every SCAN_BURST_MS while a scan runs. */
export function scanBurst(getAudioCtx: () => AudioContext, soundOn: boolean) {
    if (!soundOn) return;
    const ctx = getAudioCtx();
    if (ctx.state === 'suspended') ctx.resume();
    const start = ctx.currentTime + 0.01;
    for (let i = 0; i < SCAN_BURST_PIPS; i++)
        tone(ctx, start + i * SCAN_BURST_GAP_S, SCAN_PIP_BASE_HZ + i * SCAN_PIP_STEP_HZ, 0.04, 0.16);
}

/** The scan-complete sound: a short two-note chime. */
export function scanDone(getAudioCtx: () => AudioContext, soundOn: boolean) {
    if (!soundOn) return;
    const ctx = getAudioCtx();
    if (ctx.state === 'suspended') ctx.resume();
    const start = ctx.currentTime + 0.01;
    tone(ctx, start, 988, 0.18, 0.22);
    tone(ctx, start + 0.14, 1319, 0.35, 0.22);
}
