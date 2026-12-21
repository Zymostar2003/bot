import { canBuildFrame, DOJI_FRAMES, dojiFrames, dojiState } from '../doji-frames';

describe('doji frames', () => {
    it('offers the frames the chart candles group into exactly', () => {
        expect(DOJI_FRAMES).toEqual([300, 600, 900, 1800, 3600]);
        expect(dojiFrames(60)).toEqual([300, 600, 900, 1800, 3600]);
        expect(dojiFrames(120)).toEqual([600, 1800, 3600]);
        expect(dojiFrames(900)).toEqual([900, 1800, 3600]);
        expect(dojiFrames(3600)).toEqual([3600]);
        expect(dojiFrames(14400)).toEqual([]);
        expect(dojiFrames(0)).toEqual([]);
        expect(canBuildFrame(600, 300)).toBe(false);
    });

    it('calls a body of at most a tenth of the range a doji, else a rise or a fall', () => {
        expect(dojiState({ open: 10, high: 15, low: 5, close: 11 })).toEqual({ body_share: 0.1, state: 'doji' });
        expect(dojiState({ open: 10, high: 15, low: 5, close: 12 })).toEqual({ body_share: 0.2, state: 'rise' });
        expect(dojiState({ open: 10, high: 15, low: 5, close: 7 })).toEqual({ body_share: 0.3, state: 'fall' });
        expect(dojiState({ open: 10, high: 10, low: 10, close: 10 })).toEqual({ body_share: 0, state: 'doji' });
    });
});
