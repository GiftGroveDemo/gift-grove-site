import { page, esc, formatDate, giftProgress } from '../layout.js';
import { formatWhole } from '../fees.js';
import { giftPage, gifts, summary } from '../data.js';

export function render({ gifts: list = gifts } = {}) {
  const s = summary(list);
  const path = `/g/${giftPage.slug}`;
  const wall = list
    .map(
      (g) => `<li class="message">
      <p class="message-text">${esc(g.message)}</p>
      <p class="message-from"><span class="who">${esc(g.name)}</span> <span class="amount">gave ${formatWhole(g.amountCents)}</span></p>
    </li>`,
    )
    .join('\n    ');
  const body = `
<div class="split gift-layout">
  <div class="stack">
    <img class="gift-photo" src="${giftPage.photo}" alt="${esc(giftPage.photoAlt)}" width="960" height="600">
    <header class="page-head">
      <p class="eyebrow">${esc(giftPage.occasion)} · ${formatDate(giftPage.date)}</p>
      <h1>${esc(giftPage.title)}</h1>
      <p class="lede">${esc(giftPage.note)}</p>
    </header>
    <section aria-labelledby="wall-title">
      <h2 id="wall-title">Messages for ${esc(giftPage.child)}</h2>
      <ul class="wall">
    ${wall}
      </ul>
    </section>
  </div>
  <aside class="card side-card" aria-labelledby="progress-title">
    <h2 id="progress-title" class="visually-hidden">Gifts so far</h2>
    ${giftProgress(giftPage, s)}
    <a class="btn btn-accent btn-block" href="${path}/give">Give</a>
    <div class="share">
      <label for="share-url">Link to this page</label>
      <div class="share-row">
        <input id="share-url" type="text" readonly value="${path}">
        <button class="btn btn-ghost" type="button" data-copy="share-url" hidden>Copy link</button>
      </div>
      <p class="hint" data-copy-status role="status"></p>
    </div>
    <figure class="qr">
      <img src="/img/qr-demo.svg" alt="Demo QR code placeholder" width="160" height="160">
      <figcaption>Demo QR code. A real code comes once the site has its address.</figcaption>
    </figure>
  </aside>
</div>`;
  return page({ title: giftPage.title, active: 'gift', body });
}
