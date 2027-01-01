---
'@fuzdev/fuz_code': patch
---

fix: TS highlighting finds where more types start and end

- generic function types (`<A>(a: A) => B`), `unique symbol`, and `import('a').B` are whole types, and an arrow function's return type like `(<T>(a: T) => T)` no longer takes in the function's body
- a type ends before a `readonly`, `abstract`, `new`, or `[` on the next line
- what follows `as` or `satisfies` is a whole type, as in `as {a: Foo}`, `as [Foo, Bar]`, `as readonly Foo[]`, `as keyof Foo`, `as ns.Foo`, `as () => Foo`, and `as Promise<Foo | Bar>`. `as object` is a builtin
- a half-typed type (`let a: {` or `b as [`) ends at a statement on a new line, such as `const c = 1`, `return d`, or `class E {}`
- a word after a `.` in a type is a name, so the lines after `type A = z.infer<typeof b>` with no semicolon aren't styled as part of it
- a type after `as` ends where an expression goes on, so `x as Foo[] ? A : B` is a ternary, and `x as Foo[] < y` and `x as Foo | number < y` compare
- a value after an `import {type A} from 'x'` with no semicolon isn't styled as a type
- the `a:` of `else a:` and `do a:` is a label
