import { isDeepStrictEqual } from 'node:util';

type Cart = {orders:string[]; inventory:number};
type Case = {key?:string; ids:string[]; interruptions?:number[]; expected:Cart; actual:Cart; passed:boolean};

export function emptyScore() {
  const counts = () => ({passed:0, extraOrders:0, excessDebits:0});
  return {cases:0, before:counts(), after:counts(), corrected:0, regressed:0};
}

function impact(c: Case) {
  const {actual, expected} = c;
  return {
    extraOrders: Math.max(0, actual.orders.length - expected.orders.length),
    excessDebits: Math.max(0, expected.inventory - actual.inventory)
  };
}

type Score = ReturnType<typeof emptyScore>;

function record(totals: Score['before'], item: Case) {
  if (isDeepStrictEqual(item.expected,item.actual) !== item.passed)
    throw Error('Verdict disagrees with observed cart');
  const {extraOrders,excessDebits} = impact(item);
  totals.passed += Number(item.passed);
  totals.extraOrders += extraOrders;
  totals.excessDebits += excessDebits;
}

function identity(item: Case) {
  return JSON.stringify([item.key,item.ids,item.interruptions ?? [],item.expected]);
}

// Compare only generated traces. The repair suite can contain a separate reduced case.
export function compare(score:Score, before:Case[], after:Case[], seen:Set<string>) {
  const byKey = new Map<string,Case>();
  for (const item of after) {
    if (!item.key) continue;
    if (byKey.has(item.key)) throw Error('Duplicate candidate input');
    byKey.set(item.key,item);
  }
  for (const item of before) {
    if (!item.key) continue;
    const other = byKey.get(item.key);
    if (!other || identity(item)!==identity(other)) throw Error('Unmatched input');
    if (seen.has(item.key)) throw Error('Repeated discovery input');
    seen.add(item.key);
    record(score.before,item);
    record(score.after,other);
    score.cases++;
    score.corrected += Number(!item.passed && other.passed);
    score.regressed += Number(item.passed && !other.passed);
  }
}
