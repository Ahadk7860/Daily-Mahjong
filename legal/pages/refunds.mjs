// Refund Policy. See legal/pages/terms.mjs for the format.
export default {
  slug: 'refunds',
  title: 'Refund Policy',
  description: 'When Cloud Mahjong refunds a membership charge and how to ask.',
  intro: 'This policy covers money paid for a Cloud Mahjong membership. Nothing else on the site is sold.',
  summary: [
    'Cancel during your free trial and you are never charged.',
    'If you are charged and change your mind, ask within 14 days of that charge and we will refund it in full.',
    'After 14 days, a charge is not refunded, but you can cancel at any time and keep your features to the end of the period.',
    'If we made a mistake, such as charging you twice, we will always put it right.',
  ],
  sections: [
    { id: 'when', h: '1. When we refund', body: [
      { ul: [
        '**Within 14 days of a charge.** If you ask within 14 days of your first payment, or of any renewal payment, we refund that payment in full and end your membership.',
        '**Our mistakes.** If you were charged twice, charged after you cancelled, or charged the wrong amount, we refund the difference whenever you tell us.',
        '**If we end membership.** If we stop offering membership, we refund the unused part of what you paid.',
      ] },
    ] },
    { id: 'not', h: '2. When we do not refund', body: [
      { ul: [
        'More than 14 days after the charge. We do not give part refunds for the rest of a month or year you have started, unless the law requires it.',
        'When an account is closed for breaking our terms.',
        'Repeated refund requests that look like an attempt to use member features without paying.',
      ] },
    ] },
    { id: 'how', h: '3. How to ask', body: [
      'Email us from the address on your account and tell us which charge you want refunded. You do not need to give a reason.',
      '{email}',
      'We reply within 2 business days. Refunds go back to the card you paid with, and usually show within 5 to 10 business days, depending on your bank.',
    ] },
    { id: 'rights', h: '4. Your legal rights', body: [
      'This policy is in addition to any rights the law gives you. If you live in the European Union or the United Kingdom, you normally have 14 days from the start of a paid subscription to cancel it and be refunded, which this policy also gives you.',
      'Please contact us before disputing a charge with your bank. We can almost always fix it faster.',
    ] },
    { id: 'more', h: '5. More', body: [
      { links: [['Subscription Terms', '/subscription-terms/'], ['Contact us', '/contact/']] },
    ] },
  ],
};
