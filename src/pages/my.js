import { page } from '../shell.js';
import { myPagesHTML } from '../regions.js';

// My gift pages. The build shows the signed-out list (just the example);
// public/app.js fills [data-my-pages] from GET /api/my/pages once signed in.
export function render({ apiBase = '', googleClientId = '' } = {}) {
  const body = `
<header class="page-head">
  <p class="eyebrow">Your account</p>
  <h1>My gift pages</h1>
  <p class="lede">The gift pages you started. Only you can open their dashboards.</p>
</header>
<div data-my-pages>
  ${myPagesHTML(null)}
</div>`;
  return page({ title: 'My gift pages', active: 'my', body, apiBase, googleClientId });
}
