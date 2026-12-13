const postcss = require('postcss');
const stripRemoteImports = require('../postcss-strip-remote-imports');

const run = css => postcss([stripRemoteImports()]).process(css, { from: undefined }).css;

describe('strip-remote-imports', () => {
    it('drops imports from other sites in every form', () => {
        const css = [
            "@import 'https://fonts.googleapis.com/css?family=IBM+Plex+Sans:300,400&display=swap';",
            '@import "https://cdn.jsdelivr.net/npm/@deriv-com/quill-tokens@2.0.29/dist/quill.css";',
            '@import url(https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap);',
            "@import url('//fonts.googleapis.com/css2?family=Roboto');",
            '@import "http://example.com/a.css" screen;',
            '.a { color: red; }',
        ].join('\n');
        expect(run(css).trim()).toBe('.a { color: red; }');
    });

    it('keeps imports bundled from this project', () => {
        const css = '@import "./local.css";\n@import url(theme.css);\n.a { color: red; }';
        expect(run(css)).toBe(css);
    });
});
