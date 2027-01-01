/**
 * `path` asking a Live page for no Dark / Light switch of its own, which the page sheet's ⋯ menu holds
 * (`?gx-theme-menu=1`, server/src/visual_pages/serve.rs `THEME_MENU_QUERY`), and for its large pictures as their own files
 * the web view caches, which the page script's viewer takes (`?gx-assets=1`, server/src/visual_pages/assets.rs). A
 * gxserver from before either ignores it.
 */
export function withViewerQueries(path: string): string {
  const hash = path.indexOf('#');
  let base = hash < 0 ? path : path.slice(0, hash);
  const fragment = hash < 0 ? '' : path.slice(hash);
  for (const wanted of ['gx-theme-menu=1', 'gx-assets=1']) {
    if (!new RegExp(`[?&]${wanted}(&|$)`, 'u').test(base)) base = `${base}${base.includes('?') ? '&' : '?'}${wanted}`;
  }
  return `${base}${fragment}`;
}
