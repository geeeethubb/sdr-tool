# SDR Workbench mark

The app's own logo is an original one-color mark. It is not Formic's corporate mark and should not stand in for it.

**Chosen mark: the carton-corner bubble.** This is a speech bubble with three rounded corners. Its lower-right corner drops into a squared, flat-footed tail: a conversation about something packed in a plant. One silhouette, one color, no text.

| Use | File | Drawing |
|---|---|---|
| App header (`<Logo size={24} />` beside **SDR Workbench**) | `src/components/brand/Logo.tsx` | 24-unit grid, `fill="currentColor"` |
| Shared geometry (single source of truth) | `src/components/brand/mark.ts` | `MARK_PATH` (24 grid), `FAVICON_PATH` (16 grid) |
| Stand-alone mark | `public/logo-mark.svg` | 24 grid, charcoal `#202623` |
| Lockup (mark + wordmark) | `public/logo.svg` | 24 grid mark + "SDR Workbench" 15/700, charcoal |
| Browser tab | `src/app/icon.svg` (Next file-based favicon) | 16 grid, charcoal; orange `#FF681D` when the browser is dark |

`tests/brand-logo.test.ts` checks four things:

- Every SVG file embeds the exact path from `mark.ts`.
- Each drawing is one subpath.
- The mark files contain only charcoal or orange, with no text, gradients, images or tile behind the mark.
- Straight edges fall on the pixel grid, and `<Logo>` follows its accessibility contract: decorative by default, `role="img"` plus `<title>` when titled.

## The two sketches

Both sketches are on a 24 × 24 grid and drawn in `currentColor`.

### A · Carton-corner bubble (chosen)

This follows the suggested direction: a speech bubble whose lower edge forms one squared carton corner. The bubble's right side stays perfectly straight, and its lower-right corner drops down a 45° tail. The tail ends in a short flat foot, so the one sharp corner is a square, box-like corner rather than a point.

```svg
<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
  <path fill="currentColor" d="M16 3H8A5 5 0 0 0 3 8V10A5 5 0 0 0 8 15H12L18 21H21V8A5 5 0 0 0 16 3Z"/>
</svg>
```

Favicon drawing of the same silhouette, hinted to a 16 × 16 pixel grid:

```svg
<svg viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg">
  <path fill="currentColor" d="M11.5 1H4.5A3.5 3.5 0 0 0 1 4.5V6.5A3.5 3.5 0 0 0 4.5 10H8L13 15H15V4.5A3.5 3.5 0 0 0 11.5 1Z"/>
</svg>
```

### B · Lidded carton that talks (alternative)

A shipping carton seen from the front. The lid is a separate bar, and the body below it is a speech bubble with a tail on the same side as A.

```svg
<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
  <path fill="currentColor" d="M3 3H21V7.5H3ZM21 9H3V13.5A4.5 4.5 0 0 0 7.5 18H15L21 22.5Z"/>
</svg>
```

16-grid hinted version (lid 3 px, 1 px gap):

```svg
<svg viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg">
  <path fill="currentColor" d="M1 1H15V4H1ZM15 5H1V9A3 3 0 0 0 4 12H11L15 15Z"/>
</svg>
```

## How it was tested

Candidates were rendered in Chrome through playwright-core from a scratch HTML page, using Inter from `@fontsource-variable/inter`. Each was shown:

- at 96 px for shape;
- at 16 px at 1× and 2× DPR, plus a nearest-neighbour 10× zoom of the 16 px raster to inspect the pixel grid;
- at 24 px beside **SDR Workbench** in Inter 15 px / 700;
- in charcoal on white, white on charcoal, and orange on white;
- inside simulated Chrome tab strips: light (`#FFFFFF` active / `#DEE1E6` strip) and dark (`#35363A` active / `#202124` strip).

Formic's own favicon (an orange `#FF9100` square with a white angular "F") sat beside it for comparison. It was used only in the scratch page and is not stored in the repo.

The screenshots were reviewed during development and kept out of the repo.

### Rounds and observations

| Round | Candidates | What the screenshots showed |
|---|---|---|
| 1 | Plain bubble; squared block tail; isometric carton bottom with seam; bubble with lid seam; carton with sound waves; lidded carton | The plain bubble was legible but generic. The square block tail read as the letter **P**. The isometric seam vanished at 16 px, leaving a shield. The lid seam made a flag or **F** shape, too close to Formic's slanted F. The sound waves were mushy at 1×. The lidded carton was crisp. |
| 2 | Flat-footed tails at radii 3 and 4.5, wide foot, taller body; lidded carton on a 1.5-unit grid; heavier waves | Left-hand tails with a straight left edge kept reading as **P**. Coordinates on multiples of 3 rendered with zero blur at both 16 px and 24 px. The waves were still blurry and clipped. |
| 3 | One sharp corner (flush and pulled out); perspective lid over the bubble; lid plus side face; tilted flap; lids with an overhang | A flush single sharp corner read as a pill at 16 px. The perspective lid read clearly as a 3D carton at 24 px and above, but a slanted bar over a left-hand stem again made an **F**. The side face became a sliver at 16 px. |
| 4 | Mirrored (tail on the right) bubble, carton-corner bubble, mirrored perspective lid, trapezoid lid, mirrored lidded carton, bubble beside a small box, bubble with a square notch | Mirroring removed the letter readings. A tail on the right also points toward the **SDR Workbench** text. The trapezoid lid read as a hat or bus. The small box and the notch were noise at 16 px. **A** (carton-corner bubble) and **B** (mirrored lidded carton) were shortlisted. |
| 5 | A at radius 4/5, foot 3/4, half-square variant, taller body; B with an overhang; 16-grid hinted A and B | A at radius 5 with a foot of 3 was the most balanced. The half-square variant read as a pennant. B with an overhang on whole units blurred the 1 px gap at 16 px; only the 16-grid B stayed crisp. The hinted 16-grid A is 2 px larger than the 24-grid mark scaled to 16 px, and every straight edge is on a pixel. |
| Final | Shipped files: `public/logo-mark.svg`, `public/logo.svg`, `src/app/icon.svg`, and the real `AppHeader` markup | Crisp at 16 px (1× and 2×) and at 24 px. White on charcoal works through `currentColor`. The lockup was fixed with `textLength` after the fallback font clipped "Workbench" (see below). |

### Why A

- **Legibility at 16 px.** A is one solid silhouette with no internal gap. B relies on a 1 px gap between lid and body, which blurs as soon as the icon is drawn off-grid (Windows display scaling, the 24-grid file scaled to 16 px, bookmark menus). A stayed readable as a speech bubble in every test.
- **One strong silhouette.** DESIGN.md asks for one silhouette. B is two shapes, and at 24 px the flat bar plus bubble reads like a "≡" menu or an archive tray.
- **No letterforms.** Tails on the left with a straight left edge read as **P**, and bars over a stem read as **F**, which is close to Formic's mark. A's tail on the right avoids both.
- **Distinct from Formic and YC.** Both of those marks are filled squares with a white letter. A is a bubble with no tile and no letter, and the tests reject a `<rect>` behind it.
- **Meaning.** The rounded body is the conversation. The straight right side and squared foot are the carton. In the header, the tail points at the product name.
- **Pixel grid.** In the 24-grid drawing, all straight edges sit on whole units, and the ones that matter (3, 12, 15, 18, 21) are multiples of 3. That keeps it crisp at 24 px (1:1) and at 16 px (scale 2/3). The favicon has its own 16-grid hinting with every straight edge on a whole pixel.

## Favicon color

The tab icon has to work on light and dark browser chrome. Contrast of the mark against Chrome's tab colors:

| Mark color | White active tab `#FFFFFF` | Light strip `#DEE1E6` | Dark active tab `#35363A` | Dark strip `#202124` |
|---|---|---|---|---|
| Charcoal `#202623` | 15.41 : 1 | 11.75 : 1 | 1.28 : 1 | 1.04 : 1 |
| Orange `#FF681D` | 2.90 : 1 | 2.21 : 1 | 4.17 : 1 | 5.56 : 1 |

- **Charcoal alone** is the most legible choice on light tab bars and the most distinct next to Formic's orange-square favicon in a row of tabs. It disappears on dark bars (1.0–1.3 : 1).
- **Orange alone** works everywhere, but it is weakest where most users are (light bars, 2.2–2.9 : 1). It is also the same hue family as Formic's `#FF9100` tile.

**Decision.** `src/app/icon.svg` is charcoal, with a single `@media (prefers-color-scheme: dark)` rule that fills it orange. Each rendering is still one color.

- The worst case improves from 1.04 : 1 (charcoal only) or 2.21 : 1 (orange only) to 4.17 : 1.
- The light-theme tab keeps the strongest contrast and stays visibly different from Formic's orange favicon.
- The `fill="#202623"` attribute is the fallback wherever the style block is ignored.

Chromium and Firefox apply `prefers-color-scheme` inside SVG favicons. In the scratch test, the orange switch appeared under an emulated dark scheme. One caveat: an `<img>` of `icon.svg` inside the app page stays charcoal, because `globals.css` pins `color-scheme: light`. The app header uses `<Logo>`, not this file, so nothing in the UI depends on it.

## Rules of use

- **One color at a time.** Use charcoal `#202623` on white or warm gray, and white on charcoal. In React, set the color on the parent: `<Logo>` uses `currentColor`. Orange is allowed only where the background is dark and charcoal would vanish (the dark-theme favicon). Never put the mark on an orange tile; that would collide with the Formic and YC marks.
- **Clear space and minimum size.** Keep at least 25% of the mark's size clear around it, and use it at 16 px or larger (the favicon drawing is tuned for 16 px).
- **No text inside the mark, no gradients, no outlines, no rotation.**
- **Accessibility.** `<Logo />` is `aria-hidden` by default because it normally sits beside the visible product name. When the mark stands alone, pass a title, e.g. `<Logo title="SDR Workbench" />`, which renders `role="img"` with a `<title>`. The header link already carries `aria-label="SDR Workbench home"`.
- **Wordmark in `public/logo.svg`.** The lockup sets "SDR Workbench" as live text in the app's font stack. An SVG used as an image cannot load web fonts, so a system fallback may render it. `textLength="107"` with `lengthAdjust="spacingAndGlyphs"` holds the Inter width, so a wider fallback font cannot clip. No font tooling was available to convert the text to outlines. If the lockup is ever used outside the app (slides, email), export it to outlined paths first.
