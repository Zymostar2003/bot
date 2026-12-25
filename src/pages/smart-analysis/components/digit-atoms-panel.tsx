import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import { botTickDuration } from '@/utils/rise-fall/bot-tick-duration';
import {
    ATOM_CHECK_MIN_SAMPLES,
    ATOM_RECENT,
    atomSides,
    checkAtomFlow,
    contractHistory,
    DIGIT_SIGNAL_MIN,
    digitSignal,
    gainingDigits,
    hitsToGreen,
    readAtoms,
    signalWarnings,
    TAtom,
    TAtomCheck,
    TAtomReading,
    TSignalWarning,
} from '@/utils/smart-analysis/digit-atoms';
import { localize } from '@deriv-com/translations';
import AtomicScan from './atomic-scan';

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const signed = (value: number) => (value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0');

// Electrons drawn on the orbit: the atom's ticks among the latest ATOM_RECENT, capped so a big side
// (Differ holds ~90) still draws as a readable ring.
const MAX_ELECTRONS = 24;

const AtomGlyph = ({ atom }: { atom: TAtom }) => {
    const electrons = Math.min(MAX_ELECTRONS, atom.recent_count);
    return (
        <svg className='digit-atoms__glyph' viewBox='0 0 64 64' aria-hidden='true'>
            <circle className='digit-atoms__orbit' cx='32' cy='32' r='26' />
            {Array.from({ length: electrons }, (_, i) => {
                const angle = (i / Math.max(electrons, 1)) * 2 * Math.PI - Math.PI / 2;
                return (
                    <circle
                        key={i}
                        className='digit-atoms__electron'
                        cx={32 + 26 * Math.cos(angle)}
                        cy={32 + 26 * Math.sin(angle)}
                        r='2.6'
                    />
                );
            })}
            <circle className='digit-atoms__nucleus' cx='32' cy='32' r='15' />
        </svg>
    );
};

const STATE_TEXT = {
    gaining: () => localize('Gaining'),
    losing: () => localize('Losing'),
    stable: () => localize('Stable'),
};

const AtomCard = ({ atom, wide, hits }: { atom: TAtom; wide?: boolean; hits?: number | null }) => (
    <div
        className={classNames('digit-atoms__atom', `digit-atoms__atom--${atom.state}`, {
            'digit-atoms__atom--wide': wide,
        })}
    >
        <div className='digit-atoms__core'>
            <AtomGlyph atom={atom} />
            <span className='digit-atoms__label'>{atom.label}</span>
        </div>
        <strong className='digit-atoms__charge'>{signed(atom.charge)} e⁻</strong>
        <small>{pct(atom.share)}</small>
        <small className='digit-atoms__state'>
            {atom.state === 'gaining' ? '▲ ' : atom.state === 'losing' ? '▼ ' : ''}
            {STATE_TEXT[atom.state]()}
        </small>
        {!!hits && (
            <small className='digit-atoms__hits'>
                {hits === 1 ? localize('needs 1 hit') : localize('needs {{hits}} hits', { hits })}
            </small>
        )}
    </div>
);

// "Next tick 7 or 8": the digits as a readable list.
const orList = (digits: number[]) =>
    digits.length > 1
        ? localize('{{first}} or {{last}}', {
              first: digits.slice(0, -1).join(', '),
              last: digits[digits.length - 1],
          })
        : String(digits[0]);

// Sides the next tick could signal. Whether it lands on those digits is chance.
const WarningLines = ({ warnings }: { warnings: TSignalWarning[] }) => (
    <>
        {warnings.map(warning => (
            <p key={warning.key} className='digit-atoms__signal digit-atoms__signal--watch'>
                {localize('WATCH: {{side}} · next tick {{digits}} fires it', {
                    side: warning.label,
                    digits: orList(warning.digits),
                })}
            </p>
        ))}
    </>
);

// "0, 6 and 9": the sides' labels as a readable list.
const andList = (atoms: TAtom[]) =>
    atoms.length > 1
        ? localize('{{first}} and {{last}}', {
              first: atoms
                  .slice(0, -1)
                  .map(a => a.label)
                  .join(', '),
              last: atoms[atoms.length - 1].label,
          })
        : (atoms[0]?.label ?? '');

const Reaction = ({ reading }: { reading: TAtomReading }) => {
    const { taker, giver, takers, givers } = reading;
    // The digits: once any is moving beyond noise, the (up to) three losing share fastest and the three gaining
    // fastest, each list strongest first.
    if ((taker || giver) && givers.length > 1 && takers.length > 1)
        return (
            <p className='digit-atoms__reaction'>
                {localize('{{givers}} are giving electrons to {{takers}}', {
                    givers: andList(givers),
                    takers: andList(takers),
                })}
            </p>
        );
    if (taker && giver)
        return (
            <p className='digit-atoms__reaction'>
                {localize('{{giver}} is giving electrons to {{taker}}', { giver: giver.label, taker: taker.label })}
            </p>
        );
    if (taker)
        return (
            <p className='digit-atoms__reaction'>
                {localize('{{taker}} is taking electrons from the others', { taker: taker.label })}
            </p>
        );
    if (giver)
        return (
            <p className='digit-atoms__reaction'>
                {localize('{{giver}} is losing electrons to the others', { giver: giver.label })}
            </p>
        );
    return (
        <p className='digit-atoms__reaction digit-atoms__reaction--calm'>
            {localize('No side is moving beyond normal noise')}
        </p>
    );
};

// Whether "gaining" / "losing" has meant anything on these ticks: how often a flagged side went on the
// same way over the next ticks, next to how often any side does.
const CheckLine = ({ check }: { check: TAtomCheck }) => {
    const part = (label: string, { samples, held, chance }: TAtomCheck['gaining']) => {
        if (samples < ATOM_CHECK_MIN_SAMPLES) return `${label}: ${localize('too few readings to judge')} (${samples})`;
        const rate = held / samples;
        const edge = rate - chance;
        const sign = edge >= 0 ? '+' : '−';
        // Beyond noise only when the gap is at least twice its standard error.
        const noise = 2 * Math.sqrt((chance * (1 - chance)) / samples);
        const verdict = Math.abs(edge) >= noise ? localize('beyond noise') : localize('within noise');
        return `${label}: ${pct(rate)} (${localize('chance')} ${pct(chance)}, ${sign}${(Math.abs(edge) * 100).toFixed(
            1
        )}, ${verdict}) · ${samples}`;
    };
    return (
        <small className='digit-atoms__check'>
            {part(localize('Gainers kept gaining'), check.gaining)}
            <br />
            {part(localize('Losers kept losing'), check.losing)}
        </small>
    );
};

// The Atomic scan's signal for the open market, from the same digits as the circles above it.
const DigitSignalLine = ({
    green,
    signal,
    shown,
}: {
    green: number[];
    signal: ReturnType<typeof digitSignal>;
    shown: boolean;
}) => {
    if (!shown) return null;
    if (signal)
        return (
            <p className='digit-atoms__signal digit-atoms__signal--on'>
                {localize('SIGNAL: {{side}} · green digits {{digits}}', {
                    side: signal.label,
                    digits: green.join(', '),
                })}
            </p>
        );
    return (
        <p className='digit-atoms__signal'>
            {green.length
                ? localize('No signal: green digits {{digits}} (needs {{min}}+ on one side)', {
                      digits: green.join(', '),
                      min: DIGIT_SIGNAL_MIN,
                  })
                : localize('No signal: no green digits')}
        </p>
    );
};

const SIDE_TITLES = {
    rise_fall: () => localize('Rise / Fall'),
    even_odd: () => localize('Even / Odd'),
    over_under: () => localize('Over / Under'),
    matches_differs: () => localize('Match / Differ'),
};

// "Digit atoms" view: the last 1000 ticks as atoms gaining and losing electrons. See
// utils/smart-analysis/digit-atoms.ts.
const DigitAtomsPanel = observer(() => {
    const { smart_analysis } = useStore();
    const { full_history, contract_type, active_barrier } = smart_analysis;

    const digit_sides = React.useMemo(() => atomSides('digits', null), []);
    const contract_sides = React.useMemo(
        () =>
            contract_type === 'matches_differs' && active_barrier === null
                ? null
                : atomSides(contract_type, active_barrier),
        [contract_type, active_barrier]
    );

    if (full_history.length < ATOM_RECENT * 3) {
        return (
            <div className='digit-atoms'>
                <AtomicScan />
                <div className='smart-analysis-loading'>{localize('Gathering market data…')}</div>
            </div>
        );
    }

    const digits = readAtoms(full_history, digit_sides);
    // How many hits in a row each grey digit needs to turn green.
    const hits = hitsToGreen(full_history);
    const digits_check = checkAtomFlow(full_history, digit_sides);
    // Rise/Fall sides are read over the bot's N-tick contracts (entry T0 against exit TN), digits tick by tick.
    const side_history = contractHistory(full_history, contract_type, botTickDuration());
    const sides = contract_sides && readAtoms(side_history, contract_sides);
    const sides_check = contract_sides && checkAtomFlow(side_history, contract_sides);

    return (
        <div className='digit-atoms'>
            <AtomicScan />

            {sides && (
                <section className='digit-atoms__group'>
                    <h3>{SIDE_TITLES[contract_type]()}</h3>
                    <div className='digit-atoms__pair'>
                        {sides.atoms.map(atom => (
                            <AtomCard key={atom.key} atom={atom} wide />
                        ))}
                    </div>
                    <Reaction reading={sides} />
                    {sides_check && <CheckLine check={sides_check} />}
                </section>
            )}

            <section className='digit-atoms__group'>
                <h3>{localize('Digits')}</h3>
                <div className='digit-atoms__grid'>
                    {digits.atoms.map((atom, digit) => (
                        <AtomCard key={atom.key} atom={atom} hits={hits[digit]} />
                    ))}
                </div>
                <Reaction reading={digits} />
                <DigitSignalLine
                    green={gainingDigits(digits.atoms)}
                    signal={digitSignal(digits.atoms, contract_type, active_barrier)}
                    shown={contract_type === 'even_odd' || contract_type === 'over_under'}
                />
                <WarningLines warnings={signalWarnings(full_history, contract_type, active_barrier)} />
                <CheckLine check={digits_check} />
            </section>
        </div>
    );
});

export default DigitAtomsPanel;
