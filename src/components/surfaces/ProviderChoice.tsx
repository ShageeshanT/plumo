import { aiLabel, answeringAi, isReady, sameModel } from '../../ai';
import type { ExternalModel, Settings } from '../../types';
import { Spinner } from '../../ui';
import { cx } from '../../ui/util';
import type { LocalAi } from '../local/useLocalAi';
import type { ConnectionContext } from './connection';
import { SOURCE } from './ExternalModels';
import styles from './ProviderChoice.module.css';

interface Choice {
  value: string;
  label: string;
  /** Where it runs, or why it cannot be chosen yet. */
  detail: string;
  disabled: boolean;
  patch: Partial<Settings>;
}

const externalValue = (model: ExternalModel) => `external:${model.base_url}#${model.model}`;

/** "Use for dashboards": the private AI first, then the others; the ones not ready are disabled and say why. */
export function ProviderChoice({ ctx, local }: { ctx: ConnectionContext; local: LocalAi }) {
  const { settings, status, busy, update } = ctx;
  if (!status) return <Spinner label="Checking which AI is ready" />;

  const choices: Choice[] = [
    {
      value: 'local',
      label: 'Private AI',
      detail: status.local.ready
        ? 'Runs on this computer'
        : local.installing
          ? 'Being set up. It can be chosen once it is ready.'
          : 'Not set up yet. Set it up above.',
      disabled: !status.local.ready,
      patch: { provider: 'local' },
    },
    {
      value: 'codex',
      label: 'ChatGPT',
      detail: isReady('codex', settings, status)
        ? 'Online, through Codex'
        : status.codex.installed
          ? 'Sign in with ChatGPT above first.'
          : 'Install Codex above first.',
      disabled: !isReady('codex', settings, status),
      patch: { provider: 'codex' },
    },
    {
      value: 'claude',
      label: 'Claude',
      detail: status.claude.has_key ? 'Online, with your API key' : 'Add an API key above first.',
      disabled: !status.claude.has_key,
      patch: { provider: 'claude' },
    },
    ...status.external.map(
      (model): Choice => ({
        value: externalValue(model),
        label: model.label,
        detail: `Runs on this computer, in ${SOURCE[model.kind]}`,
        disabled: false,
        patch: { provider: 'external', external: model },
      }),
    ),
  ];
  // A model chosen earlier that Ollama or LM Studio no longer serves stays visible, so the choice is explained.
  const saved = settings.external;
  if (saved && !status.external.some((model) => sameModel(model, saved)))
    choices.push({
      value: externalValue(saved),
      label: saved.label,
      detail: `Not found. Start ${SOURCE[saved.kind]}, then choose Detect.`,
      disabled: true,
      patch: {},
    });

  const chosen = settings.provider ?? 'local';
  const value = chosen === 'external' && saved ? externalValue(saved) : chosen;
  const fallback = answeringAi(settings, status)
    ? null
    : `${aiLabel(chosen, saved)} is not ready, so questions can't be answered yet. Plumo won't switch to another AI on its own; set this one up or choose another above.`;

  return (
    <div className={styles.choice}>
      <fieldset className={styles.list} aria-label="Use for dashboards" disabled={!!busy}>
        {choices.map((choice) => (
          <label key={choice.value} className={cx(styles.option, choice.disabled && styles.disabled)}>
            <input
              type="radio"
              name="settings-provider"
              className={styles.radio}
              value={choice.value}
              checked={value === choice.value}
              disabled={choice.disabled}
              onChange={() => update(choice.patch)}
            />
            <span className={styles.text}>
              <span className={styles.label}>{choice.label}</span>
              <span className={styles.detail}>{choice.detail}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {fallback && <p className={styles.fallback}>{fallback}</p>}
    </div>
  );
}
