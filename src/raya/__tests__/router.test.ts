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
