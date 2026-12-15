// The code path for routine page actions: click by name and type into a named field, and the refusals that send the
// step to the AI instead.
import { describe, expect, it } from 'vitest';
import { routeChain, routeCommand } from '../router';

describe('click and type by code', () => {
  it('parses a click on a name', () => {
    expect(routeCommand('click Item 42')).toEqual({ kind: 'click_text', text: 'Item 42' });
    expect(routeCommand('click the Send button')).toEqual({ kind: 'click_text', text: 'Send' });
    expect(routeCommand('click on Pricing')).toEqual({ kind: 'click_text', text: 'Pricing' });
  });

  it('refuses a place or a pronoun instead of guessing', () => {
    for (const text of ['click the first result', 'click it', 'click that link', 'click the menu', 'click 3'])
      expect(routeCommand(text)).toBeNull();
  });

  it('parses typing into a named field', () => {
    expect(routeCommand('type Ravi in Name')).toEqual({ kind: 'type_text', text: 'Ravi', field: 'Name' });
    expect(routeCommand('type ravi@example.com into Email')).toEqual({
      kind: 'type_text',
      text: 'ravi@example.com',
      field: 'Email',
    });
    expect(routeCommand('fill Email with ravi@example.com')).toEqual({
      kind: 'type_text',
      text: 'ravi@example.com',
      field: 'Email',
    });
  });

  it('keeps a chained request whole: the click is a step, not part of the search', () => {
    const chain = routeChain('search for cats and dogs then click the first result');
    expect(chain?.steps).toHaveLength(1);
    expect(chain?.rest).toBe('click the first result');
  });

  it('runs a named click and a typed field as steps in a chain', () => {
    const chain = routeChain('type Ravi in Name and type ravi@example.com in Email then click Send');
    expect(chain?.steps.map(s => s.kind)).toEqual(['type_text', 'type_text', 'click_text']);
    expect(chain?.rest).toBe('');
  });
});
