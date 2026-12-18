import { browser } from 'wxt/browser';
import {
  loadSettings,
  parseTerms,
  saveSettings,
  watchSettings,
  type PackId,
  type Settings,
} from '../settings';
import { PACK_IDS } from '../compliance/packs';
import { connectLocale } from '../locale';
import { createLanguageControl, getLanguage, onLanguageChange, t } from '../i18n';
import { CATEGORIES, POLICY } from '../profile';
import { summarize } from '../activity';
import './shared.css';

const STATS = [
  ['blocked', 'statBlocked'],
  ['warned', 'statWarned'],
  ['redacted', 'statRedacted'],
  ['sentAnyway', 'statSentAnyway'],
  ['fileBlocked', 'statFiles'],
] as const;

export function mountPanel(startInSettings = false) {
  document.body.innerHTML = `
    <main class="panel">
      <header class="panel-header"><span class="zero-egress-pill" data-copy="zeroEgressBadge"></span><div id="language-slot"></div></header>
      <div class="views">
        <section id="overview" class="view" aria-labelledby="state">
          <h1 id="state" aria-live="polite"></h1><p id="site" class="description"></p>
          <section class="rules" aria-labelledby="rules-title">
            <h2 id="rules-title" data-copy="rules"></h2>
            <div class="rule"><span id="block-list"></span><span class="rule-action" data-copy="block"></span></div>
            <div class="rule"><span id="warn-list"></span><span class="rule-action review" data-copy="warn"></span></div>
          </section>
          <section class="activity" aria-labelledby="activity-title">
            <h2 id="activity-title" data-copy="activity"></h2>
            <dl class="stats">${STATS.map(([id, key]) => `<div><dt data-copy="${key}"></dt><dd id="stat-${id}">0</dd></div>`).join('')}</dl>
            <div class="activity-actions"><span class="activity-note" data-copy="activityNote"></span><button id="export" class="link-button" data-copy="exportActivity"></button><button id="clear" class="link-button" data-copy="clearActivity"></button></div>
          </section>
          <button id="settings" class="navigation-button"><span data-copy="settings"></span><span aria-hidden="true">→</span></button>
        </section>
        <section id="preferences" class="view" aria-labelledby="settings-title" inert>
          <button id="back" class="back-button"><span aria-hidden="true">←</span><span data-copy="back"></span></button>
          <h1 id="settings-title" data-copy="settings" tabindex="-1"></h1>
          <label class="toggle-row" for="enabled"><span><strong data-copy="enable"></strong><span class="toggle-hint" data-copy="enabledHint"></span></span><input id="enabled" type="checkbox" role="switch" disabled /><span class="switch-track" aria-hidden="true"></span></label>
          <p id="managed-note" class="managed-note" data-copy="managedNotice" hidden></p>
          <p id="status" class="save-status" role="status"></p>
          <details class="packs-drawer"${startInSettings ? ' open' : ''}>
            <summary data-copy="packsTitle"></summary>
            <div class="packs-body">
              <div class="packs-grid">${PACK_IDS.map((id) => `<label class="pack-chip"><input type="checkbox" data-pack="${id}" disabled /><span data-copy="pack_${id}"></span></label>`).join('')}</div>
              <label class="pack-chip vault-chip" for="vault-enabled"><input id="vault-enabled" type="checkbox" disabled /><span data-copy="vaultToggle"></span></label>
            </div>
          </details>
          <label class="terms-label" for="terms"><strong data-copy="terms"></strong><span class="toggle-hint" data-copy="termsHint"></span></label>
          <textarea id="terms" rows="2" spellcheck="false" disabled></textarea>
          <div class="terms-actions"><span id="terms-status" class="terms-status" role="status"></span><button id="save-terms" class="link-button" data-copy="saveTerms" disabled></button></div>
          <p class="scope-note" data-copy="scope"></p>
        </section>
      </div>
    </main>`;
  const panel = document.querySelector<HTMLElement>('.panel')!;
  const overview = document.querySelector<HTMLElement>('#overview')!;
  const preferences = document.querySelector<HTMLElement>('#preferences')!;
  const enabled = document.querySelector<HTMLInputElement>('#enabled')!;
  const vaultEnabled = document.querySelector<HTMLInputElement>('#vault-enabled')!;
  const managedNote = document.querySelector<HTMLElement>('#managed-note')!;
  const packInputs = [...document.querySelectorAll<HTMLInputElement>('input[data-pack]')];
  const terms = document.querySelector<HTMLTextAreaElement>('#terms')!;
  const saveTerms = document.querySelector<HTMLButtonElement>('#save-terms')!;
  const termsStatus = document.querySelector<HTMLElement>('#terms-status')!;
  const status = document.querySelector<HTMLElement>('#status')!;
  const language = createLanguageControl();
  document.querySelector('#language-slot')!.append(language.element);
  const locale = connectLocale(true);
  let settings: Settings | undefined;
  let viewSettings = startInSettings;
  let pageState = 'checking';
  let saveState: 'saved' | 'saving' | 'saveError' | 'loadError' | undefined;
  let termsState: 'saved' | 'saveError' | 'termsError' | undefined;
  let termsDirty = false;
  let saving = false;
  let revision = 0;
  let queryRevision = 0;
  let activity: unknown;
  const list = (decision: string) =>
    CATEGORIES.filter((c) => POLICY[c] === decision)
      .map((c) => t(c))
      .join(' · ');
  const render = () => {
    document.documentElement.lang = getLanguage();
    document.title = `Boundry · ${t(viewSettings ? 'settings' : 'protection')}`;
    panel.dataset.view = viewSettings ? 'settings' : 'overview';
    panel.dataset.state = pageState;
    overview.inert = viewSettings;
    preferences.inert = !viewSettings;
    overview.setAttribute('aria-hidden', String(viewSettings));
    preferences.setAttribute('aria-hidden', String(!viewSettings));
    document.querySelectorAll<HTMLElement>('[data-copy]').forEach((node) => {
      node.textContent = t(node.dataset.copy as Parameters<typeof t>[0]);
    });
    document.querySelector('#block-list')!.textContent = list('BLOCK');
    document.querySelector('#warn-list')!.textContent = list('WARN');
    const totals = summarize(activity);
    for (const [id] of STATS)
      document.querySelector(`#stat-${id}`)!.textContent = String(totals[id]);
    const key = (
      ['active', 'disabled', 'unsupported', 'error', 'review', 'pending'].includes(pageState)
        ? pageState
        : 'checking'
    ) as 'active' | 'disabled' | 'unsupported' | 'error' | 'review' | 'pending' | 'checking';
    document.querySelector('#state')!.textContent = t(key);
    document.querySelector('#site')!.textContent = t(`${key}Detail`);
    if (!saving) enabled.checked = settings?.enabled ?? true;
    enabled.disabled = !settings || saving || !!settings.locked?.enabled;
    if (!saving) vaultEnabled.checked = settings?.vaultEnabled ?? false;
    vaultEnabled.disabled = !settings || saving || !!settings.locked?.vaultEnabled;
    managedNote.hidden = !settings?.managed;
    const activePacks = new Set((settings?.local ?? settings)?.packs ?? []);
    for (const input of packInputs) {
      if (!saving) input.checked = activePacks.has(input.dataset.pack as PackId);
      input.disabled = !settings || saving;
    }
    terms.disabled = !settings || saving;
    saveTerms.disabled = !settings || saving;
    if (settings && !termsDirty) terms.value = (settings.local ?? settings).terms.join('\n');
    status.textContent = saveState ? t(saveState) : '';
    status.classList.toggle('error', saveState === 'saveError' || saveState === 'loadError');
    termsStatus.textContent = termsState ? t(termsState) : '';
    termsStatus.classList.toggle('error', termsState !== undefined && termsState !== 'saved');
  };
  const refresh = async () => {
    const request = ++queryRevision;
    let next = settings?.enabled === false ? 'disabled' : 'unsupported';
    if (!settings) return;
    if (settings.enabled) {
      try {
        const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
        if (tab?.id === undefined) throw new Error('No active tab');
        const result: unknown = await browser.tabs.sendMessage(tab.id, { type: 'boundry-status' });
        if (
          result &&
          typeof result === 'object' &&
          'state' in result &&
          typeof result.state === 'string'
        )
          next = result.state;
      } catch {
        /* Unsupported pages have no content script. */
      }
    }
    if (request !== queryRevision) return;
    pageState = next;
    render();
  };
  // Always save on top of the latest stored settings so the switch and terms never clobber each other.
  const save = (change: Partial<Settings>) => {
    saving = true;
    render();
    return loadSettings()
      .then((latest) => saveSettings({ ...(latest.local ?? latest), ...change }))
      .then(loadSettings)
      .then((next) => {
        settings = next;
      })
      .finally(() => {
        saving = false;
      });
  };
  const switchView = (next: boolean) => {
    viewSettings = next;
    render();
    document
      .querySelector<HTMLElement>(next ? '#settings-title' : '#settings')!
      .focus({ preventScroll: true });
  };
  document.querySelector('#settings')!.addEventListener('click', () => switchView(true));
  document.querySelector('#back')!.addEventListener('click', () => switchView(false));
  enabled.addEventListener('change', () => {
    const next = enabled.checked;
    saveState = 'saving';
    void save({ enabled: next })
      .then(() => {
        saveState = 'saved';
      })
      .catch(() => {
        saveState = 'saveError';
      })
      .finally(() => {
        render();
        void refresh();
      });
  });
  vaultEnabled.addEventListener('change', () => {
    const next = vaultEnabled.checked;
    saveState = 'saving';
    void save({ vaultEnabled: next })
      .then(() => {
        saveState = 'saved';
      })
      .catch(() => {
        saveState = 'saveError';
      })
      .finally(render);
  });
  for (const input of packInputs) {
    input.addEventListener('change', () => {
      const next = packInputs.filter((i) => i.checked).map((i) => i.dataset.pack as PackId);
      saveState = 'saving';
      void save({ packs: next })
        .then(() => {
          saveState = 'saved';
        })
        .catch(() => {
          saveState = 'saveError';
        })
        .finally(render);
    });
  }
  terms.addEventListener('input', () => {
    termsDirty = true;
    termsState = undefined;
    render();
  });
  saveTerms.addEventListener('click', () => {
    let next: string[];
    try {
      next = parseTerms(terms.value.split('\n').filter((line) => line.trim()));
    } catch {
      termsState = 'termsError';
      render();
      return;
    }
    void save({ terms: next })
      .then(() => {
        termsDirty = false;
        termsState = 'saved';
      })
      .catch(() => {
        termsState = 'saveError';
      })
      .finally(render);
  });
  document.querySelector('#export')!.addEventListener('click', () => {
    const url = URL.createObjectURL(
      new Blob(
        [JSON.stringify({ exportedAt: new Date().toISOString(), days: activity ?? {} }, null, 2)],
        { type: 'application/json' },
      ),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = `boundry-activity-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  document.querySelector('#clear')!.addEventListener('click', () => {
    void browser.storage.local.remove('activity');
  });
  const onActivity: Parameters<typeof browser.storage.onChanged.addListener>[0] = (
    changes,
    area,
  ) => {
    if (area === 'local' && changes.activity) {
      activity = changes.activity.newValue;
      render();
    }
  };
  browser.storage.onChanged.addListener(onActivity);
  void browser.storage.local
    .get('activity')
    .then((stored) => {
      activity = stored.activity;
      render();
    })
    .catch(() => {
      /* Counts stay at zero if storage is unreadable. */
    });
  const unwatch = watchSettings((next) => {
    revision++;
    settings = next;
    render();
    void refresh();
  });
  const unlanguage = onLanguageChange(render);
  render();
  const initial = revision;
  void Promise.all([loadSettings(), locale.ready])
    .then(([next]) => {
      if (revision === initial) settings = next;
      render();
      void refresh();
    })
    .catch(() => {
      pageState = 'error';
      saveState = 'loadError';
      render();
    });
  const timer = setInterval(() => {
    void refresh();
  }, 1000);
  window.addEventListener(
    'pagehide',
    () => {
      clearInterval(timer);
      unwatch();
      unlanguage();
      language.dispose();
      locale.dispose();
      browser.storage.onChanged.removeListener(onActivity);
    },
    { once: true },
  );
}
