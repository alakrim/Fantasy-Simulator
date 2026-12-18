// The clock's one number (docs/02 §4): how many ticks make a year. It is a tuning value
// (`clock.ticksPerYear` in data/tuning/sim.json), read once when the simulation loads, with any
// overrides for this run (tools/tuning-overrides.mjs): a world runs on the clock it was loaded
// with, and a run with another clock is a new process. The yearly schedule (step.ts) was laid
// out on a 36-tick year; `atTick` places each part of it at the same point of a year of any length.

// @ts-ignore: plain JavaScript module
import { withOverrides } from '../../tools/tuning-overrides.mjs';
import sim from '../../data/tuning/sim.json' with { type: 'json' };

const read = (): number => {
  const p = (withOverrides('sim', sim) as { params: Record<string, { value: number; min: number; max: number }> }).params['clock.ticksPerYear'];
  if (!p) throw new Error('missing tuning value: clock.ticksPerYear');
  if (!Number.isInteger(p.value) || p.value < p.min || p.value > p.max) throw new Error(`clock.ticksPerYear must be a whole number from ${p.min} to ${p.max}`);
  return p.value;
};

/** Ticks in a year. */
export const TICKS_PER_YEAR: number = read();

/** The tick of the year that stands where tick `n` stands in a 36-tick year (0 ≤ n < 36). */
export const atTick = (n: number): number => Math.floor((n * TICKS_PER_YEAR) / 36);

/** The tick of the year a world is on: 0 .. TICKS_PER_YEAR - 1. */
export const tickOfYear = (tick: number): number => tick % TICKS_PER_YEAR;

/**
 * Where in the year a tick falls, in 24ths (0 = the start of spring), whatever the ticks per year:
 * the season the map draws and the date a chronicle entry carries (`term`).
 */
export const yearPart = (tick: number): number => Math.floor((tickOfYear(tick) * 24) / TICKS_PER_YEAR);
