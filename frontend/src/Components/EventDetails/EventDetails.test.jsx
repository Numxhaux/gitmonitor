import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import EventDetails from './EventDetails';

afterEach(cleanup);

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
  it('closes on Escape but not on another key', () => {
    const onClose = vi.fn();
    render(<EventDetails event={{ id: 'event-1', type: 'push' }} onClose={onClose} />);

    const close = screen.getByRole('button', { name: 'Close' });
    fireEvent.keyDown(close, { key: 'ArrowDown' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(close, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('labels the modal, contains keyboard focus and returns focus when closed', () => {
    function Launcher() {
      const [isOpen, setIsOpen] = useState(false);
      return (
        <>
          <button onClick={() => setIsOpen(true)}>Open event</button>
          <EventDetails
            event={isOpen ? { id: 'event-1', type: 'push', changedFiles: ['README.md'] } : null}
            onClose={() => setIsOpen(false)}
          />
        </>
      );
    }

    render(<Launcher />);
    const opener = screen.getByRole('button', { name: 'Open event' });
    opener.focus();
    fireEvent.click(opener);

    const dialog = screen.getByRole('dialog', { name: 'Push Event' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.contains(document.activeElement)).toBe(true);
    const close = within(dialog).getByRole('button', { name: 'Close' });
    const search = within(dialog).getByRole('searchbox');
    close.focus();
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(search);
    fireEvent.keyDown(search, { key: 'Tab' });
    expect(document.activeElement).toBe(close);

    fireEvent.keyDown(close, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});
