---
'@fuzdev/fuz_code': minor
---

break: the syntax themes (`theme.css`, `theme_highlight.css`) color tokens at fuz_css's stop 60 instead of 50, reading `--palette_X_60` and `--text_60`, and the diff gutters and skip rows in `theme_diff.css` read `--text_60` - every code block reads a step darker in light and lighter in dark. Stop 60 holds AA contrast on the code background in fuz_css's default theme, where stop 50 fell to about 3.3:1 in light. If you define or override the variables yourself, rename your `--palette_X_50` and `--text_50` definitions to `_60`; `theme_variables.css` declares the stop-60 snapshots in place of the stop-50 ones and keeps `--text_50` for `theme_diff.css`'s expand rows
