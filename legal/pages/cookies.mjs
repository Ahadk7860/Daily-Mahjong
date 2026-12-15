// Cookies and tracking. See legal/pages/terms.mjs for the format.
export default {
  slug: 'cookies',
  title: 'Cookies and tracking',
  description: 'What Cloud Mahjong keeps in your browser, how our own usage analytics work, and how to turn them off.',
  intro: 'This page lists what Cloud Mahjong keeps in your browser and how we measure the way the site is used.',
  summary: [
    'We keep a few things in your browser so the site works: your sign-in, your language and settings, and a practice game in progress.',
    'We measure how the site is used with our own analytics. The data goes to our own database, not to an analytics or advertising company.',
    'No advertising cookies, no social media pixels and no other company\'s tracking code run on our pages.',
    'You can turn our analytics off below. If your browser sends Global Privacy Control, they are already off.',
    'In Europe and the UK, analytics stay off unless you say yes.',
  ],
  sections: [
    { id: 'choice', h: '1. Your choice', body: [
      { choice: true },
      'Your choice is kept in this browser. If you use another browser or device, set it there too.',
    ] },
    { id: 'needed', h: '2. What the site needs to work', body: [
      'These are kept in your browser\'s local storage. The site does not work properly without them, so they are always on.',
      { table: { head: ['What', 'Why', 'How long'], rows: [
        ['Sign-in session', 'Keeps you signed in', 'Until you log out'],
        ['Language and settings', 'Remembers your language, table look, sound and practice options', 'Until you clear it'],
        ['Practice game', 'Saves a practice game so you can come back to it', 'Until the game ends or you clear it'],
        ['Guides seen', 'Remembers which hints and guides you have finished', 'Until you clear it'],
        ['Your analytics choice', 'Remembers whether you turned analytics on or off', 'Until you clear it'],
      ] } },
    ] },
    { id: 'analytics', h: '3. Our usage analytics', body: [
      'To learn what works and what is broken, the site records how it is used. It keeps these in your browser:',
      { table: { head: ['What', 'Why', 'How long'], rows: [
        ['Visitor number', 'A random number that tells one browser from another. It holds nothing about you', 'Until you clear it'],
        ['Visit number', 'Groups the pages of one visit together', '30 minutes without activity'],
        ['Invite link', 'Remembers which friend\'s invite link you followed, so they get credit if you sign up', '30 days'],
      ] } },
      'With these, we record the pages you open, the buttons and links you press, time on the site, page load time, error messages, the site or campaign link that brought you here, your type of device and your time zone. If you are signed in, this is tied to your account.',
      'We never record what you type, and at the game table we record the kind of action only, never which tile.',
      'Nothing is recorded if you turned analytics off, if your browser sends Global Privacy Control, or, in Europe and the UK, until you say yes.',
    ] },
    { id: 'others', h: '4. Other companies', body: [
      { ul: [
        '**Cloudflare.** When you sign in, a Cloudflare check may run to tell people from automated traffic. It may set a cookie for that purpose only.',
        '**Stripe.** If you buy a membership, the checkout and billing pages are on Stripe\'s own site, which uses its own cookies to take payment and prevent fraud.',
        '**Google and Apple.** If you sign in with them, the sign-in step happens on their sites under their own policies.',
      ] },
      'We do not use Google Analytics, the Meta pixel or any similar tool.',
    ] },
    { id: 'more', h: '5. More', body: [
      { links: [['Privacy Policy', '/privacy/'], ['Contact us', '/contact/']] },
    ] },
  ],
};
