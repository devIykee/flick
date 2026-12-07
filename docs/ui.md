# UI Specification

This document is the source of truth for the `apps/web` frontend. Follow every constraint exactly.

## The Bar

It should feel like a native iPhone app, not a website. If a judge opens it in Safari on an iPhone and can tell it's a web page, we failed. No sloppiness. Every pixel and every frame is deliberate.

## Platform & Stack

- **Platform**: Mobile-first web app, installable as a PWA. Design for `390x844`. Must also work on desktop because judges may test there.
- **Stack**: Next.js + TypeScript + Tailwind. `framer-motion` for gestures and springs. `@number-flow/react` for rolling numbers. `lucide-react` for icons. Solana Wallet Adapter.

## Colors (the only colors allowed)

- Background: `#0A0A0B`
- Card surface: `#141416`
- Card border: `#232326`
- Text primary: `#F5F5F5`
- Text muted: `#8A8A8F`
- Long / Yes: `#22C55E`
- Short / No: `#EF4444`
- Accent (primary button or link): `#A2BFFE` (pastel blue; replaced lime `#A3E635` on 2026-12-06 at the owner's request)

> **Owner's override (2026-12-07):** these colours bind the **feed** only. Like TikTok, the main screen has the fewest distractions, and the screens behind it may be lively. Market view, positions, wallet and settings may use asset brand colours, address gradients, tinted badges and iOS-style icon tiles (`apps/web/src/lib/colors.ts`). Long / short keep their colours everywhere, and white text on any added fill stays at or above 4.5:1 (3:1 for bold labels).

## Materials

- Top bar and bottom sheets use an iOS-style material: `background: rgba(20, 20, 22, 0.72)` with `backdrop-filter: blur(24px) saturate(180%)`.
- Everything else is solid. No blur on cards.

## Visual Restraint (hard rules, no exceptions)

- No gradients anywhere except the swipe tint overlay. No gradient text, no gradient buttons, no gradient borders, no mesh or aurora backgrounds.
- No purple, violet, or indigo. No "web3 neon" palette. Only the colors listed above.
- Color has a job. Green and red mean long/yes and short/no, and nothing else. The accent is used on at most one element per screen. Everything else is greyscale.
- No glow, no colored shadows, no outer shadows on cards. Depth comes from the surface color and the 1px border only.
- No decorative elements: no blobs, orbs, particles, grid backgrounds, noise textures, floating shapes, or 3D coins.
- No emojis as icons. One icon set only: Lucide, `1.5px` stroke, `20px`. Use icons only where text alone is unclear.
- No glassmorphism beyond the top bar and sheets material.
- No stock shadcn look: no default `rounded-md` cards stacked with borders and shadows, no badge soup, no default `gray-500` text. Use the tokens above.
- No marketing copy in the app. No hero sections, no "revolutionizing trading", no taglines inside the product.
- White space is the design. When unsure, remove something.
- Test: screenshot any screen and convert it to greyscale. If it still reads clearly, the color use is right. If it looks like a Dribbble shot or a crypto landing page, start over.

## Typography

- Font stack: `Satoshi, -apple-system, "SF Pro Display", "SF Pro Text", Inter, sans-serif`. Satoshi replaced SF Pro as the primary face on 2026-12-06 at the owner's request; it has a `tnum` feature, so tabular numbers still hold. Served from the Fontshare API (its licence bans committing the files to a public repo).
- `font-variant-numeric: tabular-nums` on every number.
- Price / probability: `56px`, weight `700`
- Market title: `22px`, weight `600`
- Labels and chips: `13px`, weight `500`, uppercase, `letter-spacing: 0.04em`
- Body and toasts: `15px`, weight `400`
- Numbers never jump. Every price and probability change uses a rolling digit transition (`@number-flow/react`).

## Implementation Notes (`apps/web`)

- Tokens live in `apps/web/src/app/globals.css` under `@theme`. Tailwind's default colours, radii, shadows, blurs and type scale are reset to `initial`, so only these exist: `bg`, `surface`, `border`, `text`, `muted`, `long`, `short`, `accent`, `on-accent` (text on accent fills), `on-media` (text over video, always white), `grabber` (sheet grabber `#3A3A3C`), `scrim` (the 40% black sheet dim, used as `bg-scrim/40`). Themes override these variables on `<html data-theme>` (see Additions).
- Type utilities: `text-price` (56), `text-title` (22), `text-label` (13, `0.04em` tracking), `text-body` (15). Radii: `rounded-card` (24), `rounded-sheet` (28), `rounded-grabber` (3), `rounded-full`.
- `--spacing` is `8px`, so `p-1` = 8px and `p-2` = 16px. The grid is the default.
- `material` utility = the top bar / sheet material. `pt-safe`, `pb-safe`, `px-safe` apply `env(safe-area-inset-*)`. `no-callout` = no callout menu, no selection. `feed-frame` = the card's box inside the safe area.
- The card's number + sparkline block is centred between the header (chip, title) and the footer (sentiment, size), so one- and two-line titles balance the same way.
- "price paused" applies to perp cards only: on prediction cards the big number is a probability, not a Pyth price.
- Price fraction digits are fixed per market from the 24h base (`>= $10,000` shows none, otherwise 2), so the number never gains or loses digits mid-session.
- Motion (`apps/web/src/lib/physics.ts`, `components/swipe-card.tsx`):
  - Commit uses Apple's projection, `x + (v/1000)·d/(1−d)` with `d = 0.998` (`UIScrollView.DecelerationRate.normal`); commit when the projected `|x|` passes `35%` of screen width (up: `-y` past the same distance). Release velocity is measured over the last 80ms of pointer samples and is zero if the finger was still for 40ms.
  - Springs use framer-motion `visualDuration` + `bounce`, the same perceptual parameterisation as SwiftUI (WWDC23): exit `0.35s / 0`, next card `0.4s / 0.15`, spring-back `0.3s / 0`, or `0.35s / 0.2` when released with more than `500px/s` (WWDC18: reward momentum with a little overshoot). Every spring starts with the release velocity.
  - Tint reaches its `35%` cap at the commit threshold, so full colour means "let go". Stamps snap in with a small spring at `20%` of screen width; only the dominant direction shows.
  - Blocked directions (horizontal on a paused perp, downward always) rubberband with UIScrollView's `(1 − 1/(d·0.55/w + 1))·w` instead of freezing.
  - A running spring is stopped where it is on pointer down and the drag continues from that point. A committed card keeps flying while the next card is already live.
  - Reduced motion: no rotation, and the exit is an opacity fade.
  - The size line stops pointer-down propagation so pressing it never drags the card.
  - Desktop buttons show only for `(hover: hover) and (pointer: fine)`; arrow keys work everywhere.
- Sheets (`components/sheet.tsx`): height is `72dvh` (size, was `40dvh` before the details list) / `70dvh` (positions) plus the bottom safe area. A press becomes a drag after `6px`, so taps on chips stay taps. Release projects the resting offset with the same deceleration as cards and dismisses past half the sheet height; dragging above fully open rubberbands. Open, close and settle share one bounce-free spring (`0.4s`). The sheet writes a `0..1` progress value every frame; the feed reads it to scale to `0.94` and the scrim to reach `40%` black. The feed's `24px` top radius switches on at the first frame of movement rather than animating, because only transform and opacity animate.
  - A long press opens the sheet under a finger that is still down; the scrim only dismisses on a press that also started on it, so that release never closes the sheet it just opened.
  - While closing, the scrim and panel ignore pointers, so the feed is usable at once.
  - Size sheet edits are a draft: "done" saves them as the default (`localStorage` key `flick_trade_prefs_v1`, validated against the SDK chips, wrapped in try/catch); dismissing discards them.
  - Below the chips, a details list (see Additions) replaced the single line. Perps show both sides wherever the side matters (`long $X · short $Y`), since the side is not known until the swipe.
  - The positions empty state's button reads `back to feed`; the spec gives no label.
  - Pixel-unit springs stop within half a pixel (`restDelta 0.5`, `restSpeed 10`); the invisible sub-pixel tail otherwise kept bounce-free springs running for about twice their visual duration.
- Onboarding (`components/onboarding.tsx`, `components/app.tsx`): shown when `flick_onboarded_v1` is unset and the wallet has no USDC. The feed is mounted underneath so cards and prices load during onboarding. "get devnet funds" stays disabled until the wallet's first balance read succeeds (`balancesLoaded`), so a funded wallet never flashes it. Success fades onboarding out; failure shows `faucet failed. tap to retry.` above the button. A first visit with a wallet that already holds USDC skips onboarding. Until the flag is read the app shows a plain background, so neither screen flashes in first.
- The onboarding line is the spec sentence verbatim, broken after "go short." so no sentence splits across lines.
- Tutorial (`card-stack.tsx`, `swipe-card.tsx`): on the first card while `flick_tutorial_done_v1` is unset and no sheet is open, it cycles right → left → up every `2.2s`. The card nudges past the stamp threshold and back (`0.6s` spring, then settle), so the real tint and stamp show, while a caption with a Lucide arrow names the gesture (`swipe right to go long` / `for yes`, `swipe left to go short` / `for no`, `swipe up to skip`). The first committed swipe, key or button ends it for good. A finger on the card stops the nudge mid-flight. No nudge under reduced motion.
- Out of funds: with less USDC than the selected size, or less than `0.002` SOL for fees, a left/right swipe returns the card and shows the `not enough devnet funds` toast with `get funds` (accent). That shows `getting devnet funds` with a spinner, then hides, or turns red with `faucet failed. tap to retry.` Skip always works. Unknown balances never block.
- Trade toasts follow the spec copy: `longing SOL · $10 · 5x` → `longed SOL · $10 · 5x` with `view tx` (devnet explorer, auto-dismiss 3s) or `trade failed. tap to retry.` (stays; tap re-sends the same trade). Shorts read `shorting` / `shorted`; predictions read `betting yes · $10` / `bet yes · $10`. Close and claim use `closing SOL` / `closed SOL` and `claiming $X` / `claimed $X`, with `close failed.` / `claim failed. tap to retry.` A funds error from the chain shows the out-of-funds toast instead.
- Positions rows: market, side chip (`long`/`short`/`yes`/`no` in green/red), size (perps: collateral and leverage, e.g. `$9.95 · 5x` after the open fee; predictions: shares), live perp PnL recomputed every price tick with `computeUnrealizedPnl1e6`, then `close` (disabled while that market's price is paused, since the program would reject it), `open` / `resolving` (prediction held, before / after expiry), `claim`, or `lost` for a resolved losing prediction (the spec names no state for that). Every row expands to its details (see Additions). The badge counts all rows. A list taller than the sheet scrolls, and then only the grabber drags the sheet.
- Partial close and TP/SL (spec override, owner's request): once the upgraded program is live (`Insurance` PDA exists), tapping a perp row in the positions sheet expands it to `close 25%` / `close 50%`, take-profit chips `off` `+5%` `+10%` `+25%` and stop-loss chips `off` `−5%` `−10%` `−25%`, relative to entry and mirrored for shorts. Chips only, no inputs, like the size sheet; each tap sends one transaction with the usual toasts. Active orders show under the row as `tp $X · sl $Y`. While the app is open it executes the wallet's own order as soon as the live index crosses it (toast: `take profit hit · closing SOL`).
- Toasts (`components/toast.tsx`): one at a time; a new toast replaces the current one. They slide down from under the status bar on the sheet spring and dismiss by swiping up (projected). Auto-dismiss waits while a finger is on the toast. Tones: material, green (`bg-long`), red (`bg-short`).
- Double-tap zoom is disabled with `touch-action: manipulation` on `html` plus `maximum-scale=1, user-scalable=no` in the viewport.

## Screenshots

Taken with Playwright at `390x844`, `deviceScaleFactor: 2`. Each has a `-grey` twin for the greyscale test.

| State | Colour | Greyscale |
| --- | --- | --- |
| Scaffold: top bar on background | [01](screenshots/01-scaffold-topbar.png) | [01-grey](screenshots/01-scaffold-topbar-grey.png) |
| Feed loading (skeleton) | [02](screenshots/02-feed-skeleton.png) | [02-grey](screenshots/02-feed-skeleton-grey.png) |
| Perp card, live price | [03](screenshots/03-feed-perp.png) | [03-grey](screenshots/03-feed-perp-grey.png) |
| Prediction card (live pm-AMM market) | [04](screenshots/04-feed-prediction.png) | [04-grey](screenshots/04-feed-prediction-grey.png) |
| Price paused (oracle > 30s old) | [05](screenshots/05-feed-price-paused.png) | [05-grey](screenshots/05-feed-price-paused-grey.png) |
| Dragging right (YES / LONG stamp, green tint) | [06](screenshots/06-drag-long.png) | [06-grey](screenshots/06-drag-long-grey.png) |
| Dragging left (NO / SHORT stamp, red tint) | [07](screenshots/07-drag-short.png) | [07-grey](screenshots/07-drag-short-grey.png) |
| Dragging up (SKIP stamp) | [08](screenshots/08-drag-skip.png) | [08-grey](screenshots/08-drag-skip-grey.png) |
| Desktop with short / skip / long buttons (1280x800) | [09](screenshots/09-desktop.png) | — |
| Size sheet, perp (feed scaled and dimmed behind) | [10](screenshots/10-size-sheet-perp.png) | [10-grey](screenshots/10-size-sheet-perp-grey.png) |
| Size sheet, prediction (no leverage, max payout) | [11](screenshots/11-size-sheet-prediction.png) | [11-grey](screenshots/11-size-sheet-prediction-grey.png) |
| Positions sheet, empty | [12](screenshots/12-positions-empty.png) | [12-grey](screenshots/12-positions-empty-grey.png) |
| Onboarding (first visit, passkey first) | [13](screenshots/13-onboarding.png) | [13-grey](screenshots/13-onboarding-grey.png) |
| Onboarding, faucet failed | [14](screenshots/14-onboarding-faucet-failed.png) | [14-grey](screenshots/14-onboarding-faucet-failed-grey.png) |
| Tutorial on the first card (nudging right) | [15](screenshots/15-tutorial.png) | [15-grey](screenshots/15-tutorial-grey.png) |
| Out of funds toast | [16](screenshots/16-toast-no-funds.png) | [16-grey](screenshots/16-toast-no-funds-grey.png) |
| Pending trade toast | [17](screenshots/17-toast-pending.png) | [17-grey](screenshots/17-toast-pending-grey.png) |
| Confirmed trade toast (real devnet tx) | [18](screenshots/18-toast-confirmed.png) | [18-grey](screenshots/18-toast-confirmed-grey.png) |
| Positions sheet with real rows (SOL long, live PnL; SOL YES pending) | [19](screenshots/19-positions-rows.png) | [19-grey](screenshots/19-positions-rows-grey.png) |
| Failed trade toast | [20](screenshots/20-toast-failed.png) | [20-grey](screenshots/20-toast-failed-grey.png) |
| Positions row expanded: partial close and TP/SL (upgraded program) | [21](screenshots/21-positions-tpsl.png) | [21-grey](screenshots/21-positions-tpsl-grey.png) |
| Positions row expanded: prediction details | [22](screenshots/22-positions-details.png) | [22-grey](screenshots/22-positions-details-grey.png) |
| Wallet view (QR, balances, actions, activity; no scrolling) | [23](screenshots/23-wallet.png) | [23-grey](screenshots/23-wallet-grey.png) |
| Settings list (grouped, current values) | [24](screenshots/24-settings.png) | [24-grey](screenshots/24-settings-grey.png) |
| Admin panel, desktop | [25](screenshots/25-admin.png) | — |
| Admin panel, phone | [26](screenshots/26-admin-mobile.png) | — |
| The five themes around full-card imagery (cards keep light-on-image text in every theme) | [27](screenshots/27-themes-cards.png) | — |
| The five themes in settings | [28](screenshots/28-themes-settings.png) | — |
| Sports card (badges over highlights, where to watch) | [29](screenshots/29-sports-card.png) | [29-grey](screenshots/29-sports-card-grey.png) |
| Prediction card: price vs strike, strike line, countdown | [30](screenshots/30-prediction-strike.png) | [30-grey](screenshots/30-prediction-strike-grey.png) |
| Settings › appearance (one header, back to the list) | [31](screenshots/31-settings-appearance.png) | [31-grey](screenshots/31-settings-appearance-grey.png) |
| Market view: header, chart with axes, holders tab (on-chain positions) | [32](screenshots/32-market-view.png) | [32-grey](screenshots/32-market-view-grey.png) |
| Market view, feed tab (recent trades on chain) | [35](screenshots/35-market-feed.png) | [35-grey](screenshots/35-market-feed-grey.png) |
| Market view, about tab, line chart | [36](screenshots/36-market-about-line.png) | [36-grey](screenshots/36-market-about-line-grey.png) |
| Prediction trading view: strike on the coin's candles, holders (a real $5 YES buy) | [37](screenshots/37-prediction-view.png) | — |
| Prediction trading view, feed tab ("you bought 10.17 yes · $5.00") | [38](screenshots/38-prediction-feed.png) | — |
| Desktop, 1837x904 | [33](screenshots/33-desktop-short.png) | [33-grey](screenshots/33-desktop-short-grey.png) |
| Desktop, 1366x640 (card shrinks its chart, footer stays inside) | [34](screenshots/34-desktop-very-short.png) | [34-grey](screenshots/34-desktop-very-short-grey.png) |

## Spacing & Geometry

- `8px` grid.
- Card margin: `16px`.
- Card corner radius: `24px`.

## Screens (only these four — no other routes)

### a. Onboarding (first visit only)

- One screen. Wordmark `flick`, one line: `"swipe right to go long. swipe left to go short. that's it."`
- No `"connect wallet"` button or wallet extension modal. A Solana devnet wallet is automatically generated and persisted per browser on load (`useFlickWallet()`).
- If devnet balance is zero, show one button: `"get devnet funds"` (atomically sends `0.05` devnet SOL + `$500` mock USDC via `/api/faucet`). Then go straight to the feed.
- A 3-step gesture tutorial overlaid on the first card only: right = long/yes, left = short/no, up = skip. Dismiss on first real swipe. Never show again.

### b. Feed (the whole app)

- One card fills the screen inside the safe area.
- Top bar (`48px`, material background): `flick` wordmark left. Positions icon right with a badge showing open position count. Nothing else.
- Card layout, top to bottom:
  1. Chip: `PERP` or `PREDICT`
  2. Market title: `SOL` or the prediction question (e.g., `will SOL be above $X by friday 4pm UTC?`)
  3. Big number: live price (perp) or yes probability as `%` (prediction). Rolls to new values, tints green or red for `300ms` on change.
  4. `24h` change (perp) or `"resolves fri 4pm UTC"` (prediction), muted.
  5. Sparkline: 1 line, no axes, no labels, `120px` tall, last 24h.
  6. Sentiment bar: one horizontal bar split green/red with text like `"68% flicked long"`. This is the only social proof.
  7. Bottom: current size and leverage as one line, e.g. `"$10 · 5x"`. Tap it to open the size sheet.
- Desktop / accessibility fallback: three buttons under the card: `"short"` / `"skip"` / `"long"` (or `"no"` / `"skip"` / `"yes"`). Keyboard: Left Arrow, Up Arrow, Right Arrow.
- Preload the next 2 cards. The next card sits behind the current one, scaled to `0.95`.

### c. Size Sheet (bottom sheet over the feed)

- `40%` screen height.
- Size chips: `$5`, `$10`, `$25`, `$50`. One selected.
- Leverage chips (perp cards only): `2x`, `5x`, `10x`. Hidden on prediction cards.
- One line showing liquidation price for perps, or max payout for predictions.
- Button: `"done"`. The selection becomes the default for every future swipe until changed.
- No text inputs. No sliders.

### d. Positions Sheet (bottom sheet over the feed)

- `70%` screen height.
- One list. Each row: market, side chip (`long`/`short`/`yes`/`no`), size, live PnL in green or red.
- Perp row: one button `"close"`.
- Prediction row: shows `"pending"` until resolved, then `"claim"` if won.
- Empty state: `"no positions. go flick something."` with a button that closes the sheet.
- No charts, no history tab, no filters.

## Gestures and Motion

- Springs for everything that moves. No linear or fixed-duration easing on gestures, cards, or sheets.
- Interruptible: any animation can be grabbed mid-flight and redirected. Never lock input while something animates.
- Drag follows the finger 1:1. Card rotates up to `12deg` at full drag, pivot at bottom center.
- Tint overlay fades in with drag distance: green on right, red on left, max `35%` opacity.
- Label stamps in at `20%` drag: `LONG` or `YES` on right, `SHORT` or `NO` on left. Muted `SKIP` on up.
- Projected commit: decide commit from where the card would land (position + release velocity projection), not raw distance alone. A fast short flick commits. A slow drag released near center springs back. Baseline: commit if projected `x` passes `35%` of screen width.
- Velocity handoff: when the finger lifts, the spring starts with the release velocity. No dead stop.
- Card exit: spring, no bounce, flies off in the swipe direction. Next card: spring to full size with slight bounce (`0.15`).
- Swipe up: skip. No trade. Next card.
- Long press `400ms` on the card: opens the size sheet.
- Tap on the card: does nothing. No details screen.
- Press states: every tappable thing scales to `0.97` on press and springs back.
- Animate `transform` and `opacity` only. Never animate `width`, `height`, `top`, `left`, or `box-shadow`.
- Target `60fps` minimum, `120fps` on ProMotion iPhones. Any dropped frame on card exit is a bug.
- Respect `prefers-reduced-motion`: swap flies and rotations for fades.
- Haptics: `navigator.vibrate(12)` on commit as an Android bonus only. It does not work on iOS Safari, so the visual commit moment must feel physical on its own. No sound.

## Sheets (iOS behavior, applies to c and d)

- Material background. Grabber pill on top: `36x5px`, radius `3px`, `#3A3A3C`. Top corners `28px` radius.
- When a sheet opens, the feed behind scales to `0.94`, gets `24px` top radius, and dims to `40%` black. It springs back when the sheet closes.
- Swipe down to dismiss with velocity projection. Tap the dimmed area to dismiss.
- Rubberbanding: dragging past the top limit moves at a damped rate, then springs back.
- No bounce on sheet open or close.

## Trade States (every swipe must show these)

- **Pending**: toast slides down from the top: `"longing SOL · $10 · 5x"` with a small spinner. The feed does not block. The user can keep swiping.
- **Confirmed**: toast turns green: `"longed SOL · $10 · 5x"` with `"view tx"` linking to Solana Explorer (devnet). Auto-dismiss after `3s`.
- **Failed**: toast turns red: `"trade failed. tap to retry."` Stays until dismissed. Never fail silently.
- One toast at a time. New toasts replace old ones.

## Other States

- **Loading feed**: skeleton card with the exact card layout and a subtle shimmer. No spinner.
- **Price stale** (Pyth age > 30s or conf/price > 1%): grey out the big number, show `"price paused"`, block swipes on that card.
- **Wallet disconnected**: does not exist any more. The embedded devnet wallet is created on load (`useFlickWallet()`), so there is nothing to connect.
- **Out of funds**: toast `"not enough devnet funds"` with a `"get funds"` button.

## iOS Web Polish (all required)

- `viewport-fit=cover`. `env(safe-area-inset-*)` on top bar and bottom buttons. Use `100dvh`, never `100vh`.
- `overscroll-behavior: none` on `html` and `body`. No rubber-band page scroll behind the feed.
- `touch-action: none` on the card. `-webkit-tap-highlight-color: transparent` everywhere.
- `-webkit-touch-callout: none` and `user-select: none` on cards and buttons. Long press must open our size sheet, not the iOS text menu.
- Disable double-tap zoom.
- PWA manifest: `display: "standalone"`, `theme_color: "#0A0A0B"`, `apple-touch-icon`, `apple-mobile-web-app-status-bar-style: "black-translucent"`. It must look right when added to the home screen.

## Copy Rules

- Lowercase in toasts and buttons.
- Short. No exclamation marks. No emojis.
- No `"degen"`, `"wagmi"`, `"lfg"`, or other forced slang.
- Never use `"it's a match"`.

## Hard Cuts (do not build)

- Order book, depth chart, candlestick charts, TradingView
- Limit orders, stop loss, take profit, advanced order types *(take profit / stop loss and partial close were built anyway on 2026-12-06 at the owner's request; see Implementation Notes)*
- Market creation by users *(operators create markets in `/admin`, below; users still cannot)*
- Search, filters, categories, watchlists
- Comments, chat, profiles, follows, leaderboards, feeds of other users
- Settings page, notifications, referrals, points, XP *(a settings view inside the positions sheet was added on 2026-12-07 at the owner's request; see Additions)*
- Deposit or withdraw screens beyond the one-time devnet faucet in onboarding
- Home dashboard or portfolio analytics page

## Additions (2026-12-07, owner's request)

- **Confirmation gate (owner's request):** swiping stays the fastest way to trade, but nothing is signed until a deliberate tap. A left/right swipe brings the card back to centre and raises a short sheet. It shows the market's logo and title, the trade in one line ("yes · $10 at 48¢", "long SOL · $10 × 5x"), what it can pay or lose, an optional take ("add your take (optional)", posted on-chain with the trade), and **cancel** / **confirm yes**. Confirming flies the card out the way it was swiped. The same sheet guards the trading views and the size sheet.
- **Turning confirmation off:** Settings › Trading › trade confirmation › **instant** skips the sheet: swipes and buttons trade at once at the default size. The default is **confirm**.
- **Browse first (owner's request):** no welcome screen. Anyone can swipe through and open markets; the first confirm without a wallet becomes "set up wallet to trade", which opens setup (passkey, sign in, or continue without), with "Not Now, Keep Browsing".
- **Positions:** each row shows the market's real logo (coin, home team badge or source image).

The owner asked for less abstraction: every number behind a trade should be one tap away, plus a wallet, settings and an operator panel. They live inside the existing sheets, so the feed itself is unchanged.

- **Size sheet (c), now 72% tall:** the chips, then a details list for the chosen size:
  - perps: Pyth price and age, fill price each side (price ± confidence), liquidation each side, position size, fees, funding, open interest, cap per side and pool, leverage and collateral limits;
  - predictions: yes / no price, shares bought, payout if right, fees and slippage, the exact rule (`yes if pyth SOL/USD ≥ $62.00 at mon, dec 7, 6:00pm UTC`), who settles it, liquidity, holders.
- **Positions sheet (d):** every row expands to its numbers (perps: entry, price, liquidation, size, collateral, PnL %, funding per hour in dollars; predictions: shares, payout, price now and value, rule, resolution time). Partial close and TP/SL stay under perp rows.
- **Bottom bar of the positions sheet, fixed:** left, the USDC balance with a wallet icon; right, a settings icon. Each swaps the sheet's content for its view, with a back chevron.
  - **Wallet:** USDC balance, value in positions, total, SOL for fees and why, network, get devnet funds (the screen's accent), address with copy and explorer, export private key behind a warning, last 10 transactions with labels and explorer links.
  - **Settings:** default size and leverage, transaction speed (normal / fast / turbo priority fee), prediction slippage (0.5–5%), haptics, replay tutorial, network (RPC latency, each price's age), how perps and predictions work, contract addresses.
  - **Settings, grouped (owner's request, 2026-12-07):** one list of five rows in two groups: appearance and trading; network & status, learn, about & data. Each row shows its current values ("$10 · 5x · normal · 1% slippage") and opens its own page; the sheet's header then titles that page and its back chevron returns to the list. Research in design-notes §3.7.
  - **Wallet, compact (owner's request):** QR code of the address beside the address with copy and explorer; USDC balance with one summary line; one row of four actions (get funds, passkey, export, refresh); key export opens inline; three recent transactions. It fits a 390x844 screen without scrolling.
- **Sports cards:** real football and NBA fixtures as tradable markets ("will Arsenal beat Real Madrid?"). The chart is replaced by both badges over the latest official highlights (muted YouTube loop on the top card, thumbnail beneath), then the home-win price, World's odds when available, `yes 45¢ · no 55¢ · league`, and where to watch (channel and country). A "highlights" link opens YouTube. See docs/partners.md.
- **Phoenix reference:** perp cards show `phoenix mainnet $61.45 ↗` when there is no "since you looked" line.
- **Themes (settings):** night (default), sky, butter, paper, matcha; swatches show each palette. Applied before first paint; all meet WCAG 2.2 contrast (design-notes §3.5). The spec's single palette is "night".
- **Onboarding, passkey first (owner's request):** where passkeys work the screen offers "create passkey" (accent), "have a passkey? sign in" and "continue without passkey". Creating one funds the new wallet after the reload. Browsers without passkeys keep "get devnet funds".
- **Market view (owner's request, after fomo's market screen):** tapping a perp card's chart opens a tall sheet. It has a ticker with the max-leverage badge, share, the price with ▲/▼ 24h change in dollars and percent, and open interest. A full-width chart has a price axis, gridlines, time labels and a live-price tag, plus a candle/line toggle and 5m–1d intervals. Then come three tabs:
  - **holders (n):** each open position on-chain, with address (or "you"), "5x long", average entry, leveraged size and live PnL.
  - **feed:** recent opens and closes on that market, each linking to the explorer.
  - **about:** the market's numbers and Phoenix's price and link.

  Short / long stay at the bottom. Addresses appear as neutral monograms; there are no avatars or invented usernames. "Following" from fomo is left out because flick has no social graph. The candle colours are long / short, and rising candles are hollow so direction survives greyscale (WCAG 1.4.1).
- **Full-card imagery (owner's request, 2026-12-07):** every card shows a picture edge to edge, with its text on top. Perps and price predictions show the coin's real logo, large and off-centre, on its brand colour. Sports cards show the match highlights, muted and looped, with both badges in the middle. Mirrored questions show the source's own photo, credited "via polymarket" or "Powered by Panta" with the venue's logo. A scrim of at least 65% black keeps every line at 4.5:1 or better (design-notes §3.10). This supersedes the spec's plain card surface for the feed; the layout, swipe physics and line heights are unchanged.
- **Tap the middle of any card** for its trading view: perps as before, predictions in a new view with the market's logo and question, the YES chance, yes / no prices, liquidity, a chart (the coin's candles with the strike, Polymarket's price history, or flick vs other venues), holders, feed, about, and no / yes buttons at the default size. Swipes and long presses are unaffected.
- **Desktop:** ↓ and ↑ skip like a swipe up, as on TikTok's web feed, and so does a two-finger trackpad swipe or a mouse wheel (one card per gesture). ← / → still trade.
- **Colour behind the feed (owner's request):**
  - **Market view:** the asset's brand colour as a monogram and a soft glow behind the header, a tinted leverage badge, tinted "5x long" / "5x short" badges, and a gradient avatar per wallet in holders and feed.
  - **Positions:** each row gets the same monogram.
  - **Wallet:** an indigo-to-violet balance card, and coloured icon circles on the four actions.
  - **Settings:** an iOS-style coloured tile behind each group's icon.

  The feed's cards are unchanged.
- **World cards and venues:** mirrored questions (weather, culture, tech, science, economy, politics, NFL, tennis, and Panta's categories) show the source's image with "via polymarket" or "Powered by Panta", the category chip, and the rule. Sports cards list other venues' prices on one line and a price-gap chip when one exists.
- **Passkey (wallet view and onboarding):** "secure with passkey" derives a wallet from a passkey (WebAuthn PRF) and moves the funds into it; "have a passkey? sign in" on onboarding restores the same wallet on any device. See design-notes §3.1.
- **Cards:** chips for "moving" and "closing soon"; your position or a live countdown top right; predictions show `SOL $61.34 · needs +1.0% to $62.00`, a dashed strike line on the sparkline and `yes 49¢ · no 51¢ · pays $1`; perps show the 24h range; both show "+0.8% since you looked 4m ago" on repeats. Fixed line heights, no new colours.
- **Order:** ranked and diversified rounds instead of a loop (design-notes §3.2); more markets on PYTH, DOGE, XRP and HYPE; the feed refreshes every minute.
- **`/admin` (operators, not linked from the app, `noindex`):** locked by `ADMIN_SECRET`. Server config, keeper wallet, oracle freshness with "push now", pool / fees / insurance / TP/SL orders with "run keeper", perp markets, every resolver market with resolve and add-liquidity, mint test USDC to the keeper, and a new-market form that previews Pyth-derived terms before creating.
- **Apple HIG Visual Craft & Intuitive UX Override (2026-12-07, owner's request):** Upgraded to Apple 4-tier luminance elevation (`#000000` / `#141416` / `#1E1E22` / translucent fills), native SF Pro primary font stack with tight display tracking, concentric radii (`30px` card, `34px` sheet, `20px` inset group, `14px` tile), theme-native card surfaces across all 5 themes with framed `16:9` (`18px`-radius) sports highlight video (control-free YouTube playback gated on `playerState === 1`) and Polymarket/Panta photo windows instead of full-bleed dark backdrops, smooth Bezier Apple Stocks sparklines with area gradient & live endpoint beacon, Liquid Glass `TopBar` pills (live Balance → Wallet, Positions count — with Leaderboard placed at the bottom-right of `PositionsSheet` beside Settings), unified thumb-zone Action Dock on both mobile and desktop (`Short · Skip · Long` / `No · Skip · Yes`), explicit `$10 · 5x ⌄` + `Chart ›` card controls, standardized `SheetHeader` with circular close buttons, Apple `layoutId` segmented controls, matte Titanium wallet balance card, Apple Welcome onboarding screen, and floating Dynamic Island-style glass pill toasts. See `docs/design-notes.md §5`.

## Quality Checklist

- Tested on a real iPhone in Safari and as a Home Screen app
- Passes the greyscale test
- No layout shift on load or on price updates
- No text selection, callout menu, or zoom anywhere in the feed
- Every state above is built and reachable
- Spacing on the `8px` grid, alignment checked, no orphan words in titles
- Screen-record the core loop; if anything looks off at `0.25x` speed, fix it

## Reference Material

- Apple WWDC18 "Designing Fluid Interfaces": `https://developer.apple.com/videos/play/wwdc2018/803`
- Apple WWDC23 "Animate with Springs": `https://developer.apple.com/videos/play/wwdc2023/10158`
- Apple Human Interface Guidelines: sheets, gestures, motion
- `https://github.com/nathangitter/fluid-interfaces`
