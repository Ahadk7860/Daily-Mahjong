// The Play page hero's words for one moment of tonight's Nightly 7. Kept apart from the page for tests.

/** The hero's words for one moment: eyebrow, headline, the "starts in" line and chips. */
export function heroCopy(t) {
  const eyebrow = `${t.label} · NIGHTLY 7`;
  const title = t.state === 'open' ? 'Free online tournament' : t.title;
  // The model's detail is "Starts in 3 h 10 min. Free entry, one hour, house prizes." While the
  // tournament is open to join, the second sentence shows as chips instead.
  const [first, ...more] = t.detail.split('. ');
  const rest = more.join('. ').trim();
  const chips = t.state === 'open' ? ['Free entry', '1 hour', 'House prizes'] : [];
  return { eyebrow, title, first: first.replace(/\.$/, ''), note: t.state === 'open' ? '' : rest, chips };
}
