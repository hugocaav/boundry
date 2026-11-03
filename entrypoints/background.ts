import { defineBackground } from 'wxt/utils/define-background';
import { browser } from 'wxt/browser';
import { addActivity, isActivityMessage } from '../src/activity';

// Only validated event/category counts arrive here; never prompt text or file contents.
export default defineBackground(() => {
  // Serialize read-modify-write so concurrent tabs cannot lose counts.
  let queue = Promise.resolve();
  browser.runtime.onMessage.addListener((message, sender) => {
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
