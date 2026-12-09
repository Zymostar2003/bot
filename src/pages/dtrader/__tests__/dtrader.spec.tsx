import React from 'react';
import { render, screen } from '@testing-library/react';
import DTrader, { getDTraderUrl } from '../dtrader';

describe('DTrader tab', () => {
    it('accepts only https addresses', () => {
        expect(getDTraderUrl('https://dtrader.example.com')).toBe('https://dtrader.example.com/');
        expect(getDTraderUrl('http://dtrader.example.com')).toBe('');
        expect(getDTraderUrl('javascript:alert(1)')).toBe('');
        expect(getDTraderUrl(undefined)).toBe('');
    });

    it('says when no DTrader site is configured', () => {
        render(<DTrader />);
        expect(screen.getByText('DTrader is not connected yet.')).toBeInTheDocument();
        expect(document.querySelector('iframe')).toBeNull();
    });
});
