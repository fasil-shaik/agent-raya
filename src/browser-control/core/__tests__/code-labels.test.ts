import { describe, expect, it } from 'vitest';
import { looksLikeCode } from '../perception/layout';
describe('looksLikeCode', () => {
  it('flags stylesheet text that leaked into a label', () => {
    expect(looksLikeCode('.plsC5e{display:none;color:red}')).toBe(true);
    expect(looksLikeCode('a{color:red;margin:0} b{padding:1px;}')).toBe(true);
  });
  it('leaves real labels alone', () => {
    expect(looksLikeCode('Add to cart')).toBe(false);
    expect(looksLikeCode('Sign in: it is {free}; try it')).toBe(false);
  });
});
