import ReactApexChart from 'react-apexcharts';
import type { ChartConfig } from '../charts';
import { useReducedMotion } from 'framer-motion';

export function Chart({
  option,
  height = 330,
  label,
}: {
  option: ChartConfig;
  height?: number;
  label: string;
}) {
  const reduced = useReducedMotion();
  return (
    <div role="img" aria-label={label} style={{ width: '100%', minWidth: 0 }}>
      <ReactApexChart
        options={{
          ...option.options,
          chart: {
            ...option.options.chart,
            redrawOnParentResize: true,
            animations: { ...option.options.chart?.animations, enabled: !reduced },
          },
        }}
        series={option.series}
        type={option.type}
        height={height}
        width="100%"
      />
    </div>
  );
}
