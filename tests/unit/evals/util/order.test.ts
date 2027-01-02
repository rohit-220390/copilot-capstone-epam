import { compareNatural, sortedUnique } from '../../../../src/evals/util/order.js';

describe('compareNatural', () => {
  it('orders digit runs numerically and other text by code unit', () => {
    expect(['AC-10', 'AC-2', 'AC-1', 'DR-001', 'AC-02'].sort(compareNatural)).toEqual(['AC-1', 'AC-2', 'AC-02', 'AC-10', 'DR-001']);
    expect(['b', 'B', 'a'].sort(compareNatural)).toEqual(['B', 'a', 'b']);
  });

  it('is a total order that returns zero only for equal strings', () => {
    expect(compareNatural('x1', 'x1')).toBe(0);
    expect(compareNatural('x', 'x1')).toBeLessThan(0);
    expect(Math.sign(compareNatural('AC-2', 'AC-02'))).toBe(-Math.sign(compareNatural('AC-02', 'AC-2')));
  });
});

describe('sortedUnique', () => {
  it('removes duplicates and sorts naturally', () => {
    expect(sortedUnique(['R-10', 'R-2', 'R-10'])).toEqual(['R-2', 'R-10']);
  });
});
