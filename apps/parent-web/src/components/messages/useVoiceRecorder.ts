import { useLayoutEffect, useRef, useState } from "react";
import { t } from "../../i18n";
import { MAX_AUDIO_SEC, preparePendingFiles, type PendingAttachment } from "../../lib/attachments";

function recordingError(error: unknown) {
  switch ((error as DOMException | null)?.name) {
    case "NotAllowedError": case "SecurityError": return t("views.messages.voice.denied");
    case "NotFoundError": return t("views.messages.voice.absent");
    case "NotReadableError": case "AbortError": return t("views.messages.voice.busy");
    case "NotSupportedError": return t("views.messages.voice.unsupported");
    default: return t("views.messages.voice.failed");
  }
}

type Session = { release: () => void; finish?: () => void };

/** Une seule prise, propriétaire du flux depuis la demande jusqu'au dernier bloc audio. */
export function useVoiceRecorder(childId: string, onReady: (items: PendingAttachment[]) => void,
  onError: (message: string | null) => void) {
  const current = useRef<Session | null>(null);
  const [phase, setPhase] = useState<"idle" | "waiting" | "recording" | "finishing">("idle");
  const [seconds, setSeconds] = useState(0);

  function cancel() {
    const session = current.current;
    current.current = null;
    session?.release();
    setPhase("idle");
  }

  useLayoutEffect(() => {
    const hide = () => { if (document.hidden) cancel(); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", cancel);
    window.addEventListener("cp:signout", cancel);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", cancel);
      window.removeEventListener("cp:signout", cancel);
      cancel();
    };
  }, [childId]);

  async function start() {
    if (current.current || document.hidden) return;
    onError(null);
    const type = typeof navigator.mediaDevices?.getUserMedia === "function" && typeof MediaRecorder !== "undefined"
      && ["audio/mp4", "audio/webm"].find((mime) => MediaRecorder.isTypeSupported?.(mime));
    if (!type) { onError(t("views.messages.voice.unsupported")); return; }

    const session: Session = { release: () => {} };
    current.current = session;
    setPhase("waiting");
    const fail = (error?: unknown) => {
      if (current.current !== session) return;
      cancel();
      onError(recordingError(error));
    };
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const stopTracks = () => stream.getTracks().forEach((track) => track.stop());
      // Une autorisation tardive peut même arriver pendant une autre prise.
      if (current.current !== session) { stopTracks(); return; }
      session.release = stopTracks;
      if (document.hidden) { cancel(); return; }

      const recorder = new MediaRecorder(stream, { mimeType: type });
      const chunks: Blob[] = [];
      let duration = 0;
      let tick: number, timeout: number;
      session.release = () => {
        window.clearTimeout(timeout);
        window.clearInterval(tick);
        if (recorder.state !== "inactive") {
          try { recorder.stop(); } catch { /* Libérer aussi les pistes si le navigateur échoue. */ }
        }
        stopTracks();
      };
      recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
      recorder.onerror = (event) => fail(event);
      recorder.onstop = async () => {
        if (current.current !== session) return;
        if (!duration || !chunks.length) { fail(); return; }
        try {
          // Le type demandé est nu, contrairement à recorder.mimeType après le démarrage.
          const extension = type === "audio/mp4" ? ".m4a" : ".webm";
          const file = new File(chunks, t("views.messages.voice.filename") + extension, { type });
          const { items, error } = await preparePendingFiles([file], [], { file, seconds: duration });
          if (current.current !== session) return;
          current.current = null;
          setPhase("idle");
          if (error) onError(error);
          else onReady(items);
        } catch (error) { fail(error); }
      };
      stream.getAudioTracks().forEach((track) => { track.onended = () => fail(); });
      recorder.start();
      const started = performance.now();
      const elapsed = () => (performance.now() - started) / 1000;
      setSeconds(0);
      setPhase("recording");
      session.finish = () => {
        if (current.current !== session || duration) return;
        duration = Math.max(1, Math.min(MAX_AUDIO_SEC, Math.ceil(elapsed())));
        setPhase("finishing");
        try { recorder.stop(); } catch (error) { fail(error); }
        finally { session.release(); }
      };
      timeout = window.setTimeout(session.finish, MAX_AUDIO_SEC * 1000);
      tick = window.setInterval(() => setSeconds(Math.floor(elapsed())), 250);
    } catch (error) { fail(error); }
  }

  return { phase, seconds, active: phase !== "idle", start, cancel, finish: () => current.current?.finish?.() };
}
