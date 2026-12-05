# Daily Mahjong

This export contains the playable static website. Serve the extracted folder from a static web server.

    python3 -m http.server 8000

Open http://localhost:8000 in your browser.

- index.html and hero.webp contain the landing page.
- table/ contains the overhead table, game logic and synthesized wooden sounds.
- room/ contains the seated view, its styles and the photographic backdrop.
- tiles/ contains the WebP tile artwork used in play.

For GitHub, put the extracted files at the root of your repository. Keep the directory structure so the relative links work. The export includes a local prototype with bot play and no server dependency.
