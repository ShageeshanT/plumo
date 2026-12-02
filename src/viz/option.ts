import { cartesianOption } from './cartesian';
import type { DrawEnv } from './common';
import { donutOption } from './ring';
import type { VizOption } from './echarts';
import { heatmapOption } from './heatmap';
import { histogramOption } from './histogram';
import type { ChartModel, EmptyModel } from './model';
import { scatterOption } from './scatter';

/** The full ECharts option for a model at a given size and theme. */
export function chartOption(model: Exclude<ChartModel, EmptyModel>, env: DrawEnv): VizOption {
  switch (model.type) {
    case 'cartesian':
      return cartesianOption(model, env);
    case 'histogram':
      return histogramOption(model, env);
    case 'scatter':
      return scatterOption(model, env);
    case 'heatmap':
      return heatmapOption(model, env);
    case 'donut':
      return donutOption(model, env);
  }
}
