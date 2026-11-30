const letters = {а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'yo',ж:'j',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'x',ц:'ts',ч:'ch',ш:'sh',щ:'sh',ъ:'',ы:'i',ь:'',э:'e',ю:'yu',я:'ya',ў:'o',қ:'q',ғ:'g',ҳ:'h'};
export function normalize(value) {
  return String(value ?? '').toLowerCase().normalize('NFKC').replace(/[а-яёўқғҳ]/g, c => letters[c]).replace(/['’‘ʻʼ`]/g, '').replace(/\s+/g, ' ').trim();
}
export function matchesAnime(a, query = '', genre = '', year = 0) {
  return (!query || normalize(a.title).includes(normalize(query)) || normalize(a.genre).includes(normalize(query))) &&
    (!genre || String(a.genre).split(',').some(g => normalize(g) === normalize(genre))) && (!year || Number(a.year) === Number(year));
}
export function parseSearch(text) {
  const [query = '', genre = '', rawYear = ''] = text.split('|').map(s => s.trim());
  if (rawYear && !/^\d{4}$/.test(rawYear)) throw new Error('Yil 4 raqamdan iborat bo‘lsin.');
  return { query: query === '-' ? '' : query, genre: genre === '-' ? '' : genre, year: Number(rawYear) || 0 };
}
export function parseSchedule(text, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(text)) throw new Error('Format: YYYY-MM-DD HH:mm (Toshkent)');
  const date = new Date(text.replace(' ', 'T') + ':00+05:00');
  if (!Number.isFinite(+date) || +date <= now || new Date(+date + 18000000).toISOString().slice(0,16).replace('T',' ') !== text) throw new Error('Kelajakdagi to‘g‘ri sana kiriting.');
  return date.toISOString();
}
