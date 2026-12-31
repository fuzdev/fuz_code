---
'@fuzdev/fuz_code': patch
---

fix: bash highlighting styles keywords and builtins only where bash reads them

- `test` is a builtin in `test -f a`, and plain in `npm run test`, as a `case` pattern, and in an array
- keywords, builtins, and booleans are whole words, so `run-test`, `test.sh`, and `--if-exists` hold none
