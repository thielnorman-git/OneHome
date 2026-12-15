import { describe, expect, it } from 'vitest';
import { placePopover } from '../../src/popoverPlacement.js';

const viewport = { width: 1000, height: 700 };
const panel = { width: 280, height: 300 };

describe('placePopover', () => {
  it('opens below the button with the right edges aligned', () => {
    expect(placePopover({ left: 600, right: 700, top: 100, bottom: 144 }, panel, viewport)).toEqual({
      left: 420,
      top: 150,
    });
  });

  it('opens above when there is no room below', () => {
    const pos = placePopover({ left: 600, right: 700, top: 560, bottom: 604 }, panel, viewport);
    expect(pos.top).toBe(560 - 6 - 300);
  });

  it('stays inside the viewport on the left, on the right and when nothing fits', () => {
    expect(placePopover({ left: 0, right: 60, top: 10, bottom: 54 }, panel, viewport).left).toBe(8);
    expect(placePopover({ left: 990, right: 1100, top: 10, bottom: 54 }, panel, viewport).left).toBe(712);
    const tall = placePopover({ left: 10, right: 90, top: 300, bottom: 344 }, { width: 280, height: 900 }, viewport);
    expect(tall.top).toBe(8);
  });
});
