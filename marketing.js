(() => {
  const brand = window.MAHJONG_BRAND;
  if (brand) {
    document.querySelectorAll('[data-brand-name]').forEach(el => { el.textContent = brand.name; });
    document.title = document.title.replace('Daily Mahjong', brand.name);
    document.querySelector('.house-scene')?.style.setProperty('--house-image', `url("${brand.assets.house}")`);
    document.querySelectorAll('[data-asset]').forEach(img => { const assetKey = brand.exactGeometryOff && img.dataset.asset.endsWith('Off') ? img.dataset.asset.replace('Off','On') : img.dataset.asset; const source = brand.assets[assetKey]; img.src = source; img.srcset = `${source.replace('.webp', '-1920.webp')} 1920w, ${source} 3840w`; img.sizes = img.dataset.asset.startsWith('wordmark') ? '(max-width:760px) 78vw, 62vw' : '(max-width:760px) 125vw, 1400px'; });
  }
  document.querySelectorAll('[data-year]').forEach(el => { el.textContent = new Date().getFullYear(); });
  const account = document.querySelector('#account-dialog');
  document.querySelectorAll('[data-account]').forEach(button => button.addEventListener('click', () => {
    account.querySelector('#account-title').textContent = button.dataset.account === 'login' ? 'Welcome back.' : 'Welcome to the house.';
    account.showModal();
  }));
  const room = document.querySelector('#room-dialog');
  document.querySelectorAll('[data-room-preview]').forEach(button => button.addEventListener('click', () => room.showModal()));
  document.querySelectorAll('dialog').forEach(dialog => {
    dialog.querySelectorAll('.dialog-close,.dialog-dismiss').forEach(button => button.addEventListener('click', () => dialog.close()));
    dialog.addEventListener('click', event => { if (event.target === dialog) { const r = dialog.getBoundingClientRect(); if(event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close(); } });
  });
})();
