import { Icon } from "./Icon";
import type { Voice } from "./useVoice";
import { formatVoiceDuration } from "./voiceSegments";
import { commit, warn } from "./haptics";
import { tr } from "../i18n/tr";

export function VoiceDock({ voice }: { voice: Voice }) {
  const working = voice.state === "working";
  const recording = voice.state === "recording";
  return (
    <div className="corvus-voice-dock">
      <button
        type="button"
        className="corvus-voice-x"
        aria-label={tr("Discard recording")}
        disabled={working}
        onClick={() => {
          warn();
          voice.cancel();
        }}
      >
        <Icon name="x" size={20} />
      </button>

      {working ? (
        <span className="corvus-voice-working">{tr("Transcribing…")}</span>
      ) : (
        <div className="corvus-voice-meter">
          {recording && (
            <span
              className="corvus-voice-rec"
              role="status"
              aria-label={tr("Recording")}
            >
              <span className="corvus-voice-dot" aria-hidden="true" />
              <span className="corvus-voice-time">
                {formatVoiceDuration(voice.seconds)}
              </span>
            </span>
          )}
          <div className="corvus-voice-wave" aria-hidden="true">
            {voice.levels.map((l, i) => (
              <span
                key={i}
                className={
                  l > 0.08 ? "corvus-voice-bar is-active" : "corvus-voice-bar"
                }
                style={{ height: `${Math.max(3, Math.round(l * 26))}px` }}
              />
            ))}
          </div>
        </div>
      )}

      <button
        type="button"
        className="corvus-voice-ok"
        aria-label={tr("Use this transcript")}
        disabled={working}
        onClick={() => {
          commit();
          voice.finish();
        }}
      >
        <Icon name="check" size={22} />
      </button>
    </div>
  );
}
