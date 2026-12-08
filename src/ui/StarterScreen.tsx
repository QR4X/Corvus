import type CorvusPlugin from "../main";
import type { ChatSession } from "../core/session";
import { MODULES } from "./modules";
import { providerConfigured, PROVIDERS } from "../core/providersMeta";
import { Icon } from "./Icon";
import { openPluginSettings } from "./modals";
import { tr } from "../i18n/tr";

export function StarterScreen({
  plugin,
  session,
}: {
  plugin: CorvusPlugin;
  session: ChatSession;
}) {
  const cfg = session.config;
  const mode = MODULES[cfg.mode];
  const hasKey = providerConfigured(plugin.settings, cfg.provider);
  const providerName =
    PROVIDERS.find((p) => p.id === cfg.provider)?.name ?? cfg.provider;

  return (
    <div className="corvus-starter">
      <div className="corvus-starter-hero">
        <h2 className="corvus-starter-title">{tr(mode.label)}</h2>
        <p className="corvus-starter-sub">{tr(mode.tagline)}</p>
      </div>

      {!hasKey && (
        <div className="corvus-callout">
          <Icon name="key-round" size={16} />
          <span>
            {tr("No API key for {provider} yet — add one to start.", {
              provider: providerName,
            })}
          </span>
          <button type="button" onClick={() => openPluginSettings(plugin)}>
            {tr("Open settings")}
          </button>
        </div>
      )}
    </div>
  );
}
