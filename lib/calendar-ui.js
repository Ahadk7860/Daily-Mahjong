// "Add to calendar" buttons for the Nightly 7: Google Calendar, and the .ics file for Apple
// Calendar and Outlook. Used on the sign-up page, the Tournaments page and Home.
import { googleCalendarUrl, ICS_PATH } from '/lib/calendar.js';

export function calendarButtons({ className = '' } = {}) {
  const box = document.createElement('div');
  box.className = `cal-buttons ${className}`.trim();
  const google = Object.assign(document.createElement('a'), {
    className: 'button button-outline', href: googleCalendarUrl(), target: '_blank', rel: 'noopener',
  });
  google.textContent = 'Google Calendar';
  const ics = Object.assign(document.createElement('a'), { className: 'button button-quiet', href: ICS_PATH });
  ics.setAttribute('download', 'cloud-mahjong-nightly-7.ics');
  ics.textContent = 'Apple or Outlook (.ics)';
  box.append(google, ics);
  return box;
}
