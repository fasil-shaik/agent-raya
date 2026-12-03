import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveAddress, routeCommand } from '../router';

const cases = JSON.parse(readFileSync(`${__dirname}/../../../rust/oracles/router.cases.json`, 'utf8')) as Array<{ input: string; route: unknown }>;

describe('routeCommand', () => {
  it('matches the recorded cases', () => {
    for (const c of cases) expect(routeCommand(c.input), c.input).toEqual(c.route);
  });
  it('sends explicit navigation to code', () => {
    expect(routeCommand('go to youtube.com')).toEqual({ kind: 'navigate', url: 'https://youtube.com', newTab: false });
    expect(routeCommand('Open the GitHub website, please')).toEqual({ kind: 'navigate', url: 'https://github.com', newTab: false });
  });
  it('leaves ambiguous and multi-step requests to the model', () => {
    for (const t of ['open my email', 'go to youtube.com and search cats', 'what is the capital of France', 'open the pricing page', 'search for cats and click the first result', 'youtube'])
      expect(routeCommand(t), t).toBeNull();
  });
  it('never routes dangerous or doubtful addresses', () => {
    for (const a of ['javascript:alert(1)', 'chrome://settings', 'file:///etc/passwd', 'https://user@evil.com', 'report.pdf', 'gооgle.com', 'data:text/html,x'])
      expect(resolveAddress(a), a).toBeNull();
  });
});

import { routeChain } from '../router';

describe('routeChain', () => {
  const nav = (url: string) => ({ kind: 'navigate', url, newTab: false });
  const search = (engine: string, query: string, url: string) => ({ kind: 'search', url, engine, query, newTab: false });

  it("handles Fasil's chained request: two steps by code, the rest for the AI", () => {
    expect(routeChain('open YouTube, search Salaar trailer, play it')).toEqual({
      steps: [nav('https://www.youtube.com'), search('youtube', 'Salaar trailer', 'https://www.youtube.com/results?search_query=Salaar%20trailer')],
      rest: 'play it',
    });
    expect(routeChain('open youtube and search salaar trailer on youtube then play it')).toEqual({
      steps: [nav('https://www.youtube.com'), search('youtube', 'salaar trailer', 'https://www.youtube.com/results?search_query=salaar%20trailer')],
      rest: 'play it',
    });
  });
  it('runs everything by code when every step is explicit', () => {
    const c = routeChain('go to github.com and then open a new tab and go to localhost:3000');
    expect(c?.rest).toBe('');
    expect(c?.steps.length).toBe(3);
  });
  it('keeps a search whole when "and" is part of the query', () => {
    expect(routeChain('search salt and pepper')?.steps).toEqual([search('google', 'salt and pepper', 'https://www.google.com/search?q=salt%20and%20pepper')]);
    expect(routeChain('search cats and click the first result')).toEqual({
      steps: [search('google', 'cats', 'https://www.google.com/search?q=cats')],
      rest: 'click the first result',
    });
  });
  it('sends everything to the AI when the first clause is not a command', () => {
    for (const t of ['what is on this page, then open youtube', 'summarise this and go to youtube', 'play it', 'open my email and reply', 'open the pricing page then click buy'])
      expect(routeChain(t), t).toBeNull();
  });
  it('never turns a doubtful name or address into a step', () => {
    expect(routeChain('open youtube and go to javascript:alert(1)')).toEqual({ steps: [nav('https://www.youtube.com')], rest: 'go to javascript:alert(1)' });
    expect(routeChain('open report.pdf and read it')).toBeNull();
  });
});

describe('Google site names', () => {
  it('routes spreadsheets, sheets, docs, slides and friends to fixed addresses', () => {
    const url = (t: string) => (routeCommand(t) as { url: string } | null)?.url;
    expect(url('navigate to spreadsheets')).toBe('https://docs.google.com/spreadsheets');
    expect(url('open google sheets')).toBe('https://docs.google.com/spreadsheets');
    expect(url('open google docs')).toBe('https://docs.google.com/document');
    expect(url('open slides')).toBe('https://docs.google.com/presentation');
    expect(url('open keep')).toBe('https://keep.google.com');
    expect(url('open google')).toBe('https://www.google.com');
  });
});
