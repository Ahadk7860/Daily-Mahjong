// The index of every policy page. See legal/pages/terms.mjs for the format.
export default {
  slug: 'legal',
  title: 'Legal and policies',
  description: 'Every Cloud Mahjong policy in one place: terms, privacy, cookies, community guidelines, fair play, subscriptions and refunds.',
  intro: 'Everything that governs how Cloud Mahjong works and how we treat you, in one place. Each page starts with a short summary in plain words.',
  summary: null,
  sections: [
    { id: 'all', h: 'Our policies', body: [
      { cards: [
        ['Terms of Service', '/terms/', 'The agreement for using Cloud Mahjong: accounts, house players, membership and the rest.'],
        ['Privacy Policy', '/privacy/', 'What we collect, why, who helps us process it, and your rights.'],
        ['Cookies and tracking', '/cookies/', 'What is kept in your browser, and the switch for our usage analytics.'],
        ['Community Guidelines', '/community/', 'How to treat other players, in chat and at the table.'],
        ['Fair Play and Tournament Rules', '/fair-play/', 'The fair play rules, how house players are used, and the terms for prizes.'],
        ['Subscription Terms', '/subscription-terms/', 'Free trial, automatic renewal, how to cancel and price changes.'],
        ['Refund Policy', '/refunds/', 'When we refund a membership charge and how to ask.'],
        ['Contact and support', '/contact/', 'How to reach us about anything.'],
      ] },
    ] },
    { id: 'facts', h: 'The short version', body: [
      { ul: [
        'Cloud Mahjong is for adults aged {age} and over.',
        'There are no real-money wagers. Prize events are free to enter.',
        'Some players are house players, which are computer-controlled and run by us.',
        'We do not sell your personal information and we show no ads on the site.',
        'Membership is optional, renews until cancelled, and can be cancelled online at any time.',
      ] },
    ] },
  ],
};
