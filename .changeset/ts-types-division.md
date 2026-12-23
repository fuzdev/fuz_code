---
'@fuzdev/fuz_code': patch
---

fix: ts highlighting reads `/` after a postfix `++`, `--`, or `!` as division and `a?.5:b` as a ternary, takes `unique symbol` and `import('a').B` as whole types, sees `foo<{a: string; b: number}>(x)` and `foo<() => void>(x)` as generic calls, no longer takes comparisons like `i < n && m > (k)` for one, reads what follows a builtin after `as` (`as Promise<Foo | Bar>`) as a type and `x as Foo[] ? A : B` as a ternary, ends a type before a `[` on a new line, and no longer slows down quadratically on an unclosed template
