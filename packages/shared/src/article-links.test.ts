import { describe, expect, test } from "bun:test";

import { extractArticleLinks } from "./article-links.js";

describe("article links", () => {
	test("parses Markdown and GFM links, references, formatting and autolinks", () => {
		expect(
			extractArticleLinks(`https://example.com/a#first
[**Useful** \`label\`](https://EXAMPLE.com:443/a#second)
[Later label](https://example.com/a)
[Reference][ref] and [shortcut] and [collapsed][]
<http://example.org/path?q=1#fragment>
www.example.net

[ref]: https://example.com/ref
[shortcut]: https://example.com/shortcut
[collapsed]: https://example.com/collapsed
[ref]: https://ignored.example.com/
`),
		).toEqual([
			{ url: "https://example.com/a", label: "Useful label" },
			{ url: "https://example.com/ref", label: "Reference" },
			{ url: "https://example.com/shortcut", label: "shortcut" },
			{ url: "https://example.com/collapsed", label: "collapsed" },
			{ url: "http://example.org/path?q=1", label: "http://example.org/path?q=1" },
			{ url: "http://www.example.net/", label: "www.example.net" },
		]);
	});
	test("excludes code, images, HTML, unresolved references and unsafe destinations", () => {
		expect(
			extractArticleLinks(`![Image](https://example.com/image)
![Ref image][image]

[image]: https://example.com/ref-image

\`[Code](https://example.com/inline)\`
\`\`\`md
[Code](https://example.com/fenced)
\`\`\`
<div><a href="https://example.com/html">HTML</a></div>

[Missing][unknown]
[JS](javascript:alert(1)) [Data](data:text/plain,x) [Email](mailto:a@example.com)
[Credentials](https://user:pass@example.com/) [User](https://user@example.com/)
[Relative](/path) [Fragment](#here) [Broken](https://[bad)
`),
		).toEqual([]);
	});
	test("keeps first helpful label, order and query strings; normalizes empty labels", () => {
		expect(
			extractArticleLinks(`[](https://example.com/a#first)
[![only image](https://example.com/img)](https://example.com/b)
[First helpful](https://example.com/a) [Second](https://example.com/a)
[Other](https://example.com/a?q=2)
[Multi
line](https://example.com/c)
<https://example.com/b#last>`),
		).toEqual([
			{ url: "https://example.com/a", label: "First helpful" },
			{ url: "https://example.com/b", label: "https://example.com/b" },
			{ url: "https://example.com/a?q=2", label: "Other" },
			{ url: "https://example.com/c", label: "Multi line" },
		]);
		expect(extractArticleLinks("")).toEqual([]);
	});

	test("handles nested parens, tilde fences, indented code, multi-backtick spans and trailing punctuation", () => {
		expect(
			extractArticleLinks(`~~~ts
[ignored](https://example.com/tilde)
~~~

    [indented](https://example.com/indented)

\`\`[code \` with backtick](https://example.com/double-tick)\`\`
\\[my ref]
<!-- [comment](https://example.com/comment) -->
[Wiki](https://en.wikipedia.org/wiki/Markdown_(markup))
[Angle](<https://example.com/angle> "A title")
[Esc\\*Label](https://example.com/esc-label (Paren 'title))
[~~Strike~~ _em_](https://example.com/strike)
See (https://example.com/paren?x=(1)), www.example.org/path; and [CASE][My Ref].
[Missing][unknown] and ![broken img][img] and ![unclosed](/bad and [unclosed
[bad angle](<bad) and [unclosed title](/path "nope)
<unclosed angle and \`unclosed tick

[my ref]: <https://example.com/case> "Title"
`),
		).toEqual([
			{ url: "https://en.wikipedia.org/wiki/Markdown_(markup)", label: "Wiki" },
			{ url: "https://example.com/angle", label: "Angle" },
			{ url: "https://example.com/esc-label", label: "Esc*Label" },
			{ url: "https://example.com/strike", label: "Strike em" },
			{ url: "https://example.com/paren?x=(1)", label: "https://example.com/paren?x=(1)" },
			{ url: "http://www.example.org/path", label: "www.example.org/path" },
			{ url: "https://example.com/case", label: "CASE" },
		]);
	});
});
