// Contact and support. See legal/pages/terms.mjs for the format.
export default {
  slug: 'contact',
  title: 'Contact and support',
  description: 'How to reach Cloud Mahjong about your account, membership and billing, privacy, fair play or anything else.',
  intro: 'We are a small team and we read everything. Email is the fastest way to reach us.',
  summary: null,
  sections: [
    { id: 'email', h: 'Email us', body: [
      '{email}',
      'We reply within 2 business days, and usually sooner. Please write from the email address on your account and include your username, so we can find you.',
    ] },
    { id: 'topics', h: 'What we can help with', body: [
      { ul: [
        '**Account.** Trouble signing in, changing your email address, or closing your account and deleting your data.',
        '**Membership and billing.** Cancelling, refunds, a charge you do not recognise, or updating your card.',
        '**A game or a result.** Something went wrong at a table, or you think a result is not right.',
        '**Reporting a player.** Cheating, abuse or a username that should not be allowed. Include the username and when it happened.',
        '**Privacy.** A copy of your data, a correction, or any other privacy request.',
        '**Security.** If you have found a security problem, put "Security" in the subject and we will answer first.',
        '**Copyright.** If something on the site copies your work, tell us what and where.',
        '**Press and partnerships.** We would love to hear from you.',
      ] },
    ] },
    { id: 'self', h: 'Things you can do yourself', body: [
      { links: [['Cancel or manage your membership in Settings', '/settings/'], ['Turn usage analytics on or off', '/cookies/'], ['Learn the rules of the game', '/learn/']] },
    ] },
    { id: 'who', h: 'Who we are', body: [
      '{operator}',
      '{postal}',
      { links: [['About Cloud Mahjong', '/about/']] },
    ] },
    { id: 'policies', h: 'Our policies', body: [
      { links: [['Terms of Service', '/terms/'], ['Privacy Policy', '/privacy/'], ['Cookies and tracking', '/cookies/'], ['Community Guidelines', '/community/'], ['Fair Play and Tournament Rules', '/fair-play/'], ['Subscription Terms', '/subscription-terms/'], ['Refund Policy', '/refunds/']] },
    ] },
  ],
};
