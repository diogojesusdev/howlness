# pr-names

Goal: GitHub people are shown as "Given Surname" with no stray commas, everywhere (PR header, comments, threads).

- Investigation: `userLabel` (apps/desktop/src/lib/sourceControl.ts) is the only formatter; it never swapped names. Raw GitHub
  names are "Surname Given" (often with a trailing comma left once the "(email)" suffix is cut off).
- Steps: normalise display names in `userLabel` (strip stray commas, "Surname, Given" -> "Given Surname", two-word swap behind
  one constant), logins and bots untouched; unit tests with the reported examples.
- Done: verify green, landed.
