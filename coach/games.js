// One coach, two games. A kept hand's log says which game it was; this picks the evaluator and
// the screens that go with it, and loads only that game's code.

const american = (log) => log?.variant === 'american';

/**
 * @param {object} log  a hand log from either engine
 * @returns {Promise<{ american: boolean, review: Function, facts: Function, createReplay: Function, renderReview: Function, reviewHead: Function }>}
 */
export async function coachGame(log) {
  if (american(log)) {
    const [{ reviewAmHand, amReviewFacts }, view] = await Promise.all([import('/american/rules/review.js'), import('./am-view.js')]);
    return { american: true, review: reviewAmHand, facts: amReviewFacts, createReplay: view.createAmReplay, renderReview: view.renderAmReview, reviewHead: view.amReviewHead };
  }
  const [{ reviewHand, reviewFacts }, view, { createReplay }] = await Promise.all([import('/rules/review.js'), import('./review-view.js'), import('./replay.js')]);
  return { american: false, review: reviewHand, facts: reviewFacts, createReplay, renderReview: view.renderReview, reviewHead: view.reviewHead };
}
