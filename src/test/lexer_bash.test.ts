import { describe, test, assert } from 'vitest';
import { readFileSync } from 'node:fs';

import { syntax_styler_global } from '#lib/syntax_styler_global.ts';
import { syntax_events_to_tokens, validate_syntax_events } from '#lib/lexer.ts';

const tokens_of = (text: string): Array<[string, string]> =>
	syntax_events_to_tokens(syntax_styler_global.lex(text, 'bash')).map((t) => [
		t.type,
		text.slice(t.start, t.end)
	]);

const picked = (text: string, types: Array<string>): Array<[string, string]> =>
	tokens_of(text).filter(([type]) => types.includes(type));

describe('lexer_bash words', () => {
	test('keywords, builtins, booleans by lookup', () => {
		assert.deepEqual(picked('if true; then echo hi; fi', ['keyword', 'builtin', 'boolean']), [
			['keyword', 'if'],
			['boolean', 'true'],
			['keyword', 'then'],
			['builtin', 'echo'],
			['keyword', 'fi']
		]);
	});

	test('keywords and builtins are only where a command can start', () => {
		const types = ['keyword', 'builtin'];
		const words = (text: string): string =>
			picked(text, types)
				.map(([, t]) => t)
				.join(' ');
		for (const [text, expected] of [
			['cargo test', ''],
			['npm run test -- --if done', ''],
			['echo read the docs for time', 'echo'],
			['sudo apt install in', ''],
			['test -f a && test b || test c; test d & test e | test f', 'test test test test test test'],
			['a\ntest', 'test'],
			['a $(test b) test', 'test'],
			['a `test b` test', 'test'],
			['diff <(cd a) >(cd b) cd', 'cd cd'],
			['! test a', 'test'],
			['time cd a', 'time cd'],
			// a prompt, as in the docs' fences
			['$ cd a\n$ npm test', 'cd'],
			// a leading assignment
			['A=1 B+=cd cd a', 'cd'],
			['a[0]=test cd a', 'cd'],
			// a process substitution is an argument
			['a <(cd b) time', 'cd'],
			['a <(cd b | (cd c)) time', 'cd cd'],
			['A="$x" cd test', 'cd'],
			['A=$(pwd) cd test', 'pwd cd'],
			['a=test', ''],
			['a=(!(x) test) cd', 'cd'],
			['a=(!(x (y) ) test) cd', 'cd'],
			// an escaped `=` opens no array
			['a\\=(cd)', 'cd'],
			// a `[[` left open ends at a `;` before a blank
			['[[ a ; cd', 'cd'],
			// a redirect holds no command
			['a >& test', ''],
			['a >| test', ''],
			['a &> test', ''],
			['a 2>&1 | cd', 'cd']
		] as const) {
			assert.strictEqual(words(text), expected, text);
		}
	});

	test('the parts of a compound command', () => {
		const types = ['keyword', 'builtin'];
		const words = (text: string): string =>
			picked(text, types)
				.map(([, t]) => t)
				.join(' ');
		for (const [text, expected] of [
			['for in in in do done; do cd a; done', 'for in do cd done'],
			['for x do cd; done', 'for do cd done'],
			['for x; do echo do; done', 'for do echo done'],
			['select in; do cd; done', 'select do cd done'],
			['a `for x` `in`', 'for'],
			['for x\nin test\ndo cd\ndone', 'for in do cd done'],
			['for ((i = 0; time < 1; i++)) do cd; done', 'for do cd done'],
			['for ((;;)) { cd a; }\na foo in b', 'for cd'],
			['function my-func { cd a; }', 'function cd'],
			['select x in cd; do break; done', 'select in do break done'],
			['if (cd a) then cd b; fi', 'if cd then cd fi'],
			['if [[ a && cd || test ]] then cd; fi', 'if then cd fi'],
			['if [ a ]; then { cd a; } else cd b; fi', 'if then cd else cd fi'],
			['{ cd a; } && cd b', 'cd cd'],
			['a {cd,test} \\{ cd', ''],
			['f() { cd a; }', 'cd'],
			['function cd { cd a; }', 'function cd'],
			// the pattern of a case is text
			['case $1 in test) cd a ;; cd | "b" | -c) test b ;; esac', 'case in cd test esac'],
			['case in in\n(test) cd ;;&\n  done) cd ;&\nesac; cd', 'case in cd cd esac cd'],
			['case a in\n@(cd|test)) cd ;;\nesac', 'case in cd esac'],
			// and so are the words of an array
			['a=(test cd\ndone if) cd b', 'cd'],
			['declare -a a=(test\ncd) cd', 'declare'],
			// a regex can hold operators
			['[[ $a =~ ^(cd|test)$ ]] && cd', 'cd'],
			['(( time * wait )) && cd', 'cd']
		] as const) {
			assert.strictEqual(words(text), expected, text);
		}
		assert.deepEqual(picked('function cd { a; }', ['function']), [['function', 'cd']]);
		assert.deepEqual(picked('function a-b.c() { a; }', ['function']), [['function', 'a-b.c']]);
	});

	test('keywords, builtins, and booleans are whole words', () => {
		const types = ['keyword', 'builtin', 'boolean'];
		for (const text of [
			'run-test',
			'test.sh',
			'./test',
			'/usr/bin/test a',
			'test/run',
			'if-exists',
			'cd$x',
			'done"a"',
			'test:cross',
			'a-true',
			'echo.x true.x',
			'is:true'
		]) {
			assert.deepEqual(picked(text, types), [], text);
		}
		for (const text of ['a=true', '--a=true', 'a true', '[ $a = true ]', 'true']) {
			assert.deepEqual(picked(text, types), [['boolean', 'true']], text);
		}
	});

	test('word boundaries — local_var is not the local keyword', () => {
		assert.deepEqual(picked('local_var=1', ['keyword']), []);
		assert.deepEqual(picked('local x=1', ['keyword']), [['keyword', 'local']]);
	});

	test('a line continuation after `function` keeps the name a function', () => {
		for (const name of ['foo', 'done']) {
			assert.deepEqual(
				picked(`function \\\n${name} { :; }`, ['keyword', 'function']),
				[
					['keyword', 'function'],
					['function', name]
				],
				name
			);
		}
	});

	test('function definitions, both styles', () => {
		assert.deepEqual(picked('greet() { :; }', ['function']), [['function', 'greet']]);
		assert.deepEqual(picked('greet ( ) { :; }', ['function']), [['function', 'greet']]);
		assert.deepEqual(picked('function cleanup { :; }', ['keyword', 'function']), [
			['keyword', 'function'],
			['function', 'cleanup']
		]);
	});
});

describe('lexer_bash variables and expansions', () => {
	test('special, braced, and named variables', () => {
		assert.deepEqual(picked('echo $0 $@ ${name} ${arr[0]} $HOME', ['variable']), [
			['variable', '$0'],
			['variable', '$@'],
			['variable', '${name}'],
			['variable', '${arr[0]}'],
			['variable', '$HOME']
		]);
	});

	test('an unbraced positional parameter is one digit', () => {
		assert.deepEqual(picked('"$10 $1a ${10} $a1"', ['variable']), [
			['variable', '$1'],
			['variable', '$1'],
			['variable', '${10}'],
			['variable', '$a1']
		]);
	});

	test('command substitution is a container with nested bash', () => {
		assert.deepEqual(tokens_of('$(echo hi)'), [
			['command_substitution', '$(echo hi)'],
			['punctuation', '$('],
			['builtin', 'echo'],
			['punctuation', ')']
		]);
	});

	test('legacy backtick command substitution is a container', () => {
		assert.deepEqual(tokens_of('`echo hi`'), [
			['command_substitution', '`echo hi`'],
			['punctuation', '`'],
			['builtin', 'echo'],
			['punctuation', '`']
		]);
	});

	test('backtick substitution nests inside a double-quoted string', () => {
		const lexed = syntax_styler_global.lex('"a `id` b"', 'bash');
		assert.deepEqual(validate_syntax_events(lexed), []);
		const types = syntax_events_to_tokens(lexed).map((t) => t.type);
		assert.strictEqual(types.filter((t) => t === 'command_substitution').length, 1);
		assert.strictEqual(types.filter((t) => t === 'string').length, 1);
	});

	test('nested command substitution inside a double-quoted string', () => {
		const lexed = syntax_styler_global.lex('"a $(echo "b $(echo c)")"', 'bash');
		assert.deepEqual(validate_syntax_events(lexed), []);
		const types = syntax_events_to_tokens(lexed).map((t) => t.type);
		assert.strictEqual(types.filter((t) => t === 'command_substitution').length, 2);
		assert.strictEqual(types.filter((t) => t === 'string').length, 2);
	});

	test('a comment inside $(…) does not close the substitution', () => {
		// the substitution's end is discovered during real tokenization, so the
		// `)` inside the comment cannot close it early — it runs to line end and
		// the substitution extends to the real `)` on the next line
		const text = '$(echo hi # not done)\necho more)';
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'bash')), []);
		assert.deepEqual(picked(text, ['command_substitution', 'comment']), [
			['command_substitution', text],
			['comment', '# not done)']
		]);
	});

	test('a malformed substitution interior propagates to the window end', () => {
		// an unterminated single-quoted string consumes the closing `)`, so the
		// damage extends editor-style instead of being contained
		const text = "$(echo 'oops) more";
		const lexed = syntax_styler_global.lex(text, 'bash');
		assert.deepEqual(validate_syntax_events(lexed), []);
		assert.deepEqual(picked(text, ['command_substitution']), [['command_substitution', text]]);
	});

	test('text joined to an expansion, a string, or an escaped char is not a word of its own', () => {
		const types = ['keyword', 'builtin', 'boolean', 'function', 'file_descriptor'];
		for (const prefix of [
			'$1',
			'$@',
			'${x}',
			'$(x)',
			'$((1))',
			'`x`',
			'"a"',
			'"$(x)"',
			"'a'",
			"$'a'",
			'a\\ '
		]) {
			for (const word of ['done', 'echo', 'true', 'foo()', '0>f', '0<f']) {
				assert.deepEqual(picked(prefix + word, types), [], prefix + word);
			}
			// a word after a separator is one again
			assert.deepEqual(
				picked(`${prefix};done;${prefix}\ndone 2>f`, types),
				[
					['keyword', 'done'],
					['keyword', 'done'],
					['file_descriptor', '2']
				],
				prefix
			);
		}
		// a line continuation, an opened substitution, and a closed heredoc join nothing
		assert.deepEqual(picked('a; \\\ndone', types), [['keyword', 'done']]);
		assert.deepEqual(picked('$(true)', types), [['boolean', 'true']]);
		assert.deepEqual(picked('cat <<A <<B\n$(x)\nA\n$(x)\nB\ndone', types), [['keyword', 'done']]);
		// nor does an expansion of the text lexed before, whose frame is reused
		picked('$(x)', types);
		assert.deepEqual(picked('aa; done', types), [['keyword', 'done']]);
		// within backticks an escaped one opens a nested substitution
		assert.deepEqual(picked('`basename \\`pwd\\``', types), [['builtin', 'pwd']]);
	});

	test('a `#` after an escaped blank starts no comment', () => {
		assert.deepEqual(picked('echo a\\ #b; done', ['comment', 'keyword']), [['keyword', 'done']]);
		assert.deepEqual(picked('echo a\\  #b done', ['comment', 'keyword']), [['comment', '#b done']]);
	});

	test('a line continuation inside a word does not split it', () => {
		const types = ['keyword', 'builtin', 'boolean', 'function', 'file_descriptor', 'comment'];
		for (const br of ['\\\n', '\\\r\n']) {
			for (const prefix of ['$1', 'a', 'a-', 'a\\ ', '"a"', '$(x)', `a${br}`]) {
				for (const word of ['done', 'foo()', '0>f', '#b done']) {
					const text = prefix + br + word;
					assert.deepEqual(
						picked(text, types).filter(([, s]) => s !== 'done' || word !== '#b done'),
						[],
						text
					);
				}
			}
			// after a blank, an operator, or an opener, the next line starts a word
			for (const prefix of ['a; ', `a; ${br}`, 'a;', 'a|', '$(', '`', '`a \\`', '']) {
				assert.deepEqual(
					picked(`${prefix}${br}done`, types),
					[['keyword', 'done']],
					`${prefix}${br}done`
				);
				assert.deepEqual(
					picked(`${prefix}${br}#b done`, types),
					[['comment', '#b done']],
					`${prefix}${br}#b done`
				);
			}
		}
	});

	test('double-quoted strings expand, single-quoted do not', () => {
		assert.deepEqual(picked('"$a" \'$a\'', ['string', 'variable']), [
			['string', '"$a"'],
			['variable', '$a'],
			['string', "'$a'"]
		]);
	});

	test('a bare $ before a non-name char is plain', () => {
		assert.deepEqual(picked('"x$"', ['variable']), []);
	});

	test('nested and quoted parameter expansions span the balanced braces', () => {
		assert.deepEqual(picked('echo ${a:-${b}} ${c%"}"} "${d:-${e}}"', ['variable']), [
			['variable', '${a:-${b}}'],
			['variable', '${c%"}"}'],
			['variable', '${d:-${e}}']
		]);
	});

	test('an unterminated ${ nest extends to the window end without throwing', () => {
		const lexed = syntax_styler_global.lex('echo ${a:-${b}', 'bash');
		assert.deepEqual(validate_syntax_events(lexed), []);
	});
});

describe('lexer_bash arithmetic', () => {
	test('$((…)) is distinct from command substitution', () => {
		const tokens = tokens_of('$(( 2 + 3 ))');
		assert.deepEqual(picked('$(( 2 + 3 ))', ['command_substitution']), []);
		assert.deepEqual(tokens, [
			['punctuation', '$(('],
			['number', '2'],
			['number', '3'],
			['punctuation', '))']
		]);
	});

	test('$(…) command substitution still parses', () => {
		assert.deepEqual(picked('$(date)', ['command_substitution']), [
			['command_substitution', '$(date)']
		]);
	});

	test('stray text between arithmetic closers keeps the parens separate', () => {
		const text = '$((x) y)';
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'bash')), []);
		assert.deepEqual(picked(text, ['punctuation']), [
			['punctuation', '$(('],
			['punctuation', ')'],
			['punctuation', ')']
		]);
	});
});

describe('lexer_bash shifts in arithmetic', () => {
	test('`<<` is an operator in `((…))` and `$((…))`, not a heredoc', () => {
		for (const text of [
			'((x << 2))\necho hi\n',
			'((y = (x << 2) + 1))\necho hi\n',
			'(((x << 2)))\necho hi\n',
			'y=$((x << 2))\necho hi\n',
			'y=$(( (x + 1) << 2 ))\necho hi\n',
			'for ((i = 0; i < x << 2; i++)); do :; done\necho hi\n'
		]) {
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'bash')), []);
			assert.deepEqual(picked(text, ['heredoc', 'heredoc_delimiter']), [], text);
			assert.ok(
				picked(text, ['operator']).some(([, t]) => t === '<<'),
				text
			);
			assert.deepEqual(picked(text, ['builtin']), [['builtin', 'echo']], text);
		}
	});

	test('the digit before `<<` in arithmetic is a number, not a file descriptor', () => {
		assert.deepEqual(picked('((1<<2))', ['number', 'file_descriptor', 'operator']), [
			['number', '1'],
			['operator', '<<'],
			['number', '2']
		]);
		// two nested subshells, which only look like arithmetic
		assert.deepEqual(picked('((a 4>&-) | b)', ['number', 'file_descriptor']), [
			['file_descriptor', '4']
		]);
	});

	test('a heredoc still starts after arithmetic, and in what only looks like it', () => {
		for (const text of [
			'((x << 2)); cat <<EOF\nhi\nEOF\n',
			'echo $((x << 2)) <<EOF\nhi\nEOF\n',
			'((echo a) ; cat <<EOF\nhi\nEOF\n)\n',
			'((echo a) ; (cat <<EOF\nhi\nEOF\n))\n',
			'echo $((echo a) ; cat <<EOF\nhi\nEOF\n)\n',
			'(( $(cat <<EOF\n1\nEOF\n) << 2 ))\n'
		]) {
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'bash')), []);
			assert.deepEqual(
				picked(text, ['heredoc_delimiter']),
				[
					['heredoc_delimiter', '<<EOF'],
					['heredoc_delimiter', 'EOF']
				],
				text
			);
		}
	});

	test('an unclosed `((` does not carry into the next lex', () => {
		tokens_of('((x');
		assert.deepEqual(picked('cat <<EOF\nhi\nEOF\n', ['heredoc']), [['heredoc', '<<EOF\nhi\nEOF']]);
	});
});

describe('lexer_bash numbers, operators, descriptors', () => {
	test('number formats', () => {
		assert.deepEqual(picked('x=0xFF y=077 z=2#1010 w=42', ['number']), [
			['number', '0xFF'],
			['number', '077'],
			['number', '2#1010'],
			['number', '42']
		]);
	});

	test('operators and here-string vs heredoc', () => {
		assert.deepEqual(picked('a || b && c | d <<< e', ['operator']), [
			['operator', '||'],
			['operator', '&&'],
			['operator', '|'],
			['operator', '<<<']
		]);
	});

	test('file descriptors around redirections', () => {
		assert.deepEqual(picked('cmd 2>&1', ['file_descriptor', 'operator']), [
			['file_descriptor', '2'],
			['operator', '>'],
			['file_descriptor', '&1']
		]);
	});

	test('bare = is plain, but == and =~ are operators', () => {
		assert.deepEqual(picked('x=1; [[ $x == 1 ]]; [[ $x =~ a ]]', ['operator']), [
			['operator', '=='],
			['operator', '=~']
		]);
	});
});

describe('lexer_bash heredocs', () => {
	test('one with no body, at the end of the text or a substitution', () => {
		const types = ['heredoc', 'heredoc_delimiter'];
		assert.deepEqual(picked('cat <<E', types), [['heredoc_delimiter', '<<E']]);
		assert.deepEqual(picked('cat <<E | a\n', types), [['heredoc_delimiter', '<<E']]);
		assert.deepEqual(picked('`cat <<E`', types), [['heredoc_delimiter', '<<E']]);
	});

	test('unquoted heredoc is a container that expands variables', () => {
		const text = 'cat <<EOF\nhi ${name}\nEOF\n';
		// `cat` is plain — it is an external command, not a bash builtin
		assert.deepEqual(tokens_of(text), [
			['heredoc', '<<EOF\nhi ${name}\nEOF'],
			['heredoc_delimiter', '<<EOF'],
			['variable', '${name}'],
			['heredoc_delimiter', 'EOF']
		]);
	});

	test('quoted heredoc does not expand', () => {
		const text = "cat <<'END'\nno $expansion\nEND\n";
		assert.deepEqual(picked(text, ['variable', 'heredoc_delimiter']), [
			['heredoc_delimiter', "<<'END'"],
			['heredoc_delimiter', 'END']
		]);
	});

	test('<<- allows an indented closing delimiter', () => {
		const text = 'cat <<-EOF\n\tbody\n\tEOF\n';
		const tokens = tokens_of(text);
		assert.ok(tokens.some(([type, t]) => type === 'heredoc_delimiter' && t === 'EOF'));
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'bash')), []);
	});

	test('<<- strips tabs from the closing delimiter line, not spaces', () => {
		const text = 'cat <<-EOF\n  EOF\nbody\n\t\tEOF\necho hi\n';
		assert.deepEqual(picked(text, ['heredoc', 'builtin']), [
			['heredoc', '<<-EOF\n  EOF\nbody\n\t\tEOF'],
			['builtin', 'echo']
		]);
	});

	test('the delimiter is a whole shell word, with its quoting removed', () => {
		// each opener with the line that closes it, as bash 5.2 reads them
		for (const [opener, closer, expands] of [
			['<<EOF-1', 'EOF-1', true],
			['<<a.b', 'a.b', true],
			['<<$x', '$x', true],
			["<<'EOF-1'", 'EOF-1', false],
			['<<"A B"', 'A B', false],
			['<<\\EOF', 'EOF', false],
			['<<E"O F"', 'EO F', false],
			["<<$'EOF'", 'EOF', false],
			['<<"a\\"b c"', 'a"b c', false],
			["<<$'a\\'b c'", "a'b c", false],
			["<<$'a\\\\b'", 'a\\b', false],
			// `$$` is a pair, so the `$` before the quote belongs to it
			['<<$$', '$$', true],
			["<<$$'q'", '$$q', false],
			['<<$$"q"', '$$q', false],
			["<<$$$'q'", '$$q', false]
		] as const) {
			const text = `cat ${opener}\n$v\n${closer}\necho hi\n`;
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'bash')), []);
			assert.deepEqual(
				picked(text, ['heredoc_delimiter', 'variable', 'builtin']),
				[
					['heredoc_delimiter', opener],
					...(expands ? [['variable', '$v'] as [string, string]] : []),
					['heredoc_delimiter', closer],
					['builtin', 'echo']
				],
				opener
			);
		}
	});

	test('the delimiter word ends at a shell metacharacter', () => {
		for (const rest of ['; echo', '|echo', '>f echo', ' && echo']) {
			const text = `cat <<EOF${rest}\nhi\nEOF\n`;
			assert.deepEqual(picked(text, ['heredoc_delimiter']), [
				['heredoc_delimiter', '<<EOF'],
				['heredoc_delimiter', 'EOF']
			]);
		}
	});

	test('a line continuation ends the delimiter word', () => {
		const text = 'cat <<EOF\\\n| tr a-z A-Z\nhi $x\nEOF\n';
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'bash')), []);
		assert.deepEqual(picked(text, ['heredoc_delimiter', 'operator', 'variable']), [
			['heredoc_delimiter', '<<EOF'],
			['operator', '|'],
			['variable', '$x'],
			['heredoc_delimiter', 'EOF']
		]);
	});

	test('`<<` before a comment, a substitution, or no delimiter is an operator', () => {
		assert.deepEqual(picked('cat << # c\necho\n', ['heredoc_delimiter', 'operator', 'comment']), [
			['operator', '<<'],
			['comment', '# c']
		]);
		for (const text of [
			'cat <<$(foo)\nhi\n$(foo)\necho z\n',
			'cat <<`a b`\nhi\n`a b`\necho z\n',
			'cat <<${x y}\nhi\necho z\n',
			'cat <<\necho\n',
			// an opening quote with nothing after it, which bash reads on past the line
			"cat <<'\nx\n\n'\necho z\n",
			'cat <<"\nx\n\n"\necho z\n',
			"cat <<$'\nx\n\n'\necho z\n",
			"cat <<'''\nx\n\n'\necho z\n"
		]) {
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'bash')), []);
			assert.deepEqual(
				picked(text, ['heredoc_delimiter', 'operator', 'builtin']),
				[
					['operator', '<<'],
					['builtin', 'echo']
				],
				text
			);
		}
	});

	test('a backslash is literal in the plain quote after a `$$`', () => {
		assert.deepEqual(
			picked("cat <<$$'a\\'; done\nx\n$$a\\\nif", ['heredoc_delimiter', 'keyword']),
			[
				['heredoc_delimiter', "<<$$'a\\'"],
				['keyword', 'done'],
				['heredoc_delimiter', '$$a\\'],
				['keyword', 'if']
			]
		);
	});

	test('an empty quoted delimiter closes at the first empty line', () => {
		for (const [text, heredoc] of [
			["cat <<''\nif $x\n\ndone", "<<''\nif $x\n"],
			['cat <<""\nif\n\ndone', '<<""\nif\n'],
			["cat <<''\r\nif\r\n\r\ndone", "<<''\r\nif\r\n"],
			["cat <<-''\nif\n\t\ndone", "<<-''\nif\n\t"],
			["cat <<''\n\ndone", "<<''\n"],
			// a blank is not empty, and without an empty line the body runs to the end
			["cat <<''\nif\n \n\ndone", "<<''\nif\n \n"],
			["cat <<''\nif\nfi", "<<''\nif\nfi"]
		] as const) {
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'bash')), [], text);
			assert.deepEqual(
				picked(text, ['heredoc', 'variable', 'keyword']),
				[
					['heredoc', heredoc],
					...(text.endsWith('done') ? [['keyword', 'done'] as [string, string]] : [])
				],
				text
			);
		}
		// queued, with an empty body or not
		for (const body of ['', 'if\n']) {
			const text = `cat <<'' <<B\n${body}\nfi\nB\ndone`;
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'bash')), [], text);
			assert.deepEqual(picked(text, ['heredoc_delimiter', 'keyword']), [
				['heredoc_delimiter', "<<''"],
				['heredoc_delimiter', '<<B'],
				['heredoc_delimiter', 'B'],
				['keyword', 'done']
			]);
		}
	});

	test('a backslash keeps a `$` in the body literal', () => {
		const text = 'cat <<EOF\n\\$a \\\\$b \\\\\\$c \\$(d) $e\nEOF\n';
		assert.deepEqual(picked(text, ['variable', 'command_substitution']), [
			['variable', '$b'],
			['variable', '$e']
		]);
	});

	test('a body expands after a `${…}` that ends on a later line', () => {
		assert.deepEqual(picked('cat <<EOF\n${a:-\n} $b\nEOF\n', ['variable']), [
			['variable', '${a:-\n}'],
			['variable', '$b']
		]);
	});

	test('a line ending in an odd run of backslashes joins the next, which then does not close', () => {
		for (const [text, heredoc] of [
			['cat <<EOF\nfoo\\\nEOF\nEOF\ndone', '<<EOF\nfoo\\\nEOF\nEOF'],
			['cat <<EOF\r\nfoo\\\r\nEOF\r\nEOF\r\ndone', '<<EOF\r\nfoo\\\r\nEOF\r\nEOF'],
			['cat <<EOF\n$x\\\nEOF\nEOF\ndone', '<<EOF\n$x\\\nEOF\nEOF'],
			['cat <<EOF\n$(x)\\\nEOF\nEOF\ndone', '<<EOF\n$(x)\\\nEOF\nEOF'],
			['cat <<EOF\n\\\\\\\nEOF\nEOF\ndone', '<<EOF\n\\\\\\\nEOF\nEOF'],
			// an even run is escaped backslashes, and a quoted heredoc joins nothing
			['cat <<EOF\nfoo\\\\\nEOF\ndone', '<<EOF\nfoo\\\\\nEOF'],
			["cat <<'EOF'\nfoo\\\nEOF\ndone", "<<'EOF'\nfoo\\\nEOF"],
			// joined to nothing, the delimiter is still the whole line
			['cat <<EOF\n\\\n\\\nEOF\ndone', '<<EOF\n\\\n\\\nEOF'],
			['cat <<-EOF\n\t\\\nEOF\ndone', '<<-EOF\n\t\\\nEOF'],
			['cat <<-EOF\n\\\n\tEOF\ndone', '<<-EOF\n\\\n\tEOF']
		] as const) {
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'bash')), [], text);
			assert.deepEqual(
				picked(text, ['heredoc', 'keyword']),
				[
					['heredoc', heredoc],
					['keyword', 'done']
				],
				text
			);
		}
	});

	test('plain << requires the closing delimiter at column 0', () => {
		// the indented `\tEOF` is body; the column-0 `EOF` closes
		const text = 'cat <<EOF\n\tEOF\nbody\nEOF\n';
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'bash')), []);
		assert.ok(
			tokens_of(text).some(([type, t]) => type === 'heredoc' && t === '<<EOF\n\tEOF\nbody\nEOF')
		);
	});

	test('a closing delimiter with trailing whitespace does not close', () => {
		// `EOF ` (trailing space) is body; the exact `EOF` closes
		const text = 'cat <<EOF\nEOF \nbody\nEOF\n';
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'bash')), []);
		assert.ok(
			tokens_of(text).some(([type, t]) => type === 'heredoc' && t === '<<EOF\nEOF \nbody\nEOF')
		);
	});

	test('unterminated heredoc extends to the window end without throwing', () => {
		const lexed = syntax_styler_global.lex('cat <<EOF\nbody with no close\n', 'bash');
		assert.deepEqual(validate_syntax_events(lexed), []);
	});

	test('multiple heredocs on one line drain in redirect order with mixed quoting', () => {
		const text = "cat <<'Q' <<U\nno $(x)\nQ\nyes $(y)\nU\nafter\n";
		const lexed = syntax_styler_global.lex(text, 'bash');
		assert.deepEqual(validate_syntax_events(lexed), []);
		const tokens = syntax_events_to_tokens(lexed);
		// two bodies, consumed in redirect order
		assert.equal(tokens.filter((t) => t.type === 'heredoc').length, 2);
		// the quoted body does not expand; the unquoted one does
		const subs = tokens.filter((t) => t.type === 'command_substitution');
		assert.deepEqual(
			subs.map((t) => text.slice(t.start, t.end)),
			['$(y)']
		);
	});

	test('a heredoc body containing `)` does not close an enclosing substitution', () => {
		const text = '$(cat <<EOF\na ) b\nEOF\n)';
		const lexed = syntax_styler_global.lex(text, 'bash');
		assert.deepEqual(validate_syntax_events(lexed), []);
		assert.deepEqual(picked(text, ['command_substitution']), [['command_substitution', text]]);
	});

	test('CRLF line endings still close the heredoc', () => {
		const text = 'cat <<EOF\r\nbody ${x}\r\nEOF\r\n';
		const lexed = syntax_styler_global.lex(text, 'bash');
		assert.deepEqual(validate_syntax_events(lexed), []);
		const tokens = syntax_events_to_tokens(lexed);
		// the closing delimiter is found (not swallowed into a runaway body)
		assert.ok(
			tokens.some((t) => t.type === 'heredoc_delimiter' && text.slice(t.start, t.end) === 'EOF')
		);
		assert.ok(tokens.some((t) => t.type === 'variable'));
		// one container from the opener, as with LF
		assert.deepEqual(picked(text, ['heredoc']), [['heredoc', '<<EOF\r\nbody ${x}\r\nEOF']]);
	});
});

describe('lexer_bash escapes', () => {
	test('a backslash outside quotes makes the next char literal', () => {
		const text =
			"case $x in\n  *\\`* | *\\'* | *\\\"* | *' '* ) exit 1 ;;\nesac\n# a `comment`\necho \\$HOME";
		assert.deepEqual(
			tokens_of(text).filter(([type]) => type !== 'operator'),
			[
				['keyword', 'case'],
				['variable', '$x'],
				['keyword', 'in'],
				['string', "' '"],
				['punctuation', ')'],
				['builtin', 'exit'],
				['number', '1'],
				['keyword', 'esac'],
				['comment', '# a `comment`'],
				['builtin', 'echo']
			]
		);
	});

	test('a backslash before a newline continues the line', () => {
		assert.deepEqual(picked('echo a \\\n  b', ['builtin']), [['builtin', 'echo']]);
	});
});

describe('lexer_bash comments', () => {
	test('comments require a preceding boundary; $# is a variable', () => {
		assert.deepEqual(picked('echo $# # trailing', ['comment', 'variable']), [
			['variable', '$#'],
			['comment', '# trailing']
		]);
	});

	test('a `#` straight after a metachar starts a comment', () => {
		for (const [text, comment] of [
			['echo a;#done', '#done'],
			['echo a|#done\ncat', '#done'],
			['echo a&#done', '#done'],
			['(#done\na)', '#done'],
			['(a)#done', '#done'],
			['a >#done', '#done'],
			['a <#done', '#done'],
			['((1))#done', '#done'],
			['`#done`', '#done'],
			['\\\\`#done`', '#done'],
			['$(echo x;#)\n)', '#)'],
			['[[ $a =~ [[:space:]] ]];#done', '#done'],
			['[[ $(a;#done\n) ]]', '#done'],
			['$([[ a)$(a;#done\n)', '#done'],
			['a [[:alpha:]]*;#done', '#done'],
			['a-[[ b;#done', '#done'],
			// past an extglob pattern, or no pattern at all
			['@(a|b);#done', '#done'],
			['a\\@(#done\n)', '#done'],
			['`@(a`; `a;#done`', '#done'],
			['[[ $a =~ [+(] ]];#done', '#done']
		] as const) {
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'bash')), [], text);
			assert.deepEqual(picked(text, ['comment', 'keyword']), [['comment', comment]], text);
		}
		assert.deepEqual(picked('$(echo x;#)\n)', ['command_substitution']), [
			['command_substitution', '$(echo x;#)\n)']
		]);
		// not an escaped one, the end of an expansion, or arithmetic
		for (const text of [
			'a\\;#b',
			'a\\`#b',
			'$(x)#b',
			'`x`#b',
			'$((1))#b',
			'$((#b))',
			'$((16#ff))',
			// a regex or a pattern in `[[ … ]]`
			'[[ $a =~ ^([a-z]+)#([0-9]+)$ ]]',
			'[[ $a =~ ^[[:space:]]*(#|$) ]]',
			'[[ $a =~ ^(//|#) ]]',
			'[[ $a =~ [\\ ]](#|$) ]]',
			'[[ $a == @(#*|x) ]]',
			'[[ $(b) =~ (#) ]]',
			// an extglob pattern
			'rm !(#*|*.c)',
			'ls @(a|#b)',
			'ls @(a|(b)|#c)',
			'@(x)#b'
		]) {
			assert.deepEqual(picked(text, ['comment']), [], text);
		}
	});

	test('shebang at file start', () => {
		assert.deepEqual(tokens_of('#!/bin/bash\nx')[0], ['shebang', '#!/bin/bash']);
	});
});

describe('lexer_bash sample', () => {
	const content = readFileSync('src/test/fixtures/samples/sample_complex.sh', 'utf8');

	test('sample lexes with valid invariants', () => {
		const lexed = syntax_styler_global.lex(content, 'bash');
		assert.deepEqual(validate_syntax_events(lexed), []);
	});

	test('sample produces its characteristic token types', () => {
		const types = new Set(
			syntax_events_to_tokens(syntax_styler_global.lex(content, 'bash')).map((t) => t.type)
		);
		for (const t of [
			'builtin',
			'keyword',
			'string',
			'variable',
			'command_substitution',
			'comment'
		]) {
			assert.ok(types.has(t), `expected a ${t} token in the sample`);
		}
	});

	test('every prefix lexes without throwing, with valid invariants', () => {
		for (let len = 0; len <= content.length; len += 11) {
			const prefix = content.slice(0, len);
			const lexed = syntax_styler_global.lex(prefix, 'bash');
			assert.deepEqual(validate_syntax_events(lexed), [], `prefix of length ${len}`);
		}
	});

	test('lexing is deterministic', () => {
		const a = syntax_events_to_tokens(syntax_styler_global.lex(content, 'bash'));
		const b = syntax_events_to_tokens(syntax_styler_global.lex(content, 'bash'));
		assert.deepEqual(a, b);
	});
});

describe('lexer_bash deep nesting', () => {
	test('deeply nested command substitutions tokenize fully without overflowing the stack', () => {
		const depth = 20000;
		const input = '$('.repeat(depth) + 'x' + ')'.repeat(depth);
		const lexed = syntax_styler_global.lex(input, 'bash');
		assert.deepEqual(validate_syntax_events(lexed), []);
		const types = syntax_events_to_tokens(lexed).map((t) => t.type);
		assert.equal(types.filter((t) => t === 'command_substitution').length, depth);
	});

	test('deeply nested arithmetic expansions tokenize fully without overflowing the stack', () => {
		const depth = 20000;
		const input = '$(('.repeat(depth) + '1' + '))'.repeat(depth);
		const lexed = syntax_styler_global.lex(input, 'bash');
		assert.deepEqual(validate_syntax_events(lexed), []);
		// the innermost literal is reached and tokenized — the depth cap this
		// replaced left interiors past its bound as plain text (the `$((`/`))`
		// punctuation runs coalesce into single leaves, so count the payload)
		const tokens = syntax_events_to_tokens(lexed);
		assert.equal(tokens.filter((t) => t.type === 'number').length, 1);
	});

	test('deep command substitutions alternating through double-quoted strings stay valid', () => {
		const depth = 5000;
		const input = '$("'.repeat(depth) + 'x' + '")'.repeat(depth);
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(input, 'bash')), []);
	});

	test('deep command substitutions alternating through heredoc bodies stay valid', () => {
		const depth = 2000;
		const input = '$(cat <<EOF\n'.repeat(depth) + 'x' + '\nEOF\n)'.repeat(depth);
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(input, 'bash')), []);
	});

	test('shallow nested command substitutions tokenize their interiors', () => {
		const types = tokens_of('echo $(echo $(date))').map(([type]) => type);
		assert.equal(types.filter((t) => t === 'command_substitution').length, 2);
	});
});
