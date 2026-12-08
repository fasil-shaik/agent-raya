// Crew prototype (OFF by default). The Lookout decides in plain code first. Only when code cannot decide does it say
// 'unsure', and only then would a small model be asked.
export interface Expect {
  urlIncludes?: string;
  textPresent?: string;
  elementExists?: boolean;
}
export interface Seen {
  url: string;
  text: string;
  elementFound?: boolean;
}
export type Verdict = { verdict: 'pass' | 'fail' | 'unsure'; why: string };

export function lookout(expect: Expect, seen: Seen): Verdict {
  const checks: Array<[string, boolean | undefined]> = [];
  if (expect.urlIncludes !== undefined) checks.push([`URL contains "${expect.urlIncludes}"`, seen.url.includes(expect.urlIncludes)]);
  if (expect.textPresent !== undefined) checks.push([`text "${expect.textPresent}" is on the page`, seen.text.toLowerCase().includes(expect.textPresent.toLowerCase())]);
  if (expect.elementExists !== undefined) checks.push(['the element exists', seen.elementFound === undefined ? undefined : seen.elementFound === expect.elementExists]);
  if (!checks.length) return { verdict: 'unsure', why: 'nothing checkable by code' };
  const bad = checks.find(([, ok]) => ok === false);
  if (bad) return { verdict: 'fail', why: `${bad[0]} is not true` };
  if (checks.some(([, ok]) => ok === undefined)) return { verdict: 'unsure', why: 'code could not see the element' };
  return { verdict: 'pass', why: checks.map(c => c[0]).join('; ') };
}
