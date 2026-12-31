---
'@fuzdev/fuz_code': patch
---

fix: Rust highlighting recognizes chars with a byte escape (`'\x7f'`) or with many `_`s in a unicode one (`'\u{0___0___4___1}'`), and reads `x.0.1` as two tuple indexes instead of the float `0.1`
