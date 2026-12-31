---
'@fuzdev/fuz_code': patch
---

fix: TS and JS highlighting tells more generic calls from comparisons, and regexes from division

- `foo<{a: string; b: number}>(x)` and `foo<() => void>(x)` are generic calls, and a comment in type arguments no longer hides one (`foo<A /* > */, B>(x)`)
- comparisons with `<=`, or with `&&`, `||`, arithmetic, equality, or a ternary between them outside brackets, are not generic calls (`i < n && m > (k)`, `a < b + 1, c > (d)`)
- `/` after a postfix `++`, `--`, or `!` is division, and a regex never runs across lines
- `a?.5:b` is a ternary
- a line of many `/`s that start no regex, and many `<`s or `= (`s each followed by a backtick that never closes, no longer take quadratic time
