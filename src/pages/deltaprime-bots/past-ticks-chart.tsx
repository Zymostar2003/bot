import React from 'react';
import { localize } from '@deriv-com/translations';

// The past-ticks test's chart: the bot's total profit after each trade over the test, against break-even. One
// series (no legend), a 2px line with an end dot, labels only at the end and the lowest point; a crosshair and
// readout follow the pointer or the arrow keys. The hour-by-hour table beside it gives the same figures in text.

export type TCurvePoint = { time: number; total: number };

type TProps = {
    curve: TCurvePoint[];
    /** Epochs of the first and last tick the bot could trade on: the chart's time axis. */
    from: number;
    to: number;
    format: (value: number) => string;
    clock: (epoch: number) => string;
};

const HEIGHT = 240;
const PAD = { top: 18, right: 76, bottom: 30 };
/** About how wide a tick label is at the chart's 11px font, to leave room for the longest one. */
const labelWidth = (text: string) => text.length * 6.8 + 12;

/** About `count` round steps (1, 2 or 5 × 10ⁿ) from `min` to `max`, always including 0. */
export const roundTicks = (min: number, max: number, count = 4) => {
    const low = Math.min(0, min);
    const high = Math.max(0, max);
    const span = high - low || 1;
    const rough = span / count;
    const power = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 5, 10].map(m => m * power).find(m => m >= rough) ?? 10 * power;
    const ticks: number[] = [];
    for (let tick = Math.floor(low / step) * step; tick <= high + step * 1e-9; tick += step) {
        ticks.push(Number(tick.toFixed(10)));
    }
    // Up to the highest value, and never a single tick (a flat line at 0 still gets a scale).
    while (ticks[ticks.length - 1] < high || ticks.length < 2) {
        ticks.push(Number((ticks[ticks.length - 1] + step).toFixed(10)));
    }
    return ticks;
};

const MINUS = '\u2212';

/** An axis label: a clean number with only the decimals its step needs, compact (10K) from 10,000 up, signed. */
export const tickLabel = (value: number, step: number) => {
    const sign = value > 0 ? '+' : value < 0 ? MINUS : '';
    const size = Math.abs(value);
    if (size >= 10000) {
        const thousands = size / 1000;
        return `${sign}${thousands.toLocaleString('en-US', { maximumFractionDigits: thousands % 1 ? 1 : 0 })}K`;
    }
    const decimals = Math.max(0, Math.min(4, -Math.floor(Math.log10(step) + 1e-9)));
    return `${sign}${size.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
};

/** Whole local hours across the test, every 1–12 hours so that labels sit at least `gap` px apart. */
const hourTicks = (from: number, to: number, width: number, gap = 72) => {
    const hours = (to - from) / 3600;
    const step = [1, 2, 3, 4, 6, 12].find(s => (width / hours) * s >= gap) ?? 12;
    const ticks: number[] = [];
    const first = new Date(from * 1000);
    first.setMinutes(0, 0, 0);
    for (let time = first.getTime() / 1000 + 3600; time < to; time += 3600) {
        if (new Date(time * 1000).getHours() % step === 0) ticks.push(time);
    }
    return ticks;
};

/** The index of the point closest in time to `time` (points in time order). */
const nearest = (curve: TCurvePoint[], time: number) => {
    let low = 0;
    let high = curve.length - 1;
    while (low < high) {
        const mid = (low + high) >> 1;
        if (curve[mid].time < time) low = mid + 1;
        else high = mid;
    }
    if (low > 0 && Math.abs(curve[low - 1].time - time) <= Math.abs(curve[low].time - time)) return low - 1;
    return low;
};

const PastTicksChart = ({ curve, from, to, format, clock }: TProps) => {
    const box_ref = React.useRef<HTMLDivElement>(null);
    const [width, setWidth] = React.useState(640);
    const [active, setActive] = React.useState<number | null>(null);

    React.useLayoutEffect(() => {
        const box = box_ref.current;
        if (!box) return undefined;
        const measure = () => setWidth(Math.max(280, Math.round(box.getBoundingClientRect().width)));
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(box);
        return () => observer.disconnect();
    }, []);

    const totals = curve.map(point => point.total);
    const lowest_index = totals.length ? totals.indexOf(Math.min(...totals)) : -1;
    const y_ticks = roundTicks(Math.min(0, ...totals), Math.max(0, ...totals));
    const y_min = y_ticks[0];
    const y_max = y_ticks[y_ticks.length - 1];
    const y_step = y_ticks.length > 1 ? y_ticks[1] - y_ticks[0] : 1;
    const y_labels = y_ticks.map(tick => tickLabel(tick, y_step));
    // Room on the left for the longest label, so none is cut at the edge.
    const left = Math.max(40, Math.ceil(Math.max(...y_labels.map(labelWidth))));
    const plot_width = width - left - PAD.right;
    const plot_height = HEIGHT - PAD.top - PAD.bottom;
    const span = Math.max(1, to - from);
    const x = (time: number) => left + ((time - from) / span) * plot_width;
    const y = (total: number) => PAD.top + ((y_max - total) / (y_max - y_min || 1)) * plot_height;

    // Thousands of trades: per pixel column, its first, lowest, highest and last point, so no peak or dip is lost.
    const path = React.useMemo(() => {
        const columns = new Map<number, TCurvePoint[]>();
        curve.forEach(point => {
            const column = Math.round(x(point.time));
            const kept = columns.get(column);
            if (!kept) columns.set(column, [point, point, point, point]);
            else {
                if (point.total < kept[1].total) kept[1] = point;
                if (point.total > kept[2].total) kept[2] = point;
                kept[3] = point;
            }
        });
        const points: TCurvePoint[] = [{ time: from, total: 0 }];
        columns.forEach(([first, low, high, last]) => {
            [first, ...[low, high].sort((a, b) => a.time - b.time), last].forEach(point => {
                if (points[points.length - 1] !== point) points.push(point);
            });
        });
        return points
            .map((point, k) => `${k ? 'L' : 'M'}${x(point.time).toFixed(1)},${y(point.total).toFixed(1)}`)
            .join('');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [curve, width, left, y_min, y_max, from, to]);

    const plot_top = PAD.top;
    const plot_bottom = PAD.top + plot_height;
    // Below its dot when there's room inside the plot, else above it; the halo keeps it legible over the line.
    const lowestLabelY = (dot_y: number) =>
        dot_y + 18 <= plot_bottom - 2 ? dot_y + 18 : Math.max(plot_top + 11, dot_y - 10);
    // Above the end dot when the total ended at or above 0, below it otherwise, never on the Break-even note.
    const endLabelY = (dot_y: number, total: number) => {
        const zero_y = y(0);
        const label_y = total >= 0 ? Math.min(dot_y - 10, zero_y - 8) : Math.max(dot_y + 18, zero_y + 18);
        return Math.min(Math.max(label_y, plot_top + 11), plot_bottom - 2);
    };

    const last = curve[curve.length - 1];
    const lowest = lowest_index >= 0 ? curve[lowest_index] : undefined;
    const show_lowest = lowest && lowest.total < 0 && lowest_index !== curve.length - 1;
    const point = active !== null ? curve[active] : undefined;

    const onPointer = (event: React.PointerEvent<SVGSVGElement>) => {
        if (!curve.length) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        const time = from + ((event.clientX - bounds.left - left) / plot_width) * span;
        setActive(nearest(curve, time));
    };
    const onKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (!curve.length) return;
        const step = Math.max(1, Math.round(curve.length / 100));
        const current = active ?? curve.length - 1;
        const moves: Record<string, number> = {
            ArrowRight: Math.min(curve.length - 1, current + step),
            ArrowLeft: Math.max(0, current - step),
            Home: 0,
            End: curve.length - 1,
        };
        if (event.key in moves) {
            event.preventDefault();
            setActive(moves[event.key]);
        }
    };

    const summary = last
        ? localize('Total profit over the test, from 0 to {{end}}; lowest {{lowest}}.', {
              end: format(last.total),
              lowest: format(Math.min(0, ...totals)),
          })
        : localize('No trades.');

    return (
        <div
            ref={box_ref}
            className='past-ticks-chart'
            role='group'
            aria-label={summary}
            tabIndex={0}
            onKeyDown={onKey}
            onFocus={() => setActive(current => current ?? (curve.length ? curve.length - 1 : null))}
            onBlur={() => setActive(null)}
        >
            <svg
                width={width}
                height={HEIGHT}
                viewBox={`0 0 ${width} ${HEIGHT}`}
                onPointerMove={onPointer}
                onPointerDown={onPointer}
                onPointerLeave={() => setActive(null)}
                aria-hidden='true'
            >
                {y_ticks.map((tick, k) => (
                    <g key={`y${tick}`}>
                        {tick !== 0 && (
                            <line
                                className='past-ticks-chart__grid'
                                x1={left}
                                x2={left + plot_width}
                                y1={y(tick)}
                                y2={y(tick)}
                            />
                        )}
                        <text className='past-ticks-chart__tick' x={left - 8} y={y(tick)} dy='0.32em' textAnchor='end'>
                            {y_labels[k]}
                        </text>
                    </g>
                ))}
                {hourTicks(from, to, plot_width).map(tick => (
                    <text
                        key={`x${tick}`}
                        className='past-ticks-chart__tick'
                        x={x(tick)}
                        y={HEIGHT - 8}
                        textAnchor='middle'
                    >
                        {clock(tick)}
                    </text>
                ))}
                <line
                    className='past-ticks-chart__axis'
                    x1={left}
                    x2={left + plot_width}
                    y1={PAD.top + plot_height}
                    y2={PAD.top + plot_height}
                />
                <line className='past-ticks-chart__zero' x1={left} x2={left + plot_width} y1={y(0)} y2={y(0)} />
                <text className='past-ticks-chart__note' x={left + plot_width + 6} y={y(0)} dy='0.32em'>
                    {localize('Break-even')}
                </text>
                {curve.length > 0 && <path className='past-ticks-chart__line' d={path} />}
                {show_lowest && lowest && (
                    <g>
                        <circle className='past-ticks-chart__dot' cx={x(lowest.time)} cy={y(lowest.total)} r={4} />
                        <text
                            className='past-ticks-chart__label'
                            x={Math.min(Math.max(x(lowest.time), left + 40), left + plot_width - 40)}
                            y={lowestLabelY(y(lowest.total))}
                            textAnchor='middle'
                        >
                            {localize('Lowest {{value}}', { value: format(lowest.total) })}
                        </text>
                    </g>
                )}
                {last && (
                    <g>
                        <circle className='past-ticks-chart__dot' cx={x(last.time)} cy={y(last.total)} r={4} />
                        <text
                            className='past-ticks-chart__label past-ticks-chart__label--end'
                            x={x(last.time) + 8}
                            y={endLabelY(y(last.total), last.total)}
                        >
                            {format(last.total)}
                        </text>
                    </g>
                )}
                {point && (
                    <g>
                        <line
                            className='past-ticks-chart__crosshair'
                            x1={x(point.time)}
                            x2={x(point.time)}
                            y1={PAD.top}
                            y2={PAD.top + plot_height}
                        />
                        <circle className='past-ticks-chart__dot' cx={x(point.time)} cy={y(point.total)} r={5} />
                    </g>
                )}
                <rect className='past-ticks-chart__hit' x={left} y={PAD.top} width={plot_width} height={plot_height} />
            </svg>
            {point && active !== null && (
                <div
                    className='past-ticks-chart__tooltip'
                    style={{
                        left: Math.min(Math.max(x(point.time) - 80, 0), width - 168),
                        top: Math.max(0, y(point.total) - 64),
                    }}
                >
                    <strong>{format(point.total)}</strong>
                    <span>
                        {localize('after trade {{number}} · {{time}}', {
                            number: (active + 1).toLocaleString(),
                            time: clock(point.time),
                        })}
                    </span>
                </div>
            )}
            <p className='past-ticks-chart__live' aria-live='polite'>
                {point && active !== null
                    ? localize('{{total}} after trade {{number}} at {{time}}', {
                          total: format(point.total),
                          number: active + 1,
                          time: clock(point.time),
                      })
                    : ''}
            </p>
        </div>
    );
};

export default PastTicksChart;
