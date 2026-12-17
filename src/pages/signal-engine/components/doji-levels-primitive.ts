import {
    IChartApi,
    ISeriesApi,
    ISeriesPrimitive,
    ISeriesPrimitivePaneRenderer,
    ISeriesPrimitivePaneView,
    SeriesAttachedParameter,
    SeriesType,
    Time,
    UTCTimestamp,
} from 'lightweight-charts';

export type TDojiLevel = { from: number; price: number; color: string; dashed?: boolean };

type TTarget = Parameters<ISeriesPrimitivePaneRenderer['draw']>[0];

/**
 * Draws horizontal price levels that start on a given candle and run all the way to the price scale, past the newest
 * candle (a line series stops at its last point, and a price line spans the whole chart).
 */
export class DojiLevelsPrimitive implements ISeriesPrimitive<Time> {
    private chart: IChartApi | null = null;
    private series: ISeriesApi<SeriesType> | null = null;
    private requestUpdate: (() => void) | null = null;
    private levels: TDojiLevel[] = [];
    private readonly views: ISeriesPrimitivePaneView[] = [{ renderer: () => this.renderer() }];

    attached({ chart, series, requestUpdate }: SeriesAttachedParameter<Time>) {
        this.chart = chart as IChartApi;
        this.series = series;
        this.requestUpdate = requestUpdate;
    }

    detached() {
        this.chart = null;
        this.series = null;
        this.requestUpdate = null;
    }

    setLevels(levels: TDojiLevel[]) {
        this.levels = levels;
        this.requestUpdate?.();
    }

    paneViews() {
        return this.views;
    }

    private renderer(): ISeriesPrimitivePaneRenderer | null {
        const { chart, series } = this;
        if (!chart || !series || !this.levels.length) return null;
        const lines = this.levels.flatMap(level => {
            const y = series.priceToCoordinate(level.price);
            if (y === null) return [];
            // A start left of the visible range has no coordinate: the line then begins at the left edge.
            const x = chart.timeScale().timeToCoordinate(level.from as UTCTimestamp);
            return [{ ...level, x: x ?? 0, y }];
        });
        return {
            draw: (target: TTarget) =>
                target.useBitmapCoordinateSpace(
                    ({ context: ctx, bitmapSize, horizontalPixelRatio, verticalPixelRatio }) => {
                        lines.forEach(line => {
                            ctx.save();
                            ctx.strokeStyle = line.color;
                            ctx.lineWidth = Math.max(1, Math.round((line.dashed ? 1 : 2) * verticalPixelRatio));
                            ctx.setLineDash(line.dashed ? [4 * horizontalPixelRatio, 3 * horizontalPixelRatio] : []);
                            const y = Math.round(line.y * verticalPixelRatio) + (ctx.lineWidth % 2 ? 0.5 : 0);
                            ctx.beginPath();
                            ctx.moveTo(Math.max(0, line.x * horizontalPixelRatio), y);
                            ctx.lineTo(bitmapSize.width, y);
                            ctx.stroke();
                            ctx.restore();
                        });
                    }
                ),
        };
    }
}
