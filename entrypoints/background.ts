import { defineBackground } from 'wxt/utils/define-background';
import { browser } from 'wxt/browser';
import { addActivity, isActivityMessage } from '../src/activity';
import { PROTOCOL } from '../src/files/protocol';

const PING_TIMEOUT_MS = 2_000;

// Only validated event/category counts arrive here; never prompt text or file contents.
export default defineBackground(() => {
  // Serialize read-modify-write so concurrent tabs cannot lose counts.
  let queue = Promise.resolve();
  // Inspection and copies run in a worker inside the offscreen document. Before each job the
  // document must exist AND answer a ping from this build; creation races (another service-worker
  // instance, a concurrent caller) are tolerated by re-checking, and a document that exists but
  // does not answer is closed and recreated once. One check runs at a time.
  const url = browser.runtime.getURL('/offscreen.html');
  const exists = async () =>
    (
      await browser.runtime.getContexts({
        contextTypes: [browser.runtime.ContextType.OFFSCREEN_DOCUMENT],
        documentUrls: [url],
      })
    ).length > 0;
  const ping = () =>
    Promise.race([
      browser.runtime
        .sendMessage({ type: 'boundry-offscreen-ping' })
        .then((r) => (r as { protocol?: number } | undefined)?.protocol === PROTOCOL),
      new Promise<boolean>((done) => setTimeout(done, PING_TIMEOUT_MS, false)),
    ]).catch(() => false);
  async function ensure(): Promise<boolean> {
    for (let round = 0; round < 2; round++) {
      if (!(await exists())) {
        await browser.offscreen
          .createDocument({
            url,
            reasons: [browser.offscreen.Reason.WORKERS],
            justification:
              'Inspect files and build verified sanitized copies in a worker that can be stopped.',
          })
          .catch(() => undefined); // e.g. "Only a single offscreen document may be created"
      }
      // Created here or by a racing caller, and answering: ready. Otherwise the document (dead,
      // of another build, or at another URL) is closed and created again once.
      if ((await exists()) && (await ping())) return true;
      await browser.offscreen.closeDocument().catch(() => undefined);
    }
    return false;
  }
  let ensuring: Promise<boolean> | undefined;
  const ready = () =>
    (ensuring ??= ensure()
      .catch(() => false)
      .finally(() => (ensuring = undefined)));
  browser.runtime.onMessage.addListener((message, sender) => {
    if (
      sender.id === browser.runtime.id &&
      (message as { type?: string } | null)?.type === 'boundry-copy-ready'
    )
      return ready();
    if (sender.id !== browser.runtime.id || !isActivityMessage(message)) return undefined;
    queue = queue
      .then(async () => {
        const { activity } = await browser.storage.local.get('activity');
        await browser.storage.local.set({
          activity: addActivity(activity, message.event, message.categories),
        });
      })
      .catch(() => {
        /* Counts are best-effort; protection never depends on them. */
      });
    return undefined;
  });
});
