---
'@fuzdev/fuz_code': patch
---

fix: `svelte_preprocess_fuz_code` keeps the grouping of a ternary's condition, so `content={(a ? b : c) ? 'x' : 'y'}` no longer picks the wrong content
