import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import {
    ATOM_CHECK_AHEAD,
    ATOM_CHECK_MIN_SAMPLES,
    ATOM_RECENT,
    atomSides,
    checkAtomFlow,
    readAtoms,
    TAtom,
    TAtomCheck,
    TAtomReading,
} from '@/utils/smart-analysis/digit-atoms';
import { localize } from '@deriv-com/translations';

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

const AtomCard = ({ atom, wide }: { atom: TAtom; wide?: boolean }) => (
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
    </div>
);

const Reaction = ({ reading }: { reading: TAtomReading }) => {
    const { taker, giver } = reading;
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
        return <div className='smart-analysis-loading'>{localize('Gathering market data…')}</div>;
    }

    const digits = readAtoms(full_history, digit_sides);
    const digits_check = checkAtomFlow(full_history, digit_sides);
    const sides = contract_sides && readAtoms(full_history, contract_sides);
    const sides_check = contract_sides && checkAtomFlow(full_history, contract_sides);

    return (
        <div className='digit-atoms'>
            <p className='digit-atoms__intro'>
                {localize(
                    'Last {{ticks}} ticks. Each side is an atom; its fair share of ticks is neutral. e⁻ is how many ticks it holds above (+) or below (−) that share. Gaining or losing compares the latest {{recent}} ticks with the ones before them; dots on the orbit are its ticks among those {{recent}}.',
                    { ticks: digits.ticks.toLocaleString(), recent: ATOM_RECENT }
                )}
            </p>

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
                    {digits.atoms.map(atom => (
                        <AtomCard key={atom.key} atom={atom} />
                    ))}
                </div>
                <Reaction reading={digits} />
                <CheckLine check={digits_check} />
            </section>

            <p className='digit-atoms__note'>
                {localize(
                    'The two check lines score this reading on the same ticks: how often a side flagged as gaining (losing) then beat (fell short of) its fair share over the next {{ahead}} ticks, next to how often any side does. Deriv digits are random, so expect the two to sit close together; trust a side only when its rate stays clearly above chance across markets and days.',
                    { ahead: ATOM_CHECK_AHEAD }
                )}
            </p>
        </div>
    );
});

export default DigitAtomsPanel;
