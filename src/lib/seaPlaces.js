// Coastal towns and fishing ports written on the sea map, so anyone can find their place.
// tier 1: always shown; tier 2: from a medium zoom; tier 3: only when zoomed in (see MIN_Z). lat/lon: the harbour, approximate.
export const MIN_Z = { 1: 0, 2: 75, 3: 120 };
export const PLACES = [
  { ar: 'الغزوات', fr: 'Ghazaouet', lat: 35.10, lon: -1.86, tier: 2 },
  { ar: 'بني صاف', fr: 'Béni Saf', lat: 35.30, lon: -1.39, tier: 3 },
  { ar: 'وهران', fr: 'Oran', lat: 35.70, lon: -0.63, tier: 1 },
  { ar: 'أرزيو', fr: 'Arzew', lat: 35.85, lon: -0.31, tier: 3 },
  { ar: 'مستغانم', fr: 'Mostaganem', lat: 35.93, lon: 0.09, tier: 2 },
  { ar: 'تنس', fr: 'Ténès', lat: 36.51, lon: 1.30, tier: 2 },
  { ar: 'شرشال', fr: 'Cherchell', lat: 36.61, lon: 2.19, tier: 3 },
  { ar: 'تيبازة', fr: 'Tipaza', lat: 36.59, lon: 2.44, tier: 2 },
  { ar: 'بوهارون', fr: 'Bou Haroun', lat: 36.64, lon: 2.69, tier: 3 },
  { ar: 'سيدي فرج', fr: 'Sidi Fredj', lat: 36.76, lon: 2.85, tier: 3 },
  { ar: 'الجزائر', fr: 'Alger', lat: 36.77, lon: 3.06, tier: 1 },
  { ar: 'زموري', fr: 'Zemmouri', lat: 36.79, lon: 3.60, tier: 3 },
  { ar: 'دلس', fr: 'Dellys', lat: 36.92, lon: 3.92, tier: 3 },
  { ar: 'أزفون', fr: 'Azeffoun', lat: 36.89, lon: 4.42, tier: 3 },
  { ar: 'بجاية', fr: 'Béjaïa', lat: 36.75, lon: 5.08, tier: 1 },
  { ar: 'جيجل', fr: 'Jijel', lat: 36.82, lon: 5.77, tier: 2 },
  { ar: 'القل', fr: 'Collo', lat: 37.00, lon: 6.56, tier: 3 },
  { ar: 'سكيكدة', fr: 'Skikda', lat: 36.88, lon: 6.91, tier: 2 },
  { ar: 'عنابة', fr: 'Annaba', lat: 36.90, lon: 7.77, tier: 1 },
  { ar: 'القالة', fr: 'El Kala', lat: 36.90, lon: 8.44, tier: 2 },
];
