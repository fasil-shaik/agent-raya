// Recording a finished run as a skill: the mapping from what a run did to the steps a skill keeps, the command that
// asks for it, and the refusals.
import { describe, expect, it } from 'vitest';
import { parseSaveRunCommand, skippedPhrase, stepOf, stepsFromRun, stepsText } from '../record-skill';

const nav = (url: string) => ({ tool: 'navigate', input: { url } });
const scroll = (to: string) => ({ tool: 'scroll', input: { to } });

describe('recording a run as a skill', () => {
  it('records the steps a replay can do', () => {
    const out = stepsFromRun([
      { tool: 'snapshot', input: {} },
      nav('https://example.com/list'),
      { tool: 'scroll', input: { to: 'bottom' } },
      { tool: 'read', input: {} },
    ]);
    expect(out).toEqual({ steps: ['open https://example.com/list', 'scroll to the bottom'], skipped: [] });
    expect(stepsText(out.steps)).toBe('open https://example.com/list, then scroll to the bottom');
  });

  it('maps the navigation, tab and scroll shapes the layer uses', () => {
    expect(stepOf({ tool: 'navigate', input: { action: 'back' } })).toBe('go back');
    expect(stepOf({ tool: 'navigate', input: { action: 'reload' } })).toBe('reload');
    expect(stepOf({ tool: 'tabs', input: { action: 'open' } })).toBe('new tab');
    expect(stepOf({ tool: 'tabs', input: { action: 'open', url: 'https://a.test' } })).toBe('open https://a.test in a new tab');
    expect(stepOf({ tool: 'tabs', input: { action: 'close' } })).toBe('close tab');
    expect(stepOf({ tool: 'scroll', input: { by: { pages: 2 } } })).toBe('scroll down');
    expect(stepOf({ tool: 'scroll', input: { by: { px: -300 } } })).toBe('scroll up');
    // Ids and element targets mean nothing on a replay.
    expect(stepOf({ tool: 'tabs', input: { action: 'select', tabId: 4 } })).toBeNull();
    expect(stepOf({ tool: 'scroll', input: { to: { ref: 'e12' } } })).toBeNull();
  });

  it('names the actions a skill cannot replay, and does not repeat a step', () => {
    const out = stepsFromRun([
      nav('https://shop.test/'),
      { tool: 'click', input: { target: { ref: 'e3' } } },
      { tool: 'type', input: { text: 'lamp' } },
      { tool: 'click', input: { target: { ref: 'e9' } } },
      nav('https://shop.test/'),
    ]);
    expect(out.steps).toEqual(['open https://shop.test/']);
    expect(out.skipped).toEqual(['click', 'type']);
  });

  it('parses the save command, and asks for a name when it is missing', () => {
    expect(parseSaveRunCommand('save this as a skill lists')).toEqual({ kind: 'save', name: 'lists' });
    expect(parseSaveRunCommand('Save that run as a skill price-check.')).toEqual({ kind: 'save', name: 'price-check' });
    expect(parseSaveRunCommand('remember this as skill morning')).toEqual({ kind: 'save', name: 'morning' });
    expect(parseSaveRunCommand('save this as a skill')).toMatchObject({ kind: 'refused' });
    expect(parseSaveRunCommand('save skill morning: open gmail')).toBeNull();
    expect(parseSaveRunCommand('open the list')).toBeNull();
  });

  it('says which actions stopped the save, in plain words', () => {
    expect(skippedPhrase(['click'])).toBe('clicked on the page');
    expect(skippedPhrase(['click', 'type'])).toBe('clicked on the page and typed into a field');
    expect(skippedPhrase(['click', 'type', 'fill_form'])).toBe('clicked on the page, typed into a field and filled in a form');
    expect(skippedPhrase([])).toBe('');
  });
});
