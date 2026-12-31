---
'@fuzdev/fuz_code': patch
---

fix: TS highlighting finds more annotations, and ends more types where they end

- annotations are types after `export default (`, after `export {default}`, in a `case` clause's block, and in the blocks of a `catch` with no binding and of `static`
- so are those of quoted members (`'a-b': C`), index signatures (`[key: ID]: C`), optional methods (`a?(): B`), and members named `default`
- the return type of `(): (A | B) => {…}` no longer takes in the function's body
- the `>=` of `let a: Map<B, C>= d` closes the type arguments
- `import {type A /* c */} from 'a'` declares no alias, so the value after it isn't styled as a type
