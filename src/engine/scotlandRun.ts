/**
 * Scotland Run Golf Club, Williamstown NJ — course configuration v1.
 * Pars and men's stroke index: GolfPass scorecard + GAP club directory (agree).
 * Men's ratings: supplied by the organizer, Nov 27, 2026 (CONFIRMED).
 * Women's ratings: GAP club directory (UNVERIFIED). Women's stroke index unknown: men's used.
 */
import type { Hole } from "./competition";

export const SCOTLAND_RUN_HOLES: Hole[] = [
  [5, 8], [4, 4], [4, 12], [3, 18], [4, 2], [4, 14], [4, 10], [4, 6], [3, 16],
  [5, 11], [4, 13], [4, 3], [3, 9], [4, 15], [3, 17], [4, 7], [4, 1], [5, 5],
].map(([par, strokeIndex], i) => ({ number: i + 1, par, strokeIndex }));

export interface TeeConfig {
  name: string;
  gender: "M" | "F";
  courseRating: number;
  slope: number;
  par: number;
  yards: number | null;
  verified: boolean;
}

export const SCOTLAND_RUN_TEES: TeeConfig[] = [
  { name: "Black", gender: "M", courseRating: 72.3, slope: 139, par: 71, yards: 6810, verified: true },
  { name: "Black/Blue", gender: "M", courseRating: 71.6, slope: 138, par: 71, yards: null, verified: true },
  { name: "Blue", gender: "M", courseRating: 71.1, slope: 136, par: 71, yards: 6516, verified: true },
  { name: "Blue/White", gender: "M", courseRating: 70.3, slope: 133, par: 71, yards: 6332, verified: true },
  { name: "White", gender: "M", courseRating: 69.5, slope: 131, par: 71, yards: 6138, verified: true },
  { name: "White/Green", gender: "M", courseRating: 68.1, slope: 128, par: 71, yards: 5854, verified: true },
  { name: "Green", gender: "M", courseRating: 66.9, slope: 123, par: 71, yards: 5554, verified: true },
  { name: "White", gender: "F", courseRating: 75.5, slope: 140, par: 71, yards: 6138, verified: false },
  { name: "Green", gender: "F", courseRating: 72.5, slope: 130, par: 71, yards: 5554, verified: false },
  { name: "Green/Red", gender: "F", courseRating: 70.7, slope: 127, par: 71, yards: null, verified: false },
  { name: "Red", gender: "F", courseRating: 69.4, slope: 122, par: 71, yards: 5010, verified: false },
];
