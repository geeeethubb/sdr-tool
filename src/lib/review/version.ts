/**
 * Version of the credibility rules (docs/audit/IMPLEMENTATION_PLAN.md, U1 §2). Bump it when a rule changes so the
 * next workspace bootstrap re-runs the revalidation pass over saved records (settings.credibility_rules_version).
 */
// 2: negation after the term / "-free" / allergen cross-contact; scope of network-wide, footer and other-address rows on
//    every field; dated peer reasons; dates in stored text taken in the workspace zone; confirmation-date repair.
export const CREDIBILITY_RULES_VERSION = 2;

/** settings key holding the rules version the stored review columns were computed with. */
export const RULES_VERSION_SETTING = "credibility_rules_version";
