import React from 'react';
import { render, screen } from '@testing-library/react';
import SummaryProgress from './SummaryProgress';

describe('SummaryProgress', () => {
    it('reads the transcript over placeholder lines before any text arrives', () => {
        render(<SummaryProgress hasText={false}><p>never shown</p></SummaryProgress>);
        expect(screen.getByRole('status').textContent).toBe('Reading the transcript…');
        expect(screen.getByTestId('summary-skeleton')).toBeTruthy();
        expect(screen.queryByText('never shown')).toBeNull();
    });

    it('counts the local model load down while it loads', () => {
        render(<SummaryProgress hasText={false} modelLoad={{ estimatedMs: 4000, startedAt: Date.now() }} />);
        expect(screen.getAllByRole('status')[0].textContent).toMatch(/Loading the local AI model · about \d s left/);
        expect(screen.getByTestId('summary-skeleton')).toBeTruthy();
    });

    it('swaps the placeholders for the streamed text and says it is writing', () => {
        render(
            <SummaryProgress hasText modelLoad={{ estimatedMs: 4000, startedAt: Date.now() }}>
                <p>We agreed to ship on Friday.</p>
            </SummaryProgress>,
        );
        expect(screen.getByRole('status').textContent).toBe('Writing the summary…');
        expect(screen.getByText('We agreed to ship on Friday.')).toBeTruthy();
        expect(screen.queryByTestId('summary-skeleton')).toBeNull();
    });
});
