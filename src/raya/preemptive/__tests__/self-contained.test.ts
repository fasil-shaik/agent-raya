import { describe, expect, it } from 'vitest';
import { isSelfContained } from '../self-contained';

describe('isSelfContained', () => {
  it('lets a question that carries its own context start early', () => {
    for (const text of [
      'What is the capital of France, and how many people live there?',
      'Explain how a transformer attention head works.',
      'Convert 40 degrees Celsius to Fahrenheit.',
      'Write a haiku about the monsoon in Hyderabad.',
    ])
      expect(isSelfContained(text), text).toBe(true);
  });

  it('refuses a draft that points at the page, however it points', () => {
    for (const text of [
      'Summarise this page.',
      'What does this page say about refunds?',
      'summarise this',
      'Translate the article into Telugu',
      'What is the price on this site?',
      'Summarise it in three lines',
      'What does it say here?',
      'Explain that one',
    ])
      expect(isSelfContained(text), text).toBe(false);
  });

  it('refuses a draft that asks for an action on the page', () => {
    for (const text of [
      'Click the sign in button',
      'Open my GitHub notifications',
      'Search for noise cancelling headphones under 20000 rupees',
      'Book a table for four at 7pm',
      'Fill the form with my details',
    ])
      expect(isSelfContained(text), text).toBe(false);
  });

  it('treats an empty draft as nothing to start', () => {
    expect(isSelfContained('')).toBe(false);
    expect(isSelfContained('   ')).toBe(false);
  });
});
