// Sinovda ./db.js (Supabase) o'rniga xotiradagi soxta bazani ulaydi
export async function resolve(spec, ctx, next) {
  if (spec === "./db.js" && ctx.parentURL && !ctx.parentURL.includes("/test/")) {
    return { url: new URL("./fake-db.js", import.meta.url).href, shortCircuit: true };
  }
  return next(spec, ctx);
}
