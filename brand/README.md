# Saveloft brand

The mark is one shape: a loft roof on top, a bookmark tail below, and a round attic window. It says "save"
and "loft" without spelling either out.

## Files

| File | Use |
|---|---|
| `saveloft-symbol-{light,dark,black,white}.svg` | The mark alone, 256 × 256 |
| `saveloft-horizontal-{light,dark,black,white}.svg` | Mark + wordmark side by side (README, store page) |
| `saveloft-stacked-{light,dark,black,white}.svg` | Mark above the wordmark |
| `saveloft-wordmark-light.svg` | Wordmark alone |
| `saveloft-symbol-small-light.svg` | Small-size cut (bigger window) for 32 px and below |
| `icon-tile.svg`, `icon-tile-small.svg` | Extension icon: white mark on an orange tile. `public/icons/*.png` are rendered from these (small cut for 16 and 32 px) |
| `../public/favicon.svg` | Tab icon; switches colour with the browser's light/dark mode |

## Colours

These are the app's own theme colours (`src/app/style.css`), so the logo always matches the UI.

| | Light theme | Dark theme |
|---|---|---|
| Mark | `#c2410c` | `#fb923c` |
| Wordmark | `#15181d` | `#e8eaee` |
| Background | `#f6f7f9` / `#ffffff` | `#0f1115` / `#171a20` |

The extension icon tile (`icon-tile*.svg`, `public/icons/*.png`) uses the brighter `#ff4500` so it stands out in
the toolbar. In the app header the mark sits on a `--primary` tile in `--on-primary`, so it follows the theme on its own.

## Type

The wordmark is Plus Jakarta Sans Bold (700), tracking −1 %, converted to outlines. The font is under the SIL Open
Font License, which allows use in a logo. The app bundles the same font.

## Rules

- **Clear space:** keep at least the width of the window (the round hole) free on every side.
- **Minimum size:** 16 px for the small cut, 32 px for the regular mark, 120 px wide for the horizontal lockup.
- Use the `light` files on light backgrounds and the `dark` files on dark ones. On photos or other colours, use
  `white` or `black`.
- Don't stretch, rotate, outline, add shadows or gradients, recolour the mark outside the colours above, or
  rebuild the wordmark in another font.
