# src/modules/tablet

- TURN GRILL ON on a held table reuses the RESTORE call (`grillLights` in `src/modules/tablet/actions.ts`): lights return to the saved original state and the claim is kept. Why: one restore path, so grill-on and Restore can never disagree.
