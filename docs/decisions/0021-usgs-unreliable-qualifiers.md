# 0021: USGS readings with an unreliable qualifier count as unknown

Status: Accepted (October 25, 2026, in #13). Written up on 2026-12-19 from the issue where it was decided; the decision itself was made then.

## Context
USGS attaches qualifier codes to readings. Some only describe the data (provisional, regulated, discontinued); others mean the value can't be trusted (maintenance, flood damage, backwater, a rating still being developed, debris, dam failure, test data, "less than", "below minimum"). Verifying the Water Data v1 API (#13, PR #59) needed a rule for each code, and for codes the app has never seen.

## Decision
- `ICE`, `EQUIP` and `ESTIMATED` map to their own qualifiers.
- `MAINT`, `FLOOD`, `BACKWATER`, `RATINGDEV`, `DEBRIS`, `DAMFAILURE`, `TEST`, `LESSTHAN`, `BLWMIN`, any code not in the table, and any `approval_status` other than `Provisional` or `Approved` map to a disqualifying `unreliable` qualifier. Evaluation treats those readings as unknown.
- Unrecognized codes are logged so the table can be updated. Only codes listed as informational are dropped.

## Consequences
- A new USGS code can never let a doubtful value through.
- The table lives in `apps/api/src/adapters/usgs/qualifiers.ts` and `docs/DATA_SOURCES.md`.

## Outcome
- 2026-10-25: Built in #59 and kept; the mapping is still in `qualifiers.ts`. No unrecognized code is on record since.
