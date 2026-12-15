// Facts the legal pages are written from. Change them here, then run `npm run build`.
//
// OPEN (the owner's to confirm, see docs/LEGAL.md): the company's registered name and postal
// address, the governing law, the age limit and the contact address.
export const LEGAL = {
  brand: 'Cloud Mahjong',
  site: 'https://cloudmahjong.com',
  // The registered company that runs the site, e.g. 'Example Games, Inc.'. Null until confirmed:
  // the pages then name the business by its brand only.
  entity: null,
  // Postal address for notices, one line. Null until confirmed.
  address: null,
  email: 'team@cloudmahjong.com',
  minimumAge: 18,
  governingLaw: 'the State of California, United States',
  courts: 'the state and federal courts located in California',
  updated: '15 December 2026',
  // Recorded with each account when it signs in (see lib/account/terms.js). Raise it when a
  // change to the Terms or the Privacy Policy needs players to be told again.
  version: '2026-12-15',
};
