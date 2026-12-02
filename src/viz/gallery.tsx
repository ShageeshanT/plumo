// design/viz.html: every chart kind in a plain bordered panel, in light and dark.
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '../styles/tokens.css';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { WidgetKind } from '../types';
import { setThemeMode, useTheme, type ThemeMode } from '../ui/theme';
import styles from './gallery.module.css';
import { SAMPLE_SPARKS, bars, edges, lines, others, sample, type Example } from './gallery-data';
import { BarList, Chart, Donut, Legend, Meter, Sparkline, chartLegend, variantsFor } from './index';

const VARIANT_NAMES: Record<string, string> = { line: 'Line', area: 'Area', bar: 'Columns' };

function Panel({ example }: { example: Example }) {
  const { widget, result, width, height } = example;
  const [kind, setKind] = useState<WidgetKind>(widget.type);
  const variants = variantsFor(widget, result);
  const body =
    kind === 'donut' ? (
      <Donut widget={widget} result={result} />
    ) : kind === 'hbar' || kind === 'breakdown' ? (
      <BarList widget={widget} result={result} />
    ) : (
      <Chart widget={widget} result={result} kind={kind} height={height ?? (width === 'third' ? 200 : 240)} />
    );
  return (
    <section className={`${styles.panel} ${styles[width]}`}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h3>{widget.title}</h3>
          {widget.subtitle && <p>{widget.subtitle}</p>}
        </div>
        <Legend entries={chartLegend(widget, result, kind)} />
      </header>
      {variants.length > 0 && (
        <div className={styles.variants} role="group" aria-label="Chart type">
          {variants.map((v) => (
            <button key={v} type="button" aria-pressed={v === kind} onClick={() => setKind(v)}>
              {VARIANT_NAMES[v]}
            </button>
          ))}
        </div>
      )}
      {body}
    </section>
  );
}

function Figures() {
  return (
    <section className={styles.kpis}>
      <div className={styles.kpi}>
        <div className={styles.kpiName}>Revenue</div>
        <div className={styles.kpiLine}>
          <div className={styles.kpiValue}>$1,248,600</div>
          <div className={styles.trend}>
            <Sparkline values={SAMPLE_SPARKS.revenue} />
          </div>
        </div>
      </div>
      <div className={styles.kpi}>
        <div className={styles.kpiName}>Plan attainment</div>
        <div className={styles.kpiLine}>
          <div className={styles.kpiValue}>96.0%</div>
          <div className={`${styles.trend} ${styles.meterTrend}`}>
            <Meter value={1248600} max={1300000} label="96 percent of plan" />
          </div>
        </div>
      </div>
      <div className={styles.kpi}>
        <div className={styles.kpiName}>Orders</div>
        <div className={styles.kpiLine}>
          <div className={styles.kpiValue}>12,480</div>
          <div className={styles.trend}>
            <Sparkline values={SAMPLE_SPARKS.orders} />
          </div>
        </div>
      </div>
      <div className={styles.kpi}>
        <div className={styles.kpiName}>Sparkline edge cases</div>
        <div className={styles.kpiLine}>
          <div className={styles.trend}>
            <Sparkline values={[4, 6, null, 5, 7, 9, null, 8]} width={64} />
          </div>
          <div className={styles.trend}>
            <Sparkline values={[5, 5, 5, 5]} width={64} />
          </div>
          <div className={styles.trend}>
            <Sparkline values={[12]} width={64} />
          </div>
        </div>
      </div>
    </section>
  );
}

function Group({ title, examples }: { title: string; examples: Example[] }) {
  return (
    <>
      <h2 className={styles.group}>{title}</h2>
      <div className={styles.grid}>
        {examples.map((example) => (
          <Panel key={example.widget.title + example.widget.subtitle} example={example} />
        ))}
      </div>
    </>
  );
}

function Gallery() {
  const { mode } = useTheme();
  return (
    <main className={styles.page}>
      <div className={styles.head}>
        <div>
          <h1>Charts</h1>
          <p className={styles.meta}>Every kind Plumo draws, at full, half and third panel width</p>
        </div>
        <div className={styles.themes} role="group" aria-label="Theme">
          {(['system', 'light', 'dark'] as ThemeMode[]).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setThemeMode(m)}>
              {m.charAt(0).toUpperCase() + m.slice(1)}
            </button>
          ))}
        </div>
      </div>
      <h2 className={styles.group}>The sample dashboard, redrawn</h2>
      <Figures />
      <div className={styles.grid}>
        {sample.map((example) => (
          <Panel key={example.widget.title + example.widget.subtitle} example={example} />
        ))}
      </div>
      <Group title="Lines and areas" examples={lines} />
      <Group title="Columns and histograms" examples={bars} />
      <Group title="Scatter, heatmap, donut and bar lists" examples={others} />
      <Group title="Data that cannot be drawn, and other edges" examples={edges} />
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
