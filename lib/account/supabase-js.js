// Loads supabase-js.
//
// Read straight from source (tests, pages not yet built), it comes from the pinned CDN URL.
// `npm run build` swaps this file for one that imports the npm package, so built pages get
// supabase-js as one hashed file from our own site instead of nine files from the CDN.
export function loadSupabaseJs(url) {
  return import(/* @vite-ignore */ url);
}
