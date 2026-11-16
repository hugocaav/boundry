import { defineBackground } from 'wxt/utils/define-background';
import { browser } from 'wxt/browser';
import { addActivity, isActivityMessage } from '../src/activity';

// Only validated event/category counts arrive here; never prompt text or file contents.
export default defineBackground(() => {
  // Serialize read-modify-write so concurrent tabs cannot lose counts.
  let queue = Promise.resolve();
  // File copies are built in a worker inside the offscreen document; make sure it exists.
  let creating: Promise<void> | undefined;
  const offscreen = async () => {
    const url = browser.runtime.getURL('/offscreen.html');
    const open = await browser.runtime.getContexts({
      contextTypes: [browser.runtime.ContextType.OFFSCREEN_DOCUMENT],
      documentUrls: [url],
    });
    if (open.length) return;
    creating ??= browser.offscreen
      .createDocument({
        url,
        reasons: [browser.offscreen.Reason.WORKERS],
        justification: 'Build and verify sanitized file copies in a worker that can be stopped.',
      })
      .finally(() => (creating = undefined));
    await creating;
  };
  browser.runtime.onMessage.addListener((message, sender) => {
    if (
      sender.id === browser.runtime.id &&
      (message as { type?: string } | null)?.type === 'boundry-copy-ready'
    )
      return offscreen().then(
        () => true,
        () => false,
      );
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
