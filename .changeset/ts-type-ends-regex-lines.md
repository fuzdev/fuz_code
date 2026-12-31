---
'@fuzdev/fuz_code': patch
---

fix: TS highlighting finds where more types start and end

- generic function types (`<A>(a: A) => B`), `unique symbol`, and `import('a').B` are whole types, and an arrow function's return type like `(<T>(a: T) => T)` no longer takes in the function's body
- a type ends before a `readonly`, `abstract`, `new`, or `[` on the next line
- what follows a builtin after `as` is a type (`as Promise<Foo | Bar>`), and `x as Foo[] ? A : B` is a ternary
- a value after an `import {type A} from 'x'` with no semicolon isn't styled as a type
- the `a:` of `else a:` and `do a:` is a label
