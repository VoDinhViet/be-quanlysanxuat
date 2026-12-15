import { containsPattern } from './search.js';

describe('containsPattern', () => {
  it('wraps a plain keyword in wildcards', () => {
    expect(containsPattern('khung may')).toBe('%khung may%');
  });

  it.each([
    ['%', '%\\%%'],
    ['_', '%\\_%'],
    ['a\\b', '%a\\\\b%'],
    ['50%_off', '%50\\%\\_off%'],
  ])('escapes the LIKE wildcards in %s', (keyword, pattern) => {
    expect(containsPattern(keyword)).toBe(pattern);
  });
});
