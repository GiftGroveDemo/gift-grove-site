// Optional enhancements. Every page works without this file.
import { summaryHTML } from '/summary.js';

// Give: update the summary in place when a pill changes. summaryHTML() is the
// same function the server uses, so the numbers always match. Show the chosen
// test card, and stop a second Pay while the first is on its way.
const form = document.querySelector('[data-give-form]');
if (form) {
  const out = form.querySelector('[data-summary]');
  const cardShown = form.querySelector('[data-card-shown]');
  form.querySelector('[data-update-total]')?.remove();
  form.addEventListener('submit', (event) => {
    if (event.submitter?.getAttribute('formmethod') === 'post') event.submitter.disabled = true;
  });
  form.addEventListener('change', (event) => {
    if (event.target.name === 'pay_with') {
      cardShown.textContent = event.target.value;
      return;
    }
    if (event.target.name !== 'amount') return;
    const dollars = Number(event.target.value);
    out.innerHTML = summaryHTML(dollars * 100, out.dataset.child, Number(out.dataset.feeBps));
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
