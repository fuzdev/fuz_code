---
'@fuzdev/fuz_code': patch
---

fix: ts highlighting ends a type before a `readonly`, `abstract`, or `new` on the next line, reads generic function types (`<A>(a: A) => B`) and return types like `(<T>(a: T) => T)` whole, no longer reads comparisons with `<=`, arithmetic, or equality between them (`a < b + 1, c > (d)`) as a generic call, no longer styles a value after `import {type A} from 'x'` as a type, reads `else a:` as a label, never runs a regex across lines, and no longer slows down quadratically on a line of `/`s that start no regex
