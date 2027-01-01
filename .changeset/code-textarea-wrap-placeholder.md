---
'@fuzdev/fuz_code': patch
---

fix: `CodeTextarea` keeps its highlights aligned with its text in more places, and shows more of its text

- below a word longer than the line, under a changed `--input_padding_x`, and where the page sets `text-align`, `text-indent`, `text-transform`, `letter-spacing`, or `word-spacing`
- its `placeholder` shows, which was transparent with fuz_css
- text typed before the page hydrates, or without JS, shows
