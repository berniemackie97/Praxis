# Brand icons

Every Praxis icon and welcome image is drawn from one path in `scripts/lib/praxis-mark.ts`. Run
`vp run icons:render` from the repository root after changing the mark or a channel color. It
writes:

- the tracked iOS, macOS, Linux, Windows and web icons in this directory, with the development web
  icons copied to `apps/web/public`
- `text.svg` and `background.svg` in each `app-icon.icon` project, which iOS builds compile
- the Android launcher, themed and notification icons in `apps/mobile/assets` and `apps/mobile-nitro`
- the welcome mark, the two launch splashes and the still welcome image

Do not edit the generated files by hand. Channel colors are in `scripts/render-praxis-icons.ts`;
`apps/mobile/app.config.ts` repeats them for Android.

Some file names still say `t3-black` or `blueprint`. They are kept so upstream merges apply to the
same paths.

`node scripts/rebrand.ts` puts the mark into vector files that arrive from upstream with theirs.
