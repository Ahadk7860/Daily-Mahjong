// The front page sign reads "Mahjong Club". Other hero versions can be compared with ?hero= on the
// front page; without it the page is unchanged.
//   ?hero=people  the storefront with players inside (computer sizes; phones keep the jade wall)
//   ?hero=cloud   the sign reads "Cloud Mahjong"
//   ?hero=money   the sign reads "Mahjong Money"
(() => {
  const pick = new URLSearchParams(location.search).get('hero');
  const signs = {
    cloud: ['Cloud Mahjong', '/assets/hero/cloud-mahjong/wordmark-on'],
    money: ['Mahjong Money', '/assets/hero/options/wordmark-mahjong-money']
  };
  const root = document.documentElement;
  if (pick === 'people') {
    root.dataset.hero = 'people';
    const base = '/assets/hero/options/storefront-people-';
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
