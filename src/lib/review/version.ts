/**
 * Version of the credibility rules (docs/audit/IMPLEMENTATION_PLAN.md, U1 §2). Bump it when a rule changes so the
 * next workspace bootstrap re-runs the revalidation pass over saved records (settings.credibility_rules_version).
 */
// 2: negation after the term / "-free" / allergen cross-contact; scope of network-wide, footer and other-address rows on
//    every field; dated peer reasons; dates in stored text taken in the workspace zone; confirmation-date repair.
// 3: questions never presuppose an unconfirmed step (stored and hint questions guarded at read time; generated questions
//    only from confirmed steps); routing-instruction wording from src/lib/callprep.ts; brief scripts and next steps
//    rebuilt through the guarded path (docs/pilot/IMPLEMENTATION_PLAN.md decisions 6–7). Bump once for this pass.
export const CREDIBILITY_RULES_VERSION = 3;

/** settings key holding the rules version the stored review columns were computed with. */
export const RULES_VERSION_SETTING = "credibility_rules_version";
