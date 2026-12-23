import { esc, site, formatDate } from '../layout.js';
import { page } from '../shell.js';
import { giftPage, gifts } from '../data.js';
import { progressHTML, DEMO_LABEL } from '../regions.js';

const STEPS = [
  ['Make a gift page', 'Add who it is for, the occasion, a photo and a goal. It takes two minutes.'],
  ['Share the link', 'Send it to family and friends, or let them scan the QR code at the party.'],
  ['Guests chip in by card', 'Each guest picks an amount and leaves a message. Your family gets the full gift.'],
  ['Gifts grow until payout', 'Gifts sit in a short-term Treasury fund until the payout date you choose.'],
];

export function render({ gifts: list = gifts, apiBase = '', googleClientId = '' } = {}) {
  const steps = STEPS.map(
    ([title, text]) => `<li><h3>${esc(title)}</h3><p>${esc(text)}</p></li>`,
  ).join('\n');
  const body = `
<section class="hero" aria-labelledby="hero-title">
  <div class="hero-copy">
    <p class="eyebrow">Gift pages for big little milestones</p>
    <h1 id="hero-title">Turn birthday gifts into something that grows</h1>
    <p class="lede">Make one page for a child's birthday or milestone. Guests chip in by card, and every gift is invested in a short-term Treasury fund until payout day.</p>
    <p class="actions">
      <a class="btn btn-primary" href="${site('/start/')}">Start a gift page</a>
      <a class="btn btn-ghost" href="${site(`/g/${giftPage.slug}/`)}">See an example</a>
    </p>
  </div>
  <article class="card sample-card" aria-labelledby="sample-title">
    <img class="sample-photo" src="${site(giftPage.photo)}" alt="${esc(giftPage.photoAlt)}" width="480" height="300">
    <p class="eyebrow">Sample gift page</p>
    <h2 id="sample-title">${esc(giftPage.title)}</h2>
    <p class="meta">${esc(giftPage.occasion)} · ${formatDate(giftPage.date)}</p>
    ${DEMO_LABEL}
    <div data-region="progress">${progressHTML(list)}</div>
    <a class="text-link" href="${site(`/g/${giftPage.slug}/`)}">Open ${esc(giftPage.child)}'s page</a>
  </article>
</section>
<section class="how" aria-labelledby="how-title">
  <h2 id="how-title">How it works</h2>
  <ol class="steps">
${steps}
  </ol>
</section>`;
  return page({ title: 'Home', active: 'home', body, apiBase, googleClientId });
}
