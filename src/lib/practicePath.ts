// Advisory, deterministic curriculum policy. Never changes mastery or difficulty.
import type { EquationFamily } from "./independentCheck";
import type { FamilyProgress } from "./masteryEvidence";
import type { ErrorPattern } from "./reviewCheck";
import { STARTER_VARIANTS } from "./practiceStarters";

export const PATH_VERSION = "linear-path-v1";
export const PREREQUISITES: Record<EquationFamily, readonly EquationFamily[]> = {
  addition: [], multiplication: [], two_step: ["addition", "multiplication"],
};
export type PracticeReason =
  | "foundation_retry" | "possible_foundation_gap" | "skill_retry"
  | "foundation_refresh" | "skill_refresh" | "foundation_unchecked"
  | "foundation_evidence" | "build_skill" | "challenge";
export type PracticeRecommendation = {
  version: typeof PATH_VERSION; goal: EquationFamily; family: EquationFamily;
  action: "review" | "practice" | "challenge"; reason: PracticeReason; variant: number;
};
const FOCUS: Record<ErrorPattern, EquationFamily> = {
  constant_same_direction: "addition",
  constant_removed_one_side: "addition",
  constant_not_removed: "addition",
  coefficient_not_removed: "multiplication",
  coefficient_multiplied: "multiplication",
};

// A current successful check/review permits a recommendation to try the next
// concept. It is deliberately weaker than the separate three-session challenge gate.
const hasRecentSuccess = (p: FamilyProgress) =>
  p.status === "consistent" ||
  (p.status === "building" && (p.spacedPasses > 0 || p.lastReview === "passed" || p.lastReview === "recovery_passed"));

export function recommendPractice(families: readonly FamilyProgress[], focus?: ErrorPattern, now=Date.now()): PracticeRecommendation | null {
  const goal = "two_step";
  const byFamily = new Map(families.map(p => [p.family, p]));
  const target = byFamily.get(goal);
  const foundations = PREREQUISITES[goal].map(family => byFamily.get(family));
  if (!Number.isFinite(now) || families.length !== 3 || byFamily.size !== 3 || !target || foundations.some(p => !p)) return null;
  const prerequisites = foundations as FamilyProgress[];
  const suggested = target.status === "review_needed" && focus ? FOCUS[focus] : undefined;
  const make = (p: FamilyProgress, reason: PracticeReason): PracticeRecommendation => ({
    version: PATH_VERSION, goal, family: p.family, reason,
    variant: ((Math.floor(now/86_400_000)%STARTER_VARIANTS)+STARTER_VARIANTS)%STARTER_VARIANTS,
    action: p.reviewDue ? "review" : reason === "challenge" ? "challenge" : "practice",
  });
  // Direct, recent failure takes precedence over an inferred gap. Stable ties:
  // due recovery first, then repeated direct difficulty, then a matching observed error, then curriculum order.
  const failed = prerequisites.filter(p => p.status === "review_needed").sort((a,b) =>
    Number(b.reviewDue) - Number(a.reviewDue) ||
    Number(b.gapEvidence === "repeated_difficulty") - Number(a.gapEvidence === "repeated_difficulty") ||
    Number(b.family === suggested) - Number(a.family === suggested));
  if (failed[0]) return make(failed[0], "foundation_retry");

  const possibleGap = prerequisites.find(p => p.family === suggested && !hasRecentSuccess(p));
  if (possibleGap) return make(possibleGap, "possible_foundation_gap");

  if (target.status === "review_needed") return make(target, "skill_retry");
  const stale = prerequisites.filter(p => p.status === "review_due");
  if (stale[0]) return make(stale[0], "foundation_refresh");
  if (target.status === "review_due") return make(target, "skill_refresh");

  // Do not retroactively invalidate advanced evidence because separate
  // foundation checks are absent. No inferred cross-family mastery either.
  if (target.status === "consistent") return make(target, "challenge");
  const missing = prerequisites.find(p => p.status === "not_yet_checked");
  if (missing) return make(missing, "foundation_unchecked");
  const building = prerequisites.find(p => !hasRecentSuccess(p));
  if (building) return make(building, "foundation_evidence");
  return make(target, "build_skill");
}
