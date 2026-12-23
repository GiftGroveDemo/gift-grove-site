import { esc, site, formatDate } from '../layout.js';
import { page } from '../shell.js';
import { giftPage, gifts } from '../data.js';
import { progressHTML, wallHTML, DEMO_LABEL } from '../regions.js';

export function render({ gifts: list = gifts, apiBase = '', googleClientId = '' } = {}) {
  const path = site(`/g/${giftPage.slug}/`);
  const body = `
<div class="split gift-layout">
  <div class="stack">
    <img class="gift-photo" src="${site(giftPage.photo)}" alt="${esc(giftPage.photoAlt)}" width="960" height="600">
    <header class="page-head">
      <p class="eyebrow">${esc(giftPage.occasion)} · ${formatDate(giftPage.date)}</p>
      <h1>${esc(giftPage.title)}</h1>
      <p class="lede">${esc(giftPage.note)}</p>
    </header>
    <section aria-labelledby="wall-title">
      <h2 id="wall-title">Messages for ${esc(giftPage.child)}</h2>
      ${DEMO_LABEL}
      <ul class="wall" data-region="wall">
    ${wallHTML(list)}
      </ul>
    </section>
  </div>
  <aside class="card side-card" aria-labelledby="progress-title">
    <h2 id="progress-title" class="visually-hidden">Gifts so far</h2>
    ${DEMO_LABEL}
    <div data-region="progress">${progressHTML(list)}</div>
    <a class="btn btn-accent btn-block" href="${path}give/">Give</a>
    <div class="share">
      <label for="share-url">Link to this page</label>
      <div class="share-row">
        <input id="share-url" type="text" readonly value="${path}">
        <button class="btn btn-ghost" type="button" data-copy="share-url" hidden>Copy link</button>
      </div>
      <p class="hint" data-copy-status role="status"></p>
    </div>
    <figure class="qr">
      <img src="${site('/img/qr-demo.svg')}" alt="Demo QR code placeholder" width="160" height="160">
      <figcaption>Demo QR code. A real code comes once the site has its address.</figcaption>
    </figure>
  </aside>
</div>`;
  return page({ title: giftPage.title, active: 'gift', body, apiBase, googleClientId });
}

// The one public page for every created gift page, /g/?p=<slug>. The slots
// stay empty in the build; src/screens.js fills them from GET /api/pages/:slug
// (text only) and the gifts from GET /api/gifts?page=<slug>. Just after
// Create (&created=1) its organiser also sees "Your gift page is ready".
export function renderShell({ apiBase = '', googleClientId = '' } = {}) {
  const body = `
<div data-shell="gift">
<div data-created hidden>
  <section class="card panel-sage" aria-labelledby="created-title">
    <h2 id="created-title">Your gift page is ready</h2>
    <p>Share its link with your guests. Only you can open its dashboard.</p>
    <p class="actions"><a class="btn btn-primary" data-page-link="page" href="${site('/g/')}">Share link</a> <a class="btn btn-ghost" data-page-link="dashboard" href="${site('/dashboard/')}">Dashboard</a></p>
  </section>
</div>
<div class="split gift-layout">
  <div class="stack">
    <header class="page-head">
      <p class="eyebrow"><span data-page-field="occasion"></span> · <span data-page-field="date"></span></p>
      <h1 data-page-field="title"></h1>
      <p class="lede" data-page-field="note"></p>
    </header>
    <section aria-labelledby="wall-title">
      <h2 id="wall-title">Messages for <span data-page-field="child"></span></h2>
      <ul class="wall" data-region="wall">
      </ul>
    </section>
  </div>
  <aside class="card side-card" aria-labelledby="progress-title">
    <h2 id="progress-title" class="visually-hidden">Gifts so far</h2>
    <div data-region="progress"><p class="status" role="status">Loading the gift page.</p></div>
    <a class="btn btn-accent btn-block" data-page-link="give" href="${site('/g/give/')}">Give</a>
    <div class="share">
      <label for="share-url">Link to this page</label>
      <div class="share-row">
        <input id="share-url" type="text" readonly value="${site('/g/')}" data-share-url>
        <button class="btn btn-ghost" type="button" data-copy="share-url" hidden>Copy link</button>
      </div>
      <p class="hint" data-copy-status role="status"></p>
    </div>
    <p data-owner-only hidden><a class="text-link" data-page-link="dashboard" href="${site('/dashboard/')}">Open your dashboard</a></p>
  </aside>
</div>
</div>`;
  return page({ title: 'Gift page', body, apiBase, googleClientId });
}
