import { APP, SITE, T, cached, clean, esc, htmlResponse, ld, listingImage, ml, notFoundPage, page, priceHtml, rest, supabaseConfig, tr, wilayaFromSlug, wilayaNames, wilayaSlug } from '../_lib/site.js';

// /annonces, /annonces/:kind, /annonces/:kind/:wilaya — server-rendered lists of live listings for search engines.
// Titles carry French and Arabic, because people search "bateau à vendre" as much as "قارب للبيع".
// Each card opens the listing in the app; no phone number is shown here.

export const KINDS = {
  bateaux: {
    kind: 'boat',
    names: ['قوارب للبيع', 'Bateaux à vendre', 'Boats for sale'],
    seo: (w) => [`قوارب للبيع في ${w[0]}`, `Bateaux à vendre ${w[1] === w[0] ? '' : `à ${w[1]}`}`.trim()],
    intro: ['قوارب صيد، قوارب نزهة، زودياك وجت سكي للبيع، منشورة من أصحابها في مرسى.', 'Barques de pêche, bateaux de plaisance, zodiacs et jet-skis à vendre, publiés par leurs propriétaires sur Marsa.', 'Fishing boats, pleasure boats, RIBs and jet skis for sale, posted by their owners on Marsa.'],
  },
  moteurs: {
    kind: 'engine',
    names: ['محركات للبيع', 'Moteurs hors-bord à vendre', 'Outboard engines for sale'],
    seo: (w) => [`محركات بحرية للبيع في ${w[0]}`, `Moteurs hors-bord à vendre à ${w[1]}`],
    intro: ['محركات خارجية وداخلية جديدة ومستعملة: Yamaha وSuzuki وTohatsu وHidea وغيرها.', 'Moteurs hors-bord et in-bord neufs et d’occasion : Yamaha, Suzuki, Tohatsu, Hidea et autres.', 'New and used outboard and inboard engines: Yamaha, Suzuki, Tohatsu, Hidea and more.'],
  },
  'materiel-peche': {
    kind: 'equipment',
    names: ['معدات صيد وملاحة للبيع', 'Matériel de pêche et de navigation', 'Fishing & navigation gear'],
    seo: (w) => [`معدات صيد للبيع في ${w[0]}`, `Matériel de pêche à vendre à ${w[1]}`],
    intro: ['شباك، قصبات، GPS وسونار، وكل معدات الصيد والملاحة.', 'Filets, cannes, GPS, sondeurs et tout le matériel de pêche et de navigation.', 'Nets, rods, GPS, sonars and all fishing and navigation gear.'],
  },
};

const SELECT = 'id,title,price_dzd,price_currency,length_m,year_built,wilayas(name_ar),listing_images(storage_path,sort_order)';
const kindFilter = (k) => `kind=eq.${k}${k === 'equipment' ? '&or=(product_type.is.null,product_type.neq.fish)' : ''}`;
const DZ = ['الجزائر', 'Algérie', 'Algeria'];

function card(cfg, l) {
  const imgs = [...(l.listing_images || [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const img = listingImage(cfg, imgs[0]?.storage_path);
  const w = l.wilayas?.name_ar;
  const meta = [w ? ml(wilayaNames(w)) : '', l.length_m ? `${Number(l.length_m)} m` : '', l.year_built ? esc(l.year_built) : ''].filter(Boolean).join(' · ');
  const price = Number(l.price_dzd) > 0 ? `<p><b>${priceHtml(l.price_dzd, l.price_currency)}</b></p>` : '';
  return `<a class="card" href="${APP}/listing/${esc(l.id)}"><div class="im"${img ? ` style="background-image:url('${esc(img)}')"` : ''}></div><div class="tx"><h3 dir="auto">${esc(clean(l.title, 70))}</h3>${price}<p>${meta}</p></div></a>`;
}

const chip = (href, label, on) => `<a href="${href}"${on ? ' class="on"' : ''}>${label}</a>`;

export async function onRequestGet(context) {
  const parts = [].concat(context.params.path || []).map((x) => String(x).toLowerCase());
  const cfg = supabaseConfig(context.env);
  if (!cfg || parts.length > 2) return notFoundPage();
  const [kslug, wslug] = parts;
  if (kslug && !KINDS[kslug]) return notFoundPage();
  const wAr = wslug ? wilayaFromSlug(wslug) : null;
  if (wslug && !wAr) return notFoundPage();
  const path = `/annonces${kslug ? `/${kslug}` : ''}${wslug ? `/${wslug}` : ''}`;

  return cached(context, path, async () => {
    // hub page: the three kinds with their latest listings
    if (!kslug) {
      const lists = await Promise.all(Object.values(KINDS).map((k) => rest(cfg, `listings?status=eq.published&${kindFilter(k.kind)}&select=${SELECT}&order=bumped_at.desc.nullslast&limit=6`)));
      if (lists.every((x) => !Array.isArray(x))) return retry(path);
      const names = ['إعلانات القوارب والمحركات في الجزائر', 'Annonces bateaux et moteurs en Algérie', 'Boat and engine listings in Algeria'];
      const body = `<p class="crumbs"><a href="/">${tr('home')}</a> › ${ml(names)}</p>${ml(names, 'h1')}
<p>${ml(['قوارب ومحركات ومعدات صيد للبيع في كل الولايات الساحلية، منشورة من أصحابها في مرسى.', 'Bateaux, moteurs et matériel de pêche à vendre dans toutes les wilayas côtières, publiés par leurs propriétaires sur Marsa.', 'Boats, engines and fishing gear for sale across the coastal wilayas, posted by their owners on Marsa.'])}</p>
${Object.entries(KINDS).map(([slug, k], i) => `<h2><a href="/annonces/${slug}">${ml(k.names)}</a></h2><div class="grid">${(lists[i] || []).map((l) => card(cfg, l)).join('')}</div><p><a class="btn alt" href="/annonces/${slug}">${ml(['عرض الكل', 'Voir tout', 'See all'])} — ${ml(k.names)}</a></p>`).join('')}
${appCta()}`;
      return htmlResponse(page({ title: `${names[0]} — ${names[1]}`, titles: [`${names[0]} | ${names[1]}`, names[1], names[2]], description: `${names[1]} : bateaux de pêche, moteurs hors-bord, matériel de pêche à vendre. ${names[0]}.`, path, body }));
    }

    const K = KINDS[kslug];
    let q = `listings?status=eq.published&${kindFilter(K.kind)}&order=bumped_at.desc.nullslast&limit=60`;
    q += wAr ? `&select=${SELECT.replace('wilayas(name_ar)', 'wilayas!inner(name_ar)')}&wilayas.name_ar=eq.${encodeURIComponent(wAr)}` : `&select=${SELECT}`;
    const [rows, allW] = await Promise.all([rest(cfg, q, 5000), rest(cfg, `listings?status=eq.published&${kindFilter(K.kind)}&select=wilayas(name_ar)&limit=2000`, 5000)]);
    if (!Array.isArray(rows)) return retry(path);

    const w = wAr ? wilayaNames(wAr) : DZ;
    const [seoAr, seoFr] = wAr ? K.seo(w) : [`${K.names[0]} في الجزائر`, `${K.names[1]} en Algérie`];
    const titles = [`${seoAr} | ${seoFr}`, seoFr, `${K.names[2]} in ${w[2]}`];
    // wilaya chips: every wilaya that has at least one listing of this kind
    const count = new Map();
    for (const r of Array.isArray(allW) ? allW : []) if (r.wilayas?.name_ar) count.set(r.wilayas.name_ar, (count.get(r.wilayas.name_ar) || 0) + 1);
    const chips = [...count.entries()].sort((a, b) => b[1] - a[1]).filter(([n]) => wilayaSlug(n)).map(([n, c]) => chip(`/annonces/${kslug}/${wilayaSlug(n)}`, `${ml(wilayaNames(n))} (${c})`, n === wAr));
    const kindChips = Object.entries(KINDS).map(([s, k]) => chip(`/annonces/${s}${wAr ? `/${wslug}` : ''}`, ml(k.names), s === kslug));
    const empty = ['لا توجد إعلانات حاليًا هنا. انشر إعلانك مجانًا في التطبيق.', 'Aucune annonce ici pour le moment. Publiez la vôtre gratuitement dans l’application.', 'No listings here yet. Post yours for free in the app.'];
    const body = `<p class="crumbs"><a href="/">${tr('home')}</a> › <a href="/annonces">${ml(['الإعلانات', 'Annonces', 'Listings'])}</a> › ${wAr ? `<a href="/annonces/${kslug}">${ml(K.names)}</a> › ${ml(w)}` : ml(K.names)}</p>
<h1>${esc(seoFr)} <small style="display:block;font-size:.6em">${esc(seoAr)}</small></h1>
<p>${ml(K.intro)}</p>
<nav class="chips" aria-label="Type">${kindChips.join('')}</nav>
${chips.length > 1 ? `<nav class="chips" aria-label="Wilaya">${chip(`/annonces/${kslug}`, ml(['كل الولايات', 'Toutes les wilayas', 'All wilayas']), !wAr)}${chips.join('')}</nav>` : ''}
${rows.length ? `<p><b>${rows.length}</b> ${ml(['إعلان', 'annonce(s)', 'listing(s)'])}</p><div class="grid">${rows.map((l) => card(cfg, l)).join('')}</div>` : ml(empty, 'p')}
${appCta()}`;
    const jsonld = ld({
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: seoFr,
      alternateName: seoAr,
      url: `${SITE}${path}`,
      mainEntity: { '@type': 'ItemList', itemListElement: rows.map((l, i) => ({ '@type': 'ListItem', position: i + 1, url: `${APP}/listing/${l.id}`, name: clean(l.title, 80) })) },
    });
    const img = rows[0]?.listing_images?.[0]?.storage_path ? listingImage(cfg, rows[0].listing_images[0].storage_path) : '';
    const description = clean(`${seoFr} : ${rows.length} annonce(s) sur Marsa. ${seoAr} — ${K.intro[0]}`, 190);
    // an empty wilaya page has nothing to rank: kept for visitors, hidden from search engines
    return htmlResponse(page({ title: `${seoFr} — ${seoAr}`, titles, description, path, image: img, body, jsonld, noindex: !rows.length }));
  });
}

const appCta = () => `<div class="cta">${ml(['تبيع قارب ولا محرك؟', 'Vous vendez un bateau ou un moteur ?', 'Selling a boat or an engine?'], 'b')}${ml(['انشر إعلانك مجانًا في مرسى، ويشوفوه الصيادون وأصحاب القوارب في كل الولايات.', 'Publiez votre annonce gratuitement sur Marsa, elle sera vue par les pêcheurs et propriétaires de bateaux de toutes les wilayas.', 'Post your listing for free on Marsa and reach fishermen and boat owners in every wilaya.'], 'p')}<a class="btn" href="${APP}/sell">${ml(['انشر إعلانك', 'Publier une annonce', 'Post a listing'])}</a></div>`;
const retry = (path) => htmlResponse(page({ title: T.retry_t[0], titles: T.retry_t, description: T.retry_p[0], path, body: `${tr('retry_t', 'h1')}${tr('retry_p', 'p')}`, noindex: true }), 503);
