import { describe, expect, it } from 'vitest';
import { routeChain } from '../router';

// Phrases that look like commands but are questions, content requests or multi-step AI work. Code must not take them.
const MEANS_SOMETHING_ELSE = [
  'go back to the part where he talks about taxes',
  'what does reload mean in React',
  'scroll through the reviews and tell me the average rating',
  'open the pod bay doors',
  'close the deal with the vendor and email them',
  'new tab page design ideas',
  'forward this email to my boss',
  'switch to the next topic in my notes',
  'copy the second paragraph into a new document',
  'mute the noisy people in this discussion thread',
  'open my mail and delete the spam',
  'back up my files to google drive',
  'reload the cart and check the total price',
  'tell me what is on youtube today',
];

describe('router false positives', () => {
  for (const text of MEANS_SOMETHING_ELSE) {
    it(`leaves to the AI: ${text}`, () => {
      expect(routeChain(text)).toBeNull();
    });
  }
});

describe('router partial takes (intended)', () => {
  it('runs the leading explicit step and leaves the rest to the AI', () => {
    expect(routeChain('search for the cheapest flight to Delhi and book it')?.rest).toBe('book it');
    expect(routeChain('play the video and summarize it')?.rest).toBe('summarize it');
  });
});
