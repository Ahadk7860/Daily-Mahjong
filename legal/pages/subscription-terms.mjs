// Subscription Terms (membership). See legal/pages/terms.mjs for the format.
export default {
  slug: 'subscription-terms',
  title: 'Subscription Terms',
  description: 'How Cloud Mahjong membership works: free trial, automatic renewal, how to cancel, price changes and taxes.',
  intro: 'These terms apply if you start a Cloud Mahjong membership. Playing is free without one.',
  summary: [
    'Membership is a subscription. It renews automatically, every month or every year, until you cancel.',
    'If you start with a free trial, your card is charged the price shown at checkout when the trial ends, unless you cancel before then.',
    'You can cancel online at any time in Settings, in a few clicks. You keep your member features until the end of the period you have paid for.',
    'We will tell you by email before a price change, and before a yearly plan renews.',
  ],
  sections: [
    { id: 'what', h: '1. What membership is', body: [
      'Membership adds the member features described on the page where you sign up, such as the AI coach. The free parts of Cloud Mahjong stay free.',
      'Membership is for you only, on your own account. It has no cash value and cannot be transferred.',
      'Membership is not an entry fee. Prize events are free to enter, and being a member does not improve your chances of winning a prize.',
    ] },
    { id: 'price', h: '2. Plans and prices', body: [
      'We offer a monthly plan and a yearly plan. The price of each, in US dollars, is shown before you start and again at checkout. That is the price you pay each period until you cancel or we change the price as described below.',
      'Prices do not include tax unless we say so. If sales tax, VAT or a similar tax applies where you live, it is shown at checkout and added to each charge.',
    ] },
    { id: 'trial', h: '3. Free trial', body: [
      'A new member may be offered a free trial. Its length is shown before you start. You need to give a payment card to start it, and nothing is charged that day.',
      'When the trial ends, your membership starts and your card is charged the price of the plan you chose, then again every period, unless you cancel before the trial ends. The date of your first charge is shown at checkout and in Settings.',
      'One free trial per person. If you cancel during the trial, your member features end when the trial ends and you are not charged.',
    ] },
    { id: 'renew', h: '4. Automatic renewal', body: [
      'Your membership renews automatically at the end of each month or year, and your card is charged the price of your plan at that time, until you cancel.',
      'By starting a membership you agree to these repeating charges. We email you a receipt for each one. Before a yearly plan renews, we email you a reminder with the date and the amount.',
    ] },
    { id: 'cancel', h: '5. How to cancel', body: [
      'You can cancel at any time, online:',
      { ol: [
        'Open Settings and go to Account.',
        'Under Membership, choose Manage billing. This opens your billing page, run by Stripe.',
        'Choose Cancel and confirm.',
      ] },
      { links: [['Open Settings', '/settings/']] },
      'You can also cancel by emailing us from the address on your account. We will confirm by email.',
      '{email}',
      'When you cancel, renewal stops. You keep your member features until the end of the period you have already paid for, or until the end of your free trial, and you are not charged again. To avoid the next charge, cancel before your renewal date.',
    ] },
    { id: 'fail', h: '6. If a payment fails', body: [
      'If a charge does not go through, we may try again over the following days and will ask you to update your card. If payment still fails, your membership ends and your account goes back to the free features.',
    ] },
    { id: 'changes', h: '7. Price and feature changes', body: [
      'If we change the price of your plan, we will email you at least 30 days before the new price applies. It applies from your next renewal after that notice. If you do not want to continue, cancel before then.',
      'We may improve or change member features over time. If we remove a feature that matters to you, you can cancel, and if we end membership altogether we will refund the unused part of what you paid.',
    ] },
    { id: 'refunds', h: '8. Refunds', body: [
      { links: [['Read the Refund Policy', '/refunds/']] },
    ] },
    { id: 'end', h: '9. If we end your membership', body: [
      'If we close your account for breaking our terms, your membership ends and fees already paid are not refunded, unless the law requires it.',
    ] },
    { id: 'pay', h: '10. Payment handling', body: [
      'Payments are taken by Stripe. Your card details go to Stripe and not to us. Charges appear on your card statement under the Cloud Mahjong name or one close to it.',
    ] },
  ],
};
