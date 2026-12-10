import React from 'react';
import { render } from '@testing-library/react';
import IconText from '../icon-text';

describe('IconText', () => {
    it('replaces emoji with SVG icons and keeps the text', () => {
        const { container } = render(<IconText text='✅ MATCH 7 — Win prob: 12% | ⚠️ wait' />);
        expect(container.textContent).toBe('MATCH 7 — Win prob: 12% | wait');
        expect(container.querySelectorAll('svg')).toHaveLength(2);
    });

    it('leaves plain text symbols alone', () => {
        const { container } = render(<IconText text='Bullish imbalance: 3↑ vs 1↓ → RISE' />);
        expect(container.textContent).toBe('Bullish imbalance: 3↑ vs 1↓ → RISE');
        expect(container.querySelector('svg')).toBeNull();
    });

    it('drops emoji it has no icon for', () => {
        const { container } = render(<IconText text='🦄 rare' />);
        expect(container.textContent).toBe('rare');
        expect(container.querySelector('svg')).toBeNull();
    });
});
