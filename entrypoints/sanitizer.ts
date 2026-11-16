import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { inspectFile, nativeCopy } from '../src/files/inspect';

// Runs as a dedicated Worker inside the offscreen document (see offscreen/main.ts). It inspects the
// snapshot it receives, builds the same-format copy and verifies it; the offscreen document
// terminates it on timeout or cancellation. Results are tagged: pdf.js, loaded here for
// re-inspection, announces itself on the same channel.
type Job = { bytes: ArrayBuffer; name: string; mime: string; terms: string[] };
export default defineUnlistedScript(() => {
  const scope = self as unknown as {
    onmessage: ((e: MessageEvent<Job>) => void) | null;
    postMessage(message: unknown, transfer?: Transferable[]): void;
  };
  scope.onmessage = async ({ data }) => {
    try {
      const item = await inspectFile(
        new File([data.bytes], data.name, { type: data.mime }),
        data.terms,
      );
      const r = await nativeCopy(item, data.terms);
      if ('limit' in r) return scope.postMessage({ boundry: true, ok: false, limit: r.limit });
      const bytes = await r.copy.file.arrayBuffer();
      scope.postMessage(
        {
          boundry: true,
          ok: true,
          bytes,
          name: r.copy.file.name,
          mime: r.copy.file.type,
          format: r.copy.format,
          fidelity: r.copy.fidelity,
          changes: r.copy.changes,
        },
        [bytes],
      );
    } catch {
      scope.postMessage({ boundry: true, ok: false, limit: 'unverified' });
    }
  };
});
