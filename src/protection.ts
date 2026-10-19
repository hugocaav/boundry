import { assess } from './core/assess';
import { redact } from './core/redactor';
import { readComposer, writeComposer, type SiteAdapter, type Composer } from './adapters';
import { showWarning } from './ui/dialog';
import type { Settings } from './settings';

/** Synchronous capture handlers run before the supported composer receives a send operation. */
export function installProtection(adapter: SiteAdapter, initial: Settings) {
  let settings = initial;
  let ready = false;
  let closeDialog: (() => void) | undefined;
  let consent: { text: string; settings: Settings } | undefined;
  let disposed = false;
  const close = () => {
    closeDialog?.();
    closeDialog = undefined;
  };
  const submit = (composer: Composer) => {
    // Never invoke a host function or generic form.submit(), which could bypass the gate.
    const button = adapter.sendButton(composer);
    if (button && !button.disabled && composer.isConnected) button.click();
    else composer.focus();
  };
  const intercept = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const composer = adapter.composer();
    if (!composer) return;
    if (event instanceof KeyboardEvent) {
      if (
        event.key !== 'Enter' ||
        event.shiftKey ||
        event.isComposing ||
        event.keyCode === 229 ||
        !(target === composer || composer.contains(target))
      )
        return;
    } else if (event.type === 'click') {
      if (!adapter.isSend(target, composer)) return;
    } else if (event.type === 'submit') {
      if (!adapter.isSubmit(target, composer)) return;
    } else return;
    const stop = () => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    // Startup and storage failures cannot open an unscanned submission window.
    if (!ready) {
      stop();
      return;
    }
    if (!settings.enabled) return;
    const text = readComposer(composer);
    const result = assess(text, settings.policy);
    if (result.decision === 'ALLOW') return;
    if (result.decision === 'WARN' && consent?.text === text && consent.settings === settings)
      return;
    stop();
    if (closeDialog) return;
    closeDialog = showWarning(result, {
      close,
      edit: () => {
        close();
        composer.focus();
      },
      redact: result.reason
        ? undefined
        : () => {
            close();
            // Always inspect current contents: the page/composer may have changed while the dialog was open.
            const current = readComposer(composer);
            const fresh = assess(current, settings.policy);
            if (fresh.reason) return;
            const sanitized = redact(
              current,
              fresh.findings.filter((f) => settings.policy.policies[f.type] !== 'ALLOW'),
            );
            if (!writeComposer(composer, sanitized)) return;
            requestAnimationFrame(() => {
              if (
                disposed ||
                !ready ||
                adapter.composer() !== composer ||
                readComposer(composer) !== sanitized
              )
                return;
              const checked = assess(readComposer(composer), settings.policy);
              if (checked.decision === 'ALLOW') submit(composer);
              // Anything remaining needs another explicit user action; no blanket redaction bypass.
            });
          },
      proceed:
        result.decision !== 'WARN'
          ? undefined
          : () => {
              close();
              const current = readComposer(composer);
              const checked = assess(current, settings.policy);
              // Consent covers only the text actually reviewed under the same settings.
              if (current !== text || checked.decision !== 'WARN') {
                composer.focus();
                return;
              }
              consent = { text, settings };
              try {
                submit(composer);
              } finally {
                consent = undefined;
              }
            },
    });
  };
  for (const event of ['keydown', 'click', 'submit'])
    window.addEventListener(event, intercept, true);
  return {
    update(next: Settings) {
      close();
      settings = next;
      ready = true;
    },
    dispose() {
      disposed = true;
      close();
      for (const event of ['keydown', 'click', 'submit'])
        window.removeEventListener(event, intercept, true);
    },
    status() {
      return {
        ready,
        enabled: settings.enabled,
        composer: Boolean(adapter.composer()),
        adapter: adapter.name,
      };
    },
  };
}
