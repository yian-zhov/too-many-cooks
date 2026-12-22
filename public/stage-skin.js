// The theme of a page: one style sheet that every piece's root shares. It is the same object everywhere, so a new theme is there at once, no element
// is touched and no script starts again, and a root made later has it from its first frame on.
// Such a sheet comes after the piece's own <style> elements. So where both say something with the same weight the theme wins, which is what it is for,
// and a piece can still insist with a more specific rule, an inline style or !important.
export function createSkin(win) {
  const sheet = new win.CSSStyleSheet();
  let worn = "";
  return {
    dress(root) { root.adoptedStyleSheets = [sheet]; },
    // `html` is that of the theme, which is exactly one <style>, see server/theme.mjs. Without it there is no theme.
    wear(html = "") {
      const css = html.trim().replace(/^<style>|<\/style>$/gi, "");
      if (css !== worn) sheet.replaceSync(css);
      worn = css;
    },
  };
}
