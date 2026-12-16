import { describe, expect, it } from 'vitest';
import {
  clampPageIndex,
  computeGridPageSize,
  computeListPageSize,
  resolveSwipeDirection,
  slicePage,
} from '../../src/pagedLayout.js';

describe('pagedLayout', () => {
  it('computes columns, rows, and perPage from container dimensions', () => {
    // 1920x1080 card-stage usable area (~1788 x 940)
    const fhd = computeGridPageSize({
      width: 1788,
      height: 940,
      minItemWidth: 440,
      itemHeight: 280,
      gap: 16,
      maxColumns: 3,
      pagerHeight: 58,
    });
    expect(fhd.columns).toBe(3);
    expect(fhd.rows).toBe(3);
    expect(fhd.perPage).toBe(9);

    // 1366x768 card-stage usable area (~1234 x 640)
    const hd = computeGridPageSize({
      width: 1234,
      height: 640,
      minItemWidth: 440,
      itemHeight: 280,
      gap: 16,
      maxColumns: 3,
      pagerHeight: 58,
    });
    expect(hd.columns).toBe(2);
    expect(hd.rows).toBe(2);
    expect(hd.perPage).toBe(4);
  });

  it('uses safe fallbacks before ResizeObserver has measured', () => {
    const fallback = computeGridPageSize({
      width: 0,
      height: 0,
      minItemWidth: 340,
      itemHeight: 240,
      gap: 14,
      maxColumns: 3,
      fallbackColumns: 2,
      fallbackPerPage: 4,
    });
    expect(fallback).toEqual({ columns: 2, rows: 2, perPage: 4 });
  });

  it('respects minColumns and maxColumns bounds', () => {
    const clamped = computeGridPageSize({
      width: 3000,
      height: 300,
      minItemWidth: 200,
      itemHeight: 220,
      gap: 12,
      minColumns: 2,
      maxColumns: 3,
    });
    expect(clamped.columns).toBe(3);
    expect(clamped.rows).toBe(1);
    expect(clamped.perPage).toBe(3);
  });

  it('computes single-column list page size with fallback', () => {
    expect(computeListPageSize({ height: 0, itemHeight: 60, fallbackPerPage: 5 })).toBe(5);
    expect(computeListPageSize({ height: 500, itemHeight: 64, gap: 8, pagerHeight: 56 })).toBe(6);
  });

  it('clamps page indices and slices items cleanly', () => {
    const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    expect(clampPageIndex(-3, items.length, 4)).toEqual({ page: 0, totalPages: 2 });
    expect(clampPageIndex(9, items.length, 4)).toEqual({ page: 1, totalPages: 2 });
    expect(clampPageIndex(0, 0, 4)).toEqual({ page: 0, totalPages: 1 });

    expect(slicePage(items, 0, 4)).toEqual({
      page: 0,
      totalPages: 2,
      start: 0,
      end: 4,
      pageItems: ['a', 'b', 'c', 'd'],
    });
    expect(slicePage(items, 1, 4)).toEqual({
      page: 1,
      totalPages: 2,
      start: 4,
      end: 7,
      pageItems: ['e', 'f', 'g'],
    });
  });

  it('detects horizontal swipes while ignoring vertical scrolling gestures', () => {
    expect(resolveSwipeDirection(-80, 10)).toBe(1);
    expect(resolveSwipeDirection(80, -12)).toBe(-1);
    expect(resolveSwipeDirection(-30, 5)).toBe(0);
    expect(resolveSwipeDirection(-60, 70)).toBe(0);
  });
});
