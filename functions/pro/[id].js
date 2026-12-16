import { SITE_PUBLIC, UUID_RE, clean, esc, isAppOnlyCat, rest, siteOf, supabaseConfig } from '../_lib/seo.js';

// /pro/:id — serves the normal app page with a canonical URL injected in <head>, so that
// /pro/:id?lang=en and other variants are grouped under /pro/:id. Title and description are
// added when the public profile can be read. Any failure keeps the page working.
export async function onRequestGet({ env, params, next }) {
  const page = await next();
  const id = String(params.id || '').toLowerCase();
  if (!UUID_RE.test(id) || !page.ok || !(page.headers.get('content-type') || '').includes('text/html')) return page;

  const cfg = supabaseConfig(env);
  const [rows, onSite] = cfg
    ? await Promise.all([
        rest(cfg, `professional_profiles?id=eq.${id}&status=eq.active&select=business_name,description&limit=1`),
        rest(cfg, `site_pros?id=eq.${id}&select=category_slug&limit=1`),
      ])
    : [null, null];
  const item = Array.isArray(rows) ? rows[0] : null;
  const name = clean(item?.business_name, 90);

  // The same activity also has a full page on the site (marsadz.app/a/:id). Point Google to that one so the two
  // pages do not compete; fishermen are shown in the app only, so their app page stays the canonical one.
  const siteRow = Array.isArray(onSite) ? onSite[0] : null;
  const canonical = siteRow && !isAppOnlyCat(siteRow.category_slug) ? `${SITE_PUBLIC}/a/${id}` : `${siteOf(env)}/pro/${id}`;
  const tags = [`<link rel="canonical" href="${esc(canonical)}">`];
  let rewriter = new HTMLRewriter();
  if (name) {
    const title = `${name} | مرسى`;
    tags.push(`<meta name="description" content="${esc(clean(item.description, 200) || title)}">`);
    rewriter = rewriter.on('title', { element: (e) => e.setInnerContent(title) });
  }
  return rewriter.on('head', { element: (e) => e.append(tags.join('\n'), { html: true }) }).transform(page);
}
