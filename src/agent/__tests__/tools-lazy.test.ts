import { describe, expect, it } from 'vitest';
import { lazyToolsOff } from '../tools';

describe('lazyToolsOff', () => {
  it('drops the three on-demand tools for a plain question', () => {
    expect(lazyToolsOff('What is the main heading of this page?').sort()).toEqual(['fill_form', 'handle_dialog', 'hover']);
  });
  it('keeps fill_form for form tasks, hover for menus, handle_dialog for popups', () => {
    expect(lazyToolsOff('Fill the contact form with name Ravi')).not.toContain('fill_form');
    expect(lazyToolsOff('open the Products menu')).not.toContain('hover');
    expect(lazyToolsOff('close the popup')).not.toContain('handle_dialog');
  });
});
