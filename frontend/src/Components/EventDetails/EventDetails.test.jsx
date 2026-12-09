import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import EventDetails from './EventDetails';

describe('EventDetails', () => {
  it('renders pull request descriptions as GitHub-flavored Markdown', () => {
    render(
      <EventDetails
        event={{
          id: 'event-1',
          type: 'pull_request',
          number: 42,
          pullRequestAuthor: 'alice',
          bodySnippet: '## Purpose\n\nFixes **#12** and `bug`.\n\n- Add coverage',
        }}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText('PR created by: alice')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Purpose' }).tagName).toBe('H2');
    expect(screen.getByText('#12').tagName).toBe('STRONG');
    expect(screen.getByText('bug').tagName).toBe('CODE');
    expect(screen.getByRole('listitem').textContent).toBe('Add coverage');
  });
});
