---
'@fuzdev/fuz_code': patch
---

perf: a text with many small embedded regions, tags, or list items, each with something in it that never closes, takes linear time instead of quadratic, and `render_syntax_html_lines` no longer gives huge output for very deep nesting: on each line it reopens only the innermost 64 spans
