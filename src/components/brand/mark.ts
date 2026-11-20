/**
 * SDR Workbench mark — single source of truth for the logo geometry (see docs/design/logo.md).
 *
 * "Carton-corner bubble": a speech bubble with three rounded corners whose lower-right corner drops into a
 * squared, flat-footed tail — a conversation about something packed in a plant. One silhouette, one colour.
 *
 * Two hinted drawings of the same silhouette:
 *  - MARK_PATH on a 24-unit grid (UI logo, public SVGs). Every straight edge sits on a whole unit, and the edges
 *    that matter at small sizes (3, 12, 15, 18, 21) are multiples of 3, so the mark is crisp at 24 px and at 16 px.
 *  - FAVICON_PATH on a 16-unit grid (browser tab). Same proportions, drawn 2 px larger than the 24-grid mark would
 *    be at 16 px, with every straight edge on a whole pixel at 16 px and 32 px (2x DPR).
 *
 * Public SVG files (public/logo*.svg, src/app/icon.svg) embed these exact path strings; tests/brand-logo.test.ts
 * keeps them in sync.
 */

export const MARK_VIEWBOX = "0 0 24 24";
export const MARK_PATH = "M16 3H8A5 5 0 0 0 3 8V10A5 5 0 0 0 8 15H12L18 21H21V8A5 5 0 0 0 16 3Z";

export const FAVICON_VIEWBOX = "0 0 16 16";
export const FAVICON_PATH = "M11.5 1H4.5A3.5 3.5 0 0 0 1 4.5V6.5A3.5 3.5 0 0 0 4.5 10H8L13 15H15V4.5A3.5 3.5 0 0 0 11.5 1Z";

/** The only two colours the mark is ever drawn in (one at a time). */
export const MARK_CHARCOAL = "#202623";
export const MARK_ORANGE = "#FF681D";

export const PRODUCT_NAME = "SDR Workbench";
