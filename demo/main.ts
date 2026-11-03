import { scenarios } from './scenarios';
import './base.css';
import './style.css';

const form = document.querySelector<HTMLFormElement>('#composer-form')!;
const composer = () => document.querySelector<HTMLElement>('[data-boundry-composer]')!;
const read = () => {
  const c = composer();
  return c instanceof HTMLTextAreaElement ? c.value : c.innerText;
};
const set = (text: string) => {
  const c = composer();
  if (c instanceof HTMLTextAreaElement) c.value = text;
  else c.textContent = text;
  c.dispatchEvent(new Event('input', { bubbles: true }));
  c.focus();
};
const log = document.querySelector('#submissions')!;
async function refreshLog() {
  const response = await fetch('/api/submissions');
  const rows: { sequence: number; text: string }[] = await response.json();
  log.replaceChildren();
  for (const row of rows) {
    const li = document.createElement('li');
    li.textContent = `Received #${row.sequence} · ${row.text}`;
    log.append(li);
  }
  document.querySelector<HTMLElement>('#empty')!.hidden = rows.length > 0;
}
for (const scenario of scenarios) {
  const button = document.createElement('button');
  const title = document.createElement('span');
  title.textContent = scenario.name;
  const expected = document.createElement('span');
  expected.className = `decision ${scenario.expected.toLowerCase()}`;
  expected.textContent = scenario.expected;
  button.append(title, expected);
  button.addEventListener('click', () => set(scenario.text));
  document.querySelector('#scenarios')!.append(button);
}
form.addEventListener('keydown', (event) => {
  if (
    event.key === 'Enter' &&
    !event.shiftKey &&
    !event.isComposing &&
    (event.target === composer() || composer().contains(event.target as Node))
  ) {
    event.preventDefault();
    form.requestSubmit();
  }
});
form.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = read();
  if (!text.trim()) return;
  void (async () => {
    composer().setAttribute('data-boundry-submission-state', 'pending');
    const result = await fetch('/api/submissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!result.ok) throw new Error();
    composer().setAttribute('data-boundry-submission-state', 'accepted');
    setTimeout(() => composer().removeAttribute('data-boundry-submission-state'), 300);
    document.querySelector('#response')!.textContent =
      'Submission received by the controlled endpoint. Simulated assistant: I can help with that request. No external AI service was contacted.';
    await refreshLog();
  })().catch(() => {
    document.querySelector('#response')!.textContent =
      'Receiver unavailable. Run npm run demo to enable the controlled endpoint.';
  });
});
document.querySelector('#clear')!.addEventListener('click', () => {
  void fetch('/api/submissions', { method: 'DELETE' }).then(refreshLog);
});
document.querySelector('#mode')!.addEventListener('click', () => {
  const old = composer();
  const text = read();
  const toEditable = old instanceof HTMLTextAreaElement;
  const next = document.createElement(toEditable ? 'div' : 'textarea');
  next.id = 'prompt';
  next.setAttribute('data-boundry-composer', '');
  if (next instanceof HTMLTextAreaElement) next.rows = 5;
  else {
    next.contentEditable = 'true';
    next.setAttribute('role', 'textbox');
    next.setAttribute('aria-multiline', 'true');
    next.setAttribute('aria-label', 'Message');
  }
  old.replaceWith(next);
  set(text);
  document.querySelector('#mode')!.textContent = toEditable
    ? 'Use textarea composer'
    : 'Use contenteditable composer';
  document.querySelector('#mode-state')!.textContent = toEditable
    ? 'Contenteditable mode'
    : 'Textarea mode';
});
void refreshLog();
