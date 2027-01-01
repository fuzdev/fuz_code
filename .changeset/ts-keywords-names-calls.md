---
'@fuzdev/fuz_code': patch
---

fix: TS and JS highlighting tells more names from keywords, and finds more calls

- a reserved word that names a property, a parameter, or a tuple element is no keyword (`{class: a}`, `{default: b}`, `{for?: C}`)
- `from`, `as`, `is`, `of`, `satisfies`, `type`, `interface`, `readonly`, `declare`, and `abstract` are plain where they're a variable or a function (`let from = a`, `f(readonly)`, `for (const type of types)`), and so is a variable named `as` in `as[0]` and `as < b`
- `satisfies(a)` on the line after an expression with no semicolon is a call
- `override`, `accessor`, and `using` are keywords, and so are the `module` of `declare module 'a'` and the `async` of `async #a() {}`, `async [a]() {}`, and `async <T>(a: T) => b`
- `object` is a builtin in types
- `a?.(b)` and `a!(b)` are calls
- the `b` of `a ? b : (c) => d` is no function-valued variable, and the `#b` of `#b = () => c` is one
