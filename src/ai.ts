// Which AI answers, as the backend picks it: only the one the user chose (the private AI when
// none is chosen). Plumo never switches to another AI on its own, because the data is sensitive.
import type { ConnectionStatus, ExternalModel, ProviderKind, Settings } from './types';

export interface AiChoice {
  kind: ProviderKind;
  /** "Private AI", "ChatGPT", "Claude", or the external model's label. */
  label: string;
  /** The Ollama or LM Studio model, for kind 'external'. */
  external: ExternalModel | null;
}

export const sameModel = (a: ExternalModel | null, b: ExternalModel | null) =>
  !!a && !!b && a.base_url === b.base_url && a.model === b.model;

/** The chosen Ollama or LM Studio model, while it is still served; null otherwise. */
export function foundExternal(settings: Settings, status: ConnectionStatus): ExternalModel | null {
  return status.external.find((model) => sameModel(model, settings.external)) ?? null;
}

export function isReady(kind: ProviderKind, settings: Settings, status: ConnectionStatus): boolean {
  switch (kind) {
    case 'local':
      return status.local.ready;
    case 'codex':
      return status.codex.installed && status.codex.signed_in;
    case 'claude':
      return status.claude.has_key;
    case 'external':
      return foundExternal(settings, status) !== null;
  }
}

export function aiLabel(kind: ProviderKind, external: ExternalModel | null): string {
  switch (kind) {
    case 'local':
      return 'Private AI';
    case 'codex':
      return 'ChatGPT';
    case 'claude':
      return 'Claude';
    case 'external':
      return external?.label ?? 'Ollama or LM Studio';
  }
}

/** The chosen AI (the private AI when none is chosen) if it is ready; null when it is not. */
export function answeringAi(settings: Settings, status: ConnectionStatus): AiChoice | null {
  const kind = settings.provider ?? 'local';
  if (!isReady(kind, settings, status)) return null;
  const external = kind === 'external' ? foundExternal(settings, status) : null;
  return { kind, label: aiLabel(kind, external), external };
}
