// Seeded placeholder names (data/content/names.json). Names are content, not
// lore: the owner may replace the lists.

import { cursor } from './util.ts';

interface NameParts {
  order: 'given-first' | 'family-first';
  surnames: string[];
  given: string[];
  place: string[];
  placeSuffix: string[];
  regionSuffix: string[];
  orderFirst: string[];
  orderSecond: string[];
  companyFirst: string[];
  companySecond: string[];
}

import names from '../../data/content/names.json' with { type: 'json' };
export const NAMES: NameParts = names as NameParts;

/** How a full name is said: given name first, or family name first. */
export const nameOrder = (): 'given-first' | 'family-first' => NAMES.order ?? 'given-first';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function placeName(seed: number, kind: string, id: number, attempt = 0): string {
  const c = cursor(seed, 'NAME/place', kind, id, attempt);
  const a = c.pick(NAMES.place);
  let b = c.pick(NAMES.place);
  if (b === a) b = c.pick(NAMES.place);
  return `${a}${b.toLowerCase()}${c.pick(NAMES.placeSuffix)}`;
}

export function regionName(seed: number, id: number): string {
  const c = cursor(seed, 'NAME/region', id);
  return `${c.pick(NAMES.place)}${c.pick(NAMES.place).toLowerCase()}${c.pick(NAMES.regionSuffix)}`;
}

export function surname(seed: number, ...keys: (string | number)[]): string {
  return cursor(seed, 'NAME/surname', ...keys).pick(NAMES.surnames);
}

export function givenName(seed: number, ...keys: (string | number)[]): string {
  const c = cursor(seed, 'NAME/given', ...keys);
  return c.chance(35) ? cap(c.pick(NAMES.given)) : cap(c.pick(NAMES.given)) + c.pick(NAMES.given);
}

export function orderName(seed: number, ...keys: (string | number)[]): string {
  const c = cursor(seed, 'NAME/order', ...keys);
  const first = c.pick(NAMES.orderFirst);
  let second = c.pick(NAMES.orderSecond);
  while (second.split(' ').includes(first)) second = c.pick(NAMES.orderSecond); // no "Stone Stone Hall"
  return `${first} ${second}`;
}

export function companyName(seed: number, ...keys: (string | number)[]): string {
  const c = cursor(seed, 'NAME/company', ...keys);
  return `${c.pick(NAMES.companyFirst)} ${c.pick(NAMES.companySecond)}`;
}
