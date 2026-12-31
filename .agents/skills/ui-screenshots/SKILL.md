---
name: ui-screenshots
description: Capture before and after screenshots of a UI change on the Call of Duty: Zombies Guides site, at desktop and mobile widths in light and dark themes, and pair the ones that differ. Use for any change that alters how the site looks, before filing or updating its PR, as AGENTS.md "UI Changes" requires.
---

# UI screenshots

Run `.agents/skills/ui-screenshots/scripts/ui-shots --help` for flags and defaults. Example:

```bash
.agents/skills/ui-screenshots/scripts/ui-shots --base origin/master \
  --page /bestiary/warden \
  --page "/main-quests/black-ops-7/kowakujo@article table" \
  --click "/maps/totenreich@role=button[name=/^Map Settings/]" \
  --hover "/bestiary/warden@article >> text=Dread Skull"
```

- `--base <ref>` defaults to the merge-base with `origin/master`. On a stacked branch, pass the branch below it, or the shots show that branch's changes too.
- `--base-url <url>` uses a server you already run as "before", which skips the base worktree and its install. "After" still starts its own server from this checkout, so the running one must belong to another checkout.
- `--current` captures this checkout alone, for a quick visual check.
- `--browser webkit` captures both sides in WebKit. Install it with `vp exec playwright install webkit`.
- `--pad <px>` includes the surroundings of an `@selector` or `--hover` crop (useful for spacing and outer edges).

## Dialogs, tooltips, hover cards and maps

- `--click "<path>@<selector>"` clicks the element and captures the viewport with the dialog, menu or card it opens.
- `--hover "<path>@<selector>"` hovers the element and captures it together with its tooltip or hover card. It runs on desktop only, as a touch screen has no hover. For a card that also opens on tap, such as a guide tip, add `--click` to see it at the mobile width.
- A selector is any Playwright selector, and the first visible match wins.
- A map page needs no flag. Every shot waits for the map tiles and other images on screen.
- `missing=` means that the element wasn't there, or that nothing opened, on that side.

## Page selection

- Include every surface the diff touches plus one untouched control page (an identical pair confirms no unintended bleed).
- For token or shared-component changes, sample one page of each kind (guide, listing, detail) and name skipped pages in the PR.
- When the diff touches a dialog, tooltip, hover card or menu, add a `--click` or `--hover` shot that opens it. A `--page` shot never shows it.
- States that need more than one click or hover, such as a zoomed map, still need a manual capture.

## Review & report

- Open every paired image in `compare/` before reporting. Ignore pure pixel noise (animated images, timestamps), and fix any unintended regression before filing.
- Add changed pairs to the PR description when image upload is available; otherwise list their absolute paths and show the most important ones inline, noting page, width, and theme.
