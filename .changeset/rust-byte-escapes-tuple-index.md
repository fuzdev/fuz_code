---
'@fuzdev/fuz_code': patch
---

fix: rust highlighting recognizes chars with a byte escape (`'\x7f'`) and reads `x.0.1` as two tuple indexes instead of the float `0.1`
