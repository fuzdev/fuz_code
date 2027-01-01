---
'@fuzdev/fuz_code': minor
---

break: `lex_markup_construct` takes no probe cache, for a custom lexer that calls it

- call `start_markup_probes(lexer)` at the start of the scan in place of `create_markup_probe_cache()`, and set `lexer.markup_probes_from` to the window's end after it. `MarkupProbeCache` is gone
- `MarkupLexMode` has a required `html`, whether the text follows HTML's syntax. `rcdata`, `special_attrs`, and `attr_comments` are gone, since `html` and `lex_expression` decide them
