/**
 * Adaptive Experience: types shared by the decision engine and any app that uses it.
 *
 * Application-independent (reusable SignalRung platform code): nothing in src/platform may import app code.
 * An app supplies a registry of components, the viewer's permissions and current contexts, and per-component
 * factor values; the engine decides which components to show and in what order, with reasons.
 */

/** The ranking factors. Weights come from versioned configuration; they are hypotheses, not facts. */
export type Factor = "context" | "historical" | "recent" | "role" | "predicted" | "daytime" | "discovery";
export const FACTORS: Factor[] = ["context", "historical", "recent", "role", "predicted", "daytime", "discovery"];
/** Factors learned from behavior: scaled by profile confidence, so a new user's list follows context and defaults. */
export const BEHAVIORAL: Factor[] = ["historical", "recent", "predicted"];

export interface RegistryEntry {
  feature_key: string;
  display: string;
  component: string;
  route: string | null;
  kind: "card" | "tile";
  surfaces: string[];
  required_permission: string;
  club_feature: string | null;
  /** Any one of these contexts makes it eligible; empty = any context. */
  eligible_contexts: string[];
  default_priority: number;
  mandatory: boolean;
  pinnable: boolean;
  dismissible: boolean;
  reorderable: boolean;
  /** Betting and the exchange: never ranked by behavior, discovery or AI; shown as an obligation or when pinned. */
  wagering: boolean;
  /** New components that exist only in the personalized experience; the standard one stays exactly as it was. */
  personalized_only: boolean;
  measure_events: string[];
  active: boolean;
}

export interface Preferences {
  enabled: boolean;
  pinned: string[];
  manual_order: string[];
  /** key -> ISO time it stays hidden until, or null for "until I show it again". */
  dismissed: Record<string, string | null>;
  updated_at?: string | null;
}
export const NO_PREFERENCES: Preferences = { enabled: true, pinned: [], manual_order: [], dismissed: {} };

export interface DecisionConfig {
  weights: Record<Factor, number>;
  /** Scores in the same band of this many points keep their previous order (no jitter from small changes). */
  score_bucket: number;
  /** An unchanged situation keeps the last order for this long. */
  reuse_hours: number;
  /** Right after a decision the order holds even if the situation changed (the golfer may still be on the screen). */
  hold_minutes?: number;
}

/** What the app knows about one component right now. Values are 0..1. */
export interface Assessment {
  factors: Partial<Record<Factor, number>>;
  /** Reason codes for the explanation, most important first. */
  reasons: string[];
}

export interface DecisionInput {
  decisionId: string;
  surface: string;
  /** false = the standard experience (personalization off, for any reason). */
  personalized: boolean;
  registry: RegistryEntry[];
  prefs: Preferences;
  config: DecisionConfig;
  configVersion: number | null;
  /** Permissions the viewer holds right now (from roles and records, never inferred from behavior). */
  permissions: ReadonlySet<string>;
  /** Contexts true right now (from authoritative state). */
  contexts: ReadonlySet<string>;
  clubFeature: (key: string) => boolean;
  assess: (key: string) => Assessment;
  /** 0..1: how much behavioral factors may count (0 until there is a profile). */
  profileConfidence?: number;
  /** The last decision shown. `since` = when its order was first set up (held views don't renew it). */
  previous?: { signature: string | null; order: string[]; created_at: string; since?: string | null } | null;
  now: Date;
}

export type Band = "mandatory" | "pinned" | "yours" | "ranked" | "default";

export interface DecidedItem {
  key: string;
  position: number;
  band: Band;
  score: number;
  reasons: string[];
  kind: "card" | "tile";
}

export interface Decision {
  decisionId: string;
  surface: string;
  personalized: boolean;
  configVersion: number | null;
  items: DecidedItem[];
  order: string[];
  /** Components left out on purpose, and why (for the Explorer and the customize screen). */
  left_out: { key: string; why: string }[];
  signature: string;
  reused: boolean;
  /** When this order was first set up (kept across reused views). */
  since: string;
  tags: string[];
}
