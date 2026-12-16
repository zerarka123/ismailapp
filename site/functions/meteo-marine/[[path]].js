import { APP, SITE, cached, clean, esc, htmlResponse, ld, ml, notFoundPage, page, supabaseConfig, tr } from '../_lib/site.js';

// /meteo-marine and /meteo-marine/:port — server-rendered sea forecast of the 14 points of the app, for search
// engines ("météo marine Oran", "حالة البحر وهران"). Data: Marsa's sea-forecast function (Open-Meteo behind it,
// cached on the server); free days only (today and tomorrow), like visitors without Marsa Plus see in the app.
// Same points as supabase/functions/_shared/sea.js (copied: the site is deployed on its own).
export const PORTS = [
  { id: 13, ar: 'الغزوات', fr: 'Ghazaouet', slug: 'ghazaouet' },
  { id: 46, ar: 'بني صاف', fr: 'Béni Saf', slug: 'beni-saf' },
  { id: 31, ar: 'وهران', fr: 'Oran', slug: 'oran' },
  { id: 27, ar: 'مستغانم', fr: 'Mostaganem', slug: 'mostaganem' },
  { id: 2, ar: 'تنس', fr: 'Ténès', slug: 'tenes' },
  { id: 42, ar: 'تيبازة', fr: 'Tipaza', slug: 'tipaza' },
  { id: 16, ar: 'الجزائر', fr: 'Alger', slug: 'alger' },
  { id: 35, ar: 'بومرداس', fr: 'Boumerdès', slug: 'boumerdes' },
  { id: 15, ar: 'أزفون', fr: 'Azeffoun', slug: 'azeffoun' },
  { id: 6, ar: 'بجاية', fr: 'Béjaïa', slug: 'bejaia' },
  { id: 18, ar: 'جيجل', fr: 'Jijel', slug: 'jijel' },
  { id: 21, ar: 'سكيكدة', fr: 'Skikda', slug: 'skikda' },
  { id: 23, ar: 'عنابة', fr: 'Annaba', slug: 'annaba' },
  { id: 36, ar: 'القالة', fr: 'El Kala', slug: 'el-kala' },
];

const LEVEL = {
  calm: ['هادئ', 'Calme', 'Calm', '#3ddc97'],
  moderate: ['متوسط', 'Agitée', 'Moderate', '#ffd23f'],
  rough: ['قوي', 'Forte', 'Rough', '#ff9a3c'],
  danger: ['خطر', 'Dangereuse', 'Dangerous', '#ff4d4d'],
};
const DIRS = [['شمال', 'N'], ['شمال شرق', 'NE'], ['شرق', 'E'], ['جنوب شرق', 'SE'], ['جنوب', 'S'], ['جنوب غرب', 'SO'], ['غرب', 'O'], ['شمال غرب', 'NO']];
const dir = (deg) => (deg == null ? null : DIRS[Math.round(((deg % 360) + 360) % 360 / 45) % 8]);
const dirHtml = (deg) => { const d = dir(deg); return d ? ml([d[0], d[1], d[1].replace('O', 'W')]) : '—'; };
const m1 = (x) => (x == null ? '—' : Math.round(x * 10) / 10);
const lv = (k) => LEVEL[k] || LEVEL.calm;
const badge = (k) => `<span class="pill" style="border-color:${lv(k)[3]};color:${lv(k)[3]};font-weight:700">${ml(lv(k).slice(0, 3))}</span>`;
const DAYS_FR = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const DAYS_AR = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const dayName = (date, i) => {
  const wd = new Date(`${date}T12:00:00Z`).getUTCDay();
  if (i === 0) return ml(['اليوم', 'Aujourd’hui', 'Today']);
  if (i === 1) return ml(['غدوة', 'Demain', 'Tomorrow']);
  return ml([DAYS_AR[wd], DAYS_FR[wd], DAYS_FR[wd]]);
};

// Calls the app's sea-forecast function with the public key (visitors get the free days)
async function forecast(cfg, id) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const headers = { apikey: cfg.key, 'content-type': 'application/json' };
    if (!cfg.key.startsWith('sb_')) headers.Authorization = `Bearer ${cfg.key}`;
    const res = await fetch(`${cfg.base}/functions/v1/sea-forecast`, { method: 'POST', headers, body: JSON.stringify({ port: id }), signal: ctl.signal });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data?.days) ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const CREDIT = `<p style="font-size:13px">${ml(['البيانات: Open-Meteo.com (CC BY 4.0) عبر خادم مرسى. التوقعات تساعد على القرار ولا تعوّض تعليمات حرس السواحل.', 'Données : Open-Meteo.com (CC BY 4.0) via le serveur Marsa. Les prévisions aident à décider et ne remplacent pas les consignes des garde-côtes.', 'Data: Open-Meteo.com (CC BY 4.0) via Marsa. Forecasts help you decide and do not replace coast guard instructions.'])}</p>`;
const CTA = `<div class="cta">${ml(['ساعة بساعة، الخريطة البحرية، وتنبيه لما يصير البحر خطر', 'Heure par heure, carte marine et alerte quand la mer devient dangereuse', 'Hour by hour, sea map and an alert when the sea turns dangerous'], 'b')}${ml(['كلش مجاني في تطبيق مرسى.', 'Tout est gratuit dans l’application Marsa.', 'All free in the Marsa app.'], 'p')}<a class="btn" href="${APP}/sea">${ml(['افتح حالة البحر في التطبيق', 'Ouvrir la météo marine dans l’app', 'Open the sea forecast in the app'])}</a></div>`;
const STYLE = `<style>.tbl{width:100%;border-collapse:collapse;margin:10px 0 22px;font-size:14px}.tbl th,.tbl td{padding:7px 3px;border-bottom:1px solid var(--bd);text-align:center}.tbl th{color:var(--mut);font-weight:700}.tbl .pill{margin:0;padding:2px 8px;font-size:12px}.big{display:flex;flex-wrap:wrap;gap:12px;margin:14px 0}.big div{background:var(--gl);border:1px solid var(--bd);border-radius:18px;padding:12px 18px;min-width:130px}.big b{display:block;font-size:26px}</style>`;

export async function onRequestGet(context) {
  const parts = [].concat(context.params.path || []).map((x) => String(x).toLowerCase());
  const cfg = supabaseConfig(context.env);
  if (!cfg || parts.length > 1) return notFoundPage();
  const port = parts[0] ? PORTS.find((p) => p.slug === parts[0]) : null;
  if (parts[0] && !port) return notFoundPage();
  const path = `/meteo-marine${port ? `/${port.slug}` : ''}`;

  return cached(context, path, async () => {
    if (!port) return hub(cfg, path);
    const data = await forecast(cfg, port.id);
    if (!data) return htmlResponse(page({ title: 'Météo marine', description: '', path, body: `${tr('retry_t', 'h1')}${tr('retry_p', 'p')}`, noindex: true }), 503);
    const open = data.days.filter((d) => !d.locked);
    const [today, tomorrow] = open;
    const fr = `Météo marine ${port.fr} aujourd’hui et demain`;
    const ar = `حالة البحر في ${port.ar} اليوم وغدوة`;
    const tile = (d) => `<div><small>${dayName(d.date, open.indexOf(d))}</small>${badge(d.level)}<b>${m1(d.waveMax)} m</b>${ml(['موج أقصى', 'vagues max', 'max waves'])} · ${d.windMax ?? '—'} km/h${d.gustMax ? ` (${ml(['هبات', 'rafales', 'gusts'])} ${d.gustMax})` : ''}</div>`;
    const rows = (d) => d.hours.filter((h) => Number(h.t.slice(11, 13)) % 3 === 0).map((h) => `<tr><td>${esc(h.t.slice(11, 16))}</td><td>${m1(h.wave)} m</td><td>${dirHtml(h.waveDir)}</td><td>${h.wind ?? '—'}</td><td>${dirHtml(h.windDir)}</td><td>${h.gust ?? '—'}</td><td>${badge(h.level)}</td></tr>`).join('');
    const table = (d, i) => `<h2>${dayName(d.date, i)} · ${esc(d.date)}</h2><div style="overflow-x:auto"><table class="tbl"><tr><th>${ml(['الساعة', 'Heure', 'Time'])}</th><th>${ml(['الموج', 'Vagues', 'Waves'])}</th><th>${ml(['جاي من', 'De', 'From'])}</th><th>${ml(['الريح كم/س', 'Vent km/h', 'Wind km/h'])}</th><th>${ml(['جاي من', 'De', 'From'])}</th><th>${ml(['هبات', 'Rafales', 'Gusts'])}</th><th>${ml(['البحر', 'Mer', 'Sea'])}</th></tr>${rows(d)}</table></div>`;
    const later = data.days.slice(open.length).map((d) => `<span class="pill">${dayName(d.date, 9)} ${badge(d.level)}</span>`).join('');
    const others = PORTS.filter((p) => p.id !== port.id).map((p) => `<a href="/meteo-marine/${p.slug}">${ml([p.ar, p.fr, p.fr])}</a>`).join('');
    const body = `${STYLE}<p class="crumbs"><a href="/">${tr('home')}</a> › <a href="/meteo-marine">${ml(['حالة البحر', 'Météo marine', 'Sea forecast'])}</a> › ${ml([port.ar, port.fr, port.fr])}</p>
<h1>${esc(fr)}<small style="display:block;font-size:.6em">${esc(ar)}</small></h1>
<p>${ml([`ارتفاع الموج، الرياح واتجاهها، وحالة البحر قبالة ${port.ar}، تتحدّث كل 3 ساعات.`, `Hauteur des vagues, vent et direction, état de la mer au large de ${port.fr}, mis à jour toutes les 3 heures.`, `Wave height, wind and direction, sea state off ${port.fr}, updated every 3 hours.`])}</p>
<div class="big">${open.map(tile).join('')}${today?.water != null ? `<div><small>${ml(['حرارة الماء', 'Eau', 'Water'])}</small><b>${today.water}°</b></div>` : ''}</div>
${open.map(table).join('')}
${later ? `<p>${ml(['الأيام الجاية:', 'Jours suivants :', 'Next days:'])} ${later}</p>` : ''}
${CTA}<h2>${ml(['موانئ أخرى', 'Autres ports', 'Other ports'])}</h2><nav class="chips">${others}</nav>${CREDIT}`;
    const desc = clean(`${fr} : ${today ? `vagues jusqu’à ${today.waveMax} m, vent ${today.windMax} km/h aujourd’hui` : ''}${tomorrow ? `, demain vagues ${tomorrow.waveMax} m` : ''}. ${ar}.`, 190);
    const jsonld = ld({ '@context': 'https://schema.org', '@type': 'WebPage', name: fr, alternateName: ar, url: `${SITE}${path}`, dateModified: data.fetchedAt || undefined, about: { '@type': 'Place', name: port.fr, alternateName: port.ar, address: { '@type': 'PostalAddress', addressCountry: 'DZ' } } });
    return htmlResponse(page({ title: `${fr} — ${ar}`, titles: [`${ar} | ${fr}`, fr, `Sea forecast ${port.fr}`], description: desc, path, body, jsonld }));
  });
}

async function hub(cfg, path) {
  const all = await Promise.all(PORTS.map((p) => forecast(cfg, p.id)));
  if (all.every((x) => !x)) return htmlResponse(page({ title: 'Météo marine', description: '', path, body: `${tr('retry_t', 'h1')}${tr('retry_p', 'p')}`, noindex: true }), 503);
  const fr = 'Météo marine Algérie : état de la mer sur les 14 ports';
  const ar = 'حالة البحر في الجزائر: 14 ميناء من الغزوات للقالة';
  const cell = (d) => (d && !d.locked ? `${badge(d.level)}<br>${m1(d.waveMax)} m · ${d.windMax ?? '—'} km/h` : '—');
  const rows = PORTS.map((p, i) => { const days = all[i]?.days || []; return `<tr><td style="text-align:start"><a href="/meteo-marine/${p.slug}"><b>${ml([p.ar, p.fr, p.fr])}</b></a></td><td>${cell(days[0])}</td><td>${cell(days[1])}</td></tr>`; }).join('');
  const body = `${STYLE}<p class="crumbs"><a href="/">${tr('home')}</a> › ${ml(['حالة البحر', 'Météo marine', 'Sea forecast'])}</p>
<h1>${esc(fr)}<small style="display:block;font-size:.6em">${esc(ar)}</small></h1>
<p>${ml(['أقصى موج ورياح اليوم وغدوة قبالة كل ولاية ساحلية. اضغط على الميناء باش تشوف ساعة بساعة.', 'Vagues et vent maximum aujourd’hui et demain au large de chaque wilaya côtière. Touchez un port pour le détail heure par heure.', 'Maximum waves and wind today and tomorrow off each coastal wilaya. Tap a port for the hourly detail.'])}</p>
<div style="overflow-x:auto"><table class="tbl"><tr><th>${ml(['الميناء', 'Port', 'Port'])}</th><th>${ml(['اليوم', 'Aujourd’hui', 'Today'])}</th><th>${ml(['غدوة', 'Demain', 'Tomorrow'])}</th></tr>${rows}</table></div>
${CTA}${CREDIT}`;
  const jsonld = ld({ '@context': 'https://schema.org', '@type': 'CollectionPage', name: fr, alternateName: ar, url: `${SITE}${path}`, mainEntity: { '@type': 'ItemList', itemListElement: PORTS.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE}/meteo-marine/${p.slug}`, name: `Météo marine ${p.fr}` })) } });
  return htmlResponse(page({ title: `${fr} — ${ar}`, titles: [`${ar} | ${fr}`, fr, 'Sea forecast Algeria'], description: clean(`${fr}. ${ar}. Vagues, vent et alertes pour Oran, Alger, Béjaïa, Annaba et les autres ports.`, 190), path, body, jsonld }));
}
