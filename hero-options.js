// The front page shows the storefront with players inside and a sign reading "Cloud Mahjong". Other hero versions can be compared with ?hero= on the
// front page; without it the page is unchanged.
//   ?hero=empty   the storefront with nobody inside (computer sizes; phones show the jade wall)
//   ?hero=club    the sign reads "Mahjong Club"
//   ?hero=money   the sign reads "Mahjong Money"
(() => {
  const pick = new URLSearchParams(location.search).get('hero');
  const signs = {
    club: ['Mahjong Club', '/assets/hero/options/wordmark-mahjong-club'],
    money: ['Mahjong Money', '/assets/hero/options/wordmark-mahjong-money']
  };
  const root = document.documentElement;
  if (pick === 'empty') {
    root.dataset.hero = 'empty';
    const base = '/assets/hero/cloud-mahjong/storefront-desktop-';
    const img = document.querySelector('.scene-photo img');
    if (img) { img.srcset = `${base}1280.webp 1280w, ${base}1920.webp 1920w, ${base}3840.webp 3840w`; img.src = `${base}1920.webp`; }
  }
  if (signs[pick]) {
    root.dataset.hero = pick;
    const [name, file] = signs[pick];
    for (const img of document.querySelectorAll('.wordmark img')) {
      img.removeAttribute('data-asset');
      img.srcset = `${file}-1920.webp 1920w, ${file}.webp 3840w`; img.sizes = '(max-width:760px) 90vw, 68vw'; img.src = `${file}.webp`;
    }
    for (const el of document.querySelectorAll('#hero-title, .neon-text-fallback span')) el.textContent = name;
  }
})();
