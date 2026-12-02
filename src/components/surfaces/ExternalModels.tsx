import { sameModel } from '../../ai';
import type { ExternalModel } from '../../types';
import type { ConnectionContext } from './connection';
import { StatusLine } from './StatusLine';
import styles from './Provider.module.css';

export const SOURCE: Record<ExternalModel['kind'], string> = { ollama: 'Ollama', lmstudio: 'LM Studio' };

/** Models that Ollama or LM Studio serve on this computer, as Detect last found them. */
export function ExternalModels({ ctx }: { ctx: ConnectionContext }) {
  const { settings, status } = ctx;
  const models = status?.external ?? [];
  return (
    <div className={styles.provider}>
      <div className={styles.head}>
        <div className={styles.name}>Ollama and LM Studio</div>
        {!status ? (
          <StatusLine ready={false}>Checking</StatusLine>
        ) : models.length > 0 ? (
          <StatusLine ready>
            {models.length === 1 ? '1 model found' : `${models.length} models found`}
          </StatusLine>
        ) : (
          <StatusLine ready={false}>None found</StatusLine>
        )}
      </div>
      {models.length === 0 ? (
        <p className={styles.text}>
          Models you run in Ollama or LM Studio show here. Start either app with a model, then choose Detect.
        </p>
      ) : (
        <ul className={styles.models}>
          {models.map((model) => (
            <li key={`${model.base_url}#${model.model}`} className={styles.model}>
              <span className={styles.modelName}>{model.model}</span>
              <span className={styles.small}>
                {SOURCE[model.kind]}
                {settings.provider === 'external' && sameModel(model, settings.external) ? ' · in use' : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
