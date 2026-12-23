---
'@fuzdev/fuz_code': patch
---

fix: bash highlighting keeps a word split by a line continuation whole (`$1\` then `done`), starts a comment at a `#` right after `;`, `|`, `&`, `<`, `>`, a paren, or an opening backtick (`$(echo x;#)`), outside `((…))`, `[[ … ]]`, and patterns like `!(#*)`, reads `<<''` as a heredoc closed by an empty line and closes `<<$$'q'` on `$$q`, and puts a heredoc's opener in its `heredoc` token with CRLF line endings too, Markdown highlighting closes a fence that has spaces or tabs after it, and Rust highlighting counts the digits of `'\u{0___0___4___1}'` without its `_`s
