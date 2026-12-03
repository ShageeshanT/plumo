import { useState } from 'react';
import { IconCopy } from '@tabler/icons-react';
import { command } from '../../api';
import { IconButton } from '../../ui';
import type { Widget, WidgetData, WidgetKind } from '../../types';
import { chartCopy, type ChartCopy } from '../../viz/copy';
import type { ChartImage } from '../../viz/Chart';
import { errorText, useDashboardActions } from './widget';

export function CopyWidget({
  widget,
  data,
  kind = widget.type,
  image,
  figure,
}: {
  widget: Widget;
  data?: WidgetData;
  kind?: WidgetKind;
  image?: () => ChartImage | null;
  figure?: string;
}) {
  const { notify } = useDashboardActions();
  const [copying, setCopying] = useState(false);
  const label =
    kind === 'table' || kind === 'list' ? 'Copy table' : kind === 'kpi' ? 'Copy figure' : 'Copy chart';
  const copy = async () => {
    if (!data?.result || copying) return;
    setCopying(true);
    try {
      const chart: ChartCopy = chartCopy(widget, data.result, kind);
      if (kind === 'kpi' && figure !== undefined) chart.table = { columns: [widget.title], rows: [[figure]] };
      const capture = image?.();
      if (
        ['line', 'area', 'bar', 'stacked_bar', 'histogram', 'scatter', 'heatmap', 'donut'].includes(kind) &&
        !capture
      ) {
        throw new Error('The chart is still drawing. Try copying again.');
      }
      if (capture) chart.png_base64 = (await capture()).split(',')[1];
      await command('copy_chart', { chart });
      notify(
        kind === 'heatmap'
          ? 'Chart copied as an image and data.'
          : kind === 'table' || kind === 'list'
            ? 'Table copied.'
            : kind === 'kpi'
              ? 'Figure copied.'
              : 'Chart copied. Paste it into PowerPoint, Word or Excel as an editable chart.',
      );
    } catch (failure) {
      notify(`Could not copy. ${errorText(failure)}`, true);
    } finally {
      setCopying(false);
    }
  };
  return (
    <IconButton
      icon={IconCopy}
      size="sm"
      aria-label={label}
      tooltip={label}
      disabled={!data?.result || copying}
      loading={copying}
      onClick={() => void copy()}
    />
  );
}
