import { describe, expect, it } from 'vitest';
import { desktopAppReply } from '../desktop-apps';
describe('desktopAppReply', () => {
  it('answers desktop apps plainly and suggests the web version only as an offer', () => {
    const r = desktopAppReply('open microsoft excel')!;
    expect(r).toContain('cannot open it');
    expect(r).toContain('office.com');
    expect(r).toContain('I have not opened anything');
  });
  it('covers other phrasings and apps with no web version', () => {
    expect(desktopAppReply('Launch Excel.')).toContain('Microsoft Excel');
    expect(desktopAppReply('please open the notepad app')).toContain('Notepad');
    expect(desktopAppReply('open notepad')).not.toContain('office.com');
  });
  it('ignores everything else', () => {
    expect(desktopAppReply('open youtube')).toBeNull();
    expect(desktopAppReply('open excel file report.xlsx in google sheets')).toBeNull();
    expect(desktopAppReply('what is excel')).toBeNull();
  });
});
