// Optional enhancements. Every page works without this file.
import { summaryHTML } from '/summary.js';

// Give: update the summary in place when a pill changes. summaryHTML() is the
// same function the server uses, so the numbers always match.
const form = document.querySelector('[data-give-form]');
if (form) {
  const out = form.querySelector('[data-summary]');
  form.querySelector('[data-update-total]')?.remove();
  form.addEventListener('change', (event) => {
    if (event.target.name !== 'amount') return;
    const dollars = Number(event.target.value);
    out.innerHTML = summaryHTML(dollars * 100, out.dataset.child);
    const url = new URL(location.href);
    url.searchParams.set('amount', String(dollars));
    history.replaceState(null, '', url);
  });
}

// Gift page: Copy link.
for (const button of document.querySelectorAll('[data-copy]')) {
  const input = document.getElementById(button.dataset.copy);
  const status = document.querySelector('[data-copy-status]');
  input.value = new URL(input.value, location.href).href;
  button.hidden = false;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(input.value);
      if (status) status.textContent = 'Link copied.';
    } catch {
      input.select();
      if (status) status.textContent = 'Press Ctrl+C (or Cmd+C) to copy the selected link.';
    }
  });
}
