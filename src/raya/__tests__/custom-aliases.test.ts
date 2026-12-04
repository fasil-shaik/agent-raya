import { afterEach, describe, expect, it } from 'vitest';
import { parseShortcutCommand } from '../custom-aliases';
import { routeCommand, setCustomAliases } from '../router';
afterEach(() => setCustomAliases({}));
describe('shortcut commands', () => {
  it('parses remember, forget and list', () => {
    expect(parseShortcutCommand('remember gk as keep.google.com')).toEqual({ kind: 'remember', name: 'gk', url: 'https://keep.google.com' });
    expect(parseShortcutCommand('Remember bank is https://example.com/login.')).toMatchObject({ kind: 'remember', name: 'bank' });
    expect(parseShortcutCommand('forget gk')).toEqual({ kind: 'forget', name: 'gk' });
    expect(parseShortcutCommand('show my shortcuts')).toEqual({ kind: 'list' });
  });
  it('refuses unsafe or reserved input and ignores other text', () => {
    expect(parseShortcutCommand('remember x as javascript:alert(1)')).toMatchObject({ kind: 'refused' });
    expect(parseShortcutCommand('remember tab as example.com')).toMatchObject({ kind: 'refused' });
    expect(parseShortcutCommand('remember to buy milk')).toBeNull();
    expect(parseShortcutCommand('remember my password is hunter2 ok')).toBeNull();
  });
  it('the router uses a shortcut, and it wins over a built-in', () => {
    expect(routeCommand('open gk')).toBeNull();
    setCustomAliases({ gk: 'https://keep.google.com', yt: 'https://music.youtube.com' });
    expect(routeCommand('open gk')).toEqual({ kind: 'navigate', url: 'https://keep.google.com', newTab: false });
    expect(routeCommand('open yt')).toMatchObject({ url: 'https://music.youtube.com' });
  });
});
