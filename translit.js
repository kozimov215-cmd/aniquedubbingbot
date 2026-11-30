// Kirill <-> lotin qidiruv. Matn yagona "kanonik" lotin ko'rinishga keltiriladi,
// shunda "Naruto", "Наруто", "NARUTO" va "naruto" bir xil bo'lib qoladi.
// Qidiruv uchun mo'ljallangan: natija o'qish uchun emas, faqat solishtirish uchun.

const CYR = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y",
  к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
  х: "x", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya",
  // o'zbek kirill harflari
  ў: "o", қ: "q", ғ: "g", ҳ: "h",
  // ukrain / qozoq va boshqalar (ba'zan nomlarda uchraydi)
  і: "i", ї: "i", є: "e", ґ: "g", ә: "a", ө: "o", ү: "u", ұ: "u", ң: "n", һ: "h",
};

// o', g', ʻ, ’ va hokazo: apostrof turlari olib tashlanadi
const APOS = /['`ʻʼ‘’´]/g;

export function norm(s) {
  let t = String(s ?? "").toLowerCase();
  t = t.replace(/[Ѐ-ӿ]/g, (ch) => CYR[ch] ?? ch);
  t = t.normalize("NFKD").replace(/[̀-ͯ]/g, ""); // Shōnen -> shonen
  t = t.replace(APOS, "");
  t = t
    .replace(/kh/g, "x").replace(/h/g, "x")   // x / h / kh / х / ҳ bir xil
    .replace(/q/g, "k")                        // q / k / қ
    .replace(/w/g, "v")
    .replace(/zh/g, "j").replace(/dj/g, "j")   // ж
    .replace(/c(?!h)/g, "k")                   // cyber / кибер
    .replace(/y/g, "i")                        // yuki / юки -> iuki
    .replace(/ou/g, "o");                      // shounen / shonen
  t = t.replace(/[^a-z0-9]+/g, " ").trim();
  return t.replace(/([a-z])\1+/g, "$1");     // shippuuden / шиппуден
}

// Qidiruv: so'rovdagi har bir so'z nom, janr yoki yil ichida topilishi kerak.
// Natija tartibi: nom aynan mos -> nom shu so'z bilan boshlanadi -> nomda bor -> faqat janr/yilda bor.
export function searchRank(rows, query, limit = 40) {
  const qn = norm(query);
  if (!qn) return [];
  const tokens = qn.split(" ");
  const qCompact = qn.replace(/ /g, "");
  const out = [];
  for (const r of rows) {
    const title = norm(r.title);
    const extra = norm(r.genre) + " " + (r.year ? String(r.year) : "");
    const titleCompact = title.replace(/ /g, "");
    let score;
    if (title === qn || titleCompact === qCompact) score = 0;
    else if (title.startsWith(qn) || titleCompact.startsWith(qCompact)) score = 1;
    else if (title.includes(qn) || titleCompact.includes(qCompact)) score = 2;
    else if (tokens.every((w) => title.includes(w))) score = 3;
    else if (tokens.every((w) => title.includes(w) || extra.includes(w))) score = 4;
    else continue;
    out.push({ r, score, title });
  }
  out.sort((a, b) => a.score - b.score || a.title.localeCompare(b.title));
  return out.slice(0, limit).map((x) => x.r);
}
