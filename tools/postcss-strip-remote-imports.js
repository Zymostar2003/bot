// PostCSS plugin: drops @import rules that load a stylesheet from another site (Google Fonts, a CDN copy of Deriv's
// design tokens). The browser treats such an import as part of the stylesheet that contains it: when that site can't
// be reached (often for a moment just after the connection comes back) the whole stylesheet fails, and a page whose
// stylesheet fails doesn't open at all. index.html loads the fonts once instead, without blocking anything, and the
// design tokens are already bundled from the installed @deriv-com/quill-tokens package.
const REMOTE_IMPORT = /^(?:url\(\s*)?['"]?(?:https?:)?\/\//i;

const stripRemoteImports = () => ({
    postcssPlugin: 'strip-remote-imports',
    AtRule: {
        import: rule => {
            if (REMOTE_IMPORT.test(rule.params.trim())) rule.remove();
        },
    },
});
stripRemoteImports.postcss = true;

module.exports = stripRemoteImports;
