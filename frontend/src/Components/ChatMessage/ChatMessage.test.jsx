import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ChatMessage from './ChatMessage';

const aiMessage = (overrides = {}) => ({
  role: 'ai',
  messageId: 'msg-1',
  text: '**bold** response',
  mode: 'rag',
  sources: [],
  ...overrides,
});

describe('ChatMessage', () => {
  it('renders AI markdown with GFM formatting', () => {
    render(<ChatMessage message={aiMessage({ text: '**bold** and `code`' })} />);

    expect(screen.getByText('bold').tagName).toBe('STRONG');
    expect(screen.getByText('code').tagName).toBe('CODE');
  });

  it('toggles the RAG source chunk preview', () => {
    const message = aiMessage({
      sources: [{ path: 'src/index.js', startLine: 1, endLine: 5, snippet: 'const x = 1;' }],
    });

    render(<ChatMessage message={message} />);

    expect(screen.queryByText('const x = 1;')).toBeNull();

    fireEvent.click(screen.getByText(/src\/index\.js:1-5/));
    expect(screen.getByText('const x = 1;')).toBeTruthy();

    fireEvent.click(screen.getByText(/src\/index\.js:1-5/));
    expect(screen.queryByText('const x = 1;')).toBeNull();
  });

  it('opens the report box and submits feedback', async () => {
    const onFeedback = vi.fn().mockResolvedValue({});
    render(<ChatMessage message={aiMessage()} onFeedback={onFeedback} />);

    expect(screen.queryByText(/report issue to train/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /thumbs down/i }));
    expect(screen.getByText(/report issue to train/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /wrong or inaccurate/i }));
    fireEvent.change(screen.getByPlaceholderText(/what was wrong/i), {
      target: { value: 'The answer missed the README section.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit report/i }));

    await waitFor(() => {
      expect(onFeedback).toHaveBeenCalledWith('msg-1', 'down', {
        reason: 'Wrong or inaccurate',
        report: 'The answer missed the README section.',
      });
    });
    await waitFor(() => {
      expect(screen.queryByText(/report issue to train/i)).toBeNull();
    });
  });
});
