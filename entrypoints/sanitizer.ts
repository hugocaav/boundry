import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { inspectFile, nativeCopy } from '../src/files/inspect';
import { fromBase64, toBase64 } from '../src/files/protocol';

// Runs as a dedicated Worker inside the offscreen document (see offscreen/main.ts). It either
// inspects the snapshot it receives (the initial review) or builds the same-format copy and
// verifies it; the offscreen document terminates it on timeout or cancellation. Results are
// tagged: pdf.js, loaded here, announces itself on the same channel. Nothing is logged.
type Job = {
  kind: 'boundry-copy' | 'boundry-inspect';
  data: string; // base64 snapshot
  name: string;
  mime: string;
  terms: string[];
};
export default defineUnlistedScript(() => {
  const scope = self as unknown as {
    onmessage: ((e: MessageEvent<Job>) => void) | null;
    postMessage(message: unknown, transfer?: Transferable[]): void;
  };
  scope.onmessage = async ({ data }) => {
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = fromBase64(data.data);
    } catch {
      return scope.postMessage({ boundry: true, ok: false, limit: 'messaging' });
    }
    try {
      const item = await inspectFile(new File([bytes], data.name, { type: data.mime }), data.terms);
      if (data.kind === 'boundry-inspect') {
        // The page keeps its own snapshot: the bytes are not sent back.
        return scope.postMessage({
          boundry: true,
          ok: true,
          inspection: { ...item, file: undefined },
        });
      }
      const r = await nativeCopy(item, data.terms);
      if ('limit' in r) return scope.postMessage({ boundry: true, ok: false, limit: r.limit });
      scope.postMessage({
        boundry: true,
        ok: true,
        data: toBase64(new Uint8Array(await r.copy.file.arrayBuffer())),
        name: r.copy.file.name,
        mime: r.copy.file.type,
        format: r.copy.format,
        fidelity: r.copy.fidelity,
        changes: r.copy.changes,
      });
    } catch {
      scope.postMessage({ boundry: true, ok: false, limit: 'processing' });
    }
  };
});
